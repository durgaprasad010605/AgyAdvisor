import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ledger } from '../context/coverage'
import { useWorkspace } from '../hooks/useWorkspace'

export function Coverage(){
  const {planning}=useWorkspace()
  const {academics,career}=useMemo(()=>ledger(planning),[planning])
  if(!academics.length && !career.length) return null
  return <details className="tile coverage">
    <summary>Study time by goal</summary>
    <div className="coverage-groups">{[academics,career].map((rows,i)=>{
      if(!rows.length)return null
      const finished=rows.filter(r=>r.state==='Time completed').length
      const minutes=rows.reduce((sum,r)=>sum+r.gap,0)
      return <section key={i}>
        <h3>{i?'Career practice':'Classes'}</h3>
        <p>{finished} of {rows.length} time goals met</p>
        <progress className="progress-bar" max={rows.length} value={finished} aria-label={i?'Career time goals met':'Class time goals met'}/>
        <small>{rows.filter(r=>r.state==='Partial').length} started · {rows.filter(r=>r.booked>0).length} scheduled</small>
        <small>{minutes?minutes+' min still to plan':'No more time to schedule'}</small>
        <Link className="text-link" to={i?'/career':'/subjects'}>{i?'See milestones':'See subjects'}</Link>
      </section>
    })}</div>
    <small>Mark a topic complete once you understand it.</small>
  </details>
}
