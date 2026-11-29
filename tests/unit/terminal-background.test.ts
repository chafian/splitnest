import { describe, expect, it } from 'vitest';
import { OVERLAY_LIMIT, overlayBackground, speckSvg } from '../../src/renderer/features/appearance/terminal-background';
import { mixHex, themeById, THEMES } from '../../src/renderer/features/appearance/themes';
import { DEFAULT_SETTINGS } from '../../src/shared/types';
import { validateSettings } from '../../src/shared/validation';

// WCAG relative luminance / contrast ratio.
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe('terminal background', () => {
  it('is off by default, and unknown values fall back to off', () => {
    expect(DEFAULT_SETTINGS.terminalBackground).toBe('none');
    expect(validateSettings({}).terminalBackground).toBe('none');
    expect(validateSettings({ terminalBackground: 'dust' }).terminalBackground).toBe('dust');
    for (const bad of ['url(https://example.com/x.png)', '', null, 1, ['dust']]) expect(validateSettings({ terminalBackground: bad }).terminalBackground).toBe('none');
  });

  it('is only the specks, capped as a group at the limit (no gradient: it would show as rings)', () => {
    for (const t of THEMES) {
      const css = overlayBackground(t);
      expect(css).not.toContain('gradient');
      expect(decodeURIComponent(css)).toContain(`<g fill="${t.ui.text}" opacity="${OVERLAY_LIMIT[t.dark ? 'dark' : 'light']}">`);
    }
  });

  it.each(THEMES.map((t) => [t.name, t] as const))('%s: terminal text stays readable under the strongest point', (_n, t) => {
    const over = (c: string) => mixHex(c, t.ui.text, OVERLAY_LIMIT[t.dark ? 'dark' : 'light']);
    const bg = over(t.ui.terminalBg);
    expect(contrast(over(t.ui.text), bg)).toBeGreaterThanOrEqual(7);
    for (const k of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const) {
      expect(contrast(over(t.ansi[k]), bg), `ansi ${k}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('draws the same picture every time, in the theme colour, with no external reference', () => {
    const g = themeById('graphite');
    const svg = speckSvg(g.ui.text, OVERLAY_LIMIT.dark);
    expect(speckSvg(g.ui.text, OVERLAY_LIMIT.dark)).toBe(svg);
    // No speck is fully hidden or stronger than the group allows.
    for (const m of svg.matchAll(/fill-opacity="([^"]+)"/g)) {
      expect(Number(m[1])).toBeGreaterThan(0);
      expect(Number(m[1])).toBeLessThanOrEqual(1);
    }
    const css = overlayBackground(g);
    expect(css).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\) /);
    expect(css.match(/url\(/g)).toHaveLength(1);
    expect(svg).not.toMatch(/href|<image|<script|<style/);
    expect(css.length).toBeLessThan(250_000);
    expect(overlayBackground(themeById('light'))).not.toBe(css);
  });

  it('keeps specks clear of the tile edges, so the repeat has no seams', () => {
    for (const m of speckSvg('#ffffff', 1).matchAll(/cx="([^"]+)" cy="([^"]+)" rx="([^"]+)"/g)) {
      const [x, y, r] = [Number(m[1]), Number(m[2]), Number(m[3])];
      expect(x - r).toBeGreaterThan(0);
      expect(x + r).toBeLessThan(1600);
      expect(y - r).toBeGreaterThan(0);
      expect(y + r).toBeLessThan(1000);
    }
  });
});
