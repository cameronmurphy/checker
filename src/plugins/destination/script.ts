import { z } from 'zod';
import { expand } from '../../utils/path.ts';
import BaseDestinationPlugin, { DestinationConfigSchema } from './base.ts';

const ScriptConfigSchema = DestinationConfigSchema.extend({
  command: z.string(),
  args: z.array(z.string()).default([]),
  cwd: z.string().optional(),
  env: z.record(z.string(), z.string()).default({}),
  timeout: z.number().int().positive().default(900),
});

type ScriptConfig = z.infer<typeof ScriptConfigSchema>;

/**
 * Runs a local command and treats a zero exit status as delivery. A non-zero one leaves the source's
 * stored value alone, so a script that failed is handed the same update again on the next check —
 * which is the behaviour you want when the script is doing the upgrade rather than announcing it.
 */
export default class ScriptDestination extends BaseDestinationPlugin<ScriptConfig> {
  public override getSchema() {
    return ScriptConfigSchema;
  }

  public override async notify(message: string): Promise<boolean> {
    const { command, args, cwd, env, timeout } = this.getConfig();
    const path = expand(command);

    let child: Bun.Subprocess<'pipe', 'inherit', 'inherit'>;

    try {
      child = Bun.spawn([path, ...args.map((arg) => arg.replaceAll('{{message}}', message))], {
        ...(cwd ? { cwd: expand(cwd) } : {}),
        env: { ...process.env, ...env, CHECKER_MESSAGE: message, CHECKER_DESTINATION: this.getAlias() },
        // The message goes in on stdin as well as in the environment: it is multi-line for most
        // sources, and a script reading stdin doesn't have to care how long it got.
        stdin: 'pipe',
        // Inherited rather than captured, so a long upgrade reports progress into the daemon's log as
        // it happens. It also keeps the timeout honest: a piped stdout is held open by anything the
        // script spawned, so killing the script alone would still leave the daemon waiting on curl.
        stdout: 'inherit',
        stderr: 'inherit',
        timeout: timeout * 1000,
        killSignal: 'SIGTERM',
      });
    } catch (error) {
      console.error(`Script ${path} could not be run: ${error instanceof Error ? error.message : error}`);
      return false;
    }

    // A script that never reads stdin has usually exited by now, and writing to the closed pipe
    // raises EPIPE. Its exit status is what decides delivery, so neither call speaks for it.
    try {
      child.stdin.write(`${message}\n`);
      await child.stdin.end();
    } catch {}

    const code = await child.exited;
    const signal = child.signalCode;

    if (code === 0) {
      console.log(`Script ${path} finished`);
      return true;
    }

    console.error(
      `Script ${path} ${
        signal ? `was killed by ${signal}${signal === 'SIGTERM' ? `, timeout is ${timeout}s` : ''}` : `exited ${code}`
      } — its output is above`,
    );

    return false;
  }
}
