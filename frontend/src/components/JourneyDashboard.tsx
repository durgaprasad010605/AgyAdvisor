import { useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { ConstraintForm } from './ConstraintForm'
import { AvailabilityEditor, CareerEditor, SkillsEditor } from '../features/profile/Sections'
import { effort, Feedback } from './Learning'
import { Dialog } from './ui'
import { useWorkspace } from '../hooks/useWorkspace'
import { api, errorMessage } from '../services/api'
import { clockInZone, type Subject } from '../context/planning'
import { PlanningAssistant } from './PlanningAssistant'
import { StudyRequirementFields, readStudyRequirement } from './StudyRequirementFields'

export function JourneyDashboard({ today, zone }: { today: string; zone: string }) {
  const { planning, checkInBatch } = useWorkspace()
  const [selected, setSelected] = useState<string[]>([])
  const [batchError, setBatchError] = useState('')
  const [batchBusy, setBatchBusy] = useState(false)
  const [postponed, setPostponed] = useState(false)
  const time = clockInZone(zone)
  const pending = planning.sessions.filter(s => s.category !== 'Break' && (!s.status || s.status === 'Scheduled' || s.status === 'In progress')
    && !s.complete && (s.date < today || s.date === today && s.end <= time))
  async function completeSelected() {
    const ids = pending.filter(session=>selected.includes(session.id)).map(session=>Number(session.id)).slice(0,50)
    if (!ids.length) return
    setBatchBusy(true); setBatchError('')
    try {
      await checkInBatch(ids)
      setSelected([])
    } catch(e) { setBatchError(errorMessage(e)) } finally { setBatchBusy(false) }
  }
  return <>
    {pending.length === 0 ? <p className="checkin-clear">Daily check-in &middot; All caught up</p> : <section id="daily-check-in" className="panel panel-body planning-assistant"><h2>Daily check-in</h2>
      {postponed ? <button className="btn secondary" onClick={() => setPostponed(false)}>Resume check-in</button> :
        <>{pending.map(s => <div className="checkin-row" key={s.id}><label title={"Select "+s.title}><input aria-label={"Select "+s.title+" for group completion"} type="checkbox" checked={selected.includes(s.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))} /></label><Feedback session={s} /></div>)}
          {batchError && <p role="alert">{batchError}</p>}
          <div className="page-actions"><button className="btn primary" disabled={batchBusy || !pending.some(s=>selected.includes(s.id))} onClick={completeSelected}>Mark selected completed</button>
          <button className="btn secondary" onClick={() => setPostponed(true)}>Check in later</button></div></>}
    </section>}
  </>
}

export function PlanningSetupPage() {
  const [revision,update]=useState(0)
  const [params,route]=useSearchParams()
  const [page,setPage]=useState(0)
  const step=params.has('result')?4:page
  function go(n:number){
    setPage(n===4?0:n)
    if(n===4||params.has('result')) route(n===4?{result:'1'}:{},{replace:true})
  }
  const [skills,manage]=useState(false)
  const [review,setReview]=useState<{name:string;minutes:number;deadline:string}[]>([])
  const steps=['Academic requirements','Career destination','Availability','Review']
  const { profile, planning, refreshPlanning } = useWorkspace()
  const [rows, setRows] = useState<{key:string;subject?:Subject}[]>(() => planning.subjects.length ? planning.subjects.map(s => ({key:s.id,subject:s})) : [{key:crypto.randomUUID(),subject:undefined}])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const capacity=Object.values(profile?.availability?.days||{}).reduce((a,b)=>a+(b||0),0)
  if(step===4) return <><header className="work-heading"><h1>Your personalized plan</h1>
    <button className="btn secondary" onClick={()=>{setRows(planning.subjects.length?planning.subjects.map(subject=>({key:subject.id,subject})):rows);go(0)}}>Edit setup</button></header>
    {error && <p role="alert">{error}</p>}
    <PlanningAssistant kind="JOURNEY" revision={revision}/></>
  return <>
    <header className="work-heading"><div><p>Step {step+1} of 4</p><h1>{steps[step]}</h1></div>
      <button className="text-link" onClick={()=>go(4)}>View latest plan</button></header>
    <ol className="setup-steps">{steps.map((label,i)=><li key={label} aria-current={step===i?'step':undefined} data-past={step>i}>{i+1} · {label}</li>)}</ol>
    <form className="content-stack planning-assistant" hidden={step!==0 && step!==3} onSubmit={async e => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const topics=(key:string)=>String(data.get(key+'topics')||'').split(/\n/).map(v=>v.trim()).filter(Boolean)
    if(rows.some(({key})=>topics(key).some(t=>t.length>160))){setError('Keep each topic under 161 characters.');return}
    setError('')
    const subjects = rows.map(({key,subject}) => ({
      subject:{...subject, title:String(data.get(key+'title')).trim(), priority:data.get(key+'priority'),
        units:[...(subject?.units||[]),...(topics(key).length?[{id:crypto.randomUUID(),title:'Study topics',topics:topics(key).map(title=>({id:crypto.randomUUID(),title,complete:false}))}]:[])], requirement:readStudyRequirement(data,key)},
      exam:data.get(key+'exam') || null,
    }))
    if(step===0){
      setReview(subjects.map(({subject:s})=>({name:s.title,minutes:(s.requirement!.days-s.requirement!.preparedDays)*s.requirement!.minutes,deadline:s.requirement!.target})))
      go(1)
      return
    }
    if(step!==3 || busy) return
    setBusy(true); setError('')
    try {
      const reply = await api<{warning?:string}>('/workspace/journey','POST',{key:crypto.randomUUID(),subjects})
      await refreshPlanning()
      if (reply.warning) setError(reply.warning)

      update(v=>v+1)
      go(4)
    } catch(e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }}>
    <div hidden={step!==0} className="content-stack">
    {rows.map(({key,subject}: {key:string;subject?:Subject}) => <fieldset className="tile content-stack" key={key}>
      <label>Subject name<input name={key+'title'} required defaultValue={subject?.title} maxLength={150} /></label>
      <label>Priority<select name={key+'priority'} defaultValue={subject?.priority ?? 'Normal'}><option>Low</option><option>Normal</option><option>High</option></select></label>
      <label>New examination date<input name={key+'exam'} type="date" /></label>
      <label>Optional syllabus topics, one per line<textarea name={key+'topics'} maxLength={1200}/></label>
      <StudyRequirementFields required prefix={key} value={subject?.requirement} />
      {rows.length > 1 && <button className="btn secondary" type="button" onClick={()=>setRows(rows.filter(row=>row.key!==key))}>Exclude from setup</button>}
    </fieldset>)}
    <div className="page-actions"><button className="btn secondary" type="button" onClick={()=>setRows([...rows,{key:crypto.randomUUID(),subject:undefined}])}>Add another subject</button>
      <button className="btn primary" type="submit">Continue</button></div>
    </div>
    {step===3 && <section className="tile content-stack">
      <h2>{profile?.career?.role||profile?.career?.goal||profile?.career?.primary}</h2>
      <div className="path-stats"><div><strong>{effort(review.reduce((n,r)=>n+r.minutes,0))}</strong><small>Academic workload</small></div><div><strong>{effort(capacity)}</strong><small>Weekly capacity</small></div></div>
      {review.map((r,i)=><div className="section-line" key={i}><strong>{r.name}</strong><small>{effort(r.minutes)} · Due {r.deadline}</small></div>)}
      <p>When enabled, Gemini or Groq processes selected planning information.</p>
      <div className="page-actions"><button type="button" className="btn secondary" onClick={()=>go(2)}>Back</button>
      <button className="btn primary" disabled={busy || !profile?.availability || !capacity}>{busy?'Saving…':'Generate my personalized plan'}</button></div>
    </section>}
    {error && <p role="alert">{error}</p>}
    </form>
    {step===1 && <section className="tile content-stack">
      <button className="text-link" onClick={()=>manage(true)}>Existing skills &amp; proficiency · {profile?.skills?.items.length||0}</button>
      <CareerEditor initial={profile?.career||null} back={()=>go(0)} next={()=>go(2)}/>
      {skills && <Dialog title="Skills & proficiency" onClose={()=>manage(false)}><SkillsEditor initial={profile?.skills||null} next={()=>manage(false)}/></Dialog>}
    </section>}
    {step===2 && <section className="tile content-stack">
      <details><summary>Add a fixed commitment</summary><ConstraintForm/></details>
      {planning.events.filter(e=>e.category==='Other').map(e=><p key={e.id}>{e.date} · {e.title}</p>)}
      <AvailabilityEditor initial={profile?.availability||null} back={()=>go(1)} next={()=>go(3)}/>
    </section>}
  </>
}
