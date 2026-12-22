import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, ArrowUp, ArrowUpRight, BookOpen, CalendarDays, CheckSquare, ChevronLeft, ChevronRight, Clock3, Compass, ListRestart, Plus, Sparkles, Timer } from 'lucide-react'
import { Coverage } from '../components/Coverage'
import { FocusTimer } from '../components/FocusTimer'
import ascent from '../styles/ascent.webp'
import { useWorkspace } from '../hooks/useWorkspace'
import { careerGoal } from '../types/profile'
import { canCheckIn, careerPath, currentMilestone, calendarItems, sessionTitle, dateKey, duration, fromKey, shortDate, todayKey, weekKeys, clockInZone, clock } from '../context/planning'
import { addDays } from '../utils/dates'
import { JourneyDashboard } from '../components/JourneyDashboard'
import { LearningTimeline, SessionDrawer, recorded, chronological, effort } from '../components/Learning'
import { uiPreview } from '../context/mode'

const actions = [
  {title:'Study session',to:'/planner',icon:Clock3},
  {title:'Task',to:'/tasks',icon:CheckSquare},
  {title:'Calendar event',to:'/calendar',icon:CalendarDays},
  {title:'Subject',to:'/subjects',icon:BookOpen},
]

function QuickAdd(){
  return <details className="quick-add"
    onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open=false}}
    onKeyDown={event=>{
      if(event.key==='Escape'){
        event.currentTarget.open=false
        event.currentTarget.querySelector('summary')?.focus()
      }
    }}>
    <summary className="btn secondary"><Plus size={16}/>Quick add</summary>
    <div>{actions.map(({title,to,icon:Icon})=>
      <Link key={to} to={to} state={{create:true}}><Icon size={17}/>{title}</Link>
    )}</div>
  </details>
}

export function Overview(){
  const {planning,user,previewPersonal,profile}=useWorkspace()
  const navigate=useNavigate()
  const zone=profile?.settings.timezone||'Asia/Kolkata'
  const [now,setNow]=useState(()=>new Date())
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(new Date()),30000)
    return ()=>window.clearInterval(timer)
  },[])
  const today=todayKey(zone)
  const [selection,select]=useState('')
  const day=selection||today
  const minute=clockInZone(zone,now)
  const name=(user?.name||previewPersonal.name).trim().split(/\s+/)[0]
  const rows=planning.sessions.filter(s=>s.category!=='Break' && s.status!=='Cancelled').sort(chronological)
  const planned=rows.filter(s=>s.status!=='Deferred')
  const dates=weekKeys(today)
  const week=planned.filter(s=>dates.includes(s.date))
  const total=duration(week)
  const actual=recorded(week)
  const credited=week.reduce((sum,s)=>sum+(s.complete?Math.min(duration([s]),s.actualMinutes??duration([s])):0),0)
  const percent=total?Math.round(credited*100/total):0
  const goal=profile?.career?.role||careerGoal(profile?.career)
  const current=currentMilestone(careerPath(planning.milestones,profile?.career?.primary,goal))
  const completedTasks=new Set(planning.tasks.filter(t=>t.status==='Completed').map(t=>t.id))
  const deadlines=calendarItems(planning).filter(e=>e.date>=today && ['Exam','Deadline'].includes(e.category)
    && e.origin!=='milestone' && !(e.origin==='task' && completedTasks.has(e.id))).slice(0,3)
  const [sessionId,showSession]=useState('')
  const detail=rows.find(s=>s.id===sessionId)
  const changes=planning.issues?.filter(i=>!i.resolvedAt).length||0
  const timeline=rows.filter(s=>s.date===day)
  const open=rows.filter(s=>!s.complete && (!s.status || ['Scheduled','In progress'].includes(s.status)))
  const next=open.find(s=>!s.blockedBy?.length && (s.date>today || (s.date===today && s.end>minute)))
  const dueCount=open.filter(s=>canCheckIn(s,today,minute) && (!s.feedback?.resumeAt || Date.parse(s.feedback.resumeAt)<=now.getTime())).length
  const setup=uiPreview?'/planner':'/planning-setup'
  const greeting=minute<720?'Good morning':minute<1020?'Good afternoon':'Good evening'
  const checkIn=!uiPreview && dueCount>0
  const underway=next?.date===today && next.start<=minute
  const review=changes>0 && !next
  const nextTitle=checkIn?(dueCount===1?'One session to confirm':dueCount+' sessions to confirm'):
    next?sessionTitle(next):review?'Your schedule changed':rows.length?'Plan your next session':'Create your study plan'
  return <>
    <header className="overview-intro">
      <div>
        <h1>{greeting}{name && <>, <em>{name}</em></>}<span>.</span></h1>
        <time dateTime={today}>{fromKey(today).toLocaleDateString('en-GB',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'})}</time>
      </div>
      <div className="overview-tools">
        <QuickAdd/>
        <Link className="btn primary" to="/advisor"><Sparkles size={17}/>Ask advisor</Link>
      </div>
    </header>


    <div className="today-spread"><div className="desk-column">
      <section className="feature next-study">
        <img src={ascent} alt="" fetchPriority="high"/>
        <div className="feature-copy">
          <div className="feature-kicker"><i/>{checkIn?'Daily check-in':underway?'In progress':next?'Up next':review?'Schedule review':'Study planner'}</div>
          <h2 title={nextTitle}>{nextTitle}</h2>
          {checkIn?<p>Let’s catch up on your study time.</p>:next?
            <p>{next.date===today?'Today':shortDate(next.date)} &nbsp;·&nbsp; {clock(next.start)} – {clock(next.end)} &nbsp;·&nbsp; {effort(duration([next]))}</p>:
            <p>{review?'Review the changes before updating your plan.':'Fit coursework and career goals into your week.'}</p>}
          {checkIn?<a href="#daily-check-in">Check in <ArrowRight/></a>:next?
            <button onClick={()=>showSession(next.id)}>View session <ArrowRight/></button>:
            <Link to={review?'/replanning':setup}>{review?'Review changes':uiPreview?'Open planner':'Plan my week'}<ArrowRight/></Link>}
        </div>
      </section>

    {!uiPreview && <JourneyDashboard today={today} minute={minute} now={now.getTime()}/>}
    {changes>0 && (checkIn || next) && <Link className="review-link" to="/replanning"><ListRestart size={17}/>{changes} schedule {changes===1?'change':'changes'} to review<ArrowRight size={16}/></Link>}


        <section className="agenda">
          <div className="desk-title">
            <h2>{day===today?'Today’s schedule':shortDate(day)+' schedule'}</h2>
            <div className="week-controls">
              {day!==today && <button onClick={()=>select('')}>Today</button>}
              {[-1,1].map(direction=><button key={direction} aria-label={direction===1?'Next week':'Previous week'} onClick={()=>select(dateKey(addDays(fromKey(day),direction*7)))}>{direction===1?<ChevronRight/>:<ChevronLeft/>}</button>)}
            </div>
          </div>
          <div className="agenda-days">{weekKeys(day).map(d=>{
            const count=rows.filter(s=>s.date===d).length
            return <button key={d} aria-pressed={day===d} aria-current={today===d?'date':undefined} aria-label={shortDate(d)+', '+count+' sessions'} onClick={()=>select(d)}>
              {fromKey(d).toLocaleDateString('en-GB',{weekday:'short',timeZone:'UTC'})}
              <strong>{fromKey(d).getUTCDate()}</strong><i data-busy={count>0}/>
            </button>
          })}</div>
          <div key={day} className="agenda-detail">
            {timeline.length?<LearningTimeline rows={timeline} compact/>:<div className="free-day">
              <CalendarDays size={21}/>
              <span>{day<today?'No sessions recorded':'No sessions scheduled'}</span>
              {day>=today && <Link to={'/planner?date='+day} state={{create:true}}><Plus size={15}/>Add session</Link>}
            </div>}
          </div>
          <footer><Link to={'/planner?date='+day}>Full planner <ArrowUpRight size={15}/></Link>
            {!!timeline.length && day>=today && <Link to={'/planner?date='+day} state={{create:true}}><Plus size={15}/>Add session</Link>}</footer>
        </section>
        <section className="desk-panel advisor-line">
          <div className="desk-title"><h2>Ask your advisor</h2><Link to="/replanning">Change my plan <ArrowUpRight size={15}/></Link></div>
          <form className="advisor-composer" onSubmit={e=>{e.preventDefault();navigate('/advisor',{state:{question:new FormData(e.currentTarget).get('message')}})}}>
            <input name="message" aria-label="Advisor message" required pattern={'.*\\S.*'} placeholder="What should I work on next?" maxLength={3000}/><button className="btn primary" aria-label="Continue with advisor"><ArrowUp size={18}/></button>
          </form>
        </section>
      </div>
      <div className="desk-column">
      <section className="desk-panel timer-panel">
        <div className="desk-title"><h2>Focus timer</h2><Timer size={18}/></div>
        <FocusTimer/>
      </section>
        <section className="desk-panel deadline-panel">
          <div className="desk-title"><h2>Upcoming deadlines</h2><Link to="/calendar" aria-label="View calendar"><ArrowUpRight size={18}/></Link></div>
          {deadlines.length?deadlines.map(item=><Link className="deadline" key={item.origin+item.id}
            to={item.origin==='task'?'/tasks?edit='+item.id:'/calendar?date='+item.date}>
            <time dateTime={item.date}>{shortDate(item.date).split(' ')[1]}<strong>{fromKey(item.date).getUTCDate()}</strong></time>
            <span>{item.title}<small>{item.category==='Exam'?'Exam':item.origin==='task'?'Task':'Deadline'}{item.start!=null?' · '+clock(item.start):''}</small></span>
            <ChevronRight size={16}/>
          </Link>):<div className="no-due">No upcoming deadlines.<Link to="/tasks" state={{create:true}}>Add a task <Plus size={14}/></Link></div>}
        </section>
        <section className="desk-panel week-summary">
          <div className="desk-title"><h2>This week</h2><Link to="/analytics" aria-label="View analytics"><ArrowUpRight size={18}/></Link></div>
          <div><strong>{effort(actual)}</strong> studied <span>{total?percent+'% complete':'No plan yet'}</span></div>
          <progress value={percent} max={100} aria-label="Planned minutes completed this week"/>
          <small>{effort(total)} planned</small>
          <Link className="career-row" to="/career"><Compass size={18}/><span>{current?.title||goal?.split(' | ')[0]||'Choose your career goal'}</span><ChevronRight size={15}/></Link>
        </section>
      </div>
    </div>
    <Coverage/>
    {detail && <SessionDrawer session={detail} close={()=>showSession('')}/>}
  </>
}
