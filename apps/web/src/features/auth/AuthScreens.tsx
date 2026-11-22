import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { ShieldAlert } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '../../shared/ui/feedback'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Button, Card } from '../../shared/ui/primitives'
import { useAuth } from './AuthProvider'
import type { AuthIssue } from './session-state'

const issueMessages: Record<AuthIssue, string> = {
  offline: 'Anda sedang offline. Sambungkan internet untuk memverifikasi akses.',
  restore: 'Layanan autentikasi belum dapat memulihkan sesi. Coba lagi.',
  timeout: 'Pemeriksaan profil melewati batas waktu. Periksa koneksi dan coba lagi.',
  profile: 'Layanan belum dapat memverifikasi profil staf. Coba lagi.',
  'missing-rpc': 'Fungsi djm_my_profile belum tersedia di proyek ini. Hubungi pengelola sistem, lalu coba lagi.',
}

export function AuthLayout({ title, description, children }: {
  title: string
  description?: string
  children: ReactNode
}) {
  const main = useRef<HTMLElement>(null)
  useEffect(() => { main.current?.focus({ preventScroll: true }) }, [title])
  return (
    <main className="auth-screen" tabIndex={-1} ref={main}>
      <div className="auth-panel">
        <img className="auth-logo" src="/djm-logo-official-reference.jpg" alt="Diant Jaya Motor" />
        <PageHeader title={title} description={description} />
        {children}
      </div>
    </main>
  )
}

export function AuthStatus() {
  const { state, retry, signOut } = useAuth()

  if (state.status === 'unconfigured') {
    return (
      <AuthLayout title="Konfigurasi diperlukan">
        <Card><EmptyState icon={ShieldAlert} title="Supabase belum dikonfigurasi" description="Hubungi pengelola sistem untuk menghubungkan aplikasi ke proyek Supabase." /></Card>
      </AuthLayout>
    )
  }

  if (state.status === 'denied') {
    return (
      <AuthLayout title="Akses ditolak">
        <Card>
          <EmptyState
            icon={ShieldAlert}
            title="Profil staf aktif tidak ditemukan"
            description="Hubungi pengelola akses DJM untuk memeriksa akun Anda."
            action={<Button variant="ghost" onClick={() => void signOut()}>Keluar</Button>}
          />
        </Card>
      </AuthLayout>
    )
  }

  if (state.status === 'error' || state.status === 'logout-error') {
    const logoutFailed = state.status === 'logout-error'
    return (
      <AuthLayout title={logoutFailed ? 'Gagal keluar' : 'Verifikasi akses'}>
        <ErrorState
          title={logoutFailed ? 'Sesi belum bisa diakhiri' : 'Akses belum bisa diverifikasi'}
          description={state.status === 'error' ? issueMessages[state.issue] : 'Coba akhiri sesi ini lagi. Akses aplikasi diblokir sementara.'}
          retryLabel="Coba lagi"
          onRetry={logoutFailed ? () => void signOut() : retry}
          action={state.status === 'error' && <Button variant="text" onClick={() => void signOut()}>Keluar</Button>}
        />
      </AuthLayout>
    )
  }

  const signingOut = state.status === 'signing-out'
  return (
    <AuthLayout title={signingOut ? 'Mengakhiri sesi' : 'Verifikasi akses'}>
      <LoadingState label={signingOut ? 'Sedang keluar…' : state.status === 'checking' ? 'Memverifikasi profil staf…' : 'Memeriksa sesi…'} />
    </AuthLayout>
  )
}
