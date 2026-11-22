export type SupabaseConfig = { url: string; key: string }

function isAnonKey(key: string) {
  const jwt = /^[\w-]+\.([\w-]+)\.[\w-]+$/.exec(key)
  if (!jwt?.[1]) return false
  try {
    const payload: unknown = JSON.parse(atob(jwt[1].replace(/-/g, '+').replace(/_/g, '/')))
    return typeof payload === 'object' && payload !== null && 'role' in payload && payload.role === 'anon'
  } catch {
    return false
  }
}

export function readSupabaseConfig(env: Record<string, string | undefined>): SupabaseConfig | null {
  const url = env.VITE_SUPABASE_URL?.trim()
  const publishable = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  const anon = env.VITE_SUPABASE_ANON_KEY?.trim()

  if ((publishable && !/^sb_publishable_[\w-]+$/.test(publishable)) || (anon && !isAnonKey(anon))) {
    throw new Error('Konfigurasi Supabase harus menggunakan publishable key atau legacy anon key pada variabel yang sesuai.')
  }
  const key = publishable || anon
  if (!url || !key) return null

  const parsed = URL.parse(url)
  const loopback = parsed && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  if (!parsed || (parsed.protocol !== 'https:' && !(loopback && parsed.protocol === 'http:')) ||
    parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('VITE_SUPABASE_URL harus berupa origin HTTPS proyek Supabase atau origin HTTP lokal.')
  }
  return { url: parsed.origin, key }
}
