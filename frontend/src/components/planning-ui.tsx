import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Dialog } from './ui'
import { Field } from '../features/account/Fields'
import { clock, eventKinds, parseClock, priorities, sessionConflicts, sessionKinds, sessionStatuses, statuses, taskKinds, type Event, type Planning, type Session, type Subject, type Task } from '../context/planning'
import { errorMessage } from '../services/api'

const value = (data: FormData, key: string) => String(data.get(key) ?? '').trim()

export function EditorActions({ remove, dismiss, label = 'Save', removeLabel = 'Delete' }: { remove?: () => void; dismiss?: () => void; label?: string; removeLabel?: string }) {
  const [confirm, setConfirm] = useState(false)
  return <div className="editor-actions">
    {remove && (confirm ? <div className="delete-confirm"><button type="button" className="btn danger" onClick={remove}>Confirm {removeLabel.toLowerCase()}</button><button type="button" className="btn secondary" onClick={() => setConfirm(false)}>Keep record</button></div> :
      <button type="button" className="btn secondary" onClick={() => setConfirm(true)}>{removeLabel}</button>)}
    {dismiss && <button type="button" className="btn secondary" onClick={dismiss}>Cancel</button>}
    <button className="btn primary">{label}</button>
  </div>
}

type FormAction = void | string | Promise<void | string>
export function DraftForm({ title, onClose, children, submit, remove, removeLabel }: { title: string; onClose: () => void; children: ReactNode; submit: (data: FormData) => FormAction; remove?: () => FormAction; removeLabel?: string }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  async function perform(action: () => FormAction) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { setError(await action() ?? '') }
    catch (failure) { setError(errorMessage(failure)) }
    finally { pending.current = false; setBusy(false) }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void perform(() => submit(data))
  }
  return <Dialog className="workspace-editor compose-dialog" title={title} onClose={onClose} closeDisabled={busy}><form className="form-stack" aria-busy={busy} onSubmit={save}>
    <fieldset className="editor-fields workspace-editor-body" disabled={busy}>{children}</fieldset>
    <fieldset className="workspace-editor-footer" disabled={busy}>
      {error && <p role="alert" className="alert">{error}</p>}
      <EditorActions label={busy ? 'Saving…' : 'Save'} dismiss={onClose} removeLabel={removeLabel} remove={remove && (() => void perform(remove))} />
    </fieldset>
  </form></Dialog>
}

export function SubjectPicker({ subjects, initial = '' }: { subjects: Subject[]; initial?: string }) {
  return <Field label="Subject"><select aria-label="Subject" name="subject" defaultValue={initial}><option value="">Unassigned</option>{subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.title}</option>)}</select></Field>
}

export function TaskEditor({ task, subjects, milestones, initialCategory, initialSubject, initialDate, today, close, save, remove }: {
  task?: Task; initialCategory?: Task['category']; subjects: Subject[]; milestones: Planning['milestones']; initialSubject?: string; initialDate?: string; today: string;
  close: () => void; save: (task: Task) => FormAction; remove?: () => FormAction
}) {
  return <DraftForm title={task ? 'Edit task' : 'New task'} onClose={close} remove={remove} submit={data => {
    const title = value(data, 'title')
    if (!title) return 'Enter a task title.'
    const status = value(data, 'status') as Task['status']
    return save({ id: task?.id ?? crypto.randomUUID(), title, description: value(data, 'description'), subjectId: value(data, 'subject'), milestoneId: value(data, 'milestone') || undefined,
      date: value(data, 'date'), time: value(data, 'date') ? value(data, 'time') : '', effort: Number(data.get('effort')), priority: value(data, 'priority') as Task['priority'],
      status, category: value(data, 'category') as Task['category'], completedOn: status === 'Completed' ? task?.completedOn ?? today : undefined })
  }}>
    <Field label="Task title"><input name="title" required maxLength={120} defaultValue={task?.title} /></Field>
    <details className="form-extras" open={!!task || !!initialSubject}><summary>Subject, career &amp; notes</summary><Field label="Notes"><textarea name="description" maxLength={1000} defaultValue={task?.description} /></Field>
    <SubjectPicker subjects={subjects} initial={task?.subjectId ?? initialSubject} />
    {milestones.length > 0 && <Field label="Career milestone"><select name="milestone" defaultValue={task?.milestoneId ?? ''}><option value="">Unassigned</option>{milestones.map(milestone => <option key={milestone.id} value={milestone.id}>{milestone.title}</option>)}</select></Field>}</details>
    <div className="form-grid"><Field label="Due date"><input type="date" name="date" defaultValue={task?.date ?? initialDate} /></Field>
      <Field label="Due time"><input type="time" name="time" defaultValue={task?.time} /></Field>
      <Field label="Time needed (min)"><input type="number" name="effort" min={0} max={1440} defaultValue={task?.effort} /></Field>
      <Field label="Category"><select name="category" defaultValue={task?.category ?? initialCategory ?? 'Assignment'}>{taskKinds.map(item => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Priority"><select aria-label="Priority" name="priority" defaultValue={task?.priority ?? 'Normal'}>{priorities.map(item => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Status"><select aria-label="Status" name="status" defaultValue={task?.status}>{statuses.map(item => <option key={item}>{item}</option>)}</select></Field></div>
  </DraftForm>
}

export function SessionEditor({ session, date, start, initialTask, initialSubject, planning, today, close, save, remove }: {
  session?: Session; date: string; start: number; initialTask?: Task; initialSubject?: string; planning: Planning; today: string; close: () => void; save: (session: Session) => FormAction; remove?: () => FormAction
}) {
  return <DraftForm title={session ? 'Edit study session' : 'New study session'} onClose={close} remove={remove} removeLabel="Cancel session" submit={data => {
    const title = value(data, 'title')
    const from = parseClock(value(data, 'start'))
    const to = data.has('midnight') ? 1440 : parseClock(value(data, 'end'))
    if (!title || !Number.isFinite(from) || !Number.isFinite(to) || from >= to) return 'Enter a title and an end time after the start.'
    const taskId = value(data, 'task')
    const status = value(data, 'status') as Session['status']
    const complete = status === 'Completed'
    return save({ id: session?.id ?? crypto.randomUUID(), title, date: value(data, 'date'), start: from, end: to, category: value(data, 'category') as Session['category'],
      taskId, subjectId: value(data, 'subject'), source: session?.source ?? 'manual', complete,
      status, priority: value(data, 'priority') as Session['priority'], milestoneId: value(data, 'milestone'),
      notes: value(data, 'notes'), actualMinutes: complete && value(data, 'actual') ? Number(value(data, 'actual')) : null,
      overrideWindow: data.has('override'),
      completedOn: complete ? session?.completedOn ?? today : undefined })
  }}>
    <Field label="Session title"><input name="title" required maxLength={120} defaultValue={session?.title ?? initialTask?.title} /></Field>
    <div className="form-grid"><Field label="Date"><input name="date" type="date" required defaultValue={session?.date ?? date} /></Field>
      <Field label="Category"><select aria-label="Category" name="category" defaultValue={session?.category}>{sessionKinds.map(item => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Start time"><input type="time" name="start" required defaultValue={clock(session?.start ?? start)} /></Field>
      <Field label="End time"><input type="time" name="end" required defaultValue={clock((session?.end ?? Math.min(1439, start + (initialTask?.effort || 60))) % 1440)} /></Field>
      <Field label="Status"><select name="status" defaultValue={session?.status ?? (session?.complete ? 'Completed' : 'Scheduled')}>{sessionStatuses.map(item => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Time studied (min)"><input name="actual" type="number" min={0} max={1440} defaultValue={session?.actualMinutes ?? undefined} /></Field>
    </div>
    <details className="form-extras" open={!!initialSubject || !!initialTask}><summary>Subject, task &amp; priority</summary><div className="form-grid">
      <SubjectPicker subjects={planning.subjects} initial={session?.subjectId ?? initialTask?.subjectId ?? initialSubject} />
      <Field label="Related task"><select aria-label="Related task" name="task" defaultValue={session?.taskId ?? initialTask?.id}><option value="">No linked task</option>{planning.tasks.map(task => <option value={task.id} key={task.id}>{task.title}</option>)}</select></Field>
      <Field label="Career milestone"><select name="milestone" defaultValue={session?.milestoneId ?? initialTask?.milestoneId ?? ''}><option value="">Unassigned</option>{planning.milestones.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</select></Field>
      <Field label="Priority"><select name="priority" defaultValue={session?.priority ?? 'Normal'}>{priorities.map(item => <option key={item}>{item}</option>)}</select></Field>
    </div></details>
    <Field label="Notes"><textarea name="notes" maxLength={4000} defaultValue={session?.notes} /></Field>
    <label className="check-label"><input name="midnight" type="checkbox" defaultChecked={session?.end === 1440} />Ends at midnight</label>
    <label className="check-label"><input name="override" type="checkbox" />Allow study outside my usual hours</label>
    {session && sessionConflicts(planning.sessions).some(({ first, second }) => first.id === session.id || second.id === session.id) && <p className="alert">This session overlaps another block.</p>}
  </DraftForm>
}

export function EventEditor({ event, date, initialSubject, initialCategory, subjects, close, save, remove }: {
  event?: Event; date: string; initialSubject?: string; initialCategory?: Event['category']; subjects: Subject[];
  close: () => void; save: (event: Event) => FormAction; remove?: () => FormAction
}) {
  return <DraftForm title={event ? 'Edit event' : initialCategory === 'Exam' ? 'New exam' : 'New event'} onClose={close} remove={remove} submit={data => {
    const title = value(data, 'title')
    const start = value(data, 'start') ? parseClock(value(data, 'start')) : undefined
    const end = value(data, 'end') ? parseClock(value(data, 'end')) : undefined
    if (!title) return 'Enter an event title.'
    const endsNextDay = data.has('overnight')
    if (endsNextDay && (start === undefined || end === undefined || end >= start)) return 'For an overnight event, enter an end time earlier than the start time.'
    if (end !== undefined && (start === undefined || (!endsNextDay && end <= start))) return 'Enter an end time after the start or select Ends next day.'
    return save({ id: event?.id ?? crypto.randomUUID(), title, date: value(data, 'date'), category: value(data, 'category') as Event['category'], subjectId: value(data, 'subject'), start, end, endsNextDay, description: value(data, 'description') })
  }}>
    <Field label="Event title"><input name="title" required maxLength={120} defaultValue={event?.title} /></Field>
    <div className="form-grid"><Field label="Date"><input name="date" type="date" defaultValue={event?.date ?? date} required /></Field>
      <Field label="Category"><select name="category" aria-label="Category" defaultValue={event?.category ?? initialCategory}>{eventKinds.filter(item => !event || (item === 'Exam') === (event.category === 'Exam')).map(item => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Start time"><input name="start" type="time" defaultValue={event?.start == null ? '' : clock(event.start)} /></Field>
      <Field label="End time"><input name="end" type="time" defaultValue={event?.end == null ? '' : clock(event.end)} /></Field></div>
    {event?.category !== 'Exam' && initialCategory !== 'Exam' && <Field label="Description"><textarea name="description" maxLength={4000} defaultValue={event?.description} /></Field>}
    <label className="check-label"><input name="overnight" type="checkbox" defaultChecked={event?.endsNextDay} />Ends next day</label>
    <SubjectPicker subjects={subjects} initial={event?.subjectId ?? initialSubject} />
  </DraftForm>
}
