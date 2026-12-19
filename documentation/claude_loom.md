# Claude Loom

A Jacquard loom weaves the song into cloth, one thread at a time. Every
pick (one pass of the shuttle) is a row of cloth, timed to the beat, and the
finished cloth rolls away into the dark. Source:
`Music_Visualizer_CK/src/scenes/ClaudeLoomScene.pde` (the loom) and
`ClaudeLoomPictures.pde` (woven pictures).

![The emblem woven in its own style](changelog/3.7.0/loom-emblem.jpg)

## Weaving words

| Word | Meaning in the scene |
|---|---|
| Warp | the 144 long threads held tight on the loom, three per spectrum band |
| Weft | the thread the shuttle carries across |
| Pick | one pass of the weft: one row of cloth |
| Shed | the gap that opens when some warp threads lift so the shuttle can pass |
| Reed | the comb that beats each new pick into the cloth |
| Float | a thread skipping over several others: the bright streaks |
| Weave structure | the over/under rule: plain, twill, satin |
| Jacquard | every warp thread lifts on its own, so any picture can be woven |
| Damask | a picture made only by changing the weave structure: it shows in the sheen |
| Brocade | an extra weft woven in only where the picture is, floating on top |

## How the music drives it

- **Picks follow the beat**: 1, 2 or 4 picks per beat (`analyzer.beatPhase`),
  at most 6 a second. Without a tempo it weaves at 96 BPM.
- **Jacquard weave**: a loud spectrum band floats the weft over its three warp
  threads, so the cloth becomes a woven spectrogram of the song.
- **Weft colour** comes from the loudest instrument lane (kick, bass line,
  snare, hats, vocals); its brightness from the overall level.
- **Kicks** send ripples down the cloth; the warp threads vibrate with their bands.
- **The song title** is woven once per song, 20 seconds in, in block letters.

## Woven pictures

The loom reads a picture like a punched card: each crossing of warp and weft
takes the average ink of its block of the picture, 104 threads wide, woven
top row first while the music fills the rest of the cloth.

Built in (drawn in code, nothing to ship): the emblem, heart, star, sunburst,
crescent moon and diamond lattice.

**Your own pictures**: put PNG, JPG or GIF files in the `loom` folder of the
user data folder (next to `skyboxes`); in a dev run that is
`Music_Visualizer_CK/loom/`, which git ignores. They load when the scene
starts. A transparent PNG works best; a dark shape on white or a light shape
on black works too. Logos and artwork belong to their owners: keep them out
of the repo and the release.

| Style | What it does |
|---|---|
| Own style | Coloured parts are brocaded in their own colour, grey and white parts in a silver the song tints, the rest a dark woven patch. Like an embroidered badge. |
| Damask | The picture shows only in the satin's sheen; the music keeps all the colours. |
| Song-filled | The music's own weave fills the shape; quiet cloth around it. |
| Brocade | A gold thread floats over the music wherever the picture is. |
| Tonal | Darker ink shows more weft: a halftone made of weave structures. |

![The emblem in brocade](changelog/3.7.0/loom-brocade.jpg)

A title asked for while a picture is weaving waits for it to finish, so it
never cuts a picture in two.

## Controls

| Controller | Keyboard | Does |
|---|---|---|
| A | a | throw: a bright accent pick and a pluck of the warp |
| B | e / E | next / previous weave (Jacquard, plain, twill, satin, herringbone, diamond) |
| X | r / R | next / previous dye |
| Y | i | weave the song title |
| D-pad up | j / J | weave the next / previous picture |
| D-pad down | k / K | next / previous picture style |
| D-pad left / right | | dye |
| R3 | f / F | picks per beat |
| L3 | u | reset the camera |
| Left stick | | wind: billow the cloth |
| Right stick | | camera angle and height (straight up is a flat view of the cloth) |
| LT / RT | | loosen the warp / more sheen |

## Hands off

After 12 seconds without input the loom runs its own show: a new weave every
32 beats, a new dye every 64, a new camera shot every 32, and a picture every
128 beats. The first picture is always the emblem in its own style, 16 beats in.

## Performance

One texture of 576 x 1440 pixels holds the cloth as a ring buffer; a pick
rewrites one row and uploads the texture, a few times a second. The cloth
mesh is 56 x 16 quads. `scripts/docker.sh speed ClaudeLoomScene`: PASS, worst
slowdown 2.1 % against a 20 % limit.
