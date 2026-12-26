import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';
import {postgresTier} from '../src/postgresStorage.js';
const file={scope:'42:42',id:'a'.repeat(24),filename:'sales.pdf',raw:'YQ==',extracted:'[]',bytes:6,created:123};
const TELEGRAM_MEMORY_MARKER='nish-telegram-storage-v1';
const TELEGRAM_FILE_MARKER='nish-telegram-byte-files-v1';
const state=(files=[file])=>({version:3,tables:{chat_history:[{id:1,scope:'42:42',prompt:'archived question',answer:'complete answer',state:'completed',created:123}],records:[{scope:'42:42',body:'remember me'}],saved_files:files,user_preferences:[{scope:'42:42',value:'quiet'}]}});
async function fixture(){
 const pg=new PGlite();let config;
 class Pool{constructor(c){config=c;}on(){}async end(){}async connect(){return {query:async(sql,args)=>{
  if(sql.includes('pg_advisory_xact_lock'))return {rows:[]};
  const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};
 },release(){}};}}
 const tier=await postgresTier('postgresql://fake:fake@db.example/test',0,Pool);
 return {pg,tier,config:()=>config,Pool};
}
test('physical PostgreSQL tables: restart, isolation, search, revision rollback and deletion',async()=>{
 const {pg,tier,config,Pool}=await fixture();try{
  assert.ok(BigInt(await tier.databaseSize())>0n,'capacity measurement uses the PostgreSQL database-size function');
  await tier.write('one',1,state());assert.deepEqual(config().ssl,{rejectUnauthorized:true});
  assert.deepEqual((await tier.read('one')).state,state());
  const memory=(await pg.query('SELECT body FROM telegram_ai_memory')).rows[0].body;assert.equal(memory.tables.saved_files,undefined);
  assert.equal((await pg.query('SELECT * FROM telegram_ai_database')).rows.length,1);
  assert.equal(await tier.read('two'),null);assert.equal(await tier.readFile('one','43:43',{id:file.id}),null);
  assert.equal((await tier.searchFiles('one',file.scope,'sales pdf',[file.id])).length,1);
  assert.equal((await tier.searchFiles('one',file.scope,'sales',[])).length,0);
  assert.equal(await tier.readFile('one',file.scope,{filename:"' OR 1=1 --"}),null);
  await assert.rejects(()=>tier.write('one',1,state([])),e=>e.code==='STORAGE_CONFLICT');
  await assert.rejects(()=>tier.write('one',2,state([{...file,filename:null}])));
  assert.deepEqual((await tier.read('one')).state,state());
  const restart=await postgresTier('postgresql://fake:fake@db.example/test?sslmode=disable',0,Pool);
  assert.deepEqual((await restart.read('one')).state,state());assert.equal(config().ssl,false);
  await tier.write('two',1,state());await tier.erase('one');assert.equal(await tier.read('one'),null);assert.deepEqual((await tier.read('two')).state,state());
 }finally{await pg.close();}
});
test('Telegram PostgreSQL tier serializes operations and retries a connection-limit error once',async()=>{
 let connections=0,active=0,peakActive=0,endedPools=0,queries=0;
 class LimitedPool{
  constructor(options){assert.equal(options.max,1);}
  on(){}
  async end(){endedPools++;}
  async connect(){
   connections++;
   if(connections===1)throw Object.assign(new Error('too many connections'),{code:'53300'});
   active++;peakActive=Math.max(peakActive,active);
   return {
    async query(sql){
     queries++;
     const text=String(sql);
     if(text.includes('pg_advisory_xact_lock'))return {rows:[]};
     if(text.includes('to_regclass'))return {rows:[{name:null}]};
     if(text.startsWith('SELECT pg_database_size'))return {rows:[{bytes:'1'}]};
     return {rows:[]};
    },
    release(){active--;},
   };
  }
 }
 const tier=await postgresTier('postgresql://fake:fake@db.example/test',0,LimitedPool);
 assert.deepEqual(await Promise.all([tier.databaseSize('one'),tier.databaseSize('two')]),['1','1']);
 assert.equal(connections,3,'the initial 53300 failure is retried after a brief backoff; the queued second operation uses a later connection');
 assert.equal(peakActive,1,'one Telegram tier never opens overlapping PostgreSQL clients');
 assert.equal(active,0);
 assert.equal(endedPools,2,'each operation releases its short-lived pool');
 assert.ok(queries>0);
 await tier.close();
});
test('legacy checkpoints migrate atomically without losing files, memory or other tenants',async()=>{
 const {pg,tier}=await fixture();try{
  await pg.exec('CREATE TABLE nish_checkpoints(tenant TEXT PRIMARY KEY,revision BIGINT,body JSONB)');
  await pg.query('INSERT INTO nish_checkpoints VALUES($1,$2,$3)', ['one',7,JSON.stringify(state())]);
  await pg.query('INSERT INTO nish_checkpoints VALUES($1,$2,$3)', ['two',8,JSON.stringify(state())]);
  assert.deepEqual(await tier.read('one'),{revision:7,state:state()});
  assert.equal((await pg.query('SELECT * FROM nish_checkpoints')).rows.length,1);
  assert.deepEqual(await tier.read('two'),{revision:8,state:state()});
  assert.equal((await pg.query('SELECT * FROM nish_checkpoints')).rows.length,0);
 }finally{await pg.close();}
});
test('owned legacy Telegram table names are safely renamed without losing the existing snapshot',async()=>{
 const {pg,tier}=await fixture();try{
  await pg.exec(`CREATE TABLE ai_memory(tenant TEXT PRIMARY KEY,revision BIGINT NOT NULL,body JSONB NOT NULL);
   COMMENT ON TABLE ai_memory IS '${TELEGRAM_MEMORY_MARKER}';
   CREATE TABLE ai_database(tenant TEXT NOT NULL,scope TEXT NOT NULL,id TEXT NOT NULL,filename TEXT NOT NULL,content BYTEA NOT NULL,byte_length INTEGER NOT NULL,sha256 TEXT NOT NULL,extracted TEXT NOT NULL,bytes BIGINT NOT NULL,created BIGINT NOT NULL,ordinal INTEGER NOT NULL,PRIMARY KEY(tenant,scope,id));
   COMMENT ON TABLE ai_database IS '${TELEGRAM_FILE_MARKER}'`);
  const legacyBody=state();delete legacyBody.tables.saved_files;
  const bytes=Buffer.from(file.raw,'base64');
  await pg.query('INSERT INTO ai_memory VALUES($1,$2,$3)', ['one',7,JSON.stringify(legacyBody)]);
  await pg.query('INSERT INTO ai_database VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[
   'one',file.scope,file.id,file.filename,bytes,bytes.length,createHash('sha256').update(bytes).digest('hex'),file.extracted,file.bytes,file.created,0,
  ]);
  assert.deepEqual(await tier.read('one'),{revision:7,state:state()});
  assert.equal((await pg.query("SELECT to_regclass('ai_memory') AS name")).rows[0].name,null);
  assert.equal((await pg.query("SELECT to_regclass('ai_database') AS name")).rows[0].name,null);
  assert.ok((await pg.query("SELECT to_regclass('telegram_ai_memory') AS name")).rows[0].name);
  assert.ok((await pg.query("SELECT to_regclass('telegram_ai_database') AS name")).rows[0].name);
 }finally{await pg.close();}
});
test('unowned ai_database remains untouched beside isolated Telegram storage; failed checkpoint migration retains its source',async()=>{
 const {pg,tier}=await fixture();try{
  await pg.exec("CREATE TABLE ai_database(secret TEXT); INSERT INTO ai_database VALUES('keep')");
  assert.equal(await tier.read('one'),null, 'an unrelated legacy table does not block the new namespaced tables');
  assert.deepEqual((await pg.query('SELECT * FROM ai_database')).rows,[{secret:'keep'}]);
  assert.ok((await pg.query("SELECT to_regclass('telegram_ai_memory') AS name")).rows[0].name);
  await tier.write('one',1,state());
  assert.deepEqual((await tier.read('one')).state,state());
  assert.deepEqual((await pg.query('SELECT * FROM ai_database')).rows,[{secret:'keep'}]);

  await pg.exec('CREATE TABLE nish_checkpoints(tenant TEXT PRIMARY KEY,revision BIGINT,body JSONB)');
  await pg.query('INSERT INTO nish_checkpoints VALUES($1,$2,$3)',['two',1,JSON.stringify(state([{...file,raw:null}]))]);
  await assert.rejects(()=>tier.read('two'));
  assert.equal((await pg.query('SELECT * FROM nish_checkpoints')).rows.length,1);
  assert.equal((await pg.query('SELECT * FROM telegram_ai_database WHERE tenant=$1',['two'])).rows.length,0);
  assert.deepEqual((await pg.query('SELECT * FROM ai_database')).rows,[{secret:'keep'}]);
 }finally{await pg.close();}
});
test('dual legacy/new authority blocks migration without deleting either copy',async()=>{
 const {pg,tier}=await fixture();try{
  await tier.write('one',2,state());
  await pg.exec('CREATE TABLE nish_checkpoints(tenant TEXT PRIMARY KEY,revision BIGINT,body JSONB)');
  await pg.query('INSERT INTO nish_checkpoints VALUES($1,$2,$3)',['one',1,JSON.stringify(state([]))]);
  await assert.rejects(()=>tier.read('one'),/Ambiguous storage migration/);
  assert.equal((await pg.query('SELECT * FROM nish_checkpoints')).rows.length,1);
  assert.equal((await pg.query('SELECT * FROM telegram_ai_database')).rows.length,1);
  assert.equal(Number((await pg.query('SELECT revision FROM telegram_ai_memory')).rows[0].revision),2);
 }finally{await pg.close();}
});
test('file row ordering survives reconstruction and unavailable PostgreSQL blocks durable overwrites',async()=>{
 const {pg,tier}=await fixture();try{
  const ordered=state([{...file,id:'z'.repeat(24)},file]);await tier.write('one',1,ordered);
  assert.deepEqual((await tier.read('one')).state,ordered);
 }finally{await pg.close();}
 const {createTieredStorage}=await import('../src/tieredStorage.js');let ended=0,writes=0;
 class OfflinePool{on(){}async connect(){throw new Error('offline');}async end(){ended++;}}
 const offline=await postgresTier('postgresql://fake:fake@db.example/test',0,OfflinePool);
 const storage=await createTieredStorage({env:{},tiers:[{name:'suga',async read(){return {revision:1,state:state()};},async write(){writes++;},async close(){}},offline]});
 assert.equal(storage.uncertain,true);assert.equal(storage.initial,null);
 await storage.save(state([]));assert.equal(writes,0);assert.equal(ended,1);await storage.close();
});
async function oldFiles(pg){
 await pg.exec("CREATE TABLE files(tenant TEXT NOT NULL,scope TEXT NOT NULL,id TEXT NOT NULL,filename TEXT NOT NULL,raw TEXT NOT NULL,extracted TEXT NOT NULL,bytes BIGINT NOT NULL,created BIGINT NOT NULL,ordinal INTEGER NOT NULL,PRIMARY KEY(tenant,scope,id)); COMMENT ON TABLE files IS 'nish-telegram-storage-v1'");
}
async function oldFile(pg,tenant,f=file){await pg.query('INSERT INTO files VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[tenant,f.scope,f.id,f.filename,f.raw,f.extracted,f.bytes,f.created,0]);}
test('owned base64 rows migrate byte-for-byte into BYTEA, preserving revision and other tenants',async()=>{
 const {pg,tier}=await fixture();try{
  const raw=Buffer.from(Array.from({length:256},(_,i)=>i)),f={...file,raw:raw.toString('base64')};
  await tier.write('one',9,state([]));await tier.write('two',4,state([]));await oldFiles(pg);await oldFile(pg,'one',f);await oldFile(pg,'two');
  assert.deepEqual(await tier.read('one'),{revision:9,state:state([f])});
  const row=(await pg.query('SELECT content,byte_length,pg_typeof(content)::text AS type FROM telegram_ai_database WHERE tenant=$1',['one'])).rows[0];
  assert.equal(row.type,'bytea');assert.equal(Number(row.byte_length),256);assert.deepEqual(Buffer.from(row.content),raw);
  assert.equal((await pg.query('SELECT * FROM files')).rows.length,1);
  assert.deepEqual((await tier.readFile('one',f.scope,{id:f.id})).raw,f.raw);
  assert.deepEqual(await tier.read('two'),{revision:4,state:state()});
  assert.equal((await pg.query('SELECT * FROM files')).rows.length,0);
 }finally{await pg.close();}
});
test('failed or ambiguous BYTEA migration rolls back without deleting the source; checksums detect corrupt stored bytes',async()=>{
 const {pg,tier}=await fixture();try{
  await tier.write('one',1,state([]));await oldFiles(pg);await oldFile(pg,'one',{...file,raw:'not-base64'});
  await assert.rejects(()=>tier.read('one'),/Invalid file bytes/);
  assert.equal((await pg.query('SELECT * FROM files')).rows.length,1);assert.equal((await pg.query('SELECT * FROM telegram_ai_database')).rows.length,0);
  await pg.query('UPDATE files SET raw=$1',[file.raw]);await tier.read('one');await oldFile(pg,'one');
  await assert.rejects(()=>tier.read('one'),/Ambiguous file migration/);assert.equal((await pg.query('SELECT * FROM files')).rows.length,1);
  await pg.exec('DELETE FROM files');await pg.query('UPDATE telegram_ai_database SET sha256=$1',['0'.repeat(64)]);
  await assert.rejects(()=>tier.readFile('one',file.scope,{id:file.id}),/integrity/);
 }finally{await pg.close();}
});
test('unrelated public.files is not repurposed or modified by the new BYTEA table',async()=>{
 const {pg,tier}=await fixture();try{
  await pg.exec("CREATE TABLE files(secret TEXT); INSERT INTO files VALUES('keep')");
  await tier.write('one',1,state());assert.deepEqual((await pg.query('SELECT * FROM files')).rows,[{secret:'keep'}]);
  assert.deepEqual((await tier.read('one')).state,state());
 }finally{await pg.close();}
});
