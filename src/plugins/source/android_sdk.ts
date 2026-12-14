import { z } from 'zod';
import { parseXml } from '../../parse.ts';
import BaseSourcePlugin, { SourceConfigSchema } from './base.ts';

const REPOSITORY = 'https://dl.google.com/android/repository/repository2-3.xml';

const STABLE_PLATFORM = /^platforms;android-(\d+)(?:\.(\d+))?$/;

const AndroidSdkConfigSchema = SourceConfigSchema.extend({
  items: z
    .array(z.string().regex(/^(latest|\d+)$/, "Android SDK plugin items are 'latest' or an API level such as '37'"))
    .min(1, 'Android SDK plugin requires at least one item')
    .default(['latest']),
});

type AndroidSdkConfig = z.infer<typeof AndroidSdkConfigSchema>;

type Platform = { major: number; minor: number };

type RemotePackage = { '@path'?: string; 'type-details'?: { codename?: string | null } };

function parseVersion(version: string): Platform | null {
  const match = version.match(/^(\d+)(?:\.(\d+))?$/);

  return match ? { major: Number(match[1]), minor: Number(match[2] ?? 0) } : null;
}

function compare(a: Platform, b: Platform): number {
  return a.major - b.major || a.minor - b.minor;
}

function format({ major, minor }: Platform): string {
  return `${major}.${minor}`;
}

export class AndroidSdkSource extends BaseSourcePlugin<AndroidSdkConfig> {
  public override getSchema() {
    return AndroidSdkConfigSchema;
  }

  public override async read(item: string): Promise<string> {
    const response = await fetch(REPOSITORY);

    if (!response.ok) {
      await response.body?.cancel();
      console.error(`Failed to fetch the Android SDK repository index: ${response.statusText}`);
      return '';
    }

    const latest = this.stablePlatforms(await response.text())
      .filter((platform) => item === 'latest' || platform.major === Number(item))
      .reduce<Platform | null>(
        (highest, platform) => (!highest || compare(platform, highest) > 0 ? platform : highest),
        null,
      );

    if (!latest) {
      console.error(`No stable Android SDK platform matching "${item}"`);
      return '';
    }

    return format(latest);
  }

  public override updated(before: string, after: string): boolean {
    const parsedAfter = parseVersion(after);

    if (!parsedAfter) return false;

    const parsedBefore = parseVersion(before);

    return !parsedBefore || compare(parsedAfter, parsedBefore) > 0;
  }

  public override message(before: string, after: string, item: string): string {
    const label = item === 'latest' ? 'Android SDK platform' : `Android SDK platform ${item}`;

    if (!before) {
      return `${label}: first seen stable version is ${after}`;
    }

    const major = parseVersion(before)?.major !== parseVersion(after)?.major ? ', a new API level' : '';

    return `${label}: new stable version ${after}${major} (was ${before})`;
  }

  private stablePlatforms(xml: string): Platform[] {
    const document = parseXml(xml) as { 'sdk:sdk-repository'?: { remotePackage?: RemotePackage | RemotePackage[] } };
    const packages = [document['sdk:sdk-repository']?.remotePackage ?? []].flat();

    return packages.flatMap((pkg) => {
      const match = pkg['@path']?.match(STABLE_PLATFORM);

      if (!match || pkg['type-details']?.codename) return [];

      return [{ major: Number(match[1]), minor: Number(match[2] ?? 0) }];
    });
  }
}
