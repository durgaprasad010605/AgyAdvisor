import { useSearchParams } from 'react-router-dom'
import { ChoiceTabs } from '../components/ui'
import { PlanningAssistant } from '../components/PlanningAssistant'
import { ConstraintForm } from '../components/ConstraintForm'
import { Link } from 'react-router-dom'
import { ShieldCheck } from 'lucide-react'
import { Badge, PageHeader } from '../components/ui'
import { clock, sessionConflicts, shortDate } from '../context/planning'
import { useWorkspace } from '../hooks/useWorkspace'
import { errorMessage } from '../services/api'

export function AdvisorPage() {
  const { planning, profile } = useWorkspace()
  const [params,setParams]=useSearchParams()
  const mode=params.has('change')?'Report change':params.has('manual')?'Add details':'Ask advisor'
  return <><PageHeader title="AI Academic Advisor" description="Study questions and schedule changes" />
    <div className="advisor-studio"><section className="tile content-stack">
      <ChoiceTabs label="Conversation" choices={['Ask advisor','Report change','Add details']} value={mode} onChange={v=>setParams(v==='Report change'?{change:'1'}:v==='Add details'?{manual:'1'}:{})}/>
      {mode==='Add details'?<ConstraintForm/>:<PlanningAssistant key={mode} kind={mode==='Ask advisor'?'ADVICE':'INTERPRET'}/>}
      <small>When enabled, Gemini or Groq processes your message and selected planning information.</small>
    </section>
      <aside className="panel module-aside"><h2>Your planning context</h2><p>{profile?.academic?.degree} {profile?.academic?.branch}</p>
        <p>{planning.subjects.length} subjects · {planning.tasks.filter(t => !['Completed','Cancelled'].includes(t.status)).length} pending tasks</p>
        {profile?.career && <p>Career goal · {profile.career.goal || profile.career.primary}</p>}
        <Link className="text-link" to="/planner">Review study availability</Link></aside></div></>
}
export function ReplanningPage() {
  const { planning, profile, checkIssues, acknowledgeIssue, planningBusy, notify } = useWorkspace()
  const zone = profile?.settings.timezone ?? 'Asia/Kolkata'
  const conflicts = sessionConflicts(planning.sessions)
  const missed = planning.sessions.filter(item => item.status === 'Missed')
  const issues = planning.issues ?? []
  const open = issues.filter(issue => !issue.resolvedAt)
  const issueTime=(v:unknown)=>typeof v==='string' && !Number.isNaN(Date.parse(v))?new Date(v).toLocaleString('en-IN',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):''
  const issueValue = (value: unknown) => typeof value === 'string' ? value
    : value && typeof value === 'object' && 'start' in value && 'end' in value ? [issueTime(value.start),issueTime(value.end)].filter(Boolean).join(' – ') : ''
  return <><header className="work-heading"><div><p>Schedule review</p><h1>Adaptive Replanning</h1></div></header>
    <div className="replan-workbench">
      <aside className="replan-issues"><h2>Schedule signals</h2>
        <details open={!!conflicts.length}><summary>Overlapping sessions <Badge tone="warning">{conflicts.length}</Badge></summary>{conflicts.length ? <ul className="signal-list">{conflicts.map(({ first, second }) => <li key={first.id + second.id}><strong>{first.title} / {second.title}</strong><Link className="text-link" to={`/planner?date=${first.date}&edit=${first.id}`}>{shortDate(first.date)} · Review overlap</Link></li>)}</ul> : <p className="muted">No overlapping sessions.</p>}</details>
        <details open={!!missed.length}><summary>Missed sessions <Badge>{missed.length}</Badge></summary>{missed.length ? <ul className="signal-list">{missed.map(item => <li key={item.id}><Link className="text-link" to={`/planner?date=${item.date}&edit=${item.id}`}>{item.title}</Link><small>{shortDate(item.date)} · {clock(item.start)}</small></li>)}</ul> : <p className="muted">No sessions marked missed.</p>}</details>
        <details open><summary>Recorded changes <Badge>{open.length}</Badge></summary>
          <button className="btn secondary" disabled={planningBusy} onClick={() => { void checkIssues().catch(error => notify(errorMessage(error))) }}>Check overdue deadlines</button>
          {issues.length ? <ul className="signal-list">{issues.map(issue => <li key={issue.id}>
            <strong>{issue.details.title}</strong><small>{issue.kind.toLowerCase().replaceAll('_', ' ')} · {new Date(issue.createdAt).toLocaleString('en-IN', { timeZone: zone })}</small>
            {(issueValue(issue.details.before) || issueValue(issue.details.after)) && <small>{[issueValue(issue.details.before), issueValue(issue.details.after)].filter(Boolean).join(' → ')}</small>}
            {issue.resolvedAt ? <Badge>Acknowledged</Badge> : <button className="text-link" disabled={planningBusy} onClick={() => { void acknowledgeIssue(issue.id).catch(error => notify(errorMessage(error))) }}>Acknowledge</button>}
          </li>)}</ul> : <p className="muted">No planning changes recorded.</p>}
          <Link className="text-link" to="/settings?section=availability">Review study availability</Link></details>
      </aside>
      <div><PlanningAssistant kind="REPLAN" events={open.map(issue => issue.id)} />
        <div className="replan-footer"><ShieldCheck size={17} /> Only verified changes can be approved.</div></div>
    </div>
  </>
}
