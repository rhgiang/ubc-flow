import { describe, it, expect } from 'vitest';
import { buildSearchWhere } from '@/lib/search';

describe('buildSearchWhere', () => {
  it('matches a subject code and number typed together', () => {
    const where = buildSearchWhere('cpsc 221');
    expect(where.AND).toBeDefined();
    expect(JSON.stringify(where)).toContain('CPSC');
    expect(JSON.stringify(where)).toContain('221');
  });

  it('matches a bare subject code', () => {
    expect(JSON.stringify(buildSearchWhere('cpsc'))).toContain('CPSC');
  });

  it('falls back to a title search for prose', () => {
    expect(JSON.stringify(buildSearchWhere('data structures'))).toContain('data structures');
  });

  it('handles empty input without throwing', () => {
    expect(() => buildSearchWhere('')).not.toThrow();
  });
  it('also searches titles for a short word that is not a subject code', () => {
    const where = JSON.stringify(buildSearchWhere('music'));
    expect(where).toContain('MUSIC');
    expect(where).toContain('"contains":"music"');
  });

  it('keeps one or two letters a subject prefix only', () => {
    expect(JSON.stringify(buildSearchWhere('cp'))).not.toContain('contains');
  });
});
