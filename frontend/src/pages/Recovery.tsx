import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Alert } from '../components/ui'
import { AuthFrame } from '../features/account/AuthFrame'
import { Field, PasswordField } from '../features/account/Fields'
import { email, resetPasswordSchema } from '../features/account/validation'
import { api, errorMessage } from '../services/api'

type CodeResponse = { message: string; expiresIn: number; resendIn: number }
type Challenge = { email: string; expiresAt: number; resendAt: number }
const forgotPath = '/recover/forgot-password'
const verifyPath = '/recover/verify-otp'
const resetPath = '/recover/reset-password'
const successPath = '/recover/success'
const addressSchema = z.object({ email })

async function requestCode(address: string, resend = false): Promise<Challenge> {
  const result = await api<CodeResponse>(resend ? '/auth/resend-otp' : '/auth/forgot-password', 'POST', { email: address })
  const now = Date.now()
  return { email: address, expiresAt: now + result.expiresIn * 1000, resendAt: now + result.resendIn * 1000 }
}

function ForgotForm({ received }: { received: (challenge: Challenge) => void }) {
  const [failure, setFailure] = useState('')
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof addressSchema>>({ resolver: zodResolver(addressSchema) })
  return <AuthFrame title="Forgot your password?" description="Enter your registered email address to request a verification code.">
    <form className="form-stack" noValidate onSubmit={handleSubmit(async values => {
      setFailure('')
      try { received(await requestCode(values.email)) } catch (error) { setFailure(errorMessage(error)) }
    })}>
      <Alert message={failure} />
      <Field label="Email address" error={errors.email?.message}><input type="email" autoComplete="email" aria-invalid={Boolean(errors.email)} {...register('email')} /></Field>
      <button className="btn primary full" disabled={isSubmitting}>{isSubmitting ? 'Requesting code…' : 'Send verification code'}</button>
    </form>
    <p className="auth-switch"><Link to="/login">Back to sign in</Link></p>
  </AuthFrame>
}

function countdown(deadline: number, now: number) {
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000))
  return Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0')
}

function VerifyForm({ challenge, replace, verified, changeEmail }: {
  challenge: Challenge
  replace: (next: Challenge) => void
  verified: (token: string) => void
  changeEmail: () => void
}) {
  const [digits, setDigits] = useState(() => Array<string>(6).fill(''))
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState<'verify' | 'resend' | null>(null)
  const [now, setNow] = useState(Date.now)
  const inputs = useRef<Array<HTMLInputElement | null>>([])
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  function enter(index: number, value: string) {
    const clean = value.replace(/[^0-9]/g, '')
    if (!clean && value) return
    const start = clean.length === 6 ? 0 : index
    const next = [...digits]
    if (!clean) next[start] = ''
    else Array.from(clean.slice(0, 6 - start)).forEach((digit, offset) => { next[start + offset] = digit })
    setDigits(next)
    if (clean) inputs.current[Math.min(5, start + clean.length)]?.focus()
  }

  const [name, domain] = challenge.email.split('@')
  const masked = name.slice(0, 1) + '•••@' + domain
  const expired = now >= challenge.expiresAt
  return <AuthFrame title="Enter your verification code"
    description={'If this address is registered, a six-digit code can arrive at ' + masked + '.'}>
    <form className="form-stack" onSubmit={async event => {
      event.preventDefault()
      if (busy || expired || digits.some(digit => !digit)) return
      setBusy('verify')
      setFailure('')
      try {
        const result = await api<{ token: string }>('/auth/verify-otp', 'POST', { email: challenge.email, code: digits.join('') })
        verified(result.token)
      } catch (error) { setFailure(errorMessage(error)); inputs.current[0]?.focus() }
      finally { setBusy(null) }
    }}>
      <Alert message={failure} />
      <fieldset className="otp-fields" disabled={busy !== null}>
        <legend>Verification code</legend>
        <div className="otp-grid">
          {digits.map((digit, index) => <input key={index} ref={input => { inputs.current[index] = input }}
            inputMode="numeric" autoComplete={index === 0 ? 'one-time-code' : 'off'} aria-label={'Digit ' + (index + 1) + ' of 6'}
            aria-invalid={Boolean(failure)} value={digit} onChange={event => enter(index, event.target.value)}
            onFocus={event => event.target.select()} onPaste={event => {
              event.preventDefault()
              enter(index, event.clipboardData.getData('text'))
            }} onKeyDown={event => {
              if (event.key === 'Backspace' && !digit) inputs.current[index - 1]?.focus()
              if (event.key === 'ArrowLeft') { event.preventDefault(); inputs.current[index - 1]?.focus() }
              if (event.key === 'ArrowRight') { event.preventDefault(); inputs.current[index + 1]?.focus() }
            }} />)}
        </div>
      </fieldset>
      <p className="fine">{expired ? 'Request a new code to continue.' : 'Code window ' + countdown(challenge.expiresAt, now)}</p>
      <button className="btn primary full" disabled={busy !== null || expired || digits.some(digit => !digit)}>{busy === 'verify' ? 'Verifying…' : 'Verify code'}</button>
      <div className="auth-recovery-actions">
        <button type="button" className="btn secondary" onClick={changeEmail} disabled={busy !== null}>Change email</button>
        <button type="button" className="btn secondary" disabled={busy !== null || now < challenge.resendAt} onClick={async () => {
          setBusy('resend')
          setFailure('')
          try { replace(await requestCode(challenge.email, true)); setDigits(Array<string>(6).fill('')) }
          catch (error) { setFailure(errorMessage(error)) }
          finally { setBusy(null) }
        }}>{busy === 'resend' ? 'Requesting…' : now < challenge.resendAt ? 'Resend in ' + countdown(challenge.resendAt, now) : 'Resend code'}</button>
      </div>
    </form>
  </AuthFrame>
}

function ResetForm({ address, token, completed, restart }: {
  address: string; token: string; completed: () => void; restart: () => void
}) {
  const [failure, setFailure] = useState('')
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } =
    useForm<z.infer<typeof resetPasswordSchema>>({ resolver: zodResolver(resetPasswordSchema) })
  return <AuthFrame title="Choose a new password" description="Use at least 12 characters. A passphrase of several words works well.">
    <form className="form-stack" noValidate onSubmit={handleSubmit(async values => {
      setFailure('')
      try { await api('/auth/reset-password', 'POST', { email: address, token, ...values }); completed() }
      catch (error) { setFailure(errorMessage(error)) }
    })}>
      <Alert message={failure} />
      <PasswordField id="reset-password" label="New password" autoComplete="new-password" error={errors.password?.message}
        meter={watch('password', '')} {...register('password')} />
      <PasswordField id="reset-confirm" label="Confirm new password" autoComplete="new-password"
        error={errors.confirmPassword?.message} {...register('confirmPassword')} />
      <button className="btn primary full" disabled={isSubmitting}>{isSubmitting ? 'Resetting password…' : 'Reset password'}</button>
      <button type="button" className="btn secondary" onClick={restart} disabled={isSubmitting}>Request a new code</button>
    </form>
  </AuthFrame>
}

function ResetSuccess() {
  const navigate = useNavigate()
  useEffect(() => {
    const id = window.setTimeout(() => navigate('/login', { replace: true }), 6000)
    return () => window.clearTimeout(id)
  }, [navigate])
  return <AuthFrame title="Password reset complete" description="Your previous sessions have been signed out. Use your new password to sign in.">
    <p className="auth-switch"><Link className="btn primary" to="/login" replace>Back to sign in</Link></p>
  </AuthFrame>
}

export default function RecoveryPage() {
  const navigate = useNavigate()
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [token, setToken] = useState('')
  const [done, setDone] = useState(false)

  function restart() {
    setChallenge(null)
    setToken('')
    setDone(false)
    navigate(forgotPath, { replace: true })
  }

  return <Routes>
    <Route path="forgot-password" element={<ForgotForm received={value => {
      setChallenge(value); setToken(''); setDone(false); navigate(verifyPath)
    }} />} />
    <Route path="verify-otp" element={!challenge ? <Navigate to={forgotPath} replace /> : token ? <Navigate to={resetPath} replace /> :
      <VerifyForm challenge={challenge} replace={setChallenge} changeEmail={restart} verified={value => {
        setToken(value); navigate(resetPath, { replace: true })
      }} />} />
    <Route path="reset-password" element={done ? <Navigate to={successPath} replace /> : challenge && token ?
      <ResetForm address={challenge.email} token={token} restart={restart} completed={() => {
        setToken(''); setChallenge(null); setDone(true); navigate(successPath, { replace: true })
      }} /> : <Navigate to={forgotPath} replace />} />
    <Route path="success" element={done ? <ResetSuccess /> : <Navigate to="/login" replace />} />
    <Route path="*" element={<Navigate to={forgotPath} replace />} />
  </Routes>
}
