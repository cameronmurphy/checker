import { mkdtempSync } from 'node:fs';

process.env.HOME = mkdtempSync('/tmp/checker-test-home-');
