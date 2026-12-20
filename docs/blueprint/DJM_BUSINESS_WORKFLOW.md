# DJM System · Blueprint Alur Bisnis Bengkel V1

**Status** — Alur bisnis disepakati. Status implementasi per tahap tercatat di [Status Development](../DEVELOPMENT_STATUS.md).

**Acuan** — Blueprint Final V1 yang disetujui, alur Detail Servis yang disepakati, serta baseline DJM System, Supabase, React, dan migrasi produksi hingga 023. Dokumen ini mencatat alur umum bengkel. [Blueprint Inventory & Procurement V1](INVENTORY_PROCUREMENT_V1.md) memuat aturan katalog, harga, stok, dan pengadaan.

## Prinsip lintas modul

- Susun alur dari kejadian yang benar-benar dikerjakan petugas bengkel. Catat setiap informasi sekali, lalu gunakan UUID sumber yang sama di tahap berikutnya. Simpan versi atau snapshot hanya jika diperlukan untuk menelusuri dokumen atau keputusan yang sudah berlaku.
- Simpan setiap keputusan atau kejadian bisnis yang berbeda dengan aktor dan waktunya. Owner mengotorisasi tindakan sendiri dalam satu penyimpanan jika kontraknya mendukung. Usulan Admin memerlukan keputusan Owner pada record terkait. Server memeriksa role dan membatasi pembacaan modal Master, margin, serta mutasi harga. [Aturan Inventory V1](INVENTORY_PROCUREMENT_V1.md)
- Bekukan UI modul setelah UAT dinyatakan lulus. Perubahan setelahnya mengikuti lingkup revisi yang disetujui.

## Alur dari penerimaan hingga serah terima

| Tahap | Tindakan dan syarat untuk melanjutkan |
|---|---|
| 1. Penerimaan PKB | Catat pelanggan, kendaraan, waktu masuk, kilometer, keluhan atau permintaan, serta catatan yang relevan. Pilih pelanggan sebelum kendaraan dan gunakan relasi kepemilikan yang valid. PKB yang tersimpan menjadi rujukan sepanjang servis. |
| 2. Pengecekan opsional | Gunakan **Lakukan Pengecekan** bila keluhan perlu ditelusuri. Pilih satu atau beberapa mekanik pemeriksa di form yang sama dengan temuan, dugaan komponen, rekomendasi perbaikan, dan bukti opsional. **Simpan Hasil Pengecekan** mencatat temuan dan pemeriksa dalam riwayat. Permintaan yang jelas dapat langsung masuk ke rekomendasi. |
| 3. Temuan dan rekomendasi pekerjaan | Susun **Rekomendasi Pekerjaan** dari hasil pengecekan atau permintaan langsung. Staf dapat meninjau dan mengeditnya sebelum penawaran. Jaga sumber rekomendasi dan riwayatnya. Rekomendasi berstatus usulan sampai mendapat persetujuan yang berlaku. |
| 4. Estimasi dan penawaran | Rinci jasa dan sparepart per item dengan kuantitas, satuan, harga satuan resmi, dan total. Simpan versi penawaran beserta snapshot nama item, jumlah, satuan, harga, dan total. Admin memakai harga jual resmi tanpa mengeditnya. Penawaran pelanggan tidak menampilkan harga modal. Sparepart By-Order dapat ditawarkan saat stok belum tersedia jika barang sudah disahkan dan memiliki harga jual resmi. |
| 5. Persetujuan pelanggan per item | Catat keputusan dan bukti terhadap versi penawaran serta item yang bersangkutan. Pelanggan dapat menyetujui sebagian pekerjaan. Hanya item yang disetujui boleh masuk pengerjaan sesuai FR-04. Jika pekerjaan tambahan meningkatkan biaya atau revisi mengubah harga maupun cakupan penawaran, minta persetujuan yang sesuai dan simpan riwayat versi serta keputusan. |
| 6. Pengerjaan yang disetujui | Lakukan pengadaan bila diperlukan, dengan ACC Owner sesuai blueprint pengadaan. Tetapkan satu atau beberapa mekanik ketika penanggung jawab pekerjaan diketahui. Catat pekerjaan yang benar-benar dilakukan, progres, waktu yang relevan, dan pemakaian aktual per pekerjaan. Rincian estimasi, reservasi, dan pemakaian aktual dicatat terpisah. |
| 7. Verifikasi akhir dan persetujuan tagihan | Verifikasi pekerjaan dan pemakaian aktual sebelum menyusun tagihan final. Minta persetujuan Owner atas versi tagihan yang akan diterbitkan sesuai kebijakan bengkel. Diskon memerlukan persetujuan Owner. Simpan keputusan ini terpisah dari persetujuan pelanggan atas penawaran dan ACC Owner untuk pembelian. |
| 8. Pembayaran, kwitansi, dan serah terima | Catat pembayaran yang diterima sebelum menerbitkan kwitansi. Saat kendaraan dikembalikan, catat waktu, penerima, serta kondisi penyerahan. Kebijakan pembayaran parsial dan syarat penyelesaian yang terkait masih terbuka. |

[Kontrak pelanggan, kendaraan, dan PKB](../contracts/CUSTOMER_VEHICLE_PKB_FLOW.md) · [FR-04–07 dan FR-13](../prd/DJM_PRD_v0.3_CANONICAL.md#fr-04--diagnosis--estimasi) · [Kontrak Detail Servis](../database/P3_03_SERVICE_JOBS.md#penyelarasan-detail-servis--24-november-2026)

## Keberadaan kendaraan dan ringkasan servis

- Catat keberadaan aktual dari konteks kendaraan segera ketika kendaraan ditinggal atau diambil, termasuk sebelum pengecekan. Pisahkan fakta keberadaan, rencana menginap, perkiraan selesai, dan status servis. Pertahankan riwayat lama.
- Terbitkan Surat Tanda Terima Titipan Kendaraan hanya untuk kendaraan yang ditinggal atau menginap bila ketentuan FR-07 berlaku. Catat kondisi kendaraan saat diterima dan saat diserahkan kembali.
- Letakkan **Mekanik Terlibat** pada **Ringkasan Servis** akhir. Ringkas pemeriksa dan mekanik pekerjaan berdasarkan penugasan yang tercatat, satu kali per mekanik. Tunjukkan tugas yang baru ditetapkan dan tugas dengan kegiatan atau penyelesaian yang sudah tercatat.

## Peran dan keputusan

- **Admin/Kasir** menangani penerimaan, temuan, rekomendasi, penawaran dengan harga resmi, pencatatan keputusan pelanggan, dan operasional servis serta pembayaran sesuai izin. Admin tidak boleh mengubah harga jual, menyetujui diskon atau kwitansi, atau melihat margin. Untuk Master Sparepart dan histori biaya, berlaku matriks akses pada blueprint inventory.
- **Owner** memegang keputusan harga dan pengesahan Master, ACC pembelian, serta persetujuan diskon dan tagihan sesuai kebijakan. Pembelian sendiri oleh Owner tetap membutuhkan keputusan yang dapat diaudit.
- **Pelanggan** menyetujui atau menolak item penawaran. **Mekanik** dicatat sebagai pelaksana pemeriksaan atau pekerjaan. Akun login DJM hanya untuk Owner dan Admin/Kasir.

[Blueprint Inventory & Procurement V1](INVENTORY_PROCUREMENT_V1.md#hak-akses)

## Dokumen dan audit

| Dokumen atau bukti | Sumber dan syarat |
|---|---|
| PKB | Nomor resmi dan data penerimaan yang tersimpan, termasuk pelanggan, kendaraan, waktu, kilometer, keluhan atau permintaan, dan petugas. |
| Estimasi & Penawaran Servis | Versi yang disampaikan kepada pelanggan serta snapshot nama item, kuantitas, satuan, harga, dan total. |
| Bukti Persetujuan Pelanggan | Keputusan per item dan versi penawaran, waktu dan kanal konfirmasi, pihak yang memberi keputusan, petugas pencatat, serta rujukan bukti bila tersedia. |
| Surat Tanda Terima Titipan Kendaraan | Pelanggan dan kendaraan, tanggal dan jam penerimaan, kilometer, level BBM, kondisi, catatan, checklist STNK, dongkrak, kunci roda, ban serep, audio dan barang lainnya, serta kolom tanda tangan. Simpan status penyerahan kembali. |
| Rekap Pemakaian Sparepart | Barang dan jumlah aktual saat atau setelah pekerjaan, tertelusur sampai PKB dan pekerjaan terkait. |
| Tagihan final | Rincian jasa dan sparepart aktual yang diverifikasi, total, diskon sesuai persetujuan, versi tagihan, dan keputusan Owner yang berlaku. |
| Kwitansi Bengkel | Rujukan tagihan dan penerimaan pembayaran, nominal, metode, waktu, serta petugas. Terbit setelah pembayaran tercatat dan syarat penerbitan yang berlaku terpenuhi. |

Perubahan penting mencatat UUID transaksi, aktor, waktu, alasan, serta kondisi sebelum dan sesudah bila relevan. Dokumen terbit tetap dapat ditelusuri saat data Master berubah.

## Keputusan terbuka

Format resmi dokumen, approval kwitansi tanpa diskon dan nota tunai, serta DP dan pembayaran parsial mengikuti daftar keputusan terbuka. Aturan komersial tersebut perlu diputuskan sebelum tahap penerbitan terkait. [Keputusan terbuka](../decisions/OPEN_DECISIONS.md)

## INV-00 · Dependensi billing

Baseline telah menyediakan draft invoice, baris aktual, jejak keputusan Owner per versi, dan model pembayaran. `djm_approve_invoice` memeriksa peran Owner. `djm_submit_invoice` masih mencatat stok keluar saat tagihan diajukan. Sebelum pengeluaran aktual diaktifkan, kontrak harus menentukan satu sumber mutasi dan memastikan pengajuan tagihan serta pemasangan tidak mengurangi stok yang sudah dikeluarkan.

Tahap billing bergantung pada pekerjaan dan pemakaian aktual yang sudah diverifikasi, penyusunan versi tagihan, dan persetujuan Owner sesuai kebijakan penerbitan. Kwitansi memerlukan pembayaran tercatat. Alokasi, saldo, dan pembalikan pembayaran parsial atau DP serta penomoran dokumen masih memerlukan keputusan. Master Sparepart dan kontrol harga dapat dikerjakan secara independen.

[Rekonsiliasi INV-00](INVENTORY_PROCUREMENT_V1.md#inv-00--rekonsiliasi-dengan-baseline) · [Migration 003](../../supabase/migrations/20261119000300_003_djm_transaction_functions.sql) · [Keputusan terbuka](../decisions/OPEN_DECISIONS.md)
