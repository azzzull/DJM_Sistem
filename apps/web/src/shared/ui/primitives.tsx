import { useId } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router'

type ButtonVariant = 'primary' | 'ghost' | 'light' | 'text'
type ButtonStyle = { variant?: ButtonVariant; className?: string }

function buttonClass(variant: ButtonVariant, className: string) {
  return ['button', `button--${variant}`, className].filter(Boolean).join(' ')
}

export function Button({
  type = 'button', variant = 'primary', className = '', ...props
}: ComponentProps<'button'> & ButtonStyle) {
  return <button {...props} type={type} className={buttonClass(variant, className)} />
}

export function ButtonLink({
  variant = 'primary', className = '', ...props
}: ComponentProps<typeof Link> & ButtonStyle) {
  return <Link {...props} className={buttonClass(variant, className)} />
}

export function Input({ className = '', ...props }: ComponentProps<'input'>) {
  return <input {...props} className={`field-control ${className}`} />
}

type FieldControlProps = {
  id: string
  'aria-describedby'?: string
  'aria-invalid'?: true
}

type FormFieldProps = {
  label: string
  labelHidden?: boolean
  labelAction?: ReactNode
  hint?: string
  error?: string
  required?: boolean
  children: (props: FieldControlProps) => ReactNode
}

export function FormLabel({ children, required }: {
  children: ReactNode; required?: boolean
}) {
  return <>{children}{required && <span className="text-brand" aria-hidden="true"> *</span>}</>
}

export function FormField({ label, labelHidden, labelAction, hint, error, required, children }: FormFieldProps) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const fieldLabel = <label htmlFor={id} className={labelHidden ? 'sr-only' : 'field-label'}>
    <FormLabel required={required}>{label}</FormLabel>
  </label>
  return (
    <div className="form-field">
      {labelAction ? <div className="field-heading">{fieldLabel}{labelAction}</div> : fieldLabel}
      {children({
        id,
        'aria-describedby': [hintId, errorId].filter(Boolean).join(' ') || undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {hint && <p id={hintId} className="field-hint">{hint}</p>}
      {error && <p id={errorId} className="field-error" role="alert">{error}</p>}
    </div>
  )
}

export function Card({ className = '', ...props }: ComponentProps<'div'>) {
  return <div {...props} className={`card ${className}`} />
}

export function ProfileAvatar({ name }: { name: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2)
    .map((part) => Array.from(part)[0]).join('').toLocaleUpperCase('id-ID')
  return <span className="avatar" aria-hidden="true">{initials}</span>
}

export function MetricCard({ title, icon: Icon, value, note = 'Belum tersedia', to }: {
  title: string; icon: LucideIcon; value?: number | string; note?: string; to?: string
}) {
  const content = (
    <>
      <div className="metric-label"><span>{title}</span><Icon size={18} aria-hidden="true" /></div>
      <p className={typeof value === 'string' ? 'metric-value metric-value--text' : 'metric-value'} aria-hidden={value === undefined ? true : undefined}>
        {value === undefined ? '—' : value.toLocaleString('id-ID')}
      </p>
      <p className="metric-note">{note}</p>
    </>
  )
  return to ? <Link to={to} className="card metric">{content}</Link> : <Card className="metric">{content}</Card>
}

type BadgeTone = 'neutral' | 'red' | 'green' | 'amber' | 'blue'

export function StatusBadge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`status-badge status-badge--${tone}`}>{children}</span>
}
