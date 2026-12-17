import { useState } from 'react'
import { weekdays } from '../types/profile'
import type { StudyRequirement } from '../context/planning'

export function readStudyRequirement(data: FormData, prefix = ''): StudyRequirement | undefined {
  const target = String(data.get(prefix + 'target') || '')
  if (!target) return
  return {
    days: Number(data.get(prefix + 'days')), minutes: Number(data.get(prefix + 'minutes')),
    preparedDays: Number(data.get(prefix + 'preparedDays')),
    earliest: String(data.get(prefix + 'earliest') || '') || undefined, target,
    preferredDays: weekdays.filter(day => data.getAll(prefix + 'preferredDays').includes(day)),
    includesExams: data.get(prefix + 'includesExams') !== null,
  }
}

export function StudyRequirementFields({ value, prefix = '', required = false }: {
  value?: StudyRequirement; prefix?: string; required?: boolean
}) {
  const [days, setDays] = useState(value?.days ?? 5)
  const [percent, estimate] = useState('')
  const [minutes, setMinutes] = useState(value?.minutes ?? 45)
  return <fieldset className="form-grid">
    <label>Required study days<input name={prefix + 'days'} type="number" min={1} max={90} value={days} onChange={e => setDays(+e.target.value)} required /></label>
    <label>Minutes per study day<input name={prefix + 'minutes'} type="number" min={15} max={720} value={minutes} onChange={e => setMinutes(+e.target.value)} required /></label>
    {required && <label>Preparation estimate (%)<input type="number" min={0} max={100} placeholder="Optional" value={percent} onChange={e=>estimate(e.target.value)} /></label>}
    {percent==='' ? <label>Study days already completed<input name={prefix + 'preparedDays'} type="number" min={0} max={days} defaultValue={value?.preparedDays ?? 0} /></label>
      : <><input type="hidden" name={prefix+'preparedDays'} value={Math.floor(days*Number(percent)/100)}/><small>Credits {Math.floor(days*Number(percent)/100)} whole study days. Identify known topics separately.</small></>}
    <label>Earliest study date<input name={prefix + 'earliest'} type="date" defaultValue={value?.earliest} /></label>
    <label>Target completion date<input name={prefix + 'target'} type="date" defaultValue={value?.target} required={required} /></label>
    <p>{days * minutes} minutes total</p>
    <label><input name={prefix + 'includesExams'} type="checkbox" defaultChecked={value?.includesExams ?? true} /> Subject effort includes exam preparation</label>
    <details><summary>Preferred study days</summary>{weekdays.map(day => <label key={day}><input type="checkbox" name={prefix + 'preferredDays'} value={day} defaultChecked={value?.preferredDays.includes(day)} />{day.toLowerCase()}</label>)}</details>
  </fieldset>
}

