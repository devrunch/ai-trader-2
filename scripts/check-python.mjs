#!/usr/bin/env node
// Lint, format, types and tests for each Python service. Tests that need Docker run in `pnpm test:sandbox`.
import { spawnSync } from 'node:child_process';

const CHECKS = [['ruff', 'check', '.'], ['ruff', 'format', '--check', '.'], ['mypy'], ['pytest']];

for (const service of ['compute', 'sandbox']) {
  for (const check of CHECKS) {
    console.log(`\n${service}: ${check.join(' ')}`);
    const { status, error } = spawnSync('uv', ['--directory', `services/${service}`, 'run', '--frozen', ...check], { stdio: 'inherit' });
    if (error) throw error;
    if (status !== 0) process.exit(status ?? 1);
  }
}
