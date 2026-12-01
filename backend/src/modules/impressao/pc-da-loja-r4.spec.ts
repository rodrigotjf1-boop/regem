import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PC DA LOJA E OS COMANDOS DA NUVEM — auditoria de Impressão, RODADA 4 (30/11/2026). As peças do edge rodam em Node puro no
// pc-da-loja-r4.cenarios.mjs; aqui se confere o resultado e que o servidor da loja, o agente e a estação usam essas peças. O
// comando "testar impressora" contra o Postgres está no impressao-fila.spec.ts (IMP-R4-08/09).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const fonte = (arq: string) => readFileSync(join(EDGE, arq), 'utf8').replace(/\r\n/g, '\n');

describe('PC da loja e comandos da nuvem — auditoria de Impressão, rodada 4', () => {
  let r: any;
  beforeAll(() => {
    const p = spawnSync(process.execPath, [join(__dirname, 'pc-da-loja-r4.cenarios.mjs')], { encoding: 'utf8', timeout: 60_000 });
    if (p.status !== 0) throw new Error(`cenários falharam: ${p.stderr || p.error}`);
    r = JSON.parse(p.stdout.trim().split('\n').pop()!);
  });

  // O auditor: 47h59 recusado com o PC 90 s adiantado; 48h01 aceito com o PC 90 s atrasado.
  it('IMP-R1-05: as 48 h do comando contam pela hora da NUVEM — as duas bordas com o desvio do PC', () => {
    expect(r.relogio.de47h59ComPcAdiantado).toEqual({ comoEra: 'recusa', agora: 'imprime' });
    expect(r.relogio.de48h01ComPcAtrasado).toEqual({ comoEra: 'imprime', agora: 'recusa' });
    expect(r.relogio.de47h59Certo).toEqual({ comoEra: 'imprime', agora: 'imprime' });
    expect(r.relogio.de48h01Certo).toEqual({ comoEra: 'recusa', agora: 'recusa' });
    expect(r.relogio.reciboPrimeiro).toEqual({ ok: true, resultado: expect.stringMatching(/já tratado por este servidor/) });
    expect(r.relogio.semMedida).toEqual([1000, 1000, 1000, 1000 - 12_000]);
  });

  it('IMP-R1-05: o servidor da loja decide as 48 h do "imprimir" e do teste pela hora da nuvem (o desvio medido no recebimento)', () => {
    const s = fonte('sync-daemon.mjs');
    expect(s).toMatch(/async function agoraNaNuvem\(\) \{[\s\S]{0,200}getState\('relogio_desvio_s', ''\)[\s\S]{0,200}agoraDaNuvem\(Date\.now\(\)/);
    // Rodada 5: o "imprimir" decide em `enfileirarImprimirDoComando` (com teste); o daemon passa a hora da nuvem.
    const imprimir = s.slice(s.indexOf('async function imprimirDaNuvem('), s.indexOf("// Comando 'alterar_pedido'"));
    expect(imprimir).toMatch(/enfileirarImprimirDoComando\(\{[\s\S]{0,400}agora: await agoraNaNuvem\(\),/);
    const teste = s.slice(s.indexOf('async function enfileirarTesteLocal('), s.indexOf('// Comandos remotos (Fase 4)'));
    expect(teste).toMatch(/agora: await agoraNaNuvem\(\),/);
    expect(s).not.toMatch(/antesDeGravarOComando\(\{[^}]*agora: Date\.now\(\)/);
  });

  it('IMP-R4-09: o "imprimir" sem impressora ou sem texto é ERRO com o motivo (era "executado")', () => {
    expect(r.imprimirSemDestino.semImpressora).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: o comando veio sem a impressora/) });
    expect(r.imprimirSemDestino.semTexto).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: o comando veio sem o texto/) });
    expect(r.imprimirSemDestino.completo).toBeNull();
    expect(fonte('sync-daemon.mjs')).not.toMatch(/return \{ ok: true, resultado: 'sem impressora ou sem conteúdo' \}/);
  });

  it('IMP-R4-09: a DANFE sem impressora de cupom ESPERA (reativar no prazo resolve) e depois é erro; nunca "executado" sem sair', () => {
    expect(r.danfe.semTexto).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: o comando da DANFE veio sem o texto/) });
    expect(r.danfe.semImpressora).toEqual({ esperar: true });
    expect(r.danfe.semImpressora19min).toEqual({ esperar: true });
    expect(r.danfe.reativada).toEqual({ ok: true, resultado: 'DANFE enfileirada' });
    expect(r.danfe.esqueceu).toBe(true);
    expect(r.danfe.jaNaFila).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.danfe.repetida).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.danfe.noPrazo).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: nenhuma impressora de cupom ativa nesta loja em 20 min/) });
    // Rodada 5 (IMP-R4-09): passado o prazo a anotação FICA — o erro se repete até a nuvem aceitar a confirmação (antes saía e a
    // confirmação perdida fazia o comando voltar a esperar 20 min).
    expect(r.danfe.noPrazoEsqueceu).toBe(false);
  });

  it('IMP-R4-08/09: o servidor da loja grava o teste e a DANFE com o id do comando e trata "esperar" sem confirmar', () => {
    const s = fonte('sync-daemon.mjs');
    // A gravação antiga do teste (id novo a cada execução) saiu.
    expect(s).not.toMatch(/insert into impressao_job \(tenant_id, unidade_id, equipamento_id, via, conteudo\)\s*values \(\$1, \$2, \$3, 'teste', \$4\)/);
    expect(s).toMatch(/const resposta = await enfileirarTesteDoComando\(\{/);
    // Rodada 5 (IMP-R4-08): a DANFE pela função com teste (`enfileirarDanfeDoComando`), com o id só do comando.
    expect(s).toMatch(/const resposta = await enfileirarDanfeDoComando\(\{/);
    expect(s).not.toMatch(/resultado = `teste enfileirado em \$\{n\} impressora\(s\)`/);
    const ramo = s.slice(s.indexOf("} else if (c.comando === 'testar_impressora' || c.comando === 'imprimir_danfe') {"), s.indexOf("} else if (c.comando === 'imprimir') {"));
    expect(ramo).toMatch(/if \(r\.esperar\) \{[\s\S]{0,300}esperaram\+\+;\s*continue;/);
    expect(ramo).toMatch(/ok = r\.ok;\s*resultado = r\.resultado;/);
    expect(s).toMatch(/const COMANDOS_QUE_IMPRIMEM = new Set\(\['imprimir', 'testar_impressora', 'imprimir_danfe'\]\);/);
    expect(s).toMatch(/if \(COMANDOS_QUE_IMPRIMEM\.has\(c\.comando\) && ehFalhaPassageira\(e\)\) \{/);
    expect(s).toMatch(/if \(COMANDOS_QUE_IMPRIMEM\.has\(c\.comando\) && ack\?\.ok && recibosDeComandos\.delete\(String\(c\.id\)\)\) await gravarRecibos\(\);/);
  });

  // O auditor: rede recebe sem confirmar o fechamento; as 3 confirmações falham; o agente reinicia e, ao reler o mesmo id, a única
  // confirmação aceita ia SEM a incerteza — a nuvem voltava a impressora a "pronta".
  it('IMP-R4-06: o recibo guarda a entrega incerta — reiniciado, o agente confirma COM a incerteza', () => {
    expect(r.incerta.tem).toBe(true);
    expect(r.incerta.incerta).toMatch(/não fechou a conexão/);
    expect(r.incerta.aviso).toEqual({ maquina: 'CAIXA-A', tentativa: 'abcdef0123456789', incerta: r.incerta.incerta });
    expect(r.incerta.certa).toBeNull();
    expect(r.incerta.depoisDeCompactar).toEqual({ incerta: r.incerta.incerta, certo: null, tem: true });
    expect(r.incerta.limpo).toBe('linha1 com tab linha2');
    const agente = fonte('print-agent.mjs');
    expect(agente).toMatch(/if \(memoria\.tem\(job\.id\)\) \{ await confirmarImpresso\(job, memoria\.incerta\(job\.id\)\); return 'ok'; \}/);
    expect(agente).toMatch(/lembrarImpresso\(job\.id, incerta\); \/\/ ANTES do ACK/);
    const estacao = fonte('estacao-impressao.mjs');
    expect(estacao).toMatch(/const jaIncerta = memoria\.incerta\(job\.id\);\s*if \(jaIncerta\) anotar\(job\.equipamentoId, 'sem_resposta', jaIncerta\);/);
    expect(estacao).toMatch(/lembrarImpresso\(job\.id, incerta\); \/\/ ANTES da confirmação/);
  });

  // O auditor: depois do envio, falha de disco + perda do ACK deixavam o id só na memória; reiniciou e emitiu dois buffers.
  it('IMP-R2-07: a via só sai com a anotação no disco; a gravação que falha depois do envio não faz o reinício emitir de novo', () => {
    expect(r.disco).toMatchObject({ primeira: 1, segunda: 0, gravouORecibo: false });
    expect(r.disco.incerta).toMatch(/a via 1 foi interrompida no meio do envio/);
    expect(r.disco.semDiscoNenhum).toEqual({ emitidas: 0, semRecibo: true });
    expect(r.disco.metade).toEqual({ gravouNaSegunda: true, tem: true, seguinte: true, linhas: 3 });
    // O agente e a estação: a anotação ANTES de cada via, e sem ela a via não sai (o motivo vai ao servidor).
    for (const arq of ['print-agent.mjs', 'estacao-impressao.mjs']) {
      const f = fonte(arq);
      const laco = f.slice(f.indexOf('async function imprimirJob('), f.indexOf('if (perdeu) {'));
      const anota = laco.indexOf('if (!memoria.comecarVia(job.id, ret.base + enviadas + 1)) { semRecibo = true; break; }');
      const envia = laco.search(/await (enviar|enviarWindows)\(/);
      expect(anota).toBeGreaterThan(-1);
      expect(envia).toBeGreaterThan(anota);
      expect(laco).toMatch(/enviadas\+\+;\s*memoria\.lembrarParcial\(job\.id, ret\.base \+ enviadas\);/);
      expect(f).toMatch(/if \(semRecibo\) ultimoErro = SEM_RECIBO_NO_DISCO;/);
    }
  });

  // O auditor: matar o processo depois da 1ª via e antes da 2ª → no processo seguinte saíam 2 vias, sem marca.
  it('IMP-R1-07: o progresso de cada via fica no disco — a retomada sai só a que falta; a interrompida no meio é incerta', () => {
    expect(r.duasVias).toMatchObject({ antes: 1, depois: 1, incerta: null });
    expect(r.duasVias.noMeio).toMatchObject({ antes: 2, depois: 0, recibo: true, reciboIncerto: true });
    expect(r.duasVias.noMeio.incerta).toMatch(/a via 2 foi interrompida/);
    expect(r.duasVias.tres).toEqual({ emitidas: 1, incerta: expect.stringMatching(/a via 2 foi interrompida/) });
    expect(r.duasVias.marcado).toEqual({ base: 0, vias: 2, incerta: null }); // com a marca: o conjunto, marcado
    expect(r.duasVias.recusada).toEqual({ base: 0, vias: 1, incerta: null }); // não entregue: sai de novo
    const estacao = fonte('estacao-impressao.mjs');
    expect(estacao).toMatch(/const ret = retomadaDoCupom\(\{ conteudo: job\.conteudo, vias: job\.vias, jaSairam: memoria\.parcial\(job\.id\), interrompida: memoria\.interrompida\(job\.id\) \}\);/);
  });

  // O auditor: o histórico mostrava o cupom AUTOMÁTICO como impresso com a própria estação pedindo conferência.
  it('IMP-R4-07: o cupom automático com entrega incerta entra no histórico como "incerto" (o ícone diz "confira a via")', () => {
    const estacao = fonte('estacao-impressao.mjs');
    const ok = estacao.slice(estacao.indexOf('  if (enviadas >= vias) {', estacao.indexOf('async function imprimirJob(')), estacao.indexOf("return travou ? 'travou' : 'ok';", estacao.indexOf('async function imprimirJob(')));
    expect(ok).toMatch(/registrar\(job, incerta \? 'incerto' : 'impresso'\);/);
    expect(ok).not.toMatch(/registrar\(job, 'impresso'\);/);
    expect(fonte('bandeja/RegemEstacao.cs')).toContain('if (s == "incerto") return "enviado sem confirmacao - confira a via";');
  });

  // O auditor: a consulta manual da lista ANTIGA terminava depois de uma batida que já trazia a lista vazia; a estação repunha
  // a USB-A e emitia nela.
  it('IMP-R2-08: só a leitura pedida por último vale — a lista antiga que chega depois não volta; a reimpressão é recusada', () => {
    expect(r.leitura).toEqual({
      aplicouBatida: true, aplicouManual: false, decisao: { recusa: expect.stringMatching(/não está mais ligada/) }, emOrdem: true, repetida: false,
    });
    const estacao = fonte('estacao-impressao.mjs');
    const bater = estacao.slice(estacao.indexOf('async function bater() {'), estacao.indexOf('// A fila ANTIGA (mig 326)'));
    expect(bater.indexOf('const vez = ordemDaLista.comecar();')).toBeLessThan(bater.indexOf("await api('POST', '/impressao/estacao/batida'"));
    expect(bater).toMatch(/if \(ordemDaLista\.aplicar\(vez\)\) \{\s*impressorasDaEstacao = r\.json\.impressoras;/);
  });

  it('IMP-R2-04 (estação): a decisão da fila antiga só vai ao servidor com os ids que o diálogo mostrou', () => {
    expect(r.filaAntiga.semIds.recusa).toMatch(/^Nada foi feito/);
    expect(r.filaAntiga.vazia.recusa).toMatch(/^Nada foi feito/);
    expect(r.filaAntiga.lixo.recusa).toMatch(/^Nada foi feito/);
    expect(r.filaAntiga.certa).toEqual({ ids: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] });
    const estacao = fonte('estacao-impressao.mjs');
    const decidir = estacao.slice(estacao.indexOf('async function decidirFilaAntiga('), estacao.indexOf('// Parear pelo ícone'));
    expect(decidir).toMatch(/const escolha = idsDaDecisaoDaFilaAntiga\(corpo\?\.ids\);\s*if \(escolha\.recusa\) throw new Error\(escolha\.recusa\);/);
    expect(decidir).toMatch(/\{ acao, ids: escolha\.ids \}/);
    expect(decidir).not.toMatch(/\.\.\.\(ids \? \{ ids \} : \{\}\)/);
  });
});
