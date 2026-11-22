# Keputusan yang belum dikunci — jangan diasumsikan

- Apakah semua kwitansi termasuk tanpa diskon wajib approval owner (owner mengatakan "teorinya seperti itu").
- Apakah nota cash/penjualan tunai perlu approval Owner; belum disepakati.
- Aturan DP/pembayaran parsial, retur, cancel setelah stok keluar, dan transaksi gagal jaringan; belum final.
- Cron/notification otomatis versus query on-open untuk reminder oli; admin tetap follow-up WhatsApp manual.
- Format PDF resmi PKB, kwitansi servis, nota tunai, dan tanda terima kendaraan.
- Role pengguna **hanya Owner/Admin**. Mekanik adalah master data, tidak login; **sudah final**.
- Kebutuhan customer search API + vehicle dedup, transfer kepemilikan + plate update belum diimplementasikan.
- Ketersediaan katalog lengkap Hyundai/Kia: v1.1 seed awal hanya Trajet/Avega/Rio/Carnival; Santa Fe/Sportage atau lainnya harus ditambahkan melalui **migration seed baru** jika diperlukan; jangan asumsi sudah ada.
- PRD v0.3 masih membuka customer tracking no-login sebagai bonus; jangan dibangun pada Phase 1.
- Import data lama dalam jumlah besar dan modul lainnya dari daftar sistem lama **hanya referensi**, bukan otomatis wajib.

Jika perlu menambah requirement, tulis keputusan baru di sini/ADR dengan sumber persetujuan, tanpa mengedit PRD v0.3.
