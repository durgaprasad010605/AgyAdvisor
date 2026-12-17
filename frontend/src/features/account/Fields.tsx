import { cloneElement, isValidElement, useId, useState, type ComponentProps, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { strength } from './validation'

export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  const errorId = useId()
  const field = error && isValidElement<{ 'aria-describedby'?: string; 'aria-invalid'?: boolean }>(children)
    ? cloneElement(children, { 'aria-describedby': errorId, 'aria-invalid': true })
    : children
  return <label className="field"><span>{label}</span>{field}{error && <small id={errorId} className="field-error">{error}</small>}</label>
}

export function PasswordField({ label, error, meter, ...props }: ComponentProps<'input'> & { label: string; error?: string; meter?: string }) {
  const [visible, setVisible] = useState(false)
  const errorId = useId()
  const score = strength(meter ?? '')
  return <div><label className="field" htmlFor={props.id}><span>{label}</span></label>
    <div className="password-input"><input {...props} type={visible ? 'text' : 'password'} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : props['aria-describedby']} />
      <button type="button" className="icon-btn" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
    </div>
    {error && <small id={errorId} className="field-error">{error}</small>}
    {meter && <div className="password-meter"><meter min={0} max={4} low={2} high={3} optimum={4} value={score} aria-label="Password strength" /><small>{score < 2 ? 'Weak' : score < 4 ? 'Fair' : 'Strong'}</small></div>}
  </div>
}
