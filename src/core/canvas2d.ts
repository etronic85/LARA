/**
 * Utilidades ligeras compartidas para simuladores en Canvas 2D:
 * - Resize de canvas al contenedor con pixel-art (`imageSmoothingEnabled = false`)
 * - Loop `requestAnimationFrame` con `dtSec` acotado y disposer limpio
 * - Controlador de teclado con estado `pressed` y limpieza en `blur`
 */

export function resizeCanvasToContainer(
  canvas: HTMLCanvasElement,
  container: HTMLElement,
  ctx: CanvasRenderingContext2D,
  minWidth = 320,
  minHeight = 240,
): { width: number; height: number } {
  const width = Math.max(container.clientWidth, minWidth);
  const height = Math.max(container.clientHeight, minHeight);
  canvas.width = width;
  canvas.height = height;
  ctx.imageSmoothingEnabled = false;
  return { width, height };
}

export function startFrameLoop(
  onFrame: (dtSec: number) => void,
  maxDtSec = 0.05,
): () => void {
  let disposed = false;
  let rafId: number | null = null;
  let lastMs = performance.now();

  const tick = (nowMs: number): void => {
    if (disposed) return;
    const dtSec = Math.min(Math.max((nowMs - lastMs) / 1000, 0), maxDtSec);
    lastMs = nowMs;
    onFrame(dtSec);
    if (!disposed) {
      rafId = requestAnimationFrame(tick);
    }
  };

  rafId = requestAnimationFrame(tick);

  return () => {
    disposed = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}

export interface TankKeysState {
  forward: boolean;
  backward: boolean;
  turnLeft: boolean;
  turnRight: boolean;
}

export interface KeyboardTrackerOptions {
  onFirstKeyDown?: (code: string, event: KeyboardEvent) => void;
  onAnyKeyDown?: (event: KeyboardEvent) => void;
}

export class KeyboardTracker {
  private readonly pressed = new Set<string>();
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(options: KeyboardTrackerOptions = {}) {
    this.onKeyDownBound = (e: KeyboardEvent) => {
      options.onAnyKeyDown?.(e);
      const code = e.code;
      const first = !e.repeat && !this.pressed.has(code);
      this.pressed.add(code);
      if (first) {
        options.onFirstKeyDown?.(code, e);
      }
    };
    this.onKeyUpBound = (e: KeyboardEvent) => {
      this.pressed.delete(e.code);
    };
    this.onBlurBound = () => {
      this.pressed.clear();
    };

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  isDown(code: string): boolean {
    return this.pressed.has(code);
  }

  getTankInput(enabled = true): TankKeysState {
    if (!enabled) {
      return { forward: false, backward: false, turnLeft: false, turnRight: false };
    }
    return {
      forward: this.pressed.has('ArrowUp') || this.pressed.has('KeyW'),
      backward: this.pressed.has('ArrowDown') || this.pressed.has('KeyS'),
      turnLeft: this.pressed.has('ArrowLeft') || this.pressed.has('KeyA'),
      turnRight: this.pressed.has('ArrowRight') || this.pressed.has('KeyD'),
    };
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.pressed.clear();
  }
}

/**
 * Permite mover (pan) la vista en cualquier simulador Canvas 2D manteniendo clic y arrastrando.
 * Doble clic en el lienzo vuelve el encuadre al centro (0, 0).
 */
export class CanvasPanController {
  offsetX = 0;
  offsetY = 0;

  private readonly canvas: HTMLCanvasElement;
  private dragging = false;
  private startX = 0;
  private startY = 0;
  private baseX = 0;
  private baseY = 0;

  private readonly onDownBound: (e: PointerEvent) => void;
  private readonly onMoveBound: (e: PointerEvent) => void;
  private readonly onUpBound: () => void;
  private readonly onDblClickBound: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.style.cursor = 'grab';

    this.onDownBound = (e: PointerEvent) => {
      if (e.button !== 0 && e.button !== 1) return;
      this.dragging = true;
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.baseX = this.offsetX;
      this.baseY = this.offsetY;
      this.canvas.style.cursor = 'grabbing';
      this.canvas.setPointerCapture?.(e.pointerId);
    };

    this.onMoveBound = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.offsetX = this.baseX + (e.clientX - this.startX);
      this.offsetY = this.baseY + (e.clientY - this.startY);
    };

    this.onUpBound = () => {
      if (!this.dragging) return;
      this.dragging = false;
      this.canvas.style.cursor = 'grab';
    };

    this.onDblClickBound = () => {
      this.reset();
    };

    this.canvas.addEventListener('pointerdown', this.onDownBound);
    window.addEventListener('pointermove', this.onMoveBound);
    window.addEventListener('pointerup', this.onUpBound);
    window.addEventListener('pointercancel', this.onUpBound);
    this.canvas.addEventListener('dblclick', this.onDblClickBound);
  }

  reset(): void {
    this.offsetX = 0;
    this.offsetY = 0;
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onDownBound);
    window.removeEventListener('pointermove', this.onMoveBound);
    window.removeEventListener('pointerup', this.onUpBound);
    window.removeEventListener('pointercancel', this.onUpBound);
    this.canvas.removeEventListener('dblclick', this.onDblClickBound);
  }
}
