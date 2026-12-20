import { addDays, dateInZone, monday } from '../utils/dates'

export const priorities = ['Low', 'Normal', 'High'] as const
export const statuses = ['To do', 'In progress', 'Completed', 'Cancelled'] as const
export const taskKinds = ['Assignment', 'Academic', 'Career', 'Personal', 'Examination', 'Laboratory', 'Project', 'Presentation', 'Revision', 'Other'] as const
export const sessionKinds = ['Academic', 'Career', 'Revision', 'Break', 'Assignment', 'Examination', 'Project', 'Other'] as const
export const sessionStatuses = ['Scheduled', 'In progress', 'Completed', 'Missed', 'Cancelled', 'Deferred', 'Needs revision'] as const
export const eventKinds = ['Exam', 'Deadline', 'Other'] as const
export type Priority = typeof priorities[number]
export type Status = typeof statuses[number]
export type SessionKind = typeof sessionKinds[number]
export type EventKind = typeof eventKinds[number]
export type Topic = { details?: { requires?: string[]; recommended?: string[]; minutes: number; fingerprint: string; page?: number; original?: string; regulation?: string; subtopics: string[]; practice: boolean; revision: boolean }; id: string; title: string; complete: boolean }
export type Unit = { id: string; title: string; topics: Topic[] }
export type StudyRequirement = { days: number; minutes: number; preparedDays: number; target: string; earliest?: string; includesExams?: boolean; preferredDays: import("../types/profile").Weekday[] }
export type Subject = { id: string; title: string; code: string; semester: string; priority: Priority; units: Unit[]; type?: string; faculty?: string; description?: string; color?: string; updatedAt?: string; requirement?: StudyRequirement }
export type Task = { id: string; title: string; description: string; subjectId: string; milestoneId?: string; date: string; time: string; effort: number; priority: Priority; status: Status; category?: typeof taskKinds[number]; completedOn?: string; createdAt?: string; updatedAt?: string }
export type CheckIn = { outcome: 'completed'|'outside'|'missed'|'partial'|'revision'|'deferred'|'later'; minutes:number; reason?:string; known?:string[]; difficulty?:string; percent?:number }
export type Session = { blockedBy?: string[]; feedback?: Partial<CheckIn> & {resumeAt?:string; spent?:number; credit?:number}; id: string; title: string; date: string; start: number; end: number; category: SessionKind; taskId: string; subjectId: string; complete: boolean; completedOn?: string; source?: 'manual' | 'advisor'; milestoneId?: string; priority?: Priority; status?: typeof sessionStatuses[number]; actualMinutes?: number | null; notes?: string; overrideWindow?: boolean; plannedMinutes?: number; partial?: boolean; planningSource?: string }
export type Event = { id: string; title: string; date: string; start?: number | null; end?: number | null; endsNextDay?: boolean; category: EventKind; subjectId: string; description?: string }
export type Lesson = {
  requires?: string[]; recommended?: string[]
  activityId?: string
  phase:string; module:string; topic:string; subtopic:string; title:string; concepts:string[];
  objective:string; minutes:number; exercise:string; outcome:string; criteria:string
}
export type Milestone = {
  lessons?: Lesson[]
  origin?: string; roadmapGoal?: string; roadmapDirection?: string
  id: string; title: string; objective: string; concepts: string[]; skills: string[]; prerequisites: string[];
  practice: string[]; project: string; effort: number; criteria: string[]; status: 'Completed' | 'Current' | 'Upcoming' | 'Blocked'; date?: string
}
export type Issue = { id: string; kind: string; taskId: string; sessionId: string; createdAt: string; resolvedAt: string | null; details: { title: string; before?: unknown; after?: unknown } }
export type Summary = { subjects: number; topics: number; completedTopics: number; completedTasks: number; pendingTasks: number; overdueTasks: number; milestones: number; completedMilestones: number; syllabusPercentage: number; taskPercentage: number; milestonePercentage: number }
export type Analytics = { summary: Summary; days: { date: string; planned: number; actual: number; eligible: number; completed: number; careerMinutes: number; completedTasks: number }[] }
export type Planning = { milestones: Milestone[]; subjects: Subject[]; tasks: Task[]; sessions: Session[]; events: Event[]; skillTargets: Record<string, string>; issues?: Issue[]; summary?: Summary }
export type Collections = Pick<Planning, 'subjects' | 'tasks' | 'sessions' | 'events' | 'milestones'>
export type Snapshot = Collections & { issues: Issue[]; summary: Summary; skillTargets: Record<string, string> }
export const initialPlanning: Planning = { milestones: [], subjects: [], tasks: [], sessions: [], events: [], skillTargets: {} }

export function put<T extends { id: string }>(list: T[], value: T) {
  return list.some(item => item.id === value.id) ? list.map(item => item.id === value.id ? value : item) : [...list, value]
}

export function removePlanning(state: Planning, collection: keyof Collections, id: string): Planning {
  switch (collection) {
    case 'subjects':
      return { ...state, subjects: state.subjects.filter(item => item.id !== id),
        tasks: state.tasks.map(item => item.subjectId === id ? { ...item, subjectId: '' } : item),
        sessions: state.sessions.map(item => item.subjectId === id ? { ...item, subjectId: '' } : item),
        events: state.events.map(item => item.subjectId === id ? { ...item, subjectId: '' } : item) }
    case 'tasks':
      return { ...state, tasks: state.tasks.filter(item => item.id !== id),
        sessions: state.sessions.map(item => item.taskId === id ? { ...item, taskId: '' } : item) }
    case 'sessions': return { ...state, sessions: state.sessions.filter(item => item.id !== id) }
    case 'events': return { ...state, events: state.events.filter(item => item.id !== id) }
    case 'milestones': return { ...state, milestones: state.milestones.filter(item => item.id !== id) }
  }
}

export const dateKey = (date: Date) => date.toISOString().slice(0, 10)
export const fromKey = (date: string) => new Date(date + 'T00:00:00Z')
export const todayKey = (zone: string) => dateKey(dateInZone(zone))
export const shortDate = (day: string) => new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(fromKey(day))
export const clock = (minutes: number) => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
export const parseClock = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
export const weekKeys = (day: string) => Array.from({ length: 7 }, (_, index) => dateKey(addDays(monday(fromKey(day)), index)))
export const duration = (sessions: Session[]) => sessions.reduce((total, session) =>
  total + (session.plannedMinutes ?? (Number.isFinite(session.end - session.start) ? Math.max(0, session.end - session.start) : 0)), 0)
export const percentage = (done: number, total: number) => total ? Math.round(done / total * 100) : 0

export function taskDueState(task: Task, today: string, now: number) {
  if (task.status === 'Completed') return 'Completed'
  if (task.status === 'Cancelled') return 'Cancelled'
  if (!task.date) return 'Undated'
  if (task.date < today || (task.date === today && task.time && parseClock(task.time) < now)) return 'Overdue'
  return task.date === today ? 'Today' : 'Upcoming'
}

export function taskTotals(tasks: Task[], today: string, now: number) {
  const eligible = tasks.filter(task => task.status !== 'Cancelled')
  const completed = eligible.filter(task => task.status === 'Completed').length
  return { completed, pending: eligible.length - completed,
    overdue: tasks.filter(task => taskDueState(task, today, now) === 'Overdue').length,
    percentage: percentage(completed, eligible.length) }
}
export const syllabus = (subject: Subject) => {
  const topics = subject.units.flatMap(unit => unit.topics)
  return { total: topics.length, done: topics.filter(topic => topic.complete).length }
}
export function canCheckIn(session: Session, day: string, minute: number) {
  return !session.complete && session.category !== 'Break'
    && (!session.status || session.status === 'Scheduled' || session.status === 'In progress')
    && (session.date < day || (session.date === day && session.end <= minute))
}

export function clockInZone(zone: string, now = new Date()) {
  return parseClock(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now))
}

export type CalendarItem = {
  id: string; date: string; title: string; category: EventKind | 'Study'; subjectId: string; start?: number; end?: number;
  origin: 'event' | 'task' | 'session' | 'milestone'
  continuation?: boolean
}
export function sessionTitle(session: Session) {
  return session.source==='advisor' && session.category==='Career' && session.notes?.trim() ? session.notes : session.title
}
export function calendarItems(state: Planning, splitOvernight = false): CalendarItem[] {
  const items: CalendarItem[] = [
    ...state.events.flatMap(event => {
      const item = { ...event, start: event.start ?? undefined, end: event.end ?? undefined, origin: 'event' as const }
      if (!splitOvernight || !event.endsNextDay || event.end == null) return [item]
      const first = { ...item, end: 1440 }
      return event.end === 0 ? [first] : [first, { ...item, date: dateKey(addDays(fromKey(event.date), 1)), start: 0, continuation: true }]
    }),
    ...state.tasks.filter(task => task.date && task.status !== 'Cancelled').map(task => ({ id: task.id, title: task.title, date: task.date, category: 'Deadline' as const,
      subjectId: task.subjectId, start: task.time ? parseClock(task.time) : undefined, origin: 'task' as const })),
    ...state.sessions.filter(session => session.status !== 'Cancelled').map(session => ({ ...session, title:sessionTitle(session), category: 'Study' as const,
      subjectId: session.subjectId || state.tasks.find(task => task.id === session.taskId)?.subjectId || '', origin: 'session' as const })),
    ...state.milestones.flatMap(item => item.date ? [{ id: item.id, date: item.date, title: item.title, subjectId: '', category: 'Deadline' as const, origin: 'milestone' as const }] : []),
  ]
  return items.sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? -1) - (b.start ?? -1) || a.title.localeCompare(b.title))
}

export function overlaps(first: Session, second: Session) {
  return first.id !== second.id && first.date === second.date && first.start < second.end && first.end > second.start
    && ![first.status, second.status].some(status => status === 'Cancelled' || status === 'Missed' || status === 'Deferred' || status === 'Needs revision')
}

export function sessionConflicts(sessions: Session[]) {
  const days=new Map<string,Session[]>()
  for(const session of sessions) {
    const day=days.get(session.date)??[]
    day.push(session)
    days.set(session.date,day)
  }
  return [...days.values()].flatMap(day=>day.flatMap((first,i)=>day.slice(i+1).filter(second=>overlaps(first,second)).map(second=>({first,second}))))
}

// A transition may reuse an earlier milestone through an explicit prerequisite.
export function careerPath(all:Milestone[], primary?:string, direction?:string) {
  const normalize=(s?:string)=>s?.trim().toLowerCase()||''
  const included=new Set<string>()
  const byId=new Map(all.map(m=>[m.id,m]))
  function include(m:Milestone){
    if(included.has(m.id)) return
    included.add(m.id)
    m.prerequisites.forEach(id=>{const required=byId.get(id);if(required) include(required)})
  }
  all.forEach(m=>{
    if(m.origin!=='advisor' || (direction && normalize(m.roadmapGoal)===normalize(primary) && normalize(m.roadmapDirection)===normalize(direction))) include(m)
  })
  return all.filter(m=>included.has(m.id))
}

export function currentMilestone(path:Milestone[]){
  const completed=new Set(path.filter(m=>m.status==='Completed').map(m=>m.id))
  const ready=path.filter(m=>['Current','Upcoming'].includes(m.status) && m.prerequisites.every(id=>completed.has(id)))
  return ready.find(m=>m.status==='Current')||ready[0]
}
