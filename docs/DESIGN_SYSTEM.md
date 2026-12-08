# Design system — "Aqua"

Goal: modern and distinctly not AI-generated, on hardware that costs ₹8,000.

---

## 1. The honest verdict on Liquid Glass

You asked for an Apple water-drop theme. It is the right instinct and it needs one
correction to survive contact with the hardware.

**What Liquid Glass actually is** (Apple's design language from WWDC 2025, shipping in
iOS/iPadOS/macOS 26): surfaces that **refract** the content beneath them rather than
merely blurring it, catch **specular highlights** from an implied light source that
tracks device orientation, and deform fluidly under touch.

**What the web can do:** `backdrop-filter` has ten functions and **none of them
displace pixels**. Refraction is therefore not reachable in CSS. It can be approximated
with SVG `feDisplacementMap`, which is shape-constrained and inconsistent across
browsers. Apple's own `-apple-glass` CSS property is private and gated behind a
`WKPreferences` flag — not usable by us. CSS Houdini could do it and is not
production-ready.

**Why this matters here more than on a marketing site:** `backdrop-filter: blur()`
forces the compositor to re-render everything beneath the blurred layer, every frame.
Put a blurred header over a scrolling product list on a budget Android tablet — the
exact device a kirana counter uses — and it drops frames. A POS that stutters while
scanning is a POS the shop stops using.

**So: glass on chrome, never on content.**

| Surface | Treatment |
|---|---|
| Top bar, sidebar, bottom sheets, modals, toasts, the cart panel | Glass. Blurred, translucent, specular top edge. These are small, mostly static, and composited once. |
| Product grid, invoice line items, any scrolling list, tables, the billing surface | **Opaque.** Solid tokened background. No backdrop-filter. No exceptions. |

The result reads as the same material family without paying for it on every frame.
A `--glass-enabled` token degrades all glass to opaque automatically on low-end
devices (detected via `deviceMemory`/`hardwareConcurrency`) and under
`prefers-reduced-transparency`.

```css
.glass {
  background: color-mix(in oklab, var(--surface) 72%, transparent);
  backdrop-filter: blur(20px) saturate(180%);
  border-top: 1px solid color-mix(in oklab, white 25%, transparent); /* specular edge */
  box-shadow: 0 1px 0 rgb(255 255 255 / .07) inset, 0 8px 32px rgb(0 0 0 / .12);
}
@media (prefers-reduced-transparency: reduce) {
  .glass { background: var(--surface); backdrop-filter: none; }
}
```

---

## 2. Tokens

Colour in **OKLCH**, so lightness steps are perceptually even and dark mode is a
lightness inversion rather than a second hand-tuned palette.

```css
:root {
  --brand:   oklch(62% 0.17 240);   /* water blue */
  --accent:  oklch(70% 0.15 195);
  --ok:      oklch(65% 0.16 150);
  --warn:    oklch(75% 0.15  75);
  --danger:  oklch(58% 0.20  25);

  --bg:      oklch(98% 0.005 240);
  --surface: oklch(100% 0 0);
  --text:    oklch(25% 0.02 240);
  --muted:   oklch(55% 0.02 240);
  --border:  oklch(90% 0.01 240);

  /* Radius scale. Concentric rule: a control nested inside a container gets
     `container radius − its inset`, so curves stay parallel instead of fighting.
     A 14px card with 12px padding therefore holds 8px controls. */
  --r-chip: 999px;  --r-ctl: 8px;  --r-btn: 10px;  --r-card: 14px;  --r-sheet: 20px;

  /* One height ladder, so nothing lands a stray pixel off its neighbour. */
  --h-xs: 28px; --h-sm: 32px; --h-md: 38px; --h-lg: 44px; --h-xl: 52px;

  --space: 4px;                                            /* everything is a multiple */
}
:root[data-theme="dark"] {
  --bg: oklch(18% 0.015 240); --surface: oklch(23% 0.02 240);
  --text: oklch(96% 0.01 240); --border: oklch(32% 0.02 240);
}
```

**Density is a mode, not a compromise.** The POS screen is dense (32 px rows, large
hit targets, minimal chrome). Management screens are comfortable (44 px rows). One
token set, two densities.

---

## 3. Typography and numbers

- **IBM Plex Sans** for Latin, **IBM Plex Sans Devanagari** for Hindi, **IBM Plex
  Mono** for every number. Regional language support is table stakes in this market,
  not a v2 nicety, and one type family covering both keeps the shapes consistent
  across scripts.
- Inter was the earlier choice and was dropped for two reasons: it has **no Devanagari
  coverage**, and it is the most overused interface typeface in software — which works
  directly against not looking generated.
- All numerals use `font-variant-numeric: tabular-nums`. Amounts in a column must
  align or they cannot be scanned.
- **Indian digit grouping, not thousands.** ₹1,23,456.00 — lakh/crore placement.
  `Intl.NumberFormat('en-IN')` handles it; getting this wrong instantly marks the
  product as foreign-built.
- Money renders from integer paise through one formatter. No component formats
  currency itself.

---

## 4. Motion

Spring-based, 180–260 ms, `cubic-bezier(0.32, 0.72, 0, 1)`. Motion confirms an action
(item added, payment taken) and never decorates. Everything respects
`prefers-reduced-motion`.

The prototype ships `canvas-confetti`. Confetti on a checkout is charming twice and
irritating four hundred times a day. Cut it.

---

## 5. Designing for the actual counter

These come from the use case, and they are what make it not look AI-generated:

- **The keyboard is the primary input.** Barcode scanners are keyboard devices.
  Every POS action has a shortcut; the mouse is optional. `F2` search, `F4` payment,
  `Esc` clear.
- **One-handed reach.** The cashier's other hand is holding goods. Primary actions sit
  bottom-right on tablet.
- **Sunlight and fluorescent glare.** Minimum 4.5:1 contrast on every text token,
  7:1 on the amount due. Glass never sits under a number the cashier must read.
- **The total is the largest element on screen.** Always. Nothing competes with it.
- **Offline is a visible, calm state** — a persistent quiet badge, not a red error.
  Being offline is normal here and the UI must never imply something is broken.
- **Errors state the remedy**, not the condition. "Stock shows 0 — sell anyway?"
  rather than "Insufficient inventory".

---

## 6. Components (build order)

`packages/ui`, headless behaviour (Radix) + tokened styling, each with a story
and an axe accessibility check in CI.

Tier 1 — needed for the POS screen: Button, Input, NumberPad, SearchCombobox,
DataTable (virtualised), Money, Sheet, Modal, Toast, OfflineBadge.

Tier 2: Tabs, Select, DatePicker, Chart wrappers, EmptyState, PermissionGate.

**No component library.** Tailwind for layout plus these primitives. Shipping a
default component kit is the single biggest reason SaaS products look generated.

---

## 7. Focus, and the bug that hid in it

Every input in the app sets `outline: none` for looks. That silently removed the
only thing telling a keyboard user where they are — in an app whose entire premise
is keyboard-first billing. A `:focus-visible` ring puts it back: a 3px brand halo
plus a 1px core, on keyboard focus only, so mouse users never see it.

It carries `!important`, which is load-bearing rather than lazy. Almost everything
here is styled with inline `style` attributes, and an inline `box-shadow` beats any
stylesheet selector. Verified on a product card, which sets `boxShadow: var(--e-1)`
inline: without `!important` the ring loses silently and the user gets nothing.

Worth recording how this was nearly missed: the first two measurements read
`box-shadow` immediately after Tab and found transparent values, which looked like
failure. It was the 120 ms transition caught mid-flight. Measure animated
properties after they settle, or you will chase a bug that is not there — and,
worse, "fix" something that was already working.

## 8. The drawn screens

Six screens are drawn against this system and live as editable artboards:
billing terminal, payment, inventory, khata ledger, P&L, and offline states.

Source: `design/canvas/*.dc.html` (working files — edit these, then re-seed).
Canvas: https://claude.ai/code/artifact/4d460bbf-4342-4f63-8274-596dc2fabe7c

What they establish beyond the tokens:

- **Bill-first layout, not product-grid-first.** The bill lines are the main content
  and the search field holds focus. A product grid suits touch and restaurants; a
  barcode scanner is a keyboard, so the fastest path is type/scan → line appears.
- The amount due is set at 52px against a dark panel — several times the size of
  anything else on screen.
- Glass appears on exactly one surface per screen, the top bar. Everything that
  scrolls is opaque.
- Offline is rendered as a neutral grey badge alongside "Synced" and "Syncing",
  with amber reserved for the one state that needs the owner: rejected bills.

---

## Amended 2026-09-10 — white ground, four tones, droplet finish

Three rules now govern colour and material, arrived at over several passes and
one wrong turn (a saturated mesh behind everything, which read as a gradient
wallpaper rather than as an interface).

**1. The ground is white.** Colour goes on the elements — tabs, chips, controls
— never behind them.

**2. Four light tones, and a tone means one thing.**

| Tone | Fill | Ink | Owns |
|---|---|---|---|
| Yellow | `#fdf0cd` | `#8a5c05` | Khata — money owed |
| Red | `#ffdcd8` | `#a8352b` | Sale history — the day's takings read back |
| Blue | `#d9e8ff` | `#1550a8` | Billing, Dashboard, Manage |
| Green | `#cdeeda` | `#0f6b46` | Inventory, Profit & loss |

Every fill is paired with an ink dark enough to read on it, and the pair travels
together. Seven screens share four colours, but **a screen never changes its
own** — a tab is written in its ink whether or not it is selected, so colour
means a place rather than meaning "selected".

**3. The finish is a water droplet, not a drop shadow.** `--e-1/2/3` carry a
bright specular line along the top of the curve, a bounce of light caught inside
the bottom edge, and a faint meniscus ring — the lift beneath is the smallest
part. Because every panel and tile already passes these tokens to `boxShadow`,
the finish reaches the whole interface without touching a component.

Buttons get it through a `::after` overlay rather than a background, because
nearly every control sets `background` inline and the shorthand would wipe out
any background-image a stylesheet contributed. Pressing one flattens the
highlight, the way a bead flattens.

Blur is still chrome-only plus the six largest panels, gated on a fine pointer
and a wide viewport (ADR-009, A-013).

---

## Amended 2026-09-10 — one family: green

The four hues become seven shades of green. A screen still owns its shade
permanently, so colour goes on meaning a **place**; it simply stopped meaning a
different hue.

| Screen | Fill | Ink | Shade |
|---|---|---|---|
| Billing | `#d7efdf` | `#0f6b46` | core green |
| Inventory | `#cfeeea` | `#0a6a62` | teal-green |
| Khata | `#e9eecb` | `#5a6410` | olive |
| Sale | `#d6f0d2` | `#2c6b1f` | leaf |
| Profit & loss | `#cdead8` | `#10613f` | deep green |
| Dashboard | `#d9eee4` | `#136b53` | sea green |
| Manage | `#dfe9e2` | `#3a5a48` | grey-green |

Measured: every ink clears AA on white (6.4–7.7) and on its own fill (5.2–6.2).

**Status colour is not part of the theme.** `--ok`, `--warn` and `--danger` keep
their own hues. A screen that is entirely green cannot also use green to mean
"good": a red khata balance and an amber low-stock badge have to survive the
theme, or the theme has eaten the meaning.

**Chart series** were re-derived and validated with the dataviz checker, not
picked by eye: `#a8ab0d, #0e9d72, #006e94, #63c452` — lightness band PASS, chroma
floor PASS, CVD separation 11.6 protan / 11.0 tritan, normal-vision separation
16.3. The third step is a blue-teal rather than a green, and that is the finding:
every all-green four-step set tested fell below the normal-vision floor of 15,
meaning full-colour readers could not tell adjacent series apart. The family
stretches to teal because it has to.

Polarity — profit against loss — takes **status** colour and never a series,
which is a rule this change proved the hard way: see `HISTORY.md`.
