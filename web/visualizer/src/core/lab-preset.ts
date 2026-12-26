import { SceneParam } from './scene-param';
import { floatText, parseReal, splitText, takeOut } from '../processing/java';

// A small, flat JSON dialect. No expression evaluation, external assets or nesting.
// Parse into scratch values so one bad field cannot partially change a live scene.
export class LabPreset {
  knobs: SceneParam[] = [
    new SceneParam('speed', 'Travel', 0, 3, 1),
    new SceneParam('hue', 'Hue', 0, 1, 0.58),
    new SceneParam('density', 'Density', 2, 24, 12),
    new SceneParam('twist', 'Twist', -3, 3, 1),
    new SceneParam('glow', 'Glow', 0, 2, 1),
  ];
  alternate = false;
  blend = 0;

  silkAmount(): number {
    return this.alternate ? 1 - this.blend : this.blend;
  }

  decode(raw: string): void {
    const body = raw.trim();
    if (raw.length > 4096 || !body.startsWith('{') || !body.endsWith('}')) throw new Error('Expected a small JSON object');
    const fields: Map<string, string> = new Map();
    for (const part of splitText(body.substring(1, body.length - 1), ',', -1)) {
      const pair = splitText(part, ':', -1);
      if (pair.length !== 2 || fields.has(pair[0].trim())) throw new Error('Malformed or duplicate field');
      fields.set(pair[0].trim(), pair[1].trim());
    }
    const blendToken = takeOut(fields, '"blend"');
    let nextBlend = 0;
    if (blendToken != null) {
      if (!new RegExp('^(?:' + '-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?' + ')$').test(blendToken))
        throw new Error('Expected a number for blend');
      const amount = parseReal(blendToken);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1) throw new Error('Out of range: blend');
      nextBlend = amount;
    }
    if (fields.size !== this.knobs.length + 2 || '1' !== (fields.get('"version"') ?? null))
      throw new Error('Expected version 1 and seven fields');
    const mode = fields.get('"mode"') ?? null;
    const nextMode = '"alternate"' === mode;
    if (!nextMode && '"tunnel"' !== mode) throw new Error('Expected tunnel or alternate');
    const next: Float32Array = new Float32Array(this.knobs.length);
    for (let i = 0; i < this.knobs.length; i++) {
      const p = this.knobs[i];
      const token = fields.get('"' + p.id + '"') ?? null;
      if (token == null || !new RegExp('^(?:' + '-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?' + ')$').test(token))
        throw new Error('Expected a number for ' + p.id);
      const v = parseReal(token);
      if (!Number.isFinite(v) || v < p.min || v > p.max) throw new Error('Out of range: ' + p.id);
      next[i] = v;
    }
    this.alternate = nextMode;
    this.blend = nextBlend;
    for (let i = 0; i < this.knobs.length; i++) this.knobs[i].value = this.knobs[i].deflt = next[i];
  }

  encode(): string {
    let body = '{\n  "version": 1,\n  "mode": "' + (this.alternate ? 'alternate' : 'tunnel') + '"';
    for (const p of this.knobs) body += ',\n  "' + p.id + '": ' + floatText(p.value);
    if (this.blend !== 0) body += ',\n  "blend": ' + floatText(this.blend);
    return body + '\n}\n';
  }
}
