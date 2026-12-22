import { useEffect, useRef, useState } from 'react'
import { Check, LogOut, Moon, Sun } from 'lucide-react'
import { motion, useReducedMotion } from 'framer-motion'
import { Brand } from '../components/Brand'
import { IntelligenceOrb } from '../components/IntelligenceOrb'
import { Alert } from '../components/ui'
import { AcademicEditor, AvailabilityEditor, CareerEditor, GoalsEditor, ReviewSections, SkillsEditor, sectionDescriptions, sectionTitles } from '../features/profile/Sections'
import { useWorkspace } from '../hooks/useWorkspace'
import { errorMessage } from '../services/api'
import { onboardingSections } from '../types/profile'

export function Onboarding() {
  const { profile, user, finish, logout, save, toggleGuestTheme } = useWorkspace()
  const [step, setStep] = useState(profile?.step ?? 0)
  const [reviewEdit, setReviewEdit] = useState(false)
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [initializing, setInitializing] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const reduced = useReducedMotion()
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [step, initializing])
  if (!profile || !user) return null
  const name = user.name.trim().split(/\s+/)[0]
  async function initialize() {
    setFailure('')
    setInitializing(true)
    setBusy(true)
    try { await finish() }
    catch (error) { setFailure(errorMessage(error)) }
    finally { setBusy(false) }
  }
  async function switchTheme() {
    if (!profile) return
    if (profile.settings.theme === 'SYSTEM') return toggleGuestTheme()
    setBusy(true)
    try {
      await save('settings', { ...profile.settings, theme: profile.settings.theme === 'LIGHT' ? 'DARK' : 'LIGHT' })
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setBusy(false) }
  }
  async function leave() {
    setFailure('')
    setBusy(true)
    try { await logout() }
    catch (error) { setFailure(errorMessage(error)) }
    finally { setBusy(false) }
  }
  if (initializing) return <main className="workspace-initialization">
    <Brand />
    <motion.section initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} className="initialization-card" aria-busy={busy}>
      <IntelligenceOrb variant="dashboard" />
      <h1 ref={heading} tabIndex={-1}>{busy ? `Getting things ready, ${name}` : 'We couldn’t finish setup'}</h1>
      {busy ? <><p role="status">Saving your details…</p><progress aria-label="Workspace initialization in progress" /></> : <>
        <Alert message={failure} />
        <p>Your saved sections are available to review.</p>
        <div className="form-actions"><button type="button" className="btn secondary" onClick={() => { setInitializing(false); setFailure('') }}>Back to review</button><button type="button" className="btn primary" onClick={initialize}>Try again</button></div>
      </>}
    </motion.section>
  </main>
  const sections = [...Object.values(sectionTitles), 'Review']
  const navigation = {
    next: () => { setStep(reviewEdit ? 5 : step + 1); setReviewEdit(false); setFailure('') },
    back: step > 0 || reviewEdit ? () => { setStep(reviewEdit ? 5 : step - 1); setReviewEdit(false); setFailure('') } : undefined,
    exit: logout,
  }
  const editors = [
    <AcademicEditor initial={profile.academic} {...navigation} />,
    <CareerEditor initial={profile.career} {...navigation} />,
    <SkillsEditor initial={profile.skills} {...navigation} />,
    <AvailabilityEditor initial={profile.availability} {...navigation} />,
    <GoalsEditor initial={profile.goals} {...navigation} />,
  ]
  return <main className="welcome">
    <header><Brand/><div className="page-actions">
      <button className="icon-btn" type="button" aria-label="Toggle light and dark theme" disabled={busy} onClick={switchTheme}>
        <Moon className="setup-moon" size={18}/><Sun className="setup-sun" size={18}/>
      </button>
      <button type="button" className="btn secondary" disabled={busy} onClick={leave}><LogOut size={16}/> Sign out</button></div></header>
    <div className="onboard-content">
      <ol className="welcome-track">{sections.map((title,index)=>
        <li key={title} aria-current={step===index?'step':undefined} data-done={index<profile.step}>
          <span>{index<profile.step?<Check size={16}/>:index+1}</span>{title}
        </li>)}</ol>
      <section className="welcome-step">
        <p className="section-label">{name} · Step {step+1} of {sections.length}</p>
        <motion.div key={step} initial={reduced ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          <h1 ref={heading} tabIndex={-1}>{sections[step]}</h1><p className="muted">{step === 5 ? 'Check your details. You can edit them later in Settings.' : sectionDescriptions[onboardingSections[step]]}</p>
          <Alert message={failure} />
          {step < 5 ? editors[step] : <>
            <ReviewSections profile={profile} onEdit={index => { if (!busy) { setStep(index); setReviewEdit(true) } }} />
            <div className="form-actions"><button type="button" className="btn secondary" disabled={busy} onClick={() => setStep(4)}>Back</button><button type="button" className="btn primary" disabled={busy} onClick={initialize}>See my day</button></div>
          </>}
        </motion.div>
      </section>
    </div>
  </main>
}
