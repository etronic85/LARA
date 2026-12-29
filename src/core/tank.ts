/**
 * Helper puro de conducción tipo tanque compartido por `/futbol`, `/laberinto` y `/sumo`.
 * Sin referencias al DOM ni al canvas.
 */

export interface TankDriveInput {
  forward: boolean;
  backward: boolean;
  turnLeft: boolean;
  turnRight: boolean;
}

export interface TankDriveOutput {
  throttle: number; // -1..1 (positivo = avanzar, negativo = retroceder)
  turn: number; // -1 izquierda, 0 recto, +1 derecha
  moveX: number; // vector de empuje en mundo
  moveY: number;
}

export function computeTankDrive(
  angle: number,
  input: TankDriveInput,
  reverseScale = 0.8,
): TankDriveOutput {
  let throttle = 0;
  if (input.forward) throttle += 1;
  if (input.backward) throttle -= reverseScale;

  let turn = 0;
  if (input.turnLeft) turn -= 1;
  if (input.turnRight) turn += 1;

  return {
    throttle,
    turn,
    moveX: Math.cos(angle) * throttle,
    moveY: Math.sin(angle) * throttle,
  };
}
