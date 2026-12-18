import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readPdfPageText } from '../src/harness/datasheet';
import { detectWorkspaceTools, resolveToolBinary } from '../src/harness/workspace-tools';
import { defaultWorkspaceSettings } from '../src/shared/workspace-settings';

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const fakeExecutable = (dir: string, name: string, script: string): string => {
  const file = join(dir, name);
  writeFileSync(file, script, 'utf8');
  chmodSync(file, 0o755);
  return file;
};

describe('workspace toolchain paths', () => {
  it('resolves configured paths, detects availability/version, and reports missing paths', () => {
    if (process.platform === 'win32') return;
    const dir = mkdtempSync(join(tmpdir(), 'hwb-tools-'));
    temps.push(dir);
    const pdftotext = fakeExecutable(
      dir,
      'pdftotext',
      '#!/bin/sh\nif [ "$1" = "-v" ]; then echo "pdftotext version 9.9.9" >&2; exit 0; fi\necho "extracted page text"\n',
    );
    const tools = {
      ...defaultWorkspaceSettings().tools,
      pdftotext,
      easyedaCli: join(dir, 'missing-easyeda'),
    };
    expect(resolveToolBinary('pdftotext', tools)).toBe(pdftotext);
    expect(resolveToolBinary('easyedaCli', tools)).toBeNull();
    const statuses = detectWorkspaceTools(tools);
    const pdf = statuses.find((status) => status.key === 'pdftotext')!;
    expect(pdf.available).toBe(true);
    expect(pdf.resolved).toBe(pdftotext);
    expect(pdf.version).toContain('9.9.9');
    const easyeda = statuses.find((status) => status.key === 'easyedaCli')!;
    expect(easyeda.available).toBe(false);
    expect(easyeda.detail).toContain('missing-easyeda');

    const pdfFile = join(dir, 'datasheet.pdf');
    writeFileSync(pdfFile, '%PDF-1.4\n', 'utf8');
    const result = readPdfPageText(pdfFile, 1, { pdftotext });
    expect(result).toEqual({ ok: true, text: 'extracted page text\n' });
    expect(readPdfPageText(pdfFile, 1, { pdftotext: join(dir, 'no-such-bin') })).toMatchObject({
      ok: false,
      code: 'PDFTOTEXT_UNAVAILABLE',
    });
  });

  it('auto-discovers a workspace virtualenv that has SKiDL installed', () => {
    if (process.platform === 'win32') return;
    const home = mkdtempSync(join(tmpdir(), 'hwb-tools-skidl-'));
    temps.push(home);
    const emptyBin = join(home, 'empty-bin');
    mkdirSync(emptyBin);
    const venvRoot = join(home, 'projects', 'pedal', '.venv');
    mkdirSync(join(venvRoot, 'bin'), { recursive: true });
    const python = join(venvRoot, 'bin', 'python');
    writeFileSync(python, '#!/bin/sh\nexit 0\n', 'utf8');
    chmodSync(python, 0o755);
    const site = join(venvRoot, 'lib', 'python3.12', 'site-packages');
    mkdirSync(join(site, 'skidl'), { recursive: true });
    mkdirSync(join(site, 'skidl-2.3.0.dist-info'), { recursive: true });
    writeFileSync(
      join(site, 'skidl-2.3.0.dist-info', 'METADATA'),
      'Metadata-Version: 2.1\nName: skidl\nVersion: 2.3.0\n',
      'utf8',
    );
    const tools = { ...defaultWorkspaceSettings().tools };
    const statuses = detectWorkspaceTools(tools, {
      home,
      envPath: emptyBin,
      searchRoots: [join(home, 'projects')],
    });
    const skidl = statuses.find((status) => status.key === 'skidlPython')!;
    expect(skidl.available).toBe(true);
    expect(skidl.resolved).toBe(python);
    expect(skidl.version).toBe('2.3.0');
    expect(skidl.detail).toContain('virtualenv');
  });

  it('finds bare commands on the supplied PATH', () => {
    if (process.platform === 'win32') return;
    const dir = mkdtempSync(join(tmpdir(), 'hwb-tools-path-'));
    temps.push(dir);
    const bin = fakeExecutable(dir, 'my-pdftotext', '#!/bin/sh\necho ok\n');
    const tools = { ...defaultWorkspaceSettings().tools, pdftotext: 'my-pdftotext' };
    expect(resolveToolBinary('pdftotext', tools, { envPath: dir, home: dir })).toBe(bin);
    expect(resolveToolBinary('pdftotext', tools, { envPath: join(dir, 'nope'), home: dir })).toBeNull();
  });
});
