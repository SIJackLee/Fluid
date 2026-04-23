import * as THREE from "three";
import { makeReferenceFanSingleBladeBufferGeometry } from "./trapezoidImpellerGeometry";

/**
 * 1 world unit = 1 mm. motor 내부는 로컬 +Y(출력)가 샤프트 방향; 루트에 rotation.x = -PI/2
 * 를 적용해 Three.js 월드 +Z(도면 측면도 축)과 맞춤.
 */
export interface MotorDimensions {
  housing: {
    bodyRadius: number;
    bodyLength: number;
    finCount: number;
    finHeight: number;
    finThickness: number;
    /** 전원·후면막(후방) — 생략 시 본체와 동일(후면보 PCD/피치/유로) */
    rearFinCount?: number;
    rearFinHeight?: number;
    rearFinThickness?: number;
    capDepth: number;
    frontLip1Depth: number;
    frontLip2Depth: number;
    rearHousingLength: number;
    /** 전면도: 3×Φ7.7 홀, P.C.D. (지름) */
    frontMountPcd: number;
    frontMountHoleRadius: number;
    /** 첫 보스 러그 중심 각(도) — +Z 기준, 도면 45° */
    frontFirstBossAngleDeg: number;
    /** 전면보 6× 나사(십자) 머리 근사, 배치 P.C.D. 반경(관성) */
    frontScrewCircleRadius: number;
    /** 부 1 경사(전이) 축장(mm) 9↔8 */
    frontSlope1Depth: number;
    /** 부 9 쇼트 실린더 축장(mm) */
    frontPart9Depth: number;
    /** 후면보: 3-120° 러그 홀 중심 반경 R64.88(근사) */
    rearLugHoleRadius: number;
    /** 후면보: 4-90°·P.C.D. (지름) φ129.86 */
    rear4BoltPcd: number;
    rear4HoleRadius: number;
    /** 후면보: 러그 돌기 방사 두께(근사) — 러그 메쉬 비사용 시 참고 */
    rearLugProtrude: number;
  };
  stator: {
    outerRadius: number;
    innerRadius: number;
    height: number;
  };
  rotor: {
    radius: number;
    height: number;
  };
  /** 측면도(단면보) 근사: 선단∅12, 16.5 / ∅14+33, M12, C1, R1, 키 평면면, 선끔 구멍 */
  shaft: {
    /** M12(∅12) 본부 반지름 */
    mainSectionRadius: number;
    mainSectionLength: number;
    /** ∅12 선단(−0.03) 반지름, 축장 16.5 */
    endSectionRadius: number;
    endSectionLength: number;
    /** ∅14(−0.03) 중간 반지름, 축장 33 */
    shoulderSectionRadius: number;
    shoulderSectionLength: number;
    /** 선끔 C1 근사(원뿔 높이) */
    tipChamferC1: number;
    /** 직경 전이 R1(토러스 튜브 반경 근사) */
    filletR1: number;
    /** 키(평면) 깊이·축장 */
    keyFlatDepth: number;
    keyFlatLength: number;
    /** 선끔 중심 홀(탭) 반경 근사 */
    centerEndHoleRadius: number;
  };
  statorY: number;
  rotorY: number;
}

/**
 * DDI-14808SIEA(근사): 측면도 총장·구간(샤프트:코일:후면) 비율을 맞춤. 외곽 330.66mm급.
 */
export const defaultMotorDimensions: MotorDimensions = {
  housing: {
    bodyRadius: 70,
    /** 냉각·권선부(2): 핀 본체만, 후면보다 약간 길게 */
    bodyLength: 116,
    finCount: 24,
    finHeight: 6.41,
    finThickness: 2.2,
    /** 뒤 막캡 두께 */
    capDepth: 4.2,
    frontLip1Depth: 3.3,
    frontLip2Depth: 4.5,
    /** 전원/단자부(3): 108.22근사, 본체보(116)보다 짧게 */
    rearHousingLength: 100,
    frontMountPcd: 132,
    frontMountHoleRadius: 3.85,
    frontFirstBossAngleDeg: 45,
    frontScrewCircleRadius: 50,
    frontSlope1Depth: 2.4,
    frontPart9Depth: 2.6,
    rearLugHoleRadius: 64.88,
    rear4BoltPcd: 129.86,
    rear4HoleRadius: 2.8,
    rearLugProtrude: 9,
  },
  stator: { outerRadius: 58, innerRadius: 44, height: 94 },
  rotor: { radius: 41, height: 52 },
  /** 샤프트(1): M12+∅14+∅12(단면보) — (1)이 짧지 않게 */
  shaft: {
    mainSectionRadius: 6,
    mainSectionLength: 40,
    endSectionRadius: 6,
    endSectionLength: 16.5,
    shoulderSectionRadius: 7,
    shoulderSectionLength: 32,
    tipChamferC1: 0.45,
    filletR1: 1,
    keyFlatDepth: 1.1,
    keyFlatLength: 22,
    centerEndHoleRadius: 0.5,
  },
  statorY: 0,
  rotorY: 0,
};

function shellCylinder(
  outerR: number,
  innerR: number,
  height: number,
  mat: THREE.MeshStandardMaterial
): THREE.Group {
  const g = new THREE.Group();
  if (innerR >= outerR) return g;
  const side = new THREE.Mesh(
    new THREE.CylinderGeometry(outerR, outerR, height, 64, 1, true),
    mat
  );
  const inner = new THREE.Mesh(
    new THREE.CylinderGeometry(innerR, innerR, height, 64, 1, true),
    mat
  );
  inner.scale.set(-1, 1, 1);
  g.add(side, inner);
  return g;
}

const vTmp = new THREE.Vector3();
const zR = new THREE.Vector3(0, 0, 1);

/** 샤프트를 감싸는 링(중공) 원통 캡 — +Y(샤프트) 축에서 원통 **중심**이 y=0(엽과 동일 `bladeY`이면 엽이 캡의 축상 중앙) */
function createFanSleeveCapBufferGeometry(
  outerR: number,
  innerR: number,
  depth: number
): THREE.BufferGeometry {
  if (innerR >= outerR - 1e-2) {
    return new THREE.BufferGeometry();
  }
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  const h = new THREE.Path();
  h.absarc(0, 0, innerR, 0, Math.PI * 2, true);
  shape.holes.push(h);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 32,
  });
  g.rotateX(Math.PI / 2);
  g.computeVertexNormals();
  g.computeBoundingBox();
  const bb = g.boundingBox;
  if (bb) {
    const yMid = (bb.min.y + bb.max.y) * 0.5;
    g.translate(0, -yMid, 0);
  }
  return g;
}

/** 팬 임펠러 엽 수(REF_FAN / HUD 엽별 슬라이더 개수) */
export const REF_FAN_BLADE_COUNT = 6;

/** 캡/6엽 블레이드 조절(빌드·UI 공통) */
export type FanParams = {
  /** 캡 외경 = refHubMM/3 (mm) */
  refHubMM: number;
  /** 말단 기준(반경) — span은 이 값과 capOuterR 차에 lengthRatio */
  fanTipRBase: number;
  /** (fanTipRBase - capOuterR)에 곱해 말단 반지름 */
  lengthRatio: number;
  /** 캡 샤프트 방향 길이 (mm) */
  capLength: number;
  /** 익스트루드 두께 (mm) */
  bladeThicknessMm: number;
  /** 뿌리·말단 폭 스케일(60/130) */
  chordWidthScale: number;
  /** 엽 사이·호 각(겹침) */
  gapRad: number;
  /**
   * 회전면(로터 원판)과 **현선**이 이루는 설치각 — 뿌리 `rootPivot` 기준
   * **방사(스팬) 축** `+X` 주변 회전 (rad). `0`이면 캡 전역 트위스트·엽 60°만 적용.
   */
  bladePitchRad: number;
  /**
   * **전역** 캡(원통) 축 **트위스트** (rad) — `bladesRoot.rotation.y` 한 번.
   * 엽간 60° 상대는 유지하고, 임펠러 전체를 샤프트 +Y 를 축으로 비틀기.
   */
  rootMeetSlopeRad: number;
  /** 팬면 Y 오프셋(로컬) */
  bladeY: number;
  /** 날 */
  bladeColor: number;
  /** 캡 */
  capColor: number;
};

export const defaultFanParams: FanParams = {
  refHubMM: 70,
  fanTipRBase: 200,
  lengthRatio: 2 / 5,
  capLength: 32,
  bladeThicknessMm: 1.2,
  chordWidthScale: 0.5,
  gapRad: 0.26,
  bladePitchRad: 0,
  rootMeetSlopeRad: 0,
  bladeY: 0.2,
  bladeColor: 0xd45a2a,
  capColor: 0x0a0a0a,
};

function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry?.dispose();
      const m = o.material;
      if (Array.isArray(m)) m.forEach((x) => x.dispose());
      else m?.dispose();
    }
  });
}

/**
 * `FAN_ASSY` — 샤프트 말단(y=yFan)에 부착. `replaceFanOnRotor`로 교체·파라 실험.
 */
export function buildFanAssembly(
  dim: MotorDimensions,
  p: FanParams = defaultFanParams
): THREE.Group {
  const s = dim.shaft;
  const yRotorFront = dim.rotor.height * 0.5;
  const y0 = yRotorFront;
  const L1 = s.mainSectionLength;
  const L2 = s.shoulderSectionLength;
  const L3 = s.endSectionLength;
  const yFan = y0 + L1 + L2 + L3;
  const capOuterR = p.refHubMM / 3;
  const fanTipR = capOuterR + (p.fanTipRBase - capOuterR) * p.lengthRatio;
  const capInnerR = Math.min(capOuterR - 1, s.endSectionRadius + 0.5);
  const matFanBlade = new THREE.MeshStandardMaterial({
    color: p.bladeColor,
    metalness: 0.12,
    roughness: 0.82,
    side: THREE.DoubleSide,
  });
  const matFanCap = new THREE.MeshStandardMaterial({
    color: p.capColor,
    metalness: 0.04,
    roughness: 0.92,
  });
  const oneBladeGeom = makeReferenceFanSingleBladeBufferGeometry({
    hubR: capOuterR,
    tipR: fanTipR,
    chordWidthScale: p.chordWidthScale,
    gapRad: p.gapRad,
    bladeThicknessMm: p.bladeThicknessMm,
  });
  const impeller = new THREE.Group();
  impeller.name = "FAN_ASSY";
  impeller.position.set(0, yFan, 0);
  const capGeom = createFanSleeveCapBufferGeometry(
    capOuterR,
    capInnerR,
    p.capLength
  );
  const fanCap = new THREE.Mesh(capGeom, matFanCap);
  fanCap.name = "FAN_SLEEVE_CAP";
  fanCap.position.set(0, p.bladeY, 0);
  const bladesRoot = new THREE.Group();
  bladesRoot.name = "REF_FAN_BLADES";
  for (let i = 0; i < REF_FAN_BLADE_COUNT; i++) {
    const phi = (i / REF_FAN_BLADE_COUNT) * Math.PI * 2;
    const b = new THREE.Mesh(oneBladeGeom, matFanBlade);
    b.name = `REF_FAN_BLADE_${i}`;
    b.rotation.x = -Math.PI / 2;
    /**
     * 뿌리(캡·엽이 맞닿는 호) **중심**을 회전의 원점에 두기:
     * 기본 메시 원점(0,0,0)은 샤프트(허브 중심)이므로, `rotateOnWorldAxis`만
     * 메시에 주면 **축 주변**이 아니라 허브 주위로 틀어짐(전체 축 꺾임).
     * sector 로컬 +X 가 해당 엽의 뿌리 **방사** → 그 위에 pivot 을 올리고
     * 메시는 (−R,0,0) 로 내려 뿌리 점이 pivot 원점이 되게 함.
     */
    const rootPivot = new THREE.Group();
    rootPivot.name = `REF_FAN_ROOT_PIVOT_${i}`;
    rootPivot.position.set(capOuterR, 0, 0);
    b.position.set(-capOuterR, 0, 0);
    rootPivot.add(b);
    rootPivot.rotation.x = p.bladePitchRad;
    const sector = new THREE.Group();
    sector.rotation.y = phi;
    sector.add(rootPivot);
    bladesRoot.add(sector);
  }
  bladesRoot.rotation.y = p.rootMeetSlopeRad;
  bladesRoot.position.set(0, p.bladeY, 0);
  impeller.add(fanCap, bladesRoot);
  return impeller;
}

/**
 * `rotorGroup` 안의 `FAN_ASSY` 를 제거·dispose 후 새로 붙임.
 */
export function replaceFanOnRotor(
  rotorGroup: THREE.Group,
  dim: MotorDimensions,
  p: FanParams
): void {
  const old = rotorGroup.getObjectByName("FAN_ASSY");
  if (old) {
    disposeObject3D(old);
    rotorGroup.remove(old);
  }
  rotorGroup.add(buildFanAssembly(dim, p));
}

/**
 * DDI-14808SIEA: 핀+원통+전후+로터/샤프트(다단) + 전면 8,9,11·M6·플랜지·베어링 근사
 */
export function buildMotor(
  dim: MotorDimensions = defaultMotorDimensions
): {
  root: THREE.Group;
  rotorGroup: THREE.Group;
  housingGroup: THREE.Group;
  /** 샤프트 전단 6엽 + 검은 허브(`FAN_ASSY`), 로컬 +Y=샤프트(도면 +Z) */
  impeller: THREE.Group;
} {
  const root = new THREE.Group();
  root.name = "MOTOR_ASSY";

  const axisAlign = new THREE.Group();
  axisAlign.name = "AxisY_isWorldZ";
  axisAlign.rotation.x = -Math.PI / 2;
  root.add(axisAlign);

  const { housing, stator, rotor, shaft: s, statorY, rotorY } = dim;
  const finH0 = housing.finHeight;
  const finHRear = housing.rearFinHeight ?? finH0;
  const tFinBody = housing.finThickness;
  const tFinRear = housing.rearFinThickness ?? tFinBody;
  const nFinsRear = housing.rearFinCount ?? housing.finCount;
  /** 뒤쪽 핀 더 높을 때 랩 실린더 반경 */
  const outerR = housing.bodyRadius + Math.max(finH0, finHRear);

  const matHousing = new THREE.MeshStandardMaterial({
    color: 0xe3e1d1,
    metalness: 0.12,
    roughness: 0.86,
  });
  const matHousing8 = new THREE.MeshStandardMaterial({
    color: 0x3a3a3a,
    metalness: 0.3,
    roughness: 0.6,
  });
  const matHousing9 = new THREE.MeshStandardMaterial({
    color: 0x5a5a5a,
    metalness: 0.4,
    roughness: 0.5,
  });
  const matEndBlack = new THREE.MeshStandardMaterial({
    color: 0x0a0a0a,
    metalness: 0.05,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });
  const matSeal11 = new THREE.MeshStandardMaterial({
    color: 0x1c2520,
    metalness: 0.1,
    roughness: 0.92,
  });
  const steelDark = new THREE.MeshStandardMaterial({
    color: 0x3d3f42,
    metalness: 0.5,
    roughness: 0.48,
    side: THREE.DoubleSide,
  });
  const copperWinding = new THREE.MeshStandardMaterial({
    color: 0xb87333,
    metalness: 0.35,
    roughness: 0.55,
  });
  const matShaft = new THREE.MeshStandardMaterial({
    color: 0xc8ccd0,
    metalness: 0.8,
    roughness: 0.22,
  });
  const matShaftTip = new THREE.MeshStandardMaterial({
    color: 0xaeb2b6,
    metalness: 0.55,
    roughness: 0.4,
  });
  const matHoleM6 = new THREE.MeshStandardMaterial({
    color: 0x0f0f0f,
    metalness: 0.2,
    roughness: 0.85,
  });
  const matBearing = new THREE.MeshStandardMaterial({
    color: 0x2a2a2a,
    metalness: 0.5,
    roughness: 0.4,
  });
  const rotorCore = new THREE.MeshStandardMaterial({
    color: 0x4a4c50,
    metalness: 0.4,
    roughness: 0.45,
  });
  const matEndHole = new THREE.MeshStandardMaterial({
    color: 0x0a0a0a,
    metalness: 0.1,
    roughness: 0.95,
  });

  const housingGroup = new THREE.Group();
  housingGroup.name = "HOUSING";

  /** 냉각핀 + 핀·핀 사이 유로(동일 count·두께 = 균일 피치) */
  const addRadialFins = (
    count: number,
    t: number,
    fH: number,
    lenY: number,
    yC: number,
    name: string
  ) => {
    const rad = housing.bodyRadius + fH * 0.5;
    for (let i = 0; i < count; i++) {
      const theta = (i / count) * Math.PI * 2;
      const fin = new THREE.Mesh(
        new THREE.BoxGeometry(t, lenY, fH),
        matHousing
      );
      vTmp.set(Math.cos(theta), 0, Math.sin(theta));
      fin.position.set(vTmp.x * rad, yC, vTmp.z * rad);
      fin.quaternion.setFromUnitVectors(zR, vTmp);
      fin.name = name;
      fin.renderOrder = 1;
      housingGroup.add(fin);
    }
  };

  const bodyCore = new THREE.Mesh(
    new THREE.CylinderGeometry(
      housing.bodyRadius,
      housing.bodyRadius,
      housing.bodyLength,
      64
    ),
    matHousing
  );
  housingGroup.add(bodyCore);

  const yBack = -housing.bodyLength * 0.5;
  const yFront = housing.bodyLength * 0.5;
  const rearH = housing.rearHousingLength;

  addRadialFins(
    housing.finCount,
    tFinBody,
    finH0,
    housing.bodyLength,
    0,
    "FIN_COIL_HOUSING"
  );

  /** 랩: 본체만(bodyRadius). 끝면은 핀끝(outerR) — 외곽 full 실린더는 핀을 가려서 사용 안 함 */
  const rearModule = new THREE.Mesh(
    new THREE.CylinderGeometry(
      housing.bodyRadius,
      housing.bodyRadius,
      rearH,
      64
    ),
    matHousing
  );
  rearModule.name = "REAR_108p22";
  rearModule.position.y = yBack - rearH * 0.5;
  housingGroup.add(rearModule);

  const rearEnd = new THREE.Mesh(
    new THREE.CylinderGeometry(
      housing.bodyRadius,
      housing.bodyRadius,
      housing.capDepth,
      64
    ),
    matHousing
  );
  rearEnd.name = "REAR_END_CAP";
  rearEnd.position.y = yBack - rearH - housing.capDepth * 0.5;
  housingGroup.add(rearEnd);

  const yRearFace = yBack - rearH - housing.capDepth;
  const yRearEndCapC = yBack - rearH - housing.capDepth * 0.5;

  /* 전원부 몸체(후방 직사각): 본체와 동일 패턴·피치(사양서로 rearFin* 오버라이드) */
  addRadialFins(
    nFinsRear,
    tFinRear,
    finHRear,
    rearH,
    yBack - rearH * 0.5,
    "FIN_POWER_HOUSING"
  );
  addRadialFins(
    nFinsRear,
    tFinRear,
    finHRear,
    housing.capDepth * 0.98,
    yRearEndCapC,
    "FIN_POWER_ENDCAP"
  );
  const r3r = housing.rearLugHoleRadius;
  const a3 = Math.PI * 0.5;
  for (let k = 0; k < 3; k++) {
    const a = a3 + (k * 2 * Math.PI) / 3;
    const hx = Math.cos(a) * r3r;
    const hz = Math.sin(a) * r3r;
    const hR3 = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2, 3.2, 5.5, 20),
      matEndHole
    );
    hR3.name = "REAR_3x_LUG_TAP";
    hR3.position.set(hx, yRearFace + 2.5, hz);
    housingGroup.add(hR3);
  }
  const p4 = housing.rear4BoltPcd * 0.5;
  for (let i2 = 0; i2 < 4; i2++) {
    const a2 = (i2 * Math.PI) / 2 + Math.PI * 0.25;
    const h4 = new THREE.Mesh(
      new THREE.CylinderGeometry(
        housing.rear4HoleRadius,
        housing.rear4HoleRadius,
        3.2,
        16
      ),
      matEndHole
    );
    h4.name = "REAR_4x_90DEG_PCD";
    h4.position.set(
      Math.cos(a2) * p4,
      yRearFace + 1.6,
      Math.sin(a2) * p4
    );
    housingGroup.add(h4);
  }
  for (const sgn of [-1, 1] as const) {
    const cbl = new THREE.Mesh(
      new THREE.CylinderGeometry(4.2, 4.8, 9, 14),
      matHousing8
    );
    cbl.name = "REAR_CABLE_STUB";
    cbl.position.set(
      sgn * 10,
      yRearFace + 2,
      -outerR - 3
    );
    cbl.rotation.set(0.2 * sgn, 0, 0.12 * sgn);
    housingGroup.add(cbl);
  }

  const ringIn = Math.max(s.mainSectionRadius * 1.4, 9);

  const sealI = s.mainSectionRadius + 0.4;
  const sealO = s.mainSectionRadius + 2.2;
  /** 11 → 9 → 1(경사) — 8호 덮개 Lathe는 제거(맨 끝 검은 디스크 없음) */
  const p9i = Math.max(sealO + 0.3, 10);
  const p9o = 30;
  const p8i = p9o + 1.0;

  const d11 = 4.5;
  const d9 = housing.frontPart9Depth;
  const d1 = housing.frontSlope1Depth;
  /** 본체막( yFront )에 바로 붙는 검은 링(두께) + 립 — 측면막 틈 제거, 본체막 yFront와 정렬 */
  const tEdgeRing = 0.1;
  const nose0 =
    yFront + tEdgeRing + housing.frontLip1Depth + housing.frontLip2Depth;

  const frontDetail = new THREE.Group();
  frontDetail.name = "FRONT_NOSE_11_9_1";

  const part11 = shellCylinder(sealO, sealI, d11, matSeal11);
  part11.name = "PART_11_SEAL_4p5";
  part11.position.y = nose0 + d11 * 0.5;
  frontDetail.add(part11);

  const part9 = shellCylinder(p9o, p9i, d9, matHousing9);
  part9.name = "PART_9_STEP";
  part9.position.y = nose0 + d11 + d9 * 0.5;
  frontDetail.add(part9);

  const slope1 = new THREE.Mesh(
    new THREE.CylinderGeometry(
      p8i,
      p9o,
      d1,
      64
    ),
    matHousing8
  );
  slope1.name = "PART_1_TAPER_9to8";
  slope1.position.y = nose0 + d11 + d9 + d1 * 0.5;
  frontDetail.add(slope1);

  /** +Y(샤프트) 끝면 — 제거: 별도 8호 검은 Lathe(맨 끝 디스크) */
  const yEndSlopeFace = nose0 + d11 + d9 + d1;

  housingGroup.add(frontDetail);

  const latRJoin = [
    new THREE.Vector2(ringIn, 0),
    new THREE.Vector2(outerR, 0),
    new THREE.Vector2(outerR, tEdgeRing),
    new THREE.Vector2(ringIn, tEdgeRing * 0.92),
  ];
  const frontRing = new THREE.Mesh(
    new THREE.LatheGeometry(latRJoin, 72),
    matEndBlack
  );
  frontRing.name = "FRONT_RING_SLANTED";
  frontRing.position.y = yFront;
  housingGroup.add(frontRing);

  const rHole = Math.max(s.mainSectionRadius * 1.25, 9.5);
  const l1o = outerR;
  const lip1 = shellCylinder(
    l1o,
    rHole,
    housing.frontLip1Depth,
    matEndBlack
  );
  lip1.name = "FRONT_LIP_3p3";
  lip1.position.y =
    yFront + tEdgeRing + housing.frontLip1Depth * 0.5;
  housingGroup.add(lip1);

  const l2i = l1o - 0.6;
  const lip2 = shellCylinder(
    outerR,
    l2i,
    housing.frontLip2Depth,
    matEndBlack
  );
  lip2.name = "FRONT_LIP_4p5";
  lip2.position.y =
    yFront + tEdgeRing + housing.frontLip1Depth + housing.frontLip2Depth * 0.5;
  housingGroup.add(lip2);

  /** 전면 6 스크류: 9·1 경사의 샤프트 쪽 끝면 */
  const yFrontFace = yEndSlopeFace;
  for (let j = 0; j < 6; j++) {
    const a = (j / 6) * Math.PI * 2 + 0.18;
    const r = housing.frontScrewCircleRadius;
    const sc = new THREE.Mesh(
      new THREE.CylinderGeometry(2.4, 2.4, 1.1, 10),
      matHousing8
    );
    sc.name = "FRONT_6x_SCREW";
    sc.position.set(
      Math.cos(a) * r,
      yFrontFace - 0.55,
      Math.sin(a) * r
    );
    housingGroup.add(sc);
  }

  const bearingT = new THREE.Mesh(
    new THREE.TorusGeometry(10, 0.85, 10, 32),
    matBearing
  );
  bearingT.name = "BEARING_abstract";
  bearingT.rotation.x = Math.PI / 2;
  bearingT.position.set(0, yFront - 4, 0);
  housingGroup.add(bearingT);

  const m6r = 1.1;
  const m6h = 3.2;
  const yM6 = 12;
  const m6Rad = outerR - 0.2;
  const m6Up = new THREE.Vector3(0, 1, 0);
  for (let m = 0; m < 3; m++) {
    const ang = (m / 3) * Math.PI * 2 - Math.PI / 2;
    const m6 = new THREE.Mesh(
      new THREE.CylinderGeometry(m6r, m6r, m6h, 12),
      matHoleM6
    );
    m6.name = "M6_TAP_HOLE";
    m6.position.set(
      Math.cos(ang) * m6Rad,
      yM6,
      Math.sin(ang) * m6Rad
    );
    m6.quaternion.setFromUnitVectors(
      m6Up,
      vTmp
        .set(-Math.cos(ang) * m6Rad, 0, -Math.sin(ang) * m6Rad)
        .normalize()
    );
    housingGroup.add(m6);
  }

  const cvs = document.createElement("canvas");
  cvs.width = 256;
  cvs.height = 64;
  const c = cvs.getContext("2d");
  if (c) {
    c.fillStyle = "#1e1a12";
    c.fillRect(0, 0, 256, 64);
    c.fillStyle = "#c4a35a";
    c.font = "bold 20px system-ui, sans-serif";
    c.fillText("ROTATION", 8, 28);
    c.font = "16px system-ui, sans-serif";
    c.fillText("CCW  →", 8, 50);
  }
  const rotTex = new THREE.CanvasTexture(cvs);
  rotTex.colorSpace = THREE.SRGBColorSpace;
  const rotPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(50, 14),
    new THREE.MeshStandardMaterial({
      map: rotTex,
      metalness: 0.02,
      roughness: 0.9,
      transparent: true,
    })
  );
  rotPlane.name = "ROTATION_LABEL";
  rotPlane.position.set(0, 32, -outerR - 0.2);
  rotPlane.rotation.y = 0;
  housingGroup.add(rotPlane);

  axisAlign.add(housingGroup);

  const statorGroup = new THREE.Group();
  statorGroup.name = "STATOR";
  statorGroup.position.y = statorY;
  const statorBody = shellCylinder(
    stator.outerRadius,
    stator.innerRadius,
    stator.height,
    steelDark
  );
  statorGroup.add(statorBody);
  const wR = (stator.outerRadius - stator.innerRadius) * 0.35;
  const torusY = stator.height * 0.28;
  for (const sign of [-1, 1] as const) {
    const t = new THREE.Mesh(
      new THREE.TorusGeometry(
        (stator.outerRadius + stator.innerRadius) * 0.5,
        wR,
        10,
        32
      ),
      copperWinding
    );
    t.rotation.x = Math.PI / 2;
    t.position.y = sign * torusY;
    statorGroup.add(t);
  }
  axisAlign.add(statorGroup);

  const rotorGroup = new THREE.Group();
  rotorGroup.name = "ROTOR";
  rotorGroup.position.y = rotorY;

  const rMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(rotor.radius, rotor.radius, rotor.height, 40),
    rotorCore
  );
  rotorGroup.add(rMesh);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const hole = new THREE.Mesh(
      new THREE.CylinderGeometry(
        rotor.radius * 0.12,
        rotor.radius * 0.12,
        rotor.height * 1.02,
        12
      ),
      rotorCore
    );
    hole.position.set(
      Math.cos(a) * rotor.radius * 0.55,
      0,
      Math.sin(a) * rotor.radius * 0.55
    );
    rotorGroup.add(hole);
  }

  const yRotorFront = rotor.height * 0.5;
  const y0 = yRotorFront;
  const L1 = s.mainSectionLength;
  const L2 = s.shoulderSectionLength;
  const L3 = s.endSectionLength;

  const mainSeg = new THREE.Mesh(
    new THREE.CylinderGeometry(
      s.mainSectionRadius,
      s.mainSectionRadius,
      L1,
      32
    ),
    matShaft
  );
  mainSeg.name = "SHAFT_MAIN_M12";
  mainSeg.position.y = y0 + L1 * 0.5;
  rotorGroup.add(mainSeg);

  const tF1 = new THREE.Mesh(
    new THREE.TorusGeometry(
      (s.mainSectionRadius + s.shoulderSectionRadius) * 0.5,
      s.filletR1 * 0.4,
      6,
      20
    ),
    matShaft
  );
  tF1.rotation.x = Math.PI / 2;
  tF1.position.y = y0 + L1;
  tF1.name = "FILLET_R1_a";
  rotorGroup.add(tF1);

  const shSeg = new THREE.Mesh(
    new THREE.CylinderGeometry(
      s.shoulderSectionRadius,
      s.shoulderSectionRadius,
      L2,
      32
    ),
    matShaft
  );
  shSeg.name = "SHAFT_SHOULDER_14";
  shSeg.position.y = y0 + L1 + L2 * 0.5;
  rotorGroup.add(shSeg);

  const tF2 = new THREE.Mesh(
    new THREE.TorusGeometry(
      (s.shoulderSectionRadius + s.endSectionRadius) * 0.5,
      s.filletR1 * 0.4,
      6,
      20
    ),
    matShaft
  );
  tF2.rotation.x = Math.PI / 2;
  tF2.position.y = y0 + L1 + L2;
  tF2.name = "FILLET_R1_b";
  rotorGroup.add(tF2);

  const endSeg = new THREE.Mesh(
    new THREE.CylinderGeometry(
      s.endSectionRadius,
      s.endSectionRadius,
      L3,
      32
    ),
    matShaftTip
  );
  endSeg.name = "SHAFT_END_12";
  endSeg.position.y = y0 + L1 + L2 + L3 * 0.5;
  rotorGroup.add(endSeg);

  const tipY = y0 + L1 + L2 + L3;
  const c1h = s.tipChamferC1;
  const chamf = new THREE.Mesh(
    new THREE.CylinderGeometry(
      Math.max(0.1, c1h * 0.15),
      s.endSectionRadius,
      c1h,
      16
    ),
    matShaftTip
  );
  chamf.name = "TIP_C1";
  chamf.position.y = tipY + c1h * 0.5;
  rotorGroup.add(chamf);

  const cHole = new THREE.Mesh(
    new THREE.CircleGeometry(s.centerEndHoleRadius, 10),
    matEndHole
  );
  cHole.name = "CENTER_END_TAP";
  cHole.position.y = tipY + c1h + 0.01;
  cHole.rotation.x = -Math.PI / 2;
  rotorGroup.add(cHole);

  const impeller = buildFanAssembly(dim, defaultFanParams);
  rotorGroup.add(impeller);

  axisAlign.add(rotorGroup);

  return { root, rotorGroup, housingGroup, impeller };
}

/** 하우징(외곽) 메시 투명도: 0=투명, 1=불투명 */
export function setMotorExteriorOpacity(
  housingGroup: THREE.Group,
  opacity: number
): void {
  const t = Math.min(1, Math.max(0, opacity));
  housingGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const m = obj.material;
    const apply = (mat: THREE.Material) => {
      mat.transparent = t < 1;
      mat.opacity = t;
      mat.depthWrite = t > 0.99;
      mat.needsUpdate = true;
    };
    if (Array.isArray(m)) m.forEach(apply);
    else if (m) apply(m);
  });
}
