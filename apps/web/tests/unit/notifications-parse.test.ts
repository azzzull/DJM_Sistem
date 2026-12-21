import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseNotifications, parseOwnerLinks, safeLink } from '../../src/features/notifications/notificationsParse.ts'

const id = '05300000-0000-4000-a000-000000000001'
const item = { id, kind: 'counter_sale', title: 'Nota penjualan menunggu ACC', body: 'Sari · Rp. 40.000', link: '/kasir?tab=nota&id=' + id,
  created_at: '2026-12-21T03:00:00Z', action_required: true, resolved: false, read: false }

test('tautan notifikasi hanya jalur internal aplikasi', () => {
  assert.equal(safeLink('/servis/' + id), '/servis/' + id)
  assert.equal(safeLink('/kasir?tab=nota&id=' + id), '/kasir?tab=nota&id=' + id)
  for (const unsafe of ['//evil.example/x', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/a b', '/x#y']) {
    assert.equal(safeLink(unsafe), '/', unsafe)
  }
})

test('daftar notifikasi divalidasi dan tautan berbahaya dinetralkan', () => {
  const feed = parseNotifications({ unread: 1, items: [item, { ...item, link: '//evil.example' }] })
  assert.equal(feed.unread, 1)
  assert.equal(feed.items[0]?.link, '/kasir?tab=nota&id=' + id)
  assert.equal(feed.items[1]?.link, '/')
  assert.throws(() => parseNotifications({ unread: -1, items: [] }), /tidak valid/)
  assert.throws(() => parseNotifications({ unread: 0, items: [{ ...item, read: 'no' }] }), /tidak valid/)
  assert.throws(() => parseNotifications({ unread: 0, items: [{ ...item, id: 'x' }] }), /tidak valid/)
})

test('ringkasan kotak masuk Owner menerima nominal kosong untuk sparepart', () => {
  const links = parseOwnerLinks([{ id, kind: 'sparepart', title: 'Sparepart baru', subject: 'SKU · Busi', amount: null, link: '/lainnya', created_at: 'x' }])
  assert.equal(links[0]?.amount, null)
  assert.throws(() => parseOwnerLinks({}), /tidak valid/)
})
