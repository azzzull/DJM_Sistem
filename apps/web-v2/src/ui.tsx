import * as Select from '@radix-ui/react-select'
import { Check, ChevronDown } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { parseMoney, rupiah } from './data/format.ts'

export function Button({ variant = 'primary', size, block, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'soft' | 'ghost' | 'text'; size?: 'sm'; block?: boolean }) {
  return <button type="button" {...rest} className={`btn btn-${variant} ${size === 'sm' ? 'btn-sm' : ''} ${block ? 'btn-block' : ''} ${className}`} />
}
export function Badge({ tone = '', children }: { tone?: string; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>
}
export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card card-pad stack ${className}`}>
      {title || action ? <div className="row-between"><h2 className="card-title">{title}</h2>{action}</div> : null}
      {children}
    </section>
  )
}
export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string, invalid: boolean) => ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      {children(id, !!error)}
      {error ? <p className="err" role="alert">{error}</p> : hint ? <p className="hint">{hint}</p> : null}
    </div>
  )
}
export function TextField({ label, value, onChange, hint, error, type = 'text', placeholder, inputMode, required }: {
  label: string; value: string; onChange: (v: string) => void; hint?: string; error?: string; type?: string; placeholder?: string
  inputMode?: 'numeric' | 'tel' | 'text'; required?: boolean
}) {
  return <Field label={label} hint={hint} error={error}>{(id, bad) => <input id={id} className="control" type={type} value={value} placeholder={placeholder} inputMode={inputMode} required={required} aria-invalid={bad} onChange={(e) => onChange(e.target.value)} />}</Field>
}
export function TextArea({ label, value, onChange, hint, placeholder }: { label: string; value: string; onChange: (v: string) => void; hint?: string; placeholder?: string }) {
  return <Field label={label} hint={hint}>{(id) => <textarea id={id} className="control" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}</Field>
}
export function MoneyField({ label, value, onChange, hint, error }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string; error?: string }) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id, bad) => <input id={id} className="control" inputMode="numeric" aria-invalid={bad} placeholder="Rp. 0" value={value === null ? '' : rupiah(value)} onChange={(e) => onChange(parseMoney(e.target.value))} />}
    </Field>
  )
}
export function NumberField({ label, value, onChange, hint, error, min = 0 }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string; error?: string; min?: number }) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id, bad) => <input id={id} className="control" type="number" inputMode="numeric" min={min} aria-invalid={bad} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />}
    </Field>
  )
}

export type Option = { value: string; label: string; hint?: string }
export function SelectField({ label, value, onChange, options, placeholder = 'Pilih…', hint, error, disabled }: {
  label: string; value: string; onChange: (v: string) => void; options: Option[]; placeholder?: string; hint?: string; error?: string; disabled?: boolean
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(id, bad) => (
        <Select.Root value={value || undefined} onValueChange={onChange} disabled={disabled}>
          <Select.Trigger id={id} className="control select-trigger" aria-invalid={bad}>
            <Select.Value placeholder={placeholder} />
            <Select.Icon><ChevronDown size={18} /></Select.Icon>
          </Select.Trigger>
          <Select.Portal>
            <Select.Content className="select-content" position="popper" sideOffset={6}>
              <Select.Viewport>
                {options.map((o) => (
                  <Select.Item key={o.value} value={o.value} className="select-item">
                    <Select.ItemText>{o.label}</Select.ItemText>
                    {o.hint ? <span className="hint">{o.hint}</span> : null}
                    <Select.ItemIndicator style={{ marginInlineStart: 'auto' }}><Check size={16} /></Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.Viewport>
            </Select.Content>
          </Select.Portal>
        </Select.Root>
      )}
    </Field>
  )
}
export function CheckBox({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>
}
export function Radio({ name, label, checked, onChange }: { name: string; label: ReactNode; checked: boolean; onChange: () => void }) {
  return <label className="check"><input type="radio" name={name} checked={checked} onChange={onChange} /><span>{label}</span></label>
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="stepper" aria-label="Langkah">
      {steps.map((s, i) => (
        <li key={s} className="step" data-state={i < current ? 'done' : i === current ? 'now' : 'todo'} aria-current={i === current ? 'step' : undefined}>
          <span className="dot">{i < current ? '✓' : i + 1}</span><span className={`step-label ${i === current ? '' : 'step-label-long'}`}>{s}</span>
        </li>
      ))}
    </ol>
  )
}
export function Progress({ steps, index }: { steps: string[]; index: number }) {
  return (
    <ol className="progress" aria-label="Progres PKB">
      {steps.map((s, i) => (
        <li key={s} className="prog" data-state={i < index ? 'done' : i === index ? 'now' : 'todo'} aria-current={i === index ? 'step' : undefined}>
          <span className="dot">{i < index ? '✓' : i + 1}</span><span>{s}</span>
        </li>
      ))}
    </ol>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children ? <p className="hint">{children}</p> : null}</div>
}

export function Sheet({ open, onClose, title, children, drawer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; drawer?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current; if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} className="sheet" data-drawer={drawer ? 'true' : undefined} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose() }} aria-label={title}>
      {open ? <div className="sheet-panel"><div className="row-between"><h2 className="card-title">{title}</h2><Button variant="text" size="sm" onClick={onClose}>Tutup</Button></div>{children}</div> : null}
    </dialog>
  )
}

const ToastCtx = createContext<(msg: string) => void>(() => undefined)
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const show = useCallback((m: string) => { setMsg(m); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setMsg(null), 3200) }, [])
  return <ToastCtx.Provider value={show}>{children}{msg ? <div className="toast" role="status">{msg}</div> : null}</ToastCtx.Provider>
}
export function PageHead({ eyebrow, title, children, back }: { eyebrow?: string; title: string; children?: ReactNode; back?: ReactNode }) {
  return <header className="page-head">{back}{eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}<h1 className="h1">{title}</h1>{children}</header>
}
