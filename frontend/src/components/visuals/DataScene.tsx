import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Icon } from "../ui/Icon";

export interface ScenePoint {
  label: string;
  value: number;
  reference?: number | null;
  detail?: string;
}

interface DataSceneProps {
  title: string;
  description: string;
  points: ScenePoint[];
  format: (value: number) => string;
  referenceLabel?: string;
  baseline?: "zero" | "range";
  playback?: boolean;
  autoLoop?: boolean;
}

type Vertex = [number, number];

const MAX_COLUMNS = 54;

function sample(points: ScenePoint[], selected: number) {
  const count = Math.min(points.length, MAX_COLUMNS);
  const indices = Array.from({ length: count }, (_, i) =>
    Math.round(i * (points.length - 1) / Math.max(1, count - 1)),
  );
  if (points.length > MAX_COLUMNS && !indices.includes(selected)) {
    const closest = indices.slice(1, -1).reduce((best, index) =>
      Math.abs(index - selected) < Math.abs(best - selected) ? index : best,
    );
    indices[indices.indexOf(closest)] = selected;
    indices.sort((a, b) => a - b);
  }
  return indices.map((index) => ({ ...points[index], index }));
}

function drawScene(
  canvas: HTMLCanvasElement,
  points: ScenePoint[],
  selected: number,
  baseline: DataSceneProps["baseline"],
) {
  const { width, height } = canvas.getBoundingClientRect();
  const context = canvas.getContext("2d");
  if (!context || width < 1 || height < 1) return;
  const ctx = context;

  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  ctx.scale(pixelRatio, pixelRatio);

  function polygon(vertices: Vertex[], fill?: string | CanvasGradient, stroke?: string) {
    ctx.beginPath();
    vertices.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    if (fill) {
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  const rendered = sample(points, selected);
  let low = Infinity;
  let high = -Infinity;
  for (const { value, reference } of points) {
    low = Math.min(low, value);
    high = Math.max(high, value);
    if (reference != null && Number.isFinite(reference)) {
      low = Math.min(low, reference);
      high = Math.max(high, reference);
    }
  }
  const spread = high - low || Math.abs(high) * 0.05 || 1;
  const minimum = baseline === "zero" ? Math.min(0, low) : low - spread * 0.08;
  const maximum = baseline === "zero" ? Math.max(0, high) : high + spread * 0.08;
  const span = maximum - minimum || 1;
  const depth = Math.min(width * 0.13, 100);
  const left = width < 460 ? 20 : 31;
  const right = width - depth - 24;
  const top = Math.min(28, height * 0.15);
  const bottom = height - Math.min(30, height * 0.13);
  const depthY = Math.min(29, depth * 0.36, height * 0.13);
  const step = (right - left) / Math.max(rendered.length, 1);
  const center = (index: number) => left + step / 2 +
    (right - left - step) * index / Math.max(points.length - 1, 1);
  const barWidth = Math.min(26, step * 0.67);
  const extrusion = Math.min(13, Math.max(2, step * 0.31));
  const floor = (value: number) => bottom - (value - minimum) / span * (bottom - top - depthY);
  const base = floor(baseline === "zero" ? 0 : minimum);
  const grid = "rgba(134, 181, 186, .23)";

  for (let i = 0; i <= 4; i++) {
    const y = top + (bottom - top) * i / 4;
    polygon([[left, y], [left + depth, y - depthY], [right + depth, y - depthY]], undefined, grid);
  }

  const plane = ctx.createLinearGradient(0, base - depthY, 0, base + 12);
  plane.addColorStop(0, "rgba(83, 156, 159, .05)");
  plane.addColorStop(1, "rgba(83, 156, 159, .24)");
  const floorOutline: Vertex[] = [[left, base], [left + depth, base - depthY], [right + depth, base - depthY], [right, base], [left, base]];
  polygon(floorOutline, plane, grid);
  for (let i = 1; i < 12; i++) {
    const x = left + (right - left) * i / 12;
    polygon([[x, base], [x + depth, base - depthY]], undefined, grid);
  }
  polygon([[left, base], [right, base]], undefined, "rgba(181, 232, 225, .57)");

  rendered.forEach(({ value, index }) => {
    const x = center(index) - barWidth / 2;
    const y = floor(value);
    const isLoss = baseline === "zero" && value < 0;
    const active = index === selected;
    const alpha = active ? 1 : index <= selected ? 0.82 : 0.36;
    const face = isLoss ? "238, 122, 102" : "99, 221, 196";
    const side = isLoss ? "159, 66, 56" : "44, 143, 139";
    const cap = isLoss ? "255, 187, 156" : "192, 255, 224";
    const end = y === base ? y - 1 : y;
    const offset = extrusion * 0.57;
    const front = ctx.createLinearGradient(0, Math.min(base, end), 0, Math.max(base, end));
    front.addColorStop(0, `rgba(${face}, ${alpha})`);
    front.addColorStop(1, `rgba(${side}, ${alpha})`);

    if (active) {
      ctx.setLineDash([3, 5]);
      polygon([[x + barWidth / 2, 12], [x + barWidth / 2, height - 9]], undefined, "rgba(228, 255, 241, .54)");
      ctx.setLineDash([]);
    }
    polygon([[x + barWidth, base], [x + barWidth + extrusion, base - offset], [x + barWidth + extrusion, end - offset], [x + barWidth, end]], `rgba(${side}, ${alpha})`);
    polygon([[x, base], [x + barWidth, base], [x + barWidth, end], [x, end]], front);
    polygon([[x, end], [x + barWidth, end], [x + barWidth + extrusion, end - offset], [x + extrusion, end - offset]], `rgba(${cap}, ${alpha})`);
  });

  let previous: Vertex | undefined;
  ctx.setLineDash([4, 4]);
  rendered.forEach((point) => {
    if (point.reference == null || !Number.isFinite(point.reference)) {
      previous = undefined;
      return;
    }
    const vertex: Vertex = [center(point.index), floor(point.reference)];
    if (previous) polygon([previous, vertex], undefined, "#f7cf88");
    previous = vertex;
  });
  ctx.setLineDash([]);
}

export function DataScene({ title, description, points, format, referenceLabel, baseline = "zero", playback = true, autoLoop = false }: DataSceneProps) {
  const id = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const values = useMemo(() => points.filter(({ value }) => Number.isFinite(value)), [points]);
  const lastIndex = Math.max(0, values.length - 1);
  const [position, setPosition] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const selected = position === null ? lastIndex : Math.min(position, lastIndex);
  const current = values[selected];

  useEffect(() => {
    if (!autoLoop || lastIndex === 0) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;

    function syncLoop() {
      window.clearInterval(timer);
      if (reducedMotion.matches) {
        setPosition(null);
        return;
      }
      if (document.hidden) return;
      timer = window.setInterval(() => {
        setPosition((previous) => ((previous ?? lastIndex) + 1) % (lastIndex + 1));
      }, 420);
    }

    syncLoop();
    reducedMotion.addEventListener("change", syncLoop);
    document.addEventListener("visibilitychange", syncLoop);
    return () => {
      window.clearInterval(timer);
      reducedMotion.removeEventListener("change", syncLoop);
      document.removeEventListener("visibilitychange", syncLoop);
    };
  }, [autoLoop, lastIndex]);

  useEffect(() => {
    if (!playing) return;
    const step = Math.max(1, Math.ceil(lastIndex / 80));
    const interval = window.setInterval(() => {
      setPosition((previous) => Math.min((previous ?? 0) + step, lastIndex));
    }, 95);
    return () => window.clearInterval(interval);
  }, [lastIndex, playing]);

  useEffect(() => {
    if (selected === lastIndex && playing) setPlaying(false);
  }, [lastIndex, playing, selected]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !values.length) return;
    const repaint = () => drawScene(element, values, selected, baseline);
    const observer = new ResizeObserver(repaint);
    observer.observe(element);
    repaint();
    return () => observer.disconnect();
  }, [baseline, selected, values]);

  if (!current) return null;

  function jump(index: number | null) {
    setPlaying(false);
    setPosition(index);
  }

  return (
    <section className="spatial-data" aria-labelledby={id}>
      <header className="spatial-data-head">
        <div>
          <h2 id={id}>{title}</h2>
          <p>{description}</p>
        </div>
        <div className="spatial-readout">
          <span>{current.label}</span>
          <strong data-negative={(baseline === "zero" && current.value < 0) || undefined}>{format(current.value)}</strong>
          {current.detail && <span>{current.detail}</span>}
          {referenceLabel && current.reference != null && Number.isFinite(current.reference) && (
            <span className="spatial-reference">{referenceLabel} {format(current.reference)}</span>
          )}
        </div>
      </header>
      <canvas ref={canvas} className="spatial-canvas" aria-hidden="true" />
      <div className="spatial-axis" aria-hidden="true">
        <span>{values[0].label}</span>
        {values.length > MAX_COLUMNS && <span>{MAX_COLUMNS} of {values.length} records plotted</span>}
        <span>{values[lastIndex].label}</span>
      </div>
      {lastIndex > 0 && !autoLoop && (
        <div className="spatial-controls" data-playback={playback}>
          {playback && <button
            type="button" className="secondary" aria-label={playing ? "Pause playback" : "Play timeline"}
            onClick={() => {
              if (playing) setPlaying(false);
              else {
                if (selected === lastIndex) setPosition(0);
                setPlaying(true);
              }
            }}
          >
            <Icon name={playing ? "pause" : "play"} width="15" height="15" />
            {playing ? "Pause" : "Play"}
          </button>}
          <input
            type="range" min="0" max={lastIndex} value={selected}
            aria-label={`${title} ${playback ? "timeline" : "selection"}`} aria-valuetext={`${current.label}, ${format(current.value)}`}
            onChange={(event) => jump(Number(event.target.value))}
          />
          {playback && <button type="button" className="secondary" onClick={() => jump(null)} disabled={position === null && !playing}>Latest</button>}
        </div>
      )}
    </section>
  );
}
