# INV-05 / INV-06 · Pengadaan dan Penerimaan Barang

**Status 3 Desember 2026.** Audit legacy dan postflight Migration 036 lulus di Supabase produksi **ymxaebpmxtsecbdrsfrr**. Flag VITE_DJM_PROCUREMENT_API aktif pada Worker **djm-sistem**. Smoke publik lulus dan transaksi setelah login menunggu UAT pengguna. [Status migrasi](../../supabase/MIGRATION_STATUS.md#migration-036--pengadaan-dan-penerimaan-barang) · [Playbook rilis](../RELEASE_PLAYBOOK.md)

## Alur dan kontrak

| Tahap | Penyimpanan dan izin |
|---|---|
| Pengajuan | Satu header PR, banyak baris yang merujuk UUID Master Sparepart. Tiap versi menyimpan jumlah, satuan, nama dan SKU pada saat diajukan, supplier yang diketahui, perkiraan total opsional, alasan, catatan dan referensi PKB existing melalui nomor PKB. Pengajuan Admin masuk ke status Menunggu ACC. |
| Keputusan | Owner menyetujui versi aktif dengan batas anggaran dan penugasan pembeli serta penerima aktif, atau menolak dengan alasan. Pengajuan dan ACC Owner tersimpan dalam transaksi yang sama. Batas anggaran adalah nilai yang diputuskan per PR, tanpa ambang persetujuan otomatis. Versi lama dan keputusan tetap dapat diaudit. |
| Realisasi | Owner atau Admin yang ditugaskan mencatat satu realisasi per PR aktif di purchases dan purchase_lines. Pembeli aktual diambil dari sesi. Daftar barang berasal dari ACC. Pembelian menyimpan supplier, tanggal WIB, jumlah/harga aktual, nomor nota atau lampiran, catatan dan alasan selisih. Jika jumlah atau total melampaui ACC atau supplier yang disetujui berubah, revisi dan ACC kembali sebelum pembelian. Bila supplier PR kosong, petugas memilih supplier aktif saat mencatat realisasi. Pengurangan jumlah atau perbedaan terhadap estimasi mencatat alasan. |
| Penerimaan | Owner atau Admin yang ditugaskan menerima barang dari pembelian yang tercatat. Layar memuat supplier, jumlah dibeli, jumlah yang sudah diterima, sisa, dan rak utama. Jumlah aktual yang valid menulis goods_receipts, goods_receipt_lines dan satu mutasi purchase_in per baris, serta memperbarui saldo fisik dalam transaksi yang sama. |
| Riwayat | Inventory 035 membaca mutasi dari ledger yang sama dan menampilkan nomor GR dari baris penerimaan. Detail Pengadaan menampilkan riwayat penerimaan dan sisa per baris serta dapat menaut ke Detail Stok pada UUID Sparepart yang sama. |

- Batas penerimaan dihitung dari jumlah yang benar-benar dibeli dikurangi penerimaan sebelumnya. Transaksi mengunci pembelian, membandingkan revisi dari formulir, memeriksa sisa, lalu memperbarui revisi dan menulis mutasi. Dua penyimpanan dari revisi yang sama menghasilkan satu penerimaan meski kedua jumlah masih muat. Saldo dan riwayat memakai helper djm.apply_stock_delta. Status Diterima Lengkap berarti realisasi pembelian tersebut sudah diterima seluruhnya, termasuk bila realisasi awal lebih kecil dari pengajuan. Jalur terkait PKB menyimpan referensi tanpa mengalokasikan atau mengeluarkan stok.
- Idempotensi memakai djm.command_requests dan inventory_command_replay. Retry dengan kunci dan payload identik memperoleh ID yang sudah tersimpan. Kunci yang sama dengan payload berbeda ditolak. Setelah reload atau pindah halaman sewaktu respons terputus, periksa riwayat sebelum mengisi penerimaan baru. Dua pengiriman berbeda dengan jumlah kebetulan sama tetap dapat dicatat selama sisanya mencukupi.
- Detail dan daftar Admin dibatasi ke pengaju, petugas yang ditugaskan, dan pembeli aktual. Nominal aktual, harga satuan beli, dan bukti dapat diperoleh oleh Owner atau Admin yang tercatat sebagai pembeli aktual. Sebelum realisasi, pengaju dapat melihat perkiraan yang dia masukkan dan calon pembeli dapat melihat batas yang diotorisasi untuk penugasannya. Modal Master dan margin tetap mengikuti proteksi 024. Lampiran PDF/JPEG/PNG hingga 2 MB disimpan di tabel internal dan hanya dapat diunduh melalui RPC izin pembelian.
- Kandidat menahan aksi lama djm_post_purchase dan djm_submit_invoice dengan mencabut akses bagi peran API, termasuk service_role bila tersedia. Audit 035 telah mencatat bahwa jalur pembelian legacy menambah stok dan pengajuan invoice mengeluarkan stok. Keduanya terbukti lewat fixture baseline sebelum kandidat diterapkan dan ditolak sesudahnya. Verifikasi pemanggil produksi perlu diperbarui sebelum rilis. Bila ternyata ada pemanggil sah, tinjau ulang pemisahan jalur nonstok sebelum penerapan. [Audit 035](../../supabase/MIGRATION_STATUS.md#migration-035--stok-barang)

## RPC dan rute

- Baca melalui djm_list_procurements, djm_get_procurement, djm_list_procurement_staff (Owner) dan djm_get_procurement_evidence (Owner/pembeli aktual). Form memuat sparepart dan supplier melalui RPC Master existing.
- Simpan melalui djm_save_procurement_request, djm_decide_procurement, djm_record_procurement_purchase dan djm_receive_procurement_goods. Jembatan Inventory 035 menambah nomor dokumen sumber pada djm_get_inventory_stock dengan signature yang sama.
- Rute /pengadaan, /pengadaan/baru, /pengadaan/:id, serta subrute revisi, pembelian dan penerimaan. Pintu masuk ada di sidebar desktop dan menu Lainnya pada ponsel.

## Reproduksi verifikasi

Jalankan fixture PostgreSQL 17 dari root repo.

~~~powershell
pwsh -NoProfile -File supabase/tests/29_inv01_inventory_master_local.ps1 -VerifyProcurement
~~~

Jalankan pemeriksaan frontend dari apps/web. Chrome memakai mock Supabase untuk menguji alur transaksi secara lokal.

~~~powershell
npm run lint
npm run typecheck
npm run release:build -- --outDir node_modules/.cache/djm-036-release
node --experimental-strip-types --test --test-name-pattern='produksi mewajibkan Pengadaan 036' tests/unit/release-flags.test.ts
$env:DJM_E2E_SPAREPART_WORKFLOW = 'true'
$env:DJM_E2E_SPAREPART_EDIT = 'true'
$env:DJM_E2E_INVENTORY_STOCK = 'true'
$env:DJM_E2E_PROCUREMENT = 'true'
$env:PLAYWRIGHT_CHANNEL = 'chrome'
npm run test:e2e -- tests/procurement.spec.ts
~~~

[Migration 036](../../supabase/migrations/20261202003600_036_procurement_goods_receipt.sql) · [Tes transaksi dan izin](../../supabase/tests/53_procurement.sql) · [Postflight baca saja](../../supabase/tests/54_procurement_postflight_readonly.sql) · [Tes Chrome](../../apps/web/tests/procurement.spec.ts)

## UAT setelah persetujuan

1. Cocokkan target, ledger 001–035, checksum 036, backup/restore, dan pemanggil legacy. Rehearsal dan dry-run harus menunjukkan 036 saja. Setelah diterapkan, jalankan postflight baca saja dan verifikasi signature PostgREST sebelum membuka flag.
2. Sebagai Admin, ajukan beberapa barang pada satu PR dengan supplier dan PKB existing. Buka sebagai Owner, uji ACC dengan penugasan, tolak satu PR uji dengan alasan, dan buat satu PR Owner dengan ACC otomatis tercatat sekali.
3. Sebagai pembeli yang ditugaskan, catat pembelian dari PR dan cek bahwa saldo stok tetap. Verifikasi nomor/lampiran bukti. Gunakan akun penerima yang berbeda untuk memeriksa redaksi nominal, bukti dan modal.
4. Terima 8 dari 10 pada SKU yang disepakati dan cocokkan GR, saldo fisik serta histori Inventory 035. Periksa sisa 2, tolak coba input lebih besar, lalu terima 2. Cocokkan dua mutasi dan saldo akhir serta audit aktor.
5. Periksa rute daftar, detail, dan penerimaan pada ponsel dan desktop untuk kedua role. Cocokkan Worker/build/flag, shell online/offline dan proteksi sesi sesuai playbook.

### Modern Web Guidance

- **Forms.** Saya memakai label dan ID dari FormField untuk kuantitas, nominal, dan pilihan petugas agar kontrol tetap memiliki nama ketika bagian form berubah. Panduan meminta “always associate `<label>` with its input using `for` and `id`.”
- **Accessibility.** Saya menguji pembukaan pilihan sparepart lewat Enter serta pemulihan fokus setelah Escape pada lebar 320 px. Panduan meminta pengujian navigasi keyboard dan “verify visual focus.”
- **Responsive table.** Saya memakai ResponsiveDataList untuk header tabel beratribut scope pada desktop dan kartu di layar sempit. Ini mengikuti “Structure your table with standard semantic headers.”
- **Form factor adaptation.** Saya membungkus nama barang, supplier, dan rak yang panjang agar tetap dalam lebar kartu. Panduan menyebutkan “Long words and URLs wrap instead of widening the page.”

## Addendum kandidat 042 · Oli kemasan dan penjual sekali pakai

- Pada Master Sparepart, gunakan kategori `Oli Kemasan`, isi nama seri produk serta merek, dan masukkan grade, spesifikasi, dan ukuran di spesifikasi varian, misalnya `5W-30 API SP 4 L`. Satuan SKU adalah `botol` atau `kemasan`. Nomor part pabrikan opsional. Server memakai merek, seri, dan spesifikasi lengkap sebagai identitas fisik serta memeriksa jumlah utuh pada stok dan transaksi. Identitas oli yang sudah dipakai memerlukan SKU baru bila kemasannya berbeda.
- Tautan dari SKU tanpa stok membuka pengajuan biasa dengan UUID, jumlah, dan PKB jika tersedia. Pencarian di dalam picker bisa menemukan SKU di luar fitment yang tercatat. Petugas tetap memeriksa pilihan, alasan, dan jumlah sebelum mengajukan. Untuk barang yang belum terdaftar, gunakan Tambah Sparepart (Owner) atau Usulan Sparepart (Admin).
- Jika ACC menetapkan supplier Master, gunakan supplier tersebut. Jika ACC belum menetapkan supplier, pembeli yang ditugaskan dapat memilih supplier Master atau mencatat nama bengkel/penjual sekali pakai. RPC menyimpan nama, bukti pembelian, aktor, biaya aktual dan rujukan PKB. Penerimaan fisik dicatat per SKU melalui alur 036 dengan kunci idempotensi.
- Untuk estimasi, kecocokan tepat 039 didahulukan. Konfirmasi SKU yang belum terverifikasi berlaku pada baris penawaran untuk kendaraan, model, tahun, dan konfigurasi PKB saat itu. Persetujuan tertunda yang memerlukan konfirmasi baru perlu direvisi. Untuk persetujuan lama yang sudah tercatat, konfirmasi bisa dicatat saat pengeluaran berikutnya. Persetujuan pelanggan dan SKU tetap diperiksa sebelum stok keluar. [Tes PostgreSQL](../../supabase/tests/65_workshop_parts_and_procurement.sql)

### Uji lokal kandidat 042

Jalankan dua rangkaian PostgreSQL 17 dari root repo. Keduanya membuat fixture loopback.

```powershell
& ./supabase/tests/29_inv01_inventory_master_local.ps1 -VerifyVehicleConfiguration
& ./supabase/tests/29_inv01_inventory_master_local.ps1 -VerifyWorkshopParts
```

Jalankan skenario Chrome dari `apps/web` dengan Node 24 dan Supabase simulasi. Rangkaian terakhir menguji baseline 041 dengan flag 042 nonaktif.

```powershell
foreach ($feature in @('SPAREPART_WORKFLOW','SPAREPART_EDIT','SPAREPART_REFERENCE','SPAREPART_VARIANT',
    'SPAREPART_VARIANT_BATCH','INVENTORY_STOCK','PROCUREMENT','VEHICLE_CONFIGURATION',
    'SERVICE_PRICELIST','PKB_STOCK_ISSUE','REGISTERED_CONFIGURATION','WORKSHOP_PARTS')) {
  Set-Item -LiteralPath "Env:DJM_E2E_$feature" -Value 'true'
}
$env:VITE_DJM_PKB_API = 'true'
$env:VITE_DJM_SERVICE_JOBS_API = 'true'
$env:VITE_DJM_WORKSHOP_RECORD_API = 'true'
$env:PLAYWRIGHT_CHANNEL = 'chrome'
npm run test:e2e -- tests/pkb-stock-issue.spec.ts tests/procurement.spec.ts
npm run test:e2e -- tests/vehicle-configuration.spec.ts -g 'Owner menyimpan oli kemasan'
$env:DJM_E2E_WORKSHOP_PARTS = 'false'
npm run test:e2e -- tests/registered-vehicle-pricing.spec.ts tests/procurement.spec.ts
```

Pemilih mencari dan menyimpan UUID yang dipilih. Fokus berpindah ke pencarian saat dibuka dan kembali ke tombol pemilih saat hasil dipilih atau Escape ditekan. Uji Chrome juga mencakup sentuhan dan pengukuran overflow pada delapan lebar layar. [Tes Pengadaan](../../apps/web/tests/procurement.spec.ts) · [Tes Estimasi dan Stock Issue](../../apps/web/tests/pkb-stock-issue.spec.ts)

## Addendum 054 · Pengadaan tanpa penugasan dan Menunggu sparepart

Keputusan pengguna 21 Desember 2026. Status: diterapkan ke produksi 21 Desember 2026 (lihat MIGRATION_STATUS).

- ACC pengadaan stok tidak lagi mewajibkan anggaran, pembeli, atau penerima. Bila tidak diisi, setiap Owner/Admin boleh mencatat pembelian dan penerimaan. Bila diisi, aturan lama tetap berlaku.
- Pengajuan yang dibuat Owner langsung disetujui (UI mengirim keputusan bersama pengajuan).
- Barang non-stok punya cara pengadaan `direct` (beli langsung) atau `order` (pesan/inden), harga beli (`proposed_cost`), dan perkiraan datang (`eta`). Owner ACC cukup dengan harga jual; anggaran opsional. Barang yang ditambah Owner langsung berstatus `authorized`.
- Aksi `order` mencatat barang inden sudah dipesan (setelah pelanggan menyetujui). Selama barang dipesan belum dibeli/dibatalkan, atau pengadaan PKB sudah di-ACC tetapi belum diterima penuh, PKB otomatis `waiting_parts` (Menunggu sparepart).
- `buy` dengan `install: true` mencatat pembelian sekaligus pemasangan bila pekerjaan sedang dikerjakan.

