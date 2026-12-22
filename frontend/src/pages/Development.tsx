import { uiPreview } from '../context/mode'
import { linkedLesson, measure } from '../context/coverage'
import { PlanningAssistant } from '../components/PlanningAssistant'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Check, LockKeyhole } from 'lucide-react'
import { Badge, ChoiceTabs, Dialog } from '../components/ui'
import { Field } from '../features/account/Fields'
import { DraftForm } from '../components/planning-ui'
import { SkillsEditor, label } from '../features/profile/Sections'
import { useWorkspace } from '../hooks/useWorkspace'
import { errorMessage } from '../services/api'
import { LessonContent, LearningTimeline, effort, chronological, recorded } from '../components/Learning'
import { careerPath, currentMilestone, shortDate, clock, sessionTitle, type Milestone } from '../context/planning'
import { careerGoal, type Skill } from '../types/profile'

const levels: Skill['proficiency'][] = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED']

export function CareerPage() {
  const { profile, planning: { milestones: allMilestones, sessions }, saveRecord, removeRecord, notify } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'skills' ? 'Skills' : 'Roadmap'
  const [query,search]=useState('')
  const term=query.trim().toLowerCase()
  const [activeId, setActive] = useState(params.get('milestone') ?? '')
  const [editing, edit] = useState<'new' | 'edit' | null>(null)
  const career = profile?.career
  const goal = career?.role?.trim() || careerGoal(career)
  const milestones=careerPath(allMilestones,career?.primary,goal)
  const historical = allMilestones.filter(item => !milestones.includes(item) && item.status === 'Completed')
  const current=currentMilestone(milestones)
  const booked=sessions.filter(s=>s.status!=='Cancelled' && milestones.some(m=>m.id===s.milestoneId)).sort(chronological)
  const hours=(m:Milestone)=>m.status==='Completed'?m.effort:Math.min(m.effort,recorded(booked.filter(s=>s.milestoneId===m.id)))
  const total=milestones.reduce((n,m)=>n+m.effort,0)
  const done=milestones.reduce((n,m)=>n+hours(m),0)
  const lessons=milestones.flatMap(m=>m.lessons||[])
  const phases=new Set(lessons.map(x=>x.phase))
  const modules=new Set(lessons.map(x=>[x.phase,x.module].join('/')))
  const topics=new Set(lessons.map(x=>[x.phase,x.module,x.topic].join('/')))
  const next=booked.find(s=>s.status==='Scheduled')
  const visible=milestones.filter(m=>!term || [m.title,...m.skills,...(m.lessons||[]).flatMap(l=>[l.module,l.topic,l.title,...l.concepts])].join(' ').toLowerCase().includes(term))
  const active=visible.find(m=>m.id===activeId) ?? (current && visible.includes(current)?current:visible[0])
  const [planningOpen,setPlanningOpen]=useState(false)
  const m=active
  const linked=booked.filter(s=>s.milestoneId===m?.id)
  const percent=total?Math.round(100*done/total):0
  return <>
    <header className="work-heading"><div>
      <h1>{goal?.split(' | ')[0] || 'Career path'}</h1>
      {career?.role?.includes(' | ') && <p>{career.role.split(' | ')[1]}</p>}
      <p>{career?.timeline && 'Target '+career.timeline+' · '}<Link className="text-link" to="/settings?section=career">{goal?'Change goal':'Choose a goal'}</Link></p>
    </div>
    <div className="action-line">
      <ChoiceTabs label="Career workspace" choices={['Roadmap','Skills']} value={view} onChange={v=>setParams(v==='Skills'?{view:'skills'}:{})}/>
      {!uiPreview && <button className="btn primary" onClick={()=>setPlanningOpen(true)}>Plan practice</button>}
    </div></header>
    {view==='Skills'?<CareerSkills milestones={milestones}/>:<>
      {milestones.length>0 && <div className="road-summary">
        <strong>{percent}%</strong>
        <div><progress className="progress-bar" aria-label="Career progress" max={total||1} value={done}/>
          <small>{milestones.filter(x=>x.status==='Completed').length} of {milestones.length} milestones · {total?effort(total-done)+' left':'No time estimate'}</small></div>
        <details><summary>Path details</summary>
          <p>{phases.size} phases · {modules.size} modules · {topics.size} topics · {lessons.length} activities</p>
          <p>{booked.filter(s=>s.complete&&!s.partial).length} sessions finished</p>
        </details>
        {next && <Link className="text-link" to={'/planner?date='+next.date}>Next session · {shortDate(next.date)}</Link>}
      </div>}
      {!milestones.length ? <section className="tile first-step"><div className="study-art spiral" aria-hidden="true"/>
        <div className="first-copy"><h2>Your first <em>milestone</em></h2>
          <p>Start with one skill you want to learn.</p>
          <div className="action-line"><button className="btn secondary" onClick={()=>edit('new')}>Add milestone</button>
          {!uiPreview && <Link className="btn primary" to={goal?'/planning-setup':'/settings?section=career'}>{goal?'Make a plan':'Choose a goal'}</Link>}</div>
        </div></section>:
        <div className="road-reader">
          <nav aria-label="Career milestones">
            <input type="search" aria-label="Search roadmap" placeholder="Find a topic or skill" value={query} onChange={e=>search(e.target.value)}/>
            <div>{visible.map(item=>{
              const complete=item.status==='Completed'
              const locked=!complete && (item.status==='Blocked'||item.prerequisites.some(id=>!allMilestones.some(x=>x.id===id && x.status==='Completed')))
              return <button key={item.id} aria-pressed={item===m} onClick={()=>setActive(item.id)}>
                <span>{complete?<Check size={16}/>:locked?<LockKeyhole size={15}/>:milestones.indexOf(item)+1}</span>
                <span>{item.title}<small>{complete?'Done':locked?'Finish earlier steps first':item===current?'Learning now':'Up next'} · {effort(item.effort)}</small></span>
              </button>
            })}</div>
            <button className="text-link" onClick={()=>edit('new')}>+ Add milestone</button>
          </nav>
          {m?<motion.article key={m.id} className="sheet content-stack" initial={{opacity:.6,y:6}} animate={{opacity:1,y:0}}>
            <div className="section-line"><small className="section-label">{m.lessons?.[0]?.phase || 'Step '+(milestones.indexOf(m)+1)}</small>
              <button className="text-link" onClick={()=>edit('edit')}>Edit milestone</button></div>
            <h2>{m.title}</h2>
            {m.project && <p>Project · {m.project}</p>}
                <progress className="progress-bar" aria-label={m.title} value={hours(m)} max={m.effort||1}/>
                {m.objective!==m.title && <p>{m.objective}</p>}
                {m.prerequisites.map(id=><small key={id}>Learn first · {allMilestones.find(x=>x.id===id)?.title||'prior learning'}</small>)}
                {m.concepts.length>0 && <div className="topic-chips">{m.concepts.map((c,j)=><span key={j}>{c}</span>)}</div>}
                {[...new Set(m.lessons?.map(x=>x.module))].map(module=><details open={!!term || module===m.lessons?.[0]?.module} key={module} className="lesson-group">
                  <summary>{module} <small>{m.lessons?.filter(l=>l.module===module).length} activities</small></summary>
                  {m.lessons?.filter(l=>l.module===module).map(l=>{
                    const sessions=linked.filter(s=>linkedLesson(s,l))
                    const blockers=sessions.find(s=>s.status==='Scheduled' && s.blockedBy?.length)?.blockedBy
                    const names=(ids?:string[])=>m.lessons?.filter(x=>x.activityId && ids?.includes(x.activityId)).map(x=>x.title).join(', ')
                    const known=[...new Set(sessions.filter(s=>s.complete).flatMap(s=>s.feedback?.known ?? []))]
                    return <details key={l.activityId||l.title}><summary>{l.title} · {blockers?.length?'Waiting for '+blockers.join(', '):measure(sessions,l.minutes).state}</summary>
                      {!!l.requires?.length && <small>Learn first · {names(l.requires)}</small>}
                      {!!l.recommended?.length && <small>Recommended first · {names(l.recommended)}</small>}
                      {!!known.length && <small>Already learned · {known.join(', ')}</small>}
                      <LessonContent lesson={l} known={known}/>
                      {!!sessions.length && <LearningTimeline rows={sessions} compact/>}
                    </details>
                  })}
                </details>)}
                {!m.lessons?.length && !!m.practice.length && <ol className="practice-list">{m.practice.map((a,j)=>{
                  const related=linked.filter(s=>sessionTitle(s)===a)
                  const upcoming=related.find(s=>!s.complete && s.status==='Scheduled')
                  const minutes=recorded(related)
                  return <li key={j}><span/>{a}<small>{minutes>0 && effort(minutes)+' logged · '}{upcoming?shortDate(upcoming.date)+' · '+clock(upcoming.start):minutes?'No more sessions scheduled':'Not scheduled'}</small></li>
                })}</ol>}
                {!m.lessons?.length && !!linked.length && <details><summary>Study sessions · {linked.length}</summary><LearningTimeline rows={linked} compact/></details>}
                {m.criteria.length>0 && <div><h3>How to finish</h3>{m.criteria.map((c,j)=><p key={j}>{c}</p>)}</div>}

          </motion.article>:<div className="sheet">No matches. <button className="text-link" onClick={()=>search('')}>Show all milestones</button></div>}
        </div>}
      {historical.length>0 && <details className="sheet"><summary>Past goals</summary>{historical.map(m=><p key={m.id}>{m.title}</p>)}</details>}
    </>}
    {planningOpen && <Dialog title="Plan career practice" className="plan-dialog" onClose={()=>setPlanningOpen(false)}>
      <Link className="text-link" to="/planning-setup">Change your subjects, goal or study hours</Link>
      <PlanningAssistant kind="JOURNEY" careerView/>
    </Dialog>}
    {editing && (() => {
      const item = editing === 'edit' ? active : undefined
      return <DraftForm title={item ? 'Edit milestone' : 'New milestone'} onClose={() => edit(null)}
        remove={item ? async () => { await removeRecord('milestones', item.id); edit(null); notify('Milestone removed') } : undefined}
        submit={async data => {
          const title = String(data.get('title')).trim()
          if (!title) return 'Enter a milestone title.'
          const saved = await saveRecord('milestones', {
            concepts: [], practice: [], prerequisites: [], project: '', criteria: [], ...item,
            id: item?.id ?? crypto.randomUUID(), title, objective: String(data.get('objective')).trim(),
            skills: String(data.get('skills')).split(',').map(name => name.trim()).filter(Boolean),
            effort: Number(data.get('effort')), date: String(data.get('date')) || undefined, status: data.get('status') as Milestone['status'],
          })
          search('');setActive(saved.id)
          setParams({})
          edit(null)
          notify('Milestone saved')
        }}>
        <Field label="Milestone title"><input name="title" required maxLength={160} defaultValue={item?.title} /></Field>
        <Field label="Description"><textarea name="objective" maxLength={4000} defaultValue={item?.objective} /></Field>
        <Field label="Skills (separate with commas)"><input name="skills" maxLength={800} defaultValue={item?.skills.join(', ')} /></Field>
        <div className="form-grid">
          <Field label="Due date"><input name="date" type="date" defaultValue={item?.date} /></Field>
          <Field label="Estimated minutes"><input name="effort" type="number" min={0} max={100000} defaultValue={item?.effort ?? 0} /></Field>
          <Field label="Status"><select name="status" defaultValue={item?.status ?? 'Upcoming'}>{['Upcoming', 'Current', 'Blocked', 'Completed'].map(status => <option key={status}>{status}</option>)}</select></Field>
        </div>
      </DraftForm>
    })()}
  </>
}

function CareerSkills({ milestones }: { milestones: Milestone[] }) {
  const { profile, planning, saveSkillTarget, planningBusy, notify } = useWorkspace()
  const [editing, setEditing] = useState(false)
  const [selected, select] = useState('')
  const items = profile?.skills?.items ?? []
  const skill = items.find(item => item.name === selected)
  const required = [...new Set(milestones.flatMap(item => item.skills))]
  const known = new Set(items.map(item => item.name.toLowerCase()))
  const gaps = required.filter(name => !known.has(name.toLowerCase()))
  return <div className="skills-page">
    <section className="sheet"><div className="work-toolbar"><h2>Current skills</h2><button className="btn primary" onClick={() => setEditing(true)}>Manage skills</button></div>
      {items.length ? <ul className="skill-cards">{items.map(item => <li key={item.name}><button className="text-link" onClick={() => select(item.name)}>{item.name}</button><small>{item.category}</small>
        <div className="skill-level" aria-label={label(item.proficiency)}>{levels.map((level, index) => <span key={level} className={index <= levels.indexOf(item.proficiency) ? 'filled' : ''} />)}</div><Badge>{label(item.proficiency)}</Badge><span>{label(item.status)}</span></li>)}</ul> : <p className="inline-state">Add a skill to set a target level.</p>}
    </section>
    <aside className="sheet skills-targets"><h2>Skills for this goal</h2>
      {required.length ? <ul>{required.map(name => <li key={name}>{name} <Badge tone={gaps.includes(name) ? 'warning' : 'success'}>{gaps.includes(name) ? 'Gap' : 'Recorded'}</Badge></li>)}</ul> : <p className="muted">Your roadmap will show which skills to learn.</p>}
      <h3>Personal targets</h3>{items.some(item => planning.skillTargets[item.name]) ? <ul className="skill-gaps">{items.filter(item => planning.skillTargets[item.name]).map(item => <li key={item.name}><strong>{item.name}</strong><p>{label(item.proficiency)} → {label(planning.skillTargets[item.name])}</p></li>)}</ul> : <p className="muted">Choose a skill to set a goal.</p>}
    </aside>
    {editing && <Dialog title="Manage skills" onClose={() => setEditing(false)}><SkillsEditor initial={profile?.skills ?? null} next={() => setEditing(false)} /></Dialog>}
    {skill && <Dialog title={skill.name} variant="center" onClose={() => select('')}><div className="detail-stack"><Badge>{skill.category}</Badge><p>Current level · {label(skill.proficiency)}</p><p>Learning status · {label(skill.status)}</p>
      <Field label="Target level"><select disabled={planningBusy} aria-label="Target proficiency" value={Object.entries(planning.skillTargets).find(([name]) => name.toLowerCase() === skill.name.toLowerCase())?.[1] ?? ''} onChange={event => {
        const target = event.target.value
        void saveSkillTarget(skill.name, target).then(() => notify('Target proficiency saved'), error => notify(errorMessage(error)))
      }}><option value="">Unset</option>{levels.map(level => <option value={level} key={level}>{label(level)}</option>)}</select></Field>
      <h3>Milestones</h3><ul>{milestones.filter(item => item.skills.some(name => name.toLowerCase() === skill.name.toLowerCase())).map(item => <li key={item.id}>{item.title}</li>)}</ul>
    </div></Dialog>}
  </div>
}
