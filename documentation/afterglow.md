# Afterglow

Choose **Afterglow** in the scene picker. The planet's rings carry 3,456
orbiting grains. The nearest ridge follows the 48 spectrum bands first.
Each range behind it picks up a slower copy of that motion. Snares launch
meteor showers and major drops send a wave through the sky. The first
pair of moons arrives after 94 seconds. The next transit starts 173
seconds after the last, including a transit you cue yourself.

## Play the sky

Hold the left stick down (L3) before tapping a face button for the second
set of actions. Release L3 afterwards. A solo L3 still controls automatic
scene switching. Keyboard shortcuts are case-sensitive.

| Action | Controller | Keyboard |
| --- | --- | --- |
| Send a gravity wave | A | a |
| Reverse drift | B | B |
| Turn the rings edge-on | X | D |
| Cool the palette | Y | F |
| Meteor shower | L3 + A | ! |
| Twin moon transit | L3 + B | @ |
| Toggle gentle side drift | L3 + X | # |
| Reset controls and sky cues | L3 + Y | x |
| Ring tilt and eclipse height | Left stick | j/k and y/u |
| Terrain relief and speed | Right stick | d/f and e/r |
| Zoom out / in | LT / RT | J/K |
| Hue and glow | D-pad horizontal and vertical | Y/U and E/R |

For a build-up, cue the moons a few bars early, then turn the rings
edge-on. Open them again on the downbeat and tap A. The orbital drift follow the speed control. Meteor trails and the gravity
wave finish in real time even with drift stopped.

## Hands-off performance

The horizon stays level. Lens zoom is manual. The 48 bands drive pairs
of rays along the eclipse. Kick accents ripple across the rings, and
snares light up the spires and ice. The frozen shore scatters the light
instead of mirroring the mountain outlines.

After five seconds without input, the music gradually brings out the
spectrum and adds a slow change in ring angle, colour and spire height.
The scene leaves the sliders where you put them. Moving a stick or using
the keyboard or phone fades the extra movement. Toggle the shared pilot
with `:` to disable it. Rehearsal and explicit side drift also suspend it.

## Optional visual reference

Press uppercase `W` (Shift+W) to toggle five pale dots along each side.
Use **Fixed edge dots** in Tweaks to adjust opacity. The dots are drawn
in screen coordinates after the scene shader. They stay in place through
the eye, lens changes and world transitions. Global post-processing is
applied later, so disable any screen distortion effects when testing.
The dots default to off and clear on reset or exit. They are a visual
reference, with no guarantee of preventing dizziness.

## The eye

Hold both triggers above 70% for three quarters of a second or press
`$` once. The sky fades to the eye at a fixed scale and returns to the
same world. Release the triggers after the cue starts. Steer the pupil
with either stick. Use lowercase `x` to reset.

The eye lasts about 40 beats, bounded to 16-26 seconds, or 20 seconds
without tempo detection. Automatic eye cues are off by default. Press
`(` to opt in for this visit. With idle performance active, a major drop
or a strong kick after a bass lull can then reveal the eye. The first
45 seconds are excluded and each reveal starts a 135-second cooldown.
There is no camera dive or spinning tunnel.

| Action | Pad | Keyboard |
| --- | --- | --- |
| Reveal the eye | Hold LT + RT | `$` |
| Fade to the next world | Double-tap Y | `%` |
| Awaken the monuments | Double-tap X | `^` |
| Charge the gravity wave | Hold A and release | `a` fires a quick wave |
| Call a shark | Wait at the lake | `&` |
| Toggle automatic eye cues | | `(` |

The worlds cycle through Afterglow, Cryosphere, Inferno, Abyss, Eden,
the Void and Genesis. They share the same eclipse and terrain. Watch how
the shoreline, atmosphere and mountains change. Zoom out to see more of
the lake. A single X or Y still changes the rings or palette, so two
quick presses return that setting to its starting value.

<details>
<summary>Hidden visitors and shortcuts</summary>

The first shark starts its swim seven seconds into a visit. Look for
the wake near the middle of the lake about eight seconds later. Quiet
music reveals the submerged outlines near the banks. Some visitors
breach, some arrive from orbit, and one carries a thread from Claude Loom.
Press `)` to call the shuttle, or triple-tap A within 0.42 seconds per
tap to call the Leviathan (`*` does the same). A tiny traveller crosses
the hundredth visit in a single session. The encounter clock pauses
during the reveal and restarts shortly after emerging.

</details>

## Rehearsal mode

Press `;` to start a five-second cycle. The badge names the current
visitor. Press `.` or `,` to select the next or previous visitor and keep
repeating it. Press `;` again to stop. The scene gives the keys back when
rehearsal stops. Press lowercase `x` to restore all defaults.

For live configuration, select Afterglow, open **Tweaks** on the phone
remote and scroll below Zoom. These settings belong to this visit only.
They cannot be changed by autopilot. You do not need to edit a file or
enable a global debug build.

| Slider | Behaviour |
| --- | --- |
| Rehearsal interval | 0 is normal playback. 1-30 seconds starts or repeats a pass. Short intervals show the middle of the pass immediately. |
| Visitor | 0 cycles through all nine. 1-9 repeats the selected visitor. Values round to the nearest whole number. |
| Eye duration | 6-26 seconds, default 12. Press `$` or hold both triggers while rehearsing. |

Visitor numbers are 1 shark, 2 manta, 3 saucer, 4 boat, 5 whale,
6 Leviathan, 7 astronaut, 8 shuttle and 9 tentacles. For a fin and wake
check, set Visitor to 1 and the interval to 4. Zoom out if the lake is
below the frame. Set Visitor back to 0 to cycle again.

Automatic eye cues wait while rehearsal is enabled. Manual reveals suspend
the visitor cycle. Duration changes apply to the next reveal.
Turning the interval off keeps your slider choices for another rehearsal
during this visit. Leaving Afterglow clears them.
