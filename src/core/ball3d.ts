import * as CANNON from 'cannon-es';
import {
  BALL_DIAMETER_CM,
  CHAMFER_SIZE_CM,
  FIELD_CENTER_X,
  FIELD_CENTER_Y,
  FIELD_HEIGHT_CM,
  FIELD_WIDTH_CM,
  GOAL_DEPTH_CM,
  GOAL_OPENING_CM,
  PHYSICS_FIXED_DT,
  ROBOT_LENGTH_CM,
  ROBOT_WIDTH_CM,
  WALL_HEIGHT_CM,
  WORLD_UNITS_PER_PX,
  cmToWorld,
} from './constants';
import type {
  BallStateSnapshot,
  PhysicsEvent,
  RobotConfig,
  RobotStateSnapshot,
  TeamId,
} from './types';

export interface Ball3DCallbacks {
  onGoal?: (scoringTeam: TeamId) => void;
  onBallTouch?: (team: TeamId) => void;
  onCollision?: (pairKey: string, relSpeed: number) => void;
}

const GRAVITY_Y = -28; // gravedad realista escalada a 1 cm = 0.04 u con lectura arcade
const BALL_RADIUS = cmToWorld(BALL_DIAMETER_CM / 2); // 0.12 u (radio 3 cm)
const BALL_FLOOR_RESTITUTION = 0.46; // rebote suave de goma espuma contra el piso
const BALL_WALL_RESTITUTION = 0.55; // rebote contra paredes/chaflanes
const BALL_ROBOT_RESTITUTION = 0.45; // rebote contra robots
const BALL_MASS = 0.045;
const BALL_LINEAR_DAMPING = 0.22;
const BALL_ANGULAR_DAMPING = 0.26;
const MAX_BALL_SPEED = 11.5; // u/s (evita tunneling)
const MAX_DELTA_SEC = 0.05;

const HALF_FIELD_W = cmToWorld(FIELD_WIDTH_CM / 2); // 5.0
const HALF_FIELD_H = cmToWorld(FIELD_HEIGHT_CM / 2); // 3.2
const WALL_H = cmToWorld(WALL_HEIGHT_CM); // 0.60
const WALL_THICK = cmToWorld(26); // 1.04 u hacia afuera (imposible atravesar)
const CHAMFER = cmToWorld(CHAMFER_SIZE_CM); // 0.80
const GOAL_HALF_OPEN = cmToWorld(GOAL_OPENING_CM / 2); // 0.60
const GOAL_DEPTH = cmToWorld(GOAL_DEPTH_CM); // 0.56
const CROSSBAR_RADIUS = cmToWorld(1.2); // 0.048

const ROBOT_HALF_LEN = cmToWorld(ROBOT_LENGTH_CM / 2); // 0.40
const ROBOT_HALF_WID = cmToWorld(ROBOT_WIDTH_CM / 2); // 0.30
const ROBOT_BODY_HALF_X = cmToWorld(15 / 2); // 0.30
const ROBOT_BODY_HALF_Y = cmToWorld(5.1 / 2); // 0.102
const ROBOT_BODY_HALF_Z = cmToWorld(12 / 2); // 0.24
const ROBOT_FORK_HALF_X = cmToWorld(5 / 2); // 0.10
const ROBOT_FORK_HALF_Y = cmToWorld(2.2 / 2); // 0.044
const ROBOT_FORK_HALF_Z = cmToWorld(2 / 2); // 0.04

function worldXToPx(wx: number): number {
  return FIELD_CENTER_X + wx / WORLD_UNITS_PER_PX;
}

function worldZToPx(wz: number): number {
  return FIELD_CENTER_Y + wz / WORLD_UNITS_PER_PX;
}

function pxToWorldX(px: number): number {
  return (px - FIELD_CENTER_X) * WORLD_UNITS_PER_PX;
}

function pxToWorldZ(py: number): number {
  return (py - FIELD_CENTER_Y) * WORLD_UNITS_PER_PX;
}

interface KinematicRobot {
  team: TeamId;
  body: CANNON.Body;
  worldX: number;
  worldZ: number;
}

/**
 * Física 3D real exclusiva de la pelota usando `cannon-es`:
 * - Gravedad real y rebote suave de goma espuma (piso 0.46, pared 0.55, robot 0.45).
 * - Paredes gruesas hacia afuera (15 cm alto), 4 chaflanes diagonales y travesaño real en ambos arcos.
 * - Robots sincronizados como colisionadores 3D kinemáticos (chasis + horquilla abierta).
 * - Tiro cargado con impulso vertical (vy) y empuje ascendente anti-compresión cerca de paredes.
 */
export class BallPhysics3D {
  private readonly world: CANNON.World;
  private readonly callbacks: Ball3DCallbacks;
  private readonly ballBody: CANNON.Body;
  private readonly robots = new Map<string, KinematicRobot>();

  private readonly floorMat: CANNON.Material;
  private readonly wallMat: CANNON.Material;
  private readonly robotMat: CANNON.Material;
  private readonly ballMat: CANNON.Material;
  private readonly eventQueue: PhysicsEvent[] = [];

  private accumulator = 0;
  private goalTriggered = false;
  private touchCooldown = 0;
  private squeezeCooldown = 0;

  constructor(robotConfigs: RobotConfig[], callbacks: Ball3DCallbacks = {}) {
    this.callbacks = callbacks;

    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, GRAVITY_Y, 0),
    });
    this.world.allowSleep = false;
    this.world.broadphase = new CANNON.NaiveBroadphase();
    const solver = this.world.solver as CANNON.GSSolver;
    solver.iterations = 10;

    this.floorMat = new CANNON.Material('floor');
    this.wallMat = new CANNON.Material('wall');
    this.robotMat = new CANNON.Material('robot');
    this.ballMat = new CANNON.Material('ball');

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.ballMat, this.floorMat, {
        friction: 0.42,
        restitution: BALL_FLOOR_RESTITUTION,
      }),
    );
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.ballMat, this.wallMat, {
        friction: 0.22,
        restitution: BALL_WALL_RESTITUTION,
      }),
    );
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.ballMat, this.robotMat, {
        friction: 0.08,
        restitution: BALL_ROBOT_RESTITUTION,
      }),
    );

    this.createFloorAndWalls();

    // Pelota esférica 3D Ø 6 cm (radio 0.12 u)
    this.ballBody = new CANNON.Body({
      mass: BALL_MASS,
      material: this.ballMat,
      shape: new CANNON.Sphere(BALL_RADIUS),
      position: new CANNON.Vec3(0, BALL_RADIUS + 0.28, 0),
      linearDamping: BALL_LINEAR_DAMPING,
      angularDamping: BALL_ANGULAR_DAMPING,
    });
    this.world.addBody(this.ballBody);

    // Colisionadores kinemáticos 3D de los robots
    for (const cfg of robotConfigs) {
      const body = this.createRobotCollider(cfg.id);
      this.world.addBody(body);
      this.robots.set(cfg.id, {
        team: cfg.team,
        body,
        worldX: pxToWorldX(cfg.spawnX),
        worldZ: pxToWorldZ(cfg.spawnY),
      });
    }

    // Detección de colisiones y primer toque del robot en el saque inicial
    this.ballBody.addEventListener(
      'collide',
      (e: { body: CANNON.Body; contact?: CANNON.ContactEquation }) => {
        const rawRel =
          e.contact?.getImpactVelocityAlongNormal?.() ??
          Math.hypot(
            this.ballBody.velocity.x - e.body.velocity.x,
            this.ballBody.velocity.y - e.body.velocity.y,
            this.ballBody.velocity.z - e.body.velocity.z,
          );
        const relSpeed = Math.abs(rawRel);
        const otherMat = e.body.material?.name ?? 'other';
        this.eventQueue.push({
          type: 'collision',
          point: {
            x: worldXToPx(this.ballBody.position.x),
            y: worldZToPx(this.ballBody.position.z),
          },
          force: relSpeed,
          entityA: 'ball',
          entityB: otherMat,
          isWallImpact: otherMat === 'wall',
          kind: otherMat === 'robot' ? 'robot' : otherMat === 'wall' ? 'wall' : 'ball',
        });
        this.callbacks.onCollision?.(`ball-${otherMat}`, relSpeed);

        if (this.touchCooldown > 0) return;
        for (const r of this.robots.values()) {
          if (r.body === e.body) {
            this.touchCooldown = 0.08;
            this.eventQueue.push({ type: 'ballTouch', team: r.team });
            this.callbacks.onBallTouch?.(r.team);
            break;
          }
        }
      },
    );
  }

  private addStaticBox(
    hx: number,
    hy: number,
    hz: number,
    x: number,
    y: number,
    z: number,
    rotY = 0,
  ): void {
    const body = new CANNON.Body({
      type: CANNON.Body.STATIC,
      material: this.wallMat,
      shape: new CANNON.Box(new CANNON.Vec3(hx, hy, hz)),
      position: new CANNON.Vec3(x, y, z),
    });
    if (rotY !== 0) {
      body.quaternion.setFromEuler(0, rotY, 0);
    }
    this.world.addBody(body);
  }

  private createFloorAndWalls(): void {
    // Piso y = 0
    const floor = new CANNON.Body({
      type: CANNON.Body.STATIC,
      material: this.floorMat,
      shape: new CANNON.Plane(),
    });
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(floor);

    const wallHalfH = WALL_H / 2 + 0.05; // leve margen extra superior
    const wallY = wallHalfH;
    const ht = WALL_THICK / 2;

    // Paredes trasera (-Z) y frontal (+Z) gruesas hacia afuera
    this.addStaticBox(
      HALF_FIELD_W + WALL_THICK,
      wallHalfH,
      ht,
      0,
      wallY,
      -HALF_FIELD_H - ht,
    );
    this.addStaticBox(
      HALF_FIELD_W + WALL_THICK,
      wallHalfH,
      ht,
      0,
      wallY,
      HALF_FIELD_H + ht,
    );

    // Paredes laterales divididas (línea de gol abierta)
    const sideSpan = HALF_FIELD_H - GOAL_HALF_OPEN;
    const sideZ = GOAL_HALF_OPEN + sideSpan / 2;
    for (const sx of [-1, 1]) {
      this.addStaticBox(
        ht,
        wallHalfH,
        sideSpan / 2,
        sx * (HALF_FIELD_W + ht),
        wallY,
        -sideZ,
      );
      this.addStaticBox(
        ht,
        wallHalfH,
        sideSpan / 2,
        sx * (HALF_FIELD_W + ht),
        wallY,
        sideZ,
      );
    }

    // 4 chaflanes diagonales de 20 cm (0.80 u)
    const corners: Array<{ x1: number; z1: number; x2: number; z2: number }> = [
      { x1: -HALF_FIELD_W, z1: -HALF_FIELD_H + CHAMFER, x2: -HALF_FIELD_W + CHAMFER, z2: -HALF_FIELD_H },
      { x1: HALF_FIELD_W - CHAMFER, z1: -HALF_FIELD_H, x2: HALF_FIELD_W, z2: -HALF_FIELD_H + CHAMFER },
      { x1: -HALF_FIELD_W, z1: HALF_FIELD_H - CHAMFER, x2: -HALF_FIELD_W + CHAMFER, z2: HALF_FIELD_H },
      { x1: HALF_FIELD_W - CHAMFER, z1: HALF_FIELD_H, x2: HALF_FIELD_W, z2: HALF_FIELD_H - CHAMFER },
    ];

    for (const c of corners) {
      const dx = c.x2 - c.x1;
      const dz = c.z2 - c.z1;
      const len = Math.hypot(dx, dz);
      const midX = (c.x1 + c.x2) / 2;
      const midZ = (c.z1 + c.z2) / 2;

      // Normal hacia afuera de la cancha
      let nx = -dz / len;
      let nz = dx / len;
      if (nx * -midX + nz * -midZ > 0) {
        nx = -nx;
        nz = -nz;
      }

      const rotY = -Math.atan2(dz, dx);
      this.addStaticBox(
        len / 2,
        wallHalfH,
        ht,
        midX + nx * ht,
        wallY,
        midZ + nz * ht,
        rotY,
      );
    }

    // Arcos exteriores + travesaño real a 15 cm (y = WALL_H)
    for (const sx of [-1, 1]) {
      const backX = sx * (HALF_FIELD_W + GOAL_DEPTH + ht);
      const sideX = sx * (HALF_FIELD_W + GOAL_DEPTH / 2);

      // Fondo y costados del arco (sin invadir abertura ni interior)
      this.addStaticBox(ht, wallHalfH, GOAL_HALF_OPEN + WALL_THICK, backX, wallY, 0);
      this.addStaticBox(
        GOAL_DEPTH / 2,
        wallHalfH,
        ht,
        sideX,
        wallY,
        -GOAL_HALF_OPEN - ht,
      );
      this.addStaticBox(
        GOAL_DEPTH / 2,
        wallHalfH,
        ht,
        sideX,
        wallY,
        GOAL_HALF_OPEN + ht,
      );

      // Travesaño real montado justo en el borde superior (y = WALL_H + CROSSBAR_RADIUS * 0.5)
      this.addStaticBox(
        CROSSBAR_RADIUS,
        CROSSBAR_RADIUS,
        GOAL_HALF_OPEN + CROSSBAR_RADIUS,
        sx * HALF_FIELD_W,
        WALL_H + CROSSBAR_RADIUS * 0.5,
        0,
      );

      // Techo invisible del arco para contener pelota dentro de la red
      this.addStaticBox(
        GOAL_DEPTH / 2 + 0.05,
        0.04,
        GOAL_HALF_OPEN + 0.05,
        sideX,
        WALL_H + 0.04,
        0,
      );
    }
  }

  private createRobotCollider(id: string): CANNON.Body {
    const body = new CANNON.Body({
      type: CANNON.Body.KINEMATIC,
      mass: 0,
      material: this.robotMat,
    });
    // Chasis compacto (centro en -0.10, frente hacia +X)
    body.addShape(
      new CANNON.Box(
        new CANNON.Vec3(ROBOT_BODY_HALF_X, ROBOT_BODY_HALF_Y, ROBOT_BODY_HALF_Z),
      ),
      new CANNON.Vec3(-0.10, ROBOT_BODY_HALF_Y + cmToWorld(0.8), 0),
    );
    // Horquilla delantera abierta (brazos laterales dejando canal libre de 0.52 u)
    const forkZ = ROBOT_HALF_WID - ROBOT_FORK_HALF_Z; // ±0.26
    for (const side of [-1, 1]) {
      body.addShape(
        new CANNON.Box(
          new CANNON.Vec3(ROBOT_FORK_HALF_X, ROBOT_FORK_HALF_Y, ROBOT_FORK_HALF_Z),
        ),
        new CANNON.Vec3(
          ROBOT_HALF_LEN - ROBOT_FORK_HALF_X,
          ROBOT_FORK_HALF_Y + cmToWorld(0.8),
          side * forkZ,
        ),
      );
    }
    void id;
    return body;
  }

  syncRobot(snap: RobotStateSnapshot): void {
    const entry = this.robots.get(snap.id);
    if (!entry) return;
    const wx = pxToWorldX(snap.x);
    const wz = pxToWorldZ(snap.y);
    entry.worldX = wx;
    entry.worldZ = wz;
    entry.body.position.set(wx, 0, wz);
    entry.body.quaternion.setFromEuler(0, -snap.angle, 0);
    // Velocidad en u/s aproximada para transferir impulso limpio a la pelota
    entry.body.velocity.set(snap.vx * WORLD_UNITS_PER_PX * 60, 0, snap.vy * WORLD_UNITS_PER_PX * 60);
  }

  applyKick(
    dirX: number,
    dirZ: number,
    chargeRatio: number,
    isShot: boolean,
    team: TeamId,
  ): void {
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len;
    const nz = dirZ / len;

    const clamped = Math.max(0, Math.min(1, chargeRatio));
    const hSpeed = isShot ? 4.8 + clamped * 5.2 : 4.2;
    // Tiro cargado con X añade impulso vertical (vy) suave para pique natural de goma espuma
    const vy = isShot ? 0.9 + clamped * 2.0 : 0.15;

    this.ballBody.velocity.set(nx * hSpeed, vy, nz * hSpeed);
    this.clampBallSpeed();
    this.callbacks.onBallTouch?.(team);
  }

  private clampBallSpeed(): void {
    const v = this.ballBody.velocity;
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed > MAX_BALL_SPEED) {
      const scale = MAX_BALL_SPEED / speed;
      v.x *= scale;
      v.y *= scale;
      v.z *= scale;
    }
  }

  private applyAntiSqueezePop(): void {
    if (this.squeezeCooldown > 0) return;

    const { x, y, z } = this.ballBody.position;
    if (y > 0.24) return; // solo cuando está apretada abajo

    const nearWall =
      Math.abs(x) > HALF_FIELD_W - 0.38 || Math.abs(z) > HALF_FIELD_H - 0.38;
    if (!nearWall) return;

    let closeRobots = 0;
    for (const r of this.robots.values()) {
      const d = Math.hypot(r.worldX - x, r.worldZ - z);
      if (d < 0.68) closeRobots++;
    }

    if (closeRobots >= 2) {
      // Empuje suave hacia arriba en 3D en lugar de comprimir/expulsar fuera de cancha
      this.ballBody.velocity.y = Math.max(this.ballBody.velocity.y, 2.8);
      this.ballBody.velocity.x += -Math.sign(x || 1) * 0.9;
      this.ballBody.velocity.z += -Math.sign(z || 1) * 0.9;
      this.squeezeCooldown = 0.22;
    }
  }

  private enforceWatchdog(): void {
    const { x, y, z } = this.ballBody.position;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      this.reset(FIELD_CENTER_X, FIELD_CENTER_Y);
      return;
    }

    const inMain =
      Math.abs(x) <= HALF_FIELD_W + BALL_RADIUS * 0.35 &&
      Math.abs(z) <= HALF_FIELD_H + BALL_RADIUS * 0.35;
    const inGoalZ = Math.abs(z) <= GOAL_HALF_OPEN + BALL_RADIUS * 0.5;
    const inHomeGoal =
      inGoalZ &&
      x >= -HALF_FIELD_W - GOAL_DEPTH - BALL_RADIUS * 0.5 &&
      x <= -HALF_FIELD_W + BALL_RADIUS;
    const inAwayGoal =
      inGoalZ &&
      x <= HALF_FIELD_W + GOAL_DEPTH + BALL_RADIUS * 0.5 &&
      x >= HALF_FIELD_W - BALL_RADIUS;

    if ((!inMain && !inHomeGoal && !inAwayGoal) || y < -0.5 || y > 3.5) {
      this.reset(FIELD_CENTER_X, FIELD_CENTER_Y);
    }
  }

  private checkGoal(): TeamId | null {
    if (this.goalTriggered) return null;
    const { x, y, z } = this.ballBody.position;
    const inGoalZ = Math.abs(z) <= GOAL_HALF_OPEN - BALL_RADIUS * 0.15;
    const underCrossbar = y <= WALL_H;

    if (!inGoalZ || !underCrossbar) return null;

    if (x + BALL_RADIUS < -HALF_FIELD_W) {
      this.goalTriggered = true;
      this.eventQueue.push({ type: 'goal', scoringTeam: 'away' });
      this.callbacks.onGoal?.('away');
      return 'away';
    }
    if (x - BALL_RADIUS > HALF_FIELD_W) {
      this.goalTriggered = true;
      this.eventQueue.push({ type: 'goal', scoringTeam: 'home' });
      this.callbacks.onGoal?.('home');
      return 'home';
    }
    return null;
  }

  /** Devuelve y limpia la cola de eventos puros emitidos por la pelota 3D. */
  drainEvents(): PhysicsEvent[] {
    if (this.eventQueue.length === 0) return [];
    const copy = this.eventQueue.slice();
    this.eventQueue.length = 0;
    return copy;
  }

  step(deltaSec: number): void {
    const dt = Math.max(0, Math.min(deltaSec, MAX_DELTA_SEC));
    this.accumulator += dt;
    this.touchCooldown = Math.max(0, this.touchCooldown - dt);
    this.squeezeCooldown = Math.max(0, this.squeezeCooldown - dt);

    while (this.accumulator >= PHYSICS_FIXED_DT) {
      const v = this.ballBody.velocity;
      const speed = Math.hypot(v.x, v.y, v.z);
      const subSteps = speed > 6.5 ? 4 : 2;
      const subDt = PHYSICS_FIXED_DT / subSteps;

      for (let i = 0; i < subSteps; i++) {
        this.applyAntiSqueezePop();
        this.world.step(subDt);
        this.clampBallSpeed();
        this.enforceWatchdog();
        this.checkGoal();
      }
      this.accumulator -= PHYSICS_FIXED_DT;
    }
  }

  reset(pxX: number = FIELD_CENTER_X, pxY: number = FIELD_CENTER_Y): void {
    this.ballBody.position.set(
      pxToWorldX(pxX),
      BALL_RADIUS + 0.34, // leve caída para mostrar el rebote de goma espuma
      pxToWorldZ(pxY),
    );
    this.ballBody.velocity.set(0, 0, 0);
    this.ballBody.angularVelocity.set(0, 0, 0);
    this.goalTriggered = false;
  }

  getWorldPosition(): { x: number; y: number; z: number } {
    return {
      x: this.ballBody.position.x,
      y: Math.max(BALL_RADIUS, this.ballBody.position.y),
      z: this.ballBody.position.z,
    };
  }

  getSnapshot(): BallStateSnapshot {
    const { x, y, z } = this.ballBody.position;
    const { x: vx, y: vy, z: vz } = this.ballBody.velocity;
    return {
      x: worldXToPx(x),
      y: worldZToPx(z),
      vx: vx / (WORLD_UNITS_PER_PX * 60),
      vy: vz / (WORLD_UNITS_PER_PX * 60),
      radius: 12,
      z: Math.max(0, y - BALL_RADIUS),
      vz: vy,
    };
  }

  dispose(): void {
    this.robots.clear();
  }
}
