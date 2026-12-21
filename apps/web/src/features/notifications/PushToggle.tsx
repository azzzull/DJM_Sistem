import { BellOff, BellRing } from 'lucide-react'
import { useEffect, useState } from 'react'
import { disablePush, enablePush, pushState, PushSetupError } from './notificationsApi'
import type { NotificationsApi, PushState } from './notificationsApi'

const pushText: Record<PushState, string> = {
  on: 'Push aktif di perangkat ini.',
  off: 'Push belum aktif di perangkat ini.',
  denied: 'Izin notifikasi diblokir. Buka pengaturan situs di peramban untuk mengizinkan notifikasi.',
  'install-required': 'Di iPhone/iPad, tambahkan DJM ke Layar Utama (Bagikan → Tambah ke Layar Utama), buka dari ikon itu, lalu aktifkan push. Memerlukan iOS 16.4 atau lebih baru.',
  unsupported: 'Peramban ini tidak mendukung push notification.',
}

export function PushToggle({ api }: { api: NotificationsApi }) {
  const [state, setState] = useState<PushState | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    pushState().then((value) => { if (active) setState(value) }, () => { if (active) setState('unsupported') })
    return () => { active = false }
  }, [])
  async function toggle() {
    setPending(true)
    setError('')
    try {
      if (state === 'on') await disablePush(api)
      else await enablePush(api)
    } catch (failure) {
      setError(failure instanceof PushSetupError ? failure.message
        : !navigator.onLine ? 'Anda sedang offline. Sambungkan internet dan coba lagi.'
        : 'Push gagal diatur. Coba lagi.')
    }
    setState(await pushState().catch(() => 'unsupported' as const))
    setPending(false)
  }
  if (!state) return <p className="field-hint">Memeriksa dukungan push…</p>
  const available = state === 'on' || state === 'off'
  return <div className="settings-row">
    <span className="settings-row__icon" aria-hidden="true">{state === 'on' ? <BellRing size={20} /> : <BellOff size={20} />}</span>
    <div className="min-w-0">
      <strong id="push-label">Push notification di perangkat ini</strong>
      <p className="field-hint" id="push-status" role="status">{pending ? 'Memproses…' : pushText[state]}</p>
      {error && <p role="alert" className="field-error wrap-anywhere">{error}</p>}
    </div>
    {available && <button type="button" role="switch" className="switch" aria-checked={state === 'on'} aria-labelledby="push-label"
      aria-describedby="push-status" disabled={pending} onClick={() => void toggle()}><span className="switch__thumb" /></button>}
  </div>
}
