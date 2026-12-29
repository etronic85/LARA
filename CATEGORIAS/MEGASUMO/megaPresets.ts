import type { MegaAIDifficulty } from './megaAI';
import type { MegaSensorMode } from './megaPhysics';
import type { MegaPlayerMode } from './megaPlayerAuto';
import type { MegaFormation } from './megaRules';

export interface SumoPresetUI {
  showTuningPanel: boolean;
  showModeSwitch: boolean;
  showSensorOnly: boolean;
  showDebugChip: boolean;
  showAutoPanelAlways?: boolean;
}

export interface SumoPreset {
  id: string;
  title: string;
  categoryLabel: string;
  dohyoDiameterCm: number;
  whiteBorderCm: number;
  robotSizeCm: number;
  robotMassKg: number;
  defaultSensorRangeCm: number;
  defaultSensorMode?: MegaSensorMode;
  defaultPushMultiplier?: number;
  defaultZoom?: number;
  defaultPlayerMode?: MegaPlayerMode;
  defaultAiDifficulty?: MegaAIDifficulty;
  defaultFormation: MegaFormation;
  defaultSensorOnly?: boolean;
  hidePlayerSensorCones?: boolean;
  qteEnabled?: boolean;
  ui: SumoPresetUI;
}

export type SumoPresetId = 'mega' | 'sumo-manual' | 'sumo-qte' | 'sumo-autonomo';

const MEGA_BASE = {
  dohyoDiameterCm: 154,
  whiteBorderCm: 5.0,
  robotSizeCm: 20,
  robotMassKg: 3.0,
  defaultFormation: 'opposite' as MegaFormation,
  defaultAiDifficulty: 'normal' as MegaAIDifficulty,
};

export const SUMO_PRESETS: Record<SumoPresetId, SumoPreset> = {
  mega: {
    ...MEGA_BASE,
    id: 'mega',
    title: 'LARA Mega Sumo 3kg (Lab)',
    categoryLabel: 'MEGA SUMO 3KG · OBB+SAT',
    defaultSensorRangeCm: 56,
    defaultSensorMode: 1,
    defaultPushMultiplier: 1.0,
    defaultZoom: 1.0,
    defaultPlayerMode: 'manual',
    qteEnabled: false,
    ui: {
      showTuningPanel: true,
      showModeSwitch: true,
      showSensorOnly: true,
      showDebugChip: true,
    },
  },
  'sumo-manual': {
    ...MEGA_BASE,
    id: 'sumo-manual',
    title: 'LARA Sumo Manual',
    categoryLabel: 'SUMO MANUAL · 3KG',
    defaultSensorRangeCm: 50,
    defaultSensorMode: 1,
    defaultPushMultiplier: 1.5,
    defaultZoom: 0.9,
    defaultPlayerMode: 'manual',
    defaultSensorOnly: true,
    qteEnabled: false,
    ui: {
      showTuningPanel: false,
      showModeSwitch: false,
      showSensorOnly: false,
      showDebugChip: false,
      showAutoPanelAlways: false,
    },
  },
  'sumo-qte': {
    ...MEGA_BASE,
    id: 'sumo-qte',
    title: 'LARA Sumo QTE',
    categoryLabel: 'SUMO QTE · 3KG',
    defaultSensorRangeCm: 50,
    defaultSensorMode: 1,
    defaultPushMultiplier: 1.0,
    defaultZoom: 0.9,
    defaultPlayerMode: 'manual',
    hidePlayerSensorCones: true,
    qteEnabled: true,
    ui: {
      showTuningPanel: false,
      showModeSwitch: false,
      showSensorOnly: false,
      showDebugChip: false,
      showAutoPanelAlways: false,
    },
  },
  'sumo-autonomo': {
    ...MEGA_BASE,
    id: 'sumo-autonomo',
    title: 'LARA Sumo Autónomo',
    categoryLabel: 'SUMO AUTÓNOMO · 3KG',
    defaultSensorRangeCm: 56,
    defaultSensorMode: 3,
    defaultPushMultiplier: 1.0,
    defaultZoom: 0.9,
    defaultPlayerMode: 'auto',
    qteEnabled: false,
    ui: {
      showTuningPanel: false,
      showModeSwitch: false,
      showSensorOnly: false,
      showDebugChip: false,
      showAutoPanelAlways: true,
    },
  },
};
