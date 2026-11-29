import { describe, expect, it } from 'vitest';
import { SETTINGS_DEFAULTS } from '../../src/shared/settings';

describe('scroll bar beside lists the host gave none', () => {
  it('is off unless the user switches it on', () => {
    expect(SETTINGS_DEFAULTS.subfileScrollBar).toBe(false);
  });
});
