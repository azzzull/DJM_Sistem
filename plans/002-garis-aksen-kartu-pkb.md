# 002 · Hapus garis aksen tebal di kartu PKB

**Sumber aturan:** kanon unslop `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`), detektor plugin 1.0.3. Tidak ada rute kanon terverifikasi pada audit ini; butir kanon berstatus **judgement**.
**Dasar kode:** commit `db7e12e`. Nomor baris mengacu ke commit itu.

**Status:** `REQUIRES-APPROVAL` dan `TOUCHES-DS` (`components.css`).

**Keputusan Owner sebelum langkah 1.** Komentar di `components.css:711` mencatat garis atas dipasang sengaja: "diberi aksen agar perbedaan tiap tahap terlihat".

- **Rute A (saran).** Hapus semua garis tebal. Tahap tetap terlihat dari langkah 1-6 di atas dan lencana "Tahap …". Kartu "Langkah Berikutnya" ditandai garis tepi merah tipis di seluruh sisi. Risiko: bagian tahap aktif sedikit kurang menonjol saat digulir.
- **Rute B.** Pertahankan garis atas pada bagian tahap aktif; hapus dua garis kiri dan gradasi saja. Risiko: garis masih melengkung di sudut kartu.

## 1. Masalah

**DEC-1, DEC-2, DEC-9, tinggi (judgement, dilihat di browser 390 dan 1280 px).** Tiga kartu bersudut bulat memakai garis merah 4px di satu sisi, sehingga garis melengkung di sudut. Ini ciri tampilan buatan AI yang paling mudah dikenali di aplikasi ini.

- `src/features/pkb/ServiceJobsSection.tsx:569`: `className="card next-card grid min-w-0 gap-3 border-s-4 border-s-brand p-4 min-[701px]:p-5"`
- `components.css:643`: `.complaint-card { border-inline-start: 4px solid var(--color-brand); }`
- `components.css:646`: `.next-card { background: linear-gradient(135deg, var(--color-red-surface), var(--color-surface) 55%); border-color: #f3c9cb; }`
- `components.css:713`: `.pkb-phase-section[data-focus="true"] > .card { border-block-start: 4px solid var(--color-brand); }`

## 2. Target

`.next-card { border-color: var(--color-action); }`, tanpa gradasi. Kartu lain memakai garis tepi `.card` biasa.

## 3. Pola repo

Status aktif memakai garis tepi penuh berwarna aksi, contoh `components.css:767` `.checkout-chip[aria-pressed="true"] { border-color: var(--color-action); … }`.

## 4. Langkah

1. `ServiceJobsSection.tsx:569`: hapus `border-s-4 border-s-brand `.
2. `components.css:646`: ganti seluruh baris dengan `.next-card { border-color: var(--color-action); }`.
3. `components.css:643`: hapus baris itu. Di `ServiceJobsSection.tsx:511`, hapus kata `complaint-card `.
4. Hanya Rute A: hapus `components.css:711` dan `components.css:713`. Biarkan baris 712.

## 5. Batas

Jangan ubah isi, urutan bagian, atribut `data-focus`, `.plan-summary`, atau `.job-work-note` (penanda catatan, bukan kartu).

## 6. Verifikasi

```sh
cd apps/web
npm run lint && npm run typecheck && npm run test:unit && npm run build
```

- Buka PKB pada tahap Penawaran, Pengerjaan, dan Selesai: tidak ada garis tebal melengkung; "Langkah Berikutnya" tetap paling menonjol.
- Rute A sudah dicoba lewat CSS suntikan di browser 390 dan 1280 px; tidak ada geser ke samping.
- Buka halaman pada lebar 320, 360, 375, 390, 430, 768, 1024, 1440 px. Tidak boleh ada geser ke samping. Lint dan build bukan bukti tampilan; lihat halamannya.
