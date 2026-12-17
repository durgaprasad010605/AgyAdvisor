import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { CalendarPlus, Check, GripVertical, Plus } from 'lucide-react'
import { Badge, ChoiceTabs, SearchField } from '../components/ui'
import { TaskEditor } from '../components/planning-ui'
import { useWorkspace } from '../hooks/useWorkspace'
import { clockInZone, priorities, shortDate, statuses, taskDueState, taskKinds, todayKey, type Status, type Task } from '../context/planning'
import { errorMessage } from '../services/api'

const filters = ['Today', 'Upcoming', 'Overdue', 'Completed', 'All tasks'] as const
type Filter = typeof filters[number]
const sorts = ['Deadline', 'Priority', 'Created', 'Title', 'Effort'] as const

export function TasksPage() {
  const { planning, saveRecord, removeRecord, planningBusy, profile, notify } = useWorkspace()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const [opening, open] = useState<string>(location.state?.create || params.has('new') ? 'new' : '')
  const [view, setView] = useState<'List' | 'Board'>('List')
  const [filter, setFilter] = useState<Filter>('All tasks')
  const [query, setQuery] = useState('')
  const [activeDrop, setActiveDrop] = useState<Status | ''>('')
  const [sort, setSort] = useState<typeof sorts[number]>('Deadline')
  const [category, setCategory] = useState('')
  const [priority, setPriority] = useState('')
  const [subject, setSubject] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const zone = profile?.settings.timezone ?? 'Asia/Kolkata'
  const today = todayKey(zone)
  const now = clockInZone(zone)
  const matches = (task: Task, filter: Filter) => filter === 'All tasks' || taskDueState(task, today, now) === filter
  const editId = opening || params.get('edit')
  const editing = planning.tasks.find(task => task.id === editId)
  const showEditor = editId === 'new' || !!editing
  const shown = planning.tasks.filter(task => matches(task, filter) && (!category || task.category === category)
    && (!priority || task.priority === priority) && (!subject || task.subjectId === subject) && (!statusFilter || task.status === statusFilter)
    && (task.title + ' ' + task.description).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => {
      if (sort === 'Priority') return priorities.indexOf(b.priority) - priorities.indexOf(a.priority)
      if (sort === 'Created') return (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
      if (sort === 'Title') return a.title.localeCompare(b.title)
      if (sort === 'Effort') return b.effort - a.effort
      return (a.date || 'z').localeCompare(b.date || 'z') || (a.time || 'z').localeCompare(b.time || 'z')
    })
  function close() {
    open('')
    if (params.size) setParams({}, { replace: true })
  }
  async function setStatus(task: Task, status: Status) {
    if (task.status === status || planningBusy) return
    try {
      await saveRecord('tasks', { ...task, status, completedOn: status === 'Completed' ? today : undefined })
      notify(status === 'Completed' ? 'Task completed' : 'Task updated')
    } catch (error) { notify(errorMessage(error)) }
  }
  function taskRow(task: Task, board: boolean) {
    const association = [planning.subjects.find(item => item.id === task.subjectId)?.title, planning.milestones.find(item => item.id === task.milestoneId)?.title].filter(Boolean).join(' · ')
    return <motion.li layout key={task.id} className="task-row" data-completed={task.status === 'Completed'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      {board && <span className="drag-grip" draggable aria-hidden="true" onDragStart={event => { event.dataTransfer.setData('text/plain', task.id); event.dataTransfer.effectAllowed = 'move' }} onDragEnd={() => setActiveDrop('')}><GripVertical size={16} /></span>}
      <button type="button" disabled={planningBusy || task.status === 'Cancelled'} className="task-check" role="checkbox" aria-checked={task.status === 'Completed'} aria-label={'Complete ' + task.title} onClick={() => setStatus(task, task.status === 'Completed' ? 'To do' : 'Completed')}>{task.status === 'Completed' && <Check size={15} />}</button>
      <div className="task-title"><button onClick={() => open(task.id)}>{task.title}</button>{association && <small>{association}</small>}</div>
      <Badge tone={task.priority === 'High' ? 'warning' : undefined}>{task.priority}</Badge>
      <span className="task-due">{task.date ? shortDate(task.date) + (task.time ? ' · ' + task.time : '') : 'No due date'}</span>
      <select disabled={planningBusy} aria-label={'Status for ' + task.title} value={task.status} onChange={event => setStatus(task, event.target.value as Status)}>{statuses.map(status => <option key={status}>{status}</option>)}</select>
      <Link className="icon-btn" title="Schedule study session" aria-label={'Schedule ' + task.title} to={`/planner?task=${task.id}`}><CalendarPlus size={17} /></Link>
    </motion.li>
  }
  return <>
    <header className="work-heading"><div><p>Academic commitments</p><h1>Tasks &amp; Deadlines</h1></div><button className="btn primary" onClick={() => open('new')}><Plus size={16} /> New task</button></header>
    <div className="task-workbench">
      <aside className="task-views" aria-label="Task filters">{filters.map(value => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}><span>{value}</span><strong>{planning.tasks.filter(task => matches(task, value)).length}</strong></button>)}</aside>
      <section className="task-floor">
        <div className="work-toolbar"><h2>{filter}</h2><SearchField label="Search tasks" placeholder="Find a task" value={query} onChange={setQuery} /><select aria-label="Sort tasks" value={sort} onChange={event => setSort(event.target.value as typeof sort)}>{sorts.map(value => <option key={value}>{value}</option>)}</select><ChoiceTabs label="Task view" choices={['List', 'Board']} value={view} onChange={setView} /></div>
        <details className="task-options"><summary>More filters</summary><div className="work-toolbar">
          <select aria-label="Filter by subject" value={subject} onChange={event => setSubject(event.target.value)}><option value="">All subjects</option>{planning.subjects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
          <select aria-label="Filter by category" value={category} onChange={event => setCategory(event.target.value)}><option value="">All categories</option>{taskKinds.map(item => <option key={item}>{item}</option>)}</select>
          <select aria-label="Filter by priority" value={priority} onChange={event => setPriority(event.target.value)}><option value="">All priorities</option>{priorities.map(item => <option key={item}>{item}</option>)}</select>
          <select aria-label="Filter by status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="">All statuses</option>{statuses.map(item => <option key={item}>{item}</option>)}</select>
        </div></details>
        {view === 'List' ? <ul className="task-list"><AnimatePresence initial={false}>{shown.map(task => taskRow(task, false))}</AnimatePresence></ul> :
          <div className="task-board">{statuses.map(status => <section key={status} className={activeDrop === status ? 'drop-active' : ''} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setActiveDrop(status) }} onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setActiveDrop('')
          }} onDrop={event => {
            event.preventDefault()
            const task = planning.tasks.find(item => item.id === event.dataTransfer.getData('text/plain'))
            if (task) setStatus(task, status)
            setActiveDrop('')
          }}><h3>{status}<span>{shown.filter(task => task.status === status).length}</span></h3><ul><AnimatePresence initial={false}>{shown.filter(task => task.status === status).map(task => taskRow(task, true))}</AnimatePresence></ul></section>)}</div>}
        {!shown.length && <div className="inline-state"><p>{planning.tasks.length ? 'No tasks in this view.' : 'Add an assignment, deadline, or career task.'}</p>{!planning.tasks.length && <button className="text-link" onClick={() => open('new')}>Create a task</button>}</div>}
      </section>
    </div>
    {showEditor && <TaskEditor key={editId} task={editing} today={today} subjects={planning.subjects} milestones={planning.milestones} initialSubject={params.get('subject') ?? undefined} initialDate={params.get('date') ?? undefined} close={close}
      save={async task => { await saveRecord('tasks', task); close(); notify('Task saved') }}
      remove={editing ? async () => { await removeRecord('tasks', editing.id); close(); notify('Task deleted') } : undefined} />}
  </>
}
