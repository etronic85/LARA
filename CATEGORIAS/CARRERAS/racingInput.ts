import { preventGameScrollKey } from '../../src/vfx';

export interface RacingInputCallbacks {
  onRestart?: () => void;
}

export class RacingInput {
  private readonly callbacks: RacingInputCallbacks;
  private readonly pressed = new Set<string>();

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    preventGameScrollKey(e);
    const first = !e.repeat && !this.pressed.has(code);
    this.pressed.add(code);
    if (!first) return;
    if (code === 'KeyR' || code === 'Enter') this.callbacks.onRestart?.();
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.pressed.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.pressed.clear();
  };

  constructor(callbacks: RacingInputCallbacks = {}) {
    this.callbacks = callbacks;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  isThrottle(): boolean {
    return (
      this.pressed.has('ArrowUp') ||
      this.pressed.has('KeyW') ||
      this.pressed.has('Space')
    );
  }

  isTurbo(): boolean {
    return this.pressed.has('KeyC');
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
