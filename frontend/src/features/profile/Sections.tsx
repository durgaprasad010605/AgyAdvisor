import { useState, type FormEvent, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { Alert } from '../../components/ui'
import { Field } from '../account/Fields'
import { uiPreview } from '../../context/mode'
import { useWorkspace } from '../../hooks/useWorkspace'
import { errorMessage } from '../../services/api'
import { careerGoal, priorities, studyTime, weekdays, type Academic, type Availability, type Career, type Goals, type Priority, type Profile, type Sections, type Skill, type Skills, type Weekday } from '../../types/profile'

export const sectionTitles = { academic: 'Academic profile', career: 'Career interests', skills: 'Skills and experience', availability: 'Study availability', goals: 'Goals and preferences' }
export const sectionDescriptions = {
  academic: 'Tell us where you study and what you’re working toward.',
  career: 'Select the paths you’re interested in and choose one as your primary goal.',
  skills: 'Add skills you already have and skills you’re learning.',
  availability: 'Set the days and time you can realistically dedicate to studying.',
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

function Specialization({domain,value,onChange}:{domain:string;value:string;onChange:(s:string)=>void}){
  const [role,stack='']=value.split(' | ')
  const roles=paths[domain] || Object.values(paths).flat()
  const fixed=/^ME[RAV]N Stack$/i.test(role)
  const full=/full stack/i.test(role)
  const choices=[...(full?['React','Angular','Vue','TypeScript']:[]),
    ...(/python full|custom full/i.test(role)?['Django','FastAPI']:[]),
    ...(/java full|custom full/i.test(role)?['Spring Boot']:[]),
    ...(/full stack|backend|django|fastapi|spring boot/i.test(role)?['MySQL','PostgreSQL','MongoDB']:[])]
  const selected=stack.split(',').map(x=>x.trim()).filter(Boolean)
  const groups=[['React','Angular','Vue'],['Django','FastAPI','Spring Boot'],['MySQL','PostgreSQL','MongoDB']]
  const combine=(s:string)=>onChange(s?role+' | '+s:role)
  return <div className="content-stack">
    <Field label="Role or specialization"><input list="career-roles" placeholder="Search roles or enter your own" maxLength={100} value={role} onChange={e=>onChange(e.target.value)}/></Field>
    <datalist id="career-roles">{roles.map(r=><option key={r} value={r}/>)}</datalist>
    <div className="choice-grid">{roles.filter(r=>!role || r.toLowerCase().includes(role.toLowerCase())).slice(0,5).map(r=><button className="chip" type="button" aria-pressed={role===r} key={r} onClick={()=>onChange(r)}>{r}</button>)}</div>
    {role && !fixed && role.length<96 && <>
      <Field label="Required technologies (optional)"><input maxLength={97-role.length} value={stack} placeholder="Separate choices with commas" onChange={e=>combine(e.target.value)}/></Field>
      <div className="choice-grid">{choices.map(t=>{
        const group=groups.find(g=>g.includes(t)) || [t]
        const next=[...selected.filter(x=>!group.includes(x)),...selected.includes(t)?[]:[t]].join(', ')
        return <button type="button" className="chip" key={t} disabled={next.length+role.length>97} aria-pressed={selected.includes(t)} onClick={()=>combine(next)}>{t}</button>
      })}</div>
    </>}
    {role && <small>Path preview ? {domain} ? {role} {fixed?'? MongoDB, Express, '+({R:'React',A:'Angular',V:'Vue'}[role[2] as 'R'|'A'|'V'])+', Node.js':stack && '? '+stack}</small>}
  </div>
}
const degrees = ['B.Tech', 'B.E.', 'B.Sc.', 'B.S. (4 years)', 'B.A.', 'B.Com.', 'BBA', 'BCA', 'LL.B.', 'B.Des.', 'MBBS', 'MBA', 'MCA', 'M.Tech', 'M.Sc.', 'M.A.', 'Diploma']
const departments = ['Computer Science', 'Electrical Engineering', 'Mechanical Engineering', 'Civil Engineering', 'Mathematics', 'Physics', 'Life Sciences', 'Commerce', 'Business Administration', 'Economics', 'Humanities', 'Design', 'Law', 'Medicine']
const skillOptions = ['Java', 'Python', 'JavaScript', 'TypeScript', 'C++', 'SQL', 'React', 'Spring Boot', 'Git', 'Linux', 'Data structures', 'Machine learning', 'Docker', 'AWS', 'Networking', 'UI design', 'Writing', 'Public speaking', 'Teamwork', 'Research', 'Project management']

export function label(value: string) {
  return value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ')
}

function Editor<K extends keyof Sections>({ section, value, next, back, exit, children }: Navigation & {
  section: K; value: Sections[K]; children: ReactNode
}) {
  const { save, notify } = useWorkspace()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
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
    <Alert message={failure} />
    <fieldset className="editor-fields" disabled={busy}>{children}</fieldset>
    <div className="form-actions">
      {back && <button className="btn secondary" type="button" onClick={back} disabled={busy}>Back</button>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : uiPreview ? 'Apply for preview' : next ? 'Save and continue' : 'Save changes'}</button>
      {exit && <button className="btn secondary" value="exit" disabled={busy}>Save and exit</button>}
    </div>
  </form>
}

type Navigation = { next?: () => void; back?: () => void; exit?: () => Promise<void> }

export function AcademicEditor({ initial, ...navigation }: Navigation & { initial: Academic | null }) {
  const [data, set] = useState({ university: initial?.university ?? '', college: initial?.college ?? '', degree: initial?.degree ?? '', branch: initial?.branch ?? '', year: initial?.year.toString() ?? '', semester: initial?.semester.toString() ?? '', graduationYear: initial?.graduationYear?.toString() ?? '', regulation: initial?.regulation ?? '' })
  return <Editor section="academic" value={{ ...data, year: Number(data.year), semester: Number(data.semester), graduationYear: data.graduationYear ? Number(data.graduationYear) : null }} {...navigation}>
    <div className="form-grid">
      {([['university', 'University', 160], ['college', 'College or institution', 160], ['degree', 'Degree or programme', 100], ['branch', 'Department or branch', 100], ['regulation', 'Academic regulation (optional)', 100]] as const).map(([key, title, limit]) => <Field key={key} label={title}><input required={key !== 'regulation'} list={key === 'degree' || key === 'branch' ? 'academic-' + key : undefined} maxLength={limit} value={data[key]} onChange={e => set({ ...data, [key]: e.target.value })} /></Field>)}
      {([['year', 'Current academic year', 1, 8], ['semester', 'Current semester', 1, 16], ['graduationYear', 'Expected graduation year (optional)', 2000, 2100]] as const).map(([key, title, min, max]) => <Field key={key} label={title}><input required={key !== 'graduationYear'} type="number" min={min} max={max} value={data[key]} onChange={e => set({ ...data, [key]: e.target.value })} /></Field>)}
    </div>
    <datalist id="academic-degree">{degrees.map(degree => <option key={degree} value={degree} />)}</datalist>
    <datalist id="academic-branch">{departments.map(department => <option key={department} value={department} />)}</datalist>
  </Editor>
}

export function CareerEditor({ initial, ...navigation }: Navigation & { initial: Career | null }) {
  const [data, set] = useState<Career>(initial ?? { interests: [], primary: '' })
  const [custom, setCustom] = useState('')
  const options = Array.from(new Set([...careers, ...data.interests]))
  function toggle(interest: string) {
    if (data.interests.includes(interest)) {
      const interests = data.interests.filter(item => item !== interest)
      set({ ...data, interests, primary: data.primary === interest ? '' : data.primary })
    } else if (interest === undecided) {
      set({ ...data, interests: [undecided], primary: undecided, role: '', goal: '' })
    } else if (data.interests.length < 15) {
      set({ ...data, interests: [...data.interests.filter(item => item !== undecided), interest], primary: data.primary === undecided ? '' : data.primary })
    }
  }
  return <Editor section="career" value={data} {...navigation}>
    <div className="choice-grid" role="group" aria-label="Career interests">
      {options.map(option => <button key={option} type="button" className="chip" aria-pressed={data.interests.includes(option)} onClick={() => toggle(option)}>{option}</button>)}
    </div>
    <div className="inline-fields"><Field label="Custom career interest"><input value={custom} maxLength={100} onChange={e => setCustom(e.target.value)} /></Field><button type="button" className="btn secondary" disabled={!custom.trim() || options.some(item => item.toLowerCase() === custom.trim().toLowerCase()) || data.interests.length >= 15} onClick={() => { toggle(custom.trim()); setCustom('') }}><Plus size={17} /> Add interest</button></div>
    <Field label="Primary career direction"><select required value={data.primary} onChange={e => set({ ...data, primary: e.target.value, role: e.target.value === data.primary ? data.role : '', goal: e.target.value === data.primary ? data.goal : '' })}><option value="">Choose a direction</option>{data.interests.map(item => <option key={item}>{item}</option>)}</select></Field>
    <div className="form-grid">
      {data.primary !== undecided && <>
        <Specialization domain={data.primary} value={data.role ?? ''} onChange={role=>set({...data,role})}/>
        <Field label="Primary career goal (optional)"><input maxLength={300} value={data.goal ?? ''} onChange={e => set({ ...data, goal: e.target.value })} /></Field>
      </>}
      <Field label="Target date or timeline"><input type={data.timeline && !/^\d{4}-\d{2}-\d{2}$/.test(data.timeline)?'text':'date'} maxLength={100} value={data.timeline ?? ''} onChange={e => set({ ...data, timeline: e.target.value })} /></Field>
      <Field label="Career preparation status"><select value={data.preparation ?? ''} onChange={e => set({ ...data, preparation: e.target.value })}><option value="">Select if applicable</option>{['Exploring options', 'Getting started', 'Building skills', 'Preparing applications', 'Applying or interviewing'].map(option => <option key={option}>{option}</option>)}</select></Field>
    </div>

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
      <Field label="Self-reported proficiency"><select value={proficiency} onChange={e => setProficiency(e.target.value as typeof proficiency)}><option value="">Select proficiency</option>{(['BEGINNER', 'INTERMEDIATE', 'ADVANCED'] as const).map(value => <option key={value} value={value}>{label(value)}</option>)}</select></Field>
      <button type="button" className="btn secondary" disabled={!proficiency || !name.trim() || data.items.length >= 40 || data.items.some(item => item.name.toLowerCase() === name.trim().toLowerCase())} onClick={() => { if (!proficiency) return; set({ ...data, items: [...data.items, { name: name.trim(), category: 'General', proficiency, status: 'EXISTING' }] }); setName(''); setProficiency('') }}><Plus size={17} /> Add skill</button></div>}
    {data.items.map((item, index) => <div className="skill-editor-row" key={item.name}>
      <strong>{item.name}</strong>
      <Field label="Category"><input required maxLength={60} value={item.category} onChange={e => change(index, { category: e.target.value })} /></Field>
      <Field label="Proficiency"><select value={item.proficiency} onChange={e => change(index, { proficiency: e.target.value as Skill['proficiency'] })}>{['BEGINNER', 'INTERMEDIATE', 'ADVANCED'].map(value => <option key={value} value={value}>{label(value)}</option>)}</select></Field>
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
    <div><h3>Weekly availability</h3><p className="fine">Set a study limit for each available day. Preferred windows are optional and do not create study sessions.</p></div>
    <div className="chip-list" aria-label="Availability presets"><button className="chip" type="button" onClick={() => preset(weekdays.slice(0, 5), 60)}>Weekdays · 60 min</button><button className="chip" type="button" onClick={() => preset(weekdays.slice(5), 120)}>Weekend · 120 min</button></div>
    <div className="availability-bars" aria-label={`Total weekly availability: ${total} minutes`}>
      {weekdays.map(day => <div key={day}><meter min={0} max={Math.max(60, ...Object.values(data.days))} value={data.days[day] ?? 0} aria-label={label(day) + ' availability'} /><span>{label(day.slice(0, 3))}</span></div>)}
    </div>
    <p className="fine">{total} min available per week</p>
    <div className="weekday-list">{weekdays.map(day => <div key={day} className="weekday">
      <label className="check-label"><input type="checkbox" checked={day in data.days} onChange={e => {
        const days = { ...data.days }
        const windows = { ...data.windows }
        if (e.target.checked) days[day] = 0
        else delete days[day]
        if (!e.target.checked) delete windows[day]
        set({ ...data, days, windows })
      }} />{label(day)}</label>
      {day in data.days && <>
        <input aria-label={label(day) + ' available minutes'} placeholder="Minutes" type="number" required min={Math.max(15, data.sessionMinutes)} max={720} value={data.days[day] || ''} onChange={e => set({ ...data, days: { ...data.days, [day]: e.target.valueAsNumber || 0 } })} />
        <div className="day-windows">
          {data.windows?.[day]?.map((range, index) => <div className="time-window" key={index}>
            <Field label={`Window ${index + 1} start`}><input type="time" required value={range.start < 0 ? '' : studyTime(range.start)} onChange={e => updateWindow(day, index, 'start', e.target.value)} /></Field>
            <Field label={`Window ${index + 1} end`}><input type="time" required value={range.end < 0 ? '' : studyTime(range.end % 1440)} onChange={e => updateWindow(day, index, 'end', e.target.value)} /></Field>
            <button type="button" className="icon-btn" aria-label={`Remove ${label(day)} window ${index + 1}`} onClick={() => set({ ...data, windows: { ...data.windows, [day]: data.windows?.[day]?.filter((_, position) => position !== index) } })}><X size={17} /></button>
          </div>)}
          <button type="button" className="btn secondary" disabled={(data.windows?.[day]?.length ?? 0) >= 6} onClick={() => set({ ...data, windows: { ...data.windows, [day]: [...(data.windows?.[day] ?? []), { start: -1, end: -1 }] } })}><Plus size={16} /> Add {label(day)} window</button>
        </div>
      </>}
    </div>)}</div>
    <div className="form-grid">
      <Field label="Preferred time of day"><select value={data.preferredTime} onChange={e => set({ ...data, preferredTime: e.target.value as Availability['preferredTime'] })}>{['FLEXIBLE', 'MORNING', 'AFTERNOON', 'EVENING'].map(option => <option key={option} value={option}>{label(option)}</option>)}</select></Field>
      <Field label="Preferred session length (minutes)"><input required type="number" min={15} max={180} value={data.sessionMinutes || ''} onChange={e => set({ ...data, sessionMinutes: e.target.valueAsNumber || 0 })} /></Field>
      <Field label="Preferred career preparation per study day (minutes)"><input type="number" min={0} max={720} value={data.careerMinutes ?? ''} onChange={e => set({ ...data, careerMinutes: e.target.value === '' ? null : e.target.valueAsNumber })} /></Field>
      <Field label="Preferred break length (minutes)"><input type="number" min={0} max={Math.min(60, data.sessionMinutes - 1)} value={data.breakMinutes ?? ''} onChange={e => set({ ...data, breakMinutes: e.target.value === '' ? null : e.target.valueAsNumber })} /></Field>
    </div>
    <Field label={`Academic study ${data.academicShare}% · Career preparation ${100 - data.academicShare}%`}><input type="range" min={0} max={100} step={5} value={data.academicShare} onChange={e => set({ ...data, academicShare: e.target.valueAsNumber })} /></Field>
  </Editor>
}

export function GoalsEditor({ initial, ...navigation }: Navigation & { initial: Goals | null }) {
  const [data, set] = useState<Goals>(initial ?? { shortTerm: '', longTerm: '', timeline: '', learning: '', requirements: '' })
  return <Editor section="goals" value={data} {...navigation}>
    <div className="choice-grid" role="group" aria-label="Planning priorities">{(Object.keys(priorities) as Priority[]).map(priority => {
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
    <Field label="Additional academic requirements (optional)"><textarea maxLength={600} value={data.requirements ?? ''} onChange={e => set({ ...data, requirements: e.target.value })} /></Field>
  </Editor>
}

export function ReviewSections({ profile, onEdit }: { profile: Profile; onEdit?: (index: number) => void }) {
  const { academic, career, skills, availability, goals } = profile
  const summaries = [
    academic && [academic.university, academic.college, `${academic.degree} · ${academic.branch}`, `Year ${academic.year} · Semester ${academic.semester}`, academic.graduationYear && `Expected graduation in ${academic.graduationYear}`, academic.regulation],
    career && [careerGoal(career), career.interests.join(', '), career.role, career.timeline, career.preparation],
    skills && [skills.startingFromScratch ? 'Starting from scratch' : skills.items.map(item => `${item.name} (${label(item.proficiency)})`).join(', '), skills.languages, skills.experience, skills.improvements],
    availability && [...weekdays.filter(day => day in availability.days).map(day => [`${label(day)} · ${availability.days[day]} min`, ...(availability.windows?.[day] ?? []).map(range => `${studyTime(range.start)}–${studyTime(range.end)}`)].join(' · ')), `${label(availability.preferredTime)} · ${availability.sessionMinutes}-minute sessions`, availability.breakMinutes != null && `${availability.breakMinutes}-minute breaks`, `Academics ${availability.academicShare}% · Career ${100 - availability.academicShare}%`],
    goals && [goals.priorities?.map(priority => priorities[priority]).join(', '), goals.focus && `${label(goals.focus)} focus`, goals.shortTerm, goals.longTerm, goals.timeline, goals.learning, goals.requirements],
  ]
  return <div className="review-list">{Object.values(sectionTitles).map((title, index) => <section key={title}><div><h3>{title}</h3>{summaries[index]?.filter(Boolean).map((line, position) => <p key={position}>{line}</p>)}</div>{onEdit && <button className="btn secondary" type="button" onClick={() => onEdit(index)}>Edit<span className="sr-only"> {title}</span></button>}</section>)}</div>
}
