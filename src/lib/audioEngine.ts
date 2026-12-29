export interface AudioEngineConfig {
  captureSystemAudio: boolean;
  captureMicrophone: boolean;
  vadThreshold: number;
  chunkDurationSec: number;
  silenceEndpointMs: number;
  chunkBitrateKbps: number;
  recordFullAudio: boolean;
}

export interface AudioMetrics {
  systemLevel: number; // 0..1
  micLevel: number; // 0..1
  combinedLevel: number; // 0..1
  isSpeaking: boolean;
  bufferedSpeechSec: number;
  waveform: number[]; // 32 normalized bars
}

export interface AudioChunkPayload {
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  speakerHint: 'Meeting' | 'You' | 'Mixed';
}

export interface AudioEngineCallbacks {
  onMetrics: (metrics: AudioMetrics) => void;
  onSpeechChunkReady: (chunk: AudioChunkPayload) => void;
  onSilenceSkipped: (skippedSec: number) => void;
  onStatusMessage: (msg: string) => void;
  onError: (err: string) => void;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio blob'));
    reader.readAsDataURL(blob);
  });
}

function pickBestAudioMime(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return 'audio/webm';
}

export class MeetingAudioEngine {
  private config: AudioEngineConfig;
  private callbacks: AudioEngineCallbacks;

  private audioCtx: AudioContext | null = null;
  private destination: MediaStreamAudioDestinationNode | null = null;
  private systemStream: MediaStream | null = null;
  private micStream: MediaStream | null = null;
  private systemAnalyser: AnalyserNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private mixAnalyser: AnalyserNode | null = null;

  private fullRecorder: MediaRecorder | null = null;
  private fullChunks: Blob[] = [];
  private chunkRecorder: MediaRecorder | null = null;
  private currentChunkBlobs: Blob[] = [];

  private tickTimer: number | null = null;
  private isRunning = false;
  private isPaused = false;
  private isRotating = false;

  // VAD & speaker accumulators for the active chunk window
  private chunkWindowStartMs = 0;
  private chunkSpeechMs = 0;
  private continuousSilenceMs = 0;
  private systemEnergyAccum = 0;
  private micEnergyAccum = 0;
  private mimeType = 'audio/webm;codecs=opus';

  constructor(config: AudioEngineConfig, callbacks: AudioEngineCallbacks) {
    this.config = { ...config };
    this.callbacks = callbacks;
  }

  public updateConfig(patch: Partial<AudioEngineConfig>) {
    this.config = { ...this.config, ...patch };
  }

  public async start(): Promise<{ systemActive: boolean; micActive: boolean }> {
    if (this.isRunning) {
      return {
        systemActive: Boolean(this.systemStream),
        micActive: Boolean(this.micStream),
      };
    }

    this.mimeType = pickBestAudioMime();
    this.audioCtx = new AudioContext({ sampleRate: 48000 });
    this.destination = this.audioCtx.createMediaStreamDestination();
    this.mixAnalyser = this.audioCtx.createAnalyser();
    this.mixAnalyser.fftSize = 256;
    this.mixAnalyser.smoothingTimeConstant = 0.65;

    // Speech clarity chain: strip <85Hz rumble/hum + gently level quiet speakers (0 extra API tokens, far fewer hallucinations!)
    const mixGain = this.audioCtx.createGain();
    mixGain.gain.value = 1.0;

    const highpass = this.audioCtx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 85;
    highpass.Q.value = 0.7;

    const compressor = this.audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 18;
    compressor.ratio.value = 3.5;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.15;

    mixGain.connect(highpass);
    highpass.connect(compressor);
    compressor.connect(this.mixAnalyser);
    compressor.connect(this.destination);

    let systemActive = false;
    let micActive = false;

    // 1. Capture System Loopback Audio (Zoom/Teams/Meet/YouTube/etc.)
    if (this.config.captureSystemAudio) {
      try {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          audio: true,
          video: true,
        });
        // Immediately stop video tracks — zero GPU/CPU video overhead!
        for (const vTrack of displayStream.getVideoTracks()) {
          vTrack.stop();
          displayStream.removeTrack(vTrack);
        }
        if (displayStream.getAudioTracks().length > 0) {
          this.systemStream = displayStream;
          const sysSrc = this.audioCtx.createMediaStreamSource(displayStream);
          this.systemAnalyser = this.audioCtx.createAnalyser();
          this.systemAnalyser.fftSize = 256;
          sysSrc.connect(this.systemAnalyser);
          sysSrc.connect(mixGain);
          systemActive = true;
        }
      } catch (err) {
        this.callbacks.onStatusMessage(
          `System audio loopback unavailable (${err instanceof Error ? err.message : 'fallback to mic'}).`
        );
      }
    }

    // 2. Capture Microphone
    if (this.config.captureMicrophone) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        if (micStream.getAudioTracks().length > 0) {
          this.micStream = micStream;
          const micSrc = this.audioCtx.createMediaStreamSource(micStream);
          this.micAnalyser = this.audioCtx.createAnalyser();
          this.micAnalyser.fftSize = 256;
          micSrc.connect(this.micAnalyser);
          micSrc.connect(mixGain);
          micActive = true;
        }
      } catch (err) {
        this.callbacks.onStatusMessage(
          `Microphone access unavailable (${err instanceof Error ? err.message : 'check Windows privacy'}).`
        );
      }
    }

    if (!systemActive && !micActive) {
      await this.cleanupResources();
      throw new Error(
        'Could not open System Audio or Microphone. Enable at least one audio source and verify Windows audio permissions.'
      );
    }

    // 3. Full meeting recorder (saved locally on stop)
    this.fullChunks = [];
    if (this.config.recordFullAudio) {
      this.fullRecorder = new MediaRecorder(this.destination.stream, {
        mimeType: this.mimeType,
        audioBitsPerSecond: 32000,
      });
      this.fullRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          this.fullChunks.push(ev.data);
        }
      };
      this.fullRecorder.start(2000);
    }

    // 4. Start first low-bitrate chunk recorder (standalone valid WebM/Opus per speech window)
    this.isRunning = true;
    this.isPaused = false;
    this.startNewChunkRecorder();

    // 5. Start 100ms VAD & waveform loop
    this.tickTimer = window.setInterval(() => this.onVadTick(), 100);

    return { systemActive, micActive };
  }

  public setPaused(paused: boolean) {
    if (!this.isRunning) return;
    this.isPaused = paused;
    try {
      if (paused) {
        if (this.fullRecorder?.state === 'recording') this.fullRecorder.pause();
        if (this.chunkRecorder?.state === 'recording') this.chunkRecorder.pause();
      } else {
        if (this.fullRecorder?.state === 'paused') this.fullRecorder.resume();
        if (this.chunkRecorder?.state === 'paused') this.chunkRecorder.resume();
      }
    } catch {
      // ignore recorder state edge cases
    }
  }

  public async flushNow(): Promise<void> {
    if (!this.isRunning || this.isRotating) return;
    await this.rotateChunk(true);
  }

  public async stop(): Promise<{ fullAudioBase64?: string; ext: string }> {
    if (!this.isRunning) return { ext: 'webm' };
    this.isRunning = false;

    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    // Flush any remaining meaningful speech chunk
    await this.finalizeChunkRecorder(false);

    // Finalize full recording
    let fullAudioBase64: string | undefined;
    if (this.fullRecorder && this.fullRecorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        if (!this.fullRecorder) return resolve();
        this.fullRecorder.onstop = () => resolve();
        try {
          this.fullRecorder.stop();
        } catch {
          resolve();
        }
      });
    }

    if (this.fullChunks.length > 0) {
      const fullBlob = new Blob(this.fullChunks, { type: this.mimeType });
      if (fullBlob.size > 1000) {
        fullAudioBase64 = await blobToBase64(fullBlob);
      }
    }

    await this.cleanupResources();
    return { fullAudioBase64, ext: 'webm' };
  }

  private startNewChunkRecorder() {
    if (!this.destination) return;
    this.currentChunkBlobs = [];
    this.chunkWindowStartMs = Date.now();
    this.chunkSpeechMs = 0;
    this.continuousSilenceMs = 0;
    this.systemEnergyAccum = 0;
    this.micEnergyAccum = 0;

    const bitrate = Math.max(24, Math.min(64, this.config.chunkBitrateKbps || 32)) * 1000;
    this.chunkRecorder = new MediaRecorder(this.destination.stream, {
      mimeType: this.mimeType,
      audioBitsPerSecond: bitrate,
    });
    this.chunkRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.currentChunkBlobs.push(ev.data);
      }
    };
    this.chunkRecorder.start(500);
  }

  private computeRms(analyser: AnalyserNode | null): number {
    if (!analyser) return 0;
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) {
      sumSq += buf[i] * buf[i];
    }
    return Math.sqrt(sumSq / buf.length);
  }

  private computeSpeechBandEnergy(analyser: AnalyserNode | null): number {
    if (!analyser || !this.audioCtx) return 0;
    const freqData = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(freqData);
    // Focus on 250Hz - 3600Hz human vocal band
    const nyquist = this.audioCtx.sampleRate / 2;
    const binHz = nyquist / analyser.frequencyBinCount;
    const startBin = Math.max(1, Math.floor(250 / binHz));
    const endBin = Math.min(freqData.length - 1, Math.ceil(3600 / binHz));
    let sum = 0;
    let count = 0;
    for (let i = startBin; i <= endBin; i++) {
      sum += freqData[i] / 255;
      count++;
    }
    return count > 0 ? sum / count : 0;
  }

  private sampleWaveform(): number[] {
    const bars = 28;
    if (!this.mixAnalyser || this.isPaused) {
      return new Array(bars).fill(0.05);
    }
    const freq = new Uint8Array(this.mixAnalyser.frequencyBinCount);
    this.mixAnalyser.getByteFrequencyData(freq);
    const step = Math.max(1, Math.floor((freq.length * 0.65) / bars));
    const result: number[] = [];
    for (let i = 0; i < bars; i++) {
      const val = (freq[i * step] ?? 0) / 255;
      result.push(Math.max(0.06, Math.min(1, val * 1.45)));
    }
    return result;
  }

  private onVadTick() {
    if (!this.isRunning) return;

    if (this.isPaused) {
      this.callbacks.onMetrics({
        systemLevel: 0,
        micLevel: 0,
        combinedLevel: 0,
        isSpeaking: false,
        bufferedSpeechSec: this.chunkSpeechMs / 1000,
        waveform: new Array(28).fill(0.05),
      });
      return;
    }

    const sysRms = this.computeRms(this.systemAnalyser);
    const micRms = this.computeRms(this.micAnalyser);
    const mixRms = this.computeRms(this.mixAnalyser);
    const speechBand = this.computeSpeechBandEnergy(this.mixAnalyser);

    const threshold = this.config.vadThreshold || 0.015;
    const isSpeaking = mixRms >= threshold && speechBand >= 0.035;

    if (isSpeaking) {
      this.chunkSpeechMs += 100;
      this.continuousSilenceMs = 0;
      this.systemEnergyAccum += sysRms;
      this.micEnergyAccum += micRms;
    } else {
      this.continuousSilenceMs += 100;
    }

    this.callbacks.onMetrics({
      systemLevel: Math.min(1, sysRms * 7),
      micLevel: Math.min(1, micRms * 7),
      combinedLevel: Math.min(1, mixRms * 7),
      isSpeaking,
      bufferedSpeechSec: Math.round(this.chunkSpeechMs / 100) / 10,
      waveform: this.sampleWaveform(),
    });

    const elapsedWindowMs = Date.now() - this.chunkWindowStartMs;
    const targetSpeechMs = (this.config.chunkDurationSec || 22) * 1000;
    const isFastRealtime = targetSpeechMs <= 10_000;
    const minSpeechBeforePauseMs = isFastRealtime ? 2200 : Math.min(targetSpeechMs * 0.5, 10_000);

    if (this.isRotating) return;

    // Case A: Pre-Speech Rolling Reset — if 5s pass with no speech, reset silent buffer immediately
    // so we NEVER send long silent lead-ins that waste tokens & cause STT hallucinations!
    if (this.chunkSpeechMs < 400 && elapsedWindowMs >= 5000) {
      void this.rotateChunk(false);
      return;
    }

    // Case B: Enough speech accumulated + natural pause endpoint -> flush chunk!
    if (
      this.chunkSpeechMs >= minSpeechBeforePauseMs &&
      this.continuousSilenceMs >= (this.config.silenceEndpointMs || 2000)
    ) {
      void this.rotateChunk(false);
      return;
    }

    // Case C: Continuous speech reached target batch cap (or total window grew too long with scattered speech) -> flush chunk!
    if (
      this.chunkSpeechMs >= targetSpeechMs ||
      (this.chunkSpeechMs >= 1600 && elapsedWindowMs >= Math.max(targetSpeechMs + 12_000, 18_000))
    ) {
      void this.rotateChunk(false);
    }
  }

  private async rotateChunk(forceEmit: boolean) {
    if (this.isRotating || !this.isRunning) return;
    this.isRotating = true;
    try {
      await this.finalizeChunkRecorder(forceEmit);
      if (this.isRunning) {
        this.startNewChunkRecorder();
        if (this.isPaused && this.chunkRecorder?.state === 'recording') {
          this.chunkRecorder.pause();
        }
      }
    } finally {
      this.isRotating = false;
    }
  }

  private async finalizeChunkRecorder(forceEmit: boolean) {
    const rec = this.chunkRecorder;
    const speechMs = this.chunkSpeechMs;
    const windowSec = Math.max(1, Math.round((Date.now() - this.chunkWindowStartMs) / 1000));
    const sysEnergy = this.systemEnergyAccum;
    const micEnergy = this.micEnergyAccum;

    if (rec && rec.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
        try {
          rec.stop();
        } catch {
          resolve();
        }
      });
    }

    const blobs = this.currentChunkBlobs;
    this.currentChunkBlobs = [];

    // VAD Gate: drop pure silence or micro-noise (< 1.2s of speech) without calling any API!
    if (!forceEmit && speechMs < 1200) {
      this.callbacks.onSilenceSkipped(windowSec);
      return;
    }

    if (blobs.length === 0) return;
    const chunkBlob = new Blob(blobs, { type: this.mimeType });
    if (chunkBlob.size < 1200) return;

    let speakerHint: 'Meeting' | 'You' | 'Mixed' = 'Mixed';
    if (sysEnergy > micEnergy * 2.2) {
      speakerHint = 'Meeting';
    } else if (micEnergy > sysEnergy * 2.2) {
      speakerHint = 'You';
    }

    try {
      const audioBase64 = await blobToBase64(chunkBlob);
      this.callbacks.onSpeechChunkReady({
        audioBase64,
        mimeType: this.mimeType,
        durationSec: Math.max(2, Math.round(speechMs / 1000)),
        speakerHint,
      });
    } catch (err) {
      this.callbacks.onError(err instanceof Error ? err.message : String(err));
    }
  }

  private async cleanupResources() {
    for (const track of this.systemStream?.getTracks() ?? []) track.stop();
    for (const track of this.micStream?.getTracks() ?? []) track.stop();
    this.systemStream = null;
    this.micStream = null;
    this.systemAnalyser = null;
    this.micAnalyser = null;
    this.mixAnalyser = null;
    this.destination = null;
    this.fullRecorder = null;
    this.chunkRecorder = null;
    if (this.audioCtx) {
      try {
        await this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
    }
  }
}
