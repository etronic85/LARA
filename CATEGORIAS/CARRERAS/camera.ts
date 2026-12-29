import { smoothFollow2D } from '../../src/core';

export interface CameraProjection {
  originX: number;
  originY: number;
  scaleX: number;
  scaleY: number; // siempre igual a scaleX (vista TOP 1.0)
  zLift: number;
  mode: 'top';
}

/**
 * Cámara superior plana estilo *Micro Machines* (`scaleY = 1.0`)
 * con zoom cómodo y seguimiento suave (*smooth follow*) centrado en el robot.
 */
export class FollowCameraTop {
  private camX: number;
  private camY: number;
  private readonly baseZoom = 2.6;
  private zoomMultiplier = 1.0; // 1.0x = zoom actual, permite acercar más

  constructor(startX: number, startY: number) {
    this.camX = startX;
    this.camY = startY;
  }

  setZoomMultiplier(mult: number): void {
    this.zoomMultiplier = Math.max(1.0, Math.min(2.4, mult));
  }

  getZoomMultiplier(): number {
    return this.zoomMultiplier;
  }

  snapTo(x: number, y: number): void {
    this.camX = x;
    this.camY = y;
  }

  update(targetX: number, targetY: number, headingAngle: number, speedCmS: number, dtSec: number): void {
    const lookAhead = Math.min(48, speedCmS * 0.24);
    const desiredX = targetX + Math.cos(headingAngle) * lookAhead;
    const desiredY = targetY + Math.sin(headingAngle) * lookAhead;

    const next = smoothFollow2D(this.camX, this.camY, desiredX, desiredY, 6.8, dtSec);
    this.camX = next.x;
    this.camY = next.y;
  }

  getProjection(canvasW: number, canvasH: number): CameraProjection {
    const baseResponsive = Math.max(
      1.85,
      Math.min(this.baseZoom, Math.min(canvasW, canvasH) / 260),
    );
    const zoom = baseResponsive * this.zoomMultiplier;
    return {
      mode: 'top',
      scaleX: zoom,
      scaleY: zoom,
      zLift: 0,
      originX: canvasW * 0.5 - this.camX * zoom,
      originY: canvasH * 0.5 - this.camY * zoom,
    };
  }
}

export function projectPoint(
  proj: CameraProjection,
  x: number,
  y: number,
  _z = 0,
): { sx: number; sy: number } {
  return {
    sx: Math.round(proj.originX + x * proj.scaleX),
    sy: Math.round(proj.originY + y * proj.scaleY),
  };
}
