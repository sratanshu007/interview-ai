import { SAMPLE_RATE } from '../../shared/audio';

export class MicError extends Error {
  constructor(
    message: string,
    readonly code: 'denied' | 'not-found' | 'in-use' | 'unsupported' | 'unknown',
  ) {
    super(message);
  }
}

/**
 * Captures the microphone as 16 kHz mono Float32 blocks.
 * Nothing is recorded to disk; blocks are handed to `onChunk` and discarded.
 */
export class MicCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sink: GainNode | null = null;
  onEnded: (() => void) | null = null;

  get active(): boolean {
    return this.stream !== null;
  }

  async start(deviceId: string, onChunk: (pcm: Float32Array) => void): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new MicError('Microphone capture is not supported here.', 'unsupported');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (e) {
      const name = (e as DOMException).name;
      if (name === 'NotAllowedError' || name === 'SecurityError')
        throw new MicError('Microphone access was denied. Allow it in your system privacy settings, then try again.', 'denied');
      if (name === 'NotFoundError' || name === 'OverconstrainedError')
        throw new MicError('No microphone found (or the selected input device is unavailable).', 'not-found');
      if (name === 'NotReadableError') throw new MicError('The microphone is in use by another application.', 'in-use');
      throw new MicError(`Could not open the microphone: ${(e as Error).message}`, 'unknown');
    }

    const track = this.stream.getAudioTracks()[0];
    track?.addEventListener('ended', () => this.onEnded?.());

    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule(new URL('pcm-worklet.js', document.baseURI).href);
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'pcm-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    this.node.port.onmessage = (ev: MessageEvent<Float32Array>) => onChunk(ev.data);
    // The worklet must be connected to the destination to be scheduled; a zero-gain node keeps it silent.
    this.sink = this.ctx.createGain();
    this.sink.gain.value = 0;
    this.source.connect(this.node);
    this.node.connect(this.sink);
    this.sink.connect(this.ctx.destination);
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  stop(): void {
    for (const t of this.stream?.getTracks() ?? []) t.stop(); // releases the OS mic indicator
    this.node?.port.close();
    this.source?.disconnect();
    this.node?.disconnect();
    this.sink?.disconnect();
    void this.ctx?.close();
    this.stream = null;
    this.ctx = null;
    this.node = null;
    this.source = null;
    this.sink = null;
  }

  static async listInputs(): Promise<{ id: string; label: string }[]> {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
    } catch {
      return [];
    }
  }
}
