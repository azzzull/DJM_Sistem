import { ShieldCheck, Wrench } from 'lucide-react'
import { Navigate, useNavigate } from 'react-router'
import { signIn, useSession } from '../data/store.ts'
import { Button } from '../ui.tsx'

export function Login() {
  const session = useSession(); const go = useNavigate()
  if (session) return <Navigate to="/" replace />
  const enter = (role: 'admin' | 'owner') => { signIn({ role, name: role === 'owner' ? 'Owner' : 'Sari' }); go(role === 'owner' ? '/persetujuan' : '/') }
  return (
    <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: '1rem', background: 'linear-gradient(160deg,#fff 40%,#fff1f1)' }}>
      <section className="card card-pad stack" style={{ inlineSize: 'min(26rem,100%)' }}>
        <img src="/djm-512.png" alt="Diant Jaya Motor" style={{ blockSize: '4rem', inlineSize: 'auto', justifySelf: 'start' }} />
        <div><p className="eyebrow">Versi 2 · data contoh</p><h1 className="h1">Masuk</h1><p className="hint">Pilih peran untuk mencoba. Belum terhubung ke database; semua data hanya ada di browser ini.</p></div>
        <Button block onClick={() => enter('admin')}><Wrench aria-hidden />Masuk sebagai Admin / Kasir</Button>
        <Button block variant="ghost" onClick={() => enter('owner')}><ShieldCheck aria-hidden />Masuk sebagai Owner</Button>
      </section>
    </main>
  )
}
