import type { MegaInput, MegaRobot } from './megaPhysics';

export type MegaPlayerMode = 'manual' | 'auto';
export type EdgeAction = 'left' | 'right' | 'random';
export type SideAction = 'turn' | 'ignore';
export type SearchStrategy = 'right' | 'left' | 'patrol';
export type MegaAutoBadge = 'BORDE' | 'ATAQUE' | 'GIRA IZQ' | 'GIRA DER' | 'BUSCA';

export interface MegaPlayerAutoConfig {
  edgeAction: EdgeAction;
  edgeReverseMs: number;
  edgeTurnMs: number;
  attackSpeedPct: number;
  sideAction: SideAction;
  searchStrategy: SearchStrategy;
  searchSpeedPct: number;
}

export const MEGA_AUTO_PRESETS: Record<'basico' | 'agresivo', MegaPlayerAutoConfig> = {
  basico: {
    edgeAction: 'random',
    edgeReverseMs: 350,
    edgeTurnMs: 350,
    attackSpeedPct: 100,
    sideAction: 'turn',
    searchStrategy: 'right',
    searchSpeedPct: 60,
  },
  agresivo: {
    edgeAction: 'random',
    edgeReverseMs: 220,
    edgeTurnMs: 260,
    attackSpeedPct: 100,
    sideAction: 'turn',
    searchStrategy: 'patrol',
    searchSpeedPct: 85,
  },
};

export class MegaPlayerAutoController {
  readonly config: MegaPlayerAutoConfig = { ...MEGA_AUTO_PRESETS.basico };

  private edgeTimerSec = 0;
  private edgeTurnDir: -1 | 1 = 1;
  private patrolTimerSec = 0;
  private patrolForward = false;

  reset(): void {
    this.edgeTimerSec = 0;
    this.edgeTurnDir = 1;
    this.patrolTimerSec = 0;
    this.patrolForward = false;
  }

  update(
    robot: MegaRobot,
    dtSec: number,
    headOnLock = false,
  ): { input: MegaInput; badge: MegaAutoBadge } {
    const cfg = this.config;
    const revSec = cfg.edgeReverseMs / 1000;
    const turnSec = cfg.edgeTurnMs / 1000;

    if (robot.leftIrOnWhite || robot.rightIrOnWhite) {
      if (this.edgeTimerSec <= 0) {
        this.edgeTimerSec = revSec + turnSec;
        if (cfg.edgeAction === 'left') this.edgeTurnDir = -1;
        else if (cfg.edgeAction === 'right') this.edgeTurnDir = 1;
        else this.edgeTurnDir = Math.random() < 0.5 ? -1 : 1;
      }
    }

    if (this.edgeTimerSec > 0) {
      this.edgeTimerSec = Math.max(0, this.edgeTimerSec - dtSec);
      const isReversing = this.edgeTimerSec > turnSec;
      return {
        badge: 'BORDE',
        input: {
          forward: false,
          backward: isReversing,
          turnLeft: !isReversing && this.edgeTurnDir < 0,
          turnRight: !isReversing && this.edgeTurnDir > 0,
          speedScale: 0.9,
        },
      };
    }

    if (headOnLock || robot.detectsFront) {
      return {
        badge: 'ATAQUE',
        input: {
          forward: true,
          backward: false,
          turnLeft: false,
          turnRight: false,
          speedScale: cfg.attackSpeedPct / 100,
        },
      };
    }

    if (cfg.sideAction === 'turn' && (robot.detectsLeft || robot.detectsRight)) {
      const turnLeft = robot.detectsLeft;
      return {
        badge: turnLeft ? 'GIRA IZQ' : 'GIRA DER',
        input: {
          forward: false,
          backward: false,
          turnLeft,
          turnRight: !turnLeft,
          speedScale: 1.0,
        },
      };
    }

    const speedScale = cfg.searchSpeedPct / 100;
    if (cfg.searchStrategy === 'left') {
      return {
        badge: 'BUSCA',
        input: { forward: false, backward: false, turnLeft: true, turnRight: false, speedScale },
      };
    }
    if (cfg.searchStrategy === 'right') {
      return {
        badge: 'BUSCA',
        input: { forward: false, backward: false, turnLeft: false, turnRight: true, speedScale },
      };
    }

    this.patrolTimerSec -= dtSec;
    if (this.patrolTimerSec <= 0) {
      this.patrolForward = !this.patrolForward;
      this.patrolTimerSec = this.patrolForward ? 0.5 : 0.65;
    }
    return {
      badge: 'BUSCA',
      input: {
        forward: this.patrolForward,
        backward: false,
        turnLeft: false,
        turnRight: !this.patrolForward,
        speedScale,
      },
    };
  }
}
