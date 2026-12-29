# Revisi Sistem DJM (hasil demo pertama ke client)

## PKB dan operasional
- Persingkat dan sederhanakan alur pembuatan PKB. Semua step yang bisa dipangkas boleh dipangkas. Contoh bug: mekanik sudah dipilih, tapi diminta pilih lagi saat mulai pengerjaan.
- Di PKB yang sedang berjalan bisa tambah jasa dan sparepart (temuan mekanik atau permintaan susulan customer), cukup konfirmasi lisan. Catat item, jam, admin, dan nama yang menyetujui. Total tagihan dan invoice ikut ter-update.
- Jasa yang belum ada di master: admin/owner ketik nama dan harga langsung di PKB. Masuk master harga jasa setelah dikonfirmasi owner.
- Halaman terpisah untuk kendaraan menginap. Semua mobil yang belum diserahkan saat bengkel tutup otomatis masuk, berstatus "belum dikerjakan" atau "dalam pengerjaan". Jam tutup dari pengaturan.
- Toggle "selesaikan tagihan tanpa persetujuan owner", hanya di pengaturan akun owner. Saat ON, admin bisa terima kendaraan, terima pembayaran sementara, dan beri diskon. Saat OFF, wajib persetujuan owner. (Masa penyesuaian.)

## Sparepart
- Part number adalah kunci dan ditonjolkan di semua tampilan sparepart.
- Sparepart non-stock / stock bypass (beli di luar): admin isi harga modal dan jual. Harga jual minimal modal x 1,2, di bawah itu ditolak.
- Sparepart yang belum ada di master masuk sebagai non-stock/bypass.
- Import master sparepart dari Excel (belasan ribu baris). Cek dulu, tampilkan baris bermasalah, baru simpan. Contoh Excel dari bengkel tersedia.

## Update harga sparepart berkala (per 6 bulan / tahunan)
- Upload Excel, sistem mencocokkan kolom ke database (pemetaan kolom disimpan untuk dipakai lagi). Part number sebagai kunci, dibaca sebagai teks.
- Halaman preview sebelum disimpan: item baru, harga naik, harga turun, tidak berubah, baris bermasalah (kosong, dobel, format salah), dan tandai perubahan yang tidak wajar.
- Data baru berubah setelah dikonfirmasi. Item yang tidak ada di file tidak dihapus dan stok tidak tersentuh.
- Simpan riwayat harga. PKB, invoice, dan laporan margin lama tetap memakai harga saat transaksi.

## Stok awal dan stock opname
- Import master sparepart: semua item baru masuk dengan stok 0, walaupun file Excel punya kolom jumlah.
- Stok hanya ditambah oleh pihak DJM lewat stock opname / penambahan stok di sistem, tercatat siapa dan kapan.
- Import berikutnya (update harga) tidak boleh mereset atau mengubah stok yang sudah ada.
- Sparepart berstok 0 boleh dipakai di PKB. Saat dipilih, sistem menyarankan isi stok aktual langsung di layar PKB, tanpa pindah halaman.
- Yang diisi adalah stok fisik sebelum dipakai; sistem lalu mengurangi sesuai jumlah di PKB.
- Boleh dilewati: item tetap bisa dipakai dan ditandai "belum diopname" (tidak membuat stok minus).

## Harga, pembayaran, laporan
- Jasa dan sparepart punya diskon masing-masing. Detail aturan diskon dibahas belakangan.
- DP berlaku untuk total tagihan, bukan hanya jasa.
- Laporan margin wajib harian, bulanan, dan tahunan. Jasa margin 100%, sparepart = harga jual - harga modal.
- Transaksi masuk laporan margin hanya jika pekerjaan selesai DAN lunas, pada tanggal syarat terakhir terpenuhi.
- Rekap harian/bulanan memisahkan jasa dan sparepart.

## Dokumen dan cetak
- Penawaran, kwitansi, invoice: jasa dan sparepart dipisah, lalu ditotal.
- Semua dokumen output menampilkan KM mobil dan no. telp pelanggan.
- Invoice menampilkan nomor rekening.
- Tetap ada PDF modern, plus dukungan cetak 3 lapis.

## Kendaraan dan riwayat
- Cari lewat plat atau nomor rangka, bisa langsung pindah tangan.
- Riwayat servis mengikuti nomor rangka, tidak hilang walau ganti pemilik atau plat.
- Halaman service record. Admin bisa melihat riwayat dari pemilik lama untuk dijelaskan ke pemilik baru.

## Pengingat
| Servis | Interval |
|---|---|
| Ganti oli | 6 bulan |
| Tune up | 6 bulan |
| Servis rem | 6 bulan |
| Timing belt | 4 tahun |
| Oli power steering | 2 tahun |

- Jika servis yang sama dikerjakan lagi sebelum diingatkan, timer jenis itu diulang dari tanggal terakhir.
- Kirim WA: mulai dari yang gratis semi-otomatis (daftar "jatuh tempo hari ini", tombol buka WA dengan pesan terisi). Otomatis penuh lewat API resmi berbayar.

## Perlu dipastikan
- Arti "jasa harus masuk duluan 100%": margin jasa 100%, atau urutan pembagian uang pembayaran?
