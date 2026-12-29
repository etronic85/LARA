import { formatMMSSHundredths } from '../../src/core';

export type RacePhase = 'lights' | 'go' | 'racing' | 'falseStart' | 'finished';
export type TrafficLightState = 'red' | 'amber' | 'green' | 'off';

export const TOTAL_LAPS = 3;

const RED_DURATION_SEC = 0.85;
const AMBER_DURATION_SEC = 0.85;
const GREEN_VISIBLE_SEC = 0.9;

/**
 * Reglas de largada con semáforo clásico de 3 luces (Rojo -> Naranja -> Verde),
 * detección de largada en falso, contador de vueltas y tiempo de reacción.
 */
export class RacingRules {
  phase: RacePhase = 'lights';
  lightState: TrafficLightState = 'red';
  reactionTimeSec: number | null = null;
  lap = 1;
  lapTimeSec = 0;
  bestLapSec: number | null = null;
  totalTimeSec = 0;
  private timerSec = 0;
  private greenHoldSec = 0;
  private initialBeepPending = false;

  startSequence(): void {
    this.phase = 'lights';
    this.lightState = 'red';
    this.reactionTimeSec = null;
    this.lap = 1;
    this.lapTimeSec = 0;
    this.bestLapSec = null;
    this.totalTimeSec = 0;
    this.timerSec = 0;
    this.greenHoldSec = 0;
    this.initialBeepPending = true;
  }

  /** Modo directo sin semáforo: el cronómetro arranca recién al pulsar acelerar. */
  startWithoutLights(): void {
    this.phase = 'go';
    this.lightState = 'off';
    this.reactionTimeSec = null;
    this.lap = 1;
    this.lapTimeSec = 0;
    this.bestLapSec = null;
    this.totalTimeSec = 0;
    this.timerSec = 0;
    this.greenHoldSec = 0;
    this.initialBeepPending = false;
  }

  update(dtSec: number, throttlePressed: boolean): { event: 'none' | 'beep' | 'go' | 'falseStart' } {
    if (this.phase === 'lights') {
      if (throttlePressed) {
        this.phase = 'falseStart';
        this.timerSec = 0;
        return { event: 'falseStart' };
      }

      if (this.initialBeepPending) {
        this.initialBeepPending = false;
        return { event: 'beep' };
      }

      this.timerSec += dtSec;
      if (this.lightState === 'red' && this.timerSec >= RED_DURATION_SEC) {
        this.lightState = 'amber';
        this.timerSec = 0;
        return { event: 'beep' };
      }
      if (this.lightState === 'amber' && this.timerSec >= AMBER_DURATION_SEC) {
        this.lightState = 'green';
        this.phase = 'go';
        this.timerSec = 0;
        this.greenHoldSec = GREEN_VISIBLE_SEC;
        return { event: 'go' };
      }
      return { event: 'none' };
    }

    if (this.greenHoldSec > 0) {
      this.greenHoldSec = Math.max(0, this.greenHoldSec - dtSec);
      if (this.greenHoldSec === 0 && this.lightState === 'green') {
        this.lightState = 'off';
      }
    }

    if (this.phase === 'go') {
      this.timerSec += dtSec;
      if (throttlePressed) {
        this.reactionTimeSec = this.timerSec;
        this.phase = 'racing';
      }
      return { event: 'none' };
    }

    if (this.phase === 'racing') {
      this.lapTimeSec += dtSec;
      this.totalTimeSec += dtSec;
      return { event: 'none' };
    }

    return { event: 'none' };
  }

  registerLap(): void {
    if (this.phase !== 'racing') return;
    if (this.bestLapSec === null || this.lapTimeSec < this.bestLapSec) {
      this.bestLapSec = this.lapTimeSec;
    }
    this.lapTimeSec = 0;
    if (this.lap >= TOTAL_LAPS) {
      this.phase = 'finished';
    } else {
      this.lap++;
    }
  }

  canDrive(): boolean {
    return this.phase === 'go' || this.phase === 'racing';
  }
}

export function formatLapTime(sec: number): string {
  return formatMMSSHundredths(sec);
}
