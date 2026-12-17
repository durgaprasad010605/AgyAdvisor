import { Link, useNavigate } from 'react-router-dom'
import { Timer, ChartNoAxesCombined, BookOpen, Compass, Sparkles, ArrowUp, CalendarDays } from 'lucide-react'
import { BarChart, Bar, ResponsiveContainer, XAxis, Tooltip } from 'recharts'
import { Coverage } from '../components/Coverage'
import { useWorkspace } from '../hooks/useWorkspace'
import { careerGoal } from '../types/profile'
import { careerPath, currentMilestone, calendarItems, duration, fromKey, shortDate, todayKey, weekKeys } from '../context/planning'
import { JourneyDashboard } from '../components/JourneyDashboard'
import { LearningTimeline, Metric, recorded, chronological, effort } from '../components/Learning'
import { uiPreview } from '../context/mode'

export function Overview(){
  const {planning,user,previewPersonal,profile}=useWorkspace()
  const navigate=useNavigate()
  const zone=profile?.settings.timezone||'Asia/Kolkata'
  const today=todayKey(zone)
  const name=(user?.name||previewPersonal.name).trim().split(/\s+/)[0]
  const rows=planning.sessions.filter(s=>s.category!=='Break' && s.status!=='Cancelled').sort(chronological)
  const timeline=rows.filter(s=>s.date===today)
  const week=weekKeys(today).map(date=>{
    const day=rows.filter(s=>s.date===date)
    return {date:shortDate(date),planned:duration(day),completed:recorded(day)}
  })
  const total=week.reduce((n,d)=>n+d.planned,0)
  const goal=profile?.career?.role||careerGoal(profile?.career)
  const current=currentMilestone(careerPath(planning.milestones,profile?.career?.primary,goal))
  const due=calendarItems(planning).find(e=>e.date>=today && ['Exam','Deadline'].includes(e.category) && e.origin!=='milestone' && !(e.origin==='task' && planning.tasks.some(t=>t.id===e.id && t.status==='Completed')))
  return <>
    <header className="work-heading"><div><p><CalendarDays size={16}/>{fromKey(today).toLocaleDateString('en-GB',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'})}</p>
      <h1>Welcome back{name?', '+name:''}.</h1></div>
      <Link className="btn secondary" to="/planning-setup">Plan my week</Link></header>
    <Coverage/>
    {!uiPreview && <JourneyDashboard today={today} zone={zone}/>}
    <div className="metrics">
      <Metric icon={<Timer/>} label="Study time today" value={effort(duration(timeline))}/>
      <Metric icon={<ChartNoAxesCombined/>} label="Weekly completion" value={total?Math.round(week.reduce((n,d)=>n+Math.min(d.completed,d.planned),0)*100/total)+'%' :'—'}/>
      <Metric icon={<BookOpen/>} label="Academic activities" value={timeline.filter(s=>!s.complete && s.category!=='Career').length+' remaining'}/>
      <Metric icon={<Compass/>} label="Career milestone" value={current?.title||'No active goal'}/>
    </div>
    <div className="workspace-split">
      <section className="tile content-stack"><div className="section-line"><h2>Today’s learning timeline</h2><Link className="text-link" to="/planner">Planner</Link></div><LearningTimeline rows={timeline} compact/></section>
      <aside className="tile content-stack">
        <Link to="/career"><small>Career focus</small><strong>{current?.title||goal||'Choose your career'}</strong></Link>
        <Link to="/calendar"><small>Next deadline</small><strong>{due?due.title+' · '+shortDate(due.date):'No upcoming deadlines'}</strong></Link>
        <Link to="/replanning"><small>Advisor review</small><strong>{planning.issues?.filter(i=>!i.resolvedAt).length||0} open changes</strong></Link>
      </aside>
    </div>
    <div className="workspace-split">
      <section className="tile content-stack"><h2>Weekly progress</h2><small>Planned and completed minutes</small>
        {total?<ResponsiveContainer width="100%" height={154}><BarChart data={week}><XAxis dataKey="date" fontSize={11}/><Tooltip contentStyle={{background:'var(--surface)'}}/><Bar dataKey="planned" fill="var(--accent)" radius={4}/><Bar dataKey="completed" fill="var(--academic)" radius={4}/></BarChart></ResponsiveContainer>:<p>No study time planned this week.</p>}
      </section>
      <section className="tile content-stack"><h2><Sparkles size={18}/> Advisor workspace</h2><p>New exam or change of plans?</p>
        <form className="advisor-composer" onSubmit={e=>{e.preventDefault();navigate('/advisor',{state:{question:new FormData(e.currentTarget).get('message')}})}}>
          <input name="message" aria-label="Advisor message" required placeholder="Ask your advisor…" maxLength={3000}/><button className="btn primary" aria-label="Continue with advisor"><ArrowUp/></button>
        </form></section>
    </div>
  </>
}
