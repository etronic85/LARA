import { SHOT_CHARGE_TIME_MS, type RobotAIInput } from '../../../src/core';
import { preventGameScrollKey } from '../../../src/vfx';

export interface InputCallbacks {
  onSwitchRobot?: () => void;
  onToggleSurface?: () => void;
  onPrimaryAction?: () => void;
  onQuickReset?: () => void;
  onBallReset?: () => void;
}

export class InputController {
  private readonly callbacks: InputCallbacks;
  private readonly pressedCodes = new Set<string>();

  private passQueued = false;
  private turboQueued = false;
  private isChargingShot = false;
  private shotChargeMs = 0;
  private pendingShootPower: number | null = null;
  private disposed = false;

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (this.disposed) return;

    const code = event.code;
    preventGameScrollKey(event);

    const isFirstPress = !event.repeat && !this.pressedCodes.has(code);
    this.pressedCodes.add(code);

    if (!isFirstPress) return;

    switch (code) {
      case 'KeyZ':
        this.passQueued = true;
        break;
      case 'KeyX':
        this.isChargingShot = true;
        this.shotChargeMs = 0;
        break;
      case 'KeyC':
        this.turboQueued = true;
        break;
      case 'Space':
        this.callbacks.onSwitchRobot?.();
        break;
      case 'KeyV':
        this.callbacks.onToggleSurface?.();
        break;
      case 'KeyR':
        this.callbacks.onQuickReset?.();
        break;
      case 'KeyB':
        this.callbacks.onBallReset?.();
        break;
      case 'Enter':
        this.callbacks.onPrimaryAction?.();
        break;
      default:
        break;
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    if (this.disposed) return;

    const code = event.code;
    this.pressedCodes.delete(code);

    if (code === 'KeyX' && this.isChargingShot) {
      this.pendingShootPower = Math.max(0.15, this.getShotChargeRatio());
      this.isChargingShot = false;
      this.shotChargeMs = 0;
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.pressedCodes.clear();
    this.passQueued = false;
    this.turboQueued = false;
    this.resetCharge();
  };

  constructor(callbacks: InputCallbacks = {}) {
    this.callbacks = callbacks;
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.handleKeyDown);
      window.addEventListener('keyup', this.handleKeyUp);
      window.addEventListener('blur', this.handleWindowBlur);
    }
  }

  readInput(dtMs: number): RobotAIInput {
    if (this.isChargingShot) {
      const safeDt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
      this.shotChargeMs = Math.min(SHOT_CHARGE_TIME_MS, this.shotChargeMs + safeDt);
    }

    let moveX = 0;
    let moveY = 0;

    if (this.pressedCodes.has('KeyA') || this.pressedCodes.has('ArrowLeft')) {
      moveX -= 1;
    }
    if (this.pressedCodes.has('KeyD') || this.pressedCodes.has('ArrowRight')) {
      moveX += 1;
    }
    if (this.pressedCodes.has('KeyW') || this.pressedCodes.has('ArrowUp')) {
      moveY -= 1;
    }
    if (this.pressedCodes.has('KeyS') || this.pressedCodes.has('ArrowDown')) {
      moveY += 1;
    }

    const len = Math.hypot(moveX, moveY);
    if (len > 1) {
      moveX /= len;
      moveY /= len;
    }

    const input: RobotAIInput = { moveX, moveY };

    if (this.passQueued) {
      input.pass = true;
      this.passQueued = false;
    }

    if (this.pendingShootPower !== null) {
      input.shoot = true;
      input.shootPower = this.pendingShootPower;
      this.pendingShootPower = null;
    }

    if (this.turboQueued || this.pressedCodes.has('KeyC')) {
      input.turbo = true;
      this.turboQueued = false;
    }

    return input;
  }

  getShotChargeRatio(): number {
    if (SHOT_CHARGE_TIME_MS <= 0) return 0;
    return Math.max(0, Math.min(1, this.shotChargeMs / SHOT_CHARGE_TIME_MS));
  }

  resetCharge(): void {
    this.isChargingShot = false;
    this.shotChargeMs = 0;
    this.pendingShootPower = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pressedCodes.clear();
    this.passQueued = false;
    this.turboQueued = false;
    this.resetCharge();

    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleKeyDown);
      window.removeEventListener('keyup', this.handleKeyUp);
      window.removeEventListener('blur', this.handleWindowBlur);
    }
  }
}
