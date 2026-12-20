import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useWorkspace } from '../hooks/useWorkspace'
import { api, errorMessage } from '../services/api'
import { weekdays } from '../types/profile'
import { uiPreview } from '../context/mode'
import { canCheckIn, clock, clockInZone, shortDate, todayKey, type Priority } from '../context/planning'

const kinds = {
  commitment: 'Block busy time', assignment: 'New assignment', exam: 'Add an exam',
  deadline: 'Change a deadline', progress: 'Check in after studying', career_goal: 'Change my career goal',
  career_preference: 'Change career study time', subject_workload: 'Change a study goal',
  recurring_availability: 'Change my weekly hours', move_session: 'Move a study session', replan: 'Suggest new times',
}
type Kind = keyof typeof kinds
type Progress = 'completed' | 'partial' | 'missed'
export type ConstraintDraft = {
  kind?: Kind; subjectId?: string; recordId?: string; requiredDays?: number; outcome?: Progress
  duration?: number; title?: string; date?: string; endDate?: string; start?: number; end?: number; clarification?: string
  actionable?: boolean; weekday?: import("../types/profile").Weekday; matchQuality?: string; candidates?: string[]
  priority?: Priority
}
const minutes = (text: string) => { const [h,m] = text.split(':').map(Number); return h * 60 + m }

export function ConstraintForm({ draft, onSaved }: { draft?: ConstraintDraft; onSaved?: () => void }) {
  const { saveRecord, save, saveCommitment, checkInSession, profile, planning } = useWorkspace()
  const [kind, setKind] = useState(draft?.kind ?? 'commitment')
  const [progress, setProgress] = useState(draft?.outcome ?? 'completed')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const zone = profile?.settings.timezone ?? 'Asia/Kolkata'
  const today = todayKey(zone)
  const now = clockInZone(zone)
  const showDate = ['commitment','assignment','exam','deadline','move_session'].includes(kind)
  const showSubject = ['assignment','exam','subject_workload','commitment'].includes(kind)
  const showTitle = ['commitment','assignment','exam','career_goal'].includes(kind)
  const showDuration = kind === 'recurring_availability' || kind === 'assignment' || kind === 'career_preference' || kind === 'subject_workload' || kind === 'progress' && progress === 'partial'
  const scheduled = planning.sessions.filter(s => s.status === 'Scheduled' || s.status === 'In progress')

  const ready = planning.sessions.filter(s=>canCheckIn(s,today,now))
    .sort((a,b)=>b.date.localeCompare(a.date)||b.start-a.start)
  const empty = kind==='progress' && !ready.length ? 'No sessions to check in. Come back after your next session ends.'
    : kind==='move_session' && !scheduled.some(s=>s.status==='Scheduled') ? 'Add a session to your planner first.'
    : kind==='deadline' && !planning.tasks.length && !planning.events.some(e=>e.category==='Exam') ? 'Add a task or exam first.'
    : ''
  const needsAccount = uiPreview && ['commitment','replan','progress'].includes(kind)

  async function submit(data: FormData) {
    const field = (name: string) => String(data.get(name) ?? '').trim()
    const date = field('date')
    const duration = Number(field('duration'))
    const title = field('title')
    const recordId = field('record')
    const common = {id:crypto.randomUUID(), title, date, subjectId:field('subject'), description:''}
    switch (kind) {
      case 'commitment': {
        const start = minutes(field('start'))
        const end = data.get('midnight') ? 1440 : minutes(field('end'))
        if (!(end > start)) throw new Error('End time must be after start time.')
        await saveCommitment({title,startDate:date,endDate:field('endDate') || date,start,end,subjectId:field('subject')})
        break
      }
      case 'assignment': {
        const priority = field('priority')
        await saveRecord('tasks',{...common, category:'Assignment', status:'To do',
          time:field('dueTime'), effort:duration, priority:priority === 'High' || priority === 'Low' ? priority : 'Normal'})
        break
      }
      case 'exam':
        await saveRecord('events',{...common, category:'Exam', start:field('dueTime') ? minutes(field('dueTime')) : null})
        break
      case 'deadline': {
        const task = planning.tasks.find(t => t.id === recordId)
        const exam = planning.events.find(e => e.id === recordId && e.category === 'Exam')
        const time = field('dueTime')
        if (task) await saveRecord('tasks',{...task,date,time:time || task.time})
        else if (exam && time) {
          const start = minutes(time)
          const end = exam.end != null && exam.start != null
            ? start + exam.end - exam.start + (exam.endsNextDay ? 1440 : 0) : null
          if (end != null && end >= 2880) throw new Error('Choose an examination time that ends by the next day.')
          await saveRecord('events',{...exam,date,start,end:end == null ? null : end % 1440, endsNextDay:end != null && end >= 1440})
        } else if (exam) await saveRecord('events',{...exam,date})
        else throw new Error('Select a current task or exam.')
        break
      }
      case 'progress':
        if (!ready.some(item=>item.id===recordId)) throw new Error('Select a session that still needs confirmation.')
        await checkInSession(recordId,{outcome:progress,minutes:duration})
        break
      case 'career_goal':
        if (!profile?.career || profile.career.primary === 'Not decided yet') throw new Error('Choose a primary career area in Profile & Settings first.')
        await save('career',{...profile.career,role:title})
        break
      case 'career_preference':
        if (!profile?.availability) throw new Error('Save study availability in Profile & Settings first.')
        await save('availability',{...profile.availability,careerMinutes:duration})
        break
      case 'recurring_availability': {
        if (!profile?.availability) throw new Error('Save your study preferences in Profile & Settings first.')
        const weekday = weekdays.find(item=>item===field('weekday'))
        if (!weekday) throw new Error('Choose a day of the week.')
        await save('availability',{...profile.availability,days:{...profile.availability.days,[weekday]:duration}})
        break
      }
      case 'move_session': {
        const session=scheduled.find(item=>item.id===recordId && item.status==='Scheduled')
        if (!session) throw new Error('Choose an upcoming scheduled session.')
        const start=field('start') ? minutes(field('start')) : session.start
        const end=start+(session.plannedMinutes ?? session.end-session.start)
        if (end>1440) throw new Error('Choose a time that fits within that day.')
        await saveRecord('sessions',{...session,date,start,end,overrideWindow:false})
        break
      }
      case 'replan': {
        const eventIds=(planning.issues ?? []).filter(issue=>!issue.resolvedAt).slice(0,30).map(issue=>issue.id)
        if (!eventIds.length) throw new Error('No changes to review. Open Planner to add sessions.')
        await api('/workspace/ai','POST',{key:crypto.randomUUID(),kind:'REPLAN',eventIds})
        break
      }
      case 'subject_workload': {
        const subject = planning.subjects.find(s=>s.id===common.subjectId)
        if (!subject?.requirement) throw new Error('Choose a subject with existing study requirements.')
        await saveRecord('subjects',{...subject,requirement:{...subject.requirement,days:Number(field('days')),minutes:duration}})
        break
      }
    }
  }

  if (draft?.actionable === false) return <p role="status">{draft.clarification}</p>
  return <form className="form-grid change-form" onSubmit={async event => {
    event.preventDefault()
    if (empty || needsAccount || confirmed || busy) return
    const data = new FormData(event.currentTarget)
    setBusy(true); setMessage('')
    try { await submit(data); setConfirmed(true); setMessage(kind==='replan'?'Request sent.':'Change saved.'); onSaved?.() }
    catch(e) { setMessage(e instanceof Error && e.name === 'Error' ? e.message : errorMessage(e)) }
    finally { setBusy(false) }
  }}>
    {draft?.clarification && <p>{draft.clarification}</p>}
    {!!draft?.candidates?.length && <p>Possible matches · {draft.candidates.join(", ")}</p>}
    <label>What changed?<select value={kind} onChange={e=>{ setKind(e.target.value as Kind); setConfirmed(false); setMessage('') }}>
      {(Object.entries(kinds) as [Kind,string][]).map(([value,label])=><option key={value} value={value}>{label}</option>)}
    </select></label>
    {empty ? <p>{empty} <Link className="text-link" to={kind==='deadline'?'/tasks':'/planner'}>{kind==='deadline'?'Open tasks':'Open planner'}</Link></p> : <>
    {showTitle && <label>{kind === 'career_goal' ? 'Target role' : 'Title'}<input name="title" required maxLength={kind === 'career_goal' ? 100 : 150} defaultValue={draft?.title ?? ''} /></label>}
    {showDate && <label>{kind === 'commitment' ? 'First date' : 'Date'}<input name="date" type="date" required min={today} defaultValue={draft?.date ?? ''} /></label>}
    {kind === 'commitment' && <label>Last date (optional)<input name="endDate" type="date" min={today} defaultValue={draft?.endDate ?? ''} /></label>}
    {showSubject && <label>{kind === 'commitment' ? 'Only for this subject (optional)' : 'Subject'}<select name="subject" required={kind === 'subject_workload'} defaultValue={draft?.subjectId ?? ''}>
      <option value="">{kind === 'subject_workload' ? 'Choose a subject' : 'No linked subject'}</option>{planning.subjects.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}
    </select></label>}
    {kind === 'deadline' && <label>Task or exam<select name="record" required defaultValue={draft?.recordId ?? ''}><option value="">Choose a task or exam</option>
      {planning.tasks.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}
      {planning.events.filter(e=>e.category==='Exam').map(e=><option key={e.id} value={e.id}>{e.title}</option>)}
    </select></label>}
    {kind === 'recurring_availability' && <label>Available day<select name="weekday" required defaultValue={draft?.weekday ?? ''}><option value="">Choose a day</option>{weekdays.map(day=><option key={day} value={day}>{day.toLowerCase()}</option>)}</select></label>}
    {kind === 'move_session' && <><label>Session<select name="record" required defaultValue={draft?.recordId ?? ''}><option value="">Choose a session</option>{scheduled.filter(s=>s.status==='Scheduled').map(s=><option key={s.id} value={s.id}>{s.title} · {shortDate(s.date)} at {clock(s.start)}</option>)}</select></label><label>New start (optional)<input name="start" type="time" defaultValue={draft?.start == null ? undefined : clock(draft.start)} /></label></>}
    {kind === 'progress' && <>
      <label>Session<select name="record" required defaultValue={draft?.recordId ?? ''}><option value="">Choose a session</option>{ready.map(s=><option key={s.id} value={s.id}>{s.title} · {shortDate(s.date)} at {clock(s.start)}</option>)}</select></label>
      <label>How did it go?<select value={progress} onChange={e=>setProgress(e.target.value as Progress)}><option value="completed">Completed</option><option value="partial">Partially completed</option><option value="missed">Missed</option></select></label>
    </>}
    {kind === 'subject_workload' && <label>Required study days<input name="days" required type="number" min={1} max={90} defaultValue={draft?.requiredDays ?? ''} /></label>}
    {showDuration && <label>{kind === 'progress' ? 'Actual minutes' : kind === 'subject_workload' || kind === 'career_preference' ? 'Minutes per day' : 'Estimated minutes'}
      <input required name="duration" type="number" min={kind === 'subject_workload' || kind === 'recurring_availability' ? 15 : kind === 'progress' ? 1 : 0} max={kind === 'assignment' || kind === 'progress' ? 1440 : 720} defaultValue={draft?.duration ?? (kind === 'assignment' ? 0 : '')} />
    </label>}
    {(kind === 'assignment' || kind === 'deadline' || kind === 'exam') && <label>{kind === 'exam' ? 'Exam start time' : 'Deadline time'}<input name="dueTime" type="time" defaultValue={draft?.start == null ? undefined : clock(draft.start)} /></label>}
    {kind === 'assignment' && <label>Priority<select name="priority" defaultValue={draft?.priority ?? 'Normal'}>
      <option value="Normal">Normal</option><option value="High">High</option><option value="Low">Low</option>
    </select></label>}
    {kind === 'commitment' && <><label>Start<input name="start" type="time" required defaultValue={draft?.start == null ? undefined : clock(draft.start)} /></label>
      <label>End<input name="end" type="time" required defaultValue={draft?.end == null ? undefined : clock(draft.end % 1440)} /></label>
      <label><input type="checkbox" name="midnight" defaultChecked={draft?.end === 1440} /> Ends at midnight</label></>}
    {needsAccount && <p>Sign in to save this change.</p>}
    <button className="btn primary" disabled={busy || confirmed || needsAccount}>{busy?'Saving…':kind==='replan'?'Suggest new times':draft ? 'Confirm change' : 'Save change'}</button></>}
    {message && <p role="status">{message} {confirmed && <Link className="text-link" to="/replanning">Review plan</Link>}</p>}
  </form>
}

