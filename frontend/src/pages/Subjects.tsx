import { ledger } from '../context/coverage'
import { SyllabusImport } from '../components/SyllabusImport'
import { useState } from 'react'
import { StudyRequirementFields, readStudyRequirement } from '../components/StudyRequirementFields'
import { Link, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { BookOpen, Plus, Trash2 } from 'lucide-react'
import { Badge, Dialog, SearchField } from '../components/ui'
import { DraftForm, EventEditor } from '../components/planning-ui'
import { Field } from '../features/account/Fields'
import { useWorkspace } from '../hooks/useWorkspace'
import { priorities, shortDate, syllabus, todayKey, type Subject, type Unit } from '../context/planning'
import { errorMessage } from '../services/api'

export function SubjectsPage() {
  const { planning, saveRecord, removeRecord, planningBusy, profile, notify } = useWorkspace()
  const location = useLocation()
  const [selected, select] = useState(() => new URLSearchParams(location.search).get('subject') ?? '')
  const [editing, edit] = useState<'new' | 'edit' | ''>(location.state?.create ? 'new' : '')
  const [exam, setExam] = useState(false)
  const [query, setQuery] = useState('')
  const {academics}=ledger(planning)
  const active = planning.subjects.find(subject => subject.id === selected)
  const shown = planning.subjects.filter(subject => (subject.title + ' ' + subject.code).toLowerCase().includes(query.trim().toLowerCase()))
  const today = todayKey(profile?.settings.timezone ?? 'Asia/Kolkata')
  async function save(subject: Subject) {
    const saved = await saveRecord('subjects', subject)
    select(saved.id)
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
  return <>
    <header className="work-heading"><div><p>Academic management</p><h1>My Subjects</h1></div><SyllabusImport/><button className="btn primary" onClick={() => edit('new')}><Plus size={16} /> Add subject</button></header>
    <SearchField label="Search subjects" value={query} onChange={setQuery} placeholder="Find a subject"/>
    <div className="subject-cards">{shown.map(subject=>{
      const topics=academics.filter(t=>t.subject===subject.id)
      const r=subject.requirement
      const rows=planning.sessions.filter(s=>s.subjectId===subject.id && s.status!=='Cancelled').sort((a,b)=>a.date.localeCompare(b.date)||a.start-b.start)
      const next=rows.find(s=>s.date>=today && s.status==='Scheduled')
      const exam=planning.events.filter(e=>e.subjectId===subject.id && e.date>=today && e.category==='Exam').sort((a,b)=>a.date.localeCompare(b.date))[0]
      const credit=new Map<string,number>()
      for(const row of rows.filter(s=>s.complete && !s.taskId && !s.milestoneId)){
        const day=row.planningSource?.split(':makeup:')[1]?.split('#')[0]||row.date
        credit.set(day,(credit.get(day)||0)+(row.actualMinutes||0))
      }
      const done=[...credit.values()].reduce((sum,v)=>sum+Math.min(v,r?.minutes??v),0)
      const days=r?Math.min(r.days,r.preparedDays+[...credit.values()].filter(v=>v>=r.minutes).length):0
      return <button className="tile content-stack" key={subject.id} onClick={()=>select(subject.id)}>
        <span className="section-line"><BookOpen/><Badge>{subject.priority}</Badge></span><strong>{subject.title}</strong>
        {r?<><small>Due {shortDate(r.target)} · {days}/{r.days} days prepared</small>
          <progress className="progress-bar" value={Math.min(r.days*r.minutes,done+r.preparedDays*r.minutes)} max={r.days*r.minutes}/>
          <small>{Math.min(r.minutes*r.days,done+r.preparedDays*r.minutes)} min completed · {r.days*r.minutes} min required</small></>:<small>Set preparation requirements</small>}
        {!!topics.length && <small>{subject.units.length} units · {topics.filter(t=>t.confirmed).length}/{topics.length} topics confirmed · {topics.reduce((n,t)=>n+t.gap,0)} min unscheduled</small>}
        {next && <small>Next session · {shortDate(next.date)}</small>}
        {exam && <small>Exam in {(Date.parse(exam.date)-Date.parse(today))/86400000} days</small>}
      </button>
    })}</div>
    {!shown.length && planning.subjects.length>0 && <p>No matching subjects.</p>}
    {active && !editing && !exam && <Dialog title="Subject details" variant="right" onClose={()=>select('')}><div className="subject-document"><AnimatePresence>
      {active && progress ? <motion.article key={active.id} initial={{ opacity: 0, x: 7 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: .16 }}>
        <header className="document-header"><div><h2>{active.title}</h2><p className="muted">{[active.code, active.semester && 'Semester ' + active.semester].filter(Boolean).join(' · ')}</p><Badge tone={active.priority === 'High' ? 'warning' : undefined}>{active.priority} priority</Badge></div><button className="btn secondary" onClick={() => edit('edit')}>Edit subject</button></header>
        {(active.type || active.faculty || active.description) && <div className="document-section"><p>{[active.type, active.faculty].filter(Boolean).join(' · ')}</p>{active.description && <p className="muted">{active.description}</p>}</div>}
        {active.requirement && <p className="document-section">{active.requirement.days} study days × {active.requirement.minutes} minutes · Due {shortDate(active.requirement.target)}</p>}
        <fieldset disabled={planningBusy} className="document-section editor-fields"><div className="section-line"><h3>Syllabus</h3><small>{progress.total ? `${progress.done} / ${progress.total} topics complete` : 'No topics entered'}</small></div>
          {progress.total > 0 && <progress className="progress-bar" aria-label="Syllabus completion" value={progress.done} max={progress.total} />}
          {active.units.map(unit => <SyllabusUnit coverage={academics} key={unit.id} unit={unit} update={update => change(subject => ({ ...subject, units: subject.units.map(item => item.id === unit.id ? update(item) : item) }))} remove={() => { if (window.confirm('Remove this syllabus unit and its topics?')) change(subject => ({ ...subject, units: subject.units.filter(item => item.id !== unit.id) })) }} />)}
          <InlineAdd label="Unit title" action="Add unit" add={title => modify(subject => ({ ...subject, units: [...subject.units, { id: crypto.randomUUID(), title, topics: [] }] }))} />
        </fieldset>
        <div className="document-section"><div className="section-line"><h3>Examinations</h3><button className="btn secondary" onClick={() => setExam(true)}>Add examination</button></div>
          {exams.length ? <ul className="linked-list">{exams.map(item => <li key={item.id}><Link to={`/calendar?date=${item.date}&edit=${item.id}`}>{item.title}</Link><span>{shortDate(item.date)}</span></li>)}</ul> : <p className="muted">No examinations scheduled.</p>}
        </div>
        <div className="document-section"><div className="section-line"><h3>Related assignments</h3><Link className="btn secondary" to={`/tasks?new=1&subject=${active.id}`}>Add task</Link></div>
          {tasks.length ? <ul className="linked-list">{tasks.map(item => <li key={item.id}><Link to={`/tasks?edit=${item.id}`}>{item.title}</Link><span>{item.status}</span></li>)}</ul> : <p className="muted">No tasks linked.</p>}
        </div>
        <div className="document-section"><h3>Related study sessions</h3>{sessions.length ? <ul className="linked-list">{sessions.map(item => <li key={item.id}><Link to={`/planner?date=${item.date}&edit=${item.id}`}>{item.title}</Link><span>{shortDate(item.date)} · {item.status}</span></li>)}</ul> : <p className="muted">No study sessions linked.</p>}</div>
      </motion.article> : null}
      </AnimatePresence></div></Dialog>}
    {!planning.subjects.length && <div className="tile rest"><BookOpen/>Add your first subject to start planning.</div>}
    {editing && <DraftForm title={source ? 'Edit subject' : 'New subject'} onClose={() => edit('')} removeLabel="Archive subject" remove={source ? async () => { await removeRecord('subjects', source.id); edit(''); notify('Subject archived') } : undefined} submit={data => {
      const title = String(data.get('title')).trim()
      if (!title) return 'Enter a subject name.'
      return save({ id: source?.id ?? crypto.randomUUID(), units: source?.units ?? [], updatedAt: source?.updatedAt, title, code: String(data.get('code')).trim(), semester: String(data.get('semester')), priority: data.get('priority') as Subject['priority'],
        requirement: readStudyRequirement(data), type: String(data.get('type')), faculty: String(data.get('faculty')).trim(), description: String(data.get('description')).trim(), color: String(data.get('color')).trim() })
    }}><Field label="Subject name"><input name="title" defaultValue={source?.title} required maxLength={120} /></Field>
      <div className="form-grid"><Field label="Subject code"><input name="code" defaultValue={source?.code} maxLength={24} /></Field><Field label="Semester"><input type="number" name="semester" min={1} max={30} defaultValue={source?.semester} /></Field></div>
      <Field label="Priority"><select name="priority" defaultValue={source?.priority ?? 'Normal'}>{priorities.map(item => <option key={item}>{item}</option>)}</select></Field>
      <StudyRequirementFields key={source?.id} value={source?.requirement} />
      <Field label="Subject type"><select name="type" defaultValue={source?.type ?? 'Other'}>{['Theory', 'Practical', 'Laboratory', 'Elective', 'Other'].map(item => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Faculty"><input name="faculty" maxLength={120} defaultValue={source?.faculty} /></Field>
      <Field label="Description"><textarea name="description" maxLength={4000} defaultValue={source?.description} /></Field>
      <Field label="Subject color (optional)"><input name="color" maxLength={7} pattern="#[0-9a-fA-F]{6}" placeholder="#818cf8" defaultValue={source?.color} /></Field>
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

function SyllabusUnit({ unit, update, remove, coverage }: { coverage: ReturnType<typeof ledger>['academics']; unit: Unit; update: (change: (unit: Unit) => Unit) => void; remove: () => void }) {
  return <details className="syllabus-unit" open><summary>{unit.title} <small>{unit.topics.length} topics</small></summary>
    <ul>{unit.topics.map(topic => <li key={topic.id}><label className="check-label"><input type="checkbox" checked={topic.complete} onChange={event => {
      const complete = event.target.checked
      update(current => ({ ...current, topics: current.topics.map(item => item.id === topic.id ? { ...item, complete } : item) }))
    }} />{topic.title}<small> · {topic.complete?'Confirmed':coverage.find(t=>t.id===topic.id)?.state} · {topic.details?.minutes ?? 30} min {topic.details?.page && '· PDF p. '+topic.details.page}</small></label><button className="text-link" onClick={() => {
      const title = window.prompt('Topic title', topic.title)?.trim()
      if (title) update(current => ({ ...current, topics: current.topics.map(item => item.id === topic.id ? { ...item, title } : item) }))
    }}>Edit</button><button className="icon-btn" aria-label={'Delete topic ' + topic.title} onClick={() => { if (window.confirm('Remove this syllabus topic?')) update(current => ({ ...current, topics: current.topics.filter(item => item.id !== topic.id) })) }}><Trash2 size={15} /></button></li>)}</ul>
    <InlineAdd label="Topic title" action="Add topic" add={title => update(current => ({ ...current, topics: [...current.topics, { id: crypto.randomUUID(), title, complete: false }] }))} />
    <button className="text-link" onClick={remove}>Remove unit</button>
  </details>
}
