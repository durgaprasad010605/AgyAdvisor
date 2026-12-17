import { useMemo } from 'react'
import { ledger } from '../context/coverage'
import { useWorkspace } from '../hooks/useWorkspace'

export function Coverage(){
  const {planning}=useWorkspace()
  const {academics,career}=useMemo(()=>ledger(planning),[planning])
  if(!academics.length && !career.length) return null
  return <details className="tile coverage">
    <summary>Learning coverage · {academics.length} academic topics · {career.length} career activities</summary>
    {[academics,career].map((rows,i)=>rows.length>0 && <div key={i}>
      <h3>{i?'Career activities':'Academic topics'}</h3>
      <p>{rows.filter(r=>r.state==='Time completed').length} with time completed · {rows.filter(r=>r.state==='Partial').length} partial · {rows.filter(r=>r.booked>0).length} scheduled</p>
      <small>{rows.filter(r=>r.gap>0).length} with time remaining to schedule · {rows.reduce((sum,r)=>sum+r.gap,0)} min across all phases</small>
    </div>)}
    <small>Recorded time tracks practice. Confirm learning separately in Subjects or Career Journey.</small>
  </details>
}
