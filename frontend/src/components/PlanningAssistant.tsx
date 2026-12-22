import { ArrowUpRight, CloudOff, LoaderCircle } from "lucide-react"
import { Link, useLocation } from 'react-router-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../services/api'
import { useWorkspace } from '../hooks/useWorkspace'
import { clock, shortDate } from '../context/planning'
import { weekdays } from '../types/profile'
import { ConstraintForm, type ConstraintDraft } from './ConstraintForm'
import { uiPreview } from '../context/mode'

type Kind = 'ADVICE' | 'REPLAN' | 'CAREER_ROADMAP' | 'STUDY_PLAN' | 'JOURNEY' | 'INTERPRET'
type Finding = { explanation: string }
type Result = {
  beforeSessions?: Record<string,{title:string; date:string; start:number; end:number}>
  outcome: string
  interpretation?: ConstraintDraft
  interpretations?: ConstraintDraft[]
  suggestedRoles?: string[]
  impact?: { affectedSessions: string[]; remainingMinutes?: number; availableMinutes?: number; atRisk?: string[]; action?: string; retainedMilestones?: string[]; retiredMilestones?: string[]; transferableSkills?: string[]; additionalCareerMinutes?: number; target?: string }
  advisor?: { answer: string; nextActions: string[] }
  careerImpact?: { explanation: string; retainMilestoneIds: string[]; reviewMilestoneIds: string[] }
  clarifications: string[]
  warnings: string[]
  verification?: { valid: boolean; warnings: Finding[]; violations: Finding[] }
  unscheduled: { source: { kind: string; id: string }; remainingMinutes: number }[]
  analysis?: { skillGaps: string[]; subjectWorkloads?: { subjectId:string; title:string; requiredDays:number; minutesPerDay:number; totalMinutes:number; completedMinutes:number; completedDays?:number; scheduledMinutes?:number; remainingUnallocatedMinutes:number; target:string }[] }
  execution: { nodes: { node: string }[]; durationMs: number; llmCalls: number }
  proposal?: { explanation: string; changes: { operation: string; sourceSessionId?: string; explanation: string; session?: {
    id: string; date: string; taskId?: string; subjectId?: string; milestoneId?: string; title: string; startsAt: string; endsAt: string; plannedMinutes: number; category: string; objective: string
  } }[]; milestones: { id: string; title: string; skills: string[]; estimatedMinutes: number; earliestDate: string; latestDate: string; criteria: string[]; prerequisites: string[]; activities?: string[] }[] }
}
type Entry = { id: number; status: string; decision?: string; error?: string; input: { question?: string; rolling?: boolean }; result?: Result }
const labels: Record<Kind,string> = { ADVICE: 'Ask advisor', REPLAN: 'Suggest new times', CAREER_ROADMAP: 'Generate my career roadmap', STUDY_PLAN: 'Find study times', JOURNEY: 'Plan my week', INTERPRET: 'Show me the details' }

const progress:Record<string,string>={QUEUED:'Waiting to start',RUNNING:'Planning in progress',VERIFYING:'Checking your plan',WAITING_FOR_PROVIDER:'Waiting for the advisor',WAITING_FOR_CLARIFICATION:'Tell us a little more',CANCELLED:'Cancelled',SUPERSEDED:'Replaced by a newer plan',COMPLETED:'Completed'}
export function PlanningAssistant({ kind, day, events, rollingOnly, revision, careerView }: { careerView?:boolean; revision?:number; kind: Kind; day?: string; events?: string[]; rollingOnly?: boolean }) {
  const { refreshPlanning, planning, profile } = useWorkspace()
  const [loaded,markLoaded]=useState(false)
  const [entries, setEntries] = useState<Entry[]>([])
  const location=useLocation()
  const [question, setQuestion] = useState<string>(kind==='ADVICE'?location.state?.question||'':'')
  const [locked, setLocked] = useState<string[]>([])
  const [end, setEnd] = useState('')
  const [busy, setBusy] = useState(false)
  const [pollError, setPollError] = useState('')
  const [error, setError] = useState('')
  const retry = useRef<{ signature: string; key: string } | undefined>(undefined)
  const url = '/workspace/ai'
  const query=url+'?kind='+kind+'&limit='+(kind==='ADVICE'?5:1)
  const reload = useCallback(async () => setEntries(await api<Entry[]>(query)), [query])
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const asksQuestion = kind === 'ADVICE' || kind === 'INTERPRET'
  const visible = rollingOnly ? entries.filter(entry => entry.input?.rolling) : entries
  const running = visible.some(entry => ['RUNNING','QUEUED','VERIFYING','WAITING_FOR_PROVIDER'].includes(entry.status))
  useEffect(() => {
    if (uiPreview) return
    let active = true
    const read = () => api<Entry[]>(query).then(rows => { if (active) {setEntries(rows);markLoaded(true);setPollError('')} }).catch(e => { if (active) setPollError(errorMessage(e)) })
    void read()
    const timer = running || kind === 'REPLAN' || kind === 'JOURNEY' || rollingOnly ? window.setInterval(read, running ? 2000 : 10000) : undefined
    return () => { active = false; window.clearInterval(timer) }
  }, [kind, running, rollingOnly,revision,query])
  async function send() {
    setBusy(true); setError('')
    try {
      const payload = {kind, question: question.trim() || null, startDate: day, endDate: end || day, eventIds: events?.slice(0,30), lockedSessionIds: locked.length ? locked : undefined}
      const signature = JSON.stringify(payload)
      if (!retry.current || retry.current.signature !== signature) retry.current = { signature, key: crypto.randomUUID() }
      await api(url,'POST',{...payload,key:retry.current.key})
      await reload()
      if(asksQuestion) setQuestion('')
      retry.current = undefined
    } catch(e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  async function decide(id: number, approve: boolean) {
    setBusy(true); setError('')
    try {
      await api(url + '/' + id + '/' + (approve ? 'approve' : 'reject'),'POST')
      await reload()
      if (approve) await refreshPlanning()
    } catch(e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  async function shift(entry: number, sessionId: string, startsAt: string, minutes: number) {
    setBusy(true); setError('')
    try {
      await api(url + '/' + entry + '/session','PUT',{ sessionId, startsAt: new Date(Date.parse(startsAt) + minutes * 60000).toISOString() })
      await reload()
      retry.current = undefined
    } catch(e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  if (rollingOnly && !visible.length && !error) return null
  return <section className="panel panel-body planning-assistant" aria-label={rollingOnly ? 'Upcoming planning window' : labels[kind]}>
    {rollingOnly && <h2>Upcoming planning window</h2>}
    {uiPreview && asksQuestion && <p className="muted">Sign in to send a message to your advisor.</p>}
    {asksQuestion && <form className="advisor-question" onSubmit={event=>{
      event.preventDefault()
      if(!uiPreview && !busy && !running && question.trim()) void send()
    }}>
      <label className="sr-only" htmlFor="advisor-question">{kind==='ADVICE'?'What’s on your mind?':'What changed in your schedule?'}</label>
      <div>
        <textarea ref={inputRef} id="advisor-question" maxLength={3000} value={question} onChange={e=>setQuestion(e.target.value)}
          placeholder={kind==='ADVICE'?'Ask about your classes, priorities or study plan…':'I have a lab exam next Friday…'}
          onKeyDown={e=>{if(e.key==='Enter' && (e.ctrlKey||e.metaKey)) e.currentTarget.form?.requestSubmit()}}/>
        <button className="btn primary" disabled={uiPreview || busy || running || !question.trim()}>
          {running||busy?<LoaderCircle className="processing"/>:<ArrowUpRight size={16}/>}{labels[kind]}
        </button>
      </div>
      {kind==='ADVICE' && !entries.length && <div className="question-ideas">
        {['What is my schedule today?', 'What’s due soon?', 'What should I learn tomorrow?'].map(q=>
          <button key={q} type="button" onClick={()=>{setQuestion(q);inputRef.current?.focus()}}>{q}<ArrowUpRight size={15}/></button>)}
      </div>}
    </form>}
    {pollError && <p role="status">{pollError}</p>}
    {kind==='REPLAN' && !events?.length && !visible.length && !error &&
      <div className="review-empty"><div aria-hidden="true">{[0,1,2].map(i=><span key={i}><i/><i/><i/></span>)}</div>
        <h3>Keep the sessions that work for you</h3>
        <p>Once you report a change, you can choose which times to keep and compare the rest here.</p>
        <Link className="text-link" to="/planner">See my schedule</Link>
      </div>}
    {kind === 'REPLAN' && !!events?.length && visible[0]?.decision!=='PENDING' && !running && planning.sessions.some(s => s.status === 'Scheduled') && <details className="lock-list"><summary>Keep some times fixed {locked.length>0 && '('+locked.length+')'}</summary>{planning.sessions.filter(s => s.status === 'Scheduled').map(s => <label key={s.id}><input type="checkbox" checked={locked.includes(s.id)} onChange={e => setLocked(e.target.checked ? [...locked,s.id] : locked.filter(id => id !== s.id))} />{s.title} · {shortDate(s.date)} at {clock(s.start)}</label>)}</details>}
    {day && <label>From {shortDate(day)} until <input type="date" min={day} value={end || day} onChange={e => setEnd(e.target.value)} /></label>}
    {!asksQuestion && !rollingOnly && !running && visible[0]?.decision!=='PENDING' && (kind!=='REPLAN'||!!events?.length) && (kind!=='JOURNEY'||careerView && loaded && visible[0]?.decision!=='PENDING') && (visible[0]?.status!=='FAILED' || visible[0]?.error?.startsWith('Planning stopped')) && <button className="btn primary" disabled={uiPreview || busy || running || (kind === 'REPLAN' && !events?.length)} onClick={() => void send()}>{visible[0]?.status==='FAILED'?'Try again':careerView?'Make a weekly plan':entries.length && kind !== 'REPLAN' ? 'Try another plan' : labels[kind]}</button>}
    {kind==='JOURNEY' && !careerView && !entries.length && !error && <p role="status">{loaded?'No recent plan to review.':'Checking your latest plan…'}</p>}
    {error && <p role="alert">{error}</p>}
    {visible.filter((e,i)=>!i||!!e.result?.advisor && !e.decision).slice(0,kind==='ADVICE'?5:1).map((entry) => {
      const r = entry.result, p = r?.proposal
      const replaced = new Set(p?.changes.map(c => c.sourceSessionId))
      const days = new Map<string,number>()
      if (entry.decision === 'PENDING') for (const c of p?.changes || []) {
        if (c.session) days.set(c.session.date,(days.get(c.session.date) || 0) + c.session.plannedMinutes)
      }
      if(entry.error?.startsWith('Planning stopped')) return <p key={entry.id}>Planning cancelled.</p>
      if(entry.status==='FAILED'||entry.error) return <div key={entry.id} role="alert" className="planning-failure">
        <CloudOff/><h3>{asksQuestion?'Unable to get a response':'Couldn’t make a plan'}</h3><p>{entry.error||'Planning failed unexpectedly.'}</p>
        {!asksQuestion && <p>Your saved plan hasn’t changed.</p>}
        {!asksQuestion && !rollingOnly && <button className="btn primary" disabled={busy||running||uiPreview||(kind==='REPLAN'&&!events?.length)} onClick={()=>void send()}>Try again</button>}
        {asksQuestion && entry.input?.question && <button className="btn secondary" onClick={()=>setQuestion(entry.input.question||'')}>Restore question</button>}
      </div>
      if(progress[entry.status]) return <div role="status" key={entry.id}>{running && <LoaderCircle className="processing"/>} {progress[entry.status]}</div>
      if(entry.decision && entry.decision!=='PENDING') return <p key={entry.id}>{['APPROVED','APPLIED'].includes(entry.decision)?'Plan approved and saved.':entry.decision==='REJECTED'?'You kept your original plan.':'This plan is no longer active.'}</p>
      return <div key={entry.id} className="content-stack">
        {entry.input?.question && <p className="student-bubble">{entry.input.question}</p>}
        {r?.impact && <details><summary>How this affects your week</summary><div className="path-stats">
          <div><strong>{r.impact.affectedSessions.length}</strong><small>Affected sessions</small></div>
          <div><strong>{r.impact.remainingMinutes??'—'}</strong><small>Minutes remaining</small></div>
          <div><strong>{planning.sessions.filter(s=>s.complete).reduce((n,s)=>n+(s.actualMinutes||0),0)}</strong><small>Minutes studied</small></div>
          <div><strong>{r.impact.atRisk?.length??'—'}</strong><small>At risk</small></div>
        </div></details>}
        {r?.impact?.action === 'career_transition' && <dl><dt>Keep learning</dt><dd>{r.impact.retainedMilestones?.join(', ') || 'None'}</dd><dt>Steps to replace</dt><dd>{r.impact.retiredMilestones?.join(', ') || 'None'}</dd><dt>Transferable skills</dt><dd>{r.impact.transferableSkills?.join(', ') || 'None recorded'}</dd><dt>Extra study time</dt><dd>{r.impact.additionalCareerMinutes} min · Target {r.impact.target}</dd></dl>}
        {r?.analysis?.subjectWorkloads?.length ? <details><summary>Time by subject</summary><ul>{r.analysis.subjectWorkloads.map(w => <li key={w.subjectId}>{w.title} · {w.requiredDays} days × {w.minutesPerDay} min · {w.completedMinutes}/{w.totalMinutes} min completed ({w.completedDays ?? 0}/{w.requiredDays} days) · {w.scheduledMinutes ?? 0} min scheduled · {w.remainingUnallocatedMinutes} min still to plan by {w.target}</li>)}</ul></details> : null}
        {r?.interpretations?.length ? r.interpretations.map((draft,index)=><ConstraintForm key={index} draft={draft} />) : r?.interpretation && <ConstraintForm draft={r.interpretation} />}
        {!!r?.suggestedRoles?.length && <div><p>Other careers to explore</p><ul>{r.suggestedRoles.map(role=><li key={role}>{kind === 'JOURNEY' || kind === 'CAREER_ROADMAP' ? <Link className="text-link" to="/settings?section=career">{role}</Link> : role}</li>)}</ul></div>}

        {r?.advisor && <><div className="advisor-answer">{r.advisor.answer.split(/\n+/).map((line,i) => <p key={i}>{line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part,j) => part.startsWith('**') && part.endsWith('**') ? <strong key={j}>{part.slice(2,-2)}</strong> : part.startsWith('`') && part.endsWith('`') ? <code key={j}>{part.slice(1,-1)}</code> : part)}</p>)}</div><ul>{r.advisor.nextActions.map(a => <li key={a}>{a}</li>)}</ul></>}
        {r?.careerImpact && <p>{r.careerImpact.explanation}</p>}
        {r && !p && !r.advisor && r.outcome==='unchanged' && <strong>Your schedule still works</strong>}
        {r && !p && r.outcome==='infeasible' && <strong>Review your deadlines and available time</strong>}
        {r?.verification && !r.verification.valid && <p role="alert">These times don’t fit your schedule. Check the notes below.</p>}
        {p && <div className="section-line"><h3>{p.changes.length?p.changes.length+(p.changes.length===1?' session change':' session changes'):'Your learning plan'}</h3>
          <details><summary>Why this plan?</summary><p>{p.explanation}</p></details></div>}
        {p?.milestones.map(m => <details key={m.id}><summary>{m.title} · {m.estimatedMinutes} min</summary><p>{m.earliestDate} – {m.latestDate}</p><p>Skills · {m.skills.join(', ')}</p><ul>{m.activities?.map(activity => <li key={activity}>{activity}</li>)}</ul><p>{m.criteria.join(' · ')}</p>{!!m.prerequisites.length && <p>Requires {m.prerequisites.map(id => p.milestones.find(item => item.id === id)?.title || planning.milestones.find(item => item.id === id)?.title || id).join(', ')}</p>}</details>)}
        {!!p?.milestones.length && !!r?.analysis?.skillGaps.length && <p>Skills to learn · {r.analysis.skillGaps.join(', ')}</p>}
        {p?.changes.map((c,i) => { const old = c.sourceSessionId ? r?.beforeSessions?.[c.sourceSessionId] : undefined, s = c.session
          const time = (iso:string) => new Date(iso).toLocaleTimeString(undefined,{timeZone:profile?.settings.timezone,hour:'numeric',minute:'2-digit'})
          const task=planning.tasks.find(t=>t.id===s?.taskId)
          return <article className="time-change" key={i}>
            <div><small>{{ADD:"New session",MOVE:"New time",CANCEL:"Remove session"}[c.operation] ?? c.operation}</small>
              <strong>{s?.title || old?.title}</strong></div>
            <div className="change-times">
              {old && <del>{shortDate(old.date)} · {clock(old.start)} – {clock(old.end)}</del>}
              {s && <strong>{shortDate(s.date)} · {time(s.startsAt)} – {time(s.endsAt)}</strong>}
              {s && <small>{s.plannedMinutes} min · {s.category}</small>}
            </div>
            <details><summary>{s && entry.decision==='PENDING'?'Details & time options':'Why this change?'}</summary>
              <p>{c.explanation}</p>
              {task && <p>{task.title} · {task.date?'Due '+shortDate(task.date):'No due date'}</p>}
              {s && entry.decision === 'PENDING' && <div className="action-line">{[-15,15].map(minutes =>
                <button key={minutes} disabled={busy} className="btn secondary" onClick={() => shift(entry.id,s.id,s.startsAt,minutes)}>{minutes < 0 ? '15 min earlier' : '15 min later'}</button>)}</div>}
            </details>
          </article>
        })}
        {days.size>0 && <details><summary>Time left each day</summary>{[...days].map(([date,minutes]) => {
          const weekday = weekdays[(new Date(date + 'T12:00:00Z').getUTCDay()+6)%7]
          const limit = profile?.availability?.days[weekday]
          const current = planning.sessions.filter(s => s.date === date && !replaced.has(s.id) && s.category !== 'Break' && !['Cancelled','Missed'].includes(s.status || '')).reduce((sum,s) => sum+s.end-s.start,0)
          return limit === undefined ? null : <p key={date}>{date} · {Math.max(0,limit-current-minutes)} min available after these changes</p>
        })}</details>}
        {r && <>{[...r.clarifications,...r.warnings,...(r.verification?.warnings || []).map(w => w.explanation),...(r.verification?.violations || []).map(v => v.explanation)].map((w,i) => <p key={i}>{w}</p>)}
          {r.unscheduled.map((u,i) => <p key={i}>Still to plan · {planning.tasks.find(t=>t.id===u.source.id)?.title || planning.subjects.find(t=>t.id===u.source.id)?.title || u.source.kind} {u.remainingMinutes} min</p>)}
          </>}
        {entry.decision === 'PENDING' && <div className="page-actions proposal-actions"><button className="btn primary" disabled={busy || !r?.verification?.valid} onClick={() => decide(entry.id,true)}>{kind==='REPLAN'?'Use new times':'Save this plan'}</button>{kind==='REPLAN' && <Link className="text-link" to="/planning-setup">Edit study goals</Link>}<button className="btn secondary" disabled={busy} onClick={() => decide(entry.id,false)}>{kind==='REPLAN'?'Keep my schedule':'Discard plan'}</button></div>}
      </div>
    })}
  </section>
}
