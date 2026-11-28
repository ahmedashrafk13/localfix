# 9. "Site office" design system: charcoal, warm paper and safety yellow

Date: 2026-11-29

## Status

Accepted. Supersedes the first interface (orange accent, pill buttons, floating header).

## Context

The first interface used generic SaaS patterns: a floating pill-shaped header, rounded pill buttons, icon tiles, blur and glow effects and a bright orange accent. It looked like a template and did not communicate a trustworthy tool for trades work. Sections also faded in on scroll and stayed blank whenever the IntersectionObserver did not fire. The product has two faces: public pages that must earn trust, and a logged-in application that people use to run jobs and, for admins, to operate the marketplace.

## Decision

- Palette, defined once as CSS custom properties in `client/src/index.css` and mapped to Tailwind v4 tokens: charcoal ink `#141414` on warm paper `#f5f4f0`, white surfaces, hairline lines `#e2e0d8`, and one accent, safety yellow `#f2b705`. Dark theme: near-black `#0e0e0d` with `#f5c518`.
- Yellow is reserved for the single most important action on a screen (for example "Post a request"), the active navigation indicator, counters and selection. Default primary buttons are charcoal.
- Contrast rules (WCAG 2.1 AA): yellow is always paired with charcoal text (about 10:1) and is never used as text on light surfaces; a darker `#7a5600` is the accent-as-text colour (6.3:1 on white). Status colours are muted and never blue. Chart bars and rating stars are charcoal, because yellow on white is below the 3:1 required for meaningful graphics.
- Shape and structure: 6px radius for controls, 8px for panels, hairline rules and ruled KPI strips instead of floating shadowed cards; no gradients, glows, blur or decorative orbs. A thin hazard band is the only brand flourish.
- Type: Archivo (display, running wide for uppercase headlines), Inter (interface text), JetBrains Mono (reference codes such as `LF-3F9A2C`, eyebrow labels, figures). All self-hosted.
- Shared primitives (`components/ui`: Button with `primary`, `accent`, `secondary` variants, Badge with status dot, Card, StatStrip, Field, Tabs) carry the system, so pages inherit it without per-page styling.
- Content renders immediately; scroll-triggered reveal animations were removed.

## Consequences

- The application reads as an operations tool and the public pages as editorial, from one token set.
- Legacy utility names (`rounded-2xl`, `shadow-soft`, `bezel`) were remapped to the new scale, so the change landed across the app with small diffs; remaining page-specific styling can be tightened incrementally.
- Any new colour use must pass the contrast rules above; reviewers check this in pull requests.
