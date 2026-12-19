# Controls

Every control in one place. For the few you need to get started, see the
[README](../README.md#controls).

Two things are worth knowing first:

- **Each scene has its own controls.** Sticks, triggers and face buttons do
  something different in every scene. Press **`i`** in the app to see what
  they do in the scene you are on.
- **`?` shows this whole keyboard list in the app**, generated from the same
  source as the tables below, so they always match.

![Controller basics](../media/readme/controller-basics.svg)

## Xbox controller

Works with Xbox 360 and Xbox One pads, plugged in or over Bluetooth. A pad
plugged in mid-session is picked up on its own.

| Button | Action |
|--------|--------|
| **LB** / **RB** | previous / next scene |
| **Start** / **Back** | play / stop the song |
| **Back + Start** | fade to black (kill switch) |
| **Click both sticks** (L3 + R3) | fullscreen |
| **L3** | auto-switcher on / off |
| **R3** | cycle auto-switcher mode |
| **LB + Y** / **LB + X** | cycle / clear post effects |
| **D-pad** up / left / right | tunnel / plasma / polar-plasma background |
| **D-pad** down | clear backgrounds |
| Sticks, triggers, A B X Y | per scene: press `i` to see them |

Some scenes use the D-pad themselves; there it does not change the background.

## Phone (WiFi)

The app starts a small web server. The bottom-left badge shows an address
like `http://<lan-ip>:8080`; open it on a phone on the same network for a
touch controller. PIN, lockdown and kick controls are in the admin page: see
the [venue admin guide](guide_venue_admin.md#phone-control---pin-queue-and-admin).

## Bluetooth remote and media keys

Play / pause, next and previous on a keyboard, headset or Bluetooth remote
control the song, as does the desktop's media widget (KDE tray, GNOME top
bar). Bluetooth speakers connected to the computer pass their remote's
buttons through. Previous restarts the song if it has played for more than
3 seconds. Linux only for now; live input leaves the keys to the music app.
Details: [media keys and Bluetooth](media_keys.md).

## Keyboard

Generated from `HelpOverlay.pde` by `scripts/gen_controls_doc.py`: change
hotkeys there and rerun the script, don't edit the tables by hand.

<!-- BEGIN GENERATED KEYBOARD CONTROLS (scripts/gen_controls_doc.py) -->

**Stage**

| Key | Action |
|-----|--------|
| `Ctrl+Enter` | showtime - fullscreen + strobe safety on |
| `F11` / `Alt+Enter` | toggle fullscreen (Alt+Enter if the desktop eats F11) |
| `Ctrl+1..9` | move window to display N |
| `Esc` | emergency fade-to-black (kill switch) |
| `F12` | toggle strobe safety cap |
| `F3` | text overlay  (Shift+F3 cycles layout) |
| `F4` | MIDI bridge - scan + open inputs |
| `F5` | start / stop mp4 recording |
| `F6` / `F7` | toggle LAN stream (F7 fallback if WM eats F6) |
| `F9` | auto-switcher  (Shift+F9 cycles mode) |
| `:` | knob autopilot - drifts scene params when idle |

**Tempo + Setlist**

| Key | Action |
|-----|--------|
| `\` | tap tempo  (4 taps to lock) |
| `\|` | clear tempo lock |
| `]` | setlist: next entry |
| `[` | setlist: previous entry |
| `}` | setlist: toggle auto-advance |
| `{` | setlist: reload setlist.txt |

**Scenes**

| Key | Action |
|-----|--------|
| `1..0` | jump to SCENE_ORDER[0..9] |
| `<` / `>` | prev / next scene |
| `Tab` | scene switcher overlay |
| `w` / `v` | hotkey-only scenes (Math Wave / Explainer) |
| `/` | beat debug scene: beats and instrument lanes |
| `~` | instrument lab: test sounds and lane shapes |

**Song + Audio**

| Key | Action |
|-----|--------|
| `'` | audio source switcher |
| `s` | pause / resume song |
| `n` / `N` | next / shuffle song |
| `o` / `O` | open file picker / pick folder to shuffle |
| `↑ ↓` | master volume ±5% |
| `← →` | skip ±10s |
| `+` / `-` | nudge live-input gain (DEVICE mode only) |

**Visuals**

| Key | Action |
|-----|--------|
| `g` / `G` | cycle / clear post-FX |
| `t` / `p` / `P` | toggle tunnel / plasma / polar-plasma background |
| `h` / `H` | hand-drawn renderer cycle |
| `z` | toggle drop flash (fires on predicted song drops) |

**Info**

| Key | Action |
|-----|--------|
| `?` | toggle this help |
| `m` | metadata HUD |
| `V` | volume HUD |
| `` ` `` | code overlay (when scene exposes it) |

**System**

| Key | Action |
|-----|--------|
| `c` | calibrate controller stick centre |
| `l` / `L` | toggle verbose console logging |
| `q` | quit |

**Scene-Local**

| Key | Action |
|-----|--------|
| `Y` | live Java console: force reload (scene 50) |
| `R` | table tennis: reset scoreboard + serve order |

<!-- END GENERATED KEYBOARD CONTROLS -->
