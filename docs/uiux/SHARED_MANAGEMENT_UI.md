# Pola UI manajemen DJM

Gunakan navigasi aplikasi, palet DJM v1.2, dan primitive yang tersedia di `shared/ui`. P2-01B memakai density tabel pada layar lebar dan kartu daftar ringkas pada ruang sempit. Viewport tablet dengan sidebar tetap memakai kartu jika area konten kurang dari 39 rem.

| Komponen | Pemakaian |
|---|---|
| `PageHeader` | Judul, deskripsi singkat, dan aksi utama. |
| `ModuleCard` | Kartu dengan ikon, judul, dan deskripsi. Isi `to` untuk modul yang bisa dibuka. Pakai `status` untuk menjelaskan ketersediaan. |
| `DataToolbar` | Grup pencarian dan filter. Gunakan `FormField`, `Input`, dan `SelectField` Radix. |
| `DataTable` | Tabel dengan caption, header kolom, dan opsi header baris. Definisikan kolom lewat `DataColumn<T>`. |
| `ResponsiveDataList` | Pilih tabel atau daftar kartu dari lebar kontainer. Pakai data baris dan tujuan detail yang sama. Judul dan kontak panjang dapat membungkus. |
| `Pagination` | Tampilkan rentang hasil dari total server. Parent bertanggung jawab atas batas offset, fetch, dan fokus hasil setelah pindah halaman. |
| `DetailHeader` | Tautan kembali, judul, dan aksi sesuai entitas. |
| `DetailSection` | Kelompok informasi atau aksi dengan heading semantis. |

Form data memakai `FormField` atau `FormLabel` untuk asterisk merah `#ED1B24` pada isian wajib sesuai mode dan validasi. Pada Tambah Kendaraan, label opsional cukup memakai nama isian. Mode tanpa plat menjelaskan kewajiban mengisi dan memverifikasi salah satu dari VIN atau nomor mesin. Pada form pelanggan dan kendaraan, satu aksi Simpan memulai pemeriksaan duplikasi. Jika ada kandidat, konten dialog yang sama menampilkan hasil dan mengarahkan fokus ke judul tinjauan. Kembali ke form mempertahankan draft.

Pakai `DetailHeader` sebagai pola navigasi kembali di kiri atas area konten sebelum judul, dengan Detail Pelanggan sebagai referensi ikon, teks, jarak, dan fokus. Gunakan satu tautan ke rute resmi daftar untuk halaman detail atau ke modul induk untuk submodul, sehingga tautan tetap berfungsi saat URL dibuka langsung. Terapkan pada desktop dan mobile. Halaman root cukup memakai judul dan navigasi utama.

Untuk modul Kendaraan, Merek/Model, Mekanik, Supplier, Sparepart, dan Lokasi Rak, pilih kolom, filter, serta kartu sesuai kebutuhan masing-masing. Daftar manajemen memakai API halaman tersendiri, state loading/empty/error/retry, dan tautan detail yang dapat difokuskan. Di PKB, CustomerPicker memakai pencarian kontekstual dari RPC P2-01.

Detail Pelanggan mengambil kontak dan kendaraan dari UUID rute. `CustomerForm` dipakai untuk tambah/edit, dengan opsi nonaktifkan khusus Owner. Setelah tambah, rute detail memakai UUID yang dikonfirmasi server. Setelah edit atau nonaktifkan, detail dibaca ulang. Tombol Tambah Kendaraan siap membuka `AddVehicleDialog` dengan pelanggan dan kepemilikan yang sedang ditampilkan saat API registrasi checked dan deduplikasi tersedia. Tombol Buat PKB disiapkan di detail pelanggan dan terkunci sampai API PKB siap menerima `customer_id` detail dan memvalidasi pasangan kendaraannya secara atomik. Histori servis ditandai Fase 3.

Styling responsif berada di `styles/management.css`. Gunakan tautan asli untuk navigasi, pertahankan focus ring, dan terapkan animasi hanya saat preferensi pengguna mengizinkan. Hindari scroll tambahan untuk tabel/kartu. Audit 320, 360, 375, 390, 430, 768, 1024, dan 1440 px untuk konten padat dan data panjang.

## Aturan visual (addendum 26 Desember 2026)

- Kartu: garis 1px, sudut `--radius-card`, tanpa bayangan. Bayangan (`--shadow-pop`) hanya untuk popover, menu, dan dialog.
- Di dalam kartu pakai baris bersekat (`.divided-list`), bukan kotak kedua. Bon (`.qb-quote-paper`) adalah pengecualian karena mewakili dokumen.
- Deret angka memakai satu bidang bersekat garis, bukan beberapa kartu.
- Satu tombol utama merah per kelompok aksi; aksi lain putih bergaris. Judul memakai huruf kalimat, bukan kapital semua.
- Ikon Lucide 14/16/18/20/24 px, tebal garis dari `index.css`. Jangan pakai karakter `←` atau `✓` sebagai ikon.
- Tombol kembali berupa panah 44px di kiri judul (`back` pada `PageHeader`, atau `DetailHeader`), tanpa baris teks sendiri. Ini menggantikan pola tautan teks di atas judul. `useGoBack` mundur di riwayat dan tidak menambah entri.
- Layar penuh yang dibuka dari dalam halaman (contoh: Buat Penawaran) memakai entri riwayat sendiri agar tombol back HP menutupnya.
- Masukan mendahului hasil: diskon diisi dulu, lalu `BillTotals` di bon menampilkan akibatnya.
- Pesan berhasil memakai `.notice`; peringatan memakai warna `warning`.
