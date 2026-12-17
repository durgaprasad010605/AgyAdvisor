import { LearningTimeline, Metric, chronological, effort, recorded } from '../components/Learning'
import { PlanningAssistant } from '../components/PlanningAssistant'
import { useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Timer, CheckCircle2, ChartPie } from 'lucide-react'
import { motion } from 'framer-motion'
import { ChoiceTabs } from '../components/ui'
import { ScheduleTimeline } from '../components/ScheduleTimeline'
import { SessionEditor } from '../components/planning-ui'
import { useWorkspace } from '../hooks/useWorkspace'
import { calendarItems, clock, dateKey, duration, fromKey, sessionConflicts, shortDate, todayKey, weekKeys, type Session } from '../context/planning'
import { addDays } from '../utils/dates'
import { weekdays } from '../types/profile'
import { errorMessage } from '../services/api'

export function PlannerPage() {
  const { planning, saveRecord, removeRecord, profile, notify, planningBusy } = useWorkspace()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const zone = profile?.settings.timezone ?? 'Asia/Kolkata'
  const today = todayKey(zone)
  const initialDay = params.get('date') ?? today
  const [day, setDay] = useState(isNaN(fromKey(initialDay).valueOf()) ? today : initialDay)
  const [view, setView] = useState<'Day' | 'Week'>('Day')
  const tools=params.has('plan')
  const setTools=(open:boolean)=>setParams(open?{plan:'1',date:day}:{date:day},{replace:true})
  const [editor, setEditor] = useState<{ id?: string; date: string; start: number } | null>(location.state?.create || params.has('task') ? { date: day, start: 540 } : null)
  const week = weekKeys(day)
  const days = view === 'Day' ? [day] : week
  const editId = editor ? editor.id : params.get('edit')
  const selected = planning.sessions.find(session => session.id === editId)
  const task = planning.tasks.find(item => item.id === params.get('task'))
  const rows = planning.sessions.filter(s=>days.includes(s.date) && s.status!=='Cancelled').sort(chronological)
  const study = rows.filter(s=>s.category!=='Break')
  const total=duration(study), done=recorded(study)
  const career=duration(study.filter(s=>s.category==='Career'))
  const availability=profile?.availability
  const conflictIds=new Set(sessionConflicts(rows).flatMap(pair=>[pair.first.id,pair.second.id]))
  const events=calendarItems(planning,true).filter(e=>days.includes(e.date) && e.origin==='event')
  const from=Math.min(480,...rows.map(s=>Math.floor(s.start/60)*60))
  const until=Math.max(1140,...rows.map(s=>Math.ceil(s.end/60)*60))
  function close() {
    setEditor(null)
    if (params.size) setParams({}, { replace: true })
  }
  async function save(session: Session) {
    await saveRecord('sessions', session)
    notify('Study session saved')
  }
  const quickSave = (session: Session) => void save(session).catch(error => notify(errorMessage(error)))
  function move(amount: number) { setDay(dateKey(addDays(fromKey(day), amount))) }
  return <>
    <header className="work-heading"><div><p>Study schedule</p><h1>Daily Study Planner</h1></div><div className="page-actions">
      <button className="btn secondary" onClick={()=>setTools(!tools)} aria-expanded={tools}>Plan &amp; adjust</button>
      <button className="btn primary" onClick={()=>setEditor({ date:day,start:540 })}><Plus/>Session</button></div></header>
    {tools && <section className="tile"><PlanningAssistant kind="STUDY_PLAN" day={day}/>
      <h2>Drag to adjust times</h2>
          <ScheduleTimeline days={days} from={from} until={until} today={today}
            blocks={rows.map(session => ({ ...session, category: session.category, conflict: conflictIds.has(session.id) }))}
            select={block => setEditor({ id: block.id, date: block.date, start: block.start })}
            create={(date, start) => setEditor({ date, start })}
            change={!planningBusy ? (block, date, start, end) => {
              const session = planning.sessions.find(item => item.id === block.id)
              const windows = availability?.windows?.[weekdays[(fromKey(date).getUTCDay() + 6) % 7]] ?? []
              const outside = windows.length > 0 && !windows.some(range => start >= range.start && end <= range.end)
              if (session && (!outside || window.confirm('Move this session outside your preferred study window?'))) quickSave({ ...session, date, start, end, overrideWindow: outside })
            } : undefined}
            complete={!planningBusy ? block => {
              const session = planning.sessions.find(item => item.id === block.id)
              if (session) quickSave({ ...session, complete: !session.complete, status: session.complete ? 'Scheduled' : 'Completed', actualMinutes: session.complete ? null : session.actualMinutes, completedOn: session.complete ? undefined : today })
            } : undefined} />
    </section>}
    <section className="tile">
        <div className="work-toolbar planner-toolbar"><div className="date-nav"><button className="icon-btn" aria-label="Previous period" onClick={() => move(view === 'Week' ? -7 : -1)}><ChevronLeft size={18} /></button><strong>{shortDate(day)}</strong><button className="icon-btn" aria-label="Next period" onClick={() => move(view === 'Week' ? 7 : 1)}><ChevronRight size={18} /></button><button className="btn secondary" onClick={() => setDay(today)}>Today</button></div><ChoiceTabs label="Planner view" choices={['Day', 'Week']} value={view} onChange={setView} /></div>
        <div className="week-strip">{week.map((entry, index) => <button key={entry} aria-pressed={day === entry} onClick={() => setDay(entry)}><small>{weekdays[index].slice(0, 3)}</small><strong>{fromKey(entry).getUTCDate()}</strong>{planning.sessions.some(s=>s.date===entry && s.status!=='Cancelled') && <i aria-label="Scheduled"/>}</button>)}</div>
    </section>
    <div className="metrics">
      <Metric icon={<Timer/>} label="Planned" value={effort(total)}/>
      <Metric icon={<CheckCircle2/>} label="Completed" value={effort(done)}/>
      <Metric icon={<CalendarDays/>} label="Remaining" value={effort(Math.max(0,total-done))}/>
      <Metric icon={<ChartPie/>} label="Academic / career" value={effort(total-career)+' / '+effort(career)}/>
    </div>
    {availability && <small>Available study time ? {effort(days.reduce((n,d)=>n+(availability.days[weekdays[(fromKey(d).getUTCDay()+6)%7]]||0),0))}</small>}
    <motion.div key={days.join()} initial={{opacity:.6}} animate={{opacity:1}} className="tile content-stack">
      {days.map(d=><section key={d}><h2>{shortDate(d)}</h2>
        {events.filter(e=>e.date===d).map(e=><p className="commitment" data-tone={e.category} key={e.id}>{e.start!=null?clock(e.start):'All day'} · {e.title}</p>)}
        <LearningTimeline rows={rows.filter(s=>s.date===d)} edit={s=>setEditor(s)}/></section>)}
    </motion.div>
    {(editor || selected) && <SessionEditor key={editId ?? 'new'} session={selected} date={editor?.date ?? day} start={editor?.start ?? 540} today={today} planning={planning} initialTask={task} close={close}
      save={async session => { await save(session); setDay(session.date); close() }}
      remove={selected && selected.status !== 'Cancelled' ? async () => { await removeRecord('sessions', selected.id); close(); notify('Study session cancelled') } : undefined} />}
  </>
}
