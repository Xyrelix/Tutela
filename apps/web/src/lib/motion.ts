// One motion system for the landing page: every animation uses these timings.
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const DURATION = { base: 0.5, slow: 0.9 } as const;
export const STAGGER = 0.1;
export const VIEWPORT = { once: true, margin: '-80px' } as const;
export const SPRING = { type: 'spring', stiffness: 400, damping: 17 } as const;

/** Hover/tap feedback for buttons and links. */
export const press = { whileHover: { scale: 1.03 }, whileTap: { scale: 0.97 }, transition: SPRING };

/** Fade and rise when scrolled into view; `index` staggers items in a list. */
export function reveal(index = 0, y = 20) {
  return {
    initial: { opacity: 0, y },
    whileInView: { opacity: 1, y: 0 },
    viewport: VIEWPORT,
    transition: { delay: index * STAGGER, duration: DURATION.base, ease: EASE_OUT },
  };
}

/** Fade and rise on page load, for the hero; `step` orders the sequence. */
export function enter(step: number, y = 16) {
  return {
    initial: { opacity: 0, y },
    animate: { opacity: 1, y: 0 },
    transition: { delay: 0.1 + step * STAGGER, duration: DURATION.base, ease: EASE_OUT },
  };
}
