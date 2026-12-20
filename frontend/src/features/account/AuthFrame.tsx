import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Moon, Sun } from 'lucide-react'
import { motion, useReducedMotion } from 'framer-motion'
import { Brand } from '../../components/Brand'
import ascent from '../../styles/ascent.webp'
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
  const {pathname}=useLocation()
  const recovery=pathname.startsWith('/recover/')
  const phase=['forgot-password','verify-otp','reset-password','success'].indexOf(pathname.split('/').at(-1)!)
  return <main className="entry">
    <img src={ascent} alt="" fetchPriority="high" className="entry-art"/>
    <header><Link to="/login"><Brand/></Link>
      <button className="icon-btn" type="button" aria-label="Toggle light and dark theme" onClick={toggleGuestTheme}>
        {guestTheme === 'LIGHT' ? <Moon size={18} /> : <Sun size={18} />}
      </button>
    </header>
    <section className="entry-main">
      <div className={'auth-content' + (wide ? ' registration' : '')}>
        <motion.div key={title} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }}>
          {recovery ? <ol className="progress-rail">{['Email','Code','Password','Done'].map((name,index)=>
            <li key={name} aria-current={index===phase?'step':undefined}>{name}</li>)}</ol>:
            <nav className="entry-tabs" aria-label="Account"><Link to="/login" aria-current={!wide?'page':undefined}>Sign in</Link><Link to="/register" aria-current={wide?'page':undefined}>Create account</Link></nav>}
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          <p className="muted">{description}</p>
          {children}
        </motion.div>
      </div>
      <div className="entry-caption" aria-hidden="true">One day<br/><em>at a time.</em></div>
    </section>
  </main>
}
