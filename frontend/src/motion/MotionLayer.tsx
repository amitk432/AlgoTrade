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
const PANELS = ".panel:not(.modal-dialog), .mode-bar, .workspace-views, .gold-views";
const ITEMS = ":is(.kpis, .stats) > div";
const ROWS = "tbody > tr";
const CHARTS = ".recharts-wrapper";
const COUNTERS = ":is(.kpis, .stats) dd, .hero-number";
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
  const panels = collect(root, PANELS);
  const now = panels.filter(inView);
  const later = panels.filter((p) => !now.includes(p));
  gsap.fromTo(
    now,
    { opacity: 0, y: 42, rotationX: -14, scale: 0.97, transformPerspective: 900, transformOrigin: "50% 0%" },
    { opacity: 1, y: 0, rotationX: 0, scale: 1, duration: 0.85, ease: "expo.out", stagger: 0.07, delay, clearProps: "transform,opacity" },
  );
  later.forEach((el) => {
    gsap.set(el, { opacity: 0, y: 60, scale: 0.96 });
    ScrollTrigger.create({
      trigger: el,
      start: "top 92%",
      once: true,
      onEnter: () => gsap.to(el, { opacity: 1, y: 0, scale: 1, duration: 0.9, ease: "expo.out", clearProps: "transform,opacity" }),
    });
  });

  gsap.fromTo(
    collect(root, ITEMS),
    { opacity: 0, y: 24, rotationY: -35, transformPerspective: 700 },
    { opacity: 1, y: 0, rotationY: 0, duration: 0.8, ease: "back.out(1.6)", stagger: 0.05, delay: delay + 0.15, clearProps: "transform,opacity" },
  );

  gsap.fromTo(
    collect(root, ROWS).slice(0, 30),
    { opacity: 0, x: -28 },
    { opacity: 1, x: 0, duration: 0.5, ease: "power3.out", stagger: 0.025, delay: delay + 0.2, clearProps: "transform,opacity" },
  );

  collect(root, CHARTS).forEach((chart) =>
    gsap.fromTo(chart, { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: 1.4, ease: "power4.inOut", delay: delay + 0.25, clearProps: "clipPath" }),
  );

  collect(root, COUNTERS).forEach((dd) => textNodes(dd).forEach((t) => countTo(t, undefined)));

  collect(root, ".modal-dialog").forEach((d) =>
    gsap.fromTo(d, { opacity: 0, scale: 0.92, y: 20 }, { opacity: 1, scale: 1, y: 0, duration: 0.28, ease: "back.out(1.8)", clearProps: "transform,opacity" }),
  );
}

function placeIndicator(instant: boolean) {
  const dock = document.querySelector<HTMLElement>(".workspace-dock-inner");
  const indicator = dock?.querySelector<HTMLElement>(".dock-indicator");
  if (!dock || !indicator) return;
  const active = dock.querySelector<HTMLElement>(".dock-tab[aria-current='page']");
  if (!active) return void gsap.to(indicator, { opacity: 0, duration: 0.2 });
  const vars = { x: active.offsetLeft, y: active.offsetTop, width: active.offsetWidth, height: active.offsetHeight, opacity: 1 };
  if (instant) gsap.set(indicator, vars);
  else gsap.to(indicator, { ...vars, duration: 0.6, ease: "elastic.out(1, 0.75)" });
}

const MOTION_OK = "(prefers-reduced-motion: no-preference)";

/* Persistent layer: live-update observer, pointer effects, ambient aurora. Its tweens are fire-and-forget
   (clearProps) and deliberately not recorded in a context, so an all-day session does not accumulate them. */
function usePersistentMotion() {
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add(MOTION_OK, () => {
      const dock = document.querySelector<HTMLElement>(".workspace-dock-inner");
      if (dock && !dock.querySelector(".dock-indicator")) {
        const indicator = document.createElement("span");
        indicator.className = "dock-indicator";
        indicator.setAttribute("aria-hidden", "true");
        dock.prepend(indicator);
        dock.classList.add("has-dock-indicator");
        requestAnimationFrame(() => placeIndicator(true));
      }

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
              if (!n.matches(".dock-indicator, .fx-ripple")) pending.push(n);
            } else if (n instanceof Text && n.parentElement?.closest(COUNTERS)) {
              countTo(n, shown.get(n));
            }
          });
        }
        if (pending.length && !raf) raf = requestAnimationFrame(flush);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });

      const cursor = document.querySelector<HTMLElement>(".fx-cursor");
      const cx = cursor ? gsap.quickTo(cursor, "x", { duration: 0.6, ease: "power3" }) : null;
      const cy = cursor ? gsap.quickTo(cursor, "y", { duration: 0.6, ease: "power3" }) : null;
      let tilted: HTMLElement | null = null;
      let magnet: HTMLElement | null = null;

      const onMove = (e: PointerEvent) => {
        if (e.pointerType !== "mouse") return;
        if (cursor && cx && cy) {
          cx(e.clientX);
          cy(e.clientY);
          if (cursor.style.opacity !== "1") cursor.style.opacity = "1";
        }
        const target = e.target as Element;
        const panel = target.closest<HTMLElement>(".terminal-main .panel:not(.modal-dialog)");
        if (panel) {
          const r = panel.getBoundingClientRect();
          panel.style.setProperty("--mx", `${e.clientX - r.left}px`);
          panel.style.setProperty("--my", `${e.clientY - r.top}px`);
        }

        const tile = target.closest<HTMLElement>(".terminal-main :is(.kpis, .stats) > div");
        if (tilted && tilted !== tile) {
          gsap.to(tilted, { rotationX: 0, rotationY: 0, scale: 1, duration: 0.6, ease: "elastic.out(1, 0.5)", clearProps: "transform" });
          tilted = null;
        }
        if (tile && allowed(tile)) {
          const r = tile.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width - 0.5;
          const py = (e.clientY - r.top) / r.height - 0.5;
          gsap.to(tile, { rotationY: px * 14, rotationX: -py * 14, scale: 1.035, transformPerspective: 600, duration: 0.4, ease: "power2.out" });
          tilted = tile;
        }

        const mag = target.closest<HTMLElement>(".dock-tab, .terminal-logo");
        if (magnet && magnet !== mag) {
          gsap.to(magnet, { x: 0, y: 0, duration: 0.7, ease: "elastic.out(1, 0.4)", clearProps: "transform" });
          magnet = null;
        }
        if (mag) {
          const r = mag.getBoundingClientRect();
          gsap.to(mag, { x: (e.clientX - r.left - r.width / 2) * 0.25, y: (e.clientY - r.top - r.height / 2) * 0.35, duration: 0.3, ease: "power2.out" });
          magnet = mag;
        }
      };

      const onDown = (e: PointerEvent) => {
        if (!(e.target as Element).closest("button, .button, a.dock-tab")) return;
        const ring = document.createElement("span");
        ring.className = "fx-ripple";
        ring.style.left = `${e.clientX}px`;
        ring.style.top = `${e.clientY}px`;
        document.body.appendChild(ring);
        gsap.fromTo(ring, { scale: 0.4, opacity: 0.9 }, { scale: 5, opacity: 0, duration: 0.6, ease: "power2.out", onComplete: () => ring.remove() });
      };

      const onResize = () => placeIndicator(true);
      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerdown", onDown, { passive: true });
      window.addEventListener("resize", onResize);

      return () => {
        observer.disconnect();
        if (raf) cancelAnimationFrame(raf);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerdown", onDown);
        window.removeEventListener("resize", onResize);
        dock?.querySelector(".dock-indicator")?.remove();
        dock?.classList.remove("has-dock-indicator");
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
          gsap.timeline({ defaults: { ease: "expo.out" } })
            // The chrome (Stop, mode, account) never moves: only the logo and dock tabs perform.
            .from(".terminal-logo-mark", { rotation: -540, scale: 0, duration: 1.2, ease: "back.out(1.4)", clearProps: "transform" }, 0.1)
            .from(".terminal-logo-text > *", { x: -30, opacity: 0, stagger: 0.08, duration: 0.7, clearProps: "transform,opacity" }, 0.25)
            .from(".dock-tab", { y: 26, opacity: 0, stagger: 0.04, duration: 0.6, ease: "back.out(2)", clearProps: "transform,opacity" }, 0.3)
            .from(".fx-aurora", { opacity: 0, duration: 2.2, ease: "power2.out" }, 0);
          enter(main, 0.35);
        } else {
          gsap.timeline()
            .fromTo(".fx-progress", { scaleX: 0, opacity: 1 }, { scaleX: 1, duration: 0.55, ease: "power3.inOut" })
            .to(".fx-progress", { opacity: 0, duration: 0.3 })
            .fromTo(".fx-curtain", { scaleX: 0, transformOrigin: "left center", opacity: 0.9 }, { scaleX: 1, duration: 0.28, ease: "power3.in" }, 0)
            .set(".fx-curtain", { transformOrigin: "right center" }, 0.28)
            .to(".fx-curtain", { scaleX: 0, duration: 0.42, ease: "power3.out" }, 0.28);
          enter(main, 0.18);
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
      <div className="fx-cursor" aria-hidden="true" />
      <div className="fx-curtain" aria-hidden="true" />
      <div className="fx-progress" aria-hidden="true" />
    </>,
    document.body,
  );
}
