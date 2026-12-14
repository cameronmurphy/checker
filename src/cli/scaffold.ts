import fs from 'node:fs/promises';
import { dirname } from 'node:path';
import example from '../../config.example.yml' with { type: 'text' };
import { expand } from '../utils/path.ts';

export default async function scaffoldConfig(configFile: string): Promise<string | null> {
  const path = expand(configFile);

  if (
    await fs
      .stat(path)
      .then(() => true)
      .catch(() => false)
  ) {
    return null;
  }

  await fs.mkdir(dirname(path), { recursive: true });

  try {
    await fs.writeFile(path, example, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
    throw error;
  }

  return path;
}
