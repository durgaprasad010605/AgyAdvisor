import { useEffect, useRef, useState } from 'react'
import { Check, LogOut } from 'lucide-react'
import { motion, useReducedMotion } from 'framer-motion'
import { Brand } from '../components/Brand'
import { IntelligenceOrb } from '../components/IntelligenceOrb'
import { Alert } from '../components/ui'
import { AcademicEditor, AvailabilityEditor, CareerEditor, GoalsEditor, ReviewSections, SkillsEditor, sectionDescriptions, sectionTitles } from '../features/profile/Sections'
import { useWorkspace } from '../hooks/useWorkspace'
import { errorMessage } from '../services/api'
import { onboardingSections } from '../types/profile'

export function Onboarding() {
  const { profile, user, finish, logout } = useWorkspace()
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
      <h1 ref={heading} tabIndex={-1}>{busy ? `Preparing your workspace, ${name}` : 'Workspace setup could not finish'}</h1>
      {busy ? <><p role="status">Validating your saved profile and completing onboarding</p><progress aria-label="Workspace initialization in progress" /></> : <>
        <Alert message={failure} />
        <p>Your saved sections are available to review.</p>
        <div className="form-actions"><button type="button" className="btn secondary" onClick={() => { setInitializing(false); setFailure('') }}>Back to review</button><button type="button" className="btn primary" onClick={initialize}>Retry initialization</button></div>
      </>}
    </motion.section>
  </main>
  const sections = [...Object.values(sectionTitles), 'Review and confirm']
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
  return <main className="onboarding-layout">
    <aside className="onboarding-side"><Brand /><div><h2>Welcome, {name}</h2><p>Your progress saves at each step.</p></div>
      <ol>{sections.map((title, index) => <li key={title} className={index === step ? 'current' : index < profile.step ? 'done' : ''} aria-current={step === index ? 'step' : undefined}><span>{index < profile.step ? <><Check size={15} /><span className="sr-only">Saved</span></> : index + 1}</span>{title}</li>)}</ol>
      <button type="button" className="btn secondary side-button" disabled={busy} onClick={leave}><LogOut size={16} /> Sign out</button>
    </aside>
    <section className="onboarding-body">
      <div className="mobile-brand"><Brand /><p className="muted">Welcome, {name}</p></div>
      <div className="onboard-content">
        <p className="eyebrow">Step {step + 1} of {sections.length}</p>
        <progress className="step-progress" value={step + 1} max={sections.length} aria-label="Onboarding progress" />
        <motion.div key={step} initial={reduced ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          <h1 ref={heading} tabIndex={-1}>{sections[step]}</h1><p className="muted">{step === 5 ? 'Review your saved profile before initializing your workspace.' : sectionDescriptions[onboardingSections[step]]}</p>
          <Alert message={failure} />
          {step < 5 ? editors[step] : <>
            <ReviewSections profile={profile} onEdit={index => { if (!busy) { setStep(index); setReviewEdit(true) } }} />
            <div className="form-actions"><button type="button" className="btn secondary" disabled={busy} onClick={() => setStep(4)}>Back</button><button type="button" className="btn primary" disabled={busy} onClick={initialize}>Open my workspace</button></div>
          </>}
        </motion.div>
        <button type="button" className="btn secondary mobile-signout" disabled={busy} onClick={leave}><LogOut size={16} /> Sign out</button>
      </div>
    </section>
  </main>
}
