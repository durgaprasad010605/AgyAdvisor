import { useReducedMotion } from 'framer-motion'
import { effort } from '../components/Learning'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, ArrowDown, CalendarRange, ChartNoAxesCombined, Check, Compass } from 'lucide-react'
import { Alert, ChoiceTabs } from '../components/ui'
import { Coverage } from '../components/Coverage'
import { useWorkspace } from '../hooks/useWorkspace'
import { clockInZone, dateKey, duration, fromKey, percentage, shortDate, syllabus, taskTotals, todayKey, weekKeys, type Analytics } from '../context/planning'
import { addDays } from '../utils/dates'
import { uiPreview } from '../context/mode'
import { api, errorMessage } from '../services/api'

const chartTooltip = { background: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 8 }

export default function AnalyticsPage() {
  const reduced = useReducedMotion()
  const { planning, profile } = useWorkspace()
  const [view, setView] = useState<'Study time'|'Learning'|'Tasks & career'>('Study time')
  const [period, setPeriod] = useState<'Day' | 'Week' | 'Month'>('Week')
  const zone = profile?.settings.timezone ?? 'Asia/Kolkata'
  const today = todayKey(zone)
  const totals = taskTotals(planning.tasks, today, clockInZone(zone))
  const completedTopics = planning.subjects.reduce((sum, subject) => sum + syllabus(subject).done, 0)
  const [anchor, setAnchor] = useState(today)
  const monthStart = anchor.slice(0, 7) + '-01'
  const count = new Date(Date.UTC(fromKey(anchor).getUTCFullYear(), fromKey(anchor).getUTCMonth() + 1, 0)).getUTCDate()
  const days = period === 'Day' ? [anchor] : period === 'Week' ? weekKeys(anchor) : Array.from({ length: count }, (_, index) => dateKey(addDays(fromKey(monthStart), index)))
  const range = new URLSearchParams({ from: days[0], through: days.at(-1)! }).toString()
  const [result, setResult] = useState<{ range: string; data?: Analytics; error?: string }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (uiPreview) return
    let current = true
    void api<Analytics>('/workspace/analytics?' + range).then(data => {
      if (current) setResult({ range, data })
    }, error => {
      if (current) setResult({ range, error: errorMessage(error) })
    })
    return () => { current = false }
  }, [range, planning, attempt, zone])
  const server = result?.range === range ? result.data : undefined
  const inPeriod = (date: string) => days.includes(date)
  const sessions = planning.sessions.filter(session => session.category !== 'Break' && session.status !== 'Cancelled')
  const planned = sessions.filter(item => inPeriod(item.date))
  const completed = sessions.filter(item => item.complete && inPeriod(item.completedOn ?? item.date))
  const chart = server ? server.days.map(day => ({ date: shortDate(day.date), planned: day.planned, completed: day.actual }))
    : uiPreview ? days.map(day => ({ date: shortDate(day), planned: duration(planned.filter(item => item.date === day)),
      completed: completed.filter(item => (item.completedOn ?? item.date) === day).reduce((sum, item) => sum + (item.actualMinutes ?? 0), 0) })) : []
  const taskCount = server?.days.reduce((sum, day) => sum + day.completedTasks, 0)
    ?? planning.tasks.filter(task => task.status === 'Completed' && task.completedOn && inPeriod(task.completedOn)).length
  const totalPlanned = chart.reduce((sum, day) => sum + day.planned, 0)
  const totalDone = chart.reduce((sum, day) => sum + day.completed, 0)
  const career = server?.days.reduce((sum, day) => sum + day.careerMinutes, 0) ?? duration(planned.filter(item => item.category === 'Career'))
  const academic = totalPlanned - career
  const actualCareer = completed.filter(s=>s.category === 'Career').reduce((sum,s)=>sum+(s.actualMinutes ?? 0),0)
  const missed = planned.filter(s=>s.status === 'Missed').length
  const partial = planned.filter(s=>s.partial).length
  const activeDays = chart.filter(item => item.completed > 0).length
  const completionRate = server ? percentage(server.days.reduce((sum, day) => sum + day.completed, 0), server.days.reduce((sum, day) => sum + day.eligible, 0))
    : percentage(planned.filter(item => item.complete).length, planned.length)
  const summary = server?.summary ?? planning.summary
  const skills = profile?.skills?.items ?? []
  return <>
    <header className="work-heading"><h1>My <em>progress</em></h1>
      <ChoiceTabs label="Progress reports" choices={['Study time','Learning','Tasks & career']} value={view} onChange={setView}/>
    </header>
    {view==='Study time' && <div className="report-range">
      <ChoiceTabs label="Analytics period" choices={['Day', 'Week', 'Month']} value={period} onChange={setPeriod} />
      <label><CalendarRange size={17} />{shortDate(days[0])}{days.length>1 && ' – '+shortDate(days.at(-1)!)}
        <input type="date" aria-label="Choose a date" value={anchor} onChange={event=>{if(event.target.value)setAnchor(event.target.value)}}/></label>
    </div>}
    {!uiPreview && !server ? result?.range === range && result.error ? <><Alert message={result.error} /><button className="btn secondary" onClick={() => { setResult(undefined); retry(attempt + 1) }}>Try again</button></> : <p role="status">Loading your progress…</p> : <>
    {view==='Study time' && <div className="report-spread">
      <section className="sheet report-main">
        <div className="report-total"><strong>{effort(totalDone)}</strong> studied <span>of {effort(totalPlanned)} planned</span></div><div className="section-line"><h2><ChartNoAxesCombined size={18} /> Minutes per day</h2><span className="chart-legend"><span>Planned</span><span>Completed</span></span></div>
        {totalPlanned || totalDone ? <div className="study-chart"><ResponsiveContainer width="100%" height={260}><BarChart data={chart}><CartesianGrid vertical={false} stroke="var(--border)" /><XAxis dataKey="date" interval="preserveStartEnd" tick={{ fill: 'var(--muted)', fontSize: 11 }} /><YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} width={36} /><Tooltip contentStyle={chartTooltip} itemStyle={{ color: 'var(--text)' }} cursor={{ fill: 'var(--pale)' }} /><Bar dataKey="planned" name="Planned" fill="var(--accent)" radius={[3, 3, 0, 0]} isAnimationActive={!reduced} animationDuration={230} /><Bar dataKey="completed" name="Studied" fill="var(--intelligence)" radius={[3, 3, 0, 0]} isAnimationActive={!reduced} animationDuration={230} /></BarChart></ResponsiveContainer></div> :
          <div className="chart-placeholder"><ArrowDown size={21} /><p>Schedule a study session and mark it complete to see your consistency here.</p><Link className="text-link" to="/planner">Open study planner</Link></div>}
        <p className="fine">Check in after a session to count your study time.</p>
      </section>
      <section className="sheet report-details">
        <div className="report-circle" style={{'--done':completionRate+'%'} as React.CSSProperties}><strong>{completionRate}%</strong><small>Sessions done</small></div>
        <dl><div><dt>Days studied</dt><dd>{activeDays} of {days.length}</dd></div><div><dt>Tasks done</dt><dd>{taskCount}</dd></div>
          <div><dt>Partly done</dt><dd>{partial}</dd></div><div><dt>Missed</dt><dd>{missed}</dd></div></dl>
        </section>
      <section className="sheet report-days"><div className="section-line"><h2><Activity size={18} /> Study days</h2><span className="fine">Minutes studied</span></div>
        <div className="activity-grid" aria-label="Learning activity heatmap">{chart.map((item, index) => <span key={days[index]} title={`${item.date}: ${item.completed} minutes`} aria-label={`${item.date}: ${item.completed} minutes`} role="img" style={{ '--heat': item.completed ? Math.min(item.completed / 120, 1) : 0 } as React.CSSProperties}>{fromKey(days[index]).getUTCDate()}</span>)}</div>
        <p>{effort(Math.max(0,totalDone-actualCareer))} for classes · {effort(actualCareer)} for career</p>
      </section>
      <section className="sheet report-days">
        <h3>Planned time</h3><p className="muted">{totalPlanned ? `${academic} min academic · ${career} min career` : 'No scheduled study in this period.'}</p>
        {totalPlanned > 0 && <progress className="progress-bar distribution-bar" value={career} max={totalPlanned} aria-label="Career share of planned study" />}
      </section>
      </div>}
      {view==='Learning' && <><Coverage/><section className="sheet report-days"><h2><Check size={18} /> Subjects</h2><p className="muted">{summary?.subjects ?? planning.subjects.length} subjects · {summary?.completedTopics ?? completedTopics} completed topics{summary ? ` · ${summary.syllabusPercentage}% complete` : ''}</p>
        {planning.subjects.length ? <ul className="syllabus-report">{planning.subjects.map(subject => { const progress = syllabus(subject); return <li key={subject.id}><Link className="text-link" to={`/subjects?subject=${subject.id}`}>{subject.title}</Link><span>{progress.done} / {progress.total} topics</span><small>{percentage(progress.done, progress.total)}%</small>{progress.total > 0 && <progress className="progress-bar" value={progress.done} max={progress.total} aria-label={subject.title + ' completion'} />}</li> })}</ul> : <p className="inline-state">Add subjects and mark syllabus topics complete to see progress.</p>}
      </section>
      </>}
      {view==='Tasks & career' && <div className="report-spread"><section className="sheet report-days"><h2>Task progress</h2><p>{summary?.completedTasks ?? totals.completed} completed · {summary?.pendingTasks ?? totals.pending} pending · {summary?.overdueTasks ?? totals.overdue} overdue</p><p>{summary?.taskPercentage ?? totals.percentage}% complete</p><Link className="text-link" to="/tasks">Open tasks</Link></section>
      <section className="sheet report-days"><h2><Compass size={18} /> Career progress</h2><p className="muted">{skills.length ? `${skills.filter(skill => skill.status === 'COMPLETED').length} of ${skills.length} recorded skills marked complete.` : 'No skills recorded.'}</p><p className="muted">{planning.milestones.length ? `${summary?.completedMilestones ?? planning.milestones.filter(item => item.status === 'Completed').length} of ${planning.milestones.length} milestones complete.` : 'No milestones recorded.'}</p> {!!planning.milestones.length && <progress className="progress-bar" aria-label="Milestones completed" value={planning.milestones.filter(m=>m.status==='Completed').length} max={planning.milestones.length}/>}<Link className="text-link" to="/career">View career path</Link></section>
    </div>}</>}
  </>
}
