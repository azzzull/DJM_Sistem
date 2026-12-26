# 001 · Satu sumber untuk radius, bayangan, dan warna status

**Sumber aturan:** kanon unslop `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`), detektor plugin 1.0.3. Tidak ada rute kanon terverifikasi pada audit ini; butir kanon berstatus **judgement**.
**Dasar kode:** commit `db7e12e`. Nomor baris mengacu ke commit itu.

**Status:** `TOUCHES-DS` (`apps/web/src/styles/index.css`). Tidak menunggu keputusan.

## 1. Masalah

- **DS-2a, sedang (detektor).** Warna status ditulis mentah berulang. Amber `#fff5e4`/`#76511a` ada di `components.css:215`, `components.css:334-335`, `auth.css:21`. Hijau punya dua versi: `#e9f7f2`/`#136c56` (`components.css:214`) dan `#e8f6ee`/`#14532d` (`components.css:756, 773, 774`).
- **E-8, sedang (detektor).** Token kartu ditimpa, jadi nilainya tidak lagi benar. `index.css:19-20`:
  ```css
  --radius-card: 1rem;
  --shadow-card: 0 5px 25px rgb(30 35 45 / 3.2%);
  ```
  lalu `components.css:574`:
  ```css
  .card { border-radius: 1.125rem; box-shadow: 0 1px 2px rgb(30 35 45 / 4%), 0 8px 28px rgb(30 35 45 / 5%); }
  ```
  Akibat: `.card` (18px) bersebelahan dengan `.checkout-panel` (`components.css:737-738`, 16px dan bayangan lama) di halaman Kasir.

## 2. Target

Di `@theme` pada `index.css`:

```css
--color-warning-surface: #fff5e4;
--color-warning-ink: #76511a;
--color-success-surface: #e9f7f2;
--color-success-ink: #136c56;
--radius-card: 1.125rem;
--shadow-card: 0 1px 2px rgb(30 35 45 / 4%), 0 8px 28px rgb(30 35 45 / 5%);
```

## 3. Pola repo

Komponen membaca token lewat `var(--…)`. Contoh: `components.css:213` `.status-badge--red { background: var(--color-red-surface); color: var(--color-action); }`.

## 4. Langkah

1. Di `index.css`, ganti nilai `--radius-card` dan `--shadow-card`, lalu tambah empat token warna di atas setelah `--color-canvas`.
2. Hapus baris `components.css:574` seluruhnya. Aturan `.card` di baris 181-189 sudah membaca kedua token.
3. `components.css:214` menjadi `background: var(--color-success-surface); color: var(--color-success-ink);`.
4. `components.css:215` menjadi `background: var(--color-warning-surface); color: var(--color-warning-ink);`.
5. `components.css:334-335` dan `auth.css:21`: ganti pasangan amber dengan dua token warning.
6. `components.css:756, 773, 774`: ganti `#e8f6ee` dengan `var(--color-success-surface)` dan `#14532d` dengan `var(--color-success-ink)`.
7. Pada `.checkout-panel` (`components.css:737`), ganti `border-radius: 1rem` dengan `border-radius: var(--radius-card)`.

## 5. Batas

Jangan ubah merah DJM, `.hero-strip`, `.alert-card`, warna di `overnightLetter.ts`, `overnightLetterPdf.ts`, atau `workshopPhoto.ts` (dokumen cetak dan gambar, tidak bisa membaca token CSS).

## 6. Verifikasi

```sh
cd apps/web
npm run lint && npm run typecheck && npm run test:unit && npm run build
```

- `grep -rnE "#fff5e4|#76511a|#e8f6ee|#14532d|#e9f7f2|#136c56" src/styles` hanya menemukan empat baris di `index.css`.
- Kasir > buka satu tagihan: kartu ringkasan dan panel bayar punya sudut dan bayangan yang sama.
- Buka halaman pada lebar 320, 360, 375, 390, 430, 768, 1024, 1440 px. Tidak boleh ada geser ke samping. Lint dan build bukan bukti tampilan; lihat halamannya.
