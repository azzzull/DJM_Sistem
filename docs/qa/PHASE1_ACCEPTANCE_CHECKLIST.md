# Definition of Done — Phase 1

- [ ] `apps/web/` benar-benar Vite React TS Tailwind v4, build & typecheck PASS.
- [ ] Navigasi mobile bottom (bukan sidebar), desktop fixed sidebar saat scroll, safe-area & keyboard.
- [ ] Tidak ada horizontal overflow asli pada 320, 360, 375, 390, 430, 768, 1024, 1440 untuk semua route + dialog + selects; audit scrollWidth dan bounding rect, bukan CSS hide.
- [ ] Shared components reusable: Button/Input/FormField/SelectField/DialogShell/Card/StatusBadge/BottomNav/Sidebar.
- [ ] Logo resmi DJM tampil proporsional, aksen merah `#ED1B24`; teks dan aksi punya kontras memadai.
- [ ] Form brand→model clear model when brand changes; options dari catalog RPC, tidak asal hardcode di production.
- [ ] Supabase Auth login, logout, restore session, session expired; role via `djm_my_profile`.
- [ ] Admin tidak melihat owner financial-only screens; unauthorized route fails closed; tanpa demo role toggle.
- [ ] Tidak expose `service_role` secret; only `VITE_SUPABASE_URL` and publishable/anon key in client env.
- [ ] Data business dummy hanya pada reference prototype, bukan tampil sebagai data persisted yang nyata.
- [ ] PWA manifest dan installability pada browser yang didukung; service worker tidak menyimpan response API authenticated di cache publik.
- [ ] Loading, empty, error, retry, and offline signal handling.
- [ ] Vitest unit tests auth guards + brand/model; Playwright smoke responsive check.
- [ ] Catat coverage dan tes aktual; jangan klaim selesai tanpa evidence.
- [ ] **Belum disebut selesai aplikasi**: CRUD customer/vehicle dan backend PKB belum tersedia lengkap v1.1, diserahkan ke Phase 2.
