// ============================================================================
// Escala oficial LARA (Liga Argentina de Robótica) — Constantes puras sin DOM
// ============================================================================

export const SCALE_PX_PER_CM = 4;

export function cmToPx(cm: number): number {
  return cm * SCALE_PX_PER_CM;
}

// Escala 3D para Three.js: 1 cm = 0.04 unidades de mundo (1 px = 0.01 unidades)
export const WORLD_UNITS_PER_CM = 0.04;
export const WORLD_UNITS_PER_PX = WORLD_UNITS_PER_CM / SCALE_PX_PER_CM; // 0.01

export function cmToWorld(cm: number): number {
  return cm * WORLD_UNITS_PER_CM;
}

export function pxToWorldX(pxX: number): number {
  return (pxX - FIELD_CENTER_X) * WORLD_UNITS_PER_PX;
}

export function pxToWorldZ(pxY: number): number {
  return (pxY - FIELD_CENTER_Y) * WORLD_UNITS_PER_PX;
}

export function worldXToPx(wx: number): number {
  return FIELD_CENTER_X + wx / WORLD_UNITS_PER_PX;
}

export function worldZToPx(wz: number): number {
  return FIELD_CENTER_Y + wz / WORLD_UNITS_PER_PX;
}

// Parámetros de física estable anti-jitter
export const PHYSICS_FIXED_DT = 1 / 60;
export const PHYSICS_POSITION_ITERATIONS = 10;
export const PHYSICS_VELOCITY_ITERATIONS = 8;
export const BALL_RESTITUTION_STABLE = 0.8;
export const ROBOT_RESTITUTION_STABLE = 0.1;
export const ROBOT_FRICTION_AIR_STABLE = 0.22;
export const ROBOT_ANGULAR_DAMPING_STABLE = 0.28;
export const ROBOT_MAX_PUSH_FORCE = 0.0272; // x4 aceleración
export const ROBOT_ANTI_STUCK_SEC = 0.8;

// Dimensiones lógicas del campo
export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 820;

export const FIELD_WIDTH_CM = 250;
export const FIELD_HEIGHT_CM = 160;
export const FIELD_WIDTH_PX = cmToPx(FIELD_WIDTH_CM); // 1000 px
export const FIELD_HEIGHT_PX = cmToPx(FIELD_HEIGHT_CM); // 640 px

export const LINE_WIDTH_CM = 2;
export const LINE_WIDTH_PX = cmToPx(LINE_WIDTH_CM); // 8 px

export const CENTER_CIRCLE_RADIUS_CM = 30;
export const CENTER_CIRCLE_RADIUS_PX = cmToPx(CENTER_CIRCLE_RADIUS_CM); // 120 px

export const PENALTY_AREA_WIDTH_CM = 30;
export const PENALTY_AREA_HEIGHT_CM = 60;
export const PENALTY_AREA_WIDTH_PX = cmToPx(PENALTY_AREA_WIDTH_CM); // 120 px
export const PENALTY_AREA_HEIGHT_PX = cmToPx(PENALTY_AREA_HEIGHT_CM); // 240 px

export const CHAMFER_SIZE_CM = 20;
export const CHAMFER_SIZE_PX = cmToPx(CHAMFER_SIZE_CM); // 80 px

export const WALL_HEIGHT_CM = 15;
export const WALL_HEIGHT_PX = cmToPx(WALL_HEIGHT_CM); // 60 px
export const WALL_THICKNESS_PX = 14;

export const GOAL_OPENING_CM = 30;
export const GOAL_WIDTH_CM = GOAL_OPENING_CM;
export const GOAL_DEPTH_CM = 14;
export const GOAL_OPENING_PX = cmToPx(GOAL_OPENING_CM); // 120 px
export const GOAL_DEPTH_PX = cmToPx(GOAL_DEPTH_CM); // 56 px

export const FIELD_CENTER_X = GAME_WIDTH / 2; // 640
export const FIELD_CENTER_Y = 440;

export const FIELD_LEFT = FIELD_CENTER_X - FIELD_WIDTH_PX / 2; // 140
export const FIELD_RIGHT = FIELD_CENTER_X + FIELD_WIDTH_PX / 2; // 1140
export const FIELD_TOP = FIELD_CENTER_Y - FIELD_HEIGHT_PX / 2; // 120
export const FIELD_BOTTOM = FIELD_CENTER_Y + FIELD_HEIGHT_PX / 2; // 760

export const GOAL_Y_MIN = FIELD_CENTER_Y - GOAL_OPENING_PX / 2; // 380
export const GOAL_Y_MAX = FIELD_CENTER_Y + GOAL_OPENING_PX / 2; // 500

// Pelota
export const BALL_DIAMETER_CM = 6;
export const BALL_RADIUS_PX = cmToPx(BALL_DIAMETER_CM / 2); // 12 px
export const BALL_FRICTION_AIR = 0.018;
export const BALL_FRICTION = 0.04;
export const BALL_DENSITY = 0.0009;

// Robots
export const ROBOT_LENGTH_CM = 20;
export const ROBOT_WIDTH_CM = 15;
export const ROBOT_LENGTH_PX = cmToPx(ROBOT_LENGTH_CM); // 80 px
export const ROBOT_WIDTH_PX = cmToPx(ROBOT_WIDTH_CM); // 60 px

export const ROBOT_FORK_OPENING_CM = 13;
export const ROBOT_FORK_OPENING_PX = cmToPx(ROBOT_FORK_OPENING_CM); // 52 px
export const ROBOT_FORK_LENGTH_PX = 20;

export const ROBOT_BODY_LENGTH_PX = ROBOT_LENGTH_PX - ROBOT_FORK_LENGTH_PX; // 60 px
export const ROBOT_FORK_ARM_THICKNESS_PX =
  (ROBOT_WIDTH_PX - ROBOT_FORK_OPENING_PX) / 2; // 4 px

export const ROBOT_DENSITY = 0.0045;

// Dinámica y gameplay
export const ROBOT_MAX_SPEED = 21.6; // x4 velocidad máxima
export const ROBOT_MOVE_FORCE = 0.034; // x4 aceleración
export const ROBOT_TURBO_MULTIPLIER = 1.65;
export const ROBOT_TURBO_DURATION_MS = 650;
export const ROBOT_TURBO_COOLDOWN_MS = 2800;

export const PASS_POWER = 0.0115;
export const SHOT_MIN_POWER = 0.014;
export const SHOT_MAX_POWER = 0.029;
export const SHOT_CHARGE_TIME_MS = 850;

export const ROBOT_POSSESSION_DIST_PX = 54;
export const ROBOT_TURN_SPEED = 0.88; // x4 giro

// Reglas y temporizadores de partido
export const MATCH_DURATION_HALF_SEC = 180; // 3:00 por tiempo
export const MATCH_DURATION_SHORT_HALF_SEC = 90; // 1:30 por tiempo
export const KICKOFF_COUNTDOWN_SEC = 10;
export const GOAL_CELEBRATION_SEC = 2.6;

export const PASSIVE_AREA_WARNING_SEC = 5;
export const PASSIVE_AREA_LIMIT_SEC = 10;

// Categorías de colisión Matter.js
export const COLLISION_CATEGORY = {
  FIELD_WALL: 0x0001,
  BALL: 0x0002,
  ROBOT: 0x0004,
  SENSOR: 0x0008,
  GOAL_WALL: 0x0010,
} as const;
