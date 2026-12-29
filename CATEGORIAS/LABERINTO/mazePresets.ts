export type MazeControlMode = 'manual' | 'auto';
export type MazeAlgorithm = 'left' | 'right' | 'dfs' | 'floodfill';
export type MazeMovementMode = 'ideal' | 'real';

export interface MazeMovementTuning {
  baseSpeed: number;
  turnSpeed: number;
  wallKp: number;
  frontBrakeMargin: number;
  pivotTurn: boolean;
}

export interface LaberintoPreset {
  id: string;
  title: string;
  mode: MazeControlMode;
  algorithm: MazeAlgorithm;
  movementMode: MazeMovementMode;
  baseSpeed: number;
  turnSpeed: number;
  wallKp: number;
  frontBrakeMargin: number;
  pivotTurn: boolean;
  showFloodNumbers: boolean;
  showVisited: boolean;
  fogOfWar: boolean;
  showModeSwitch: boolean;
  showMovementSwitch: boolean;
  showAlgoPanel: boolean;
  showMovementPanel: boolean;
}

export type LaberintoPresetId = 'lab' | 'didactico' | 'real';

export const LABERINTO_PRESETS: Record<LaberintoPresetId, LaberintoPreset> = {
  lab: {
    id: 'lab',
    title: 'LARA Laberinto 8×8 — Micromouse Pixel Arcade',
    mode: 'manual',
    algorithm: 'floodfill',
    movementMode: 'ideal',
    baseSpeed: 175,
    turnSpeed: 3.2,
    wallKp: 0.45,
    frontBrakeMargin: 32,
    pivotTurn: true,
    showFloodNumbers: true,
    showVisited: true,
    fogOfWar: true,
    showModeSwitch: true,
    showMovementSwitch: true,
    showAlgoPanel: true,
    showMovementPanel: true,
  },
  didactico: {
    id: 'didactico',
    title: 'LARA Laberinto Didáctico',
    mode: 'auto',
    algorithm: 'floodfill',
    movementMode: 'ideal',
    baseSpeed: 175,
    turnSpeed: 3.6,
    wallKp: 0.25,
    frontBrakeMargin: 28,
    pivotTurn: true,
    showFloodNumbers: true,
    showVisited: true,
    fogOfWar: true,
    showModeSwitch: true,
    showMovementSwitch: false,
    showAlgoPanel: true,
    showMovementPanel: false,
  },
  real: {
    id: 'real',
    title: 'LARA Laberinto Real',
    mode: 'auto',
    algorithm: 'floodfill',
    movementMode: 'real',
    baseSpeed: 130,
    turnSpeed: 4.0,
    wallKp: 0.25,
    frontBrakeMargin: 28,
    pivotTurn: true,
    showFloodNumbers: true,
    showVisited: true,
    fogOfWar: true,
    showModeSwitch: true,
    showMovementSwitch: false,
    showAlgoPanel: true,
    showMovementPanel: true,
  },
};
