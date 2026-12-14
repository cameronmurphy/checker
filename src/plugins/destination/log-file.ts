import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { expand } from '../../utils/path.ts';
import BaseDestinationPlugin, { DestinationConfigSchema } from './base.ts';

const LogFileConfigSchema = DestinationConfigSchema.extend({
  path: z.string(),
});

type LogFileConfig = z.infer<typeof LogFileConfigSchema>;

export default class LogFileDestination extends BaseDestinationPlugin<LogFileConfig> {
  public override getSchema() {
    return LogFileConfigSchema;
  }

  public override async notify(message: string): Promise<boolean> {
    const path = expand(this.getConfig().path);
    const line = `${new Date().toISOString()} ${message.replace(/\s+/g, ' ').trim()}\n`;

    try {
      await mkdir(dirname(path), { recursive: true });
      await appendFile(path, line);
    } catch (error) {
      console.error(`Failed to append to ${path}: ${error instanceof Error ? error.message : error}`);
      return false;
    }

    return true;
  }
}
