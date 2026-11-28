#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const args = process.argv.slice(2);
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const script = (relativePath) => path.join(packageRoot, relativePath);
if (args.includes('--help') || args.length === 0) {
  console.log('Parametrix CLI\n\n  parametrix profile [--root DIR]\n  parametrix setup [--qwen] [--root DIR]\n  parametrix install-qwen [--root DIR]\n  parametrix onboard [user|devops|agent]\n  parametrix diagnose [--max-attempts 1000]\n  parametrix mcp-stdio');
  process.exit(0);
}
if (['profile', 'env', 'setup', 'install', 'install-qwen', 'onboard'].includes(args[0])) {
  const result = spawnSync(process.execPath, [script('scripts/parametrix-setup.mjs'), ...args], { stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
if (args[0] === 'diagnose') {
  const result = spawnSync(process.execPath, [script('scripts/diagnose-environment.mjs'), ...args.slice(1)], { stdio: 'inherit', cwd: process.cwd() });
  process.exit(result.status ?? 1);
}
if (args[0] === 'mcp-stdio') {
  const result = spawnSync('python3', [script('scripts/hermes/parametrix_mcp_stdio.py')], { stdio: 'inherit', cwd: process.cwd() });
  process.exit(result.status ?? 1);
}
console.error(`Comando desconhecido: ${args[0]}`);
process.exit(2);
