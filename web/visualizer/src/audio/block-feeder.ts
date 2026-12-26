// Cuts the browser's sliding sample window into the separate, back-to-back
// blocks that Minim delivers on the desktop.
//
// AnalyserNode always returns "the latest samples", so reading it 60 times a
// second gives 60 overlapping windows. BeatClock counts one onset per block of
// 1024 samples (43 a second at 44.1 kHz); fed 60, it reads every tempo about
// 0.7x too slow. The audio clock says exactly which samples are new.
//
// AnalyserNode rather than an AudioWorklet because worklets need https, and
// playing songs should also work over plain http on a home network.
const HISTORY_SAMPLES = 32768; // the most an AnalyserNode keeps: 0.68 s at 48 kHz
const MOST_BLOCKS_PER_READ = 6;

export interface FeederBlock {
  left: Float32Array;
  right: Float32Array;
}

export class BlockFeeder {
  private readonly context: BaseAudioContext;
  private readonly sourceNode: AudioNode;
  private readonly blockSize: number;
  private lastBlock: number | null = null;
  private readonly splitter: ChannelSplitterNode;
  private readonly leftTap: AnalyserNode;
  private readonly rightTap: AnalyserNode;
  private readonly stereo: GainNode;
  private readonly leftHistory = new Float32Array(HISTORY_SAMPLES);
  private readonly rightHistory = new Float32Array(HISTORY_SAMPLES);

  constructor(context: BaseAudioContext, sourceNode: AudioNode, blockSize: number) {
    this.context = context;
    this.sourceNode = sourceNode;
    this.blockSize = blockSize;
    this.splitter = context.createChannelSplitter(2);
    this.leftTap = this.createTap(0);
    this.rightTap = this.createTap(1);
    // "speakers" makes a mono microphone arrive on both channels.
    this.stereo = context.createGain();
    this.stereo.channelCount = 2;
    this.stereo.channelCountMode = 'explicit';
    this.stereo.channelInterpretation = 'speakers';
    sourceNode.connect(this.stereo).connect(this.splitter);
  }

  private createTap(channel: number): AnalyserNode {
    const tap = this.context.createAnalyser();
    tap.fftSize = HISTORY_SAMPLES;
    this.splitter.connect(tap, channel);
    return tap;
  }

  // Returns the blocks finished since the last call, oldest first, and how many
  // were skipped before them.
  //
  // delaySeconds: how much later the listener hears the sound than the graph
  // plays it (Bluetooth speakers: often 0.1 to 0.3 s), so picture and sound meet.
  read(delaySeconds = 0): { blocks: FeederBlock[]; skipped: number } {
    const { blockSize, context } = this;
    const longestDelay = HISTORY_SAMPLES - (MOST_BLOCKS_PER_READ + 1) * blockSize;
    const delay = Math.max(0, Math.min(longestDelay, Math.round(delaySeconds * context.sampleRate)));
    // round, not floor: seconds times rate lands a hair below the whole sample.
    const newestSample = Math.round(context.currentTime * context.sampleRate);
    const heardSample = newestSample - delay;
    const block = Math.floor(heardSample / blockSize); // blocks finished so far
    if (this.lastBlock === null) this.lastBlock = block - 1;
    const finished = block - this.lastBlock;
    if (finished <= 0) return { blocks: [], skipped: 0 };
    const newBlocks = Math.min(finished, MOST_BLOCKS_PER_READ);
    this.lastBlock = block;

    this.leftTap.getFloatTimeDomainData(this.leftHistory);
    this.rightTap.getFloatTimeDomainData(this.rightHistory);
    const blocks: FeederBlock[] = [];
    for (let age = newBlocks - 1; age >= 0; age--) {
      const end = HISTORY_SAMPLES - (newestSample - (block - age) * blockSize);
      blocks.push({
        left: this.leftHistory.slice(end - blockSize, end),
        right: this.rightHistory.slice(end - blockSize, end),
      });
    }
    return { blocks, skipped: finished - newBlocks };
  }

  disconnect(): void {
    this.sourceNode.disconnect(this.stereo);
    this.stereo.disconnect();
    this.splitter.disconnect();
  }
}
