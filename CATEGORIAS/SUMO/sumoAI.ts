import type { SumoInput, SumoRobot } from './sumoPhysics';

export type SumoAIDifficulty = 'facil' | 'normal' | 'pro';
export type SumoAIState = 'EVADE_EDGE' | 'ATTACK' | 'ALIGN' | 'SEARCH';

interface DifficultyProfile {
  reactionDelaySec: number;
  memoryDurationSec: number;
  evadeTurnSec: number;
}

const PROFILES: Record<SumoAIDifficulty, DifficultyProfile> = {
  facil: {
    reactionDelaySec: 0.22,
    memoryDurationSec: 0.85,
    evadeTurnSec: 0.44,
  },
  normal: {
    reactionDelaySec: 0.09,
    memoryDurationSec: 1.65,
    evadeTurnSec: 0.36,
  },
  pro: {
    reactionDelaySec: 0.025,
    memoryDurationSec: 2.6,
    evadeTurnSec: 0.3,
  },
};

let state: SumoAIState = 'SEARCH';
let stateTimer = 0;
let evadeDir: -1 | 1 = 1;
let lastSeenDir: -1 | 1 = 1;
let memoryTimer = 0;
let reactionTimer = 0;
let searchCycleTimer = 0;
let searchForwardPhase = false;

export function resetSumoAI(): void {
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
 * IA competitiva basada en FSM que juega 100% limpio:
 * utiliza únicamente los propios sensores de distancia (`detectsFront`, `detectsLeft`, `detectsRight`)
 * y los sensores IR de borde (`leftIrOnWhite`, `rightIrOnWhite`), sin leer la posición del jugador.
 */
export function updateSumoAI(
  ai: SumoRobot,
  dtSec: number,
  headOnLock: boolean,
  difficulty: SumoAIDifficulty = 'normal',
): SumoInput {
  const profile = PROFILES[difficulty];
  const out: SumoInput = {
    forward: false,
    backward: false,
    turnLeft: false,
    turnRight: false,
  };

  // Actualizar memoria de último avistamiento (solo desde sensores propios)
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

  // 1. EVADE_EDGE (máxima prioridad: supervivencia en borde blanco)
  if (ai.leftIrOnWhite || ai.rightIrOnWhite) {
    if (state !== 'EVADE_EDGE') {
      state = 'EVADE_EDGE';
      stateTimer = 0.22 + profile.evadeTurnSec + Math.random() * 0.12;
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

  // 2. ATTACK (choque frontal pala-con-pala o sensor frontal 0°): mantener empuje a fondo
  // (El empate se resuelve exclusivamente por la regla de traba de torneo de 5s)
  if (headOnLock || ai.detectsFront) {
    if (state !== 'ATTACK' && !headOnLock) {
      reactionTimer += dtSec;
      if (reactionTimer < profile.reactionDelaySec) {
        return out;
      }
      state = 'ATTACK';
      reactionTimer = 0;
    } else {
      state = 'ATTACK';
      reactionTimer = 0;
    }
    out.forward = true;
    return out;
  }

  // 4. ALIGN (sensores laterales ±90°): pivote rápido en el lugar para encarar
  if (ai.detectsLeft || ai.detectsRight) {
    if (state !== 'ALIGN') {
      reactionTimer += dtSec;
      if (reactionTimer < profile.reactionDelaySec) {
        return out;
      }
      state = 'ALIGN';
      reactionTimer = 0;
    }
    if (ai.detectsLeft) out.turnLeft = true;
    else out.turnRight = true;
    return out;
  }

  // 5. SEARCH (búsqueda inteligente: barrido hacia último avistamiento + patrullaje corto)
  state = 'SEARCH';
  reactionTimer = 0;
  searchCycleTimer -= dtSec;
  if (searchCycleTimer <= 0) {
    searchForwardPhase = !searchForwardPhase;
    searchCycleTimer = searchForwardPhase
      ? 0.42 + Math.random() * 0.22
      : 0.65 + Math.random() * 0.35;
    if (!searchForwardPhase && memoryTimer <= 0 && Math.random() < 0.35) {
      lastSeenDir = lastSeenDir === 1 ? -1 : 1;
    }
  }

  if (searchForwardPhase) {
    out.forward = true;
    // Curva suave durante el patrullaje para cubrir más área del dohyo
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
