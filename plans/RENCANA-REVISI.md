# Rencana Revisi DJM

Disusun 29 Desember 2026 dari [REVISI-DJM.md](REVISI-DJM.md). **Status: disetujui dikerjakan bertahap pada 29 Desember 2026. Migration 064 sudah diterapkan ke produksi. Migration 065 juga sudah diterapkan ke produksi. Migration 066 (barang Daftar Harga masuk master) juga sudah diterapkan ke produksi. Migration 067 (tahap 3, stok dari PKB) dan 068 (tahap 4 bagian 1, mekanik sekali pilih dan batas harga non-stok) juga sudah diterapkan ke produksi, sehingga nomor migration tahap 3 dan seterusnya bergeser.**

> **Perubahan setelah jawaban Owner (29 Desember 2026).** Bagian ini mengalahkan bagian lain di dokumen ini bila berbeda.
>
> - **Harga Excel hanya acuan.** Import tidak mengisi modal maupun harga jual. Keduanya selalu ditetapkan Owner.
> - **Daftar harga disimpan terpisah dari master sparepart.** Semua baris masuk sebagai katalog acuan dengan stok 0 dan bisa dicari. Barang baru masuk master saat dipakai atau dibeli. Alasannya: master mewajibkan harga jual untuk barang aktif, dan 53 ribu barang tanpa harga akan memenuhi antrean ACC serta memperlambat semua daftar.
> - **Kelompok preview naik/turun** membandingkan harga acuan lama dan baru. Perubahan di atas 30% ditandai, dan harga jual tidak pernah ikut berubah.
> - **HMID dan HMI-QP** diimport apa adanya dari file sekarang. Semua barang HMID masuk; nomor `USE` ditandai sudah diganti.
> - **Migration 064 dan 065 ditukar:** 064 = modal terkunci dan riwayat harga, 065 = katalog harga acuan, pencarian, dan import. `list_price` di tabel sparepart tidak jadi dibuat.
> - **Modal transaksi lama** tidak diisi dengan perkiraan di database. Laporan margin nanti yang menandainya.
> - Pertanyaan lain memakai kolom usulan. Nomor 8, 9, 17, dan 18 ditanyakan lagi saat tahapnya dikerjakan.

Sumber pemeriksaan: kode di commit `d489ee7`, database lokal yang dibangun dari migration 001–063, dan pembacaan produksi (hanya jumlah baris, daftar fungsi, dan setelan; tanpa data pelanggan). Fungsi dan jumlah kolom produksi cocok dengan lokal, kecuali satu fungsi tambahan `public.rls_auto_enable()` yang tidak ada di migration repo.

## Ringkasan

1. **Kedua Excel berisi harga ke pelanggan termasuk PPN, bukan harga modal.** Judul kolomnya `HET 01 Nov 2026 (Termasuk PPN)` dan `R_PRICE(Inc PPN)`. Tidak ada kolom modal, jadi import ini saja belum cukup untuk laporan margin.
2. **Jumlah barisnya 53.369, bukan belasan ribu.** HMID saja berisi 50.788.
3. **Tidak ada part number yang sama di kedua file.** Yang sama hanya nomor referensi pabriknya (lihat 2.4).
4. **Aplikasi belum siap untuk 53 ribu barang.** Daftar sparepart, stok, dan penawaran mengunduh seluruh master per 100 baris, sekitar 534 permintaan setiap dibuka. Pencarian harus pindah ke server **sebelum** import.
5. **Harga modal saat transaksi belum disimpan.** Setiap transaksi baru sebelum ini diperbaiki tidak punya margin yang pasti. Karena itu perbaikannya masuk tahap awal.
6. **Produksi tidak punya backup otomatis yang terlihat.** API Supabase mengembalikan daftar backup kosong dan PITR mati. Backup manual wajib sebelum setiap migration dan import.

## 1. Perbandingan revisi dengan sistem sekarang

### PKB dan operasional

| # | Poin | Status | Kondisi sekarang |
|---|---|---|---|
| 1 | Alur PKB dipersingkat, mekanik tidak dipilih dua kali | **Belum** | Bug terkonfirmasi. Mekanik di Catat Pengecekan hanya disimpan sebagai pemeriksa. `djm_save_workshop_record` membuat pekerjaan tanpa mekanik, lalu tombol Mulai meminta memilih lagi. |
| 2 | Tambah jasa/sparepart saat PKB berjalan, cukup lisan | **Sebagian** | Bisa menambah pekerjaan atau merevisi penawaran, tetapi melewati penawaran lengkap. Revisi meminta keputusan ulang. Admin dan jam tercatat; **nama penyetuju tidak punya kolom**. |
| 3 | Jasa di luar master diketik di PKB | **Belum** | Baris jasa wajib menunjuk master jasa. Admin hanya bisa meminta harga untuk jasa yang sudah ada. |
| 4 | Halaman kendaraan menginap otomatis | **Sebagian** | Rencana menginap dan surat titip dicatat manual per PKB. Belum ada halaman daftar dan jam tutup. |
| 5 | Toggle selesaikan tagihan tanpa ACC Owner | **Sebagian** | Ada setelan ACC **penawaran** di database (sekarang mati), tanpa tampilan. Tagihan aktual dan nota langsung selalu perlu ACC. Diskon hanya Owner. |

### Sparepart dan update harga

| # | Poin | Status | Kondisi sekarang |
|---|---|---|---|
| 6 | Part number sebagai kunci dan ditonjolkan | **Sebagian** | Kunci unik sekarang merek + part number + spesifikasi. SKU internal lebih menonjol, dan part number sengaja tidak dicetak di penawaran. |
| 7 | Non-stock: admin isi modal dan jual, minimal modal × 1,2 | **Sebagian** | Admin bisa mengusulkan keduanya, lalu menunggu ACC Owner. Batas 1,2 belum ada. |
| 8 | Barang di luar master masuk sebagai non-stock | **Ada** | Tersedia per pekerjaan PKB. |
| 9 | Import Excel dengan preview | **Belum** | |
| 10 | Pemetaan kolom tersimpan | **Belum** | |
| 11 | Preview naik/turun/bermasalah/tidak wajar | **Belum** | |
| 12 | Item yang tidak ada di file tetap aman | **Belum** | Bagian dari import. |
| 13 | Riwayat harga | **Sebagian** | Tercampur di catatan audit; belum ada tabel dan tampilan. |
| 14 | Transaksi lama memakai harga saat transaksi | **Sebagian** | Harga **jual** sudah dikunci di penawaran, tagihan, dan nota. Harga **modal** stok belum. |

### Stok

| # | Poin | Status | Kondisi sekarang |
|---|---|---|---|
| 15 | Import masuk dengan stok 0 | **Belum** | Bagian dari import. |
| 16 | Penambahan stok tercatat siapa dan kapan | **Ada** | Mutasi stok tidak bisa diubah atau dihapus. Opname hanya Owner; belanja oleh Owner dan Admin. |
| 17 | Import tidak mengubah stok | **Belum** | Bagian dari import. |
| 18 | Stok 0 bisa dipakai, isi stok langsung di PKB | **Sebagian** | Stok 0 bisa ditawarkan, tetapi ditolak saat barang keluar atau pekerjaan diselesaikan. Isi stok harus pindah halaman. |
| 19 | Boleh dilewati dan ditandai "belum diopname" | **Belum** | Setiap barang keluar sekarang wajib punya mutasi stok. |

### Harga, laporan, dokumen

| # | Poin | Status | Kondisi sekarang |
|---|---|---|---|
| 20 | Diskon jasa dan sparepart masing-masing | **Sebagian** | Ada diskon per baris dan diskon total, hanya oleh Owner. Aturan rinci menyusul. |
| 21 | DP untuk total tagihan | **Ada** | Pembayaran tercatat pada PKB, bukan pada jasa. |
| 22 | Laporan margin | **Belum** | Laporan harian dan tahunan tersedia tanpa margin. |
| 23 | Masuk laporan hanya jika selesai dan lunas | **Ada** | Kwitansi terbit setelah pekerjaan selesai, tagihan di-ACC, dan lunas. Penjualan servis memakai tanggal kwitansi itu. Margin tinggal memakai tanggal yang sama. |
| 24 | Rekap memisahkan jasa dan sparepart | **Belum** | Yang dipisah sekarang servis dan nota langsung. |
| 25 | Dokumen memisahkan jasa dan sparepart | **Belum** | Baris masih bercampur. |
| 26 | KM dan telepon di semua dokumen | **Sebagian** | KM hanya di surat titip, telepon hanya di nota langsung. Datanya sudah ada. |
| 27 | Nomor rekening di invoice | **Belum** | |
| 28 | PDF modern dan cetak 3 lapis | **Sebagian** | PDF A4 ada, cetak 3 lapis belum. |

### Kendaraan, riwayat, pengingat

| # | Poin | Status | Kondisi sekarang |
|---|---|---|---|
| 29 | Cari plat/rangka lalu pindah tangan | **Sebagian** | Pencarian ada di Master Data. Tombol pindah tangan ada tetapi mati, belum ada fungsi server. |
| 30 | Riwayat mengikuti nomor rangka | **Sebagian** | Data PKB sudah melekat ke kendaraan, jadi tetap ada saat plat atau pemilik berganti. Tampilannya belum ada. |
| 31 | Halaman service record | **Belum** | Detail Kendaraan masih bertuliskan "menunggu integrasi PKB". |
| 32 | Lima jenis pengingat | **Sebagian** | Hanya oli mesin, 6 bulan. |
| 33 | Timer diulang bila servis dikerjakan lagi | **Sebagian** | Sudah berjalan untuk oli mesin. |
| 34 | WA semi-otomatis | **Sebagian** | Daftar dan tombol WA dengan pesan terisi sudah ada untuk oli. |

**Jumlah: 4 sudah ada, 16 sebagian, 14 belum ada.**

## 2. Hasil pemeriksaan Excel

### 2.1 Struktur

| | MANDO | HMI-QP | HMID |
|---|---|---|---|
| File | Data Mando … 10 DEC 2026 | file yang sama | PRICE LIST HMID JUNI 2026 |
| Sheet | `MANDO` | `HMI-QP` | `R Price _260304` |
| Sumber di file | PT Cakra Indonesia Autopart | PT Cakra Indonesia Autopart | HMI-HEAD OFFICE |
| Baris judul | 3 | 3 | 4 (baris 3 hanya angka 1–4) |
| **Baris barang** | **1.903** | **678** | **50.788** |
| Part number | `PART NO.` | `PART NO.` | `PART NUMBER` |
| Nama | `PART NAME` | `PART NAME` | `DESCRIPTION` |
| Harga | `HET 01 Nov 2026 (Termasuk PPN)` | sama | `R_PRICE(Inc PPN)` |
| Kolom lain | BEFORE PART, PART REFF., CATEGORY, BRAND, MODEL, PRODUCT, OH 10.12.2026, KETERANGAN | sama tanpa CATEGORY, ditambah Qty Pack | MODEL CODE |
| Baris kaki | tidak ada | 1 baris kosong | baris kosong, tanggal, `Total Items 50788` (cocok) |
| Harga terendah–tertinggi | 11.000 – 10.475.000 | 10.000 – 2.972.000 | 3.027 – 440.570.766 |

Sheet kelima, `Code Unit` (59 baris data), adalah kamus kode model, misalnya `TM` = Santa Fe TM. Isinya bukan barang dan tidak diimport sebagai sparepart. Kode `OS` dan `GW` muncul dua kali, dan 3.159 baris HMID memakai minimal satu kode yang tidak ada di kamus atau kosong. Kompatibilitas mobil karena itu tidak dipasang otomatis.

Jebakan pemetaan:

- `BRAND` di file Mando adalah **merek mobil**. Merek sparepart ada di `CATEGORY` (isinya `MANDO`), dan kategori barang ada di `PRODUCT`.
- Judul harga dan stok memuat tanggal, jadi akan berubah di file berikutnya. Pencocokan judul harus mengabaikan tanggal.
- `OH 10.12.2026` adalah stok pemasok (total 27.911 dan 29.055), bukan stok DJM. **Kolom ini diabaikan.**
- File HMID bernama Juni 2026, tetapi periodenya `04.03.2026` dan nama sheetnya `260304`. Kemungkinan ini harga Maret 2026.

### 2.2 Format part number

| Sheet | Bentuk umum | Catatan |
|---|---|---|
| MANDO | `MDW010004`, `HC976743M001`, `MPH26` | 5–15 karakter. Empat nomor memuat titik, misalnya `MB127RU25.4`. |
| HMI-QP | `51720-02000HMI` | 653 berakhiran `HMI`; 15 tidak punya nomor referensi; 44 berawalan nol. |
| HMID | `51720-02000`, `58101-3XA20` | 4–16 karakter, 750 berawalan nol. |

Semua part number tersimpan sebagai teks, jadi angka nol di depan masih utuh.

### 2.3 Data kosong, dobel, dan bermasalah

- **Tidak ada** part number, nama, atau harga yang kosong, dan tidak ada harga nol, di ketiga daftar barang.
- **Tidak ada** part number yang persis dobel dalam satu sheet.
- **HMID punya 67 pasangan/kelompok yang mirip (135 baris)**, berbeda hanya pada tanda hubung, spasi, atau karakter asing; 63 di antaranya berbeda harga. Contoh: `55343-3A000DS` Rp. 67.609 dan `55343-3A000-DS` Rp. 82.251. Tanda hubung karena itu tidak boleh dibuang saat mencocokkan.
- **Nomor rusak atau salah ketik di HMID:** `43119-28003聽` (baris 6268), `91841=S8050` (46945), spasi di akhir `71120-I6A10 ` (40048), dan lima nomor berhuruf kecil (13678, 26176, 29050, 48987, 50709).
- **798 baris HMID bertanda "USE"**, artinya nomor lama yang sudah diganti, misalnya `**USE**11251-08206K`. Nomor penggantinya ditemukan di file untuk 733 baris.
- Kosong pada kolom pelengkap: MODEL CODE 10 baris; PART REFF. HMI-QP 15 baris; BEFORE PART 1.568 baris MANDO dan semua HMI-QP.
- Satu harga HMID berpecahan: `52900-1C900YG1` 836.601,31.
- Ada 69 barang di atas Rp. 100 juta, misalnya baterai mobil listrik dan mesin. Nilainya wajar tetapi perlu ditandai.
- Spasi berlebih di nama: 4.110 baris HMID. Dirapikan otomatis.
- MANDO baris 1889 punya sisa data di luar tabel (kolom M ke kanan), dan nama di baris 1674 adalah rumus ke file lain. Keduanya masih terbaca benar.

### 2.4 Part number di kedua file dengan harga berbeda

**Nol**, baik dibandingkan persis maupun setelah tanda baca dibuang. MANDO dan HMI-QP juga tidak berbagi part number.

Yang sama adalah nomor referensi pabrik (OEM):

| Pembanding | Baris yang referensinya ada di HMID | Harga berbeda |
|---|---|---|
| MANDO (`PART REFF.`) | 1.034 dari 1.903 | 1.034 |
| HMI-QP (`PART REFF.`) | 425 dari 678 | 425 |
| HMI-QP tanpa akhiran `HMI` | 423 dari 678 | 423 |

| Nomor pabrik | HMID | MANDO | HMI-QP |
|---|---|---|---|
| 51720-02000 | Rp. 771.561 | Rp. 371.000 (`MDW010004`) | Rp. 182.000 (`51720-02000HMI`) |
| 41421-02000 | Rp. 329.115 | Rp. 198.000 (`EBC00001K`) | Rp. 204.000 (`41421-02000HMI`) |
| 97674-3M001 | Rp. 2.283.492 | Rp. 978.000 (`HC976743M001`) | – |

Ini tampaknya **barang berbeda merek untuk fungsi yang sama**, bukan konflik harga. Masing-masing tetap menjadi barang sendiri, dan nomor referensi dipakai untuk pencarian sehingga admin bisa melihat pilihannya. Dua belas barang Mando/HMI-QP lebih mahal daripada padanan HMID termurahnya, misalnya `EGENH00051` Rp. 81.000 dan Rp. 33.189; ini layak dicek pemasok.

## 3. Rancangan import

### 3.1 Profil kolom

Satu profil per pemasok, berisi aturan untuk setiap sheet. Profil disimpan dan dipakai lagi; perubahan profil tidak memengaruhi import lama.

| Aturan | MANDO | HMI-QP | HMID |
|---|---|---|---|
| Pemasok (perlu dipastikan) | PT Cakra Indonesia Autopart | sama | Hyundai / HMID |
| Merek sparepart (perlu dipastikan) | MANDO | HMI QP | Hyundai Genuine |
| Baris judul | 3 | 3 | 4 |
| Kategori | PRODUCT | Product | kosong |
| Nomor referensi | PART REFF. + BEFORE PART | PART REFF. | kosong |
| Teks model mobil | BRAND + MODEL | BRAND + MODEL | MODEL CODE |
| Arti harga | HET termasuk PPN | sama | sama |
| Akhir data | baris kosong | baris kosong | baris kosong; cocokkan `Total Items` |
| Diabaikan | No., OH, KETERANGAN | No., OH, Qty Pack, KETERANGAN | – |

Aturan umum:

- Kolom dikenali dari judul, tanpa memperhatikan huruf besar, spasi, dan tanggal. Bila judul tidak cocok, sistem berhenti dan meminta pemetaan; sistem tidak menebak dari posisi.
- Part number dibaca sebagai teks. Hanya spasi tepi yang dibuang dan huruf dibuat besar; tanda hubung dipertahankan. Sel yang berisi **angka** ditandai bermasalah karena nol di depannya mungkin sudah hilang.
- Kunci pencocokan adalah **merek + part number**. Bila nomor yang sama ada pada merek lain, tampilkan peringatan.
- Satuan awal `pcs` karena file tidak punya kolom satuan.

### 3.2 Alur

1. **Pilih file dan profil.** File dibaca di peramban, di proses terpisah agar layar tidak macet, lalu baris hasilnya dikirim bertahap ke tabel sementara. Master belum berubah.
2. **Periksa di server.** Server mencocokkan setiap baris dengan master dan memberi satu kelompok.
3. **Preview.** Ada jumlah per kelompok, pencarian, dan halaman per 50 baris. Tampil part number, nama, harga lama, harga baru, selisih, dan persentase.
4. **Konfirmasi oleh Owner.** Owner menuliskan tanggal berlaku. Baris bermasalah dilewati dan dilaporkan, tidak menahan baris yang benar.
5. **Simpan bertahap**, 500 baris per permintaan dengan progres. Bila koneksi putus, proses dilanjutkan tanpa menyimpan dobel.
6. **Hasil.** Ringkasan, unduhan baris bermasalah, dan tombol Batalkan Import.

| Kelompok preview | Aturan | Tindakan awal |
|---|---|---|
| Item baru | Merek + nomor belum ada | Dibuat dengan stok 0 |
| Harga naik / turun | Berbeda dari harga daftar terakhir | Diperbarui |
| Tidak berubah | Sama | Dilewati |
| Bermasalah | Nomor/nama/harga kosong, dobel, karakter asing, harga nol atau bukan angka, barang master masih menunggu ACC | **Tidak disimpan** |
| Perlu dicek (tanda tambahan) | Berubah lebih dari 30%, harga di atas Rp. 100 juta, nomor mirip, nomor diganti (`USE`), harga di bawah modal | Owner memilih per baris atau per kelompok |

Bila harga barang di master berubah antara preview dan simpan, baris itu ditahan dan diminta diperiksa ulang.

### 3.3 Jaminan stok

- Fungsi import tidak menulis ke `stock_balances`, `stock_movements`, atau `stock_opnames`.
- Kolom jumlah di Excel tidak dikirim ke server sama sekali.
- Barang di master yang tidak ada di file tidak disentuh.
- Uji wajib: isi ketiga tabel stok dibandingkan sebelum dan sesudah import; harus identik.

### 3.4 Riwayat harga

Satu tabel mencatat harga daftar, harga jual, dan modal sebelum serta sesudah, beserta sumber, tanggal berlaku, pelaku, dan waktu. Pencatatan dilakukan database pada **setiap** perubahan: import, edit manual, atau modal rata-rata dari belanja. Riwayat tidak bisa diedit atau dihapus.

Batalkan Import mengembalikan harga lama hanya untuk barang yang belum berubah lagi setelahnya. Item baru dinonaktifkan bila belum pernah dipakai, tidak dihapus.

### 3.5 Hasil uji kelayakan

Diuji di komputer kerja, bukan di HP atau produksi:

- Pustaka `read-excel-file` (MIT) membaca kedua file dengan benar, masing-masing sekitar 0,1 dan 0,4 detik. Ini satu dependensi baru.
- Memasukkan 500 barang ke master berisi 53 ribu memakan sekitar 0,05 detik. Satu transaksi untuk 52 ribu baris memakan **55 detik**, sedangkan batas produksi 8 detik. Karena itu penyimpanan harus bertahap.
- Dengan 53 ribu barang, daftar belanja material mengirim sekitar 15 MB sekali buka dan daftar Barang 3,3 MB.
- Database lokal tumbuh dari 19 MB menjadi 54 MB, belum termasuk riwayat dan tabel sementara. Kuota paket Supabase perlu dicek.
- 53.369 barang memiliki 19.423 nama unik. `BOLT` saja dipakai 708 nomor, sehingga nama tanpa part number tidak cukup untuk memilih barang.
- Pada 18 nama, file memberi kategori berbeda. Master menyimpan kategori per nama Barang, jadi kategori pertama yang dipakai dan sisanya ditandai di preview.

## 4. Perubahan database

Semua berupa migration baru. Tabel dan kolom lama tidak dihapus. Nomor di bawah adalah urutan rencana.

| Migration | Isi | Dampak ke data lama |
|---|---|---|
| **064** Cari sparepart | RPC pencarian per halaman (part number, nama, referensi) dan detail per ID; indeks pencarian. Kolom baru di `spareparts`: `reference_numbers`, `fitment_note` | Tidak ada |
| **065** Modal dan riwayat harga | `sparepart_price_history` dengan pencatat otomatis; `spareparts.list_price` dan `list_price_date`; `unit_cost` di `pkb_stock_events` dan `counter_sale_lines` | Harga sekarang dicatat sebagai riwayat awal. Modal transaksi lama diisi dari modal saat ini dan **ditandai perkiraan** |
| **066** Import | `price_list_profiles`, `price_list_imports`, `price_list_rows`; RPC unggah, periksa, preview, simpan, batalkan | Hanya berubah setelah Owner konfirmasi |
| **067** Stok dari PKB | `stock_balances.last_counted_at/by`; `pkb_stock_events.movement_id` boleh kosong **hanya** untuk pemakaian "belum diopname"; RPC isi stok fisik dari PKB | Catatan lama tetap punya mutasi |
| **068** Pengaturan | `workshop_settings`: jam tutup, rekening, mode tanpa ACC; perubahan tercatat di audit | Nilai awal sama dengan perilaku sekarang (mode mati) |
| **069** PKB ringkas | Mekanik pemeriksa disalin ke pekerjaan; tambah item lisan dengan nama penyetuju; jasa usulan dan konfirmasi Owner; batas 1,2 untuk non-stock | Kolom baru boleh kosong untuk data lama |
| **070** Laporan margin | RPC margin harian, bulanan, tahunan; rekap jasa dan sparepart | Hanya membaca |
| **071** Kendaraan | RPC pindah tangan, service record, daftar kendaraan menginap | Riwayat pemilik lama ditutup dengan tanggal, tidak dihapus |
| **072** Pengingat | Tabel jenis pengingat dan interval; batasan "hanya oli mesin" diperluas | Jadwal oli tetap |

Penjelasan untuk bagian yang rawan:

- **Stok dari PKB.** Contoh: fisik 5, dipakai 2. Admin mengisi 5; sistem mencatat opname +5 lalu keluar −2, sisa 3. Bila dilewati, item tetap masuk tagihan tanpa mutasi stok dan diberi tanda. Opname berikutnya menghitung fisik yang tersisa, jadi pemakaian tadi tidak dipotong lagi.
- **Mode tanpa ACC.** Tagihan tetap menyimpan siapa yang menyetujui dan bahwa mode sedang menyala. Mematikan mode tidak mengubah tagihan yang sudah selesai. Server yang menegakkan aturan ini, bukan hanya tampilan.
- **Kendaraan menginap.** Daftar dihitung saat halaman dibuka: kendaraan belum diserahkan dan sudah melewati jam tutup terakhir. Tidak perlu tugas terjadwal di server.
- **Margin.** Penjualan sesudah diskon dikurangi modal saat dipakai. Barang tanpa modal ditampilkan terpisah sebagai "modal belum diisi", tidak dihitung Rp. 0.

## 5. Tahapan pengerjaan

Setiap tahap dirilis sendiri, setelah tahap sebelumnya dicoba di produksi.

| Tahap | Hasil yang bisa dipakai | Migration | Syarat lulus |
|---|---|---|---|
| **0. Persiapan** | Keputusan dicatat, backup pertama lulus uji pulih, ledger migration dirapikan | – | Isi hasil pemulihan sama dengan produksi |
| **1. Fondasi sparepart** | Pencarian cepat, part number menonjol, modal terkunci per transaksi, riwayat harga | 064–065 | Lancar dengan 53 ribu barang; total transaksi lama tidak berubah |
| **2. Import harga** | Profil, preview, simpan, batalkan | 066 | Angka preview sama dengan bagian 2; stok identik sebelum dan sesudah |
| **3. Stok di PKB** | Isi stok fisik tanpa pindah halaman, tanda belum diopname | 067 | Contoh 5 − 2 = 3; dilewati tidak membuat stok minus |
| **4. PKB ringkas** | Mekanik sekali pilih, tambah item lisan, jasa baru, non-stock 1,2, toggle Owner | 068–069 | Alur penuh dicoba saat toggle mati dan menyala |
| **5. Dokumen dan laporan** | Jasa dan sparepart terpisah, KM, telepon, rekening, cetak 3 lapis, margin | 070 | Margin cocok dengan hitungan tangan pada contoh transaksi |
| **6. Kendaraan** | Pindah tangan, service record, kendaraan menginap | 071 | Riwayat tetap ada setelah ganti plat dan pemilik |
| **7. Pengingat** | Lima jenis servis dengan tombol WA | 072 | Servis ulang mengulang timer jenis itu saja |

Tahap 4 memangkas langkah berikut: pilih mekanik kedua, penawaran ulang untuk tambahan lisan, dan ACC harga jasa yang menahan pekerjaan. Form masuk tetap meminta pelanggan, kendaraan, KM, dan keluhan. Kirim WA otomatis lewat API berbayar tidak termasuk rencana ini.

Uji di setiap tahap: lint, typecheck, unit test, Playwright (320–1440 px), dan `supabase/tests/run_local.sh`. Uji SQL baru dijalankan juga di PostgreSQL 17 karena produksi memakai versi itu, sedangkan uji sekarang memakai 16.

## 6. Backup dan pemulihan

Kondisi sekarang: database 20 MB, 3 PKB (semuanya sudah ditutup), 2 sparepart, 3 pelanggan. Backup terakhir yang tercatat adalah 26 Desember 2026, sebelum data ini masuk.

**Kapan:** sebelum setiap migration dan sebelum setiap konfirmasi import.

1. Hentikan input sebentar, lalu catat jumlah baris semua tabel `djm`.
2. Buat backup lengkap dengan `pg_dump` versi 17 atau lebih baru. Kata sandi database diisi sendiri oleh pemilik akun, tidak lewat chat:

```bash
pg_dump "$DJM_DB_URL" --format=custom --no-owner --schema=djm --schema=public --schema=auth --schema=supabase_migrations --file="djm-$(date +%Y%m%d-%H%M).dump"
```

3. Catat SHA-256, lalu simpan di dua tempat milik DJM. **Jangan masukkan ke repo** karena berisi data pelanggan.
4. Pulihkan ke database lokal kosong dan bandingkan jumlah baris serta total stok, tagihan, dan pembayaran. Backup dianggap sah hanya setelah langkah ini lulus.
5. Jalankan migration pada salinan itu lebih dulu, baru ke produksi.
6. Setelah produksi, bandingkan lagi jumlah baris dan total yang sama.

Bila kata sandi database tidak tersedia, cadangan dibuat lewat Management API seperti 26 Desember dan tetap wajib lulus uji pulih.

**Bila terjadi masalah:**

- Harga salah: pakai Batalkan Import.
- Fungsi salah: terapkan migration koreksi. Tabel baru dibiarkan dan tidak mengganggu yang lama.
- Pulihkan seluruh database hanya sebagai pilihan terakhir, karena transaksi setelah backup akan hilang.

**Ledger migration.** Catatan resmi di produksi berhenti di 049, sedangkan 050–063 sudah diterapkan lewat SQL. Jangan menjalankan `supabase db push` atau mengulang migration lama sebelum ini dirapikan dengan izin terpisah.

## 7. Pertanyaan

Kolom usulan dipakai bila kamu setuju. **Nomor 1–6 harus dijawab sebelum Tahap 1 dan 2.**

### Harga dan import

| # | Pertanyaan | Usulan |
|---|---|---|
| 1 | Harga di Excel itu modal atau jual? Judulnya menunjuk harga jual (HET dan R_PRICE). | Harga daftar, dipakai sebagai harga jual awal |
| 2 | Judulnya menyebut sudah termasuk PPN. Apakah harga jual DJM ke pelanggan sama persis, atau HET dikurangi/ditambah persen tertentu? Apakah PPN perlu ditulis terpisah di invoice? | Sama dengan HET, tanpa PPN terpisah |
| 3 | Dari mana harga modal? Misalnya potongan tetap dari HET per pemasok, atau diisi saat belanja. Modal dicatat dengan atau tanpa PPN? | Dari belanja nyata, termasuk PPN bila PPN tidak dikreditkan |
| 4 | Semua 50.788 barang HMID dimasukkan, atau hanya yang relevan? 798 nomor lama bertanda `USE` ikut? | Semua masuk; nomor `USE` ditampilkan sebagai "sudah diganti" dan tidak aktif |
| 5 | Apakah HMID ini daftar terbaru? File bernama Juni, isinya Maret 2026. Siapa nama pemasoknya, dan apa merek yang benar untuk sheet HMI-QP? | Minta file terbaru sebelum import produksi |
| 6 | Saat harga daftar berubah, apakah harga jual yang pernah diubah manual oleh Owner ikut diganti? Berapa batas perubahan tidak wajar? | Tidak otomatis, masuk "perlu dicek"; batas 30% |

### Izin (berbeda dari aturan sekarang)

PRD dan `AGENTS.md` melarang Admin mengubah harga jual serta menyetujui diskon dan koreksi stoknya sendiri. Revisi ini mengubah sebagian aturan itu, jadi perlu persetujuan jelas dan akan dicatat sebagai keputusan baru.

| # | Pertanyaan | Usulan |
|---|---|---|
| 7 | Barang non-stock dengan jual ≥ modal × 1,2: langsung berlaku tanpa ACC Owner? Bolehkah Owner menjual di bawah batas, misalnya garansi? | Admin langsung berlaku; Owner boleh dengan alasan |
| 8 | Saat toggle ON, berapa batas diskon Admin? Berlaku juga untuk penawaran dan nota langsung? | Berlaku untuk ketiganya, diskon tidak boleh membuat harga di bawah modal |
| 9 | "Terima pembayaran sementara" itu DP/cicilan, atau pelunasan sebelum ACC Owner? DP saat ini sudah bisa tanpa ACC. | Pelunasan sebelum ACC |
| 10 | Siapa yang boleh mengisi stok fisik dari PKB: Owner saja atau Admin juga? | Admin juga, tercatat, dan Owner mendapat daftar untuk ditinjau |
| 11 | Apakah Admin boleh melihat harga modal? PRD memperbolehkan, blueprint inventory melarang. | Hanya modal barang non-stock yang ia isi |
| 12 | Jasa baru yang diketik Admin: boleh langsung dikerjakan dan ditagih sebelum Owner mengonfirmasi master? | Boleh; konfirmasi hanya untuk masuk master |

### Operasional, laporan, dokumen

| # | Pertanyaan | Usulan |
|---|---|---|
| 13 | "Jasa harus masuk duluan 100%": margin jasa 100%, atau pembayaran dialokasikan ke jasa dulu? | Margin jasa 100% |
| 14 | Diskon total dibagi bagaimana untuk margin jasa dan sparepart? | Proporsional menurut nilai |
| 15 | Laporan margin termasuk nota langsung? | Ya, dengan rincian terpisah |
| 16 | Jam tutup berapa, dan sama setiap hari? Mobil yang sudah selesai tetapi belum diambil masuk daftar menginap? | Satu jam tutup; masuk dengan status tambahan "siap diambil" |
| 17 | Cetak 3 lapis memakai printer dan kertas apa? Dot matrix dengan kertas karbon, atau tiga lembar A4? Dokumen mana saja? | Perlu merek printer dan ukuran kertas |
| 18 | Rekening untuk invoice: bank, nomor, dan nama pemilik. Satu atau beberapa? | Diisi Owner di Pengaturan |
| 19 | Part number ditampilkan juga di dokumen pelanggan? Sekarang sengaja disembunyikan. | Ya |
| 20 | Bila stok sudah pernah diopname tetapi kurang, bolehkah tetap dilewati? | Boleh, dengan tanda yang sama |
| 21 | Service record yang dijelaskan ke pemilik baru: apakah nama, telepon, dan biaya pemilik lama disembunyikan? | Data pribadi disembunyikan, servis dan KM tampil |
| 22 | Kendaraan tanpa nomor rangka: boleh dipindahtangankan? | Boleh dengan konfirmasi identitas; rangka diminta |

## 8. Yang belum diperiksa

- Kecepatan membaca Excel di HP dan kecepatan import di server produksi.
- Cetak ke printer 3 lapis.
- Kuota dan jenis paket Supabase.
- Kebenaran harga terhadap pemasok. Pemeriksaan hanya melihat isi file.

## Persetujuan yang diminta

1. Jawaban pertanyaan 1–6, atau setuju dengan usulannya.
2. Izin memulai Tahap 0 dan 1.

Setiap migration ke produksi, import produksi, dan perapian ledger tetap akan dimintakan izin sendiri.
