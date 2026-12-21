# Keputusan yang belum dikunci — jangan diasumsikan

- Apakah semua kwitansi termasuk tanpa diskon wajib approval owner (owner mengatakan "teorinya seperti itu").
- ~~Apakah nota cash/penjualan tunai perlu approval Owner~~ → **diputuskan 21 Des 2026**: selalu ACC Owner, stok berkurang saat ACC (kandidat 051).
- Aturan DP/pembayaran parsial **diputuskan 21 Des 2026**: nota langsung lunas sekali; servis boleh uang muka sejak PKB dibuat; kwitansi terbit saat lunas (kandidat 051). Retur, cancel setelah stok keluar, dan revisi tagihan setelah ada pembayaran **masih terbuka**.
- Cron/notification otomatis versus query on-open untuk reminder oli; admin tetap follow-up WhatsApp manual.
- Format PDF resmi PKB, kwitansi servis, nota tunai, dan tanda terima kendaraan.
- Role pengguna **hanya Owner/Admin**. Mekanik adalah master data, tidak login; **sudah final**.
- Kebutuhan customer search API + vehicle dedup, transfer kepemilikan + plate update belum diimplementasikan.
- Ketersediaan katalog lengkap Hyundai/Kia: v1.1 seed awal hanya Trajet/Avega/Rio/Carnival; Santa Fe/Sportage atau lainnya harus ditambahkan melalui **migration seed baru** jika diperlukan; jangan asumsi sudah ada.
- PRD v0.3 masih membuka customer tracking no-login sebagai bonus; jangan dibangun pada Phase 1.
- Import data lama dalam jumlah besar dan modul lainnya dari daftar sistem lama **hanya referensi**, bukan otomatis wajib.

- **Alur penawaran → pengerjaan → tagihan aktual (disetujui pengguna 20 Des 2026; kandidat SQL 048).** Usulan: (1) penawaran baru otomatis masuk antrean ACC Owner tanpa tombol "Ajukan" terpisah; Owner dapat memberi diskon per item dan/atau diskon total; (2) item yang ditolak pelanggan cukup dicatat per baris (tidak perlu penawaran v2); item "lain kali" dicatat sebagai rekomendasi tertunda untuk kunjungan berikutnya; v2 hanya bila harga/isi item berubah dan v2 kembali ke ACC Owner; (3) pekerjaan berjalan untuk item yang disetujui; (4) sparepart mendesak saat pengerjaan ditambahkan sebagai pekerjaan tambahan dengan penawaran sendiri (ACC Owner → persetujuan pelanggan) tanpa menghentikan pekerjaan berjalan; (5) setelah selesai, tagihan aktual dihitung dari item disetujui dan pemakaian aktual, lalu diACC Owner sebelum dikirim ke pelanggan. Masih terbuka: tagihan aktual 048 berhenti di ACC Owner; penomoran kwitansi, pembayaran, dan pengiriman dokumen ke pelanggan belum diputuskan. Bila ada pekerjaan tambahan setelah tagihan disetujui, alur pembatalan/revisi tagihan juga belum diputuskan.

- **Kasir (disetujui pengguna 21 Des 2026; kandidat SQL 051).** Halaman Kasir memuat tagihan servis dan penjualan sparepart langsung. Nama dan telepon pembeli opsional. Setelah lunas kasir menanyakan apakah pelanggan langsung mengambil kendaraan; bila tidak, PKB tetap Siap diambil dan serah terima dilakukan kemudian dari halaman Kasir. Retur/pembatalan belum diperlukan. [Kontrak](../database/P4_01_CASHIER.md)

- **Notifikasi dan push (disetujui pengguna 21 Des 2026; migration 053 diterapkan).** Penerima Owner (permintaan ACC) dan Admin (keputusan Owner); push lewat Edge Function Supabase. Masih terbuka: pengulangan otomatis push yang gagal (saat ini hanya saat ada notifikasi berikutnya; dapat ditambah `pg_cron`), notifikasi untuk peristiwa non-persetujuan (stok minimum, pengingat oli), dan pembersihan notifikasi lama. [Kontrak](../database/P4_02_NOTIFICATIONS.md)

- **Invoice dan penawaran Owner (diputuskan pengguna 21 Des 2026).** Invoice dicetak dari tagihan aktual yang sudah di-ACC dengan nomor turunan `INV/<nomor PKB>/<versi>`; tidak ada nomor urut invoice di database. Penawaran yang disusun Owner langsung disetujui beserta diskonnya, tanpa tahap ACC terpisah.
- **Pengadaan disederhanakan (diputuskan pengguna 21 Des 2026).** ACC barang non-stok tetap terpisah tetapi cukup harga jual; Admin mengisi harga beli dan usulan harga jual; barang beli langsung bisa langsung dibeli setelah ACC dan disetujui pelanggan, barang inden dicatat dipesan dan PKB berstatus Menunggu sparepart sampai barang datang. Penugasan petugas beli/terima dihapus dari alur. Hanya Owner yang ACC. Migration 054, diterapkan 21 Des 2026.
- **Master Sparepart Barang → Varian (diputuskan pengguna 21 Des 2026).** Sparepart disusun sebagai Barang (mis. Oli Mesin 1L) yang memiliki varian merek, seri/tipe, dan spesifikasi. Nama di penawaran, invoice, dan nota: `Barang - Merek Seri - Spek` (contoh `Oli Mesin 1L - Shell Helix - 10W-30`); bagian kosong dilewati. Satuan dan kategori ditetapkan pada Barang dan berlaku untuk semua varian. Migration 055, diterapkan 21 Des 2026.

Jika perlu menambah requirement, tulis keputusan baru di sini/ADR dengan sumber persetujuan, tanpa mengedit PRD v0.3.
