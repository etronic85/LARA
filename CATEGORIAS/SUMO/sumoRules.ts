import { formatMMSS } from '../../src/core';

export type SumoSide = 'player' | 'ai';

export type SumoPhase =
  | 'countdown'
  | 'fighting'
  | 'fault'
  | 'yuhkoh'
  | 'drawRestart'
  | 'matchOver';

export type StartFormation = 'facing' | 'parallel';

export const ROUND_DURATION_SEC = 180; // 3:00 por asalto
export const SAFETY_COUNTDOWN_SEC = 5; // 5 s de seguridad
export const STALL_LIMIT_SEC = 15; // 15 s sin contacto o trabados
export const YUHHOH_TO_WIN = 2; // Mejor de 3

export class SumoRules {
  phase: SumoPhase = 'countdown';
  countdownTimerSec = SAFETY_COUNTDOWN_SEC;
  goFlashSec = 0;
  roundTimeSec = ROUND_DURATION_SEC;
  noContactTimerSec = 0;
  stalemateTimerSec = 0;
  phasePauseSec = 0;

  yuhkoh: Record<SumoSide, number> = { player: 0, ai: 0 };
  faults: Record<SumoSide, number> = { player: 0, ai: 0 };
  lastWinner: SumoSide | null = null;
  lastReason = '';
  formation: StartFormation = 'parallel';

  resetMatch(): void {
    this.yuhkoh = { player: 0, ai: 0 };
    this.faults = { player: 0, ai: 0 };
    this.lastWinner = null;
    this.lastReason = '';
    this.startRound();
  }

  startRound(): void {
    this.phase = 'countdown';
    this.countdownTimerSec = SAFETY_COUNTDOWN_SEC;
    this.goFlashSec = 0;
    this.roundTimeSec = ROUND_DURATION_SEC;
    this.noContactTimerSec = 0;
    this.stalemateTimerSec = 0;
    this.phasePauseSec = 0;
  }

  toggleFormation(): StartFormation {
    this.formation = this.formation === 'facing' ? 'parallel' : 'facing';
    return this.formation;
  }

  registerFault(offender: SumoSide): { awardedYuhkoh: boolean; matchOver: boolean } {
    if (this.phase !== 'countdown') return { awardedYuhkoh: false, matchOver: false };
    this.faults[offender]++;
    const rival: SumoSide = offender === 'player' ? 'ai' : 'player';

    if (this.faults[offender] >= 2) {
      this.faults[offender] = 0;
      const matchOver = this.awardYuhkoh(rival, '2 faltas de salida');
      return { awardedYuhkoh: true, matchOver };
    }

    this.phase = 'fault';
    this.phasePauseSec = 1.6;
    this.lastReason = 'FALTA: LARGADA EN FALSO (1/2)';
    return { awardedYuhkoh: false, matchOver: false };
  }

  awardYuhkoh(winner: SumoSide, reason: string): boolean {
    this.yuhkoh[winner]++;
    this.lastWinner = winner;
    this.lastReason = reason;
    if (this.yuhkoh[winner] >= YUHHOH_TO_WIN) {
      this.phase = 'matchOver';
      return true;
    }
    this.phase = 'yuhkoh';
    this.phasePauseSec = 2.0;
    return false;
  }

  triggerDrawRestart(reason: string): void {
    this.lastWinner = null;
    this.lastReason = reason;
    this.phase = 'drawRestart';
    this.phasePauseSec = 1.8;
  }

  update(
    dtSec: number,
    playerMovedEarly: boolean,
    inContact: boolean,
    bothMovingSlow: boolean,
  ): { event: 'none' | 'startRound' | 'fight' | 'fault' | 'stall' | 'timeout' } {
    if (this.goFlashSec > 0) {
      this.goFlashSec = Math.max(0, this.goFlashSec - dtSec);
    }

    if (this.phase === 'countdown') {
      if (playerMovedEarly) {
        this.registerFault('player');
        return { event: 'fault' };
      }
      this.countdownTimerSec -= dtSec;
      if (this.countdownTimerSec <= 0) {
        this.countdownTimerSec = 0;
        this.phase = 'fighting';
        this.goFlashSec = 0.85;
        return { event: 'fight' };
      }
      return { event: 'none' };
    }

    if (this.phase === 'fault' || this.phase === 'yuhkoh' || this.phase === 'drawRestart') {
      this.phasePauseSec -= dtSec;
      if (this.phasePauseSec <= 0) {
        this.startRound();
        return { event: 'startRound' };
      }
      return { event: 'none' };
    }

    if (this.phase === 'fighting') {
      this.roundTimeSec = Math.max(0, this.roundTimeSec - dtSec);
      if (this.roundTimeSec <= 0) {
        this.triggerDrawRestart('TIEMPO AGOTADO (3:00)');
        return { event: 'timeout' };
      }

      if (inContact) {
        this.noContactTimerSec = 0;
        if (bothMovingSlow) {
          this.stalemateTimerSec += dtSec;
          if (this.stalemateTimerSec >= 5) {
            this.triggerDrawRestart('TRABA — REINICIO (5s)');
            return { event: 'stall' };
          }
        } else {
          this.stalemateTimerSec = Math.max(0, this.stalemateTimerSec - dtSec * 1.5);
        }
      } else {
        this.stalemateTimerSec = 0;
        this.noContactTimerSec += dtSec;
        if (this.noContactTimerSec >= STALL_LIMIT_SEC) {
          this.triggerDrawRestart('15s SIN CONTACTO');
          return { event: 'stall' };
        }
      }
    }

    return { event: 'none' };
  }
}

export function formatSumoClock(sec: number): string {
  return formatMMSS(sec, true);
}
