/**
 * 가상 사무실 3D 장면 — 책상에 앉아 일하는 두 가상 직원.
 *
 * 외부 모델 파일 없이 three.js 기본 도형으로 사무실·책상·직원을 만든다.
 * 직원(또는 책상)을 클릭하면 onSelect 로 해당 업무 데스크를 연다.
 * handoffCount 가 늘어나면 급여 담당 책상에서 신고 담당 책상으로 서류가 날아간다.
 */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type DeskKey = 'payroll' | 'insurance';

export interface StaffOverlay {
  name: string;
  title: string;
  bubble: string;
  stats: { label: string; value: number }[];
}

interface Office3DProps {
  staff: Record<DeskKey, StaffOverlay>;
  active: DeskKey;
  onSelect: (desk: DeskKey) => void;
  handoffCount: number;
  /** WebGL 을 쓸 수 없을 때 호출 — 부모가 2D 카드로 대체한다. */
  onUnsupported?: () => void;
}

const SHIRT: Record<DeskKey, number> = { payroll: 0x2563eb, insurance: 0x059669 };
const HAIR: Record<DeskKey, number> = { payroll: 0x2b1d14, insurance: 0x111111 };
const SCREEN_TEXT: Record<DeskKey, [string, string]> = {
  payroll: ['급여대장', '자문사별 파일'],
  insurance: ['4대보험 EDI', '취득 · 상실 · 변경'],
};

// ---------------------------------------------------------------------------
// 도형 헬퍼
// ---------------------------------------------------------------------------

const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...extra });

function box(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(rt: number, rb: number, h: number, material: THREE.Material, x = 0, y = 0, z = 0, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

function textTexture(lines: string[], opts: { bg: string; fg: string; w?: number; h?: number; sizes?: number[] }) {
  const { bg, fg, w = 512, h = 256, sizes = [64, 36] } = opts;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const total = lines.length;
  lines.forEach((line, i) => {
    ctx.font = `bold ${sizes[i] ?? sizes[sizes.length - 1]}px "Pretendard", "Noto Sans KR", sans-serif`;
    ctx.fillText(line, w / 2, (h / (total + 1)) * (i + 1));
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 모니터 화면: 제목 + 표/리스트처럼 보이는 줄무늬 */
function screenTexture(desk: DeskKey) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 300;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 512, 300);
  ctx.fillStyle = desk === 'payroll' ? '#3b82f6' : '#10b981';
  ctx.fillRect(0, 0, 512, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px "Pretendard", "Noto Sans KR", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(SCREEN_TEXT[desk][0], 20, 29);
  ctx.font = '22px "Pretendard", "Noto Sans KR", sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(SCREEN_TEXT[desk][1], 20, 84);
  for (let i = 0; i < 6; i++) {
    const y = 112 + i * 30;
    ctx.fillStyle = i % 2 ? '#1e293b' : '#334155';
    ctx.fillRect(20, y, 472, 22);
    ctx.fillStyle = desk === 'payroll' ? '#93c5fd' : '#6ee7b7';
    ctx.fillRect(28, y + 7, 60 + ((i * 53) % 90), 8);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(380, y + 7, 90, 8);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// 직원 (앉은 자세)
// ---------------------------------------------------------------------------

interface Person {
  group: THREE.Group;
  head: THREE.Group;
  leftForearm: THREE.Group;
  rightForearm: THREE.Group;
  torso: THREE.Mesh;
}

function buildPerson(desk: DeskKey): Person {
  const group = new THREE.Group();
  const skin = mat(0xf2c9a5);
  const shirt = mat(SHIRT[desk]);
  const pants = mat(0x334155);
  const shoe = mat(0x1f2937);

  // 다리 (허벅지는 앞으로, 정강이는 아래로)
  for (const sx of [-0.12, 0.12]) {
    group.add(box(0.16, 0.14, 0.46, pants, sx, 0.55, -0.2));
    group.add(box(0.14, 0.48, 0.15, pants, sx, 0.3, -0.42));
    group.add(box(0.15, 0.08, 0.26, shoe, sx, 0.04, -0.48));
  }

  // 몸통
  const torso = box(0.5, 0.6, 0.28, shirt, 0, 0.95, 0.02);
  group.add(torso);
  group.add(box(0.2, 0.08, 0.02, mat(0xffffff), 0, 1.2, -0.13)); // 셔츠 깃

  // 머리
  const head = new THREE.Group();
  head.position.set(0, 1.42, 0);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 18), skin);
  face.castShadow = true;
  head.add(face);
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.215, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.55),
    mat(HAIR[desk], { roughness: 0.9 })
  );
  hair.rotation.x = 0.35;
  hair.position.z = 0.02;
  head.add(hair);
  for (const ex of [-0.07, 0.07]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), mat(0x111827));
    eye.position.set(ex, 0.02, -0.185);
    head.add(eye);
  }
  group.add(head);
  const neck = cyl(0.07, 0.07, 0.12, skin, 0, 1.28, 0);
  group.add(neck);

  // 팔: 어깨에서 아래로 → 팔꿈치에서 앞으로(키보드)
  const forearms: THREE.Group[] = [];
  for (const sx of [-0.31, 0.31]) {
    group.add(box(0.12, 0.36, 0.13, shirt, sx, 1.03, 0.0));
    const elbow = new THREE.Group();
    elbow.position.set(sx, 0.87, 0.0);
    const fore = box(0.11, 0.11, 0.36, shirt, 0, 0, -0.18);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 10), skin);
    hand.position.set(0, 0, -0.38);
    elbow.add(fore, hand);
    group.add(elbow);
    forearms.push(elbow);
  }

  return { group, head, leftForearm: forearms[0], rightForearm: forearms[1], torso };
}

// ---------------------------------------------------------------------------
// 업무 자리 (책상 + 모니터 + 의자 + 직원)
// ---------------------------------------------------------------------------

interface Station {
  group: THREE.Group;
  person: Person;
  ring: THREE.Mesh;
  bubbleAnchor: THREE.Object3D;
  paperAnchor: THREE.Object3D;
  screen: THREE.Mesh;
}

function buildStation(desk: DeskKey): Station {
  const group = new THREE.Group();
  group.userData.desk = desk;
  const wood = mat(0xc8a27a, { roughness: 0.6 });
  const metal = mat(0x475569, { metalness: 0.4, roughness: 0.4 });
  const dark = mat(0x1e293b);

  // 책상 (상판 높이 0.78)
  group.add(box(1.7, 0.06, 0.85, wood, 0, 0.78, -0.55));
  for (const [x, z] of [[-0.8, -0.92], [0.8, -0.92], [-0.8, -0.18], [0.8, -0.18]]) {
    group.add(box(0.05, 0.75, 0.05, metal, x, 0.375, z));
  }
  // 서랍장
  group.add(box(0.4, 0.55, 0.7, mat(0xe2e8f0), 0.6, 0.3, -0.55));

  // 모니터
  group.add(box(0.25, 0.02, 0.18, dark, 0, 0.82, -0.78));
  group.add(box(0.05, 0.28, 0.05, dark, 0, 0.96, -0.8));
  group.add(box(0.92, 0.56, 0.04, dark, 0, 1.33, -0.8));
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.86, 0.5),
    new THREE.MeshBasicMaterial({ map: screenTexture(desk) })
  );
  screen.position.set(0, 1.33, -0.777);
  group.add(screen);

  // 키보드 · 마우스 · 머그컵
  group.add(box(0.5, 0.025, 0.16, mat(0x334155), 0, 0.825, -0.42));
  group.add(box(0.07, 0.025, 0.11, mat(0x334155), 0.38, 0.825, -0.42));
  group.add(cyl(0.05, 0.045, 0.11, mat(desk === 'payroll' ? 0xf59e0b : 0xef4444), -0.6, 0.865, -0.45));

  // 서류 더미 (급여 담당: 자문사 파일철 / 신고 담당: 신고서 바구니)
  if (desk === 'payroll') {
    const colors = [0x3b82f6, 0xf59e0b, 0x10b981, 0xef4444, 0x8b5cf6];
    colors.forEach((c, i) => group.add(box(0.07, 0.3, 0.24, mat(c), -0.75 + i * 0.08, 0.96, -0.85)));
  } else {
    group.add(box(0.36, 0.08, 0.26, mat(0x94a3b8), -0.6, 0.85, -0.78));
    for (let i = 0; i < 4; i++) group.add(box(0.3, 0.01, 0.21, mat(0xffffff), -0.6, 0.9 + i * 0.012, -0.78));
  }

  // 의자
  const chairMat = mat(0x0f172a);
  group.add(box(0.55, 0.08, 0.5, chairMat, 0, 0.48, 0.05));
  group.add(box(0.55, 0.62, 0.07, chairMat, 0, 0.85, 0.3));
  group.add(cyl(0.035, 0.035, 0.4, metal, 0, 0.25, 0.05));
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 5), metal);
  base.position.set(0, 0.04, 0.05);
  group.add(base);

  // 직원
  const person = buildPerson(desk);
  person.group.position.set(0, 0, 0.02);
  group.add(person.group);

  // 선택 표시 링
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.05, 1.18, 48),
    new THREE.MeshBasicMaterial({ color: SHIRT[desk], transparent: true, opacity: 0.0, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.01, -0.25);
  group.add(ring);

  const bubbleAnchor = new THREE.Object3D();
  bubbleAnchor.position.set(0, 1.95, 0);
  group.add(bubbleAnchor);
  const paperAnchor = new THREE.Object3D();
  paperAnchor.position.set(-0.6, 1.0, -0.7);
  group.add(paperAnchor);

  return { group, person, ring, bubbleAnchor, paperAnchor, screen };
}

// ---------------------------------------------------------------------------
// 사무실 공간
// ---------------------------------------------------------------------------

function buildRoom(scene: THREE.Scene) {
  // 바닥
  const floorTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d')!;
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? '#d6c3a5' : '#cdb894';
      ctx.fillRect(0, i * 32, 256, 32);
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      ctx.fillRect(0, i * 32 + 31, 256, 1);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 4);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 10), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const wallMat = mat(0xf1f5f9, { roughness: 0.95 });
  const back = box(14, 4, 0.2, wallMat, 0, 2, -3.5);
  back.castShadow = false;
  scene.add(back);
  const left = box(0.2, 4, 10, wallMat, -7, 2, 1.5);
  left.castShadow = false;
  scene.add(left);

  // 창문
  const glass = new THREE.MeshStandardMaterial({ color: 0xbfdbfe, emissive: 0x93c5fd, emissiveIntensity: 0.35, roughness: 0.2 });
  for (const x of [-3.6, 3.6]) {
    scene.add(box(2.4, 1.5, 0.05, glass, x, 2.3, -3.38));
    scene.add(box(2.5, 0.08, 0.1, mat(0xffffff), x, 1.52, -3.35));
    scene.add(box(0.06, 1.5, 0.08, mat(0xffffff), x, 2.3, -3.35));
  }

  // 간판
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 0.8),
    new THREE.MeshBasicMaterial({
      map: textTexture(['노무법인 나인', 'NINE LABOR'], { bg: '#172b4d', fg: '#ffffff', w: 1024, h: 256, sizes: [96, 40] }),
    })
  );
  sign.position.set(0, 2.75, -3.38);
  scene.add(sign);

  // 파일 캐비닛 (자문사 파일)
  const cab = new THREE.Group();
  cab.position.set(-5.6, 0, -2.6);
  cab.add(box(1.0, 1.6, 0.6, mat(0x94a3b8, { metalness: 0.3 }), 0, 0.8, 0));
  for (let i = 0; i < 4; i++) {
    cab.add(box(0.9, 0.34, 0.02, mat(0xcbd5e1), 0, 0.22 + i * 0.38, 0.31));
    cab.add(box(0.2, 0.04, 0.04, mat(0x475569), 0, 0.3 + i * 0.38, 0.33));
  }
  scene.add(cab);

  // 책장
  const shelf = new THREE.Group();
  shelf.position.set(5.4, 0, -3.1);
  shelf.add(box(1.6, 2.0, 0.4, mat(0x8b6b4a), 0, 1.0, 0));
  const bookColors = [0x1d4ed8, 0xb91c1c, 0x15803d, 0xa16207, 0x6d28d9, 0x0f766e];
  for (let r = 0; r < 3; r++) {
    shelf.add(box(1.5, 0.04, 0.38, mat(0x6b4f35), 0, 0.45 + r * 0.6, 0.02));
    for (let b = 0; b < 9; b++) {
      shelf.add(box(0.12, 0.38, 0.28, mat(bookColors[(b + r) % bookColors.length]), -0.65 + b * 0.15, 0.66 + r * 0.6, 0.04));
    }
  }
  scene.add(shelf);

  // 화분
  const plant = new THREE.Group();
  plant.position.set(0, 0, -2.6);
  plant.add(cyl(0.25, 0.2, 0.45, mat(0xf8fafc), 0, 0.225, 0));
  for (let i = 0; i < 7; i++) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), mat(0x16a34a));
    leaf.scale.set(0.6, 1.4, 0.6);
    const a = (i / 7) * Math.PI * 2;
    leaf.position.set(Math.cos(a) * 0.15, 0.75 + (i % 2) * 0.15, Math.sin(a) * 0.15);
    leaf.rotation.z = Math.cos(a) * 0.4;
    leaf.rotation.x = Math.sin(a) * 0.4;
    leaf.castShadow = true;
    plant.add(leaf);
  }
  scene.add(plant);

  // 러그
  const rug = new THREE.Mesh(new THREE.CircleGeometry(1.4, 48), mat(0x9fb4d9, { roughness: 1 }));
  rug.rotation.x = -Math.PI / 2;
  rug.scale.set(1.3, 0.8, 1);
  rug.position.set(0, 0.005, 0.6);
  rug.receiveShadow = true;
  scene.add(rug);
}

// ---------------------------------------------------------------------------

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

export const Office3D: React.FC<Office3DProps> = ({ staff, active, onSelect, handoffCount, onUnsupported }) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const bubbleRefs = useRef<Record<DeskKey, HTMLDivElement | null>>({ payroll: null, insurance: null });
  const activeRef = useRef(active);
  const onSelectRef = useRef(onSelect);
  const flyRef = useRef<(() => void) | null>(null);
  const lastHandoff = useRef(handoffCount);
  const [hovered, setHovered] = useState<DeskKey | null>(null);

  activeRef.current = active;
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (handoffCount > lastHandoff.current) flyRef.current?.();
    lastHandoff.current = handoffCount;
  }, [handoffCount]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    if (!webglAvailable()) {
      onUnsupported?.();
      return;
    }

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xe2e8f0);
    scene.fog = new THREE.Fog(0xe2e8f0, 16, 26);

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(0.3, 3.9, 6.4);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.0, -0.3);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 3.5;
    controls.maxDistance = 13;
    controls.minPolarAngle = 0.5;
    controls.maxPolarAngle = 1.35;
    controls.minAzimuthAngle = -0.9;
    controls.maxAzimuthAngle = 0.9;
    controls.update();

    scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(4, 8, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -8;
    sun.shadow.camera.right = 8;
    sun.shadow.camera.top = 6;
    sun.shadow.camera.bottom = -6;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    buildRoom(scene);

    const stations: Record<DeskKey, Station> = {
      payroll: buildStation('payroll'),
      insurance: buildStation('insurance'),
    };
    // 두 자리가 서로 살짝 마주보도록 배치 (카메라에서 옆모습·화면이 보이게)
    stations.payroll.group.position.set(-1.9, 0, 0.1);
    stations.payroll.group.rotation.y = -0.95;
    stations.insurance.group.position.set(1.9, 0, 0.1);
    stations.insurance.group.rotation.y = 0.95;
    scene.add(stations.payroll.group, stations.insurance.group);

    // 날아가는 서류
    const paper = box(0.3, 0.01, 0.22, mat(0xffffff, { emissive: 0xfef3c7, emissiveIntensity: 0.4 }));
    paper.visible = false;
    scene.add(paper);
    let flyStart = -1;
    flyRef.current = () => {
      flyStart = performance.now();
    };

    // 클릭 · 호버
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const pick = (ev: PointerEvent): DeskKey | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects([stations.payroll.group, stations.insurance.group], true);
      for (const hit of hits) {
        let o: THREE.Object3D | null = hit.object;
        while (o) {
          if (o.userData.desk) return o.userData.desk as DeskKey;
          o = o.parent;
        }
      }
      return null;
    };
    let downAt = { x: 0, y: 0 };
    const onDown = (ev: PointerEvent) => {
      downAt = { x: ev.clientX, y: ev.clientY };
    };
    const onUp = (ev: PointerEvent) => {
      // 드래그(시점 회전)와 클릭 구분
      if (Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > 5) return;
      const desk = pick(ev);
      if (desk) onSelectRef.current(desk);
    };
    let hoverDesk: DeskKey | null = null;
    const onMove = (ev: PointerEvent) => {
      const desk = pick(ev);
      if (desk !== hoverDesk) {
        hoverDesk = desk;
        setHovered(desk);
        renderer.domElement.style.cursor = desk ? 'pointer' : 'grab';
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.style.cursor = 'grab';

    // 크기 조절
    const resize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = `${w}px`;
      renderer.domElement.style.height = `${h}px`;
      camera.aspect = w / h;
      // 좁은 화면에서는 뒤로 물러나 두 자리를 모두 담는다
      camera.fov = w < 640 ? 52 : 38;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    resize();

    // 애니메이션
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const tmp = new THREE.Vector3();
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    let raf = 0;
    const clock = new THREE.Clock();

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const t = clock.getElapsedTime();
      const motion = reduceMotion ? 0 : 1;

      (Object.keys(stations) as DeskKey[]).forEach((desk, idx) => {
        const st = stations[desk];
        const p = st.person;
        const phase = idx * 1.7;
        const isActive = activeRef.current === desk;
        // 타이핑
        p.leftForearm.rotation.x = motion * Math.sin(t * 14 + phase) * 0.08;
        p.rightForearm.rotation.x = motion * Math.sin(t * 14 + phase + 1.6) * 0.08;
        // 머리: 화면 보다가 가끔 고개를 돌림
        const glance = Math.max(0, Math.sin(t * 0.45 + phase) - 0.85) * 6;
        p.head.rotation.y = motion * (Math.sin(t * 0.7 + phase) * 0.08 + (idx === 0 ? 1 : -1) * glance * 0.35);
        p.head.rotation.x = motion * (0.12 + Math.sin(t * 1.3 + phase) * 0.03);
        // 숨쉬기
        p.torso.scale.y = 1 + motion * Math.sin(t * 2 + phase) * 0.012;
        // 선택 링
        const ringMat = st.ring.material as THREE.MeshBasicMaterial;
        const targetOpacity = isActive ? 0.55 + Math.sin(t * 3) * 0.15 : 0;
        ringMat.opacity += (targetOpacity - ringMat.opacity) * 0.15;
        // 모니터 밝기 깜빡임
        (st.screen.material as THREE.MeshBasicMaterial).color.setScalar(0.92 + Math.sin(t * 5 + phase) * 0.04 * motion);
      });

      // 서류 비행 (급여 담당 → 신고 담당, 1.4초)
      if (flyStart >= 0) {
        const k = Math.min(1, (performance.now() - flyStart) / 1400);
        stations.payroll.paperAnchor.getWorldPosition(from);
        stations.insurance.paperAnchor.getWorldPosition(to);
        paper.visible = k < 1;
        paper.position.lerpVectors(from, to, k);
        paper.position.y += Math.sin(k * Math.PI) * 1.6;
        paper.rotation.set(Math.sin(k * 12) * 0.3, k * Math.PI * 2, Math.cos(k * 10) * 0.2);
        if (k >= 1) flyStart = -1;
      }

      controls.update();
      renderer.render(scene, camera);

      // 말풍선 위치 (3D → 화면 좌표)
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      (Object.keys(stations) as DeskKey[]).forEach((desk) => {
        const el = bubbleRefs.current[desk];
        if (!el) return;
        stations[desk].bubbleAnchor.getWorldPosition(tmp);
        tmp.project(camera);
        const x = (tmp.x * 0.5 + 0.5) * w;
        const y = (-tmp.y * 0.5 + 0.5) * h;
        el.style.transform = `translate(-50%, -100%) translate(${x}px, ${y}px)`;
        el.style.opacity = tmp.z < 1 ? '1' : '0';
      });
    };
    tick();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointermove', onMove);
      flyRef.current = null;
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const materials = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const material of materials) {
          const map = (material as THREE.MeshStandardMaterial).map;
          if (map) map.dispose();
          material.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
    // 장면은 한 번만 만든다. 바뀌는 값은 ref 로 읽는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 h-[360px] sm:h-[440px]">
      <div ref={mountRef} className="absolute inset-0" aria-hidden="true" />

      {(['payroll', 'insurance'] as DeskKey[]).map((desk) => {
        const s = staff[desk];
        const isActive = active === desk;
        return (
          <div
            key={desk}
            ref={(el) => {
              bubbleRefs.current[desk] = el;
            }}
            className="absolute left-0 top-0 pointer-events-none transition-opacity"
            style={{ transform: 'translate(-9999px, -9999px)' }}
          >
            <button
              type="button"
              onClick={() => onSelect(desk)}
              aria-pressed={isActive}
              aria-label={`${s.name} ${s.title} 업무 보기`}
              className={`pointer-events-auto block w-56 sm:w-64 text-left rounded-2xl border bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm transition ${
                isActive ? 'border-slate-900 ring-2 ring-slate-900/20' : hovered === desk ? 'border-slate-400' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-full ${desk === 'payroll' ? 'bg-blue-600' : 'bg-emerald-600'}`} />
                <span className="text-xs font-bold text-slate-900">{s.name}</span>
                <span className="text-[10px] text-slate-500">{s.title}</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-slate-700">{s.bubble}</p>
              <div className="mt-1.5 flex gap-1">
                {s.stats.map((st) => (
                  <span key={st.label} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                    {st.label} <b className="text-slate-900">{st.value}</b>
                  </span>
                ))}
              </div>
            </button>
            <div className="mx-auto h-0 w-0 border-x-8 border-t-8 border-x-transparent border-t-white/95" />
          </div>
        );
      })}

      <div className="pointer-events-none absolute bottom-2 left-3 rounded-md bg-white/80 px-2 py-1 text-[10px] text-slate-600">
        직원을 클릭하면 업무 화면이 열립니다 · 드래그로 시점 회전 · 휠로 확대
      </div>
    </div>
  );
};

export default Office3D;
