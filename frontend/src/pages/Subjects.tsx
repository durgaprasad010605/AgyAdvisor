import { uiPreview } from '../context/mode'
import { ledger } from '../context/coverage'
import { SyllabusImport } from '../components/SyllabusImport'
import { useState } from 'react'
import { StudyRequirementFields, readStudyRequirement } from '../components/StudyRequirementFields'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { BookOpen, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { SearchField } from '../components/ui'
import { DraftForm, EventEditor } from '../components/planning-ui'
import { Field } from '../features/account/Fields'
import { useWorkspace } from '../hooks/useWorkspace'
import { priorities, shortDate, syllabus, todayKey, type Subject, type Unit } from '../context/planning'
import { errorMessage } from '../services/api'

export function SubjectsPage() {
  const { planning, saveRecord, removeRecord, planningBusy, profile, notify } = useWorkspace()
  const location = useLocation()
  const [params,setParams]=useSearchParams()
  const selected=params.get('subject')
  const tab=['Tasks','Exams','Sessions'].includes(params.get('tab')||'')?params.get('tab'):'Syllabus'
  const [editing, edit] = useState<'new' | 'edit' | ''>(location.state?.create ? 'new' : '')
  const [exam, setExam] = useState(false)
  const [query, setQuery] = useState('')
  const {academics}=ledger(planning)
  const active = planning.subjects.find(subject => subject.id === selected)
  const shown = planning.subjects.filter(subject => (subject.title + ' ' + subject.code).toLowerCase().includes(query.trim().toLowerCase()))
  const today = todayKey(profile?.settings.timezone ?? 'Asia/Kolkata')
  async function save(subject: Subject) {
    const saved = await saveRecord('subjects', subject)
    setQuery('')
    setParams(editing === 'new' ? {} : {subject:saved.id})
    edit('')
    notify('Subject saved')
  }
  async function modify(update: (subject: Subject) => Subject) {
    if (!active || planningBusy) return
    await saveRecord('subjects', update(active))
  }
  const change = (update: (subject: Subject) => Subject) => void modify(update).catch(error => notify(errorMessage(error)))
  const exams = planning.events.filter(item => item.subjectId === active?.id && item.category === 'Exam').sort((a, b) => a.date.localeCompare(b.date))
  const tasks = planning.tasks.filter(item => item.subjectId === active?.id)
  const sessions = planning.sessions.filter(item => item.subjectId === active?.id || (item.taskId && tasks.some(task => task.id === item.taskId)))
  const source = editing === 'edit' ? active : undefined
  const progress = active ? syllabus(active) : undefined
  function studyCredit(subject: Subject) {
    const r=subject.requirement
    if (!r) return {days:0,minutes:0}
    const credit=new Map<string,number>()
    for(const row of planning.sessions){
      if(row.subjectId!==subject.id || !row.complete || row.taskId || row.milestoneId || row.status==='Cancelled')continue
      const day=row.planningSource?.split(':makeup:')[1]?.split('#')[0]||row.date
      credit.set(day,(credit.get(day)||0)+(row.actualMinutes||0))
    }
    const days=[...credit.values()]
    return {
      days:Math.min(r.days,r.preparedDays+days.filter(v=>v>=r.minutes).length),
      minutes:Math.min(r.days*r.minutes,days.reduce((n,v)=>n+Math.min(v,r.minutes),r.preparedDays*r.minutes)),
    }
  }
  const goal = active?.requirement
  const studied = active && goal ? studyCredit(active).minutes : 0
  const unplanned = academics.filter(t=>t.subject===active?.id).reduce((n,t)=>n+t.gap,0)
  return <>
    {!active && <>
      <header className="work-heading"><h1>Subjects</h1><div className="page-actions">
        {!uiPreview && <SyllabusImport/>}<button className="btn primary" onClick={()=>edit('new')}><Plus size={16}/>Add subject</button>
      </div></header>
      {!!planning.subjects.length && <section className="sheet course-list">
        <div className="section-line"><h2>My courses · {planning.subjects.length}</h2>
          <SearchField label="Search subjects" value={query} onChange={setQuery} placeholder="Find a subject"/></div>
        {shown.map((subject,index)=>{
          const topics=academics.filter(t=>t.subject===subject.id)
          const r=subject.requirement
          const rows=planning.sessions.filter(s=>s.subjectId===subject.id && s.status!=='Cancelled').sort((a,b)=>a.date.localeCompare(b.date)||a.start-b.start)
          const next=rows.find(s=>s.date>=today && s.status==='Scheduled')
          const exam=planning.events.filter(e=>e.subjectId===subject.id && e.date>=today && e.category==='Exam').sort((a,b)=>a.date.localeCompare(b.date))[0]
          const {days}=studyCredit(subject)
          const count=topics.filter(t=>t.confirmed).length
          return <Link className="course-line" key={subject.id} to={'/subjects?subject='+subject.id}>
            <span className="book-spine" style={{backgroundColor:subject.color||['#344ace','#7557b9','#ad4931','#315987'][index%4]}}><BookOpen size={22}/></span>
            <span><strong>{subject.title}</strong><small>{[subject.code,subject.semester && 'Semester '+subject.semester,subject.units.length+(subject.units.length===1?' unit':' units'),subject.priority+' priority'].filter(Boolean).join(' · ')}</small></span>
            <span>{topics.length?<><small>{count} of {topics.length} topics done</small><progress className="progress-bar" max={topics.length} value={count} aria-label="Topics complete"/></>:<small>Add syllabus topics</small>}</span>
            <small>{exam?'Exam · '+shortDate(exam.date):next?'Next · '+shortDate(next.date):r?'Due '+shortDate(r.target):'No dates yet'}{r && <span>{days} of {r.days} study days</span>}</small>
            <ChevronRight size={17}/>
          </Link>
        })}
        {!shown.length && <p>No matching subjects.</p>}
      </section>}
      {!planning.subjects.length && <section className="tile first-step"><div className="study-art library" aria-hidden="true"/><div className="first-copy"><h2>Start your <em>syllabus.</em></h2>
        <p>{uiPreview?'Add a subject, then list the topics you want to study.':'Import a PDF or enter the first course yourself.'}</p>
        <button className="btn secondary" onClick={()=>edit('new')}>Enter a subject</button>
      </div></section>}
    </>}
    {active && progress && <>
      <header className="work-heading">
        <div><Link className="text-link" to="/subjects">← All subjects</Link><h1>{active.title}</h1>
          <p>{[active.code,active.semester && 'Semester '+active.semester,active.type,active.faculty,active.priority+' priority'].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="page-actions">
          <button className="btn secondary" onClick={()=>edit('edit')}>Edit subject</button>
          <button className="btn primary" onClick={()=>edit('new')}>Add subject</button>
        </div>
      </header>
      <div className="strip" aria-label="Subject sections" role="group">
        {['Syllabus','Tasks','Exams','Sessions'].map(name=>
          <button key={name} aria-pressed={tab===name} onClick={()=>setParams({subject:active.id,tab:name})}>{name}</button>)}
      </div>
      <section className="sheet course-page">
        {tab==='Syllabus' && <>
          {active.description && <p className="muted">{active.description}</p>}
          {goal && <div className="course-goal">
            <div className="section-line"><strong>{studied} of {goal.minutes*goal.days} min studied</strong>
              <small>{goal.days} days × {goal.minutes} min · Finish by {shortDate(goal.target)}</small></div>
            <progress className="progress-bar" max={goal.minutes*goal.days} value={studied} aria-label="Study goal"/>
          </div>}
          {unplanned>0 && <Link className="text-link" to={'/planner?subject='+active.id} state={{create:true}}>{unplanned} min still to plan · Add a session</Link>}
        <fieldset disabled={planningBusy} className="document-section editor-fields"><div className="section-line"><h3>Syllabus</h3><small>{progress.total ? `${progress.done} / ${progress.total} topics complete` : 'No topics entered'}</small></div>
          {progress.total > 0 && <progress className="progress-bar" aria-label="Syllabus completion" value={progress.done} max={progress.total} />}
          {active.units.map(unit => <SyllabusUnit inventory={active.units.flatMap(u=>u.topics)} coverage={academics} key={unit.id} unit={unit} update={update => change(subject => ({ ...subject, units: subject.units.map(item => item.id === unit.id ? update(item) : item) }))} remove={() => { if (window.confirm('Remove this syllabus unit and its topics?')) change(subject => ({ ...subject, units: subject.units.filter(item => item.id !== unit.id) })) }} />)}
          <InlineAdd label="Unit title" action="Add unit" add={title => modify(subject => ({ ...subject, units: [...subject.units, { id: crypto.randomUUID(), title, topics: [] }] }))} />
        </fieldset></>}
        {tab==='Exams' && <div className="document-section"><div className="section-line"><h3>Exams</h3><button className="btn secondary" onClick={() => setExam(true)}>Add exam</button></div>
          {exams.length ? <ul className="linked-list">{exams.map(item => <li key={item.id}><Link to={`/calendar?date=${item.date}&edit=${item.id}`}>{item.title}</Link><span>{shortDate(item.date)}</span></li>)}</ul> : <p className="muted">No exams yet.</p>}
        </div>}
        {tab==='Tasks' && <div className="document-section"><div className="section-line"><h3>Tasks</h3><Link className="btn secondary" to={`/tasks?new=1&subject=${active.id}`}>Add task</Link></div>
          {tasks.length ? <ul className="linked-list">{tasks.map(item => <li key={item.id}><Link to={`/tasks?edit=${item.id}`}>{item.title}</Link><span>{item.status}</span></li>)}</ul> : <p className="muted">No tasks yet.</p>}
        </div>}
        {tab==='Sessions' && <div className="document-section"><div className="section-line"><h3>Study sessions</h3><Link className="btn secondary" to={'/planner?subject='+active.id} state={{create:true}}>Add session</Link></div>{sessions.length ? <ul className="linked-list">{sessions.map(item => <li key={item.id}><Link to={`/planner?date=${item.date}&edit=${item.id}`}>{item.title}</Link><span>{shortDate(item.date)} · {item.status}</span></li>)}</ul> : <p className="muted">No sessions yet.</p>}</div>}
      </section>
    </>}
    {editing && <DraftForm title={source ? 'Edit subject' : 'New subject'} onClose={() => edit('')} removeLabel="Archive subject" remove={source ? async () => { await removeRecord('subjects', source.id); setParams({}); edit(''); notify('Subject archived') } : undefined} submit={data => {
      const title = String(data.get('title')).trim()
      if (!title) return 'Enter a subject name.'
      return save({ id: source?.id ?? crypto.randomUUID(), units: source?.units ?? [], updatedAt: source?.updatedAt, title, code: String(data.get('code')).trim(), semester: String(data.get('semester')), priority: data.get('priority') as Subject['priority'],
        requirement: readStudyRequirement(data), type: String(data.get('type')), faculty: String(data.get('faculty')).trim(), description: String(data.get('description')).trim(), color: String(data.get('color')).trim() })
    }}><Field label="Subject name"><input name="title" defaultValue={source?.title} required maxLength={120} /></Field>
      <details className="form-extras"><summary>Course details</summary><div className="form-grid"><Field label="Subject code"><input name="code" defaultValue={source?.code} maxLength={24} /></Field><Field label="Semester"><input type="number" name="semester" min={1} max={30} defaultValue={source ? source.semester : profile?.academic?.semester} /></Field></div></details>
      <Field label="Priority"><select name="priority" defaultValue={source?.priority ?? 'Normal'}>{priorities.map(item => <option key={item}>{item}</option>)}</select></Field>
      <details className="form-extras" open={!!source?.requirement}><summary>Study goal</summary><StudyRequirementFields key={source?.id} value={source?.requirement} /></details>
      <details className="form-extras"><summary>Teacher, notes &amp; color</summary>
      <Field label="Subject type"><select name="type" defaultValue={source?.type ?? 'Other'}>{['Theory', 'Practical', 'Laboratory', 'Elective', 'Other'].map(item => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Faculty"><input name="faculty" maxLength={120} defaultValue={source?.faculty} /></Field>
      <Field label="Description"><textarea name="description" maxLength={4000} defaultValue={source?.description} /></Field>
      <Field label="Subject color (optional)"><input name="color" maxLength={7} pattern="#[0-9a-fA-F]{6}" placeholder="#818cf8" defaultValue={source?.color} /></Field></details>
      {source && <p className="fine">Archiving keeps linked tasks, exams and study sessions in the workspace.</p>}
    </DraftForm>}
    {exam && active && <EventEditor initialCategory="Exam" date={today} initialSubject={active.id} subjects={planning.subjects} close={() => setExam(false)} save={async event => { await saveRecord('events', event); setExam(false); notify('Examination saved') }} />}
  </>
}

function InlineAdd({ label, action, add }: { label: string; action: string; add: (value: string) => Promise<void> | void }) {
  const [draft, setDraft] = useState('')
  const [failure, setFailure] = useState('')
  return <form className="inline-add" onSubmit={async event => { event.preventDefault(); if (!draft.trim()) return; setFailure(''); try { await add(draft.trim()); setDraft('') } catch (error) { setFailure(errorMessage(error)) } }}>
    <input aria-label={label} placeholder={label} maxLength={120} value={draft} onChange={event => setDraft(event.target.value)} />
    <button className="btn secondary" disabled={!draft.trim()}>{action}</button>
    {failure && <p role="alert">{failure}</p>}
  </form>
}

function SyllabusUnit({ unit, update, remove, coverage, inventory }: { inventory: Unit['topics']; coverage: ReturnType<typeof ledger>['academics']; unit: Unit; update: (change: (unit: Unit) => Unit) => void; remove: () => void }) {
  return <details className="syllabus-unit" open><summary>{unit.title} <small>{unit.topics.length} topics</small></summary>
    <ul>{unit.topics.map(topic => <li key={topic.id}><label className="check-label"><input type="checkbox" checked={topic.complete} onChange={event => {
      const complete = event.target.checked
      update(current => ({ ...current, topics: current.topics.map(item => item.id === topic.id ? { ...item, complete } : item) }))
    }} />{topic.title}<small> · {topic.complete?'Confirmed':coverage.find(t=>t.id===topic.id)?.state} · {topic.details?.minutes ?? 30} min {topic.details?.page && '· PDF p. '+topic.details.page}</small></label><button className="text-link" onClick={() => {
      const title = window.prompt('Topic title', topic.title)?.trim()
      if (title) update(current => ({ ...current, topics: current.topics.map(item => item.id === topic.id ? { ...item, title } : item) }))
    }}>Edit</button>
    <details><summary>Study details</summary>
      <form className="content-stack" onSubmit={ev=>{
        ev.preventDefault()
        const form=new FormData(ev.currentTarget)
        const details={fingerprint:'',practice:true,revision:false,...topic.details,minutes:Number(form.get('minutes')),
          subtopics:String(form.get('concepts')||'').split('\n').map(v=>v.trim()).filter(Boolean),
          requires:form.getAll('requires').map(String),recommended:form.getAll('recommended').map(String)}
        update(current=>({...current,topics:current.topics.map(t=>t.id===topic.id?{...t,details}:t)}))
      }}>
        <label>Study time (min)<input type="number" required min={5} max={720} name="minutes" defaultValue={topic.details?.minutes??30}/></label>
        <label>Subtopics, one per line<textarea name="concepts" defaultValue={topic.details?.subtopics?.join('\n')}/></label>
        {(['requires','recommended'] as const).map(kind=><fieldset key={kind}><legend>{kind==='requires'?'Required first':'Recommended'}</legend>
          {inventory.slice(0,inventory.indexOf(topic)).map(t=><label key={t.id}><input type="checkbox" name={kind} value={t.id} defaultChecked={topic.details?.[kind]?.includes(t.id)}/> {t.title}</label>)}
        </fieldset>)}
        <button className="btn secondary">Save details</button>
      </form>
    </details><button className="icon-btn" aria-label={'Delete topic ' + topic.title} onClick={() => { if (window.confirm('Remove this syllabus topic?')) update(current => ({ ...current, topics: current.topics.filter(item => item.id !== topic.id) })) }}><Trash2 size={15} /></button></li>)}</ul>
    <InlineAdd label="Topic title" action="Add topic" add={title => update(current => ({ ...current, topics: [...current.topics, { id: crypto.randomUUID(), title, complete: false }] }))} />
    <button className="text-link" onClick={remove}>Remove unit</button>
  </details>
}
