# SYSTEM ARCHITECTURE & BUSINESS LOGIC
## Diant Jaya Motor — Workshop Management System

**Developer:** Azzz Work  
**Referensi:** PRD v0.2 + Addendum v0.3, 19 November 2026  
**Dokumen:** Architecture Blueprint v1.0  
**Status:** Rancangan teknis; belum menjadi migrasi SQL atau kode produksi  
**Sasaran:** Mobile-first PWA · 1 cabang · Owner & Admin/Kasir · React/Vite + Supabase + Netlify

> **Ketentuan dokumen:** Ini adalah dokumen pendamping yang **tidak mengubah PRD v0.3**. Bagian bertanda **[KONFIRMASI]** berasal dari kebutuhan yang telah disampaikan; **[DESAIN]** adalah rekomendasi implementasi; **[TERBUKA]** membutuhkan keputusan sebelum fitur terkait dianggap final.

---

## 1. Keputusan Arsitektur Utama

| ID | Keputusan | Alasan |
|---|---|---|
| ADR-01 | **Mobile-first PWA**, bottom navigation maksimal 5 item di HP dan sidebar di tablet/desktop | Sesuai pengalaman penggunaan yang diminta |
| ADR-02 | **React + TypeScript + Vite + Tailwind**, hosting statis di **Netlify** | Tidak perlu mengelola VPS; iterasi UI cepat |
| ADR-03 | **Supabase Auth + PostgreSQL** sebagai system of record | Identitas, transaksi, data operasional dalam satu sumber yang konsisten |
| ADR-04 | **Database Functions (RPC)** untuk perintah yang mengubah beberapa data sekaligus | Atomisitas, lock, idempotency, dan kontrol role |
| ADR-05 | **RLS dan pembatasan akses kolom / fungsi**; jangan mengandalkan menu tersembunyi | Admin dilarang mengubah harga jual atau melihat laporan margin |
| ADR-06 | **Separate workflows:** pekerjaan, stok, penagihan, pembayaran, penyerahan kendaraan | Satu status tidak cukup menggambarkan seluruh kondisi bengkel |
| ADR-07 | **Stock movement append-only** ditambah saldo terjaga untuk pembacaan cepat | Audit serta pencegahan stok minus/dobel |
| ADR-08 | **Tanggal dan histori kendaraan permanen** terkait `vehicle_id`, bukan nopol | Aman terhadap pergantian plat, mesin, dan pemilik |
| ADR-09 | **Reminder oli** dipisah antara event aktual, due servis, dan follow-up | Penundaan tidak memalsukan tanggal ganti oli |
| ADR-10 | Customer tracking tanpa login **opsional** melalui token acak per Service Order | Privasi dan tidak tergantung identitas mobil yang bisa diketahui publik |

### Arsitektur tingkat tinggi

```text
┌────────────────────────────────────────────────────────────┐
│  CLIENT: React + TypeScript + Tailwind + PWA               │
│  • Mobile bottom nav (owner/admin)                         │
│  • Tablet/desktop sidebar                                  │
│  • Online-first; indikator status koneksi                  │
└─────────────────────┬──────────────────────────────────────┘
                      │ HTTPS, authenticated requests
┌─────────────────────▼──────────────────────────────────────┐
│  SUPABASE                                                  │
│  Auth / RLS / PostgreSQL                                   │
│  • Read queries: view dan policy sesuai role               │
│  • Transactional commands: database RPC terkontrol         │
│  • Storage private untuk berkas sensitif                   │
│  • Cron: evaluasi reminder dan notifikasi internal         │
│  • Edge Function: endpoint publik tracking (opsional)      │
└─────────────────────┬──────────────────────────────────────┘
                      │
┌─────────────────────▼──────────────────────────────────────┐
│  BUSINESS DOMAINS                                          │
│  Vehicle · Service · Inventory · Purchasing · Billing      │
│  Approval · Payments · Documents · Maintenance · Reporting  │
└────────────────────────────────────────────────────────────┘
```

**Batas keamanan [DESAIN]:** publishable/anon client key yang memang aman untuk aplikasi browser boleh dipakai dengan RLS yang benar; **secret key** hanya di lingkungan server tepercaya. Perintah mutasi penting tidak diberikan sebagai akses tulis tabel bebas. Fungsi `SECURITY DEFINER`, jika digunakan, harus mengatur `search_path`, memvalidasi `auth.uid()` dan role, membatasi `EXECUTE`, serta diuji terhadap privilege escalation.

---

## 2. Bounded Context & Pemisahan Status

### Domain utama

1. **Identity:** akun pengguna, role, pelanggan, mekanik (master data), kendaraan, histori plat/pemilik.
2. **Workshop:** check-in, diagnosis, estimasi versi, persetujuan pelanggan, PKB, progres, serah terima kendaraan.
3. **Inventory:** produk sparepart, rak, saldo, mutasi, stock opname, perpindahan rak.
4. **Purchasing:** pembelian stok, pembelian langsung untuk WO, dan jasa pihak ketiga.
5. **Commercial:** penjualan sparepart langsung, invoice/kwitansi bengkel, diskon, approval owner, pembayaran.
6. **Maintenance:** event ganti oli, schedule, follow-up, notifikasi internal.
7. **Document & Reporting:** empat PDF, laporan omzet harian dan pembelian part.
8. **Customer tracking (opsional):** tampilan progres publik berbasis token, terpisah dari data internal.

### Status tersendiri; jangan digabungkan

| Domain | Contoh status | Catatan |
|---|---|---|
| Service Order | `received` → `diagnosing` → `awaiting_customer_approval` → `approved` → `in_progress` → `quality_check` → `ready_for_pickup` → `completed` | Status pekerjaan; `waiting_parts`/`on_hold` dapat dicatat sebagai substatus |
| Estimasi versi | `draft` → `sent` → `accepted` / `rejected` / `superseded` | Persetujuan pelanggan **per versi** |
| Kwitansi | `draft` → `pending_owner_approval` → `approved` → `issued`, atau `revision_required` / `voided` | Approval harga terpisah dari pemakaian barang |
| Pembayaran | `unpaid`, `partial`, `paid`, `refunded` | Bukan status pekerjaan |
| Serah terima | `not_required`, `received`, `released` | Mobil mungkin siap tetapi belum diambil |
| Stock opname | `draft`, `submitted`, `approved`, `rejected` | Hanya approval owner yang menerbitkan koreksi |
| Pengingat oli | `scheduled`, `due`, `snoozed`, `opted_out` | Due servis ≠ tanggal follow-up |

**Aturan [DESAIN]:** Semua perubahan status dijalankan sebagai transition terkontrol, lengkap dengan actor, waktu, dan alasan bila diperlukan. Jangan membuat kolom `status` tunggal yang dipakai semua modul.

---

## 3. Alur Servis & Persetujuan Estimasi

**Dasar [KONFIRMASI]:** pelanggan menyampaikan keluhan ke admin; dilakukan diagnosis dan estimasi; baru dikerjakan setelah pelanggan setuju. Pekerjaan tambahan membutuhkan persetujuan ulang melalui WA/telepon dan dicatat admin.

### Alur happy path

1. Cari pelanggan dan kendaraan; gunakan `vehicle_id` yang sama meski plat berbeda.
2. Buat check-in dan Service Order dengan nomor unik; catat keluhan, KM, waktu.
3. Input diagnosis, perkiraan pekerjaan, sparepart, jasa, dan harga jual.
4. Simpan `estimate_version = 1`, status `sent`; kirim secara manual melalui WA/telepon.
5. Admin mencatat penerimaan persetujuan beserta channel, waktu, catatan atau bukti.
6. Service Order dapat masuk `approved`/`in_progress`; assign mekanik sebagai **master data**, tanpa akses login.
7. Admin mencatat pemakaian item stok, pembelian langsung, dan jasa luar.
8. Ada tambahan biaya? Buat `estimate_version = 2` dan item tambahan berstatus belum disetujui. Pekerjaan tambahan tidak boleh dimulai sampai diterima pelanggan.
9. Pekerjaan selesai; lakukan pemeriksaan akhir; buat tagihan/kwitansi.
10. Admin mengajukan owner approval dan mencatat pembayaran sesuai policy final.
11. Terbitkan kwitansi yang sah dan serahkan kendaraan. Histori servis tetap tersimpan permanen.

### Aturan khusus

- **[DESAIN]** Versi estimasi yang sudah diterima bersifat immutable snapshot; revisi membuat versi baru, tidak menimpa versi terdahulu.
- **[DESAIN]** Item yang tidak disetujui tidak boleh berubah menjadi `performed`; pekerjaan awal yang tidak bergantung pada tambahan boleh berlanjut.
- **[DESAIN]** Satu kendaraan boleh memiliki beberapa service order dari tanggal berbeda. Jika ada dua WO aktif, berikan peringatan ke admin untuk menghindari pencatatan ganda; status penanganannya perlu kebijakan bengkel.
- **[KONFIRMASI]** Mobil menginap membuat surat titipan dan checklist terkait Service Order, tidak membuat kendaraan/WO baru.
- **[TERBUKA]** Apakah deposit diterima sebelum invoice final, dan apakah semua invoice tanpa diskon mutlak butuh owner approval.

---

## 4. Alur Inventory: Stok Masuk, Pemakaian, dan Penjualan Langsung

**Dasar [KONFIRMASI]:** satu jenis sparepart berada di satu rak aktif; satu rak berisi banyak jenis barang; admin boleh memindahkan lokasi. Stok keluar dihitung ketika kwitansi dibuat, walau kwitansi belum di-ACC owner. Admin tidak boleh mengeluarkan stok sembarangan.

### Model pencatatan

- `stock_movements`: **ledger append-only**, setiap masuk/keluar/koreksi/retur memiliki ID dan `source_type` + `source_id`.
- `stock_balances`: saldo terkini per produk untuk query cepat, **hanya diubah fungsi database transaksional**.
- `spareparts.rack_id`: satu rak aktif per produk pada MVP. Pemindahan rak mengubah lokasi dan menulis riwayat, **tidak** mengubah kuantitas.
- Untuk item yang langsung dibeli dari toko luar khusus WO: catat `direct_purchase`; bukan penambahan/pengurangan stok reguler.
- Untuk jasa bubut eksternal: catat `external_service_purchase`; **bukan** transaksi stok.

### Saat menerbitkan/mengajukan kwitansi servis

**[DESAIN — interpretasi untuk di-review]** UI boleh menyimpan preview tagihan yang belum dikomit tanpa mutasi stok. Saat admin menekan **Buat / Ajukan Kwitansi** (record invoice persisten pertama kali), fungsi `create_and_submit_invoice` membuat snapshot item dan melakukan stock-out untuk item stok internal dalam **satu transaksi database**. Status invoice menjadi `pending_owner_approval`. Stok **tidak menunggu** approval owner. Ini mengimplementasikan aturan owner tanpa membuat perubahan stok dari sekadar mengetik draft yang belum disimpan.

**Penting:** persetujuan owner **tidak boleh** melakukan stock-out lagi. Setiap item movement memiliki idempotency key atau constraint unik berdasarkan invoice line + tipe movement. Retried request tidak boleh menciptakan movement baru.

### Jika owner menolak kwitansi

**Jangan otomatis mengembalikan barang ke stok.** Penolakan bisa hanya karena harga/discount salah, sedangkan barang sudah terpasang pada mobil. Invoice masuk `revision_required`; stok tetap mengikuti kondisi fisik yang benar. Jika qty memang salah atau barang fisik dikembalikan, admin mengajukan koreksi lewat prosedur perbaikan item/retur dengan mutasi pembalik yang valid. Stok tidak boleh dinaikkan berdasarkan perubahan status keuangan semata.

### Penjualan langsung / nota cash

- Tidak membutuhkan kendaraan atau Service Order.
- Admin memilih sparepart dan jumlah; harga jual dari master data yang owner kelola.
- Saat nota tunai dikomit sebagai transaksi valid, stock-out sekali. Pembayaran dicatat terpisah.
- **[TERBUKA]** Apakah nota cash membutuhkan approval owner; desain data tetap menyediakan opsi policy yang dapat dikonfigurasi.

### Stock opname

1. Admin mengisi kuantitas fisik (snapshot per produk/rak).
2. Sistem menghitung selisih dan mengirim `submitted`.
3. Owner meninjau dan menyetujui/menolak.
4. Hanya approval final yang membuat adjustment movement atomik.
5. **[DESAIN]** Sebelum commit, lock saldo dan validasi bahwa snapshot belum kedaluwarsa; jika stok berubah saat menunggu approval, tampilkan selisih baru/harus recount agar tidak mengoreksi berdasarkan saldo basi.

---

## 5. Purchasing, Biaya, Harga, dan Pembayaran

### Sumber biaya pada satu pekerjaan

| `line_type` | `source_type` | Efek stok | Biaya dan penjualan |
|---|---|---|---|
| `part` | `inventory` | Stock-out reguler sesuai transaksi | HPP dari snapshot biaya produk; harga jual dari master/otorisasi |
| `part` | `direct_purchase` | Tidak mengubah saldo reguler | Catat supplier, modal, kuantitas, harga jual pada WO |
| `labor` | `internal` | Tidak ada | Jasa internal; biaya langsung bila memang dicatat |
| `service` | `external_purchase` | Tidak ada | Jasa luar/bubut dicatat sebagai pembelian terkait WO |

**[KONFIRMASI]** Tidak perlu Purchase Order formal untuk pembelian mendadak per WO. Laporan prioritas owner ialah omzet harian serta rekap pembelian part; istilah “PO part” masih perlu ditetapkan agar tidak salah membangun alur dokumen formal.

### Batas role

- Owner: mengubah harga jual, melihat margin/laba dan seluruh finansial, approve invoice/diskon/stock opname.
- Admin: membuat transaksi, melihat harga jual serta **harga modal**, menerima pembayaran, menyiapkan diskon tetapi tidak menyetujuinya, tidak mengubah harga jual dan tidak melihat laporan margin.
- **Keterbatasan logis:** karena admin mengetahui harga jual dan harga modal, sistem tidak dapat mencegah admin menghitung selisih secara manual. Pembatasan yang realistis ialah **tidak menyediakan dashboard margin/laba dan data finansial agregat**.

### Komponen tagihan dan pembayaran

- `invoice_lines` menyimpan snapshot nama item, qty, satuan, harga jual, diskon terotorisasi, dan pajak/biaya lain bila nantinya berlaku.
- `invoices` menyimpan subtotal, potongan, total, versi revisi, approval actor/waktu, dan referensi service order atau cash sale.
- `payments` terpisah, jumlah yang dibayar bisa lebih dari satu entry jika aturan DP/parsial disetujui.
- Laporan omzet memakai definisi yang disetujui owner: *nilai penjualan yang diterbitkan* versus *penerimaan kas harian* bukan selalu angka sama. **[TERBUKA]** Di MVP istilah “omzet harian” perlu dipastikan termasuk transaksi terutang atau hanya lunas.
- Invoice yang disetujui lalu diubah nilai material harus membuat revisi dan mengulang approval, bukan mengedit snapshot yang sudah disahkan.

---

## 6. Identitas Kendaraan dan Histori

- `vehicles.id` adalah UUID permanen untuk join seluruh servis, foto, reminder dan histori.
- `plate_history` memuat nomor polisi, tanggal mulai/akhir, petugas pencatat.
- `ownership_history` memuat relasi customer–vehicle dengan periode kepemilikan dan flag aktif.
- `engine_number_history` disiapkan bila penggantian mesin terjadi; nomor mesin bukan pengganti ID kendaraan.
- Nomor rangka/VIN adalah pencocokan kuat bila tersedia, dengan normalisasi dan pemeriksaan duplikasi; bila ada benturan, tampilkan **dugaan duplikat untuk diperiksa**, bukan langsung merge otomatis.
- Nomor polisi boleh muncul kembali pada kendaraan yang berbeda setelah pergantian kepemilikan; jangan menjadikannya unique key global permanen.
- Pembaruan nomor rangka/mesin memerlukan audit dan validasi; tidak menghapus riwayat lama.
- Kontak reminder hanya menggunakan pelanggan/pemilik yang relevan saat itu; histori transaksi pelanggan lama tidak otomatis terlihat bagi pemilik baru.

---

## 7. Reminder Ganti Oli Enam Bulanan

**Dasar [KONFIRMASI]:** Owner/Admin mendapat reminder di aplikasi dan follow-up manual via WhatsApp. Jadwal 6 bulan kalender dihitung dari penggantian oli aktual terbaru, bukan dari kapan pesan dihubungi. Tidak merespons dapat di-*snooze*; pelanggan dapat *opt-out*.

### Tiga tanggal yang selalu dipisahkan

- `last_oil_change_at`: tanggal kejadian aktual dari event valid terakhir (DJM atau laporan pelanggan dari luar).
- `maintenance_due_at`: tanggal penggantian berikutnya = `last_oil_change_at + interval '6 months'` menurut aturan akhir bulan.
- `next_followup_at`: kapan petugas perlu menghubungi pelanggan. Dapat ditunda tanpa mengubah dua tanggal di atas.

### Transition follow-up

| Outcome | Fakta servis | Follow-up / reminder |
|---|---|---|
| Ganti oli di DJM, pekerjaan **selesai** | Tambah event DJM terbaru | Reset due +6 bulan dan buang snooze siklus lama |
| Ganti di tempat lain, tanggal diketahui | Tambah event eksternal dengan sumber laporan pelanggan | Reset due +6 bulan dari tanggal yang dikonfirmasi |
| Ganti di luar, tanggal tidak diketahui | Catat laporan tanpa membuat tanggal fiktif | Minta tanggal aktual atau jadwalkan follow-up manual |
| Tidak merespons | Jangan ubah event atau due | `next_followup_at` +6 bulan dari tanggal kontak (pilihan kebijakan awal) |
| Belum siap | Jangan ubah event atau due | Pilih tanggal follow-up lain |
| Menolak pengingat | Jangan ubah event | `reminder_enabled = false` dan catat opt-out |

### Backend constraints

- Unik: pasangan `(vehicle_id, maintenance_type)` untuk satu schedule aktif.
- Idempotency key per event servis; tanggal aktual harus berasal dari peristiwa valid yang **sudah selesai**, bukan draft estimasi.
- Zona tanggal bisnis `Asia/Jakarta`; 6 **bulan kalender**, bukan 180 hari; penanganan akhir bulan dan tahun kabisat diuji.
- Jadwal dihitung ulang ketika event masa lalu dikoreksi atau dibatalkan; jangan sampai riwayat lama menimpa event baru.
- Pengingat yang di-*snooze* tidak menjadi daftar tugas berulang setiap hari selama belum jatuh tanggal kontak selanjutnya.
- Cron harian dapat menandai notifikasi aktif, tetapi dashboard tetap membaca jadwal aktual agar tidak tergantung cron sukses.
- Membuka WA bukan bukti pesan dikirim; petugas harus mencatat hasil komunikasi.
- Modul awal hanya `engine_oil`; penggantian oli transmisi tidak boleh mereset oli mesin.

---

## 8. Customer Tracking Tanpa Login — Bonus (Bukan Blokir MVP)

- Setiap Service Order mempunyai kode tracking acak berentropi tinggi (mis. token 128-bit atau lebih) yang dibagikan via QR/WA.
- Token disimpan sebagai hash; endpoint melakukan verifikasi dan mengembalikan **hanya** nomor servis, identitas kendaraan tersamarkan, timeline/status, dan waktu pembaruan.
- Token dapat dibatalkan/dikedaluwarsakan; rate limiting dan monitoring percobaan diperlukan.
- Jangan menyediakan pencarian publik dengan nama + plat/VIN/nomor mesin saja.
- Jangan menampilkan nomor telepon, alamat, VIN/nomor mesin penuh, harga modal/margin, data pemilik lama, atau catatan internal.
- Status customer tracking disinkronkan dari event Service Order, **bukan** form update terpisah.
- **[DESAIN]** Implementasi bonus baru dikerjakan setelah alur servis, stok, approval, dan backup lolos UAT.

---

## 9. Rancangan Entitas Data (Level Konseptual)

Ini **bukan final SQL schema**; hanya pemetaan untuk tahap berikutnya. Nama dan tipe kolom final dikunci saat menyusun migration.

| Kelompok | Entitas inti | Relasi / perhatian |
|---|---|---|
| Akun | `user_profiles`, `user_roles`, `audit_logs` | hanya Owner/Admin login; role diverifikasi server |
| Pelanggan | `customers`, `customer_contacts` | pelanggan bisa punya banyak kendaraan |
| Kendaraan | `vehicles`, `plate_history`, `ownership_history`, `engine_number_history` | identity tetap permanen; histori kepemilikan |
| Master | `mechanics`, `suppliers`, `service_catalog`, `spareparts`, `rack_locations` | satu rak aktif per sparepart |
| Service | `service_orders`, `service_status_events`, `diagnoses`, `estimate_versions`, `estimate_lines`, `customer_approvals`, `service_lines`, `mechanic_assignments` | snapshot revisi; assignment bukan login |
| Titipan | `vehicle_handovers`, `handover_checklist_items` | kondisi masuk/keluar dan audit |
| Inventory | `stock_movements`, `stock_balances`, `stock_opnames`, `stock_opname_lines`, `rack_movements` | ledger + saldo terkontrol; approval koreksi |
| Pembelian | `purchases`, `purchase_lines`, `supplier_service_costs` | pembelian gudang / direct purchase / jasa luar |
| Transaksi | `invoices`, `invoice_lines`, `invoice_approvals`, `cash_sales`, `payments`, `discount_requests` | approval, revisi, dan pembayaran terpisah |
| Dokumen | `issued_documents`, `document_sequences` | 4 jenis PDF, nomor unik, immutable issue snapshot |
| Oli | `vehicle_maintenance_events`, `maintenance_schedules`, `maintenance_reminder_logs`, `app_notifications` | hasil follow-up tidak mengedit fakta penggantian |
| Bonus tracking | `tracking_tokens`, `tracking_access_audit` | hash token dan minimal public view |

### Indeks / constraints yang diprioritaskan

- PK UUID dan foreign key eksplisit antar-domain.
- Unique code per organisasi / cabang untuk WO, invoice, nota, dan dokumen.
- Check harga/qty tidak negatif pada transaksi biasa; reversal memakai jenis movement berbeda, bukan negative sale line arbitrer.
- Unique per source event untuk mencegah movement / notifikasi / service event duplikat.
- Partial unique atau constraint sesuai kebutuhan `maintenance_schedules` per kendaraan + jenis perawatan.
- Index `(vehicle_id, occurred_at)` untuk histori, `(status, updated_at)` untuk daftar operasional, dan `(sparepart_id, created_at)` untuk mutasi.
- Semua record keuangan menyimpan amount sebagai `numeric` / integer unit mata uang yang konsisten; **hindari floating point** untuk rupiah.
- Timestamp audit UTC dalam database, konversi tampilan Asia/Jakarta; tanggal jatuh tempo perawatan gunakan kolom date bila hanya perlu tanggal.

---

## 10. Kontrak Perintah Backend (Conceptual Commands)

Semua nama di bawah adalah usulan API internal. **Tidak mengizinkan frontend melakukan update bebas** ke tabel transaksi inti.

| Command | Aktor | Syarat / perubahan atomik |
|---|---|---|
| `create_service_order()` | Admin/Owner | Cek vehicle, nomor WO unik, audit |
| `submit_estimate_version()` | Admin/Owner | Snapshot harga dan lines; status awaiting customer |
| `record_customer_approval()` | Admin/Owner | Hanya versi aktif; actor/time/channel/evidence |
| `submit_invoice()` | Admin/Owner | Lock saldo, cek qty, tulis stock-out sekali, invoice pending approval |
| `approve_invoice()` | Owner | Cek versi aktif dan diskon disetujui; **tanpa stock-out ulang** |
| `return_invoice_for_revision()` | Owner | Status dan alasan; **tanpa auto restock** |
| `record_payment()` | Admin/Owner | Cek invoice sah / aturan DP, simpan receipt, update paid amount |
| `post_cash_sale()` | Admin/Owner | Harga tetap, validasi stok, stock-out sekali, record nota & pembayaran |
| `submit_stock_opname()` | Admin/Owner | Snapshot qty fisik, minta approval |
| `approve_stock_adjustment()` | Owner | Cek saldo terkini, mutasi koreksi sekali, audit |
| `move_sparepart_rack()` | Admin/Owner | Log lokasi lama/baru; tidak ubah saldo |
| `record_oil_change_event()` | Admin/Owner | Validasi kejadian, upsert schedule unik atomik |
| `record_reminder_outcome()` | Admin/Owner | Log hasil, update follow-up/opt-out tanpa mengubah tanggal servis |

**Prinsip transaction-safe:** untuk dua user yang memproses item sama bersamaan, gunakan row lock/serialisasi yang relevan, validasi saldo setelah lock, dan commit semua perubahan atau tidak sama sekali. Klien yang timeout harus aman mengulang command dengan idempotency key yang sama.

---

## 11. Mobile Navigation & UI Flow

| Pengguna | Bottom nav 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| Admin | Beranda | Servis | Stok | Kasir | Lainnya |
| Owner | Beranda | Persetujuan | Servis | Laporan | Lainnya |

**Kaidah UI:** `Lainnya` menampung pelanggan/identitas kendaraan, pembelian, surat titipan, reminder oli, supplier, user management sesuai role. Gunakan pencarian universal kendaraan (plat, VIN, mesin, nama) namun informasi yang boleh terlihat tetap sesuai hak akses.

**UX alur cepat admin:** `Beranda → + Kendaraan Masuk → Cari Pelanggan/Kendaraan → Keluhan → Simpan WO` tanpa mengetik ulang data yang sudah ada. `Servis → Detail WO → Tambah Item → Ajukan Kwitansi` menampilkan total dan efek stok dengan jelas. Tombol berisiko (approval, koreksi, void) memakai konfirmasi eksplisit. Di mobile semua form satu kolom, safe area didukung, tidak ada horizontal overflow, tombol utama mudah dijangkau, dan data panjang memakai pagination/infinite loading yang aman.

**Online-first:** service worker hanya men-cache *app shell* dan aset publik yang aman. Data invoice, customer, stok, dan session tidak disimpan di cache publik service worker; aksi mutasi tidak dilaporkan sukses sebelum backend mengonfirmasi.

---

## 12. Testing & Quality Gates Sebelum Go-Live

| Area | Skenario minimum | Kriteria lulus |
|---|---|---|
| Stok & concurrency | Dua admin menjual sisa satu item bersamaan | Maksimal satu sukses; stok tidak negatif |
| Idempotency | Submit invoice dua kali / retry timeout | Hanya satu invoice / movement sesuai idempotency key |
| Approval | Admin memanggil endpoint approval owner | Ditolak oleh backend meskipun request dimanipulasi |
| Harga | Admin kirim harga berbeda via browser devtools/API | Backend menolak perubahan harga jual tidak sah |
| Revisi kwitansi | Owner tolak karena diskon, stok telah dipasang | Tidak auto restock; revisi disimpan & approval ulang |
| Koreksi stok | Opname tertunda ketika ada transaksi baru | Recompute/recount, jangan overwrite saldo terkini |
| Kendaraan | Plat berubah, pemilik berganti | Histori kendaraan tetap satu dan privasi pelanggan lama dijaga |
| Reminder | Ganti oli hari terakhir bulan, tahun kabisat | +6 bulan kalender benar |
| Reminder | WA tidak dibalas, snooze 6 bulan | Due servis tidak berubah; daftar follow-up tak spam |
| Reminder | Event servis baru dan retry bersamaan | Satu schedule aktif; terbaru valid menang |
| Tracking opsional | Tebak nomor rangka / akses token palsu | Tidak mengungkap data pelanggan atau status |
| PWA | iOS dan Android, koneksi terputus saat submit | Tidak ada transaksi palsu berhasil; tampil pesan jelas |
| PDF | Keempat dokumen tercetak dari record benar | Nomor unik; snapshot final dan isi sesuai status |
| Backup | Restore database + sampling dokumen | Berhasil dipulihkan dalam pengujian terpisah |

**Prioritas uji:** keamanan dan konsistensi data lebih penting daripada efek animasi. Target performa sesuai NFR PRD tetap diukur pada perangkat nyata dan jaringan yang didefinisikan.

---

## 13. Decision Log: Hal yang Tetap Terbuka

| ID | Isu | Default implementasi sementara, **bukan keputusan owner** |
|---|---|---|
| OPEN-01 | Seluruh kwitansi tanpa diskon wajib ACC? | Anggap **ya** sampai dibatalkan owner; flag policy terpisah |
| OPEN-02 | Nota cash perlu ACC? | Simpan kemampuan approval, jangan memaksa bila belum disepakati |
| OPEN-03 | Draft vs pembuatan kwitansi untuk stok keluar | Preview sementara tidak mengubah stok; commit saat **Buat/Ajukan Kwitansi** |
| OPEN-04 | Penjualan bisa DP/parsial? | Struktur payment multi-entry disiapkan, UI sederhana sampai disepakati |
| OPEN-05 | Definisi omzet harian | Pisahkan omzet tagihan yang terbit dan uang kas masuk |
| OPEN-06 | “Purchase Order part” sebagai laporan atau PO resmi? | Rekap pembelian part, tanpa PO formal |
| OPEN-07 | Waktu opname | Tidak hardcode; perhitungan manual sewaktu-waktu |
| OPEN-08 | 4 template PDF final | Gunakan format draft, revisi setelah contoh dokumen diterima |
| OPEN-09 | Import database lama | Tahap terpisah jika format/volume sudah diketahui |
| OPEN-10 | Tracking pelanggan gratis masuk MVP? | Bonus sesudah UAT core; tidak menghambat go-live |

---

## 14. Urutan Implementasi Direkomendasikan

1. **Foundation:** repo, Auth, role, RLS, design tokens DJM, PWA shell, audit baseline.
2. **Master:** pelanggan, histori kendaraan/plat/pemilik, mekanik, supplier, rak, produk, jasa.
3. **Service:** check-in, diagnosis, estimasi versi, approval pelanggan, PKB, titipan.
4. **Inventory & purchasing:** saldo, ledger, pembelian gudang/direct, jasa luar, opname.
5. **Commercial:** invoice/approval/diskon, penjualan langsung, pembayaran, PDF.
6. **Reporting:** omzet harian, pembelian, pemakaian sparepart, histori.
7. **Reminder oli:** events, schedule, follow-up WhatsApp manual, dashboard/cron.
8. **Stabilization:** permission testing, concurrency, backup/restore, QA mobile nyata, UAT owner.
9. **Bonus opsional:** tracking customer token/QR setelah alur inti stabil.

### Deliverable tahap berikutnya

**Database Schema & Permission Matrix v1.0** berupa SQL migrations, constraints, RLS policies, server functions, seed data dummy, dan test cases; baru setelah itu membuat detail layar/wireframe dan memulai implementasi modul berdasarkan urutan di atas. Setiap migration harus version-controlled dan bisa diuji di staging sebelum diterapkan ke produksi.

---

## Referensi Teknis Resmi (untuk implementasi)

- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase Database Functions: https://supabase.com/docs/guides/database/functions
- Supabase Production Security Checklist: https://supabase.com/docs/guides/security/production-checklist
- Supabase Edge Functions Authentication: https://supabase.com/docs/guides/functions/auth
- Supabase Cron: https://supabase.com/docs/guides/cron
- Supabase API Keys: https://supabase.com/docs/guides/getting-started/api-keys

*End of Architecture Blueprint v1.0 — tidak menggantikan atau mengubah PRD v0.3.*
