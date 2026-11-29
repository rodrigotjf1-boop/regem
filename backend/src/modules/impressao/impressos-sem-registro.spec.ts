import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// IMP-R1-03 (auditoria de Impressão, 28/11/2026): o papel saiu e as três tentativas de gravar "impresso" falharam — a reserva
// vencia e o MESMO cupom saía de novo. O servidor da loja agora guarda o id num arquivo (sobrevive ao reinício do serviço) e o
// grava antes de pegar trabalho novo; se a fila entregar o id de novo, marca sem imprimir (edge/impressao-daemon.mjs). A parte
// do banco está em impressao-fila.spec.ts ("o impresso guardado para depois…").
describe('o cupom que saiu sem registro fica guardado até gravar (IMP-R1-03)', () => {
  let r: any;
  beforeAll(() => {
    const p = spawnSync(process.execPath, [join(__dirname, 'impressos-sem-registro.cenarios.mjs')], { encoding: 'utf8', timeout: 30_000 });
    if (p.status !== 0) throw new Error(`cenários falharam: ${p.stderr || p.error}`);
    r = JSON.parse(p.stdout.trim().split('\n').pop()!);
  });

  it('guarda, sobrevive ao reinício do serviço e tira o que gravou', () => {
    expect(r.vazioNoComeco).toEqual([]);
    expect(r.gravou).toBe(true);
    expect(r.depoisDoReinicio).toEqual({ tem1: true, tem2: true, tem3: false });
    expect(r.depoisDeTirar).toEqual(['job-2']);
  });

  it('arquivo estragado não derruba o serviço (começa vazio) e a troca não deixa arquivo pela metade', () => {
    expect(r.estragado).toEqual([]);
    expect(r.semTmpSobrando).toBe(true);
  });
});
