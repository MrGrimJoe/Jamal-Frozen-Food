# Design system

The interface is a work tool used all day at a counter, so it favours legibility and consistency over decoration.

## Principles

- **Quiet surfaces.** White cards on a white canvas, thin borders, minimal shadow. No blur, glow or gradient effects.
- **One typeface.** Instrument Sans for everything, with tabular figures so prices and quantities line up. JetBrains Mono is used only for SKUs, barcodes and receipts. Fonts are bundled in `public/fonts/` so the app looks the same offline.
- **Sentence case** for labels, buttons and headings ("Low stock", "Add item"). No tracked all-caps labels.
- **Colour carries meaning.** Purple is the brand, primary action and confirmed state. Saffron (`amber`) means low stock or unpaid and is never used as text on white. Ruby (`red`) means out of stock or destructive. Nothing else is coloured for decoration.

## Interaction

- Nothing opens or changes on hover alone. Cards, rows and cards of figures expand only when clicked or tapped, which keeps behaviour identical on touch screens and avoids accidental pop-ups at a busy counter.
- Payment methods are always shown through one helper (`src/shared/paymentLabel.ts`), so "Bank transfer" reads the same on screen, on receipts and in Excel exports.

## Motion

Motion confirms what just happened and nothing more. It is short, never blocks input and is off when the system asks for reduced motion.

- **One curve.** Every `transition-*` utility uses `cubic-bezier(0.22, 1, 0.36, 1)` over 180 ms (set once in `src/index.css`), so hover, press and selection changes all feel the same.
- **Switching screens** fades the new screen in over 200 ms (`.page-enter`, keyed by section in `App.tsx`) and scrolls back to the top. It is opacity only: a transform on the page would break the fixed bill bar and sticky panels. There is no exit animation, so the next tap is never delayed.
- **Modals** share one entrance from `ModalFrame`: the dim layer fades in and the card rises and settles (`.modal-overlay`). On phones the card slides up a short way instead of scaling.
- **Dropdown lists** (`.popover-surface`) open with a 160 ms fade and a 4 px drop. Toasts (`.toast-enter`) rise in.
- **Entrances use `backwards` fill**, so no transform is left on the element afterwards. All animation is also switched off in `@media print`, so receipts are unaffected.
- **Frequent actions stay still.** Adding an item to the bill does not animate the cart badge or the bill bar.
- **Reduced motion** collapses every animation and transition to near zero (`prefers-reduced-motion`). Meaning is never carried by motion alone: "Syncing…" is also written out.

## Sidebar

- The desktop sidebar is sticky and one screen tall, so sync, settings and lock stay in reach on long pages.
- Every row has a fixed 40 px icon slot followed by a label that fades. The icon column (logo included) sits on the same centre line open or collapsed (232 px open, 65 px collapsed), and icons never move during the transition.
- Collapsed, the Billing row shows the bill count on its icon, and Lock POS keeps its own row.
- The open or collapsed choice is kept for the tab (`sidebar:collapsed`), like the Items filters.
- The current screen is marked with `aria-current="page"` and a 3 px accent bar that scales in.

## Colour tokens

Defined in `src/index.css`. Use these utilities instead of raw hex values.

| Token | Use |
| --- | --- |
| `canvas` | Page background |
| `surface` | Cards, inputs, dialogs |
| `rail` | Sidebar and segmented-control tracks |
| `subtle` | Table headers, quiet fills |
| `ink` / `ink-2` / `ink-3` | Primary, secondary and muted text (all meet 4.5:1 on `surface` and `canvas`) |
| `brand` / `brand-strong` | Primary buttons and their hover state (white text) |
| `brand-ink` | Brand-coloured text, icons and focus rings on light surfaces |
| `brand-tint` | Selected or highlighted fill |
| `inverse` / `on-inverse` | Dark button with light text |

Neutral greys come from the `slate` scale, which is tuned slightly cool to match the canvas. Borders are
`border-ink/[0.07]` to `/[0.15]`, so they stay consistent on any surface.

## Layout conventions

- Desktop: collapsible sidebar, content column, and a bill panel on the Items screen. Mobile: top bar and bottom tab bar.
- Touch targets are at least 40 px on primary controls.
- Page headers and filter bars are solid, not translucent.
- On phones the Items filters sit in a single horizontally scrolling row so the item list gets the screen.
