// The left stick as a D-pad for menus (startup screen, music menu, settings,
// the song window). A push past half way is one press; held up or down it
// repeats, like holding an arrow key. Read once per frame, however many menus
// ask. Only with a real pad connected: with none, the stick reads full left.
class MenuStick {
  final float PRESS_SHARE = 0.5f;     // how far to push for a press
  final float RELEASE_SHARE = 0.3f;   // back under this counts as let go
  final float REPEAT_DELAY_SECONDS = 0.4f, REPEAT_EVERY_SECONDS = 0.08f;
  boolean up, down, left, right;   // pressed this frame
  boolean moved;                   // pushed at all this frame (for idle checks)
  int direction;                   // 0 centre, 1 up, 2 down, 3 left, 4 right
  float repeatIn;
  int frameRead = -1;

  void update(Controller c) {
    if (frameRead == frameCount) return;
    frameRead = frameCount;
    up = down = left = right = moved = false;
    if (c == null || !c.isConnected()) { direction = 0; return; }
    float x = c.lx / Math.max(1f, width) * 2 - 1;
    float y = c.ly / Math.max(1f, height) * 2 - 1;
    float pushed = Math.max(Math.abs(x), Math.abs(y));
    moved = pushed > RELEASE_SHARE;
    int now = 0;
    if (pushed >= (direction == 0 ? PRESS_SHARE : RELEASE_SHARE))
      now = Math.abs(y) >= Math.abs(x) ? (y < 0 ? 1 : 2) : (x < 0 ? 3 : 4);
    if (now != direction) {
      direction = now;
      repeatIn = REPEAT_DELAY_SECONDS;
      press(now);
      return;
    }
    if (direction == 1 || direction == 2) {
      repeatIn -= frameClock.frameSeconds;
      if (repeatIn <= 0) { repeatIn = REPEAT_EVERY_SECONDS; press(direction); }
    }
  }

  void press(int d) { up = d == 1; down = d == 2; left = d == 3; right = d == 4; }
}

MenuStick menuStick = new MenuStick();

// D-pad or left stick, for menus.
boolean menuUp(Controller c)    { menuStick.update(c); return c.dpadUpJustPressed || menuStick.up; }
boolean menuDown(Controller c)  { menuStick.update(c); return c.dpadDownJustPressed || menuStick.down; }
boolean menuLeft(Controller c)  { menuStick.update(c); return c.dpadLeftJustPressed || menuStick.left; }
boolean menuRight(Controller c) { menuStick.update(c); return c.dpadRightJustPressed || menuStick.right; }
