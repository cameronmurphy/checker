import fs from 'node:fs/promises';
import { join } from 'node:path';
import { expand } from '../utils/path.ts';
import { registerPluginModules } from './api.ts';

export async function load<T>(path: string): Promise<T[]> {
  const plugins: T[] = [];
  const absolutePath = expand(path);

  try {
    const stat = await fs.stat(absolutePath);
    if (!stat.isDirectory()) return plugins;
  } catch {
    return plugins;
  }

  registerPluginModules();

  const entries = await fs.readdir(absolutePath, { recursive: true, withFileTypes: true });

  for (const entry of entries) {
    if (entry.isDirectory() || !entry.name.endsWith('.ts')) continue;

    const entryPath = join(entry.parentPath, entry.name);

    try {
      const { default: PluginClass } = await import(entryPath);

      if (PluginClass) {
        plugins.push(PluginClass);
      } else {
        console.error(`Plugin at ${entryPath} is invalid`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Plugin at ${entryPath} failed to load: ${message}`);
    }
  }

  return plugins;
}
