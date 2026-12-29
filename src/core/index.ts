/**
 * Barrel export de `src/core/` — Física, matemáticas y contratos puros.
 * Sin referencias al DOM, canvas, window o document.
 * Listo para copiar y reutilizar en otros proyectos (Sumo, Seguidor de Línea, Laberinto).
 */

export * from './constants';
export * from './math';
export * from './tank';
export * from './types';
export * from './canvas2d';
export { PhysicsWorld, type PhysicsCallbacks } from './physics';
export { BallPhysics3D, type Ball3DCallbacks } from './ball3d';
