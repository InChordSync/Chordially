# Chordially brand

The symbol is a circle cut by two chords into three segments: separate ideas that form one whole. It uses no letter, book, cap or bulb, and holds up at 16px.

| File | Use |
|---|---|
| symbol.svg | Primary symbol on light surfaces (sage, lavender, sky). |
| symbol-on-dark.svg | Symbol on dark surfaces (tints of the same three hues). |
| symbol-mono.svg | One colour, uses `currentColor`: print, stamps, single-colour contexts. |
| lockup*.svg | Symbol with the wordmark. The wordmark is live text set in Fraunces 600 (falls back to Georgia); the apps render it from the bundled font. Outline it before using it outside the apps. |

App icon and favicon are generated from the same geometry: apps/*/public/icon.svg, icon-192.png, icon-512.png (full-bleed, safe for maskable use).
Minimum size: 16px for the symbol, 96px wide for the lockup. Clear space: one segment width on every side.
The geometry is generated, not drawn by hand, so it should be edited in the generator rather than the SVG.
