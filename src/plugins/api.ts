import { plugin } from 'bun';
import * as zod from 'zod';
import * as comparator from '../comparator/base.ts';
import * as caseInsensitive from '../comparator/case-insensitive.ts';
import * as debian from '../comparator/debian.ts';
import * as int from '../comparator/int.ts';
import * as semver from '../comparator/semver.ts';
import * as semverMajor from '../comparator/semver-major.ts';
import * as strlen from '../comparator/strlen.ts';
import * as parse from '../parse.ts';
import * as destination from './destination/base.ts';
import * as source from './source/base.ts';

export const PLUGIN_MODULES: Record<string, object> = {
  'checker/plugins/source': source,
  'checker/plugins/destination': destination,
  'checker/comparator': comparator,
  'checker/comparator/case-insensitive': caseInsensitive,
  'checker/comparator/debian': debian,
  'checker/comparator/int': int,
  'checker/comparator/semver': semver,
  'checker/comparator/semver-major': semverMajor,
  'checker/comparator/strlen': strlen,
  'checker/parse': parse,
  zod,
};

let registered = false;

export function registerPluginModules(): void {
  if (registered) return;
  registered = true;

  plugin({
    name: 'checker',
    setup(build) {
      for (const [specifier, exports] of Object.entries(PLUGIN_MODULES)) {
        build.module(specifier, () => ({ exports: exports as Record<string, unknown>, loader: 'object' }));
      }
    },
  });
}
