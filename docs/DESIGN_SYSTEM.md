# Design system

The interface is a work tool used all day at a counter, so it favours legibility and consistency over decoration.

## Principles

- **Quiet surfaces.** White cards on a cool light-grey canvas, thin borders, minimal shadow. No blur, glow or gradient effects.
- **One typeface.** Instrument Sans for everything, with tabular figures so prices and quantities line up. JetBrains Mono is used only for SKUs, barcodes and receipts. Fonts are bundled in `public/fonts/` so the app looks the same offline.
- **Sentence case** for labels, buttons and headings ("Low stock", "Add item"). No tracked all-caps labels.
- **Colour carries meaning.** Teal is the brand and primary action. Amber means low stock, red means out of stock or destructive, green means confirmed or healthy. Nothing else is coloured for decoration.

## Interaction

- Nothing opens or changes on hover alone. Cards, rows and cards of figures expand only when clicked or tapped, which keeps behaviour identical on touch screens and avoids accidental pop-ups at a busy counter.
- Payment methods are always shown through one helper (`src/shared/paymentLabel.ts`), so "Bank transfer" reads the same on screen, on receipts and in Excel exports.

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
