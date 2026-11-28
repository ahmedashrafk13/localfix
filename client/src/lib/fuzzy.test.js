import { describe, expect, it } from 'vitest';
import { matchCategories } from './fuzzy.js';

const CATEGORIES = [
  { slug: 'plumbing', name: 'Plumbing' },
  { slug: 'electrical', name: 'Electrical' },
  { slug: 'ac-repair', name: 'AC Repair & Service' },
  { slug: 'appliance-repair', name: 'Appliance Repair' },
  { slug: 'solar-ups', name: 'Solar & UPS' },
];

const top = (q) => matchCategories(q, CATEGORIES)[0]?.slug;

describe('matchCategories', () => {
  it('matches names by prefix', () => {
    expect(top('plu')).toBe('plumbing');
    expect(top('Elec')).toBe('electrical');
  });

  it('tolerates common typos', () => {
    expect(top('plumer')).toBe('plumbing');
    expect(top('elctric')).toBe('electrical');
  });

  it('understands everyday synonyms, including Urdu loanwords', () => {
    expect(top('geyser')).toBe('plumbing');
    expect(top('bijli')).toBe('electrical');
    expect(top('washing machine')).toBe('appliance-repair');
  });

  it('returns nothing for an empty query', () => {
    expect(matchCategories('   ', CATEGORIES)).toEqual([]);
  });

  it('respects the result limit', () => {
    expect(matchCategories('repair', CATEGORIES, 1)).toHaveLength(1);
  });
});
