# Usulan RPC registrasi kendaraan dengan pemeriksaan atomik

Kontrak pelaksanaan P2-03 berada di [Registrasi dan manajemen kendaraan](../database/P2_03_VEHICLE_REGISTRATION_MANAGEMENT.md). Dokumen ini menyimpan usulan 006 sebagai riwayat review.

Draft review 006 melengkapi usulan 005. Keduanya berada di luar direktori migrasi aktif. Review pemakai API lama, pemilik fungsi, grant yang diwariskan, dan dampak lock sebelum promosi.

- `djm_find_vehicle_candidates(p_customer_id, p_plate, p_chassis, p_engine)` memakai hasil 005 dan menambahkan status kepemilikan yang relevan bagi pelanggan terpilih. Respons `{ items, has_more }` memuat `vehicle_id`, `ownership` (`same_customer`, `other_customer`, atau `unknown`), `is_active`, `matched_by`, plat, merek, model, akhiran VIN/mesin, `verified_chassis`, dan `plate_differs`. Nama, kontak, ID pelanggan terdahulu, serta histori lengkap tidak disertakan. Kecocokan merupakan petunjuk untuk review identitas.
- `djm_register_vehicle_checked` menerima identitas, katalog, konteks pelanggan, dan request key. Pengecekan kandidat, insert kendaraan dan histori—melalui fungsi dasar 004 secara internal—serta hasil idempotensi berada dalam satu transaksi. Konflik mengembalikan `{status: 'conflict', candidates}` tanpa membuat kendaraan. Sukses mengembalikan `{status: 'registered', vehicle_id, customer_id}`.
- Retry dengan key dan payload yang sama mengulang hasil terminal, termasuk konflik. Setelah memperbaiki data atau melakukan review identitas, pengguna memulai upaya baru dengan key baru. Penggunaan key yang sama dengan data berbeda ditolak.
- Draft memakai lock tabel untuk menutup celah pemeriksaan dan insert, termasuk writer identitas lain. Review dampak terhadap operasi bersamaan, urutan lock, penanganan deadlock dan timeout, serta kebutuhan lock yang lebih sempit. Jalur registrasi lama dan grant untuk command pengganti harus ditinjau serta diputuskan bersama.

Sebelum penerapan, cakupan pengujian server meliputi akses anon/staf nonaktif, model lintas merek, pelanggan nonaktif, kecocokan plat lama/mesin/VIN, transaksi bersamaan dengan key sama atau berbeda, rollback, serta siapa yang bisa memanggil jalur lama. Draft berada di luar direktori migrasi aktif. Pemeriksaan SQL lokal memakai basis data PostgreSQL sementara dengan fixture sintetis.

UI menawarkan pilihan ulang untuk kendaraan aktif dalam daftar pelanggan pada PKB yang punya VIN terverifikasi cocok atau beberapa sinyal kecocokan dan tidak mempunyai perbedaan plat. Kecocokan plat atau mesin saja memerlukan verifikasi manual. Adapter pemeriksaan dan aksi penyimpanan di build aplikasi menunggu RPC yang disetujui dan teruji.
