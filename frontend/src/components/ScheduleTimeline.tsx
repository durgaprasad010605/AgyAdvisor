import { useRef, useState, type PointerEvent } from 'react'
import { motion } from 'framer-motion'
import { Check, GripHorizontal, Plus } from 'lucide-react'
import { clock } from '../context/planning'

export type TimelineBlock = { id: string; title: string; date: string; start: number; end: number; category: string; complete?: boolean; conflict?: boolean }

function arrange(blocks: TimelineBlock[]) {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || a.end - b.end)
  const result: { block: TimelineBlock; lane: number; lanes: number }[] = []
  let group: typeof result = []
  let ends: number[] = []
  function flush() {
    result.push(...group.map(item => ({ ...item, lanes: ends.length })))
    group = []
    ends = []
  }
  for (const block of sorted) {
    if (ends.length && ends.every(end => end <= block.start)) flush()
    const available = ends.findIndex(end => end <= block.start)
    const lane = available < 0 ? ends.length : available
    ends[lane] = block.end
    group.push({ block, lane, lanes: 1 })
  }
  flush()
  return result
}

export function ScheduleTimeline({ days, from, until, blocks, today, now, select, create, change, complete }: {
  days: string[]; from: number; until: number; blocks: TimelineBlock[]; today?: string; now?: number
  select: (block: TimelineBlock) => void; create?: (date: string, time: number) => void
  change?: (block: TimelineBlock, date: string, start: number, end: number) => void
  complete?: (block: TimelineBlock) => void
}) {
  const operation = useRef<{ block: TimelineBlock; resize: boolean; x: number; y: number; dayWidth: number } | null>(null)
  const [ghost, setGhost] = useState<TimelineBlock | null>(null)
  const unit = 1.35
  const hours = Array.from({ length: Math.ceil((until - from) / 60) }, (_, index) => from + index * 60)
  const order = new Map(blocks.map((block, index) => [block.id, index]))
  const shown = blocks.map(block => ghost?.id === block.id ? { ...ghost, date: block.date } : block)

  function begin(event: PointerEvent<HTMLButtonElement>, block: TimelineBlock, resize: boolean) {
    if (!change || event.button !== 0) return
    const dayWidth = event.currentTarget.closest('.timeline-day')?.getBoundingClientRect().width ?? 1
    operation.current = { block, resize, x: event.clientX, y: event.clientY, dayWidth }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function position(event: PointerEvent<HTMLButtonElement>) {
    const drag = operation.current
    if (!drag) return null
    const { block, resize, x, y, dayWidth } = drag
    const delta = Math.round((event.clientY - y) / unit / 15) * 15
    const targetDay = Math.min(days.length - 1, Math.max(0, days.indexOf(block.date) + Math.round((event.clientX - x) / dayWidth)))
    if (resize) return { ...block, end: Math.min(1439, Math.max(block.start + 15, block.end + delta)) }
    const length = block.end - block.start
    const start = Math.max(0, Math.min(1439 - length, block.start + delta))
    return { ...block, date: days[targetDay], start, end: start + length }
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const next = position(event)
    const original = operation.current?.block
    operation.current = null
    setGhost(null)
    if (next && original && change && (next.start !== original.start || next.end !== original.end || next.date !== original.date)) change(original, next.date, next.start, next.end)
    else if (original) select(original)
  }

  return <div className="timeline-scroll" tabIndex={0} aria-label="Study timeline">
    <div className="schedule-timeline" style={{ gridTemplateColumns: `54px repeat(${days.length}, minmax(${days.length > 1 ? 83 : 0}px, 1fr))` }}>
      <div className="timeline-clock-head">Time</div>{days.map(day => <div className="timeline-day-head" key={day}>{new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T00:00:00Z'))}</div>)}
      <div className="timeline-clock">{hours.map(hour => <div key={hour} style={{ height: 60 * unit }}>{clock(hour)}</div>)}</div>
      {days.map(day => <div className="timeline-day" key={day} data-drag-target={ghost?.date === day} style={{ height: hours.length * 60 * unit }}>
        {hours.map(hour => create ? <button className="timeline-slot" key={hour} style={{ height: 60 * unit }} aria-label={`Add at ${clock(hour)} on ${day}`} onClick={() => create(day, hour)}><Plus size={14} /></button> : <div className="timeline-slot" key={hour} style={{ height: 60 * unit }} />)}
        {today === day && now !== undefined && now >= from && now < until && <div className="now-line" style={{ top: (now - from) * unit }} aria-label={'Current time ' + clock(now)} />}
        {arrange(shown.filter(block => block.date === day && block.end > from && block.start < until)).sort((a, b) => order.get(a.block.id)! - order.get(b.block.id)!).map(({ block, lane, lanes }) => {
          const selected = ghost?.id === block.id
          const source = blocks.find(item => item.id === block.id) ?? block
          return <motion.div className="timeline-block" key={block.id} data-kind={block.category} data-conflict={block.conflict} data-dragging={selected} data-complete={block.complete}
            initial={{ opacity: .6 }} animate={{ opacity: 1 }} style={{ top: (Math.max(from, block.start) - from) * unit, height: Math.max(20, (Math.min(until, block.end) - Math.max(from, block.start)) * unit), left: `calc(${lane * 100 / lanes}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}>
            <button className="timeline-block-title" title={source.title} onClick={() => select(source)} aria-label={`${source.title}, ${clock(source.start)} to ${clock(source.end)}, ${source.category}`}>
              <strong>{block.title}</strong>{block.end-block.start>=40 && <small>{clock(block.start)} · {clock(block.end)} · {block.category}</small>}
            </button>
            {complete && <button className="timeline-complete" role="checkbox" aria-checked={!!block.complete} aria-label={'Complete ' + block.title} onClick={() => complete(source)}>{block.complete ? <Check size={13} /> : '○'}</button>}
            {change && <><button className="timeline-drag" aria-label={'Move ' + block.title + ' using editor'} title="Drag to move, or click to edit" onPointerDown={event => begin(event, source, false)} onPointerMove={event => { const next = position(event); if (next) setGhost(next) }} onPointerUp={finish} onPointerCancel={() => { operation.current = null; setGhost(null) }} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') select(source) }}><GripHorizontal size={13} /></button>
            <button className="timeline-resize" aria-label={'Resize ' + block.title + ' using editor'} title="Drag to resize, or click to edit" onPointerDown={event => begin(event, source, true)} onPointerMove={event => { const next = position(event); if (next) setGhost(next) }} onPointerUp={finish} onPointerCancel={() => { operation.current = null; setGhost(null) }} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') select(source) }} /></>}
          </motion.div>
        })}
      </div>)}
    </div>
  </div>
}
