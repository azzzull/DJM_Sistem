# Rencana perbaikan desain (audit unslop)

Audit 26 Desember 2026 atas commit `db7e12e`. Keenam rencana dikerjakan pada 26 Desember 2026; Rute A dipakai untuk 002, 005, dan 006 sesuai saran audit.

Kanon `public-2026.11.06-1`, detektor plugin 1.0.3. Helper rute kanon tidak dijalankan karena perlu memasang dependensi, jadi hasil ini **bukan pernyataan "lulus kanon"**.

## Urutan kerja

| Urutan | Rencana | Tingkat | Menunggu keputusan | Ubah design system | Status | Commit |
|---|---|---|---|---|---|---|
| 1 | [001 Token kartu dan warna status](001-token-kartu-dan-warna-status.md) | Sedang | Tidak | Ya | Selesai | `51e48fa` |
| 2 | [002 Garis aksen kartu PKB](002-garis-aksen-kartu-pkb.md) | Tinggi | Rute A | Ya | Selesai | `51e48fa` |
| 3 | [003 Ukuran teks di HP](003-ukuran-teks-hp.md) | Tinggi | Tidak | Ya | Selesai | `51e48fa` |
| 4 | [004 Area sentuh](004-area-sentuh.md) | Tinggi | Tidak | Ya | Selesai | `51e48fa` |
| 5 | [005 Label langkah PKB di HP](005-label-langkah-pkb.md) | Sedang | Rute A | Ya | Selesai | `51e48fa` |
| 6 | [006 Menu Dokumen Bengkel](006-menu-dokumen-bengkel.md) | Rendah | Rute A | Tidak | Selesai | `51e48fa` |

Nomor baris bergeser setelah satu rencana dikerjakan. Cari potongan kode yang dikutip, bukan nomor barisnya.

## Diperiksa dan tidak dijadikan rencana

- **Gradasi merah di Beranda, kartu Pengingat Oli, dan label merah kecil di atas judul.** Ada di prototipe acuan v1.2, jadi dianggap keputusan desain DJM.
- **Warna mentah di surat inap dan foto bengkel.** Dokumen cetak dan kanvas tidak bisa membaca token CSS.
- **Ikon diimpor langsung dari Lucide.** Satu set ikon yang konsisten; repo tidak punya adaptor.
- **`.auth-screen:focus { outline: none }`.** Fokus dipindah lewat kode ke wadah halaman, bukan kontrol.
- **Lebar layar.** Sepuluh tampilan yang diuji tidak bergeser ke samping pada 320-1440 px, dengan nilai usulan rencana 001-004 terpasang (kecuali langkah 2 rencana 004).

## Belum dilihat di browser

Stok, Persetujuan, Master Data, Pengadaan, Belanja Material, dialog formulir, dan layar iPhone/Android sungguhan.
