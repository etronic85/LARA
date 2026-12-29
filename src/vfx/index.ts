/**
 * Barrel export de `src/vfx/` — Sistema reutilizable de efectos cómic,
 * partículas pixel art, paleta centralizada y audio con cooldown.
 * Desacoplado de las reglas específicas del fútbol.
 */

export * from './palette';
export * from './ui';
export { VFX2D, type Particle2D, type ComicPopup2D, type ComicPopupStyle2D } from './vfx2d';
export { ImpactEffects3D } from './comicImpacts';
export { RobotParticleSystem3D } from './particles';
export {
  GameAudio,
  COLLISION_COOLDOWN_MS,
  MIN_IMPACT_SPEED,
  type CollisionSoundKind,
} from './audio';
