import { linkedLesson, measure } from '../context/coverage'
import { PlanningAssistant } from '../components/PlanningAssistant'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Compass, ChevronDown, Check, LockKeyhole } from 'lucide-react'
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
  const active=milestones.find(m=>m.id===activeId) ?? (activeId==='closed'?undefined:current)
  const booked=sessions.filter(s=>s.status!=='Cancelled' && milestones.some(m=>m.id===s.milestoneId)).sort(chronological)
  const hours=(m:Milestone)=>m.status==='Completed'?m.effort:Math.min(m.effort,recorded(booked.filter(s=>s.milestoneId===m.id)))
  const total=milestones.reduce((n,m)=>n+m.effort,0)
  const done=milestones.reduce((n,m)=>n+hours(m),0)
  const lessons=milestones.flatMap(m=>m.lessons||[])
  const phases=new Set(lessons.map(x=>x.phase))
  const modules=new Set(lessons.map(x=>[x.phase,x.module].join('/')))
  const topics=new Set(lessons.map(x=>[x.phase,x.module,x.topic].join('/')))
  const next=booked.find(s=>s.status==='Scheduled')
  return <>
    <header className="work-heading"><h1>Career Journey</h1>
      <ChoiceTabs label="Career workspace" choices={['Roadmap','Skills']} value={view} onChange={v=>setParams(v==='Skills'?{view:'skills'}:{})}/></header>
    {view==='Skills'?<CareerSkills milestones={milestones}/>:<>
      <section className="tile destination content-stack">
        <div className="section-line"><div><small><Compass/> Your career destination</small><h2>{goal||'Choose your goal'}</h2>{career?.timeline && <small>Target · {career.timeline}</small>}</div>
        <Link className="text-link" to="/settings?section=career">Edit goal</Link></div>
        {milestones.length>0 && <>
          <div><div className="section-line"><small>Learning progress</small><strong>{total?Math.round(100*done/total)+'%':'No estimate'}</strong></div>
          <progress className="progress-bar" aria-label="Career progress" max={total||1} value={done}/></div>
          <div className="path-stats">{[...(lessons.length?[[phases.size,'Phases'],[modules.size,'Modules'],[topics.size,'Topics']]:[[milestones.length,'Milestones'],[new Set(milestones.flatMap(m=>m.skills)).size,'Skills']]),[booked.filter(s=>s.complete&&!s.partial).length,'Sessions done'],[effort(total-done),'Remaining']].map(([number,label])=><div key={label}><strong>{number}</strong><small>{label}</small></div>)}</div>
        </>}
      </section>
      <div className="workspace-split"><div className="content-stack">
        <div className="section-line"><h2>Your learning journey</h2><button className="text-link" onClick={()=>edit('new')}>Add milestone</button></div>
        {!milestones.length && <div className="tile rest"><Compass/><h3>No approved path yet</h3><Link className="btn primary" to="/planning-setup">Plan my journey</Link></div>}
        {!!lessons.length && <div className="content-stack">
          <input type="search" aria-label="Search roadmap" placeholder="Find a module, topic or skill" value={query} onChange={e=>search(e.target.value)}/>
          <small>{lessons.length} activities generated · {milestones.filter(m=>m.lessons?.length).length}/{milestones.length} phases with detail</small>
        </div>}
        <ol className="journey-path">{milestones.map((m,i)=>{
          if(term && ![m.title,...(m.lessons||[]).flatMap(l=>[l.module,l.title,...l.concepts])].join(' ').toLowerCase().includes(term)) return null
          const open=!!term || m.id===active?.id
          const complete=m.status==='Completed'
          const locked=!complete && (m.status==='Blocked'||m.prerequisites.some(id=>!allMilestones.some(x=>x.id===id && x.status==='Completed')))
          const linked=booked.filter(s=>s.milestoneId===m.id)
          return <li key={m.id} data-current={m===current} data-complete={complete}>
            <span>{complete?<Check/>:locked?<LockKeyhole/>:i+1}</span>
            <div className="tile"><button className="phase-toggle" aria-expanded={open} onClick={()=>setActive(open?'closed':m.id)}>
              <strong>{m.lessons?.[0]?.phase && m.lessons[0].phase!==m.title && <small>{m.lessons[0].phase}</small>}{m.title}</strong><small>{complete?'Completed':locked?'Prerequisite needed':m===current?'Currently learning':'Upcoming'} · {effort(m.effort)}</small><ChevronDown/></button>
              {open && <motion.div className="content-stack" initial={{opacity:0,y:-5}} animate={{opacity:1,y:0}} transition={{duration:.18}}>
                <progress className="progress-bar" aria-label={m.title} value={hours(m)} max={m.effort||1}/>
                {m.objective!==m.title && <p>{m.objective}</p>}
                {m.prerequisites.map(id=><small key={id}>Requires {allMilestones.find(x=>x.id===id)?.title||'prior learning'}</small>)}
                {m.concepts.length>0 && <div className="topic-chips">{m.concepts.map((c,j)=><span key={j}>{c}</span>)}</div>}
                {[...new Set(m.lessons?.map(x=>x.module))].map(module=><details open={!!term} key={module} className="lesson-group">
                  <summary>{module} <small>{m.lessons?.filter(l=>l.module===module).length} activities</small></summary>
                  {m.lessons?.filter(l=>l.module===module).map(l=>{
                    const sessions=linked.filter(s=>linkedLesson(s,l))
                    return <details key={l.activityId||l.title}><summary>{l.title} · {measure(sessions,l.minutes).state}</summary>
                      <LessonContent lesson={l}/>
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
                {m.criteria.length>0 && <div><h3>Completion criteria</h3>{m.criteria.map((c,j)=><p key={j}>{c}</p>)}</div>}
                <button className="text-link" onClick={()=>edit('edit')}>Edit milestone</button>
              </motion.div>}
            </div>
          </li>
        })}</ol>
        {historical.length>0 && <details className="tile"><summary>Past goals</summary>{historical.map(m=><p key={m.id}>{m.title}</p>)}</details>}
      </div>
      <aside className="content-stack"><div className="tile content-stack"><small>Current milestone</small><h3>{current?.title||'None in progress'}</h3>
        {next && <><small>Next session</small><LearningTimeline rows={[next]} compact/></>}
        {current?.project && <><small>Practical project</small><p>{current.project}</p></>}
        <Link className="text-link" to="/planning-setup">Academic &amp; career plan</Link></div>
        <PlanningAssistant kind="JOURNEY" careerView/>
      </aside></div>
    </>}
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
          setActive(saved.id)
          setParams({})
          edit(null)
          notify('Milestone saved')
        }}>
        <Field label="Milestone title"><input name="title" required maxLength={160} defaultValue={item?.title} /></Field>
        <Field label="Description"><textarea name="objective" maxLength={4000} defaultValue={item?.objective} /></Field>
        <Field label="Associated skills (comma-separated)"><input name="skills" maxLength={800} defaultValue={item?.skills.join(', ')} /></Field>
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
  return <div className="career-workbench">
    <section className="career-rail"><div className="work-toolbar"><h2>Current skills</h2><button className="btn primary" onClick={() => setEditing(true)}>Manage skills</button></div>
      {items.length ? <ul className="career-skills">{items.map(item => <li key={item.name}><button className="text-link" onClick={() => select(item.name)}>{item.name}</button><small>{item.category}</small>
        <div className="skill-level" aria-label={label(item.proficiency)}>{levels.map((level, index) => <span key={level} className={index <= levels.indexOf(item.proficiency) ? 'filled' : ''} />)}</div><Badge>{label(item.proficiency)}</Badge><span>{label(item.status)}</span></li>)}</ul> : <p className="inline-state">Record skills you already have or are developing.</p>}
    </section>
    <aside className="career-inspector"><h2>Required skills and gaps</h2>
      {required.length ? <ul>{required.map(name => <li key={name}>{name} <Badge tone={gaps.includes(name) ? 'warning' : 'success'}>{gaps.includes(name) ? 'Gap' : 'Recorded'}</Badge></li>)}</ul> : <p className="muted">Required skills will come from the roadmap.</p>}
      <h3>Personal targets</h3>{items.some(item => planning.skillTargets[item.name]) ? <ul className="skill-gaps">{items.filter(item => planning.skillTargets[item.name]).map(item => <li key={item.name}><strong>{item.name}</strong><p>{label(item.proficiency)} → {label(planning.skillTargets[item.name])}</p></li>)}</ul> : <p className="muted">Select a skill to set a target level.</p>}
    </aside>
    {editing && <Dialog title="Manage skills" onClose={() => setEditing(false)}><SkillsEditor initial={profile?.skills ?? null} next={() => setEditing(false)} /></Dialog>}
    {skill && <Dialog title={skill.name} variant="right" onClose={() => select('')}><div className="detail-stack"><Badge>{skill.category}</Badge><p>Current proficiency · {label(skill.proficiency)}</p><p>Learning status · {label(skill.status)}</p>
      <Field label="Target proficiency"><select disabled={planningBusy} aria-label="Target proficiency" value={Object.entries(planning.skillTargets).find(([name]) => name.toLowerCase() === skill.name.toLowerCase())?.[1] ?? ''} onChange={event => {
        const target = event.target.value
        void saveSkillTarget(skill.name, target).then(() => notify('Target proficiency saved'), error => notify(errorMessage(error)))
      }}><option value="">Unset</option>{levels.map(level => <option value={level} key={level}>{label(level)}</option>)}</select></Field>
      <h3>Associated milestones</h3><ul>{milestones.filter(item => item.skills.some(name => name.toLowerCase() === skill.name.toLowerCase())).map(item => <li key={item.id}>{item.title}</li>)}</ul>
    </div></Dialog>}
  </div>
}
