import {createHash} from 'node:crypto';
import {chmodSync,statfsSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
const MAX=8*1024*1024;
const NEON_DEFAULT_MAX_BYTES=500*1024*1024;
const NEON_ROLLOVER_PERCENT=90;
export const TABLES=['records','meta','members','auth_sessions','login_attempts','password_prompts','job_receipts','received_updates','workflow_items','confirmations','business_schedules','saved_files','user_preferences','chat_requests','chat_history'];
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const hash=s=>createHash('sha256').update(s).digest('hex');
function validDatabaseUrl(url){
 const parsed=new URL(url);if(!['postgres:','postgresql:'].includes(parsed.protocol)||!parsed.hostname)throw new Error('Only PostgreSQL connection URLs supported');
 return url;
}
function neonConfigurations(env){
 const entries=Object.entries(env).filter(([key,value])=>/^NEON_DATABASE_\d+$/.test(key)&&String(value||'').trim());
 if(!entries.length)return null;
 const slots=new Map(),seen=new Set();
 for(const [key,value] of entries){
  const number=Number(key.slice('NEON_DATABASE_'.length));
  if(!Number.isSafeInteger(number)||number<1||number>3)throw new Error('Only NEON_DATABASE_1, NEON_DATABASE_2 and NEON_DATABASE_3 are supported');
  const url=validDatabaseUrl(String(value).trim());if(seen.has(url))throw new Error('Neon database slots must use distinct connection URLs');
  slots.set(number,url);seen.add(url);
 }
 return [...slots].sort(([a],[b])=>a-b).map(([number,url])=>({label:`AI_Database_${number}`,url,slot:number,neon:true}));
}
function neonMaxBytes(env){
 const configured=String(env.NEON_DATABASE_MAX_BYTES??'').trim();if(!configured)return NEON_DEFAULT_MAX_BYTES;
 if(!/^\d{1,15}$/.test(configured))throw new Error('NEON_DATABASE_MAX_BYTES must be a positive byte count');
 const bytes=Number(configured);if(!Number.isSafeInteger(bytes)||bytes<1)throw new Error('NEON_DATABASE_MAX_BYTES must be a positive byte count');
 return bytes;
}
export function databaseConfigurations(env){
 const neon=neonConfigurations(env);if(neon)return neon;
 const configured=new Map(),fallback=[];
 for(const [key,value] of Object.entries(env)){
  if(!value)continue;
  const match=key.match(/^(?:AI_)?DATABASE_URL(?:_?([1-9]\d*))?$/);
  if(!match){if(['POSTGRES_URL','POSTGRESQL_URL'].includes(key))fallback.push(String(value).trim());continue;}
  const number=Number(match[1]||1),url=String(value).trim();if(!Number.isSafeInteger(number))throw new Error('Invalid database number');
  if(configured.has(number)&&configured.get(number)!==url)throw new Error('Conflicting numbered database configuration');configured.set(number,url);
 }
 for(const url of fallback)if(![...configured.values()].includes(url)){let n=1;while(configured.has(n))n++;configured.set(n,url);}
 return [...configured].sort(([a],[b])=>a-b).map(([number,url])=>{
  validDatabaseUrl(url);return {label:`AI_Database_${number}`,url,slot:number,neon:false};
 });
}
export function databaseUrls(env){return [...new Set(databaseConfigurations(env).map(d=>d.url))];}
export function capture(db){const tables={};for(const name of TABLES){if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))tables[name]=db.prepare(`SELECT * FROM ${name}`).all();}return {version:3,tables};}
export function restore(db,state,names=TABLES){
 if(!state)return;if(state.version!==3||!state.tables||typeof state.tables!=='object')throw new Error('Unsupported snapshot');
 db.exec('BEGIN');try{for(const name of names){const rows=state.tables[name];if(rows===undefined)continue;if(!Array.isArray(rows)||rows.length>10000)throw new Error('Invalid snapshot');
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))continue;
 const columns=db.prepare(`PRAGMA table_info(${name})`).all().map(c=>c.name);db.exec(`DELETE FROM ${name}`);
 const insert=db.prepare(`INSERT INTO ${name} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`);
 for(const row of rows){if(!row||typeof row!=='object'||Object.keys(row).some(k=>!columns.includes(k)))throw new Error('Invalid stored row');insert.run(...columns.map(k=>row[k]??null));}}
 db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
}
function localTier(path,DatabaseSync){
 if(!isAbsolute(path))throw new Error('Storage path must be absolute');
 const db=new DatabaseSync(path);chmodSync(path,0o600);
 db.exec('PRAGMA secure_delete=ON; PRAGMA max_page_count=4096;');
 const has=name=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
 return {name:'suga',
  async read(tenant){
   if(has('nish_checkpoints')){const r=db.prepare('SELECT revision,body FROM nish_checkpoints WHERE tenant=?').get(tenant);if(r){if(Buffer.byteLength(r.body)>MAX)throw new Error('Snapshot limit');return {revision:r.revision,state:JSON.parse(r.body)};}}
   if(has('records'))return {revision:0,state:capture(db)};return null;
  },
  async write(tenant,revision,state){
   const space=statfsSync(dirname(path));if(Number(space.bavail)*Number(space.bsize)<2*MAX)throw new Error('Local storage reserve low');
   const body=JSON.stringify(state);if(Buffer.byteLength(body)>MAX)throw new Error('Snapshot limit');
   db.exec('BEGIN IMMEDIATE');try{
    db.exec('CREATE TABLE IF NOT EXISTS nish_checkpoints(tenant TEXT PRIMARY KEY,revision INTEGER NOT NULL,body TEXT NOT NULL)');
    const current=db.prepare('SELECT revision FROM nish_checkpoints WHERE tenant=?').get(tenant);
    if(current&&current.revision>=revision)throw Object.assign(new Error('Storage revision conflict'),{code:'STORAGE_CONFLICT'});
    db.prepare('INSERT OR REPLACE INTO nish_checkpoints VALUES(?,?,?)').run(tenant,revision,body);
    // The first checkpoint includes legacy rows. Remove superseded copies atomically.
    for(const name of TABLES)if(has(name))db.exec(`DELETE FROM ${name}`);
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error;}
  },
  async erase(tenant){if(has('nish_checkpoints'))db.prepare('DELETE FROM nish_checkpoints WHERE tenant=?').run(tenant);for(const name of TABLES)if(has(name))db.exec(`DELETE FROM ${name}`);},
  async close(){db.close();},
 };
}
export {postgresTier} from './postgresStorage.js';
import {postgresTier} from './postgresStorage.js';
// Whole bounded business-state checkpoints, not unrelated per-user shards. Single writer/replica only.
export async function createTieredStorage({env,DatabaseSync,tiers:injected,now=Date.now}){
 const tenant=env.BUSINESS_ID||'default',tiers=[],unavailable=[];
 const databases=databaseConfigurations(env),urls=databaseUrls(env),neonOnly=databases.some(d=>d.neon);
 const neonLimit=neonOnly?neonMaxBytes(env):null,neonRolloverAt=neonOnly?BigInt(neonLimit)*BigInt(NEON_ROLLOVER_PERCENT)/100n:null;
 if(injected)tiers.push(...injected);
 else{
  if(!neonOnly){const path=env.BUSINESS_DB_PATH||env.SQLITE_PATH;if(path)try{tiers.push(localTier(path,DatabaseSync));}catch{unavailable.push('suga');}}
  const targets=neonOnly?databases.map(d=>({url:d.url,number:d.slot})):urls.map((url,i)=>({url,number:i+1}));
  for(const target of targets)try{tiers.push(await postgresTier(target.url,target.number-1));}catch{unavailable.push(`database-${target.number}`);}
 }
 const snapshots=[];
 for(const tier of tiers)try{const snapshot=await tier.read(tenant);if(snapshot)snapshots.push({...snapshot,tier:tier.name});}catch{unavailable.push(tier.name);}
 let revision=0,state=null,lastHash='',mode='memory',unsafe=unavailable.length>0,durabilityFailure=false;
 const databaseNumber=tier=>Number(tier?.name?.match(/^database-(\d+)$/)?.[1]||0);
 let activeDatabaseNumber=0;
 if(!unsafe&&snapshots.length){snapshots.sort((a,b)=>b.revision-a.revision);const best=snapshots[0];if(snapshots.some(s=>s.revision===best.revision&&hash(JSON.stringify(canonical(s.state)))!==hash(JSON.stringify(canonical(best.state)))))unsafe=true;
  else{revision=best.revision;state=best.state;lastHash=hash(JSON.stringify(state));mode=best.tier;activeDatabaseNumber=databaseNumber({name:best.tier});}}
 if(neonOnly&&!activeDatabaseNumber)activeDatabaseNumber=databases[0]?.slot||0;
 const mirrorEnabled=!neonOnly&&/^(true|1)$/i.test(env.AI_MEMORY_DATABASE_MIRROR||'');
 const mirrorTiers=mirrorEnabled?tiers.filter(t=>/^database-\d+$/.test(t.name)):[];
 const tierRevisions=new Map(snapshots.map(s=>[s.tier,s.revision]));
 const mirrorPending=new Set(mirrorTiers.filter(t=>!snapshots.some(s=>s.tier===t.name&&s.revision===revision)).map(t=>t.name)),mirrorRetry=new Map();
 function databaseTargets(label){
  if(String(label).trim().toLowerCase()==='all'){
   const byTier=new Map();
   for(const configured of databases){
    const number=neonOnly?configured.slot:urls.indexOf(configured.url)+1,tier=tiers.find(t=>t.name===`database-${number}`);
    if(!tier)throw new Error('Database reads unavailable');
    const existing=byTier.get(tier);if(existing)existing.labels.push(configured.label);
    else byTier.set(tier,{tier,labels:[configured.label],revision:tierRevisions.get(tier.name)??-1});
   }
   if(!byTier.size)throw new Error('No databases configured');
   return [...byTier.values()].sort((a,b)=>b.revision-a.revision||databaseNumber(a.tier)-databaseNumber(b.tier));
  }
  const configured=databases.find(d=>d.label===label);if(!configured)throw new Error('Database not configured');
  const number=neonOnly?configured.slot:urls.indexOf(configured.url)+1,tier=tiers.find(t=>t.name===`database-${number}`);
  if(!tier)throw new Error('Database reads unavailable');
  return [{tier,labels:[configured.label],revision:tierRevisions.get(tier.name)??-1}];
 }
 async function mirror(snapshot,currentRevision,chosen){
  for(const tier of mirrorTiers){
   if(tier===chosen){mirrorPending.delete(tier.name);mirrorRetry.delete(tier.name);continue;}
   if(!mirrorPending.has(tier.name)||(mirrorRetry.get(tier.name)||0)>now())continue;
   try{await tier.write(tenant,currentRevision,snapshot);tierRevisions.set(tier.name,currentRevision);mirrorPending.delete(tier.name);mirrorRetry.delete(tier.name);}
   catch(error){
    // A competing writer is not a network outage: stop rather than overwrite/spill.
    if(error.code==='STORAGE_CONFLICT'){unsafe=true;mode='memory';return;}
    mirrorRetry.set(tier.name,now()+60000);
   }
  }
 }
 let serial=Promise.resolve(),deletionPending=Boolean(state?.purgeOlder),queued=0;
 const result={
  initial:unsafe?null:state,
  get neonOnly(){return neonOnly;},
  get neonRolloverAtBytes(){return neonRolloverAt===null?null:Number(neonRolloverAt);},
  get databases(){return databases.map(({label})=>label);},
  async searchDatabaseFiles(label,scope,query,ids){
   if(unsafe)throw new Error('Storage authority unavailable');
   const aggregate=String(label).trim().toLowerCase()==='all';
   if(aggregate){const active=new Set((state?.tables?.saved_files||[]).filter(f=>f.scope===scope).map(f=>f.id));ids=Array.isArray(ids)?ids.filter(id=>active.has(id)):[];if(!ids.length)return [];}
   const targets=databaseTargets(label);
   const searched=await Promise.all(targets.map(async target=>{
    if(!target.tier.searchFiles)throw new Error('Database searches unavailable');
    return {target,rows:await target.tier.searchFiles(tenant,scope,query,ids)};
   }));
   const combined=new Map();
   for(const {target,rows} of searched)for(const row of rows){
    if(!row||typeof row.id!=='string'||typeof row.filename!=='string')continue;
    const previous=combined.get(row.id);
    if(!previous){combined.set(row.id,{...row,database:target.labels[0],sources:[...target.labels],revision:target.revision});continue;}
    for(const source of target.labels)if(!previous.sources.includes(source))previous.sources.push(source);
    if(target.revision>previous.revision){previous.filename=row.filename;previous.database=target.labels[0];previous.revision=target.revision;}
   }
   return [...combined.values()].sort((a,b)=>a.filename.localeCompare(b.filename)||a.id.localeCompare(b.id)).slice(0,10).map(({revision,...row})=>row);
  },
  async readDatabaseFile(label,scope,selector){
   if(unsafe)throw new Error('Storage authority unavailable');
   if(String(label).trim().toLowerCase()==='all'){
    const matches=(state?.tables?.saved_files||[]).filter(f=>f.scope===scope&&(selector.id?f.id===selector.id:f.filename.toLowerCase()===String(selector.filename||'').toLowerCase()));
    if(!matches.length)return null;if(matches.length!==1)throw new Error('Ambiguous current database file');
   }
   const targets=databaseTargets(label);
   const reads=await Promise.all(targets.map(async target=>{
    if(!target.tier.readFile)throw new Error('Database file reads unavailable');
    return {target,row:await target.tier.readFile(tenant,scope,selector)};
   }));
   const found=reads.filter(result=>result.row);
   if(!found.length)return null;
   const best=found[0],signature=row=>JSON.stringify([row.id,row.filename,row.raw,row.extracted]);
   for(const other of found.slice(1))if(other.target.revision===best.target.revision&&signature(other.row)!==signature(best.row))throw new Error('Conflicting database file snapshots');
   const sources=[];
   for(const item of found)if(item.target.revision===best.target.revision)for(const source of item.target.labels)if(!sources.includes(source))sources.push(source);
   return {...best.row,database:best.target.labels[0],sources};
  },

  get databaseMirrorStatus(){return neonOnly?'disabled: exclusive database rollover':!mirrorEnabled?'disabled':unsafe?'paused: storage authority unverified':!mirrorTiers.length?'no database configured':mirrorPending.size?'pending: '+[...mirrorPending].join(', '):'saved';},
  get unavailableTiers(){return [...new Set(unavailable)];},
  get configuredTiers(){return [...new Set([...tiers.map(t=>t.name),...unavailable])];},
  get mode(){return unsafe?'memory':mode;},
  get uncertain(){return unsafe;},
  get warning(){
   if(neonOnly&&result.mode==='memory')return `Database persistence is not confirmed${unsafe?' because one or more configured databases could not be verified':''}. Current changes are temporary and may be lost on restart; do not assume they were saved.${durabilityFailure?' Check the configured database connection and per-database rollover budget.':''}`;
   return result.mode==='memory'?'Temporary memory only: changes will be lost on restart.'+(unsafe?' Some configured stores could not be verified; durable state will not be overwritten.':''):deletionPending?'Some older storage copies could not be erased; cleanup is pending.':'';
  },
  async save(snapshot,{eraseOlder=false}={}){
   if(queued>=2)throw new Error('Storage busy; retry shortly');queued++;
   const action=async()=>{
    snapshot={...snapshot,purgeOlder:eraseOlder||deletionPending};
    const body=JSON.stringify(snapshot);if(Buffer.byteLength(body)>MAX)throw new Error('Business state quota reached');
    const digest=hash(body);if(!eraseOlder&&!deletionPending&&digest===lastHash){if(!unsafe)await mirror(snapshot,revision,null);return;}
    if(unsafe){mode='memory';if(neonOnly)throw Object.assign(new Error('Neon storage is unverified; changes were not saved'),{code:'NEON_STORAGE_FAILURE'});return;}
    let chosen=null;const next=revision+1;
    if(neonOnly){
     const bytesToWrite=BigInt(Buffer.byteLength(body)),candidates=tiers.filter(t=>databaseNumber(t)>=activeDatabaseNumber).sort((a,b)=>databaseNumber(a)-databaseNumber(b));
     for(const tier of candidates){
      let used;
      try{
       if(typeof tier.databaseSize!=='function')throw new Error();
       const measured=await tier.databaseSize(tenant);
       if(!(typeof measured==='bigint'||typeof measured==='number'&&Number.isSafeInteger(measured)||typeof measured==='string'&&/^\d+$/.test(measured)))throw new Error();
       used=BigInt(measured);if(used<0n)throw new Error();
      }
      catch{unavailable.push(tier.name);mode='memory';durabilityFailure=true;throw Object.assign(new Error('Neon database capacity could not be verified; changes were not saved'),{code:'NEON_STORAGE_FAILURE'});}
      if(used+bytesToWrite>=neonRolloverAt)continue;
      try{await tier.write(tenant,next,snapshot);chosen=tier;break;}
      catch(error){if(error.code==='STORAGE_CONFLICT'){unsafe=true;mode='memory';durabilityFailure=true;throw Object.assign(new Error('Neon storage revision conflict; changes were not saved'),{code:'NEON_STORAGE_FAILURE'});}
       // A failed connection/write is not evidence that this database is full.
       mode='memory';durabilityFailure=true;throw Object.assign(new Error('Neon database write failed; changes were not saved'),{code:'NEON_STORAGE_FAILURE'});}
     }
     if(!chosen){mode='memory';durabilityFailure=true;throw Object.assign(new Error('Neon databases reached the configured rollover threshold; changes were not saved'),{code:'NEON_STORAGE_FAILURE'});}
    }else{
     for(const tier of tiers){try{await tier.write(tenant,next,snapshot);chosen=tier;break;}catch(error){if(error.code==='STORAGE_CONFLICT'){unsafe=true;mode='memory';return;}/* Never log connection strings or provider errors. */}}
     if(!chosen){mode='memory';return;}
    }
    revision=next;state=snapshot;mode=chosen.name;lastHash=digest;tierRevisions.set(chosen.name,next);
    if(neonOnly){activeDatabaseNumber=databaseNumber(chosen);durabilityFailure=false;}
    for(const tier of mirrorTiers)mirrorPending.add(tier.name);
    await mirror(snapshot,revision,chosen);
    if(unsafe)return;
    if(eraseOlder||deletionPending){deletionPending=false;for(const tier of tiers)if(tier!==chosen&&!(mirrorEnabled&&mirrorTiers.includes(tier)&&!mirrorPending.has(tier.name)))try{await tier.erase(tenant);tierRevisions.delete(tier.name);}catch{deletionPending=true;}}
   };
   const pending=serial.then(action).finally(()=>{queued--;});serial=pending.catch(()=>{});return pending;
  },
  async close(){await serial;for(const tier of tiers)await tier.close().catch(()=>{});},
 };
 return result;
}
