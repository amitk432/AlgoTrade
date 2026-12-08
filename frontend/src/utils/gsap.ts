/* ============================================================================
   Delta Research Terminal — GSAP Utilities
   Motion.dev best practices for React
   ============================================================================ */

import React from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';

// Register plugins
if (typeof window !== 'undefined') {
  gsap.registerPlugin(ScrollTrigger);
}

/* ============================================================================
   REDUCED MOTION GUARD
   ============================================================================ */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function animateIfAllowed<T>(
  animationFn: () => gsap.core.Tween | Promise<T>,
  fallbackFn?: () => T | Promise<T>
): gsap.core.Tween | Promise<T> {
  if (prefersReducedMotion()) {
    return fallbackFn ? Promise.resolve(fallbackFn()) : Promise.resolve() as any;
  }
  return animationFn();
}

/* ============================================================================
   COMMON ANIMATION PATTERNS
   ============================================================================ */

/**
 * Fade in up — staggered entrance for lists/grids
 */
export function fadeInUp(
  elements: gsap.TweenTarget,
  options: {
    stagger?: number;
    delay?: number;
    duration?: number;
    ease?: string;
    from?: 'start' | 'center' | 'end';
    grid?: 'auto' | [number, number];
  } = {}
): gsap.core.Tween {
  const {
    stagger = 0.06,
    delay = 0,
    duration = 0.4,
    ease = 'power2.out',
    from = 'start',
    grid = 'auto',
  } = options;

  return gsap.from(elements, {
    opacity: 0,
    y: 16,
    duration,
    stagger: { each: stagger, from, grid },
    delay,
    ease,
  });
}

/**
 * Fade in scale — for modals, cards, panels
 */
export function fadeInScale(
  element: gsap.TweenTarget,
  options: { duration?: number; delay?: number; scale?: number } = {}
): gsap.core.Tween {
  const { duration = 0.3, delay = 0, scale = 0.96 } = options;

  return gsap.from(element, {
    opacity: 0,
    scale,
    duration,
    delay,
    ease: 'power2.out',
  });
}

/**
 * Slide in from right — for slideover panels
 */
export function slideInRight(
  element: gsap.TweenTarget,
  options: { duration?: number; delay?: number } = {}
): gsap.core.Tween {
  const { duration = 0.35, delay = 0 } = options;

  return gsap.from(element, {
    x: '100%',
    opacity: 0,
    duration,
    delay,
    ease: 'power2.out',
  });
}

/**
 * Slide out right — for closing slideover panels
 */
export function slideOutRight(
  element: gsap.TweenTarget,
  options: { duration?: number; onComplete?: () => void } = {}
): gsap.core.Tween {
  const { duration = 0.25, onComplete } = options;

  return gsap.to(element, {
    x: '100%',
    opacity: 0,
    duration,
    ease: 'power2.in',
    onComplete,
  });
}

/**
 * Counter animation — for KPI values, live data
 */
export function animateCounter(
  element: HTMLElement,
  target: number,
  options: {
    duration?: number;
    decimals?: number;
    prefix?: string;
    suffix?: string;
    ease?: string;
    snap?: number;
    onUpdate?: (value: number) => void;
    onComplete?: () => void;
  } = {}
): gsap.core.Tween {
  const {
    duration = 0.8,
    decimals = 2,
    prefix = '',
    suffix = '',
    ease = 'power2.out',
    snap = 0.01,
    onUpdate,
    onComplete,
  } = options;

  const currentText = element.textContent || '0';
  const current = parseFloat(currentText.replace(/[^0-9.-]/g, '')) || 0;

  const obj = { val: current };

  return gsap.to(obj, {
    val: target,
    duration,
    ease,
    snap: { val: snap },
    onUpdate: () => {
      const formatted = prefix + obj.val.toFixed(decimals) + suffix;
      element.textContent = formatted;
      onUpdate?.(obj.val);
    },
    onComplete: () => {
      element.textContent = prefix + target.toFixed(decimals) + suffix;
      onComplete?.();
    },
  });
}

/**
 * Flash highlight — for data updates
 */
export function flashHighlight(
  element: HTMLElement,
  options: {
    color?: string;
    duration?: number;
    backgroundColor?: string;
  } = {}
): gsap.core.Tween {
  const { color = 'var(--color-pnl-positive)', duration = 0.5 } = options;

  return gsap.fromTo(
    element,
    { backgroundColor: color + '33' },
    { backgroundColor: 'transparent', duration, ease: 'power1.out' }
  );
}

/**
 * Pulse animation — for live indicators
 */
export function pulse(
  element: gsap.TweenTarget,
  options: { scale?: number; duration?: number } = {}
): gsap.core.Tween {
  const { scale = 1.3, duration = 1 } = options;

  return gsap.to(element, {
    scale,
    opacity: 0.7,
    duration,
    repeat: -1,
    yoyo: true,
    ease: 'power1.inOut',
  });
}

/**
 * Badge pulse — for status indicators
 */
export function badgePulse(element: HTMLElement): gsap.core.Tween {
  const dot = element.querySelector('.badge-dot') as HTMLElement;
  if (!dot) return gsap.to({}, { duration: 0 });

  return gsap.to(dot, {
    scale: 1.3,
    opacity: 0.5,
    duration: 1,
    repeat: -1,
    yoyo: true,
    ease: 'power1.inOut',
  });
}

/**
 * Page load choreography — for dashboard-style pages
 */
export function pageLoadChoreography(
  sections: Array<{
    selector: string;
    animation: 'fadeInUp' | 'fadeInScale' | 'slideInRight' | 'counter' | 'drawSVG';
    delay?: number;
    stagger?: number;
    options?: Record<string, any>;
  }>
): gsap.core.Timeline {
  const tl = gsap.timeline();

  sections.forEach((section) => {
    const elements = document.querySelectorAll(section.selector);
    if (!elements.length) return;

    const { delay = 0, stagger = 0.06, options = {} } = section;

    let anim: gsap.core.Tween;

    switch (section.animation) {
      case 'fadeInUp':
        anim = fadeInUp(elements, { stagger, delay, ...options });
        break;
      case 'fadeInScale':
        anim = fadeInScale(elements[0], { delay, ...options });
        break;
      case 'slideInRight':
        anim = slideInRight(elements[0], { delay, ...options });
        break;
      case 'counter':
        elements.forEach((el, i) => {
          const target = parseFloat(el.getAttribute('data-target') || '0');
          tl.to(
            {},
            {
              duration: 0,
              onStart: () => animateCounter(el as HTMLElement, target, options),
            },
            delay + i * stagger
          );
        });
        return;
      case 'drawSVG':
        anim = gsap.fromTo(
          elements[0],
          { drawSVG: '0%' },
          { drawSVG: '100%', delay, ease: 'power1.out', ...options }
        );
        break;
      default:
        return;
    }

    tl.add(anim, delay);
  });

  return tl;
}

/**
 * Tab content cross-fade
 */
export function crossFadeTabs(
  outgoing: HTMLElement,
  incoming: HTMLElement,
  options: { duration?: number } = {}
): gsap.core.Timeline {
  const { duration = 0.2 } = options;
  const tl = gsap.timeline();

  tl.to(outgoing, { opacity: 0, y: 8, duration, ease: 'power2.in' })
    .fromTo(
      incoming,
      { opacity: 0, y: -8 },
      { opacity: 1, y: 0, duration, ease: 'power2.out' },
      '<'
    );

  return tl;
}

/**
 * FLIP animation for reordering
 */
export function flipReorder(
  elements: HTMLElement[],
  getRect: (el: HTMLElement) => DOMRect
): gsap.core.Tween[] {
  const rects = elements.map(getRect);

  return elements.map((el, i) => {
    const prev = rects[i];
    const next = getRect(el);
    return gsap.from(el, {
      x: prev.x - next.x,
      y: prev.y - next.y,
      duration: 0.3,
      ease: 'power2.out',
    });
  });
}

/* ============================================================================
   REACT HOOKS
   ============================================================================ */

/**
 * useGSAP with reduced motion guard
 */
export function useGSAPReducedMotion(
  callback: (ctx: gsap.Context) => void,
  dependencies: React.DependencyList = []
): void {
  useGSAP(() => {
    if (prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      callback(ctx);
    });
    return () => ctx.revert();
  }, dependencies as unknown[]);
}

/**
 * Hook for managing animation state with reduced motion
 */
export function useAnimationState<T>(
  initialState: T,
  animate: (state: T) => gsap.core.Tween | Promise<void>
): [T, (newState: T) => void] {
  const [state, setState] = React.useState(initialState);
  const isAnimating = React.useRef(false);

  const transition = React.useCallback(
    async (newState: T) => {
      if (prefersReducedMotion()) {
        setState(newState);
        return;
      }

      if (isAnimating.current) return;
      isAnimating.current = true;

      try {
        await animate(newState);
        setState(newState);
      } finally {
        isAnimating.current = false;
      }
    },
    [animate]
  );

  return [state, transition];
}

/* ============================================================================
   CHART-SPECIFIC ANIMATIONS
   ============================================================================ */

/**
 * Equity curve path drawing
 */
export function drawEquityCurve(
  path: SVGPathElement,
  options: { duration?: number; delay?: number } = {}
): gsap.core.Tween {
  const { duration = 2000, delay = 0 } = options;

  return gsap.fromTo(
    path,
    { drawSVG: '0%' },
    { drawSVG: '100%', duration: duration / 1000, delay, ease: 'power1.out' }
  );
}

/**
 * Trade marker pulse sequence
 */
export function pulseTradeMarkers(
  markers: HTMLElement[],
  options: { stagger?: number; scale?: number; duration?: number } = {}
): gsap.core.Tween[] {
  const { stagger = 0.03, scale = 1.5, duration = 0.5 } = options;

  return markers.map((marker, i) =>
    gsap.fromTo(
      marker,
      { scale: 0, opacity: 1 },
      { scale, opacity: 0, duration, delay: i * stagger, ease: 'power2.out' }
    )
  );
}

/**
 * Live data point entrance (for streaming charts)
 */
export function enterDataPoint(
  element: HTMLElement,
  options: { duration?: number; fromRight?: boolean } = {}
): gsap.core.Tween {
  const { duration = 300, fromRight = true } = options;

  return gsap.fromTo(
    element,
    { x: fromRight ? 20 : -20, opacity: 0 },
    { x: 0, opacity: 1, duration: duration / 1000, ease: 'power1.out' }
  );
}

/* ============================================================================
   CLEANUP UTILITIES
   ============================================================================ */

export function killAllAnimations(): void {
  gsap.killTweensOf('*');
  ScrollTrigger.getAll().forEach((st) => st.kill());
}

export function refreshScrollTriggers(): void {
  ScrollTrigger.refresh();
}

/* ============================================================================
   PERFORMANCE HELPERS
   ============================================================================ */

/**
 * Batch DOM reads/writes to prevent layout thrashing
 */
export function batchDOMUpdates(updates: Array<() => void>): void {
  // Read phase
  const reads = updates.filter((_, i) => i % 2 === 0);
  const writes = updates.filter((_, i) => i % 2 === 1);

  reads.forEach((fn) => fn());
  writes.forEach((fn) => fn());
}

/**
 * Will-change optimization
 */
export function optimizeForAnimation(element: HTMLElement, properties: string[]): () => void {
  element.style.willChange = properties.join(', ');
  return () => {
    element.style.willChange = 'auto';
  };
}

/* ============================================================================
   TYPE EXPORTS
   ============================================================================ */

export type AnimationOptions = {
  duration?: number;
  delay?: number;
  ease?: string;
  stagger?: number;
  onComplete?: () => void;
  onUpdate?: (progress: number) => void;
};

export type CounterOptions = {
  duration?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  ease?: string;
  snap?: number;
  onUpdate?: (value: number) => void;
  onComplete?: () => void;
};