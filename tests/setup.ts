// Tests never read or write this machine's own workspace settings.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'hwb-test-config-'));
process.env.HWB_CONFIG_DIR = dir;
afterAll(() => rmSync(dir, { recursive: true, force: true }));
