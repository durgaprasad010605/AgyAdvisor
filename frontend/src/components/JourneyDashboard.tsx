import { useLocation, useSearchParams } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { SyllabusImport } from './SyllabusImport'
import { ConstraintForm } from './ConstraintForm'
import { AvailabilityEditor, CareerEditor, SkillsEditor } from '../features/profile/Sections'
import { effort, Feedback } from './Learning'
import { Dialog } from './ui'
import { useWorkspace } from '../hooks/useWorkspace'
import { api, errorMessage } from '../services/api'
import { canCheckIn, clock, shortDate, type Subject } from '../context/planning'
import { PlanningAssistant } from './PlanningAssistant'
import { StudyRequirementFields, readStudyRequirement } from './StudyRequirementFields'

export function JourneyDashboard({ today, minute, now }: { today: string; minute: number; now:number }) {
  const { planning, checkInBatch } = useWorkspace()
  const [selected, setSelected] = useState<string[]>([])
  const [batchError, setBatchError] = useState('')
  const [batchBusy, setBatchBusy] = useState(false)
  const [postponed, setPostponed] = useState(false)
  const [batch, setBatch] = useState(false)
  const {hash}=useLocation()
  useEffect(()=>{
    if(hash==='#daily-check-in') document.getElementById('daily-check-in')?.scrollIntoView()
  },[hash])
  const due = planning.sessions.filter(s=>canCheckIn(s,today,minute))
  const pending = due.filter(s=>!s.feedback?.resumeAt || Date.parse(s.feedback.resumeAt)<=now)
  async function completeSelected() {
    const ids = pending.filter(session=>selected.includes(session.id)).map(session=>Number(session.id)).slice(0,50)
    if (!ids.length) return
    setBatchBusy(true); setBatchError('')
    try {
      await checkInBatch(ids)
      setSelected([])
    } catch(e) { setBatchError(errorMessage(e)) } finally { setBatchBusy(false) }
  }
  if(!due.length) return null
  return <>
    {pending.length === 0 ? <p className="checkin-clear">Daily check-in &middot; {due.length} snoozed</p> : <section id="daily-check-in" className="panel panel-body planning-assistant"><div className="section-line"><h2>Check in · {pending.length} left</h2>
        {pending.length>1 && <button className="text-link" onClick={()=>setBatch(!batch)}>{batch?'One at a time':'Select several'}</button>}</div>
      {postponed ? <button className="btn secondary" onClick={() => setPostponed(false)}>Resume check-in</button> :
        <>{!batch ? <Feedback key={pending[0].id} session={pending[0]}/> : pending.map((s,i) => <div key={s.id}>{pending[i-1]?.date!==s.date && <h3>{s.date===today?'Today':shortDate(s.date)}</h3>}<div className="checkin-row">{pending.length>1 && <label title={"Select "+s.title}><input aria-label={"Select "+s.title+" for group completion"} type="checkbox" disabled={!!s.blockedBy?.length} checked={selected.includes(s.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))} /></label>}
            {pending.length===1?<Feedback session={s}/>:<details><summary><time>{clock(s.start)}</time>{s.title}</summary><Feedback session={s}/></details>}
          </div></div>)}
          {batchError && <p role="alert">{batchError}</p>}
          <div className="page-actions">{batch && pending.length>1 && <button className="btn primary" disabled={batchBusy || !pending.some(s=>selected.includes(s.id))} onClick={completeSelected}>Mark selected as done</button>}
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
  const steps=['Subjects','Career goal','Study time','Review']
  useEffect(()=>{window.scrollTo({top:0,behavior:'instant'})},[step])
  const { profile, planning, refreshPlanning } = useWorkspace()
  const [draftEdited, setDraftEdited] = useState(false)
  const [rows, setRows] = useState<{key:string;subject?:Subject}[]>(() => planning.subjects.length ? planning.subjects.map(s => ({key:s.id,subject:s})) : [{key:crypto.randomUUID(),subject:undefined}])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const capacity=Object.values(profile?.availability?.days||{}).reduce((a,b)=>a+(b||0),0)
  if(step===4) return <><header className="work-heading"><h1>Review your plan</h1>
    <button className="btn secondary" onClick={()=>{setRows(planning.subjects.length?planning.subjects.map(subject=>({key:subject.id,subject})):rows);go(0)}}>Change details</button></header>
    {error && <p role="alert">{error}</p>}
    <PlanningAssistant kind="JOURNEY" revision={revision}/></>
  return <>
    <header className="work-heading"><h1>Make a <em>plan</em></h1>
      <button className="btn secondary" onClick={()=>go(4)}>Latest plan</button></header>
    <div className="setup-book">
      <ol>{steps.map((label,i)=><li key={label} aria-current={step===i?'step':undefined} data-past={step>i}>
        <span>{step>i?'✓':i+1}</span>{label}</li>)}</ol>
      <section className="sheet">
        <h2>{['What are you studying?','Choose your career path','When can you study?','Does this look right?'][step]}</h2>
    {step===0 && <SyllabusImport onImported={items=>{
      setRows(current=>{
        const keep = current.filter(row => row.subject || draftEdited || current.length>1 || !items.length)
        const merged = keep.map(row=>{
          const saved = items.find(item=>item.id===row.subject?.id)
          return saved ? {key:crypto.randomUUID(),subject:saved} : row
        })
        return [...merged,...items.filter(item=>!keep.some(row=>row.subject?.id===item.id)).map(subject=>({key:subject.id,subject}))]
      })
      setError('')
    }}/>}
    <form className="content-stack planning-assistant" onChange={()=>setDraftEdited(true)} hidden={step!==0 && step!==3} onSubmit={async e => {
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
    {rows.map(({key,subject},index) => <details className="subject-fold" key={key} open={!index || !subject}
      onInvalidCapture={e=>{e.currentTarget.open=true}}>
      <summary>{subject?.title || 'Subject '+(index+1)}</summary>
      <fieldset className="plan-subject content-stack">
      <div className="setup-fields"><label>Subject name<input name={key+'title'} required defaultValue={subject?.title} maxLength={150} /></label>
      <label>Priority<select name={key+'priority'} defaultValue={subject?.priority ?? 'Normal'}><option>Low</option><option>Normal</option><option>High</option></select></label>
      <label>Exam date (optional)<input name={key+'exam'} type="date" /></label></div>
      <details><summary>Add topics (optional)</summary><label>New topics<textarea name={key+'topics'} placeholder="Add one topic per line" maxLength={1200}/></label></details>
      <StudyRequirementFields required prefix={key} value={subject?.requirement} />
      {rows.length > 1 && <button className="btn secondary" type="button" onClick={()=>setRows(rows.filter(row=>row.key!==key))}>Leave out of this plan</button>}
    </fieldset></details>)}
    <div className="page-actions"><button className="btn secondary" type="button" onClick={()=>setRows([...rows,{key:crypto.randomUUID(),subject:undefined}])}>Add another subject</button>
      <button className="btn primary" type="submit">Continue</button></div>
    </div>
    {step===3 && <section className="tile content-stack">
      <h2>{profile?.career?.role?.split(' | ')[0] || profile?.career?.goal || profile?.career?.primary}</h2>
      {profile?.career?.role && <p>{[profile.career.primary,profile.career.role.split(' | ')[1]].filter(Boolean).join(' / ')}</p>}
      <div className="path-stats"><div><strong>{effort(review.reduce((n,r)=>n+r.minutes,0))}</strong><small>Study time needed</small></div><div><strong>{effort(capacity)}</strong><small>Available each week</small></div></div>
      {review.map((r,i)=><div className="section-line" key={i}><strong>{r.name}</strong><small>{effort(r.minutes)} · Due {r.deadline}</small></div>)}
      <p>When enabled, Gemini or Groq processes selected planning information.</p>
      <div className="page-actions"><button type="button" className="btn secondary" onClick={()=>go(2)}>Back</button>
      <button className="btn primary" disabled={busy || !profile?.availability || !capacity}>{busy?'Saving…':'Make my plan'}</button></div>
    </section>}
    {error && <p role="alert">{error}</p>}
    </form>
    {step===1 && <section className="tile content-stack">
      <button className="text-link" onClick={()=>manage(true)}>My current skills · {profile?.skills?.items.length||0}</button>
      <CareerEditor initial={profile?.career||null} back={()=>go(0)} next={()=>go(2)}/>
      {skills && <Dialog title="My skills" onClose={()=>manage(false)}><SkillsEditor initial={profile?.skills||null} next={()=>manage(false)}/></Dialog>}
    </section>}
    {step===2 && <section className="tile content-stack">
      <details><summary>Block busy time</summary><ConstraintForm/></details>
      {planning.events.filter(e=>e.category==='Other').map(e=><p key={e.id}>{e.date} · {e.title}</p>)}
      <AvailabilityEditor initial={profile?.availability||null} back={()=>go(1)} next={()=>go(3)}/>
    </section>}
      </section>
    </div>
  </>
}
