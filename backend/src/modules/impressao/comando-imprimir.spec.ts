import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O COMANDO "IMPRIMIR" DA NUVEM NO SERVIDOR DA LOJA (edge/comando-imprimir.mjs; o SQL está em impressao-fila.spec.ts).
//  • IMP-R1-05: o trabalho nasce com o id do comando + impressora — o mesmo comando não duplica, dois comandos são dois.
//  • IMP-R1-06: a impressora que ainda não desceu fazia o comando ser confirmado "ok" sem trabalho — a nuvem dava por feito.
//    Agora o comando espera (sem confirmar) até 20 min e só então vira erro, com o motivo.
describe('o comando "imprimir" da nuvem no servidor da loja (IMP-R1-05 e 06)', () => {
  let r: any;
  beforeAll(() => {
    const p = spawnSync(process.execPath, [join(__dirname, 'comando-imprimir.cenarios.mjs')], { encoding: 'utf8', timeout: 30_000 });
    if (p.status !== 0) throw new Error(`cenários falharam: ${p.stderr || p.error}`);
    r = JSON.parse(p.stdout.trim().split('\n').pop()!);
  });

  it('IMP-R1-05: o id do trabalho é o mesmo para o mesmo comando e impressora, e outro para outro comando', () => {
    expect(r.ids).toEqual({ formato: true, mesmoComando: true, outroComando: true, outraImpressora: true, semComandoSempreNovo: true });
  });

  it('IMP-R1-06: sem a impressora aqui, o comando espera (sem confirmar) e só vira erro passado o prazo da impressora', () => {
    expect(r.gravou).toEqual({ ok: true, resultado: 'enfileirado' });
    expect(r.repetido).toMatchObject({ ok: true });
    expect(r.semImpressoraAgora).toEqual({ esperar: true });
    expect(r.semImpressora19min).toEqual({ esperar: true });
    expect(r.semImpressoraNoPrazo.ok).toBe(false);
    expect(r.semImpressoraNoPrazo.resultado).toMatch(/não chegou a este servidor/);
    expect(r.proximoDepoisDoPrazo.ok).toBe(false);
    expect(r.desceuNoPrazo).toEqual({ ok: true, resultado: 'enfileirado' });
    expect(r.esqueceuDepoisDeGravar).toBe(true);
  });

  it('IMP-R1-06: a lista que vai à nuvem — só as que esperam no prazo; a que chegou sai na hora; no máximo 50', () => {
    expect(r.lista.sort()).toEqual(['imp-espera', 'imp-sem-banco']);
    expect(r.chegouSaiu).toBe(true);
    expect(r.vencidaFica).toBe(true); // o próximo comando dela vira erro na hora
    expect(r.teto).toBe(50);
  });
});
