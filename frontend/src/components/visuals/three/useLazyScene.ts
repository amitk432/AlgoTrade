import { useEffect, useRef, useState } from "react";

/** Loads a WebGL scene module only when `watch` nears the viewport; returns null until ready (or if WebGL fails). */
export function useLazyScene<T extends { dispose(): void }>(
  load: (canvas: HTMLCanvasElement) => Promise<T | null>,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const watch = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<T | null>(null);
  const loader = useRef(load);

  useEffect(() => {
    const element = canvas.current;
    const target = watch.current;
    if (!element || !target) return;
    let created: T | null = null;
    let cancelled = false;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      loader.current(element)
        .then((s) => {
          if (cancelled) s?.dispose();
          else { created = s; setScene(s); }
        })
        .catch(() => undefined); // chunk or WebGL failure: callers keep their non-WebGL rendering
    }, { rootMargin: "200px" });
    io.observe(target);
    return () => {
      cancelled = true;
      io.disconnect();
      created?.dispose();
    };
  }, []);

  return { canvas, watch, scene };
}
