# P4-02 · Notifikasi terpusat dan push notification (migration 053)

Permintaan pengguna 21 Desember 2026: Owner harus tahu setiap hal yang perlu dikonfirmasi (penawaran, tagihan, pengadaan, barang non-stok, dan lainnya), notifikasi masuk ke push notification, dan klik notifikasi membuka halaman masing-masing. Keputusan pengguna: **penerima Owner dan Admin** (Owner menerima permintaan ACC, Admin menerima keputusan Owner) dan **push lewat Edge Function Supabase**.

File: `supabase/migrations/20261221005300_053_notifications_push.review.sql`, tes `supabase/tests/78_notifications_seed_local.sql` + `supabase/tests/78_notifications_local.sql`, Edge Function `supabase/functions/push-dispatch/index.ts`. Flag web `VITE_DJM_NOTIFICATIONS_API` (memerlukan kasir 051 dan inbox 045).

## Sumber notifikasi

Notifikasi dibuat oleh trigger pada tabel sumber, sehingga RPC yang sudah ada tidak berubah. Penerima adalah semua staf aktif dengan peran tersebut **kecuali pelaku** (`auth.uid()`).

| Sumber | Owner menerima (perlu tindakan) | Admin menerima (keputusan) | Tautan |
|---|---|---|---|
| `pkb_quote_reviews` | Penawaran menunggu ACC | disetujui / dikembalikan | `/servis/<pkb>` |
| `pkb_final_bills` | Tagihan aktual menunggu ACC | disetujui / dikembalikan | `/servis/<pkb>` |
| `counter_sales` | Nota penjualan menunggu ACC | disetujui (siap dibayar) / ditolak | `/kasir?tab=nota&id=<nota>` |
| `procurement_versions` | Pengadaan menunggu ACC | disetujui (anggaran) / ditolak | `/pengadaan/<pengadaan>` |
| `pkb_non_stock_items` | Barang non-stok perlu ACC | disetujui (harga jual) / dibatalkan | Owner `/persetujuan`, Admin `/servis/<pkb>` |
| `pkb_service_price_requests` | Harga jasa perlu ditetapkan | ditetapkan / ditolak | Owner `/persetujuan`, Admin `/servis/<pkb>` |
| `spareparts` (`master_status`) | Sparepart baru menunggu persetujuan | disetujui / ditolak | `/lainnya/master-data/sparepart/<id>` |

Saat Owner memutuskan, notifikasi "perlu tindakan" entitas itu ditandai selesai (`resolved_at`) dan tidak dihitung lagi di lonceng. Trigger penawaran dan nota ditunda sampai akhir transaksi (`CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED`) karena header dibuat sebelum item dan totalnya; nominal dibaca ulang. Item yang sudah menunggu saat 053 dipasang dimasukkan sekali sebagai notifikasi Owner tanpa push.

## RPC

| RPC | Peran | Keterangan |
|---|---|---|
| `djm_list_notifications(p_limit 1–100)` | staf | `{unread, items[{id, kind, title, body, link, created_at, action_required, resolved, read}]}` untuk peran pemanggil |
| `djm_notification_unread_count()` | staf | belum dibaca, belum selesai, 30 hari terakhir |
| `djm_mark_notifications_read(p_ids uuid[] \| null)` | staf | `null` = semua; idempoten |
| `djm_owner_inbox_links()` | Owner | penawaran, tagihan, nota, sparepart yang menunggu (untuk halaman Persetujuan) |
| `djm_owner_inbox_count()` | Owner | diperluas: + penawaran, tagihan, nota, sparepart menunggu |
| `djm_push_public_key()` | staf | kunci publik VAPID (null sebelum Edge Function pertama kali jalan) |
| `djm_save_push_subscription(endpoint, p256dh, auth, user_agent)` | staf | endpoint `https://` saja; perangkat yang berganti akun pindah ke akun baru |
| `djm_delete_push_subscription(endpoint)` | staf | hanya milik sendiri |
| `djm_push_config`, `djm_push_init_vapid`, `djm_push_claim`, `djm_push_report` | **service_role saja** | dipakai Edge Function |

Tabel `djm.notifications`, `notification_reads`, `push_subscriptions`, `push_deliveries`, `push_config` tidak dapat dibaca `anon`/`authenticated`. Kunci privat VAPID dibuat oleh Edge Function dan hanya tersimpan di `djm.push_config`.

## Alur push

1. Trigger memanggil `djm.notify` → baris notifikasi + baris `push_deliveries` per langganan perangkat penerima.
2. Bila `djm.push_config.dispatch_url` terisi dan `pg_net` terpasang, `net.http_post` mengantre panggilan ke Edge Function. pg_net mengirim setelah COMMIT; transaksi yang batal tidak memicu push, dan kegagalan push tidak pernah menggagalkan transaksi.
3. Edge Function `push-dispatch` (tanpa verifikasi JWT; isi permintaan diabaikan, hanya mengirim antrean yang ada) memakai `SUPABASE_SERVICE_ROLE_KEY` bawaan untuk `djm_push_claim` → kirim Web Push (`npm:web-push`, payload `{title, body, link, tag}`) → `djm_push_report`. Status 404/410 menghapus langganan.
4. Service worker (`apps/web/src/app/sw.ts`) menampilkan notifikasi; klik membuka/memfokuskan tab dan menuju `link` (hanya jalur internal).

Antrean gagal dicoba ulang (maksimal 5 kali, umur ≤ 1 hari) pada pemanggilan Edge Function berikutnya; belum ada jadwal pengulangan otomatis (lihat OPEN_DECISIONS).

## Frontend

- Lonceng di topbar/sidebar menampilkan jumlah belum dibaca (poll 60 detik, saat tab aktif, dan saat push diterima).
- Dialog Notifikasi: daftar, klik membuka halaman dan menandai dibaca, "Tandai semua dibaca", tombol aktifkan/matikan push perangkat ini.
- Halaman Persetujuan Owner menambah bagian Penawaran Servis, Tagihan Aktual, Nota Penjualan Langsung, dan Sparepart Baru dengan tombol ke halaman masing-masing.
- iPhone/iPad: push hanya tersedia bila DJM ditambahkan ke Layar Utama dan dibuka dari ikon tersebut (iOS 16.4+).

## Deploy (selesai 21 Desember 2026, lihat MIGRATION_STATUS)

1. Terapkan 053 (memasang `pg_net` bila tersedia).
2. Deploy Edge Function `push-dispatch` dengan `verify_jwt = false`.
3. Isi `djm.push_config.dispatch_url = 'https://ymxaebpmxtsecbdrsfrr.supabase.co/functions/v1/push-dispatch'`, lalu panggil fungsi sekali untuk membuat kunci VAPID.
4. Set `VITE_DJM_NOTIFICATIONS_API` produksi `true` dan rilis frontend.
