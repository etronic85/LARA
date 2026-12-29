import { clamp } from '../../src/core';
import { isPointOnWhiteLine, RACER_LENGTH_CM, RACER_WIDTH_CM, type TrackData } from './track';

export type DriveMode = 'arcade' | 'pid';

export interface PidConfig {
  kp: number;
  ki: number;
  kd: number;
  baseSpeedCmS: number;
  sensorCount: number; // 5..8
  realMode: boolean;
}

export const DEFAULT_PID_CONFIG: PidConfig = {
  kp: 0.65,
  ki: 0.0,
  kd: 0.1,
  baseSpeedCmS: 130,
  sensorCount: 7,
  realMode: false,
};

export type PidPresetKey = 'principiante' | 'pro' | 'inestable';

export const PID_PRESETS: Record<PidPresetKey, Omit<PidConfig, 'realMode'>> = {
  principiante: {
    kp: 0.55,
    ki: 0.0,
    kd: 0.12,
    baseSpeedCmS: 100,
    sensorCount: 7,
  },
  pro: {
    kp: 0.95,
    ki: 0.04,
    kd: 0.16,
    baseSpeedCmS: 165,
    sensorCount: 8,
  },
  inestable: {
    kp: 3.4,
    ki: 0.0,
    kd: 0.0,
    baseSpeedCmS: 130,
    sensorCount: 7,
  },
};

export interface IrSensorSample {
  x: number;
  y: number;
  weight: number; // -1 (izquierda) .. +1 (derecha)
  active: boolean; // true = sobre línea (1), false = fuera de línea (0)
}

export interface PidStepOutput {
  sensors: IrSensorSample[];
  error: number;
  correction: number;
  lineDetected: boolean;
  leftSpeedCmS: number;
  rightSpeedCmS: number;
}

// Geometría unificada con la barra blanca frontal en `drawRacer.ts`:
// barX = (-0.5 + 0.44 + 0.44) * L = 0.38 * L, centro = 0.38 * L + 0.07 * L = 0.45 * L = 10.35 cm
export const IR_SENSOR_FORWARD_CM = RACER_LENGTH_CM * 0.45; // 10.35 cm
// barW = 1.18 * W = 16.52 cm -> spread interior = 0.94 * W = 13.16 cm
export const IR_SENSOR_SPREAD_CM = RACER_WIDTH_CM * 0.94; // 13.16 cm
const SENSOR_TOLERANCE_CM = 2.2;
const INTEGRAL_LIMIT = 4.5;
const MAX_CORRECTION = 3.5;
// Modo Real: muestreo a ~55.5 Hz (18 ms) + ruido sutil de ADC/IR
const REAL_SAMPLE_INTERVAL_SEC = 0.018;
const REAL_ERROR_NOISE_AMP = 0.06;
const REAL_SENSOR_FLICKER_PROB = 0.025;

export class LinePidController {
  readonly config: PidConfig = { ...DEFAULT_PID_CONFIG };

  private prevError = 0;
  private filteredDerivative = 0;
  private integral = 0;
  private lastKnownSign = 1;
  private realSampleAccumSec = 0;
  private lastOutput: PidStepOutput = {
    sensors: [],
    error: 0,
    correction: 0,
    lineDetected: false,
    leftSpeedCmS: 0,
    rightSpeedCmS: 0,
  };

  resetState(): void {
    this.prevError = 0;
    this.filteredDerivative = 0;
    this.integral = 0;
    this.lastKnownSign = 1;
    this.realSampleAccumSec = 0;
    this.lastOutput = {
      sensors: this.lastOutput.sensors,
      error: 0,
      correction: 0,
      lineDetected: false,
      leftSpeedCmS: 0,
      rightSpeedCmS: 0,
    };
  }

  resetDefaults(): void {
    Object.assign(this.config, DEFAULT_PID_CONFIG);
    this.resetState();
  }

  getLastOutput(): PidStepOutput {
    return this.lastOutput;
  }

  sampleSensors(track: TrackData, robotX: number, robotY: number, robotAngle: number): IrSensorSample[] {
    const count = clamp(Math.round(this.config.sensorCount), 5, 8);
    const cos = Math.cos(robotAngle);
    const sin = Math.sin(robotAngle);
    // Vector derecho del robot en coordenadas Canvas 2D (+X derecha, +Y abajo)
    const rx = -sin;
    const ry = cos;

    const baseX = robotX + cos * IR_SENSOR_FORWARD_CM;
    const baseY = robotY + sin * IR_SENSOR_FORWARD_CM;
    const sensors: IrSensorSample[] = [];

    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : (i / (count - 1)) * 2 - 1; // -1..+1
      const offset = t * (IR_SENSOR_SPREAD_CM * 0.5);
      const sx = baseX + rx * offset;
      const sy = baseY + ry * offset;
      const active = isPointOnWhiteLine(track, sx, sy, SENSOR_TOLERANCE_CM);
      sensors.push({ x: sx, y: sy, weight: t, active });
    }

    return sensors;
  }

  update(
    track: TrackData,
    robotX: number,
    robotY: number,
    robotAngle: number,
    dtSecRaw: number,
    canDrive: boolean,
  ): PidStepOutput {
    const dt = clamp(dtSecRaw, 0.001, 0.05);

    // En Modo Real, limita la tasa de muestreo (~55.5 Hz) manteniendo la última lectura entre ciclos
    let effectiveDt = dt;
    if (this.config.realMode && canDrive) {
      this.realSampleAccumSec += dt;
      if (this.realSampleAccumSec < REAL_SAMPLE_INTERVAL_SEC && this.lastOutput.sensors.length > 0) {
        return this.lastOutput;
      }
      effectiveDt = clamp(this.realSampleAccumSec, REAL_SAMPLE_INTERVAL_SEC, 0.05);
      this.realSampleAccumSec = 0;
    } else {
      this.realSampleAccumSec = 0;
    }

    const sensors = this.sampleSensors(track, robotX, robotY, robotAngle);
    if (this.config.realMode && canDrive) {
      // Falsos disparos ocasionales muy sutiles en sensores individuales
      for (const s of sensors) {
        if (Math.random() < REAL_SENSOR_FLICKER_PROB) {
          s.active = !s.active;
        }
      }
    }

    let weightedSum = 0;
    let activeCount = 0;
    for (const s of sensors) {
      if (s.active) {
        weightedSum += s.weight;
        activeCount++;
      }
    }

    const lineDetected = activeCount > 0;
    let error: number;
    if (lineDetected) {
      error = weightedSum / activeCount;
      if (this.config.realMode && canDrive) {
        // Ruido sutil de lectura analógica/IR (±0.06)
        const noise = (Math.random() - Math.random()) * REAL_ERROR_NOISE_AMP;
        error = clamp(error + noise, -1, 1);
      }
      if (Math.abs(error) > 0.04) {
        this.lastKnownSign = error > 0 ? 1 : -1;
      }
    } else {
      // Sin rescate mágico: búsqueda limitada por último lado conocido
      error = this.lastKnownSign * 0.45;
    }

    if (!canDrive) {
      this.lastOutput = {
        sensors,
        error,
        correction: 0,
        lineDetected,
        leftSpeedCmS: 0,
        rightSpeedCmS: 0,
      };
      return this.lastOutput;
    }

    // Integral con anti-windup amplio para que Ki alto genere overshoot real al salir de curva
    this.integral = clamp(this.integral + error * effectiveDt, -INTEGRAL_LIMIT, INTEGRAL_LIMIT);

    // Derivada con filtro mínimo: Kd=0 no frena oscilación, Kd alto amplifica escalones/ruido IR
    const rawDerivative = (error - this.prevError) / effectiveDt;
    const alpha = Math.min(1, effectiveDt * 45);
    this.filteredDerivative += (rawDerivative - this.filteredDerivative) * alpha;
    this.prevError = error;

    const rawCorrection =
      this.config.kp * error +
      this.config.ki * this.integral +
      this.config.kd * this.filteredDerivative;
    const correction = clamp(rawCorrection, -MAX_CORRECTION, MAX_CORRECTION);

    // Frenado proporcional al error en curva (como un velocista real) + diferencial con saturación
    const base = clamp(this.config.baseSpeedCmS, 40, 240);
    const effectiveBase = base * (1 - 0.35 * Math.min(1, Math.abs(error)));
    const delta = correction * effectiveBase * 0.44;
    const minWheel = -effectiveBase * 0.25;
    const maxWheel = effectiveBase * 1.65;
    const leftSpeedCmS = clamp(effectiveBase + delta, minWheel, maxWheel);
    const rightSpeedCmS = clamp(effectiveBase - delta, minWheel, maxWheel);

    this.lastOutput = {
      sensors,
      error,
      correction,
      lineDetected,
      leftSpeedCmS,
      rightSpeedCmS,
    };
    return this.lastOutput;
  }
}
