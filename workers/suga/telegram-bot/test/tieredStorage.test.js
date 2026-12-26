import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTieredStorage,databaseUrls} from '../src/tieredStorage.js';
const state=content=>({version:3,tables:{meta:[{key:'businessIdentity',value:'test'}],records:[{id:1,scope:'1:1',kind:'memory',body:content,due:0,expires:9999999999999,attempts:0}]}});
function tier(name){let saved=null;return {name,full:false,offline:false,sizeFailure:false,eraseFailed:false,writes:0,reads:0,searchCalls:0,fileReadCalls:0,usedBytes:0,async read(){if(this.offline)throw new Error('offline');this.reads++;return structuredClone(saved);},async databaseSize(){if(this.offline||this.sizeFailure)throw new Error('size unavailable');return String(this.usedBytes);},async write(tenant,revision,value){if(this.full||this.offline)throw new Error('write unavailable');this.writes++;saved={revision,state:structuredClone(value)};},async searchFiles(tenant,scope,query,ids){if(this.offline)throw new Error('offline');this.searchCalls++;const tokens=query.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];return (saved?.state?.tables?.saved_files||[]).filter(f=>f.scope===scope&&ids.includes(f.id)&&tokens.every(token=>(f.filename+' '+f.extracted).toLowerCase().includes(token))).slice(0,10).map(({id,filename})=>({id,filename}));},async readFile(tenant,scope,selector){if(this.offline)throw new Error('offline');this.fileReadCalls++;return structuredClone((saved?.state?.tables?.saved_files||[]).find(f=>f.scope===scope&&(selector.id?f.id===selector.id:f.filename.toLowerCase()===selector.filename.toLowerCase()))||null);},async erase(){if(this.eraseFailed)throw new Error('unavailable');saved=null;},async close(){},get saved(){return saved;}};}
test('A: local first, then configured databases in order, then labelled memory; restart selects latest state',async()=>{
 const local=tier('suga'),db1=tier('database-1'),db2=tier('database-2');const tiers=[local,db1,db2];
 let storage=await createTieredStorage({env:{BUSINESS_ID:'test'},tiers});
 await storage.save(state('local'));assert.equal(storage.mode,'suga');assert.equal(db1.writes,0);
 local.full=true;await storage.save(state('first database'));assert.equal(storage.mode,'database-1');
 db1.full=true;await storage.save(state('second database'));assert.equal(storage.mode,'database-2');
 db2.full=true;await storage.save(state('temporary'));assert.equal(storage.mode,'memory');assert.match(storage.warning,/lost on restart/);
 await storage.close();storage=await createTieredStorage({env:{BUSINESS_ID:'test'},tiers});assert.equal(storage.initial.tables.records[0].body,'second database');
 local.full=false;await storage.save(state('recovered to local'));assert.equal(storage.mode,'suga');assert.equal(local.saved.state.tables.records[0].body,'recovered to local');await storage.close();
});
test('all stores are inspected; unknown or conflicting authority does not load stale users or overwrite databases',async()=>{
 const local=tier('suga'),db=tier('database-1');await local.write('test',1,state('older'));await db.write('test',2,state('newer'));db.offline=true;
 let storage=await createTieredStorage({env:{BUSINESS_ID:'test'},tiers:[local,db]});assert.equal(storage.initial,null);assert.equal(storage.uncertain,true);await storage.save(state('ephemeral'));assert.equal(local.saved.state.tables.records[0].body,'older');await storage.close();
 db.offline=false;await local.write('test',2,state('fork'));storage=await createTieredStorage({env:{BUSINESS_ID:'test'},tiers:[local,db]});assert.equal(storage.uncertain,true);await storage.close();
});
test('deletion saves latest state and erases older tier copies; failed cleanup is durable and retried',async()=>{
 const local=tier('suga'),db=tier('database-1');let storage=await createTieredStorage({env:{BUSINESS_ID:'test'},tiers:[local,db]});
 await storage.save(state('old private note'));local.full=true;await storage.save(state('new private note'));
 local.eraseFailed=true;const deleted={version:3,tables:{meta:[{key:'businessIdentity',value:'test'}],records:[]}};
 await storage.save(deleted,{eraseOlder:true});assert.match(storage.warning,/cleanup is pending/);assert.equal(db.saved.state.purgeOlder,true);await storage.close();
 local.eraseFailed=false;storage=await createTieredStorage({env:{BUSINESS_ID:'test'},tiers:[local,db]});assert.equal(storage.initial.tables.records.length,0);await storage.save(deleted);assert.equal(local.saved,null);await storage.close();
});
test('no storage configured creates memory only; supported database URLs are bounded/deduplicated and validated',async()=>{
 const storage=await createTieredStorage({env:{},tiers:[]});await storage.save(state('memory'));assert.equal(storage.mode,'memory');await storage.close();
 const url='postgresql://fake:fake@db.example/test';assert.equal(databaseUrls({DATABASE_URL:url,DATABASE_URL_2:url,POSTGRES_URL:url}).length,1);
 assert.throws(()=>databaseUrls({DATABASE_URL:'https://example.com'}));assert.deepEqual(databaseUrls({UNRELATED_SECRET:'not-a-db'}),[]);
});
test('a runtime revision conflict does not spill conflicting state into another database',async()=>{
 const local=tier('suga'),db=tier('database-1');const storage=await createTieredStorage({env:{},tiers:[local,db]});
 local.write=async()=>{throw Object.assign(new Error('concurrent writer'),{code:'STORAGE_CONFLICT'});};await storage.save(state('conflict'));
 assert.equal(storage.uncertain,true);assert.equal(db.writes,0);await storage.close();
});
test('numbered AI database aliases keep stable labels and detect conflicting slot assignments',async()=>{
 const {databaseConfigurations}=await import('../src/tieredStorage.js');
 const one='postgresql://fake:fake@one.example/db',two='postgresql://fake:fake@two.example/db';
 assert.deepEqual(databaseConfigurations({AI_DATABASE_URL_12:two,AI_DATABASE_URL_1:one,DATABASE_URL:one}).map(d=>d.label),['AI_Database_1','AI_Database_12']);
 assert.deepEqual(databaseUrls({AI_DATABASE_URL_1:one,AI_DATABASE_URL_12:two}),[one,two]);
 assert.throws(()=>databaseConfigurations({AI_DATABASE_URL_1:two,DATABASE_URL:one}),/Conflicting/);
});
test('exact NEON_DATABASE_1 through _3 variables map to stable slots and isolate bot storage from legacy URLs',async()=>{
 const {databaseConfigurations}=await import('../src/tieredStorage.js');
 const one='postgresql://fake:fake@neon1.example/db',three='postgresql://fake:fake@neon3.example/db',legacy='postgresql://fake:fake@legacy.example/db';
 const env={NEON_DATABASE_3:three,NEON_DATABASE_1:one,DATABASE_URL:legacy,AI_DATABASE_URL_2:legacy,NEON_DATABASE_MAX_BYTES:'500000000'};
 assert.deepEqual(databaseConfigurations(env).map(({label,slot,neon})=>({label,slot,neon})),[
  {label:'AI_Database_1',slot:1,neon:true},{label:'AI_Database_3',slot:3,neon:true},
 ]);
 assert.deepEqual(databaseUrls(env),[one,three]);
 assert.throws(()=>databaseConfigurations({NEON_DATABASE_4:legacy}),/NEON_DATABASE_1/);
 assert.throws(()=>databaseConfigurations({NEON_DATABASE_1:one,NEON_DATABASE_2:one}),/distinct/);
 await assert.rejects(()=>createTieredStorage({env:{NEON_DATABASE_1:one,NEON_DATABASE_MAX_BYTES:'not-bytes'},tiers:[]}),/positive byte count/);
});
test('database discovery has no small target cap and preserves sparse numeric labels',async()=>{
 const {databaseConfigurations}=await import('../src/tieredStorage.js');
 const env=Object.fromEntries(Array.from({length:60},(_,i)=>[`AI_DATABASE_URL_${i+1}`,`postgresql://fake:fake@db${i+1}.example/test`]));env.AI_DATABASE_URL_1001='postgresql://fake:fake@sparse.example/test';
 const sources=databaseConfigurations(env);assert.equal(sources.length,61);assert.equal(sources.at(-1).label,'AI_Database_1001');assert.equal(databaseUrls(env).length,61);
});
test('opt-in database mirror saves memory after local success and restores it without local disk',async()=>{
 const local=tier('suga'),db=tier('database-1');
 const env={AI_MEMORY_DATABASE_MIRROR:'true'};
 let storage=await createTieredStorage({env,tiers:[local,db]});
 await storage.save(state('remember in postgres'));
 assert.equal(storage.mode,'suga');assert.equal(storage.databaseMirrorStatus,'saved');
 assert.equal(db.saved.state.tables.records[0].body,'remember in postgres');
 assert.equal(db.saved.revision,local.saved.revision);
 await storage.close();storage=await createTieredStorage({env,tiers:[db]});
 assert.equal(storage.initial.tables.records[0].body,'remember in postgres');
 await storage.save(db.saved.state);assert.equal(storage.uncertain,false);assert.equal(storage.databaseMirrorStatus,'saved');await storage.close();
});
test('failed mirrors have a cooldown, retry unchanged memory, and do not discard local success',async()=>{
 const local=tier('suga'),db=tier('database-1');let clock=1000,attempts=0;
 const write=db.write.bind(db);db.write=async(...args)=>{attempts++;return write(...args);};
 const storage=await createTieredStorage({env:{AI_MEMORY_DATABASE_MIRROR:'true'},tiers:[local,db],now:()=>clock});
 db.offline=true;await storage.save(state('keep safe'));assert.equal(storage.mode,'suga');
 assert.match(storage.databaseMirrorStatus,/pending/);assert.equal(attempts,1);
 await storage.save(state('keep safe'));assert.equal(attempts,1);
 db.offline=false;clock+=60000;await storage.save(state('keep safe'));
 assert.equal(attempts,2);assert.equal(storage.databaseMirrorStatus,'saved');
 assert.equal(db.saved.state.tables.records[0].body,'keep safe');await storage.close();
});
test('mirroring never bypasses unknown startup authority or a concurrent writer',async()=>{
 const local=tier('suga'),db=tier('database-1');db.offline=true;
 let storage=await createTieredStorage({env:{AI_MEMORY_DATABASE_MIRROR:'true'},tiers:[local,db]});
 await storage.save(state('temporary'));assert.equal(local.writes,0);assert.match(storage.databaseMirrorStatus,/paused/);await storage.close();
 db.offline=false;storage=await createTieredStorage({env:{AI_MEMORY_DATABASE_MIRROR:'true'},tiers:[local,db]});
 db.write=async()=>{throw Object.assign(new Error('conflict'),{code:'STORAGE_CONFLICT'});};
 await storage.save(state('conflict'));assert.equal(storage.uncertain,true);await storage.close();
});
test('mirrored deletion keeps only the current cleared snapshot in PostgreSQL',async()=>{
 const local=tier('suga'),db=tier('database-1');
 const storage=await createTieredStorage({env:{AI_MEMORY_DATABASE_MIRROR:'true'},tiers:[local,db]});
 await storage.save(state('private'));await storage.save(state('cleared'),{eraseOlder:true});
 assert.equal(db.saved.state.tables.records[0].body,'cleared');assert.equal(storage.databaseMirrorStatus,'saved');await storage.close();
});
test('NEON_DATABASE_1-3 override all legacy store variables and rollover carries the complete latest snapshot forward',async()=>{
 const url1='postgresql://fake:fake@neon1.example/db',url2='postgresql://fake:fake@neon2.example/db',url3='postgresql://fake:fake@neon3.example/db';
 const env={NEON_DATABASE_1:url1,NEON_DATABASE_2:url2,NEON_DATABASE_3:url3,NEON_DATABASE_MAX_BYTES:'10000',DATABASE_URL:'postgresql://legacy:fake@aiven.example/db',BUSINESS_DB_PATH:'/ignored/telegram.sqlite',AI_MEMORY_DATABASE_MIRROR:'true'};
 const db1=tier('database-1'),db2=tier('database-2'),db3=tier('database-3');db1.usedBytes=8900;
 let storage=await createTieredStorage({env,tiers:[db1,db2,db3]});
 assert.equal(storage.neonOnly,true);assert.equal(storage.neonRolloverAtBytes,9000);
 assert.deepEqual(databaseUrls(env),[url1,url2,url3]);assert.deepEqual(storage.databases,['AI_Database_1','AI_Database_2','AI_Database_3']);
 assert.equal(db1.reads,1);assert.equal(db2.reads,1);assert.equal(db3.reads,1,'startup checks every configured Neon database');
 assert.doesNotMatch(storage.configuredTiers.join(','),/suga/);assert.match(storage.databaseMirrorStatus,/exclusive database rollover/);
 await storage.save(state('first snapshot'));assert.equal(db1.writes,0);assert.equal(db2.writes,1);assert.equal(storage.mode,'database-2');
 db2.usedBytes=8900;await storage.save(state('second snapshot'));assert.equal(db2.writes,1);assert.equal(db3.writes,1);assert.equal(storage.mode,'database-3');
 await storage.close();storage=await createTieredStorage({env,tiers:[db1,db2,db3]});
 assert.equal(storage.initial.tables.records[0].body,'second snapshot','restart reads all configured stores and restores the newest complete memory snapshot');
 await storage.close();
});
test('aggregate Neon searches and reads inspect every configured target, deduplicate copies, and select the newest checkpoint',async()=>{
 const env={NEON_DATABASE_1:'postgresql://fake:fake@neon1.example/db',NEON_DATABASE_2:'postgresql://fake:fake@neon2.example/db',NEON_DATABASE_3:'postgresql://fake:fake@neon3.example/db'};
 const currentId='a'.repeat(24),deletedId='b'.repeat(24),file=(id,content)=>({scope:'1:1',id,filename:'sales.pdf',raw:Buffer.from('PDF bytes').toString('base64'),extracted:JSON.stringify([{filename:'sales.pdf.txt',content}]),bytes:9,created:1});
 const old=state('older checkpoint');old.tables.saved_files=[file(currentId,'sales report'),file(deletedId,'deleted invoice')];
 const latest=state('latest checkpoint');latest.tables.saved_files=[file(currentId,'sales ledger')];
 const db1=tier('database-1'),db2=tier('database-2'),db3=tier('database-3');await db1.write('default',1,old);await db2.write('default',2,latest);
 const storage=await createTieredStorage({env,tiers:[db1,db2,db3]});
 const rows=await storage.searchDatabaseFiles('all','1:1','sales',[currentId,deletedId]);
 assert.deepEqual(rows.map(row=>row.id),[currentId]);assert.equal(rows[0].database,'AI_Database_2');assert.deepEqual(rows[0].sources,['AI_Database_2','AI_Database_1']);
 assert.deepEqual([db1.searchCalls,db2.searchCalls,db3.searchCalls],[1,1,1],'aggregate search queries all configured databases');
 const loaded=await storage.readDatabaseFile('all','1:1',{id:currentId});assert.equal(loaded.database,'AI_Database_2');assert.equal(loaded.extracted,latest.tables.saved_files[0].extracted);
 assert.deepEqual([db1.fileReadCalls,db2.fileReadCalls,db3.fileReadCalls],[1,1,1],'aggregate file read inspects every configured database');
 assert.deepEqual(await storage.searchDatabaseFiles('all','1:1','sales',[deletedId]),[],'IDs absent from the newest complete checkpoint cannot be resurrected by stale copies');
 assert.equal(await storage.readDatabaseFile('all','1:1',{id:deletedId}),null,'deleted current-state IDs are rejected before querying old copies');
 db1.offline=true;await assert.rejects(()=>storage.searchDatabaseFiles('all','1:1','sales',[currentId]),/offline/,'aggregate search fails closed instead of returning partial results');
 await assert.rejects(()=>storage.readDatabaseFile('all','1:1',{id:currentId}),/offline/,'aggregate file loads also fail closed instead of choosing a partial source');
 await storage.close();
});
test('Neon rollover preserves deletions across slots and restart does not revive older memory or files',async()=>{
 const env={NEON_DATABASE_1:'postgresql://fake:fake@neon1.example/db',NEON_DATABASE_2:'postgresql://fake:fake@neon2.example/db',NEON_DATABASE_MAX_BYTES:'10000'};
 const id='c'.repeat(24),file={scope:'1:1',id,filename:'private.pdf',raw:Buffer.from('private bytes').toString('base64'),extracted:'[]',bytes:13,created:1};
 const original=state('private memory');original.tables.saved_files=[file];
 const db1=tier('database-1'),db2=tier('database-2');db1.usedBytes=9000;await db1.write('default',1,original);
 let storage=await createTieredStorage({env,tiers:[db1,db2]});
 const forwarded=state('current full checkpoint');forwarded.tables.saved_files=[file];await storage.save(forwarded);assert.equal(storage.mode,'database-2');
 const cleared={version:3,tables:{meta:[{key:'businessIdentity',value:'test'}],records:[],saved_files:[]}};await storage.save(cleared);
 assert.deepEqual(await storage.searchDatabaseFiles('all','1:1','private',[id]),[]);assert.equal(await storage.readDatabaseFile('all','1:1',{id}),null);
 await storage.close();storage=await createTieredStorage({env,tiers:[db1,db2]});
 assert.equal(storage.initial.tables.records.length,0);assert.deepEqual(storage.initial.tables.saved_files,[]);
 await storage.close();
});
test('Neon database connection or capacity-measurement failures never masquerade as fullness or spill to a later tier',async()=>{
 const env={NEON_DATABASE_1:'postgresql://fake:fake@neon1.example/db',NEON_DATABASE_2:'postgresql://fake:fake@neon2.example/db',NEON_DATABASE_MAX_BYTES:'10000'};
 const db1=tier('database-1'),db2=tier('database-2'),storage=await createTieredStorage({env,tiers:[db1,db2]});
 db1.sizeFailure=true;
 await assert.rejects(()=>storage.save(state('do not claim saved')),error=>error.code==='NEON_STORAGE_FAILURE');
 assert.equal(db2.writes,0);assert.equal(storage.mode,'memory');assert.match(storage.warning,/not confirmed/);
 db1.sizeFailure=false;db1.full=true;
 await assert.rejects(()=>storage.save(state('write error is not proof of fullness')),error=>error.code==='NEON_STORAGE_FAILURE');
 assert.equal(db2.writes,0,'a generic write failure must not be mistaken for full capacity');
 await storage.close();
});
test('Neon saves fail explicitly when every configured database crosses its soft rollover threshold',async()=>{
 const env={NEON_DATABASE_1:'postgresql://fake:fake@neon1.example/db',NEON_DATABASE_2:'postgresql://fake:fake@neon2.example/db',NEON_DATABASE_3:'postgresql://fake:fake@neon3.example/db',NEON_DATABASE_MAX_BYTES:'10000'};
 const tiers=[tier('database-1'),tier('database-2'),tier('database-3')];for(const item of tiers)item.usedBytes=9000;
 const storage=await createTieredStorage({env,tiers});
 await assert.rejects(()=>storage.save(state('not durable')),error=>error.code==='NEON_STORAGE_FAILURE'&&/not saved/.test(error.message));
 assert.deepEqual(tiers.map(item=>item.writes),[0,0,0]);assert.equal(storage.mode,'memory');assert.match(storage.warning,/do not assume they were saved/);
 await storage.close();
});
