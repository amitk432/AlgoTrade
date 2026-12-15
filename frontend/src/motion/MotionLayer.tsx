import { useRef } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { formatLike, parse } from "./countText";

gsap.registerPlugin(useGSAP, ScrollTrigger);
gsap.config({ nullTargetWarn: false });

/* One global motion layer for every page. It only animates transform/opacity on elements React already rendered,
   and never sets visibility/pointer-events, so every control (Stop, close, order, confirm) stays clickable mid-tween.
   Number tweens always land on the exact text React wrote. Reduced motion: nothing here runs. */

const NO_MOTION = ".confirm-dialog, [role='alertdialog'], .emergency-trigger, .estop-report, [data-no-motion]";
const HERO = ".g-hero";
const PANELS = ".g-panel, .g-kpi, .panel:not(.modal-dialog), .mode-bar, .workspace-views, .gold-views, .launch-tile, .market-tile, .protection-card";
const ITEMS = ":is(.kpis, .stats) > div, .g-strip > div";
const ROWS = "tbody > tr, .g-row";
const CHARTS = ".recharts-wrapper";
const COUNTERS = ":is(.kpis, .stats) dd, .hero-number, .g-count";
const MAX_BATCH = 48;

const seen = new WeakSet<Element>();
const running = new WeakMap<Text, gsap.core.Tween>();
const written = new WeakMap<Text, string>();
const shown = new WeakMap<Text, { v: number; pre: string }>();

function countTo(node: Text, prev: { v: number; pre: string } | undefined) {
  // Always stop a running count first: its onComplete would otherwise write a stale (or unmasked) value.
  running.get(node)?.kill();
  running.delete(node);
  const target = node.nodeValue ?? "";
  const p = parse(target);
  if (!p) return;
  shown.set(node, { v: p.value, pre: p.pre });
  // A changed prefix (e.g. "$" -> "-$") would show the wrong sign mid-tween: snap instead.
  if (prev && prev.pre !== p.pre) return;
  const from = prev?.v;
  const start = from ?? 0;
  if (start === p.value) return;
  const state = { v: start };
  running.set(node, gsap.to(state, {
    v: p.value,
    duration: from === undefined ? 1.1 : 0.7,
    ease: "expo.out",
    onUpdate() {
      const s = formatLike(p, state.v);
      written.set(node, s);
      node.nodeValue = s;
    },
    onComplete() {
      written.set(node, target);
      node.nodeValue = target;
      running.delete(node);
    },
  }));
}

function textNodes(root: Element) {
  const out: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const t = walk.currentNode as Text;
    if (t.nodeValue?.trim()) out.push(t);
  }
  return out;
}

function allowed(el: Element) {
  return !el.closest(NO_MOTION);
}

function collect(root: ParentNode, selector: string): HTMLElement[] {
  const list: HTMLElement[] = [];
  if (root instanceof HTMLElement && root.matches(selector)) list.push(root);
  root.querySelectorAll<HTMLElement>(selector).forEach((el) => list.push(el));
  // Each element enters once: the route effect and the live observer both see a freshly mounted page.
  const fresh = list.filter((el) => allowed(el) && !seen.has(el)).slice(0, MAX_BATCH);
  fresh.forEach((el) => seen.add(el));
  return fresh;
}

function inView(el: Element) {
  const r = el.getBoundingClientRect();
  return r.top < window.innerHeight && r.bottom > 0;
}

function enter(root: ParentNode, delay = 0) {
  // Hero: title un-blurs and rises, the wallet/hero card settles onto its stacked sheets.
  collect(root, HERO).forEach((hero) => {
    gsap.timeline({ delay, defaults: { ease: "expo.out" } })
      .fromTo(hero.querySelectorAll(".g-hero-kicker, h1, .g-hero-sub"), { opacity: 0, y: 28, filter: "blur(10px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: 1, stagger: 0.08, clearProps: "transform,opacity,filter" })
      .fromTo(hero.querySelectorAll(".g-hero-actions > *"), { opacity: 0, y: 16, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: 0.7, stagger: 0.06, ease: "back.out(1.7)", clearProps: "transform,opacity" }, 0.25)
      .fromTo(hero.querySelectorAll(".g-hero-card"), { opacity: 0, y: 40, rotationX: -18, transformPerspective: 900, transformOrigin: "50% 100%" }, { opacity: 1, y: 0, rotationX: 0, duration: 1.1, clearProps: "transform,opacity" }, 0.15);
  });

  const panels = collect(root, PANELS);
  const now = panels.filter(inView);
  const later = panels.filter((p) => !now.includes(p));
  // Reference motion: glass panels arrive soft and out of focus, then sharpen into place.
  gsap.fromTo(
    now,
    { opacity: 0, y: 26, scale: 0.98, filter: "blur(14px)" },
    { opacity: 1, y: 0, scale: 1, filter: "blur(0px)", duration: 0.8, ease: "power3.out", stagger: 0.05, delay: delay + 0.08, clearProps: "transform,opacity,filter" },
  );
  later.forEach((el) => {
    gsap.set(el, { opacity: 0, y: 50, scale: 0.97 });
    ScrollTrigger.create({
      trigger: el,
      start: "top 94%",
      once: true,
      onEnter: () => gsap.fromTo(el, { filter: "blur(12px)" }, { opacity: 1, y: 0, scale: 1, filter: "blur(0px)", duration: 0.8, ease: "power3.out", clearProps: "transform,opacity,filter" }),
    });
  });

  gsap.fromTo(
    collect(root, ITEMS),
    { opacity: 0, y: 18, scale: 0.94 },
    { opacity: 1, y: 0, scale: 1, duration: 0.7, ease: "back.out(1.6)", stagger: 0.045, delay: delay + 0.2, clearProps: "transform,opacity" },
  );

  gsap.fromTo(
    collect(root, ROWS).slice(0, 30),
    { opacity: 0, x: -22 },
    { opacity: 1, x: 0, duration: 0.55, ease: "power3.out", stagger: 0.035, delay: delay + 0.25, clearProps: "transform,opacity" },
  );

  // Small visuals draw themselves.
  collect(root, ".g-spark").forEach((svg) => {
    gsap.fromTo(svg.querySelector(".g-spark-line"), { strokeDasharray: 1, strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 1.6, ease: "power2.inOut", delay: delay + 0.3 });
    gsap.fromTo(svg.querySelector(".g-spark-area"), { opacity: 0 }, { opacity: 1, duration: 1, delay: delay + 0.9, clearProps: "opacity" });
    gsap.fromTo(svg.querySelector(".g-spark-dot"), { scale: 0, transformOrigin: "center", transformBox: "fill-box" }, { scale: 1, duration: 0.5, ease: "back.out(3)", delay: delay + 1.7, clearProps: "transform" });
  });
  collect(root, ".g-gauge").forEach((g) => {
    const fill = g.querySelector<SVGPathElement>(".g-gauge-fill");
    if (fill) gsap.from(fill, { strokeDasharray: `0 ${Math.PI * 34}`, duration: 1.5, ease: "power3.out", delay: delay + 0.3 });
    gsap.from(g.querySelectorAll(".g-gauge-tick"), { opacity: 0, duration: 0.3, stagger: 0.04, delay: delay + 0.2, clearProps: "opacity" });
  });
  collect(root, ".g-minibars, .g-thinbars-plot").forEach((bars) =>
    gsap.fromTo(bars.querySelectorAll("i"), { scaleY: 0, transformOrigin: "50% 100%" }, { scaleY: 1, duration: 0.9, ease: "expo.out", stagger: { amount: 0.6 }, delay: delay + 0.25, clearProps: "transform" }),
  );
  collect(root, ".g-hero-progress i, .g-progress i").forEach((bar) =>
    gsap.from(bar, { scaleX: 0, transformOrigin: "0 50%", duration: 1.2, ease: "power3.out", delay: delay + 0.45, clearProps: "transform" }),
  );
  collect(root, ".g-donut").forEach((d) =>
    gsap.from(d.querySelectorAll(".g-donut-seg"), { strokeDasharray: "0 999", duration: 1.2, ease: "power3.out", stagger: 0.12, delay: delay + 0.3, clearProps: "strokeDasharray" }),
  );
  collect(root, ".g-stack").forEach((st) =>
    gsap.from(st.querySelectorAll(".g-stack-bar i"), { scaleY: 0, transformOrigin: "50% 100%", duration: 0.8, ease: "back.out(1.4)", stagger: { amount: 0.7 }, delay: delay + 0.25, clearProps: "transform" }),
  );
  collect(root, ".g-segbar").forEach((bar) =>
    gsap.fromTo(bar.querySelectorAll("i.is-on"), { opacity: 0.15, scaleY: 0.4 }, { opacity: 1, scaleY: 1, duration: 0.35, stagger: 0.03, ease: "power2.out", delay: delay + 0.3, clearProps: "transform,opacity" }),
  );
  collect(root, ".g-ring").forEach((ring) => {
    const p = Number(getComputedStyle(ring).getPropertyValue("--p")) || 0;
    gsap.fromTo(ring, { "--p": 0 }, { "--p": p, duration: 1.3, ease: "power3.out", delay: delay + 0.4, clearProps: "--p" });
  });

  collect(root, CHARTS).forEach((chart) =>
    gsap.fromTo(chart, { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: 1.4, ease: "power4.inOut", delay: delay + 0.25, clearProps: "clipPath" }),
  );

  collect(root, COUNTERS).forEach((dd) => textNodes(dd).forEach((t) => countTo(t, undefined)));

  collect(root, ".modal-dialog, .g-menu").forEach((d) =>
    gsap.fromTo(d, { opacity: 0, scale: 0.94, y: 14, filter: "blur(6px)" }, { opacity: 1, scale: 1, y: 0, filter: "blur(0px)", duration: 0.32, ease: "back.out(1.8)", clearProps: "transform,opacity,filter" }),
  );
}

function placeIndicator(instant: boolean) {
  const dock = document.querySelector<HTMLElement>(".g-nav");
  const indicator = dock?.querySelector<HTMLElement>(".g-nav-indicator");
  if (!dock || !indicator) return;
  const active = dock.querySelector<HTMLElement>(".g-nav-link.is-active");
  if (!active) return void gsap.to(indicator, { opacity: 0, duration: 0.2 });
  // Layout offsets, not rects: rects include in-flight entrance transforms (links rise 14px on first load),
  // which parked the pill below its tab. Walk offsetParents because group triggers sit in a positioned wrapper.
  let x = 0, y = 0;
  for (let el: HTMLElement | null = active; el && el !== dock; el = el.offsetParent as HTMLElement | null) { x += el.offsetLeft; y += el.offsetTop; }
  const vars = { x, y, width: active.offsetWidth, height: active.offsetHeight, opacity: 1 };
  if (instant) gsap.set(indicator, vars);
  else gsap.to(indicator, { ...vars, duration: 0.45, ease: "power3.out" });
}

const MOTION_OK = "(prefers-reduced-motion: no-preference)";

/* Persistent layer: live-update observer, click ripple, ambient aurora. Its tweens are fire-and-forget
   (clearProps) and deliberately not recorded in a context, so an all-day session does not accumulate them. */
function usePersistentMotion() {
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add(MOTION_OK, () => {
      const dock = document.querySelector<HTMLElement>(".g-nav");
      if (dock && !dock.querySelector(".g-nav-indicator")) {
        const indicator = document.createElement("span");
        indicator.className = "g-nav-indicator";
        indicator.setAttribute("aria-hidden", "true");
        dock.prepend(indicator);
        dock.classList.add("has-nav-indicator");
        requestAnimationFrame(() => placeIndicator(true));
      }
      // Web fonts and responsive breakpoints change tab widths after first paint: follow them.
      void document.fonts?.ready.then(() => placeIndicator(true));
      const navResize = dock ? new ResizeObserver(() => placeIndicator(true)) : null;
      if (dock) navResize!.observe(dock);

      gsap.utils.toArray<HTMLElement>(".fx-aurora i").forEach((blob, i) => {
        gsap.to(blob, {
          x: () => gsap.utils.random(-18, 18) + "vw",
          y: () => gsap.utils.random(-14, 14) + "vh",
          scale: () => gsap.utils.random(0.8, 1.35),
          duration: 9 + i * 3,
          ease: "sine.inOut",
          repeat: -1,
          yoyo: true,
          repeatRefresh: true,
        });
      });

      let pending: Element[] = [];
      let raf = 0;
      const flush = () => {
        raf = 0;
        const roots = pending.filter((el) => el.isConnected && !pending.some((o) => o !== el && o.contains(el)));
        pending = [];
        roots.forEach((r) => enter(r));
      };
      const observer = new MutationObserver((records) => {
        for (const rec of records) {
          if (rec.type === "characterData") {
            const node = rec.target as Text;
            if (written.get(node) === node.nodeValue) continue;
            const host = node.parentElement;
            if (!host || !allowed(host)) continue;
            const prev = shown.get(node) ?? (() => {
              const o = parse(rec.oldValue ?? "");
              return o ? { v: o.value, pre: o.pre } : undefined;
            })();
            if (host.closest(COUNTERS)) countTo(node, prev);
            const cell = host.closest("td");
            const next = parse(node.nodeValue ?? "");
            if (cell && prev && next && next.value !== prev.v) {
              gsap.fromTo(
                cell,
                { backgroundColor: next.value > prev.v ? "var(--gain-soft)" : "var(--loss-soft)" },
                { backgroundColor: "rgba(0,0,0,0)", duration: 1.4, ease: "power2.out", clearProps: "backgroundColor" },
              );
              shown.set(node, { v: next.value, pre: next.pre });
            }
            continue;
          }
          rec.addedNodes.forEach((n) => {
            if (n instanceof Element) {
              if (!n.matches(".g-nav-indicator, .fx-ripple")) pending.push(n);
            } else if (n instanceof Text && n.parentElement?.closest(COUNTERS)) {
              countTo(n, shown.get(n));
            }
          });
        }
        if (pending.length && !raf) raf = requestAnimationFrame(flush);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });

      const onDown = (e: PointerEvent) => {
        if (!(e.target as Element).closest("button, .button, .g-nav-link, .g-row")) return;
        const ring = document.createElement("span");
        ring.className = "fx-ripple";
        ring.style.left = `${e.clientX}px`;
        ring.style.top = `${e.clientY}px`;
        document.body.appendChild(ring);
        gsap.fromTo(ring, { scale: 0.5, opacity: 1 }, { scale: 7, opacity: 0, duration: 0.7, ease: "power2.out", onComplete: () => ring.remove() });
      };

      const onResize = () => placeIndicator(true);
      window.addEventListener("pointerdown", onDown, { passive: true });
      window.addEventListener("resize", onResize);

      return () => {
        observer.disconnect();
        navResize?.disconnect();
        if (raf) cancelAnimationFrame(raf);
        window.removeEventListener("pointerdown", onDown);
        window.removeEventListener("resize", onResize);
        dock?.querySelector(".g-nav-indicator")?.remove();
        dock?.classList.remove("has-nav-indicator");
      };
    });
    return () => mm.revert();
  });
}

export function MotionLayer() {
  const location = useLocation();
  const first = useRef(true);
  usePersistentMotion();

  // Per route: intro (first load) or curtain transition, then the page's own entrance. Reverted on the next route.
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const main = document.getElementById("workspace");
        if (!main) return;
        ScrollTrigger.getAll().forEach((t) => !(t.trigger as Element | undefined)?.isConnected && t.kill());
        if (first.current) {
          first.current = false;
          // The logo animates itself in CSS. The controls (Stop, mode, account) never move: only nav links perform.
          gsap.timeline({ defaults: { ease: "expo.out" } })
            .from(".fx-aurora", { opacity: 0, duration: 2.4, ease: "power2.out" }, 0)
            .from(".g-top", { y: -24, opacity: 0, scale: 0.98, duration: 0.9, clearProps: "transform,opacity" }, 0)
            .from(".g-nav-link", { y: 14, opacity: 0, stagger: 0.05, duration: 0.6, ease: "back.out(2)", clearProps: "transform,opacity" }, 0.25);
          enter(main, 0.3);
        } else {
          gsap.timeline()
            .fromTo(".fx-progress", { scaleX: 0, opacity: 1 }, { scaleX: 1, duration: 0.5, ease: "power3.inOut" })
            .to(".fx-progress", { opacity: 0, duration: 0.25 });
          // The new page dissolves from a heavy blur into focus (reference route transition).
          gsap.fromTo(main, { filter: "blur(22px)", opacity: 0.4 }, { filter: "blur(0px)", opacity: 1, duration: 0.6, ease: "power2.out", clearProps: "filter,opacity" });
          enter(main, 0.12);
        }
        // Not recorded: the indicator should slide from the old tab, not snap back on revert.
        requestAnimationFrame(() => placeIndicator(false));
      });
      return () => mm.revert();
    },
    { dependencies: [location.pathname, location.search], revertOnUpdate: true },
  );

  return createPortal(
    <>
      <div className="fx-aurora" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <div className="fx-progress" aria-hidden="true" />
    </>,
    document.body,
  );
}
