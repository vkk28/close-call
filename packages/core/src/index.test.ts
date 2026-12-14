import { describe, expect, it } from 'vitest';
import { CORE_VERSION } from './index.js';

describe('core scaffold', () => {
  it('exports version', () => {
    expect(CORE_VERSION).toBe('0.1.0');
  });
});
