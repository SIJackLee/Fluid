import * as THREE from "three";
import {
  defaultFanParams,
  defaultMotorDimensions,
  REF_FAN_BLADE_COUNT,
  type FanParams,
  type MotorDimensions,
} from "./motor";

const MM = 1; // 1 unit = 1 mm (motor와 동일)

export const DEFAULT_DUCT_SECTION_MM = 520;
/** UI/기본 덕트 길이 한계 대응(단면 max 5배와 동일 배율) */
export const DEFAULT_DUCT_LENGTH_MM = 4500;

export type DuctFlowOptions = {
  dim?: MotorDimensions;
  fanP?: FanParams;
  ductLengthMm?: number;
  sectionSizeMm?: number;
  opacity?: number;
  particleCount?: number;
};

export function annulusAreaFan(p: FanParams): number {
  const capR = p.refHubMM / 3;
  const rTip = capR + (p.fanTipRBase - capR) * p.lengthRatio;
  const rRoot = capR;
  return Math.PI * (rTip * rTip - rRoot * rRoot);
}

export function cAreaScale(fan: FanParams, sectionMm: number): number {
  const Aduct = sectionMm * sectionMm;
  const A = Math.max(1, annulusAreaFan(fan));
  const ratio = A / (Aduct + 1e-6);
  const s = Math.sqrt(ratio);
  return Math.min(1.12, Math.max(0.35, s));
}

export function fPitchScale(pitchRad: number): number {
  const theta0 = 0.14;
  const spread = 2.1;
  const bump = Math.exp(-((pitchRad - theta0) ** 2) * spread);
  return Math.max(0.2, Math.min(1.15, 0.28 + 0.8 * bump));
}

export type DuctFlowUpdateParams = {
  flowScale: number;
  rotorYAngle: number;
  fPitch: number;
  cArea: number;
  etaLoad: number;
  t: number;
  speedColor: boolean;
  /** 엽 현선(피치)각 (rad) — 0이면 샤프트 축 견인·펌핑 끝단 성분 0(순환·교반만) */
  bladePitchRad: number;
  /**
   * 샤프트 각속도 (rad/s). 부호=회전 방향; 역전 시 엽+피치에 따른 +Y(샤프트) 견인도 반대.
   * (axisAlign 로컬 +Y = 모터-팬 샤프트, 유체는 이 축 **앞/뒤**로 밀/pulled)
   */
  shaftOmega: number;
};

function fanAssyYOnRotor(
  dim: MotorDimensions,
  p: FanParams
): number {
  const s = dim.shaft;
  const yFan =
    dim.rotor.height * 0.5 +
    s.mainSectionLength +
    s.shoulderSectionLength +
    s.endSectionLength;
  return yFan + p.bladeY;
}

function hash11(i: number): number {
  const x = Math.sin(i * 127.1 + 31.3) * 43758.5453;
  return x - Math.floor(x);
}

function speedToRgb(t: number, out: [number, number, number]) {
  const k = Math.max(0, Math.min(1, t));
  /* 회색 배경·덕트와 구분되도록 채도·명도 상향 */
  out[0] = 0.15 + 0.35 * (1 - k) + 0.45 * k * k;
  out[1] = 0.45 + 0.5 * k;
  out[2] = 0.75 + 0.2 * (1 - k) + 0.05 * k;
}

function makeFlowShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: `
      attribute float aPointScale;
      attribute vec3 color;
      varying vec3 vColor;
      void main() {
        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float dist = max(10.0, length(mvPosition.xyz));
        float ps = 12.0 * aPointScale * (180.0 / dist);
        gl_PointSize = max(3.0, min(200.0, ps));
      }
    `,
    fragmentShader: `
      precision mediump float;
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r = length(d);
        float a = 1.0 - smoothstep(0.2, 0.48, r);
        if (a < 0.02) discard;
        gl_FragColor = vec4(vColor, 0.95 * a);
      }
    `,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexColors: true,
  });
}

function makePointsMaterialBase(): THREE.PointsMaterial {
  return new THREE.PointsMaterial({
    size: 10,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
    depthWrite: false,
  });
}

export function createDuctAndFlow(
  parent: THREE.Group,
  options: DuctFlowOptions = {}
): {
  group: THREE.Group;
  dispose: () => void;
  setDuctOpacity: (t: number) => void;
  setFlowVisualMode: (o: { softSprite: boolean }) => void;
  getSoftSprite: () => boolean;
  update: (dt: number, p: DuctFlowUpdateParams) => void;
} {
  const dim = options.dim ?? defaultMotorDimensions;
  const p = options.fanP ?? defaultFanParams;
  const ductLength = (options.ductLengthMm ?? DEFAULT_DUCT_LENGTH_MM) * MM;
  const section = (options.sectionSizeMm ?? DEFAULT_DUCT_SECTION_MM) * MM;
  const opacity0 = options.opacity ?? 0.24;
  const n = options.particleCount ?? 3000;

  const centerY = dim.rotorY + fanAssyYOnRotor(dim, p);
  const yMin = centerY - ductLength * 0.5;
  const yMax = centerY + ductLength * 0.5;
  const hX = section * 0.5;
  const hZ = section * 0.5;
  const fanZoneHalf = 140;
  const wallEps = 1.2;
  const eN = 0.22;
  const eCylN = 0.28;
  const tangDamp = 0.9;

  const rotorR = dim.rotor.radius + 0.6;
  const rotorY0 = dim.rotorY - dim.rotor.height * 0.5;
  const rotorY1 = dim.rotorY + dim.rotor.height * 0.5;

  const group = new THREE.Group();
  group.name = "DUCT_AND_FLOW";
  group.renderOrder = 5;

  const box = new THREE.BoxGeometry(section, ductLength, section);
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xa8c8e8,
    metalness: 0.02,
    roughness: 0.35,
    transparent: true,
    opacity: opacity0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const duct = new THREE.Mesh(box, mat);
  duct.name = "DUCT_GHOST";
  duct.position.set(0, centerY, 0);
  duct.castShadow = false;
  duct.receiveShadow = false;
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(box, 1),
    new THREE.LineBasicMaterial({
      color: 0x3a5a7a,
      transparent: true,
      opacity: 0.5,
    })
  );
  edges.position.copy(duct.position);
  group.add(duct, edges);

  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  const aPointScale = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = 0.35 + 0.65 * Math.sqrt(Math.random());
    const ang = Math.random() * Math.PI * 2;
    const ix = i * 3;
    const py = yMin + Math.random() * (yMax - yMin);
    pos[ix] = r * hX * Math.cos(ang);
    pos[ix + 1] = py;
    pos[ix + 2] = r * hZ * Math.sin(ang);
    vel[ix] = 1.2 * (hash11(i) - 0.5);
    vel[ix + 1] = 1.2 * (hash11(i + 2) - 0.5);
    vel[ix + 2] = 1.2 * (hash11(i + 1) - 0.5);
    aPointScale[i] = 0.65;
    const t0 = (py - yMin) / (yMax - yMin + 1e-6);
    col[ix] = 0.2 + 0.35 * t0;
    col[ix + 1] = 0.5 + 0.38 * t0;
    col[ix + 2] = 0.65 + 0.3 * t0;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geom.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geom.setAttribute("aPointScale", new THREE.BufferAttribute(aPointScale, 1));

  let softSprite = false;
  const pointsMat = makePointsMaterialBase();
  const shaderMat = makeFlowShaderMaterial();
  const points = new THREE.Points(geom, pointsMat);
  points.name = "FLOW_PARTICLES";
  points.frustumCulled = false;
  /* 불투명 하우징/코일에 depth로 가려지지 않도록(유동 시각화용) */
  points.renderOrder = 15;
  group.add(points);

  /** 닫힌 상자 내부 순환(덕트 단방향 주류 없음) — |ω|·팬·부하에 비례 */
  const circK = 0.021;
  const mixVyK = 0.0135;
  /** sin(엽피치)·|ω|에 비례한 샤프트(로컬 +Y) 방향 견인. 모델-도면이 반대면 -1. */
  const PITCH_AXD_DIR = 1;
  const thrustK = 19;
  const MAX_COMBINED_SCALE = 24;
  const lerpQ = 0.42;
  let runningMaxSpeed = 380;
  const rgbBuf: [number, number, number] = [0, 0, 0];

  const DGX = 8;
  const DGY = 10;
  const DGZ = 8;
  const nCellsT = DGX * DGY * DGZ;
  const densityGrid = new Float32Array(nCellsT);
  /** fD fd-phase-5/6/7: 와류 잔고(이전 프레임 기울기), 압력 보정, 격자 평균 */
  const vortGrid = new Float32Array(nCellsT);
  const vortPrev = new Float32Array(nCellsT);
  const cellC = new Float32Array(nCellsT);
  const cellUx = new Float32Array(nCellsT);
  const cellUy = new Float32Array(nCellsT);
  const cellUz = new Float32Array(nCellsT);
  const divCell = new Float32Array(nCellsT);
  const pJac = new Float32Array(nCellsT);
  /** fD phase-1: 벽면 경계층 두께 (mm) */
  const WALL_LAYER_D = 36;
  const cIdx = (ix: number, iy: number, iz: number) =>
    ix + DGX * (iy + DGY * iz);
  const toCellX = (x: number) =>
    Math.max(0, Math.min(DGX - 1, (((x + hX) * DGX) / (2 * hX + 1e-9)) | 0));
  const toCellY = (y: number) =>
    Math.max(
      0,
      Math.min(DGY - 1, (((y - yMin) * DGY) / (yMax - yMin + 1e-9)) | 0)
    );
  const toCellZ = (z: number) =>
    Math.max(0, Math.min(DGZ - 1, (((z + hZ) * DGZ) / (2 * hZ + 1e-9)) | 0));

  function setDuctOpacity(t0: number) {
    const o = Math.max(0.02, Math.min(0.6, t0));
    mat.opacity = o;
  }

  function setFlowVisualMode(o: { softSprite: boolean }) {
    if (o.softSprite === softSprite) return;
    softSprite = o.softSprite;
    (points as THREE.Points & { material: THREE.Material }).material =
      softSprite ? shaderMat : pointsMat;
  }

  function getSoftSprite() {
    return softSprite;
  }

  function reflectAabb(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number
  ) {
    let px = x;
    let py = y;
    let pz = z;
    let u = vx;
    let v = vy;
    let w = vz;
    if (px > hX) {
      px = hX - wallEps;
      u *= -eN;
      v *= tangDamp;
      w *= tangDamp;
    } else if (px < -hX) {
      px = -hX + wallEps;
      u *= -eN;
      v *= tangDamp;
      w *= tangDamp;
    }
    if (pz > hZ) {
      pz = hZ - wallEps;
      w *= -eN;
      u *= tangDamp;
      v *= tangDamp;
    } else if (pz < -hZ) {
      pz = -hZ + wallEps;
      w *= -eN;
      u *= tangDamp;
      v *= tangDamp;
    }
    if (py > yMax) {
      py = yMax - wallEps;
      v *= -eN;
      u *= tangDamp;
      w *= tangDamp;
    } else if (py < yMin) {
      py = yMin + wallEps;
      v *= -eN;
      u *= tangDamp;
      w *= tangDamp;
    }
    return { x: px, y: py, z: pz, vx: u, vy: v, vz: w };
  }

  function pushOutOfRotorCyl(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number
  ) {
    if (y < rotorY0 || y > rotorY1) {
      return { x, y, z, vx, vy, vz };
    }
    const r = Math.hypot(x, z);
    if (r < 1e-6) {
      return {
        x: rotorR,
        y,
        z: 0,
        vx: Math.abs(vx) * 0.3 + 5,
        vy: vy * tangDamp,
        vz: vz * tangDamp,
      };
    }
    if (r >= rotorR) {
      return { x, y, z, vx, vy, vz };
    }
    const sF = (rotorR + 0.5) / r;
    const px = x * sF;
    const pz = z * sF;
    const ux = x / r;
    const uz = z / r;
    const vr = vx * ux + vz * uz;
    const u = vx - (1 + eCylN) * vr * ux;
    const w = vz - (1 + eCylN) * vr * uz;
    return {
      x: px,
      y,
      z: pz,
      vx: u,
      vy: vy * tangDamp,
      vz: w,
    };
  }

  function update(dt: number, u: DuctFlowUpdateParams) {
    const a = pos;
    const c = col;
    const v = vel;
    const aS = aPointScale;
    const s0 = u.flowScale;
    const cA = u.cArea;
    const fP = u.fPitch;
    const eta = u.etaLoad;
    const tSec = u.t;
    const rotorYAngle = u.rotorYAngle;
    const pitchRad = u.bladePitchRad;
    const spinSign =
      Math.abs(u.shaftOmega) < 1e-7
        ? 0
        : Math.sign(u.shaftOmega);

    let s = s0 * cA * fP * Math.max(0.1, eta);
    s = Math.min(s, MAX_COMBINED_SCALE);

    /** ω≈0(팬 정지) — 고정상이면 유효 흐름 0, 잔가속/난류에 곱 */
    const atRest = Math.abs(s0) < 1e-5;
    const qFlow = atRest
      ? 0
      : Math.min(1, s / (0.45 + 1e-6));
    const restDamp = atRest ? Math.exp(-14 * dt) : 1;

    const vortexA = 1 + 0.1 * Math.sin(tSec * 0.7 + 0.2);
    const vortexB = 1 + 0.06 * Math.sin(tSec * 2.1 + 1.1);
    const turbBase = 10 * (0.2 + 0.5 * fP) * cA;
    const boxHalfY = ductLength * 0.5;

    /** fD phase-4: |ω|·L 기반(무차원 블렌딩) */
    const LrefM = Math.min(ductLength, section);
    const omg = Math.abs(u.shaftOmega);
    const reT = omg * LrefM;
    const reBlend = Math.min(1, reT / 2800);
    const viscBlend = 1 - 0.26 * reBlend;
    const circKUse = circK * (0.86 + 0.14 * reBlend);
    const mixUse = mixVyK * (0.9 + 0.1 * (0.4 + 0.6 * reBlend));
    const pressK0 = 9 * (0.88 + 0.12 * viscBlend);
    const turbMult = 0.9 + 0.1 * reBlend;

    vortPrev.set(vortGrid);
    for (let vi = 0; vi < nCellsT; vi++) vortGrid[vi] *= 0.904;

    densityGrid.fill(0);
    for (let gi = 0; gi < n; gi++) {
      const p = gi * 3;
      const cx0 = toCellX(a[p]);
      const cy0 = toCellY(a[p + 1]);
      const cz0 = toCellZ(a[p + 2]);
      densityGrid[cIdx(cx0, cy0, cz0)] += 1;
    }
    const nCells = DGX * DGY * DGZ;
    const rMean = n / (nCells + 1e-6);
    const gCont = 0.3 + 0.7 * qFlow;
    const PRESS_V_CLIP = 92;
    const ENT_K = 4.2;
    const oneOverDx = DGX / (2 * hX + 1e-9);
    const oneOverDy = DGY / (yMax - yMin + 1e-9);
    const oneOverDz = DGZ / (2 * hZ + 1e-9);

    const rAtG = (cix: number, ciy: number, ciz: number) =>
      densityGrid[
        cIdx(
          Math.max(0, Math.min(DGX - 1, cix)),
          Math.max(0, Math.min(DGY - 1, ciy)),
          Math.max(0, Math.min(DGZ - 1, ciz))
        )
      ];
    const dRhoDxG = (cix: number, ciy: number, ciz: number) => {
      if (DGX < 2) return 0;
      if (cix <= 0) return (rAtG(1, ciy, ciz) - rAtG(0, ciy, ciz)) * oneOverDx;
      if (cix >= DGX - 1)
        return (rAtG(DGX - 1, ciy, ciz) - rAtG(DGX - 2, ciy, ciz)) * oneOverDx;
      return (
        0.5 * (rAtG(cix + 1, ciy, ciz) - rAtG(cix - 1, ciy, ciz)) * oneOverDx
      );
    };
    const dRhoDyG = (cix: number, ciy: number, ciz: number) => {
      if (DGY < 2) return 0;
      if (ciy <= 0) return (rAtG(cix, 1, ciz) - rAtG(cix, 0, ciz)) * oneOverDy;
      if (ciy >= DGY - 1)
        return (rAtG(cix, DGY - 1, ciz) - rAtG(cix, DGY - 2, ciz)) * oneOverDy;
      return (
        0.5 * (rAtG(cix, ciy + 1, ciz) - rAtG(cix, ciy - 1, ciz)) * oneOverDy
      );
    };
    const dRhoDzG = (cix: number, ciy: number, ciz: number) => {
      if (DGZ < 2) return 0;
      if (ciz <= 0) return (rAtG(cix, ciy, 1) - rAtG(cix, ciy, 0)) * oneOverDz;
      if (ciz >= DGZ - 1)
        return (rAtG(cix, ciy, DGZ - 1) - rAtG(cix, ciy, DGZ - 2)) * oneOverDz;
      return (
        0.5 * (rAtG(cix, ciy, ciz + 1) - rAtG(cix, ciy, ciz - 1)) * oneOverDz
      );
    };

    const vAtP = (cix: number, ciy: number, ciz: number) =>
      vortPrev[
        cIdx(
          Math.max(0, Math.min(DGX - 1, cix)),
          Math.max(0, Math.min(DGY - 1, ciy)),
          Math.max(0, Math.min(DGZ - 1, ciz))
        )
      ];
    const dVortDxG = (cix: number, ciy: number, ciz: number) => {
      if (DGX < 2) return 0;
      if (cix <= 0) return (vAtP(1, ciy, ciz) - vAtP(0, ciy, ciz)) * oneOverDx;
      if (cix >= DGX - 1)
        return (vAtP(DGX - 1, ciy, ciz) - vAtP(DGX - 2, ciy, ciz)) * oneOverDx;
      return 0.5 * (vAtP(cix + 1, ciy, ciz) - vAtP(cix - 1, ciy, ciz)) * oneOverDx;
    };
    const dVortDyG = (cix: number, ciy: number, ciz: number) => {
      if (DGY < 2) return 0;
      if (ciy <= 0) return (vAtP(cix, 1, ciz) - vAtP(cix, 0, ciz)) * oneOverDy;
      if (ciy >= DGY - 1)
        return (vAtP(cix, DGY - 1, ciz) - vAtP(cix, DGY - 2, ciz)) * oneOverDy;
      return 0.5 * (vAtP(cix, ciy + 1, ciz) - vAtP(cix, ciy - 1, ciz)) * oneOverDy;
    };
    const dVortDzG = (cix: number, ciy: number, ciz: number) => {
      if (DGZ < 2) return 0;
      if (ciz <= 0) return (vAtP(cix, ciy, 1) - vAtP(cix, ciy, 0)) * oneOverDz;
      if (ciz >= DGZ - 1)
        return (vAtP(cix, ciy, DGZ - 1) - vAtP(cix, ciy, DGZ - 2)) * oneOverDz;
      return 0.5 * (vAtP(cix, ciy, ciz + 1) - vAtP(cix, ciy, ciz - 1)) * oneOverDz;
    };

    let batchMax = 0;

    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      const px0 = a[ix];
      const pz0 = a[ix + 2];
      const nx0 = px0 / (hX + 1e-6);
      const nz0 = pz0 / (hZ + 1e-6);
      const rNorm = Math.hypot(nx0, nz0);

      const y0 = a[ix + 1];
      const inFan = Math.abs(y0 - centerY) < fanZoneHalf;
      const ex = Math.max(0, 1.001 - (px0 / hX) ** 2);
      const ez = Math.max(0, 1.001 - (pz0 / hZ) ** 2);
      const ey = Math.max(0, 1.001 - ((y0 - centerY) / (boxHalfY + 1e-6)) ** 2);
      const wallEnv = ex * ez * ey;

      const rxz = Math.hypot(px0, pz0) + 1e-2;
      const gHub = Math.exp(
        -(rxz * rxz) / (2 * (Math.max(fanZoneHalf, 0.2 * Math.min(hX, hZ)) * 0.8) ** 2)
      );
      const gFan =
        0.78 +
        0.22 * gHub * (0.6 + 0.4 * (inFan ? 1 : 0));

      const capR = p.refHubMM / 3;
      const rRoot = capR;
      const rTip = capR + (p.fanTipRBase - capR) * p.lengthRatio;
      const rxz0 = Math.hypot(px0, pz0);
      const tAnn = (rxz0 - rRoot) / (Math.max(4, rTip - rRoot) + 1e-6);
      const gRadBlade = 0.16 + 0.84 * Math.max(0, Math.min(1, 4 * tAnn * (1 - tAnn)));
      const relA =
        REF_FAN_BLADE_COUNT *
        (Math.atan2(pz0, px0) - rotorYAngle - p.rootMeetSlopeRad);
      const gPhaseBlade =
        0.64 + 0.36 * (0.5 + 0.5 * Math.cos(relA));
      const yBladeW =
        0.36 +
        0.64 * (inFan ? 1 : Math.max(0, 1 - Math.abs(y0 - centerY) / (fanZoneHalf * 1.4)));
      const bladeBoost =
        0.75 + 0.25 * gPhaseBlade * gRadBlade * yBladeW;
      const fCorot =
        0.4 +
        0.6 *
          Math.exp(
            -((rxz0 / (0.4 * Math.min(hX, hZ) + 1e-3)) ** 2)
          );
      const tWake = (rxz0 - 0.35 * capR) / (1.9 * capR + 4);
      const wakeF = 0.38 + 0.62 * Math.max(0, Math.min(1, tWake));
      const fLab = Math.max(0, Math.min(1, 0.1 + 0.9 * (1.15 - fCorot)));

      const W =
        circKUse *
        s *
        wallEnv *
        gFan *
        (0.88 + 0.12 * fP) *
        (0.92 + 0.08 * vortexA * vortexB) *
        bladeBoost *
        fCorot *
        wakeF;
      const vxC = W * pz0;
      const vzC = -W * px0;
      const vyC =
        mixUse *
        s *
        wallEnv *
        cA *
        (Math.sin(px0 * 0.0065) * Math.cos(pz0 * 0.0065) +
          0.45 * Math.sin((y0 - centerY) * 0.014 + rotorYAngle * 0.4)) *
        (0.88 + 0.12 * bladeBoost) *
        (0.78 + 0.22 * fCorot) *
        (0.88 + 0.12 * wakeF);
      const axThrust =
        thrustK *
        s *
        qFlow *
        wallEnv *
        (0.42 + 0.58 * gHub) *
        Math.max(-1, Math.min(1, Math.sin(pitchRad))) *
        spinSign *
        PITCH_AXD_DIR *
        bladeBoost *
        wakeF;

      const cixP = toCellX(px0);
      const ciyP = toCellY(y0);
      const cizP = toCellZ(pz0);
      const r0 = rAtG(cixP, ciyP, cizP);
      const invDen = 1 / (r0 + 0.32 * rMean + 0.15);
      let vPx =
        -pressK0 * dRhoDxG(cixP, ciyP, cizP) * invDen * gCont;
      let vPy =
        -pressK0 * dRhoDyG(cixP, ciyP, cizP) * invDen * gCont;
      let vPz =
        -pressK0 * dRhoDzG(cixP, ciyP, cizP) * invDen * gCont;
      vPx = Math.max(-PRESS_V_CLIP, Math.min(PRESS_V_CLIP, vPx));
      vPy = Math.max(-PRESS_V_CLIP, Math.min(PRESS_V_CLIP, vPy));
      vPz = Math.max(-PRESS_V_CLIP, Math.min(PRESS_V_CLIP, vPz));

      v[ix] = (1 - lerpQ) * v[ix] + lerpQ * (vxC * qFlow + vPx);
      v[ix + 1] = (1 - lerpQ) * v[ix + 1] + lerpQ * (vyC * qFlow + axThrust + vPy);
      v[ix + 2] = (1 - lerpQ) * v[ix + 2] + lerpQ * (vzC * qFlow + vPz);

      v[ix] += 0.0085 * fLab * s * gCont * (hash11(i + 61) - 0.5);
      v[ix + 2] += 0.0085 * fLab * s * gCont * (hash11(i + 63) - 0.5);

      if (!atRest && !inFan) {
        v[ix] += lerpQ * 0.004 * (hash11(i) - 0.4) * qFlow;
        v[ix + 2] += lerpQ * 0.004 * (hash11(i + 1) - 0.4) * qFlow;
      }

      vortGrid[cIdx(cixP, ciyP, cizP)] +=
        0.0024 *
        s *
        qFlow *
        bladeBoost *
        (0.45 + 0.55 * fCorot) *
        (Math.abs(vxC) + 0.55 * Math.abs(vzC) + 0.2 * Math.abs(vyC));

      const wob =
        (hash11(i + 13) - 0.5) *
        turbBase *
        turbMult *
        0.00085 *
        cA *
        s *
        qFlow *
        (1 + 0.4 * rNorm);
      v[ix] += wob * Math.sin(tSec * 3.2 + i * 0.01) * 1.1 * dt;
      v[ix + 2] +=
        (hash11(i + 3) - 0.5) *
        turbBase *
        turbMult *
        0.00085 *
        cA *
        s *
        qFlow *
        1.1 *
        dt;

      v[ix] += (hash11(i + 41) - 0.5) * ENT_K * gCont * dt;
      v[ix + 1] += (hash11(i + 43) - 0.5) * ENT_K * gCont * dt;
      v[ix + 2] += (hash11(i + 47) - 0.5) * ENT_K * gCont * dt;

      const dVdx = dVortDxG(cixP, ciyP, cizP);
      const dVdy = dVortDyG(cixP, ciyP, cizP);
      const dVdz = dVortDzG(cixP, ciyP, cizP);
      const vVk = 0.1 * gCont;
      v[ix] += vVk * (dVdz * 0.7 - dVdy * 0.12);
      v[ix + 1] += vVk * dVdy * 0.45;
      v[ix + 2] += vVk * (-dVdx * 0.7 + dVdy * 0.12);

      let x1 = a[ix] + v[ix] * dt;
      let y1 = a[ix + 1] + v[ix + 1] * dt;
      let z1 = a[ix + 2] + v[ix + 2] * dt;
      let uu = v[ix];
      let vv = v[ix + 1];
      let ww = v[ix + 2];

      const cyl = pushOutOfRotorCyl(x1, y1, z1, uu, vv, ww);
      x1 = cyl.x;
      y1 = cyl.y;
      z1 = cyl.z;
      uu = cyl.vx;
      vv = cyl.vy;
      ww = cyl.vz;

      const w = reflectAabb(x1, y1, z1, uu, vv, ww);
      a[ix] = Math.max(-hX + wallEps, Math.min(hX - wallEps, w.x));
      a[ix + 1] = Math.max(
        yMin + wallEps,
        Math.min(yMax - wallEps, w.y)
      );
      a[ix + 2] = Math.max(-hZ + wallEps, Math.min(hZ - wallEps, w.z));
      v[ix] = w.vx;
      v[ix + 1] = w.vy;
      v[ix + 2] = w.vz;

      {
        const dWPost = Math.min(
          hX - Math.abs(a[ix]),
          hZ - Math.abs(a[ix + 2]),
          a[ix + 1] - yMin,
          yMax - a[ix + 1]
        );
        const wLm = Math.min(1, dWPost / WALL_LAYER_D);
        const wDp = 0.2 + 0.8 * wLm * wLm;
        v[ix] *= wDp;
        v[ix + 1] *= wDp;
        v[ix + 2] *= wDp;
      }

      if (atRest) {
        v[ix] *= restDamp;
        v[ix + 1] *= restDamp;
        v[ix + 2] *= restDamp;
      }

      const sp = Math.hypot(v[ix], v[ix + 1], v[ix + 2]);
      if (sp > batchMax) batchMax = sp;
    }

    const hxs = (2 * hX) / DGX;
    const hys = (yMax - yMin) / DGY;
    const hzs = (2 * hZ) / DGZ;
    const meanU = (buf: Float32Array, id: number) =>
      cellC[id] > 0.25 ? buf[id] / cellC[id] : 0;

    cellC.fill(0);
    cellUx.fill(0);
    cellUy.fill(0);
    cellUz.fill(0);
    for (let pi = 0; pi < n; pi++) {
      const p3 = pi * 3;
      const cid = cIdx(
        toCellX(a[p3]),
        toCellY(a[p3 + 1]),
        toCellZ(a[p3 + 2])
      );
      cellC[cid] += 1;
      cellUx[cid] += v[p3];
      cellUy[cid] += v[p3 + 1];
      cellUz[cid] += v[p3 + 2];
    }

    divCell.fill(0);
    pJac.fill(0);
    for (let iz = 1; iz < DGZ - 1; iz++) {
      for (let iy = 1; iy < DGY - 1; iy++) {
        for (let ix = 1; ix < DGX - 1; ix++) {
          const id = cIdx(ix, iy, iz);
          if (cellC[id] < 0.3) continue;
          const dux =
            (meanU(cellUx, cIdx(ix + 1, iy, iz)) -
              meanU(cellUx, cIdx(ix - 1, iy, iz))) /
            (2 * hxs);
          const duy =
            (meanU(cellUy, cIdx(ix, iy + 1, iz)) -
              meanU(cellUy, cIdx(ix, iy - 1, iz))) /
            (2 * hys);
          const duz =
            (meanU(cellUz, cIdx(ix, iy, iz + 1)) -
              meanU(cellUz, cIdx(ix, iy, iz - 1))) /
            (2 * hzs);
          const dDiv = dux + duy + duz;
          divCell[id] = dDiv;
          pJac[id] = -dDiv * 62;
        }
      }
    }

    const pAtJ = (cix: number, ciy: number, ciz: number) =>
      pJac[
        cIdx(
          Math.max(0, Math.min(DGX - 1, cix)),
          Math.max(0, Math.min(DGY - 1, ciy)),
          Math.max(0, Math.min(DGZ - 1, ciz))
        )
      ];
    const dPJdxG = (cix: number, ciy: number, ciz: number) => {
      if (DGX < 2) return 0;
      if (cix <= 0) return (pAtJ(1, ciy, ciz) - pAtJ(0, ciy, ciz)) * oneOverDx;
      if (cix >= DGX - 1)
        return (pAtJ(DGX - 1, ciy, ciz) - pAtJ(DGX - 2, ciy, ciz)) * oneOverDx;
      return 0.5 * (pAtJ(cix + 1, ciy, ciz) - pAtJ(cix - 1, ciy, ciz)) * oneOverDx;
    };
    const dPJdyG = (cix: number, ciy: number, ciz: number) => {
      if (DGY < 2) return 0;
      if (ciy <= 0) return (pAtJ(cix, 1, ciz) - pAtJ(cix, 0, ciz)) * oneOverDy;
      if (ciy >= DGY - 1)
        return (pAtJ(cix, DGY - 1, ciz) - pAtJ(cix, DGY - 2, ciz)) * oneOverDy;
      return 0.5 * (pAtJ(cix, ciy + 1, ciz) - pAtJ(cix, ciy - 1, ciz)) * oneOverDy;
    };
    const dPJdzG = (cix: number, ciy: number, ciz: number) => {
      if (DGZ < 2) return 0;
      if (ciz <= 0) return (pAtJ(cix, ciy, 1) - pAtJ(cix, ciy, 0)) * oneOverDz;
      if (ciz >= DGZ - 1)
        return (pAtJ(cix, ciy, DGZ - 1) - pAtJ(cix, ciy, DGZ - 2)) * oneOverDz;
      return 0.5 * (pAtJ(cix, ciy, ciz + 1) - pAtJ(cix, ciy, ciz - 1)) * oneOverDz;
    };

    const incK = 0.1 * (atRest ? 0.4 : 1) * (0.35 + 0.65 * gCont);
    for (let pi = 0; pi < n; pi++) {
      const p3 = pi * 3;
      const cx0 = toCellX(a[p3]);
      const cy0 = toCellY(a[p3 + 1]);
      const cz0 = toCellZ(a[p3 + 2]);
      v[p3] -= incK * dPJdxG(cx0, cy0, cz0);
      v[p3 + 1] -= incK * dPJdyG(cx0, cy0, cz0);
      v[p3 + 2] -= incK * dPJdzG(cx0, cy0, cz0);
    }

    for (let pi = 0; pi < n; pi++) {
      const p3 = pi * 3;
      const x0 = a[p3];
      const y0p = a[p3 + 1];
      const z0 = a[p3 + 2];
      const dxw = hX - Math.abs(x0);
      const dzw = hZ - Math.abs(z0);
      const dyA = y0p - yMin;
      const dyB = yMax - y0p;
      const m = Math.min(dxw, dzw, dyA, dyB);
      if (m >= 12) continue;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      const e = 1e-3;
      if (Math.abs(m - dxw) < e) nx = x0 > 0 ? 1 : -1;
      else if (Math.abs(m - dzw) < e) nz = z0 > 0 ? 1 : -1;
      else if (Math.abs(m - dyA) < e) ny = -1;
      else if (Math.abs(m - dyB) < e) ny = 1;
      const ln = Math.hypot(nx, ny, nz) + 1e-6;
      nx /= ln;
      ny /= ln;
      nz /= ln;
      const vn = v[p3] * nx + v[p3 + 1] * ny + v[p3 + 2] * nz;
      const sc = 0.32 * (1 - m / 12) * (atRest ? 0.5 : 1) * (0.4 + 0.6 * gCont);
      v[p3] -= sc * vn * nx;
      v[p3 + 1] -= sc * vn * ny;
      v[p3 + 2] -= sc * vn * nz;
    }

    if (atRest) {
      runningMaxSpeed = runningMaxSpeed * 0.88 + Math.min(batchMax, 2) * 0.12;
      runningMaxSpeed = Math.max(4, Math.min(120, runningMaxSpeed));
    } else {
      runningMaxSpeed = runningMaxSpeed * 0.97 + batchMax * 0.03;
      runningMaxSpeed = Math.max(130, Math.min(1100, runningMaxSpeed));
    }

    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      const sp = Math.hypot(v[ix], v[ix + 1], v[ix + 2]);
      const tN = sp / (runningMaxSpeed + 1e-6);
      aS[i] = 0.32 + 0.68 * Math.min(1, tN);

      const dWall = Math.min(
        hX - Math.abs(a[ix]),
        hZ - Math.abs(a[ix + 2]),
        a[ix + 1] - yMin,
        yMax - a[ix + 1]
      );
      const edge = dWall < 5 ? 0.9 + 0.02 * dWall : 1;
      if (u.speedColor) {
        speedToRgb(Math.min(1, tN), rgbBuf);
        c[ix] = rgbBuf[0] * edge;
        c[ix + 1] = rgbBuf[1] * edge;
        c[ix + 2] = rgbBuf[2] * edge;
      } else {
        const tcol = (a[ix + 1] - yMin) / (yMax - yMin + 1e-6);
        c[ix] = (0.2 + 0.35 * tcol) * edge;
        c[ix + 1] = (0.5 + 0.38 * tcol) * edge;
        c[ix + 2] = (0.65 + 0.3 * tcol) * edge;
      }
    }

    geom.attributes.position!.needsUpdate = true;
    geom.attributes.color!.needsUpdate = true;
    geom.attributes.aPointScale!.needsUpdate = true;
  }

  function dispose() {
    group.remove(duct, edges, points);
    box.dispose();
    mat.dispose();
    (edges.material as THREE.LineBasicMaterial).dispose();
    (edges.geometry as THREE.EdgesGeometry).dispose();
    geom.dispose();
    pointsMat.dispose();
    shaderMat.dispose();
  }

  parent.add(group);
  return { group, dispose, setDuctOpacity, setFlowVisualMode, getSoftSprite, update };
}
