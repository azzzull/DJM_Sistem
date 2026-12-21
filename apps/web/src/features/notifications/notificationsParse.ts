// Validasi respons RPC notifikasi (modul murni agar dapat diuji unit).
export type AppNotification = {
  id: string; kind: string; title: string; body: string; link: string; created_at: string
  action_required: boolean; resolved: boolean; read: boolean
}
export type NotificationFeed = { unread: number; items: AppNotification[] }
export type OwnerLink = { id: string; kind: string; title: string; subject: string; amount: string | null; link: string; created_at: string }

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const invalid = () => { throw new Error('Respons notifikasi tidak valid.') }
const text = (value: unknown) => typeof value === 'string' ? value : invalid()
const flag = (value: unknown) => typeof value === 'boolean' ? value : invalid()
const id = (value: unknown) => idPattern.test(text(value)) ? value as string : invalid()

/** Hanya jalur internal aplikasi; tautan lain (termasuk //host) ditolak agar klik notifikasi tidak keluar dari DJM. */
export function safeLink(value: unknown) {
  const link = text(value)
  return /^\/(?![/\\])[A-Za-z0-9/_?=&.-]*$/.test(link) ? link : '/'
}

function rows(value: unknown) {
  if (!Array.isArray(value)) invalid()
  return (value as unknown[]).map((item) => item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : invalid())
}

export function parseNotifications(data: unknown): NotificationFeed {
  if (!data || typeof data !== 'object' || Array.isArray(data)) invalid()
  const row = data as Record<string, unknown>
  const unread = row.unread
  if (typeof unread !== 'number' || !Number.isSafeInteger(unread) || unread < 0) invalid()
  return {
    unread: unread as number,
    items: rows(row.items).map((item) => ({ id: id(item.id), kind: text(item.kind), title: text(item.title), body: text(item.body),
      link: safeLink(item.link), created_at: text(item.created_at), action_required: flag(item.action_required),
      resolved: flag(item.resolved), read: flag(item.read) })),
  }
}

export function parseOwnerLinks(data: unknown): OwnerLink[] {
  return rows(data).map((item) => ({ id: id(item.id), kind: text(item.kind), title: text(item.title), subject: text(item.subject),
    amount: item.amount === null || item.amount === undefined ? null : text(item.amount), link: safeLink(item.link),
    created_at: text(item.created_at) }))
}
