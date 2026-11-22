# DJM — Kontrak UX Dialog Tambah Kendaraan v1.0

**Status:** acuan UX awal. Langkah Periksa dan aturan registrasi yang bertentangan digantikan oleh [revisi final P2-03](../database/P2_03_VEHICLE_MANAGEMENT_REVISION.md).  
**Acuan:** PRD v0.3 FR-01/FR-02/FR-03, `docs/contracts/CUSTOMER_VEHICLE_PKB_FLOW.md`, migration 001 dan 004 v1.1.  
**Prinsip:** satu `customer_id` dapat memiliki beberapa `vehicle_id`; satu kendaraan tetap memakai `vehicle_id` permanen meski plat/pemilik/mesin berubah. Jangan membuat kendaraan duplikat hanya karena berpindah pemilik/plat.

## 1. Titik masuk dan komponen

- **Titik masuk:** Form Buat PKB → pilih pelanggan → kendaraan → tombol `+ Tambah Kendaraan`.
- **Customer context:** nama + ringkas nomor telepon (jika tersedia) ditampilkan read-only, `customer_id` dipasok dari form PKB. Tidak ada dropdown mengganti customer dalam dialog.
- **Layout:** smartphone maksimal 700px menggunakan full-screen dialog/sheet dengan header dan footer yang tetap terlihat (safe area dan keyboard); desktop centered dialog lebar maks 640–720px, konten internal dapat digulir. Tidak boleh overflow horizontal, scroll latar terkunci, fokus dikembalikan saat tutup, Escape menutup bila tidak ada operasi irreversible.
- **Reusable:** `DialogShell`, `SelectField`, `Input`, `FormField`, `Button`, error/empty/loading states yang sudah ada; jangan membuat komponen duplikat. Visual mengikuti DJM v1.2, warna brand `#ED1B24`, dukung reduced-motion.

## 2. Field dan aturan validasi

| Field | Required | Aturan UX/Backend |
| --- | --- | --- |
| `customer_id` | Ya, context | Diambil dari customer yang dipilih, read-only; verify active customer di server |
| `brand_id` | Ya | Searchable select dari `public.djm_list_vehicle_catalog()`; hanya brand aktif |
| `model_id` | Tidak pada RPC v1.1 | Setelah brand dipilih, hanya model milik brand tersebut; kosongkan model segera bila brand berubah; tampilkan 'Model belum diketahui' bila perlu |
| `plate` | Kondisional | Trim, kapital, normalisasi whitespace untuk pencarian; simpan input yang wajar; tidak harus ada bila VIN/mesin tersedia |
| `chassis` | Kondisional | Trim, uppercase/normalisasi alfanumerik untuk match; jangan memaksakan 17 karakter karena kendaraan lama dapat bervariasi; hindari karakter aneh/ukuran berlebihan |
| `engine` | Kondisional | Trim dan uppercase/normalisasi alfanumerik untuk match; engine dapat berubah selama masa pakai |
| `year` | Tidak | Tahun integer 4 digit; rentang domain masuk akal untuk UI, DB memiliki constraint 1900–2200; validasi angka, jangan kirim string kosong |
| `color` | Tidak | Trim, batasi panjang dan hindari nilai hanya spasi; kirim null jika kosong |

**Invarian:** minimal **satu** dari `plate/chassis/engine` wajib diisi, sesuai `public.djm_register_vehicle` yang ada. Jangan memaksa ketiganya. Kilometer masuk dan keluhan tetap di form **check-in PKB**, bukan dialog registrasi. `vehicle_id` dibuat server; jangan menerbitkan ID di frontend.

## 3. Brand/model dependent select

1. Brand belum dipilih → model disabled + placeholder 'Pilih merek dahulu'.
2. Memilih brand → tampilkan hanya model brand tersebut.
3. Ganti brand → `model_id = null` **sinkron** sebelum loading model baru.
4. Katalog tidak memuat Santa Fe/Sportage → jangan hardcode opsi; tawarkan pilihan 'Model belum tersedia' dan arahkan ke pengelolaan katalog terotorisasi nanti (tanpa mengarang model_id).
5. Server tetap wajib menolak `model_id` yang bukan milik `brand_id`.

## 4. Pemeriksaan duplikasi: prioritas & respons UX

**Jangan gunakan `djm_register_vehicle` langsung dari UI sebelum solusi deduplikasi yang aman di-backend tersedia.** Proposal API internal: `public.djm_find_vehicle_candidates(...)` (staff-only) dan command registrasi terproteksi/revalidasi atomik dalam transaksi. Nama bersifat usulan, bukan RPC yang sudah tersedia.

Pencarian kandidat harus mencakup `djm.vehicles`, `vehicle_plate_history`, `vehicle_engine_history`, dan `vehicle_ownership_history` dengan pembatasan akses staf. Debounce input 400–600ms boleh untuk petunjuk awal; **pemeriksaan final wajib di server ketika menyimpan**. Jangan menganggap `0 results` di UI sebagai izin final tanpa recheck. Cancel/ignore stale request.

| Kasus | UX | Aksi yang diizinkan |
| --- | --- | --- |
| Tidak ada kandidat setelah validasi server | 'Tidak ditemukan kecocokan' | Izinkan registrasi baru setelah recheck atomik dan audit |
| Kendaraan sudah terkait customer yang sama | 'Kendaraan sudah terdaftar' + informasi ringkas | `Gunakan kendaraan ini`; tutup dialog, set `vehicle_id`, **tanpa INSERT** |
| Kandidat kendaraan terdaftar pada customer lain | 'Kendaraan pernah tercatat atas pelanggan lain' | Buka pemeriksaan/transfer kepemilikan (fitur tahap berikutnya); jangan otomatis ubah pemilik atau buat kendaraan baru |
| VIN cocok kuat tetapi plate berbeda | 'Identitas kendaraan mungkin sama, plat berbeda' | Verifikasi identitas/riwayat plat; jangan duplikasi |
| Hanya nomor polisi cocok | 'Perlu verifikasi' (plat bisa berubah/dipakai ulang) | Tampilkan kandidat, cocokkan VIN/mesin dan histori; jangan otomatis menyamakan dua mobil hanya dari plat |
| Hanya nomor mesin cocok | 'Perlu verifikasi' (mesin dapat diganti) | Review manual, jangan otomatis menggabungkan kendaraan |
| Pemeriksaan gagal/timeout/offline | Error + Retry | **Blok tombol Simpan**; jangan fallback langsung ke registrasi |

Jangan tampilkan PII atau seluruh histori pelanggan sebelumnya pada pilihan kandidat; gunakan plat/merek/model serta potongan identitas yang sesuai untuk staf, dengan otorisasi server.

## 5. State tombol & feedback

- **Awal/kosong**: `Periksa Kendaraan` disabled sampai brand dan satu identitas terisi; `Simpan Kendaraan` tidak muncul/disabled.
- **Memeriksa**: loading, tombol submit disabled; perubahan input memicu pemeriksaan ulang.
- **Ada kandidat**: status warning non-destruktif, tindakan jelas `Gunakan kendaraan ini`/`Tinjau kepemilikan`, jangan sediakan bypass.
- **Tidak ada kandidat**: tampilkan hasil lalu izinkan `Simpan Kendaraan` hanya jika backend checked command tersedia.
- **Sedang menyimpan**: disable double-submit dan gunakan idempotency key/lock server.
- **Berhasil**: server mengembalikan `vehicle_id`; refresh daftar `djm_list_customer_vehicles(customer_id)`, pilih kendaraan baru, tutup dialog, kembali ke PKB dan tampilkan toast sukses sekali.
- **Error konflik** (kandidat muncul saat submit): jangan retry insert otomatis; render candidate review.
- **Ganti customer saat dialog terbuka**: tutup atau reset dialog tanpa menyimpan, batalkan request lama, jangan hubungkan kendaraan ke customer yang baru secara diam-diam.
- **Tutup dialog dengan input kotor**: konfirmasi buang perubahan (ringan); jangan hilangkan data tanpa peringatan.

## 6. API/kontrol data yang *sudah* ada vs *belum*

**Sudah ada v1.1:**
- `public.djm_list_vehicle_catalog()` — brand/model aktif.
- `public.djm_list_customer_vehicles(p_customer_id uuid)` — kendaraan ber-ownership aktif.
- `public.djm_register_vehicle(p_customer_id, p_brand_id, p_model_id, p_plate, p_chassis, p_engine, p_year, p_color)` — registrasi dasar, **belum dilengkapi proteksi deduplikasi menyeluruh**; jangan wiring langsung untuk production form.

**Belum ada (proposal migration baru, review sebelum apply):**
- `public.djm_search_customers` — pencarian pelanggan terkontrol.
- `public.djm_find_vehicle_candidates` — identitas termasuk histori, hasil terbatas sesuai hak staf.
- `public.djm_register_vehicle_checked` atau penguatan existing command — pemeriksaan ulang dalam transaksi, locking/constraint yang layak, pencegahan race/idempotency.
- Ownership transfer, plate/engine update commands dengan audit.
- `public.djm_create_service_order` — atomik memvalidasi `(customer_id, vehicle_id)` terhadap kepemilikan aktif.

**Catatan penting:** index unik database v1.1 hanya menjaga VIN yang `chassis_verified=true`. Plate/engine bersifat indeks pencarian, bukan identitas unik global. Tidak boleh menyimpulkan database saat ini sudah otomatis bebas duplikasi.

## 7. Test acceptance

1. Customer A mempunyai dua mobil dan hanya dua mobil A muncul pada picker-nya.
2. Customer diganti ke B → `vehicle_id` A kosong segera, respons async A tidak dapat menimpa B.
3. Memilih Hyundai → model Hyundai saja; ganti ke Kia → model Hyundai sebelumnya kosong.
4. Model dari brand berbeda ditolak meskipun request dimanipulasi.
5. Data kendaraan yang sama milik A → tidak menambah row; pilih `vehicle_id` lama.
6. Kandidat dari customer lain → review kepemilikan, bukan buat duplikat atau transfer otomatis.
7. Plat lama di history dan VIN cocok tetap memunculkan kandidat.
8. Duplicate-check gagal/offline → registrasi diblokir.
9. Dua submit bersamaan tidak membuat dua `vehicle_id` (butuh test backend setelah RPC dibuat).
10. Form, dropdown, dan dialog tidak overflow pada 320, 360, 390, 700, 768, dan 1440px, fokus & keyboard terjaga.
11. Register berhasil → daftar kendaraan A diperbarui dan terpilih otomatis; PKB **belum** disubmit sebelum RPC PKB tersedia.
12. Seluruh tes live Supabase ditandai **UNVERIFIED** sampai benar-benar dijalankan.

## 8. Prompt Codex efisien (rancangan saja)

> Baca `AGENTS.md`, `docs/contracts/CUSTOMER_VEHICLE_PKB_FLOW.md`, dan dokumen ini. Rancang serta implementasikan UI `Tambah Kendaraan` pada form PKB dengan shared `DialogShell`, `SelectField`, dan input yang sudah ada. Customer terkunci dari PKB. Brand/model dari `public.djm_list_vehicle_catalog()`; model reset ketika brand berubah. Validasi minimal satu dari plat/VIN/mesin. Buat state dedupe `idle/checking/candidate/clear/error/saving/saved`, dan proposal kontrak RPC `find_vehicle_candidates` + registrasi checked atomik sebagai migration additive **untuk review saja**. Tanpa RPC dedupe yang aman, tombol simpan harus disabled dan tidak memanggil `djm_register_vehicle`; jangan buat fake success. Tidak ada CRUD langsung schema `djm`, tidak ada perubahan migration 001–004, tidak ada push remote, tidak ada redesign. Gunakan Modern Web Guidance yang relevan, reuse komponen, test validasi/race/320–1440px; laporan PASS/FAIL/UNVERIFIED.
