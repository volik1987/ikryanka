'use strict';
/* Икрянка — PWA: оценка «самка форели с икрой» по фото с витрины.
   Движки: ai — визуальная нейросеть через OpenAI-совместимый API; rules — чеклист признаков (офлайн, без API).
   Каждое фото + прогноз + итог после разделки хранится в IndexedDB и экспортируется JSON'ом — это заготовка датасета
   для обучения собственной модели. В прототипе её нет: нейросеть оценивает по общим признакам, без обучения на форели. */

// ── утилиты ──
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>[...r.querySelectorAll(s)];
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=p=>p==null?'—':Math.round(clamp(p,0,1)*100)+'%';
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const fmtDate=iso=>new Date(iso).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const MONTHS=['январе','феврале','марте','апреле','мае','июне','июле','августе','сентябре','октябре','ноябре','декабре'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
class AppError extends Error{constructor(kind,message,detail){super(message);this.kind=kind;this.detail=detail}}

const I={
  back:'<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  history:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4"/><path d="M12 7v5l3 2"/></svg>',
  gear:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.2"/><circle cx="8" cy="16" r="2.2"/></svg>',
  image:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="8.5" cy="10" r="1.6" fill="currentColor" stroke="none"/><path d="M4.5 17.5l5-5 4 4 2.5-2.5 3.5 3.5"/></svg>',
  star:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9L12 16.9l-5.3 2.8 1.1-5.9-4.3-4.1 5.9-.8z"/></svg>',
};

// ── признаки: w — вес в чеклисте; «да» = признак самки, «нет» = признак самца ──
const SIGNS=[
  {k:'belly_round',  w:3,  label:'Брюхо округлое и полное',                hint:'Расширено между грудными плавниками и анальным отверстием — главный признак икрянки'},
  {k:'head_small',   w:2,  label:'Голова небольшая, округлая',             hint:'У самки голова меньше и короче, у самца — крупнее и вытянутее'},
  {k:'jaw_no_hook',  w:2,  label:'Нижняя челюсть ровная, без крюка',       hint:'У половозрелого самца на нижней челюсти крючковатый нарост (продавцы его иногда спиливают)'},
  {k:'pale_color',   w:1.5,label:'Окраска бледная, серебристая',           hint:'Самцы обычно темнее и контрастнее, с яркой полосой и пятнами'},
  {k:'straight_back',w:1,  label:'Спина ровная, без горбика',              hint:'У самцов бывает «горбик» в передней части спины'},
  {k:'anal_fin',     w:1,  label:'Анальный плавник с вырезом',             hint:'У самки он с небольшим фигурным вырезом, у самца — ровный'},
  {k:'anal_pink',    w:2,  label:'Анальное отверстие розовое, чуть раскрыто',hint:'Бывает у самки перед нерестом; видно не всегда'},
];
const SIGN_KEYS=SIGNS.map(s=>s.k);
const SEG={yes:'Да',no:'Нет',unknown:'Не видно'};
const TRUTH={roe:'Есть икра',female_no_roe:'Самка без икры',male:'Самец'};
const SUBS={camera:'форель с икрой по фото',result:'результат',rules:'чеклист признаков',history:'история снимков',detail:'снимок',settings:'настройки'};

// ── настройки ──
const LS='ikryanka.settings';
const PRESETS={
  demo:     {name:'Демо (без запроса к нейросети)', baseUrl:'',                                     model:'',                        note:'Показывает, как работает приложение: результат случайный.'},
  vsegpt:   {name:'VseGPT — работает из РФ',         baseUrl:'https://api.vsegpt.ru/v1',            model:'openai/gpt-4o-mini',      note:'Агрегатор: оплата картой РФ. Модель — любая визуальная, уточните список на vsegpt.ru.'},
  openrouter:{name:'OpenRouter',                     baseUrl:'https://openrouter.ai/api/v1',      model:'openai/gpt-4o-mini',      note:'Модель — любая визуальная, в формате «поставщик/модель».'},
  openai:   {name:'OpenAI',                          baseUrl:'https://api.openai.com/v1',          model:'gpt-4o-mini',             note:'Из РФ напрямую недоступен. Модель — любая визуальная.'},
  yandex:   {name:'Яндекс AI Studio — через прокси', baseUrl:'http://localhost:8080/api',          model:'gpt://<каталог>/qwen3.6-35b-a3b', note:'Браузеру Яндекс CORS не отдаёт: запустите server.js с UPSTREAM=https://ai.api.cloud.yandex.net/v1 и впишите ID каталога в поле ниже.'},
  custom:   {name:'Свой OpenAI-совместимый API',     baseUrl:'',                                   model:'',                        note:'Любой эндпоинт с методом /chat/completions и поддержкой картинок.'},
};
const DEFAULTS={engine:'ai',preset:'demo',baseUrl:'',apiKey:'',model:'',folder:''};
let settings=loadSettings();
function loadSettings(){try{return{...DEFAULTS,...JSON.parse(localStorage.getItem(LS)||'{}')}}catch(e){return{...DEFAULTS}}}
function saveSettings(){localStorage.setItem(LS,JSON.stringify(settings))}

// ── IndexedDB: записи {id, createdAt, img(dataURL), preds:{ai?,rules?}, truth, truthAt} ──
const DB=(()=>{let db=null;
  const open=()=>new Promise((res,rej)=>{const r=indexedDB.open('ikryanka',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('records',{keyPath:'id'});
    r.onsuccess=()=>{db=r.result;res()};r.onerror=()=>rej(r.error)});
  const tx=(mode,fn)=>(db?Promise.resolve():open()).then(()=>new Promise((res,rej)=>{const t=db.transaction('records',mode);const q=fn(t.objectStore('records'));
    t.oncomplete=()=>res(q&&q.result);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error||new Error('aborted'))}));
  return{all:()=>tx('readonly',s=>s.getAll()),get:id=>tx('readonly',s=>s.get(id)),put:r=>tx('readwrite',s=>s.put(r)),del:id=>tx('readwrite',s=>s.delete(id)),clear:()=>tx('readwrite',s=>s.clear())};
})();

const state={view:'camera',stack:[],record:null,rulesAnswers:{},detailId:null,lastEngine:'ai',navSeq:0};

// ── промпт для нейросети ──
const SYSTEM_PROMPT=`Ты — ихтиолог и опытный продавец рыбного отдела. По фотографии тушки форели на витрине оцени, насколько вероятно, что это самка с икрой («икрянка»).

Признаки самки с икрой: очертания тела округлые; брюхо полное и широкое между грудными плавниками и анальным отверстием; спина ровная; голова небольшая, короткая, округлая; нижняя челюсть ровная, без крючковатого нароста; окраска бледнее и серебристее, рисунок менее контрастный; анальный плавник с небольшим вырезом; перед нерестом анальное отверстие розовое или красное и чуть раскрыто.
Признаки самца: тело стройнее и вытянутее; голова крупнее и длиннее; у половозрелых на нижней челюсти крючковатый нарост; окраска ярче, темнее и контрастнее; бывает «горбик».
Ограничения: мелкая рыба редко бывает с икрой; икра чаще встречается осенью и ранней весной; полное брюхо бывает и от корма; у замороженной рыбы в глазури, мятой или обрезанной туши признаки плохо видны.

Правила:
- Оценивай только то, что реально видно на фото. Если признак не виден — ставь "unknown".
- Если рыба не целиком в кадре, сильные блики или это не форель — честно снижай вероятность и объясни причину в advice.
- Не завышай уверенность: это оценка, а не гарантия.
- Отвечай ТОЛЬКО валидным JSON без markdown и пояснений, строго по схеме:
{"is_trout":true,"whole_fish":true,"quality":"ok","sex":"female","p_female":0.0,"roe_probability":0.0,"signs":{"belly_round":{"state":"yes","comment":""},"head_small":{"state":"unknown","comment":""},"jaw_no_hook":{"state":"unknown","comment":""},"pale_color":{"state":"unknown","comment":""},"straight_back":{"state":"unknown","comment":""},"anal_fin":{"state":"unknown","comment":""},"anal_pink":{"state":"unknown","comment":""}},"reasoning":"1–3 предложения","advice":"что проверить руками или какой кадр сделать ещё"}
где quality — "ok" или "poor"; sex — "female", "male" или "unknown"; state — "yes", "no" или "unknown"; p_female и roe_probability — числа от 0 до 1.`;

// ══════════ навигация ══════════
// mode='replace' — не класть уходящий экран в стек (так открываются экраны по «назад»)
function go(id,mode='push'){
  if(id!==state.view&&mode==='push') state.stack.push(state.view);
  state.navSeq++;
  $$('.view').forEach(v=>v.classList.toggle('on',v.id==='view-'+id));
  state.view=id;window.scrollTo(0,0);renderTop();
  if(id==='camera')startCamera();else stopCamera();
}
function openView(id){  // открытие экрана «назад»: без записи в стек
  if(id==='rules')return showRules(true);
  if(id==='history')return showHistory(true);
  if(id==='detail')return showDetail(state.detailId,true);
  if(id==='settings')return showSettings(true);
  if(id==='result'&&state.record)return renderResult(state.lastEngine,'replace');
  go(id,'replace');
}
function back(){
  let prev;do{prev=state.stack.pop()||'camera'}while(prev===state.view&&state.stack.length);
  openView(prev);
}
function renderTop(){
  const v=state.view,root=v==='camera';
  $('#btnBack').hidden=root;$('#brandSub').textContent=SUBS[v]||'';
  $('#btnHistory').hidden=!(root||v==='settings');$('#btnSettings').hidden=!(root||v==='history');
}
async function refreshBadge(){try{const n=(await DB.all()).length;const b=$('#histCount');b.hidden=!n;b.textContent=n}catch(e){}}

// ══════════ камера и фото ══════════
let camStream=null,camAttempt=0;
async function startCamera(force){
  const v=$('#camVideo');
  if(!force&&camStream&&camStream.getVideoTracks().some(t=>t.readyState==='live'))return;
  stopCamera();$('#camGuide').hidden=true;
  if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia)return camDenied('Камера доступна только по HTTPS. Пока можно снять штатной камерой и выбрать фото в «Галерея».');
  $('#camOff').hidden=false;$('#camOffWhy').textContent='Включаю камеру…';
  const my=camAttempt;
  const timer=setTimeout(()=>{if(camAttempt===my&&!camStream)camDenied('Камера не отвечает. Нажмите, чтобы повторить, или выберите фото в «Галерея».')},12000);
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false});
    clearTimeout(timer);
    if(camAttempt!==my||state.view!=='camera')return stream.getTracks().forEach(t=>t.stop());
    camStream=stream;v.srcObject=stream;await v.play().catch(()=>{});
    stream.getVideoTracks().forEach(t=>t.addEventListener('ended',()=>camDenied('Камера отключилась. Нажмите, чтобы включить снова.')));
    $('#camOff').hidden=true;$('#camGuide').hidden=false;
  }catch(e){
    clearTimeout(timer);if(camAttempt!==my)return;
    camDenied(e.name==='NotAllowedError'?'Доступ к камере запрещён. Разрешите его в настройках Safari (Конфиденциальность → Камера) или выберите фото в «Галерея».'
      :e.name==='NotFoundError'?'Камера не найдена. Выберите фото в «Галерея».'
      :'Камера не запустилась ('+e.name+'). Нажмите, чтобы повторить, или выберите фото в «Галерея».');
  }
}
function camDenied(msg){$('#camOffWhy').textContent=msg;$('#camOff').hidden=false;$('#camGuide').hidden=true}
function stopCamera(){camAttempt++;if(camStream)camStream.getTracks().forEach(t=>t.stop());camStream=null;$('#camVideo').srcObject=null}

// Кадр → JPEG не длиннее 1280 px (иначе API дорогой и медленный)
function normalizeImage(src,w,h){
  const k=Math.min(1,1280/Math.max(w,h)),c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
  c.getContext('2d').drawImage(src,0,0,c.width,c.height);
  return c.toDataURL('image/jpeg',.85);
}
function grabVideo(){const v=$('#camVideo');return v.videoWidth?normalizeImage(v,v.videoWidth,v.videoHeight):null}
function fileToDataURL(file){
  return new Promise((res,rej)=>{const url=URL.createObjectURL(file),im=new Image();
    im.onload=()=>{URL.revokeObjectURL(url);try{res(normalizeImage(im,im.naturalWidth,im.naturalHeight))}catch(e){rej(e)}};
    im.onerror=()=>{URL.revokeObjectURL(url);rej(new Error('bad image'))};im.src=url});
}
async function loadImageURL(url){const b=await(await fetch(url)).blob();return fileToDataURL(b)}

// ══════════ анализ ══════════
async function analyze(dataURL){
  state.record={id:uid(),createdAt:new Date().toISOString(),img:dataURL,preds:{},truth:null,truthAt:null};
  state.rulesAnswers={};state.lastEngine=settings.engine==='rules'?'rules':'ai';
  stopCamera();
  if(settings.engine==='rules')return showRules();
  renderLoading();go('result');await runAI();
}
async function runAI(){
  const rec=state.record;if(!rec?.img)return go('camera');
  renderLoading();
  try{
    const r=await callVision(rec.img);
    if(state.record!==rec)return;                                  // уже сняли другое фото
    rec.preds.ai={...r,at:new Date().toISOString(),preset:settings.preset,model:settings.model};
    await saveRecord(rec);renderResult('ai');
  }catch(e){if(state.record===rec)renderError(e)}
}
async function saveRecord(rec){
  try{await DB.put(rec)}
  catch(e){toast(e?.name==='QuotaExceededError'?'Не хватает места на устройстве: экспортируйте историю и очистите её':'Не удалось сохранить снимок',4000)}
  refreshBadge();
}

async function chat(messages,maxTokens){
  const s=settings;
  if(!s.baseUrl||!s.model)throw new AppError('settings','Нейросеть не настроена: выберите провайдера и укажите ключ и модель в настройках.');
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),60000);
  const headers={'Content-Type':'application/json'};
  if(s.apiKey)headers.Authorization='Bearer '+s.apiKey;
  if(s.folder)headers['OpenAI-Project']=s.folder;
  const body={model:s.model,temperature:.2,messages};if(maxTokens)body.max_tokens=maxTokens;
  let res;
  try{res=await fetch(s.baseUrl.replace(/\/+$/,'')+'/chat/completions',{method:'POST',headers,body:JSON.stringify(body),signal:ctrl.signal})}
  catch(e){throw new AppError('network',e.name==='AbortError'?'Нейросеть не ответила за 60 секунд.':'Нет связи с API. Если сервер не разрешает запросы из браузера (CORS) — запустите прокси из server.js.')}
  finally{clearTimeout(timer)}
  const text=await res.text();let data=null;try{data=JSON.parse(text)}catch(e){}
  if(!res.ok){
    const HTTP_MSG={400:'API не принял запрос (обычно неверное имя модели или формат картинки).',401:'Неверный API-ключ.',403:'Доступ запрещён: проверьте ключ и права на модель.',404:'Неверный адрес API или название модели.',413:'Картинка слишком большая для этого API.',429:'Превышен лимит запросов или закончились средства на балансе.',500:'Ошибка на стороне API.',502:'Сервер API недоступен.',503:'API перегружен.'};
    const extra=data?.error?.message||data?.message||'';const ex=typeof extra==='string'?extra:JSON.stringify(extra||'');
    throw new AppError('http',(HTTP_MSG[res.status]||'API ответил ошибкой '+res.status+'.')+(ex?' '+ex.slice(0,200):''),text.slice(0,400));
  }
  if(!data)throw new AppError('parse','API вернул не JSON.',text.slice(0,400));
  return data;
}
function parseModelJSON(raw){
  if(Array.isArray(raw))raw=raw.map(p=>p?.text||'').join('');
  const t=String(raw??''),f=t.indexOf('{'),l=t.lastIndexOf('}');
  if(f<0||l<f)throw new AppError('parse','Модель ответила не JSON.',t.slice(0,400));
  const s=t.slice(f,l+1);
  try{return JSON.parse(s)}catch(e){try{return JSON.parse(s.replace(/,\s*([}\]])/g,'$1'))}catch(e2){throw new AppError('parse','Модель ответила JSON с ошибкой.',s.slice(0,400))}}
}
function normalizeAI(r,raw){
  const num=v=>typeof v==='number'&&Number.isFinite(v)?clamp(v,0,1):(typeof v==='string'&&v.trim()&&Number.isFinite(+v)?clamp(+v,0,1):null);
  const pick=(v,ok)=>ok.includes(v)?v:ok[ok.length-1];
  const str=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
  const signs={};
  for(const k of SIGN_KEYS){const x=r?.signs?.[k],st=typeof x==='string'?x:x?.state;signs[k]={state:pick(st,['yes','no','unknown']),comment:str(x?.comment,200)}}
  const isTrout=r?.is_trout!==false,whole=r?.whole_fish!==false,quality=pick(r?.quality,['ok','poor']);
  let roe=num(r?.roe_probability);const pf=num(r?.p_female);
  if(roe===null)roe=pf;
  if(roe===null)throw new AppError('parse','В ответе модели нет roe_probability — она не поняла схему.',String(raw).slice(0,400));
  const qualityNote=!isTrout?'Модель не уверена, что это форель.':(!whole||quality==='poor')?'Рыба не целиком в кадре или снимок неудачный — оценка ненадёжна, лучше снять ещё раз.':'';
  return{isTrout,whole,quality,sex:pick(r?.sex,['female','male','unknown']),pFemale:pf,roe:isTrout?roe:0,signs,reasoning:str(r?.reasoning,500),advice:str(r?.advice,400),qualityNote,raw};
}
async function callVision(dataURL){
  if(settings.preset==='demo'){await sleep(1400);return demoResult()}
  const data=await chat([{role:'system',content:SYSTEM_PROMPT},{role:'user',content:[
    {type:'text',text:`Оцени рыбу на фото. Сейчас ${MONTHS[new Date().getMonth()]}. Ответ — только JSON по схеме.`},
    {type:'image_url',image_url:{url:dataURL}}]}]);
  const raw=data?.choices?.[0]?.message?.content;
  if(raw==null)throw new AppError('parse','Пустой ответ модели.',JSON.stringify(data).slice(0,400));
  return normalizeAI(parseModelJSON(raw),raw);
}
function demoResult(){
  const r=Math.random,st=()=>({state:r()>.45?'yes':r()>.5?'no':'unknown',comment:''});
  const roe=.35+r()*.5;
  return{isTrout:true,whole:true,quality:'ok',sex:roe>.5?'female':'male',pFemale:clamp(roe+(r()-.5)*.2,0,1),roe,
    signs:Object.fromEntries(SIGN_KEYS.map(k=>[k,st()])),
    reasoning:'Это демо-режим: числа случайные, нейросеть не вызывалась. Подключите API в настройках — и оценка станет настоящей.',
    advice:'Попробуйте снять эту же рыбу сверху-сбоку и сравните оценки.',qualityNote:'',raw:null,demo:true};
}

// ══════════ результат ══════════
function verdict(p){
  if(p.isTrout===false)return{color:'var(--muted)',text:'—',title:'Похоже, это не форель',sub:'Оценку не показываю — снимите форель целиком, сбоку'};
  if(p.roe>=.7)return{color:'var(--ok)',text:pct(p.roe),title:'Похоже на икрянку',sub:'Признаки самки с икрой выражены'};
  if(p.roe>=.45)return{color:'var(--warn)',text:pct(p.roe),title:'Спорно — проверьте руками',sub:'Признаки выражены слабо или часть не видна на фото'};
  return{color:'var(--bad)',text:pct(p.roe),title:'Вряд ли с икрой',sub:'Больше похоже на самца или рыбу без икры'};
}
function signsList(signs){
  return `<ul class="signs">${SIGNS.map(s=>{const x=signs?.[s.k]||{state:'unknown'},c=x.comment&&x.state!=='unknown'?x.comment:'';
    return `<li class="s-${x.state}"><span class="s-ic">${x.state==='yes'?'✓':x.state==='no'?'✕':'?'}</span><div><b>${s.label}</b>${c?`<small>${esc(c)}</small>`:''}</div></li>`}).join('')}</ul>`;
}
const truthBtns=truth=>`<div class="truth-row">${Object.entries(TRUTH).map(([k,l])=>`<button type="button" data-t="${k}" class="${truth===k?'on':''}">${l}</button>`).join('')}</div>`;
async function setTruth(t){
  const rec=state.view==='detail'?state.detail:state.record;if(!rec)return;
  rec.truth=rec.truth===t?null:t;rec.truthAt=rec.truth?new Date().toISOString():null;
  await saveRecord(rec);
  $$('.truth-row button',$(state.view==='detail'?'#view-detail':'#view-result')).forEach(b=>b.classList.toggle('on',b.dataset.t===rec.truth));
  if(rec.truth)toast('Сохранено: '+TRUTH[t]);
}
function renderLoading(){
  $('#view-result').innerHTML=`<figure class="photo"><img src="${state.record.img}" alt="" data-photo></figure>
  <div class="loading"><div class="spin"></div><div>Нейросеть рассматривает рыбу…<br><small class="muted">обычно 5–20 секунд</small></div></div>`;
}
function renderError(e){
  const isNet=['settings','http','network'].includes(e.kind);
  $('#view-result').innerHTML=`<figure class="photo"><img src="${state.record.img}" alt="" data-photo></figure>
  <div class="card err"><h3>Не получилось оценить</h3><p>${esc(e.message)}</p>${e.detail?`<details><summary>Ответ сервера</summary><pre class="raw">${esc(e.detail)}</pre></details>`:''}</div>
  <div class="row"><button class="btn primary" data-act="retry">Повторить</button><button class="btn" data-act="rules">Чеклист руками</button>${isNet?'<button class="btn" data-act="settings">Настройки</button>':''}</div>`;
}
function renderResult(engine,mode='push'){
  const rec=state.record,p=rec?.preds?.[engine];if(!p)return go('camera');
  state.lastEngine=engine;const v=verdict(p),demo=engine==='ai'&&p.demo;
  $('#view-result').innerHTML=`
  <figure class="photo"><img src="${rec.img}" alt="Снимок форели" data-photo></figure>
  <div class="card verdict">
    <svg class="g" viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" class="g-bg"/><circle cx="50" cy="50" r="44" class="g-fg" style="stroke:${v.color}" data-off="${(276.5*(1-(p.isTrout===false?0:clamp(p.roe,0,1)))).toFixed(1)}"/><text x="50" y="50" class="g-t" fill="${v.color}" text-anchor="middle" dominant-baseline="central">${v.text}</text></svg>
    <div><div class="v-label">Вероятность икрянки</div><div class="v-title">${esc(v.title)}</div><div class="v-sub">${esc(v.sub)}</div></div>
  </div>
  ${p.qualityNote?`<div class="note warn">${esc(p.qualityNote)}</div>`:''}
  <div class="card"><div class="card-h">Признаки <span class="chip${demo?' demo':''}">${demo?'демо · числа случайные':engine==='ai'?'нейросеть':'чеклист'}</span></div>${signsList(p.signs)}</div>
  ${p.reasoning?`<div class="card"><div class="card-h">Почему так</div><p>${esc(p.reasoning)}</p></div>`:''}
  ${p.advice?`<div class="card"><div class="card-h">Что проверить</div><p>${esc(p.advice)}</p></div>`:''}
  <div class="card"><div class="card-h">Итог после разделки<small>Отметьте, что оказалось внутри, — на таких парах «фото → факт» будет учиться настоящая модель</small></div>${truthBtns(rec.truth)}</div>
  <div class="row">${engine==='ai'?'<button class="btn" data-act="rules">Чеклист руками</button>':''}<button class="btn primary" data-act="again">Новое фото</button></div>
  <p class="fine">Оценка по фото вероятностная: полный живот бывает и от корма, а упругость брюха по снимку не видна. Гарантию даёт только разделка.</p>`;
  go('result',mode);
  requestAnimationFrame(()=>requestAnimationFrame(()=>{const fg=$('#view-result .g-fg');if(fg)fg.style.strokeDashoffset=fg.dataset.off}));
}

// ══════════ чеклист (офлайн) ══════════
function rulesScore(a){
  let s=0;for(const g of SIGNS){if(a[g.k]==='yes')s+=g.w;else if(a[g.k]==='no')s-=g.w}
  const n=s/SIGNS.reduce((x,g)=>x+g.w,0);
  return{roe:1/(1+Math.exp(-3.2*n)),n,answered:Object.keys(a).length};
}
function showRules(back){
  const rec=state.record;if(!rec?.img)return go('camera');
  const a=state.rulesAnswers;
  $('#view-rules').innerHTML=`
  <figure class="photo short"><img src="${rec.img}" alt="Снимок форели" data-photo></figure>
  <p class="lead">Отметьте, что видно на рыбе: «да» — признак самки, «нет» — признак самца, «не видно» — не учитывается.</p>
  <ul class="rules">${SIGNS.map(s=>`<li><div class="r-t"><b>${s.label}</b><small>${s.hint}</small></div>
    <div class="seg" data-k="${s.k}">${Object.entries(SEG).map(([v,l])=>`<button type="button" data-v="${v}" class="${a[s.k]===v?'on '+v:''}">${l}</button>`).join('')}</div></li>`).join('')}</ul>
  <div class="scorebar"><div><small>Оценка по чеклисту</small><b id="rulesScore">—</b></div><button class="btn primary" id="btnSaveRules" ${Object.keys(a).length?'':'disabled'}>Сохранить</button></div>`;
  updateRulesScore();go('rules',back?'replace':'push');
}
function updateRulesScore(){
  const sc=rulesScore(state.rulesAnswers),el=$('#rulesScore');if(!el)return;
  el.textContent=sc.answered?`${pct(sc.roe)} · ${sc.roe>=.7?'похоже на икрянку':sc.roe>=.45?'спорно':'вряд ли с икрой'}`:'—';
  const b=$('#btnSaveRules');if(b)b.disabled=!sc.answered;
}
async function saveRules(){
  const rec=state.record,a=state.rulesAnswers;if(!rec||!Object.keys(a).length)return;
  const sc=rulesScore(a);
  rec.preds.rules={roe:sc.roe,signs:Object.fromEntries(SIGNS.map(g=>[g.k,{state:a[g.k]||'unknown',comment:''}])),
    reasoning:`Оценка по ${sc.answered} из ${SIGNS.length} признаков: «да» — признак самки, «нет» — самца, «не видно» — не учитывается.`,
    advice:'Главный признак — упругое округлое брюхо между грудными плавниками и анальным отверстием. Его видно только руками.',
    at:new Date().toISOString()};
  await saveRecord(rec);renderResult('rules','replace');
}

// ══════════ история и снимок ══════════
async function showHistory(back){
  const my=++state.navSeq,rs=(await DB.all()).sort((a,b)=>b.createdAt.localeCompare(b.createdAt));
  if(my!==state.navSeq)return;
  const n=k=>rs.filter(r=>r.truth===k).length;
  $('#view-history').innerHTML=`
  <div class="stats"><div><b>${rs.length}</b><small>снимков</small></div><div><b>${n('roe')}</b><small>с икрой</small></div><div><b>${n('female_no_roe')}</b><small>без икры</small></div><div><b>${n('male')}</b><small>самцы</small></div></div>
  ${rs.length?`<ul class="hist">${rs.map(r=>{const p=r.preds.ai||r.preds.rules;return `<li><button class="hrow" data-id="${r.id}"><img src="${r.img}" alt=""><div><b>${esc(fmtDate(r.createdAt))}</b><small>${p?(r.preds.ai?'нейросеть':'чеклист')+' · икрянка '+pct(p.roe):'без оценки'}</small></div><span class="tag${r.truth?' t-'+r.truth:''}">${r.truth?TRUTH[r.truth]:'итог?'}</span></button></li>`}).join('')}</ul>`:'<div class="empty">Пока пусто. Снимите рыбу на витрине, а дома отметьте, что оказалось внутри, — так накопится датасет для обучения настоящей модели.</div>'}
  ${rs.length?'<div class="row"><button class="btn primary" id="btnExport">Экспорт JSON</button><button class="btn danger" id="btnClear">Очистить</button></div>':''}
  <p class="fine">В экспорте: фото (base64), оценки и итоги — готовый обучающий набор «снимок → факт».</p>`;
  go('history',back?'replace':'push');
}
async function showDetail(id,back){
  const my=++state.navSeq,r=await DB.get(id);if(my!==state.navSeq)return;
  if(!r)return openView('history');
  state.detail=r;state.detailId=id;
  const ai=r.preds.ai,ru=r.preds.rules;
  $('#view-detail').innerHTML=`
  <figure class="photo"><img src="${r.img}" alt="Снимок форели" data-photo></figure>
  <div class="card"><div class="card-h">Снимок<small>${esc(fmtDate(r.createdAt))}</small></div>
    ${ai?`<p><b>Нейросеть:</b> икрянка ${pct(ai.roe)}${ai.pFemale!=null?' · самка '+pct(ai.pFemale):''}${ai.demo?' <span class="chip demo">демо</span>':''}${ai.model?`<small class="muted"> · ${esc(ai.model)}</small>`:''}</p>`:''}
    ${ru?`<p><b>Чеклист:</b> икрянка ${pct(ru.roe)}</p>`:''}
    ${ai?.raw?`<details><summary>Ответ модели (JSON)</summary><pre class="raw">${esc(JSON.stringify(ai.raw,null,1))}</pre></details>`:''}
  </div>
  <div class="card"><div class="card-h">Итог после разделки</div>${truthBtns(r.truth)}</div>
  <div class="row"><button class="btn danger" data-act="delete">Удалить снимок</button></div>`;
  go('detail',back?'replace':'push');
}
async function exportJSON(){
  const rs=(await DB.all()).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  if(!rs.length)return;
  const name=`ikryanka-${new Date().toISOString().slice(0,10)}.json`;
  const file=new File([JSON.stringify({app:'ikryanka',version:1,exportedAt:new Date().toISOString(),records:rs})],name,{type:'application/json'});
  if(navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file],title:'Икрянка — датасет'});return}catch(e){if(e.name==='AbortError')return}}
  const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}

// ══════════ настройки ══════════
function showSettings(back){
  $('#view-settings').innerHTML=`
  <form class="form" id="settingsForm" autocomplete="off">
    <fieldset class="fset"><legend>Оценка снимка</legend>
      <div class="field"><label>Способ по умолчанию</label>
        <select name="engine"><option value="ai">Нейросеть по фото</option><option value="rules">Чеклист признаков (офлайн, без API)</option></select>
        <p class="help">Чеклист всегда доступен по кнопке на экране результата.</p></div>
    </fieldset>
    <fieldset class="fset"><legend>Нейросеть</legend>
      <div class="field"><label>Провайдер (OpenAI-совместимый API с картинками)</label>
        <select name="preset">${Object.entries(PRESETS).map(([k,p])=>`<option value="${k}">${p.name}</option>`).join('')}</select>
        <p class="help" id="presetNote"></p></div>
      <div class="field"><label>Адрес API (base URL)</label><input name="baseUrl" type="url" placeholder="https://api.example.com/v1" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
      <div class="field"><label>API-ключ</label><input name="apiKey" type="password" placeholder="sk-…" autocapitalize="off" autocorrect="off" spellcheck="false"><p class="help">Хранится только в этом браузере и уходит напрямую провайдеру.</p></div>
      <div class="field"><label>Модель — должна видеть картинки</label><input name="model" type="text" placeholder="gpt-4o-mini" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
      <div class="field"><label>ID каталога / проекта (для Яндекса)</label><input name="folder" type="text" placeholder="b1g…" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
      <button type="button" class="btn" id="btnTest">Проверить соединение</button>
      <p class="help">Из браузера работают только API с CORS: OpenAI, OpenRouter, VseGPT. Яндекс AI Studio CORS не отдаёт — через прокси из server.js.</p>
    </fieldset>
    <p class="help">Это прототип: нейросеть оценивает по общим признакам и не обучена на форели. Собственная модель появится, когда накопятся снимки с отмеченными итогами (цель — от нескольких сотен пар).</p>
    <p class="help">Пример фото: «Rainbow-trout-in-market.jpg», автор d3j4vu, лицензия CC BY-SA 3.0 (уменьшено и пережато).</p>
  </form>`;
  const f=$('#settingsForm');
  f.engine.value=settings.engine;f.preset.value=settings.preset;f.baseUrl.value=settings.baseUrl;f.apiKey.value=settings.apiKey;f.model.value=settings.model;f.folder.value=settings.folder;
  $('#presetNote').textContent=PRESETS[settings.preset].note;
  go('settings',back?'replace':'push');
}
function readSettingsForm(){
  const fd=new FormData($('#settingsForm'));
  settings={...settings,engine:fd.get('engine'),preset:fd.get('preset'),baseUrl:fd.get('baseUrl').trim(),apiKey:fd.get('apiKey').trim(),model:fd.get('model').trim(),folder:fd.get('folder').trim()};
  saveSettings();
}
async function testConnection(btn){
  if(settings.preset==='demo')return toast('Демо не ходит в сеть. Выберите провайдера.');
  const old=btn.textContent;btn.disabled=true;btn.textContent='Жду ответ…';const t0=performance.now();
  try{const d=await chat([{role:'user',content:'Ответь ровно одним словом: ok'}],8);toast(`Связь есть, ${Math.round(performance.now()-t0)} мс: ${String(d?.choices?.[0]?.message?.content||'').trim().slice(0,30)}`)}
  catch(e){toast(e.message,5000)}
  finally{btn.disabled=false;btn.textContent=old}
}

// ══════════ сервис ══════════
let toastTimer;
function toast(msg,ms=2600){
  const t=$('#toast');t.textContent=msg;t.hidden=false;t.style.animationDuration=ms+'ms';
  t.classList.remove('show');void t.offsetWidth;t.classList.add('show');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{t.hidden=true;t.classList.remove('show')},ms);
}
function checkInstallHint(){
  const standalone=navigator.standalone||matchMedia('(display-mode: standalone)').matches;
  const ios=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  if(ios&&!standalone&&!localStorage.getItem('ikryanka.installHint'))$('#installHint').hidden=false;
}
function bindEvents(){
  $('#btnBack').onclick=back;
  $('#btnHistory').onclick=()=>showHistory();
  $('#btnSettings').onclick=()=>showSettings();
  $('#btnInstallClose').onclick=()=>{localStorage.setItem('ikryanka.installHint','1');$('#installHint').hidden=true};
  $('#btnShutter').onclick=()=>{const d=grabVideo();d?analyze(d):$('#fileShoot').click()};
  $('#btnGallery').onclick=()=>$('#fileGallery').click();
  $('#camOff').onclick=()=>startCamera(true);
  $('#btnSample').onclick=()=>loadImageURL('img/sample.jpg').then(analyze,()=>toast('Не удалось загрузить пример'));
  const onFile=async e=>{const f=e.target.files?.[0];e.target.value='';if(f)try{analyze(await fileToDataURL(f))}catch(err){toast('Не удалось прочитать фото')}};
  $('#fileShoot').onchange=$('#fileGallery').onchange=onFile;
  document.addEventListener('click',e=>{const im=e.target.closest('[data-photo]');if(im){$('#photoModal img').src=im.src;$('#photoModal').hidden=false}});
  $('#photoModal').onclick=()=>$('#photoModal').hidden=true;

  $('#view-result').addEventListener('click',e=>{
    const b=e.target.closest('[data-act],[data-t]');if(!b)return;
    if(b.dataset.t)return setTruth(b.dataset.t);
    if(b.dataset.act==='again'){state.stack=[];go('camera')}
    else if(b.dataset.act==='rules')showRules();
    else if(b.dataset.act==='retry')runAI();
    else if(b.dataset.act==='settings')showSettings();
  });
  $('#view-rules').addEventListener('click',e=>{
    const b=e.target.closest('.seg button');if(!b)return;
    const k=b.parentElement.dataset.k,v=b.dataset.v,a=state.rulesAnswers;
    a[k]===v?delete a[k]:a[k]=v;
    $$('.seg button',b.parentElement).forEach(x=>x.className=x.dataset.v===a[k]?'on '+x.dataset.v:'');
    updateRulesScore();
  });
  $('#view-rules').addEventListener('click',e=>{if(e.target.closest('#btnSaveRules'))saveRules()});
  $('#view-history').addEventListener('click',async e=>{
    const row=e.target.closest('.hrow');if(row)return showDetail(row.dataset.id);
    if(e.target.closest('#btnExport'))return exportJSON();
    const c=e.target.closest('#btnClear');if(!c)return;
    if(c.dataset.arm){await DB.clear();refreshBadge();toast('История очищена');return showHistory()}
    c.dataset.arm='1';c.textContent='Точно очистить? Нажмите ещё раз';setTimeout(()=>{if(c.isConnected){delete c.dataset.arm;c.textContent='Очистить'}},4000);
  });
  $('#view-detail').addEventListener('click',async e=>{
    const b=e.target.closest('[data-act],[data-t]');if(!b)return;
    if(b.dataset.t)return setTruth(b.dataset.t);
    if(b.dataset.act==='delete'){await DB.del(state.detailId);refreshBadge();toast('Снимок удалён');openView('history')}
  });
  $('#view-settings').addEventListener('input',e=>{if(e.target.name)readSettingsForm()});
  $('#view-settings').addEventListener('change',e=>{
    if(e.target.name==='preset'){const p=PRESETS[e.target.value],f=$('#settingsForm');f.baseUrl.value=p.baseUrl;f.model.value=p.model;$('#presetNote').textContent=p.note;readSettingsForm()}
  });
  $('#view-settings').addEventListener('click',e=>{if(e.target.closest('#btnTest'))testConnection(e.target.closest('#btnTest'))});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopCamera();else if(state.view==='camera')startCamera()});
}

// ══════════ старт ══════════
$('#btnBack').innerHTML=I.back;
$('#btnHistory').innerHTML=I.history+'<span class="badge" id="histCount" hidden></span>';
$('#btnSettings').innerHTML=I.gear;
$('#btnGallery .ric').innerHTML=I.image;
$('#btnSample .ric').innerHTML=I.star;
bindEvents();checkInstallHint();refreshBadge();
if('serviceWorker' in navigator&&(location.protocol==='https:'||['localhost','127.0.0.1'].includes(location.hostname)))navigator.serviceWorker.register('sw.js').catch(()=>{});
go('camera');
