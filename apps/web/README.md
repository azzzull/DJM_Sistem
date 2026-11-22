# DJM Web

Gunakan Node.js 24 LTS dari direktori ini.

```powershell
npm.cmd ci
Copy-Item .env.example .env.local
npm.cmd run dev
```

## Hubungkan ke Supabase

1. Gunakan proyek **uji** yang sudah memiliki schema DJM dan RPC `public.djm_my_profile()`. Pastikan `djm` tidak termasuk schema yang diekspos oleh Data API.
2. Dari dialog **Connect** proyek Supabase, salin Project URL ke `VITE_SUPABASE_URL` dan publishable key ke `VITE_SUPABASE_PUBLISHABLE_KEY` di `.env.local`. Proyek yang masih menggunakan legacy anon key dapat mengisi `VITE_SUPABASE_ANON_KEY`. Seluruh konfigurasi yang dipakai browser bersifat publik. Simpan secret dan service-role key di server tepercaya.
3. Nonaktifkan pendaftaran publik di pengaturan Supabase Auth. Buat dan konfirmasi dua akun email/password dummy lewat Dashboard pada proyek uji, lalu minta pengelola DB mendaftarkan UUID kedua akun ke profil staf sesuai [panduan database](../../docs/database/IMPLEMENTATION_GUIDE.md). Tetapkan satu role `owner` dan satu role `admin`, keduanya aktif. Simpan kata sandi dummy di pengelola kata sandi atau saluran internal yang sesuai.
4. Jalankan ulang Vite setelah mengubah `.env.local`. Build tanpa konfigurasi menampilkan status **Konfigurasi diperlukan**. Untuk produksi, masukkan konfigurasi publik saat build dan sajikan `dist/` melalui HTTPS dengan fallback `index.html` untuk rute aplikasi.

Aktifkan `VITE_DJM_CUSTOMER_API=true` setelah verifikasi kandidat Customer Management pada proyek yang digunakan. Ikuti [urutan dan cek izin P2-01](../../docs/database/P2_01_CUSTOMER_MANAGEMENT.md).

## Uji manual dengan akun dummy

1. Buka `/persetujuan` dalam sesi privat. Masuk sebagai Owner. Pastikan menu **Persetujuan** dan **Laporan** muncul dan URL tersebut tetap terbuka. Refresh, lalu pastikan halaman muncul setelah profil diverifikasi.
2. Buka avatar **Akun**, pilih **Keluar**, lalu refresh dan buka lagi `/persetujuan`. Pastikan formulir login tampil. Masuk sebagai Admin dan pastikan **Akses terbatas** tampil di `/persetujuan` serta `/laporan`, sementara `/servis`, `/stok`, dan `/kasir` bisa dibuka.
3. Coba kata sandi salah. Untuk penolakan profil, gunakan akun uji lain yang belum didaftarkan atau dinonaktifkan oleh pengelola DB. Pastikan **Akses ditolak** tampil sesudah login.
4. Saat halaman operasional terbuka, aktifkan mode offline di DevTools. Pastikan verifikasi akses menampilkan error dan halaman operasional tertutup. Matikan mode offline, pilih **Coba lagi**, lalu pastikan halaman kembali terbuka. Untuk menguji refresh saat offline, gunakan `npm.cmd run build` dan `npm.cmd run preview`, lalu tunggu service worker aktif setelah kunjungan pertama.

## Verifikasi otomatis

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd run test:unit
npx.cmd playwright install chromium
npm.cmd run test:e2e
```

Playwright membangun aplikasi dengan endpoint tiruan dan mengintersep permintaan Auth dan RPC. Tes tidak memerlukan akun Supabase. Jika Chrome sudah terpasang, atur `$env:PLAYWRIGHT_CHANNEL = 'chrome'` sebelum menjalankan tes. Screenshot tersimpan di `test-results/`.
