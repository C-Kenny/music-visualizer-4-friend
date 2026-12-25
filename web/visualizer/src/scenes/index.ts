// Every scene, once. To add one: write its file, then one row here (new ones at
// the bottom, with the next free number) and, if it belongs in the show, its
// name in SHOW_ORDER. The menu, the gamepad, saved settings and the tests all
// read this list. A scene's code is only downloaded when it is first shown.
import type { IScene } from '../core/i-scene';

type SceneClass = new () => IScene;
export interface SceneEntry {
  /** Fixed for ever: saved settings, hotkeys and the desktop version use it. */
  id: number;
  name: string;
  title: string;
  /** Folder in the menu. */
  group: 'show' | 'demo' | 'debug';
  load: () => Promise<SceneClass>;
}

// prettier-ignore
export const SCENES: readonly SceneEntry[] = [
  { id: 1, name: 'Original', title: 'Original', group: 'show', load: async () => (await import('./original-scene')).OriginalScene },
  { id: 2, name: 'HeartGrid', title: 'Heart Grid', group: 'show', load: async () => (await import('./heart-grid-scene')).HeartGridScene },
  { id: 3, name: 'Shapes3D', title: 'Shapes 3D', group: 'show', load: async () => (await import('./shapes-3d-scene')).Shapes3DScene },
  { id: 4, name: 'CatsCradle', title: "Cat's Cradle", group: 'show', load: async () => (await import('./cats-cradle-scene')).CatsCradleScene },
  { id: 5, name: 'Oscilloscope', title: 'Oscilloscope', group: 'show', load: async () => (await import('./oscilloscope-scene')).OscilloscopeScene },
  { id: 7, name: 'PrismCodex', title: 'Prism Codex', group: 'show', load: async () => (await import('./prism-codex-scene')).PrismCodexScene },
  { id: 10, name: 'AuroraRibbons', title: 'Aurora Ribbons', group: 'show', load: async () => (await import('./aurora-ribbons-scene')).AuroraRibbonsScene },
  { id: 12, name: 'Spirograph', title: 'Spirograph', group: 'show', load: async () => (await import('./spirograph-scene')).SpirographScene },
  { id: 13, name: 'GravityStrings', title: 'Gravity Strings', group: 'show', load: async () => (await import('./gravity-strings-scene')).GravityStringsScene },
  { id: 14, name: 'NeuralWeave', title: 'Neural Weave', group: 'show', load: async () => (await import('./neural-weave-scene')).NeuralWeaveScene },
  { id: 15, name: 'ShoalLumina', title: 'Shoal Lumina', group: 'show', load: async () => (await import('./shoal-lumina-scene')).ShoalLuminaScene },
  { id: 17, name: 'Fractal', title: 'Fractal', group: 'show', load: async () => (await import('./fractal-scene')).FractalScene },
  { id: 18, name: 'Shader', title: 'Shader', group: 'show', load: async () => (await import('./shader-scene')).ShaderScene },
  { id: 19, name: 'Worm', title: 'Worm', group: 'show', load: async () => (await import('./worm-scene')).WormScene },
  { id: 21, name: 'DeepSpace', title: 'Deep Space', group: 'show', load: async () => (await import('./deep-space-scene')).DeepSpaceScene },
  { id: 22, name: 'CyberGrid', title: 'Cyber Grid', group: 'show', load: async () => (await import('./cyber-grid-scene')).CyberGridScene },
  { id: 23, name: 'RecursiveMandala', title: 'Recursive Mandala', group: 'show', load: async () => (await import('./recursive-mandala-scene')).RecursiveMandalaScene },
  { id: 24, name: 'Kaleidoscope', title: 'Kaleidoscope', group: 'show', load: async () => (await import('./kaleidoscope-scene')).KaleidoscopeScene },
  { id: 25, name: 'TableTennis3D', title: 'Table Tennis 3D', group: 'show', load: async () => (await import('./games/table-tennis-3d-scene')).TableTennis3DScene },
  { id: 26, name: 'VoidBloom', title: 'Void Bloom', group: 'show', load: async () => (await import('./void-bloom-scene')).VoidBloomScene },
  { id: 27, name: 'CircuitMaze', title: 'Circuit Maze', group: 'show', load: async () => (await import('./circuit-maze-scene')).CircuitMazeScene },
  { id: 28, name: 'MazePuzzle', title: 'Maze Puzzle', group: 'show', load: async () => (await import('./games/maze-puzzle-scene')).MazePuzzleScene },
  { id: 29, name: 'LissajousKnot', title: 'Lissajous Knot', group: 'show', load: async () => (await import('./lissajous-knot-scene')).LissajousKnotScene },
  { id: 30, name: 'FluidSim', title: 'Fluid Sim', group: 'show', load: async () => (await import('./fluid-sim-scene')).FluidSimScene },
  { id: 32, name: 'SacredGeometry', title: 'Sacred Geometry', group: 'show', load: async () => (await import('./sacred-geometry-scene')).SacredGeometryScene },
  { id: 33, name: 'MathWave', title: 'Math Wave', group: 'demo', load: async () => (await import('./math-wave-scene')).MathWaveScene },
  { id: 34, name: 'TorusKnot', title: 'Torus Knot', group: 'show', load: async () => (await import('./torus-knot-scene')).TorusKnotScene },
  { id: 35, name: 'RoseCurve', title: 'Rose Curve', group: 'show', load: async () => (await import('./rose-curve-scene')).RoseCurveScene },
  { id: 36, name: 'SriYantra', title: 'Sri Yantra', group: 'show', load: async () => (await import('./sri-yantra-scene')).SriYantraScene },
  { id: 37, name: 'NetOfBeing', title: 'Net of Being', group: 'show', load: async () => (await import('./net-of-being-scene')).NetOfBeingScene },
  { id: 38, name: 'PsychedelicEye', title: 'Psychedelic Eye', group: 'show', load: async () => (await import('./psychedelic-eye-scene')).PsychedelicEyeScene },
  { id: 39, name: 'CosmicLattice', title: 'Cosmic Lattice', group: 'show', load: async () => (await import('./cosmic-lattice-scene')).CosmicLatticeScene },
  { id: 40, name: 'Original3D', title: 'Original 3D', group: 'show', load: async () => (await import('./original-3d-scene')).Original3DScene },
  { id: 41, name: 'DotMandala', title: 'Dot Mandala', group: 'show', load: async () => (await import('./dot-mandala-scene')).DotMandalaScene },
  { id: 42, name: 'MerkabaStar', title: 'Merkaba Star', group: 'show', load: async () => (await import('./merkaba-star-scene')).MerkabaStarScene },
  { id: 43, name: 'PentagonalVortex', title: 'Pentagonal Vortex', group: 'show', load: async () => (await import('./pentagonal-vortex-scene')).PentagonalVortexScene },
  { id: 45, name: 'VisualizerExplainer', title: 'Visualizer Explainer', group: 'demo', load: async () => (await import('./visualizer-explainer-scene')).VisualizerExplainerScene },
  { id: 46, name: 'ChladniPlate', title: 'Chladni Plate', group: 'show', load: async () => (await import('./chladni-plate-scene')).ChladniPlateScene },
  { id: 47, name: 'StrangeAttractor', title: 'Strange Attractor', group: 'show', load: async () => (await import('./strange-attractor-scene')).StrangeAttractorScene },
  { id: 48, name: 'SacredFractals', title: 'Sacred Fractals', group: 'show', load: async () => (await import('./sacred-fractals-scene')).SacredFractalsScene },
  { id: 49, name: 'TheyDontKnow', title: "They Don't Know", group: 'show', load: async () => (await import('./they-dont-know-scene')).TheyDontKnowScene },
  { id: 50, name: 'LiveCode', title: 'Live Code', group: 'show', load: async () => (await import('./live-code-scene')).LiveCodeScene },
  { id: 51, name: 'SilhouettePainting', title: 'Silhouette Painting', group: 'show', load: async () => (await import('./silhouette-painting-scene')).SilhouettePaintingScene },
  { id: 52, name: 'HyperspaceBloom', title: 'Hyperspace Bloom', group: 'show', load: async () => (await import('./hyperspace-bloom-scene')).HyperspaceBloomScene },
  { id: 53, name: 'TableTennisSim', title: 'Table Tennis Lab', group: 'show', load: async () => (await import('./games/table-tennis-sim-scene')).TableTennisSimScene },
  { id: 54, name: 'SimCube', title: 'Sim Cube', group: 'show', load: async () => (await import('./games/sim-cube-scene')).SimCubeScene },
  { id: 55, name: 'FableMurmuration', title: 'Fable Murmuration', group: 'show', load: async () => (await import('./fable-murmuration-scene')).FableMurmurationScene },
  { id: 57, name: 'Paralyzed', title: 'Paralyzed', group: 'show', load: async () => (await import('./paralyzed-scene')).ParalyzedScene },
  { id: 58, name: 'KartRace', title: 'Kart Race', group: 'show', load: async () => (await import('./games/kart-race-scene')).KartRaceScene },
  { id: 59, name: 'ShaderTunnel', title: 'Shader Tunnel', group: 'show', load: async () => (await import('./shader-tunnel-scene')).ShaderTunnelScene },
  { id: 60, name: 'CoastGlobe', title: 'Coast Globe', group: 'show', load: async () => (await import('./coast-globe-scene')).CoastGlobeScene },
  { id: 62, name: 'NZReef', title: 'New Zealand Reef', group: 'show', load: async () => (await import('./underwater-reef-scene')).NZReefScene },
  { id: 63, name: 'CanadaReef', title: 'Canada Reef', group: 'show', load: async () => (await import('./underwater-reef-scene')).CanadaReefScene },
  { id: 64, name: 'BeatDebug', title: 'Beat Debug', group: 'debug', load: async () => (await import('./beat-debug-scene')).BeatDebugScene },
  { id: 65, name: 'InstrumentLab', title: 'Instrument Lab', group: 'debug', load: async () => (await import('./instrument-lab-scene')).InstrumentLabScene },
  { id: 66, name: 'Afterglow', title: 'Afterglow', group: 'show', load: async () => (await import('./afterglow-scene')).AfterglowScene },
  { id: 67, name: 'Astra', title: 'Astra', group: 'show', load: async () => (await import('./astra-scene')).AstraScene },
  { id: 68, name: 'ClaudeLoom', title: 'Claude Loom', group: 'show', load: async () => (await import('./claude-loom-scene')).ClaudeLoomScene },
  { id: 69, name: 'GhostBand', title: 'Ghost Band', group: 'show', load: async () => (await import('./ghost-band-scene')).GhostBandScene },
  { id: 70, name: 'GlassChoir', title: 'Glass Choir', group: 'show', load: async () => (await import('./glass-choir-scene')).GlassChoirScene },
  { id: 71, name: 'HaloEmblem', title: 'Halo Emblem', group: 'show', load: async () => (await import('./halo-emblem-scene')).HaloEmblemScene },
  { id: 72, name: 'Meridian', title: 'Meridian', group: 'show', load: async () => (await import('./meridian-scene')).MeridianScene },
  { id: 74, name: 'MirrorTide', title: 'Mirror Tide', group: 'show', load: async () => (await import('./mirror-tide-scene')).MirrorTideScene },
  { id: 75, name: 'Museum', title: 'Museum', group: 'show', load: async () => (await import('./museum-scene')).MuseumScene },
  { id: 76, name: 'OctaveEarth', title: 'Octave Earth', group: 'show', load: async () => (await import('./octave-earth-scene')).OctaveEarthScene },
  { id: 78, name: 'Seedlight', title: 'Seedlight', group: 'show', load: async () => (await import('./seedlight-scene')).SeedlightScene },
];

/** What the bumpers and the automatic switcher step through. */
export const SHOW_ORDER: readonly number[] = [
  'Original',
  'MazePuzzle',
  'LissajousKnot',
  'TableTennis3D',
  'SimCube',
  'PrismCodex',
  'GravityStrings',
  'NeuralWeave',
  'Fractal',
  'Shader',
  'Worm',
  'RecursiveMandala',
  'VoidBloom',
  'SacredGeometry',
  'TorusKnot',
  'RoseCurve',
  'PsychedelicEye',
  'CosmicLattice',
  'MerkabaStar',
  'PentagonalVortex',
  'StrangeAttractor',
  'HyperspaceBloom',
  'FableMurmuration',
  'Paralyzed',
  'SacredFractals',
  'KartRace',
  'ShaderTunnel',
  'CoastGlobe',
  'NZReef',
  'CanadaReef',
  'TheyDontKnow',
  'Afterglow',
  'Astra',
  'ClaudeLoom',
  'GhostBand',
  'GlassChoir',
  'HaloEmblem',
  'Meridian',
  'MirrorTide',
  'OctaveEarth',
  'Seedlight',
].map((name) => sceneNamed(name).id);

export const sceneWithId = (id: number) => SCENES.find((scene) => scene.id === id);
export function sceneNamed(name: string): SceneEntry {
  const scene = SCENES.find((each) => each.name === name);
  if (!scene) throw new Error(`No scene called ${name}`);
  return scene;
}

/** From a number, "Astra" or "AstraScene", as data files write it. -1 if there is none. */
export function sceneIdFromKey(key: string | null): number {
  const wanted = (key ?? '').trim().replace(/Scene$/, '');
  return SCENES.find((scene) => scene.name === wanted || String(scene.id) === wanted)?.id ?? -1;
}
