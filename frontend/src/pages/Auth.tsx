import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { AuthFrame } from '../features/account/AuthFrame'
import { Alert } from '../components/ui'
import { Field, PasswordField } from '../features/account/Fields'
import { loginSchema, registrationSchema } from '../features/account/validation'
import { useWorkspace } from '../hooks/useWorkspace'
import { errorMessage } from '../services/api'

function LoginForm() {
  const { authenticate } = useWorkspace()
  const [failure, setFailure] = useState('')
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema) })
  return <form className="form-stack" noValidate onSubmit={handleSubmit(async values => {
    setFailure('')
    try { await authenticate('/auth/login', values) } catch (error) { setFailure(errorMessage(error)) }
  })}>
    <Alert message={failure} />
    <Field label="Username or email" error={errors.identifier?.message}><input autoComplete="username" {...register('identifier')} /></Field>
    <PasswordField id="login-password" label="Password" error={errors.password?.message} autoComplete="current-password" {...register('password')} />
    <Link className="text-link auth-forgot" to="/recover/forgot-password">Forgot password?</Link>
    <button className="btn primary full" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'}</button>
  </form>
}

function RegisterForm() {
  const { authenticate } = useWorkspace()
  const [failure, setFailure] = useState('')
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<z.infer<typeof registrationSchema>>({ resolver: zodResolver(registrationSchema) })
  return <form className="form-stack" noValidate onSubmit={handleSubmit(async values => {
    setFailure('')
    try { await authenticate('/auth/register', values) } catch (error) { setFailure(errorMessage(error)) }
  })}>
    <Alert message={failure} />
    <div className="form-grid">
      <Field label="Full name" error={errors.name?.message}><input autoComplete="name" {...register('name')} /></Field>
      <Field label="Phone number" error={errors.phone?.message}><input type="tel" autoComplete="tel" {...register('phone')} /></Field>
      <Field label="Email address" error={errors.email?.message}><input type="email" autoComplete="email" {...register('email')} /></Field>
      <Field label="Username" error={errors.username?.message}><input autoComplete="username" {...register('username')} /></Field>
      <PasswordField id="register-password" label="Password" error={errors.password?.message} autoComplete="new-password" meter={watch('password', '')} {...register('password')} />
      <PasswordField id="register-confirm" label="Confirm password" error={errors.confirmPassword?.message} autoComplete="new-password" {...register('confirmPassword')} />
    </div>
    <p className="fine">Use at least 12 characters. A passphrase of several words works well.</p>
    <button className="btn primary full" disabled={isSubmitting}>{isSubmitting ? 'Creating account…' : 'Create account'}</button>
  </form>
}

export function AuthPage({ signup }: { signup: boolean }) {
  return <AuthFrame wide={signup} title={signup ? 'Create your account' : 'Sign in to AgyAdvisor'}
    description={signup ? 'Set up your account for academic and career planning.' : 'Use your username or email to open your workspace.'}>
    {signup ? <RegisterForm /> : <LoginForm />}
    <p className="auth-switch">{signup ? 'Already have an account?' : 'New to AgyAdvisor?'} <Link to={signup ? '/login' : '/register'}>{signup ? 'Sign in' : 'Create an account'}</Link></p>
  </AuthFrame>
}
