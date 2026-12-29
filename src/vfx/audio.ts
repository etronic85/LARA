export const COLLISION_COOLDOWN_MS = 200;
export const MIN_IMPACT_SPEED = 1.8;

export type CollisionSoundKind = 'ball' | 'robot' | 'wall';

interface AudioContextWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

const MAX_COLLISION_SPEED = 22;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function normalizePairKey(pairKey: string): string {
  const parts = pairKey
    .split(':')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length <= 1) {
    return parts[0] ?? pairKey;
  }

  return parts.sort((a, b) => a.localeCompare(b)).join(':');
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const audioWindow = window as AudioContextWindow;
  return window.AudioContext ?? audioWindow.webkitAudioContext ?? null;
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * Synthesized retro arcade audio engine using pure Web Audio API.
 * Enforces per-pair collision cooldowns and minimum impact speed thresholds
 * to prevent repeated beeps or audio clipping during sustained contacts.
 */
export class GameAudio {
  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private disposed = false;
  private readonly lastCollisionTimeMs = new Map<string, number>();

  /**
   * Creates or resumes the AudioContext. Call on the first user gesture
   * (click, touch, or keydown) to satisfy browser autoplay policies.
   */
  public unlock(): void {
    if (this.disposed) {
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore resume errors when blocked by browser gesture policies.
      });
    }
  }

  /**
   * Plays a subtle low-frequency collision thud if the impact speed exceeds
   * MIN_IMPACT_SPEED and the normalized pair key is outside COLLISION_COOLDOWN_MS.
   * Returns true if the sound was triggered, false otherwise.
   */
  public playCollision(
    pairKey: string,
    relativeSpeed: number,
    kind: CollisionSoundKind = 'ball',
  ): boolean {
    if (this.disposed || this.muted) {
      return false;
    }

    if (!Number.isFinite(relativeSpeed) || relativeSpeed < MIN_IMPACT_SPEED) {
      return false;
    }

    const normalizedKey = normalizePairKey(pairKey);
    const currentTime = nowMs();
    const lastTime = this.lastCollisionTimeMs.get(normalizedKey);
    if (lastTime !== undefined && currentTime - lastTime < COLLISION_COOLDOWN_MS) {
      return false;
    }

    const ctx = this.ensureContext();
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') {
      return false;
    }

    this.lastCollisionTimeMs.set(normalizedKey, currentTime);

    const intensity = clamp(
      (relativeSpeed - MIN_IMPACT_SPEED) / (MAX_COLLISION_SPEED - MIN_IMPACT_SPEED),
      0.1,
      1,
    );

    const startTime = ctx.currentTime;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();

    if (kind === 'wall') {
      oscillator.type = 'sine';
      const baseFreq = 92 + intensity * 38;
      oscillator.frequency.setValueAtTime(baseFreq, startTime);
      oscillator.frequency.exponentialRampToValueAtTime(48, startTime + 0.065);
      const peakGain = 0.06 + intensity * 0.14;
      envelope.gain.setValueAtTime(0.0001, startTime);
      envelope.gain.linearRampToValueAtTime(peakGain, startTime + 0.005);
      envelope.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.075);
      oscillator.connect(envelope);
      envelope.connect(master);
      oscillator.start(startTime);
      oscillator.stop(startTime + 0.085);
      return true;
    }

    if (kind === 'robot') {
      oscillator.type = 'triangle';
      const baseFreq = 120 + intensity * 48;
      oscillator.frequency.setValueAtTime(baseFreq, startTime);
      oscillator.frequency.exponentialRampToValueAtTime(58, startTime + 0.07);
      const peakGain = 0.05 + intensity * 0.12;
      envelope.gain.setValueAtTime(0.0001, startTime);
      envelope.gain.linearRampToValueAtTime(peakGain, startTime + 0.005);
      envelope.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.08);
      oscillator.connect(envelope);
      envelope.connect(master);
      oscillator.start(startTime);
      oscillator.stop(startTime + 0.09);
      return true;
    }

    // Default: ball impact
    oscillator.type = 'triangle';
    const baseFreq = 165 + intensity * 55;
    oscillator.frequency.setValueAtTime(baseFreq, startTime);
    oscillator.frequency.exponentialRampToValueAtTime(72, startTime + 0.08);
    const peakGain = 0.065 + intensity * 0.15;
    envelope.gain.setValueAtTime(0.0001, startTime);
    envelope.gain.linearRampToValueAtTime(peakGain, startTime + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.09);
    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(startTime);
    oscillator.stop(startTime + 0.1);
    return true;
  }

  /**
   * Plays a short punchy thump for a pass or shot.
   */
  public playKick(powerRatio: number): void {
    if (this.disposed || this.muted) {
      return;
    }

    const ctx = this.ensureContext();
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') {
      return;
    }

    const power = clamp(Number.isFinite(powerRatio) ? powerRatio : 0.5, 0.15, 1);
    const startTime = ctx.currentTime;

    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();

    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(190 + power * 90, startTime);
    oscillator.frequency.exponentialRampToValueAtTime(52, startTime + 0.095);

    const peakGain = 0.1 + power * 0.16;
    envelope.gain.setValueAtTime(0.0001, startTime);
    envelope.gain.linearRampToValueAtTime(peakGain, startTime + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.11);

    oscillator.connect(envelope);
    envelope.connect(master);

    oscillator.start(startTime);
    oscillator.stop(startTime + 0.12);
  }

  /**
   * Plays a short 3-note ascending retro goal fanfare.
   */
  public playGoal(): void {
    if (this.disposed || this.muted) {
      return;
    }

    const ctx = this.ensureContext();
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') {
      return;
    }

    const notes: ReadonlyArray<{ frequency: number; offset: number; duration: number }> = [
      { frequency: 392.0, offset: 0.0, duration: 0.11 }, // G4
      { frequency: 523.25, offset: 0.1, duration: 0.11 }, // C5
      { frequency: 659.25, offset: 0.2, duration: 0.22 }, // E5
    ];

    const baseTime = ctx.currentTime;

    for (const note of notes) {
      const startTime = baseTime + note.offset;
      const endTime = startTime + note.duration;

      const oscillator = ctx.createOscillator();
      const envelope = ctx.createGain();

      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(note.frequency, startTime);

      envelope.gain.setValueAtTime(0.0001, startTime);
      envelope.gain.linearRampToValueAtTime(0.16, startTime + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.0001, endTime);

      oscillator.connect(envelope);
      envelope.connect(master);

      oscillator.start(startTime);
      oscillator.stop(endTime + 0.015);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.context) {
      const targetGain = muted ? 0 : 0.7;
      this.masterGain.gain.setTargetAtTime(targetGain, this.context.currentTime, 0.015);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.lastCollisionTimeMs.clear();

    const ctx = this.context;
    this.context = null;
    this.masterGain = null;

    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {
        // Ignore close errors during teardown.
      });
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.context) {
      return this.context;
    }

    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
      return null;
    }

    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.7;
      master.connect(ctx.destination);
      this.context = ctx;
      this.masterGain = master;
      return ctx;
    } catch {
      return null;
    }
  }
}
