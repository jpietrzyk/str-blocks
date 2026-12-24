import { BufferReader } from './bufferReader';
import type { BufferTransform } from '../domain/bufferPlayback';

declare const sampleRate: number;

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}

declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor,
): void;

type WorkletMessage =
  | {
      type: 'load';
      left: Float32Array;
      right: Float32Array;
      sampleRate: number;
      transform: BufferTransform;
      startSeconds: number;
    }
  | { type: 'transform'; transform: BufferTransform }
  | { type: 'seek'; seconds: number }
  | { type: 'stop' };

class BufferPlayerProcessor extends AudioWorkletProcessor {
  private reader: BufferReader | null = null;
  private reportEvery = Math.max(128, Math.round(sampleRate * 0.05));
  private framesSinceReport = 0;
  private stopped = false;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
      this.handleMessage(event.data);
    };
  }

  private handleMessage(message: WorkletMessage): void {
    if (!message || typeof message !== 'object') {
      return;
    }
    if (message.type === 'load') {
      this.reader = new BufferReader(
        {
          left: message.left,
          right: message.right,
          sampleRate: message.sampleRate || sampleRate,
        },
        message.transform,
        message.startSeconds,
      );
      this.stopped = false;
      this.framesSinceReport = 0;
      this.reportPosition();
      return;
    }
    if (!this.reader) {
      return;
    }
    if (message.type === 'transform') {
      this.reader.setTransform(message.transform);
      this.reportPosition();
      return;
    }
    if (message.type === 'seek') {
      this.reader.seek(message.seconds);
      this.reportPosition();
      return;
    }
    if (message.type === 'stop') {
      this.reader.stop();
      this.stopped = true;
      this.reportPosition();
    }
  }

  private reportPosition(): void {
    this.port.postMessage({
      type: 'position',
      sourceSeconds: this.stopped ? 0 : (this.reader?.positionSeconds() ?? 0),
      playing: !this.stopped,
    });
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const output = outputs[0];
    if (!output || output.length === 0) {
      return true;
    }
    const left = output[0];
    const right = output.length > 1 ? output[1] : output[0];
    left.fill(0);
    if (right !== left) {
      right.fill(0);
    }
    if (!this.reader) {
      return true;
    }
    this.reader.render(left, right);
    this.framesSinceReport += left.length;
    if (this.framesSinceReport >= this.reportEvery) {
      this.framesSinceReport %= this.reportEvery;
      this.reportPosition();
    }
    return true;
  }
}

registerProcessor('str-blocks-buffer-player', BufferPlayerProcessor);
