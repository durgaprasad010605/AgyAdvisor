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
  return <fieldset className="form-grid study-requirement">
    <label>Study days<input name={prefix + 'days'} type="number" min={1} max={90} value={days} onChange={e => setDays(+e.target.value)} required /></label>
    <label>Minutes a day<input name={prefix + 'minutes'} type="number" min={15} max={720} value={minutes} onChange={e => setMinutes(+e.target.value)} required /></label>
    <label>Finish by<input name={prefix + 'target'} type="date" defaultValue={value?.target} required={required} /></label>
    <p className="study-budget">Total study time<strong>{Math.floor(days*minutes/60)}h {days*minutes%60}m</strong></p>
    <details className="requirement-extras" open={!!(value?.preparedDays || value?.earliest || value?.preferredDays?.length || value?.includesExams===false)}>
      <summary>Days, progress & exams</summary>
      <div className="form-grid">
    {required && <label>Already studied (%)<input type="number" min={0} max={100} placeholder="Optional" value={percent} onChange={e=>estimate(e.target.value)} /></label>}
    {percent==='' ? <label>Days finished<input name={prefix + 'preparedDays'} type="number" min={0} max={days} defaultValue={value?.preparedDays ?? 0} /></label>
      : <><input type="hidden" name={prefix+'preparedDays'} value={Math.floor(days*Number(percent)/100)}/><small>Credits {Math.floor(days*Number(percent)/100)} whole study days. Identify known topics separately.</small></>}
    <label>Start from<input name={prefix + 'earliest'} type="date" defaultValue={value?.earliest} /></label>
    <label><input name={prefix + 'includesExams'} type="checkbox" defaultChecked={value?.includesExams ?? true} /> Include exam prep</label>
    <details><summary>Preferred study days</summary>{weekdays.map(day => <label key={day}><input type="checkbox" name={prefix + 'preferredDays'} value={day} defaultChecked={value?.preferredDays.includes(day)} />{day.toLowerCase()}</label>)}</details>
      </div>
    </details>
  </fieldset>
}

