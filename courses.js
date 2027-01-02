/* the student's registered courses (test mode until the university portal is connected) */
import {supabase,h,note,title,button,rows} from './common.js';

const PORTAL='https://reg.run.edu.ng/stud_main.php';
const clean=s=>String(s||'').toUpperCase().replace(/\s/g,'');
const base64=file=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]||'');r.onerror=no;r.readAsDataURL(file)});

export async function coursesPanel(area,session){
  const box=h('div');area.append(box);
  let saved=[],draft=null;
  const load=async()=>{
    saved=(await rows(supabase.from('registered_courses').select('course_code,course_title').eq('academic_session',session||'').order('course_code'))).map(c=>({code:c.course_code,title:c.course_title}));
    draft=null;draw();
  };
  function draw(){
    const list=draft||saved,msg=h('div');
    const code=h('input',{placeholder:'Course code, e.g. CSC201',maxLength:14}),name=h('input',{placeholder:'Course title (optional)',maxLength:120});
    const file=h('input',{type:'file',accept:'image/jpeg,image/png,image/webp,application/pdf'});
    const add=()=>{const c=clean(code.value);if(!/^[A-Z0-9-]{4,12}$/.test(c))throw new Error('[CRS-09] Enter a course code such as CSC201.');
      draft=[...list.filter(x=>x.code!==c),{code:c,title:name.value.trim()}];draw()};
    file.onchange=async()=>{
      const f=file.files[0];if(!f)return;
      if(f.size>4e6)return msg.replaceChildren(note('[CRS-05] Choose a photo, screenshot or PDF under 4 MB.','error'));
      msg.replaceChildren(note('Reading your form…'));
      try{
        const {data,error}=await supabase.functions.invoke('read-course-form',{body:{mime:f.type,data:await base64(f)}});
        if(error)throw new Error('[CRS-10] Could not reach the form reader. Check your internet and try again.');
        if(data.error)throw new Error(data.error);
        if(!data.courses.length)throw new Error('[CRS-11] No courses were found in that file.');
        draft=data.courses;draw();
      }catch(e){msg.replaceChildren(note(e.message,'error'))}
    };
    box.replaceChildren(title('My registered courses'),
      !saved.length&&!draft?note('Link your courses. Upload your course registration form from the university portal, or type them. Automatic portal login is coming after ICT approval.'):'',
      draft?note('Check this list, then tap Save.'):'',
      ...list.map(c=>h('div',{className:'row'},h('b',{textContent:c.code}),h('small',{textContent:c.title}),
        h('div',{className:'btns'},button('Remove',async()=>{draft=list.filter(x=>x.code!==c.code);draw()},'secondary')))),
      h('details',{open:!saved.length},h('summary',{textContent:saved.length?'Change my courses':'Add my courses'}),
        h('p',{},h('a',{href:PORTAL,target:'_blank',rel:'noopener',textContent:'Open the university student portal'})),
        h('p',{textContent:'Log in there and screenshot your Registration Form.'}),
        h('p',{textContent:'Upload your course form. It is sent to Google Gemini to be read, so crop out payments and results. Never type your portal password here.'}),file,msg,
        h('p',{textContent:'Or type them:'}),code,name,button('Add course',async()=>add(),'secondary')),
      draft?h('div',{className:'btns'},button('Save my courses',async()=>{await rows(supabase.rpc('set_my_courses',{p_courses:draft}));await load()}),button('Cancel',async()=>{draft=null;draw()},'secondary')):'');
  }
  await load();
  return {empty:()=>!saved.length,has:c=>!saved.length||saved.some(x=>x.code===clean(c))};
}
