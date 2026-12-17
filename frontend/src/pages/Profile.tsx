import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Alert, Empty, PageHeader } from '../components/ui'
import { User, GraduationCap, Compass, BookOpen, CalendarDays, Target, Palette, Bell, ShieldCheck, Info, LogOut } from 'lucide-react'
import { Field, PasswordField } from '../features/account/Fields'
import { passwordChangeSchema, personalSchema } from '../features/account/validation'
import { AcademicEditor, AvailabilityEditor, CareerEditor, GoalsEditor, SkillsEditor, label } from '../features/profile/Sections'
import { useWorkspace } from '../hooks/useWorkspace'
import { api, errorMessage } from '../services/api'
import { uiPreview } from '../context/mode'
import type { Settings, User as Student } from '../types/profile'

function PersonalForm({ user }: { user: Student }) {
  const { savePersonal, notify } = useWorkspace()
  const [failure, setFailure] = useState('')
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof personalSchema>>({ resolver: zodResolver(personalSchema), defaultValues: user })
  return <form className="form-stack" noValidate onSubmit={handleSubmit(async values => {
    setFailure('')
    try { await savePersonal(values); notify('Personal information saved') } catch (error) { setFailure(errorMessage(error)) }
  })}>
    <Alert message={failure} />
    <div className="form-grid">
      <Field label="Full name" error={errors.name?.message}><input autoComplete="name" {...register('name')} /></Field>
      <Field label="Phone number" error={errors.phone?.message}><input type="tel" autoComplete="tel" {...register('phone')} /></Field>
      <Field label="Email address" error={errors.email?.message}><input type="email" autoComplete="email" {...register('email')} /></Field>
      <Field label="Username" error={errors.username?.message}><input autoComplete="username" {...register('username')} /></Field>
    </div>
    <div className="form-actions"><button className="btn primary" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Save personal information'}</button></div>
  </form>
}

function PasswordForm() {
  const { notify } = useWorkspace()
  const [failure, setFailure] = useState('')
  const { register, handleSubmit, reset, watch, formState: { errors, isSubmitting } } = useForm<z.infer<typeof passwordChangeSchema>>({ resolver: zodResolver(passwordChangeSchema) })
  return <form className="form-stack" noValidate onSubmit={handleSubmit(async values => {
    setFailure('')
    try { await api('/me/password', 'PUT', values); reset(); notify('Password updated') } catch (error) { setFailure(errorMessage(error)) }
  })}>
    <Alert message={failure} />
    <PasswordField id="current-password" label="Current password" error={errors.currentPassword?.message} autoComplete="current-password" {...register('currentPassword')} />
    <PasswordField id="new-password" label="New password" error={errors.password?.message} autoComplete="new-password" meter={watch('password', '')} {...register('password')} />
    <PasswordField id="confirm-new-password" label="Confirm new password" error={errors.confirmPassword?.message} autoComplete="new-password" {...register('confirmPassword')} />
    <div className="form-actions"><button className="btn primary" disabled={isSubmitting}>{isSubmitting ? 'Updating…' : 'Change password'}</button></div>
  </form>
}

function Preferences({ initial }: { initial: Settings }) {
  const { save, notify } = useWorkspace()
  const [data, set] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const zones = Array.from(new Set(['Asia/Kolkata', initial.timezone, ...Intl.supportedValuesOf('timeZone')])).sort()
  return <form className="form-stack" onSubmit={async e => {
    e.preventDefault()
    setFailure('')
    setBusy(true)
    try { await save('settings', data); if (!uiPreview) notify('Preferences saved') } catch (error) { setFailure(errorMessage(error)) } finally { setBusy(false) }
  }}>
    <Alert message={failure} />
    <div className="form-grid">
      <Field label="Theme"><select value={data.theme} onChange={e => set({ ...data, theme: e.target.value as Settings['theme'] })}>{['SYSTEM', 'LIGHT', 'DARK'].map(value => <option key={value} value={value}>{label(value)}</option>)}</select></Field>
      <Field label="Timezone"><select value={data.timezone} onChange={e => set({ ...data, timezone: e.target.value })}>{zones.map(zone => <option key={zone}>{zone}</option>)}</select></Field>
    </div>
    <div className="form-actions"><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : uiPreview ? 'Apply for preview' : 'Save preferences'}</button></div>
  </form>
}

const icons=[User,GraduationCap,Compass,BookOpen,CalendarDays,Target,Palette,Bell,ShieldCheck,Info]
const tabs = [
  ['personal', 'Personal'], ['academic', 'Academic'], ['career', 'Career'], ['skills', 'Skills'], ['availability', 'Availability'],
  ['goals', 'Learning goals'], ['appearance', 'Appearance'], ['notifications', 'Notifications'], ['security', 'Privacy & security'], ['about', 'About'],
]

export function SettingsPage() {
  const { user, profile, logout, notify, previewPersonal, setPreviewPersonal } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const [signingOut, setSigningOut] = useState(false)
  if (!profile) return null
  const section = tabs.some(([key]) => key === params.get('section')) ? params.get('section') : 'personal'
  const editors = {
    personal: user ? <PersonalForm user={user} /> : <form className="form-stack" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      setPreviewPersonal({ name: String(data.get('name')).trim(), email: String(data.get('email')).trim() })
      notify('Profile draft updated')
    }}><div className="form-grid"><Field label="Display name"><input name="name" defaultValue={previewPersonal.name} maxLength={100} /></Field><Field label="Email address"><input name="email" type="email" defaultValue={previewPersonal.email} /></Field></div><div className="form-actions"><button className="btn primary">Apply for preview</button></div></form>,
    academic: <AcademicEditor initial={profile.academic} />,
    career: <CareerEditor initial={profile.career} />,
    skills: <SkillsEditor initial={profile.skills} />,
    availability: <AvailabilityEditor initial={profile.availability} />,
    goals: <GoalsEditor initial={profile.goals} />,
    appearance: <Preferences key={profile.settings.theme + profile.settings.timezone} initial={profile.settings} />,
    notifications: <Empty title="No reminders configured" text="Deadline and study reminders will appear here when notification delivery is connected." />,
    security: user ? <PasswordForm /> : <Empty title="Account security is inactive" text="Password controls require an authenticated account." />,
    about: <div><h3>Intelligent Academic Advisor Using Agentic AI</h3><p className="muted">AgyAdvisor is a final-year B.Tech Computer Science project for organizing academic commitments and career preparation.</p></div>,
  }
  return <>
    <PageHeader label="Preferences" title="Profile & Settings" description="Manage your account, academic profile, and study preferences." actions={user && <button className="btn secondary" disabled={signingOut} onClick={async () => { setSigningOut(true); try { await logout() } catch (error) { notify(errorMessage(error)) } finally { setSigningOut(false) } }}><LogOut size={16} /> Logout</button>} />
    <div className="settings-layout"><div className="panel tab-strip" role="group" aria-label="Settings sections">{tabs.map(([key, title],i) => {const Icon=icons[i];return <button className="tab" aria-pressed={section === key} key={key} onClick={() => setParams({ section: key })}><Icon size={16}/>{title}</button>})}</div>
    <section className="panel editor-panel">{uiPreview && <p className="fine">Changes reset on refresh. Appearance is stored on this device.</p>}<h2>{tabs.find(([key]) => key === section)?.[1]}</h2>{editors[section as keyof typeof editors]}</section></div>
  </>
}

