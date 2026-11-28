#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { detectRuntimeProfile } from './runtime-profile.mjs';

const argv = process.argv.slice(2);
const command = argv[0] ?? 'setup';
const rootIndex = argv.indexOf('--root');
const rootDir = path.resolve(rootIndex >= 0 && argv[rootIndex + 1] ? argv[rootIndex + 1] : process.env.PARAMETRIX_ROOT_DIR ?? process.cwd());
const installQwen = argv.includes('--qwen') || command === 'install-qwen';

function usage() {
  console.log(`ParametrIX environment installer\n\n  parametrix profile [--root DIR]\n  parametrix setup [--qwen] [--root DIR]\n  parametrix install-qwen [--root DIR]\n  parametrix onboard [user|devops|agent]\n\nSupported runtimes: Linux/macOS/Windows on ARM64 or x64.\nNative Qwen installer: Linux ARM64/x64 via llama.cpp + GGUF.`);
}

function run(commandName, args, options = {}) {
  const result = spawnSync(commandName, args, {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, PARAMETRIX_ROOT_DIR: rootDir },
    ...options,
  });
  if (result.error) throw result.error;
  if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
}

if (command === 'help' || command === '--help' || command === '-h') {
  usage();
  process.exit(0);
}

const profile = detectRuntimeProfile();
if (command === 'profile' || command === 'env') {
  console.log(JSON.stringify({ ...profile, rootDir }, null, 2));
  process.exit(profile.status === 'SUPPORTED' ? 0 : 1);
}

if (!['setup', 'install', 'install-qwen', 'onboard'].includes(command)) {
  console.error(`Unknown command: ${command}`);
  usage();
  process.exit(2);
}

if (profile.status !== 'SUPPORTED') {
  console.error(`Unsupported Parametrix runtime: ${profile.target}. Supported: ${profile.requirements.supportedPlatforms.join(', ')} on ${profile.requirements.supportedArchitectures.join(', ')}.`);
  process.exit(1);
}

if (command === 'onboard') {
  const audience = argv.find((value) => ['user', 'devops', 'agent'].includes(value)) ?? 'all';
  run('bash', ['scripts/onboard_anticagada.sh', audience]);
  process.exit(0);
}

if (command !== 'install-qwen' && existsSync(path.join(rootDir, 'package-lock.json'))) {
  console.log(`Installing npm dependencies in ${rootDir} with npm ci...`);
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci']);
}

if (installQwen) {
  if (!profile.execution.nativeQwenSupported) {
    console.log(`Native Qwen is not installed automatically on ${profile.target}. Use the Qwen/OpenAI-compatible endpoint configured for this platform.`);
  } else {
    console.log(`Installing native Qwen for ${profile.target} in ${rootDir}...`);
    run('bash', [path.join(import.meta.dirname, 'install_qwen_local.sh')]);
  }
}

console.log(JSON.stringify({
  ok: true,
  command,
  rootDir,
  target: profile.target,
  nativeQwenSupported: profile.execution.nativeQwenSupported,
  next: ['parametrix profile', 'parametrix onboard user', 'parametrix diagnose'],
}, null, 2));
