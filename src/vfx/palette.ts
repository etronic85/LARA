import type { FieldSurfaceMode } from '../core/types';

export const HOME_COLOR = '#A1122F';
export const HOME_COLOR_HEX = 0xa1122f;
export const AWAY_COLOR = '#1E5AA8';
export const AWAY_COLOR_HEX = 0x1e5aa8;
export const WHEEL_RIM_COLOR_HEX = 0xf2c94c;

export const VFX_PALETTE = {
  bgWhite: 0xf4f6fa,
  comicOuter: '#ff8800',
  comicMid: '#ffe600',
  comicInner: '#ffffff',
  comicOutline: '#0d0d10',
  smokeBright: 0xf8fafc,
  smokeSoft: 0xcbd5e1,
  skidMark: 0x0b172a,
  tableBaseDeck: 0x1b7a3d,
  tableBaseTrim: 0x249c4f,
  tableBaseSkirt: 0x13592c,
  outlineDark: 0x0b0d12,
} as const;

export interface FieldPalette {
  name: string;
  surface: number;
  surfaceAlt: number;
  line: number;
  lineAlpha: number;
  wallTop: number;
  wallSide: number;
  wallEdge: number;
  wallShadow: number;
  chamferFill: number;
  penaltyTintHome: number;
  penaltyTintAway: number;
  goalNetHome: number;
  goalNetAway: number;
  goalFloorHome: number;
  goalFloorAway: number;
  gridAlpha: number;
}

export const FIELD_PALETTES: Record<FieldSurfaceMode, FieldPalette> = {
  matteBlack: {
    name: 'LARA Azul Oficial',
    surface: 0x1b52a8,
    surfaceAlt: 0x205ec0,
    line: 0xffffff,
    lineAlpha: 0.96,
    wallTop: 0x24344d,
    wallSide: 0x182538,
    wallEdge: 0x4f78ad,
    wallShadow: 0x0b1729,
    chamferFill: 0x1b2b42,
    penaltyTintHome: 0xa1122f,
    penaltyTintAway: 0x0d2b5c,
    goalNetHome: 0xc91e41,
    goalNetAway: 0x3578d1,
    goalFloorHome: 0x2a0c15,
    goalFloorAway: 0x0c1b33,
    gridAlpha: 0.09,
  },
  retroGreen: {
    name: 'Arcade Verde Retro',
    surface: 0x1d6b3c,
    surfaceAlt: 0x227844,
    line: 0xf4f6ed,
    lineAlpha: 0.95,
    wallTop: 0x2a3b34,
    wallSide: 0x182620,
    wallEdge: 0x4f7061,
    wallShadow: 0x0a140f,
    chamferFill: 0x1d2c25,
    penaltyTintHome: 0xa1122f,
    penaltyTintAway: 0x1e5aa8,
    goalNetHome: 0xe63956,
    goalNetAway: 0x4a90e2,
    goalFloorHome: 0x36141d,
    goalFloorAway: 0x132642,
    gridAlpha: 0.08,
  },
};
