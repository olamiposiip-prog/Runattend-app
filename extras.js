/* announcements, timetable, excuses and absence warnings */
import {supabase,h,note,title,field,select,button,rows,when} from './common.js';

const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const row=(...kids)=>h('div',{className:'row'},...kids);

async function remind(timetable,news){
  const N=window.Capacitor?.isNativePlatform?.()&&window.Capacitor.Plugins.LocalNotifications;if(!N)return;
  if((await N.requestPermissions()).display!=='granted')return;
  const old=(await N.getPending()).notifications;if(old.length)await N.cancel({notifications:old});
  // weekly, 15 minutes before each class. Android counts Sunday as day 1.
  const list=timetable.map((t,i)=>{
    let [hour,minute]=t.starts.split(':').map(Number),day=t.day%7+1,at=hour*60+minute-15;
    if(at<0){at+=1440;day=(day+5)%7+1}
    return {id:1000+i,title:t.course_code+' starts soon',body:'At '+t.starts.slice(0,5)+(t.venue?' · '+t.venue:''),schedule:{on:{weekday:day,hour:Math.floor(at/60),minute:at%60},allowWhileIdle:true}};
  });
  let seen;try{seen=localStorage.getItem('ra-news')}catch{}
  if(news[0]&&news[0].id!==seen){
    list.push({id:1,title:news[0].course_code+' announcement',body:news[0].body,schedule:{at:new Date(Date.now()+2000)}});
    try{localStorage.setItem('ra-news',news[0].id)}catch{}
  }
  if(list.length)await N.schedule({notifications:list});
}

export async function extras(area,p,minimum){
  const box=h('div');area.append(box);
  const load=async()=>{
    const [news,table,deps]=await Promise.all([
      rows(supabase.from('announcements').select('*').order('created_at',{ascending:false}).limit(10)),
      rows(supabase.from('timetable').select('*').order('day').order('starts')),
      rows(supabase.from('departments').select('id,name').eq('active',true).order('name'))]);
    const mine=p.role==='lecturer';
    const remove=(tableName,id)=>button('Remove',async()=>{await rows(supabase.from(tableName).delete().eq('id',id));await load()},'secondary');
    const parts=[title('Announcements'),...(news.length?news.map(n=>row(h('b',{textContent:n.course_code}),h('small',{textContent:n.body}),h('small',{textContent:when(n.created_at)}),mine?remove('announcements',n.id):null)):[note('No announcements yet.')]),
      title('Class timetable'),...(table.length?table.map(t=>row(h('b',{textContent:DAYS[t.day-1]+' '+t.starts.slice(0,5)+' · '+t.course_code}),h('small',{textContent:t.venue}),mine?remove('timetable',t.id):null)):[note('No classes on the timetable yet.')])];
    if(mine){
      const dept=select(deps,p.department_id),level=select([100,200,300,400,500].map(l=>({id:l,name:l+' Level'})),100),course=h('input',{placeholder:'e.g. THA101',maxLength:20}),
        text=h('textarea',{rows:3,maxLength:500}),day=select(DAYS.map((d,i)=>({id:i+1,name:d})),1),time=h('input',{type:'time'}),venue=h('input',{maxLength:80});
      const base=()=>{if(!course.value.trim())throw new Error('[ANN-01] Enter the course code.');return {department_id:dept.value,level:Number(level.value),course_code:course.value.trim().toUpperCase()}};
      parts.push(title('Post to a class'),field('Department',dept),field('Level',level),field('Course code',course),field('Announcement',text),
        button('Post announcement',async()=>{if(!text.value.trim())throw new Error('[ANN-02] Write the announcement.');await rows(supabase.from('announcements').insert({...base(),body:text.value.trim()}));await load()}),
        field('Day',day),field('Start time',time),field('Venue',venue),
        button('Add to timetable',async()=>{if(!time.value)throw new Error('[ANN-03] Choose the start time.');await rows(supabase.from('timetable').insert({...base(),day:Number(day.value),starts:time.value,venue:venue.value.trim()}));await load()},'secondary'));
      const excuses=await rows(supabase.rpc('lecturer_excuses'));
      parts.push(title('Excuse requests'),...(excuses.length?excuses.map(e=>row(h('b',{textContent:e.full_name+' ('+e.matric_number+')'}),h('small',{textContent:e.course_code+' · '+when(e.held_at)}),h('small',{textContent:e.reason}),
        e.status==='pending'?h('div',{className:'btns'},button('Approve',async()=>{await rows(supabase.rpc('decide_excuse',{p_id:e.id,p_ok:true}));await load()}),button('Reject',async()=>{await rows(supabase.rpc('decide_excuse',{p_id:e.id,p_ok:false}));await load()},'secondary')):h('small',{textContent:'Excuse '+e.status}))):[note('No excuse requests.')]));
    }else{
      const [missed,history]=await Promise.all([rows(supabase.rpc('my_missed_sessions')),rows(supabase.rpc('my_attendance'))]);
      const courses={};history.filter(r=>r.status!=='OPEN').forEach(r=>(courses[r.course_code]??=[]).push(r.status==='PRESENT'));
      const low=Object.entries(courses).map(([c,l])=>[c,Math.round(l.filter(Boolean).length*100/l.length)]).filter(([,pc])=>pc<minimum);
      parts.unshift(...(low.length?[note('Attendance warning: '+low.map(([c,pc])=>c+' '+pc+'%').join(', ')+'. The minimum is '+minimum+'%.','error')]:[]));
      parts.push(title('Missed classes'),...(missed.length?missed.map(m=>{
        const reason=h('textarea',{rows:2,maxLength:500,placeholder:'Why did you miss it?'});
        return row(h('b',{textContent:m.course_code}),h('small',{textContent:when(m.held_at)}),m.excuse_status?h('small',{textContent:'Excuse '+m.excuse_status}):h('div',{},reason,button('Send excuse',async()=>{await rows(supabase.rpc('send_excuse',{p_session:m.session_id,p_reason:reason.value}));await load()},'secondary')));
      }):[note('No missed classes.')]));
      remind(table,news).catch(console.warn);
    }
    box.replaceChildren(...parts);
  };
  await load().catch(e=>{console.warn(e);box.replaceChildren(note('[EXT-01] Announcements and timetable could not load. Try again later.','error'))});
}
