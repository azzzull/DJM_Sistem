# 005 · Label langkah PKB di HP

**Sumber aturan:** kanon unslop `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`), detektor plugin 1.0.3. Tidak ada rute kanon terverifikasi pada audit ini; butir kanon berstatus **judgement**.
**Dasar kode:** commit `db7e12e`. Nomor baris mengacu ke commit itu.

**Status:** `REQUIRES-APPROVAL` dan `TOUCHES-DS` (`components.css`).

**Keputusan Owner sebelum langkah 1.** Enam label pada satu baris hanya muat bila hurufnya 9px.

- **Rute A (saran).** Di HP, hanya langkah yang sedang berjalan yang menampilkan nama, 12px. Langkah lain tetap berupa nomor atau centang. Risiko: nama langkah berikutnya tidak terlihat tanpa layar lebar.
- **Rute B.** Biarkan enam nama pada 9px. Risiko: sulit dibaca.

## 1. Masalah

**J-5, sedang (detektor, diukur di browser 390 px).** `components.css:666`:

```css
@media (max-width: 700px) { .pkb-progress-item { font-size: 0.5625rem; } .pkb-progress-dot { inline-size: 1.5rem; block-size: 1.5rem; } .pkb-progress-item::before { inset-block-start: 0.6875rem; } }
```

## 2. Target (Rute A)

Label aktif `0.75rem`, satu baris. Label lain tersembunyi secara visual tetapi tetap dibaca pembaca layar.

## 3. Pola repo

Teks khusus pembaca layar memakai pola `sr-only` (contoh `Dashboard.tsx`: `<span className="sr-only" role="status">`).

## 4. Langkah (hanya bila Rute A dipilih)

1. Di `components.css:666`, ganti `.pkb-progress-item { font-size: 0.5625rem; }` dengan `.pkb-progress-item { font-size: 0.75rem; }`.
2. Di blok `@media` yang sama, tambah:
   ```css
   .pkb-progress-item:not([aria-current="step"]) .pkb-progress-label { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
   .pkb-progress-item[aria-current="step"] .pkb-progress-label { max-inline-size: none; white-space: nowrap; overflow-wrap: normal; }
   ```

## 5. Batas

Jangan ubah tampilan di atas 700px, urutan langkah, atau `PkbProgress` di TSX.

## 6. Verifikasi

```sh
cd apps/web
npm run lint && npm run typecheck && npm run test:unit && npm run build
```

- Rute A sudah dicoba lewat CSS suntikan di 320, 360, 390 px untuk langkah Diterima, Pengecekan, Dikerjakan, dan Selesai: label satu baris dan tidak keluar layar. Ulangi setelah diterapkan.
- Buka halaman pada lebar 320, 360, 375, 390, 430, 768, 1024, 1440 px. Tidak boleh ada geser ke samping. Lint dan build bukan bukti tampilan; lihat halamannya.
