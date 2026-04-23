import * as THREE from "three";
import { FlyControls } from "three/examples/jsm/controls/FlyControls.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  buildMotor,
  defaultFanParams,
  defaultMotorDimensions,
  replaceFanOnRotor,
  setMotorExteriorOpacity,
} from "./motor";
import type { FanParams } from "./motor";
import {
  cAreaScale,
  createDuctAndFlow,
  DEFAULT_DUCT_SECTION_MM,
  fPitchScale,
} from "./ductFlow";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("#app not found");

/* 배경: 회색 */
const bg = 0x8e8e8e;
const scene = new THREE.Scene();
scene.background = new THREE.Color(bg);
/* Fog는 줌아웃 시 원경이 배경색으로 섞여 흐려 보임 — 사용하지 않음 */
scene.fog = null;

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.1,
  25000
);
/* 바닥(y=-60) 이탈: 주로 Y 상승, Z로 앞(+) — 모터+블레이드(임펠러) 기본 +Z 오프셋 */
const motorCenterY = 48;
const motorZOffset = 80;
const motorCenterZ = 32 + motorZOffset;
/** 모터 루트(하우징+로터+임펠러) 월드 위치 기본값 — 1 unit = 1 mm */
const motorBaseX = 0;
const motorBaseY = motorCenterY;
const motorBaseZ = motorCenterZ;
const MOTOR_POS_STEP = 20;
let motorPosX = motorBaseX;
let motorPosY = motorBaseY;
let motorPosZ = motorBaseZ;

camera.position.set(300, 200, 360);
camera.lookAt(motorBaseX, motorBaseY, motorBaseZ);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(motorBaseX, motorBaseY, motorBaseZ);
orbit.enableDamping = true;
orbit.dampingFactor = 0.05;
orbit.screenSpacePanning = true;
orbit.minDistance = 50;
orbit.maxDistance = 7000;
orbit.minPolarAngle = 0.01;
orbit.maxPolarAngle = Math.PI - 0.01;
orbit.rotateSpeed = 0.9;
orbit.zoomSpeed = 0.85;
orbit.panSpeed = 0.9;
orbit.enabled = true;

const fly = new FlyControls(camera, renderer.domElement);
fly.movementSpeed = 165;
fly.rollSpeed = 0.0045;
fly.dragToLook = true;
fly.autoForward = false;
fly.enabled = false;

const clock = new THREE.Clock();

function applyViewMode(flyOn: boolean) {
  if (flyOn) {
    orbit.enabled = false;
    fly.enabled = true;
  } else {
    fly.enabled = false;
    orbit.enabled = true;
  }
  const flyHint = document.getElementById("fly-hint");
  const orbitHint = document.getElementById("orbit-hint");
  if (flyHint) flyHint.toggleAttribute("hidden", !flyOn);
  if (orbitHint) orbitHint.toggleAttribute("hidden", flyOn);
}

const modeFly = document.querySelector<HTMLInputElement>("#mode-fly");
if (modeFly) {
  modeFly.addEventListener("change", () => {
    applyViewMode(modeFly.checked);
  });
  applyViewMode(false);
}

const amb = new THREE.AmbientLight(0x9a9eaa, 0.55);
scene.add(amb);
const hemi = new THREE.HemisphereLight(0xc8c8d0, 0x6a6a6a, 0.35);
hemi.position.set(0, 1, 0);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, 1.0);
key.position.set(80, 140, 60);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.near = 10;
key.shadow.camera.far = 600;
key.shadow.camera.left = -200;
key.shadow.camera.right = 200;
key.shadow.camera.top = 200;
key.shadow.camera.bottom = -200;
scene.add(key);
const fill = new THREE.DirectionalLight(0xccd4ee, 0.38);
fill.position.set(-100, 40, -80);
scene.add(fill);

const { root: motor, rotorGroup, housingGroup } = buildMotor(
  defaultMotorDimensions
);
/* 기본: X 90° + Y 90° (요청) */
motor.rotation.order = "XYZ";

function applyMotorPosition() {
  motor.position.set(motorPosX, motorPosY, motorPosZ);
  orbit.target.set(motorPosX, motorPosY, motorPosZ);
}
applyMotorPosition();

const Q = Math.PI / 2;
let motorRx = Q;
let motorRy = Q;
let motorRz = 0;

function applyMotorEuler() {
  motor.rotation.set(motorRx, motorRy, motorRz);
}
applyMotorEuler();

function bindRotBtn(id: string, axis: "x" | "y" | "z", sign: 1 | -1) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("click", () => {
    const d = sign * Q;
    if (axis === "x") motorRx += d;
    if (axis === "y") motorRy += d;
    if (axis === "z") motorRz += d;
    applyMotorEuler();
  });
}
bindRotBtn("motor-rx-p", "x", 1);
bindRotBtn("motor-rx-m", "x", -1);
bindRotBtn("motor-ry-p", "y", 1);
bindRotBtn("motor-ry-m", "y", -1);
bindRotBtn("motor-rz-p", "z", 1);
bindRotBtn("motor-rz-m", "z", -1);
document.getElementById("motor-rot-reset")?.addEventListener("click", () => {
  motorRx = Q;
  motorRy = Q;
  motorRz = 0;
  applyMotorEuler();
});

function bindPosBtn(id: string, axis: "x" | "y" | "z", sign: 1 | -1) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("click", () => {
    const d = sign * MOTOR_POS_STEP;
    if (axis === "x") motorPosX += d;
    if (axis === "y") motorPosY += d;
    if (axis === "z") motorPosZ += d;
    applyMotorPosition();
  });
}
bindPosBtn("motor-px-p", "x", 1);
bindPosBtn("motor-px-m", "x", -1);
bindPosBtn("motor-py-p", "y", 1);
bindPosBtn("motor-py-m", "y", -1);
bindPosBtn("motor-pz-p", "z", 1);
bindPosBtn("motor-pz-m", "z", -1);
document.getElementById("motor-pos-reset")?.addEventListener("click", () => {
  motorPosX = motorBaseX;
  motorPosY = motorBaseY;
  motorPosZ = motorBaseZ;
  applyMotorPosition();
});

scene.add(motor);
motor.traverse((obj: THREE.Object3D) => {
  if (obj instanceof THREE.Mesh) {
    obj.castShadow = true;
    obj.receiveShadow = true;
  }
});

const axisAlign = motor.getObjectByName("AxisY_isWorldZ") as THREE.Group | null;

let ductFlow: ReturnType<typeof createDuctAndFlow> | null = null;

function readDuctSectionMm(): number {
  const el = document.querySelector<HTMLInputElement>("#duct-section");
  return el?.valueAsNumber ?? DEFAULT_DUCT_SECTION_MM;
}
function readFlowVisSpeed(): boolean {
  return (
    document.querySelector<HTMLInputElement>("#flow-vis-speed")?.checked ?? true
  );
}
function readFlowVisSoft(): boolean {
  return document.querySelector<HTMLInputElement>("#flow-vis-soft")?.checked ?? false;
}
function applyDuctSectionLabel() {
  const v = document.getElementById("duct-section-v");
  if (v) v.textContent = `${readDuctSectionMm()} mm`;
}
function setupDuctFlow() {
  if (!axisAlign) {
    ductFlow = null;
    return;
  }
  ductFlow?.dispose();
  ductFlow = createDuctAndFlow(axisAlign, {
    dim: defaultMotorDimensions,
    fanP: readFanParamsFromForm(),
    sectionSizeMm: readDuctSectionMm(),
  });
  ductFlow.group.traverse((obj: THREE.Object3D) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
    }
  });
  ductFlow.setFlowVisualMode({ softSprite: readFlowVisSoft() });
  const ds = document.querySelector<HTMLInputElement>("#duct-opacity");
  if (ds) {
    ductFlow.setDuctOpacity(Number(ds.value) / 100);
  }
}
setupDuctFlow();
applyDuctSectionLabel();

const ductSectionEl = document.querySelector<HTMLInputElement>("#duct-section");
if (ductSectionEl) {
  ductSectionEl.addEventListener("input", applyDuctSectionLabel);
  ductSectionEl.addEventListener("change", () => {
    applyDuctSectionLabel();
    setupDuctFlow();
  });
}
document
  .querySelector<HTMLInputElement>("#flow-vis-soft")
  ?.addEventListener("change", (e) => {
    ductFlow?.setFlowVisualMode({ softSprite: (e.target as HTMLInputElement).checked });
  });

function rpmToOmegaRadPerSec(rpm: number): number {
  return (rpm * 2 * Math.PI) / 60;
}

function readShaftRpmFromUi(): number {
  const el = document.querySelector<HTMLInputElement>("#shaft-rpm");
  return el?.valueAsNumber ?? 0;
}

function applyShaftRpmLabel() {
  const rpm = readShaftRpmFromUi();
  const w = rpmToOmegaRadPerSec(rpm);
  const el = document.getElementById("shaft-rpm-v");
  if (el) el.textContent = `${Math.round(rpm)} RPM · ${w.toFixed(2)} rad/s`;
}

const shaftRpmEl = document.querySelector<HTMLInputElement>("#shaft-rpm");
if (shaftRpmEl) {
  applyShaftRpmLabel();
  shaftRpmEl.addEventListener("input", applyShaftRpmLabel);
}

function readFlowEta(): number {
  const el = document.querySelector<HTMLInputElement>("#flow-eta");
  return (el?.valueAsNumber ?? 100) / 100;
}
function applyFlowEtaLabel() {
  const el = document.getElementById("flow-eta-v");
  if (el) el.textContent = `${readFlowEta() * 100 | 0}%`;
}
const flowEtaEl = document.querySelector<HTMLInputElement>("#flow-eta");
if (flowEtaEl) {
  applyFlowEtaLabel();
  flowEtaEl.addEventListener("input", applyFlowEtaLabel);
}

const ductOpacitySlider = document.querySelector<HTMLInputElement>("#duct-opacity");
function applyDuctOpacityFromUi() {
  if (ductFlow && ductOpacitySlider) {
    ductFlow.setDuctOpacity(Number(ductOpacitySlider.value) / 100);
    const v = document.getElementById("duct-opacity-v");
    if (v) v.textContent = `${ductOpacitySlider.value}%`;
  }
}
if (ductOpacitySlider) {
  applyDuctOpacityFromUi();
  ductOpacitySlider.addEventListener("input", applyDuctOpacityFromUi);
}

const opacitySlider = document.querySelector<HTMLInputElement>("#exterior-opacity");
if (opacitySlider) {
  const apply = () => {
    const t = Number(opacitySlider.value) / 100;
    setMotorExteriorOpacity(housingGroup, t);
  };
  apply();
  opacitySlider.addEventListener("input", apply);
}

function readFanParamsFromForm(): FanParams {
  const g = (id: string) =>
    document.querySelector<HTMLInputElement>(`#${id}`)?.valueAsNumber;
  return {
    ...defaultFanParams,
    refHubMM: g("fan-ref-hub") ?? defaultFanParams.refHubMM,
    fanTipRBase: g("fan-tip-base") ?? defaultFanParams.fanTipRBase,
    lengthRatio: (g("fan-len") ?? 40) / 100,
    capLength: g("fan-cap-len") ?? defaultFanParams.capLength,
    bladeThicknessMm: (g("fan-thick") ?? 120) / 100,
    chordWidthScale: (g("fan-chord") ?? 50) / 100,
    gapRad: (g("fan-gap") ?? 26) / 100,
    bladePitchRad: ((g("fan-pitch") ?? 0) * Math.PI) / 180,
    rootMeetSlopeRad: ((g("fan-cap-twist") ?? 0) * Math.PI) / 180,
    bladeY: (g("fan-y") ?? 20) / 100,
  };
}

function applyFanParamLabels(p: FanParams) {
  const set = (id: string, text: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set("fan-ref-hub-v", String(p.refHubMM));
  set("fan-tip-base-v", String(p.fanTipRBase));
  set("fan-len-v", p.lengthRatio.toFixed(2));
  set("fan-cap-len-v", String(p.capLength));
  set("fan-thick-v", p.bladeThicknessMm.toFixed(2));
  set("fan-chord-v", p.chordWidthScale.toFixed(2));
  set("fan-gap-v", p.gapRad.toFixed(2));
  set(
    "fan-pitch-v",
    `${((p.bladePitchRad * 180) / Math.PI).toFixed(0)}°`
  );
  set(
    "fan-cap-twist-v",
    `${((p.rootMeetSlopeRad * 180) / Math.PI).toFixed(0)}°`
  );
  set("fan-y-v", p.bladeY.toFixed(2));
}

function syncFanSlidersFromParams(p: FanParams) {
  const v = (id: string, val: string) => {
    const el = document.querySelector<HTMLInputElement>(`#${id}`);
    if (el) el.value = val;
  };
  v("fan-ref-hub", String(p.refHubMM));
  v("fan-tip-base", String(p.fanTipRBase));
  v("fan-len", String(Math.round(p.lengthRatio * 100)));
  v("fan-cap-len", String(p.capLength));
  v("fan-thick", String(Math.round(p.bladeThicknessMm * 100)));
  v("fan-chord", String(Math.round(p.chordWidthScale * 100)));
  v("fan-gap", String(Math.round(p.gapRad * 100)));
  v("fan-pitch", String(Math.round((p.bladePitchRad * 180) / Math.PI)));
  v(
    "fan-cap-twist",
    String(Math.round((p.rootMeetSlopeRad * 180) / Math.PI))
  );
  v("fan-y", String(Math.round(p.bladeY * 100)));
  applyFanParamLabels(p);
}

function tagFanShadows(rotor: THREE.Group) {
  const fan = rotor.getObjectByName("FAN_ASSY");
  if (!fan) return;
  fan.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
}

let fanParams: FanParams = { ...defaultFanParams };
function applyFanFromUi() {
  fanParams = readFanParamsFromForm();
  applyFanParamLabels(fanParams);
  replaceFanOnRotor(rotorGroup, defaultMotorDimensions, fanParams);
  tagFanShadows(rotorGroup);
  setupDuctFlow();
}

const fanFieldIds = [
  "fan-ref-hub",
  "fan-tip-base",
  "fan-len",
  "fan-cap-len",
  "fan-thick",
  "fan-chord",
  "fan-gap",
  "fan-pitch",
  "fan-cap-twist",
  "fan-y",
] as const;
for (const id of fanFieldIds) {
  document.getElementById(id)?.addEventListener("input", () => {
    applyFanParamLabels(readFanParamsFromForm());
  });
  document.getElementById(id)?.addEventListener("change", () => {
    applyFanFromUi();
  });
}
document.getElementById("fan-param-reset")?.addEventListener("click", () => {
  fanParams = { ...defaultFanParams };
  syncFanSlidersFromParams(fanParams);
  replaceFanOnRotor(rotorGroup, defaultMotorDimensions, fanParams);
  tagFanShadows(rotorGroup);
  setupDuctFlow();
});

syncFanSlidersFromParams(fanParams);

function onResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
window.addEventListener("resize", onResize);

let flowTimeSec = 0;

function tick() {
  const delta = Math.min(clock.getDelta(), 0.1);
  const shaftOmega = rpmToOmegaRadPerSec(readShaftRpmFromUi());
  rotorGroup.rotation.y += shaftOmega * delta;
  const flowScale = shaftOmega * 0.55;
  flowTimeSec += delta;
  const liveFan = readFanParamsFromForm();
  const cArea = cAreaScale(liveFan, readDuctSectionMm());
  const fPitch = fPitchScale(liveFan.bladePitchRad);
  const heurEl = document.getElementById("flow-heur-v");
  if (heurEl) {
    heurEl.textContent = `A비(연속) ${cArea.toFixed(2)} · 피치계수 ${fPitch.toFixed(2)} · 단면 ${readDuctSectionMm()}mm`;
  }
  const stateEl = document.getElementById("flow-state-v");
  if (stateEl) {
    const rpm = readShaftRpmFromUi();
    stateEl.textContent =
      rpm < 0.5
        ? "유동: 대기(고정, ω≈0) — 휴리스틱"
        : "유동: 팬 구동(휴리스틱) — 흐름·스월 ∝ 샤프트";
  }
  ductFlow?.update(delta, {
    flowScale,
    rotorYAngle: rotorGroup.rotation.y,
    cArea,
    fPitch,
    etaLoad: readFlowEta(),
    t: flowTimeSec,
    speedColor: readFlowVisSpeed(),
    bladePitchRad: liveFan.bladePitchRad,
    shaftOmega,
  });
  if (fly.enabled) {
    fly.update(delta);
  } else {
    orbit.update();
  }
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
