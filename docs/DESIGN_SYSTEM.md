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

## Flat style

Corners scale with the size of the thing: tags and tracks are nearly square (2 to 4px), buttons and inputs 6px, cards 10px, dialogs 14px, there are no shadows or animations, and type weights are light. These are set once as theme variables in `src/index.css`; borders alone separate things.

## Sidebar

- The desktop sidebar is sticky and one screen tall, so sync, settings and lock stay in reach on long pages.
- Every row has a fixed 40 px icon slot followed by a label that fades. The icon column (logo included) sits on the same centre line open or collapsed (232 px open, 65 px collapsed), and icons never move during the transition.
- Collapsed, the Billing row shows the bill count on its icon, and Lock POS keeps its own row.
- The open or collapsed choice is kept for the tab (`sidebar:collapsed`), like the Items filters.
- The current screen is marked with `aria-current="page"`.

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

## Copy and decoration

- No subtitle that repeats its heading or describes what is already on screen.
- No arrows after button or link labels, and no icons that only decorate a heading or field.
- Confirmations say what will happen in plain words.
- No em dashes in sentences. A lone "—" for an empty value is fine.
- In the grid, a card leaves out the brand when the group heading already names it.
