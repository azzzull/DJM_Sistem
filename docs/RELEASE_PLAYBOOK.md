# Playbook rilis DJM

1. Baca blueprint, kontrak RPC, dan status fitur terkait. Implementasikan satu perubahan sesuai lingkup. Tetapkan rute berubah, peran yang perlu diverifikasi, dan aksi baca-saja untuk smoke browser.
2. Jalankan lint, typecheck, dan tes terarah yang relevan. Jika service worker berubah, jalankan uji upgrade dengan dua build pada origin yang sama. Gunakan artefak produksi sebelumnya untuk menguji perpindahan bila tersedia.
3. Validasi target dan flag melalui `apps/web/release/target.ts`. Build Cloudflare Workers yang menargetkan Supabase produksi mengambil flag dari profil repo. Di luar Workers Builds, Vite menolak flag wajib yang hilang atau berbeda untuk target produksi, termasuk saat `npm run dev`. Ubah ekspektasi flag setelah kontrak fitur terverifikasi pada target. Simpan kredensial di konfigurasi lokal privat. `release.json` memuat ID build, lingkungan, dan nilai flag publik.
4. Dari `apps/web`, jalankan `npm run release:build` dan dry-run Wrangler. Gunakan artefak **yang sama** untuk deploy. Jika rilis menyertakan SQL atau izin, selesaikan persetujuan, checksum, pencocokan ledger, backup/restore, rehearsal, dry-run migration dan postflight sesuai [status migrasi](../supabase/MIGRATION_STATUS.md). Rilis frontend setelah gerbang yang berlaku lulus.
5. Jalankan smoke produksi pada rute berubah. Catat versi Worker, waktu, ID build, hasil online/offline, dan hasil per role di [status pengembangan](DEVELOPMENT_STATUS.md). Tanpa sesi atau jika otorisasi browser gagal, laporkan UI role **UNVERIFIED**. Setelah UAT pengguna lulus, bekukan scope.

## Perintah frontend

Untuk Git build di Cloudflare, gunakan root `apps/web` dan `npm run build`. Isi `VITE_SUPABASE_URL` dan `VITE_SUPABASE_PUBLISHABLE_KEY` di **Settings → Build → Build variables and secrets**. Dengan `WORKERS_CI=1`, build produksi membaca flag publik dari `release/target.ts` dan tetap memvalidasi target serta publishable key.

```powershell
npm run release:build
npx --yes --package=wrangler@4.166.0 -- wrangler deploy --dry-run --config wrangler.jsonc
npx --yes --package=wrangler@4.166.0 -- wrangler deploy --config wrangler.jsonc
npm run release:check -- --worker-version <UUID> --smoke release/sparepart-smoke.json
```

Gunakan `--artifact <folder>` bila rilis memakai `--outDir`, atau `--wrangler-js <path>` untuk CLI Wrangler yang sudah terpasang. Salin pola `release/sparepart-smoke.json` untuk rute yang berubah. Dengan `--owner-session <path>` dan `--admin-session <path>`, checker memakai Playwright storage state yang disediakan operator dari sesi uji berizin. Simpan state di luar repo dan log. Checker hanya mengizinkan RPC baca yang disebutkan dan memeriksa form tanpa menekan Simpan. Kode keluar `0` berarti semua pemeriksaan yang diminta lulus, `2` berarti satu atau beberapa UI role belum terverifikasi, dan kegagalan teknis keluar `1`.

Untuk diagnosis DNS, `--edge-ip <IPv4>` memeriksa IP terhadap DNS HTTPS Cloudflare dan hanya berlaku di Chrome uji. TLS tetap diverifikasi. Catat hasil ini terpisah dari keterjangkauan domain melalui jaringan pengguna.

```powershell
$env:DJM_E2E_PWA_UPGRADE = 'true'
# Opsional. Set ke direktori artefak rilis lama yang akan diuji.
$env:DJM_E2E_PRIOR_BUILD = 'node_modules/.cache/djm-028-sparepart-cache-fix'
npm run test:e2e -- tests/pwa-upgrade.spec.ts
```

Shell navigasi memakai jaringan dan fallback ke precache saat koneksi gagal. API Supabase tetap mengikuti kebijakan akses aplikasi. Service worker baru memberi pilihan muat ulang setelah pekerjaan selesai dan menunda aktivasi saat tab lain masih memakai rilis lama. Migrasi dari worker lama mempertahankan precache lamanya sampai aktivasi berikutnya. Jika smoke rilis gagal, periksa versi aktif dan gejala browser. Jika perlu, arahkan trafik kembali ke versi Worker sebelumnya yang terverifikasi sesuai izin operasional.
