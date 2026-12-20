import { describe, expect, it } from 'vitest';
import {
  cn,
  formatTimeShort,
  normalizeSearchText,
  toBool,
  toFiniteNumber,
  toStr,
} from '@/lib/utils';

describe('utils helpers', () => {
  it('normalizes primitives, search text, class names, and short times', () => {
    expect(cn('p-2', 'p-4', false && 'hidden')).toBe('p-4');
    expect(toFiniteNumber('12.5')).toBe(12.5);
    expect(toFiniteNumber('nope')).toBeNull();
    expect(toStr(42)).toBe('42');
    expect(toStr('  hi  ')).toBe('hi');
    expect(toStr('   ')).toBeNull();
    expect(toBool(1)).toBe(true);
    expect(toBool(0)).toBe(false);
    expect(toBool('yes')).toBe(true);
    expect(toBool('no')).toBe(false);
    expect(toBool('maybe')).toBeNull();
    expect(normalizeSearchText('Énergie & Coûts')).toBe('energie & couts');
    expect(formatTimeShort(null)).toBe('—');
    expect(formatTimeShort('not-a-date')).toBe('—');
    expect(formatTimeShort('2026-11-20T14:30:00.000Z', 'fr-FR')).toMatch(/\d{2}:\d{2}/);
  });
});
