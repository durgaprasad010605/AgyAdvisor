import { useState, type FormEvent, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { Alert } from '../../components/ui'
import { Field } from '../account/Fields'
import { uiPreview } from '../../context/mode'
import { useWorkspace } from '../../hooks/useWorkspace'
import { errorMessage } from '../../services/api'
import { priorities, studyTime, weekdays, type Academic, type Availability, type Career, type Goals, type Priority, type Profile, type Sections, type Skill, type Skills, type Weekday } from '../../types/profile'

export const sectionTitles = { academic: 'College', career: 'Career', skills: 'Skills', availability: 'Study hours', goals: 'Goals' }
export const sectionDescriptions = {
  academic: 'Tell us where you study and what you’re working toward.',
  career: 'Choose a role or start with a field you want to explore.',
  skills: 'Add skills you already have and skills you’re learning.',
  availability: 'Choose your study days and how much time you have.',
  goals: 'Describe what you want to achieve and how you prefer to learn.',
}

const undecided = 'Not decided yet'
const careers = ['Software Development', 'Web Development', 'Mobile Application Development', 'Artificial Intelligence and Machine Learning', 'Data Science and Analytics', 'Cybersecurity', 'Cloud Computing and DevOps', 'Networking and IT Infrastructure', 'Core Engineering', 'Business and Management', 'Government and Competitive Examinations', 'Higher Education', 'Other', undecided]
const paths: Record<string,string[]> = {
  'Web Development': ['React Developer','Angular Developer','Vue Developer','Frontend Developer','Java Spring Boot Developer','Python Django Developer','Python FastAPI Developer','Node.js Backend Developer','ASP.NET Core Developer','PHP Laravel Developer','Go Backend Developer','Java Full Stack Developer','MERN Stack','MEAN Stack','MEVN Stack','Python Full Stack','Django Full Stack','FastAPI Full Stack','ASP.NET Full Stack','PHP Laravel Full Stack','Next.js Full Stack','Custom Full Stack'],
  'Software Development':['Java Developer','Python Developer','Backend Developer','Full Stack Developer','Database Developer','Database Administration','UI/UX Design','Game Development','Blockchain Development','Manual Testing','Automation Testing','API Testing','Software Development Engineer in Test'],
  'Artificial Intelligence and Machine Learning':['Machine Learning Engineer','AI Engineer','Generative AI Engineer','NLP Engineer','Computer Vision Engineer','Applied AI Developer','MLOps Engineer'],
  'Mobile Application Development':['Android Kotlin Developer','Android Java Developer','Flutter Developer','React Native Developer','iOS Swift Developer'],
  'Data Science and Analytics':['Data Analyst','Business Intelligence Analyst','Data Scientist','Data Engineer','Analytics Engineer'],
  'Cloud Computing and DevOps':['AWS Cloud Engineer','Azure Cloud Engineer','Google Cloud Engineer','Cloud Architect','DevOps Engineer','Site Reliability Engineer','Platform Engineer','Cloud DevOps Engineer'],
  Cybersecurity:['SOC Analyst','Security Engineer','Application Security Engineer','Ethical Penetration Testing','Digital Forensics Analyst'],
  'Core Engineering':['Embedded Systems','IoT Development'],
  'Business and Management':['Business Analyst'],
  'Networking and IT Infrastructure':['IT Support Engineer'],
}

const javaFullStack = 'Java Full Stack Developer'
const frontendTools = ['React','Angular','Vue']
const backendTools = ['Django','FastAPI','Spring Boot']
const databaseTools = ['MySQL','PostgreSQL','MongoDB']
const allRoles = Object.values(paths).flat()
const roleKey = (role: string) => role.trim().replace(/full-stack/i, 'full stack').toLowerCase()
function fieldFor(role: string) {
  return Object.keys(paths).find(field => paths[field].some(r => roleKey(r) === roleKey(role)))
}

function Technologies({role, stack, change}: {role:string; stack:string; change:(stack:string)=>void}) {
  const java = roleKey(role) === roleKey(javaFullStack)
  const full = /full[- ]stack/i.test(role)
  const fixed = /^ME[RAV]N Stack$/i.test(role)
  const groups = [
    {label:'Frontend', choices: full ? frontendTools : []},
    {label:'Backend', choices: /python full|custom full/i.test(role) ? (/custom/i.test(role) ? backendTools : backendTools.slice(0,2)) : []},
    {label:'Database', choices: full || /backend|django|fastapi|spring boot/i.test(role) ? databaseTools : []},
    {label:'Extra', choices: full ? ['TypeScript'] : []},
  ].filter(group => group.choices.length)
  const selected = stack.split(',').map(t => t.trim()).filter(Boolean)
  const has = (choices:string[], tool:string) => choices.some(t => t.toLowerCase() === tool.toLowerCase())
  const extras = selected.filter(t => !groups.some(g => has(g.choices,t)) && !(java && /^spring boot$/i.test(t)))
  const limit = 97 - role.length
  if (fixed) return <p className="fine">Includes MongoDB, Express, {({R:'React',A:'Angular',V:'Vue'}[role[2].toUpperCase()])} and Node.js.</p>
  if (limit < 1) return null
  return <section className="career-tools">
    <div><h3>Tools to learn <small>Optional</small></h3>
      {java && <p>Java and Spring Boot are included.</p>}
      {!!groups.length && <p>Pick one per row or leave it to the planner.</p>}
    </div>
    {groups.map(({label,choices}) => <div className="tool-row" role="group" aria-label={label} key={label}>
      <strong>{label}</strong><div className="choice-grid">{choices.map(t => {
        const active = has(selected,t)
        const next = [...selected.filter(x => !has(choices,x)), ...(active ? [] : [t])].join(', ')
        return <button type="button" className="chip" key={t} disabled={next.length>limit}
          aria-pressed={active} onClick={()=>change(next)}>{active && <span aria-hidden="true">&#10003; </span>}{t}</button>
      })}</div>
    </div>)}
    <details className="custom-interest" open={!!extras.length || !groups.length}>
      <summary>Customize tools</summary>
      <Field label="Tools, separated by commas"><input maxLength={limit} value={stack} placeholder="e.g. Git, Docker"
        onChange={e=>change(e.target.value)} /></Field>
    </details>
  </section>
}

const degrees = ['B.Tech', 'B.E.', 'B.Sc.', 'B.S. (4 years)', 'B.A.', 'B.Com.', 'BBA', 'BCA', 'LL.B.', 'B.Des.', 'MBBS', 'MBA', 'MCA', 'M.Tech', 'M.Sc.', 'M.A.', 'Diploma']
const departments = ['Computer Science', 'Electrical Engineering', 'Mechanical Engineering', 'Civil Engineering', 'Mathematics', 'Physics', 'Life Sciences', 'Commerce', 'Business Administration', 'Economics', 'Humanities', 'Design', 'Law', 'Medicine']
const skillOptions = ['Java', 'Python', 'JavaScript', 'TypeScript', 'C++', 'SQL', 'React', 'Spring Boot', 'Git', 'Linux', 'Data structures', 'Machine learning', 'Docker', 'AWS', 'Networking', 'UI design', 'Writing', 'Public speaking', 'Teamwork', 'Research', 'Project management']

export function label(value: string) {
  return value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ')
}

function Editor<K extends keyof Sections>({ section, value, next, back, exit, children, validation }: Navigation & {
  section: K; value: Sections[K]; children: ReactNode; validation?: string
}) {
  const { save, notify } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (validation) return
    setBusy(true)
    setFailure('')
    try {
      await save(section, value)
      const submitter = (event.nativeEvent as SubmitEvent).submitter
      if (exit && submitter?.getAttribute('value') === 'exit') await exit()
      else if (next) next()
      else if (!uiPreview) notify('Changes saved')
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setBusy(false) }
  }

  return <form className="form-stack" onSubmit={submit}>
    <Alert message={validation || failure} />
    <fieldset className="editor-fields" disabled={busy}>{children}</fieldset>
    <div className="form-actions">
      {back && <button className="btn secondary" type="button" onClick={back} disabled={busy}>Back</button>}
      <button className="btn primary" disabled={busy || !!validation}>{busy ? 'Saving…' : uiPreview ? 'Apply for preview' : next ? 'Save and continue' : 'Save changes'}</button>
      {exit && <button className="btn secondary" value="exit" disabled={busy || !!validation}>Save and exit</button>}
    </div>
  </form>
}

type Navigation = { next?: () => void; back?: () => void; exit?: () => Promise<void> }

export function AcademicEditor({ initial, ...navigation }: Navigation & { initial: Academic | null }) {
  const [data, set] = useState({ university: initial?.university ?? '', college: initial?.college ?? '', degree: initial?.degree ?? '', branch: initial?.branch ?? '', year: initial?.year.toString() ?? '', semester: initial?.semester.toString() ?? '', graduationYear: initial?.graduationYear?.toString() ?? '', regulation: initial?.regulation ?? '' })
  return <Editor section="academic" value={{ ...data, year: Number(data.year), semester: Number(data.semester), graduationYear: data.graduationYear ? Number(data.graduationYear) : null }} {...navigation}>
    <div className="form-grid">
      {([['university', 'University', 160], ['college', 'College or institution', 160], ['degree', 'Degree or programme', 100], ['branch', 'Department or branch', 100], ['regulation', 'Academic regulation (optional)', 100]] as const).map(([key, title, limit]) => <Field key={key} label={title}><input required={key !== 'regulation'} list={key === 'degree' || key === 'branch' ? 'academic-' + key : undefined} maxLength={limit} value={data[key]} onChange={e => set({ ...data, [key]: e.target.value })} /></Field>)}
      {([['year', 'Year of study', 1, 8], ['semester', 'Current semester', 1, 16], ['graduationYear', 'Graduation year (optional)', 2000, 2100]] as const).map(([key, title, min, max]) => <Field key={key} label={title}><input required={key !== 'graduationYear'} type="number" min={min} max={max} value={data[key]} onChange={e => set({ ...data, [key]: e.target.value })} /></Field>)}
    </div>
    <datalist id="academic-degree">{degrees.map(degree => <option key={degree} value={degree} />)}</datalist>
    <datalist id="academic-branch">{departments.map(department => <option key={department} value={department} />)}</datalist>
  </Editor>
}

export function CareerEditor({ initial, ...navigation }: Navigation & { initial: Career | null }) {
  const [data, set] = useState<Career>(initial ?? { interests: [], primary: '' })
  const [custom, setCustom] = useState('')
  const [role,stack=''] = (data.role ?? '').split(' | ')
  const options = Array.from(new Set([...careers, ...data.interests]))
  const field = fieldFor(role)
  const exploring = data.primary === undecided
  const suggestions = role ? allRoles.filter(r=>roleKey(r).includes(roleKey(role))) :
    data.primary === 'Web Development' ? [javaFullStack, ...paths[data.primary].filter(r=>r!==javaFullStack)] :
    paths[data.primary] || [javaFullStack,'Data Analyst','Machine Learning Engineer','Frontend Developer']
  function focus(primary:string, nextRole = data.role) {
    if (primary === undecided) {
      set({...data, interests:[undecided], primary, role:'', goal:''})
      return
    }
    const interests = data.interests.filter(i=>i!==undecided)
    if (primary && !interests.includes(primary)) interests.push(primary)
    set({...data, primary, interests, role:nextRole})
  }
  function chooseRole(next:string) {
    const primary = fieldFor(next) || (exploring ? '' : data.primary)
    const unchanged = roleKey(next) === roleKey(role)
    focus(primary, unchanged && stack ? next.trim()+' | '+stack : next)
  }
  function toggle(interest:string) {
    if (!data.primary || exploring) return focus(interest)
    const interests = data.interests.includes(interest)
      ? data.interests.filter(i=>i!==interest) : [...data.interests,interest]
    set({...data, interests})
  }
  const tools = new Set(stack.toLowerCase().split(',').map(t=>t.trim()))
  if (roleKey(role)===roleKey(javaFullStack)) tools.add('spring boot')
  const conflicts = [frontendTools,backendTools,databaseTools].find(group=>
    group.filter(tool=>tools.has(tool.toLowerCase())).length>1)
  return <Editor section="career" value={data} {...navigation}
    validation={role.includes('|') ? 'Enter the role here and add tools below.' :
      data.interests.length>15 ? 'Keep up to 15 interests. Remove one under Other interests.' :
      conflicts ? 'Choose only one of these tools: '+conflicts.join(', ')+'.' : undefined}>
    <div className="career-target">
      <Field label="Which role are you aiming for?"><input type="search" list="career-roles" autoComplete="off" placeholder="Search roles or type your own" maxLength={100}
        value={role} onChange={e=>chooseRole(e.target.value)}/></Field>
      <datalist id="career-roles">{allRoles.map(r=><option key={r} value={r}/>)}</datalist>
      {!field && <div className="choice-grid">{suggestions.slice(0,5).map(r=>
        <button className="chip" type="button" key={r} onClick={()=>chooseRole(r)}>{r}</button>)}</div>}
      {field && data.primary ? <div className="career-field">
        <span>Career field <strong>{data.primary}</strong></span>
        <button className="text-link" type="button" onClick={()=>chooseRole('')}>Change role</button>
      </div> : <>
        <Field label={role ? 'Career field' : 'Or start with a field'}><select required value={data.primary} onChange={e=>focus(e.target.value)}>
          <option value="" disabled>Choose a field</option>{options.map(item=><option key={item}>{item}</option>)}
        </select></Field>
        {exploring && <p className="fine">You can plan your subjects now and choose a career later.</p>}
      </>}
    </div>
    {role.trim() && !exploring && <Technologies role={role} stack={stack} change={s=>set({...data,role:s ? role+' | '+s : role})}/>}
    {!exploring && <div className="form-grid">
      <Field label="Current stage (optional)"><select value={data.preparation ?? ''} onChange={e => set({ ...data, preparation: e.target.value })}><option value="">Choose a stage</option>{['Exploring options', 'Getting started', 'Building skills', 'Preparing applications', 'Applying or interviewing'].map(option => <option key={option}>{option}</option>)}</select></Field>
      <Field label="Target date (optional)"><input type={data.timeline && !/^\d{4}-\d{2}-\d{2}$/.test(data.timeline)?'text':'date'} maxLength={100} value={data.timeline ?? ''} onChange={e => set({ ...data, timeline: e.target.value })} /></Field>
    </div>}
    <details className="custom-interest">
      <summary>Other interests and goals (optional)</summary>
      <p className="fine">Only your chosen role or field guides this roadmap.</p>
      <div className="choice-grid">{options.filter(o=>o!==undecided && o!==data.primary).map(o=>
        <button key={o} type="button" className="chip" aria-pressed={data.interests.includes(o)}
          disabled={data.interests.length>=15 && !data.interests.includes(o)} onClick={()=>toggle(o)}>{o}</button>)}</div>
      <div className="inline-fields"><Field label="Custom interest"><input value={custom} maxLength={100} onChange={e=>setCustom(e.target.value)}/></Field>
        <button type="button" className="btn secondary" disabled={!custom.trim() || options.some(item=>item.toLowerCase()===custom.trim().toLowerCase()) || data.interests.length>=15} onClick={()=>{toggle(custom.trim());setCustom('')}}><Plus size={17}/> Add interest</button>
      </div>
      {!exploring && <Field label="Personal goal"><input maxLength={300} value={data.goal ?? ''} onChange={e=>set({...data,goal:e.target.value})}/></Field>}
    </details>
  </Editor>
}

export function SkillsEditor({ initial, ...navigation }: Navigation & { initial: Skills | null }) {
  const [data, set] = useState<Skills>(initial ?? { items: [], languages: '', experience: '', improvements: '' })
  const [name, setName] = useState('')
  const [proficiency, setProficiency] = useState<Skill['proficiency'] | ''>('')
  function change(index: number, update: Partial<Skill>) {
    set({ ...data, items: data.items.map((item, position) => position === index ? { ...item, ...update } : item) })
  }
  return <Editor section="skills" value={data} {...navigation}>
    <label className="check-label"><input type="checkbox" checked={!!data.startingFromScratch} disabled={data.items.length > 0} onChange={e => set({ ...data, startingFromScratch: e.target.checked })} />I’m starting from scratch</label>
    {!data.startingFromScratch && <div className="inline-fields skill-add"><Field label="Search or add a skill"><input list="skill-options" maxLength={80} value={name} onChange={e => setName(e.target.value)} /><datalist id="skill-options">{skillOptions.map(option => <option key={option} value={option} />)}</datalist></Field>
      <Field label="Your level"><select value={proficiency} onChange={e => setProficiency(e.target.value as typeof proficiency)}><option value="">Choose a level</option>{(['BEGINNER', 'INTERMEDIATE', 'ADVANCED'] as const).map(value => <option key={value} value={value}>{label(value)}</option>)}</select></Field>
      <button type="button" className="btn secondary" disabled={!proficiency || !name.trim() || data.items.length >= 40 || data.items.some(item => item.name.toLowerCase() === name.trim().toLowerCase())} onClick={() => { if (!proficiency) return; set({ ...data, items: [...data.items, { name: name.trim(), category: 'General', proficiency, status: 'EXISTING' }] }); setName(''); setProficiency('') }}><Plus size={17} /> Add skill</button></div>}
    {data.items.map((item, index) => <div className="skill-editor-row" key={item.name}>
      <strong>{item.name}</strong>
      <Field label="Category"><input required maxLength={60} value={item.category} onChange={e => change(index, { category: e.target.value })} /></Field>
      <Field label="Level"><select value={item.proficiency} onChange={e => change(index, { proficiency: e.target.value as Skill['proficiency'] })}>{['BEGINNER', 'INTERMEDIATE', 'ADVANCED'].map(value => <option key={value} value={value}>{label(value)}</option>)}</select></Field>
      <Field label="Status"><select value={item.status} onChange={e => change(index, { status: e.target.value as Skill['status'] })}>{['EXISTING', 'LEARNING', 'COMPLETED'].map(value => <option key={value} value={value}>{label(value)}</option>)}</select></Field>
      <button type="button" className="icon-btn" aria-label={'Remove ' + item.name} onClick={() => set({ ...data, items: data.items.filter((_, position) => index !== position) })}><X size={19} /></button>
    </div>)}
    <div className="form-grid">
      <Field label="Programming languages known"><input maxLength={300} value={data.languages} onChange={e => set({ ...data, languages: e.target.value })} /></Field>
      <Field label="Experience level"><select required={!uiPreview && !data.startingFromScratch} value={data.experience} onChange={e => set({ ...data, experience: e.target.value })}><option value="">Select your experience</option>{['Just getting started', 'Coursework', 'Personal projects', 'Internship', 'Professional experience'].map(value => <option key={value}>{value}</option>)}</select></Field>
    </div>
    <Field label="Areas to improve"><textarea maxLength={600} value={data.improvements} onChange={e => set({ ...data, improvements: e.target.value })} /></Field>
  </Editor>
}

export function AvailabilityEditor({ initial, ...navigation }: Navigation & { initial: Availability | null }) {
  const [data, set] = useState<Availability>(initial ?? { days: {}, preferredTime: 'FLEXIBLE', sessionMinutes: 30, academicShare: 50 })
  const total = Object.values(data.days).reduce((sum, minutes) => sum + minutes, 0)
  function preset(days: readonly Weekday[], minutes: number) {
    set({ ...data, days: { ...data.days, ...Object.fromEntries(days.map(day => [day, Math.max(minutes, data.sessionMinutes)])) } })
  }
  function updateWindow(day: Weekday, index: number, boundary: 'start' | 'end', time: string) {
    const [hour, minute] = time.split(':').map(Number)
    const minutes = !time ? -1 : boundary === 'end' && hour === 0 && minute === 0 ? 1440 : hour * 60 + minute
    set({ ...data, windows: { ...data.windows, [day]: data.windows?.[day]?.map((range, position) => position === index ? { ...range, [boundary]: minutes } : range) } })
  }
  return <Editor section="availability" value={data} {...navigation}>
    <p className="fine">Choose a preset or pick individual days. Set a limit in minutes for each day.</p>
    <div className="chip-list" aria-label="Availability presets"><button className="chip" type="button" onClick={() => preset(weekdays.slice(0, 5), 60)}>Weekdays · 60 min</button><button className="chip" type="button" onClick={() => preset(weekdays.slice(5), 120)}>Weekend · 120 min</button></div>
    <div className="day-picks">
      {weekdays.map(day=><button key={day} type="button" aria-pressed={day in data.days}
        onClick={()=>{
          const days={...data.days}, windows={...data.windows}
          if(day in days){delete days[day];delete windows[day]}
          else days[day]=Math.max(data.sessionMinutes,60)
          set({...data,days,windows})
        }}>
        {label(day.slice(0,3))}<small>{day in data.days?data.days[day]+'m':'Off'}</small>
      </button>)}
    </div>
    <h3>Study window</h3>
    <p className="fine">Set a time range for selected days, then adjust individual days below. Daily minutes are a limit. A 45-minute task only needs 45 minutes.</p>
    <button type="button" className="btn secondary" disabled={!total} onClick={() => {
      const days = {...data.days}, windows = {...data.windows}
      for (const day of weekdays) {
        if (!(day in days)) continue
        days[day] = Math.min(days[day] ?? 0, 180)
        windows[day] = [{start: 1080, end: 1260}]
      }
      set({...data, days, windows, preferredTime: 'EVENING'})
    }}>Set all selected days to 6 PM - 9 PM</button>
    <p className="fine">This replaces their time slots and caps each day at 180 minutes. Save to apply.</p>
    <h3>{Math.floor(total/60)}h {total%60}m a week</h3>
    <div className="weekday-list">{weekdays.filter(day=>day in data.days).map(day=><div key={day} className="weekday">
        <strong>{label(day)}</strong>
        <input aria-label={label(day) + ' available minutes'} placeholder="Minutes" type="number" required min={Math.max(15, data.sessionMinutes)} max={720} value={data.days[day] || ''} onChange={e => set({ ...data, days: { ...data.days, [day]: e.target.valueAsNumber || 0 } })} />
        <div className="day-windows">
          {data.windows?.[day]?.map((range, index) => <div className="time-window" key={index}>
            <Field label={`Window ${index + 1} start`}><input type="time" required value={range.start < 0 ? '' : studyTime(range.start)} onChange={e => updateWindow(day, index, 'start', e.target.value)} /></Field>
            <Field label={`Window ${index + 1} end`}><input type="time" required value={range.end < 0 ? '' : studyTime(range.end % 1440)} onChange={e => updateWindow(day, index, 'end', e.target.value)} /></Field>
            <button type="button" className="icon-btn" aria-label={`Remove ${label(day)} window ${index + 1}`} onClick={() => set({ ...data, windows: { ...data.windows, [day]: data.windows?.[day]?.filter((_, position) => position !== index) } })}><X size={17} /></button>
          </div>)}
          <button type="button" className="btn secondary" disabled={(data.windows?.[day]?.length ?? 0) >= 6} onClick={() => set({ ...data, windows: { ...data.windows, [day]: [...(data.windows?.[day] ?? []), { start: 1080, end: 1260 }] } })}><Plus size={16} /> Add time slot</button>
        </div>
    </div>)}</div>
    <h3>Session preferences</h3><div className="form-grid">
      <Field label="Best time to study"><select value={data.preferredTime} onChange={e => set({ ...data, preferredTime: e.target.value as Availability['preferredTime'] })}>{['FLEXIBLE', 'MORNING', 'AFTERNOON', 'EVENING'].map(option => <option key={option} value={option}>{label(option)}</option>)}</select></Field>
      <Field label="Session length (min)"><input required type="number" min={15} max={180} value={data.sessionMinutes || ''} onChange={e => set({ ...data, sessionMinutes: e.target.valueAsNumber || 0 })} /></Field>
      <Field label="Career practice per day (min)"><input type="number" min={0} max={720} value={data.careerMinutes ?? ''} onChange={e => set({ ...data, careerMinutes: e.target.value === '' ? null : e.target.valueAsNumber })} /></Field>
      <Field label="Break length (min)"><input type="number" min={0} max={Math.min(60, data.sessionMinutes - 1)} value={data.breakMinutes ?? ''} onChange={e => set({ ...data, breakMinutes: e.target.value === '' ? null : e.target.valueAsNumber })} /></Field>
    </div>
    <Field label={`Academic study ${data.academicShare}% · Career preparation ${100 - data.academicShare}%`}><input type="range" min={0} max={100} step={5} value={data.academicShare} onChange={e => set({ ...data, academicShare: e.target.valueAsNumber })} /></Field>
  </Editor>
}

export function GoalsEditor({ initial, ...navigation }: Navigation & { initial: Goals | null }) {
  const [data, set] = useState<Goals>(initial ?? { shortTerm: '', longTerm: '', timeline: '', learning: '', requirements: '' })
  return <Editor section="goals" value={data} {...navigation}>
    <h3>What matters most?</h3><div className="choice-grid" role="group" aria-label="Planning priorities">{(Object.keys(priorities) as Priority[]).map(priority => {
      const selected = data.priorities ?? []
      return <button className="chip" type="button" key={priority} aria-pressed={selected.includes(priority)} onClick={() => set({ ...data, priorities: selected.includes(priority) ? selected.filter(item => item !== priority) : [...selected, priority] })}>{priorities[priority]}</button>
    })}</div>
    <Field label="Planning focus"><select value={data.focus ?? ''} onChange={e => set({ ...data, focus: e.target.value ? e.target.value as Goals['focus'] : null })}><option value="">No preference</option><option value="ACADEMIC">Academic preparation</option><option value="CAREER">Career preparation</option><option value="BALANCED">Balanced</option></select></Field>
    <div className="form-grid">
      <Field label="Short-term goals"><textarea maxLength={600} value={data.shortTerm ?? ''} onChange={e => set({ ...data, shortTerm: e.target.value })} /></Field>
      <Field label="Long-term goals"><textarea maxLength={600} value={data.longTerm ?? ''} onChange={e => set({ ...data, longTerm: e.target.value })} /></Field>
      <Field label="Goal timeline"><input maxLength={100} value={data.timeline ?? ''} onChange={e => set({ ...data, timeline: e.target.value })} /></Field>
      <Field label="Study preferences"><input maxLength={300} value={data.learning ?? ''} onChange={e => set({ ...data, learning: e.target.value })} /></Field>
    </div>
    <Field label="Anything else to plan for?"><textarea maxLength={600} value={data.requirements ?? ''} onChange={e => set({ ...data, requirements: e.target.value })} /></Field>
  </Editor>
}

export function ReviewSections({ profile, onEdit }: { profile: Profile; onEdit?: (index: number) => void }) {
  const { academic, career, skills, availability, goals } = profile
  const summaries = [
    academic && [academic.university, academic.college, `${academic.degree} · ${academic.branch}`, `Year ${academic.year} · Semester ${academic.semester}`, academic.graduationYear && `Expected graduation in ${academic.graduationYear}`, academic.regulation],
    career && [career.role?.split(' | ')[0], career.interests.join(', '), career.role?.split(' | ')[1], career.goal, career.timeline, career.preparation],
    skills && [skills.startingFromScratch ? 'Starting from scratch' : skills.items.map(item => `${item.name} (${label(item.proficiency)})`).join(', '), skills.languages, skills.experience, skills.improvements],
    availability && [...weekdays.filter(day => day in availability.days).map(day => [`${label(day)} · ${availability.days[day]} min`, ...(availability.windows?.[day] ?? []).map(range => `${studyTime(range.start)}–${studyTime(range.end)}`)].join(' · ')), `${label(availability.preferredTime)} · ${availability.sessionMinutes}-minute sessions`, availability.breakMinutes != null && `${availability.breakMinutes}-minute breaks`, `Academics ${availability.academicShare}% · Career ${100 - availability.academicShare}%`],
    goals && [goals.priorities?.map(priority => priorities[priority]).join(', '), goals.focus && `${label(goals.focus)} focus`, goals.shortTerm, goals.longTerm, goals.timeline, goals.learning, goals.requirements],
  ]
  return <div className="review-list">{Object.values(sectionTitles).map((title, index) => <section key={title}><div><h3>{title}</h3>{summaries[index]?.filter(Boolean).map((line, position) => <p key={position}>{line}</p>)}</div>{onEdit && <button className="btn secondary" type="button" onClick={() => onEdit(index)}>Edit<span className="sr-only"> {title}</span></button>}</section>)}</div>
}
