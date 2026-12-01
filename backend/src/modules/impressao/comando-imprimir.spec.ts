import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

  // Rodada 2 (29/11/2026).
  it('IMP-R1-06: a espera gravada sobrevive ao reinício — o prazo continua, não recomeça; texto ruim não derruba', () => {
    expect(r.reinicio.ok).toBe(false);
    expect(r.reinicio.resultado).toMatch(/não chegou a este servidor/);
    expect(r.textoRuim).toBe(0);
  });

  it('IMP-R1-05: o comando de mais de 48 h não imprime de novo; sem data vale o de sempre', () => {
    expect(r.velho).toEqual({ de49h: true, de47h: false, semData: false });
  });

  it('IMP-R2-13: a página seguinte só quando a página veio cheia e inteira esperando', () => {
    expect(r.pagina).toEqual({ cheiaToda: true, umTratado: false, incompleta: false });
  });

  // Conferência da rodada 2 (30/11/2026).
  it('IMP-R1-05: o comando de mais de 48 h que chega pela 1ª vez vira ERRO com o motivo — nunca "executado" sem imprimir', () => {
    expect(r.recibo.primeiraVezCom49h.ok).toBe(false);
    expect(r.recibo.primeiraVezCom49h.resultado).toMatch(/não impresso: .*mais de 48 h.*confira e mande de novo/);
    expect(r.recibo.novoCom1h).toBeNull(); // segue para gravar e imprimir
    expect(r.recibo.semData).toBeNull();
  });

  it('IMP-R1-05: o comando repetido é reconhecido pelo RECIBO (gravado e relido), com qualquer idade — não imprime de novo', () => {
    expect(r.recibo.repetidoCom72h).toEqual({ ok: true, resultado: expect.stringMatching(/já tratado por este servidor/) });
    expect(r.recibo.repetidoCom1h.ok).toBe(true);
    expect(r.recibo.textoRuim).toBe(0);
    expect(r.recibo.prazo.ficou).toEqual(['novo']); // o recibo sem confirmação há mais de 35 dias sai
  });

  it('IMP-R2-13: o laço das páginas — 9, 10, 11 ausentes fora da lista e o disponível no fim; o teto de 5 páginas por vez', () => {
    expect(r.laco.com9).toEqual({ paginas: 1, chegou: true, depois: [] });
    expect(r.laco.com10).toEqual({ paginas: 2, chegou: true, depois: ['c009'] });
    expect(r.laco.com11).toEqual({ paginas: 2, chegou: true, depois: ['c009'] });
    // 60 fora da lista: 6 páginas — o teto é 5 por vez (sem buscar a 6ª à toa); o disponível chega na vez seguinte.
    expect(r.laco.com60).toEqual({ paginas: 5, chegou: false, depois: ['c009', 'c019', 'c029', 'c039'] });
    expect(r.laco.jaRecebida).toBe(1); // a página que veio na batida não é buscada de novo
  });

  // Rodada 3 (30/11/2026) — IMP-R2-13: com 100 ausentes (50 fora da lista) e 1 disponível, o comando dela vinha na 6ª página,
  // depois do teto de 5, e cada ciclo recomeçava do início: pendente para sempre. A posição agora fica entre os ciclos.
  it('IMP-R2-13: a posição da varredura fica entre os ciclos — o disponível depois de 50 e de 60 ausentes chega no 2º ciclo', () => {
    for (const k of ['com50', 'com60'] as const) {
      const [c1, c2] = r.posicao[k];
      expect(c1).toMatchObject({ paginas: 5, tratados: [], posicao: 'c049' }); // parou no teto: guarda onde
      expect(c2.tratados).toEqual(['disponivel']); // a página da batida tratada + a varredura de onde parou
      expect(c2.posicao).toBeNull(); // chegou ao fim: a próxima volta começa do início
    }
  });

  it('IMP-R1-06: a espera só fica gravada quando o banco confirma; a falha se repete na volta seguinte', () => {
    expect(r.gravarEspera).toEqual({ depoisDaFalha: '{}', depoisDaVolta: '{"imp":1}', escritas: 2, falhas: ['o banco recusou'] });
  });

  it('IMP-R3-05: o conflito passageiro (40001, impasse, conexão) na gravação se repete; a recusa de verdade sobe na hora', () => {
    expect(r.passageira).toEqual({
      umConflito: 'gravado',
      impasseEConexao: 'gravado',
      tresConflitos: 'subiu 40001', // esgotadas as vezes: sobe — o comando fica SEM confirmar (não vira erro)
      definitiva: 'subiu 23503',
      eh: [true, true, true, true, true, false, false],
      porMensagem: true,
    });
  });

  it('o sync-daemon usa as peças da rodada 3 (posição entre ciclos, gravação da espera, falha passageira sem confirmar)', () => {
    const s = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
    expect(s).toMatch(/const posicaoDosComandos = \{ depois: null \};/);
    expect(s).toMatch(/cursor: posicaoDosComandos,/);
    expect(s).toMatch(/esperaGravada = await gravarSeMudou\(\{/);
    expect(s).not.toMatch(/setState\(CHAVE_ESPERA_IMPRESSORA, texto\)\.catch\(\(\) => \{\}\)/);
    expect(s).toMatch(/await gravarEspera\(\); \/\/ a gravação que falhou no ciclo anterior se repete/);
    expect(s).toMatch(/const r = await repetirSePassageira\(\(\) => imprimirDaNuvem\(c\.dados, c\.id, c\.criadoEm\)\);/);
    // Rodada 4: a regra vale também para o teste e a DANFE (`COMANDOS_QUE_IMPRIMEM`).
    expect(s).toMatch(/if \(COMANDOS_QUE_IMPRIMEM\.has\(c\.comando\) && ehFalhaPassageira\(e\)\) \{[\s\S]{0,300}esperaram\+\+;\s*continue;/);
  });

  it('o sync-daemon usa as peças (recibo antes de gravar, recibo tirado com a confirmação aceita, o laço das páginas)', () => {
    const s = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8');
    // Rodada 4 (IMP-R1-05): as 48 h pela hora da nuvem (`agoraNaNuvem`); o recibo sai também do teste (`COMANDOS_QUE_IMPRIMEM`).
    // Rodada 5: a decisão saiu para `enfileirarImprimirDoComando` (comando-imprimir.mjs, com teste no Postgres); o daemon passa a
    // hora da nuvem e os recibos.
    const imprimir = s.slice(s.indexOf('async function imprimirDaNuvem('), s.indexOf("// Comando 'alterar_pedido'"));
    expect(imprimir).toMatch(/const resposta = await enfileirarImprimirDoComando\(\{[\s\S]{0,400}agora: await agoraNaNuvem\(\),[\s\S]{0,200}recibos: recibosDeComandos,/);
    expect(s).toMatch(/if \(resposta\.ok && comandoId\) \{\s*recibosDeComandos\.set\(String\(comandoId\), Date\.now\(\)\);\s*await gravarRecibos\(\);/);
    expect(s).toMatch(/if \(COMANDOS_QUE_IMPRIMEM\.has\(c\.comando\) && ack\?\.ok && recibosDeComandos\.delete\(String\(c\.id\)\)\) await gravarRecibos\(\);/);
    expect(s).toMatch(/await percorrerPaginasDeComandos\(\{/);
    expect(s).not.toMatch(/comandoVelho\(criadoEm, Date\.now\(\)\)\) return \{ ok: true/);
  });
});
