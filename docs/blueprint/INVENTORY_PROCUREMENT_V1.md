# DJM System · Blueprint Final V1 Master Sparepart, Inventory & Procurement

**Status** — Blueprint bisnis disepakati. [Status implementasi per tahap](../DEVELOPMENT_STATUS.md).

**Acuan** — DJM System, Supabase, React, dan migrasi produksi hingga 023. Dokumen ini adalah spesifikasi bisnis V1 untuk Master Sparepart, Inventory & Procurement. [Blueprint Alur Bisnis Bengkel](DJM_BUSINESS_WORKFLOW.md) memuat urutan umum servis serta dokumen pelanggan.

## 1. Tujuan sistem

- **Stock Item** adalah sparepart fast-moving yang disimpan di gudang.
- **By-Order Item** adalah sparepart yang dibeli sesuai kebutuhan kendaraan pelanggan.

Keduanya memakai satu Master Sparepart. Metode pengadaan dapat berubah dan barang By-Order dapat disimpan sebagai stok di kemudian hari. Sistem harus mendukung penawaran sparepart yang belum tersedia tanpa mengurangi stok. Persetujuan pelanggan atas penawaran dan persetujuan Owner untuk pembelian merupakan keputusan terpisah.

## 2. Struktur modul

| Modul | Fungsi utama |
|---|---|
| Master Sparepart | Katalog barang, identitas, harga, dan kompatibilitas |
| Master Jasa Servis | Katalog jasa dan tarif untuk penawaran |
| Master Supplier | Data pemasok dan kontak rekanan |
| Inventory | Stok fisik, reservasi, mutasi, dan stok minimum |
| Purchase Request (PR) | Pengajuan kebutuhan pembelian |
| Owner Approval | ACC atau penolakan pembelian |
| Purchase / Order | Pencatatan realisasi pembelian |
| Goods Receipt | Penerimaan dan pemeriksaan barang |
| Estimasi & Penawaran | Penggabungan jasa dan sparepart untuk pelanggan |
| Service Parts Usage | Pemakaian aktual sparepart per pekerjaan servis |

## 3. Master Sparepart

| Data | Aturan |
|---|---|
| Nama barang | Wajib |
| SKU / kode internal | Unik dan dibuat sistem |
| Part number / OEM | Opsional |
| Brand sparepart | Jika tersedia |
| Kategori | Misalnya oli, filter, kaki-kaki, atau rem |
| Satuan | Pcs, liter, set, dan lainnya |
| Kompatibilitas kendaraan | Bisa lebih dari satu kendaraan |
| Metode pengadaan | Stock atau By-Order dan dapat berubah |
| Supplier referensi | Bisa lebih dari satu |
| Harga modal acuan | Hanya Owner |
| Harga jual | Ditetapkan Owner |
| Minimum stok | Opsional |
| Status Master | Draft, Menunggu Persetujuan, Aktif, Nonaktif |

**Alur barang baru** — Owner memasukkan data dan harga resmi dalam satu Simpan yang mencatat otorisasi dan langsung mengaktifkan barang. Admin mengajukan data satu kali. Owner meninjau UUID yang sama, menetapkan harga resmi, lalu menyetujui atau menolak usulan dengan jejak audit. Persetujuan mengaktifkan record yang ditinjau. [Cakupan RPC INV-01 dan dependensi INV-02](../database/INV_01_MASTER_INVENTORY.md#alur-ui-inv-01)

- Admin tidak bisa mengaktifkan sparepart yang belum disahkan serta tidak bisa mengubah harga modal atau harga jual.
- Part dalam pengajuan dapat dicatat sebagai kebutuhan. Aktivasi Master memerlukan pengesahan Owner.
- Harga jual resmi wajib tersedia sebelum item masuk penawaran final.
- Harga jual resmi kosong berarti harga belum ditetapkan. Harga nol memerlukan konfirmasi gratis dan alasan Owner. Draft, Menunggu Persetujuan, dan Ditolak belum memenuhi syarat katalog penawaran resmi.
- Perubahan harga oleh Owner berlaku untuk transaksi berikutnya. Penawaran sebelumnya tetap memakai snapshot harganya.
- Barang yang telah digunakan dalam transaksi dipertahankan dalam Master dan dapat dinonaktifkan.
- Blueprint menyarankan mekanisme usulan perubahan ketika Admin hendak merevisi Master aktif. Mekanisme tersebut masih berupa rekomendasi untuk menjaga konsistensi data resmi.

## 4. Hak akses

| Aktivitas | Owner | Admin |
|---|---|---|
| Mengajukan sparepart baru | Ya | Ya |
| Mengesahkan Master baru | Ya | Tidak |
| Mengedit harga Master | Ya | Tidak |
| Melihat harga jual | Ya | Ya |
| Melihat harga modal Master | Ya | Tidak |
| Melihat margin keuntungan | Ya | Tidak |
| Menyusun estimasi dari harga resmi | Ya | Ya |
| Mengajukan pembelian | Ya | Ya |
| Menyetujui pembelian | Ya | Tidak |
| Membeli setelah ACC | Ya | Ya |
| Melihat seluruh histori biaya | Ya | Tidak |
| Melihat nominal pembelian yang ditangani sendiri | Ya | Ya |
| Mencatat penerimaan barang yang ditugaskan | Ya | Ya |

**Supabase wajib menegakkan izin ini.** Harga modal Master, margin, dan histori biaya harus terlindungi dari akses Admin melalui API, RPC, join, ekspor, dan query. Admin yang menjadi petugas pembelian hanya dapat melihat nominal transaksi yang secara eksplisit ditugaskan kepadanya. Penugasan itu tidak membuka harga modal Master atau transaksi pembelian lainnya.

## 5. Inventory

Inventory menggunakan ledger mutasi. Perubahan saldo berasal dari mutasi yang tercatat. **Stok tersedia = stok fisik − stok yang direservasi.**

| Aktivitas | Pengaruh pada stok fisik |
|---|---|
| Barang dimasukkan ke estimasi | Tidak berubah |
| Penawaran dikirim | Tidak berubah |
| Pelanggan menyetujui item | Tidak berubah |
| Stok direservasi untuk PKB | Tidak berubah |
| Owner ACC pembelian | Tidak berubah |
| Pembelian dilakukan | Tidak berubah |
| Barang diterima dan diverifikasi | Bertambah |
| Barang dikeluarkan atau digunakan untuk servis | Berkurang |
| Barang yang belum dipakai dikembalikan ke gudang | Bertambah bila sebelumnya sudah dikeluarkan |
| Penyesuaian hasil stock opname | Berubah dengan alasan dan audit |

Pembelian yang belum diterima tercatat sebagai **barang dalam pesanan**. Reservasi tidak boleh membuat stok tersedia negatif. Pengeluaran stok harus divalidasi terhadap jumlah fisik yang benar-benar tersedia.

## 6. Procurement

PR dapat berasal dari **kebutuhan PKB** saat sparepart belum tersedia atau jumlahnya kurang, atau dari **replenishment** saat stok gudang menipis.

1. Admin mengajukan Purchase Request (PR). Owner memeriksa kebutuhan, supplier, jumlah, dan anggaran, lalu menyetujui atau menolak PR yang sama. Untuk PR yang dibuat Owner, Simpan juga merekam keputusan ACC dalam transaksi yang sama.
2. Setelah ACC tercatat, petugas yang ditugaskan melakukan pembelian dengan merujuk PR dan mencatat realisasi serta bukti pembelian.
3. Petugas mencatat penerimaan berdasarkan baris pembelian dan kuantitas terverifikasi. Barang yang diterima masuk stok serta dapat dialokasikan ke PKB bila diperlukan.

- Semua pembelian wajib mendapat persetujuan Owner sebelum transaksi. Admin dapat mengajukan kebutuhan tanpa melihat harga modal Master. Owner dapat meminta harga perkiraan kepada rekanan sebelum pembelian.
- Keputusan persetujuan menyimpan barang, jumlah, nilai atau batas anggaran yang disetujui, dan identitas Owner.
- Perubahan jumlah atau biaya yang melampaui persetujuan memerlukan revisi dan ACC kembali. Catatan keputusan menyimpan aktor, keputusan, nilai yang disetujui, dan waktu.
- Barang dapat diterima sebagian. Sisa yang belum diterima tetap tercatat dalam pesanan.
- PR terkait PKB menyimpan hubungan dengan kebutuhan servis yang bersangkutan.

## 7. Integrasi estimasi, penawaran, dan pengerjaan

- **Barang Master aktif** dipilih dari katalog dengan harga jual resmi yang dikunci dalam penawaran.
- **Barang belum terdaftar** dicatat sebagai kebutuhan. Admin dapat mengajukan pembuatan Master atau penetapan harga oleh Owner. Barang baru dapat masuk penawaran final setelah disahkan dan memiliki harga jual resmi.
- Alur servis berjalan dari pengecekan atau permintaan langsung, rekomendasi pekerjaan, pemilihan jasa dan sparepart, estimasi, penawaran, persetujuan per item, pengadaan bila perlu, hingga pengerjaan dan pemakaian aktual.
- Estimasi tidak memotong stok. Admin tidak dapat mengedit harga jual dalam estimasi. Penawaran menyimpan snapshot nama item, jumlah, satuan, harga, dan total. Harga modal tidak ditampilkan kepada pelanggan.
- Pelanggan dapat menyetujui sebagian item. FR-04 membatasi pengerjaan pada item yang disetujui. ACC Owner untuk pembelian tetap diperlukan bila ada pengadaan.
- Catat sparepart yang benar-benar digunakan per pekerjaan secara terpisah dari sparepart yang diestimasi.
- Jika supplier tidak dapat menyediakan barang sesuai penawaran, Admin dapat mengajukan revisi kebutuhan. Perubahan yang memengaruhi harga atau cakupan penawaran memerlukan persetujuan yang sesuai.

[Alur dari penerimaan hingga serah terima](DJM_BUSINESS_WORKFLOW.md#alur-dari-penerimaan-hingga-serah-terima)

## 8. Dokumen dan audit

| Dokumen yang direncanakan | Tahap |
|---|---|
| Purchase Request | Pengajuan pembelian |
| Persetujuan Owner | ACC pembelian |
| Purchase Order / Bukti Pembelian | Pembelian aktual |
| Bukti Penerimaan Barang | Barang sampai |
| Laporan Mutasi Stok | Audit inventory |
| Estimasi & Penawaran Servis | Sebelum pekerjaan |
| Bukti Persetujuan Pelanggan | Sebelum pengerjaan |
| Rekap Pemakaian Sparepart | Saat atau setelah pekerjaan |

Setiap perubahan penting mencatat UUID transaksi, aktor, waktu, kondisi sebelum dan sesudah bila relevan, serta alasan perubahan. Persetujuan, realisasi pembelian, penerimaan, dan pengeluaran barang dicatat sebagai kejadian tersendiri dan merujuk record yang sudah ada. Katalog, supplier, PR, dan baris pembelian diisi sekali untuk digunakan lintas tahap. Dokumen yang sudah diterbitkan tetap dapat ditelusuri saat data Master berubah. Bekukan UI setelah UAT tahap tersebut lulus.

## 9. Batasan V1

Prioritas V1 mencakup satu lokasi stok utama, satu katalog sparepart, harga yang dikendalikan Owner, permintaan pembelian, persetujuan, penerimaan barang, mutasi stok, dan integrasi estimasi.

Multi-gudang, akuntansi lengkap, otomatisasi penilaian persediaan yang kompleks, dan integrasi supplier eksternal dapat dikembangkan pada tahap berikutnya.

## 10. Urutan implementasi

| Tahap | Scope |
|---|---|
| INV-01 | Master Supplier, kategori, satuan, dan Master Sparepart |
| INV-02 | Pengajuan Master baru dan approval Owner |
| INV-03 | Master Jasa dan harga jual terkendali |
| INV-04 | Stok awal, ledger mutasi, dan stok tersedia |
| INV-05 | Purchase Request & Owner Approval |
| INV-06 | Pembelian, penerimaan barang, dan audit |
| INV-07 | Integrasi katalog ke Estimasi & Penawaran |
| INV-08 | Reservasi dan pemakaian aktual pada pekerjaan servis |

Implementasi dilakukan bertahap sesuai dependensi, dengan pemeriksaan keamanan dan deployment per tahap. Pertahankan migration 001–023 dan data PKB produksi yang sudah ada. Tentukan nomor migration berikutnya dari ledger aktual.

## 11. Prinsip keberhasilan

- Admin mudah mengajukan barang baru tanpa mengetahui harga modal.
- Owner mengontrol katalog, harga, dan pembelian.
- Admin dapat membuat penawaran dengan harga jual resmi.
- Barang By-Order dapat ditawarkan sebelum stok tersedia.
- Pembuatan estimasi tidak mengurangi stok.
- Pembelian hanya berjalan setelah ACC Owner.
- Pemakaian aktual dapat ditelusuri sampai PKB dan pekerjaan terkait.
- Proses tetap sederhana bagi petugas bengkel.

## INV-00 · Rekonsiliasi dengan baseline

Temuan berikut berasal dari pembacaan migration resmi, kontrak terkait, dan bukti deployment yang sudah tercatat hingga 023. Status izin dan perilaku yang disebut merujuk pada definisi repo. Data dan konfigurasi produksi tidak diperiksa ulang pada INV-00. [Status migrasi](../../supabase/MIGRATION_STATUS.md) · [Status Development](../DEVELOPMENT_STATUS.md)

### Aturan bisnis yang terkonfirmasi

- Owner mengakses harga modal Master, harga jual, margin, dan histori biaya. Admin melihat harga jual serta nominal pembelian yang secara eksplisit ditugaskan kepadanya. Admin dilarang mengubah harga Master atau harga penawaran. Harga jual penawaran diambil dari harga resmi dan disimpan sebagai snapshot.
- Estimasi, pengiriman penawaran, persetujuan pelanggan, ACC pembelian, dan pencatatan pesanan tidak mengubah stok fisik. Reservasi hanya menahan stok tersedia, dengan batas saldo tersedia nonnegatif. Penerimaan aktual terverifikasi menambah stok. Pengeluaran aktual mengurangi stok satu kali. Pemakaian atau pemasangan setelah pengeluaran tercatat tidak mengurangi stok lagi. Retur dan pembalikan mempertahankan riwayat mutasi asal.
- Setiap pembelian memerlukan ACC Owner sebelum transaksi, termasuk pembelian oleh Owner sendiri. Pembeli yang ditugaskan dapat berupa Owner atau Admin. Catat pembeli aktual, supplier, dan realisasi. Penerimaan dapat bertahap. Persetujuan pelanggan per item, ACC pembelian, dan persetujuan tagihan adalah tiga keputusan terpisah.

### Kompatibilitas dan koreksi

| Area | Tersedia dan dapat digunakan kembali | Konflik atau dependensi |
|---|---|---|
| Katalog | Migration 001 memiliki `suppliers`, `part_brands`, `spareparts`, `rack_locations`, dan `service_catalog`. Sparepart memiliki UUID, SKU unik, kategori dan satuan teks, harga, minimum stok, rak, serta flag aktif. Migration 004 menyediakan katalog merek dan model kendaraan. | Belum ada generator SKU, OEM, referensi kategori/satuan, relasi supplier dan kompatibilitas jamak, metode Stock/By-Order, atau siklus pengesahan Master. Harga default nol dan flag aktif bawaan belum membuktikan harga ditetapkan atau barang disahkan Owner. |
| Akses data | Migration 002 mengaktifkan RLS internal dan mencabut akses schema, tabel, sequence, dan fungsi internal dari role klien. `djm.require_staff()` memvalidasi staf aktif. `djm_owner_daily_summary` mensyaratkan Owner. | `djm_list_spareparts` dapat dipanggil Owner/Admin dan mengembalikan `unit_cost` ke keduanya. Ini bertentangan dengan V1 serta mencerminkan aturan lama di PRD, Architecture dan AGENTS.md. Koreksi RPC lama sebelum katalog dibuka ke Admin. Menambah RPC baru yang bersih saja masih menyisakan jalur lama. |
| Stok | `stock_balances`, `stock_movements`, dan helper internal `djm.apply_stock_delta` menyediakan lock saldo, cek stok negatif, kunci idempotensi, serta audit saldo sebelum dan sesudah. Trigger menolak update/delete ledger. `djm_approve_stock_opname` sudah memeriksa Owner dan revisi saldo. Perpindahan rak tidak mengubah kuantitas. | Belum ada reservasi, penerimaan per baris, pengeluaran per pekerjaan, atau RPC pembalikan yang menautkan mutasi asal. `djm_post_purchase` mem-post seluruh baris restock dan menambah stok saat posting. `djm_submit_invoice` mengurangi stok saat pengajuan tagihan. Jalur lama dan baru perlu direkonsiliasi agar barang yang sama hanya bergerak satu kali. |
| Pengadaan | `purchases` dan `purchase_lines` menyimpan supplier, jenis, referensi PKB atau baris servis, kuantitas, biaya, dan realisasi dasar. | `djm_post_purchase` memeriksa staf aktif, tanpa pemeriksaan ACC Owner atau penugasan pembeli. `created_by` tersedia, tetapi belum ada pembeli aktual yang dimodelkan terpisah, PR/ACC berversi, penugasan penerima, atau dokumen penerimaan parsial. Jalur `direct_for_service` lama tidak memutasi stok reguler. V1 memerlukan jejak penerimaan terverifikasi dan alokasi PKB bila diperlukan. |
| Estimasi dan servis | Baseline memiliki versi penawaran, harga dan total per baris, dan persetujuan beserta kanal dan bukti. P3-03 sudah menjaga FR-04 pada pekerjaan yang ditautkan ke estimasi versi `accepted` dengan persetujuan sah pada PKB yang sama. | `customer_approvals` unik per versi. Persetujuan selektif, snapshot satuan, dan pengaitan pekerjaan per baris perlu kontrak terotorisasi. Pemakaian aktual per pekerjaan dan penetapan harga penawaran dari Master juga belum memiliki alur tulis lengkap. |
| Tagihan dan pembayaran | Tersedia tabel invoice dan baris aktual, event persetujuan versi, diskon, pembayaran, serta rujukan pembalikan pembayaran. `djm_approve_invoice` memeriksa Owner dan mencatat persetujuan tanpa mutasi stok. | Masih dibutuhkan penyusunan tagihan dari aktual yang sudah diverifikasi, pemisahan stock-out dari pengajuan tagihan, penguncian versi saat terbit, pencatatan pembayaran yang terotorisasi, serta penerbitan invoice dan kwitansi. Status dan model yang sudah ada belum menyediakan alur penerbitan tersebut. |

[001 Skema inti](../../supabase/migrations/20261119000100_001_djm_core_schema.sql) · [002 API dan izin](../../supabase/migrations/20261119000200_002_djm_security_api.sql) · [003 Fungsi transaksi](../../supabase/migrations/20261119000300_003_djm_transaction_functions.sql) · [004 Katalog kendaraan](../../supabase/migrations/20261119000400_004_djm_vehicle_catalogs.sql) · [Kontrak P3-03](../database/P3_03_SERVICE_JOBS.md) · [Panduan database](../database/IMPLEMENTATION_GUIDE.md) · [AGENTS.md](../../AGENTS.md#4-data-dan-keamanan) · [PRD v0.3](../prd/DJM_PRD_v0.3_CANONICAL.md) · [Architecture v1.0](../architecture/DJM_Architecture_Business_Logic_v1.0.md)

### Rancangan minimum INV-01 untuk review

| Area | Usulan kontrak minimum |
|---|---|
| Identitas dan referensi | Perluas `spareparts` dan `suppliers` secara additive. Pertahankan UUID dan SKU lama beserta FK transaksi. Tambahkan referensi kategori/satuan, OEM opsional, metode pengadaan, serta relasi jamak ke supplier dan katalog kendaraan sesuai granularitas yang disetujui. SKU baru dibuat server dengan constraint unik. |
| Status dan harga | Simpan status Master dan bukti penetapan harga resmi secara eksplisit agar draft, barang aktif, serta harga resmi dapat dibedakan dari nilai bawaan lama. Tetapkan pemetaan data lama sebelum mengaktifkan pembacaan V1. Catat audit atas pengesahan dan perubahan harga oleh Owner. Alur pengajuan dan pengesahan lengkap tetap di INV-02. |
| API baca | Daftar dan detail dengan UUID stabil, paginasi, dan daftar kolom yang eksplisit. Untuk Admin, kembalikan data operasional dan harga jual resmi. Untuk Owner, gunakan proyeksi biaya yang dibatasi dengan role di server. Terapkan batas yang sama untuk join, agregat, filter, dan ekspor. Tinjau kontrak `djm_list_spareparts` lama sehingga Admin juga kehilangan akses biaya dari pintu itu. |
| API tulis | Validasi staf aktif, izin aksi, dan kolom di server. Perubahan harga dan aktivasi hanya oleh Owner sesuai tahapan yang disetujui. Tolak input harga dari Admin. Gunakan pola `command_requests`, versi perubahan dan audit yang sudah dipakai pada Master Data. Pertahankan penonaktifan untuk barang yang sudah punya histori transaksi. |
| Batas akses | Pertahankan `djm` sebagai schema internal tanpa akses tabel untuk klien. Batasi `EXECUTE` RPC sisi publik dan cek peran melalui profil aktif. Pastikan view, respons RPC, detail error, audit, dan file ekspor menerapkan aturan biaya yang sama. Nominal pembelian kelak diperiksa dengan penugasan yang tersimpan, berdasarkan identitas sesi dan transaksi yang diminta. |

Pola pembacaan dengan paginasi, idempotensi simpan, versi dan audit sudah tersedia pada Master Mekanik. [Migration 015](../../supabase/migrations/20261123001500_015_mechanic_management.sql)

### Kontrak minimum tahap pengadaan dan mutasi

| Kontrak berikutnya | Data dan pengaman minimum yang diusulkan |
|---|---|
| PR dan keputusan Owner · INV-05 | PR menyimpan asal kebutuhan, PKB atau kebutuhan servis bila terkait, baris barang, jumlah, supplier yang ditinjau, dan aktor. Keputusan Owner merujuk versi pengajuan dan menyimpan barang, jumlah, nilai atau batas anggaran, aktor, waktu, dan alasan. Perubahan yang melampaui persetujuan kembali ke ACC. |
| Pembelian / Order · INV-06 | Realisasi merujuk PR dan versi ACC yang berlaku, supplier aktual, pembeli yang ditugaskan, pembeli aktual, waktu transaksi, barang, jumlah, biaya, serta bukti. Server memeriksa keputusan Owner sebelum tindakan pembelian dan memvalidasi akumulasi realisasi terhadap jumlah serta batas yang disetujui. Admin hanya membaca nominal transaksi yang ditugaskan kepadanya. |
| Goods Receipt · INV-06 | Dokumen penerimaan mengacu ke baris pembelian dan identitas penerima yang berwenang, dengan waktu, kuantitas aktual terverifikasi, dan jejak audit. Satu baris pembelian dapat memiliki beberapa penerimaan. Gunakan saldo sisa yang dihitung dari penerimaan terverifikasi dan cegah pencatatan ganda atau lintas pembelian. Komit penerimaan dan mutasi masuk dalam satu transaksi, dengan kunci idempotensi per baris penerimaan. |
| Reservasi, pengeluaran, pemakaian, dan pembalikan · INV-04/08 | Reservasi merujuk PKB dan kebutuhan terkait serta diperiksa di bawah lock saldo yang sama dengan pengeluaran. Pengeluaran divalidasi terhadap saldo fisik dan reservasi yang berlaku. Pemakaian menaut ke mutasi pengeluaran untuk pekerjaan yang sama. Pembalikan atau retur menambah mutasi tertaut dengan aktor, waktu, jumlah dan alasan. Cegah pengembalian ganda berdasarkan mutasi asal. Pertahankan sumber mutasi lama ketika mekanisme baru diaktifkan. |

### Keputusan terbuka dan urutan

| Kapan diperlukan | Keputusan atau pekerjaan yang masih terbuka |
|---|---|
| **Prasyarat INV-01** | Sebelum membuka katalog ke Admin, selaraskan aturan biaya pada kontrak lama dan pilih perubahan kompatibel pada RPC lama. Sebelum memetakan data produksi, setujui pemetaan kategori dan satuan teks, granularitas kompatibilitas, serta arti nilai nol dan flag aktif historis. Jika INV-01 menyertakan perubahan referensi supplier/kategori/satuan, tentukan siapa yang boleh mengelolanya. Rancangan katalog dapat ditinjau sambil keputusan tersebut diselesaikan. |
| **Dapat ditunda ke INV-02/03** | Mekanisme usulan perubahan Master aktif oleh Admin dan rincian harga/tarif Master Jasa. Aturan pengesahan dan pembatasan harga yang sudah disepakati tetap berlaku. |
| **Dapat ditunda ke INV-04–08** | Sumber saldo awal, cutover jalur posting pembelian dan invoice dengan ledger lama, alokasi pembelian langsung ke PKB, waktu pelepasan reservasi, penanganan penerimaan selisih, pembatalan sisa, retur supplier dan retur setelah stok keluar. Tentukan bentuk PO formal atau bukti pembelian per skenario. FR-12 membolehkan pembelian langsung tanpa PO formal. PR dan ACC Owner tetap berlaku sesuai V1. |
| **Dapat ditunda ke billing** | Verifikasi aktual, kontrak invoice dan versi terbit, keputusan Owner sesuai kebijakan kwitansi, penomoran, DP/pembayaran parsial, void atau pembalikan pembayaran, dan penerbitan kwitansi. Ketentuan ini tidak menghalangi Master Sparepart. |

Rekomendasi urutan mengikuti INV-01 hingga INV-08 di atas. Dahulukan kontrak katalog dan pembatasan akses biaya, lalu pengesahan serta harga, ledger dasar, PR/ACC, realisasi dan penerimaan, penawaran dengan persetujuan item, dan akhirnya reservasi serta pemakaian. Tentukan peralihan jalur mutasi masuk sebelum mengaktifkan penerimaan dan jalur mutasi keluar sebelum mengaktifkan pengeluaran aktual. Billing menyusul pekerjaan aktual yang terverifikasi dan kebijakan keuangan yang disetujui. Pertahankan identitas, riwayat, faktur, dan saldo lama. Nomor migration berikutnya mengikuti ledger yang diperiksa pada tahap implementasi.

[Keputusan terbuka](../decisions/OPEN_DECISIONS.md) · [Alur servis dan dependensi billing](DJM_BUSINESS_WORKFLOW.md#inv-00--dependensi-billing)
