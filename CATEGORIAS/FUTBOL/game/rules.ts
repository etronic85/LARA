import {
  GOAL_CELEBRATION_SEC,
  KICKOFF_COUNTDOWN_SEC,
  MATCH_DURATION_HALF_SEC,
  MATCH_DURATION_SHORT_HALF_SEC,
  PASSIVE_AREA_LIMIT_SEC,
  PASSIVE_AREA_WARNING_SEC,
  formatMMSS,
  type FieldSurfaceMode,
  type MatchDurationOption,
  type MatchPhase,
  type MatchSnapshot,
  type PassiveAreaWarning,
  type RobotStateSnapshot,
  type TeamId,
} from '../../../src/core';

// Matter.js expresa velocidad en px/tick (~60 Hz); 0.75 px/tick ≈ 45 px/s.
const PASSIVE_LOW_SPEED_PX_PER_TICK = 0.75;
const PASSIVE_RESET_RATE = 4.0;
const PASSIVE_ACTIVE_DECAY_RATE = 0.5;

export type MatchRulesEvent =
  | 'none'
  | 'kickoff_done'
  | 'halftime'
  | 'gameover'
  | 'kickoff_expired';

/**
 * Formatea una duración en segundos como reloj `M:SS` (p. ej. `3:00`, `0:09`).
 */
export function formatClock(seconds: number): string {
  return formatMMSS(seconds, false);
}

export class MatchRules {
  private durationOption: MatchDurationOption;
  private phase: MatchPhase = 'menu';
  private half: 1 | 2 = 1;
  private timeRemainingSec: number;
  private score: Record<TeamId, number> = { home: 0, away: 0 };
  private kickoffTeam: TeamId = 'home';
  private kickoffTimerSec: number = KICKOFF_COUNTDOWN_SEC;
  private kickoffTouched = false;
  private goalBannerTimer = 0;
  private lastGoalTeam: TeamId | null = null;
  private passiveTrackers: Map<string, PassiveAreaWarning> = new Map();

  constructor(durationOption: MatchDurationOption = 'full') {
    this.durationOption = durationOption;
    this.timeRemainingSec = this.getHalfDurationSec();
  }

  private getHalfDurationSec(): number {
    return this.durationOption === 'short'
      ? MATCH_DURATION_SHORT_HALF_SEC
      : MATCH_DURATION_HALF_SEC;
  }

  private resetPassiveTrackers(): void {
    this.passiveTrackers.clear();
  }

  private enterKickoff(team: TeamId): void {
    this.phase = 'kickoff';
    this.kickoffTeam = team;
    this.kickoffTimerSec = KICKOFF_COUNTDOWN_SEC;
    this.kickoffTouched = false;
    this.goalBannerTimer = 0;
    this.resetPassiveTrackers();
  }

  setDurationOption(option: MatchDurationOption): void {
    this.durationOption = option;
    if (this.phase === 'menu') {
      this.timeRemainingSec = this.getHalfDurationSec();
    }
  }

  getDurationOption(): MatchDurationOption {
    return this.durationOption;
  }

  startMatch(): void {
    this.score = { home: 0, away: 0 };
    this.half = 1;
    this.timeRemainingSec = this.getHalfDurationSec();
    this.lastGoalTeam = null;
    this.enterKickoff('home');
  }

  startSecondHalf(): void {
    this.half = 2;
    this.timeRemainingSec = this.getHalfDurationSec();
    this.lastGoalTeam = null;
    this.enterKickoff('away');
  }

  resetToMenu(): void {
    this.phase = 'menu';
    this.half = 1;
    this.timeRemainingSec = this.getHalfDurationSec();
    this.score = { home: 0, away: 0 };
    this.kickoffTeam = 'home';
    this.kickoffTimerSec = KICKOFF_COUNTDOWN_SEC;
    this.kickoffTouched = false;
    this.goalBannerTimer = 0;
    this.lastGoalTeam = null;
    this.resetPassiveTrackers();
  }

  registerBallTouch(team: TeamId): void {
    if (this.phase !== 'kickoff') return;
    if (team !== this.kickoffTeam && this.kickoffTimerSec > 0) {
      return;
    }
    this.kickoffTouched = true;
    this.phase = 'playing';
  }

  registerGoal(scoringTeam: TeamId): void {
    if (this.phase !== 'playing' && this.phase !== 'kickoff') return;
    this.score[scoringTeam] += 1;
    this.lastGoalTeam = scoringTeam;
    this.phase = 'goal';
    this.goalBannerTimer = GOAL_CELEBRATION_SEC;
    this.resetPassiveTrackers();
  }

  isTeamRestrictedToOwnArea(team: TeamId): boolean {
    return (
      this.phase === 'kickoff' &&
      !this.kickoffTouched &&
      this.kickoffTimerSec > 0 &&
      team !== this.kickoffTeam
    );
  }

  isPassiveWarningActive(robotId: string): boolean {
    return this.passiveTrackers.get(robotId)?.active ?? false;
  }

  private updatePassiveTrackers(
    dtSec: number,
    robots: RobotStateSnapshot[],
  ): void {
    const seen = new Set<string>();

    for (const robot of robots) {
      seen.add(robot.id);
      const existing = this.passiveTrackers.get(robot.id) ?? {
        team: robot.team,
        robotId: robot.id,
        elapsedSec: 0,
        active: false,
      };

      existing.team = robot.team;
      const speed = Math.hypot(robot.vx, robot.vy);
      const isPassive =
        robot.inOwnPenaltyArea &&
        !robot.hasBall &&
        speed < PASSIVE_LOW_SPEED_PX_PER_TICK;

      if (!robot.inOwnPenaltyArea) {
        existing.elapsedSec = Math.max(
          0,
          existing.elapsedSec - dtSec * PASSIVE_RESET_RATE,
        );
      } else if (isPassive) {
        existing.elapsedSec = Math.min(
          PASSIVE_AREA_LIMIT_SEC,
          existing.elapsedSec + dtSec,
        );
      } else {
        existing.elapsedSec = Math.max(
          0,
          existing.elapsedSec - dtSec * PASSIVE_ACTIVE_DECAY_RATE,
        );
      }

      existing.active = existing.elapsedSec >= PASSIVE_AREA_WARNING_SEC;
      this.passiveTrackers.set(robot.id, existing);
    }

    for (const id of this.passiveTrackers.keys()) {
      if (!seen.has(id)) {
        this.passiveTrackers.delete(id);
      }
    }
  }

  update(
    dtSec: number,
    robots: RobotStateSnapshot[],
  ): { event: MatchRulesEvent } {
    if (this.phase === 'menu' || this.phase === 'halftime' || this.phase === 'gameover') {
      return { event: 'none' };
    }

    if (this.phase === 'goal') {
      this.goalBannerTimer = Math.max(0, this.goalBannerTimer - dtSec);
      if (this.goalBannerTimer <= 0) {
        const concedingTeam: TeamId =
          this.lastGoalTeam === 'home' ? 'away' : 'home';
        this.enterKickoff(concedingTeam);
        return { event: 'kickoff_done' };
      }
      return { event: 'none' };
    }

    if (this.phase === 'kickoff') {
      this.kickoffTimerSec = Math.max(0, this.kickoffTimerSec - dtSec);
      if (this.kickoffTimerSec <= 0 && !this.kickoffTouched) {
        this.kickoffTouched = true;
        this.phase = 'playing';
        return { event: 'kickoff_expired' };
      }
      return { event: 'none' };
    }

    // phase === 'playing'
    this.timeRemainingSec = Math.max(0, this.timeRemainingSec - dtSec);
    this.updatePassiveTrackers(dtSec, robots);

    if (this.timeRemainingSec <= 0) {
      this.resetPassiveTrackers();
      if (this.half === 1) {
        this.phase = 'halftime';
        return { event: 'halftime' };
      }
      this.phase = 'gameover';
      return { event: 'gameover' };
    }

    return { event: 'none' };
  }

  getPassiveWarnings(): PassiveAreaWarning[] {
    return Array.from(this.passiveTrackers.values()).map((w) => ({ ...w }));
  }

  getPhase(): MatchPhase {
    return this.phase;
  }

  getSnapshot(extras: {
    surfaceMode: FieldSurfaceMode;
    controlledRobotId: string;
    shotChargeRatio: number;
    turboCooldownRatio: number;
  }): MatchSnapshot {
    return {
      phase: this.phase,
      half: this.half,
      timeRemainingSec: this.timeRemainingSec,
      score: { ...this.score },
      kickoffTeam: this.kickoffTeam,
      kickoffTimerSec: this.kickoffTimerSec,
      kickoffTouched: this.kickoffTouched,
      surfaceMode: extras.surfaceMode,
      durationOption: this.durationOption,
      passiveWarnings: this.getPassiveWarnings(),
      controlledRobotId: extras.controlledRobotId,
      shotChargeRatio: extras.shotChargeRatio,
      turboCooldownRatio: extras.turboCooldownRatio,
      lastGoalTeam: this.lastGoalTeam,
      lastGoalBannerTimer: this.goalBannerTimer,
    };
  }
}
