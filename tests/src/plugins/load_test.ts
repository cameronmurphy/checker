import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import BaseSourcePlugin from '../../../src/plugins/source/base.ts';
import { load } from '../../../src/plugins/load.ts';
import type { PluginClass } from '../../../src/plugins/configure.ts';

const PLUGIN = `
import BaseSourcePlugin, { SourceConfigSchema } from 'checker/plugins/source';
import SemverComparator from 'checker/comparator/semver';
import { DOMParser, parseYaml } from 'checker/parse';
import { z } from 'zod';

const Schema = SourceConfigSchema.extend({ flavour: z.string() });

export default class ExternalSource extends BaseSourcePlugin<z.infer<typeof Schema>> {
  getSchema() {
    return Schema;
  }

  async read() {
    const doc = new DOMParser().parseFromString('<p>1.2.0</p>', 'text/html');
    return \`\${doc.querySelector('p')?.textContent} \${parseYaml('a: 1').a}\`;
  }

  updated(before: string, after: string) {
    return new SemverComparator().updated(before, after);
  }
}
`;

test('a plugin outside checker imports what checker was built with', async () => {
  const dir = await mkdtemp('/tmp/checker-plugins-');

  try {
    await mkdir(join(dir, 'nested'));
    await writeFile(join(dir, 'nested', 'external.ts'), PLUGIN);
    await writeFile(join(dir, 'notes.md'), 'not a plugin');

    const plugins = await load<PluginClass<BaseSourcePlugin>>(dir);

    expect(plugins.length).toEqual(1);

    const plugin = new plugins[0]();

    expect(plugin).toBeInstanceOf(BaseSourcePlugin);
    expect(plugin.getName()).toEqual('external');
    expect(await plugin.read('')).toEqual('1.2.0 1');
    expect(plugin.updated('1.2.0', '1.10.0')).toEqual(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
