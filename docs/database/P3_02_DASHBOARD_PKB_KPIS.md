# P3-02 · KPI PKB di Dashboard

Dashboard memakai kartu, urutan, komponen dan styling yang sudah disetujui. Definisi mengikuti bagian Dashboard pada PRD dan status kanonik PKB.

| Role | Kartu | Agregasi |
| --- | --- | --- |
| Admin | Mobil masuk | Jumlah PKB pada jendela check-in hari ini di Asia/Jakarta. Waktu mulai inklusif dan awal hari berikutnya eksklusif. PKB yang dibatalkan dikecualikan. Setiap kunjungan PKB dihitung satu kali. |
| Admin | Sedang servis | PKB dengan status `in_progress`, semua tanggal. |
| Admin | Perlu persetujuan | PKB dengan status `awaiting_customer_approval`, semua tanggal. |
| Owner | Servis aktif | PKB dengan status selain `completed` dan `cancelled`, semua tanggal. |

Kartu omzet, persetujuan Owner, stok, dan pengingat oli menjelaskan bahwa sumber masing-masing belum tersambung ke dashboard. RPC ini hanya mengungkap jumlah PKB. Persetujuan estimasi pelanggan terpisah dari persetujuan Owner untuk transaksi.

`public.djm_get_dashboard_pkb_kpis()` membaca role staf aktif di server. Respons Admin memuat `role`, `checked_in_today`, `in_progress`, dan `awaiting_customer_approval`. Respons Owner memuat `role` dan `active`. Kueri agregat berasal dari `djm.service_orders`, dengan hak eksekusi untuk sesi terautentikasi dan penjagaan Owner/Admin di fungsi. Role dan tanggal tidak berasal dari parameter klien.

KPI dan Pekerjaan Terbaru dibaca ulang saat kembali ke dashboard setelah menyimpan PKB, saat tab terlihat kembali, saat jaringan tersambung lagi, dan setiap 60 detik selama dashboard terlihat. Nilai nol berasal dari respons server. Pemuatan, kegagalan, dan sumber belum aktif memakai label masing-masing pada kartu.

## Pekerjaan Terbaru

`public.djm_list_recent_pkb()` pada migration 018 memakai proyeksi dan penjagaan staf dari API PKB. Server memilih paling banyak lima PKB berdasarkan `created_at DESC, id DESC`. Kedua RPC daftar yang sudah ada mengurutkan waktu check-in dan responsnya tidak memuat waktu pembuatan. Tanggal yang ditampilkan tetap tanggal check-in WIB. Baris menampilkan nomor, nama pelanggan, kendaraan dan plat jika tersedia, serta status kanonik. Tautan membuka `/servis/:id` dengan UUID PKB. [Migration 018](../../supabase/migrations/20261123001800_018_dashboard_pkb_kpis.sql) · [Uji SQL](../../supabase/tests/23_dashboard_recent_pkb.sql)

Migration 018 diterapkan ke produksi setelah gerbang rilis lulus. Build frontend memakai `VITE_DJM_DASHBOARD_KPI_API=true` dan `VITE_DJM_DASHBOARD_RECENT_PKB_API=true` bersama `VITE_DJM_PKB_API=true` setelah kedua RPC diverifikasi. [Status migrasi](../../supabase/MIGRATION_STATUS.md#kpi-pkb-di-dashboard--migration-018)
