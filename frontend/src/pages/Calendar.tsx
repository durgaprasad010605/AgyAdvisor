import { SessionDrawer } from '../components/Learning'
import { useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus, SlidersHorizontal } from 'lucide-react'
import { motion } from 'framer-motion'
import { ChoiceTabs } from '../components/ui'
import { EventEditor } from '../components/planning-ui'
import { ScheduleTimeline } from '../components/ScheduleTimeline'
import { useWorkspace } from '../hooks/useWorkspace'
import { careerPath, calendarItems, clock, dateKey, fromKey, shortDate, todayKey, weekKeys, type CalendarItem } from '../context/planning'
import { addDays, calendarDates } from '../utils/dates'
import { weekdays } from '../types/profile'

const categories = ['Academic','Career','Exam','Assignment','Deadline','Fixed'] as const
const titleDate = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(fromKey(date))
const eventLink = (item: CalendarItem) => item.origin === 'task' ? `/tasks?edit=${item.id}`
  : item.origin === 'milestone' ? `/career?milestone=${item.id}` : `/planner?date=${item.date}&edit=${item.id}`
const itemKey = (item: CalendarItem) => `${item.origin}:${item.id}:${item.date}`

export function CalendarPage() {
  const { planning, profile, saveRecord, removeRecord, notify } = useWorkspace()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const today = todayKey(profile?.settings.timezone ?? 'Asia/Kolkata')
  const initial = params.get('date') ?? today
  const [selected, select] = useState(isNaN(fromKey(initial).valueOf()) ? today : initial)
  const [cursor, setCursor] = useState(selected)
  const [view, setView] = useState<'Month' | 'Week' | 'Day'>(() => 'Month')
  const [filters,showFilters]=useState(false)
  const [visible, setVisible] = useState<(typeof categories[number])[]>([...categories])
  const [edit, setEdit] = useState(params.get('edit') ?? (location.state?.create ? 'new' : ''))
  const source = planning.events.find(item => item.id === edit)
  const career=profile?.career
  const all=calendarItems({...planning,milestones:careerPath(planning.milestones,career?.primary,career?.role||career?.goal||career?.primary)},true)
  const [detail,show]=useState('')
  const session=planning.sessions.find(x=>x.id===detail)
  const sessions=new Map(planning.sessions.map(s=>[s.id,s]))
  const tasks=new Map(planning.tasks.map(t=>[t.id,t]))
  function tone(item:CalendarItem): typeof categories[number] {
    const kind=item.origin==='session'?sessions.get(item.id)?.category:item.origin==='task'?tasks.get(item.id)?.category:item.category
    if(kind==='Examination'||kind==='Exam') return 'Exam'
    if(kind==='Assignment') return 'Assignment'
    if(kind==='Career'||item.origin==='milestone') return 'Career'
    if(kind==='Break'||item.category==='Other') return 'Fixed'
    return item.category==='Study'?'Academic':'Deadline'
  }
  const [topicFilter,filterTopic]=useState('')
  const items=all.filter(item=>visible.includes(tone(item)) && (!topicFilter.trim() || item.title.toLowerCase().includes(topicFilter.trim().toLowerCase()))).map(item=>({...item,title:(item.origin==='session' && sessions.get(item.id)?.blockedBy?.length?'Blocked · ':item.origin==='session' && sessions.get(item.id)?.complete?(sessions.get(item.id)?.partial?'◐ ':'✓ '):'')+item.title}))
  const week=view==='Day'?[selected]:weekKeys(cursor)
  const month = cursor.slice(0, 7)
  const monthDays = calendarDates(fromKey(cursor), false).map(dateKey)
  const ordered = items.filter(item => item.date === selected)
  const weekItems = items.filter(item => week.includes(item.date))
  const timed = weekItems.filter(item => item.start !== undefined)
  const from = Math.min(timed.length?1440:480, ...timed.map(item => Math.floor(item.start! / 60) * 60))
  const until = Math.min(1440, Math.max(timed.length?0:1080, ...timed.map(item => Math.ceil((item.end ?? item.start! + 30) / 60) * 60)))
  function open(item: CalendarItem) {
    if (item.origin === 'event') setEdit(item.id)
    else if(item.origin==='session') show(item.id)
    else navigate(eventLink(item))
  }
  function close() { setEdit(''); if (params.has('edit')) setParams({ date: selected }, { replace: true }) }
  function choose(day: string) { select(day); setCursor(day) }
  function move(direction: number) {
    const date = fromKey(cursor)
    choose(view === 'Month' ? dateKey(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + direction, 1))) : dateKey(addDays(date, direction * (view==='Day'?1:7))))
  }
  function agendaList(records: CalendarItem[]) {
    return <ul className="agenda-list">{records.map(item => <li key={itemKey(item)} data-tone={tone(item)}>
      <span>{item.continuation ? 'Continues' : item.start !== undefined ? clock(item.start) : 'All day'}</span><button onClick={() => open(item)}>{item.title}</button>
      <small>{planning.subjects.find(subject => subject.id === item.subjectId)?.title ?? tone(item)}</small>
    </li>)}</ul>
  }
  return <>
    <header className="work-heading">
      <div className="calendar-date"><h1>{titleDate(cursor, { month: 'long' })} <em>{titleDate(cursor,{year:'numeric'})}</em></h1>
        <button className="icon-btn" aria-label="Previous period" onClick={()=>move(-1)}><ChevronLeft size={18}/></button>
        <button className="icon-btn" aria-label="Next period" onClick={()=>move(1)}><ChevronRight size={18}/></button>
      </div>
      <div className="action-line"><button className="btn secondary" onClick={()=>choose(today)}>Today</button>
        <button className="btn primary" onClick={()=>setEdit('new')}><Plus size={16}/>Add event</button></div>
    </header>
    <div className="section-line">
      <ChoiceTabs label="Calendar view" choices={['Month','Week','Day']} value={view} onChange={setView}/>
      <button className="text-link action-line" aria-expanded={filters} onClick={()=>showFilters(!filters)}><SlidersHorizontal size={16}/>{topicFilter || visible.length!==categories.length?'Filters on':'Filter'}</button>
    </div>
    <div className="calendar-spread">
      <section className="schedule-surface academic-calendar">
        {filters && <div className="calendar-visibility" aria-label="Calendar filters"><input type="search" aria-label="Filter calendar topics" placeholder="Find a topic" value={topicFilter} onChange={e=>filterTopic(e.target.value)}/><input type="date" aria-label="Calendar date" value={selected} onChange={event => { if (event.target.value) choose(event.target.value) }} />{categories.map(category => <label className="check-label" data-kind={category} key={category}><input type="checkbox" checked={visible.includes(category)} onChange={event => setVisible(event.target.checked ? [...visible, category] : visible.filter(item => item !== category))} />{category==='Fixed'?'Other':category}</label>)}<button className="text-link" onClick={()=>{filterTopic('');setVisible([...categories])}}>Reset</button></div>}
        {view === 'Month' && <motion.div key={month} className="month-grid" initial={{ opacity: .6, x: 5 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: .18 }}>
          {weekdays.map(day => <div className="month-weekday" key={day}>{day.slice(0, 3)}</div>)}
          {monthDays.map(day => { const events = items.filter(item => item.date === day); return <button key={day} className="month-day" data-outside={!day.startsWith(month)} aria-pressed={day === selected} aria-current={day === today ? 'date' : undefined} aria-label={`${titleDate(day, {dateStyle: 'long'})}, ${events.length} events`} onClick={() => choose(day)}><span>{fromKey(day).getUTCDate()}</span><div>
            {events.slice(0, 2).map(item => <small data-tone={tone(item)} key={itemKey(item)} onClick={e=>{e.stopPropagation();open(item)}}>{item.title}</small>)}{events.length > 2 && <small>+{events.length - 2} more</small>}</div></button> })}
        </motion.div>}
        {view !== 'Month' && <motion.div key={view+cursor} initial={{opacity:0.7}} animate={{opacity:1}} transition={{duration:.18}}>{weekItems.some(item => item.start === undefined) && <div className="week-undated">{week.map(day => {
          const untimed = weekItems.filter(item => item.start === undefined && item.date === day)
          return untimed.length > 0 && <section key={day}><h3>{shortDate(day)}</h3>{agendaList(untimed)}</section>
        })}</div>}
          <ScheduleTimeline days={week} from={from} until={until} blocks={timed.map(item => ({ ...item, category:tone(item), id: itemKey(item), start: item.start!, end: item.end ?? Math.min(1440, item.start! + 30) }))}
            select={block => { const item = timed.find(record => itemKey(record) === block.id); if (item) open(item) }} /></motion.div>}
      </section>
      <aside className="day-agenda sheet"><div className="section-line"><h2>{titleDate(selected, { weekday: 'long', month: 'short', day: 'numeric' })}</h2>
        <button className="text-link" onClick={()=>setEdit('new')}>+ Add event</button></div>
        {ordered.length ? agendaList(ordered) : <p className="muted">Nothing scheduled for this date.</p>}
      </aside>
    </div>
    {session && <SessionDrawer session={session} close={()=>show('')}/>}
    {(edit === 'new' || source) && <EventEditor key={edit} event={source} date={selected} subjects={planning.subjects} initialCategory="Other" close={close}
      save={async event => { await saveRecord('events', event); choose(event.date); close(); notify('Event saved') }}
      remove={source ? async () => { await removeRecord('events', source.id); close(); notify('Event deleted') } : undefined} />}
  </>
}
