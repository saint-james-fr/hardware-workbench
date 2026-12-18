import { describe, expect, it } from 'vitest';
import {
  localProjectDatasheetUrl,
  normalizeProjectPath,
  projectContentUrl,
  resolveProjectDocTarget,
} from '../src/shared/project-links.js';

describe('project link resolution', () => {
  it('resolves relative doc links against the current file and blocks escapes', () => {
    expect(resolveProjectDocTarget('spec/goals.md', 'signal-chain.md')).toBe('spec/signal-chain.md');
    expect(resolveProjectDocTarget('spec/goals.md', './notes/clk-isolation.md')).toBe(
      'spec/notes/clk-isolation.md',
    );
    expect(resolveProjectDocTarget('spec/goals.md', '../bom/current.yaml#top')).toBe('bom/current.yaml');
    expect(resolveProjectDocTarget('spec/goals.md', '/bom/current.yaml')).toBe('bom/current.yaml');
    expect(resolveProjectDocTarget('spec/goals.md', '../../outside.md')).toBeNull();
    expect(resolveProjectDocTarget('spec/goals.md', 'https://example.com')).toBeNull();
    expect(normalizeProjectPath('a/./b/../c')).toBe('a/c');
  });

  it('builds links only for docs that exist in the project', () => {
    const detail = {
      id: 'demo-pedal',
      docs: [
        { path: 'datasheets/PT2399.pdf', group: 'datasheets', kind: 'pdf' },
        { path: 'spec/goals.md', group: 'spec', kind: 'markdown' },
      ],
    };
    expect(localProjectDatasheetUrl(detail.id, detail.docs, 'PT2399')).toBe(
      '/api/projects/demo-pedal/content?path=datasheets%2FPT2399.pdf',
    );
    expect(localProjectDatasheetUrl(detail.id, detail.docs, 'TL072CP')).toBeNull();
    expect(projectContentUrl('demo-pedal', 'spec/goals.md')).toBe(
      '/api/projects/demo-pedal/content?path=spec%2Fgoals.md',
    );
  });
});
