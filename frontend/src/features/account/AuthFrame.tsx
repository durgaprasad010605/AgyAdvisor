import { useEffect, useRef, type ReactNode } from 'react'
import { Moon, Sun } from 'lucide-react'
import { motion, useReducedMotion } from 'framer-motion'
import { Brand } from '../../components/Brand'
import { IntelligenceOrb } from '../../components/IntelligenceOrb'
import { useWorkspace } from '../../hooks/useWorkspace'

export function AuthFrame({ title, description, wide = false, children }: {
  title: string
  description: string
  wide?: boolean
  children: ReactNode
}) {
  const reduced = useReducedMotion()
  const heading = useRef<HTMLHeadingElement>(null)
  const { guestTheme, toggleGuestTheme } = useWorkspace()
  useEffect(() => { heading.current?.focus() }, [title])
  return <main className="auth-layout">
    <aside className="auth-story">
      <Brand />
      <div className="auth-illustration"><IntelligenceOrb /></div>
      <div className="auth-story-copy">
        <h2>Your academic workspace</h2>
        <p>Keep coursework, study plans, and career goals in one place.</p>
      </div>
    </aside>
    <section className="auth-body">
      <div className="auth-topbar">
        <div className="mobile-brand"><Brand /></div>
        <button className="icon-btn auth-theme" type="button" aria-label="Toggle light and dark theme" onClick={toggleGuestTheme}>
          {guestTheme === 'LIGHT' ? <Moon size={18} /> : <Sun size={18} />}
        </button>
      </div>
      <div className={'auth-content' + (wide ? ' registration' : '')}>
        <motion.div key={title} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }}>
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          <p className="muted">{description}</p>
          {children}
        </motion.div>
      </div>
    </section>
  </main>
}
