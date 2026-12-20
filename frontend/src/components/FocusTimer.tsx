import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Pause, Play, RotateCcw, Timer } from 'lucide-react'
import { Dialog } from './ui'
import { useWorkspace } from '../hooks/useWorkspace'

const durations = [25, 45, 60]

// Count down to a wall-clock deadline so background tab throttling cannot extend a session.
function useCountdown() {
  const {notify}=useWorkspace()
  const [minutes, setMinutes]=useState(durations[0])
  const [remaining, setRemaining]=useState(minutes*60)
  const [end, setEnd]=useState(0)
  useEffect(()=>{
    if (!end) return
    const tick=()=>{
      const left=Math.max(0,Math.ceil((end-Date.now())/1000))
      setRemaining(left)
      if (left===0) {
        setEnd(0)
        notify('Focus time complete. Take a break.')
      }
    }
    const interval=window.setInterval(tick,500)
    document.addEventListener('visibilitychange',tick)
    return ()=>{
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange',tick)
    }
  },[end,notify])

  function reset(value:number) {
    setEnd(0)
    setMinutes(value)
    setRemaining(value*60)
  }
  function toggle() {
    if(end) {
      setRemaining(Math.max(0,Math.ceil((end-Date.now())/1000)))
      setEnd(0)
    } else {
      const seconds=remaining || minutes*60
      setRemaining(seconds)
      setEnd(Date.now()+seconds*1000)
    }
  }
  const time=[Math.floor(remaining/60),remaining%60].map(n=>String(n).padStart(2,'0')).join(':')
  return {time,minutes,remaining,reset,toggle,running:!!end,active:!!end || remaining<minutes*60}
}

const ClockContext=createContext<ReturnType<typeof useCountdown> | null>(null)

export function FocusProvider({children}:{children:ReactNode}) {
  return <ClockContext.Provider value={useCountdown()}>{children}</ClockContext.Provider>
}

export function FocusIndicator() {
  const timer=useContext(ClockContext)!
  const [open,setOpen]=useState(false)
  return <>
    {timer.active && <button type="button" className="timer-indicator" onClick={()=>setOpen(true)} aria-label="Open focus timer">
      <Timer size={16}/>{timer.time}
    </button>}
    {open && <Dialog className="focus-dialog" title="Focus timer" onClose={()=>setOpen(false)}>
      <FocusTimer/>
      <p>Keep this tab open. Study progress is recorded separately in your planner.</p>
    </Dialog>}
  </>
}

export function FocusTimer(){
  const {time,minutes,remaining,reset,toggle,running,active}=useContext(ClockContext)!
  const label=running?'Pause':!remaining?'Restart':active?'Resume':'Start focus'
  return <div className="focus-controls">
    <div className="focus-dial">
      <svg viewBox="0 0 160 160" aria-hidden="true">
        {Array.from({length:72},(_,n)=><path key={n}
          transform={'rotate('+n*5+' 80 80)'} d={n%6?'M80 6v9':'M80 4v14'} strokeWidth={n%6?2:2.6}
          strokeLinecap="round" stroke={n<72*remaining/(minutes*60)?'var(--dial)':'var(--border)'}/>)}
      </svg>
      <strong role="timer">{time}</strong>
      <span>{running?'In focus':!remaining?'Complete':active?'Paused':'Minutes'}</span>
    </div>
    <div className="focus-actions">
      <div role="group" aria-label="Focus duration">
        {durations.map(value=><button type="button" key={value} aria-pressed={minutes===value}
          disabled={running || (active && remaining>0)} onClick={()=>reset(value)}>{value}m</button>)}
      </div>
      <button type="button" className="btn primary" onClick={toggle}>
        {running?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}{label}
      </button>
      {active && <button className="timer-reset" type="button" onClick={()=>reset(minutes)}><RotateCcw size={13}/>Reset</button>}
    </div>
  </div>
}
