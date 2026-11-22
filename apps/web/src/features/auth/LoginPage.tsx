import { useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Navigate, useLocation } from 'react-router'
import { Button, Card, FormField, Input } from '../../shared/ui/primitives'
import { useAuth } from './AuthProvider'
import { AuthLayout, AuthStatus } from './AuthScreens'
import { routeAccess } from './session-state'

function loginDestination(state: unknown) {
  const target = typeof state === 'object' && state !== null && 'next' in state ? state.next : null
  if (typeof target !== 'string' || !target.startsWith('/') || target.startsWith('//') || target.includes('\\')) return '/'
  try {
    const resolved = new URL(target, window.location.origin)
    return resolved.origin === window.location.origin && !/^\/masuk\/?$/i.test(resolved.pathname) ? target : '/'
  } catch {
    return '/'
  }
}

export function LoginPage() {
  const { state, signIn } = useAuth()
  const location = useLocation()
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const access = routeAccess(state, Date.now())

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    const email = form.get('email')
    const password = form.get('password')
    if (typeof email !== 'string' || typeof password !== 'string') return
    setPending(true)
    setVisible(false)
    setError(null)
    const message = await signIn(email.trim(), password)
    setError(message)
    setPending(false)
  }

  if (access === 'authenticated') return <Navigate replace to={loginDestination(location.state)} />
  if (access !== 'anonymous') return <AuthStatus />
  const notice = state.status === 'anonymous' ? state.notice : 'ended'

  return (
    <AuthLayout title="Masuk" description="Gunakan akun staf DJM untuk membuka ruang kerja bengkel.">
      <Card className="auth-card">
        {notice && (
          <p className="auth-notice" role="status">
            {notice === 'ended' ? 'Sesi berakhir. Silakan masuk kembali.' : 'Anda sudah keluar dari perangkat ini. Pencabutan sesi di server belum terkonfirmasi.'}
          </p>
        )}
        <form method="post" className="auth-form" onSubmit={submit} aria-busy={pending}>
          <FormField label="Email" required>
            {(props) => <Input {...props} name="email" type="email" autoComplete="username" enterKeyHint="next" spellCheck={false} required />}
          </FormField>
          <FormField label="Kata sandi" required>
            {(props) => (
              <div className="auth-password">
                <Input {...props} name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" enterKeyHint="go" spellCheck={false} autoCapitalize="none" required />
                <Button className="icon-button auth-password-toggle" variant="ghost" aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'} onClick={() => setVisible(!visible)}>
                  {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </Button>
              </div>
            )}
          </FormField>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <Button type="submit" disabled={pending}>{pending ? 'Sedang masuk…' : 'Masuk'}</Button>
        </form>
      </Card>
    </AuthLayout>
  )
}
