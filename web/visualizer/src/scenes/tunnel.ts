import { app } from '../core/app';
import { PGraphics, PImage, RGB, atan2, int, min, sqrt } from '../processing/index';

export class Tunnel {
  buffer!: PImage;
  lookUpTable!: Int32Array;
  texture!: Int32Array;
  readonly RENDER_SCALE = 3;

  constructor() {
    const textureSize = 128;
    this.texture = new Int32Array(textureSize * textureSize);
    for (let yCoord = 0; yCoord < textureSize; yCoord++) {
      for (let xCoord = 0; xCoord < textureSize; xCoord++) {
        const redColor = xCoord ^ yCoord;
        let greenColor = Math.imul(((xCoord >> 6) & 1) ^ ((yCoord >> 6) & 1), 255);
        greenColor = (greenColor * 5 + 3 * redColor) >> 3;
        this.texture[textureSize * yCoord + xCoord] = 0xff000000 | 0 | (greenColor << 16) | (greenColor << 8) | greenColor;
      }
    }
    // Do NOT pre-init the lookup table here with sketch width/height.
    // OriginalScene draws into a square tunnelBuf (e.g. 1080×1080), which is
    // completely different from the sketch canvas (e.g. 2560×1360).
    // draw() lazily re-inits when pg dimensions differ from the cached table,
    // so first-call init will use the correct buffer size automatically.
  }

  init(screenWidth: number, screenHeight: number): void {
    const renderWidth = int(screenWidth / this.RENDER_SCALE);
    const renderHeight = int(screenHeight / this.RENDER_SCALE);
    this.lookUpTable = new Int32Array(renderWidth * renderHeight);
    this.buffer = app.createImage(renderWidth, renderHeight, RGB);

    for (let rowIdx = renderHeight - 1; rowIdx > 0; rowIdx--) {
      for (let colIdx = renderWidth - 1; colIdx > 0; colIdx--) {
        const xNorm = -1.0 + colIdx * (2.0 / renderWidth);
        const yNorm = 1.0 - rowIdx * (2.0 / renderHeight);
        const radius = sqrt(xNorm * xNorm + yNorm * yNorm);
        const angle = atan2(xNorm, yNorm);

        const distance = 1.0 / radius;
        const texAngle = angle * (1.0 / 3.14159);
        let lightIntensity = radius * radius;
        if (lightIntensity > 1.0) lightIntensity = 1.0;

        const finalDistance = int(distance * 255.0);
        const finalAngle = int(texAngle * 255.0);
        const finalIntensity = int(lightIntensity * 255.0);

        this.lookUpTable[renderWidth * rowIdx + colIdx] =
          ((finalIntensity & 255) << 16) | ((finalAngle & 255) << 8) | (finalDistance & 255);
      }
    }
  }

  draw(pg: PGraphics, tunnelZoomIncrement: number, xOffset: number, squareSize: number): void {
    this.drawWithPgTunnelZoomIncrementTwistOffsetXOffsetSquareSize(pg, tunnelZoomIncrement, 0, xOffset, squareSize);
  }

  // twistOffset shifts the angle dimension of the texture independently of
  // the zoom - a value of ~32 produces a visible ~90° rotation twist.
  drawWithPgTunnelZoomIncrementTwistOffsetXOffsetSquareSize(
    pg: PGraphics,
    tunnelZoomIncrement: number,
    twistOffset: number,
    xOffset: number,
    squareSize: number,
  ): void {
    let renderWidth = int(pg.width / this.RENDER_SCALE);
    let renderHeight = int(pg.height / this.RENDER_SCALE);
    if (this.buffer == null || this.buffer.width !== renderWidth || this.buffer.height !== renderHeight) {
      this.init(pg.width, pg.height);
      renderWidth = int(pg.width / this.RENDER_SCALE);
      renderHeight = int(pg.height / this.RENDER_SCALE);
    }
    this.buffer.loadPixels();

    const scaledXOffset = int(xOffset / this.RENDER_SCALE);
    const scaledSquareSize = int(squareSize / this.RENDER_SCALE);
    const scanEndLimit = min(scaledXOffset + scaledSquareSize, renderWidth);

    for (let rowIndex = 0; rowIndex < renderHeight; rowIndex++) {
      for (let columnIndex = scaledXOffset; columnIndex < scanEndLimit; columnIndex++) {
        const pixelIndex = rowIndex * renderWidth + columnIndex;
        const lookupValue = this.lookUpTable[pixelIndex];
        // Negate frame progression so texture flows outward from center -
        // viewer feels like they're zooming INTO the tunnel rather than away.
        const colorTexel =
          this.texture[
            ((lookupValue & 0x0000ffff) - ((app.config.logicalFrameCount + tunnelZoomIncrement) << 1) + (twistOffset << 8)) &
              (128 * 128 - 1)
          ];
        const pixelAlpha = (lookupValue >> 16) & 0xff;
        this.buffer.pixels[pixelIndex] = (pixelAlpha << 24) | (colorTexel & 0xffffff);
      }
    }
    this.buffer.updatePixels();
    // We expect the translated context to shift it if drawn within a translate.
    // Tunnel is drawn before translation, so pg.image(buffer, 0, 0) is perfectly centered.
    pg.image(this.buffer, scaledXOffset * this.RENDER_SCALE, 0, scaledSquareSize * this.RENDER_SCALE, pg.height);
  }
}
