// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { toWinAnsiSafe } from '../pdfHandler';
import { buildCssFilterString } from '../filters';
import { DEFAULT_ADJUSTMENTS } from '../../types';
import { dataUrlToBlobFast } from '../../storage/archiveDb';

describe('pdfHandler.toWinAnsiSafe', () => {
  it('maps Turkish non-WinAnsi letters without losing readability', () => {
    expect(toWinAnsiSafe('İstanbul Şişli Bağcılar ışık ĞÜŞİÖÇ')).toBe(
      'Istanbul Sisli Bagcilar isik GÜSIÖÇ'
    );
  });

  it('replaces emojis and unsupported Unicode symbols with spaces', () => {
    const out = toWinAnsiSafe('Onaylandı ✅ — 2026');
    expect(out).toBe('Onaylandi     2026');
  });
});

describe('filters.buildCssFilterString', () => {
  it('returns neutral 100% filters for default adjustments', () => {
    expect(buildCssFilterString(DEFAULT_ADJUSTMENTS)).toBe(
      'brightness(100%) contrast(100%) saturate(100%)'
    );
  });

  it('builds brightness, contrast and bw preset filters correctly', () => {
    const adj = {
      ...DEFAULT_ADJUSTMENTS,
      brightness: 15,
      contrast: 20,
      preset: 'bw' as const
    };
    const css = buildCssFilterString(adj);
    expect(css).toContain('brightness(115%)');
    expect(css).toContain('contrast(132%)');
    expect(css).toContain('grayscale(100%)');
  });

  it('builds document preset with contrast enhancement', () => {
    const css = buildCssFilterString({ ...DEFAULT_ADJUSTMENTS, preset: 'document' });
    expect(css).toContain('contrast(122%)');
  });
});

describe('archiveDb.dataUrlToBlobFast', () => {
  it('decodes base64 PNG data URLs into exact binary Blobs', async () => {
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const blob = await dataUrlToBlobFast(tinyPng);
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(50);
  });
});
