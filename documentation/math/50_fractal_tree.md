---
title: Fractal Tree
scene: FractalScene
source: Music_Visualizer_CK/src/scenes/FractalScene.pde
summary: A branch that splits into two smaller copies of itself, repeated six times and spun into a snowflake, with a zoom that tries to go on forever.
---

## One rule, repeated

A **fractal** is a shape built by repeating one simple rule at smaller and smaller sizes. This scene uses the simplest rule for a tree:

1. Draw a line of length $\ell$.
2. At its tip, draw two smaller trees, each a copy of the whole rule: one turned left by an angle $\theta$, one turned right by $\theta$, each with length $s \ell$.
3. Stop when the depth counter reaches zero.

The shrink factor is $s = 0.65$ by default, the depth is $D = 6$, and the angle is $\theta = \pi/4 = 45^\circ$. The code is a function that calls itself twice:

```java
void drawBranch(PGraphics pg, float len, float angle, int depthLeft) {
  if (depthLeft <= 0) return;
  pg.line(0, 0, 0, -len);              // the branch
  pg.translate(0, -len);               // move to its tip
  float newLen = len * shrinkFactor;
  // right child: rotate(angle), then drawBranch(newLen, ..., depthLeft - 1)
  // left child:  rotate(-angle), then drawBranch(newLen, ..., depthLeft - 1)
}
```

## Counting branches

Each level doubles the number of branches: 1, 2, 4, 8, and so on. After $D$ levels one tree has

$$
\sum_{k=0}^{D-1} 2^k = 2^D - 1 = 63 \text{ branches} \qquad (D = 6)
$$

and the branches at level $k$ each have length $s^k \ell$. Adding up all the line length in one tree:

$$
L_{\text{total}} = \ell \sum_{k=0}^{D-1} (2s)^k = \ell \, \frac{(2s)^D - 1}{2s - 1} \approx 12.76\,\ell \qquad (s = 0.65,\; D = 6)
$$

Since $2s = 1.3$ is bigger than 1, adding more levels keeps adding more length without bound: the ideal infinitely deep tree has infinite total length, yet it still fits in a finite space. The farthest a branch tip can possibly reach is if every branch points straight ahead, a geometric series:

$$
\text{reach} \le \ell\,(1 + s + s^2 + \cdots) = \frac{\ell}{1 - s} \approx 2.86\,\ell
$$

## Dimension: between a line and a plane

A line has dimension 1 and a filled plane has dimension 2. Fractals can sit in between. If a shape is made of $m$ copies of itself, each shrunk by a factor $s$, its **similarity dimension** $d$ satisfies

$$
m \, s^{d} = 1 \quad\Longrightarrow\quad d = \frac{\ln m}{\ln (1/s)}
$$

For the tree $m = 2$ and $s = 0.65$:

$$
d = \frac{\ln 2}{\ln (1/0.65)} = \frac{0.693}{0.431} \approx 1.61
$$

A value of 1.61 says the ideal tree is more than a line (it keeps branching) and less than a plane (it never fills an area). Strictly this number is the true dimension only when the copies do not overlap; at some angles the branches of this tree do cross, and then it is an upper bound.

## Spinning it into a snowflake

The scene draws $n$ copies of the tree, each turned by a multiple of $2\pi/n$ around the centre. The default is $n = 6$, and the A button cycles through 3 to 10:

$$
\text{arm } i \text{ is rotated by } \frac{2\pi i}{n}, \qquad i = 0, 1, \dots, n-1
$$

Each tree is its own mirror image (a left branch for every right branch), so the whole picture has the symmetry of a snowflake: $n$ rotations and $n$ mirror lines, which mathematicians call the dihedral group $D_n$. The default draws $6 \times 63 = 378$ lines each frame, a tiny amount of work for the graphics card.

## How the music moves it

| Music | Effect | Formula |
|-------|--------|---------|
| bass | the trunk pumps | $\ell = 0.15\,H + 0.05\,H\,\text{bass}$ |
| mid | the branches breathe open and shut | $\theta = \theta_0 + \tfrac{\pi}{8}\,\text{mid}$ |
| high | spin gets a little faster, tips flare | see below |
| drop | spin direction reverses | via `rotDir` |

Here $H$ is the picture height, so the tree scales with the screen, and $\theta_0$ is the angle set with the left stick, between $\pi/12$ and $\pi/2$. The spin angle grows each frame by

$$
\Delta\phi = r\,\big(\omega + 0.01\,\text{high}\cdot\operatorname{sign}(\omega)\big)
$$

where $\omega$ is the right-stick spin speed and $r = \pm 1$ is the global rotation direction, which flips on a predicted drop (the audio page and the drop predictor describe how).

Colour goes with depth. A branch at level $k$ has

$$
\text{hue} = h_0 + 20\,k + 40\,\text{high}, \qquad
\text{saturation} = 200 - 15\,k, \qquad
\text{brightness} = 255 - 10\,k + 50\,\text{mid}
$$

and a line thickness that runs from 5 pixels for the trunk down to 0.5 for the twigs, shrinking in proportion to the levels left:

$$
\text{weight} = 0.5 + 4.5\,\frac{\text{levels left}}{D}
$$

The branches are drawn with additive blending, so places where branches cross glow brighter.

## The zoom trick

Fractals invite endless zoom: look closer and you find the same shape again. The scene tries to fake this. Let $z$ be the zoom, a number that goes up as you push the right stick. The picture is scaled by

$$
\text{scale} = \left(\frac{1}{s}\right)^{\,z \bmod 1} = 0.65^{\,-(z \bmod 1)}
$$

so as $z$ grows from 0 to 1 the picture grows smoothly from 1 times to $1/0.65 \approx 1.54$ times, and then $z \bmod 1$ wraps back to 0 and the scale resets to 1. The scale is an exponential of $z$, not a straight multiple, because zooming should feel constant: each equal turn of the stick multiplies the size by the same factor, which is how the eye judges speed.

Why $1/s$? A tree has a special property: each child is a copy of the whole tree scaled by $s$. If you enlarge the tree by exactly $1/s$, each child becomes the same size as the original tree. That is the idea behind a seamless endless zoom.

The deepest branches have been made nearly transparent so that new fine detail does not pop in. The alpha of a branch rises with the number of levels left, from 0 (plus a bass-driven boost of up to 50 out of 255) on the last level to full at three levels left.

> **Worth knowing: the zoom does not loop perfectly.** The scene scales the picture about its centre, where the trunks start, and a trunk does not have a bigger copy of itself to take over. Just before the wrap the first fork sits at $1/s \approx 1.54$ times its start distance from the centre, and just after it sits at 1 times. A check of the geometry at the default settings ($s = 0.65$, $\theta = 45^\circ$, $D = 6$) shows that none of the branch tips before the wrap lands on a tip after it, so holding the stick to keep zooming shows a visible step at each wrap. A seamless version would zoom toward one branch tip (so the whole tree maps onto one of its own children) and not toward the root.

## Try it yourself

1. Push the left stick sideways to change the angle $\theta_0$. At what angle do the branches start to overlap, and what happens to the true dimension of the shape?
2. Press A to try $n = 3, 4, 5, \dots, 10$. For which $n$ do the arms start to touch neighbours?
3. Change `shrinkFactor` from `0.65` to `0.5` in `FractalScene.pde`. The formula says the dimension drops to $\ln 2 / \ln 2 = 1$. Does the tree still look like it fills space the same way?
4. Hold the right stick up and watch for the step at each wrap of the zoom.
