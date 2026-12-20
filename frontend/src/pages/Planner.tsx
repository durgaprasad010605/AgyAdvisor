import { LearningTimeline, chronological, effort, recorded } from '../components/Learning'
import { FocusTimer } from '../components/FocusTimer'
import { PlanningAssistant } from '../components/PlanningAssistant'
import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus, Timer, GripHorizontal } from 'lucide-react'
import { motion } from 'framer-motion'
import { ChoiceTabs, Dialog } from '../components/ui'
import { ScheduleTimeline } from '../components/ScheduleTimeline'
import { SessionEditor } from '../components/planning-ui'
import { useWorkspace } from '../hooks/useWorkspace'
import { calendarItems, clock, dateKey, duration, fromKey, sessionConflicts, todayKey, weekKeys, type Session } from '../context/planning'
import { addDays } from '../utils/dates'
import { uiPreview } from '../context/mode'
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
  const [arrange,setArrange]=useState(false)
  const [focus,setFocus]=useState(false)
  const tools=params.has('plan')
  const setTools=(open:boolean)=>setParams(open?{plan:'1',date:day}:{date:day},{replace:true})
  const [editor, setEditor] = useState<{ id?: string; date: string; start: number } | null>(location.state?.create || params.has('task') ? { date: day, start: 540 } : null)
  const week = weekKeys(day)
  const days = view === 'Day' ? [day] : week
  const editId = editor ? editor.id : params.get('edit')
  const selected = planning.sessions.find(session => session.id === editId)
  const task = planning.tasks.find(item => item.id === params.get('task'))
  const rows = planning.sessions.filter(s=>days.includes(s.date) && s.status!=='Cancelled').sort(chronological)
  const study = rows.filter(s=>s.category!=='Break' && s.status!=='Deferred')
  const total=duration(study), done=recorded(study)
  const career=duration(study.filter(s=>s.category==='Career'))
  const availability=profile?.availability
  const conflictIds=new Set(sessionConflicts(rows).flatMap(pair=>[pair.first.id,pair.second.id]))
  const events=calendarItems(planning,true).filter(e=>days.includes(e.date) && e.origin==='event')
  const capacity=days.reduce((n,d)=>n+(availability?.days[weekdays[(fromKey(d).getUTCDay()+6)%7]]||0),0)
  const activeDate=fromKey(day).toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})
  const from=Math.min(rows.length?1440:480,...rows.map(s=>Math.floor(s.start/60)*60))
  const until=Math.max(rows.length?0:1140,...rows.map(s=>Math.ceil(s.end/60)*60))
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
    <header className="work-heading"><h1>Study planner</h1>
      <div className="page-actions planner-actions">
        <button aria-label="Focus" className="btn secondary" onClick={()=>setFocus(true)}><Timer size={17}/><span>Focus</span></button>
        {!uiPreview && <button className="btn secondary" onClick={()=>setTools(true)}>Find time</button>}
        <button className="btn primary" onClick={()=>setEditor({ date:day,start:540 })}><Plus size={16}/>Add session</button>
      </div>
    </header>
    {tools && <Dialog className="plan-dialog" title="Find study time" onClose={()=>setTools(false)}>
      <PlanningAssistant kind="STUDY_PLAN" day={day}/>
    </Dialog>}
    {focus && <Dialog title="Focus timer" className="focus-dialog" onClose={()=>setFocus(false)}><FocusTimer/></Dialog>}
    <div className="planner-book sheet">
      <div className="planner-index">
        <div className="date-nav">
          <button className="icon-btn" aria-label="Previous week" onClick={()=>move(-7)}><ChevronLeft size={18}/></button>
          <strong>{activeDate}</strong>
          <button className="icon-btn" aria-label="Next week" onClick={()=>move(7)}><ChevronRight size={18}/></button>
        </div>
        <div className="planner-week">{week.map((entry,index)=>{
          const booked=planning.sessions.filter(s=>s.date===entry && s.status!=='Cancelled' && s.category!=='Break')
          return <button key={entry} aria-current={entry===today?'date':undefined} aria-pressed={day===entry}
            onClick={()=>{setDay(entry);setView('Day')}}>
            <strong>{fromKey(entry).getUTCDate()}</strong><span>{weekdays[index][0]+weekdays[index].slice(1,3).toLowerCase()}</span>
            <small>{booked.length?effort(duration(booked)):'Free'}</small>
          </button>
        })}</div>
        <button className="text-link" onClick={()=>{setDay(today);setView('Day')}}>Back to today</button>
      </div>
      <div className="planner-paper content-stack">
        <div className="section-line">
          <ChoiceTabs label="Planner view" choices={['Day','Week']} value={view} onChange={setView}/>
          <button className="text-link action-line" aria-pressed={arrange} onClick={()=>setArrange(!arrange)}><GripHorizontal size={16}/>{arrange?'Show agenda':'Drag to move'}</button>
        </div>
        <div className="study-totals">
          <strong>{effort(total)} planned</strong><span>{effort(done)} studied</span><span>{effort(Math.max(0,total-done))} left</span>
          <progress className="progress-bar" value={Math.min(total,done)} max={total||1} aria-label="Study time completed"/>
        </div>
        {arrange ? <>
          <p className="muted">Drag a session to move it, or choose an empty time to add one.</p>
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
        </>:<motion.div key={days.join()} initial={{opacity:.6}} animate={{opacity:1}} className="content-stack">
          {days.map(d=><section key={d}>
            <div className="section-line"><h2>{fromKey(d).toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'})}</h2>
              <button className="icon-btn" aria-label={'Add session on '+d} onClick={()=>setEditor({date:d,start:540})}><Plus size={18}/></button></div>
            {events.filter(e=>e.date===d).map(e=><Link className="commitment" data-tone={e.category} key={e.id} to={'/calendar?edit='+e.id+'&date='+d}>{e.start!=null?clock(e.start):'All day'} · {e.title}</Link>)}
            {rows.some(s=>s.date===d)?<LearningTimeline rows={rows.filter(s=>s.date===d)} edit={s=>setEditor(s)}/>:
              <div className="planner-gap"><span>No sessions</span>
                {d>=today && <button className="text-link" onClick={()=>setEditor({date:d,start:540})}>+ Add session</button>}
                {!uiPreview && view==='Day' && <Link to="/planning-setup" className="text-link">Make a plan</Link>}</div>}
          </section>)}
        </motion.div>}
        <footer className="action-line">
          <span>Classes · {effort(total-career)}</span><span>Career · {effort(career)}</span>
          <Link className="text-link" to="/settings?section=availability">{availability?effort(capacity)+' available':'Set study hours'}</Link>
          <Link className="text-link" to="/analytics">See progress</Link>
        </footer>
      </div>
    </div>
    {(editor || selected) && <SessionEditor key={editId ?? 'new'} session={selected} date={editor?.date ?? day} start={editor?.start ?? 540} today={today} planning={planning} initialTask={task} initialSubject={params.get('subject')??undefined} close={close}
      save={async session => { await save(session); setDay(session.date); close() }}
      remove={selected && selected.status !== 'Cancelled' ? async () => { await removeRecord('sessions', selected.id); close(); notify('Study session cancelled') } : undefined} />}
  </>
}
