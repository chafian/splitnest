// Optional terminal background ("Dust"): SplitNest's own artwork, drawn here from a fixed seed, so
// there is no image file and it uses the theme's text colour.
//
// It is a still layer over the terminal (app.css, .pane__terminal::after) that ignores the mouse.
// xterm's own transparency isn't used: it must be chosen before a terminal opens and can slow
// drawing. Because the layer also covers text, its opacity is capped (OVERLAY_LIMIT) so that
// terminal colours keep their contrast; tests/unit/terminal-background.test.ts checks every theme.
import type { TerminalBackground } from '../../../shared/types';
import type { Theme } from './themes';

/**
 * The strongest opacity the layer may reach anywhere. Silver Light's yellow is the limit for light
 * themes (below 4.5:1 from 7 %). There is no soft gradient on purpose: at these opacities it has
 * only a few colour steps and shows as rings. Depth comes from a band of fine dust instead.
 */
export const OVERLAY_LIMIT = { dark: 0.12, light: 0.05 } as const;

/** The picture repeats in tiles of this size (CSS px). Specks stay clear of the edges: no seams. */
const TILE = { width: 1600, height: 1000 };
/** Specks all over the tile, and fine ones gathered along a drifting band. */
const SPECKS = { scattered: 420, band: 620 };
const SEED = 0x5e57;

/** mulberry32: a small repeatable random generator, so the picture is always the same. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const n = (v: number) => String(Math.round(v * 10) / 10);

/** The specks as an SVG tile. The group's opacity caps them, also where two overlap. */
export function speckSvg(color: string, opacity: number): string {
  const next = random(SEED);
  let shapes = '';
  for (let i = 0; i < SPECKS.scattered + SPECKS.band; i++) {
    const inBand = i >= SPECKS.scattered;
    // Mostly fine dust, a few larger flecks; larger ones are fainter, as if out of focus.
    const size = inBand ? next() ** 8 * 0.4 : next() ** 4;
    const rx = (inBand ? 0.5 : 0.7) + size * 3.6;
    const ry = rx * (0.65 + next() * 0.35);
    const x = 8 + next() * (TILE.width - 16);
    // The band: a slow wave, denser in its middle (the sum of three random numbers).
    const middle = TILE.height * (0.6 + 0.16 * Math.sin((x / TILE.width) * 2 * Math.PI));
    const spread = (next() + next() + next() - 1.5) * TILE.height * 0.22;
    const y = inBand ? Math.min(TILE.height - 8, Math.max(8, middle + spread)) : 8 + next() * (TILE.height - 16);
    const strength = (0.4 + next() * 0.6) * (1 - size * 0.35);
    shapes += `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" fill-opacity="${n(strength)}" transform="rotate(${Math.round(next() * 180)} ${n(x)} ${n(y)})"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE.width}" height="${TILE.height}"><g fill="${color}" opacity="${opacity}">${shapes}</g></svg>`;
}

/** CSS `background` value of the layer for a theme. */
export function overlayBackground(theme: Theme): string {
  const svg = speckSvg(theme.ui.text, OVERLAY_LIMIT[theme.dark ? 'dark' : 'light']);
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 0 0 / ${TILE.width}px ${TILE.height}px`;
}

/** Shows or removes the background in every terminal at once, open ones included. */
export function applyTerminalBackground(kind: TerminalBackground, theme: Theme, root: HTMLElement = document.documentElement): void {
  if (kind === 'none') {
    delete root.dataset.terminalBackground;
    root.style.removeProperty('--terminal-overlay');
    return;
  }
  root.style.setProperty('--terminal-overlay', overlayBackground(theme));
  root.dataset.terminalBackground = kind;
}
