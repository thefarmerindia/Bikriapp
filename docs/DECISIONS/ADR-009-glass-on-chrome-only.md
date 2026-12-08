# ADR-009 — Glass on chrome, opaque on content

**Context.** The requested Apple water-drop aesthetic, on ₹8,000 Android tablets.

**Options.** (a) Full Liquid Glass via SVG displacement. (b) Glass everywhere via
`backdrop-filter`. (c) Glass on chrome only; content surfaces opaque.

**Choice.** (c), with automatic degradation to opaque on low-end devices and under
`prefers-reduced-transparency`.

**Why.** True Liquid Glass refracts pixels; `backdrop-filter` cannot displace pixels,
so the effect is unreachable in CSS, and the SVG `feDisplacementMap` approximation is
shape-constrained and inconsistent across browsers. More decisively, `backdrop-filter`
forces recomposition of everything beneath it every frame — a blurred header over a
scrolling product list drops frames on exactly our target hardware. A stuttering POS
gets abandoned.

**Cost if wrong.** Slightly less visual drama than an Apple demo. Recoverable: the
treatment is a token flip, so it can be widened if profiling on real devices allows.

---

## Amended 2026-09-10 — still chrome-only, and now for two reasons

Apple's own specification, read in full for the first time (RESEARCH/007), says
the same thing this ADR said: *"Don't use Liquid Glass in the content layer."*
The reasoning is different — Apple's is hierarchy, this ADR's was frame cost —
and arriving at one answer from two directions is worth recording.

What changed is where the COLOUR lives. Colour is now carried by an opaque
multi-hue mesh in the content layer, one per module, and the chrome above it has
no colour of its own; it refracts what is beneath. That is how the system
actually produces its look, and it means the interface can be vividly colourful
without a single pane of coloured glass.

Panels are translucent but **not** blurred — alpha alone, which costs the
compositor nothing. `backdrop-filter` is still spent only on chrome, where there
is one of it. Refraction via an SVG displacement map is gated three ways and is
never load-bearing.
