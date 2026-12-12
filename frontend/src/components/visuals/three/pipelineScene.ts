// 3D pipeline: nodes along a curved track with light packets flowing up to the furthest live node.
// Used for job processing (queued -> running -> saved) and for service health (each node one service).
import type * as THREE_NS from "three";

export type NodeState = "done" | "active" | "idle" | "error";

export interface PipelineScene {
  update(states: NodeState[], flow: boolean): void;
  dispose(): void;
}

const COLORS: Record<NodeState, number> = { done: 0x63ddc4, active: 0xf7cf88, idle: 0x2c5d5f, error: 0xee7a66 };
const PACKETS = 16;
const SPAN = 9;

export async function createPipelineScene(canvas: HTMLCanvasElement): Promise<PipelineScene | null> {
  const THREE = await import("three");
  let renderer: THREE_NS.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 3, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0xd8fff4, 0x0b2426, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(-3, 6, 5);
  scene.add(sun);

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const nodeGeo = new THREE.OctahedronGeometry(0.34, 0);
  const haloGeo = new THREE.TorusGeometry(0.52, 0.025, 8, 48);
  const packetGeo = new THREE.SphereGeometry(0.07, 12, 8);
  const packetMat = new THREE.MeshBasicMaterial({ color: 0xe4fff1 });
  const packets = new THREE.InstancedMesh(packetGeo, packetMat, PACKETS);
  scene.add(packets);
  const trackMat = new THREE.MeshStandardMaterial({ color: 0x3e8f8c, transparent: true, opacity: 0.55, roughness: 0.6 });

  let nodes: { mesh: THREE_NS.Mesh; halo: THREE_NS.Mesh; state: NodeState }[] = [];
  let track: THREE_NS.Mesh | null = null;
  let curve: THREE_NS.CatmullRomCurve3 | null = null;
  let reach = 0;
  let flow = false;
  let visible = true;
  let frame = 0;
  let clock = 0;
  const dummy = new THREE.Object3D();

  function layout(count: number) {
    nodes.forEach((n) => { scene.remove(n.mesh, n.halo); (n.mesh.material as THREE_NS.Material).dispose(); (n.halo.material as THREE_NS.Material).dispose(); });
    if (track) { scene.remove(track); track.geometry.dispose(); }
    const points = Array.from({ length: Math.max(count, 2) }, (_, i) => {
      const t = count > 1 ? i / (count - 1) : 0.5;
      return new THREE.Vector3(-SPAN / 2 + SPAN * t, Math.sin(t * Math.PI) * 0.35, Math.sin(t * Math.PI * 2) * 0.9);
    });
    curve = new THREE.CatmullRomCurve3(points);
    track = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 0.035, 8, false), trackMat);
    scene.add(track);
    nodes = points.slice(0, count).map((p) => {
      const mesh = new THREE.Mesh(nodeGeo, new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.15 }));
      const halo = new THREE.Mesh(haloGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5 }));
      mesh.position.copy(p);
      halo.position.copy(p);
      scene.add(mesh, halo);
      return { mesh, halo, state: "idle" as NodeState };
    });
  }

  function draw() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    renderer.setSize(rect.width, rect.height, false);
    camera.aspect = rect.width / rect.height;
    const dist = (SPAN * 0.62) / (Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
    camera.position.set(0, Math.max(dist, 4) * 0.45, Math.max(dist, 4));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();

    const pulse = reduced.matches ? 1 : 0.75 + 0.25 * Math.sin(clock * 4);
    nodes.forEach((n) => {
      const c = COLORS[n.state];
      (n.mesh.material as THREE_NS.MeshStandardMaterial).color.setHex(c);
      (n.mesh.material as THREE_NS.MeshStandardMaterial).emissive.setHex(n.state === "idle" ? 0 : c);
      (n.mesh.material as THREE_NS.MeshStandardMaterial).emissiveIntensity = n.state === "active" ? 0.6 * pulse : 0.25;
      (n.halo.material as THREE_NS.MeshBasicMaterial).color.setHex(c);
      (n.halo.material as THREE_NS.MeshBasicMaterial).opacity = n.state === "idle" ? 0.15 : n.state === "active" ? 0.75 * pulse : 0.45;
      n.mesh.rotation.y = reduced.matches ? 0.6 : clock * (n.state === "active" ? 1.6 : 0.4);
      n.halo.rotation.x = Math.PI / 2;
      n.halo.scale.setScalar(n.state === "active" ? 0.9 + 0.2 * pulse : 1);
    });

    packets.count = flow && curve && reach > 0 ? PACKETS : 0;
    for (let i = 0; i < packets.count; i++) {
      // Packets travel from the first node to the furthest live node and wrap.
      const t = (((clock * 0.12 + i / PACKETS) % 1) * reach);
      dummy.position.copy(curve!.getPointAt(Math.min(t, 1)));
      dummy.scale.setScalar(0.6 + 0.4 * Math.sin((i / PACKETS) * Math.PI));
      dummy.updateMatrix();
      packets.setMatrixAt(i, dummy.matrix);
    }
    packets.instanceMatrix.needsUpdate = true;
    renderer.render(scene, camera);
  }

  function loop() {
    frame = 0;
    if (!visible || document.hidden) return;
    clock += 1 / 60;
    draw();
    if (!reduced.matches) frame = requestAnimationFrame(loop);
  }
  const kick = () => { if (!frame) frame = requestAnimationFrame(loop); };

  const io = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; kick(); });
  io.observe(canvas);
  const ro = new ResizeObserver(() => draw());
  ro.observe(canvas);
  document.addEventListener("visibilitychange", kick);

  return {
    update(states, nextFlow) {
      if (states.length !== nodes.length) layout(states.length);
      states.forEach((s, i) => { nodes[i].state = s; });
      // Furthest node that is done or active, as a fraction of the track.
      const last = states.reduce((acc, s, i) => (s === "done" || s === "active" ? i : acc), -1);
      reach = states.length > 1 ? Math.max(0, last) / (states.length - 1) : last >= 0 ? 1 : 0;
      flow = nextFlow;
      draw();
      kick();
    },
    dispose() {
      cancelAnimationFrame(frame);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", kick);
      nodes.forEach((n) => { (n.mesh.material as THREE_NS.Material).dispose(); (n.halo.material as THREE_NS.Material).dispose(); });
      track?.geometry.dispose();
      [nodeGeo, haloGeo, packetGeo].forEach((g) => g.dispose());
      [packetMat, trackMat].forEach((m) => m.dispose());
      packets.dispose();
      renderer.dispose();
    },
  };
}
