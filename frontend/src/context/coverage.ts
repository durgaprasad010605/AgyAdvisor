import type { Lesson, Planning, Session } from './planning'

export function topicId(s:Session) {
  return s.planningSource?.split('#')[1] ?? (s.planningSource?.startsWith('topic:') ? s.planningSource.slice(6) : undefined)
}

export function linkedLesson(s: Session, lesson: Lesson){
  const id=s.planningSource?.split('#')[1]
  return id ? lesson.activityId===id : s.notes===lesson.title || s.title===lesson.title
}

export function measure(sessions: Session[], minutes: number){
  let actual=0, booked=0, missed=false
  for(const s of sessions){
    if(s.status==='Cancelled'||s.status==='Deferred'||s.status==='Needs revision') continue
    if(s.status==='Missed') missed=true
    else if(s.complete) actual+=s.actualMinutes ?? 0
    else booked+=s.plannedMinutes ?? s.end-s.start
  }
  const gap=Math.max(0,minutes-actual-booked)
  return {actual,booked,gap,state:actual>=minutes?'Time completed':actual?'Partial':booked?'Scheduled':missed?'Missed':'Unscheduled'}
}

export function ledger(p:Planning){
  const byTopic=new Map<string,Session[]>()
  const byPhase=new Map<string,Session[]>()
  for(const s of p.sessions){
    const id=s.milestoneId || topicId(s)
    if(!id) continue
    const map=s.milestoneId?byPhase:byTopic
    if(!map.has(id)) map.set(id,[])
    map.get(id)!.push(s)
  }
  const academics=p.subjects.flatMap(s=>s.units.flatMap(u=>u.topics.map(t=>{
    const m=measure(byTopic.get(t.id) || [],t.details?.minutes ?? 30)
    return {...m,gap:t.complete?0:m.gap,confirmed:t.complete,subject:s.id,id:t.id}
  })))
  const career=p.milestones.flatMap(m=>(m.lessons || []).map(l=>{
    const progress=measure((byPhase.get(m.id)||[]).filter(s=>linkedLesson(s,l)),l.minutes)
    return {...progress,gap:m.status==='Completed'?0:progress.gap,confirmed:m.status==='Completed'}
  }))
  return {academics,career}
}

