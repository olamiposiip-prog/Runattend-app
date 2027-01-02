import {watchForUpdates} from './update.js';
import {supabase,$,explain,h,when,note,title,field,select,button,rows,show,message,sheet,passwordSheet,reportSheet,wireAuthHelpers,codeSheet,askMode,getLocation,loadScript,drawRoll,sessionButtons,} from './common.js';
import {broadcast,stopBroadcast,markByBluetooth} from './ble.js';
import {extras} from './extras.js';
import {coursesPanel} from './courses.js';
import {store,cached,sync,codeBox,offlineStudent,offlineLecturer} from './offline.js';
const scanned=new URLSearchParams(location.search).get('code')?.match(/^\d{6}$/)?.[0]||'';
let profile=null,settings={registration_open:true,announcement:'',current_session:'2026/2027',min_percent:75,precise_radius:30},timer=null;

/* sign up */
async function options(sel,query,blank){
  sel.disabled=true;sel.replaceChildren(h('option',{value:'',textContent:'Loading…'}));
  const list=(await rows(query)).filter(x=>x.name!=='Performing Arts');
  sel.replaceChildren(h('option',{value:'',textContent:blank}),...list.map(x=>h('option',{value:x.id,textContent:x.name})));sel.disabled=false;
  return list;
}
const faculties=u=>supabase.from('faculties').select('id,name').eq('university_id',u).eq('active',true).order('name');
const departments=f=>supabase.from('departments').select('id,name').eq('faculty_id',f).eq('active',true).order('name');
async function wireSignup(p,msg){
  const uni=$('#'+p+'University'),fac=$('#'+p+'Faculty'),dep=$('#'+p+'Department');
  const pickUni=async()=>{dep.disabled=true;dep.replaceChildren(h('option',{value:'',textContent:'Choose faculty first'}));if(uni.value)await options(fac,faculties(uni.value),'Choose faculty')};
  uni.onchange=()=>pickUni().catch(e=>message(msg,explain(e),'error'));
  fac.onchange=()=>fac.value&&options(dep,departments(fac.value),'Choose department').catch(e=>message(msg,explain(e),'error'));
  const list=await options(uni,supabase.from('universities').select('id,name,code').eq('active',true).order('name'),'Choose university');
  uni.value=(list.find(x=>x.code==='RUN')||list[0])?.id||'';await pickUni();
}
async function register(form,role,msg){
  const d=Object.fromEntries(new FormData(form).entries());
  if(d.password!==d.confirm)return message(msg,'[REG-13] The passwords do not match.','error');
  if(d.password.length<8)return message(msg,'[REG-14] Use a password with at least 8 characters.','error');
  const meta={full_name:d.full_name,role,university_id:d.university_id,faculty_id:d.faculty_id,department_id:d.department_id};
  if(role==='student')Object.assign(meta,{matric_number:d.matric_number.trim(),level:Number(d.level),academic_session:d.academic_session});else Object.assign(meta,{staff_id:d.staff_id,phone:d.phone});
  const {data,error}=await supabase.auth.signUp({email:d.email.trim(),password:d.password,options:{data:meta,emailRedirectTo:(window.WEB_URL||location.origin)}});
  if(error)throw error;
  if(data.user?.identities&&data.user.identities.length===0)return message(msg,'[AUTH-03] This email is already registered. Log in instead.','error');
  if(data.session){await loadProfile(data.user.id);return show('dashboard')}
  remember();show('login');message('#loginMsg','Registration received. Enter the code sent to your email.','success');form.reset();
  codeSheet(d.email.trim(),'signup',async id=>{await loadProfile(id);show('dashboard')});
}
function onSubmit(form,msg,fn){
  form.onsubmit=async e=>{e.preventDefault();const b=e.submitter,old=b.textContent;b.disabled=true;b.textContent='Please wait…';try{await fn(form)}catch(err){message(msg,explain(err),'error')}finally{b.disabled=false;b.textContent=old}};
}

const known=()=>{try{return localStorage.getItem('runattend-known')==='1'}catch{return false}};
function remember(){try{localStorage.setItem('runattend-known','1')}catch{}document.querySelector('#login [data-home]').hidden=true}

/* account */
async function loadProfile(id){
  const {data,error}=await supabase.from('profiles').select('*').eq('id',id).single();if(error)throw error;
  if(data.role==='owner'||data.role==='admin'){await supabase.auth.signOut();throw new Error('[ACC-05] This account cannot be used on this site.')}
  const name=async(t,i)=>i?(await supabase.from(t).select('name').eq('id',i).maybeSingle()).data?.name:null;
  remember();data.faculty_name=await name('faculties',data.faculty_id);data.department_name=await name('departments',data.department_id);profile=data;store('ra-profile',data);await render();sync();
}
function accountInfo(p){
  const list=[['Full name',p.full_name],['Email',p.email],['Faculty',p.faculty_name],['Department',p.department_name]];
  if(p.role==='student')list.push(['Matric / Reg no.',p.matric_number],['Level',p.level&&p.level+' Level'],['Session',p.academic_session]);
  if(p.role==='lecturer')list.push(['Staff ID',p.staff_id],['Phone',p.phone]);
  return h('div',{},title('My details'),h('table',{className:'profile-table'},list.map(([k,v])=>h('tr',{},h('th',{textContent:k}),h('td',{textContent:v||'—'})))));
}
async function render(){
  clearInterval(timer);
  const p=profile,ok=p.role==='student'?['active','approved'].includes(p.status):p.status==='approved';
  $('#dashTitle').textContent={student:'Student portal',lecturer:'Lecturer portal',admin:'Administrator portal'}[p.role]||'My account';
  $('#dashSub').textContent=p.full_name||p.email;
  const box=$('#dashContent'),area=h('div');box.replaceChildren(area);
  if(!ok){
    if(p.role==='student'&&p.status==='pending')await idScan(area,p);
    else area.append(note(p.status==='rejected'?'[ACC-03] Your account was not approved. See a university administrator.':p.status==='suspended'?'[ACC-04] Your account is suspended. See a university administrator.':'[ACC-02] Your account is waiting for administrator approval.',p.status==='pending'?'':'error'));
    area.append(button('Check again',()=>loadProfile(p.id),'secondary'));
  }else{
    const view={student:studentView,lecturer:lecturerView}[p.role];
    try{await view(area,p)}catch(err){area.append(note(explain(err),'error'))}
  }
  if(ok)box.prepend(button('Offline mode (poor network)',async()=>offline(),'secondary'));
  box.append(accountInfo(p),h('div',{className:'btns'},button('Change password',async()=>passwordSheet(),'secondary'),button('Report a problem',async()=>reportSheet(),'secondary')));
}

function offline(){
  clearInterval(timer);const p=profile=cached();
  $('#dashTitle').textContent='Offline mode';$('#dashSub').textContent=p.full_name||p.email;
  const area=h('div');$('#dashContent').replaceChildren(area);
  if(p.role==='student')offlineStudent(area,p,deviceId(),scanned);else offlineLecturer(area,p);
  area.append(button('Back to online mode',()=>loadProfile(p.id),'secondary'));show('dashboard');
}

/* ID card scan */
/* clean-up: grayscale, or "shadow removal" that compares each pixel with its surroundings */
export async function prepare(file,width,shadowFree){
  const img=await createImageBitmap(file),w=width,ht=Math.round(img.height*width/img.width),c=document.createElement('canvas');c.width=w;c.height=ht;
  const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(img,0,0,w,ht);
  const data=x.getImageData(0,0,w,ht),d=data.data,g=new Uint8Array(w*ht);
  for(let i=0;i<g.length;i++)g[i]=(d[i*4]*299+d[i*4+1]*587+d[i*4+2]*114)/1000;
  let out=g;
  if(shadowFree){
    const W=w+1,sum=new Float64Array(W*(ht+1)),r=25;out=new Uint8Array(w*ht);
    for(let y=0;y<ht;y++){let row=0;for(let i=0;i<w;i++){row+=g[y*w+i];sum[(y+1)*W+i+1]=sum[y*W+i+1]+row}}
    for(let y=0;y<ht;y++)for(let i=0;i<w;i++){
      const x0=Math.max(i-r,0),x1=Math.min(i+r+1,w),y0=Math.max(y-r,0),y1=Math.min(y+r+1,ht);
      const mean=(sum[y1*W+x1]-sum[y0*W+x1]-sum[y1*W+x0]+sum[y0*W+x0])/((x1-x0)*(y1-y0));
      out[y*w+i]=mean-g[y*w+i]>12?0:255;
    }
  }
  for(let i=0;i<out.length;i++){d[i*4]=d[i*4+1]=d[i*4+2]=out[i]}
  x.putImageData(data,0,0);return c;
}
function allFound(text,p){
  const n=t=>String(t||'').toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/O/g,'0').replace(/[IL]/g,'1'),all=n(text);
  const words=v=>String(v||'').toUpperCase().split(/[^A-Z0-9]+/).filter(w=>w.length>1&&!['FACULTY','OF','AND','DEPARTMENT','COLLEGE','SCHOOL','THE'].includes(w));
  const has=v=>words(v).length>0&&words(v).every(w=>all.includes(n(w)));
  return ['REDEEMER','run.edu.ng'].some(c=>all.includes(n(c)))&&all.includes(n(p.matric_number))&&has(p.full_name)&&has(p.faculty_name)
    &&(has(p.department_name)||(p.department_name==='Theatre Arts'&&has('Performing Arts')))&&new RegExp('(^|[^0-9])'+p.level+'([^0-9]|$)').test(text)&&all.includes(n(p.academic_session));
}
async function readCard(file,progress,p){
  let pass=0;
  const worker=await window.Tesseract.createWorker('eng',1,{logger:m=>{if(m.status==='recognizing text')progress.textContent='Reading your card… step '+pass+' of up to 2, '+Math.round(m.progress*100)+'%'}});
  let text='';
  try{
    for(const [width,shadowFree,psm] of [[1400,true,'3'],[2000,false,'11']]){
      pass++;await worker.setParameters({tessedit_pageseg_mode:psm});
      text+='\n'+(await worker.recognize(await prepare(file,width,shadowFree))).data.text;
      if(allFound(text,p))break;
    }
  }finally{await worker.terminate()}
  return text;
}
async function idScan(area,p){
  const [req]=await rows(supabase.from('identity_verification_requests').select('attempts').eq('user_id',p.id));
  const tries=req?.attempts||0;
  if(tries>=5)return area.append(note('[ID-02] You have used all 5 tries. See an administrator with your ID card.','error'));
  const names={university:'University name',student_card:'Student card',number:'Matric / registration number',name:'Full name',faculty:'Faculty',department:'Department',level:'Level',session:'Session'};
  const input=h('input',{type:'file',accept:'image/*'}),out=h('div');input.setAttribute('capture','environment');
  area.append(title('Verify your student ID card'),note('Remove the card from its sleeve. Use bright light without flash and fill the frame with the card. '+(5-tries)+' tries left.'),field('Take a photo of your ID card',input),out);
  input.onchange=async()=>{
    const file=input.files[0];if(!file)return;input.disabled=true;
    const progress=note('Loading the card reader. This may take a minute the first time…');out.replaceChildren(progress);
    try{
      await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
      const read=await readCard(file,progress,p);
      if(read.replace(/\W/g,'').length<20)throw new Error('[ID-04] No text could be read. Take a clearer photo. This did not use a try.');
      const text=/performing\s*arts/i.test(read)&&p.department_name==='Theatre Arts'?'THEATRE ARTS '+read:read;
      const {data:r,error}=await supabase.rpc('verify_student_id',{p_text:text.slice(0,5000)});if(error)throw error;
      if(r.approved){alert('ID card verified. Your account is approved.');return loadProfile(p.id)}
      const failed=Object.entries(r.checks).filter(([,v])=>!v).map(([k])=>names[k]);
      out.replaceChildren(note('[ID-05] These did not match: '+failed.join(', ')+'. Check the photo is clear and your details are correct. Tries left: '+r.tries_left+'.','error'));
    }catch(err){out.replaceChildren(note(explain(err),'error'))}
    finally{input.disabled=false;input.value=''}
  };
}

/* student */
function deviceId(){
  try{let id=localStorage.getItem('runattend-device');if(!id){id=crypto.randomUUID();localStorage.setItem('runattend-device',id)}return id}
  catch{throw new Error('[ATT-11] This phone could not be identified. Turn off private browsing and try again.')}
}
async function studentView(area){
  const pin=h('input',{inputMode:'numeric',maxLength:6,placeholder:'6-digit code',value:scanned,autocomplete:'off'}),result=h('div'),history=h('div');
  const find=button('Find class',async()=>{
    result.replaceChildren();
    const code=pin.value.trim();if(!/^\d{6}$/.test(code))throw new Error('[ATT-07] Enter the 6-digit PIN.');
    const [s]=await rows(supabase.rpc('preview_session',{p_pin:code}));
    const online=/\(ONLINE\)/i.test(s.course_title);
    const native=!!window.RA&&!online;
    const signal=note(online?'Online class. No location or Bluetooth needed.':native?'Turn on Bluetooth, then tap Mark with Bluetooth.':'Bluetooth attendance works only in the Android app.');
    const done=async()=>{pin.value='';result.replaceChildren(note('Present. Attendance marked for '+s.course_code+'.','success'));await load()};
    const byLocation=async()=>{
      const device=deviceId(),mode=online?'precise':await askMode();if(!mode)return;
      const c=online?{latitude:null,longitude:null,accuracy:null}:await getLocation(mode);
      if(!online)await window.RA?.checkFakeGps();
      await rows(supabase.rpc('mark_attendance',{p_pin:code,p_lat:c.latitude,p_lng:c.longitude,p_accuracy:c.accuracy,p_mode:mode,p_device:device}));
      await done();
    };
    const byBluetooth=async()=>{if(await markByBluetooth(code,deviceId(),signal))await done()};
    const show=()=>result.replaceChildren(h('div',{className:'row'},h('b',{textContent:s.course_code+' · '+s.course_title}),h('small',{textContent:'Lecturer: '+s.lecturer_name}),h('small',{textContent:'Closes '+when(s.expires_at)}),signal,
      h('div',{className:'btns'},...(native?[button('🔵 Mark with Bluetooth',byBluetooth),button('📍 Use location instead',byLocation,'secondary')]:[button('Mark my attendance',byLocation)]))));
    if(mine.has(s.course_code))return show();
    result.replaceChildren(h('div',{className:'row'},note('You haven\'t registered for '+s.course_code+'. If you continue, your lecturer will see that you are not registered.','error'),
      h('div',{className:'btns'},button('Leave',async()=>{pin.value='';result.replaceChildren()}),button('Continue',async()=>show(),'secondary'))));
  });
  pin.oninput=()=>result.replaceChildren();
  async function load(){
    const list=await rows(supabase.rpc('my_attendance'));history.replaceChildren();
    if(!list.length)return history.append(note('No classes yet.'));
    const groups={};list.forEach(r=>(groups[r.course_code]??=[]).push(r));
    for(const [code,items] of Object.entries(groups)){
      const done=items.filter(r=>r.status!=='OPEN'),present=done.filter(r=>r.status==='PRESENT').length,pct=done.length?Math.round(present*100/done.length):null;
      history.append(h('details',{className:'row'},h('summary',{textContent:code+' · '+items[0].course_title+(pct===null?'':' — '+pct+'% ('+present+' of '+done.length+')')}),
        pct!==null&&pct<settings.min_percent?note('Below the required '+settings.min_percent+'%.','error'):null,
        items.map(r=>h('small',{textContent:when(r.held_at)+' · '+({PRESENT:'Present',PENDING:'Awaiting confirmation',REJECTED:'Rejected',ABSENT:'Absent',OPEN:'Open now'}[r.status])+' · '+r.lecturer_name}))));
    }
  }
  const scan=window.RA?button('Scan QR code',async()=>{pin.value=await window.RA.scanQr();result.replaceChildren();find.click()},'secondary'):null;
  const holder=h('div'),mine=await coursesPanel(holder,settings.current_session).then(p=>p,e=>{console.warn(e);return {empty:()=>false,has:()=>true}});
  area.append(title('Mark attendance'),field('Code or QR from your lecturer',pin),...[scan,find].filter(Boolean),result,title('My attendance'),history);
  // a student with no courses yet is asked to link them first
  if(mine.empty())area.prepend(holder);else area.append(holder);
  await load();
  await extras(area,profile||{role:'student'},settings.min_percent);
}

/* lecturer */
async function lecturerView(area,p){
  const bleStatus=note('Bluetooth is off.');let running_ble=null;
  const startBle=async()=>{
    if(!window.RA)throw new Error('[BLE-05] Bluetooth attendance works only in the Android app.');
    if(!running_ble)return;
    const B=window.Capacitor.Plugins.BluetoothLe;
    if(B){await B.initialize();if(!(await B.isEnabled()).value)await B.requestEnable()}
    await broadcast(running_ble.secret,running_ble.until,bleStatus);
  };
  const code=h('input',{placeholder:'e.g. THA101'}),name=h('input',{placeholder:'Course name'}),mins=h('input',{type:'number',value:20,min:1,max:60}),range=h('input',{type:'number',value:Math.max(settings.precise_radius,30),min:30,max:200});
  const online=h('input',{type:'checkbox'}),saved=h('select'),live=h('div'),past=h('div');let courses={};
  const deps=await rows(supabase.from('departments').select('id,name').eq('active',true).order('name'));
  const dept=select(deps,p.department_id),level=select([100,200,300,400,500].map(l=>({id:l,name:l+' Level'})),100);
  saved.onchange=()=>{if(courses[saved.value]){code.value=saved.value;name.value=courses[saved.value]}};
  const open=button('Open attendance session',async()=>{
    if(!code.value.trim()||!name.value.trim())throw new Error('[SES-02] Enter the course code and course name.');
    const mode=online.checked?'precise':await askMode();if(!mode)return;
    const c=online.checked?{latitude:0,longitude:0,accuracy:0}:await getLocation(mode);
    if(!online.checked)await window.RA?.checkFakeGps();
    const courseTitle=name.value.replace(/\s*\(ONLINE\)/ig,'').trim()+(online.checked?' (ONLINE)':'');
    await rows(supabase.rpc('create_attendance_session',{p_course_code:code.value,p_course_title:courseTitle,p_lat:c.latitude,p_lng:c.longitude,p_duration:Number(mins.value),p_radius:Number(range.value),p_department:dept.value,p_level:Number(level.value),p_mode:mode,p_accuracy:c.accuracy}));
    await load();
  });
  async function load(){
    clearInterval(timer);
    store('ra-deps',deps);
    const [list,catalogue]=await Promise.all([rows(supabase.from('attendance_sessions').select('*').eq('lecturer_id',p.id).order('starts_at',{ascending:false}).limit(50)),rows(supabase.from('courses').select('code,title').eq('department_id',p.department_id).eq('active',true))]);
    courses={};catalogue.forEach(c=>courses[c.code]=c.title);list.forEach(s=>courses[s.course_code]??=s.course_title.replace(/\s*\(ONLINE\)/ig,''));
    saved.replaceChildren(h('option',{value:'',textContent:'Type a new course below'}),...Object.entries(courses).map(([c,t])=>h('option',{value:c,textContent:c+' · '+t})));
    live.replaceChildren();past.replaceChildren();running_ble=null;bleStatus.textContent=window.RA?'Bluetooth is off. It starts when you open a session.':'Bluetooth attendance works only in the Android app.';const running=[];await stopBroadcast();let sending=false;
    for(const s of list){
      const isOpen=s.is_open&&new Date(s.expires_at)>new Date(),roll=h('div');
      const card=h('div',{className:'row'},h('b',{textContent:s.course_code+' · '+s.course_title}),h('small',{textContent:when(s.starts_at)+' · '+(/\(ONLINE\)/i.test(s.course_title)?'Online, no location':s.mode==='precise'?'Precise, '+s.radius_m+' m':'Neighbourhood')}));
      const btns=h('div',{className:'btns'},sessionButtons(s,p.full_name,roll));
      if(isOpen){
        const secret=await rows(supabase.rpc('get_session_secret',{p_session_id:s.id}));
        card.append(codeBox(secret,/\(ONLINE\)/i.test(s.course_title)?null:s.pin),h('small',{textContent:'Closes '+when(s.expires_at)}));
        if(!sending){sending=true;running_ble={secret,until:s.expires_at};startBle().catch(console.warn)}
        btns.append(button('Close now',async()=>{await rows(supabase.rpc('close_session',{p_session_id:s.id}));await load()}));
        btns.append(button('Add 5 minutes',async()=>{await rows(supabase.rpc('extend_session',{p_session_id:s.id,p_minutes:5}));await load()},'secondary'));
        running.push([s,roll]);
      }
      card.append(btns,roll);(isOpen?live:past).append(card);
    }
    if(!past.children.length)past.append(note('No past sessions yet.'));
    if(running.length){
      const tick=()=>{if(running.some(([s])=>new Date(s.expires_at)<=new Date()))return load().catch(console.warn);running.forEach(([s,t])=>drawRoll(s,t).catch(console.warn))};
      tick();timer=setInterval(tick,15000);
    }
  }
  area.append(title('New session'),field('Your saved courses',saved),field('Course code',code),field('Course name',name),field('Class department',dept),field('Class level',level),field('Minutes open (1–60)',mins),field('Precise range in metres (30–200)',range),h('label',{className:'consent'},online,h('span',{textContent:'Online class (location is not checked)'})),note('For a physical class, stand inside the classroom when you open the session.'),h('div',{className:'row'},h('b',{textContent:'🔵 Bluetooth attendance'}),bleStatus,button('Turn on Bluetooth',async()=>{if(!running_ble)throw new Error('[BLE-04] Open a session first, then Bluetooth can start.');await startBle()})),open,live,title('Past sessions'),past);
  await load();
  await extras(area,p,settings.min_percent);
}

/* start */
function privacy(){
  const s=sheet(h('h2',{textContent:'Privacy notice'}),...[
    'RUNATTEND stores your name, email, faculty, department, matric or staff number, and lecturers\u2019 phone numbers.',
    'Your location is checked only when you open or mark attendance. The session location, your distance from it and GPS accuracy are stored.',
    'Your ID card photo is read on your phone. The photo is not uploaded or saved.',
    'Each marking attempt (result, location accuracy, distance) and any problem report you send are stored.',
    'A random identifier links your account to one phone.',
    'University administrators can see your details and attendance. To correct or remove your data, contact an administrator.'
  ].map(t=>h('p',{className:'muted',textContent:t})));
  const b=h('button',{type:'button',className:'primary',textContent:'Close'});b.onclick=s.close;s.box.append(b);
}
$('#goStudent').onclick=()=>show('student');$('#goLecturer').onclick=()=>show('lecturer');$('#goLogin').onclick=()=>show('login');
document.querySelectorAll('[data-home]').forEach(b=>b.onclick=()=>show('home'));
document.querySelectorAll('[data-privacy]').forEach(b=>b.onclick=privacy);
onSubmit($('#studentForm'),'#studentMsg',f=>register(f,'student','#studentMsg'));
onSubmit($('#lecturerForm'),'#lecturerMsg',f=>register(f,'lecturer','#lecturerMsg'));
onSubmit($('#loginForm'),'#loginMsg',async f=>{const d=Object.fromEntries(new FormData(f).entries());const {data,error}=await supabase.auth.signInWithPassword({email:d.email.trim(),password:d.password});if(error?.code==='email_not_confirmed'){await supabase.auth.resend({type:'signup',email:d.email.trim()});codeSheet(d.email.trim(),'signup',async id=>{await loadProfile(id);show('dashboard')})}if(error)throw error;await loadProfile(data.user.id);show('dashboard')});
$('#logout').onclick=async()=>{clearInterval(timer);try{await supabase.auth.signOut()}catch{}localStorage.removeItem('ra-profile');profile=null;$('#dashContent').replaceChildren();show('login')};
if(known()){remember();show('login')}
wireAuthHelpers();
watchForUpdates();
if(cached()&&!navigator.onLine){remember();offline()}else{
  try{
    const [st]=await rows(supabase.from('app_settings').select('*'));if(st)settings=st;
    if(settings.announcement)$('#announce').append(note(settings.announcement));
    $('#studentForm').academic_session.value=settings.current_session;
    if(!settings.registration_open){$('#goStudent').disabled=true;$('#goLecturer').disabled=true;$('#announce').append(note('Registration is currently closed.'))}
  }catch(e){console.warn(e)}
  const {data:{session}}=await supabase.auth.getSession();
  if(session){
    try{await loadProfile(session.user.id);show('dashboard')}catch(e){
      if(/ACC-05/.test(e.message))message('#loginMsg',e.message,'error');else if(cached())offline();else message('#loginMsg',explain(e),'error')}
  }
  for(const [p,m] of [['s','#studentMsg'],['l','#lecturerMsg']])wireSignup(p,m).catch(e=>message(m,explain(e),'error'));
}
let installer;addEventListener('beforeinstallprompt',e=>{e.preventDefault();installer=e;$('#install').hidden=false});
$('#install').onclick=async()=>{await installer.prompt();$('#install').hidden=true};
