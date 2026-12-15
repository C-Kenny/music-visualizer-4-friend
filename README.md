# Music Visualizer for a Friend

[![Smoke Test](https://github.com/C-Kenny/music-visualizer-4-friend/actions/workflows/smoke-test.yml/badge.svg?branch=master)](https://github.com/C-Kenny/music-visualizer-4-friend/actions/workflows/smoke-test.yml)
[![Latest tag](https://img.shields.io/github/v/tag/C-Kenny/music-visualizer-4-friend?label=release&sort=semver)](https://github.com/C-Kenny/music-visualizer-4-friend/tags)

Put on a song, pick up a controller, and play with the music. Dozens of
scenes react to the beat, the bass and the voices, and every scene does
something different with the sticks.

A friend of mine passed away. We used to play a lot of Halo together. This
visualizer is dedicated to him, using his Halo 3 emblem as inspiration.

![Halo 3 Emblem](media/h3_emblem.jpg)

## New in 3.1

| | |
|---|---|
| ![Astra](media/previews/astra.webp)<br>**Astra** - the original heart, in faceted glass | ![Meridian](media/previews/meridian.webp)<br>**Meridian** - an hourglass that flips on the drop |
| ![Mirror Tide](media/previews/mirror_tide.webp)<br>**Mirror Tide** - the reef crew, above water | ![Glass Choir](media/previews/glass_choir.webp)<br>**Glass Choir** - three ribbons weaving to the beat |

## More scenes

| | | |
|---|---|---|
| ![Worm Colony](media/previews/scene_19_worm.gif)<br>Worm Colony | ![Sacred Geometry](media/previews/scene_32_sacred_geometry.gif)<br>Sacred Geometry | ![Torus Knot](media/previews/scene_34_torus_knot.gif)<br>Torus Knot |
| ![Merkaba](media/previews/scene_42_merkaba.gif)<br>Merkaba | ![Pentagonal Vortex](media/previews/scene_43_pentagonal_vortex.gif)<br>Pentagonal Vortex | ![Recursive Mandala](media/previews/scene_23_recursive_mandala.gif)<br>Recursive Mandala |

[All scenes](documentation/scene_list.md)

## Install

Download the latest build from [Releases](https://github.com/C-Kenny/music-visualizer-4-friend/releases).

- **Linux:** `sudo dpkg -i music-visualizer_*.deb`, then run `music-visualizer`.
- **Windows:** unzip `MusicVisualizer-windows*.zip` and run the app inside.

A file picker opens: choose a song and you're in. To react to Spotify,
YouTube or a DJ mixer instead, press **`'`** and pick an audio source.

## Controls

![Controller basics](media/readme/controller-basics.svg)

| Keyboard | Controller | |
|----------|------------|---|
| `<` `>` | LB  RB | change scene |
| `Tab` | | pick a scene |
| `i` | | this scene's controls |
| `s` | Start / Back | play / stop the song |
| `n`  `o` | | next song, open a song |
| `F11` | click both sticks | fullscreen |
| `F9` | L3 | change scenes by itself |
| `Esc` | Back + Start | fade to black |
| `?` | | every key |

Everything else: [all controls](documentation/controls.md). No controller?
Open the address in the bottom-left corner on your phone.

## Guides

- [At home](documentation/guide_casual.md) - put on music and enjoy it
- [Performing live](documentation/guide_vj.md) - live input, setlists, what to do if something breaks
- [Running a venue](documentation/guide_venue_admin.md) - network, streaming to screens, phone control
- [Development](documentation/development.md) - run from source, project layout, tests, adding a scene
- [Changelog](CHANGELOG.md)

## Credits

- [Luis Gonzalez](https://luis.net/) - Processing tunnels + plasma backgrounds
- ttaM - incredible help on Bezier curves (fins)

Built with [Processing](https://processing.org/), [Minim](https://code.compartmental.net/tools/minim/)
and [Game Control Plus](http://lagers.org.uk/gamecontrol/).
