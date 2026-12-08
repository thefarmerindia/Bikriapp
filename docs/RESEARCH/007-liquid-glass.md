# 007 — Apple's Liquid Glass: what the design kit actually specifies

**Question.** The brief asks for an Apple "water drop" look with a colourful,
multi-coloured glassy finish. What does Apple's own design system specify for
this material — its variants, its colour rules, and where it may be used — and
what can actually be built in a browser on the hardware Indian shops use?

## Sources

| Source | Fetched |
|---|---|
| [HIG — Materials](https://developer.apple.com/design/human-interface-guidelines/materials) | 2026-09-10 |
| [HIG — Color](https://developer.apple.com/design/human-interface-guidelines/color) | 2026-09-10 |
| [Adopting Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass) | 2026-09-10 |
| [Apple Newsroom — new software design](https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/) | 2026-09-10 |
| [kube.io — Liquid Glass refraction in CSS and SVG](https://kube.io/blog/liquid-glass-css-svg/) | 2026-09-10 |
| [w3c/svgwg#1142 — interoperable backdrop refraction](https://github.com/w3c/svgwg/issues/1142) | 2026-09-10 |

Apple's design pages are JavaScript-rendered; `WebFetch` returns an empty shell
for all of them. They were read through a real browser. Anyone re-checking these
quotes needs to do the same — a fetch that comes back with only a page title is
the tool failing, not the page being empty.

## Findings

### 1. Glass belongs to the functional layer, not the content layer

> "Liquid Glass forms a distinct functional layer for controls and navigation
> elements — like tab bars and sidebars — that floats above the content layer."

And, explicitly:

> "**Don't use Liquid Glass in the content layer.** … including it in the content
> layer can result in unnecessary complexity and a confusing visual hierarchy.
> Instead, use standard materials for elements in the content layer."

The single exception Apple allows is a transient control — a slider knob or a
toggle — which takes on glass *while it is being touched*.

> "**Use Liquid Glass effects sparingly.** … overusing this material in multiple
> custom controls can provide a subpar user experience by distracting from that
> content. Limit these effects to the most important functional elements."

**This is the same conclusion as ADR-009, reached from the opposite direction.**
ADR-009 restricted glass to chrome because `backdrop-filter` costs frames on a
budget Android. Apple restricts it to chrome because it destroys hierarchy.
Performance and the design system agree, which is rare and worth banking.

### 2. The two variants

| Variant | What it does | Apple's rule |
|---|---|---|
| **Regular** | Blurs *and adjusts the luminosity* of what is behind, to keep foreground legible | Use "when background content might create legibility issues, or when components have a significant amount of text" — alerts, sidebars, popovers. Most system components. |
| **Clear** | Highly translucent, lets rich content dominate | "**Only** use clear Liquid Glass for components that appear over visually rich backgrounds" — photos, video. If what is behind is bright, add "a dark dimming layer of 35% opacity". |

A billing screen is text and numbers, not photography. **Regular is the correct
variant almost everywhere in this app**, and clear would be wrong.

### 3. Colour — the finding that matters most here

> "By default, Liquid Glass has **no inherent color**, and instead **takes on
> colors from the content directly behind it**."

> "**Apply color sparingly** to the Liquid Glass material… If you apply color,
> reserve it for elements that truly benefit from emphasis, such as status
> indicators or primary actions. To emphasize primary actions, apply color to the
> background rather than to symbols or text. **Refrain from adding color to the
> background of multiple controls.**"

> "**Avoid using similar colors in control labels if your app has a colorful
> background.** … too much color can be overwhelming and make control labels more
> difficult to read. If your app features colorful backgrounds or visually rich
> content, **prefer a monochromatic appearance for toolbars and tab bars**."

**So the colour in iOS 26 does not live in the glass. It lives underneath it, and
the glass refracts it.** Panels of many-coloured glass are the one thing the
specification names twice as a mistake.

This is a genuinely useful distinction, because it means "colourful and glassy"
is achievable *and* faithful — by colouring the content layer and keeping the
chrome neutral so it picks that colour up. It is the same look, arrived at the way
the system actually produces it.

### 4. Accessibility is part of the material, not a bolt-on

Liquid Glass "adapts well to accessibility settings like Reduce Transparency,
Increase Contrast, and Reduce Motion", and Apple instructs developers to test
custom elements against all of them. Web equivalents:
`prefers-reduced-transparency`, `prefers-contrast`, `prefers-reduced-motion`.

Apple also asks for light *and* dark variants of any custom colour "even if your
app ships in a single appearance mode", because the material adapts.

### 5. What a browser can and cannot do

Real Liquid Glass is refraction, not blur: light bends at the edges of the pane.
CSS alone does not have refraction. The known technique layers:

1. `backdrop-filter: blur() saturate()` — the body of the material
2. An SVG `<feDisplacementMap>` used *as* a backdrop-filter — the edge bending
3. A specular rim highlight (`box-shadow`, inset) — the lit edge
4. Optional chromatic aberration — colour fringing at the rim

**Two hard limits:**

- **Only Chromium supports an SVG filter as `backdrop-filter`.** Safari and
  Firefox get no refraction at all, so it must be an enhancement, never the thing
  the design depends on.
- **It is expensive, and expensive in the worst way**: "nearly every tweak
  … forces a full displacement map rebuild". A resizing or animating glass element
  re-derives the map. On the ₹6,000 Android this app targets, that is the frame
  budget gone.

There is an open W3C issue (svgwg#1142) to standardise backdrop refraction, which
is confirmation that today's approach is a workaround rather than a platform
feature.

## Decision

Build the look the way the system builds it:

1. **Colour lives in the content layer** — each module carries its own hue, so the
   app genuinely is multi-coloured.
2. **Chrome stays neutral glass** and picks that colour up. This is both Apple's
   rule and ADR-009's.
3. **Colour on glass is reserved** for the primary action and for status.
4. **Refraction is progressive** — rim highlight and blur everywhere it is
   affordable; displacement-map refraction only where the device can pay for it;
   flat opaque surfaces under `prefers-reduced-transparency`.

## Confidence

**High** on what Apple specifies — quoted from the current HIG, read in a browser
on the date above. **High** on the browser limits, which are corroborated by an
open standards issue.

**Unverified:** the actual frame cost on target hardware. ADR-009's original
claim ("drops frames on a cheap Android") has no recorded measurement in this
repo, and neither does this note. Nothing here has been profiled on a real budget
device — see `ASSUMPTIONS.md`.

## Open questions

- What is the real frame cost of blur-only glass vs refraction on a ₹6,000 Android?
- Does the shop's own accent colour, applied to the primary action's glass, stay
  legible in direct sunlight at a shop counter?
