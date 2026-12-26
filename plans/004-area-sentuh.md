# 004 · Perbesar area sentuh tombol kecil

**Sumber aturan:** kanon unslop `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`), detektor plugin 1.0.3. Tidak ada rute kanon terverifikasi pada audit ini; butir kanon berstatus **judgement**.
**Dasar kode:** commit `db7e12e`. Nomor baris mengacu ke commit itu.

**Status:** `TOUCHES-DS` (`components.css`, `auth.css`). Tidak menunggu keputusan.

## 1. Masalah

**KR-3, tinggi (judgement, diukur di browser 390 px).** Target sentuh minimum 44px. Yang di bawahnya:

| Kontrol | Lokasi | Ukuran |
|---|---|---|
| Tombol akun | `auth.css:23`, `shell.css:267` | 32x32 |
| Hapus/keluarkan item penawaran | `components.css:626` `.qb-icon-remove` | 32x32 |
| Tombol tambah/kurang jumlah | `components.css:630` `.qb-stepper button` | 32x32 |
| Tab Kasir dan Laporan | `components.css:607` `.qb-seg-tabs button` | tinggi 40 |
| Tab kategori penawaran | `components.css:604` `.qb-tab` | tinggi 40 |
| Nominal cepat bayar | `components.css:765` `.checkout-chip` | tinggi 40 |

Tombol hapus dan tambah/kurang paling berisiko: salah sentuh mengubah penawaran.

## 2. Target

Semua minimal `2.75rem` (44px) di layar sentuh. Lingkaran akun tetap 32px; hanya area sentuhnya yang membesar.

## 3. Pola repo

`components.css` sudah punya blok `@media (pointer: coarse) { .button, .field-control, .select-option { min-block-size: 3rem; } … }`. Tambahkan di berkas yang sama.

## 4. Langkah

1. Di `components.css:604`, `607`, `765`: `min-block-size: 2.5rem` menjadi `min-block-size: 2.75rem`.
2. Tepat setelah `components.css:633`, tambah:
   ```css
   @media (pointer: coarse) {
     .qb-icon-remove, .qb-stepper button { inline-size: 2.75rem; block-size: 2.75rem; }
     .qb-stepper input { block-size: 2.75rem; }
   }
   ```
3. Setelah `auth.css:24`, tambah:
   ```css
   .avatar.account-trigger { position: relative; }
   .avatar.account-trigger::after { content: ""; position: absolute; inset: -0.375rem; }
   ```

## 5. Batas

Jangan ubah ikon, warna, atau logika tombol. Di layar mouse, tombol 32px tetap.

## 6. Verifikasi

```sh
cd apps/web
npm run lint && npm run typecheck && npm run test:unit && npm run build
```

- Langkah 1 dan 3 sudah dicoba lewat CSS suntikan di delapan lebar tanpa geser ke samping. **Langkah 2 belum dicoba.** Buat Penawaran di 320 px (mode sentuh), isi nama barang panjang, jumlah 100: baris tidak boleh melebar.
- Tekan tepi luar lingkaran akun: dialog Akun terbuka; tombol lonceng tetap bisa ditekan sendiri.
- Buka halaman pada lebar 320, 360, 375, 390, 430, 768, 1024, 1440 px. Tidak boleh ada geser ke samping. Lint dan build bukan bukti tampilan; lihat halamannya.
