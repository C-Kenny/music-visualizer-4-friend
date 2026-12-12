---
title: From Sound to Numbers
scene: AudioAnalyser
source: Music_Visualizer_CK/src/core/Audio.pde; Music_Visualizer_CK/src/core/AudioAnalyser.pde
summary: How a song becomes the four numbers every scene reacts to: bass, mid, high and beat.
---

## The idea

Every scene in the visualizer reacts to the music through the same handful of numbers, recomputed once per frame:

- **bass**, **mid**, **high**: three loudness values between 0 and 1
- **beat**: true on the frame a beat arrives
- **master**: the overall loudness

Nothing else about the song reaches a scene. This page follows those numbers from raw sound to the finished values, so every later page can simply say "bass pushes the knot outward" and mean something precise.

## Step 1: a short window of the waveform

Digital audio is a long list of numbers, one per sample. The visualizer takes the newest $N = 1024$ samples at a sample rate of $f_s = 44100$ Hz. That is one short window of the song:

$$
T_{\text{window}} = \frac{N}{f_s} = \frac{1024}{44100} \approx 23.2 \text{ ms}
$$

## Step 2: the Fourier transform

The discrete Fourier transform (DFT) answers "how much of each pure tone is in this window?". For sample $x_n$ it gives, for each frequency bin $k$:

$$
X_k = \sum_{n=0}^{N-1} x_n \, e^{-2\pi i \, k n / N}, \qquad
|X_k| = \sqrt{\operatorname{Re}(X_k)^2 + \operatorname{Im}(X_k)^2}
$$

Bin $k$ sits at frequency $k f_s / N$, so the bins are spaced

$$
\Delta f = \frac{f_s}{N} = \frac{44100}{1024} \approx 43.07 \text{ Hz}
$$

apart. Minim's FFT class (a fast way to compute the DFT) does this each frame. The project does not apply a window function, so a pure tone leaks a little into every bin. A 1000 Hz test tone, for example, still adds a small amount to the lowest bands.

> A short window is a trade-off. A longer window separates close pitches more sharply but reacts more slowly. At 23 ms the visualizer reacts quickly but cannot tell low notes apart.

## Step 3: log-spaced bands

We hear pitch on a logarithmic scale: going from 50 Hz to 100 Hz sounds like the same step as 1000 Hz to 2000 Hz. So the bins are grouped into bands whose width doubles each octave. The code calls `fft.logAverages(22, 4)`: octaves down to a 22 Hz minimum width, each octave split into 4 equal bands.

With $f_{\max} = f_s / 2 = 22050$ Hz, octave $o = 0, 1, \dots, 9$ covers

$$
\left[\; \frac{f_{\max}}{2^{\,10-o}},\; \frac{f_{\max}}{2^{\,9-o}} \;\right]
$$

(octave 0 starts at 0 Hz), which gives 10 octaves $\times$ 4 = **40 bands** for 44.1 kHz audio. Songs with another sample rate shift the band edges a little. Each band value $A_b$ is the average of the bin magnitudes inside it.

> **Check it yourself.** Feeding Minim a pure 50 Hz tone lights bands 1 to 5 strongly. A 100 Hz tone peaks in bands 6 and 7 instead. Bands 2, 3 and 4 always read the same as each other, as do 6 and 7, because those bands are narrower than the 43 Hz bin spacing and so share a single bin.

## Step 4: normalising by recent loudness

A quiet song and a loud song should look equally lively. So each band is divided by its own recent peak $M_b$:

$$
M_b \leftarrow \max\!\left(\lambda M_b,\; A_b\right), \qquad
\hat{A}_b = \min\!\left(1,\; \frac{A_b}{M_b}\right)
$$

The peak $M_b$ jumps up instantly to any louder value and otherwise fades by a factor $\lambda$ each frame: $\lambda = 0.997$ for files and $\lambda = 0.99$ for live input. After $n$ frames a fading peak has fallen to $\lambda^n$ of its value, so its half-life is

$$
n_{1/2} = \frac{\ln 0.5}{\ln \lambda} \approx 231 \text{ frames} \approx 3.85 \text{ s at 60 fps} \quad (\lambda = 0.997)
$$

and about 69 frames, or 1.15 s, for live input.

## Step 5: bass, mid and high

`AudioAnalyser` averages groups of normalised bands:

$$
\text{bass} = \frac{1}{6}\sum_{b=0}^{5} \hat{A}_b, \qquad
\text{mid} = \frac{1}{10}\sum_{b=6}^{15} \hat{A}_b, \qquad
\text{high} = \frac{1}{24}\sum_{b=16}^{39} \hat{A}_b
$$

The frequency ranges these groups really cover, computed from the band formula above:

| Value | Bands | Frequency range |
|-------|-------|-----------------|
| bass  | 0 to 5   | 0 Hz to about 65 Hz |
| mid   | 6 to 15  | about 65 Hz to 345 Hz |
| high  | 16 to 39 | about 345 Hz to 22 kHz |

> **Worth knowing.** The names are looser than the ranges. "Bass" is the deep sub-bass only. A kick drum's main thump sits somewhere between 50 and 100 Hz, so it straddles the bass and mid groups (a 50 Hz tone lands in bass, a 100 Hz tone in mid). And "high" begins around the low end of the human voice. This is why the scenes react the way they do, and it is the first place to look when retuning how scenes respond to a particular kind of music.

## Step 6: master level and beat

**Master** is the average loudness of the two stereo channels, using the root-mean-square (RMS) of the window:

$$
\text{master} = \frac{\text{RMS}_L + \text{RMS}_R}{2}, \qquad
\text{RMS} = \sqrt{\frac{1}{N}\sum_{n=0}^{N-1} x_n^{\,2}}
$$

**Beat** comes from Minim's beat detector in its default sound-energy mode. In outline, it compares the energy of the newest window with the average energy of the recent past, and reports a beat when the new window is clearly louder than that average. When the tempo lock feature is on, a steady metronome grid decides the beat instead.

## Step 7: smoothing inside scenes

Raw values jump from frame to frame, and a visual that follows them exactly flickers. Scenes ease toward the target instead, with an exponential moving average (the `lerp` call in the code):

$$
y_{t+1} = y_t + \alpha \, (x_t - y_t)
$$

where $x_t$ is the new raw value and $\alpha$ between 0 and 1 sets how fast $y$ follows. After a sudden change, $y$ closes the gap by a factor $(1 - \alpha)$ every frame, so its time constant is

$$
\tau = \frac{-1}{\ln(1 - \alpha)} \text{ frames}
$$

| $\alpha$ | $\tau$ in frames | at 60 fps |
|----------|------------------|-----------|
| 0.25 | 3.5  | 58 ms  |
| 0.10 | 9.5  | 158 ms |
| 0.08 | 12.0 | 200 ms |
| 0.06 | 16.2 | 269 ms |

Small $\alpha$ means a calm, slow-moving picture; large $\alpha$ means a twitchy one. The Torus Knot page shows how choosing these numbers changed a scene from jumpy to calm.

## Try it yourself

1. Press the backtick key in the visualizer to show a scene's code overlay and watch which of bass, mid or high drives each part.
2. In `AudioAnalyser.pde`, change the band ranges in the three `if` lines so "bass" covers bands 0 to 8, and see which scenes become more lively on a typical kick drum.
