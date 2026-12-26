// Every scene must draw what the desktop version draws: same calls, same order,
// same numbers. The records in golden/traces come from the Java program itself
// (parity/record.sh).  ONLY=Astra,Worm npx vitest run scenes   checks a few.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, expect, test } from 'vitest';
import { SCENES } from '../src/scenes/index';
import { loadEveryFile } from './support/disk-assets';
import { replay } from './support/replay';
import { compare } from './support/trace';

const TOLERANCE = { share: 0.002, amount: 0.02 };
// These two play their own sound. The recording heard it from a real mixer, in
// real time, so the wave they draw differs each time; and on the first two
// frames the desktop was still opening its sound output.
const MAKES_SOUND = new Set(['MathWave', 'InstrumentLab']);
// Simulations that feed on their own last result: one digit that JavaScript
// rounds differently grows until single dots, birds or karts sit elsewhere.
// The opening frames must still match exactly; after that this share of the
// calls may differ. Everything not listed must match in full.
const OPENING = 2;
const MAY_DRIFT: Record<string, { share: number; why: string; fromStart?: boolean }> = {
  AuroraRibbons: { share: 0.001, why: 'curtain folds near a noise table border' },
  BeatDebug: { share: 0.004, why: 'plots the hi-hat lane, which is rounding noise in the test sound' },
  ChladniPlate: { share: 0.01, why: 'sand grains bounce off each other' },
  DotMandala: { share: 0.004, why: 'a colour that lies between two steps' },
  FableMurmuration: { share: 0.003, why: 'birds steer by their neighbours' },
  InstrumentLab: { share: 0.08, why: 'the recording heard its own notes through a real mixer' },
  KartRace: { share: 0.16, why: 'overtaking and bumping: the race order differs after four seconds' },
  Oscilloscope: { share: 0.008, why: 'trigger point of the wave falls between two samples' },
  SacredFractals: { share: 0.001, why: 'dots on fast orbits' },
  Seedlight: { share: 0.001, fromStart: true, why: 'large angles: a dot lands 1/40 pixel off' },
  StrangeAttractor: { share: 0.005, why: 'chaotic by definition' },
  Worm: { share: 0.003, why: 'the body follows its own trail' },
};
const only = process.env.ONLY?.split(',');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const report = process.env.REPORT;

beforeAll(loadEveryFile);

for (const { name } of SCENES.filter((_, i) => i % shards === shard).filter((scene) => !only || only.includes(scene.name))) {
  for (const pass of ['idle', 'played']) {
    test(`${name} ${pass}`, { timeout: 300_000 }, async () => {
      const golden = gunzipSync(readFileSync(new URL(`golden/traces/${name}Scene.${pass}.txt.gz`, import.meta.url)));
      const java = golden.toString().trimEnd().split('\n').slice(1);
      let result;
      try {
        result = compare(java, await replay(name, pass === 'played'), TOLERANCE, MAKES_SOUND.has(name));
      } catch (problem) {
        if (report)
          save(report, `${name}.${pass}`, {
            crash: String((problem as Error).stack)
              .split('\n')
              .slice(0, 5),
          });
        throw problem;
      }
      if (report)
        save(report, `${name}.${pass}`, {
          checked: result.checked,
          wrong: result.differences.length,
          first: result.differences.slice(0, 6),
        });
      const drift = MAY_DRIFT[name];
      const strict = drift?.fromStart ? [] : drift ? result.differences.filter((each) => each.frame <= OPENING) : result.differences;
      expect(strict.slice(0, 5)).toEqual([]);
      if (drift) expect(result.differences.length / result.checked, drift.why).toBeLessThanOrEqual(drift.share);
    });
  }
}

function save(folder: string, name: string, what: object): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/${name}.json`, JSON.stringify(what, null, 1));
}
