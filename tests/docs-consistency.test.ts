import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatOperationMarkdown, operationInventory, TOOL_NAMES } from '../src/harness/operations/index.ts';
import { PRIME_SKILLS } from '../src/harness/status.ts';

const ROOT = join(import.meta.dirname, '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const ACTIVE_DOCS = [
  'README.md',
  'AGENTS.md',
  'ARCHITECTURE.md',
  'GLOSSARY.md',
  'docs/agents/agent-routing.md',
  'docs/agents/domain.md',
  'docs/conventions/README.md',
  'docs/conventions/templates/project/AGENTS.md',
  'docs/workbench/PROJECT-BRIEF.md',
  'docs/workbench/00-global-architecture.md',
  'docs/workbench/catalog-review-v1.md',
  'docs/workbench/agent-loop.md',
  'docs/workbench/agent-setup.md',
  'docs/workbench/mcp-proof.md',
  'docs/workbench/workspace-frontend.md',
] as const;

describe('docs single-source consistency', () => {
  it('keeps the generated MCP tool inventory in sync with the operation registry', () => {
    const generated = formatOperationMarkdown().trimEnd();
    const checkedIn = read('docs/workbench/mcp-tools.md').trimEnd();
    expect(checkedIn).toBe(generated);
    expect(TOOL_NAMES).toHaveLength(50);
    expect(checkedIn).toContain(`**${TOOL_NAMES.length} operations**`);
    expect(operationInventory().every((item) => item.cliToolName !== null)).toBe(true);
    expect(checkedIn).not.toContain('| — |');
  });

  it('has no stale tool counts, pending P2.4 claims, or removed triage/issue-tracker pointers', () => {
    const stalePatterns = [
      /\b29-tool\b/i,
      /\b29 tool\b/i,
      /\b36 tools\b/i,
      /\b36-tool\b/i,
      /\b17 project workflow tools\b/i,
      /shell implementation pending/i,
      /implementation pending/i,
      /docs\/agents\/issue-tracker\.md/,
      /docs\/agents\/triage-labels\.md/,
      /\bneeds-triage\b/,
      /\bgh issue\b/i,
    ];
    const hits: string[] = [];
    for (const rel of ACTIVE_DOCS) {
      const text = read(rel);
      for (const pattern of stalePatterns) {
        if (pattern.test(text)) hits.push(`${rel}: ${pattern.source}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('lists every shipped skill in `hwb prime` and the routing doc, without machine paths', () => {
    const skills = readdirSync(join(ROOT, '.agents/skills')).filter((name) => !name.startsWith('.'));
    expect([...PRIME_SKILLS].sort()).toEqual(skills.sort());
    const routing = read('docs/agents/agent-routing.md');
    for (const skill of skills) {
      expect(routing).toContain(`\`${skill}\``);
      expect(read(`.agents/skills/${skill}/SKILL.md`)).not.toMatch(/\/(Users|home)\//);
    }
  });

  it('keeps machine-local MCP configs ignored and ships example files', () => {
    const ignore = read('.gitignore');
    expect(ignore).toContain('.mcp.json');
    expect(ignore).toContain('.cursor/mcp.json');
    expect(read('.mcp.json.example')).toContain('/absolute/path/to/hardware-workbench');
    expect(read('.cursor/mcp.json.example')).toContain('/absolute/path/to/hardware-workbench');
  });
});
