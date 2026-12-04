---
title: Kaleidoscope (3D Raymarched)
scene: KaleidoscopeScene
source: Music_Visualizer_CK/data/kaleidoscope_3d.glsl; Music_Visualizer_CK/src/scenes/KaleidoscopeScene.pde
summary: Flying through an infinite fractal, drawn by sphere tracing a distance field that is folded, rotated and scaled four times.
---

## From pixels to rays

The earlier shader page painted a flat pattern on a tunnel wall. This scene does something heavier: it builds a genuine three-dimensional object out of mathematics and photographs it with a virtual camera.

For every pixel the shader casts a **ray**, a straight line from the camera through that pixel into the scene. The camera sits at $\mathbf{o} = (0, 0, -2)$ and the ray direction is

$$
\mathbf{d} = \frac{(u_x / z,\;\; u_y / z,\;\; 1)}{\lVert (u_x / z,\;\; u_y / z,\;\; 1) \rVert}
$$

where $\mathbf{u}$ is the centred pixel coordinate (as on the tunnel page) and $z$ is the zoom (default 0.65). A point on the ray at distance $t$ is $\mathbf{p}(t) = \mathbf{o} + t\,\mathbf{d}$. The question for each pixel is: **how far along the ray $t$ does it first hit something?**

## Sphere tracing

The shape is described by a function $D(\mathbf{p})$ called a **signed distance field**: it returns the distance from any point $\mathbf{p}$ to the nearest surface. That gives a safe way to find the hit. If the nearest surface is $D$ away, the ray can step forward by $D$ without passing through anything:

$$
t_{n+1} = t_n + D\big(\mathbf{p}(t_n)\big)
$$

Near a surface the steps shrink toward zero. The march stops when $D < 0.005$ (a hit), when $t > 25$ (nothing there), or after 80 steps. Rays that run along a surface take many small steps, and rays that fly into open space take a few large ones, so the cost per pixel varies a lot.

## Building the shape

The distance function `map(p)` applies a chain of space-bending operations, then measures the distance to a single simple shape. Each operation is an **isometry** (it moves space without stretching it) except where noted, so distances stay trustworthy.

**1. Travel.** The world slides toward the camera: $q_z \leftarrow p_z - \text{time} \cdot (1.5 + 0.5\,\text{mid})$.

**2. Twist.** The $xy$ plane is rotated by an angle that grows with depth, $\phi = \text{rotation} + 0.05\,q_z$, which turns straight lines into spirals. This one stretches space very slightly, so the distance estimate becomes a little optimistic; the small step threshold hides it.

**3. The kaleidoscope fold.** The central idea. Write a point's position in the $xy$ plane as an angle $a$ and a radius $r$. With $n$ segments set $w = \pi / n$. The fold is

$$
a' = \left| \big( (a + w) \bmod 2w \big) - w \right|, \qquad
(x', y') = r\,(\cos a',\; \sin a')
$$

The $\bmod$ repeats the picture every $2w$ around the circle, and the absolute value $|\cdot|$ mirrors every second wedge. Every point in the plane is moved into one wedge of angle $w$, so the plane is cut into $2n$ mirror-image wedges. With the default $n = 12$ that is 24 wedges, a pattern with mirror symmetry and 12-fold rotational symmetry (mathematicians call this the dihedral group $D_{12}$).

**4. Repeat along the tunnel.** $q_z \leftarrow (q_z \bmod 4) - 2$. One slice of world is repeated every 4 units forever, so there is always more tunnel ahead.

**5. The fractal.** Four rounds of a **Kaleidoscopic Iterated Function System** (KIFS). Each round does:

$$
\mathbf{q} \leftarrow \big| \mathbf{q} \big| - \mathbf{c}, \qquad
\mathbf{q} \leftarrow R\,\mathbf{q}, \qquad
\mathbf{q} \leftarrow 1.2\,\mathbf{q}
$$

with $\mathbf{c} = (0.8 + 0.2\,\text{bass},\; 0.4,\; 0.5)$ and a rotation $R$. The absolute value folds all eight corners of space into one, subtracting $\mathbf{c}$ pushes the fold away from the origin, and the scaling zooms in. Repeating this four times means a single box is seen in up to $8^4 = 4096$ mirrored and rotated copies, each smaller than the last. That self-similarity is what makes it a fractal.

**6. Measure.** After the folds, the distance is measured to a rounded box with half-sizes $\mathbf{b} = (0.5, 0.5, 2.0)$ and rounding radius $0.1$:

$$
D_{\text{box}}(\mathbf{q}) = \big\lVert \max\!\big( |\mathbf{q}| - \mathbf{b},\; 0 \big) \big\rVert - 0.1
$$

Scaling space by a factor $s$ multiplies distances by $s$, so the result is divided back down. Four rounds of scaling by 1.2 give $s = 1.2^4 \approx 2.07$:

$$
D = \frac{D_{\text{box}}}{1.2^{4}}
$$

**7. Carve a tunnel for the camera.** A hollow pipe of radius $0.5 + 0.2\,\text{bass}$ is subtracted so the camera never ends up inside solid rock:

$$
D \leftarrow \max\!\big( D,\;\; -(\,\lVert \mathbf{p}_{xy} \rVert - (0.5 + 0.2\,\text{bass}) \,) \big)
$$

Taking the maximum with a negated distance is how a solid shape has a region cut out of it. Bass widens the pipe, so each kick opens the tunnel a little.

## Lighting a hit

Where the ray lands at $\mathbf{p}$, the surface direction (the **normal**) comes from how $D$ changes in each direction, estimated with small steps $\epsilon = 0.005$:

$$
\mathbf{n} \approx \operatorname{normalise}\!\begin{pmatrix}
D(\mathbf{p} + \epsilon\hat{x}) - D(\mathbf{p} - \epsilon\hat{x}) \\
D(\mathbf{p} + \epsilon\hat{y}) - D(\mathbf{p} - \epsilon\hat{y}) \\
D(\mathbf{p} + \epsilon\hat{z}) - D(\mathbf{p} - \epsilon\hat{z})
\end{pmatrix}
$$

That is six extra evaluations of $D$ per hit pixel. The colour then has three ingredients:

- **Diffuse light**, brighter when the surface faces the light: $\max(\mathbf{n}\cdot\mathbf{l},\, 0) + 0.05$ where $0.05$ is a little ambient light and $\mathbf{l}$ points toward $(1, 1, -2)$.
- **Rim light** (the Fresnel effect): surfaces seen edge-on glow, $\big(1 - \max(\mathbf{n}\cdot(-\mathbf{d}),\, 0)\big)^5 \,(0.5 + \text{high})$. The highs make the edges shine.
- **Glow**: at every evaluation of $D$ the shader adds $0.002 / (0.002 + D^2)$ to a running total. It is about 1 when the ray touches a surface and falls off sharply with distance, so rays that skim close to the fractal collect extra light.

Then fog darkens distant geometry, and the picture is mapped to screen brightness with a curve that compresses bright areas (the ACES filmic tone map) followed by gamma correction:

$$
c \;\leftarrow\; e^{-0.15\,t}\, c, \qquad
c \;\leftarrow\; \frac{c\,(2.51\,c + 0.03)}{c\,(2.43\,c + 0.59) + 0.14}, \qquad
c \;\leftarrow\; c^{\,1/2.2}
$$

## How the music moves it

| Music | Where it enters |
|-------|-----------------|
| bass | tunnel radius, fold offset $\mathbf{c}_x$, glow strength $(1 + \text{bass})$, zoom ($\times (1 + 0.06\,\text{bass})$) |
| mid | forward speed $(1.5 + 0.5\,\text{mid})$, rotation speed $(1 + 0.5\,\text{mid})$ |
| high | rim light strength, a faint colour wash |
| beat | a soft warm tint that fades over about 20 frames |

The scene smooths bass, mid and high with $\alpha = 0.12,\; 0.10,\; 0.16$ (see the audio page).

## Cost, and a known weakness

In the worst case a pixel needs 80 steps plus 6 for the normal, 86 evaluations of $D$, each with the fold and four rounds of KIFS. The scene draws at the full size of its buffer, 3,481,600 pixels, so the upper bound is

$$
3\,481\,600 \times 86 \approx 3.0 \times 10^{8} \text{ evaluations per frame}
$$

Most rays stop sooner, but this is far heavier than the tunnel scene, which has no loop at all. The way to make it cheaper is the one the tunnel scene uses: draw at a smaller size and stretch up. Because cost scales with the number of pixels, half the width and height is roughly four times faster.

> **Worth knowing: a motion quirk.** The forward travel is written as $\text{time} \times (1.5 + 0.5\,\text{mid})$, where time is seconds since the program started. When mid changes by a small amount $\Delta m$, the world shifts by $0.5 \,\Delta m \times \text{time}$, so the longer the program has been running the more violently the picture slides when the mids move. After ten minutes, a change of 0.1 in mid moves the geometry by about 30 units, many repeats of the 4-unit tunnel pattern. The cure is the one used on the tunnel page: add up the distance travelled in the Java code ($T \leftarrow T + \Delta t \cdot \text{speed}$) and give the shader $T$. It also avoids the precision loss that big time values cause in a shader.

## Try it yourself

1. Change the number of segments with the `[` and `]` keys. With $n$ segments you should count $2n$ mirror wedges. Does that hold?
2. In the shader, change the `4` in `for (int i = 0; i < 4; i++)` to `2`, then to `6`. What happens to the detail, and to the frame rate?
3. Replace `0.5` in the `rot(...)`-free fold offset `vec3(0.8 + bass * 0.2, 0.4, 0.5)` with `0.0`. Which part of the fractal collapses?
