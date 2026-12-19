# Media keys and Bluetooth remotes

Play/Pause, Next and Previous on a keyboard, headset or Bluetooth remote
control the song (FILE mode). The desktop's media widget (KDE tray, GNOME
top bar) shows "Music Visualizer" with the song title and works too.

| Platform | How | Status |
|---|---|---|
| Linux | MPRIS player on the D-Bus session bus (`src/core/MediaKeysLinux.pde`, bundled `dbus-java` library) | Shipped 3.11.0 |
| Windows | System Media Transport Controls, behind `MediaKeysBackend` | Not yet |
| macOS | Now Playing | Not yet |

## How it works

- Desktops send media keys to MPRIS players. Bluetooth remotes reach the
  same place: bluez's `mpris-proxy` turns their buttons (AVRCP) into MPRIS
  calls. Speakers connected over Bluetooth pass their own remote's buttons
  back the same way.
- `src/core/MediaKeys.pde` is platform neutral: commands from the
  operating system are queued and run on the drawing thread, like a key
  press. Play state and the title go to the desktop from one background
  thread, so a slow D-Bus never stalls a frame.
- Live mode (DEVICE input): the visualizer is not listed as a player, so the
  keys stay with the app making the music (Spotify, a browser). `NowPlaying`
  skips the visualizer's own bus name.
- Previous restarts the song after 3 s, like most players.
- `MV_NO_MEDIA_KEYS=1` turns it off. Smoke tests skip it.

## Running from source

`dbus-java` is a bundled Processing library (`Music_Visualizer_CK/libraries/dbusjava.zip`).
Once per machine, after pulling 3.11.0:

```bash
bash scripts/build/ci-install-libs.sh
```

Docker needs `scripts/docker.sh build` once. Without it the sketch does not compile.

## Testing

```bash
# Is it listed?
busctl --user list | grep musicvisualizer
# Press a key from the shell
gdbus call --session -d org.mpris.MediaPlayer2.musicvisualizer \
  -o /org/mpris/MediaPlayer2 -m org.mpris.MediaPlayer2.Player.PlayPause
```

The log prints `[MediaKeys] PlayPause` (etc.) for every command received.

Keyboards differ: some have a single roller or button that sends only Mute
on press and volume on scroll (multi-press media modes often live in the
maker's own Windows/Mac software), so they cannot skip songs on Linux. Check
what a keyboard can send in `/sys/class/input/eventN/device/capabilities/key`.
