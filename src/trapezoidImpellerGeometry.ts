import * as THREE from "three";

const MM = 1; // motor.ts 와 동일: 1 unit = 1 mm

/**
 * 배기·축 사다리꼴(5엽, 뿌리 넓·말단 좁) — **1 unit = 1 mm**
 */
export function makeExhaustTrapezoidImpellerBufferGeometry(): THREE.BufferGeometry {
  const bladeCount = 5;
  const hubR = 70 * MM;
  const tipR = 200 * MM;
  const wRoot = 130 * MM;
  const wTip = 60 * MM;
  const gapRad = 0.18;
  const N_SEG = 16;
  const halfW = (t: number) => (wRoot * (1 - t) + wTip * t) / 2;
  return buildBladeShapeGeometry({
    bladeCount,
    hubR,
    tipR,
    halfW,
    gapRad,
    N_SEG,
  });
}

export type ScoopOptions = {
  hubR: number;
  tipR: number;
  /** 말단에서 최대 휨 깊이 (mm) */
  maxDepth: number;
};

/**
 * 2D 팬 원판을 얇게 굽힌 것처럼: 반경(허브→팁)이 클수록 로컬 −Z(팬 면의 법선 “아래” 쪽)으로 변위.
 * ShapeGeometry는 XY, Z=0; 메시 `rotation.x = -π/2` 전에 적용.
 */
export function applyGentleScoopToBladeDisc(
  geometry: THREE.BufferGeometry,
  opt: ScoopOptions
): void {
  const pos = geometry.attributes.position;
  if (!pos) return;
  const { hubR, tipR, maxDepth } = opt;
  const d = (tipR - hubR) * 0.2;
  const r0 = Math.max(0, hubR - d);
  const n = pos.count;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.hypot(x, y);
    let t = (r - r0) / (tipR - r0 + 1e-6);
    t = Math.max(0, Math.min(1, t));
    const z = -maxDepth * t * t;
    pos.setZ(i, z);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
}

type BladeBuildOpts = {
  bladeCount: number;
  /**
   * 엽 1칸 `theta`·`halfTheta` 를 계산할 총 엽 수(단일 엽 메쉬일 때 6).
   * 생략 시 `bladeCount` 와 동일.
   */
  sectorCount?: number;
  hubR: number;
  tipR: number;
  halfW: (t: number) => number;
  gapRad: number;
  N_SEG: number;
  /** mm, >0이면 `ExtrudeGeometry`(눌러낸 두께) — 중심이 XY 평면 */
  extrudeDepth?: number;
};

function buildBladeShapeGeometry(o: BladeBuildOpts): THREE.BufferGeometry {
  const { bladeCount, hubR, tipR, halfW, gapRad, N_SEG, extrudeDepth } = o;
  const sectorCount = o.sectorCount ?? bladeCount;
  const thetaBlade = (2 * Math.PI) / sectorCount - gapRad;
  const halfTheta = thetaBlade / 2;
  const shapes: THREE.Shape[] = [];
  for (let b = 0; b < bladeCount; b++) {
    const a_i = (b / sectorCount) * Math.PI * 2;
    const cosA = Math.cos(a_i);
    const sinA = Math.sin(a_i);
    const shape = new THREE.Shape();
    const uvToXY = (u: number, v: number): [number, number] => [
      u * cosA - v * sinA,
      u * sinA + v * cosA,
    ];
    const pts: Array<[number, number]> = [];
    const N_HUB_ARC = 6;
    for (let i = 0; i <= N_HUB_ARC; i++) {
      const aa = a_i - halfTheta + ((2 * halfTheta) / N_HUB_ARC) * i;
      pts.push([hubR * Math.cos(aa), hubR * Math.sin(aa)]);
    }
    for (let i = 1; i <= N_SEG; i++) {
      const u = hubR + ((tipR - hubR) * i) / N_SEG;
      const t = (u - hubR) / (tipR - hubR);
      pts.push(uvToXY(u, +halfW(t)));
    }
    for (let i = N_SEG; i >= 1; i--) {
      const u = hubR + ((tipR - hubR) * i) / N_SEG;
      const t = (u - hubR) / (tipR - hubR);
      pts.push(uvToXY(u, -halfW(t)));
    }
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let j = 1; j < pts.length; j++) shape.lineTo(pts[j][0], pts[j][1]);
    shape.closePath();
    shapes.push(shape);
  }
  if (extrudeDepth != null && extrudeDepth > 1e-6) {
    const d = extrudeDepth * MM;
    const g = new THREE.ExtrudeGeometry(shapes, {
      depth: d,
      bevelEnabled: false,
      steps: 1,
      curveSegments: 12,
    });
    g.translate(0, 0, -d * 0.5);
    g.computeVertexNormals();
    return g;
  }
  return new THREE.ShapeGeometry(shapes);
}

export type ReferenceFanOptions = {
  /** 블레이드 뿌리(허브) 호의 반지름 (mm) — 캡 외경과 일치 */
  hubR?: number;
  /** 말단 반지름 (mm) */
  tipR?: number;
  /**
   * 뿌리·말단 폭(현재 60/130mm 기준) 스케일. 말단 반지름이 작을수록
   * 인접 엽과 겹침이 생기기 쉬우므로 1 미만 권장.
   */
  chordWidthScale?: number;
  /**
   * 엽 1칸이 차지하는 각에서 빼는 값(rad). 클수록 엽 **호** 각·폭(대칭)이 줄어
   * 엽 사이 빈 곳이 늘어남(겹침 완화).
   */
  gapRad?: number;
  /**
   * 팬 날 **물리 두께** (mm, 익스트루드). 생략 시 0(면). 기존 0.4mm 가정에 대한 3배 = 1.2
   */
  bladeThicknessMm?: number;
};

/**
 * 참고 이미지(냉각 6엽·뿌리 좁·말단 넓) — 1 unit = 1 mm
 * - 기본: hubR=70, tipR=200; 캡을 줄이면 `hubR` 를 캡 외경과 같게 맞출 것.
 */
export function makeReferenceFanImpellerBufferGeometry(
  options?: ReferenceFanOptions
): THREE.BufferGeometry {
  const bladeCount = 6;
  const hubR = (options?.hubR ?? 70) * MM;
  const tipR = (options?.tipR ?? 200) * MM;
  const cScale = options?.chordWidthScale ?? 1;
  const wNarrow = 60 * MM * cScale;
  const wWide = 130 * MM * cScale;
  const gapRad = options?.gapRad ?? 0.12;
  const N_SEG = 16;
  const halfW = (t: number) => (wNarrow * (1 - t) + wWide * t) / 2;
  const thickness = options?.bladeThicknessMm;
  return buildBladeShapeGeometry({
    bladeCount,
    sectorCount: 6,
    hubR,
    tipR,
    halfW,
    gapRad,
    N_SEG,
    extrudeDepth: thickness,
  });
}

/**
 * 6엽과 동일 한 칸·폭(호 각) — **엽 1장**만(인스턴스 6회·각도만 다름)
 */
export function makeReferenceFanSingleBladeBufferGeometry(
  options?: ReferenceFanOptions
): THREE.BufferGeometry {
  const hubR = (options?.hubR ?? 70) * MM;
  const tipR = (options?.tipR ?? 200) * MM;
  const cScale = options?.chordWidthScale ?? 1;
  const wNarrow = 60 * MM * cScale;
  const wWide = 130 * MM * cScale;
  const gapRad = options?.gapRad ?? 0.12;
  const N_SEG = 16;
  const halfW = (t: number) => (wNarrow * (1 - t) + wWide * t) / 2;
  const thickness = options?.bladeThicknessMm;
  return buildBladeShapeGeometry({
    bladeCount: 1,
    sectorCount: 6,
    hubR,
    tipR,
    halfW,
    gapRad,
    N_SEG,
    extrudeDepth: thickness,
  });
}

/**
 * @deprecated `makeReferenceFanImpellerBufferGeometry` 사용(캡처·참고 기준 6엽)
 */
export function makeTrapezoidImpellerBufferGeometry(): THREE.BufferGeometry {
  return makeReferenceFanImpellerBufferGeometry();
}
