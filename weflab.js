'use strict';
const crypto=require('crypto');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const norm=s=>String(s||'').trim().replace(/\s+/g,' ').toLowerCase();
async function init(pool){await pool.query(`CREATE TABLE IF NOT EXISTS weflab_config(id integer PRIMARY KEY CHECK(id=1), enabled boolean NOT NULL DEFAULT false, since text NOT NULL DEFAULT '', excluded text[] NOT NULL DEFAULT ARRAY['꽝이지롱~'], token_hash text NOT NULL DEFAULT '', last_sync timestamptz); INSERT INTO weflab_config(id) VALUES(1) ON CONFLICT DO NOTHING; CREATE TABLE IF NOT EXISTS weflab_imports(idx text PRIMARY KEY, viewer_id text NOT NULL, name text NOT NULL, description text NOT NULL, record_id bigint, imported_at timestamptz DEFAULT now(), undone boolean DEFAULT false); ALTER TABLE weflab_config ADD COLUMN IF NOT EXISTS diagnostics jsonb; ALTER TABLE weflab_config ADD COLUMN IF NOT EXISTS mappings jsonb NOT NULL DEFAULT '[]'; ALTER TABLE weflab_imports ADD COLUMN IF NOT EXISTS effect_changed boolean NOT NULL DEFAULT false; CREATE TABLE IF NOT EXISTS weflab_double(viewer_id text PRIMARY KEY, name text NOT NULL, updated_at timestamptz DEFAULT now()); CREATE INDEX IF NOT EXISTS weflab_imports_active_time_idx ON weflab_imports(imported_at,idx) WHERE imported_at IS NOT NULL`)}
// Keep the primary key in its original table so even replayed/rolled-back
// importer versions cannot register old donations again. Strip only log fields.
const HISTORY_DAYS=30;
const HISTORY_BATCH=500;
const HISTORY_INTERVAL_MS=6*60*60*1000;
async function compactHistory(pool){
 let total=0;
 // Work in small committed batches; do not touch actual reputation/double records.
 while(true){
  const result=await pool.query(`WITH expired AS (
   SELECT idx FROM weflab_imports
   WHERE imported_at < now() - ($1::int * interval '1 day')
   ORDER BY imported_at,idx
   LIMIT $2 FOR UPDATE SKIP LOCKED
  )
  UPDATE weflab_imports AS h
  SET viewer_id='',name='',description='',record_id=NULL,imported_at=NULL,undone=false,effect_changed=false
  FROM expired WHERE h.idx=expired.idx`,[HISTORY_DAYS,HISTORY_BATCH]);
  total+=result.rowCount;
  if(result.rowCount<HISTORY_BATCH)return total;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
}
function startHistoryMaintenance(pool){
 let working=false;
 const run=async()=>{
  if(working)return;
  working=true;
  try{const count=await compactHistory(pool);if(count)console.log('[WEFLAB_HISTORY] compacted='+count)}
  catch(e){console.error('[WEFLAB_HISTORY] cleanup failed:',e.code||'error')}
  finally{working=false}
 };
 void run();
 const timer=setInterval(run,HISTORY_INTERVAL_MS);
 timer.unref();
 return timer;
}

const validLabel=x=>typeof x==='string'&&x.trim()&&x.length<=200&&!/[,，\n\r＊*]/.test(x);
const doubleLabel=x=>norm(x).replace(/\p{Extended_Pictographic}|\uFE0F|\s/gu,'').replace(/[!！]/g,'').match(/^다음룰렛(?:2배|두배)$/)!==null;
function parseDetailed(r){
 const fail=reason=>({reason});
 if(!r||typeof r!=='object')return fail('invalidRow');
 if(!/^\d{1,30}$/.test(String(r.idx)))return fail('invalidIdx');
 if(typeof r.id!=='string'||!r.id.trim()||r.id.trim().length>100)return fail('invalidId');
 if(typeof r.name!=='string'||!r.name.trim()||r.name.trim().length>100)return fail('invalidName');
 let time=String(r.create_time??'').trim();
 if(/^\d{10}(?:\d{3})?$/.test(time)){const ms=Number(time)*(time.length===10?1000:1);time=new Date(ms+32400000).toISOString().slice(0,19).replace('T',' ')}
 else if(/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/.test(time)){const ms=Date.parse(time.replace(' ','T'));if(!Number.isFinite(ms))return fail('invalidTime');time=new Date(ms+32400000).toISOString().slice(0,19).replace('T',' ')}
 else time=time.replace('T',' ').replace(/\.\d+$/,'');
 if(!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time)||!Number.isFinite(Date.parse(time.replace(' ','T')+'+09:00')))return fail('invalidTime');
 let list=r.list;
 if(typeof list==='string'){if(!list.trim())list=null;else try{list=JSON.parse(list)}catch{return fail('invalidList')}}
 if(list==null||list===''||Array.isArray(list)&&!list.length)list=[[r.roulette]];
 if(!Array.isArray(list)||list.length>500)return fail('invalidList');
 const labels=list.map(p=>Array.isArray(p)?p[0]:typeof p==='string'?p:null);
 if(!labels.every(validLabel))return fail('invalidLabel');
 return {row:{idx:String(r.idx),id:r.id.trim().toLowerCase(),name:r.name.trim(),labels:labels.map(p=>p.trim()).reverse(),time}};
}
function parse(r){return parseDetailed(r).row||null}
function apply(labels,pending,mappings,excluded){const counts=new Map(),map=new Map(mappings.map(([a,b])=>[norm(a),b]));let effectChanged=false;for(const raw of labels){const label=map.get(norm(raw))||raw;if(doubleLabel(raw)||doubleLabel(label)){pending=true;effectChanged=true;continue}const qty=pending?2:1;if(pending)effectChanged=true;pending=false;if(excluded.includes(norm(raw))||excluded.includes(norm(label)))continue;const key=norm(label),old=counts.get(key);counts.set(key,{label:old?.label||label,qty:(old?.qty||0)+qty})}return {pending,effectChanged,description:[...counts.values()].map(p=>p.label+'*'+p.qty).join('\n')}}
function install(app,pool,auth,notify){const wrap=f=>async(req,res)=>{try{await f(req,res)}catch(e){console.error('Weflab operation failed',e.code||'error');res.status(500).json({error:'연동 처리 실패'})}};
app.get('/api/weflab/settings',auth,wrap(async(req,res)=>{const {rows:[c]}=await pool.query('SELECT enabled,since,excluded,mappings,last_sync,diagnostics,token_hash<>\'\' AS paired FROM weflab_config WHERE id=1');const h=await pool.query('SELECT idx,name,viewer_id,description,imported_at,undone,effect_changed FROM weflab_imports WHERE imported_at >= now() - ($1::int * interval \'1 day\') ORDER BY imported_at DESC,idx DESC LIMIT 50',[HISTORY_DAYS]);const d=await pool.query('SELECT viewer_id,name FROM weflab_double ORDER BY updated_at DESC');res.json({...c,history:h.rows,doubles:d.rows,historyRetentionDays:HISTORY_DAYS})}));
app.put('/api/weflab/settings',auth,wrap(async(req,res)=>{const b=req.body;if(!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(b.since||'')||!Array.isArray(b.excluded))return res.status(400).json({error:'시작 날짜와 시간을 확인하세요'});if(!Array.isArray(b.mappings)||b.mappings.length>300||!b.mappings.every(p=>Array.isArray(p)&&p.length===2&&p.every(validLabel))||new Set(b.mappings.map(p=>norm(p[0]))).size!==b.mappings.length)return res.status(400).json({error:'매칭 이름 또는 중복 항목을 확인하세요'});await pool.query('UPDATE weflab_config SET enabled=$1,since=$2,excluded=$3,mappings=$4 WHERE id=1',[b.enabled===true,b.since,b.excluded.slice(0,100).map(x=>String(x).slice(0,200)),JSON.stringify(b.mappings.map(p=>p.map(x=>x.trim())))]);res.json({ok:true})}));
app.post('/api/weflab/pair',auth,wrap(async(req,res)=>{const token=crypto.randomBytes(32).toString('hex');await pool.query('UPDATE weflab_config SET token_hash=$1 WHERE id=1',[hash(token)]);res.json({token})}));
app.post('/api/weflab/revoke',auth,wrap(async(req,res)=>{await pool.query("UPDATE weflab_config SET token_hash='',enabled=false WHERE id=1");res.json({ok:true})}));
app.post('/api/weflab/import',wrap(async(req,res)=>{const token=req.get('X-Weflab-Key')||'';if(!/^[a-f0-9]{64}$/.test(token))return res.status(401).json({error:'연동 키 필요'});if(!Array.isArray(req.body.rows)||req.body.rows.length>500)return res.status(400).json({error:'잘못된 데이터'});const db=await pool.connect();let added=0,skipped=0;const diag={received:req.body.rows.length,invalid:0,before:0,duplicate:0,excluded:0,effectOnly:0,added:0};try{await db.query('BEGIN');const {rows:[c]}=await db.query('SELECT * FROM weflab_config WHERE id=1 FOR UPDATE');if(c.token_hash!==hash(token)||!c.enabled){await db.query('ROLLBACK');return res.status(403).json({error:'연동 중지 또는 키 불일치'})}const parsed=req.body.rows.map(parseDetailed);for(const p of parsed)if(p.reason)diag[p.reason]=(diag[p.reason]||0)+1;const rows=parsed.map(p=>p.row).filter(Boolean).sort((a,b)=>a.time.localeCompare(b.time)||(BigInt(a.idx)<BigInt(b.idx)?-1:BigInt(a.idx)>BigInt(b.idx)?1:0));diag.invalid=req.body.rows.length-rows.length;skipped+=diag.invalid;for(const r of rows){if(!r.id||!r.name){diag.invalid++;skipped++;continue}if(r.time<c.since){diag.before++;skipped++;continue}const a=await db.query('INSERT INTO weflab_imports(idx,viewer_id,name,description) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING idx',[r.idx,r.id,r.name,'']);if(!a.rowCount){diag.duplicate++;skipped++;continue}const d=await db.query('SELECT 1 FROM weflab_double WHERE viewer_id=$1',[r.id]);const result=apply(r.labels,!!d.rowCount,c.mappings,c.excluded.map(norm));if(result.pending)await db.query('INSERT INTO weflab_double(viewer_id,name) VALUES($1,$2) ON CONFLICT(viewer_id) DO UPDATE SET name=EXCLUDED.name,updated_at=now()',[r.id,r.name]);else if(d.rowCount)await db.query('DELETE FROM weflab_double WHERE viewer_id=$1',[r.id]);let record=null;if(result.description){const q=await db.query('INSERT INTO reputation_records(name,viewer_id,description,count) VALUES($1,$2,$3,1) RETURNING id',[r.name,r.id,result.description]);record=q.rows[0].id;added++;diag.added++}else {skipped++;if(result.effectChanged)diag.effectOnly++;else diag.excluded++;}await db.query('UPDATE weflab_imports SET record_id=$1,description=$2,effect_changed=$3 WHERE idx=$4',[record,result.description,result.effectChanged,r.idx])}await db.query('UPDATE weflab_config SET last_sync=now(),diagnostics=$1 WHERE id=1',[JSON.stringify(diag)]);await db.query('COMMIT')}catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}if(added)notify({kind:'reputation'});res.json({added,skipped,diagnostics:diag})}));
app.post('/api/weflab/double',auth,wrap(async(req,res)=>{const id=String(req.body.viewerId||'').trim().toLowerCase(),name=String(req.body.name||'').trim();if(!id||id.length>100||name.length>100||typeof req.body.enabled!=='boolean')return res.status(400).json({error:'아이디를 확인하세요'});const db=await pool.connect();try{await db.query('BEGIN');await db.query('SELECT id FROM weflab_config WHERE id=1 FOR UPDATE');if(req.body.enabled)await db.query('INSERT INTO weflab_double(viewer_id,name) VALUES($1,$2) ON CONFLICT(viewer_id) DO UPDATE SET name=EXCLUDED.name,updated_at=now()',[id,name||id]);else await db.query('DELETE FROM weflab_double WHERE viewer_id=$1',[id]);await db.query('COMMIT');res.json({ok:true})}catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}}));
app.post('/api/weflab/undo',auth,wrap(async(req,res)=>{const db=await pool.connect();try{await db.query('BEGIN');const {rows:[r]}=await db.query('SELECT * FROM weflab_imports WHERE idx=$1 AND imported_at >= now() - ($2::int * interval \'1 day\') FOR UPDATE',[String(req.body.idx),HISTORY_DAYS]);if(!r||r.undone||!r.record_id||r.effect_changed){await db.query('ROLLBACK');return res.status(409).json({error:'취소할 기록 없음'})}const p=await db.query('SELECT 1 FROM reputation_progress WHERE viewer_key=$1 AND completed>0',['id:'+r.viewer_id]);const q=await db.query('SELECT * FROM reputation_records WHERE id=$1 FOR UPDATE',[r.record_id]);const v=q.rows[0];if(p.rowCount||!v||v.description!==r.description||v.name!==r.name||v.viewer_id!==r.viewer_id||v.count!==1){await db.query('ROLLBACK');return res.status(409).json({error:'수정 또는 완료된 기록은 수동으로 조정하세요'})}await db.query('DELETE FROM reputation_records WHERE id=$1',[r.record_id]);await db.query('UPDATE weflab_imports SET undone=true WHERE idx=$1',[r.idx]);await db.query('COMMIT');notify({kind:'reputation'});res.json({ok:true})}catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}}));}
module.exports={init,install,parse,parseDetailed,apply,compactHistory,startHistoryMaintenance};
