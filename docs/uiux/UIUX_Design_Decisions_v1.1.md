# DJM — UI/UX Design Decisions v1.1

**Developer:** Azzz Work  
**Status:** Interactive prototype, dummy data only — no Supabase connection.  
**Date:** 20 November 2026

## Approved visual direction retained

- Modern, minimal, functional, dominant white/charcoal, muted red DJM accent.
- Mobile-first navigation: five tabs in bottom bar; desktop/tablet: sidebar.
- Real DJM logo not provided; placeholder retained.

## Changes implemented in prototype v1.1

1. **No horizontal page overflow.** Layout fixes address intrinsic grid widths, long item contents, action buttons, metrics and narrow screens. `overflow-x` clipping is a fallback, not the fix. Status filter chips now wrap instead of creating sideways scroll.
2. **Desktop/tablet fixed sidebar.** Navigation uses `position:fixed`, `height:100dvh`; page content has a matching left offset. Sidebar scrolls within itself only if its own contents exceed viewport height.
3. **Contextual vehicle handover.** Removed standalone Surat Titipan from "Lainnya". From Servis → Detail PKB → `Buat Surat Titipan`, the modal inherits vehicle, customer and PKB information, so admin does not repeat identities. 8 checklist entries provide the distinct states *Belum diperiksa*, *Ada*, and *Tidak ada*.
4. **Brand→model dependency.** Choose Hyundai to see Trajet/Avega/Santa Fe/Tucson/Creta/Stargazer/Accent; choose Kia to see Carnival/Rio/Sportage/Picanto/Sonet/Seltos/Carens. Changing brand resets the model field. This behavior is shared by both vehicle-creation contexts.
5. **Unified styled selections.** All visible select controls in this HTML demo use one reusable `initSelectFields` custom-select adapter, not the Windows dropdown skin. Native backing selects remain for form data and events; keyboard arrows, Home/End, Enter, Escape, click-outside are supported.
6. **Accessible modern dialogs and restrained motion.** Uses native `<dialog>` for focus trapping and Escape handling, respects `prefers-reduced-motion`, uses `100dvh` and safe-area padding. Toast is `role=status` / `aria-live=polite`.

## Production React implementation (library choice)

The self-contained HTML is an illustrative no-dependency demo. To implement the real React app, use **a single shared Radix UI Select primitive**, not one dropdown library per screen. Examples are included in `production-handoff/components/`:

- `SelectField.tsx`: shared Radix `@radix-ui/react-select` control.
- `VehicleBrandModelFields.tsx`: linked brand/model, clears stale selection when brand changes.
- `ModalDialog.tsx`: native browser dialog wrapper; CSS only animations.
- `djm-ui.css`: tokens and component styles.

Master brand/model data must be **loaded from Supabase** (`public.djm_list_vehicle_catalog`) rather than relying on the hardcoded example options in the demo. Optional DB fixture with further Hyundai/Kia models is `production-handoff/sql/optional_vehicle_models.sql` (run only after confirming records).

## Modern Web Guidance

The official Chrome **Modern Web Guidance** recommendations were consulted for responsive grids, width handling, accessible native dialogs, motion and form controls. The `modern-web-guidance` CLI was not available in this environment, so this prototype applies the documented patterns rather than claiming the CLI was executed.

For the user's Codex project, install it using the official setup flow:

```sh
codex plugin marketplace add GoogleChrome/modern-web-guidance
codex plugin add modern-web-guidance@googlechrome
```

Reference: https://developer.chrome.com/docs/modern-web-guidance/get-started

## Verification

- Tested interactively in headless Chromium using Playwright `set_content`.
- Widths tested: 320, 360, 375, 390, 430, 600, 700, 768, 850, 1024, 1280 and 1440 px.
- Pages: Beranda, Servis, Stok, Kasir, Lainnya, Pengingat, Pelanggan, Detail Servis, Approval and Laporan.
- No visible overflowing content and no JavaScript errors in the tested states.
- Confirmed desktop sidebar stays at viewport `y=0` after page scroll.
- Brand switch test: Kia contains Rio/Carnival/Sportage, does not include Hyundai Trajet. Check modal Escape and handover-context route.
- Tested a prototype, **not** the production React build, iOS Safari, Android WebView, real printing or database.

## UX/engineering requirements for the real project

- No page-wide horizontal scroll on any mobile route, modal, keyboard-open state or long text input. Do not rely on `overflow-x:hidden` to conceal width bugs.
- Standard UI primitives reused across screens: Button, Dialog, SelectField, FormField, StatusBadge, BottomNav, Sidebar, Toast, Cards.
- Make approval, stock movement and payments transactional on backend; no UX animation substitutes for a server-confirmed commit.
- Keep keyboard focus, screen reader labels, reduced-motion fallback and safe-area support across mobile PWA.
- Keep handover as a child of Service Order; cannot create standalone titipan without the associated vehicle/PKB.
