(function(){
 'use strict';
 const cfg=window.PPDHS_CONFIG;
 const methods=new Set(['bacaTakwimBulanan','bacaRingkasanPenilaian','bacaKunjungBimbing','bacaGambarKunjung','bacaSenaraiOpr','janaLaporanOpr','janaSemulaPdfOpr','padamRekodOpr']);
 const pending=new Map();
 const channel=crypto.randomUUID();
 const nonce=crypto.randomUUID().replace(/-/g,'')+crypto.randomUUID().replace(/-/g,'');
 let token='',user=null,bridgeSource=null,bridgeOrigin='',resolveReady,rejectReady,authEpoch=0,expiryTimer;
 const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 // A rejection is handled again when the user attempts to connect.
 ready.catch(()=>{});
 function googleOrigin(origin){try{const u=new URL(origin);return u.protocol==='https:'&&/(^|[.-])script\.googleusercontent\.com$/.test(u.hostname);}catch(e){return false;}}
 function text(id,value){document.getElementById(id).textContent=value;}
 function lock(reason){
  token='';user=null;authEpoch++;clearTimeout(expiryTimer);
  document.getElementById('dashboardApp').hidden=true;
  document.getElementById('loginPanel').hidden=false;
  text('loginMessage',reason||'Sila log masuk menggunakan akaun DELIMa.');
  pending.forEach(p=>{clearTimeout(p.timer);p.reject(new Error('AUTH: Sesi ditutup. Sila log masuk semula.'));});pending.clear();
 }
 function send(method,args){
  return ready.then(()=>{
   if(!token)throw new Error('AUTH: Sila log masuk dahulu.');
   return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID();
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Permintaan mengambil masa terlalu lama. Jika penghantaran OPR tidak pasti, cuba semula dengan ID borang yang sama.'));},method==='janaLaporanOpr'?360000:90000);
    pending.set(id,{resolve:resolve,reject:reject,timer:timer,epoch:authEpoch});
    try{bridgeSource.postMessage({type:'PPDHS_CALL',channel:channel,id:id,request:{method:method,args:args,token:token,nonce:nonce}},bridgeOrigin);}
    catch(e){clearTimeout(timer);pending.delete(id);reject(e);}
   });
  });
 }
 window.addEventListener('message',function(e){
  if(!googleOrigin(e.origin)||!e.data||typeof e.data!=='object')return;
  const d=e.data;
  if(d.type==='PPDHS_HELLO'&&!bridgeSource){
   bridgeSource=e.source;bridgeOrigin=e.origin;
   e.source.postMessage({type:'PPDHS_INIT',channel:channel},e.origin);return;
  }
  if(e.source!==bridgeSource||e.origin!==bridgeOrigin||d.channel!==channel)return;
  if(d.type==='PPDHS_READY'){clearTimeout(readyTimer);resolveReady();return;}
  if(d.type!=='PPDHS_RESULT'||!pending.has(d.id))return;
  const p=pending.get(d.id);pending.delete(d.id);clearTimeout(p.timer);
  if(p.epoch!==authEpoch){p.reject(new Error('AUTH: Sesi telah berubah.'));return;}
  if(d.answer&&d.answer.ok){p.resolve(d.answer.result);}
  else{
   const message=d.answer&&d.answer.error?d.answer.error.message:'Jawapan API tidak sah.';
   p.reject(new Error(message));
   if(String(message).startsWith('AUTH:'))lock(message);
  }
 });
 const readyTimer=setTimeout(()=>{rejectReady(new Error('Sambungan Apps Script tidak tersedia. Semak config.js, deployment API dan sekatan pelayar.'));},45000);
 function runner(success,failure){
  return new Proxy({}, {get:function(_,key){
   if(key==='withSuccessHandler')return fn=>runner(fn,failure);
   if(key==='withFailureHandler')return fn=>runner(success,fn);
   if(!methods.has(key))return undefined;
   return function(){
    send(key,Array.from(arguments)).then(result=>{if(success)success(result);}).catch(error=>{if(failure)failure(error);else console.error(error.message);});
   };
  }});
 }
 // Compatibility adapter: existing module UI calls stay unchanged.
 window.google=window.google||{};window.google.script={};
 Object.defineProperty(window.google.script,'run',{get:()=>runner(null,null)});
 window.ppdhsGoogleReady=function(){
  try{
   google.accounts.id.initialize({client_id:cfg.clientId,callback:onCredential,hd:cfg.domain,nonce:nonce,auto_select:false});
   google.accounts.id.renderButton(document.getElementById('googleLogin'),{theme:'outline',size:'large',text:'signin_with'});
   text('loginMessage','Gunakan akaun DELIMa moe-dl.edu.my.');
  }catch(e){text('loginMessage','Log masuk gagal dimulakan: '+e.message);}
 };
 async function onCredential(response){
  if(!response||!response.credential)return;
  token=response.credential;authEpoch++;const epoch=authEpoch;
  text('loginMessage','Sedang mengesahkan akaun DELIMa pada pelayan…');
  try{
   const result=await send('whoami',[]);
   if(epoch!==authEpoch)return;
   user=result;
   clearTimeout(expiryTimer);
   expiryTimer=setTimeout(()=>lock('Sesi Google tamat. Sila log masuk semula.'),Math.max(1,result.exp*1000-Date.now()));
   text('loginUser',result.email);
   document.getElementById('loginPanel').hidden=true;
   document.getElementById('dashboardApp').hidden=false;
   window.bukaHalaman('utama');
   send('logoDashboard',[]).then(src=>{if(epoch!==authEpoch)return;const img=document.getElementById('ppdhsLogo');if(src){img.src=src;img.hidden=false;}}).catch(()=>{});
  }catch(e){if(epoch===authEpoch)lock(e.message);}
 }
 window.addEventListener('DOMContentLoaded',function(){
  document.getElementById('logoutButton').addEventListener('click',function(){
   lock('Anda telah log keluar.');
   if(google.accounts)google.accounts.id.disableAutoSelect();
   document.getElementById('ppdhsLogo').removeAttribute('src');
   document.getElementById('ppdhsLogo').hidden=true;
   document.querySelectorAll('#kbFotoPegawai img,#kbSenarai img').forEach(img=>img.removeAttribute('src'));
  });
  let url;
  try{url=new URL(cfg.apiUrl);if(url.origin!=='https://script.google.com'||!url.pathname.endsWith('/exec')||!/^\/macros\/s\//.test(url.pathname))throw new Error();}
  catch(e){clearTimeout(readyTimer);rejectReady(new Error('Isi apiUrl dalam config.js dengan URL /exec projek API baharu (bentuk https://script.google.com/macros/s/.../exec).'));text('loginMessage','Tetapan API belum lengkap. Isi config.js dahulu.');return;}
  const frame=document.createElement('iframe');
  frame.title='Sambungan data dashboard';frame.hidden=true;frame.src=url.href;
  document.body.appendChild(frame);
  const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.async=true;script.defer=true;script.onload=window.ppdhsGoogleReady;script.onerror=()=>text('loginMessage','Google tidak dapat dihubungi. Muat semula halaman.');document.head.appendChild(script);
 });
})();

