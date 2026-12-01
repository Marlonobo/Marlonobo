'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const fsp=fs.promises;
const Q=require('./questions.json');
const S3=require('./s3media.js');
const PORT=Number(process.env.PORT||3000), ROOT=__dirname, DIR=process.env.DATA_DIR||path.join(ROOT,'storage');
const ADMIN=process.env.ADMIN_KEY||crypto.randomBytes(24).toString('hex');
const TV=process.env.TV_KEY||crypto.randomBytes(24).toString('hex');
const COHOST=process.env.COHOST_KEY||crypto.randomBytes(24).toString('hex');
// Lehrer-Code: aus dem Admin-Schlüssel abgeleitet, damit der Lehrer-Link nach Neustarts gleich bleibt.
const TEACHER=process.env.TEACHER_KEY||crypto.createHmac('sha256',ADMIN).update('touch-live-teacher').digest('hex').slice(0,24);
// A change to the deployed app is detected by an existing TV tab via /api/version.
const BUILD_VERSION=process.env.RENDER_GIT_COMMIT||process.env.RENDER_DEPLOY_ID||crypto.randomBytes(12).toString('hex');
if(!process.env.ADMIN_KEY)console.log('TOUCH LIVE ADMIN_KEY: '+ADMIN);
if(!process.env.TV_KEY)console.log('TOUCH LIVE TV_KEY: '+TV);
fs.mkdirSync(DIR,{recursive:true});
const TRAILER_FILE=path.join(DIR,'touchscreen-trailer.mp4');
// Fester Trailer im Projekt (touch-live-sync-v4/trailer.mp4) übersteht jeden Render-Neustart.
const BUNDLED_TRAILER=path.join(ROOT,'trailer.mp4');
const trailerPath=()=>fs.existsSync(TRAILER_FILE)?TRAILER_FILE:fs.existsSync(BUNDLED_TRAILER)?BUNDLED_TRAILER:null;
const BUNDLED_SUB_FILE=path.join(ROOT,'untertitel.vtt');
const SPOTIFY_FILE=path.join(DIR,'spotify-token.json');
const USERS_FILE=path.join(DIR,'users.json'),STATE_FILE=path.join(DIR,'live-state.json'), VIDEO_FILE=path.join(DIR,'touchscreen.mp4'), SUB_FILE=path.join(DIR,'untertitel.vtt'), QUESTIONS_FILE=path.join(DIR,'custom-questions.json');
try{const saved=JSON.parse(fs.readFileSync(QUESTIONS_FILE,'utf8'));if(Array.isArray(saved)&&saved.length>=1&&saved.length<=50)Q.splice(0,Q.length,...saved);}catch{}

// One-time migration of the user-supplied chapter timestamps. Existing edited
// question text/answers survive. Future manual changes survive later restarts.
const FILM_CUES_20261107={"Q1":[268,317],"Q2":[376,424],"K2Q1":[602,652],"K2Q2":[722,767],"K3Q1":[921,966],"K3Q2":[1154,1199],"K4Z":[1338,1400],"K4Q1":[1402,1451],"K4Q2":[1513,1557],"K5Q1":[1732,1778],"K5Q2":[1850,1899],"K6Q1":[2007,2054],"K6Q2":[2203,2252],"K7Q1":[2512,2557],"K7Q2":[2571,2612],"K7Q3":[2626,2668],"K7Q4":[2681,2723],"K7Q5":[2736,2781]};
const FILM_CUES_MARKER=path.join(DIR,'film-cues-2026-11-07-v1.applied');
let migratedFilmCues=false;
if(!fs.existsSync(FILM_CUES_MARKER)){
 for(const q of Q){const times=FILM_CUES_20261107[q.id];if(!times)continue;
  q.open=times[0];q.close=times[1];
  if(q.type==='zoom')q.duration=times[1]-times[0];
 }
 try{
  if(fs.existsSync(QUESTIONS_FILE))fs.writeFileSync(QUESTIONS_FILE,JSON.stringify(Q,null,2),'utf8');
  fs.writeFileSync(FILM_CUES_MARKER,JSON.stringify({appliedAt:new Date().toISOString(),count:Object.keys(FILM_CUES_20261107).length}), 'utf8');
  migratedFilmCues=true;
 }catch(e){console.error('Film-Zeitmarken nicht dauerhaft gesichert:',e.message);}
}

// TOUCH_FINAL_v4: apply the supplied 08.11. question list once even on existing Render instances.
const V4_CUES_MARKER=path.join(DIR,'film-cues-2026-11-08-v4.applied');
if(!fs.existsSync(V4_CUES_MARKER)){
 try{
  const latest=JSON.parse(fs.readFileSync(path.join(ROOT,'questions.json'),'utf8'));
  for(const target of Q){const source=latest.find(x=>x.id===target.id);if(!source)continue;
   for(const key of ['open','close','countdown','duration','q','a','correct']){
    if(Object.hasOwn(source,key))target[key]=source[key];else delete target[key];
   }
  }
  fs.writeFileSync(QUESTIONS_FILE,JSON.stringify(Q,null,2),'utf8');
  fs.writeFileSync(V4_CUES_MARKER,new Date().toISOString(),'utf8');
 }catch(e){console.error('V4-Zeitmarken konnten nicht aktualisiert werden:',e.message);}
}

// 12.11.: Zeiten und Texte genau wie im fertigen Film (Timeline „TOUCHSCREEN_FINAL_v6 (10.11.2026)“, Stand 12.11.).
// open = Quiz erscheint im Film, start = „Ihr habt jetzt 30 Sekunden …“ (ab da tippen), countdown/close = 30-s-Uhr im Film,
// reveal = Auflösung im Film. Einmalig auch auf bestehenden Render-Instanzen; quizOffset wird dabei auf 0 gesetzt.
const V7_CUES_MARKER=path.join(DIR,'film-cues-2026-11-14-v7b.applied');
let migratedV7=false;
if(!fs.existsSync(V7_CUES_MARKER)){
 try{
  const latest=JSON.parse(fs.readFileSync(path.join(ROOT,'questions.json'),'utf8'));
  for(const target of Q){const source=latest.find(x=>x.id===target.id);if(!source)continue;
   for(const key of ['open','ask','shows','start','countdown','close','reveal','duration','q','a','correct','hint','fifty']){
    if(Object.hasOwn(source,key))target[key]=source[key];else delete target[key];
   }
  }
  fs.writeFileSync(QUESTIONS_FILE,JSON.stringify(Q,null,2),'utf8');
  fs.writeFileSync(V7_CUES_MARKER,new Date().toISOString(),'utf8');
  migratedV7=true;
 }catch(e){console.error('V7-Zeitmarken konnten nicht aktualisiert werden:',e.message);}
}
// 17.11.: Neue Easter-Egg-Aufgabe in Kapitel 4 – Fragetext und Antworten der Zoom-Aufgabe aus questions.json übernehmen.
const EGG_MARKER=path.join(DIR,'zoom-egg-2026-11-17.applied');
if(!fs.existsSync(EGG_MARKER)){
 try{
  const latest=JSON.parse(fs.readFileSync(path.join(ROOT,'questions.json'),'utf8')),src=latest.find(x=>x.type==='zoom'),dst=Q.find(x=>x.type==='zoom');
  if(src&&dst){for(const key of ['q','a','correct'])dst[key]=src[key];if(fs.existsSync(QUESTIONS_FILE))fs.writeFileSync(QUESTIONS_FILE,JSON.stringify(Q,null,2),'utf8');}
  fs.writeFileSync(EGG_MARKER,new Date().toISOString(),'utf8');
 }catch(e){console.error('Easter-Egg-Aufgabe konnte nicht übernommen werden:',e.message);}
}

const def=()=>({homeUnlocked:false,trailerPlaying:false,trailerSerial:0,trailerRevision:0,phase:'welcome',time:0,playing:false,quizOffset:0,subtitleOffset:0,subtitles:true,videoVolume:1,videoTitle:'TOUCHSCREEN – Interaktive Dokumentation',welcomeMusic:{url:'',type:'',id:'',on:false},musicPlan:{welcome:{mode:'touch'},end:{mode:'off'}},podiumPlan:{mode:'own'},spotifyClientId:'',soundtrack:{pause:true,results:true,volume:.25},captionSize:100,captionPosition:11,captionsRevision:0,cloudCaptions:false,video:{type:'none',id:null,url:null},remoteVideo:{type:'none',id:null,url:null},demoIndex:0,demoStart:0,zoomStart:0,zoomDone:false,continuousWatch:false,zoomDismissed:false,zoomOverlay:false,zoomOverlayStartTime:0,demoOverlay:false,gestureOverlay:false,gestureOverlayStartTime:0,gestureStartTime:0,gestureReturnPhase:'welcome',resultsAt:0,clockSource:'tv',lastHostTick:0,seekSerial:0,removedUserIds:[],revision:0});
let s=def(), users=new Map(), upload=null,feedback=[],cloudManifest=null;
// This is intentionally volatile: choosing a file on a Windows PC never uploads its bytes.
// Readiness expires when the HDMI browser disconnects; it is not persisted in storage.
let localMedia={name:'',size:0,duration:0,lastSeen:0};
let soundTestReport={serial:0,result:'',updated:0};
let tvAudioReport={playing:false,blocked:false,error:'',updated:0};
try{s=Object.assign(def(),JSON.parse(fs.readFileSync(STATE_FILE,'utf8')));}catch{}
// Public Spotify Client ID (no secret). Env var wins, otherwise the one saved in the admin.
const ENV_SPOTIFY_CLIENT=/^[A-Za-z0-9]{32}$/.test(process.env.SPOTIFY_CLIENT_ID||'')?process.env.SPOTIFY_CLIENT_ID:'';
if(ENV_SPOTIFY_CLIENT)s.spotifyClientId=ENV_SPOTIFY_CLIENT;
// Fester Film für die Schule: YouTube-Link in Render (DEFAULT_VIDEO_URL) übersteht jeden Neustart.
const DEFAULT_VIDEO=(()=>{const id=youtubeIdSafe(process.env.DEFAULT_VIDEO_URL||'');return id?{type:'youtube',id,url:'https://www.youtube.com/watch?v='+id}:null;})();
function youtubeIdSafe(link){try{return youtubeId(String(link).trim());}catch{return null;}}
if(DEFAULT_VIDEO&&(!s.video||s.video.type==='none'||s.video.type==='upload'||s.video.type==='local'))s.video=DEFAULT_VIDEO;
if(process.env.DEFAULT_VIDEO_TITLE&&String(process.env.DEFAULT_VIDEO_TITLE).trim().length>=3)s.videoTitle=String(process.env.DEFAULT_VIDEO_TITLE).trim().slice(0,110);
if(migratedFilmCues||migratedV7){s.quizOffset=0;try{fs.writeFileSync(STATE_FILE,JSON.stringify(s),'utf8');}catch(e){console.error('Quiz-Offset nicht gesichert:',e.message);}}

const FEEDBACK_FILE=path.join(DIR,'feedback.json');
try{const f=JSON.parse(fs.readFileSync(FEEDBACK_FILE,'utf8'));if(Array.isArray(f))feedback=f.slice(-500);}catch{}
try{users=new Map(Object.entries(JSON.parse(fs.readFileSync(USERS_FILE,'utf8'))));}catch{}
let usersTimer=null;function saveUsers(){clearTimeout(usersTimer);usersTimer=setTimeout(()=>fsp.writeFile(USERS_FILE,JSON.stringify(Object.fromEntries(users))).catch(console.error),400);}
// One 30-second mission, independent from the 22:18–23:20 film passage.
const GESTURE_MISSION_SECONDS=30;
const ZOOM_MISSION_SECONDS=51;
for(const q of Q)if(q.type==='zoom'){q.duration=ZOOM_MISSION_SECONDS;q.close=q.open+ZOOM_MISSION_SECONDS;}
const ZOOM=()=>Q.find(q=>q.type==='zoom');
async function hydrateCloudMedia(){
 if(!S3.enabled)return;
 try{
  const manifest=await S3.manifest();
  if(!manifest)return;
  cloudManifest=manifest;
  const settings=manifest.settings||{};
  const v=settings.video;
  // Only restore media types whose bytes or external URLs survive a server restart.
  if(v&&typeof v==='object'&&(v.type==='local'||(['youtube','url','drive','icloud'].includes(v.type)&&typeof v.url==='string'))){
   if(v.type==='local')s.video={type:'local',url:null,id:null};
   else if(v.type==='url'&&v.storage==='s3')s.video={type:'url',url:'/api/storage/video',id:null,storage:'s3'};
   else if(v.type==='youtube'||v.type==='drive'||v.type==='icloud'||(v.type==='url'&&v.url.startsWith('https://')))s.video=v;
  }else if(manifest.video){
   s.video={type:'url',url:'/api/storage/video',id:null,storage:'s3'};
  }
  if(settings.remoteVideo&&typeof settings.remoteVideo==='object'){
   const rv=settings.remoteVideo;
   if(rv.type==='youtube'&&/^[A-Za-z0-9_-]{11}$/.test(rv.id||''))s.remoteVideo={type:'youtube',id:rv.id,url:'https://www.youtube.com/watch?v='+rv.id};
   else if(rv.type==='url'&&typeof rv.url==='string'&&rv.url.startsWith('https://'))s.remoteVideo={type:'url',url:rv.url,id:null};
  }
  if(manifest.captions)s.cloudCaptions=true;
  const title=settings.videoTitle||manifest.videoTitle;
  if(typeof title==='string'&&title.trim())s.videoTitle=title.slice(0,110);
  for(const [field,min,max] of [['captionSize',70,160],['captionPosition',5,25],['subtitleOffset',-3600,3600]]){
   const value=Number(settings[field]);if(settings[field]!==undefined&&Number.isFinite(value)&&value>=min&&value<=max)s[field]=value;
  }
  if(typeof settings.subtitles==='boolean')s.subtitles=settings.subtitles;
  if(Number.isFinite(Number(settings.videoVolume))&&Number(settings.videoVolume)>=0&&Number(settings.videoVolume)<=1)s.videoVolume=Number(settings.videoVolume);
  if(settings.soundtrack&&typeof settings.soundtrack==='object'){
   const x=settings.soundtrack;
   s.soundtrack={pause:x.pause!==false,results:x.results!==false,volume:Math.max(0,Math.min(.6,Number(x.volume)||0))};
  }
  const wm=settings.welcomeMusic;
  if(wm&&typeof wm==='object'&&typeof wm.url==='string'&&wm.url.startsWith('https://open.spotify.com/')&&['track','playlist','album'].includes(wm.type)&&/^[A-Za-z0-9]{22}$/.test(wm.id||'')){
   s.welcomeMusic={url:wm.url,type:wm.type,id:wm.id,on:false};
  }
  if(settings.musicPlan&&typeof settings.musicPlan==='object')s.musicPlan=settings.musicPlan;
  if(settings.podiumPlan&&typeof settings.podiumPlan==='object')s.podiumPlan=settings.podiumPlan;
  if(!ENV_SPOTIFY_CLIENT&&/^[A-Za-z0-9]{32}$/.test(settings.spotifyClientId||''))s.spotifyClientId=settings.spotifyClientId;
  if(Number.isSafeInteger(settings.captionsRevision)&&settings.captionsRevision>=0)s.captionsRevision=settings.captionsRevision;
  s.revision++;
  await persist();
 }catch(e){console.error('S3 Wiederherstellung fehlgeschlagen:',e.message);}
}
// Save selected film link and subtitle settings together, in addition to storing MP4/VTT bytes.
// When R2/S3 is not connected, the admin browser provides a secondary recovery copy.
async function saveDurableMediaSettings(){
 if(!S3.enabled)return false;
 const manifest=await S3.manifest()||{};
 const video=s.video&&typeof s.video==='object'?s.video:{type:'none',url:null,id:null};
 manifest.settings={
  video,remoteVideo:s.remoteVideo||{type:'none',id:null,url:null},videoTitle:s.videoTitle||'TOUCHSCREEN – Interaktive Dokumentation',welcomeMusic:{...(s.welcomeMusic||{}),on:false},soundtrack:s.soundtrack||{pause:true,results:true,volume:.25},
  subtitles:!!s.subtitles,videoVolume:s.videoVolume??1,subtitleOffset:s.subtitleOffset||0,
  captionSize:s.captionSize||100,captionPosition:s.captionPosition||11,
  captionsRevision:s.captionsRevision||0,spotifyClientId:s.spotifyClientId||'',musicPlan:s.musicPlan||null,podiumPlan:s.podiumPlan||null,savedAt:new Date().toISOString()
 };
 await S3.putManifest(manifest);
 cloudManifest=manifest;
 return true;
}
function convertSubtitles(raw){
 let v=String(raw||'').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
 if(v.startsWith('WEBVTT'))return v+'\n';
 if(!/\d\d:\d\d:\d\d,\d{3}\s*-->\s*\d\d:\d\d:\d\d,\d{3}/.test(v))throw Error('Bitte eine gültige SRT- oder VTT-Datei auswählen.');
 v=v.replace(/(\d\d:\d\d:\d\d),(\d{3})/g,'$1.$2');
 return 'WEBVTT\n\n'+v+'\n';
}

let currentWrite=Promise.resolve();
function persist(){currentWrite=currentWrite.then(()=>fsp.writeFile(STATE_FILE,JSON.stringify(s))).catch(console.error);return currentWrite;}
const H={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'};
function send(res,code,obj){res.writeHead(code,H);res.end(JSON.stringify(obj));}
function unauthorized(res){send(res,403,{error:'Zugang nicht erlaubt.'});}
function read(req,limit=2000000){return new Promise((ok,bad)=>{let n=0,all=[];req.on('data',b=>{n+=b.length;if(n>limit){bad(Error('Anfrage zu gross'));req.destroy();return;}all.push(b);});req.on('end',()=>{try{ok(JSON.parse(Buffer.concat(all).toString('utf8')||'{}'));}catch{bad(Error('Ungueltiges JSON'));}});req.on('error',bad);});}
function secure(a,b){const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y);}
function isAdmin(req){return secure(req.headers['x-admin-key'],ADMIN);}
function isTv(req){return secure(req.headers['x-tv-key'],TV);}
function isCohost(req){return secure(req.headers['x-cohost-key'],COHOST);}
function isTeacher(req){return secure(req.headers['x-teacher-key'],TEACHER)||isAdmin(req);}
function isStoragePublisher(req){return isAdmin(req)||isCohost(req);}
let clockAt=0,clockVal=null;
function filmNow(){
 if(clockVal!==s.time){clockVal=s.time;clockAt=Date.now();}
 if(s.phase==='film'&&s.playing&&clockAt)return s.time+Math.min(1.5,Math.max(0,(Date.now()-clockAt)/1000));
 return s.time;
}
function clockMark(){clockVal=s.time;clockAt=Date.now();}
function active(){
 let i=-1,remaining=0;const T=filmNow();let listen=false;
 let isDemoOverlay=false,isManualZoomOverlay=false;
 if(s.phase==='film'){
  if(s.continuousWatch&&s.demoOverlay&&Date.now()-s.demoStart<45000){
   i=Math.max(0,Math.min(Q.length-1,s.demoIndex));isDemoOverlay=true;
  }
  const z=ZOOM();
  if(!isDemoOverlay){
   if(s.zoomOverlay&&z&&T>=s.zoomOverlayStartTime&&T<s.zoomOverlayStartTime+ZOOM_MISSION_SECONDS){
    i=Q.findIndex(q=>q.id===z.id);isManualZoomOverlay=true;
   }
   else if(z&&!s.zoomDismissed&&T>=z.open+s.quizOffset&&T<z.open+s.quizOffset+ZOOM_MISSION_SECONDS)
    i=Q.findIndex(q=>q.id===z.id);
   else i=Q.findIndex(q=>q.type!=='zoom'&&T>=q.open+s.quizOffset&&T<q.close+s.quizOffset);
  }
 }
 else if(s.phase==='zoom')i=Q.findIndex(q=>q.type==='zoom');
 else if(s.phase==='demo')i=Math.max(0,Math.min(Q.length-1,s.demoIndex));
 if(i<0)return {index:-1,remaining:0,accepting:false};
 const q=Q[i];
 const left=(s.phase==='demo'||isDemoOverlay)?45-(Date.now()-s.demoStart)/1000:q.type==='zoom'?(isManualZoomOverlay?ZOOM_MISSION_SECONDS-(T-s.zoomOverlayStartTime):s.phase==='film'?ZOOM_MISSION_SECONDS-(T-(q.open+s.quizOffset)):ZOOM_MISSION_SECONDS-(Date.now()-s.zoomStart)/1000):Math.min(30,30-(T-((q.countdown??q.open)+s.quizOffset)),q.close+s.quizOffset-T);
 remaining=Math.max(0,Math.ceil(left));
 // Wie im Film: Frage und Antworten sind schon zu sehen, getippt wird erst ab „Ihr habt jetzt 30 Sekunden …“.
 if(s.phase==='film'&&!isDemoOverlay&&q.type!=='zoom'&&Number.isFinite(q.start)&&T<q.start+s.quizOffset)listen=true;
 return {index:i,remaining,accepting:left>0&&!listen,listen};
}
// Freie Musik für die Siegerehrung (OpenGameArt / Silverman Sound), als Datei im Projekt.
const PODIUM_DIR=path.join(ROOT,'podium-music');
function podiumFileFor(place){for(const ext of['mp3','ogg','wav','m4a']){const f=path.join(PODIUM_DIR,place+'.'+ext);if(fs.existsSync(f))return f;}return null;}
function podiumFiles(){const out={};for(const k of['p3','p2','p1']){const f=podiumFileFor(k);if(f)out[k]='/podium-music/'+path.basename(f);}return out;}
// Auflösung wie in der Doku: Solange eine Frage läuft, bleiben richtig/falsch und Punkte geheim.
// Erst wenn im Film der Haken kommt (Ende der Frage = close), wird aufgelöst.
const REVEAL_SECONDS=12;
function pendingQuestion(a=active()){
 if(a.index<0){
  if(s.phase!=='film')return null;const T=filmNow();
  return Q.find(q=>q.type!=='zoom'&&Number.isFinite(q.reveal)&&T>=q.close+s.quizOffset&&T<q.reveal+s.quizOffset)||null;
 }
 const q=Q[a.index];if(!q||q.type==='zoom')return null;
 if((s.phase==='demo'||s.demoOverlay)&&!a.accepting)return null;
 return q;
}
function revealQuestion(a=active()){
 if(a.index>=0){const q=Q[a.index];return q&&q.type!=='zoom'&&!pendingQuestion(a)&&!a.listen?q:null;}
 if(s.phase!=='film')return null;const T=filmNow();
 return Q.find(q=>{if(q.type==='zoom')return false;const r=(Number.isFinite(q.reveal)?q.reveal:q.close)+s.quizOffset;return T>=r&&T<r+REVEAL_SECONDS;})||null;
}
const hiddenPoints=(x,pq)=>pq&&x.answers&&x.answers[pq.id]===pq.correct?100:0;
// 17.11.: Sekunden bis zur nächsten Quiz-Stelle im Film (Frage, Antwort, Tippen, Uhr, Ende, Auflösung).
// Die iPads fragen genau dann noch einmal nach, statt bis zur nächsten regulären Abfrage (0,9 s) zu warten.
function nextCueIn(){
 if(s.phase!=='film'||!s.playing)return null;
 const T=filmNow(),off=s.quizOffset||0;let best=Infinity;
 for(const q of Q){
  const pts=[q.open,q.ask,...(Array.isArray(q.shows)?q.shows:[]),q.start,q.countdown,q.close,q.reveal,Number.isFinite(q.reveal)?q.reveal+REVEAL_SECONDS:NaN,q.type==='zoom'&&Number.isFinite(q.open)?q.open+ZOOM_MISSION_SECONDS:NaN];
  for(const p of pts){if(!Number.isFinite(p))continue;const d=p+off-T;if(d>0.001&&d<best)best=d;}
 }
 return Number.isFinite(best)?Math.round(best*100)/100:null;
}
function publicState(id){
 const a=active(),q=a.index>=0?Q[a.index]:null,u=users.get(String(id||''));
 if(u)u.lastSeen=Date.now();
 const final=['results','end','handout'].includes(s.phase);
 const rank=[...users.entries()].map(([uid,x])=>({id:uid,name:x.name,role:x.role,score:x.score,answered:Object.keys(x.answers).length})).sort((x,y)=>y.score-x.score||x.name.localeCompare(y.name,'de')).map((x,i)=>({name:x.name,role:x.role,score:x.score,rank:i+1,answered:x.answered}));
 const normal=Q.filter(x=>x.type!=='zoom'),pq=pendingQuestion(a),rq=revealQuestion(a);
 let player=null;
 if(u){const jk=u.jokers||{},fake=Number.isFinite(u.fakeScore)?u.fakeScore:null;player={id,role:u.role,name:u.name,score:final?(fake??u.score):null,liveScore:u.role==='student'?(fake??((Number(u.score)||0)-hiddenPoints(u,pq))):null,reveal:rq?{nr:normal.indexOf(rq)+1,q:rq.q,answer:rq.a?.[rq.correct]??'',correct:rq.correct,choice:Object.hasOwn(u.answers,rq.id)?u.answers[rq.id]:null,right:u.answers[rq.id]===rq.correct,points:u.answers[rq.id]===rq.correct?100:0}:null,choice:q?u.answers[q.id]??null:null,zoomFound:!!(ZOOM()&&Object.hasOwn(u.answers,ZOOM().id)),zoomPoints:final?(u.zoomPoints||0):null,jokers:{fifty:!!jk.fifty,hint:!!jk.hint}};
  if(q&&jk.fifty===q.id)player.hide=[0,1,2,3].filter(i=>i!==q.correct&&i!==q.fifty);
  if(q&&jk.hint===q.id)player.hint=q.hint||'';}
 // Wie im Film: die Frage erscheint, wenn sie im Film erscheint (ask), die Antworten A–D nacheinander (shows).
 let qText=null,qAns=null,qShown=4;
 if(q&&s.phase==='film'&&!s.demoOverlay&&q.type!=='zoom'){const T=filmNow(),off=s.quizOffset;
  if(Number.isFinite(q.ask)&&T<q.ask+off)qText='';
  if(Array.isArray(q.shows)&&q.shows.length===4){qShown=q.shows.filter(x=>T>=x+off).length;qAns=q.a.map((x,k)=>T>=q.shows[k]+off?x:'');}}
 const z=ZOOM();let zoomResult=null;
 if(final&&z){const found=[...users.values()].filter(x=>x.answers[z.id]===z.correct).map(x=>x.name);zoomResult={q:z.q,answer:z.a[z.correct],found:found.length,names:found.slice(0,12),total:[...users.values()].filter(x=>Object.hasOwn(x.answers,z.id)).length};}
 const gestureSeconds=s.phase==='film'&&s.gestureOverlay
  ?Math.max(0,Math.ceil(GESTURE_MISSION_SECONDS-(s.time-(s.gestureOverlayStartTime||0))))
  :s.phase==='gesture'?Math.max(0,Math.ceil(GESTURE_MISSION_SECONDS-(Date.now()-(s.gestureStartTime||Date.now()))/1000)):0;
 const gestureActive=gestureSeconds>0&&(s.phase==='gesture'||(s.phase==='film'&&s.gestureOverlay));
 return {homeUnlocked:!!s.homeUnlocked,trailerAvailable:!!trailerPath(),trailerPlaying:!!s.trailerPlaying,trailerSerial:s.trailerSerial||0,trailerRevision:s.trailerRevision||0,soundTest:{serial:Number(s.soundTestSerial)||0,age:s.soundTestAt?Math.max(0,Math.round((Date.now()-s.soundTestAt)/1000)):9999,result:soundTestReport.serial===Number(s.soundTestSerial||0)?soundTestReport.result:''},tvAudio:Date.now()-tvAudioReport.updated<25000?{connected:true,playing:tvAudioReport.playing,blocked:tvAudioReport.blocked,error:tvAudioReport.error}:{connected:false,playing:false,blocked:false,error:''},phase:s.phase,time:s.time,playing:s.playing,revision:s.revision,seekSerial:s.seekSerial||0,continuousWatch:!!s.continuousWatch,sideGame:gestureActive?'gesture':null,gestureRemaining:gestureSeconds,video:s.video,remoteVideo:s.remoteVideo||{type:'none',id:null,url:null},videoTitle:s.videoTitle||'TOUCHSCREEN – Interaktive Dokumentation',welcomeMusic:s.welcomeMusic||{url:'',type:'',id:'',on:false},musicPlan:s.musicPlan||{welcome:{mode:'touch'},end:{mode:'off'}},podiumPlan:s.podiumPlan||{mode:'own'},podiumFiles:podiumFiles(),spotifyClientId:s.spotifyClientId||'',spotifyLinked:!!spotifyAuth?.refreshToken,soundtrack:s.soundtrack||{pause:true,results:true,volume:.25},subtitles:s.subtitles,videoVolume:s.videoVolume??1,localMedia:s.video?.type==='local'?{ready:!!localMedia.lastSeen&&Date.now()-localMedia.lastSeen<20000,name:localMedia.name,size:localMedia.size,duration:localMedia.duration}:null,captionSize:s.captionSize||100,captionPosition:s.captionPosition||11,captionsRevision:s.captionsRevision||0,subtitleOffset:s.subtitleOffset,quizOffset:s.quizOffset,resultsAt:s.resultsAt||0,clockSource:s.clockSource||'tv',tvReloadRequest:s.tvReloadRequest||0,
  quiz:a.index>=0?{index:q.type==='zoom'?-1:normal.indexOf(q),total:normal.length,id:q.id,type:q.type||'quiz',chapter:q.chapter,q:qText??q.q,a:qAns??q.a,shown:qShown,duration:q.type==='zoom'?ZOOM_MISSION_SECONDS:((s.phase==='demo'||s.demoOverlay)?45:30),remaining:a.remaining,accepting:a.accepting,listen:!!a.listen,foundCount:q.type==='zoom'?[...users.values()].filter(x=>Object.hasOwn(x.answers,q.id)).length:0,jokers:!!(q.hint||Number.isInteger(q.fifty)),answeredCount:[...users.values()].filter(x=>Object.hasOwn(x.answers,q.id)).length}:null,
  waitReveal:!!(a.index<0&&pq),player,participants:users.size,ranking:final?rank:[],zoomResult,feedbackCount:feedback.length,captionsAvailable:!!s.cloudCaptions||fs.existsSync(SUB_FILE)||fs.existsSync(BUNDLED_SUB_FILE),captionsBuiltIn:!s.cloudCaptions&&!fs.existsSync(SUB_FILE)&&fs.existsSync(BUNDLED_SUB_FILE),nextCue:nextCueIn(),tvMuted:s.tvMutedAt&&Date.now()-s.tvMutedAt<6000?!!s.tvMuted:null};
}
function startZoom(){const z=ZOOM();if(!z)return false;
 if(s.phase==='film'){
  s.zoomDone=true;s.zoomDismissed=false;s.revision++;persist();return true;
 }
 s.phase='zoom';s.playing=false;s.zoomStart=Date.now();s.zoomDone=true;s.revision++;persist();return true;}
function endZoom(){
 if(s.phase==='film'){
  if(!s.zoomOverlay)s.zoomDismissed=true;
  s.zoomOverlay=false;s.revision++;persist();return;
 }
 if(s.phase!=='zoom')return;
 s.phase='film';s.playing=true;s.revision++;persist();
}
setInterval(()=>{const z=ZOOM();if(s.phase==='zoom'&&z&&Date.now()-s.zoomStart>=(z.duration||30)*1000+250)endZoom();},1000);
setInterval(()=>{
 if(s.phase==='gesture'&&s.gestureStartTime&&Date.now()-s.gestureStartTime>=GESTURE_MISSION_SECONDS*1000){
  s.phase=s.gestureReturnPhase||'welcome';s.playing=false;s.gestureStartTime=0;s.revision++;persist();
 }
},1000);
setInterval(()=>{if(s.phase==='results'&&s.resultsAt&&Date.now()-s.resultsAt>=45000){s.phase='end';s.playing=false;s.revision++;persist();}},1000);
function spotifySelection(value){
 let url;
 try{url=new URL(String(value||'').trim());}catch{return null;}
 if(url.protocol!=='https:'||url.hostname!=='open.spotify.com')return null;
 const sections=url.pathname.split('/').filter(Boolean),offset=sections[0]?.startsWith('intl-')?1:0;
 const type=sections[offset]==='embed'?sections[offset+1]:sections[offset];
 const id=sections[offset]==='embed'?sections[offset+2]:sections[offset+1];
 if(!['track','playlist','album'].includes(type)||!/^[A-Za-z0-9]{22}$/.test(id||''))return null;
 return {url:'https://open.spotify.com/'+type+'/'+id,type,id,on:false};
}
function youtubeId(link){try{const u=new URL(link);if(['youtu.be','www.youtu.be'].includes(u.hostname))return /^[\w-]{11}$/.test(u.pathname.slice(1,12))?u.pathname.slice(1,12):null;
 if(['youtube.com','www.youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(u.hostname)){const id=u.searchParams.get('v')||(u.pathname.match(/\/(?:embed|shorts|live)\/([\w-]{11})/)||[])[1];return /^[\w-]{11}$/.test(id||'')?id:null;}}catch{}return null;}
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.vtt':'text/vtt; charset=utf-8'};
async function serve(res,file,type){try{const st=await fsp.stat(file);res.writeHead(200,{'Content-Type':type,'Content-Length':st.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});fs.createReadStream(file).pipe(res);}catch{send(res,404,{error:'Datei fehlt'});}}
async function media(req,res){
 let st;try{st=await fsp.stat(VIDEO_FILE);}catch{return send(res,404,{error:'Noch kein Video gespeichert'});}
 const size=st.size,range=req.headers.range;let start=0,end=size-1,code=200;
 if(range){const m=/bytes=(\d+)-(\d*)/.exec(range);if(!m)return send(res,416,{error:'Range ungueltig'});start=+m[1];end=m[2]?Math.min(end,+m[2]):end;if(start>=size||start>end){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end();}code=206;}
 const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-start+1,'Cache-Control':'no-store'};
 if(code===206)headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
 res.writeHead(code,headers);if(req.method==='HEAD')return res.end();fs.createReadStream(VIDEO_FILE,{start,end}).pipe(res);
}
// Spotify: one shared login (from phone/admin) so the LG-TV page can control the
// Spotify app on the TV with the TV remote. Only the public Client ID + PKCE refresh
// token are stored; there is no Spotify secret.
let spotifyAuth=null;
try{spotifyAuth=JSON.parse(fs.readFileSync(SPOTIFY_FILE,'utf8'));}catch{}
function saveSpotifyAuth(){fsp.writeFile(SPOTIFY_FILE,JSON.stringify(spotifyAuth||{})).catch(()=>{});}
let spotifyRefreshing=null;
async function spotifyAccess(){
 if(!spotifyAuth?.refreshToken||!spotifyAuth?.clientId)throw Object.assign(Error('Spotify ist noch nicht verbunden. Öffne einmal die Handy-Fernbedienung oder den Admin und melde dich bei Spotify an.'),{status:404});
 if(spotifyAuth.accessToken&&Date.now()<spotifyAuth.expiresAt-90000)return spotifyAuth;
 if(!spotifyRefreshing)spotifyRefreshing=(async()=>{
  const r=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:spotifyAuth.refreshToken,client_id:spotifyAuth.clientId}),signal:AbortSignal.timeout(15000)});
  const j=await r.json().catch(()=>({}));
  if(!r.ok){if(r.status===400){spotifyAuth=null;saveSpotifyAuth();}throw Object.assign(Error('Spotify-Anmeldung abgelaufen. Bitte am Handy erneut mit Spotify anmelden.'),{status:401});}
  spotifyAuth={...spotifyAuth,accessToken:j.access_token,expiresAt:Date.now()+Number(j.expires_in||3600)*1000,refreshToken:j.refresh_token||spotifyAuth.refreshToken};
  saveSpotifyAuth();return spotifyAuth;
 })().finally(()=>{spotifyRefreshing=null;});
 return spotifyRefreshing;
}
async function handler(req,res){
 const u=new URL(req.url,'http://localhost'),p=u.pathname,m=req.method;
 if(m==='GET'&&(p==='/'||p==='/index.html'||p==='/join'||p==='/control'||p==='/quellen'||p==='/spotify-callback'))return serve(res,path.join(ROOT,'index.html'),mime['.html']);
 if((m==='GET'||m==='HEAD')&&p==='/welcome-music.wav'){
  // Standard HTML5 PCM audio for LG WebOS; no Spotify authorization or AudioContext needed.
  const wav=require('./welcome-audio.js')();
  let first=0,last=wav.length-1,status=200;
  const range=req.headers.range;
  if(range){
   const match=/^bytes=(\d+)-(\d*)$/.exec(range);
   if(!match)return send(res,416,{error:'Ungültiger Audio-Range.'});
   first=Number(match[1]);last=match[2]?Math.min(last,Number(match[2])):last;
   if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first>=wav.length||first>last){
    res.writeHead(416,{'Content-Range':'bytes */'+wav.length});return res.end();
   }
   status=206;
  }
  const headers={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Content-Length':String(last-first+1),'Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff'};
  if(status===206)headers['Content-Range']='bytes '+first+'-'+last+'/'+wav.length;
  res.writeHead(status,headers);
  return m==='HEAD'?res.end():res.end(wav.subarray(first,last+1));
 }
 if(m==='GET'&&(p==='/app.js'||p==='/style.css'||p==='/quiz-polish.css'||p==='/handout.css'||p==='/spotify-connect.js'||p==='/touch-soundtrack.js'||p==='/chess.js'||p==='/chess-worker.js'))return serve(res,path.join(ROOT,p.slice(1)),mime[path.extname(p)]);
 if((m==='GET'||m==='HEAD')&&/^\/podium-music\/p[123]\.(mp3|ogg|wav|m4a)$/.test(p)){
  const file=path.join(PODIUM_DIR,path.basename(p));let st;try{st=await fsp.stat(file);}catch{return send(res,404,{error:'Datei fehlt'});}
  const type={mp3:'audio/mpeg',ogg:'audio/ogg',wav:'audio/wav',m4a:'audio/mp4'}[p.split('.').pop()],size=st.size,headers={'Content-Type':type,'Accept-Ranges':'bytes','Cache-Control':'public, max-age=604800'};
  let first=0,last=size-1,status=200;const rg=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
  if(rg){first=Number(rg[1]);if(rg[2])last=Math.min(last,Number(rg[2]));if(first>last||first>=size){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end();}status=206;headers['Content-Range']='bytes '+first+'-'+last+'/'+size;}
  headers['Content-Length']=last-first+1;res.writeHead(status,headers);if(m==='HEAD')return res.end();return fs.createReadStream(file,{start:first,end:last}).pipe(res);
 }
 if((m==='GET'||m==='HEAD')&&/^\/podium\/(drumroll|p1|p2|p3)\.wav$/.test(p)){
  const wav=require('./podium-audio.js')(p.slice(8,-4));if(!wav)return send(res,404,{error:'Fehlt'});
  const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');let first=0,last=wav.length-1,status=200;
  if(range){first=Number(range[1]);if(range[2])last=Math.min(last,Number(range[2]));if(first>last||first>=wav.length){res.writeHead(416,{'Content-Range':'bytes */'+wav.length});return res.end();}status=206;}
  const h={'Content-Type':'audio/wav','Accept-Ranges':'bytes','Content-Length':String(last-first+1),'Cache-Control':'public, max-age=86400'};if(status===206)h['Content-Range']='bytes '+first+'-'+last+'/'+wav.length;
  res.writeHead(status,h);return m==='HEAD'?res.end():res.end(wav.subarray(first,last+1));
 }
 if((m==='GET'||m==='HEAD')&&(p==='/trailer-loop.mp4'||p==='/trailer-poster.jpg')){
  // Feste Dateien im Projekt: stumme Schleife für die Startseite und Standbild.
  const file=path.join(ROOT,p.slice(1));let st;try{st=await fsp.stat(file);}catch{return send(res,404,{error:'Datei fehlt'});}
  const type=p.endsWith('.jpg')?'image/jpeg':'video/mp4',size=st.size,headers={'Content-Type':type,'Accept-Ranges':'bytes','Cache-Control':'public, max-age=604800','X-Content-Type-Options':'nosniff'};
  let first=0,last=size-1,status=200;const rg=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');
  if(rg&&(rg[1]||rg[2])){if(!rg[1]){first=Math.max(0,size-Number(rg[2]));}else{first=Number(rg[1]);if(rg[2])last=Math.min(last,Number(rg[2]));}
   if(first>=size||first>last){res.writeHead(416,{...headers,'Content-Range':'bytes */'+size});return res.end();}status=206;headers['Content-Range']='bytes '+first+'-'+last+'/'+size;}
  headers['Content-Length']=last-first+1;res.writeHead(status,headers);if(m==='HEAD')return res.end();
  return fs.createReadStream(file,{start:first,end:last,highWaterMark:1024*1024}).pipe(res);
 }
 if(m==='GET'&&p==='/touchscreen-motiv.svg')return serve(res,path.join(ROOT,'touchscreen-motiv.svg'),'image/svg+xml');
 if(m==='GET'&&p==='/easter-scene.svg')return serve(res,path.join(ROOT,'easter-scene.svg'),'image/svg+xml');
 if(m==='GET'&&p==='/easter-egg-scene.svg')return serve(res,path.join(ROOT,'easter-egg-scene.svg'),'image/svg+xml');
 if(m==='GET'&&p==='/easter-egg-scene.jpg')return serve(res,path.join(ROOT,'easter-egg-scene.jpg'),'image/jpeg');
 if(m==='GET'&&(p==='/compat.js'||p==='/audio-out.js'||p==='/easter-game.js'||p==='/easter-game.css'||p==='/finger-mission.js'||p==='/finger-mission.css'))return serve(res,path.join(ROOT,p.slice(1)),p.endsWith('.js')?'application/javascript; charset=utf-8':'text/css; charset=utf-8');
 if(m==='GET'&&p==='/easter-demo')return serve(res,path.join(ROOT,'easter-demo.html'),'text/html; charset=utf-8');
 if(m==='GET'&&p==='/touch-icon.svg')return serve(res,path.join(ROOT,'touch-icon.svg'),'image/svg+xml');
 if(m==='GET'&&p==='/site.webmanifest')return serve(res,path.join(ROOT,'site.webmanifest'),'application/manifest+json; charset=utf-8');
 if(m==='GET'&&(p==='/watch'||p==='/host'))return serve(res,path.join(ROOT,'party.html'),'text/html; charset=utf-8');
 if(m==='GET'&&(p==='/party.js'||p==='/party.css'))return serve(res,path.join(ROOT,p.slice(1)),mime[path.extname(p)]);
  if(m==='GET'&&p==='/host-upload.js')return serve(res,path.join(ROOT,'host-upload.js'),'application/javascript; charset=utf-8');
 if(m==='GET'&&p==='/api/trailer/status')return send(res,200,{available:!!trailerPath(),homeUnlocked:!!s.homeUnlocked,temporary:!S3.enabled});
 if(m==='POST'&&p==='/api/trailer/access'){
  if(!isAdmin(req))return unauthorized(res);
  const b=await read(req,1000);if(typeof b.unlocked!=='boolean')return send(res,400,{error:'Freigabe muss true oder false sein'});
  s.homeUnlocked=b.unlocked;s.revision++;await persist();return send(res,200,{ok:true,homeUnlocked:s.homeUnlocked});
 }
 if(m==='POST'&&p==='/api/trailer/upload'){
  if(!isAdmin(req))return unauthorized(res);
  if(!['welcome','end','handout'].includes(s.phase))return send(res,409,{error:'Trailer nur vor oder nach dem Film austauschen'});
  const max=110*1024*1024,declared=Number(req.headers['content-length']||0);
  if(declared>max)return send(res,413,{error:'Trailer zu groß (max. 110 MB)'});
  const tmp=TRAILER_FILE+'.part-'+crypto.randomBytes(6).toString('hex');
  let n=0,failed=false;
  try{
   const out=fs.createWriteStream(tmp,{flags:'wx'});
   await new Promise((resolve,reject)=>{
    req.on('data',chunk=>{n+=chunk.length;if(n>max){failed=true;req.destroy(Error('Maximale Größe überschritten'));return;}if(!out.write(chunk))req.pause();});
    out.on('drain',()=>req.resume());
    req.on('end',()=>out.end());req.on('error',reject);out.on('error',reject);out.on('finish',resolve);
   });
   const fd=await fsp.open(tmp,'r'),header=Buffer.alloc(12);
   try{await fd.read(header,0,12,0);}finally{await fd.close();}
   if(n<1024||header.toString('ascii',4,8)!=='ftyp')throw Error('Keine gültige MP4-Datei');
   await fsp.rename(tmp,TRAILER_FILE);
   s.trailerRevision=(s.trailerRevision||0)+1;s.revision++;await persist();
   // With R2/S3 the trailer survives Render restarts and new deploys.
   if(S3.enabled)S3.putTrailerFile(TRAILER_FILE).then(()=>console.log('Trailer im Cloud-Speicher gesichert.')).catch(e=>console.error(e.message));
   return send(res,200,{ok:true,bytes:n,temporary:!S3.enabled});
  }catch(e){await fsp.unlink(tmp).catch(()=>{});if(!res.headersSent&&!res.destroyed)return send(res,400,{error:e.message});return;}
 }
 if((m==='GET'||m==='HEAD')&&p==='/api/trailer/video'){
  const tfile=trailerPath();let st;try{st=await fsp.stat(tfile||TRAILER_FILE);}catch{return send(res,404,{error:'Kein Trailer auf dem Server. Bitte neu hochladen.'});}
  const size=st.size,etag='"'+Math.round(st.mtimeMs).toString(36)+'-'+size.toString(36)+'"';
  const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'private, max-age=86400','ETag':etag,'X-Content-Type-Options':'nosniff'};
  if(req.headers['if-none-match']===etag&&!req.headers.range){res.writeHead(304,headers);return res.end();}
  let first=0,last=size-1,status=200;
  const requested=req.headers.range;
  if(requested&&(!req.headers['if-range']||req.headers['if-range']===etag)){
   const match=/^bytes=(\d*)-(\d*)$/.exec(requested);
   if(!match||(!match[1]&&!match[2]))return send(res,416,{error:'Ungültiger Video-Bereich.'});
   if(!match[1]){const suffix=Number(match[2]);first=Math.max(0,size-suffix);}
   else{first=Number(match[1]);if(match[2])last=Math.min(last,Number(match[2]));}
   if(first>=size||first>last){res.writeHead(416,{...headers,'Content-Range':'bytes */'+size});return res.end();}
   status=206;headers['Content-Range']='bytes '+first+'-'+last+'/'+size;
  }
  headers['Content-Length']=last-first+1;
  res.writeHead(status,headers);
  if(m==='HEAD')return res.end();
  return fs.createReadStream(tfile,{start:first,end:last,highWaterMark:1024*1024}).pipe(res);
 }
 if(m==='POST'&&p==='/api/spotify/link'){
  if(!isAdmin(req))return unauthorized(res);
  const b=await read(req,6000),clientId=String(b.clientId||''),refresh=String(b.refresh_token||'');
  if(!/^[A-Za-z0-9]{32}$/.test(clientId)||refresh.length<20||refresh.length>1000)return send(res,400,{error:'Spotify-Anmeldedaten unvollständig.'});
  spotifyAuth={clientId,refreshToken:refresh,accessToken:String(b.access_token||''),expiresAt:Number(b.expiresAt)||0,linkedAt:Date.now()};
  saveSpotifyAuth();s.revision++;return send(res,200,{ok:true});
 }
 if(m==='POST'&&p==='/api/spotify/unlink'){
  if(!isAdmin(req))return unauthorized(res);
  spotifyAuth=null;saveSpotifyAuth();s.revision++;return send(res,200,{ok:true});
 }
 if(m==='GET'&&p==='/api/spotify/token'){
  const admin=isAdmin(req);if(!admin&&!isTv(req))return unauthorized(res);
  try{const a=await spotifyAccess();return send(res,200,{access_token:a.accessToken,expiresAt:a.expiresAt,clientId:a.clientId,...(admin?{refresh_token:a.refreshToken}:{})});}
  catch(e){return send(res,e.status||500,{error:e.message});}
 }
 if(m==='GET'&&p==='/api/teacher/overview'){
  if(!isTeacher(req))return send(res,403,{error:'Lehrer-Code stimmt nicht.'});
  const list=[...users.values()],a=active(),cur=a.index>=0?Q[a.index]:null,pq=pendingQuestion(a);
  const questions=Q.map((q,i)=>{const answered=list.filter(x=>Object.hasOwn(x.answers||{},q.id)),right=answered.filter(x=>x.answers[q.id]===q.correct);
   const hide=pq&&pq.id===q.id;return {nr:i+1,id:q.id,type:q.type||'quiz',chapter:q.chapter,q:q.q,answer:hide?'':q.a?.[q.correct]??'',open:q.open,answered:answered.length,correct:hide?null:right.length};});
  const players=[...users.entries()].map(([id,x])=>{const ans=Object.entries(x.answers||{}).filter(([qid])=>!pq||qid!==pq.id);const ok=ans.filter(([qid,c])=>{const q=Q.find(y=>y.id===qid);return q&&c===q.correct;}).length;
   return {name:x.name,role:x.role,score:(x.score||0)-hiddenPoints(x,pq),correct:ok,wrong:ans.length-ok,online:Number.isFinite(x.lastSeen)&&Date.now()-x.lastSeen<30000};}).sort((p1,p2)=>p2.score-p1.score||p1.name.localeCompare(p2.name,'de'));
  const fb=feedback.slice(-60);const rated=fb.filter(f=>f.rating>0);
  return send(res,200,{phase:s.phase,time:s.time,playing:s.playing,participants:users.size,
   current:cur?{nr:a.index+1,q:cur.q,type:cur.type||'quiz',remaining:a.remaining,accepting:a.accepting,answered:list.filter(x=>Object.hasOwn(x.answers||{},cur.id)).length}:null,
   questions,players,feedback:{count:feedback.length,average:rated.length?Math.round(rated.reduce((t,f)=>t+f.rating,0)/rated.length*10)/10:null,latest:fb.slice(-12).reverse().map(f=>({text:f.text,rating:f.rating}))}});
 }
 if(m==='GET'&&p==='/api/state')return send(res,200,publicState(u.searchParams.get('id')));
 if(m==='GET'&&p==='/api/version')return send(res,200,{version:BUILD_VERSION});
 if(m==='GET'&&p==='/api/health')return send(res,200,{ok:true,questionCount:Q.length,now:Date.now(),cloudStorageConfigured:S3.enabled});
 if(m==='GET'&&p==='/api/storage/status')return send(res,200,{configured:S3.enabled,durable:S3.enabled,settingsReady:!!cloudManifest?.settings,videoReady:!!cloudManifest?.video,subtitlesReady:!!cloudManifest?.captions,maximumBytes:10*1024**3,partSize:16*1024**2});
 if((m==='GET'||m==='HEAD')&&p==='/api/storage/video'){
  if(!S3.enabled)return send(res,503,{error:'Cloud-Speicher nicht eingerichtet.'});
  res.writeHead(302,{'Location':S3.videoUrl(),'Cache-Control':'private, no-store','Referrer-Policy':'strict-origin-when-cross-origin'});return res.end();
 }
 if(m==='POST'&&p==='/api/storage/start'){
  if(!isStoragePublisher(req))return unauthorized(res);if(!S3.enabled)return send(res,503,{error:'Dauerhafter S3/R2-Speicher ist noch nicht konfiguriert.'});
  const b=await read(req,2000),size=Number(b.size),name=String(b.name||'');
  if(!Number.isSafeInteger(size)||size<=0||size>10*1024**3||!name.toLowerCase().endsWith('.mp4'))return send(res,400,{error:'Bitte eine MP4-Datei bis 10 GB auswählen.'});
  let uploadId=b.uploadId;let parts=[];
  if(uploadId){parts=await S3.list(uploadId);}else{uploadId=await S3.initiate();}
  return send(res,200,{ok:true,uploadId,parts,partSize:16*1024**2,keyHint:'touch-live/master-video.mp4'});
 }
 if(m==='POST'&&p==='/api/storage/part'){
  if(!isStoragePublisher(req))return unauthorized(res);if(!S3.enabled)return send(res,503,{error:'S3/R2-Speicher fehlt.'});
  const b=await read(req,3000),number=Number(b.number);
  return send(res,200,{ok:true,url:S3.partUrl(b.uploadId,number),partNumber:number});
 }
 if(m==='POST'&&p==='/api/storage/parts'){
  if(!isStoragePublisher(req))return unauthorized(res);if(!S3.enabled)return send(res,503,{error:'S3/R2-Speicher fehlt.'});
  const b=await read(req,3000);return send(res,200,{parts:await S3.list(b.uploadId)});
 }
 if(m==='POST'&&p==='/api/storage/complete'){
  if(!isStoragePublisher(req))return unauthorized(res);if(!S3.enabled)return send(res,503,{error:'S3/R2-Speicher fehlt.'});
  if(!['welcome','end','handout'].includes(s.phase))return send(res,409,{error:'Während der laufenden Vorführung kann die Filmquelle nicht ersetzt werden. Bitte zuerst Willkommen anzeigen.'});
   const b=await read(req,70000),size=Number(b.size),partSize=16*1024**2,parts=b.parts;
  if(!Number.isSafeInteger(size)||size<=0||size>10*1024**3||!Array.isArray(parts)||parts.length!==Math.ceil(size/partSize))return send(res,400,{error:'Videogröße oder Blockliste unvollständig.'});
  const known=await S3.list(b.uploadId);
  if(known.length!==parts.length||known.reduce((x,y)=>x+y.size,0)!==size||parts.some(x=>!known.some(k=>k.number===x.number&&String(k.etag).replace(/"/g,'').toLowerCase()===String(x.etag).replace(/"/g,'').toLowerCase())))return send(res,409,{error:'Nicht alle Blöcke liegen vollständig im Cloud-Speicher.'});
  await S3.complete(b.uploadId,parts);
  let config={};try{config=await S3.manifest()||{};}catch(e){console.error(e.message);}
  config.video={name:String(b.name||'touchscreen.mp4').slice(0,120),size,uploadedAt:new Date().toISOString()};
  await S3.putManifest(config);cloudManifest=config;
  s.video={type:'url',url:'/api/storage/video',id:null,storage:'s3'};s.phase='welcome';s.time=0;s.playing=false;s.zoomDone=false;s.clockSource='host';s.lastHostTick=0;await saveDurableMediaSettings();s.revision++;await persist();
  return send(res,200,{ok:true,videoReady:true,durable:true});
 }

 if(m==='GET'&&p==='/api/host/participants'){
  if(!isCohost(req)&&!isAdmin(req))return unauthorized(res);
  const questions=Q.map(q=>({id:q.id,type:q.type||'quiz',chapter:q.chapter,text:q.q,open:q.open,close:q.close}));
  const players=[...users.entries()].map(([playerId,u])=>{
   const answers=Q.map(q=>{
    const has=Object.hasOwn(u.answers||{},q.id),choice=has?u.answers[q.id]:null;
    return {id:q.id,status:!has?'unanswered':choice===q.correct?'correct':'wrong',choice,isZoom:q.type==='zoom'};
   });
   return {id:playerId,name:u.name,role:u.role,online:Number.isFinite(u.lastSeen)&&Date.now()-u.lastSeen<30000,score:u.score||0,fakeScore:Number.isFinite(u.fakeScore)?u.fakeScore:null,answered:answers.filter(a=>a.status!=='unanswered').length,
    correct:answers.filter(a=>a.status==='correct').length,wrong:answers.filter(a=>a.status==='wrong').length,answers};
  }).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name,'de'));
  return send(res,200,{ok:true,players,questions,participantCount:players.length,phase:s.phase,time:s.time});
 }
 if(m==='POST'&&p==='/api/host/participants/manage'){
  if(!isAdmin(req)&&!isCohost(req))return unauthorized(res);
  const b=await read(req,2000),action=String(b.action||'');
  if(!['rename','reset','delete','resetAll','clearAll','prank','prankOff','prankOffAll'].includes(action))
   return send(res,400,{error:'Aktion nicht erlaubt.'});
  // Streich-Modus: Der Schüler sieht auf seinem Gerät einen anderen Punktestand. Die echten Punkte bleiben gespeichert,
  // Admin, Lehrkraft, Rangliste und Siegerehrung zählen immer die echten Punkte.
  if(action==='prankOffAll'){for(const u of users.values())delete u.fakeScore;saveUsers();s.revision++;await persist();return send(res,200,{ok:true,action,participants:users.size});}
  if(action==='resetAll'||action==='clearAll'){
   if(action==='clearAll'){
    s.removedUserIds=[...new Set([...(s.removedUserIds||[]),...users.keys()])].slice(-500);
    users.clear();
   }
   else for(const u of users.values()){
    u.answers={};u.score=0;u.jokers={};u.zoomPoints=0;
   }
  }else{
   const id=String(b.id||'');
   if(!/^[a-f0-9]{32}$/.test(id)||!users.has(id))return send(res,404,{error:'Teilnehmer nicht gefunden. Liste aktualisieren.'});
   if(action==='delete'){users.delete(id);s.removedUserIds=[...new Set([...(s.removedUserIds||[]),id])].slice(-500);}
   else if(action==='reset'){
    const u=users.get(id);u.answers={};u.score=0;u.jokers={};u.zoomPoints=0;delete u.fakeScore;
   }else if(action==='rename'){
    const name=String(b.name||'').trim().replace(/\s+/g,' ').slice(0,26);
    if(name.length<2||name.length>26||/[<>\x00-\x1f]/.test(name))return send(res,400,{error:'Bitte einen Namen mit 2–26 gültigen Zeichen eingeben.'});
    const u=users.get(id);u.name=name;u.adminRenamed=true;
   }else if(action==='prank'){
    const v=Math.round(Number(b.value));
    if(!Number.isFinite(v)||v<0||v>99999)return send(res,400,{error:'Bitte eine Punktzahl von 0 bis 99999 eingeben.'});
    users.get(id).fakeScore=v;
   }else if(action==='prankOff'){delete users.get(id).fakeScore;
   }
  }
  saveUsers();s.revision++;await persist();
  return send(res,200,{ok:true,action,participants:users.size});
 }
 if(m==='GET'&&p==='/api/admin-info'){if(!isAdmin(req))return unauthorized(res);return send(res,200,{tvKey:TV,cohostKey:COHOST,teacherKey:TEACHER,questions:Q.map(q=>({id:q.id,type:q.type||'quiz',open:q.open,close:q.close,duration:q.duration,q:q.q,a:q.a,correct:q.correct,chapter:q.chapter,hint:q.hint,fifty:q.fifty})),ranking:[...users.values()].map(x=>({name:x.name,role:x.role,score:x.score,answers:x.answers,jokers:x.jokers||{}})).sort((a,b)=>b.score-a.score),feedback});}
 if(m==='GET'&&p==='/captions.vtt'){
 if(S3.enabled&&s.cloudCaptions){const v=await S3.captionText();if(v!==null){res.writeHead(200,{'Content-Type':'text/vtt; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'*'});return res.end(v);}}
 return serve(res,fs.existsSync(SUB_FILE)?SUB_FILE:BUNDLED_SUB_FILE,mime['.vtt']);
 }
 if((m==='GET'||m==='HEAD')&&p==='/media/video')return media(req,res);
 if(m==='POST'&&p==='/api/join'){
 const b=await read(req,2000),name=String(b.name||'').trim().slice(0,26),role=b.role==='teacher'?'teacher':'student';
 if(!name)return send(res,400,{error:'Bitte einen Namen eingeben.'});
 const id=/^[a-f0-9]{32}$/.test(String(b.id||''))?b.id:crypto.randomBytes(16).toString('hex');
 if((s.removedUserIds||[]).includes(id))return send(res,410,{error:'Diese Teilnahme wurde von der Regie entfernt. Bitte erneut mit einem neuen Teilnahmeplatz anmelden.'});
 if(!users.has(id))users.set(id,{name,role,answers:{},score:0,jokers:{},lastSeen:Date.now()});
 else {const u=users.get(id);if(!u.adminRenamed)u.name=name;u.role=role;u.lastSeen=Date.now();}
 saveUsers();
 return send(res,200,{ok:true,id});
 }
 if(m==='POST'&&p==='/api/easter/find'){
 const b=await read(req,1000),x=users.get(String(b.id||'')),a=active(),z=ZOOM();
 if(!x)return send(res,403,{error:'Bitte zuerst mit deinem Namen teilnehmen.'});
 if(!z||!(s.phase==='zoom'||(s.phase==='film'&&Q[a.index]?.id===z.id))||a.index<0||!a.accepting)return send(res,409,{error:'Die Easter-Egg-Suche läuft gerade nicht mehr.'});
 if(Object.hasOwn(x.answers,z.id))return send(res,409,{error:'Easter Egg wurde bereits gefunden.'});
 const px=Number(b.x),py=Number(b.y),zoom=Number(b.zoom);
 if(!Number.isFinite(px)||!Number.isFinite(py)||!Number.isFinite(zoom)||px<0||px>1000||py<0||py>620||zoom>8.05)return send(res,400,{error:'Zoome ins Bild und tippe das versteckte Objekt an.'});
 if(zoom<3.95)return send(res,400,{error:'Erst auf mindestens 400 % zoomen, dann das Ei antippen.'});
 // 17.11.: Neues Wimmelbild – das bemalte Easter Egg steckt im Schilf am Steg (Bildpunkt 447/476).
 if(Math.abs(px-447)>10||Math.abs(py-476)>10)return send(res,400,{error:'Noch nicht gefunden. Kein Punktabzug – weitersuchen!'});
 const bonus=Math.min(130,Math.max(0,Math.round(a.remaining/ZOOM_MISSION_SECONDS*130/10)*10)),points=170+bonus;
 x.answers[z.id]=z.correct;x.zoomPoints=points;x.score+=points;saveUsers();
 return send(res,200,{ok:true,correct:true,points,message:'Mission erfüllt! Das Easter Egg wurde entdeckt und deine Punkte wurden gespeichert.'});
 }
 if(m==='POST'&&p==='/api/answer'){
 const b=await read(req,1000),x=users.get(String(b.id||'')),a=active();
 if(!x)return send(res,400,{error:'Bitte erneut anmelden.'});
 if(a.index<0||!a.accepting)return send(res,409,{error:a.listen?'Gleich geht es los – die 30 Sekunden starten noch.':'Die Quizzeit ist vorbei.'});
 const q=Q[a.index],choice=Number(b.choice);
 if(q.type==='zoom')return send(res,409,{error:'Hier musst du das Easter Egg im Bild finden – eine Antwort anzuklicken reicht nicht.'});
 if(!Number.isInteger(choice)||choice<0||choice>3)return send(res,400,{error:'Antwort ungueltig'});
 if(Object.hasOwn(x.answers,q.id)){const old=x.answers[q.id];if(old===choice)return send(res,200,{ok:true});if(old===q.correct)x.score-=100;}
 x.answers[q.id]=choice;if(choice===q.correct)x.score+=100;saveUsers();
 return send(res,200,{ok:true});
 }
 if(m==='POST'&&p==='/api/joker'){
 const b=await read(req,1000),x=users.get(String(b.id||'')),a=active(),type=b.type==='hint'?'hint':b.type==='fifty'?'fifty':null;
 if(!x)return send(res,400,{error:'Bitte erneut anmelden.'});
 if(!type)return send(res,400,{error:'Unbekannter Joker'});
 if(a.index<0||!a.accepting)return send(res,409,{error:'Gerade läuft keine Frage.'});
 const q=Q[a.index];if(!(q.hint||Number.isInteger(q.fifty)))return send(res,409,{error:'Joker gibt es nur im Abschlussquiz.'});
 if(Object.hasOwn(x.answers,q.id))return send(res,409,{error:'Schon beantwortet.'});
 x.jokers=x.jokers||{};if(x.jokers[type])return send(res,409,{error:'Dieser Joker ist schon aufgebraucht.'});
 x.jokers[type]=q.id;saveUsers();return send(res,200,{ok:true});
 }
 if(m==='POST'&&p==='/api/feedback'){
 const b=await read(req,8000);
 const text=String(b.text||'').trim().slice(0,3000);if(!text)return send(res,400,{error:'Bitte zuerst etwas eintragen.'});
 feedback.push({text,rating:Math.min(10,Math.max(0,Number(b.rating)||0)),at:new Date().toISOString()});if(feedback.length>500)feedback.splice(0,feedback.length-500);
 fsp.writeFile(FEEDBACK_FILE,JSON.stringify(feedback)).catch(console.error);
 return send(res,200,{ok:true});
 }
 if(m==='POST'&&p==='/api/host/tick'){
 if(!isCohost(req))return unauthorized(res);
 const b=await read(req,1000);
 if(s.phase!=='film')return send(res,200,{ok:false,phase:s.phase});
 if(s.video?.type==='local')return send(res,200,{ok:false,ignored:'local_hdmi_tv_controls_clock'});
 const t=Number(b.time);
 if(!Number.isFinite(t)||t<0||t>20000)return send(res,400,{error:'Ungueltige Filmzeit'});
 // The real host player provides authoritative film time. Delayed network
 // responses must not rewind the quiz or push the viewer's player backwards.
 if(s.continuousWatch){
  if(!s.playing)return send(res,200,{ok:true,ignored:'presenter_paused',time:s.time,playing:false});
  if(t+.65<s.time)return send(res,200,{ok:true,ignored:'stale_backward_tick',time:s.time,playing:s.playing});
 }
 s.clockSource='host';s.lastHostTick=Date.now();s.time=Math.round(t*100)/100;clockMark();
 const z=ZOOM();if(z&&!s.zoomDone&&s.time>=z.open&&s.time<z.open+20){startZoom();return send(res,200,{ok:true,zoom:true});}
 // Buffering is not a pause command: only presenter actions can pause a shared screening.
 if(!s.continuousWatch)s.playing=!!b.playing;
 if(b.ended===true&&s.continuousWatch&&s.time<Math.max(...Q.filter(q=>q.type!=='zoom').map(q=>q.close)))
  return send(res,409,{error:'Das YouTube-Video ist vor dem letzten Quiz zu Ende gegangen. Bitte prüfe, ob der vollständige Film verlinkt ist.'});
 if(b.ended===true){s.phase='results';s.resultsAt=Date.now();s.playing=false;s.revision++;await persist();}
 return send(res,200,{ok:true,time:s.time,playing:s.playing});
 }
 if(m==='POST'&&p==='/api/tick'){
 if(!isTv(req))return unauthorized(res);
 const b=await read(req,1000);if(typeof b.muted==='boolean'){s.tvMuted=b.muted;s.tvMutedAt=Date.now();}if(s.phase!=='film')return send(res,200,{ok:false});
 if(s.clockSource==='host'&&Date.now()-(s.lastHostTick||0)<20000)return send(res,200,{ok:true,ignored:'host_is_primary'});
 s.clockSource='tv';if(s.video?.type==='local'&&localMedia.lastSeen)localMedia.lastSeen=Date.now();const t=Number(b.time);
 // 30.11.: Hat der Beamer einen Sprung (Start/Spulen) noch nicht ausgeführt, darf seine alte Zeit den Sprung nicht überschreiben.
 if(b.seek!==undefined&&Number(b.seek)!==Number(s.seekSerial||0))return send(res,200,{ok:true,ignored:'seek_pending',time:s.time});
 if(Number.isFinite(t)&&t>=0&&t<=20000){s.time=Math.round(t*100)/100;clockMark();}
 const z=ZOOM();if(z&&!s.zoomDone&&s.time>=z.open&&s.time<z.open+20){startZoom();return send(res,200,{ok:true,zoom:true});}
 // 30.11.: Der Beamer meldet hier nur seine (evtl. veraltete) Kopie von „playing“ zurück. Früher überschrieb das
 // Pause/Weiter aus Admin und Handy-Regie – jetzt entscheiden nur Admin/Regie über Pause und Weiter.
 if(b.ended===true){s.phase='results';s.resultsAt=Date.now();s.playing=false;s.revision++;await persist();}return send(res,200,{ok:true});
 }
 // LG remote can start/stop the ORIGINAL welcome loop directly, even without Spotify.
 if(m==='POST'&&p==='/api/tv/local-ready'){
   if(!isTv(req))return unauthorized(res);
   if(s.video?.type!=='local')return send(res,409,{error:'Lokaler HDMI-Modus ist im Admin noch nicht ausgewählt.'});
   const b=await read(req,1200);const name=String(b.name||'').trim().slice(0,120);
   const size=Number(b.size),duration=Number(b.duration);
   if(!/\.mp4$/i.test(name)||!Number.isSafeInteger(size)||size<1||size>12*1024**3)return send(res,400,{error:'Bitte eine lokale MP4-Datei auswählen.'});
   localMedia={name,size,duration:Number.isFinite(duration)&&duration>0?duration:0,lastSeen:Date.now()};
   return send(res,200,{ok:true,ready:true});
  }
  if(m==='POST'&&p==='/api/tv/sound-test'){
  if(!isTv(req))return unauthorized(res);
  const b=await read(req,600);const serial=Number(b.serial);
  if(!Number.isFinite(serial)||serial!==Number(s.soundTestSerial||0))return send(res,200,{ok:false});
  const result=['ok','blocked','nosupport','busy'].includes(b.result)?b.result:'';
  soundTestReport={serial,result,updated:Date.now()};s.revision++;
  return send(res,200,{ok:true});
  }
  if(m==='POST'&&p==='/api/tv/audio-status'){
  if(!isTv(req))return unauthorized(res);
  const b=await read(req,1200);
  tvAudioReport={playing:b.playing===true,blocked:b.blocked===true,error:String(b.error||'').slice(0,140),updated:Date.now()};
  return send(res,200,{ok:true});
 }
 if(m==='POST'&&p==='/api/tv/welcome-music'){
  if(!isTv(req))return unauthorized(res);
  const body=await read(req,2000);
  if(s.phase!=='welcome')return send(res,409,{error:'Willkommensmusik ist nur auf der Willkommensfolie verfügbar.'});
  if(typeof body.on!=='boolean')return send(res,400,{error:'Bitte on=true oder on=false angeben.'});
  if(!s.welcomeMusic||typeof s.welcomeMusic!=='object')s.welcomeMusic={url:'',id:'',type:'',on:false};
  s.welcomeMusic.on=body.on;
  s.revision++;
  await persist();
  return send(res,200,{ok:true,on:s.welcomeMusic.on});
 }
 if(m==='POST'&&(p==='/api/admin'||p==='/api/remote'||p==='/api/tv/control')){
 if(p==='/api/tv/control'?!isTv(req):p==='/api/admin'?!isAdmin(req):!isCohost(req))return unauthorized(res);
 const b=await read(req),cmd=b.cmd;
 // 01.12.: Am Beamer-PC selbst nur Start (vor dem Film), Pause/Weiter (im Film) und Tontest.
 if(p==='/api/tv/control'){
  if(!['start','pause','play','soundTest'].includes(cmd))return unauthorized(res);
  if(cmd==='start'&&!['welcome','demo','trailer'].includes(s.phase))return send(res,409,{error:s.phase==='film'?'Der Film läuft schon.':'Film-Start am Beamer nur vom Willkommensbild aus.'});
  if((cmd==='pause'||cmd==='play')&&s.phase!=='film')return send(res,409,{error:'Der Film läuft gerade nicht.'});
  if(cmd!=='soundTest'){s.clockSource='tv';s.lastHostTick=0;}
 }
 if(p==='/api/remote'&&s.video?.type!=='local'&&new Set(['welcome','start','pause','play','seek','restartVideo','gestureEnd','zoomEnd']).has(cmd)){s.clockSource='host';s.lastHostTick=Date.now();}
 if(p==='/api/admin'&&new Set(['welcome','start','pause','play','seek','restartVideo']).has(cmd)){s.clockSource='tv';s.lastHostTick=0;}
 if(p==='/api/remote'&&!new Set(['welcome','start','pause','play','seek','restartVideo','demo','demoNext','results','handout','end','gestureStart','gestureEnd','zoomStart','zoomEnd','videoYoutube','videoLink','startOnline','remoteVideoYoutube','remoteVideoLink','videoStored','musicOn','musicOff']).has(cmd))return unauthorized(res);
 if(cmd==='start'&&s.video?.type==='local'&&(!localMedia.lastSeen||Date.now()-localMedia.lastSeen>25000))return send(res,409,{error:'Lokale MP4 am HDMI-PC noch nicht bereit. Öffne den Beamerlink auf dem Windows-PC und wähle dort die MP4-Datei.'});
 if(['trailerStart','trailerPause','trailerResume','trailerStop'].includes(cmd)){
  if(p!=='/api/admin')return unauthorized(res);
  if(cmd==='trailerStart'){
   if(!trailerPath())return send(res,404,{error:'Bitte zuerst den Trailer im Admin hochladen.'});
   if(!['welcome','end','handout','trailer'].includes(s.phase))return send(res,409,{error:'Trailer nur vor oder nach dem Hauptfilm starten.'});
   s.phase='trailer';s.trailerPlaying=true;s.trailerSerial=(s.trailerSerial||0)+1;s.playing=false;
   if(s.welcomeMusic)s.welcomeMusic.on=false;
  }else if(s.phase==='trailer'&&cmd==='trailerPause')s.trailerPlaying=false;
  else if(s.phase==='trailer'&&cmd==='trailerResume')s.trailerPlaying=true;
  else if(cmd==='trailerStop'&&s.phase==='trailer'){s.phase='welcome';s.trailerPlaying=false;s.playing=false;}
 }
 else if(cmd==='reloadPresentation'){if(!['welcome','end','handout'].includes(s.phase))return send(res,409,{error:'Fernseher nur vor oder nach der Vorführung neu laden.'});s.tvReloadRequest=(s.tvReloadRequest||0)+1;}
 else if(cmd==='welcome'){s.trailerPlaying=false;s.phase='welcome';s.time=0;s.playing=false;s.continuousWatch=false;s.zoomDismissed=false;s.zoomOverlay=false;s.demoOverlay=false;s.gestureOverlay=false;s.gestureStartTime=0;if(!s.welcomeMusic)s.welcomeMusic={url:'',type:'',id:'',on:false};s.welcomeMusic.on=(s.musicPlan?.welcome?.mode||'touch')==='touch';}
 else if(cmd==='startOnline'){
   // Shared online watch is distinct from an HDMI-only screening. Without a
   // browser-readable source, do not fake a stream or ask for a TV file.
   const current=s.video||{type:'none'};
   const mirror=s.remoteVideo||{type:'none'};
   const canStream=v=>v&&['youtube','url','upload'].includes(v.type)&&typeof v.url==='string'&&!!v.url;
   let chosen=canStream(current)?current:canStream(mirror)?{...mirror}:null;
   if(!chosen&&S3.enabled&&cloudManifest?.video)chosen={type:'url',url:'/api/storage/video',id:null,storage:'s3'};
   if(!chosen)return send(res,409,{error:'Für „Zusammen schauen“ fehlt ein Online-Film. Lade die MP4 in deinen Cloud-Speicher hoch oder hinterlege einen YouTube-/direkten HTTPS-MP4-Link. Eine lokale HDMI-MP4 ist in anderen Städten nicht sichtbar.'});
   const promoted=!canStream(current);
   if(promoted)s.video=chosen;
   s.clockSource='host';s.lastHostTick=Date.now();
   s.phase='film';s.time=0;s.playing=true;s.zoomDone=false;s.zoomDismissed=false;s.zoomOverlay=false;s.demoOverlay=false;s.gestureOverlay=false;s.gestureStartTime=0;s.continuousWatch=true;s.zoomStart=0;s.resultsAt=0;s.seekSerial=(s.seekSerial||0)+1;
   if(s.welcomeMusic)s.welcomeMusic.on=false;
   if(promoted&&S3.enabled)await saveDurableMediaSettings();
  }
  else if(cmd==='start'){s.trailerPlaying=false;s.phase='film';s.time=0;s.playing=true;s.zoomDone=false;s.continuousWatch=false;s.zoomDismissed=false;s.zoomOverlay=false;s.demoOverlay=false;s.gestureOverlay=false;s.gestureStartTime=0;s.resultsAt=0;s.seekSerial=(s.seekSerial||0)+1;if(s.welcomeMusic)s.welcomeMusic.on=false;}
 else if(cmd==='restartVideo'){s.phase='film';s.time=0;s.playing=false;s.zoomDone=false;s.zoomDismissed=false;s.zoomOverlay=false;s.resultsAt=0;s.zoomStart=0;s.seekSerial=(s.seekSerial||0)+1;if(s.welcomeMusic)s.welcomeMusic.on=false;}
 else if(cmd==='pause'){
  // A click on /host supplies the actual player position, not the previous
  // 1.3-second heartbeat. This freezes the quiz and all viewers on that frame.
  const t=Number(b.time);
  if(s.phase==='film'&&s.clockSource==='host'&&s.video?.type!=='local'&&b.time!==undefined&&Number.isFinite(t)&&t>=0&&t<=20000)
   s.time=Math.round(t*100)/100;
  s.playing=false;
 }
 else if(cmd==='play'){
  if(s.phase!=='film')s.phase='film';
  const t=Number(b.time);
  if(s.clockSource==='host'&&s.video?.type!=='local'&&b.time!==undefined&&Number.isFinite(t)&&t>=0&&t<=20000)
   s.time=Math.round(t*100)/100;
  s.playing=true;
 }
 else if(cmd==='seek'){const t=Number(b.time);if(!Number.isFinite(t)||t<0||t>20000)return send(res,400,{error:'Zeit ungueltig'});s.time=t;s.phase='film';s.zoomOverlay=false;s.gestureOverlay=false;s.seekSerial=(s.seekSerial||0)+1;const z=ZOOM();if(z&&t<z.open){s.zoomDone=false;s.zoomDismissed=false;}}
 else if(cmd==='demo'){
   if(s.continuousWatch&&s.phase==='film'){s.demoOverlay=true;s.demoIndex=Math.max(0,Math.min(Q.length-1,Number(b.index)||0));s.demoStart=Date.now();}
   else{s.phase='demo';s.demoIndex=Math.max(0,Math.min(Q.length-1,Number(b.index)||0));s.demoStart=Date.now();s.playing=false;}
  }
 else if(cmd==='demoNext'){
   if(s.continuousWatch&&s.phase==='film'){s.demoOverlay=true;s.demoIndex=(s.demoIndex+1)%Q.length;s.demoStart=Date.now();}
   else{s.phase='demo';s.demoIndex=(s.demoIndex+1)%Q.length;s.demoStart=Date.now();}
  }
 else if(cmd==='results'){s.phase='results';s.resultsAt=Date.now();s.playing=false;}
 else if(cmd==='handout'){s.phase='handout';s.playing=false;}
 else if(cmd==='gestureStart'){
  if(s.phase==='film'){
   s.gestureOverlay=true;s.gestureOverlayStartTime=s.time;s.gestureStartTime=0;
  }else{
   s.gestureReturnPhase=s.phase;s.phase='gesture';s.playing=false;s.gestureStartTime=Date.now();s.gestureOverlay=false;
  }
 }
 else if(cmd==='gestureEnd'){if(s.phase==='film')s.gestureOverlay=false;else{s.phase=s.gestureReturnPhase||'welcome';s.playing=false;}s.gestureStartTime=0;}
 else if(cmd==='zoomStart'){
  if(s.phase==='film'){
   const z=ZOOM();if(!z)return send(res,400,{error:'Keine Zoom-Aufgabe vorhanden'});
   s.zoomOverlay=true;s.zoomOverlayStartTime=s.time;s.zoomDismissed=false; // Keep automatic Chapter 4 Zoom cue eligible later
  }else if(!startZoom())return send(res,400,{error:'Keine Zoom-Aufgabe vorhanden'});
 }
 else if(cmd==='zoomEnd'){endZoom();}
 else if(cmd==='end'){s.phase='end';s.playing=false;}
 else if(cmd==='reset'){
  const keep={video:s.video,remoteVideo:s.remoteVideo,videoVolume:s.videoVolume??1,videoTitle:s.videoTitle,welcomeMusic:{...(s.welcomeMusic||{url:'',id:'',type:''}),on:false},soundtrack:s.soundtrack,musicPlan:s.musicPlan,podiumPlan:s.podiumPlan,spotifyClientId:s.spotifyClientId,subtitles:s.subtitles,captionSize:s.captionSize,captionPosition:s.captionPosition,captionRevision:s.captionsRevision,captionsRevision:s.captionsRevision,cloudCaptions:s.cloudCaptions,subtitleOffset:s.subtitleOffset,quizOffset:s.quizOffset};
  s=Object.assign(def(),keep);users=new Map();feedback=[];fsp.writeFile(FEEDBACK_FILE,'[]').catch(()=>{});saveUsers();
 }
 else if(cmd==='videoLocal'){s.video={type:'local',url:null,id:null};localMedia={name:'',size:0,duration:0,lastSeen:0};s.clockSource='tv';s.lastHostTick=0;}
  else if(cmd==='filmVolume'){
   const n=Number(b.value);if(!Number.isFinite(n)||n<0||n>1)return send(res,400,{error:'Filmlautstärke von 0 bis 100 Prozent einstellen.'});s.videoVolume=n;
  }
  else if(cmd==='videoYoutube'){const id=youtubeId(b.url);if(!id)return send(res,400,{error:'Kein gueltiger YouTube-Link'});s.video={type:'youtube',id,url:'https://www.youtube.com/watch?v='+id};}
 else if(cmd==='videoCloud'){
  const provider=String(b.provider||'').toLowerCase();
  let parsed;try{parsed=new URL(String(b.url||'').trim());}catch{return send(res,400,{error:'Bitte einen vollständigen HTTPS-Freigabelink einfügen.'});}
  if(parsed.protocol!=='https:')return send(res,400,{error:'Cloud-Freigaben müssen HTTPS verwenden.'});
  const host=parsed.hostname.toLowerCase();
  if(provider==='drive'){
   if(!['drive.google.com','docs.google.com'].includes(host))return send(res,400,{error:'Bitte einen Google-Drive-Freigabelink verwenden.'});
   const sections=parsed.pathname.split('/').filter(Boolean);
   const id=(sections[0]==='file'&&sections[1]==='d'?sections[2]:sections[0]==='d'?sections[1]:parsed.searchParams.get('id'))||'';
   if(!/^[a-zA-Z0-9_-]{12,128}$/.test(id))return send(res,400,{error:'Google-Drive-Datei-ID nicht erkannt. Öffne die MP4 in Drive und kopiere ihren Freigabelink.'});
   const resourceKey=parsed.searchParams.get('resourcekey');
   let preview='https://drive.google.com/file/d/'+id+'/preview';
   if(resourceKey&&/^[a-zA-Z0-9_-]{1,128}$/.test(resourceKey))preview+='?resourcekey='+encodeURIComponent(resourceKey);
   const direct='https://drive.google.com/uc?export=download&id='+encodeURIComponent(id)+(resourceKey?'&resourcekey='+encodeURIComponent(resourceKey):'');
   s.video={type:'drive',id,url:direct,previewUrl:preview,shareUrl:parsed.toString()};
  }else if(provider==='icloud'){
   if(!['icloud.com','www.icloud.com','share.icloud.com'].includes(host))return send(res,400,{error:'Bitte einen echten öffentlichen iCloud-Freigabelink einfügen.'});
   s.video={type:'icloud',id:null,url:parsed.toString(),shareUrl:parsed.toString()};
  }else return send(res,400,{error:'Bitte Google Drive oder iCloud wählen.'});
 }
 else if(cmd==='videoLink'){try{const link=new URL(b.url);if(link.protocol!=='https:')throw Error();if(['drive.google.com','docs.google.com','icloud.com','www.icloud.com','share.icloud.com'].includes(link.hostname.toLowerCase()))return send(res,400,{error:'Das ist ein Cloud-Freigabelink, keine direkte MP4-Adresse. Verwende oben Google Drive / iCloud.'});s.video={type:'url',url:link.toString(),id:null};}catch{return send(res,400,{error:'Bitte einen direkt abspielbaren HTTPS-MP4-Link eingeben.'});}}
 else if(cmd==='remoteVideoYoutube'){
   const id=youtubeId(b.url);
   if(!id)return send(res,400,{error:'Für andere Städte einen gültigen YouTube-Link verwenden.'});
   s.remoteVideo={type:'youtube',id,url:'https://www.youtube.com/watch?v='+id};
  }
  else if(cmd==='remoteVideoLink'){
   try{
    const link=new URL(String(b.url||'').trim());
    if(link.protocol!=='https:'||['drive.google.com','docs.google.com','icloud.com','www.icloud.com','share.icloud.com'].includes(link.hostname.toLowerCase()))throw Error();
    s.remoteVideo={type:'url',url:link.toString(),id:null};
   }catch{return send(res,400,{error:'Online-Zuschauer benötigen eine direkt abspielbare HTTPS-MP4-Adresse, nicht einen Freigabelink.'});}
  }
  else if(cmd==='remoteVideoClear'){
   if(p!=='/api/admin')return unauthorized(res);
   s.remoteVideo={type:'none',id:null,url:null};
  }
  else if(cmd==='videoUpload'){if(!fs.existsSync(VIDEO_FILE))return send(res,404,{error:'Noch kein Video hochgeladen'});s.video={type:'upload',url:'/media/video',id:null};}
 else if(cmd==='videoStored'){if(!S3.enabled||!cloudManifest?.video)return send(res,404,{error:'Noch kein dauerhaft gespeichertes Video vorhanden.'});s.video={type:'url',url:'/api/storage/video',id:null,storage:'s3'};}
 else if(cmd==='captionOffset'){const v=Number(b.value);if(!Number.isFinite(v)||Math.abs(v)>3600)return send(res,400,{error:'Offset ungueltig'});s.subtitleOffset=v;}
 else if(cmd==='quizOffset'){const v=Number(b.value);if(!Number.isFinite(v)||Math.abs(v)>3600)return send(res,400,{error:'Offset ungueltig'});s.quizOffset=v;}
 else if(cmd==='subtitles')s.subtitles=!!b.value;
 else if(cmd==='spotifySet'){
   const selected=spotifySelection(b.url);
   if(!selected)return send(res,400,{error:'Bitte einen öffentlichen Spotify-Song-, Album- oder Playlist-Link einfügen.'});
   s.welcomeMusic=selected;
 }
 else if(cmd==='musicPlan'){
   const slot=b.slot==='end'?'end':b.slot==='welcome'?'welcome':null,mode=String(b.mode||'');
   if(!slot||!['off','touch','spotify'].includes(mode))return send(res,400,{error:'Bitte Willkommen/Abschluss und Aus/Melodie/Spotify wählen.'});
   const entry={mode};
   if(mode==='spotify'){const sel=spotifySelection(b.url);if(!sel)return send(res,400,{error:'Bitte einen Spotify-Link zu Song, Album oder Playlist einfügen.'});entry.url=sel.url;entry.type=sel.type;entry.id=sel.id;entry.title=String(b.title||'').slice(0,90);}
   s.musicPlan={welcome:{mode:'touch'},end:{mode:'off'},...(s.musicPlan||{}),[slot]:entry};
   if(slot==='welcome'&&s.phase==='welcome'){if(!s.welcomeMusic)s.welcomeMusic={url:'',type:'',id:'',on:false};s.welcomeMusic.on=mode==='touch';}
 }
 else if(cmd==='podiumPlan'){
   // Siegerehrung: own = eigene Fanfaren, spotify = je Platz ein Song, classic = alte Ergebnismusik
   const mode=String(b.mode||'');
   if(!['own','free','spotify','classic','off'].includes(mode))return send(res,400,{error:'Unbekannte Auswahl.'});
   const plan={...(s.podiumPlan||{}),mode};
   if(b.place){
    const place=['p3','p2','p1'].includes(b.place)?b.place:null;if(!place)return send(res,400,{error:'Platz unbekannt.'});
    if(b.url===''){delete plan[place];}
    else{const sel=spotifySelection(b.url);if(!sel)return send(res,400,{error:'Bitte einen Spotify-Link zu einem Song einfügen.'});
     const start=Math.max(0,Math.min(600,Math.round(Number(b.start)||0)));
     plan[place]={url:sel.url,type:sel.type,id:sel.id,title:String(b.title||'').slice(0,90),start};}
   }
   s.podiumPlan=plan;
 }
 else if(cmd==='spotifyClientSet'){
   const id=String(b.value||'').trim();
   if(!/^[A-Za-z0-9]{32}$/.test(id))return send(res,400,{error:'Die Spotify Client ID hat 32 Buchstaben/Ziffern.'});
   if(ENV_SPOTIFY_CLIENT&&id!==ENV_SPOTIFY_CLIENT)return send(res,409,{error:'Die Client ID ist fest in Render (SPOTIFY_CLIENT_ID) eingetragen.'});
   s.spotifyClientId=id;
 }
 else if(cmd==='spotifyClear'){s.welcomeMusic={url:'',id:'',type:'',on:false};}
 else if(cmd==='musicOn'){
   if(s.phase!=='welcome')return send(res,409,{error:'Willkommensmusik kann nur auf der Willkommensfolie eingeschaltet werden.'});
   // Original welcome music plays on the TV itself: no Spotify account or iframe required.
   if(!s.welcomeMusic||typeof s.welcomeMusic!=='object')s.welcomeMusic={url:'',type:'',id:'',on:false};
   s.welcomeMusic.on=true;
 }
 else if(cmd==='musicOff'){if(s.welcomeMusic)s.welcomeMusic.on=false;}
 // Tontest: der Beamer spielt links – rechts – beide, damit man AUX-Boxen/HDMI-Ton vor dem Film prüfen kann.
 else if(cmd==='soundTest'){s.soundTestSerial=(Number(s.soundTestSerial)||0)+1;s.soundTestAt=Date.now();soundTestReport={serial:s.soundTestSerial,result:'',updated:0};}
 else if(cmd==='soundtrackSet'){
  const current=s.soundtrack||{pause:true,results:true,volume:.25};
  const field=String(b.field||'');
  if(field==='pause'||field==='results'){
   if(typeof b.value!=='boolean')return send(res,400,{error:'Bitte AN oder AUS angeben.'});
   s.soundtrack={...current,[field]:b.value};
  }else if(field==='volume'){
   const value=Number(b.value);
   if(!Number.isFinite(value)||value<0||value>.6)return send(res,400,{error:'Lautstärke zwischen 0 und 60 Prozent einstellen.'});
   s.soundtrack={...current,volume:value};
  }else return send(res,400,{error:'Unbekannte Musik-Einstellung.'});
 }
 else if(cmd==='videoTitle'){
  const title=String(b.value||'').replace(/[\u0000-\u001F\u007F]/g,' ').trim();
  if(title.length<3||title.length>110)return send(res,400,{error:'Der Videotitel muss zwischen 3 und 110 Zeichen lang sein.'});
  s.videoTitle=title;
 }
 else if(cmd==='captionSize'){const n=Number(b.value);if(!Number.isFinite(n)||n<70||n>160)return send(res,400,{error:'Untertitelgröße von 70 bis 160 Prozent'});s.captionSize=n;}
 else if(cmd==='captionPosition'){const n=Number(b.value);if(!Number.isFinite(n)||n<5||n>25)return send(res,400,{error:'Untertitelposition von 5 bis 25 Prozent'});s.captionPosition=n;}
 else return send(res,400,{error:'Unbekannter Befehl'});
 if(['remoteVideoYoutube','remoteVideoLink','remoteVideoClear','videoLocal','filmVolume','videoYoutube','videoCloud','videoLink','videoUpload','videoStored','videoTitle','subtitles','captionSize','captionPosition','captionOffset','spotifySet','spotifyClientSet','spotifyClear','soundtrackSet','musicPlan','podiumPlan'].includes(cmd))await saveDurableMediaSettings();
 s.revision++;await persist();return send(res,200,{ok:true,state:publicState()});
 }
 if(m==='POST'&&p==='/api/questions'){
 if(!isAdmin(req))return unauthorized(res);
 const b=await read(req,100000),items=b.questions;
 if(!Array.isArray(items)||items.length<1||items.length>50)return send(res,400,{error:'Es werden 1 bis 50 Fragen unterstuetzt.'});
 const next=[];for(const [i,q] of items.entries()){
 const open=Number(q.open),close=Number(q.close),correct=Number(q.correct);
 if(!Number.isFinite(open)||!Number.isFinite(close)||open<0||close<=open||close>20000||!Number.isInteger(correct)||correct<0||correct>3||!Array.isArray(q.a)||q.a.length!==4||!String(q.q||'').trim()||String(q.q).length>500||q.a.some(a=>!String(a).trim()||String(a).length>250))return send(res,400,{error:'Frage '+(i+1)+' hat ungueltige Werte.'});
 const item={id:/^[A-Za-z0-9_-]{1,32}$/.test(q.id||'')?q.id:'Q'+(i+1),open,close,q:String(q.q).trim(),a:q.a.map(x=>String(x).trim()),correct,chapter:Math.min(7,Math.max(1,Number(q.chapter)||1))};
 if(q.type==='zoom'){item.type='zoom';item.duration=ZOOM_MISSION_SECONDS;item.close=item.open+ZOOM_MISSION_SECONDS;}
 if(q.hint)item.hint=String(q.hint).slice(0,200);if(Number.isInteger(Number(q.fifty))&&q.fifty!==null&&q.fifty!==''&&Number(q.fifty)!==correct&&Number(q.fifty)>=0&&Number(q.fifty)<=3)item.fifty=Number(q.fifty);
 next.push(item);}
 if(new Set(next.map(x=>x.id)).size!==next.length)return send(res,400,{error:'Fragen-IDs muessen eindeutig sein.'});
 Q.splice(0,Q.length,...next);await fsp.writeFile(QUESTIONS_FILE,JSON.stringify(Q,null,2),'utf8');s.revision++;await persist();return send(res,200,{ok:true,count:Q.length});
 }
 if(m==='POST'&&p==='/api/vtt'){
 if(!isAdmin(req))return unauthorized(res);
 const b=await read(req,2000000);
 let v;try{v=convertSubtitles(b.vtt);}catch(e){return send(res,400,{error:e.message});}
 if(Buffer.byteLength(v)>1200000)return send(res,413,{error:'Untertitel sind zu groß.'});
 await fsp.writeFile(SUB_FILE,v,'utf8');
 if(S3.enabled){await S3.put(S3.CAPTIONS,v,'text/vtt');let manifest={};try{manifest=await S3.manifest()||{};}catch{}manifest.captions={name:String(b.name||'untertitel.vtt').slice(0,120),uploadedAt:new Date().toISOString()};await S3.putManifest(manifest);cloudManifest=manifest;s.cloudCaptions=true;}
 s.captionsRevision=(s.captionsRevision||0)+1;await saveDurableMediaSettings();s.revision++;await persist();return send(res,200,{ok:true,durable:S3.enabled});

 }
 if(m==='POST'&&p==='/api/upload/start'){
 if(!isAdmin(req))return unauthorized(res);
 const b=await read(req),size=Number(b.size);
 if(!Number.isSafeInteger(size)||size<=0||size>6*1024**3)return send(res,400,{error:'Datei muss 1 Byte bis 6 GiB gross sein'});
 let existing=0;try{existing=(await fsp.stat(VIDEO_FILE+'.part')).size;}catch{}
 if(!upload||upload.size!==size){upload={size,name:String(b.name||'video.mp4').slice(0,100)};existing=0;await fsp.writeFile(VIDEO_FILE+'.part','');}
 return send(res,200,{ok:true,offset:existing});
 }
 if(m==='PUT'&&p==='/api/upload/chunk'){
 if(!isAdmin(req))return unauthorized(res);
 if(!upload)return send(res,409,{error:'Upload nicht gestartet'});
 const offset=Number(u.searchParams.get('offset')),length=Number(req.headers['content-length']);
 const stat=await fsp.stat(VIDEO_FILE+'.part');
 if(offset!==stat.size||length<=0||length>9*1024*1024||offset+length>upload.size)return send(res,409,{error:'Uploadblock ungueltig'});
 const fd=await fsp.open(VIDEO_FILE+'.part','a');
 let written=0;try{for await(const chunk of req){written+=chunk.length;if(written>length)throw Error('Zu viel Inhalt');await fd.write(chunk);}if(written!==length)throw Error('Block unvollstaendig');}catch(e){await fd.close();await fsp.truncate(VIDEO_FILE+'.part',offset);return send(res,400,{error:e.message});}
 await fd.close();return send(res,200,{ok:true,offset:offset+written});
 }
 if(m==='POST'&&p==='/api/upload/complete'){
 if(!isAdmin(req))return unauthorized(res);
 if(!upload)return send(res,409,{error:'Kein Upload'});
 const st=await fsp.stat(VIDEO_FILE+'.part');if(st.size!==upload.size)return send(res,409,{error:'Upload ist noch unvollstaendig'});
 await fsp.rename(VIDEO_FILE+'.part',VIDEO_FILE);upload=null;s.video={type:'upload',url:'/media/video',id:null};s.revision++;await persist();return send(res,200,{ok:true});
 }
 send(res,404,{error:'Nicht gefunden'});
}
hydrateCloudMedia();
if(S3.enabled&&!fs.existsSync(TRAILER_FILE))S3.getTrailerFile(TRAILER_FILE).then(ok=>{if(ok){console.log('Trailer aus Cloud-Speicher wiederhergestellt.');s.revision++;persist();}}).catch(e=>console.error(e.message));
http.createServer((req,res)=>{handler(req,res).catch(e=>{console.error(e);if(!res.headersSent)send(res,500,{error:'Serverfehler: '+String(e.message||e).slice(0,150)});else res.destroy();});}).listen(PORT,'0.0.0.0',()=>console.log('TOUCH LIVE SYNC auf Port '+PORT));
