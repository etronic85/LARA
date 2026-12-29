import * as THREE from 'three';
import { VFX_PALETTE } from './palette';

const MAX_SMOKE_PARTICLES = 72;
const MAX_SKID_MARKS = 96;
const SMOKE_EMIT_COOLDOWN_SEC = 0.045;
const SKID_EMIT_COOLDOWN_SEC = 0.04;
const ACCEL_THRESHOLD = 18;
const DRIFT_MIN_SPEED = 3.2;
const DRIFT_MIN_ANG_VEL = 1.6;

interface SmokeParticle {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  ageSec: number;
  lifeSec: number;
  startScale: number;
  endScale: number;
  active: boolean;
}

interface SkidMark {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  ageSec: number;
  lifeSec: number;
  active: boolean;
}

interface EntityCooldown {
  smokeCooldown: number;
  skidCooldown: number;
}

/**
 * Pool reutilizable de partículas pixel art de humo (aceleración/boost y derrape
 * en la rueda externa) más marcas tenues en el piso.
 * Desacoplado de las reglas del juego: consume eventos `motion` emitidos por `src/core/`.
 */
export class RobotParticleSystem3D {
  private readonly smokeGeo: THREE.BoxGeometry;
  private readonly skidGeo: THREE.PlaneGeometry;
  private readonly smokePool: SmokeParticle[] = [];
  private readonly skidPool: SkidMark[] = [];
  private readonly cooldowns = new Map<string, EntityCooldown>();
  private smokeCursor = 0;
  private skidCursor = 0;

  constructor(scene: THREE.Scene) {
    this.smokeGeo = new THREE.BoxGeometry(1, 1, 1);
    this.skidGeo = new THREE.PlaneGeometry(0.085, 0.055);
    this.skidGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? VFX_PALETTE.smokeBright : VFX_PALETTE.smokeSoft,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.smokeGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 10;
      scene.add(mesh);
      this.smokePool.push({
        mesh,
        material: mat,
        vx: 0,
        vy: 0,
        vz: 0,
        ageSec: 0,
        lifeSec: 0.42,
        startScale: 0.06,
        endScale: 0.14,
        active: false,
      });
    }

    for (let i = 0; i < MAX_SKID_MARKS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: VFX_PALETTE.skidMark,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.skidGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      this.skidPool.push({
        mesh,
        material: mat,
        ageSec: 0,
        lifeSec: 1.25,
        active: false,
      });
    }
  }

  private getCooldown(id: string): EntityCooldown {
    let cd = this.cooldowns.get(id);
    if (!cd) {
      cd = { smokeCooldown: 0, skidCooldown: 0 };
      this.cooldowns.set(id, cd);
    }
    return cd;
  }

  private spawnSmoke(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startScale: number,
    endScale: number,
    lifeSec: number,
    bright: boolean,
  ): void {
    const slot = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE_PARTICLES;

    slot.material.color.setHex(bright ? VFX_PALETTE.smokeBright : VFX_PALETTE.smokeSoft);
    slot.material.opacity = bright ? 0.9 : 0.72;
    slot.mesh.position.set(x, y, z);
    slot.mesh.rotation.set(0, Math.random() * Math.PI * 0.5, 0);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;

    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.ageSec = 0;
    slot.lifeSec = lifeSec;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.active = true;
  }

  private spawnSkid(x: number, z: number, angle: number): void {
    const slot = this.skidPool[this.skidCursor];
    this.skidCursor = (this.skidCursor + 1) % MAX_SKID_MARKS;

    slot.mesh.position.set(x, 0.009, z);
    slot.mesh.rotation.set(0, -angle, 0);
    slot.material.opacity = 0.28;
    slot.mesh.visible = true;
    slot.ageSec = 0;
    slot.lifeSec = 1.15 + Math.random() * 0.3;
    slot.active = true;
  }

  /** Consume un evento de movimiento (`motion`) emitido por `src/core/`. */
  handleMotion(
    entityId: string,
    worldX: number,
    worldZ: number,
    angle: number,
    speed: number,
    acceleration: number,
    angularVelocity: number,
    turboActive: boolean,
  ): void {
    const cd = this.getCooldown(entityId);
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const rightX = -dirZ;
    const rightZ = dirX;

    // 1. Humo al acelerar brusco / boost
    const accelerating = acceleration > ACCEL_THRESHOLD && speed > 1.2;
    const boostSmoke = turboActive && speed > 2.0;
    if ((accelerating || boostSmoke) && cd.smokeCooldown <= 0) {
      const rearDist = 0.38;
      const lateralJitter = (Math.random() - 0.5) * 0.22;
      const sx = worldX - dirX * rearDist + rightX * lateralJitter;
      const sz = worldZ - dirZ * rearDist + rightZ * lateralJitter;
      const backSpeed = boostSmoke ? 1.15 : 0.72;
      this.spawnSmoke(
        sx,
        0.09,
        sz,
        -dirX * backSpeed + (Math.random() - 0.5) * 0.35,
        0.38 + Math.random() * 0.22,
        -dirZ * backSpeed + (Math.random() - 0.5) * 0.35,
        boostSmoke ? 0.08 : 0.065,
        boostSmoke ? 0.165 : 0.135,
        0.36 + Math.random() * 0.12,
        Math.random() > 0.35,
      );
      cd.smokeCooldown = boostSmoke ? 0.032 : SMOKE_EMIT_COOLDOWN_SEC;
    }

    // 2. Humo fino y marquita en la rueda externa al doblar rápido (derrape)
    if (speed > DRIFT_MIN_SPEED && Math.abs(angularVelocity) > DRIFT_MIN_ANG_VEL) {
      const outerSide = angularVelocity > 0 ? -1 : 1;
      const wheelBack = 0.095;
      const wheelLat = 0.295 * outerSide;
      const wx = worldX - dirX * wheelBack + rightX * wheelLat;
      const wz = worldZ - dirZ * wheelBack + rightZ * wheelLat;

      if (cd.skidCooldown <= 0) {
        this.spawnSkid(wx, wz, angle);
        cd.skidCooldown = SKID_EMIT_COOLDOWN_SEC;
      }

      if (cd.smokeCooldown <= 0) {
        this.spawnSmoke(
          wx,
          0.065,
          wz,
          -dirX * 0.45 + rightX * outerSide * 0.32 + (Math.random() - 0.5) * 0.18,
          0.26 + Math.random() * 0.16,
          -dirZ * 0.45 + rightZ * outerSide * 0.32 + (Math.random() - 0.5) * 0.18,
          0.05,
          0.115,
          0.38 + Math.random() * 0.1,
          Math.random() > 0.55,
        );
        cd.smokeCooldown = SMOKE_EMIT_COOLDOWN_SEC;
      }
    }
  }

  update(dtSec: number): void {
    for (const cd of this.cooldowns.values()) {
      cd.smokeCooldown = Math.max(0, cd.smokeCooldown - dtSec);
      cd.skidCooldown = Math.max(0, cd.skidCooldown - dtSec);
    }

    for (const p of this.smokePool) {
      if (!p.active) continue;
      p.ageSec += dtSec;
      const t = p.ageSec / p.lifeSec;
      if (t >= 1) {
        p.active = false;
        p.mesh.visible = false;
        p.material.opacity = 0;
        continue;
      }
      p.mesh.position.x += p.vx * dtSec;
      p.mesh.position.y += p.vy * dtSec;
      p.mesh.position.z += p.vz * dtSec;
      const scale = p.startScale + (p.endScale - p.startScale) * t;
      p.mesh.scale.setScalar(scale);
      p.material.opacity = (1 - t) * 0.85;
    }

    for (const s of this.skidPool) {
      if (!s.active) continue;
      s.ageSec += dtSec;
      const t = s.ageSec / s.lifeSec;
      if (t >= 1) {
        s.active = false;
        s.mesh.visible = false;
        s.material.opacity = 0;
        continue;
      }
      s.material.opacity = 0.28 * (1 - t);
    }
  }

  reset(): void {
    for (const p of this.smokePool) {
      p.active = false;
      p.mesh.visible = false;
      p.material.opacity = 0;
    }
    for (const s of this.skidPool) {
      s.active = false;
      s.mesh.visible = false;
      s.material.opacity = 0;
    }
    this.cooldowns.clear();
  }

  dispose(): void {
    for (const p of this.smokePool) {
      p.mesh.removeFromParent();
      p.material.dispose();
    }
    for (const s of this.skidPool) {
      s.mesh.removeFromParent();
      s.material.dispose();
    }
    this.smokePool.length = 0;
    this.skidPool.length = 0;
    this.cooldowns.clear();
    this.smokeGeo.dispose();
    this.skidGeo.dispose();
  }
}
