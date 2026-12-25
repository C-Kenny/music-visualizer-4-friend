import { PShader } from '../processing/index';
import { assets } from '../processing/assets';
import { LiveText } from './live-text';

/** The live shader: GLSL text, starting from a bundled one. */
export class ShaderConsole extends LiveText<PShader> {
  constructor(
    userFileName: string,
    private readonly starterPath: string,
  ) {
    super(userFileName);
  }
  protected starter(): string | null {
    return assets.text(this.starterPath);
  }
  protected compile(text: string): PShader {
    return new PShader(text, null, this.userFileName);
  }
  activeShader(): PShader | null {
    return this.lastGood;
  }
}
