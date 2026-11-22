# Open Decisions & Test Gates

## Kebijakan yang belum diputuskan oleh Owner

- Approval wajib untuk nota penjualan cash/tunai atau boleh langsung diterbitkan?
- Setelah kwitansi direvisi atau ditolak, bagaimana penghitungan barang yang sudah dipasang dan barang yang masih di gudang?
- Apakah payment menerima DP/parsial, dan kapan administrasi menganggap tagihan lunas?
- Definisi omzet harian: berdasarkan transaksi yang diterbitkan atau penerimaan uang hari itu? Dashboard owner perlu **dua angka berbeda** sampai definisi final dikunci.
- Apakah 'purchase order part' merupakan **laporan pembelian part** atau dokumen PO formal? Saat ini pembelian langsung tidak mewajibkan PO.
- Tanggal stock opname rutin dan batas selisih yang memerlukan pemeriksaan ulang.
- Syarat komitmen customer tracking bonus untuk masuk fase 1.

## Automated testing yang wajib sebelum production

| Area | Setup / tindakan | Kondisi yang harus lulus |
|---|---|---|
| Akses | Admin memanggil RPC owner-only | Ditolak di database |
| Role | Akun tanpa staff_profiles login | Semua RPC internal ditolak |
| Harga | Admin manipulasi selling_price lewat DevTools | Ditolak, harga tetap |
| RLS | Anon/authenticated `select/insert/update` langsung ke djm tables | Ditolak / schema tidak terekspos |
| Mutasi | Dua transaksi mengambil sisa 1 barang secara bersamaan | Hanya satu sukses; stok >= 0 |
| Double-submit | Invoice diajukan dua kali atau client retry | Stok keluar tepat sekali |
| Penolakan invoice | Owner mengembalikan invoice sesudah barang dipasang | Tidak terjadi restock otomatis |
| Revisi invoice | Qty berubah sesudah dikomit | Wajib flow koreksi eksplisit, tidak edit diam-diam |
| Opname | Stok berubah saat sedang menunggu approval | Owner mendapat peringatan recount; no overwrite |
| Pembelian langsung | Sparepart dari toko luar dipakai pada satu WO | Tidak menambah saldo gudang |
| Jasa luar | Jasa bubut dicatat sebagai pembelian | Tidak memengaruhi stok |
| Kendaraan | Plat berganti / kendaraan dijual | Histori kendaraan tetap di UUID sama; privasi pemilik lama |
| Oli | 19 Nov 2026 +6 bulan | Due = 19 Mei 2027 |
| Oli | 31 Agustus +6 bulan | Penyesuaian akhir Februari benar |
| Oli | no_response + snooze 6 bulan | `actual_date` dan `maintenance_due_at` tetap |
| Oli | Servis terbaru datang setelah snooze | Snooze lama hilang, due baru aktif |
| Oli | Duplicate request oli | Satu event dan satu jadwal |
| Oli | Event lama dikoreksi/void | Schedule dihitung ulang dari event valid terbaru |
| Tracking | Token salah/bruteforce | Tidak bocor PII/rekam servis |
| Backup | Restore database ke proyek staging terpisah | Integritas data dan dokumen sampel benar |

## SQL diagnostic yang aman dibaca melalui SQL Editor

```sql
-- Jumlah tabel internal (target: 45)
SELECT count(*) AS table_count
FROM information_schema.tables
WHERE table_schema = 'djm' AND table_type='BASE TABLE';

-- Semua tabel harus memakai RLS
SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname='djm'
ORDER BY tablename;

-- Client role tidak boleh punya direct SELECT on table internal
SELECT table_schema, table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema='djm' AND grantee IN ('anon','authenticated');
```

Gunakan separate test users dan database staging. Berkas SQL belum diuji eksekusinya pada proyek Supabase nyata dalam percakapan ini; perlakukan sebagai **reviewable scaffold** sampai migrasi, test dan review keamanan sukses.
