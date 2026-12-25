// The two thumb sticks for a phone: drag on the left half of the screen for the
// left stick, on the right half for the right stick. A short tap shows or hides
// the controls. Values are -1..1, like a gamepad stick, measured from where the
// finger landed.
const FULL_PUSH_PIXELS = 110;
const TAP_TRAVEL_PIXELS = 10;
const TAP_MILLISECONDS = 350;

const clamp = (value) => Math.max(-1, Math.min(1, value));

export class TouchSticks {
  constructor(element, onTap) {
    this.left = null; // {x, y} while a finger drags, else null
    this.right = null;
    this.fingers = new Map();
    element.addEventListener('pointerdown', (event) => {
      const side = event.clientX < window.innerWidth / 2 ? 'left' : 'right';
      this.fingers.set(event.pointerId, { side, x: event.clientX, y: event.clientY, since: event.timeStamp, dragging: false });
      element.setPointerCapture(event.pointerId);
    });
    element.addEventListener('pointermove', (event) => {
      const finger = this.fingers.get(event.pointerId);
      if (!finger) return;
      const dx = event.clientX - finger.x;
      const dy = event.clientY - finger.y;
      if (Math.hypot(dx, dy) > TAP_TRAVEL_PIXELS) finger.dragging = true;
      if (finger.dragging) this[finger.side] = { x: clamp(dx / FULL_PUSH_PIXELS), y: clamp(dy / FULL_PUSH_PIXELS) };
    });
    const lift = (event, mayBeTap) => {
      const finger = this.fingers.get(event.pointerId);
      if (!finger) return;
      this.fingers.delete(event.pointerId);
      if (finger.dragging) this[finger.side] = null;
      else if (mayBeTap && event.timeStamp - finger.since < TAP_MILLISECONDS) onTap();
    };
    element.addEventListener('pointerup', (event) => lift(event, true));
    element.addEventListener('pointercancel', (event) => lift(event, false));
  }
}
