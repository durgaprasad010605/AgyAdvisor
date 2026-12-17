import { useEffect, useId, useRef, type ReactNode } from 'react'
import { LayoutGroup, motion, useReducedMotion } from 'framer-motion'
import { spring } from './motion'
import { X, Search, type LucideIcon, Inbox } from 'lucide-react'

export function PageHeader({ label, title, description, actions }: { label?: string; title: string; description: string; actions?: ReactNode }) {
  return <header className="page-header"><div>{label && <p className="eyebrow">{label}</p>}<h1>{title}</h1><p>{description}</p></div>{actions && <div className="page-actions">{actions}</div>}</header>
}

export function Empty({ icon: Icon = Inbox, title, text, children }: { icon?: LucideIcon; title: string; text: string; children?: ReactNode }) {
  return <div className="empty"><span className="empty-art" aria-hidden="true"><svg viewBox="0 0 108 56" fill="none"><path d="M2 28h22l9-15h42l9 15h22M2 28h22l9 15h42l9-15h22" stroke="currentColor" strokeDasharray="2 4" /><circle cx="10" cy="28" r="2" fill="currentColor" /><circle cx="98" cy="28" r="2" fill="currentColor" /></svg><span className="icon-tile"><Icon size={22} /></span></span><h3>{title}</h3><p>{text}</p>{children}</div>
}

export function Alert({ message }: { message: string }) {
  return message ? <div className="alert" role="alert">{message}</div> : null
}

export function PanelHeader({ icon: Icon, children, tone }: { icon?: LucideIcon; children: ReactNode; tone?: 'ai' | 'warning' | 'success' }) {
  return <div className="panel-head">{Icon && <span className={`icon-tile ${tone ?? ''}`}><Icon size={17} aria-hidden="true" /></span>}<h2>{children}</h2></div>
}

export function SearchField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="search-field"><Search size={16} aria-hidden="true" /><input type="search" aria-label={label} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} /></label>
}

export function Badge({ children, tone }: { children: ReactNode; tone?: 'ai' | 'warning' | 'success' }) {
  return <span className={`badge ${tone ?? ''}`}>{children}</span>
}

export function ChoiceTabs<T extends string>({ label, choices, value, onChange }: { label: string; choices: readonly T[]; value: T; onChange: (value: T) => void }) {
  const group = useId()
  const reduced = useReducedMotion()
  return <LayoutGroup id={group}><div className="segmented" role="group" aria-label={label}>{choices.map(choice => <button type="button" key={choice} aria-pressed={choice === value} onClick={() => onChange(choice)}>{choice === value && <motion.span className="tab-highlight" aria-hidden="true" layoutId={reduced ? undefined : 'active-tab'} transition={spring} />}{choice}</button>)}</div></LayoutGroup>
}

export function Dialog({ title, onClose, children, variant = 'center', closeDisabled = false, className = '' }: { title: string; onClose: () => void; children: ReactNode; variant?: 'center' | 'left' | 'right' | 'command'; closeDisabled?: boolean; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  const leaving = useRef(false)
  const heading = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => dialog?.close()
  }, [])

  function close() {
    const dialog = ref.current
    if (!dialog || leaving.current || closeDisabled) return
    leaving.current = true
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { onClose(); return }
    dialog.dataset.closing = 'true'
    const transform = variant === 'left' ? 'translateX(-24px)' : variant === 'right' ? 'translateX(24px)' : 'translateY(6px) scale(.98)'
    void dialog.animate([{ opacity: 1 }, { opacity: 0, transform }], { duration: 140, easing: 'ease-in', fill: 'forwards' }).finished.then(onClose, () => {})
  }

  return <dialog ref={ref} className={`dialog-${variant} ${className}`} aria-labelledby={heading} onCancel={event => { event.preventDefault(); close() }}>
    <header className="dialog-header"><h2 id={heading}>{title}</h2><button className="icon-btn" type="button" aria-label="Close dialog" disabled={closeDisabled} onClick={close}><X size={20} /></button></header>
    {children}
  </dialog>
}

export function Loading() {
  return <div className="loading-screen" aria-label="Loading workspace" role="status"><div className="skeleton" /><div className="skeleton short" /><div className="skeleton panel" /></div>
}
