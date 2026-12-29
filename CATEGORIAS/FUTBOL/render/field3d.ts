import * as THREE from 'three';
import {
  CENTER_CIRCLE_RADIUS_CM,
  CHAMFER_SIZE_CM,
  FIELD_HEIGHT_CM,
  FIELD_WIDTH_CM,
  GOAL_DEPTH_CM,
  GOAL_OPENING_CM,
  LINE_WIDTH_CM,
  PENALTY_AREA_HEIGHT_CM,
  PENALTY_AREA_WIDTH_CM,
  WALL_HEIGHT_CM,
  cmToWorld,
  smoothFactor,
  type FieldSurfaceMode,
  type TeamId,
} from '../../../src/core';
import {
  AWAY_COLOR_HEX,
  FIELD_PALETTES,
  HOME_COLOR_HEX,
  VFX_PALETTE,
  type FieldPalette,
} from '../../../src/vfx/palette';

const BASE_CAMERA_POS = new THREE.Vector3(0, 7.2, 8.2);
const BASE_CAMERA_TARGET = new THREE.Vector3(0, 0, 0.1);
const CAMERA_FOV_DEG = 42;

const FIELD_W = cmToWorld(FIELD_WIDTH_CM); // 10.0
const FIELD_D = cmToWorld(FIELD_HEIGHT_CM); // 6.4
const HALF_W = FIELD_W / 2; // 5.0
const HALF_D = FIELD_D / 2; // 3.2
const CHAMFER = cmToWorld(CHAMFER_SIZE_CM); // 0.8
const WALL_H = cmToWorld(WALL_HEIGHT_CM); // 0.6
const WALL_T = cmToWorld(3.5); // 0.14 espesor pared física visual
const GOAL_W = cmToWorld(GOAL_OPENING_CM); // 1.2
const GOAL_HALF_W = GOAL_W / 2; // 0.6
const GOAL_DEPTH = cmToWorld(GOAL_DEPTH_CM); // 0.56
const PENALTY_W = cmToWorld(PENALTY_AREA_WIDTH_CM); // 1.2
const PENALTY_D = cmToWorld(PENALTY_AREA_HEIGHT_CM); // 2.4

const FLOOR_TEX_W = 512;
const FLOOR_TEX_H = Math.round((FLOOR_TEX_W * FIELD_HEIGHT_CM) / FIELD_WIDTH_CM); // 328 (nítido pixel art)

function hexToCss(hex: number, alpha = 1): string {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class Field3D {
  readonly group: THREE.Group;
  readonly camera: THREE.PerspectiveCamera;

  private readonly scene: THREE.Scene;
  private readonly lightsGroup: THREE.Group;
  private readonly floorMaterial: THREE.MeshStandardMaterial;
  private readonly surfaceTextures: Record<FieldSurfaceMode, THREE.CanvasTexture>;
  private readonly wallSideMaterial: THREE.MeshStandardMaterial;
  private readonly wallTopMaterial: THREE.MeshStandardMaterial;
  private readonly wallEdgeMaterial: THREE.MeshStandardMaterial;
  private readonly chamferMaterial: THREE.MeshStandardMaterial;
  private readonly goalFloorHomeMat: THREE.MeshStandardMaterial;
  private readonly goalFloorAwayMat: THREE.MeshStandardMaterial;
  private readonly goalNetHomeMat: THREE.MeshStandardMaterial;
  private readonly goalNetAwayMat: THREE.MeshStandardMaterial;
  private readonly kickoffHighlightMesh: THREE.Mesh;
  private readonly kickoffHighlightMat: THREE.MeshBasicMaterial;
  private readonly kickoffBorderLine: THREE.LineLoop;
  private readonly kickoffBorderMat: THREE.LineBasicMaterial;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private surfaceMode: FieldSurfaceMode;
  private cameraTargetCurrent = BASE_CAMERA_TARGET.clone();
  private cameraPosCurrent = BASE_CAMERA_POS.clone();

  constructor(
    scene: THREE.Scene,
    aspect: number,
    initialMode: FieldSurfaceMode = 'matteBlack'
  ) {
    this.scene = scene;
    this.surfaceMode = initialMode;

    this.group = new THREE.Group();
    this.group.name = 'lara-field-3d';
    this.scene.add(this.group);

    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, aspect, 0.1, 100);
    this.camera.position.copy(BASE_CAMERA_POS);
    this.camera.lookAt(BASE_CAMERA_TARGET);

    this.lightsGroup = this.createLighting();
    this.scene.add(this.lightsGroup);

    this.surfaceTextures = {
      matteBlack: this.createFloorTexture('matteBlack'),
      retroGreen: this.createFloorTexture('retroGreen'),
    };
    this.disposables.push(
      this.surfaceTextures.matteBlack,
      this.surfaceTextures.retroGreen
    );

    const palette = FIELD_PALETTES[this.surfaceMode];

    this.floorMaterial = new THREE.MeshStandardMaterial({
      map: this.surfaceTextures[this.surfaceMode],
      roughness: 0.9,
      metalness: 0.04,
    });
    this.wallSideMaterial = new THREE.MeshStandardMaterial({
      color: palette.wallSide,
      roughness: 0.72,
      metalness: 0.18,
    });
    this.wallTopMaterial = new THREE.MeshStandardMaterial({
      color: palette.wallTop,
      roughness: 0.58,
      metalness: 0.24,
    });
    this.wallEdgeMaterial = new THREE.MeshStandardMaterial({
      color: palette.wallEdge,
      roughness: 0.5,
      metalness: 0.35,
    });
    this.chamferMaterial = new THREE.MeshStandardMaterial({
      color: palette.chamferFill,
      roughness: 0.68,
      metalness: 0.22,
    });

    this.goalFloorHomeMat = new THREE.MeshStandardMaterial({
      color: palette.goalFloorHome,
      roughness: 0.85,
      metalness: 0.08,
    });
    this.goalFloorAwayMat = new THREE.MeshStandardMaterial({
      color: palette.goalFloorAway,
      roughness: 0.85,
      metalness: 0.08,
    });

    const netTexHome = this.createNetTexture(palette.goalNetHome);
    const netTexAway = this.createNetTexture(palette.goalNetAway);
    this.disposables.push(netTexHome, netTexAway);

    this.goalNetHomeMat = new THREE.MeshStandardMaterial({
      map: netTexHome,
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      roughness: 0.65,
      metalness: 0.05,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.goalNetAwayMat = new THREE.MeshStandardMaterial({
      map: netTexAway,
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      roughness: 0.65,
      metalness: 0.05,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.disposables.push(
      this.floorMaterial,
      this.wallSideMaterial,
      this.wallTopMaterial,
      this.wallEdgeMaterial,
      this.chamferMaterial,
      this.goalFloorHomeMat,
      this.goalFloorAwayMat,
      this.goalNetHomeMat,
      this.goalNetAwayMat
    );

    // Construcción de la mesa, piso, paredes, arcos y resaltado de saque
    this.buildTableBase();
    this.buildFloor();
    this.buildPerimeterWalls();
    this.buildGoal('home');
    this.buildGoal('away');

    // Resaltado dorado del área restringida durante el saque inicial
    const hlGeom = new THREE.PlaneGeometry(PENALTY_W - 0.04, PENALTY_D - 0.04);
    hlGeom.rotateX(-Math.PI / 2);
    this.kickoffHighlightMat = new THREE.MeshBasicMaterial({
      color: 0xf4c542,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.kickoffHighlightMesh = new THREE.Mesh(hlGeom, this.kickoffHighlightMat);
    this.kickoffHighlightMesh.position.set(0, 0.008, 0);
    this.kickoffHighlightMesh.visible = false;
    this.group.add(this.kickoffHighlightMesh);

    const bw = (PENALTY_W - 0.04) / 2;
    const bd = (PENALTY_D - 0.04) / 2;
    const borderGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-bw, 0.012, -bd),
      new THREE.Vector3(bw, 0.012, -bd),
      new THREE.Vector3(bw, 0.012, bd),
      new THREE.Vector3(-bw, 0.012, bd),
    ]);
    this.kickoffBorderMat = new THREE.LineBasicMaterial({
      color: 0xffe07a,
      transparent: true,
      opacity: 0,
    });
    this.kickoffBorderLine = new THREE.LineLoop(borderGeom, this.kickoffBorderMat);
    this.kickoffBorderLine.visible = false;
    this.group.add(this.kickoffBorderLine);

    this.disposables.push(
      hlGeom,
      this.kickoffHighlightMat,
      borderGeom,
      this.kickoffBorderMat
    );
  }

  private createLighting(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'lara-field-lights';

    const hemi = new THREE.HemisphereLight(0xffffff, 0x2a5f3b, 0.95);
    hemi.position.set(0, 12, 0);
    group.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6e8, 1.35);
    keyLight.position.set(4.5, 11.5, 6.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 28;
    keyLight.shadow.camera.left = -7.5;
    keyLight.shadow.camera.right = 7.5;
    keyLight.shadow.camera.top = 5.5;
    keyLight.shadow.camera.bottom = -5.5;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.025;
    keyLight.shadow.radius = 2.5;
    group.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x88b4ff, 0.42);
    rimLight.position.set(-5.0, 5.5, -7.5);
    group.add(rimLight);

    return group;
  }

  private createFloorTexture(mode: FieldSurfaceMode): THREE.CanvasTexture {
    const palette: FieldPalette = FIELD_PALETTES[mode];
    const canvas = document.createElement('canvas');
    canvas.width = FLOOR_TEX_W;
    canvas.height = FLOOR_TEX_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo crear contexto 2D para textura del piso');
    }
    ctx.imageSmoothingEnabled = false;

    const pxPerCmX = FLOOR_TEX_W / FIELD_WIDTH_CM;
    const pxPerCmY = FLOOR_TEX_H / FIELD_HEIGHT_CM;
    const cmX = (cm: number): number => cm * pxPerCmX;
    const cmY = (cm: number): number => cm * pxPerCmY;

    // Fondo base
    ctx.fillStyle = hexToCss(palette.surface);
    ctx.fillRect(0, 0, FLOOR_TEX_W, FLOOR_TEX_H);

    if (mode === 'retroGreen') {
      // Franjas de césped alternadas
      const stripeCount = 12;
      const stripeW = FLOOR_TEX_W / stripeCount;
      for (let i = 0; i < stripeCount; i += 2) {
        ctx.fillStyle = hexToCss(palette.surfaceAlt);
        ctx.fillRect(i * stripeW, 0, stripeW, FLOOR_TEX_H);
      }
      // Sutil textura de corte horizontal muy suave
      ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
      for (let y = 0; y < FLOOR_TEX_H; y += 6) {
        ctx.fillRect(0, y, FLOOR_TEX_W, 1);
      }
    } else {
      // Negro mate con grilla técnica sutil estilo mesa LARA
      ctx.fillStyle = hexToCss(palette.surfaceAlt, 0.35);
      const cellW = cmX(25);
      const cellH = cmY(20);
      for (let gx = 0; gx < FLOOR_TEX_W; gx += cellW * 2) {
        ctx.fillRect(gx, 0, cellW, FLOOR_TEX_H);
      }

      ctx.strokeStyle = `rgba(255, 255, 255, ${palette.gridAlpha})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = cellW; x < FLOOR_TEX_W; x += cellW) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, FLOOR_TEX_H);
      }
      for (let y = cellH; y < FLOOR_TEX_H; y += cellH) {
        ctx.moveTo(0, y);
        ctx.lineTo(FLOOR_TEX_W, y);
      }
      ctx.stroke();

      // Viñeta radial muy leve para profundidad mate
      const vig = ctx.createRadialGradient(
        FLOOR_TEX_W / 2,
        FLOOR_TEX_H / 2,
        FLOOR_TEX_H * 0.25,
        FLOOR_TEX_W / 2,
        FLOOR_TEX_H / 2,
        FLOOR_TEX_W * 0.65
      );
      vig.addColorStop(0, 'rgba(255, 255, 255, 0.025)');
      vig.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, FLOOR_TEX_W, FLOOR_TEX_H);
    }

    // Tintes suaves en ambas áreas de penal
    const penW = cmX(PENALTY_AREA_WIDTH_CM);
    const penH = cmY(PENALTY_AREA_HEIGHT_CM);
    const penY = (FLOOR_TEX_H - penH) / 2;
    ctx.fillStyle = hexToCss(palette.penaltyTintHome, mode === 'matteBlack' ? 0.14 : 0.16);
    ctx.fillRect(0, penY, penW, penH);
    ctx.fillStyle = hexToCss(palette.penaltyTintAway, mode === 'matteBlack' ? 0.14 : 0.16);
    ctx.fillRect(FLOOR_TEX_W - penW, penY, penW, penH);

    // Líneas blancas oficiales de 2 cm
    const lineW = cmX(LINE_WIDTH_CM);
    const inset = lineW / 2;
    const chX = cmX(CHAMFER_SIZE_CM);
    const chY = cmY(CHAMFER_SIZE_CM);

    ctx.strokeStyle = hexToCss(palette.line, palette.lineAlpha);
    ctx.fillStyle = hexToCss(palette.line, palette.lineAlpha);
    ctx.lineWidth = lineW;
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';

    // Contorno perimetral incluyendo los 4 chaflanes de 20 cm
    ctx.beginPath();
    ctx.moveTo(chX, inset);
    ctx.lineTo(FLOOR_TEX_W - chX, inset);
    ctx.lineTo(FLOOR_TEX_W - inset, chY);
    ctx.lineTo(FLOOR_TEX_W - inset, FLOOR_TEX_H - chY);
    ctx.lineTo(FLOOR_TEX_W - chX, FLOOR_TEX_H - inset);
    ctx.lineTo(chX, FLOOR_TEX_H - inset);
    ctx.lineTo(inset, FLOOR_TEX_H - chY);
    ctx.lineTo(inset, chY);
    ctx.closePath();
    ctx.stroke();

    // Línea media vertical
    ctx.beginPath();
    ctx.moveTo(FLOOR_TEX_W / 2, inset);
    ctx.lineTo(FLOOR_TEX_W / 2, FLOOR_TEX_H - inset);
    ctx.stroke();

    // Círculo central (R = 30 cm)
    const centerR = cmX(CENTER_CIRCLE_RADIUS_CM);
    ctx.beginPath();
    ctx.arc(FLOOR_TEX_W / 2, FLOOR_TEX_H / 2, centerR, 0, Math.PI * 2);
    ctx.stroke();

    // Punto central
    ctx.beginPath();
    ctx.arc(FLOOR_TEX_W / 2, FLOOR_TEX_H / 2, cmX(2.4), 0, Math.PI * 2);
    ctx.fill();

    // Área local (-X) 30 × 60 cm
    ctx.beginPath();
    ctx.moveTo(inset, penY);
    ctx.lineTo(penW, penY);
    ctx.lineTo(penW, penY + penH);
    ctx.lineTo(inset, penY + penH);
    ctx.stroke();

    // Área visitante (+X) 30 × 60 cm
    ctx.beginPath();
    ctx.moveTo(FLOOR_TEX_W - inset, penY);
    ctx.lineTo(FLOOR_TEX_W - penW, penY);
    ctx.lineTo(FLOOR_TEX_W - penW, penY + penH);
    ctx.lineTo(FLOOR_TEX_W - inset, penY + penH);
    ctx.stroke();

    // Líneas sutiles de marca en boca de arco
    const goalHalfH = cmY(GOAL_OPENING_CM / 2);
    ctx.strokeStyle = hexToCss(HOME_COLOR_HEX, 0.85);
    ctx.lineWidth = lineW * 0.7;
    ctx.beginPath();
    ctx.moveTo(inset, FLOOR_TEX_H / 2 - goalHalfH);
    ctx.lineTo(inset, FLOOR_TEX_H / 2 + goalHalfH);
    ctx.stroke();

    ctx.strokeStyle = hexToCss(AWAY_COLOR_HEX, 0.85);
    ctx.beginPath();
    ctx.moveTo(FLOOR_TEX_W - inset, FLOOR_TEX_H / 2 - goalHalfH);
    ctx.lineTo(FLOOR_TEX_W - inset, FLOOR_TEX_H / 2 + goalHalfH);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  private createNetTexture(tintHex: number): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo crear contexto 2D para textura de red');
    }

    ctx.clearRect(0, 0, size, size);
    const step = 32;

    // Fondo translúcido muy suave con color del equipo
    ctx.fillStyle = hexToCss(tintHex, 0.14);
    ctx.fillRect(0, 0, size, size);

    // Patrón cruzado de rombos / malla
    ctx.strokeStyle = 'rgba(240, 245, 255, 0.72)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = -size; i <= size * 2; i += step) {
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.moveTo(i, 0);
      ctx.lineTo(i - size, size);
    }
    ctx.stroke();

    // Hilo de refuerzo tintado
    ctx.strokeStyle = hexToCss(tintHex, 0.45);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 0; x <= size; x += step * 2) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
    }
    for (let y = 0; y <= size; y += step * 2) {
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
    }
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  private buildTableBase(): void {
    const outerMarginX = GOAL_DEPTH + 0.48;
    const outerMarginZ = 0.56;
    const apronThickness = 0.42;
    const deckThickness = 0.18;

    const apronW = FIELD_W + outerMarginX * 2;
    const apronD = FIELD_D + outerMarginZ * 2;

    const darkDeckMat = new THREE.MeshStandardMaterial({
      color: VFX_PALETTE.tableBaseDeck,
      roughness: 0.68,
      metalness: 0.14,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: VFX_PALETTE.tableBaseTrim,
      roughness: 0.48,
      metalness: 0.22,
    });
    const skirtMat = new THREE.MeshStandardMaterial({
      color: VFX_PALETTE.tableBaseSkirt,
      roughness: 0.76,
      metalness: 0.12,
    });
    this.disposables.push(darkDeckMat, trimMat, skirtMat);

    // Cubierta superior de la mesa debajo del piso de juego
    const deckGeom = new THREE.BoxGeometry(apronW, deckThickness, apronD);
    const deck = new THREE.Mesh(deckGeom, darkDeckMat);
    deck.position.set(0, -deckThickness / 2 - 0.002, 0);
    deck.receiveShadow = true;
    this.group.add(deck);

    // Falda inferior biselada para dar apariencia de mesa de competencia
    const skirtGeom = new THREE.BoxGeometry(apronW - 0.44, apronThickness, apronD - 0.44);
    const skirt = new THREE.Mesh(skirtGeom, skirtMat);
    skirt.position.set(0, -deckThickness - apronThickness / 2, 0);
    skirt.receiveShadow = true;
    this.group.add(skirt);

    // Moldura perimetral sutil
    const trimH = 0.055;
    const trimT = 0.06;
    const frontBackTrimGeom = new THREE.BoxGeometry(apronW + trimT, trimH, trimT);
    const sideTrimGeom = new THREE.BoxGeometry(trimT, trimH, apronD + trimT);

    const trimBack = new THREE.Mesh(frontBackTrimGeom, trimMat);
    trimBack.position.set(0, -deckThickness + trimH / 2, -apronD / 2);
    const trimFront = new THREE.Mesh(frontBackTrimGeom, trimMat);
    trimFront.position.set(0, -deckThickness + trimH / 2, apronD / 2);
    const trimLeft = new THREE.Mesh(sideTrimGeom, trimMat);
    trimLeft.position.set(-apronW / 2, -deckThickness + trimH / 2, 0);
    const trimRight = new THREE.Mesh(sideTrimGeom, trimMat);
    trimRight.position.set(apronW / 2, -deckThickness + trimH / 2, 0);

    this.group.add(trimBack, trimFront, trimLeft, trimRight);
    this.disposables.push(deckGeom, skirtGeom, frontBackTrimGeom, sideTrimGeom);
  }

  private buildFloor(): void {
    const floorGeom = new THREE.PlaneGeometry(FIELD_W, FIELD_D);
    floorGeom.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeom, this.floorMaterial);
    floor.name = 'lara-field-floor';
    floor.position.set(0, 0, 0);
    floor.receiveShadow = true;
    this.group.add(floor);
    this.disposables.push(floorGeom);
  }

  private addWallSegment(
    length: number,
    height: number,
    thickness: number,
    centerX: number,
    centerZ: number,
    rotY = 0
  ): void {
    const segGroup = new THREE.Group();
    segGroup.position.set(centerX, 0, centerZ);
    segGroup.rotation.y = rotY;

    const bodyGeom = new THREE.BoxGeometry(length, height, thickness);
    const body = new THREE.Mesh(bodyGeom, this.wallSideMaterial);
    body.position.set(0, height / 2, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    segGroup.add(body);

    const capH = 0.045;
    const capGeom = new THREE.BoxGeometry(length + 0.01, capH, thickness + 0.04);
    const cap = new THREE.Mesh(capGeom, this.wallTopMaterial);
    cap.position.set(0, height + capH / 2 - 0.01, 0);
    cap.castShadow = true;
    cap.receiveShadow = true;
    segGroup.add(cap);

    const edgeH = 0.018;
    const edgeGeom = new THREE.BoxGeometry(length, edgeH, 0.02);
    const edge = new THREE.Mesh(edgeGeom, this.wallEdgeMaterial);
    edge.position.set(0, height + capH - 0.01, 0);
    segGroup.add(edge);

    this.group.add(segGroup);
    this.disposables.push(bodyGeom, capGeom, edgeGeom);
  }

  private buildPerimeterWalls(): void {
    // Pared trasera (-Z): cubre entre chaflanes
    const backSpan = FIELD_W - CHAMFER * 2 + WALL_T * 0.4;
    this.addWallSegment(backSpan, WALL_H, WALL_T, 0, -HALF_D - WALL_T / 2);

    // Paredes laterales (-X y +X) dejando libre la boca del arco
    const sideSegLen = HALF_D - CHAMFER - GOAL_HALF_W;
    const sideZCenter = GOAL_HALF_W + sideSegLen / 2;

    // Izquierda (-X)
    this.addWallSegment(sideSegLen, WALL_H, WALL_T, -HALF_W - WALL_T / 2, -sideZCenter, Math.PI / 2);
    this.addWallSegment(sideSegLen, WALL_H, WALL_T, -HALF_W - WALL_T / 2, sideZCenter, Math.PI / 2);

    // Derecha (+X)
    this.addWallSegment(sideSegLen, WALL_H, WALL_T, HALF_W + WALL_T / 2, -sideZCenter, Math.PI / 2);
    this.addWallSegment(sideSegLen, WALL_H, WALL_T, HALF_W + WALL_T / 2, sideZCenter, Math.PI / 2);

    // 4 esquineros/chaflanes diagonales de 20 cm con relleno oscuro detrás
    const chamferLen = Math.hypot(CHAMFER, CHAMFER) + WALL_T * 0.65;
    const chamferCorners: Array<{ sx: number; sz: number }> = [
      { sx: -1, sz: -1 },
      { sx: 1, sz: -1 },
      { sx: -1, sz: 1 },
      { sx: 1, sz: 1 },
    ];

    const cornerShape = new THREE.Shape();
    cornerShape.moveTo(0, 0);
    cornerShape.lineTo(CHAMFER + WALL_T, 0);
    cornerShape.lineTo(0, CHAMFER + WALL_T);
    cornerShape.closePath();

    const wedgeGeom = new THREE.ExtrudeGeometry(cornerShape, {
      depth: WALL_H,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
    });
    wedgeGeom.rotateX(-Math.PI / 2);
    this.disposables.push(wedgeGeom);

    for (const { sx, sz } of chamferCorners) {
      // Cara diagonal interior
      const cx = sx * (HALF_W - CHAMFER / 2) + sx * (WALL_T * 0.35);
      const cz = sz * (HALF_D - CHAMFER / 2) + sz * (WALL_T * 0.35);
      const rotY = sx * sz > 0 ? Math.PI / 4 : -Math.PI / 4;
      this.addWallSegment(chamferLen, WALL_H, WALL_T * 0.9, cx, cz, rotY);

      // Bloque triangular de esquina para cerrar visualmente el marco exterior
      const wedge = new THREE.Mesh(wedgeGeom, this.chamferMaterial);
      wedge.position.set(
        sx < 0 ? -HALF_W - WALL_T : HALF_W + WALL_T,
        0,
        sz < 0 ? -HALF_D - WALL_T : HALF_D + WALL_T
      );
      if (sx < 0 && sz < 0) wedge.rotation.y = -Math.PI / 2;
      if (sx > 0 && sz < 0) wedge.rotation.y = Math.PI;
      if (sx > 0 && sz > 0) wedge.rotation.y = Math.PI / 2;
      if (sx < 0 && sz > 0) wedge.rotation.y = 0;

      wedge.castShadow = true;
      wedge.receiveShadow = true;
      this.group.add(wedge);
    }

    // Pared frontal (+Z) de policarbonato/acrílico semitransparente
    // Marco bajo oscuro + panel translúcido de 15 cm para no tapar robots ni pelota
    const frontSpan = FIELD_W - CHAMFER * 2 + WALL_T * 0.4;
    const baseRailH = 0.08;
    const baseRailGeom = new THREE.BoxGeometry(frontSpan, baseRailH, WALL_T);
    const baseRail = new THREE.Mesh(baseRailGeom, this.wallSideMaterial);
    baseRail.position.set(0, baseRailH / 2, HALF_D + WALL_T / 2);
    baseRail.receiveShadow = true;
    this.group.add(baseRail);

    const glassH = WALL_H - baseRailH;
    const glassGeom = new THREE.BoxGeometry(frontSpan, glassH, 0.045);
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xb8d4f2,
      transparent: true,
      opacity: 0.16,
      roughness: 0.12,
      metalness: 0.08,
      depthWrite: false,
    });
    const glassPanel = new THREE.Mesh(glassGeom, glassMat);
    glassPanel.position.set(0, baseRailH + glassH / 2, HALF_D + WALL_T / 2);
    this.group.add(glassPanel);

    const topLipGeom = new THREE.BoxGeometry(frontSpan, 0.022, 0.065);
    const topLipMat = new THREE.MeshStandardMaterial({
      color: 0x8eaad0,
      transparent: true,
      opacity: 0.42,
      roughness: 0.25,
      metalness: 0.35,
    });
    const topLip = new THREE.Mesh(topLipGeom, topLipMat);
    topLip.position.set(0, WALL_H + 0.008, HALF_D + WALL_T / 2);
    this.group.add(topLip);

    this.disposables.push(baseRailGeom, glassGeom, glassMat, topLipGeom, topLipMat);
  }

  private buildGoal(team: TeamId): void {
    const isHome = team === 'home';
    const dir = isHome ? -1 : 1; // home hacia -X, away hacia +X
    const accentColor = isHome ? HOME_COLOR_HEX : AWAY_COLOR_HEX;
    const floorMat = isHome ? this.goalFloorHomeMat : this.goalFloorAwayMat;
    const netMat = isHome ? this.goalNetHomeMat : this.goalNetAwayMat;

    const goalGroup = new THREE.Group();
    goalGroup.name = `lara-goal-${team}`;
    goalGroup.position.set(dir * HALF_W, 0, 0);

    // Piso interior del arco
    const floorGeom = new THREE.BoxGeometry(GOAL_DEPTH, 0.02, GOAL_W);
    const floorMesh = new THREE.Mesh(floorGeom, floorMat);
    floorMesh.position.set(dir * (GOAL_DEPTH / 2), -0.008, 0);
    floorMesh.receiveShadow = true;
    goalGroup.add(floorMesh);

    // Postes cilíndricos y travesaño
    const postR = 0.042;
    const postMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      roughness: 0.36,
      metalness: 0.55,
    });
    const frameRearMat = new THREE.MeshStandardMaterial({
      color: 0x262b38,
      roughness: 0.48,
      metalness: 0.5,
    });
    this.disposables.push(postMat, frameRearMat);

    const postGeom = new THREE.CylinderGeometry(postR, postR, WALL_H, 16);
    const frontPostTop = new THREE.Mesh(postGeom, postMat);
    frontPostTop.position.set(0, WALL_H / 2, -GOAL_HALF_W);
    frontPostTop.castShadow = true;

    const frontPostBot = new THREE.Mesh(postGeom, postMat);
    frontPostBot.position.set(0, WALL_H / 2, GOAL_HALF_W);
    frontPostBot.castShadow = true;

    const rearPostTop = new THREE.Mesh(postGeom, frameRearMat);
    rearPostTop.position.set(dir * GOAL_DEPTH, WALL_H / 2, -GOAL_HALF_W);
    rearPostTop.castShadow = true;

    const rearPostBot = new THREE.Mesh(postGeom, frameRearMat);
    rearPostBot.position.set(dir * GOAL_DEPTH, WALL_H / 2, GOAL_HALF_W);
    rearPostBot.castShadow = true;

    goalGroup.add(frontPostTop, frontPostBot, rearPostTop, rearPostBot);

    // Travesaño frontal y trasero
    const crossbarGeom = new THREE.CylinderGeometry(postR, postR, GOAL_W + postR, 16);
    crossbarGeom.rotateX(Math.PI / 2);
    const frontBar = new THREE.Mesh(crossbarGeom, postMat);
    frontBar.position.set(0, WALL_H, 0);
    frontBar.castShadow = true;

    const rearBar = new THREE.Mesh(crossbarGeom, frameRearMat);
    rearBar.position.set(dir * GOAL_DEPTH, WALL_H, 0);
    rearBar.castShadow = true;

    goalGroup.add(frontBar, rearBar);

    // Barras laterales superiores e inferiores
    const sideBarGeom = new THREE.CylinderGeometry(postR * 0.72, postR * 0.72, GOAL_DEPTH, 12);
    sideBarGeom.rotateZ(Math.PI / 2);
    const topSideL = new THREE.Mesh(sideBarGeom, frameRearMat);
    topSideL.position.set(dir * (GOAL_DEPTH / 2), WALL_H, -GOAL_HALF_W);
    const topSideR = new THREE.Mesh(sideBarGeom, frameRearMat);
    topSideR.position.set(dir * (GOAL_DEPTH / 2), WALL_H, GOAL_HALF_W);
    const botSideL = new THREE.Mesh(sideBarGeom, frameRearMat);
    botSideL.position.set(dir * (GOAL_DEPTH / 2), 0.025, -GOAL_HALF_W);
    const botSideR = new THREE.Mesh(sideBarGeom, frameRearMat);
    botSideR.position.set(dir * (GOAL_DEPTH / 2), 0.025, GOAL_HALF_W);

    goalGroup.add(topSideL, topSideR, botSideL, botSideR);

    // Red trasera
    const backNetGeom = new THREE.PlaneGeometry(GOAL_W, WALL_H);
    backNetGeom.rotateY(Math.PI / 2);
    const backNet = new THREE.Mesh(backNetGeom, netMat);
    backNet.position.set(dir * GOAL_DEPTH, WALL_H / 2, 0);
    goalGroup.add(backNet);

    // Redes laterales
    const sideNetGeom = new THREE.PlaneGeometry(GOAL_DEPTH, WALL_H);
    const sideNetNegZ = new THREE.Mesh(sideNetGeom, netMat);
    sideNetNegZ.position.set(dir * (GOAL_DEPTH / 2), WALL_H / 2, -GOAL_HALF_W);
    const sideNetPosZ = new THREE.Mesh(sideNetGeom, netMat);
    sideNetPosZ.position.set(dir * (GOAL_DEPTH / 2), WALL_H / 2, GOAL_HALF_W);
    goalGroup.add(sideNetNegZ, sideNetPosZ);

    // Red superior (techo)
    const topNetGeom = new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_W);
    topNetGeom.rotateX(-Math.PI / 2);
    const topNet = new THREE.Mesh(topNetGeom, netMat);
    topNet.position.set(dir * (GOAL_DEPTH / 2), WALL_H, 0);
    goalGroup.add(topNet);

    this.group.add(goalGroup);
    this.disposables.push(
      floorGeom,
      postGeom,
      crossbarGeom,
      sideBarGeom,
      backNetGeom,
      sideNetGeom,
      topNetGeom
    );
  }

  setAspect(aspect: number): void {
    if (!Number.isFinite(aspect) || aspect <= 0) return;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  getSurfaceMode(): FieldSurfaceMode {
    return this.surfaceMode;
  }

  setSurfaceMode(mode: FieldSurfaceMode): void {
    if (this.surfaceMode === mode) return;
    this.surfaceMode = mode;

    const palette = FIELD_PALETTES[mode];
    this.floorMaterial.map = this.surfaceTextures[mode];
    this.floorMaterial.needsUpdate = true;

    this.wallSideMaterial.color.setHex(palette.wallSide);
    this.wallTopMaterial.color.setHex(palette.wallTop);
    this.wallEdgeMaterial.color.setHex(palette.wallEdge);
    this.chamferMaterial.color.setHex(palette.chamferFill);
    this.goalFloorHomeMat.color.setHex(palette.goalFloorHome);
    this.goalFloorAwayMat.color.setHex(palette.goalFloorAway);
  }

  toggleSurfaceMode(): FieldSurfaceMode {
    const next: FieldSurfaceMode =
      this.surfaceMode === 'matteBlack' ? 'retroGreen' : 'matteBlack';
    this.setSurfaceMode(next);
    return next;
  }

  setKickoffHighlight(team: TeamId | null, timeSec: number): void {
    if (!team) {
      this.kickoffHighlightMesh.visible = false;
      this.kickoffBorderLine.visible = false;
      return;
    }

    const xCenter = team === 'home' ? -HALF_W + PENALTY_W / 2 : HALF_W - PENALTY_W / 2;
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 6.5);

    this.kickoffHighlightMesh.position.x = xCenter;
    this.kickoffBorderLine.position.x = xCenter;
    this.kickoffHighlightMat.opacity = 0.14 + pulse * 0.18;
    this.kickoffBorderMat.opacity = 0.55 + pulse * 0.4;
    this.kickoffHighlightMesh.visible = true;
    this.kickoffBorderLine.visible = true;
  }

  updateCamera(ballWorldX: number, ballWorldZ: number, dtSec: number): void {
    const dt = Math.min(Math.max(dtSec, 0.001), 0.1);
    const alpha = smoothFactor(3.6, dt);

    const clampedX = THREE.MathUtils.clamp(ballWorldX, -HALF_W, HALF_W);
    const clampedZ = THREE.MathUtils.clamp(ballWorldZ, -HALF_D, HALF_D);

    const desiredPosX = BASE_CAMERA_POS.x + clampedX * 0.16;
    const desiredPosZ = BASE_CAMERA_POS.z + clampedZ * 0.12;
    const desiredTargetX = BASE_CAMERA_TARGET.x + clampedX * 0.14;
    const desiredTargetZ = BASE_CAMERA_TARGET.z + clampedZ * 0.1;

    this.cameraPosCurrent.x = THREE.MathUtils.lerp(this.cameraPosCurrent.x, desiredPosX, alpha);
    this.cameraPosCurrent.y = BASE_CAMERA_POS.y;
    this.cameraPosCurrent.z = THREE.MathUtils.lerp(this.cameraPosCurrent.z, desiredPosZ, alpha);

    this.cameraTargetCurrent.x = THREE.MathUtils.lerp(
      this.cameraTargetCurrent.x,
      desiredTargetX,
      alpha
    );
    this.cameraTargetCurrent.y = BASE_CAMERA_TARGET.y;
    this.cameraTargetCurrent.z = THREE.MathUtils.lerp(
      this.cameraTargetCurrent.z,
      desiredTargetZ,
      alpha
    );

    this.camera.position.copy(this.cameraPosCurrent);
    this.camera.lookAt(this.cameraTargetCurrent);
  }

  dispose(): void {
    this.scene.remove(this.group);
    this.scene.remove(this.lightsGroup);
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables.length = 0;
  }
}
