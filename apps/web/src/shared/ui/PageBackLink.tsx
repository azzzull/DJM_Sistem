import { ArrowLeft } from 'lucide-react'
import { ButtonLink } from './primitives'

export function PageBackLink({ to, children }: { to: string; children: string }) {
  return <ButtonLink className="page-back-link" to={to} variant="text">
    <ArrowLeft size={16} aria-hidden="true" />{children}
  </ButtonLink>
}
