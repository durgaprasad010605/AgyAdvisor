import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Clock3, ChevronRight, CircleCheck, BookOpen, Code2, CalendarDays } from 'lucide-react'
import { Dialog } from './ui'
import { errorMessage } from '../services/api'
import { linkedLesson, topicId } from '../context/coverage'
import { useWorkspace } from '../hooks/useWorkspace'
import { canCheckIn, clock, clockInZone, sessionTitle, duration, shortDate, todayKey, type Lesson, type Session } from '../context/planning'

export function effort(value:number) {
  return [value>=60 && Math.floor(value/60)+'h', (value%60 || !value) && value%60+'m'].filter(Boolean).join(' ')
}
export const recorded = (rows:Session[]) => rows.reduce((n,s)=>n+(s.actualMinutes ?? s.feedback?.spent ?? (s.complete ? duration([s]) : 0)),0)
export const chronological = (a:Session,b:Session) => a.date.localeCompare(b.date) || a.start-b.start

export function Metric({icon,label,value}:{icon:ReactNode;label:string;value:ReactNode}) {
  return <div className="tile metric">{icon}<small>{label}</small><strong>{value}</strong></div>
}

function confirmedConcepts(s:Session, sessions:Session[]) {
  const id=topicId(s)
  if (!id) return []
  return [...new Set(sessions.filter(row=>row.complete && row.subjectId===s.subjectId &&
    row.milestoneId===s.milestoneId && topicId(row)===id).flatMap(row=>row.feedback?.known ?? []))]
}

export function LessonContent({lesson,known=[]}:{lesson:Lesson;known?:string[]}) {
  return <div className="content-stack lesson-content">
    <small>{lesson.module} / {lesson.topic} / {lesson.subtopic} · {effort(lesson.minutes)}</small>
    <div className="topic-chips">{lesson.concepts.filter(c=>!known.includes(c)).map(c=><span key={c}>{c}</span>)}</div>
    {[['Objective',lesson.objective],['Exercise',lesson.exercise],['What to aim for',lesson.outcome],['How to finish',lesson.criteria]].map(([label,value])=><div key={label}><h3>{label}</h3>{value}</div>)}
  </div>
}

export function Feedback({ session }: { session: Session }) {
  const { checkInSession,planning } = useWorkspace()
  const [outcome, setOutcome] = useState<import('../context/planning').CheckIn['outcome']|''>('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const activityId=topicId(session)
  const known=confirmedConcepts(session,planning.sessions)
  const blocked=!!session.blockedBy?.length
  const concepts=(planning.milestones.find(m=>m.id===session.milestoneId)?.lessons?.find(l=>linkedLesson(session,l))?.concepts ??
    planning.subjects.find(s=>s.id===session.subjectId)?.units.flatMap(u=>u.topics).find(t=>t.id===activityId)?.details?.subtopics ?? []).filter(c=>!known.includes(c))
  const dateLabel = new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(session.date+'T12:00:00Z'))
  const timeLabel = (minutes:number) => new Date('2000-01-01T'+clock(minutes % 1440)+':00Z').toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'UTC'})
  const activity = planning.subjects.find(s=>s.id===session.subjectId)?.title ?? planning.milestones.find(m=>m.id===session.milestoneId)?.title ?? session.category
  return <form className="session-feedback" onSubmit={async e => {
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    setBusy(true); setError('')
    try {
      if(outcome) await checkInSession(session.id,{outcome,minutes:Number(data.get('minutes')),reason:String(data.get('reason')||''),known:data.getAll('known').map(String),difficulty:String(data.get('difficulty')||''),percent:Number(data.get('percent'))||undefined})
    } catch(e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }}>
    <div className="session-meta"><strong>{session.title}</strong><small>{activity} &middot; Awaiting confirmation</small><small>{dateLabel} &middot; {timeLabel(session.start)} &ndash; {timeLabel(session.end)} &middot; {session.plannedMinutes ?? session.end-session.start} min</small></div>
    {blocked && <small>Waiting for {session.blockedBy?.join(', ')}</small>}
    <fieldset className="outcomes"><legend>How did it go?</legend>
      {([['completed','Finished'],['partial','Partly done'],['missed','Missed'],['revision','I need help'],['outside','Did it separately'],['deferred','Postpone'],['later','Ask in an hour']] as const).map(([value,label])=>
        <button key={value} type="button" aria-pressed={value===outcome} disabled={blocked && ['completed','partial','outside'].includes(value)} onClick={()=>setOutcome(value)}>{label}</button>)}
    </fieldset>
    {outcome==='partial' && <>
      <label>How much did you finish? (%)<input type="number" min={1} max={99} name="percent"/></label>
      {!!concepts.length && <fieldset><legend>Which parts did you finish?</legend>{concepts.map(c=><label key={c}><input type="checkbox" name="known" value={c}/> {c}</label>)}</fieldset>}
      <small>Select the topics you finished above.</small>
    </>}
    {outcome==='revision' && <>
      <label>What was difficult?<input name="difficulty" required maxLength={160}/></label>
      <label>Time studied (minutes)<input name="minutes" type="number" min={1} max={session.end-session.start} required/></label>
      <small>Review an example, explain each step, then retry without notes. The advisor will plan another attempt.</small>
    </>}
    {outcome === 'partial' && <label>Minutes studied<input name="minutes" type="number" min={1} max={(session.plannedMinutes ?? session.end-session.start)-1} required /></label>}
    {(outcome === 'missed' || outcome==='deferred') && <label>Reason (optional)<input name="reason" maxLength={400} /></label>}
    <button className="btn secondary" disabled={busy || !outcome}>Save check-in</button>
    {error && <p role="alert">{error}</p>}
  </form>
}

export function SessionDrawer({session:s,close,edit}:{session:Session;close:()=>void;edit?:()=>void}) {
  const {planning,profile}=useWorkspace()
  const zone=profile?.settings.timezone ?? 'Asia/Kolkata'
  const today=todayKey(zone)
  const m=planning.milestones.find(x=>x.id===s.milestoneId)
  const course=planning.subjects.find(x=>x.id===s.subjectId)
  const known=confirmedConcepts(s,planning.sessions)
  const unit=course?.units.find(u=>u.topics.some(t=>t.id===topicId(s)))
  const topic=unit?.topics.find(t=>t.id===topicId(s))
  const lesson=m?.lessons?.find(x=>linkedLesson(s,x))
  const subject=planning.subjects.find(x=>x.id===s.subjectId)
  const task=planning.tasks.find(x=>x.id===s.taskId)
  const due=canCheckIn(s,today,clockInZone(zone))
  return <Dialog title={sessionTitle(s)} className="lesson-dialog" onClose={close}><div className="detail-stack">
    <small>{shortDate(s.date)} · {clock(s.start)} · {clock(s.end)} · {s.blockedBy?.length?'Waiting for '+s.blockedBy.join(', '):s.partial?'Partial':s.feedback?.outcome==='outside'?'Done separately':s.status}</small>
    <h3>{m?.title || subject?.title || s.category}</h3>
    {topic && <div className="content-stack"><small>{course?.title} / {unit?.title} {topic.details?.page && '· PDF p. '+topic.details.page}</small>
      <h3>{topic.title}</h3><small>{topic.details?.subtopics?.filter(c=>!known.includes(c)).join(" · ")}</small><p>Explain {topic.title} in your own words. {topic.details?.practice && 'Solve one example and check the result.'} {topic.details?.revision && 'Repeat the example without notes.'}</p>
      <small>Target · {topic.details?.minutes ?? 30} min across sessions. Confirm the topic once you can demonstrate it independently.</small></div>}
    {known.length ? <small>Confirmed · {known.join(', ')}</small> : null}
    {s.feedback?.difficulty && <p>Review {s.feedback.difficulty} with a worked example before trying again.</p>}
    {!!s.blockedBy?.length && <p>Blocked until you complete {s.blockedBy.join(', ')}.</p>}
    {lesson && <LessonContent lesson={lesson} known={known}/>}
    {!lesson && s.notes && s.notes!==sessionTitle(s) && <p>{s.notes}</p>}
    {task?.description && <p>{task.description}</p>}
    {m && !lesson && [['What to learn',m.objective],['Concepts',m.concepts.join(' · ')],['Practical work',m.practice.join(' · ')],['What to aim for',m.project],['How to finish',m.criteria.join(' · ')]].map(([label,text])=>text && <div key={label}><h3>{label}</h3><p>{text}</p></div>)}
    {!!subject?.units.length && <details><summary>Full syllabus</summary>{subject.units.map(u=><div key={u.id}><h3>{u.title}</h3>{u.topics.map(t=><p key={t.id}>{t.complete?'✓ ':''}{t.title}</p>)}</div>)}</details>}
    {due && <Feedback session={s}/>}
    {edit?<button className="btn secondary" onClick={edit}>Edit session</button>:<Link className="btn secondary" to={'/planner?date='+s.date+'&edit='+s.id}>Open in planner</Link>}
  </div></Dialog>
}

export function LearningTimeline({rows,compact=false,edit}:{rows:Session[];compact?:boolean;edit?:(s:Session)=>void}) {
  const {planning}=useWorkspace()
  const [id,select]=useState('')
  const active=rows.find(s=>s.id===id)
  return <div className={'learning-list'+(compact?' condensed':'')}>
    {rows.map(s=>{
      const milestone=planning.milestones.find(x=>x.id===s.milestoneId)
      const lesson=milestone?.lessons?.find(l=>linkedLesson(s,l))
      const label=lesson?.module || milestone?.title || planning.subjects.find(x=>x.id===s.subjectId)?.title
      return <button key={s.id} data-tone={s.category} onClick={()=>select(s.id)}>
        <time>{compact && <small>{shortDate(s.date)}</small>}{clock(s.start)}{!compact && <small>{clock(s.end)}</small>}</time>
        <span><small>{s.category==='Career'?<Code2/>:<BookOpen/>}{!compact && label && label!==s.title?label:s.category}</small><strong>{sessionTitle(s)}</strong>
          {!compact && lesson && <small>{lesson.objective}</small>}
          <small>{s.partial?effort(s.actualMinutes||0)+' of '+effort(duration([s])):effort(duration([s]))} · {s.blockedBy?.length?'Waiting for '+s.blockedBy.join(', '):s.partial?'Partial':s.feedback?.outcome==='outside'?'Completed outside':s.status||'Scheduled'}</small></span>
        {s.partial?<Clock3/>:s.complete?<CircleCheck/>:<ChevronRight/>}
      </button>
    })}
    {!rows.length && <div className="rest"><CalendarDays/><p>{planning.sessions.length?'No sessions on this date.':'Your sessions will appear once you approve a plan.'}</p><Link to={planning.sessions.length?'/calendar':'/planning-setup'} className="text-link">{planning.sessions.length?'Browse calendar':'Set up a plan'}</Link></div>}
    {active && <SessionDrawer session={active} close={()=>select('')} edit={edit?()=>{select('');edit(active)}:undefined}/>}
  </div>
}
