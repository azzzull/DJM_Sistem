# 006 · Menu "Dokumen Bengkel" yang belum ada isinya

**Sumber aturan:** kanon unslop `public-2026.11.06-1` (checksum `2ff9cedd3abd8868acb8ea7c4fffa3b32cd6ed6971788ad3aca4a1a8d19ab78f`), detektor plugin 1.0.3. Tidak ada rute kanon terverifikasi pada audit ini; butir kanon berstatus **judgement**.
**Dasar kode:** commit `db7e12e`. Nomor baris mengacu ke commit itu.

**Status:** `REQUIRES-APPROVAL`.

**Keputusan Owner sebelum langkah 1.**

- **Rute A (saran).** Hapus baris itu dari menu sampai fiturnya ada. PDF kwitansi, nota, invoice, dan penawaran sudah bisa diunduh dari Kasir dan PKB. Risiko: staf tidak tahu fitur ini direncanakan.
- **Rute B.** Biarkan sebagai penanda rencana. Risiko: menu berisi baris yang tidak bisa ditekan.

## 1. Masalah

**XP-33, rendah (judgement, dilihat di browser).** Menu Lainnya menampilkan "Dokumen Bengkel · Belum tersedia". `src/features/more/MorePage.tsx:14`:

```tsx
{ label: 'Dokumen Bengkel', description: 'PKB, kwitansi, nota, dan surat titipan', icon: FileText },
```

## 2. Target (Rute A)

Baris itu tidak ada.

## 3. Pola repo

Fitur yang belum aktif tidak dirender, contoh di berkas yang sama: `{materialPurchaseEnabled && <li>…</li>}`.

## 4. Langkah (hanya bila Rute A dipilih)

1. Hapus baris 14 di `MorePage.tsx`.
2. Hapus `FileText` dari impor `lucide-react` di berkas itu bila tidak dipakai lagi.
3. Jalankan `grep -rn "Dokumen Bengkel\|Belum tersedia" tests` dan sesuaikan hanya harapan yang menghitung baris ini.

## 5. Batas

Jangan ubah cabang "Belum tersedia" untuk modul lain; itu dipakai saat flag mati.

## 6. Verifikasi

```sh
cd apps/web
npm run lint && npm run typecheck && npm run test:unit && npm run build
```

- Menu Lainnya untuk Owner dan Admin: tidak ada lencana "Belum tersedia" pada profil produksi.
