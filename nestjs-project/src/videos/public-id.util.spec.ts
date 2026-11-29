import { generatePublicId, PUBLIC_ID_PATTERN } from './public-id.util';

describe('generatePublicId', () => {
  it('should generate 11 base62 characters', () => {
    expect(generatePublicId()).toMatch(PUBLIC_ID_PATTERN);
  });

  it('should not repeat across 1000 generations', () => {
    const ids = new Set(Array.from({ length: 1000 }, generatePublicId));

    expect(ids.size).toBe(1000);
  });

  it('should use the whole alphabet over many generations', () => {
    const seen = new Set(
      Array.from({ length: 2000 }, generatePublicId).join('').split(''),
    );

    expect(seen.size).toBeGreaterThan(55);
  });
});
