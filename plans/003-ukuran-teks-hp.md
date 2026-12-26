# 003 · Perbesar teks terkecil di HP

**Sumber aturan:** kanon unslop `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`), detektor plugin 1.0.3. Tidak ada rute kanon terverifikasi pada audit ini; butir kanon berstatus **judgement**.
**Dasar kode:** commit `db7e12e`. Nomor baris mengacu ke commit itu.

**Status:** `TOUCHES-DS` (`shell.css`, `components.css`). Tidak menunggu keputusan.

## 1. Masalah

**J-5, tinggi (detektor, diukur di browser 390 px).** Teks kerja terlalu kecil untuk dibaca di HP bengkel.

| Teks | Lokasi | Sekarang |
|---|---|---|
| Label menu bawah | `shell.css:294` | `0.625rem` (10px) |
| Label menu bawah <=360px | `shell.css:310` | `0.5625rem` (9px) |
| Lencana peran | `shell.css:268` | `0.6875rem` (11px) |
| Lencana status | `components.css:582` | `0.6875rem` (11px) |
| Judul kartu angka di HP | `components.css:496` | `0.6875rem` (11px) |
| Catatan kartu angka | `components.css:226` | `0.6875rem` (11px) |

## 2. Target

Menu bawah `0.6875rem`; empat lainnya `0.75rem`. Menu bawah tidak bisa 12px: kata "Persetujuan" patah di layar 360 dan 375 px. Pada 11px kata itu muat (65px dalam 68px di layar 360). Di layar 320 px tetap 9px agar tidak patah.

## 3. Pola repo

`components.css:223` `.metric-label, .metric-note { … font-size: 0.75rem; }` sudah memakai 12px untuk teks pendukung.

## 4. Langkah

1. `shell.css:294`: `font-size: 0.625rem;` menjadi `font-size: 0.6875rem;`.
2. `shell.css:310`: hapus baris itu dari blok `@media (max-width: 360px)`, lalu tambah blok baru tepat setelah blok tersebut, masih di dalam `@layer components`: `@media (max-width: 340px) { .bottom-nav .nav-link { font-size: 0.5625rem; } }`.
3. `shell.css:268`: `font-size: 0.6875rem` menjadi `font-size: 0.75rem`.
4. `components.css:582`: `font-size: 0.6875rem` menjadi `font-size: 0.75rem`.
5. `components.css:496` dan `components.css:226`: hapus kedua baris; ukuran dasar 12px sudah ada di baris 223.

## 5. Batas

Jangan ubah `.topbar-title small` (di 390 px teks "Operasional Bengkel" sudah turun dua baris untuk Admin), `.pkb-progress-item` (rencana 005), angka lencana notifikasi, atau dokumen cetak.

## 6. Verifikasi

```sh
cd apps/web
npm run lint && npm run typecheck && npm run test:unit && npm run build
```

- Nilai ini sudah dicoba lewat CSS suntikan pada Beranda, Laporan, Kasir, PKB, Pengingat Oli, dan Lainnya di delapan lebar: tidak ada elemen keluar layar. Catatan "Di batas minimum atau habis" turun ke dua baris; itu wajar.
- Akun Owner, 360 px: "Persetujuan" satu baris.
- Buka halaman pada lebar 320, 360, 375, 390, 430, 768, 1024, 1440 px. Tidak boleh ada geser ke samping. Lint dan build bukan bukti tampilan; lihat halamannya.
