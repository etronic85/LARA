import {
  BALL_RADIUS_PX,
  PENALTY_AREA_HEIGHT_PX,
  PENALTY_AREA_WIDTH_PX,
  PHYSICS_FIXED_DT,
  ROBOT_WIDTH_PX,
  type FieldBounds,
  type GameStateForAI,
  type RobotAIInput,
  type RobotRole,
  type RobotStateSnapshot,
  type TeamId,
} from '../../../src/core';

const ARRIVAL_RADIUS_PX = 24;
const APPROACH_OFFSET_PX = ROBOT_WIDTH_PX * 0.62 + BALL_RADIUS_PX;
const SHOOT_DISTANCE_PX = 360;
const PASS_PRESSURE_DISTANCE_PX = 105;
const DEFENSIVE_THIRD_RATIO = 0.36;
const TURBO_MIN_DISTANCE_PX = 175;
const PASSIVE_ESCAPE_SPEED = 0.85; // ~51 px/s en escala Matter.js (60 Hz)
const PASSIVE_AREA_ACTIVE_EXIT_SEC = 2.0; // Regla 6.2.2 bis: salir antes del aviso

// Separación suave entre compañeros
const TEAMMATE_SEPARATION_DIST_PX = 115;
const TEAMMATE_SEPARATION_STRENGTH = 0.72;

// Parámetros anti-atasco (> 0.6 s)
const ANTI_STUCK_TRIGGER_SEC = 0.6;
const STUCK_INTENT_THRESHOLD = 0.2;
const STUCK_DISTANCE_THRESHOLD_PX = 0.8;
const STUCK_SPEED_THRESHOLD = 0.35;
const ESCAPE_DURATION_SEC = 0.42;
const WALL_ESCAPE_MARGIN_PX = ROBOT_WIDTH_PX * 1.15;
const ROBOT_ESCAPE_DIST_PX = ROBOT_WIDTH_PX * 1.65;

interface RobotAIMemory {
  stuckTimerSec: number;
  escapeTimerSec: number;
  ownPenaltyAreaTimerSec: number;
  escapeDirX: number;
  escapeDirY: number;
  escapeCenterX: number;
  escapeCenterY: number;
  lastX: number;
  lastY: number;
  lastMoveX: number;
  lastMoveY: number;
}

const robotMemoryMap = new Map<string, RobotAIMemory>();

/**
 * Limpia la memoria interna anti-stuck de todos los robots.
 * Llamar al iniciar un partido, reiniciar ronda o tras un gol.
 */
export function resetRobotAIMemory(): void {
  robotMemoryMap.clear();
}

function getOrCreateMemory(robot: RobotStateSnapshot): RobotAIMemory {
  let mem = robotMemoryMap.get(robot.id);
  if (!mem) {
    mem = {
      stuckTimerSec: 0,
      escapeTimerSec: 0,
      ownPenaltyAreaTimerSec: 0,
      escapeDirX: 0,
      escapeDirY: 0,
      escapeCenterX: 0,
      escapeCenterY: 0,
      lastX: robot.x,
      lastY: robot.y,
      lastMoveX: 0,
      lastMoveY: 0,
    };
    robotMemoryMap.set(robot.id, mem);
  }
  return mem;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function distance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function normalize(dx: number, dy: number): { x: number; y: number } {
  const len = Math.hypot(dx, dy);
  if (len < 1e-5) {
    return { x: 0, y: 0 };
  }
  return { x: dx / len, y: dy / len };
}

function angleTo(ax: number, ay: number, bx: number, by: number): number {
  return Math.atan2(by - ay, bx - ax);
}

function steerToward(
  robot: RobotStateSnapshot,
  targetX: number,
  targetY: number,
  arrivalRadius = ARRIVAL_RADIUS_PX,
): { moveX: number; moveY: number } {
  const dx = targetX - robot.x;
  const dy = targetY - robot.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) {
    return { moveX: 0, moveY: 0 };
  }
  const scale = dist < arrivalRadius ? dist / arrivalRadius : 1;
  return {
    moveX: (dx / dist) * scale,
    moveY: (dy / dist) * scale,
  };
}

interface TeamGeometry {
  attackDir: 1 | -1;
  ownGoalX: number;
  oppGoalX: number;
  oppGoalYMin: number;
  oppGoalYMax: number;
}

function getTeamGeometry(team: TeamId, field: FieldBounds): TeamGeometry {
  if (team === 'home') {
    return {
      attackDir: 1,
      ownGoalX: field.left,
      oppGoalX: field.right,
      oppGoalYMin: field.awayGoalYMin,
      oppGoalYMax: field.awayGoalYMax,
    };
  }
  return {
    attackDir: -1,
    ownGoalX: field.right,
    oppGoalX: field.left,
    oppGoalYMin: field.homeGoalYMin,
    oppGoalYMax: field.homeGoalYMax,
  };
}

function clampToOwnPenaltyArea(
  x: number,
  y: number,
  team: TeamId,
  field: FieldBounds,
): { x: number; y: number } {
  const marginX = ROBOT_WIDTH_PX * 0.55;
  const marginY = ROBOT_WIDTH_PX * 0.5;
  const halfHeight = PENALTY_AREA_HEIGHT_PX / 2;
  const minY = field.centerY - halfHeight + marginY;
  const maxY = field.centerY + halfHeight - marginY;

  if (team === 'home') {
    return {
      x: clamp(x, field.left + marginX, field.left + PENALTY_AREA_WIDTH_PX - marginX),
      y: clamp(y, minY, maxY),
    };
  }
  return {
    x: clamp(x, field.right - PENALTY_AREA_WIDTH_PX + marginX, field.right - marginX),
    y: clamp(y, minY, maxY),
  };
}

function findTeammate(
  robot: RobotStateSnapshot,
  robots: RobotStateSnapshot[],
): RobotStateSnapshot | null {
  return robots.find((r) => r.team === robot.team && r.id !== robot.id) ?? null;
}

function findNearestOpponent(
  x: number,
  y: number,
  team: TeamId,
  robots: RobotStateSnapshot[],
): RobotStateSnapshot | null {
  let nearest: RobotStateSnapshot | null = null;
  let bestDist = Infinity;
  for (const r of robots) {
    if (r.team === team) continue;
    const d = distance(x, y, r.x, r.y);
    if (d < bestDist) {
      bestDist = d;
      nearest = r;
    }
  }
  return nearest;
}

function assignDynamicRole(
  robot: RobotStateSnapshot,
  teammate: RobotStateSnapshot | null,
  state: GameStateForAI,
): RobotRole {
  if (!teammate) {
    return 'striker';
  }
  if (robot.hasBall && !teammate.hasBall) {
    return 'striker';
  }
  if (teammate.hasBall && !robot.hasBall) {
    return 'defender';
  }

  const ballX = state.ball.x;
  const ballY = state.ball.y;
  const myDist = distance(robot.x, robot.y, ballX, ballY);
  const mateDist = distance(teammate.x, teammate.y, ballX, ballY);

  if (Math.abs(myDist - mateDist) < 6) {
    if (robot.role !== teammate.role) {
      return robot.role;
    }
    return robot.id < teammate.id ? 'striker' : 'defender';
  }

  return myDist < mateDist ? 'striker' : 'defender';
}

function applyTeammateSeparation(
  input: RobotAIInput,
  robot: RobotStateSnapshot,
  teammate: RobotStateSnapshot | null,
): RobotAIInput {
  if (!teammate) {
    return input;
  }

  const dx = robot.x - teammate.x;
  const dy = robot.y - teammate.y;
  const dist = Math.hypot(dx, dy);

  if (dist >= TEAMMATE_SEPARATION_DIST_PX || dist < 1e-4) {
    return input;
  }

  const ratio = (TEAMMATE_SEPARATION_DIST_PX - dist) / TEAMMATE_SEPARATION_DIST_PX;
  const strength = ratio * TEAMMATE_SEPARATION_STRENGTH;
  let moveX = input.moveX + (dx / dist) * strength;
  let moveY = input.moveY + (dy / dist) * strength;

  const mag = Math.hypot(moveX, moveY);
  if (mag > 1) {
    moveX /= mag;
    moveY /= mag;
  }

  return {
    ...input,
    moveX,
    moveY,
  };
}

function chooseBypassDirection(
  predX: number,
  predY: number,
  robot: RobotStateSnapshot,
  state: GameStateForAI,
): -1 | 1 {
  const { field, robots } = state;
  let topSpace = predY - field.top;
  let bottomSpace = field.bottom - predY;

  for (const r of robots) {
    if (r.team === robot.team) continue;
    if (Math.abs(r.x - predX) < 120) {
      if (r.y < predY) {
        topSpace -= Math.max(0, 90 - Math.abs(r.x - predX));
      } else {
        bottomSpace -= Math.max(0, 90 - Math.abs(r.x - predX));
      }
    }
  }

  return topSpace >= bottomSpace ? -1 : 1;
}

function findNearestOtherRobot(
  robot: RobotStateSnapshot,
  robots: RobotStateSnapshot[],
): { other: RobotStateSnapshot; dist: number } | null {
  let nearest: RobotStateSnapshot | null = null;
  let bestDist = Infinity;
  for (const other of robots) {
    if (other.id === robot.id) continue;
    const d = distance(robot.x, robot.y, other.x, other.y);
    if (d < bestDist) {
      bestDist = d;
      nearest = other;
    }
  }
  return nearest ? { other: nearest, dist: bestDist } : null;
}

function computeEscapeDirection(
  robot: RobotStateSnapshot,
  state: GameStateForAI,
  memory: RobotAIMemory,
): { x: number; y: number } {
  const { field, robots } = state;
  let escX = -memory.lastMoveX;
  let escY = -memory.lastMoveY;

  // Alejarse de la pared más cercana si está pegado a ella
  const distLeft = robot.x - field.left;
  const distRight = field.right - robot.x;
  const distTop = robot.y - field.top;
  const distBottom = field.bottom - robot.y;

  if (distLeft < WALL_ESCAPE_MARGIN_PX) escX += 1.4;
  if (distRight < WALL_ESCAPE_MARGIN_PX) escX -= 1.4;
  if (distTop < WALL_ESCAPE_MARGIN_PX) escY += 1.4;
  if (distBottom < WALL_ESCAPE_MARGIN_PX) escY -= 1.4;

  // Alejarse del robot más cercano si está trabado contra él
  const nearestOther = findNearestOtherRobot(robot, robots);
  if (nearestOther && nearestOther.dist < ROBOT_ESCAPE_DIST_PX) {
    const away = normalize(
      robot.x - nearestOther.other.x,
      robot.y - nearestOther.other.y,
    );
    escX += away.x * 1.5;
    escY += away.y * 1.5;
  }

  // Añadir giro lateral hacia el centro libre de la cancha para rodear el obstáculo
  const toCenter = normalize(field.centerX - robot.x, field.centerY - robot.y);
  const perpSide = robot.y > field.centerY ? -1 : 1;
  const lateralX = -memory.lastMoveY * perpSide;
  const lateralY = memory.lastMoveX * perpSide;

  escX += lateralX * 0.65 + toCenter.x * 0.85;
  escY += lateralY * 0.65 + toCenter.y * 0.85;

  const dir = normalize(escX, escY);
  if (Math.hypot(dir.x, dir.y) < 1e-4) {
    return Math.hypot(toCenter.x, toCenter.y) > 1e-4 ? toCenter : { x: 0, y: 1 };
  }
  return dir;
}

function pickBestGoalTargetY(
  team: TeamId,
  state: GameStateForAI,
  geom: TeamGeometry,
): number {
  const nearestOpp = findNearestOpponent(
    geom.oppGoalX,
    state.field.centerY,
    team,
    state.robots,
  );
  const topCorner = geom.oppGoalYMin + BALL_RADIUS_PX * 1.4;
  const bottomCorner = geom.oppGoalYMax - BALL_RADIUS_PX * 1.4;
  if (!nearestOpp) {
    return state.field.centerY;
  }
  return nearestOpp.y < state.field.centerY ? bottomCorner : topCorner;
}

function shouldPassToTeammate(
  robot: RobotStateSnapshot,
  teammate: RobotStateSnapshot | null,
  geom: TeamGeometry,
  state: GameStateForAI,
): boolean {
  if (!teammate) return false;
  const nearestOpp = findNearestOpponent(robot.x, robot.y, robot.team, state.robots);
  if (!nearestOpp) return false;

  const pressureDist = distance(robot.x, robot.y, nearestOpp.x, nearestOpp.y);
  if (pressureDist > PASS_PRESSURE_DISTANCE_PX) return false;

  const myProgress = (robot.x - geom.ownGoalX) * geom.attackDir;
  const mateProgress = (teammate.x - geom.ownGoalX) * geom.attackDir;
  const mateNearestOpp = findNearestOpponent(
    teammate.x,
    teammate.y,
    robot.team,
    state.robots,
  );
  const mateSpace = mateNearestOpp
    ? distance(teammate.x, teammate.y, mateNearestOpp.x, mateNearestOpp.y)
    : Infinity;

  return mateProgress > myProgress + 40 && mateSpace > 85;
}

function computeKickoffInput(
  robot: RobotStateSnapshot,
  state: GameStateForAI,
  geom: TeamGeometry,
  role: RobotRole,
): RobotAIInput {
  const { ball, field } = state;

  if (robot.team !== state.kickoffTeam) {
    const desiredX =
      role === 'defender'
        ? geom.ownGoalX + geom.attackDir * 44
        : geom.ownGoalX + geom.attackDir * (PENALTY_AREA_WIDTH_PX - 38);
    const desiredY =
      role === 'defender'
        ? field.centerY + clamp((ball.y - field.centerY) * 0.2, -32, 32)
        : field.centerY + clamp((ball.y - field.centerY) * 0.35, -55, 55);
    const target = clampToOwnPenaltyArea(desiredX, desiredY, robot.team, field);
    const move = steerToward(robot, target.x, target.y, 18);
    return {
      ...move,
      aimAngle: angleTo(robot.x, robot.y, ball.x, ball.y),
    };
  }

  if (role === 'striker') {
    const distToBall = distance(robot.x, robot.y, ball.x, ball.y);
    const move = steerToward(robot, ball.x, ball.y, 10);
    return {
      ...move,
      aimAngle: angleTo(robot.x, robot.y, ball.x, ball.y),
      turbo: distToBall > 110 && robot.turboCooldownRatio === 0,
      shoot: distToBall < ROBOT_WIDTH_PX * 0.9,
      shootPower: 0.45,
    };
  }

  const supportX = geom.ownGoalX + geom.attackDir * (field.width * 0.22);
  const supportY = field.centerY + (robot.team === 'home' ? 70 : -70);
  const move = steerToward(robot, supportX, supportY, 22);
  return {
    ...move,
    aimAngle: angleTo(robot.x, robot.y, ball.x, ball.y),
  };
}

function computeStrikerInput(
  robot: RobotStateSnapshot,
  state: GameStateForAI,
  geom: TeamGeometry,
): RobotAIInput {
  const { ball, field, robots } = state;
  const teammate = findTeammate(robot, robots);
  const goalTargetY = pickBestGoalTargetY(robot.team, state, geom);

  if (robot.hasBall) {
    const distToGoal = distance(robot.x, robot.y, geom.oppGoalX, goalTargetY);
    const aimAngle = angleTo(robot.x, robot.y, geom.oppGoalX, goalTargetY);
    const forwardAlignment = Math.cos(aimAngle - robot.angle);

    if (shouldPassToTeammate(robot, teammate, geom, state) && teammate) {
      return {
        moveX: 0,
        moveY: 0,
        aimAngle: angleTo(robot.x, robot.y, teammate.x, teammate.y),
        pass: true,
      };
    }

    if (distToGoal < SHOOT_DISTANCE_PX && forwardAlignment > 0.55) {
      const power = clamp(0.65 + (distToGoal / SHOOT_DISTANCE_PX) * 0.35, 0.65, 1);
      return {
        ...steerToward(robot, geom.oppGoalX, goalTargetY, 12),
        aimAngle,
        shoot: true,
        shootPower: power,
      };
    }

    const dribbleMove = steerToward(robot, geom.oppGoalX, goalTargetY, 16);
    const nearestOpp = findNearestOpponent(robot.x, robot.y, robot.team, robots);
    const hasOpenLane =
      !nearestOpp || distance(robot.x, robot.y, nearestOpp.x, nearestOpp.y) > 130;

    return {
      ...dribbleMove,
      aimAngle,
      turbo: hasOpenLane && distToGoal > 180 && robot.turboCooldownRatio === 0,
    };
  }

  // Predicción breve para interceptar pelota en movimiento (plano x, y del piso)
  const predX = clamp(ball.x + ball.vx * 8, field.left + 20, field.right - 20);
  const predY = clamp(ball.y + ball.vy * 8, field.top + 20, field.bottom - 20);
  const dirToGoal = normalize(geom.oppGoalX - predX, goalTargetY - predY);

  // Punto de aproximación detrás de la pelota respecto al arco rival
  const approachX = clamp(
    predX - dirToGoal.x * APPROACH_OFFSET_PX,
    field.left + ROBOT_WIDTH_PX * 0.45,
    field.right - ROBOT_WIDTH_PX * 0.45,
  );
  const approachY = clamp(
    predY - dirToGoal.y * APPROACH_OFFSET_PX,
    field.top + ROBOT_WIDTH_PX * 0.45,
    field.bottom - ROBOT_WIDTH_PX * 0.45,
  );

  let targetX = approachX;
  let targetY = approachY;

  const distToBall = distance(robot.x, robot.y, predX, predY);
  const distToGoal = distance(robot.x, robot.y, geom.oppGoalX, goalTargetY);
  const aimToGoal = angleTo(robot.x, robot.y, geom.oppGoalX, goalTargetY);
  const toBallDir = normalize(predX - robot.x, predY - robot.y);
  const behindBallAlignment = toBallDir.x * dirToGoal.x + toBallDir.y * dirToGoal.y;
  const robotPastBall = (robot.x - predX) * geom.attackDir > 8;

  if (robotPastBall && distToBall < 145) {
    // Rodea la pelota por arriba o por abajo según el lado con más espacio libre
    const bypassDir = chooseBypassDirection(predX, predY, robot, state);
    targetX = clamp(
      predX - geom.attackDir * (APPROACH_OFFSET_PX + 28),
      field.left + ROBOT_WIDTH_PX * 0.5,
      field.right - ROBOT_WIDTH_PX * 0.5,
    );
    targetY = clamp(
      predY + bypassDir * 64,
      field.top + ROBOT_WIDTH_PX * 0.85,
      field.bottom - ROBOT_WIDTH_PX * 0.85,
    );
  } else if (behindBallAlignment > 0.78 && distToBall < 110) {
    // Ya alineado detrás de la pelota: avanza empujando hacia el arco rival
    targetX = geom.oppGoalX;
    targetY = goalTargetY;
    const facingGoal = Math.cos(aimToGoal - robot.angle);

    if (
      shouldPassToTeammate(robot, teammate, geom, state) &&
      teammate &&
      distToBall < ROBOT_WIDTH_PX * 0.95
    ) {
      return {
        ...steerToward(robot, teammate.x, teammate.y, 12),
        aimAngle: angleTo(robot.x, robot.y, teammate.x, teammate.y),
        pass: true,
      };
    }

    const canShoot =
      distToGoal < SHOOT_DISTANCE_PX &&
      distToBall < ROBOT_WIDTH_PX * 0.92 &&
      facingGoal > 0.6;
    const shootPower = clamp(0.65 + (distToGoal / SHOOT_DISTANCE_PX) * 0.35, 0.65, 1);

    return {
      ...steerToward(robot, targetX, targetY, 12),
      aimAngle: aimToGoal,
      shoot: canShoot,
      shootPower: canShoot ? shootPower : undefined,
      turbo:
        !canShoot &&
        distToGoal > 210 &&
        robot.turboCooldownRatio === 0,
    };
  }

  const move = steerToward(robot, targetX, targetY, 14);
  return {
    ...move,
    aimAngle: angleTo(robot.x, robot.y, predX, predY),
    turbo:
      distToBall > TURBO_MIN_DISTANCE_PX &&
      !robotPastBall &&
      robot.turboCooldownRatio === 0,
  };
}

function computeDefenderInput(
  robot: RobotStateSnapshot,
  state: GameStateForAI,
  geom: TeamGeometry,
  memory: RobotAIMemory,
): RobotAIInput {
  const { ball, field, robots } = state;
  const teammate = findTeammate(robot, robots);
  const ballDistFromOwnGoal = (ball.x - geom.ownGoalX) * geom.attackDir;
  const inDefensiveThird = ballDistFromOwnGoal < field.width * DEFENSIVE_THIRD_RATIO;
  const ballInOwnPenaltyArea =
    ballDistFromOwnGoal < PENALTY_AREA_WIDTH_PX + BALL_RADIUS_PX &&
    Math.abs(ball.y - field.centerY) < PENALTY_AREA_HEIGHT_PX / 2 + BALL_RADIUS_PX;

  if (robot.hasBall) {
    if (teammate) {
      const mateAhead = (teammate.x - robot.x) * geom.attackDir > 50;
      if (mateAhead) {
        return {
          moveX: geom.attackDir * 0.5,
          moveY: 0,
          aimAngle: angleTo(robot.x, robot.y, teammate.x, teammate.y),
          pass: true,
        };
      }
    }
    const clearY = ball.y < field.centerY ? field.top + 80 : field.bottom - 80;
    return {
      moveX: geom.attackDir,
      moveY: 0,
      aimAngle: angleTo(robot.x, robot.y, geom.oppGoalX, clearY),
      shoot: true,
      shootPower: 0.78,
    };
  }

  if (inDefensiveThird || ballInOwnPenaltyArea) {
    const dirForward = normalize(geom.oppGoalX - ball.x, field.centerY - ball.y);
    const targetX = clamp(
      ball.x - dirForward.x * APPROACH_OFFSET_PX * 0.9,
      field.left + 28,
      field.right - 28,
    );
    const targetY = clamp(
      ball.y - dirForward.y * APPROACH_OFFSET_PX * 0.9,
      field.top + 28,
      field.bottom - 28,
    );
    const distToBall = distance(robot.x, robot.y, ball.x, ball.y);
    const move = steerToward(robot, targetX, targetY, 12);

    return {
      ...move,
      aimAngle: angleTo(robot.x, robot.y, ball.x, ball.y),
      shoot: distToBall < ROBOT_WIDTH_PX * 0.95 && (robot.x - ball.x) * geom.attackDir < 0,
      shootPower: 0.75,
      turbo: distToBall > 150 && robot.turboCooldownRatio === 0,
    };
  }

  // Zona de guardia entre la pelota y su propio arco respetando la regla 6.2.2 bis
  const speed = Math.hypot(robot.vx, robot.vy);
  const edgeX = geom.ownGoalX + geom.attackDir * (PENALTY_AREA_WIDTH_PX + 32);
  const patrolDepth = clamp(
    ballDistFromOwnGoal * 0.34,
    PENALTY_AREA_WIDTH_PX + 12,
    field.width * 0.32,
  );
  let patrolX = geom.ownGoalX + geom.attackDir * patrolDepth;
  if (
    robot.inOwnPenaltyArea &&
    (speed < PASSIVE_ESCAPE_SPEED || memory.ownPenaltyAreaTimerSec > PASSIVE_AREA_ACTIVE_EXIT_SEC)
  ) {
    patrolX = edgeX;
  }

  const patrolY = clamp(
    field.centerY + (ball.y - field.centerY) * 0.52,
    field.centerY - 125,
    field.centerY + 125,
  );
  const move = steerToward(robot, patrolX, patrolY, 18);

  return {
    ...move,
    aimAngle: angleTo(robot.x, robot.y, ball.x, ball.y),
  };
}

/**
 * Calcula la entrada de control de un robot para un tick de simulación.
 *
 * Contrato de integración (aislado de Phaser y Three.js):
 * - Recibe un snapshot del robot (`RobotStateSnapshot`) y del partido
 *   (`GameStateForAI`).
 * - Mantiene memoria ligera anti-stuck por `robot.id` (limpiable con
 *   `resetRobotAIMemory()`).
 * - Retorna un `RobotAIInput` con vector de movimiento normalizado (`-1..1`),
 *   ángulo objetivo opcional (`aimAngle`) y banderas de acción (`pass`, `shoot`,
 *   `shootPower`, `turbo`).
 */
export function updateRobotAI(
  robot: RobotStateSnapshot,
  state: GameStateForAI,
): RobotAIInput {
  const memory = getOrCreateMemory(robot);

  if (
    state.phase === 'menu' ||
    state.phase === 'goal' ||
    state.phase === 'halftime' ||
    state.phase === 'gameover'
  ) {
    memory.stuckTimerSec = 0;
    memory.escapeTimerSec = 0;
    memory.ownPenaltyAreaTimerSec = 0;
    memory.lastX = robot.x;
    memory.lastY = robot.y;
    memory.lastMoveX = 0;
    memory.lastMoveY = 0;
    return { moveX: 0, moveY: 0 };
  }

  // Seguimiento de permanencia dentro del área propia (regla 6.2.2 bis)
  if (robot.inOwnPenaltyArea) {
    memory.ownPenaltyAreaTimerSec += PHYSICS_FIXED_DT;
  } else {
    memory.ownPenaltyAreaTimerSec = 0;
  }

  const geom = getTeamGeometry(robot.team, state.field);
  const teammate = findTeammate(robot, state.robots);
  const dynamicRole = assignDynamicRole(robot, teammate, state);

  if (state.phase === 'kickoff') {
    memory.stuckTimerSec = 0;
    memory.escapeTimerSec = 0;
    memory.lastX = robot.x;
    memory.lastY = robot.y;
    const kickoffInput = computeKickoffInput(robot, state, geom, dynamicRole);
    memory.lastMoveX = kickoffInput.moveX;
    memory.lastMoveY = kickoffInput.moveY;
    return kickoffInput;
  }

  // Si hay una maniobra de escape activa, retrocede brevemente y gira hacia el centro libre sin turbo
  if (memory.escapeTimerSec > 0) {
    memory.escapeTimerSec = Math.max(0, memory.escapeTimerSec - PHYSICS_FIXED_DT);
    memory.lastX = robot.x;
    memory.lastY = robot.y;
    const elapsedRatio = 1 - memory.escapeTimerSec / ESCAPE_DURATION_SEC;
    const turnWeight = clamp((elapsedRatio - 0.35) / 0.65, 0, 1);
    const escVec = normalize(
      memory.escapeDirX * (1 - turnWeight * 0.55) + memory.escapeCenterX * turnWeight * 0.85,
      memory.escapeDirY * (1 - turnWeight * 0.55) + memory.escapeCenterY * turnWeight * 0.85,
    );
    return {
      moveX: escVec.x,
      moveY: escVec.y,
      aimAngle: Math.atan2(escVec.y, escVec.x),
      turbo: false,
    };
  }

  const roleInput =
    dynamicRole === 'striker'
      ? computeStrikerInput(robot, state, geom)
      : computeDefenderInput(robot, state, geom, memory);

  // Separación suave entre compañeros para evitar que se amontonen (< 115 px)
  const desired = applyTeammateSeparation(roleInput, robot, teammate);

  // Detección anti-atasco durante 'playing' (> 0.6 s)
  const intentMagnitude = Math.hypot(desired.moveX, desired.moveY);
  const movedDist = distance(memory.lastX, memory.lastY, robot.x, robot.y);
  const realSpeed = Math.hypot(robot.vx, robot.vy);

  memory.lastX = robot.x;
  memory.lastY = robot.y;
  memory.lastMoveX = desired.moveX;
  memory.lastMoveY = desired.moveY;

  if (
    intentMagnitude > STUCK_INTENT_THRESHOLD &&
    movedDist < STUCK_DISTANCE_THRESHOLD_PX &&
    realSpeed < STUCK_SPEED_THRESHOLD
  ) {
    memory.stuckTimerSec += PHYSICS_FIXED_DT;
  } else {
    memory.stuckTimerSec = Math.max(0, memory.stuckTimerSec - PHYSICS_FIXED_DT * 2);
  }

  if (memory.stuckTimerSec > ANTI_STUCK_TRIGGER_SEC) {
    const escapeDir = computeEscapeDirection(robot, state, memory);
    const toCenter = normalize(
      state.field.centerX - robot.x,
      state.field.centerY - robot.y,
    );
    memory.escapeDirX = escapeDir.x;
    memory.escapeDirY = escapeDir.y;
    memory.escapeCenterX = Math.hypot(toCenter.x, toCenter.y) > 1e-4 ? toCenter.x : 0;
    memory.escapeCenterY = Math.hypot(toCenter.x, toCenter.y) > 1e-4 ? toCenter.y : 1;
    memory.escapeTimerSec = ESCAPE_DURATION_SEC;
    memory.stuckTimerSec = 0;

    return {
      moveX: escapeDir.x,
      moveY: escapeDir.y,
      aimAngle: Math.atan2(escapeDir.y, escapeDir.x),
      turbo: false,
    };
  }

  return desired;
}
