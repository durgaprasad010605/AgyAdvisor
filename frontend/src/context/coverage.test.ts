import { describe, it, expect } from 'vitest'
import { linkedLesson, measure } from './coverage'
import { calendarItems, type Lesson, type Planning, type Session } from './planning'

const row:Session={ id:'1',title:'Joins',subjectId:'2',taskId:'',date:'2031-01-06',start:540,end:580,
  complete:false,category:'Academic',status:'Scheduled',planningSource:'subject:2#23' }

describe('topic coverage',()=>{
  it('keeps calendar links and titles from the approved session',()=>{
    const plan={sessions:[row],milestones:[],events:[],tasks:[],subjects:[],skillTargets:{}} as Planning
    expect(calendarItems(plan)).toMatchObject([{id:'1',title:'Joins',date:row.date,origin:'session'}])
  })
  it('credits actual minutes once and excludes missed and cancelled bookings',()=>{
    expect(measure([{...row,complete:true,actualMinutes:12,status:'Completed'}, {...row,status:'Cancelled'}, {...row,status:'Missed'}],40))
      .toMatchObject({actual:12,gap:28,state:'Partial',booked:0})
    expect(measure([row],40)).toMatchObject({gap:0,state:'Scheduled',actual:0})
  })
  it('prefers a stable activity reference over a matching label',()=>{
    expect(linkedLesson(row,{title:row.title,activityId:'other'} as Lesson)).toBe(false)
    expect(linkedLesson(row,{title:'New title',activityId:'23'} as Lesson)).toBe(true)
  })
})
