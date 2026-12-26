import { ArrowLeft } from 'lucide-react'
import { useGoBack } from '../pageHistory'
import { Button, ButtonLink } from './primitives'

/** Panah kembali di samping judul. Labelnya dibaca pembaca layar dan muncul saat kursor di atasnya. */
export function PageBackLink({ to, label }: { to: string; label: string }) {
  const goBack = useGoBack()
  return <ButtonLink className="page-back-link" variant="text" to={to} aria-label={label} title={label} onClick={(event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    goBack(to)
  }}><ArrowLeft size={20} aria-hidden="true" /></ButtonLink>
}

export function PageBackButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <Button className="page-back-link" variant="text" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    <ArrowLeft size={20} aria-hidden="true" /></Button>
}
