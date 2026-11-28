import { describe, expect, it } from 'vitest';
import { budgetLabel, eta, initials, pkr, plural, refCode, signedPkr } from './format.js';

describe('pkr', () => {
  it('formats rupees with grouping and rounds to whole rupees', () => {
    expect(pkr(1500)).toBe('Rs 1,500');
    expect(pkr(1499.6)).toBe('Rs 1,500');
    expect(pkr(0)).toBe('Rs 0');
  });
  it('returns an empty string for missing or invalid amounts', () => {
    expect(pkr(null)).toBe('');
    expect(pkr(undefined)).toBe('');
    expect(pkr('abc')).toBe('');
  });
});

describe('budgetLabel', () => {
  it('shows a compact range when both ends are known', () => {
    expect(budgetLabel({ min: 1000, max: 3000 })).toBe('Rs 1,000–3,000');
  });
  it('handles one-sided and missing budgets', () => {
    expect(budgetLabel({ max: 2500 })).toBe('Up to Rs 2,500');
    expect(budgetLabel({ min: 800 })).toBe('From Rs 800');
    expect(budgetLabel(null)).toBe('Open to offers');
    expect(budgetLabel({})).toBe('Open to offers');
  });
});

describe('refCode', () => {
  it('derives a stable short reference from a Mongo id', () => {
    expect(refCode('6750a1b2c3d4e5f6a7b8c9d0')).toBe('LF-B8C9D0');
    expect(refCode('6750a1b2c3d4e5f6a7b8c9d0', 'INV')).toBe('INV-B8C9D0');
  });
  it('is empty for a missing id', () => {
    expect(refCode(undefined)).toBe('');
  });
});

describe('plural', () => {
  it('uses the singular only for exactly one', () => {
    expect(plural(1, 'offer')).toMatch(/1 offer$/);
    expect(plural(0, 'offer')).toMatch(/0 offers$/);
    expect(plural(3, 'reply', 'replies')).toMatch(/3 replies$/);
  });
});

describe('initials', () => {
  it('takes the first letters of the first two names', () => {
    expect(initials('Ayesha Siddiqui')).toBe('AS');
    expect(initials('tariq')).toBe('T');
    expect(initials('')).toBe('');
  });
});

describe('signedPkr', () => {
  it('prefixes credits and debits', () => {
    expect(signedPkr(500)).toMatch(/^\+/);
    expect(signedPkr(-500)).toMatch(/^[-−]/);
  });
});

describe('eta', () => {
  it('returns readable arrival windows', () => {
    expect(typeof eta(45)).toBe('string');
    expect(eta(45)).toMatch(/45/);
  });
});
