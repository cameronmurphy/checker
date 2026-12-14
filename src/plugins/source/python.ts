import { compare, parse } from '@std/semver';
import { z } from 'zod';
import BaseSourcePlugin, { SourceConfigSchema } from './base.ts';

const RELEASES = 'https://www.python.org/api/v2/downloads/release/?is_published=true';
const RELEASE = /^Python (\d+\.\d+)\.\d+$/;

const PythonConfigSchema = SourceConfigSchema.extend({
  items: z
    .array(
      z.string().regex(/^(latest|\d+\.\d+)$/, "Python plugin items are 'latest' or a minor version such as '3.14'"),
    )
    .min(1, 'Python plugin requires at least one item')
    .default(['latest']),
});

type PythonConfig = z.infer<typeof PythonConfigSchema>;

type Release = { name: string; pre_release?: boolean };

export class PythonSource extends BaseSourcePlugin<PythonConfig> {
  public override getSchema() {
    return PythonConfigSchema;
  }

  public override async read(item: string): Promise<string> {
    const response = await fetch(RELEASES);

    if (!response.ok) {
      await response.body?.cancel();
      console.error(`Failed to fetch the Python release list: ${response.statusText}`);
      return '';
    }

    const releases: Release[] = await response.json();
    const stable = releases
      .filter((release) => !release.pre_release)
      .map((release) => release.name.match(RELEASE))
      .filter((match): match is RegExpMatchArray => match !== null);

    if (stable.length === 0) {
      console.error('The Python release list has no stable releases');
      return '';
    }

    const versions = stable
      .filter((match) => item === 'latest' || match[1] === item)
      .map((match) => match[0].slice('Python '.length));

    if (versions.length === 0) return '';

    return versions.reduce((highest, version) => (compare(parse(version), parse(highest)) > 0 ? version : highest));
  }

  public override updated(before: string, after: string): boolean {
    if (!after) return false;
    if (!before) return true;

    return compare(parse(after), parse(before)) > 0;
  }

  public override message(before: string, after: string, item: string): string {
    const label = item === 'latest' ? 'Python' : `Python ${item}`;

    if (!before) {
      return `${label}: first seen version is ${after}`;
    }

    return `${label}: new version ${after} (was ${before})`;
  }
}
