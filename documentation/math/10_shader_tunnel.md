---
title: Shader Tunnel
scene: ShaderTunnelScene
source: Music_Visualizer_CK/data/shaders/tunnel.glsl; Music_Visualizer_CK/src/scenes/ShaderTunnelScene.pde; Music_Visualizer_CK/src/core/ShaderCanvas.pde
summary: A neon tunnel from five lines of maths per pixel. The gentlest introduction to fragment shaders, and why shaders are fast.
---

## What a fragment shader is

A fragment shader is a tiny program that answers one question: **what colour is this pixel?** The graphics card runs it for every pixel on screen at the same time. Each run knows only

- its own position, written $\mathbf{p} = (p_x, p_y)$ in pixels
- a few shared inputs, the same for every pixel (time, bass, mid, high, beat)

It cannot see other pixels and it cannot remember the last frame. Every picture a shader makes is therefore a function of position and time:

$$
\text{colour} = F(p_x,\; p_y,\; t,\; \text{bass},\; \text{mid},\; \text{high},\; \text{beat})
$$

That restriction is exactly what makes shaders fast: with no pixel waiting on another, thousands can run in parallel.

## Step 1: a centred coordinate

Pixel positions start at the bottom-left corner. We want $(0,0)$ in the middle, and one unit to mean the same distance across and up:

$$
\mathbf{u} = \frac{\mathbf{p} - \tfrac{1}{2}\,\mathbf{R}}{R_y}, \qquad \mathbf{R} = (R_x, R_y) \text{ the picture size}
$$

Dividing by the height $R_y$ for both axes keeps circles round on any screen shape. Vertically $\mathbf{u}$ runs from $-\tfrac12$ to $\tfrac12$.

## Step 2: polar coordinates

A tunnel is round, so distance from the centre and angle around it are the natural coordinates:

$$
r = \lVert \mathbf{u} \rVert = \sqrt{u_x^2 + u_y^2}, \qquad
\theta = \operatorname{atan2}(u_y,\, u_x) \in [-\pi, \pi]
$$

## Step 3: depth from perspective

Imagine looking down the inside of a long pipe. A wall point that is $z$ units ahead appears at distance $r$ from the middle of the screen where $r \propto 1/z$: far things crowd toward the centre. Turning that around gives the depth of whatever a pixel is showing:

$$
d = \frac{1}{r + \varepsilon}, \qquad \varepsilon = 0.05
$$

The small $\varepsilon$ stops a division by zero at the exact centre. This single line is the whole trick: **the screen position of a pixel tells us how far down the tunnel it looks.**

## Step 4: painting lines on the wall

We need thin repeating lines. The fractional part $\operatorname{fract}(x) = x - \lfloor x \rfloor$ saw-tooths from 0 up to 1 and repeats, so the distance from the middle of each tooth is $|\operatorname{fract}(x) - \tfrac12|$. A line of half-thickness $w$ is

$$
\operatorname{stripe}(x, w) = 1 - \operatorname{smoothstep}\!\left(0,\; w,\; \left|\operatorname{fract}(x) - \tfrac12\right|\right)
$$

where smoothstep is the standard soft edge: with $s = \operatorname{clamp}\!\big((x - a)/(b - a),\, 0,\, 1\big)$, it returns $s^2(3 - 2s)$. The same idea in the shader:

```glsl
float stripe(float x, float width) {
  float distanceFromLine = abs(fract(x) - 0.5);
  return 1.0 - smoothstep(0.0, width, distanceFromLine);
}
```

**Rings** are stripes along the depth, and they slide as the travel distance $T$ grows:

$$
\text{ring} = \operatorname{stripe}\!\big(0.35\, d + T,\; 0.05 + 0.10\,\text{bass}\big)
$$

A ring is drawn where $0.35\,d + T = k + \tfrac12$ for a whole number $k$, so ring $k$ sits at

$$
r_k = \frac{0.35}{\,k + \tfrac12 - T\,} - \varepsilon
$$

As $T$ grows the denominator shrinks, so $r_k$ grows: every ring streams outward from the vanishing point toward the viewer, which is what flying forward looks like. Bass widens the lines, so each kick drum briefly fattens the rings.

**Spokes** are stripes around the angle, with $n$ of them. Adding a term that depends on depth makes them spiral:

$$
\text{spoke} = \operatorname{stripe}\!\Big(\frac{n\,\theta}{2\pi} + 0.05\,s\,d,\; 0.05\Big)
$$

where $s$ is the Spiral Twist knob. A spoke is drawn where $n\theta/2\pi + 0.05\,s\,d = j + \tfrac12$, so its angle is $\theta = \tfrac{2\pi}{n}\,(j + \tfrac12 - 0.05\,s\,d)$. That angle changes steadily with depth, which traces a spiral.

The two layers are combined by taking the brighter at each pixel, with spokes dimmed a little:

$$
\text{pattern} = \max\big(\text{ring},\; 0.7 \cdot \text{spoke}\big)
$$

## Step 5: colour

A rainbow from one number $t$ uses three shifted cosines, one per colour channel:

$$
\text{palette}(t) = \tfrac12 + \tfrac12 \cos\!\Big(2\pi \big(t + (0,\ \tfrac13,\ \tfrac23)\big)\Big)
$$

The shader feeds it a hue that drifts with depth, travel, the mids and slowly with time:

$$
t = 0.05\,d + 0.08\,T + 0.25\,\text{mid} + 0.02\,\text{time}
$$

then multiplies by the pattern, adds a faint glow $0.06 \cdot \text{palette}(0.05\,d + 0.5) \cdot (0.5 + \text{high})$, and applies fog and a gentle beat boost:

$$
\text{colour} \;\leftarrow\; \text{colour} \cdot \operatorname{smoothstep}(0.02,\; 0.40,\; r) \cdot \big(1 + 0.2\,\text{beat}\big)
$$

The fog term fades to black toward the vanishing point, where the lines get too small to draw cleanly. The beat boost is deliberately small: a hard flash on every beat is tiring to watch for an hour.

## Why the flight distance lives in the Java code

How far we have flown is the running total of speed over time:

$$
T_{n+1} = T_n + \Delta t \cdot v \cdot \big(0.35 + 0.9 \cdot \text{bass}_{\text{smooth}}\big)
$$

where $v$ is the Flight Speed knob and $\Delta t$ the frame time (capped at 0.1 s so a hiccup cannot teleport us). A shader has no memory between frames. If it computed $T = \text{time} \times \text{speed}$ and the speed changed, the picture would jump. So the scene adds up $T$ in its Java code and hands it to the shader every frame. Anything that accumulates belongs there.

## Why it is fast, and how it stays fast

The shader has no loops, so the cost per pixel is constant: one square root, one `atan`, six cosines (two palette calls), and a handful of multiplies and smoothsteps. The total cost is that times the number of pixels, and the scene buffer is large:

| Drawn at | Size | Pixels | Relative cost |
|----------|------|--------|---------------|
| 100% | 2560 x 1360 | 3,481,600 | 1.00 |
| 75%  | 1920 x 1020 | 1,958,400 | 0.56 |
| 50%  | 1280 x 680  | 870,400   | 0.25 |
| 35%  | 896 x 476   | 426,496   | 0.12 |

Cost scales with the square of the size factor $c$, because both width and height shrink:

$$
\text{cost}(c) = c^{2} \times \text{cost}(1)
$$

`ShaderCanvas` watches how long frames take. If they stay slower than 22 ms (below about 45 frames per second) for one second, it drops to the next size down; after eight comfortable seconds it tries the next size up. It remembers a size that failed and does not retry it for a minute. The smaller picture is then stretched to the screen, which is why this scene hides detail near the centre with fog.

## Try it yourself

1. In `tunnel.glsl`, change `0.35` in the ring line to `0.7`. The rings get twice as dense. Why? (Hint: look at the formula for $r_k$.)
2. Change the three numbers in `palette` from `0.0, 0.33, 0.67` to `0.0, 0.1, 0.2` for a new colour scheme.
3. Delete the fog line. Where does the picture break down, and why?
4. Use the phone's Tweaks tab to drag the Spiral Twist knob and watch $s$ in the spoke formula change the picture live.
