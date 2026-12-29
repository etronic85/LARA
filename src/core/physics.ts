import Matter from 'matter-js';
import {
  BALL_DENSITY,
  BALL_FRICTION_AIR,
  BALL_RADIUS_PX,
  BALL_RESTITUTION_STABLE,
  CHAMFER_SIZE_PX,
  COLLISION_CATEGORY,
  FIELD_BOTTOM,
  FIELD_CENTER_X,
  FIELD_CENTER_Y,
  FIELD_LEFT,
  FIELD_RIGHT,
  FIELD_TOP,
  FIELD_WIDTH_PX,
  GOAL_DEPTH_PX,
  GOAL_OPENING_PX,
  GOAL_Y_MAX,
  GOAL_Y_MIN,
  PASS_POWER,
  PENALTY_AREA_HEIGHT_PX,
  PENALTY_AREA_WIDTH_PX,
  PHYSICS_FIXED_DT,
  PHYSICS_POSITION_ITERATIONS,
  PHYSICS_VELOCITY_ITERATIONS,
  ROBOT_ANGULAR_DAMPING_STABLE,
  ROBOT_BODY_LENGTH_PX,
  ROBOT_DENSITY,
  ROBOT_FORK_ARM_THICKNESS_PX,
  ROBOT_FORK_LENGTH_PX,
  ROBOT_FORK_OPENING_PX,
  ROBOT_FRICTION_AIR_STABLE,
  ROBOT_MAX_PUSH_FORCE,
  ROBOT_MAX_SPEED,
  ROBOT_POSSESSION_DIST_PX,
  ROBOT_RESTITUTION_STABLE,
  ROBOT_TURBO_COOLDOWN_MS,
  ROBOT_TURBO_DURATION_MS,
  ROBOT_TURBO_MULTIPLIER,
  ROBOT_TURN_SPEED,
  ROBOT_WIDTH_PX,
  SHOT_MAX_POWER,
  SHOT_MIN_POWER,
  WALL_THICKNESS_PX,
} from './constants';
import { clamp, normalizeAngle } from './math';
import type {
  BallStateSnapshot,
  PhysicsEvent,
  RobotAIInput,
  RobotConfig,
  RobotStateSnapshot,
  TeamId,
} from './types';

export interface PhysicsCallbacks {
  onGoal?: (scoringTeam: TeamId) => void;
  onBallTouch?: (team: TeamId) => void;
}

interface PendingControl {
  moveX: number;
  moveY: number;
  aimAngle: number | undefined;
  active: boolean;
}

interface RobotEntity {
  config: RobotConfig;
  body: Matter.Body;
  comOffsetX: number;
  turboActiveMs: number;
  turboCooldownMs: number;
  kickCooldownMs: number;
  lastSpeed: number;
  lastAngle: number;
  pendingControl: PendingControl;
}

const MAX_DELTA_SEC = 0.05;
const PHYSICS_SUBSTEPS = 2;
const BALL_MAX_SPEED = 14;
const KICK_COOLDOWN_MS = 180;
const TURBO_SPEED_MULTIPLIER = 1.32;
const ROBOT_INERTIA_MULTIPLIER = 2.8;
const ROBOT_FORK_MIN_ARM_THICKNESS_PX = 6;
const PHYSICS_WALL_THICKNESS_PX = Math.max(WALL_THICKNESS_PX, 80); // 80 px hacia afuera (anti-túnel)
const WALL_RESTITUTION = 0.25;
const WALL_FRICTION = 0.04;
const FORK_FRICTION = 0.01;
const BALL_FRICTION = 0.03;

function clampBodySpeed(body: Matter.Body, maxSpeed: number): void {
  const { x: vx, y: vy } = body.velocity;
  const speedSq = vx * vx + vy * vy;
  const maxSq = maxSpeed * maxSpeed;
  if (speedSq > maxSq) {
    const scale = maxSpeed / Math.sqrt(speedSq);
    Matter.Body.setVelocity(body, { x: vx * scale, y: vy * scale });
  }
}

export class PhysicsWorld {
  private readonly engine: Matter.Engine;
  private readonly callbacks: PhysicsCallbacks;
  private readonly ball: Matter.Body;
  private readonly robots = new Map<string, RobotEntity>();
  private readonly collisionHandler: (event: Matter.IEventCollision<Matter.Engine>) => void;
  private readonly eventQueue: PhysicsEvent[] = [];

  private accumulator = 0;
  private goalTriggered = false;
  private lastGoalTeam: TeamId | null = null;

  constructor(robotConfigs: RobotConfig[], callbacks: PhysicsCallbacks = {}) {
    this.callbacks = callbacks;

    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: 0, scale: 0 },
      positionIterations: PHYSICS_POSITION_ITERATIONS,
      velocityIterations: PHYSICS_VELOCITY_ITERATIONS,
      constraintIterations: 4,
    });

    const staticBodies = this.createFieldWalls();
    this.ball = this.createBall();

    Matter.Composite.add(this.engine.world, [...staticBodies, this.ball]);

    for (const config of robotConfigs) {
      const entity = this.createRobot(config);
      this.robots.set(config.id, entity);
      Matter.Composite.add(this.engine.world, entity.body);
    }

    this.collisionHandler = (event) => this.handleCollisionStart(event);
    Matter.Events.on(this.engine, 'collisionStart', this.collisionHandler);
  }

  private createFieldWalls(): Matter.Body[] {
    const t = PHYSICS_WALL_THICKNESS_PX;
    const wallOptions: Matter.IChamferableBodyDefinition = {
      isStatic: true,
      restitution: WALL_RESTITUTION,
      friction: WALL_FRICTION,
      frictionStatic: WALL_FRICTION,
      collisionFilter: {
        category: COLLISION_CATEGORY.FIELD_WALL,
      },
    };

    const goalWallOptions: Matter.IChamferableBodyDefinition = {
      isStatic: true,
      restitution: WALL_RESTITUTION,
      friction: WALL_FRICTION,
      frictionStatic: WALL_FRICTION,
      collisionFilter: {
        category: COLLISION_CATEGORY.GOAL_WALL,
      },
    };

    const bodies: Matter.Body[] = [];

    // Paredes superior e inferior
    bodies.push(
      Matter.Bodies.rectangle(
        FIELD_CENTER_X,
        FIELD_TOP - t / 2,
        FIELD_WIDTH_PX + t * 2,
        t,
        { ...wallOptions, label: 'wall:top' },
      ),
      Matter.Bodies.rectangle(
        FIELD_CENTER_X,
        FIELD_BOTTOM + t / 2,
        FIELD_WIDTH_PX + t * 2,
        t,
        { ...wallOptions, label: 'wall:bottom' },
      ),
    );

    // Paredes laterales divididas en tramo superior e inferior (línea de gol abierta)
    const upperSideH = GOAL_Y_MIN - FIELD_TOP;
    const lowerSideH = FIELD_BOTTOM - GOAL_Y_MAX;
    const upperSideY = FIELD_TOP + upperSideH / 2;
    const lowerSideY = GOAL_Y_MAX + lowerSideH / 2;

    bodies.push(
      Matter.Bodies.rectangle(FIELD_LEFT - t / 2, upperSideY, t, upperSideH, {
        ...wallOptions,
        label: 'wall:left-upper',
      }),
      Matter.Bodies.rectangle(FIELD_LEFT - t / 2, lowerSideY, t, lowerSideH, {
        ...wallOptions,
        label: 'wall:left-lower',
      }),
      Matter.Bodies.rectangle(FIELD_RIGHT + t / 2, upperSideY, t, upperSideH, {
        ...wallOptions,
        label: 'wall:right-upper',
      }),
      Matter.Bodies.rectangle(FIELD_RIGHT + t / 2, lowerSideY, t, lowerSideH, {
        ...wallOptions,
        label: 'wall:right-lower',
      }),
    );

    // 4 chaflanes diagonales de 20 cm (80 px)
    const c = CHAMFER_SIZE_PX;
    const chamfers: Array<{ label: string; x1: number; y1: number; x2: number; y2: number }> = [
      { label: 'wall:chamfer-tl', x1: FIELD_LEFT, y1: FIELD_TOP + c, x2: FIELD_LEFT + c, y2: FIELD_TOP },
      { label: 'wall:chamfer-tr', x1: FIELD_RIGHT - c, y1: FIELD_TOP, x2: FIELD_RIGHT, y2: FIELD_TOP + c },
      { label: 'wall:chamfer-bl', x1: FIELD_LEFT, y1: FIELD_BOTTOM - c, x2: FIELD_LEFT + c, y2: FIELD_BOTTOM },
      { label: 'wall:chamfer-br', x1: FIELD_RIGHT - c, y1: FIELD_BOTTOM, x2: FIELD_RIGHT, y2: FIELD_BOTTOM - c },
    ];

    for (const seg of chamfers) {
      const dx = seg.x2 - seg.x1;
      const dy = seg.y2 - seg.y1;
      const length = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const midX = (seg.x1 + seg.x2) / 2;
      const midY = (seg.y1 + seg.y2) / 2;

      // Normal apuntando hacia afuera del centro de la cancha
      let nx = -dy / length;
      let ny = dx / length;
      const toCenterX = FIELD_CENTER_X - midX;
      const toCenterY = FIELD_CENTER_Y - midY;
      if (nx * toCenterX + ny * toCenterY > 0) {
        nx = -nx;
        ny = -ny;
      }

      bodies.push(
        Matter.Bodies.rectangle(
          midX + nx * (t / 2),
          midY + ny * (t / 2),
          length,
          t,
          {
            ...wallOptions,
            angle,
            label: seg.label,
          },
        ),
      );
    }

    // Paredes exteriores del arco local (izquierda)
    bodies.push(
      Matter.Bodies.rectangle(
        FIELD_LEFT - GOAL_DEPTH_PX - t / 2,
        FIELD_CENTER_Y,
        t,
        GOAL_OPENING_PX + t * 2,
        { ...goalWallOptions, label: 'goal:home-back' },
      ),
      Matter.Bodies.rectangle(
        FIELD_LEFT - (GOAL_DEPTH_PX + t) / 2,
        GOAL_Y_MIN - t / 2,
        GOAL_DEPTH_PX + t,
        t,
        { ...goalWallOptions, label: 'goal:home-top' },
      ),
      Matter.Bodies.rectangle(
        FIELD_LEFT - (GOAL_DEPTH_PX + t) / 2,
        GOAL_Y_MAX + t / 2,
        GOAL_DEPTH_PX + t,
        t,
        { ...goalWallOptions, label: 'goal:home-bottom' },
      ),
    );

    // Paredes exteriores del arco visitante (derecha)
    bodies.push(
      Matter.Bodies.rectangle(
        FIELD_RIGHT + GOAL_DEPTH_PX + t / 2,
        FIELD_CENTER_Y,
        t,
        GOAL_OPENING_PX + t * 2,
        { ...goalWallOptions, label: 'goal:away-back' },
      ),
      Matter.Bodies.rectangle(
        FIELD_RIGHT + (GOAL_DEPTH_PX + t) / 2,
        GOAL_Y_MIN - t / 2,
        GOAL_DEPTH_PX + t,
        t,
        { ...goalWallOptions, label: 'goal:away-top' },
      ),
      Matter.Bodies.rectangle(
        FIELD_RIGHT + (GOAL_DEPTH_PX + t) / 2,
        GOAL_Y_MAX + t / 2,
        GOAL_DEPTH_PX + t,
        t,
        { ...goalWallOptions, label: 'goal:away-bottom' },
      ),
    );

    return bodies;
  }

  disableInternalBall(): void {
    this.ball.collisionFilter.mask = 0;
    Matter.Body.setPosition(this.ball, { x: FIELD_CENTER_X, y: -9999 });
    Matter.Body.setStatic(this.ball, true);
  }

  private createBall(): Matter.Body {
    return Matter.Bodies.circle(FIELD_CENTER_X, FIELD_CENTER_Y, BALL_RADIUS_PX, {
      label: 'ball',
      restitution: BALL_RESTITUTION_STABLE,
      friction: BALL_FRICTION,
      frictionStatic: 0.01,
      frictionAir: BALL_FRICTION_AIR,
      density: BALL_DENSITY,
      collisionFilter: {
        category: COLLISION_CATEGORY.BALL,
      },
    });
  }

  private createRobot(config: RobotConfig): RobotEntity {
    const forkLen = ROBOT_FORK_LENGTH_PX;
    const bodyLen = ROBOT_BODY_LENGTH_PX;
    const armThickness = Math.max(ROBOT_FORK_ARM_THICKNESS_PX, ROBOT_FORK_MIN_ARM_THICKNESS_PX);
    const armOffsetY = (ROBOT_FORK_OPENING_PX + armThickness) / 2;

    // Geometría local centrada en (0, 0) mirando hacia +X
    const chassisX = -forkLen / 2;
    const forkX = bodyLen / 2;

    const partCommon: Matter.IChamferableBodyDefinition = {
      restitution: ROBOT_RESTITUTION_STABLE,
      density: ROBOT_DENSITY,
      collisionFilter: {
        category: COLLISION_CATEGORY.ROBOT,
      },
    };

    const chassis = Matter.Bodies.rectangle(chassisX, 0, bodyLen, ROBOT_WIDTH_PX, {
      ...partCommon,
      label: `robot:${config.id}:chassis`,
      friction: 0.08,
      frictionStatic: 0.04,
      chamfer: { radius: 8 },
    });

    const leftArm = Matter.Bodies.rectangle(forkX, -armOffsetY, forkLen, armThickness, {
      ...partCommon,
      label: `robot:${config.id}:fork-left`,
      friction: FORK_FRICTION,
      frictionStatic: FORK_FRICTION,
      chamfer: { radius: 3 },
    });

    const rightArm = Matter.Bodies.rectangle(forkX, armOffsetY, forkLen, armThickness, {
      ...partCommon,
      label: `robot:${config.id}:fork-right`,
      friction: FORK_FRICTION,
      frictionStatic: FORK_FRICTION,
      chamfer: { radius: 3 },
    });

    const body = Matter.Body.create({
      label: `robot:${config.id}`,
      parts: [chassis, leftArm, rightArm],
      restitution: ROBOT_RESTITUTION_STABLE,
      friction: 0.08,
      frictionStatic: 0.04,
      frictionAir: ROBOT_FRICTION_AIR_STABLE,
      density: ROBOT_DENSITY,
      collisionFilter: {
        category: COLLISION_CATEGORY.ROBOT,
      },
    });

    // Offset entre el centro de masa compuesto y el centro geométrico (0, 0)
    const comOffsetX = body.position.x;

    Matter.Body.setInertia(body, body.inertia * ROBOT_INERTIA_MULTIPLIER);

    const entity: RobotEntity = {
      config,
      body,
      comOffsetX,
      turboActiveMs: 0,
      turboCooldownMs: 0,
      kickCooldownMs: 0,
      lastSpeed: 0,
      lastAngle: config.spawnAngle,
      pendingControl: {
        moveX: 0,
        moveY: 0,
        aimAngle: undefined,
        active: false,
      },
    };

    this.placeRobotAtCenter(entity, config.spawnX, config.spawnY, config.spawnAngle);
    return entity;
  }

  private getRobotCenter(entity: RobotEntity): { x: number; y: number } {
    const cos = Math.cos(entity.body.angle);
    const sin = Math.sin(entity.body.angle);
    return {
      x: entity.body.position.x - entity.comOffsetX * cos,
      y: entity.body.position.y - entity.comOffsetX * sin,
    };
  }

  private placeRobotAtCenter(entity: RobotEntity, x: number, y: number, angle: number): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    Matter.Body.setAngle(entity.body, angle);
    Matter.Body.setPosition(entity.body, {
      x: x + entity.comOffsetX * cos,
      y: y + entity.comOffsetX * sin,
    });
  }

  private handleCollisionStart(event: Matter.IEventCollision<Matter.Engine>): void {
    for (const pair of event.pairs) {
      const a = pair.bodyA.parent;
      const b = pair.bodyB.parent;

      let robotBody: Matter.Body | null = null;
      if (a.label === 'ball' && b.label.startsWith('robot:')) {
        robotBody = b;
      } else if (b.label === 'ball' && a.label.startsWith('robot:')) {
        robotBody = a;
      }
      if (robotBody) {
        const id = robotBody.label.slice('robot:'.length);
        const entity = this.robots.get(id);
        if (entity) {
          this.eventQueue.push({ type: 'ballTouch', team: entity.config.team });
          this.callbacks.onBallTouch?.(entity.config.team);
        }
      }

      const aIsRobot = a.label.startsWith('robot:');
      const bIsRobot = b.label.startsWith('robot:');
      const aIsWall = a.label.startsWith('wall:') || a.label.startsWith('goal:');
      const bIsWall = b.label.startsWith('wall:') || b.label.startsWith('goal:');

      if ((aIsRobot && bIsRobot) || (aIsRobot && bIsWall) || (bIsRobot && aIsWall)) {
        const relVx = a.velocity.x - b.velocity.x;
        const relVy = a.velocity.y - b.velocity.y;
        const force = Math.hypot(relVx, relVy);
        const isWallImpact = aIsWall || bIsWall;
        const px = isWallImpact
          ? (aIsRobot ? a.position.x : b.position.x)
          : (a.position.x + b.position.x) * 0.5;
        const py = isWallImpact
          ? (aIsRobot ? a.position.y : b.position.y)
          : (a.position.y + b.position.y) * 0.5;

        this.eventQueue.push({
          type: 'collision',
          point: { x: px, y: py },
          force,
          entityA: a.label,
          entityB: b.label,
          isWallImpact,
          kind: isWallImpact ? 'wall' : 'robot',
        });
      }
    }
  }

  /** Devuelve y limpia la cola de eventos puros emitidos en el último `step()`. */
  drainEvents(): PhysicsEvent[] {
    if (this.eventQueue.length === 0) return [];
    const copy = this.eventQueue.slice();
    this.eventQueue.length = 0;
    return copy;
  }

  private applyPendingControls(): void {
    for (const entity of this.robots.values()) {
      const { body, pendingControl } = entity;
      if (!pendingControl.active) continue;

      const turboActive = entity.turboActiveMs > 0;
      const maxForce = ROBOT_MAX_PUSH_FORCE * (turboActive ? ROBOT_TURBO_MULTIPLIER : 1);
      const { moveX, moveY, aimAngle } = pendingControl;
      const mag = Math.hypot(moveX, moveY);

      if (mag > 0.001) {
        const scale = mag > 1 ? 1 / mag : 1;
        Matter.Body.applyForce(body, body.position, {
          x: moveX * scale * maxForce,
          y: moveY * scale * maxForce,
        });
      }

      const targetAngle = aimAngle !== undefined ? aimAngle : mag > 0.12 ? Math.atan2(moveY, moveX) : undefined;
      if (targetAngle !== undefined) {
        const diff = normalizeAngle(targetAngle - body.angle);
        const desiredAngVel = clamp(diff * 0.25, -ROBOT_TURN_SPEED, ROBOT_TURN_SPEED);
        const blendedAngVel = body.angularVelocity + (desiredAngVel - body.angularVelocity) * 0.45;
        Matter.Body.setAngularVelocity(body, blendedAngVel);
      }
    }
  }

  private applyStabilityDamping(): void {
    const angularFactor = 1 - ROBOT_ANGULAR_DAMPING_STABLE;

    for (const entity of this.robots.values()) {
      const { body } = entity;
      const maxSpeed =
        ROBOT_MAX_SPEED * (entity.turboActiveMs > 0 ? TURBO_SPEED_MULTIPLIER : 1);

      clampBodySpeed(body, maxSpeed);
      Matter.Body.setAngularVelocity(body, body.angularVelocity * angularFactor);
    }

    clampBodySpeed(this.ball, BALL_MAX_SPEED);
  }

  private enforceBallBounds(): void {
    const { x, y } = this.ball.position;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.resetBall(FIELD_CENTER_X, FIELD_CENTER_Y);
      return;
    }

    const r = BALL_RADIUS_PX;
    const inMainField =
      x >= FIELD_LEFT + r * 0.15 &&
      x <= FIELD_RIGHT - r * 0.15 &&
      y >= FIELD_TOP + r * 0.15 &&
      y <= FIELD_BOTTOM - r * 0.15;

    const inGoalYBand = y >= GOAL_Y_MIN - r * 0.25 && y <= GOAL_Y_MAX + r * 0.25;
    const inHomeGoal =
      inGoalYBand && x >= FIELD_LEFT - GOAL_DEPTH_PX && x <= FIELD_LEFT + r;
    const inAwayGoal =
      inGoalYBand && x >= FIELD_RIGHT - r && x <= FIELD_RIGHT + GOAL_DEPTH_PX;

    if (!inMainField && !inHomeGoal && !inAwayGoal) {
      this.resetBall(FIELD_CENTER_X, FIELD_CENTER_Y);
    }
  }

  step(deltaSec: number): void {
    const clampedDelta = clamp(deltaSec, 0, MAX_DELTA_SEC);
    this.accumulator += clampedDelta;

    const dtMs = PHYSICS_FIXED_DT * 1000;
    const subDtMs = dtMs / PHYSICS_SUBSTEPS;

    while (this.accumulator >= PHYSICS_FIXED_DT) {
      for (const entity of this.robots.values()) {
        if (entity.turboActiveMs > 0) {
          entity.turboActiveMs = Math.max(0, entity.turboActiveMs - dtMs);
        }
        if (entity.turboCooldownMs > 0) {
          entity.turboCooldownMs = Math.max(0, entity.turboCooldownMs - dtMs);
        }
        if (entity.kickCooldownMs > 0) {
          entity.kickCooldownMs = Math.max(0, entity.kickCooldownMs - dtMs);
        }
      }

      for (let s = 0; s < PHYSICS_SUBSTEPS; s++) {
        this.applyPendingControls();
        Matter.Engine.update(this.engine, subDtMs);
        this.applyStabilityDamping();
        this.enforceBallBounds();
        this.checkGoal();
      }

      for (const entity of this.robots.values()) {
        const speed = Math.hypot(entity.body.velocity.x, entity.body.velocity.y);
        const acceleration = (speed - entity.lastSpeed) / PHYSICS_FIXED_DT;
        const angularVelocity =
          normalizeAngle(entity.body.angle - entity.lastAngle) / PHYSICS_FIXED_DT;
        const center = this.getRobotCenter(entity);
        entity.lastSpeed = speed;
        entity.lastAngle = entity.body.angle;

        this.eventQueue.push({
          type: 'motion',
          entityId: entity.config.id,
          x: center.x,
          y: center.y,
          angle: entity.body.angle,
          speed,
          acceleration,
          angularVelocity,
          turboActive: entity.turboActiveMs > 0,
        });
      }

      this.accumulator -= PHYSICS_FIXED_DT;
    }
  }

  applyRobotControl(id: string, input: RobotAIInput, dtMs: number): void {
    const entity = this.robots.get(id);
    if (!entity) return;

    // Activar turbo si está disponible
    if (input.turbo && entity.turboActiveMs <= 0 && entity.turboCooldownMs <= 0) {
      entity.turboActiveMs = ROBOT_TURBO_DURATION_MS;
      entity.turboCooldownMs = ROBOT_TURBO_COOLDOWN_MS;
    }

    // Almacenar control para aplicarlo determinísticamente en cada substep fijo
    entity.pendingControl.moveX = clamp(input.moveX, -1, 1);
    entity.pendingControl.moveY = clamp(input.moveY, -1, 1);
    entity.pendingControl.aimAngle = input.aimAngle;
    entity.pendingControl.active = true;

    // Pase o tiro con impulso acotado y cooldown
    if ((input.shoot || input.pass) && entity.kickCooldownMs <= 0 && this.hasBall(id)) {
      const center = this.getRobotCenter(entity);
      const bx = this.ball.position.x - center.x;
      const by = this.ball.position.y - center.y;
      const dist = Math.hypot(bx, by);

      let dirX = Math.cos(entity.body.angle);
      let dirY = Math.sin(entity.body.angle);
      if (dist > 1) {
        const dot = (bx / dist) * dirX + (by / dist) * dirY;
        if (dot < 0.35) {
          dirX = bx / dist;
          dirY = by / dist;
        }
      }

      const power = input.shoot
        ? SHOT_MIN_POWER +
          (SHOT_MAX_POWER - SHOT_MIN_POWER) * clamp(input.shootPower ?? 0.5, 0, 1)
        : PASS_POWER;

      Matter.Body.applyForce(this.ball, this.ball.position, {
        x: dirX * power,
        y: dirY * power,
      });

      entity.kickCooldownMs = KICK_COOLDOWN_MS;
      this.callbacks.onBallTouch?.(entity.config.team);
    }

    // Mantener la firma sin parámetros sin usar en modo estricto
    void dtMs;
  }

  clampRobotToArea(id: string, minX: number, maxX: number, minY: number, maxY: number): void {
    const entity = this.robots.get(id);
    if (!entity) return;

    const center = this.getRobotCenter(entity);
    const clampedX = clamp(center.x, minX, maxX);
    const clampedY = clamp(center.y, minY, maxY);

    if (clampedX === center.x && clampedY === center.y) return;

    const dx = clampedX - center.x;
    const dy = clampedY - center.y;
    Matter.Body.setPosition(entity.body, {
      x: entity.body.position.x + dx,
      y: entity.body.position.y + dy,
    });

    // Anular únicamente la componente de velocidad saliente para evitar rebotes/jitter
    let { x: vx, y: vy } = entity.body.velocity;
    if (center.x < minX && vx < 0) vx = 0;
    if (center.x > maxX && vx > 0) vx = 0;
    if (center.y < minY && vy < 0) vy = 0;
    if (center.y > maxY && vy > 0) vy = 0;

    Matter.Body.setVelocity(entity.body, { x: vx, y: vy });
  }

  resetBall(x: number = FIELD_CENTER_X, y: number = FIELD_CENTER_Y): void {
    Matter.Body.setPosition(this.ball, { x, y });
    Matter.Body.setVelocity(this.ball, { x: 0, y: 0 });
    Matter.Body.setAngularVelocity(this.ball, 0);
    this.goalTriggered = false;
    this.lastGoalTeam = null;
  }

  resetRobot(id: string, x: number, y: number, angle: number): void {
    const entity = this.robots.get(id);
    if (!entity) return;

    this.placeRobotAtCenter(entity, x, y, angle);
    Matter.Body.setVelocity(entity.body, { x: 0, y: 0 });
    Matter.Body.setAngularVelocity(entity.body, 0);

    entity.turboActiveMs = 0;
    entity.turboCooldownMs = 0;
    entity.kickCooldownMs = 0;
    entity.pendingControl.moveX = 0;
    entity.pendingControl.moveY = 0;
    entity.pendingControl.aimAngle = undefined;
    entity.pendingControl.active = false;
  }

  getBallSnapshot(): BallStateSnapshot {
    return {
      x: this.ball.position.x,
      y: this.ball.position.y,
      vx: this.ball.velocity.x,
      vy: this.ball.velocity.y,
      radius: BALL_RADIUS_PX,
    };
  }

  getRobotSnapshot(
    id: string,
    isControlled: boolean,
    inOwnPenaltyArea: boolean,
  ): RobotStateSnapshot {
    const entity = this.robots.get(id);
    if (!entity) {
      throw new Error(`PhysicsWorld: robot "${id}" not found`);
    }

    const center = this.getRobotCenter(entity);
    const turboState = this.getRobotTurboState(id);

    return {
      id: entity.config.id,
      team: entity.config.team,
      role: entity.config.role,
      x: center.x,
      y: center.y,
      vx: entity.body.velocity.x,
      vy: entity.body.velocity.y,
      angle: entity.body.angle,
      isControlled,
      turboCooldownRatio: turboState.cooldownRatio,
      turboActive: turboState.active,
      hasBall: this.hasBall(id),
      inOwnPenaltyArea,
    };
  }

  getAllRobotSnapshots(
    controlledId: string | null,
    isInOwnArea: (x: number, y: number, team: TeamId) => boolean,
  ): RobotStateSnapshot[] {
    const snapshots: RobotStateSnapshot[] = [];
    for (const entity of this.robots.values()) {
      const center = this.getRobotCenter(entity);
      const inOwnArea = isInOwnArea(center.x, center.y, entity.config.team);
      snapshots.push(
        this.getRobotSnapshot(
          entity.config.id,
          entity.config.id === controlledId,
          inOwnArea,
        ),
      );
    }
    return snapshots;
  }

  isPointInPenaltyArea(x: number, y: number, team: TeamId): boolean {
    const halfH = PENALTY_AREA_HEIGHT_PX / 2;
    if (y < FIELD_CENTER_Y - halfH || y > FIELD_CENTER_Y + halfH) {
      return false;
    }
    if (team === 'home') {
      return x >= FIELD_LEFT && x <= FIELD_LEFT + PENALTY_AREA_WIDTH_PX;
    }
    return x >= FIELD_RIGHT - PENALTY_AREA_WIDTH_PX && x <= FIELD_RIGHT;
  }

  getRobotTurboState(id: string): { active: boolean; cooldownRatio: number } {
    const entity = this.robots.get(id);
    if (!entity) {
      return { active: false, cooldownRatio: 0 };
    }
    return {
      active: entity.turboActiveMs > 0,
      cooldownRatio: clamp(entity.turboCooldownMs / ROBOT_TURBO_COOLDOWN_MS, 0, 1),
    };
  }

  getRobotSpeedForward(id: string): number {
    const entity = this.robots.get(id);
    if (!entity) return 0;
    const { x: vx, y: vy } = entity.body.velocity;
    return vx * Math.cos(entity.body.angle) + vy * Math.sin(entity.body.angle);
  }

  hasBall(id: string): boolean {
    const entity = this.robots.get(id);
    if (!entity) return false;
    const center = this.getRobotCenter(entity);
    const dx = this.ball.position.x - center.x;
    const dy = this.ball.position.y - center.y;
    return Math.hypot(dx, dy) <= ROBOT_POSSESSION_DIST_PX;
  }

  checkGoal(): TeamId | null {
    if (this.goalTriggered) {
      return this.lastGoalTeam;
    }

    const { x, y } = this.ball.position;
    if (y >= GOAL_Y_MIN && y <= GOAL_Y_MAX) {
      if (x + BALL_RADIUS_PX < FIELD_LEFT) {
        this.goalTriggered = true;
        this.lastGoalTeam = 'away';
        this.callbacks.onGoal?.('away');
        return 'away';
      }
      if (x - BALL_RADIUS_PX > FIELD_RIGHT) {
        this.goalTriggered = true;
        this.lastGoalTeam = 'home';
        this.callbacks.onGoal?.('home');
        return 'home';
      }
    }

    return null;
  }

  dispose(): void {
    Matter.Events.off(this.engine, 'collisionStart', this.collisionHandler);
    Matter.Composite.clear(this.engine.world, false);
    Matter.Engine.clear(this.engine);
    this.robots.clear();
  }
}
