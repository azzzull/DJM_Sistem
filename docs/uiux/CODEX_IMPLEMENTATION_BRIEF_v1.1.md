# Codex Brief — DJM UI/UX v1.1

Implement the approved DJM (Diant Jaya Motor) mobile-first PWA design using the existing PRD v0.3 and database v1.1. Preserve existing business logic, roles, Supabase schema, and database privilege boundaries; this task changes **UI/UX only**. The `DJM_Mobile_First_Prototype_v1.1.html` is the visual/interaction reference and contains dummy data only.

## Requirements — mandatory

1. **No horizontal overflow** at any PWA screen. Avoid `100vw` for content containers, use `min-width:0` in flex/grid children, `minmax(0,1fr)` for grid tracks; test 320/360/375/390/430/768/1024/1440 widths. Do not mask incorrect layout with `overflow-x:hidden` alone. Allow horizontal scroll only inside intentionally designed isolated tables when necessary (prefer card layouts on mobile).
2. **Desktop/tablet sidebar fixed** independent of content scroll. At mobile breakpoint (≤700px), replace sidebar with bottom nav (5 tabs). Ensure phone safe areas and fixed nav do not cover content.
3. **Surat Titipan** is contextual: `Servis → Detail PKB / Kendaraan → Buat Surat Titipan`. PKB must supply vehicle/customer/plate info automatically. Remove duplicate standalone Surat Titipan menu. Checklist states: Belum diperiksa, Ada, Tidak Ada. Do not confuse blank with absent.
4. **Brand/model cascade**: `vehicle_brands` → `vehicle_models` from Supabase RPC `public.djm_list_vehicle_catalog()`, not hardcoded. On brand change, clear selected model before showing valid models. Support Hyundai (e.g., Trajet, Avega, Santa Fe) and Kia (Carnival, Rio, Sportage); expand catalog from DB over time. One customer may have multiple vehicles; never duplicate a vehicle due to plate/owner transfer.
5. **Design system reuse**: shared components Button, FormField, SelectField, DialogShell, StatusBadge, Card, BottomNav, Sidebar. Use **Radix UI Select** as ONE library for all dropdowns (source examples in `production-handoff/components`). No OS-native dropdown appearance in the final UI.
6. **Modal/motion guidance**: apply official Chrome `modern-web-guidance` use cases to dialogs, forms, CSS layout and motion. Prefer native `<dialog>` where appropriate; animations use CSS `opacity/translate` and respect `prefers-reduced-motion`. Support Escape, focus management, screen readers and light dismiss where safe. Do not introduce a motion package solely for basic popups.
7. **Business safety**: The frontend must call server-protected RPC functions for business operations; never mutate inventory balances or approvals directly. Show loading/error/confirmed-success states clearly. Prototype mock interactions must not be confused with database persistence.
8. **Responsive test**: verify routes, modals, selects while keyboard is open, table/card content, long names/plates, skeleton/loading states and errors on mobile, iOS Safari, Android Chrome as availability permits.

## Konvensi global DJM

- Letakkan `PageBackLink` di kiri atas area konten sebelum judul. Gunakan ikon panah kiri dan rute tujuan yang eksplisit seperti pada Detail Pelanggan.
- Gunakan perubahan warna atau latar pada hover dan saat tombol ditekan. Tombol dan tautan bergaya tombol selalu tanpa garis bawah. Pertahankan outline `:focus-visible` untuk navigasi keyboard.
- Gunakan `FormField` atau `FormLabel`. Field wajib memakai asterisk merah dan semantik wajib pada kontrol. Label field opsional hanya berisi nama field.
- Gunakan `DialogShell` untuk modal di tengah desktop. Pada lebar ≤700 px, gunakan `layout="compact"` untuk pilihan, filter, atau konfirmasi singkat dan `layout="sheet"` untuk formulir panjang. Sediakan area isi yang bisa digulir, footer yang terjangkau saat keyboard terbuka, dan fokus yang kembali ke pemicu saat ditutup. Gunakan langkah di dialog yang sama untuk konfirmasi terkait.
- Gunakan `DateTimePicker` untuk tanggal dan waktu operasional baru. Kalender memakai locale Indonesia, kontrol jam dan menit 24 jam, dan zona waktu eksplisit. Draft PKB menampilkan WIB dan menyimpan nilai lokal berbentuk `YYYY-MM-DDTHH:mm`. Integrasi ke API bertipe `timestamptz` perlu mengirim offset yang sesuai dengan zona operasional.

## Modern Web Guidance installation for Codex (official)

```sh
codex plugin marketplace add GoogleChrome/modern-web-guidance
codex plugin add modern-web-guidance@googlechrome
```

Then invoke its guidance before implementing animations, custom selects/dialogs, and responsive layout. Official: https://developer.chrome.com/docs/modern-web-guidance/get-started

## Deliverables

- Functional React+TypeScript components connected to existing app states, no unrelated refactor of the data model.
- Mobile/desktop screenshots and viewport-overflow audit.
- Unit tests for brand/model clearing and handover form association.
- Record any unsettled backend decisions rather than inventing answers.
