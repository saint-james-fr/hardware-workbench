import { describe, expect, it } from 'vitest';
import { slugFromName } from '../src/ui/agent-workspaces.js';

describe('agent workspaces', () => {
  it('slugifies circuit names', () => {
    expect(slugFromName('breadboard-debug — clocker')).toBe('breadboard-debug-clocker');
  });
});
