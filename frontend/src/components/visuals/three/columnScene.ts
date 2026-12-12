// WebGL renderer for DataScene: extruded 3D columns on a lit floor, a dashed reference line, a beam on the
// selected record, grow-in animation and drag-to-orbit. Loaded lazily (three is ~150 KB gzip) and only used
// when WebGL works; DataScene keeps its 2D canvas as the fallback.
import type * as THREE_NS from "three";

export interface ColumnPoint {
  value: number;
  reference?: number | null;
  index: number;
}

export interface ColumnScene {
  update(points: ColumnPoint[], total: number, selected: number, baseline: "zero" | "range"): void;
  dispose(): void;
}

const WIDTH = 10;
const HEIGHT = 3.4;
const DEPTH = 0.9;
const GAIN = { face: 0x63ddc4, dim: 0x2c8f8b };
const LOSS = { face: 0xee7a66, dim: 0x9f4238 };
const SELECTED = 0xe4fff1;

export async function createColumnScene(canvas: HTMLCanvasElement): Promise<ColumnScene | null> {
  const THREE = await import("three");
  let renderer: THREE_NS.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  } catch {
    return null; // no WebGL (old GPU, disabled, headless): the caller keeps the 2D drawing
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 2, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0xd8fff4, 0x0b2426, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-4, 8, 6);
  scene.add(sun);

  const floorMat = new THREE.MeshStandardMaterial({ color: 0x539c9f, transparent: true, opacity: 0.16, roughness: 1 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH + 0.8, DEPTH * 3), floorMat);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const grid = new THREE.GridHelper(WIDTH + 0.8, 24, 0x86b5ba, 0x86b5ba);
  (grid.material as THREE_NS.Material).transparent = true;
  (grid.material as THREE_NS.Material).opacity = 0.18;
  grid.scale.z = (DEPTH * 3) / (WIDTH + 0.8);
  scene.add(grid);

  const box = new THREE.BoxGeometry(1, 1, DEPTH);
  box.translate(0, 0.5, 0); // grow from the base upward
  const barMat = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 });
  let bars: THREE_NS.InstancedMesh | null = null;

  const beam = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, HEIGHT * 1.25, 0.025),
    new THREE.MeshBasicMaterial({ color: SELECTED, transparent: true, opacity: 0.55 }),
  );
  scene.add(beam);

  const refMat = new THREE.LineDashedMaterial({ color: 0xf7cf88, dashSize: 0.14, gapSize: 0.1 });
  let refLine: THREE_NS.Line | null = null;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let targets: { x: number; base: number; h: number; c: number }[] = [];
  let grow = 1; // 0 -> 1 grow-in progress
  let yaw = -0.32;
  let drag: { x: number; yaw: number } | null = null;
  let visible = true;
  let frame = 0;
  let width = 0;
  let height = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    if (rect.width !== width || rect.height !== height) {
      width = rect.width;
      height = rect.height;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
    }
    return true;
  }

  function placeCamera() {
    // Fit the scene width into the view, then orbit around the floor centre.
    const fit = (WIDTH * 0.56) / (Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
    const dist = Math.max(fit, HEIGHT * 2.4);
    camera.position.set(Math.sin(yaw) * dist, HEIGHT * 0.5 + dist * 0.32, Math.cos(yaw) * dist);
    camera.lookAt(0, HEIGHT * 0.5, 0);
    camera.updateProjectionMatrix();
  }

  function applyBars() {
    if (!bars) return;
    const t = 1 - (1 - grow) ** 3; // ease-out
    targets.forEach((b, i) => {
      const h = Math.max(0.02, Math.abs(b.h) * t);
      dummy.position.set(b.x, b.h < 0 ? b.base - h : b.base, 0);
      dummy.scale.set(Math.max(0.05, (WIDTH / Math.max(targets.length, 1)) * 0.62), h, 1);
      dummy.updateMatrix();
      bars!.setMatrixAt(i, dummy.matrix);
      bars!.setColorAt(i, color.setHex(b.c));
    });
    bars.instanceMatrix.needsUpdate = true;
    if (bars.instanceColor) bars.instanceColor.needsUpdate = true;
  }

  function draw() {
    if (!resize()) return;
    placeCamera();
    applyBars();
    renderer.render(scene, camera);
  }

  function loop() {
    frame = 0;
    if (!visible || document.hidden) return;
    let more = false;
    if (grow < 1) {
      grow = Math.min(1, grow + 0.045);
      more = true;
    }
    if (!drag && !reduced.matches) {
      yaw += 0.0015; // slow drift keeps the depth readable without a distracting spin
      if (yaw > -0.12) yaw = -0.6;
      more = true;
    }
    draw();
    if (more || drag) frame = requestAnimationFrame(loop);
  }
  const kick = () => { if (!frame) frame = requestAnimationFrame(loop); };

  const onDown = (e: PointerEvent) => {
    drag = { x: e.clientX, yaw };
    canvas.setPointerCapture(e.pointerId);
    kick();
  };
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    yaw = Math.max(-1.0, Math.min(0.5, drag.yaw - (e.clientX - drag.x) * 0.006));
    kick();
  };
  const onUp = () => { drag = null; kick(); };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);

  const io = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; kick(); });
  io.observe(canvas);
  const ro = new ResizeObserver(() => draw());
  ro.observe(canvas);
  document.addEventListener("visibilitychange", kick);

  let lastKey = "";
  return {
    update(points, total, selected, baseline) {
      let low = Infinity;
      let high = -Infinity;
      for (const p of points) {
        low = Math.min(low, p.value, p.reference ?? p.value);
        high = Math.max(high, p.value, p.reference ?? p.value);
      }
      const spread = high - low || Math.abs(high) * 0.05 || 1;
      const min = baseline === "zero" ? Math.min(0, low) : low - spread * 0.08;
      const max = baseline === "zero" ? Math.max(0, high) : high + spread * 0.08;
      const y = (v: number) => ((v - min) / (max - min || 1)) * HEIGHT;
      const x = (index: number) => -WIDTH / 2 + (WIDTH * (index + 0.5)) / Math.max(total, 1);
      const base = baseline === "zero" ? y(0) : 0;

      targets = points.map((p) => {
        const loss = baseline === "zero" && p.value < 0;
        const tone = loss ? LOSS : GAIN;
        return {
          x: x(p.index),
          base,
          h: y(p.value) - base,
          c: p.index === selected ? SELECTED : p.index <= selected ? tone.face : tone.dim,
        };
      });
      if (!bars || bars.count !== targets.length) {
        if (bars) { scene.remove(bars); bars.dispose(); }
        bars = new THREE.InstancedMesh(box, barMat, Math.max(targets.length, 1));
        bars.count = targets.length;
        scene.add(bars);
      }
      floor.position.y = base - 0.001;
      grid.position.y = base;

      const sel = points.find((p) => p.index === selected);
      beam.visible = Boolean(sel);
      if (sel) beam.position.set(x(sel.index), HEIGHT * 0.6, 0);

      const refs = points.filter((p) => p.reference != null && Number.isFinite(p.reference));
      if (refLine) { scene.remove(refLine); refLine.geometry.dispose(); refLine = null; }
      if (refs.length > 1) {
        const geo = new THREE.BufferGeometry().setFromPoints(
          refs.map((p) => new THREE.Vector3(x(p.index), y(p.reference as number), DEPTH * 0.7)),
        );
        refLine = new THREE.Line(geo, refMat);
        refLine.computeLineDistances();
        scene.add(refLine);
      }

      // New data set (not just a moved selection): replay the grow-in.
      const key = `${total}:${points.length}:${points[0]?.value}:${points[points.length - 1]?.value}`;
      if (key !== lastKey) {
        lastKey = key;
        grow = reduced.matches ? 1 : 0;
      }
      draw();
      kick();
    },
    dispose() {
      cancelAnimationFrame(frame);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", kick);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      bars?.dispose();
      refLine?.geometry.dispose();
      box.dispose();
      barMat.dispose();
      floorMat.dispose();
      refMat.dispose();
      renderer.dispose();
    },
  };
}
