import { clamp, computeTankDrive, normalizeAngle } from '../../src/core';
import { SUMO_PRESETS, type SumoPreset } from './megaPresets';
import type { MegaFormation, MegaSide } from './megaRules';

/**
 * Medidas reales oficiales Mega Sumo LARA (en cm):
 * - Dohyo circular: Ø 154 cm (radio 77 cm)
 * - Borde blanco (tawara): 5.0 cm
 * - Robots: 20 × 20 cm, 3.0 kg, pala frontal plana
 */
export const MEGA_DOHYO_DIAMETER_CM = 154;
export const MEGA_DOHYO_RADIUS_CM = MEGA_DOHYO_DIAMETER_CM / 2; // 77 cm
export const MEGA_WHITE_BORDER_CM = 5.0;
export const MEGA_ROBOT_SIZE_CM = 20;
export const MEGA_ROBOT_HALF_CM = MEGA_ROBOT_SIZE_CM / 2; // 10 cm
export const SIDE_PIN_OFFSET_LIMIT_CM = 5.0; // |offset| <= 5 cm -> Side Pin; > 5 cm -> Torque de esquina

export const MEGA_SENSOR_RANGE_CM = 56;
export const MEGA_SENSOR_HALF_FOV_RAD = 0.24; // ~27.5° total
export const MEGA_SIDE_SENSOR_OFFSET_RAD = Math.PI / 2; // ±90° perpendiculares
export type MegaSensorMode = 1 | 3;

export interface MegaInput {
  forward: boolean;
  backward: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  speedScale?: number;
  turnScale?: number;
}

export interface MegaRobot {
  id: MegaSide;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angularVelocity: number;
  mass: number;
  halfSize: number;
  throttle: number;
  detectsOpponent: boolean;
  detectsFront: boolean;
  detectsLeft: boolean;
  detectsRight: boolean;
  leftIrOnWhite: boolean;
  rightIrOnWhite: boolean;
  fallen: boolean;
  wheelPhase: number;
  pushPowerScore: number;
}

export interface MegaEvent {
  type: 'clash' | 'ringOut' | 'wheelSmoke';
  x: number;
  y: number;
  force: number;
  side?: MegaSide;
  word?: 'CLANG!' | 'POW!' | 'BONK!';
}

interface SatResult {
  colliding: boolean;
  /** Normal unitaria apuntando desde A hacia B */
  nx: number;
  ny: number;
  penetration: number;
}

function getObbCorners(r: MegaRobot, expandCm = 0): Array<{ x: number; y: number }> {
  const h = r.halfSize + expandCm;
  const c = Math.cos(r.angle);
  const s = Math.sin(r.angle);
  return [
    { x: r.x + c * h - s * h, y: r.y + s * h + c * h },
    { x: r.x + c * h + s * h, y: r.y + s * h - c * h },
    { x: r.x - c * h + s * h, y: r.y - s * h - c * h },
    { x: r.x - c * h - s * h, y: r.y - s * h + c * h },
  ];
}

/**
 * Colisión exacta 2D OBB vs OBB mediante SAT (Separating Axis Theorem).
 * Evalúa los 4 ejes normales únicos de ambos rectángulos rotados (20 × 20 cm).
 */
export function testObbSat(a: MegaRobot, b: MegaRobot, expandCm = 0): SatResult {
  const cornersA = getObbCorners(a, expandCm);
  const cornersB = getObbCorners(b, expandCm);

  const axes = [
    { x: Math.cos(a.angle), y: Math.sin(a.angle) },
    { x: -Math.sin(a.angle), y: Math.cos(a.angle) },
    { x: Math.cos(b.angle), y: Math.sin(b.angle) },
    { x: -Math.sin(b.angle), y: Math.cos(b.angle) },
  ];

  let minOverlap = Infinity;
  let bestAxisX = 1;
  let bestAxisY = 0;

  for (const axis of axes) {
    let minA = Infinity;
    let maxA = -Infinity;
    for (const p of cornersA) {
      const proj = p.x * axis.x + p.y * axis.y;
      if (proj < minA) minA = proj;
      if (proj > maxA) maxA = proj;
    }

    let minB = Infinity;
    let maxB = -Infinity;
    for (const p of cornersB) {
      const proj = p.x * axis.x + p.y * axis.y;
      if (proj < minB) minB = proj;
      if (proj > maxB) maxB = proj;
    }

    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= 0) {
      return { colliding: false, nx: 0, ny: 0, penetration: 0 };
    }

    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestAxisX = axis.x;
      bestAxisY = axis.y;
    }
  }

  // Asegurar que la normal apunte siempre de A hacia B
  const dcx = b.x - a.x;
  const dcy = b.y - a.y;
  if (dcx * bestAxisX + dcy * bestAxisY < 0) {
    bestAxisX = -bestAxisX;
    bestAxisY = -bestAxisY;
  }

  return { colliding: true, nx: bestAxisX, ny: bestAxisY, penetration: minOverlap };
}

export class MegaPhysics {
  readonly dohyoRadiusCm: number;
  readonly whiteBorderCm: number;
  readonly robotSizeCm: number;
  readonly robotHalfCm: number;
  readonly robotMassKg: number;
  readonly sidePinLimitCm: number;
  readonly startOffsetCm: number;

  readonly player: MegaRobot;
  readonly ai: MegaRobot;
  private readonly events: MegaEvent[] = [];
  private clashCooldown = 0;
  private smokeTimerP = 0;
  private smokeTimerA = 0;

  pushPowerMultiplier = 1.0;
  sensorRangeCm: number;
  playerSensorMode: MegaSensorMode = 1;
  inContact = false;
  headOnLock = false;
  sidePinLock = false;
  sidePinDefender: MegaSide | null = null;
  lastContactOffsetCm = 0;
  playerQteBonus = 0;
  aiQteBonus = 0;

  constructor(preset: SumoPreset = SUMO_PRESETS.mega) {
    this.dohyoRadiusCm = preset.dohyoDiameterCm / 2;
    this.whiteBorderCm = preset.whiteBorderCm;
    this.robotSizeCm = preset.robotSizeCm;
    this.robotHalfCm = preset.robotSizeCm / 2;
    this.robotMassKg = preset.robotMassKg;
    this.sidePinLimitCm = this.robotHalfCm * 0.5;
    this.startOffsetCm = this.robotSizeCm * 1.1;
    this.sensorRangeCm = preset.defaultSensorRangeCm;

    this.player = this.makeRobot('player', 0, this.startOffsetCm, 0);
    this.ai = this.makeRobot('ai', 0, -this.startOffsetCm, Math.PI);
  }

  private makeRobot(id: MegaSide, x: number, y: number, angle: number): MegaRobot {
    return {
      id,
      x,
      y,
      vx: 0,
      vy: 0,
      angle,
      angularVelocity: 0,
      mass: this.robotMassKg,
      halfSize: this.robotHalfCm,
      throttle: 0,
      detectsOpponent: false,
      detectsFront: false,
      detectsLeft: false,
      detectsRight: false,
      leftIrOnWhite: false,
      rightIrOnWhite: false,
      fallen: false,
      wheelPhase: 0,
      pushPowerScore: 0,
    };
  }

  resetPositions(formation: MegaFormation): void {
    this.events.length = 0;
    this.inContact = false;
    this.headOnLock = false;
    this.sidePinLock = false;
    this.sidePinDefender = null;
    this.lastContactOffsetCm = 0;
    this.playerQteBonus = 0;
    this.aiQteBonus = 0;
    this.clashCooldown = 0;

    if (formation === 'facing') {
      Object.assign(this.player, this.makeRobot('player', -this.robotSizeCm, 0, 0));
      Object.assign(this.ai, this.makeRobot('ai', this.robotSizeCm, 0, Math.PI));
    } else {
      // Estándar oficial por defecto: centrados en x = 0 sobre las shikiri-sen horizontales
      // Jugador (rojo) abajo mirando a la derecha (0°), IA (azul) arriba mirando a la izquierda (180°)
      Object.assign(this.player, this.makeRobot('player', 0, this.startOffsetCm, 0));
      Object.assign(this.ai, this.makeRobot('ai', 0, -this.startOffsetCm, Math.PI));
    }
    this.updateAllSensors();
  }

  addQteBonus(winner: MegaSide, delta = 0.1): void {
    if (winner === 'player') {
      this.playerQteBonus = Math.min(1.5, this.playerQteBonus + delta);
    } else {
      this.aiQteBonus = Math.min(1.5, this.aiQteBonus + delta);
    }
  }

  resetQteBonus(): void {
    this.playerQteBonus = 0;
    this.aiQteBonus = 0;
  }

  drainEvents(): MegaEvent[] {
    if (this.events.length === 0) return [];
    const copy = this.events.slice();
    this.events.length = 0;
    return copy;
  }

  private checkSensorCone(self: MegaRobot, other: MegaRobot, angleOffsetRad = 0): boolean {
    const dx = other.x - self.x;
    const dy = other.y - self.y;
    const dist = Math.hypot(dx, dy);
    if (dist > this.sensorRangeCm + other.halfSize) return false;
    const angToOther = Math.atan2(dy, dx);
    const diff = Math.abs(normalizeAngle(angToOther - (self.angle + angleOffsetRad)));
    // Considerar el ancho físico real del rival (20×20 cm) para que coincida con el haz visual
    const angularWidthBonus = Math.atan2(other.halfSize * 0.7, Math.max(dist, 1));
    return diff <= MEGA_SENSOR_HALF_FOV_RAD + angularWidthBonus;
  }

  private updateIrSensors(r: MegaRobot): void {
    const fwd = r.halfSize - 0.8;
    const side = r.halfSize - 2.2;
    const cos = Math.cos(r.angle);
    const sin = Math.sin(r.angle);

    const lx = r.x + cos * fwd + sin * side;
    const ly = r.y + sin * fwd - cos * side;
    const rx = r.x + cos * fwd - sin * side;
    const ry = r.y + sin * fwd + cos * side;

    const innerWhite = this.dohyoRadiusCm - this.whiteBorderCm - 0.8;
    const ld = Math.hypot(lx, ly);
    const rd = Math.hypot(rx, ry);

    r.leftIrOnWhite = ld >= innerWhite && ld <= this.dohyoRadiusCm + 2.0;
    r.rightIrOnWhite = rd >= innerWhite && rd <= this.dohyoRadiusCm + 2.0;
  }

  private updateAllSensors(): void {
    // 100% honesto: sin sensorFaultTimer ni sabotajes artificiales
    this.player.detectsFront = this.checkSensorCone(this.player, this.ai, 0);
    this.player.detectsLeft =
      this.playerSensorMode === 3 &&
      this.checkSensorCone(this.player, this.ai, -MEGA_SIDE_SENSOR_OFFSET_RAD);
    this.player.detectsRight =
      this.playerSensorMode === 3 &&
      this.checkSensorCone(this.player, this.ai, MEGA_SIDE_SENSOR_OFFSET_RAD);
    this.player.detectsOpponent =
      this.player.detectsFront || this.player.detectsLeft || this.player.detectsRight;

    this.ai.detectsFront = this.checkSensorCone(this.ai, this.player, 0);
    this.ai.detectsLeft = this.checkSensorCone(this.ai, this.player, -MEGA_SIDE_SENSOR_OFFSET_RAD);
    this.ai.detectsRight = this.checkSensorCone(this.ai, this.player, MEGA_SIDE_SENSOR_OFFSET_RAD);
    this.ai.detectsOpponent =
      this.ai.detectsFront || this.ai.detectsLeft || this.ai.detectsRight;

    this.updateIrSensors(this.player);
    this.updateIrSensors(this.ai);
  }

  private evaluateContactFlags(
    satContact: SatResult,
    playerForward: boolean,
    aiForward: boolean,
  ): void {
    this.inContact = satContact.colliding;
    if (!this.inContact) {
      this.headOnLock = false;
      this.sidePinLock = false;
      this.sidePinDefender = null;
      this.lastContactOffsetCm = 0;
      return;
    }

    const pFacing =
      Math.cos(this.player.angle) * satContact.nx + Math.sin(this.player.angle) * satContact.ny;
    const aFacing =
      Math.cos(this.ai.angle) * -satContact.nx + Math.sin(this.ai.angle) * -satContact.ny;

    // 1. Choque frontal pala-contra-pala
    this.headOnLock = pFacing > 0.65 && aFacing > 0.65;
    if (this.headOnLock) {
      this.sidePinLock = false;
      this.sidePinDefender = null;
      this.lastContactOffsetCm = 0;
      return;
    }

    // 2. Contacto lateral (pala del atacante vs. costado del defensor)
    let attacker: MegaRobot | null = null;
    let defender: MegaRobot | null = null;
    if (playerForward && pFacing > 0.6 && Math.abs(aFacing) < 0.52) {
      attacker = this.player;
      defender = this.ai;
    } else if (aiForward && aFacing > 0.6 && Math.abs(pFacing) < 0.52) {
      attacker = this.ai;
      defender = this.player;
    }

    if (attacker && defender) {
      // Punto de contacto de la pala frontal del atacante proyectado sobre el eje longitudinal del defensor
      const bladeX = attacker.x + Math.cos(attacker.angle) * attacker.halfSize;
      const bladeY = attacker.y + Math.sin(attacker.angle) * attacker.halfSize;
      const defFwdX = Math.cos(defender.angle);
      const defFwdY = Math.sin(defender.angle);
      const offsetCm = clamp(
        (bladeX - defender.x) * defFwdX + (bladeY - defender.y) * defFwdY,
        -defender.halfSize,
        defender.halfSize,
      );
      this.lastContactOffsetCm = offsetCm;
      if (Math.abs(offsetCm) <= SIDE_PIN_OFFSET_LIMIT_CM) {
        this.sidePinLock = true;
        this.sidePinDefender = defender.id;
        return;
      }
    }

    this.sidePinLock = false;
    this.sidePinDefender = null;
  }

  private applyTankDrive(r: MegaRobot, input: MegaInput, dt: number, lockedByBlades: boolean): void {
    const speedScale = clamp(input.speedScale ?? 1.0, 0.2, 1.3);
    const turnScale = clamp(input.turnScale ?? 1.0, 0.4, 1.4);
    const qteBoost = r.id === 'player' ? 1 + this.playerQteBonus : 1 + this.aiQteBonus;
    const mult = (r.id === 'player' ? this.pushPowerMultiplier : 1.0) * speedScale * qteBoost;

    const baseTurnSpeed = 3.2 * turnScale * (r.id === 'player' ? clamp(this.pushPowerMultiplier, 0.75, 1.35) : 1);
    const driveAccel = 165 * mult;
    const maxSpeed = 72 * mult;

    const drive = computeTankDrive(r.angle, input, 0.8);
    if (lockedByBlades) {
      r.angularVelocity = 0;
    } else {
      r.angularVelocity = drive.turn * baseTurnSpeed;
      r.angle = normalizeAngle(r.angle + r.angularVelocity * dt);
    }
    r.throttle = drive.throttle;

    const fx = Math.cos(r.angle);
    const fy = Math.sin(r.angle);
    if (drive.throttle !== 0 && !r.fallen) {
      r.vx += drive.moveX * driveAccel * dt;
      r.vy += drive.moveY * driveAccel * dt;
    }

    // Tracción y agarre lateral realista (3 kg)
    const forwardVel = r.vx * fx + r.vy * fy;
    const sideVel = -r.vx * fy + r.vy * fx;
    const newFwd = clamp(forwardVel * Math.exp(-3.6 * dt), -maxSpeed * 0.7, maxSpeed);
    const newSide = sideVel * Math.exp(-11.0 * dt);
    r.vx = fx * newFwd - fy * newSide;
    r.vy = fy * newFwd + fx * newSide;

    r.x += r.vx * dt;
    r.y += r.vy * dt;
    r.wheelPhase += (newFwd * dt) / 4.2 + Math.abs(r.angularVelocity) * dt * 0.6;

    if (drive.throttle > 0 && this.inContact) {
      r.pushPowerScore += dt * (1 + Math.max(0, newFwd) * 0.03);
    } else {
      r.pushPowerScore = Math.max(0, r.pushPowerScore - dt * 1.2);
    }
  }

  step(
    dtSecRaw: number,
    playerInput: MegaInput,
    aiInput: MegaInput,
    canFight: boolean,
  ): { fallenPlayer: boolean; fallenAi: boolean; bothSlow: boolean } {
    const dt = clamp(dtSecRaw, 0, 0.05);
    this.clashCooldown = Math.max(0, this.clashCooldown - dt);
    this.smokeTimerP = Math.max(0, this.smokeTimerP - dt);
    this.smokeTimerA = Math.max(0, this.smokeTimerA - dt);

    if (!canFight) {
      this.updateAllSensors();
      return { fallenPlayer: false, fallenAi: false, bothSlow: true };
    }

    // 1. Evaluar contacto OBB+SAT ANTES de applyTankDrive (cero desfase de 1 frame)
    const preContact = testObbSat(this.player, this.ai, 1.4);
    this.evaluateContactFlags(preContact, playerInput.forward, aiInput.forward);
    const anyForwardPressure = playerInput.forward || aiInput.forward;
    const playerTurnLocked =
      (this.headOnLock && anyForwardPressure) ||
      (this.sidePinLock && this.sidePinDefender === 'player');
    const aiTurnLocked =
      (this.headOnLock && anyForwardPressure) ||
      (this.sidePinLock && this.sidePinDefender === 'ai');

    // 2. Integrar movimiento y giro (bloqueado a 0 rad/s si hay traba frontal o sidePin)
    this.applyTankDrive(this.player, playerInput, dt, playerTurnLocked);
    this.applyTankDrive(this.ai, aiInput, dt, aiTurnLocked);

    // Humo ÚNICAMENTE cuando las cuchillas están chocando de frente bajo presión
    if (this.headOnLock && anyForwardPressure && this.smokeTimerP <= 0) {
      this.events.push({
        type: 'wheelSmoke',
        x: (this.player.x + this.ai.x) * 0.5,
        y: (this.player.y + this.ai.y) * 0.5,
        force: 1,
        side: 'player',
      });
      this.smokeTimerP = 0.075;
    }

    // 3. Resolución exacta OBB + SAT con restitución = 0.0 (sin rebote elástico)
    const sat = testObbSat(this.player, this.ai, 0);
    if (sat.colliding) {
      const { nx, ny, penetration } = sat;
      this.player.x -= nx * (penetration * 0.5);
      this.player.y -= ny * (penetration * 0.5);
      this.ai.x += nx * (penetration * 0.5);
      this.ai.y += ny * (penetration * 0.5);

      const rvx = this.ai.vx - this.player.vx;
      const rvy = this.ai.vy - this.player.vy;
      const velAlongNormal = rvx * nx + rvy * ny;

      if (velAlongNormal < 0) {
        const restitution = 0.0; // Cero rebote elástico tipo pelota
        const j = (-(1 + restitution) * velAlongNormal) / (1 / this.player.mass + 1 / this.ai.mass);
        const ix = j * nx;
        const iy = j * ny;
        this.player.vx -= ix / this.player.mass;
        this.player.vy -= iy / this.player.mass;
        this.ai.vx += ix / this.ai.mass;
        this.ai.vy += iy / this.ai.mass;

        const impactForce = Math.abs(velAlongNormal);
        if (impactForce > 22 && this.clashCooldown <= 0) {
          const words: Array<'CLANG!' | 'POW!' | 'BONK!'> = ['CLANG!', 'POW!', 'BONK!'];
          this.events.push({
            type: 'clash',
            x: (this.player.x + this.ai.x) * 0.5,
            y: (this.player.y + this.ai.y) * 0.5,
            force: impactForce,
            word: words[Math.floor(Math.random() * words.length)],
          });
          this.clashCooldown = 0.36;
        }
      }

      // Empuje frontal sostenido + auto-alineación de palas planas
      const pAlign = Math.cos(this.player.angle) * nx + Math.sin(this.player.angle) * ny;
      const aAlign = Math.cos(this.ai.angle) * -nx + Math.sin(this.ai.angle) * -ny;
      const pQte = 1 + this.playerQteBonus;
      const aQte = 1 + this.aiQteBonus;
      if (this.player.throttle > 0 && pAlign > 0.45) {
        this.ai.vx += nx * 24 * this.pushPowerMultiplier * pQte * dt;
        this.ai.vy += ny * 24 * this.pushPowerMultiplier * pQte * dt;
      }
      if (this.ai.throttle > 0 && aAlign > 0.45) {
        this.player.vx -= nx * 24 * (aiInput.speedScale ?? 1.0) * aQte * dt;
        this.player.vy -= ny * 24 * (aiInput.speedScale ?? 1.0) * aQte * dt;
      }

      // Auto-alineación natural cuando chocan palas planas con ángulo chico
      if (pAlign > 0.65 && aAlign > 0.65 && anyForwardPressure) {
        const targetPlayerAngle = Math.atan2(ny, nx);
        const targetAiAngle = normalizeAngle(targetPlayerAngle + Math.PI);
        const pErr = normalizeAngle(targetPlayerAngle - this.player.angle);
        const aErr = normalizeAngle(targetAiAngle - this.ai.angle);
        const alignRate = Math.min(1, dt * 8.0);
        this.player.angle = normalizeAngle(this.player.angle + pErr * alignRate);
        this.ai.angle = normalizeAngle(this.ai.angle + aErr * alignRate);
        this.player.angularVelocity = 0;
        this.ai.angularVelocity = 0;
      } else {
        // Contacto lateral (T-bone / ángulo): diferenciar centro (Side Pin) vs esquina (Torque)
        const handleSideImpact = (
          attacker: MegaRobot,
          defender: MegaRobot,
          attAlign: number,
          defAlign: number,
          attForward: boolean,
          pushScale: number,
          pushNx: number,
          pushNy: number,
        ): void => {
          if (!attForward || attAlign <= 0.6 || Math.abs(defAlign) >= 0.52) return;
          const bladeX = attacker.x + Math.cos(attacker.angle) * attacker.halfSize;
          const bladeY = attacker.y + Math.sin(attacker.angle) * attacker.halfSize;
          const rx = bladeX - defender.x;
          const ry = bladeY - defender.y;
          const defFwdX = Math.cos(defender.angle);
          const defFwdY = Math.sin(defender.angle);
          const offsetCm = clamp(rx * defFwdX + ry * defFwdY, -defender.halfSize, defender.halfSize);
          this.lastContactOffsetCm = offsetCm;

          if (Math.abs(offsetCm) <= SIDE_PIN_OFFSET_LIMIT_CM) {
            // Caso A: Contacto cerca del centro (|offset| <= 5 cm) -> Side Pin + alineación paralela
            const optA = normalizeAngle(attacker.angle + Math.PI / 2);
            const optB = normalizeAngle(attacker.angle - Math.PI / 2);
            const errA = normalizeAngle(optA - defender.angle);
            const errB = normalizeAngle(optB - defender.angle);
            const bestErr = Math.abs(errA) <= Math.abs(errB) ? errA : errB;
            defender.angle = normalizeAngle(defender.angle + bestErr * Math.min(1, dt * 10.0));
            defender.angularVelocity = 0;
          } else {
            // Caso B: Contacto descentrado en esquina (|offset| > 5 cm) -> Torque proporcional (r × F)
            const cross = rx * pushNy - ry * pushNx;
            const leverRatio = Math.abs(offsetCm) / defender.halfSize;
            const torqueOmega = Math.sign(cross || offsetCm) * 4.8 * pushScale * leverRatio;
            defender.angle = normalizeAngle(defender.angle + torqueOmega * dt);
            defender.angularVelocity = torqueOmega;
          }
        };

        handleSideImpact(
          this.player,
          this.ai,
          pAlign,
          aAlign,
          playerInput.forward,
          this.pushPowerMultiplier,
          nx,
          ny,
        );
        handleSideImpact(
          this.ai,
          this.player,
          aAlign,
          pAlign,
          aiInput.forward,
          aiInput.speedScale ?? 1.0,
          -nx,
          -ny,
        );
      }
    }

    // 4. Re-evaluar banderas post-colisión y reforzar bloqueo de giro
    const postContact = testObbSat(this.player, this.ai, 1.4);
    this.evaluateContactFlags(postContact, playerInput.forward, aiInput.forward);
    if (this.headOnLock && anyForwardPressure) {
      this.player.angularVelocity = 0;
      this.ai.angularVelocity = 0;
    } else if (this.sidePinLock && this.sidePinDefender) {
      if (this.sidePinDefender === 'player') this.player.angularVelocity = 0;
      else this.ai.angularVelocity = 0;
    }

    this.updateAllSensors();

    // Expulsión: centro fuera del dohyo Ø 154 cm (radio 77 cm)
    const pDist = Math.hypot(this.player.x, this.player.y);
    const aDist = Math.hypot(this.ai.x, this.ai.y);
    const fallenPlayer = pDist > this.dohyoRadiusCm + 2.5;
    const fallenAi = aDist > this.dohyoRadiusCm + 2.5;

    if (fallenPlayer && !this.player.fallen) {
      this.player.fallen = true;
      this.events.push({ type: 'ringOut', x: this.player.x, y: this.player.y, force: 1, side: 'player' });
    }
    if (fallenAi && !this.ai.fallen) {
      this.ai.fallen = true;
      this.events.push({ type: 'ringOut', x: this.ai.x, y: this.ai.y, force: 1, side: 'ai' });
    }

    const pSpd = Math.hypot(this.player.vx, this.player.vy);
    const aSpd = Math.hypot(this.ai.vx, this.ai.vy);
    // Solo se considera traba real si ambos están prácticamente detenidos (< 2.2 cm/s);
    // si uno está empujando al otro y se desplazan, NO cuenta como traba.
    return {
      fallenPlayer,
      fallenAi,
      bothSlow: pSpd < 2.2 && aSpd < 2.2,
    };
  }
}
