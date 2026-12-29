import type { MegaInput, MegaRobot } from './megaPhysics';

export type MegaAIDifficulty = 'facil' | 'normal' | 'pro';
export type MegaAIState = 'EVADE_EDGE' | 'ATTACK' | 'ALIGN' | 'SEARCH';

export interface MegaAIDifficultyProfile {
  reactionDelaySec: number;
  memoryDurationSec: number;
  evadeTurnSec: number;
  powerScale: number;
  turnScale: number;
}

export const MEGA_AI_PROFILES: Record<MegaAIDifficulty, MegaAIDifficultyProfile> = {
  facil: {
    reactionDelaySec: 0.2,
    memoryDurationSec: 0.9,
    evadeTurnSec: 0.42,
    powerScale: 0.82,
    turnScale: 0.78,
  },
  normal: {
    reactionDelaySec: 0.08,
    memoryDurationSec: 1.7,
    evadeTurnSec: 0.34,
    powerScale: 0.96,
    turnScale: 0.95,
  },
  pro: {
    reactionDelaySec: 0.02,
    memoryDurationSec: 2.6,
    evadeTurnSec: 0.28,
    powerScale: 1.08,
    turnScale: 1.15,
  },
};

let state: MegaAIState = 'SEARCH';
let stateTimer = 0;
let evadeDir: -1 | 1 = 1;
let lastSeenDir: -1 | 1 = 1;
let memoryTimer = 0;
let reactionTimer = 0;
let searchCycleTimer = 0;
let searchForwardPhase = false;

export function resetMegaAI(): void {
  state = 'SEARCH';
  stateTimer = 0;
  evadeDir = Math.random() < 0.5 ? -1 : 1;
  lastSeenDir = Math.random() < 0.5 ? -1 : 1;
  memoryTimer = 0;
  reactionTimer = 0;
  searchCycleTimer = 0;
  searchForwardPhase = false;
}

/**
 * IA competitiva limpia (4 estados: EVADE_EDGE, ATTACK, ALIGN, SEARCH).
 * Sin sabotajes ni cortes aleatorios de sensores. En contacto frontal mantiene
 * el empuje al máximo y confía en la regla de traba de torneo de 5s.
 */
export function updateMegaAI(
  ai: MegaRobot,
  dtSec: number,
  headOnLock: boolean,
  difficulty: MegaAIDifficulty = 'normal',
): MegaInput {
  const profile = MEGA_AI_PROFILES[difficulty];
  const out: MegaInput = {
    forward: false,
    backward: false,
    turnLeft: false,
    turnRight: false,
    speedScale: profile.powerScale,
    turnScale: profile.turnScale,
  };

  if (ai.detectsLeft) {
    lastSeenDir = -1;
    memoryTimer = profile.memoryDurationSec;
  } else if (ai.detectsRight) {
    lastSeenDir = 1;
    memoryTimer = profile.memoryDurationSec;
  } else if (ai.detectsFront) {
    memoryTimer = profile.memoryDurationSec;
  } else {
    memoryTimer = Math.max(0, memoryTimer - dtSec);
  }

  // 1. EVADE_EDGE (máxima prioridad)
  if (ai.leftIrOnWhite || ai.rightIrOnWhite) {
    if (state !== 'EVADE_EDGE') {
      state = 'EVADE_EDGE';
      stateTimer = 0.24 + profile.evadeTurnSec + Math.random() * 0.1;
      if (ai.leftIrOnWhite && !ai.rightIrOnWhite) evadeDir = 1;
      else if (ai.rightIrOnWhite && !ai.leftIrOnWhite) evadeDir = -1;
      else evadeDir = Math.random() < 0.5 ? -1 : 1;
    }
  }

  if (state === 'EVADE_EDGE') {
    stateTimer -= dtSec;
    if (stateTimer > profile.evadeTurnSec) {
      out.backward = true;
    } else if (stateTimer > 0) {
      out.turnLeft = evadeDir < 0;
      out.turnRight = evadeDir > 0;
    } else {
      state = 'SEARCH';
      searchCycleTimer = 0.35;
      searchForwardPhase = true;
    }
    return out;
  }

  // 2. ATTACK (contacto frontal pala-con-pala o sensor 0°): empuje máximo sostenido
  if (headOnLock || ai.detectsFront) {
    if (state !== 'ATTACK' && !headOnLock) {
      reactionTimer += dtSec;
      if (reactionTimer < profile.reactionDelaySec) return out;
    }
    state = 'ATTACK';
    reactionTimer = 0;
    out.forward = true;
    return out;
  }

  // 3. ALIGN (sensores laterales ±90°): pivote rápido hacia el rival
  if (ai.detectsLeft || ai.detectsRight) {
    if (state !== 'ALIGN') {
      reactionTimer += dtSec;
      if (reactionTimer < profile.reactionDelaySec) return out;
      state = 'ALIGN';
      reactionTimer = 0;
    }
    out.turnLeft = ai.detectsLeft;
    out.turnRight = ai.detectsRight;
    return out;
  }

  // 4. SEARCH (barrido hacia último avistamiento + patrullaje corto)
  state = 'SEARCH';
  reactionTimer = 0;
  searchCycleTimer -= dtSec;
  if (searchCycleTimer <= 0) {
    searchForwardPhase = !searchForwardPhase;
    searchCycleTimer = searchForwardPhase
      ? 0.45 + Math.random() * 0.2
      : 0.6 + Math.random() * 0.3;
    if (!searchForwardPhase && memoryTimer <= 0 && Math.random() < 0.35) {
      lastSeenDir = lastSeenDir === 1 ? -1 : 1;
    }
  }

  if (searchForwardPhase) {
    out.forward = true;
    if (memoryTimer > 0) {
      out.turnLeft = lastSeenDir < 0;
      out.turnRight = lastSeenDir > 0;
    }
  } else {
    out.turnLeft = lastSeenDir < 0;
    out.turnRight = lastSeenDir > 0;
  }

  return out;
}
