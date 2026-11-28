import { runSprint0Audit } from '../src/core/cadAudit.ts';

const nodeMajor = Number(process.versions.node.split('.')[0]);
const summary = runSprint0Audit(process.cwd(), nodeMajor);

for (const gate of summary.gates) {
  const marker = gate.passed ? 'PASS' : 'FAIL';
  console.log(`[${String(gate.id).padStart(2, '0')}/${summary.total}] ${marker} - ${gate.name} (${gate.detail})`);
}

console.log(`Resultado Auditoria: ${summary.passed}/${summary.total}`);
if (summary.failed > 0) {
  process.exit(1);
}
