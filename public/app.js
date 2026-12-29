'use strict';
const $=s=>document.querySelector(s);
const state={profile:{},restImage:"",schedule:[],entries:[],admin:false,page:'home',week:weekStart(new Date()),month:new Date(new Date().getFullYear(),new Date().getMonth(),1)};
let selectedOutfitType='의상';
const weekdays=['월','화','수','목','금','토','일'];
function weekStart(d){const n=new Date(d.getFullYear(),d.getMonth(),d.getDate());n.setDate(n.getDate()-(n.getDay()+6)%7);return n}
function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x}
function dateKey(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function dateShort(d){return `${d.getMonth()+1}.${String(d.getDate()).padStart(2,'0')}`}
function showToast(message){const t=$('#toast');t.textContent=message;t.style.display='block';clearTimeout(showToast.t);showToast.t=setTimeout(()=>t.style.display='none',3500)}
async function api(url,opts={}){const r=await fetch(url,{credentials:'same-origin',headers:{'Content-Type':'application/json'},...opts});let j={};try{j=await r.json()}catch{}if(!r.ok)throw new Error(j.error||'요청에 실패했습니다.');return j}
let refreshInFlight=null;
let refreshQueued=false;
let localWritePending=0;
// SSE carries the saved record, so do not reload the entire database on every edit.
let refreshStartedAt=0;
let lastLiveChangeAt=0;
function applyChange(change){
 if(!change||typeof change!=='object')return false;
 if(change.kind==='profile'&&change.profile){state.profile=change.profile;renderProfile();return true}
 if(change.kind==='rest-image'&&typeof change.restImage==='string'){state.restImage=change.restImage;renderMonth();return true}
 if(change.kind==='schedule'&&typeof change.date==='string'){
  state.schedule=state.schedule.filter(s=>String(s.id)!==String(change.item?.id??change.id));
  if(change.item)state.schedule.push(change.item);
  renderWeek();renderMonth();return true;
 }
 if(change.kind==='reputation'){window.repUI?.load();return true}
 if(change.kind==='entry'){
  const id=String(change.item?.id??change.id??'');if(!id)return false;
  state.entries=state.entries.filter(e=>String(e.id)!==id);
  if(change.item)state.entries.unshift(change.item);
  renderEntries();return true;
 }
 return false;
}
async function refresh(){
 if(refreshInFlight){refreshQueued=true;return refreshInFlight}
 refreshInFlight=(async()=>{
  const started=Date.now();
  refreshStartedAt=started;
  const data=await api('/api/state',{cache:'no-store'});
  // An SSE change received while this request was running is newer than its snapshot.
  if(lastLiveChangeAt>started){refreshQueued=true;return}
  Object.assign(state,data);document.body.classList.toggle('is-admin',state.admin);render();
 })();
 try{await refreshInFlight}finally{
  refreshInFlight=null;
  if(refreshQueued){refreshQueued=false;queueMicrotask(()=>refresh().catch(e=>console.warn('갱신 실패:',e)))}
 }
}
let updateTimer;
function scheduleRefresh(){clearTimeout(updateTimer);updateTimer=setTimeout(()=>refresh().catch(e=>console.warn('자동 갱신 실패:',e)),100)}
if(typeof EventSource!=='undefined'){
 const live=new EventSource('/api/events');
 let openedOnce=false;
 live.addEventListener('update',event=>{
  try{
   const change=JSON.parse(event.data);
   lastLiveChangeAt=Date.now();
   // Apply the event immediately, including while this tab is saving.
   // The old code did a costly full /api/state reload for every local edit.
   if(!applyChange(change))scheduleRefresh();
  }catch(e){console.warn('실시간 이벤트 처리 실패:',e);scheduleRefresh()}
 });
 live.addEventListener('open',()=>{
  // Only re-sync on reconnection, not on the initial SSE connection.
  if(openedOnce)scheduleRefresh();
  openedOnce=true;
 });
}
// Safety net for missed events; SSE itself updates the UI without polling.
setInterval(()=>{if(!document.hidden)scheduleRefresh()},300000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-refreshStartedAt>60000)scheduleRefresh()});
async function saveChange(url,opts,changeFromResult){
 localWritePending++;
 try{const result=await api(url,opts);const change=changeFromResult(result);if(!applyChange(change))await refresh();return result}
 finally{localWritePending--}
}

function render(){renderProfile();renderWeek();renderMonth();renderEntries();window.repUI?.render()}
function renderProfile(){const p=state.profile;$('#profileName').textContent=p.name||'챠릴';$('#profileSubtitle').textContent=p.subtitle||'Charil';const defaultPhoto='/assets/profile-sample.webp';const photo=p.photo||defaultPhoto;if($('#portrait').getAttribute('src')!==photo)$('#portrait').src=photo;$('#portrait').closest('.portrait-panel').classList.toggle('default-portrait',photo===defaultPhoto);for(const el of document.querySelectorAll('[data-profile]'))el.textContent=p[el.dataset.profile]||''}
function scheduleTime(s){const m=(s.time||'').match(/(오전|오후)?\s*(\d{1,2})\s*(?:시|:)\s*(\d{1,2})?/);if(!m)return 9999;let h=+m[2];if(m[1]==='오후'&&h<12)h+=12;if(m[1]==='오전'&&h===12)h=0;return h*60+(+m[3]||0)}
function schedulesFor(d){return state.schedule.filter(s=>s.date===dateKey(d)).sort((a,b)=>scheduleTime(a)-scheduleTime(b)||Number(a.id)-Number(b.id))}
function scheduleFor(d){return schedulesFor(d)[0]}
function weekRow(d,i){const events=schedulesFor(d),s=events[0];const row=document.createElement('div');row.className='week-row'+(i===6?' sunday':'')+(!s?' empty':'');const day=document.createElement('span');day.className='day';day.textContent=weekdays[i];const date=document.createElement('span');date.className='date';date.textContent=dateShort(d);const title=document.createElement('span');title.className='activity';title.textContent=s?events.map(x=>`${icon(x.category)} ${x.title||x.category}`).join(" / "):'—';const time=document.createElement('span');time.className='time';time.textContent=events.map(x=>x.time).filter(Boolean).join(', ');row.append(day,date,title,time);row.title=events.map(x=>x.detail||'').join('\n');return row}
function icon(cat){return {방송:'',게임:'',소통:'',휴방:'',기타:''}[cat]||'☆'}
function renderWeek(){const a=state.week,b=addDays(a,6);$('#weekLabel').textContent=`${dateShort(a)} ~ ${dateShort(b)}`;const home=$('#homeWeek');home.replaceChildren();for(let i=0;i<7;i++){const d=addDays(a,i),s=scheduleFor(d);home.append(weekRow(d,i));}}
function schedulePhoto(event,className){
 const img=document.createElement('img');img.className=className;img.src=state.restImage;img.alt=event.title||'휴방';img.loading='lazy';img.decoding='async';return img;
}
// Format only unambiguous Korean AM/PM times for the compact calendar badge.
function monthTimeLabel(value){
 const time=String(value||'').trim();
 const match=time.match(/^(오전|오후)\s*(\d{1,2})(?:\s*시(?:\s*(\d{1,2})\s*분?)?|\s*:\s*(\d{2}))$/);
 if(!match)return time;
 const h=Number(match[2]),m=Number(match[3]||match[4]||0);
 if(h<1||h>12||m>59)return time;
 return (match[1]==='오후'?'PM ':'AM ')+h+':'+String(m).padStart(2,'0');
}
function renderMonth(){
 const m=state.month,year=m.getFullYear(),month=m.getMonth();
 $('#monthLabel').textContent=`${year}년 ${month+1}월`;
 const root=$('#monthGrid');root.replaceChildren();
 const first=new Date(year,month,1).getDay();
 const days=new Date(year,month+1,0).getDate();
 const total=Math.ceil((first+days)/7)*7;
 const today=dateKey(new Date());
 for(let i=0;i<total;i++){
  const d=new Date(year,month,i-first+1),key=dateKey(d),current=d.getMonth()===month;
  const events=current?schedulesFor(d):[];
  const hasRestImage=!!state.restImage&&events.some(event=>event.category==='휴방');
  const btn=document.createElement('button');btn.type='button';
  btn.className='month-day'+(current?'':' outside')+(key===today?' today':'')+(i%7===0?' sunday':'')+(events.length?' has-event':'');
  btn.setAttribute('aria-label',`${key}${events.length?' '+events.map(e=>e.category==='휴방'&&state.restImage?'휴뱅':[e.time,e.title||e.category,e.detail].filter(Boolean).join(' ')).join(', '):''}`);
  const number=document.createElement('span');number.className='month-number';number.textContent=d.getDate();btn.append(number);
  for(const event of events){
   const tag=document.createElement('span');tag.className='month-event';tag.dataset.category=event.category;
   const timeLabel=monthTimeLabel(event.time);
   if(timeLabel){const t=document.createElement('small');t.className='month-time';t.textContent=timeLabel;tag.append(t)}
   const labelText=document.createElement('span');labelText.className='month-event-title';labelText.textContent=`${icon(event.category)} ${event.title||event.category}`.trim();tag.append(labelText);
   const detailText=String(event.detail||'').trim();
   if(detailText){const detail=document.createElement('small');detail.className='month-event-detail';detail.textContent=detailText;tag.append(detail)}
   const isRestPhoto=event.category==='휴방'&&!!state.restImage;
   if(isRestPhoto){
    const frame=document.createElement('span');frame.className='month-rest-photo';
    const img=schedulePhoto(event,'month-event-image');img.alt='';
    const veil=document.createElement('span');veil.className='month-rest-veil';veil.setAttribute('aria-hidden','true');
    const label=document.createElement('span');label.className='month-rest-label';label.textContent='휴뱅';
    img.addEventListener('error',()=>frame.replaceWith(tag),{once:true});
    frame.append(img,veil,label);btn.append(frame);
   }else btn.append(tag);
  }
  if(current&&state.admin&&!hasRestImage){const add=document.createElement('span');add.className='month-add';add.textContent='+ 일정 추가';btn.append(add)}
  if(current)btn.onclick=()=>openCalendarDay(d);
  else btn.onclick=()=>{state.month=new Date(d.getFullYear(),d.getMonth(),1);renderMonth()};
  root.append(btn)
 }
}
function openCalendarDay(d){const events=schedulesFor(d);if(!events.length&&!state.admin){modal(`${dateKey(d)} 일정`,'<p class="calendar-empty">등록된 일정이 없습니다.</p>');return}modal(`${dateKey(d)} 일정`,`<div id="dayEvents" class="calendar-event-list"></div>${state.admin?'<div class="modal-actions"><button class="primary" id="addSchedule">+ 일정 추가</button></div>':''}`);const root=$('#dayEvents');if(!events.length){root.textContent='등록된 일정이 없습니다.'}for(const event of events){const card=document.createElement('div');card.className='calendar-event-detail';const cat=document.createElement('strong');cat.textContent=event.category;const title=document.createElement('h3');title.textContent=event.title||event.category;const time=document.createElement('p');time.textContent=event.time||'시간 미정';const detail=document.createElement('p');detail.textContent=event.detail||'상세 내용이 없습니다.';card.append(cat,title,time,detail);if(event.category==='휴방'&&state.restImage)card.append(schedulePhoto(event,'schedule-detail-image'));if(state.admin){const edit=document.createElement('button');edit.className='small-action';edit.textContent='수정';edit.onclick=()=>openSchedule(d,event);card.append(edit)}root.append(card)}if(state.admin)$('#addSchedule').onclick=()=>openSchedule(d,null)}
function renderEntries(){for(const section of ['notice','outfit']){const root=$('#'+section+'List');root.replaceChildren();const entries=state.entries.filter(e=>e.section===section&&(section!=='outfit'||(e.outfit_type||'의상')===selectedOutfitType));if(section==='outfit')entries.sort((a,b)=>{const byDate=new Date(a.created_at).getTime()-new Date(b.created_at).getTime();if(byDate)return byDate;const ai=BigInt(a.id),bi=BigInt(b.id);return ai<bi?-1:ai>bi?1:0});if(!entries.length){const empty=document.createElement('p');empty.className='empty-message';empty.textContent='아직 등록된 내용이 없어요.';root.append(empty);continue}for(const e of entries){const card=document.createElement('article');card.className='entry-card';if(e.image){const img=document.createElement('img');img.src=e.image;img.loading='lazy';img.decoding='async';img.alt=e.title;card.append(img)}const title=document.createElement('h3');title.textContent=e.title;card.append(title);if(e.body){const body=document.createElement('p');body.textContent=e.body;card.append(body)}if(section==='notice'){const time=document.createElement('small');time.className='muted';time.textContent=new Date(e.created_at).toLocaleDateString('ko-KR');card.append(time)}if(state.admin){const actions=document.createElement('div');actions.className='entry-actions';const edit=document.createElement('button');edit.className='small-action';edit.textContent='수정';edit.onclick=()=>openEntry(section,e);const del=document.createElement('button');del.className='small-action danger';del.textContent='삭제';del.onclick=async()=>{if(!confirm('이 항목을 삭제할까요?'))return;try{await saveChange('/api/entries/'+e.id,{method:'DELETE'},r=>({kind:'entry',id:r.id,item:null}));showToast('삭제했어요.')}catch(x){showToast(x.message)}};actions.append(edit,del);card.append(actions)}root.append(card)}}}
function navigate(page){if(!['home','schedule','notice','outfit','reputation'].includes(page))page='home';state.page=page;document.querySelectorAll('.page').forEach(x=>x.classList.toggle('active',x.id===page));document.querySelectorAll('[data-page]').forEach(x=>x.classList.toggle('active',x.dataset.page===page));window.scrollTo({top:0,behavior:'smooth'})}
function modal(title,html){$('#modalTitle').textContent=title;$('#modalBody').innerHTML=html;$('#modal').hidden=false;$('#modal').querySelector('input,button,select')?.focus()}
function closeModal(){$('#modal').hidden=true;$('#modalBody').replaceChildren()}
function field(label,id,type='text'){return `<label class="field">${label}<input id="${id}" type="${type}"></label>`}
function fileToData(file,maxMB=2.4){return new Promise((resolve,reject)=>{if(!file)return resolve(null);if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type))return reject(new Error('JPG, PNG, WEBP, GIF만 업로드할 수 있어요.'));if(file.size>maxMB*1024*1024)return reject(new Error(`이미지는 ${maxMB}MB 이하로 선택해 주세요.`));const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('이미지를 읽지 못했습니다.'));reader.readAsDataURL(file)})}
function openLogin(){if(state.admin){modal('관리자 모드',`<p>관리자로 로그인되어 있어요.</p><div class="modal-actions"><button class="primary" id="weflabSettings">위플랩 연동</button><button class="primary" id="editProfile">프로필 수정</button><button class="primary danger" id="logout">로그아웃</button></div>`);$('#weflabSettings').onclick=()=>window.openWeflab();$('#editProfile').onclick=openProfile;$('#logout').onclick=async()=>{try{await api('/api/logout',{method:'POST'});closeModal();await refresh();showToast('로그아웃했어요.')}catch(e){showToast(e.message)}};return}modal('관리자 로그인',`<form id="loginForm">${field('관리자 비밀번호','password','password')}<div class="modal-actions"><button class="primary" type="submit">로그인</button></div></form>`);$('#loginForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/login',{method:'POST',body:JSON.stringify({password:$('#password').value})});closeModal();await refresh();showToast('로그인했어요.');openProfile()}catch(x){showToast(x.message)}}}
function openProfile(){if(!state.admin)return;const fields=[['name','이름'],['subtitle','영문 표기'],['birthday','생일'],['firstBroadcast','첫 방송일'],['mbti','MBTI'],['fixedTime','고정 방송 시간'],['broadcastDays','방송 요일'],['likes','좋아하는 것']];modal('프로필 수정',`<form id="profileForm">${fields.map(([k,label])=>field(label,'p_'+k)).join('')}<label class="field">프로필 사진 (JPG/PNG/WEBP/GIF, 최대 10MB)<input id="p_file" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label><p class="hint">사진을 선택하지 않으면 기존 사진을 유지합니다.</p><div class="modal-actions"><button type="submit" class="primary">저장</button></div></form>`);for(const [k] of fields)$('#p_'+k).value=state.profile[k]||'';$('#profileForm').onsubmit=async e=>{e.preventDefault();try{const p={...state.profile};for(const [k] of fields)p[k]=$('#p_'+k).value;const f=$('#p_file').files[0];if(f)p.photo=await fileToData(f,10);await saveChange('/api/profile',{method:'PUT',body:JSON.stringify(p)},r=>({kind:'profile',profile:r.profile}));closeModal();showToast('프로필을 저장했어요.')}catch(x){showToast(x.message)}}}
function openRestImage(){
 if(!state.admin)return;
 modal('휴뱅 이미지 설정',`<form id="restImageForm"><p class="hint">등록한 사진은 모든 휴방 일정에 자동 적용됩니다. 교체하면 기존 휴방 날짜도 한꺼번에 변경됩니다.</p><label class="field">공통 이미지 (최대 10MB)<input id="restFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label><img id="restPreview" class="schedule-photo-preview" alt="휴뱅 공통 이미지" hidden><p id="restEmpty" class="hint">등록된 사진이 없습니다. 기존 글자 표시가 유지됩니다.</p><div class="modal-actions"><button type="button" id="restRemove" class="primary danger">사진 제거</button><button type="submit" class="primary">저장</button></div></form>`);
 const form=$('#restImageForm'),file=$('#restFile'),preview=$('#restPreview'),empty=$('#restEmpty'),remove=$('#restRemove');
 let existing=state.restImage,removeRequested=false,previewRequest=0;
 function showPreview(src){preview.hidden=!src;empty.hidden=!!src;remove.hidden=!src;if(src)preview.src=src;else preview.removeAttribute('src')}
 showPreview(existing);
 file.onchange=async()=>{
  const seq=++previewRequest,f=file.files[0];
  if(!f){showPreview(removeRequested?'':existing);return}
  try{const src=await fileToData(f,10);if(seq===previewRequest)showPreview(src)}
  catch(x){if(seq===previewRequest){file.value='';showPreview(removeRequested?'':existing);showToast(x.message)}}
 };
 remove.onclick=()=>{previewRequest++;removeRequested=true;file.value='';showPreview('')};
 form.onsubmit=async e=>{
  e.preventDefault();const submit=e.currentTarget.querySelector('[type="submit"]');if(submit.disabled)return;submit.disabled=true;
  try{
   const f=file.files[0];
   if(!f&&!removeRequested){closeModal();return}
   const image=f?await fileToData(f,10):'';
   await saveChange('/api/schedule/rest-image',{method:'PUT',body:JSON.stringify({image})},r=>({kind:'rest-image',restImage:r.restImage}));
   closeModal();showToast(image?'휴뱅 공통 이미지를 저장했어요.':'휴뱅 공통 이미지를 제거했어요.');
  }catch(x){showToast(x.message)}finally{submit.disabled=false}
 };
}
function openSchedule(d,s){
 if(!state.admin)return;
 modal(`${dateKey(d)} 일정 ${s?'수정':'추가'}`,`<form id="scheduleForm"><label class="field">종류<select id="s_category"><option>방송</option><option>게임</option><option>소통</option><option>휴방</option><option>기타</option></select></label>${field('일정 제목','s_title')}${field('시간 (예: 오후 5시)','s_time')}<label class="field">상세 내용<textarea id="s_detail"></textarea></label><div id="s_restPreview" hidden><img id="s_preview" class="schedule-photo-preview" alt="자동 적용되는 휴뱅 이미지" hidden><p id="s_restHint" class="hint"></p></div><div class="modal-actions">${s?'<button type="button" class="primary danger" id="deleteSchedule">삭제</button>':''}<button type="button" class="primary" id="backDay">목록</button><button type="submit" class="primary">저장</button></div></form>`);
 $('#backDay').onclick=()=>openCalendarDay(d);
 const category=$('#s_category'),preview=$('#s_preview'),fields=$('#s_restPreview'),hint=$('#s_restHint');
 category.value=s?.category||'방송';$('#s_title').value=s?.title||'';$('#s_time').value=s?.time||'';$('#s_detail').value=s?.detail||'';
 function toggleFields(){
  fields.hidden=category.value!=='휴방';
  preview.hidden=!state.restImage;if(state.restImage)preview.src=state.restImage;else preview.removeAttribute('src');
  hint.textContent=state.restImage?'저장하면 등록된 휴뱅 이미지가 자동 적용됩니다.':'공통 이미지가 없으면 글자로 표시됩니다. 일정표의 휴뱅 이미지 설정에서 등록할 수 있어요.';
 }
 toggleFields();category.onchange=toggleFields;
 if(s)$('#deleteSchedule').onclick=async()=>{if(!confirm('이 일정 하나를 삭제할까요?'))return;try{await saveChange('/api/schedule/item/'+s.id,{method:'DELETE'},r=>({kind:'schedule',date:r.date,id:r.id,item:null}));openCalendarDay(d);showToast('삭제했어요.')}catch(e){showToast(e.message)}};
 $('#scheduleForm').onsubmit=async e=>{
  e.preventDefault();const submit=e.currentTarget.querySelector('[type="submit"]');if(submit.disabled)return;submit.disabled=true;
  try{
   const data={category:category.value,title:$('#s_title').value,time:$('#s_time').value,detail:$('#s_detail').value};
   await saveChange(s?'/api/schedule/item/'+s.id:'/api/schedule/'+dateKey(d),{method:s?'PUT':'POST',body:JSON.stringify(data)},r=>({kind:'schedule',date:dateKey(d),item:r.item}));
   openCalendarDay(d);showToast('일정을 저장했어요.');
  }catch(x){showToast(x.message)}finally{submit.disabled=false}
 };
}
function openEntry(section,entry){if(!state.admin)return;const labels={notice:'공지사항',outfit:'의상',reputation:'업보'};modal(`${labels[section]} ${entry?'수정':'추가'}`,`<form id="entryForm">${section==='outfit'?'<label class="field">분류<select id="e_outfit_type"><option value="의상">의상</option><option value="헤어">헤어</option></select></label>':''}${field('제목','e_title')}<label class="field">내용<textarea id="e_body" rows="5"></textarea></label><label class="field">사진 (선택, 최대 10MB)<input id="e_file" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label><p class="hint">사진을 선택하지 않으면 기존 사진을 유지합니다.</p><div class="modal-actions"><button type="submit" class="primary">저장</button></div></form>`);if(section==='outfit')$('#e_outfit_type').value=entry?.outfit_type||selectedOutfitType;$('#e_title').value=entry?.title||'';$('#e_body').value=entry?.body||'';$('#entryForm').onsubmit=async e=>{e.preventDefault();try{const f=$('#e_file').files[0];const data={section,outfit_type:section==='outfit'?$('#e_outfit_type').value:'의상',title:$('#e_title').value,body:$('#e_body').value,image:f?await fileToData(f,10):entry?.image||''};await saveChange(entry?'/api/entries/'+entry.id:'/api/entries',{method:entry?'PUT':'POST',body:JSON.stringify(data)},r=>({kind:'entry',item:r.item}));closeModal();showToast('저장했어요.')}catch(x){showToast(x.message)}}}
for(const btn of document.querySelectorAll('[data-outfit-type]'))btn.onclick=()=>{selectedOutfitType=btn.dataset.outfitType;document.querySelectorAll('[data-outfit-type]').forEach(x=>{const active=x.dataset.outfitType===selectedOutfitType;x.classList.toggle('active',active);x.setAttribute('aria-pressed',String(active))});renderEntries()};
for(const btn of document.querySelectorAll('[data-page]'))btn.onclick=()=>navigate(btn.dataset.page);
for(const btn of document.querySelectorAll('[data-add]'))btn.onclick=()=>openEntry(btn.dataset.add);
$('#restImageChange').onclick=openRestImage;$('#adminTrigger').onclick=openLogin;$('#closeModal').onclick=closeModal;$('#modal').onclick=e=>{if(e.target===$('#modal'))closeModal()};document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#modal').hidden)closeModal()});
for(const [id,offset] of [['prevWeek',-7],['nextWeek',7]])$('#'+id).onclick=()=>{state.week=addDays(state.week,offset);renderWeek()};
for(const [id,offset] of [['prevMonth',-1],['nextMonth',1]])$('#'+id).onclick=()=>{state.month=new Date(state.month.getFullYear(),state.month.getMonth()+offset,1);renderMonth()};
$('#todayMonth').onclick=()=>{const d=new Date();state.month=new Date(d.getFullYear(),d.getMonth(),1);renderMonth()};
refresh().catch(e=>showToast('서버 연결 오류: '+e.message));
