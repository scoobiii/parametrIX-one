import fs from 'node:fs';
import path from 'node:path';
import { verifyVucProof, readVucProofFile } from './vuc.ts';

export interface AuditGateResult {
  id: number;
  name: string;
  passed: boolean;
  detail: string;
}

export interface CadAuditSummary {
  total: number;
  passed: number;
  failed: number;
  gates: AuditGateResult[];
}

export function runSprint0Audit(rootDir: string, nodeMajor: number): CadAuditSummary {
  const readText = (rel: string): string => {
    const p = path.join(rootDir, rel);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  };

  const gitignore = readText('.gitignore');
  const pkgText = readText('package.json');
  const vucProof = readVucProofFile(path.join(rootDir, 'proof/vuc-latest.json'));
  const vucVerify = vucProof ? verifyVucProof(vucProof) : { valid: false, reason: 'proof/vuc-latest.json ausente' };

  const checks: Array<{ name: string; passed: boolean; detail: string }> = [
    { name: 'Node.js >= 22 ativo', passed: nodeMajor >= 22, detail: `Node major=${nodeMajor}` },
    { name: '.gitignore trava *.db', passed: gitignore.includes('*.db'), detail: 'Regra *.db em .gitignore' },
    { name: '.gitignore trava *.sqlite', passed: gitignore.includes('*.sqlite'), detail: 'Regra *.sqlite em .gitignore' },
    { name: '.gitignore trava .env*', passed: gitignore.includes('.env*'), detail: 'Regra .env* em .gitignore' },
    { name: '.gitignore libera .env.example', passed: gitignore.includes('!.env.example'), detail: 'Regra !.env.example em .gitignore' },
    { name: 'scripts/onboard.sh existe', passed: fs.existsSync(path.join(rootDir, 'scripts/onboard.sh')), detail: 'Script idempotente de onboard' },
    { name: 'scripts/vuc-proof.ts existe', passed: fs.existsSync(path.join(rootDir, 'scripts/vuc-proof.ts')), detail: 'Gerador CLI de prova VUC' },
    { name: 'package.json define predev', passed: pkgText.includes('"predev"'), detail: 'Hook predev configurado' },
    { name: 'package.json define onboard', passed: pkgText.includes('"onboard"'), detail: 'Script onboard configurado' },
    { name: 'package.json define vuc:proof', passed: pkgText.includes('"vuc:proof"'), detail: 'Script vuc:proof configurado' },
    { name: 'package.json define audit:cad', passed: pkgText.includes('"audit:cad"'), detail: 'Script audit:cad configurado' },
    { name: 'package.json define lint', passed: pkgText.includes('"lint"'), detail: 'Script lint configurado' },
    { name: 'vitest.config.ts exige 100% lines', passed: readText('vitest.config.ts').includes('lines: 100'), detail: 'Threshold V8 lines=100' },
    { name: 'vitest.config.ts exige 100% functions', passed: readText('vitest.config.ts').includes('functions: 100'), detail: 'Threshold V8 functions=100' },
    { name: 'vitest.config.ts exige 100% branches', passed: readText('vitest.config.ts').includes('branches: 100'), detail: 'Threshold V8 branches=100' },
    { name: 'vitest.config.ts exige 100% statements', passed: readText('vitest.config.ts').includes('statements: 100'), detail: 'Threshold V8 statements=100' },
    { name: 'Motor VUC Ed25519 presente', passed: fs.existsSync(path.join(rootDir, 'src/core/vuc.ts')), detail: 'src/core/vuc.ts' },
    { name: 'Dual SQLite Store presente', passed: fs.existsSync(path.join(rootDir, 'src/core/sqliteStore.ts')), detail: 'src/core/sqliteStore.ts' },
    { name: 'Auth + GAD 20% presente', passed: fs.existsSync(path.join(rootDir, 'src/core/authGad.ts')), detail: 'src/core/authGad.ts' },
    { name: 'Registro de legados presente', passed: fs.existsSync(path.join(rootDir, 'src/core/legacyRegistry.ts')), detail: 'src/core/legacyRegistry.ts' },
    { name: 'Diretório legacy/ inicializado', passed: fs.existsSync(path.join(rootDir, 'legacy')), detail: 'legacy/' },
    { name: 'Manifesto legacy SHA-256 presente', passed: fs.existsSync(path.join(rootDir, 'proof/vuc-legacy-manifest.txt')), detail: 'proof/vuc-legacy-manifest.txt' },
    { name: 'Banco data/parametrix.db existe', passed: fs.existsSync(path.join(rootDir, 'data/parametrix.db')), detail: 'data/parametrix.db' },
    { name: 'Banco data/parametrix.sqlite existe', passed: fs.existsSync(path.join(rootDir, 'data/parametrix.sqlite')), detail: 'data/parametrix.sqlite' },
    { name: 'Prova proof/vuc-latest.json emitida', passed: vucProof !== null, detail: vucProof ? vucProof.vuc_id : 'ausente' },
    { name: 'Assinatura Ed25519 VUC verificada', passed: vucVerify.valid, detail: vucVerify.reason },
  ];

  const gates: AuditGateResult[] = checks.map((c, idx) => ({
    id: idx + 1,
    name: c.name,
    passed: c.passed,
    detail: c.detail,
  }));

  const passed = gates.filter((g) => g.passed).length;
  return {
    total: gates.length,
    passed,
    failed: gates.length - passed,
    gates,
  };
}
