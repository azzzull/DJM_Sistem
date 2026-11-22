# PROMPT 02 — Auth/RBAC (hanya Phase 1)

Lanjutkan hasil prompt 01. Baca `AGENTS.md`, `docs/database/IMPLEMENTATION_GUIDE.md`, dan SQL di `supabase/migrations/` yang relevan untuk `djm_my_profile`.

**Task:** integrasi Supabase client via env `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (atau publishable key), login email/password dan logout, restore session, protected routes, role Owner/Admin dari RPC **`public.djm_my_profile()`**, no self-registration. Pisahkan navigasi halaman berdasarkan role dengan fail-closed guards. Unknown/inactive user → denied state. Jangan buat role-switch produksi atau akses direct `djm.staff_profiles`. Dashboard Owner menampilkan placeholder aman tanpa data keuangan rekaan.

Buat shared hooks `useAuth`, `useCurrentStaff`, layout auth, route guard; hindari auth logic duplikat. Jangan memasang key rahasia di frontend, jangan memodifikasi migration 001–004 atau push remote. Jika RPC gagal/tidak ada, tampilkan error konkret dan usulkan perbaikan sebagai migration baru, bukan fallback direct-table.

**Acceptance:** login Owner/Admin, forbidden route Admin, logout, invalid user, session expired, loading/error; unit tests guards, lint/typecheck/build PASS. Jika tidak punya kredensial/project uji, laporkan bagian yang tidak dapat diujikan, jangan klaim sudah lulus.
