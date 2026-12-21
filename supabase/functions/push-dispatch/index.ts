// Edge Function push-dispatch (migration 053).
// Dipanggil oleh djm.notify lewat pg_net setelah transaksi COMMIT; isi permintaan diabaikan.
// Fungsi hanya mengirim antrean yang sudah ada di djm.push_deliveries, jadi pemanggil tanpa JWT tidak dapat
// membuat atau mengubah notifikasi. Kunci service role tersedia otomatis di lingkungan Edge Function Supabase.
import webpush from 'npm:web-push@3.6.7'

const url = Deno.env.get('SUPABASE_URL')
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

type Config = { public: string | null; private: string | null; subject: string }
type Delivery = {
  notification_id: string; subscription_id: string; endpoint: string; p256dh: string; auth: string
  title: string; body: string; link: string; tag: string
}
type Report = { notification_id: string; subscription_id: string; ok: boolean; gone?: boolean; error?: string }

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: serviceKey!, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (!response.ok) throw new Error(`${name} ${response.status}`)
  return await response.json() as T
}

let config: Config | null = null
async function vapid(): Promise<Config> {
  if (config?.public && config.private) return config
  config = await rpc<Config>('djm_push_config')
  if (!config.public || !config.private) {
    // Pertama kali: buat pasangan kunci dan simpan; bila instance lain menang, kunci yang tersimpan yang dipakai.
    const keys = webpush.generateVAPIDKeys()
    config = await rpc<Config>('djm_push_init_vapid', { p_public: keys.publicKey, p_private: keys.privateKey })
  }
  return config
}

async function dispatch() {
  const keys = await vapid()
  webpush.setVapidDetails(keys.subject, keys.public!, keys.private!)
  let sent = 0
  let failed = 0
  for (let round = 0; round < 5; round += 1) {
    const batch = await rpc<Delivery[]>('djm_push_claim', { p_limit: 50 })
    if (!batch.length) break
    const reports = await Promise.all(batch.map(async (item): Promise<Report> => {
      const base = { notification_id: item.notification_id, subscription_id: item.subscription_id }
      try {
        await webpush.sendNotification(
          { endpoint: item.endpoint, keys: { p256dh: item.p256dh, auth: item.auth } },
          JSON.stringify({ title: item.title, body: item.body, link: item.link, tag: item.tag }),
          { TTL: 86_400, urgency: 'high', topic: item.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) },
        )
        sent += 1
        return { ...base, ok: true }
      } catch (error) {
        failed += 1
        const status = (error as { statusCode?: number }).statusCode
        return { ...base, ok: false, gone: status === 404 || status === 410, error: `HTTP ${status ?? '-'}` }
      }
    }))
    await rpc('djm_push_report', { p_results: reports })
  }
  return { sent, failed }
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 })
  if (!url || !serviceKey) return new Response('Konfigurasi tidak lengkap', { status: 500 })
  try {
    return Response.json(await dispatch())
  } catch (error) {
    console.error('push-dispatch gagal', error instanceof Error ? error.message : error)
    return new Response('Pengiriman push gagal', { status: 502 })
  }
})
