---
title: Torus Knot
scene: TorusKnotScene
source: Music_Visualizer_CK/src/scenes/TorusKnotScene.pde
summary: A closed curve that winds p times around a donut and q times around its tube, drawn as glowing light, with a beat that swells instead of snapping.
---

## The shape

A **torus knot** is a closed loop drawn on the surface of a donut (a torus). It winds $p$ times around the long way (around the hole) while winding $q$ times around the short way (around the tube). With the default $p = 2$ and $q = 3$ it is the famous **trefoil**, the simplest knot that cannot be untied.

The scene draws the curve with the parametric equations

$$
\begin{aligned}
r(\varphi) &= \cos(q\varphi) + 2 \\
x(\varphi) &= r(\varphi)\,\cos(p\varphi) \\
y(\varphi) &= r(\varphi)\,\sin(p\varphi) \\
z(\varphi) &= -\sin(q\varphi)
\end{aligned}
\qquad \varphi \in [0,\, 2\pi]
$$

and multiplies every coordinate by a scale of 120 to fill the screen.

## Why this lies on a donut

A torus with a big radius $R = 2$ (centre of the tube to centre of the hole) and a tube radius $1$ has the standard parametrisation

$$
\big( (R + \cos\alpha)\cos\beta,\;\; (R + \cos\alpha)\sin\beta,\;\; -\sin\alpha \big)
$$

where $\beta$ is the angle around the hole and $\alpha$ the angle around the tube. Compare with the scene's equations: setting

$$
\beta = p\varphi, \qquad \alpha = q\varphi
$$

gives exactly $r = 2 + \cos\alpha$ and the coordinates above. As $\varphi$ goes once from $0$ to $2\pi$, the angle $\beta$ turns $p$ times and $\alpha$ turns $q$ times, so the curve winds $p$ times around the hole and $q$ times around the tube, and it ends where it started: a closed loop.

> The sign in $z$ only flips which way round the tube the curve travels. It changes the picture's handedness (a mirror image), not its shape.

## Knot or link?

Is the loop one piece, or several? It depends on $p$ and $q$ through their greatest common divisor, written $\gcd(p, q)$:

- if $\gcd(p, q) = 1$ (no shared factor), the curve is a single closed loop, a true **knot**. Examples: $(2,3)$ the trefoil, $(2,5)$, $(3,4)$, $(3,5)$.
- if $\gcd(p, q) = g > 1$, the curve splits into $g$ interlinked loops, a **link**. For example $(2, 4)$ draws two linked rings and $(3, 6)$ draws three.

The controller lets you pick $p$ and $q$ from 2 to 9, so you can try both kinds. For a knot with $p, q \ge 2$ and no shared factor, two classical results describe how tangled it is. The fewest crossings you can see in any drawing is

$$
c(p, q) = \min\big(\, p\,(q - 1),\;\; q\,(p - 1) \,\big)
$$

so the trefoil has $\min(2 \cdot 2,\; 3 \cdot 1) = 3$ crossings. And the fewest times the knot must be passed through itself to untie it is $(p - 1)(q - 1)/2$, which is 1 for the trefoil.

## Drawing it: 900 short lines

The scene samples the curve at 900 evenly spaced angles $\varphi_i = 2\pi i / 900$ and joins neighbouring points with short straight lines. More samples would look smoother but cost more; 900 is enough that the joins are invisible at this size.

## The camera

The camera orbits the knot on a sphere and always looks at the centre. For a distance $D$, a horizontal angle (azimuth) $a$ and a height angle (elevation) $e$, the eye is at

$$
\text{eye} = D\,\big(\cos e\,\sin a,\;\; \sin e,\;\; \cos e\,\cos a\big)
$$

The auto-rotation increases $a$ every frame, faster when the mids are loud:

$$
a \;\leftarrow\; a + \omega\,\big(1 + 2.5\,\text{mid}\big)
$$

where $\omega$ is the rotation speed (set with the triggers). The picture uses perspective with a field of view of $\pi/3.5 \approx 51.4^\circ$: an object twice as far away looks half as big.

## Light that adds up

The strokes are drawn with **additive blending**: where lines overlap, their light adds rather than covering, so a pixel's colour is

$$
C = \min\Big(1,\; \sum_i c_i\Big)
$$

summed over every line touching it, per colour channel. Three passes are drawn on top of each other:

1. a **glow** pass: thick lines (width 10), very transparent
2. a **core** pass: thin lines (width 2.2), bright
3. a **shimmer** pass: very thin lines in the opposite colour, drawn only when the highs are strong ($\text{high} > 0.4$)

Colour changes along the curve. In rainbow mode segment $i$ of $n$ has hue

$$
h_i = \Big( h_0 + 300 \cdot \frac{i}{n} \Big) \bmod 360
$$

in degrees, where $h_0$ is the hue offset you set with the left stick.

## How the music moves it

All three loudness values are smoothed with an exponential average of $\alpha = 0.08$ (a time constant of about 200 ms; see the audio page). Then:

| Music | Effect |
|-------|--------|
| bass | knot grows by $0.14\,\text{bass}$, glow rises by $0.70\,\text{bass}$ |
| mid | auto-rotation speed multiplied by $1 + 2.5\,\text{mid}$ |
| high | core lines brighter, shimmer pass appears |
| beat | knot grows by $0.07\,\text{beat}$, glow rises by $0.25\,\text{beat}$, faint white wash |

The size of the knot each frame is

$$
\text{scale} = 1 + 0.14\,\text{bass} + 0.07\,\text{beat}
$$

## The beat envelope: from snap to swell

The scene used to set the beat value to 1 the moment a beat arrived, then fade it. A jump from 0 to 1 in a single frame makes anything tied to it snap.

Now a beat starts a **swell** instead. For 6 frames the value moves a quarter of the way to 1 each frame, and after that it fades:

$$
b_{t+1} = \begin{cases}
b_t + 0.25\,(1 - b_t) & \text{for the 6 frames after a beat} \\
b_t \,(1 - 0.06) & \text{afterwards}
\end{cases}
$$

After the swell, $b = 1 - (1 - 0.25)^6 \approx 0.82$, reached over about 100 ms. It then fades with a time constant of $-1/\ln(0.94) \approx 16$ frames, roughly 270 ms. Compared with the old behaviour:

| | Old | New |
|---|-----|-----|
| rise | instant (1 frame) | 6 frames, about 100 ms |
| fade | $\alpha = 0.08$ | $\alpha = 0.06$ (slower) |
| size change at full beat | 20% | 7% |
| glow at full beat | +0.55 | +0.25 |
| white wash | full | 35% |

The lesson generalises: the feel of a visual depends less on how much it reacts than on how quickly it starts to react. A sharp attack reads as aggressive; a short ramp reads as breathing in time with the music.

## Try it yourself

1. Use LB and RB to change $p$, and X and Y to change $q$. Which pairs give a single loop and which give several? Check against $\gcd(p, q)$.
2. In `TorusKnotScene.pde`, set `BEAT_RISE_PER_FRAME` to `1.0` and `BEAT_SCALE_AMOUNT` to `0.20`. You have just brought back the old jumpy behaviour.
3. Pick $(p, q) = (3, 5)$. The formula says no drawing of this knot needs fewer than $\min(3 \cdot 4,\; 5 \cdot 2) = 10$ crossings. Orbit the camera: from most angles you will count more than 10. Can you find an angle that shows exactly 10?
