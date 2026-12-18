---
title: Radial FFT
scene: RadialFFTScene
source: Music_Visualizer_CK/src/scenes/RadialFFTScene.pde
summary: How a ring of mirrored rays turns a normalised spectrum into light and leaves room for the beat.
---
## Why the circle closes

Each frequency band owns one slice of the circle. Bass starts at the rotation angle $\phi$ and higher bands follow clockwise. The analyser has room for 48 bands. At 44.1 kHz the FFT supplies 40. Drawing all 48 slots would leave an empty $60^\circ$ wedge. We use the smaller of the two counts, $N$.

$$
\theta_i = \phi + 2\pi i/N,\qquad w = 0.42 \cdot 2\pi/N
$$

The base of each ray spans $\theta_i-w$ to $\theta_i+w$. With 40 bands the centres are 9 degrees apart and the bases occupy 7.56 degrees. The small gaps let you see the individual rays as the ring turns.

## From sound to length

A band value $a_i$ lies between zero and one. Multiply it by the scale control $s$ and smooth the result. Let $d$ be the elapsed time in units of one 60 Hz frame, as returned by the frame clock. The previous value $x_i$ moves a quarter of the way to its target when $d=1$.

$$
x_i \leftarrow x_i + (s a_i-x_i)(1-0.75^d)
$$

Quiet bands grow linearly. Above half height, the slope gradually falls so a loud passage still has visible variation at high gain.

$$
g(x)=\begin{cases}x & x\leq 0.5 \\ 1-0.25/x & x>0.5\end{cases}
$$

Both pieces meet at 0.5 with slope one. At unit scale a sustained peak reaches 75 percent of the available length. At maximum scale ($s=3$) it reaches about 91.7 percent.

## Two tips, one base

Measure radii in pixels. Let $D$ be the shorter screen dimension and $u$ the spread control. A beat or manual burst sets $p$ to one. Each draw then multiplies it by $0.88^d$. The base radius $r$ moves with the beat while the available length depends only on the resting radius $r_0$.

$$
r_0=0.12Du,\qquad r=r_0+0.04Dp,\qquad L_i=(0.46D-r_0)g(x_i)
$$

The triangles share a base at radius $r$. Both tips lie on the centre line of the slice. The inward tip stops short of the centre so it cannot cross the light at the heart of the ring.

$$
r_{\rm out}=r+L_i,\qquad r_{\rm in}=\max(0.32r,r-0.45L_i)
$$

Even with a full burst, $r_{\rm out}<0.50D$ because $g<1$. For a 1080 pixel short side, unit spread, no burst and $x_i=1$, the base is at 129.6 pixels and the outer tip is at 405 pixels.

## Light and colour

The scene draws four discs with opacity fading linearly from the centre to zero at the rim of each disc. Bass $b$ and treble $h$ both range from zero to one. The core radius is

$$
R=r_0(0.70+0.15b+0.12p).
$$

| Layer | Radius | Centre opacity out of 255 |
|---|---|---|
| Blue background | $0.68D$ | $50+20b$ |
| Palette halo | $1.65r$ | $48+44h$ |
| Core | $R$ | $125+55p$ |
| Pinpoint | $0.42R$ | $240$ |

The halo, core and pinpoint take their hue from the first band. The outer rays brighten at the base on a beat as their saturation falls from 100 to 45. Tip saturation is $200+55h$ and tip brightness is $185+70g(x_i)$.

## Try it yourself

- Hold the scale steady and trigger a manual burst. Watch the bases move together while the ray lengths still follow the spectrum.
- Switch from Spectrum to Ice. The glow follows the first band and stays cyan through the beat changes.
- Change the half-width factor from 0.42 to 0.50 in a local copy. The gaps close as neighbouring bases meet.
