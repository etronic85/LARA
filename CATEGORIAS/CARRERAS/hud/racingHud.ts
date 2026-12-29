import { drawSlipGauge } from './slipGauge';
import { drawSpeedometer } from './speedometer';

export interface RacingTelemetry {
  speed: number; // cm/s
  slip: number; // 0..1 (1 = umbral de salida de pista)
  slipDir: number; // -1 izquierda, 0 centro, +1 derecha
  turboActive: boolean;
  isOffTrack: boolean;
}

/**
 * Orquestador del HUD de telemetría en `/carreras`:
 * recibe telemetría pura desde `main.ts` y delega el dibujado
 * a `speedometer.ts` y `slipGauge.ts`.
 */
export function drawRacingTelemetryHUD(
  ctx: CanvasRenderingContext2D,
  telemetry: RacingTelemetry,
  canvasW: number,
  canvasH: number,
): void {
  drawSpeedometer(ctx, telemetry.speed, telemetry.turboActive, canvasH);
  drawSlipGauge(
    ctx,
    telemetry.slip,
    telemetry.slipDir,
    telemetry.isOffTrack,
    canvasW,
    canvasH,
  );
}
