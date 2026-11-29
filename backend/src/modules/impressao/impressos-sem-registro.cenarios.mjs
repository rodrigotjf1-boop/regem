// Cenários do registro local do cupom que saiu sem a confirmação gravada (edge/impressos-sem-registro.mjs, IMP-R1-03). Roda em
// Node puro (o módulo é ESM; o jest é CommonJS) e imprime o resultado em JSON na última linha.
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registroLocal } from '../../../edge/impressos-sem-registro.mjs';

const pasta = mkdtempSync(join(tmpdir(), 'impressos-sem-registro-'));
const arquivo = join(pasta, 'logs', 'impressao-saiu-sem-registro.json');
const r = {};
try {
  const a = registroLocal(arquivo);
  r.vazioNoComeco = a.lista();
  r.gravou = a.guardar('job-1');
  a.guardar('job-2');
  // O serviço reiniciou: um registro NOVO lê o mesmo arquivo.
  const b = registroLocal(arquivo);
  r.depoisDoReinicio = { tem1: b.tem('job-1'), tem2: b.tem('job-2'), tem3: b.tem('job-3') };
  b.tirar('job-1');
  r.depoisDeTirar = registroLocal(arquivo).lista();
  // Arquivo estragado: começa vazio, sem lançar.
  writeFileSync(arquivo, '{ isto não é json');
  r.estragado = registroLocal(arquivo).lista();
  r.semTmpSobrando = !existsSync(`${arquivo}.tmp`);
} finally {
  rmSync(pasta, { recursive: true, force: true });
}
console.log(JSON.stringify(r));
