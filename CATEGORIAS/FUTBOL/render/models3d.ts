import * as THREE from 'three';
import {
  BALL_DIAMETER_CM,
  cmToWorld,
  type RobotRole,
  type TeamId,
} from '../../../src/core';
import {
  AWAY_COLOR_HEX,
  HOME_COLOR_HEX,
  VFX_PALETTE,
  WHEEL_RIM_COLOR_HEX,
} from '../../../src/vfx/palette';

export interface RobotVisualState {
  isControlled: boolean;
  turboActive: boolean;
  warningActive: boolean;
  timeSec: number;
}

const WHEEL_RADIUS = cmToWorld(3.0); // 0.12
const WHEEL_WIDTH = cmToWorld(2.2); // 0.088 (más ancha y visible)
const CHASSIS_CLEARANCE = cmToWorld(0.8); // 0.032
const CHASSIS_HEIGHT = cmToWorld(4.3); // 0.172

function createNumberTexture(role: RobotRole): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    const label = role === 'striker' ? '1' : '2';
    ctx.font = '900 44px "Press Start 2P", "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#0d0f14';
    ctx.strokeText(label, size / 2, size / 2 + 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, size / 2, size / 2 + 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function createClassicSoccerTexture(): THREE.CanvasTexture {
  const width = 128;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    // Classic bright white base
    ctx.fillStyle = '#f8f9fc';
    ctx.fillRect(0, 0, width, height);

    const drawPolygon = (
      cx: number,
      cy: number,
      r: number,
      sides: number,
      rot: number,
      fill: string | null,
      stroke: string,
      lineWidth: number
    ): void => {
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = rot + (i * Math.PI * 2) / sides;
        const x = Math.round(cx + Math.cos(a) * r);
        const y = Math.round(cy + Math.sin(a) * r);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };

    const hexR = 9;
    const dx = hexR * 1.5;
    const dy = hexR * Math.sqrt(3);

    for (let col = -1; col <= Math.ceil(width / dx) + 1; col++) {
      for (let row = -1; row <= Math.ceil(height / dy) + 1; row++) {
        const cx = col * dx;
        const cy = row * dy + (col % 2 === 0 ? 0 : dy / 2);
        const isBlackPanel = (col + row) % 3 === 0;
        drawPolygon(
          cx,
          cy,
          hexR - 0.3,
          6,
          0,
          isBlackPanel ? '#11141a' : '#f8f9fc',
          '#1b2029',
          1
        );
      }
    }

    // Crisp pixel pole caps
    ctx.fillStyle = '#11141a';
    ctx.fillRect(0, 0, width, 4);
    ctx.fillRect(0, height - 4, width, 4);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    const gradient = ctx.createRadialGradient(cx, cy, 4, cx, cy, cx);
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
    gradient.addColorStop(0.45, 'rgba(0, 0, 0, 0.34)');
    gradient.addColorStop(0.78, 'rgba(0, 0, 0, 0.08)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) {
        geometries.add(obj.geometry);
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        materials.add(mat);
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map) textures.add(std.map);
        if (std.emissiveMap) textures.add(std.emissiveMap);
        if (std.roughnessMap) textures.add(std.roughnessMap);
        if (std.bumpMap) textures.add(std.bumpMap);
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}

export class RobotModel3D {
  readonly root: THREE.Group;
  readonly id: string;
  readonly team: TeamId;
  readonly role: RobotRole;

  private readonly wheelSpinGroups: THREE.Group[] = [];
  private readonly controlGroup: THREE.Group;
  private readonly controlRingMat: THREE.MeshBasicMaterial;
  private readonly controlArrowMat: THREE.MeshBasicMaterial;
  private readonly warningRing: THREE.Mesh;
  private readonly warningRingMat: THREE.MeshBasicMaterial;

  constructor(id: string, team: TeamId, role: RobotRole) {
    this.id = id;
    this.team = team;
    this.role = role;

    this.root = new THREE.Group();
    this.root.name = `robot_${id}`;

    const primaryHex = team === 'home' ? HOME_COLOR_HEX : AWAY_COLOR_HEX;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: primaryHex,
      roughness: 0.55,
      metalness: 0.08,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x111318,
      roughness: 0.9,
      metalness: 0.02,
    });
    const forkMat = new THREE.MeshStandardMaterial({
      color: primaryHex,
      roughness: 0.55,
      metalness: 0.08,
    });

    // ------------------------------------------------------------------------
    // 1. Silhouette chassis: U front scoop with FLAT middle + 45° rear chamfers
    // ------------------------------------------------------------------------
    const chassisHalfW = 0.235; // wider stance matching real RC soccer bot
    const rearX = -0.38;
    const rearChamfer = 0.095; // crisp 45° cut on both rear corners
    const frontShoulderX = 0.15;
    const hornTipX = 0.40;
    const hornOuterHalfW = 0.265;
    const hornInnerHalfW = 0.205;
    const scoopBackX = 0.14; // flat center wall at x = 0.14
    const scoopFlatHalfW = 0.115; // flat middle section between -0.115 and +0.115

    const shape = new THREE.Shape();
    // Rear flat edge -> lower-rear 45° chamfer -> lower flank
    shape.moveTo(rearX, -chassisHalfW + rearChamfer);
    shape.lineTo(rearX + rearChamfer, -chassisHalfW);
    shape.lineTo(frontShoulderX, -chassisHalfW);
    // Lower front shoulder -> lower horn tip
    shape.lineTo(frontShoulderX + 0.04, -hornOuterHalfW);
    shape.lineTo(hornTipX - 0.02, -hornOuterHalfW);
    shape.lineTo(hornTipX, -hornInnerHalfW - 0.01);
    shape.lineTo(hornTipX - 0.02, -hornInnerHalfW);
    // Lower horn inner wall -> angled bend -> FLAT MIDDLE SECTION -> angled bend -> upper horn
    shape.lineTo(scoopBackX + 0.08, -hornInnerHalfW);
    shape.lineTo(scoopBackX, -scoopFlatHalfW);
    shape.lineTo(scoopBackX, scoopFlatHalfW);
    shape.lineTo(scoopBackX + 0.08, hornInnerHalfW);
    shape.lineTo(hornTipX - 0.02, hornInnerHalfW);
    // Upper horn tip -> upper flank -> upper-rear 45° chamfer -> close
    shape.lineTo(hornTipX, hornInnerHalfW + 0.01);
    shape.lineTo(hornTipX - 0.02, hornOuterHalfW);
    shape.lineTo(frontShoulderX + 0.04, hornOuterHalfW);
    shape.lineTo(frontShoulderX, chassisHalfW);
    shape.lineTo(rearX + rearChamfer, chassisHalfW);
    shape.lineTo(rearX, chassisHalfW - rearChamfer);
    shape.closePath();

    const chassisGeo = new THREE.ExtrudeGeometry(shape, {
      depth: CHASSIS_HEIGHT,
      bevelEnabled: false,
      curveSegments: 8,
    });
    // Map Shape (X, Y) -> world (X, -Z), extruding upward along +Y
    chassisGeo.rotateX(-Math.PI / 2);

    const chassisMesh = new THREE.Mesh(chassisGeo, bodyMat);
    chassisMesh.position.set(0, CHASSIS_CLEARANCE, 0);
    chassisMesh.castShadow = true;
    chassisMesh.receiveShadow = true;
    this.root.add(chassisMesh);

    // Crisp dark pixel-art outline around chassis silhouette
    const outlineMat = new THREE.LineBasicMaterial({ color: VFX_PALETTE.outlineDark });
    const chassisEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(chassisGeo, 28),
      outlineMat
    );
    chassisEdges.position.copy(chassisMesh.position);
    this.root.add(chassisEdges);

    const chassisTopY = CHASSIS_CLEARANCE + CHASSIS_HEIGHT;

    // Large crisp white number (1 / 2) centered on top of the chassis
    const numberTex = createNumberTexture(role);
    const numberGeo = new THREE.PlaneGeometry(0.38, 0.38);
    numberGeo.rotateX(-Math.PI / 2);
    const numberMat = new THREE.MeshBasicMaterial({
      map: numberTex,
      transparent: true,
      depthWrite: false,
    });
    const numberMesh = new THREE.Mesh(numberGeo, numberMat);
    numberMesh.position.set(-0.11, chassisTopY + 0.004, 0);
    this.root.add(numberMesh);

    // ------------------------------------------------------------------------
    // 2. Wider rotating cylindrical black wheels (visible spin treads!)
    // ------------------------------------------------------------------------
    const wheelX = -0.095;
    const wheelZ = 0.295; // slightly separated from ±0.235 chassis flank
    const tireGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_WIDTH, 16);
    tireGeo.rotateX(Math.PI / 2);
    const tireEdgeGeo = new THREE.EdgesGeometry(tireGeo, 24);
    const treadGeo = new THREE.BoxGeometry(0.032, WHEEL_RADIUS * 2.04, WHEEL_WIDTH * 1.03);
    const treadMat = new THREE.MeshStandardMaterial({
      color: 0x2d3340,
      roughness: 0.8,
      metalness: 0.08,
    });
    const axleGeo = new THREE.BoxGeometry(0.055, 0.045, 0.08);
    const axleMat = new THREE.MeshStandardMaterial({
      color: 0x1a1e26,
      roughness: 0.7,
      metalness: 0.2,
    });

    for (const side of [-1, 1]) {
      // Short axle strut connecting chassis to wheel
      const axle = new THREE.Mesh(axleGeo, axleMat);
      axle.position.set(wheelX, WHEEL_RADIUS, side * 0.255);
      this.root.add(axle);

      const spinGroup = new THREE.Group();
      spinGroup.position.set(wheelX, WHEEL_RADIUS, side * wheelZ);

      const tireMesh = new THREE.Mesh(tireGeo, tireMat);
      tireMesh.castShadow = true;
      tireMesh.receiveShadow = true;
      spinGroup.add(tireMesh);

      const tireEdges = new THREE.LineSegments(tireEdgeGeo, outlineMat);
      spinGroup.add(tireEdges);

      // Two subtle perpendicular tread strips so wheel rotation reads clearly
      for (let t = 0; t < 2; t++) {
        const tread = new THREE.Mesh(treadGeo, treadMat);
        tread.rotation.z = (t * Math.PI) / 2;
        spinGroup.add(tread);
      }

      this.wheelSpinGroups.push(spinGroup);
      this.root.add(spinGroup);
    }

    // Subtle flat front lip inside the U scoop matching the flat center wall
    const lipGeo = new THREE.BoxGeometry(0.045, 0.024, scoopFlatHalfW * 2.2);
    const lipMesh = new THREE.Mesh(lipGeo, forkMat);
    lipMesh.position.set(scoopBackX + 0.02, CHASSIS_CLEARANCE + 0.012, 0);
    this.root.add(lipMesh);

    // ------------------------------------------------------------------------
    // 4. Floor indicators (controlled ring + chevron, passive warning ring)
    // ------------------------------------------------------------------------
    this.controlGroup = new THREE.Group();
    this.controlGroup.visible = false;

    const controlRingGeo = new THREE.RingGeometry(0.41, 0.475, 40);
    controlRingGeo.rotateX(-Math.PI / 2);
    this.controlRingMat = new THREE.MeshBasicMaterial({
      color: WHEEL_RIM_COLOR_HEX,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const controlRing = new THREE.Mesh(controlRingGeo, this.controlRingMat);
    controlRing.position.y = 0.012;
    this.controlGroup.add(controlRing);

    const chevShape = new THREE.Shape();
    chevShape.moveTo(0.11, 0);
    chevShape.lineTo(-0.04, 0.1);
    chevShape.lineTo(-0.005, 0.032);
    chevShape.lineTo(-0.04, 0);
    chevShape.lineTo(-0.005, -0.032);
    chevShape.lineTo(-0.04, -0.1);
    chevShape.closePath();

    const chevGeo = new THREE.ShapeGeometry(chevShape);
    chevGeo.rotateX(-Math.PI / 2);
    this.controlArrowMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const chevMesh = new THREE.Mesh(chevGeo, this.controlArrowMat);
    chevMesh.position.set(0.51, 0.014, 0);
    this.controlGroup.add(chevMesh);
    this.root.add(this.controlGroup);

    const warningRingGeo = new THREE.RingGeometry(0.49, 0.565, 40);
    warningRingGeo.rotateX(-Math.PI / 2);
    this.warningRingMat = new THREE.MeshBasicMaterial({
      color: 0xff2a2a,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.warningRing = new THREE.Mesh(warningRingGeo, this.warningRingMat);
    this.warningRing.position.y = 0.014;
    this.warningRing.visible = false;
    this.root.add(this.warningRing);
  }

  sync(
    worldX: number,
    worldZ: number,
    physicsAngle: number,
    speedForward: number,
    dtSec: number,
    state: RobotVisualState
  ): void {
    this.root.position.set(worldX, 0, worldZ);
    // Matter.js angle rotates +X toward +Y (= +Z in Three.js), which is -Y rotation in right-handed 3D
    this.root.rotation.y = -physicsAngle;

    // Spin wider cylindrical wheels proportionally to forward speed
    const wheelDelta = (speedForward * dtSec) / WHEEL_RADIUS;
    for (const wheel of this.wheelSpinGroups) {
      wheel.rotation.z -= wheelDelta;
    }

    // Controlled indicator (golden pulsing ring + front chevron)
    this.controlGroup.visible = state.isControlled;
    if (state.isControlled) {
      const pulse = 0.5 + 0.5 * Math.sin(state.timeSec * 6.2);
      const scale = 0.98 + pulse * 0.06;
      this.controlGroup.scale.set(scale, 1, scale);
      this.controlRingMat.opacity = 0.56 + pulse * 0.36;
      this.controlArrowMat.opacity = 0.68 + pulse * 0.3;
    }

    // Passive-area warning indicator (red pulsing ring)
    this.warningRing.visible = state.warningActive;
    if (state.warningActive) {
      const pulse = 0.5 + 0.5 * Math.sin(state.timeSec * 11.5);
      const scale = 0.96 + pulse * 0.1;
      this.warningRing.scale.set(scale, 1, scale);
      this.warningRingMat.opacity = 0.35 + pulse * 0.6;
    }
  }

  dispose(): void {
    disposeObjectTree(this.root);
  }
}

export class BallModel3D {
  readonly root: THREE.Group;

  private readonly sphereMesh: THREE.Mesh;
  private readonly shadowMesh: THREE.Mesh;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly radius: number;
  private readonly rollAxis = new THREE.Vector3();
  private readonly deltaQuat = new THREE.Quaternion();
  private lastWorldX: number | null = null;
  private lastWorldZ: number | null = null;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'ball';

    this.radius = cmToWorld(BALL_DIAMETER_CM / 2); // 0.12

    const sphereGeo = new THREE.SphereGeometry(this.radius, 32, 24);
    const soccerTex = createClassicSoccerTexture();
    const sphereMat = new THREE.MeshStandardMaterial({
      map: soccerTex,
      roughness: 0.42,
      metalness: 0.04,
    });

    this.sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
    this.sphereMesh.position.y = this.radius;
    this.sphereMesh.castShadow = true;
    this.sphereMesh.receiveShadow = true;
    this.root.add(this.sphereMesh);

    // Soft radial contact shadow pinned to floor (y = 0.01)
    const shadowTex = createContactShadowTexture();
    const shadowSize = this.radius * 3.2;
    const shadowGeo = new THREE.PlaneGeometry(shadowSize, shadowSize);
    shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMat);
    this.shadowMesh.position.y = 0.01;
    this.shadowMesh.castShadow = false;
    this.shadowMesh.receiveShadow = false;
    this.root.add(this.shadowMesh);
  }

  sync(
    worldX: number,
    worldZ: number,
    vxPx: number,
    vzPx: number,
    dtSec: number,
    worldY: number = this.radius
  ): void {
    this.root.position.set(worldX, 0, worldZ);
    const ballY = Math.max(this.radius, worldY);
    this.sphereMesh.position.y = ballY;

    // Contact shadow stays pinned on the floor, shrinks & fades with height
    const heightAboveFloor = Math.max(0, ballY - this.radius);
    const heightFactor = Math.max(0.28, 1 - heightAboveFloor * 0.55);
    this.shadowMesh.position.y = 0.01;
    this.shadowMesh.scale.set(heightFactor, 1, heightFactor);
    this.shadowMat.opacity = 0.62 * heightFactor;

    let dx = 0;
    let dz = 0;

    if (this.lastWorldX !== null && this.lastWorldZ !== null) {
      dx = worldX - this.lastWorldX;
      dz = worldZ - this.lastWorldZ;
    }

    const moveDist = Math.hypot(dx, dz);
    this.lastWorldX = worldX;
    this.lastWorldZ = worldZ;

    // Ignore large teleports (e.g. kickoff reset)
    if (moveDist > 1.5) {
      return;
    }

    // Fall back to velocity estimate when position delta is negligible
    if (moveDist < 1e-5 && (vxPx !== 0 || vzPx !== 0) && dtSec > 0) {
      dx = vxPx * 0.01 * dtSec;
      dz = vzPx * 0.01 * dtSec;
    }

    const rollDist = Math.hypot(dx, dz);
    if (rollDist > 1e-5) {
      this.rollAxis.set(dz, 0, -dx).normalize();
      this.deltaQuat.setFromAxisAngle(this.rollAxis, rollDist / this.radius);
      this.sphereMesh.quaternion.premultiply(this.deltaQuat);
    }
  }

  dispose(): void {
    disposeObjectTree(this.root);
  }
}
