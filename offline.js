import {supabase,$,h,note,title,field,select,button,rows,explain,getLocation} from './common.js';
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}};
export const store=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
export const cached=()=>read('ra-profile',null);
const queue=uid=>read('ra-q-'+uid,{sessions:[],marks:[],done:[]});
const save=(uid,q)=>store('ra-q-'+uid,q);
export async function codeFor(secret,ms){
  const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret+':'+Math.floor(ms/30000)));
  const hex=[...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,'0')).join('');
  return String(parseInt(hex.slice(0,7),16)%1000000).padStart(6,'0');
}
/* fixed = one PIN for the whole session (in-person classes); without it the code changes every 30 s */
export function codeBox(secret,fixed){
  const pin=h('div',{className:'pin'}),img=h('img',{alt:'QR code',style:'display:block;margin:auto;max-width:220px;width:100%'}),left=h('small');
  let last,seen=false;
  const show=code=>{
    pin.textContent=code;
    const q=window.qrcode(0,'M');q.addData((window.WEB_URL||location.origin)+'/?code='+code);q.make();img.src=q.createDataURL(6,8);
  };
  if(fixed){show(fixed);left.textContent='Same PIN for the whole session. Show the QR or call out the PIN.';return h('div',{},pin,img,left)}
  const tick=async()=>{
    if(pin.isConnected)seen=true;else if(seen)return clearInterval(t);
    const now=Date.now(),code=await codeFor(secret,now);left.textContent='New code in '+(30-Math.floor(now/1000)%30)+' s. Show the QR or call out the code.';
    if(code===last)return;last=code;show(code);
  };
  const t=setInterval(tick,1000);tick();return h('div',{},pin,img,left);
}
let busy=false;
export async function sync(){
  if(busy||!navigator.onLine)return;busy=true;
  try{
    const {data:{session}}=await supabase.auth.getSession();if(!session)return;
    const uid=session.user.id;
    for(const s of queue(uid).sessions.filter(x=>!x.synced&&!x.error)){
      const {error}=await supabase.rpc('sync_offline_session',s.args);
      if(error&&!/^\[/.test(error.message))break;
      const q=queue(uid),x=q.sessions.find(y=>y.args.p_id===s.args.p_id);if(error)x.error=error.message;else x.synced=true;save(uid,q);
    }
    for(const m of queue(uid).marks.filter(x=>!x.final)){
      const {data,error}=await supabase.rpc('sync_offline_mark',m.args);if(error)break;
      const q=queue(uid),i=q.marks.findIndex(y=>y.args.p_code===m.args.p_code&&y.args.p_at===m.args.p_at);
      if(data.state==='ok'){q.marks.splice(i,1);q.done=[data.message,...q.done].slice(0,5)}else{q.marks[i].message=data.message;q.marks[i].final=data.state==='rejected'}
      save(uid,q);
    }
  }catch(e){console.warn(e)}finally{busy=false;dispatchEvent(new Event('ra-synced'))}
}
addEventListener('online',sync);setInterval(sync,60000);

export function offlineStudent(area,p,device,prefill){
  const input=h('input',{inputMode:'numeric',maxLength:6,placeholder:'6-digit code',value:prefill||''}),list=h('div');
  let at=prefill?new Date().toISOString():null;
  input.oninput=()=>{at=input.value.length===6?new Date().toISOString():null};
  const draw=()=>{const q=queue(p.id);list.replaceChildren(...q.marks.map(m=>note((m.final?'Rejected: ':'Waiting to upload: ')+m.args.p_code+(m.message?' · '+m.message:''),m.final?'error':'')),...q.done.map(t=>note(t,'success')))};
  area.append(title('Offline attendance'),note('Scan or type the code while the class is on. It is saved on this phone and is NOT marked until it uploads. Open the app with good network within 3 days.'),field('Code on the lecturer’s screen',input),
    button('Save attendance',async()=>{
      const code=input.value.trim();if(!/^\d{6}$/.test(code))throw new Error('[ATT-07] Enter the 6-digit code.');
      const when=at||new Date().toISOString();let c={latitude:null,longitude:null,accuracy:null};
      try{c=await getLocation('precise')}catch(e){if(!confirm(e.message+' Save without location? This only counts for online classes.'))return}
      const q=queue(p.id);q.marks.push({args:{p_code:code,p_at:when,p_lat:c.latitude,p_lng:c.longitude,p_accuracy:c.accuracy,p_device:device}});save(p.id,q);
      input.value='';at=null;draw();sync();
    }),button('Upload now',async()=>{await sync();draw()},'secondary'),list);
  addEventListener('ra-synced',draw);draw();
}
export function offlineLecturer(area,p){
  const code=h('input',{placeholder:'e.g. THA101'}),name=h('input',{placeholder:'Course name'}),mins=h('input',{type:'number',value:20,min:1,max:60}),range=h('input',{type:'number',value:30,min:30,max:200}),online=h('input',{type:'checkbox'});
  const dept=select(read('ra-deps',[]),p.department_id),level=select([100,200,300,400,500].map(l=>({id:l,name:l+' Level'})),100),live=h('div'),status=h('div');
  const report=()=>{const q=queue(p.id);status.replaceChildren(...q.sessions.map(s=>note(s.args.p_course_code+': '+(s.error?s.error:s.synced?'Uploaded':'Waiting to upload'),s.error?'error':s.synced?'success':'')))};
  const draw=()=>{const on=queue(p.id).sessions.filter(s=>Date.parse(s.args.p_starts_at)+s.args.p_duration*60000>Date.now());
    live.replaceChildren(...on.map(s=>h('div',{className:'row'},h('b',{textContent:s.args.p_course_code+' · '+s.args.p_course_title}),codeBox(s.args.p_secret))));report()};
  area.append(title('Offline session'),note('Students save this code on their phones. Keep this app, then open it with good network within 3 days to upload.'),field('Course code',code),field('Course name',name),field('Class department',dept),field('Class level',level),field('Minutes open (1–60)',mins),field('Range in metres (30–200)',range),h('label',{className:'consent'},online,h('span',{textContent:'Online class (location is not checked)'})),
    button('Open offline session',async()=>{
      if(!code.value.trim()||!name.value.trim()||!dept.value)throw new Error('[SES-02] Enter the course code, course name and department.');
      const minutes=Number(mins.value);if(!(minutes>=1&&minutes<=60))throw new Error('[SES-03] Duration must be 1 to 60 minutes.');
      let c={latitude:0,longitude:0,accuracy:0};if(!online.checked){c=await getLocation('precise');if(c.accuracy>50)throw new Error('[SES-09] Your location is too weak. Move near a window and try again.')}
      const q=queue(p.id);q.sessions.push({args:{p_id:crypto.randomUUID(),p_secret:(crypto.randomUUID()+crypto.randomUUID()).replace(/-/g,''),p_course_code:code.value.trim().toUpperCase(),p_course_title:name.value.trim()+(online.checked?' (ONLINE)':''),p_lat:c.latitude,p_lng:c.longitude,p_accuracy:c.accuracy,p_duration:minutes,p_radius:Number(range.value),p_department:dept.value,p_level:Number(level.value),p_starts_at:new Date().toISOString()}});
      save(p.id,q);draw();sync();
    }),live,button('Upload now',async()=>{await sync();report()},'secondary'),status);
  addEventListener('ra-synced',report);draw();
}
