export type TeamId = 'home' | 'away';

export type FieldSurfaceMode = 'matteBlack' | 'retroGreen';

export type MatchPhase =
  | 'menu'
  | 'kickoff'
  | 'playing'
  | 'goal'
  | 'halftime'
  | 'gameover';

export type MatchDurationOption = 'full' | 'short';

export type RobotRole = 'striker' | 'defender';

export interface Vec2 {
  x: number;
  y: number;
}

export interface RobotAIInput {
  moveX: number; // -1..1
  moveY: number; // -1..1
  aimAngle?: number;
  pass?: boolean;
  shoot?: boolean;
  shootPower?: number; // 0..1
  turbo?: boolean;
}

export interface RobotStateSnapshot {
  id: string;
  team: TeamId;
  role: RobotRole;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  isControlled: boolean;
  turboCooldownRatio: number; // 0 = listo, 1 = en enfriamiento total
  turboActive: boolean;
  hasBall: boolean;
  inOwnPenaltyArea: boolean;
}

export interface BallStateSnapshot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  // Altura 3D opcional (en unidades de mundo Three.js; y = 0 es el piso)
  z?: number;
  vz?: number;
}

export interface FieldBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  homeGoalYMin: number;
  homeGoalYMax: number;
  awayGoalYMin: number;
  awayGoalYMax: number;
}

export interface GameStateForAI {
  phase: MatchPhase;
  half: 1 | 2;
  timeRemainingSec: number;
  kickoffTeam: TeamId;
  kickoffTimerSec: number;
  score: Record<TeamId, number>;
  ball: BallStateSnapshot;
  robots: RobotStateSnapshot[];
  field: FieldBounds;
}

export interface PassiveAreaWarning {
  team: TeamId;
  robotId: string;
  elapsedSec: number;
  active: boolean;
}

export interface MatchSnapshot {
  phase: MatchPhase;
  half: 1 | 2;
  timeRemainingSec: number;
  score: Record<TeamId, number>;
  kickoffTeam: TeamId;
  kickoffTimerSec: number;
  kickoffTouched: boolean;
  surfaceMode: FieldSurfaceMode;
  durationOption: MatchDurationOption;
  passiveWarnings: PassiveAreaWarning[];
  controlledRobotId: string | null;
  shotChargeRatio: number; // 0..1
  turboCooldownRatio: number; // 0..1
  lastGoalTeam: TeamId | null;
  lastGoalBannerTimer: number;
}

export interface RobotConfig {
  id: string;
  team: TeamId;
  role: RobotRole;
  spawnX: number;
  spawnY: number;
  spawnAngle: number;
  isControlled: boolean;
}

export interface GoalEvent {
  scoringTeam: TeamId;
  half: 1 | 2;
  timeRemainingSec: number;
  score: Record<TeamId, number>;
}

/**
 * Eventos puros emitidos por el motor de física (`src/core/`) para que
 * `src/vfx/`, audio y reglas los consuman desde afuera en `src/main.ts`.
 */
export type PhysicsEvent =
  | {
      type: 'collision';
      point: Vec2;
      force: number;
      entityA: string;
      entityB: string;
      isWallImpact: boolean;
      kind: 'ball' | 'robot' | 'wall';
    }
  | {
      type: 'motion';
      entityId: string;
      x: number;
      y: number;
      angle: number;
      speed: number;
      acceleration: number;
      angularVelocity: number;
      turboActive: boolean;
    }
  | {
      type: 'ballTouch';
      team: TeamId;
    }
  | {
      type: 'goal';
      scoringTeam: TeamId;
    };
