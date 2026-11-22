# PROMPT 04 — Quality gate + handoff Phase 1

Baca `AGENTS.md` dan `docs/qa/PHASE1_ACCEPTANCE_CHECKLIST.md`. Audit kode **yang benar-benar sudah ada**. Perbaiki hanya bug Phase 1 yang ditemukan (no unrelated refactor, no new business modules).

1. Jalankan lint/typecheck/build/unit tests dan Playwright responsive test pada 320,360,375,390,430,768,1024,1440, termasuk modal, dropdown, teks panjang dan mobile keyboard approximation. Cek `scrollWidth`, bounding rectangle overflow, bukan `overflow-x:hidden` sebagai solusi palsu.
2. Pastikan desktop sidebar fixed saat content scroll, mobile bottom nav safe area dan tidak menutup footer/form, UX keyboard focus/Escape, reduced motion.
3. Pastikan Supabase token handling benar; tanpa service_role, tanpa direct write ke `djm`, staff role diambil dari RPC, admin tidak dapat mengakses dashboard Owner.
4. Audit dependency reuse dan code duplication: shared `Button/Input/SelectField/DialogShell`, jangan tambah UI library berlebihan.
5. Beri status PASS/FAIL/NOT TESTED per acceptance criterion beserta bukti command; tampilkan daftar gap Phase 2 (termasuk customer search API, PKB backend validation, backend write RPC).

Tidak boleh menjalankan reset/push migration remote. Output ringkas: PASS/FAIL, file yang diubah, remaining risks, next action.
