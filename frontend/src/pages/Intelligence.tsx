import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowUpRight, CalendarClock, CircleCheck, ClipboardList, Clock3, History, ListRestart, MessagesSquare, Sparkles } from 'lucide-react'
import { Dialog } from '../components/ui'
import { PlanningAssistant } from '../components/PlanningAssistant'
import { ConstraintForm, type ConstraintDraft } from '../components/ConstraintForm'
import { clock, sessionConflicts, shortDate } from '../context/planning'
import { useWorkspace } from '../hooks/useWorkspace'
import { errorMessage } from '../services/api'
import { uiPreview } from '../context/mode'

export function AdvisorPage() {
  const { planning, profile } = useWorkspace()
  const [params] = useSearchParams()
  const change = params.has('change')
  const manual = params.has('manual')
  return <div className="conversation">
    <div className="advisor-emblem"><Sparkles size={32}/></div>
    <h1>{manual?'Update your schedule':change?'What changed?':<>Ask your <em>advisor</em></>}</h1>
    <nav className="advisor-links" aria-label="Advisor tools">
      <Link aria-current={!change && !manual?'page':undefined} to="/advisor">Ask a question</Link>
      <Link aria-current={change?'page':undefined} to="/advisor?change=1">Describe a change</Link>
      <Link aria-current={manual?'page':undefined} to="/advisor?manual=1">Fill in a form</Link>
    </nav>
    {manual ? <div className="sheet"><ConstraintForm/></div> :
      <PlanningAssistant key={change?'change':'ask'} kind={change?'INTERPRET':'ADVICE'}/>}
    {!manual && <details className="advisor-sources"><summary>What can the advisor see?</summary>
      <p>When enabled, Gemini or Groq receives your message and relevant details from your plan.</p>
      <div className="action-line">
        <Link to="/subjects">{planning.subjects.length} subjects</Link>
        <Link to="/tasks">{planning.tasks.filter(t=>!['Completed','Cancelled'].includes(t.status)).length} open tasks</Link>
        <Link to="/settings?section=availability">Study hours</Link>
        <Link to="/settings?section=career">{profile?.career?.role?.split(' | ')[0] || 'Career goal'}</Link>
      </div>
    </details>}
  </div>
}

const options = [
  {label:'I missed a session', icon:ListRestart, kind:'progress', outcome:'missed'},
  {label:'I’m busy', icon:Clock3, kind:'commitment'},
  {label:'A deadline moved', icon:ClipboardList, kind:'deadline'},
  {label:'Move a session', icon:CalendarClock, kind:'move_session'},
] as const

const changeNames:Record<string,string> = {
  MISSED_SESSION:'Missed session', PARTIAL_SESSION:'Partly finished', SESSION_CANCELLED:'Cancelled session',
  MILESTONE_COMPLETED:'Milestone finished', CAREER_CHANGED:'New career goal', SESSION_RESCHEDULED:'New time',
  NEW_ASSIGNMENT:'New assignment', URGENT_TASK:'Due soon', SUBJECT_REQUIREMENTS:'Study goal changed',
  COMMITMENT_ADDED:'Busy time', DEADLINE_CHANGED:'New due date', OVERDUE_TASK:'Overdue task',
}

export function ReplanningPage() {
  const { planning, profile, checkIssues, acknowledgeIssue, planningBusy, notify } = useWorkspace()
  const [draft, setDraft] = useState<ConstraintDraft>()
  const [history, showHistory] = useState(false)
  const [revision, refresh] = useState(0)
  const zone = profile?.settings.timezone ?? 'Asia/Kolkata'
  const conflicts = sessionConflicts(planning.sessions)
  const missed = planning.sessions.filter(s=>s.status==='Missed')
  const issues = planning.issues ?? []
  const open = issues.filter(issue=>!issue.resolvedAt)
  const list = history ? issues.filter(issue=>issue.resolvedAt) : open
  const issueTime=(v:unknown)=>typeof v==='string' && !Number.isNaN(Date.parse(v))?new Date(v).toLocaleString('en-IN',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):''
  const issueValue = (value: unknown) => typeof value === 'string' ? value
    : value && typeof value === 'object' && 'start' in value && 'end' in value ? [issueTime(value.start),issueTime(value.end)].filter(Boolean).join(' – ') : ''
  return <>
    <header className="work-heading"><div><h1>Adjust your <em>plan</em></h1><p>Tell us what changed. Review new times before you accept them.</p></div>
      <Link className="btn secondary" to="/advisor?change=1"><MessagesSquare size={17}/>Describe a change</Link></header>
    <div className="change-choices">{options.map(({label,icon:Icon,...fields})=>
      <button key={label} onClick={()=>setDraft(fields)}><Icon size={22}/><span>{label}</span><ArrowUpRight size={16}/></button>)}</div>
    <div className="review-grid">
      <section className="sheet change-inbox">
        <div className="section-line"><h2>{history?'Past changes':'What changed'} · {list.length}</h2>
          <button className="text-link" onClick={()=>showHistory(!history)}><History size={15}/>{history?'Back to new':'History'}</button></div>
        {!list.length && <div className="clear-inbox"><CircleCheck size={30}/>
          <strong>{history?'No past changes':'No new changes'}</strong>
          {!history && <p>Choose an option above to update your schedule.</p>}</div>}
        {list.map(issue=><article key={issue.id}>
          <small>{changeNames[issue.kind] || issue.kind.toLowerCase().replaceAll('_',' ')} · {issueTime(issue.createdAt)}</small>
          <strong>{issue.details.title}</strong>
          <p>{[issueValue(issue.details.before),issueValue(issue.details.after)].filter(Boolean).join(' → ')}</p>
          {!history && <button className="text-link" disabled={planningBusy} onClick={()=>void acknowledgeIssue(issue.id).catch(e=>notify(errorMessage(e)))}>Mark as handled</button>}
        </article>)}
        {!history && <button className="btn secondary" disabled={planningBusy || uiPreview} onClick={()=>void checkIssues().then(()=>notify('Deadlines checked')).catch(e=>notify(errorMessage(e)))}>Check for overdue tasks</button>}
        {!!conflicts.length && <div><h3>At the same time</h3>{conflicts.map(({first,second})=>
          <Link key={first.id+'-'+second.id} className="inbox-link" to={'/planner?date='+first.date+'&edit='+first.id}>
            {shortDate(first.date)} · {first.title} and {second.title}<ArrowUpRight size={16}/></Link>)}</div>}
        {!!missed.length && <details><summary>Missed sessions ({missed.length})</summary>{missed.map(s=>
          <Link className="inbox-link" key={s.id} to={'/planner?date='+s.date+'&edit='+s.id}>{s.title} · {shortDate(s.date)} at {clock(s.start)}<ArrowUpRight size={16}/></Link>)}</details>}
        <Link className="inbox-link" to="/settings?section=availability">Change my study hours<ArrowUpRight size={16}/></Link>
      </section>
      <section className="sheet review-plan">
        <h2><Sparkles size={18}/> Suggested changes</h2>
        <PlanningAssistant kind="REPLAN" events={open.map(issue=>issue.id)} revision={revision}/>
      </section>
    </div>
    {draft && <Dialog title="Update my plan" onClose={()=>setDraft(undefined)}>
      <ConstraintForm draft={draft} onSaved={()=>{setDraft(undefined); showHistory(false); refresh(v=>v+1);notify('Update saved')}}/>
    </Dialog>}
  </>
}
