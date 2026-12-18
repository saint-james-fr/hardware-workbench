import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('visualizer fork trim', () => {
  it('keeps the desk shell free of upstream phone-app prompts and gallery UI', () => {
    const html = read('../app/index.html');
    expect(html).not.toContain('id="phone"');
    expect(html).not.toContain("There's an Android app");
    expect(html).not.toContain('id="open-examples"');
    expect(html).not.toContain('id="menu-ex"');
    // Workbench entry points remain: YAML import, circuit library, file open.
    expect(html).toContain('data-file="import-yaml"');
    expect(html).toContain('id="circuit-library-sub"');
  });

  it('starts the desk directly without the Android redirect prompt', () => {
    const main = read('../src/main.ts');
    expect(main).not.toContain('Android');
    expect(main).not.toContain('getElementById(\'phone\')');
    expect(main).not.toContain('touchOk');
  });

  it('drops the phone notice CSS hook and defaults to a local-first workbench', () => {
    expect(read('../src/styles.css')).not.toContain('#phone.open');
    expect(read('../.env.example')).toContain('VITE_LOCAL_ONLY=true');
  });
});
