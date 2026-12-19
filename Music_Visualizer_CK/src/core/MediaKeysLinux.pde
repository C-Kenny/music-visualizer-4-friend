// MediaKeysLinux - the Linux backend of MediaKeys: an MPRIS media player on
// the D-Bus session bus, through the bundled dbus-java library (code/).
//
// KDE, GNOME and other desktops send media keys to MPRIS players, and show
// them in their media widget. bluez's mpris-proxy forwards Bluetooth remote
// buttons (AVRCP) to MPRIS too, so one interface covers both.
// Spec: https://specifications.freedesktop.org/mpris-spec/latest/
//
// NowPlaying (live mode) reads other apps' MPRIS players and skips this one by
// its bus name. The name is only held in FILE mode (see MediaKeys.pde).

import org.freedesktop.dbus.annotations.DBusInterfaceName;
import org.freedesktop.dbus.connections.impl.DBusConnection;
import org.freedesktop.dbus.connections.impl.DBusConnectionBuilder;
import org.freedesktop.dbus.interfaces.DBusInterface;
import org.freedesktop.dbus.types.Variant;
import org.freedesktop.dbus.DBusPath;

final String MPRIS_OBJECT_PATH = "/org/mpris/MediaPlayer2";
final String MPRIS_ROOT_INTERFACE = "org.mpris.MediaPlayer2";
final String MPRIS_PLAYER_INTERFACE = "org.mpris.MediaPlayer2.Player";
final String MPRIS_APP_NAME = "Music Visualizer";
final String MPRIS_NO_TRACK = "/org/mpris/MediaPlayer2/TrackList/NoTrack";
// MPRIS wants doubles; Processing turns a 1.0 literal into a float.
final Double PLAYBACK_RATE = Double.valueOf(1);

@DBusInterfaceName("org.mpris.MediaPlayer2")
public interface MprisRootApi extends DBusInterface {
  void Raise();
  void Quit();
}

@DBusInterfaceName("org.mpris.MediaPlayer2.Player")
public interface MprisPlayerApi extends DBusInterface {
  void PlayPause();
  void Play();
  void Pause();
  void Stop();
  void Next();
  void Previous();
  void Seek(long offsetMicroseconds);
  void SetPosition(DBusPath track, long positionMicroseconds);
  void OpenUri(String uri);
}

class MprisMediaKeys implements MediaKeysBackend {
  DBusConnection connection;
  MprisPlayerObject player;
  boolean holdingName = false;

  public boolean connect(MediaKeys keys) throws Exception {
    connection = DBusConnectionBuilder.forSessionBus().build();
    player = new MprisPlayerObject(keys);
    connection.exportObject(player);
    return true;
  }

  public void publish(boolean listed, boolean playing, String title) throws Exception {
    player.playing = playing;
    player.title = title;
    if (listed && !holdingName) {
      connection.requestBusName(MEDIA_KEYS_BUS_NAME);
      holdingName = true;
      return;  // a new player is read in full, nothing to announce
    }
    if (!listed && holdingName) {
      connection.releaseBusName(MEDIA_KEYS_BUS_NAME);
      holdingName = false;
      return;
    }
    if (!holdingName) return;
    java.util.Map<String, Variant<?>> changed = new java.util.HashMap<String, Variant<?>>();
    changed.put("PlaybackStatus", new Variant<String>(player.status()));
    changed.put("Metadata", player.metadataVariant());
    connection.sendMessage(new org.freedesktop.dbus.interfaces.Properties.PropertiesChanged(
      MPRIS_OBJECT_PATH, MPRIS_PLAYER_INTERFACE, changed, new java.util.ArrayList<String>()));
  }

  public void disconnect() {
    try { if (holdingName) connection.releaseBusName(MEDIA_KEYS_BUS_NAME); } catch (Throwable ignored) {}
    try { connection.close(); } catch (Throwable ignored) {}
  }
}

// The object desktops talk to. Its methods run on dbus-java's threads: they
// only queue commands (MediaKeys.receive) and read the two volatile fields.
class MprisPlayerObject implements MprisRootApi, MprisPlayerApi, org.freedesktop.dbus.interfaces.Properties {
  MediaKeys keys;
  volatile boolean playing = false;
  volatile String title = null;

  MprisPlayerObject(MediaKeys keys) { this.keys = keys; }

  public String getObjectPath() { return MPRIS_OBJECT_PATH; }

  public void Raise() {}
  public void Quit() {}
  public void PlayPause() { keys.receive(MEDIA_PLAY_PAUSE); }
  public void Play()      { keys.receive(MEDIA_PLAY); }
  public void Pause()     { keys.receive(MEDIA_PAUSE); }
  public void Stop()      { keys.receive(MEDIA_STOP); }
  public void Next()      { keys.receive(MEDIA_NEXT); }
  public void Previous()  { keys.receive(MEDIA_PREVIOUS); }
  public void Seek(long offsetMicroseconds) {}
  public void SetPosition(DBusPath track, long positionMicroseconds) {}
  public void OpenUri(String uri) {}

  String status() { return playing ? "Playing" : "Paused"; }

  Variant<?> metadataVariant() {
    java.util.Map<String, Variant<?>> meta = new java.util.HashMap<String, Variant<?>>();
    meta.put("mpris:trackid", new Variant<DBusPath>(new DBusPath(MPRIS_NO_TRACK)));
    if (title != null) meta.put("xesam:title", new Variant<String>(title));
    return new Variant<java.util.Map<String, Variant<?>>>(meta, "a{sv}");
  }

  java.util.Map<String, Variant<?>> properties(String iface) {
    java.util.Map<String, Variant<?>> all = new java.util.HashMap<String, Variant<?>>();
    if (MPRIS_PLAYER_INTERFACE.equals(iface)) {
      all.put("PlaybackStatus", new Variant<String>(status()));
      all.put("Metadata", metadataVariant());
      all.put("CanControl", new Variant<Boolean>(true));
      all.put("CanPlay", new Variant<Boolean>(true));
      all.put("CanPause", new Variant<Boolean>(true));
      all.put("CanGoNext", new Variant<Boolean>(true));
      all.put("CanGoPrevious", new Variant<Boolean>(true));
      all.put("CanSeek", new Variant<Boolean>(false));
      all.put("Rate", new Variant<Double>(PLAYBACK_RATE));
      all.put("MinimumRate", new Variant<Double>(PLAYBACK_RATE));
      all.put("MaximumRate", new Variant<Double>(PLAYBACK_RATE));
    } else if (MPRIS_ROOT_INTERFACE.equals(iface)) {
      all.put("Identity", new Variant<String>(MPRIS_APP_NAME));
      all.put("CanQuit", new Variant<Boolean>(false));
      all.put("CanRaise", new Variant<Boolean>(false));
      all.put("HasTrackList", new Variant<Boolean>(false));
      all.put("SupportedUriSchemes", new Variant<String[]>(new String[0]));
      all.put("SupportedMimeTypes", new Variant<String[]>(new String[0]));
    }
    return all;
  }

  // Returns the Variant itself, not its value: dbus-java cannot wrap a bare
  // map (Metadata) by itself, and passes a Variant through as it is.
  @SuppressWarnings("unchecked")
  public <A> A Get(String iface, String name) {
    return (A) properties(iface).get(name);
  }

  public <A> void Set(String iface, String name, A value) {}

  public java.util.Map<String, Variant<?>> GetAll(String iface) { return properties(iface); }
}
