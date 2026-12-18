# Original scene fin study

![Outline and solid fins at eight and twenty copies](fin_comparison.svg)

**Recommendation pending visual approval.** Keep A as the current behavior. Offer B for a strong silhouette at the initial eight fins. At twenty fins the solid blades merge into a serrated ring. A preserves the crossing edges and shows the background between them. Prefer a performer choice over an abrupt switch when the animated count changes.

## Construction

The SVG traces the three cubic edges from `OriginalScene.drawBezierFins` at the default offsets (-20, -50) with a five-unit stroke. The second and third edges run in reverse order around the closed path. Both columns use identical placement and a fixed cyan on navy palette to isolate coverage. The sketch's noise, motion and background effects are omitted. Twenty is a density stress test.

In the sketch, three separate `bezier` calls do not enclose a shared region. Some modes set a fill colour, while others select transparent fill or no fill. I found no record explaining whether the open strokes were deliberate. A filled option would need a single path with three `bezierVertex` segments and `endShape(CLOSE)`. Retain the existing strokes for A. Check rainbow, hand-drawn and standard modes in motion before choosing a default.
