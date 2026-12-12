---
title: Strange Attractors
scene: StrangeAttractorScene
source: Music_Visualizer_CK/src/scenes/StrangeAttractorScene.pde
summary: Twenty-five thousand particles flowing through the vector field of a chaotic system, from Lorenz's butterfly to five other classics, blended into each other on the beat.
---

## Motion from a rule

Pick a point in three-dimensional space, $\mathbf{p} = (x, y, z)$. A **dynamical system** is a rule that says which way, and how fast, that point is moving, depending only on where it is:

$$
\dot{\mathbf{p}} = \mathbf{f}(\mathbf{p}), \qquad
\dot{\mathbf{p}} = \left(\frac{dx}{dt},\; \frac{dy}{dt},\; \frac{dz}{dt}\right)
$$

Think of $\mathbf{f}$ as a wind that blows at every point of space. A particle dropped anywhere simply goes where the wind takes it. For some rules, $\mathbf{f}$ makes particles settle onto a strange, never-repeating shape called a **strange attractor**. The scene releases 25,000 particles into one such wind and draws where they go.

## Stepping through time

Computers move in small jumps. The scene uses the simplest method, **forward Euler**: take the wind at the current position, and move that way for a small time step $\Delta t$:

$$
\mathbf{p}_{n+1} = \mathbf{p}_n + \Delta t \; \mathbf{f}(\mathbf{p}_n)
$$

Euler's method has an error that shrinks in proportion to $\Delta t$. More accurate methods exist (the popular fourth-order Runge-Kutta has error shrinking like $\Delta t^4$), but with 25,000 particles to move every frame, a cheap step with a small $\Delta t$ is enough for pictures. Each of the six systems has its own time step, from $0.0025$ (Chen) to $0.022$ (Rossler), picked so each one moves at a pleasant speed. The step is also scaled by the speed knob $k$ and by the bass:

$$
\Delta t_{\text{eff}} = \Delta t_{\text{system}} \cdot k \cdot (1 + 0.4\,\text{bass})
$$

## The Lorenz system

The first and most famous. Edward Lorenz found it in 1963 while modelling the air rising and falling in the atmosphere:

$$
\begin{aligned}
\dot{x} &= \sigma\,(y - x) \\
\dot{y} &= x\,(\rho - z) - y \\
\dot{z} &= x y - \beta z
\end{aligned}
$$

The classic constants are $\sigma = 10$, $\rho = 28$, $\beta = 8/3$. A few facts that explain the picture:

- **Two centres.** The wind has two still points besides the origin, at $x = y = \pm\sqrt{\beta(\rho - 1)} \approx \pm 8.49$ and $z = \rho - 1 = 27$. Particles circle around these two points like the two wings of a butterfly, and occasionally cross from one wing to the other.
- **Chaos takes over at $\rho \approx 24.74$.** Below that value the two still points hold on to nearby particles, which settle onto one of them. Around $\rho \approx 24.74$ the still points turn unstable, and above it particles wander the butterfly forever. The scene's default $\rho = 28$ is safely chaotic.
- **Sensitive dependence.** Two particles that start almost on top of each other drift apart exponentially, like $e^{\lambda t}$ with $\lambda \approx 0.906$ for the classic constants. Their distance doubles roughly every $\ln 2 / 0.906 \approx 0.77$ time units. This is why the cloud fans out from a tiny seed into the full shape.
- **Zero volume.** The wind squeezes space: a small blob of volume $V$ shrinks like $V\,e^{-(\sigma + 1 + \beta)t} = V\,e^{-13.67\,t}$. The attractor therefore fills no volume at all; it is a thin, folded sheet of fractal dimension about $2.06$.

## The other five

The scene holds six classic systems. Each is a different "wind" $\mathbf{f}$:

| System | Equations | Look |
|--------|-----------|------|
| Lorenz | as above | butterfly |
| Aizawa | $\dot{x} = (z - b)x - d y$, $\dot{y} = d x + (z - b) y$, $\dot{z} = c + a z - \tfrac{z^3}{3} - (x^2 + y^2)(1 + e z) + f z x^3$ | a sphere with a tube through it |
| Thomas | $\dot{x} = \sin y - b x$, and cyclically $\dot{y} = \sin z - b y$, $\dot{z} = \sin x - b z$ | looping lattice |
| Halvorsen | $\dot{x} = -a x - 4y - 4z - y^2$, and cyclically for $y$, $z$ | spiral braid |
| Rossler | $\dot{x} = -y - z$, $\dot{y} = x + a y$, $\dot{z} = b + z(x - c)$ | folded ribbon |
| Chen | $\dot{x} = a(y - x)$, $\dot{y} = (c - a)x - xz + c y$, $\dot{z} = xy - b z$ | two wings, tighter than Lorenz |

"Cyclically" means the same rule applied to the axes in turn, so $x \to y \to z \to x$. Thomas and Halvorsen are unchanged if you rotate the axes this way, which gives them their three-fold symmetry.

## How the music bends the wind

The constants in each system are not fixed. Every frame, the smoothed bass, mid and high values (each eased with $\alpha = 0.10$, a time constant of about 160 ms) nudge a chosen constant, so the shape breathes:

| System | Constant | Value used |
|--------|----------|------------|
| Lorenz | $\sigma$ | $10 + 6\,\text{bass}$ |
| | $\rho$ | $28 + 18\,\text{mid} + 10\,\text{bias}$ |
| | $\beta$ | $8/3 + 0.6\,\text{high}$ |
| Aizawa | $a,\; c,\; d$ | $0.95 + 0.3\,\text{bass}$, $\;0.60 + 0.2\,\text{mid}$, $\;3.5 + 0.6\,\text{high}$ |
| Rossler | $a,\; c$ | $0.20 + 0.10\,\text{bass}$, $\;5.7 + 1.5\,\text{bias} + 1.0\,\text{mid}$ |
| Chen | $a,\; c$ | $35 + 6\,\text{bass}$, $\;28 + 6\,\text{mid}$ |

Here "bias" is the Parameter Bias knob you control by hand. Because the shape of a chaotic attractor depends delicately on its constants, a small push is enough to see the whole structure swell and shift.

## Morphing from one system to the next

On a beat (at most once every 180 frames, about 3 seconds) the scene starts to change to the next system in the list. It does not teleport the particles. It blends the two winds, so each particle feels a mixture:

$$
\Delta\mathbf{p} = (1 - w)\,\Delta\mathbf{p}_A + w\,\Delta\mathbf{p}_B, \qquad
w \leftarrow w + 0.006\,k \text{ each frame}
$$

with $w$ rising from 0 to 1, which takes about $1 / 0.006 \approx 167$ frames, or 2.8 seconds at 60 fps. At $w = 0$ the particles follow system $A$; at $w = 1$ they follow system $B$; in between they flow through a vector field that is neither. Each system lives at its own numeric scale (Lorenz coordinates span tens of units, Aizawa only one or two), so each step is computed in the system's own units and converted to screen units before blending: the position is divided by the system scale $s$ going in, and the change is multiplied by $s$ coming out.

## Safety rails

Chaotic systems can produce a brief huge velocity, so each step is clamped to at most 60 world units in any direction. Pressing X scatters the cloud: for 18 frames every particle gets an extra outward push of 40 units along the line from the origin through it:

$$
\Delta\mathbf{p} \;\leftarrow\; \Delta\mathbf{p} + 40 \cdot \frac{\mathbf{p}}{\lVert \mathbf{p} \rVert}
$$

so the cloud bursts outward and then flows back into the attractor, because the wind is still blowing.

## Drawing 25,000 particles

Each particle is drawn as a short streak from its current position to its position plus its latest step, in one batched call, with additive blending so crowded regions glow. The cost is the work of moving every particle every frame, which grows in direct proportion to the particle count $N$:

$$
\text{cost per frame} \propto N
$$

The scene keeps a variable `activeN` (it defaults to all 25,000) so that a slower machine could draw fewer particles without changing any other code.

## Try it yourself

1. Press `B` (or the B button) to morph to the next system. Watch the cloud pass through shapes that belong to neither system.
2. On the Lorenz system, push the left stick fully left. That sets the bias to $-1.5$, so $\rho = 28 + 18\,\text{mid} - 15$, which is below 24.74 whenever the mids are quiet. In a quiet passage the particles should stop crossing between the wings and settle around one of the two still points.
3. Look at two particles that start next to each other, with the speed knob at its slowest. How long before they are on different wings?
