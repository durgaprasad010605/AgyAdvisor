import { describe, expect, it } from 'vitest'
import { canCheckIn, careerPath, currentMilestone, type Milestone, calendarItems, initialPlanning, removePlanning, sessionConflicts, syllabus, type Planning, type Session, type Subject } from './planning'

const day = '2026-12-04'
const session: Session = { id: 's1', title: 'Study', date: day, start: 540, end: 600, subjectId: 'course', taskId: 'task', complete: false, category: 'Academic' }
const subject: Subject = { id: 'course', title: 'Course', code: '', semester: '', priority: 'Normal', units: [{ id: 'u', title: 'Unit', topics: [
  { id: 't1', title: 'First topic', complete: true }, { id: 't2', title: 'Second topic', complete: false },
] }] }

describe('planning projections', () => {
  it('allows a check-in only after the session ends in the student’s local time', () => {
    const planned: Session = { ...session, status: 'Scheduled', complete: false }
    expect(canCheckIn(planned, day, planned.end-1)).toBe(false)
    expect(canCheckIn(planned, day, planned.end)).toBe(true)
    expect(canCheckIn(planned, '2026-12-05', 0)).toBe(true)
    expect(canCheckIn(planned, '2026-12-03', 1439)).toBe(false)
    expect(canCheckIn({ ...planned, category: 'Break' }, day, planned.end)).toBe(false)
    expect(canCheckIn({ ...planned, complete: true }, day, planned.end)).toBe(false)
    expect(canCheckIn({ ...planned, status: 'Cancelled' }, day, planned.end)).toBe(false)
  })

  it('calculates progress from topic completion', () => {
    expect(syllabus(subject)).toEqual({ total: 2, done: 1 })
  })

  it('identifies actual overlaps and allows adjacent blocks', () => {
    const sessions = [session, { ...session, id: 's2', start: 585, end: 615 }, { ...session, id: 's3', start: 615, end: 660 }, { ...session, id: 's4', date: '2026-12-05' }]
    expect(sessionConflicts(sessions).map(pair => [pair.first.id, pair.second.id])).toEqual([['s1', 's2']])
  })

  it('projects atomic records once and unlinks deleted references without discarding independent drafts', () => {
    const planning: Planning = { ...initialPlanning, subjects: [subject], sessions: [session],
      tasks: [{ id: 'task', title: 'Assignment', date: day, time: '08:00', description: '', effort: 30, priority: 'Normal', status: 'To do', subjectId: subject.id }],
      events: [{ id: 'exam', title: 'Exam', date: day, subjectId: subject.id, category: 'Exam' }] }
    expect(calendarItems(planning).map(item => item.origin)).toEqual(['event', 'task', 'session'])
    const withoutSubject = removePlanning(planning, 'subjects', subject.id)
    expect(calendarItems(withoutSubject).map(item => item.subjectId)).toEqual(['', '', ''])
    const withoutTask = removePlanning(withoutSubject, 'tasks', 'task')
    expect(withoutTask.sessions[0].taskId).toBe('')
    expect(calendarItems(withoutTask).map(item => item.origin)).toEqual(['event', 'session'])
  })
})

it('keeps only the transferred prerequisite chain from a past goal',()=>{
  const unit:Milestone={origin:'advisor',id:'sql',title:'SQL',objective:'',skills:[],concepts:[],practice:[],project:'',criteria:[],prerequisites:[],effort:45,status:'Upcoming',roadmapGoal:'Backend',roadmapDirection:'Backend'}
  const path=careerPath([unit,{...unit,id:'outside'},{...unit,id:'api',prerequisites:['sql']},
    {...unit,id:'client',prerequisites:['api'],roadmapDirection:'Full Stack'}],'Backend','Full Stack')
  expect(path.map(m=>m.id)).toEqual(['sql','api','client'])
  expect(currentMilestone(path)?.id).toEqual('sql')
})
