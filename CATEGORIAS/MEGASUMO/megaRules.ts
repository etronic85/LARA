export type MegaSide = 'player' | 'ai';
export type MegaFormation = 'opposite' | 'facing';
export type MegaPhase = 'countdown' | 'fighting' | 'yuhkoh' | 'drawRestart' | 'matchOver';

export const MEGA_ROUND_DURATION_SEC = 180;
export const MEGA_DEADLOCK_LIMIT_SEC = 5.0;
const NO_CONTACT_LIMIT_SEC = 15.0;

export class MegaRules {
  phase: MegaPhase = 'countdown';
  formation: MegaFormation = 'opposite';
  yuhkoh: Record<MegaSide, number> = { player: 0, ai: 0 };
  roundTimeSec = MEGA_ROUND_DURATION_SEC;
  countdownTimerSec = 3.0;
  phasePauseSec = 0;
  goFlashSec = 0;
  stalemateTimerSec = 0;
  noContactTimerSec = 0;
  lastWinner: MegaSide | null = null;
  lastReason = '';

  resetMatch(): void {
    this.yuhkoh.player = 0;
    this.yuhkoh.ai = 0;
    this.lastWinner = null;
    this.lastReason = '';
    this.startRound();
  }

  startRound(): void {
    this.phase = 'countdown';
    this.countdownTimerSec = 3.0;
    this.roundTimeSec = MEGA_ROUND_DURATION_SEC;
    this.stalemateTimerSec = 0;
    this.noContactTimerSec = 0;
    this.goFlashSec = 0;
    this.phasePauseSec = 0;
  }

  toggleFormation(): MegaFormation {
    this.formation = this.formation === 'opposite' ? 'facing' : 'opposite';
    return this.formation;
  }

  awardYuhkoh(winner: MegaSide, reason: string): boolean {
    this.yuhkoh[winner]++;
    this.lastWinner = winner;
    this.lastReason = reason;
    if (this.yuhkoh[winner] >= 2) {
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
    inContact: boolean,
    bothMovingSlow: boolean,
  ): { event: 'none' | 'startRound' | 'fight' | 'stall' | 'timeout' } {
    if (this.goFlashSec > 0) {
      this.goFlashSec = Math.max(0, this.goFlashSec - dtSec);
    }

    if (this.phase === 'countdown') {
      this.countdownTimerSec -= dtSec;
      if (this.countdownTimerSec <= 0) {
        this.countdownTimerSec = 0;
        this.phase = 'fighting';
        this.goFlashSec = 0.85;
        return { event: 'fight' };
      }
      return { event: 'none' };
    }

    if (this.phase === 'yuhkoh' || this.phase === 'drawRestart') {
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

      // Histéresis real en el timer de traba de 5s: nunca se resetea a 0 por 1 frame suelto
      if (inContact && bothMovingSlow) {
        this.noContactTimerSec = 0;
        this.stalemateTimerSec = Math.min(MEGA_DEADLOCK_LIMIT_SEC, this.stalemateTimerSec + dtSec);
        if (this.stalemateTimerSec >= MEGA_DEADLOCK_LIMIT_SEC) {
          this.triggerDrawRestart('TRABA — REINICIO (5s)');
          return { event: 'stall' };
        }
      } else {
        this.stalemateTimerSec = Math.max(0, this.stalemateTimerSec - dtSec * 2.0);
        if (!inContact) {
          this.noContactTimerSec += dtSec;
          if (this.noContactTimerSec >= NO_CONTACT_LIMIT_SEC) {
            this.triggerDrawRestart('15s SIN CONTACTO');
            return { event: 'stall' };
          }
        } else {
          this.noContactTimerSec = 0;
        }
      }
    }

    return { event: 'none' };
  }
}

export function formatMegaClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}
