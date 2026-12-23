# Native phone controller proposal (#97)

**Plan only.** Start with one operator using a phone as a wireless gamepad
on a show laptop with Wi-Fi off. The operator should be able to pair, change
scenes and play a scene without touching a keyboard or plugging in a pad.
Keep the existing [browser controller](architecture/05_phones_and_network.md)
for guests, queueing and shared play.

## Which problem needs native support?

| Goal | First approach | What to prove |
| --- | --- | --- |
| Use a phone without installing anything | Existing browser controller on the show LAN | Try the existing touch and motion controls before adding UI |
| Install an app but keep venue networking | Native client using the existing WebSocket protocol | Identify a missing phone feature that justifies maintaining another client |
| Play without a router, hotspot or IP connection | Prototype Bluetooth gamepad emulation first | Can the actual phone present a compatible pad and can the visualizer read it? |
| Work around an incompatible gamepad profile | Prototype a Bluetooth Low Energy (BLE) link with a laptop receiver | Can both ends sustain responsive input and recover from interruptions? |

The third row is the proposed first experiment. Treat Android and iOS support
as separate feasibility questions. Record phone model, OS version, laptop OS
and adapter for each result. Start with the operator's hardware. Do not promise
support based on successful Bluetooth pairing alone.

## First experiment: an ordinary gamepad from the laptop's perspective

1. Check whether the phone can act as a Bluetooth Human Interface Device
   (HID) gamepad. Use an existing test sender if available. Pair through the
   laptop's Bluetooth settings and inspect the reported buttons and axes.
2. With no other pad connected, check detection and mappings in
   [Controller.pde](../Music_Visualizer_CK/src/core/Controller.pde).
   Test pairing before startup and reconnecting during play. Record whether
   a new mapping suffices or the device is never detected.
3. If detection works, build a minimal landscape screen with a connection
   indicator, previous/next bumpers, two thumb sticks, triggers and face
   buttons. Allow simultaneous touches. Recenter each released stick and
   clear all controls on touch cancellation or app suspension.
4. Verify one scene step per bumper tap, continuous movement while holding a
   stick, and immediate release on lift. Then add the D-pad and menu controls
   using the [existing mappings](controller_mappings.md). Defer tilt until
   touch works reliably.

This path uses the physical pad route. It carries no scene labels back to
the phone and bypasses the web guest queue. Reserve it for a paired operator.
If it works, leave the sketch and scenes unchanged.

## Fallback if HID fails or the host retains stuck controls

Test the phone as a BLE peripheral and the laptop as central before building
a full app. Have the operator explicitly enable and select one paired phone.
Run discovery and reads outside the draw loop. Pass only controller input
to the sketch, with no keyboard injection or administrative commands.

- Send complete snapshots with a session identifier, increasing sequence,
  four stick axes in [-1, 1], two triggers in [0, 1] and held buttons.
  Start at 30 updates per second even when idle. Send changes immediately.
- Validate ranges and discard stale packets. Latch new presses between
  frames so a short tap survives until consumed once. A repeated held
  snapshot must never produce another press.
- In the main sketch's input pass, merge the receiver after
  `controller.read()` and before `webController.applyTo(controller)`.
  Preserve physical input and the existing web rules. Use the same
  held and rising-edge semantics as [WebController](../Music_Visualizer_CK/src/core/WebController.pde).
  Keep scene code unchanged.
- Clear only the phone's contribution, including pending taps, on disconnect
  or after 500 ms without a valid snapshot. Require neutral input on a new
  session before arming. Ignore late packets from the old session.

## Decision after rehearsal

With Wi-Fi off, compare tap-to-screen delay against a physical pad on the
same laptop and scene. Record median and worst delay over 30 taps, missed
or doubled steps, and frame stalls during a ten-minute session. Lock the
phone, force-close the app and drop Bluetooth mid-hold. Require zero stuck
controls after 500 ms, no phantom presses on reconnect and uninterrupted
keyboard and pad fallback. Repeat with the web controller enabled to check
that guest restrictions still hold.

Proceed with HID on combinations that pass. If a required combination fails,
run the same checks on the BLE prototype. If neither passes, retain the
[local network setup](venue_network_setup.md) for shows and report the
specific failing device and test before expanding scope.
