import { TWO_PI, abs, constrain, sqrt } from '../../processing/index';

// BallSpin - fake table tennis spin, shared by every table tennis game
// (TableTennisScene, TableTennis3DScene, the Sim Lab's TTSimGame) and by
// the AI's ball prediction, so the AI expects the same kick it will see.
//
// No physics engine. A viewer notices three things about spin, and each is
// faked as simply as possible:
//   1. In the air the ball curves (Magnus). Each game already does this with
//      its own tuned numbers, so it stays there.
//   2. On the bounce the ball "kicks". This file:
//        topspin  - grips and shoots forward, stays low
//        backspin - checks: loses forward speed and sits up higher
//        sidespin - kicks sideways off the table
//   3. The ball visibly turns (seam angle, for drawing).
//
// Spin convention (same as TableTennisScene.spin): topSpin > 0 is topspin,
// < 0 is backspin, about -0.4 .. 0.4. sideSpin > 0 kicks toward +Z.
//
// Results come back in fields (kickedForward, kickedUp, kickedSide) instead
// of a new object, so a bounce makes no garbage.
export class BallSpin {
  // Forward speed gained (topspin) or lost (backspin) on a bounce, per unit of
  // spin, scaled by how hard the ball hit the table. At full spin and a
  // normal bounce this is about a quarter of the ball's forward speed.
  readonly FORWARD_KICK_PER_SPIN = 1.2;
  // One bounce can never change forward speed by more than this fraction, so
  // backspin checks the ball but never sends it back over the net.
  readonly MAX_FORWARD_CHANGE = 0.35;
  // Bounce height change per unit of spin: full topspin bounces ~24% lower,
  // full backspin ~24% higher.
  readonly BOUNCE_HEIGHT_PER_SPIN = 0.6;
  // Sideways speed gained per unit of sidespin, scaled by the bounce.
  readonly SIDE_KICK_PER_SPIN = 0.9;

  // How fast the drawn seam turns: full turns per second per unit of spin.
  // Full spin (0.4) reads as about 2.4 turns a second: real balls spin far
  // faster, but that would just look like a blur.
  readonly SEAM_TURNS_PER_SECOND_PER_SPIN = 6;

  kickedForward = 0;

  kickedUp = 0;

  kickedSide = 0;
  seamAngle = 0;

  // forward: velocity along the table (signed, + = toward the right player).
  // upAfterBounce: vertical velocity just after the plain bounce reflection
  //   (screen Y grows downward, so this is negative: moving up).
  // side: velocity across the table (Z), 0 for a flat 2D game.
  kickOnBounce(forward: number, upAfterBounce: number, side: number, topSpin: number, sideSpin: number): void {
    const direction = forward >= 0 ? 1 : -1;
    const speed = abs(forward);
    const bounceSpeed = abs(upAfterBounce);
    const maxChange = this.MAX_FORWARD_CHANGE * speed;
    const change = constrain(topSpin * this.FORWARD_KICK_PER_SPIN * bounceSpeed, -maxChange, maxChange);
    this.kickedForward = direction * (speed + change);
    this.kickedUp = upAfterBounce * this.bounceHeightFactor(topSpin);
    this.kickedSide = side + sideSpin * this.SIDE_KICK_PER_SPIN * bounceSpeed;
  }

  // The bounce-height part alone, for prediction loops that track only Y.
  bounceHeightFactor(topSpin: number): number {
    return 1 - topSpin * this.BOUNCE_HEIGHT_PER_SPIN;
  }

  // Advance the drawn seam by elapsed time, so it turns at the same speed at
  // 60 and 144 Hz.
  turnSeam(topSpin: number, sideSpin: number, seconds: number): void {
    const spinAmount = sqrt(topSpin * topSpin + sideSpin * sideSpin);
    this.seamAngle = (this.seamAngle + spinAmount * this.SEAM_TURNS_PER_SECOND_PER_SPIN * TWO_PI * seconds) % TWO_PI;
  }

  describe(topSpin: number, sideSpin: number): string {
    const NOTICEABLE = 0.05;
    const top = topSpin > NOTICEABLE ? 'topspin' : topSpin < -NOTICEABLE ? 'backspin' : '';
    const side = abs(sideSpin) > NOTICEABLE ? 'sidespin' : '';
    if (top.length === 0 && side.length === 0) return 'flat';
    if (top.length === 0) return side;
    if (side.length === 0) return top;
    return top + ' + ' + side;
  }
}
