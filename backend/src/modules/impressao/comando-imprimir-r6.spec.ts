import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A IMPRESSÃO NO SERVIDOR DA LOJA — auditoria da Impressão, RODADA 6 (02/12/2026), contra um Postgres de verdade (num esquema
// descartável, com as migrations reais da fila — como `comando-imprimir-r5.spec.ts`), pelo `comando-imprimir-r6.cenarios.mjs`:
//  • IMP-R6-01: o comando de etiqueta não confirma sucesso com a fila vazia quando o cadastro reativa a impressora no meio;
//  • IMP-R6-04: a DANFE gravada pela versão anterior não ganha a 2ª via quando a padrão muda na atualização;
//  • IMP-R6-05: o erro da DANFE (prazo de 20 min) não vira sucesso quando o relógio do PC volta depois do erro;
//  • IMP-R6-12: o worker do servidor da loja (o processo de verdade) não manda outra via ORIGINAL depois que a estação assume.
// CENARIO_EDGE (opcional, só para a prova no código antigo): a pasta com os módulos do edge a usar; CENARIO_DAEMON: o arquivo do
// worker dentro de `edge/` (ex.: uma cópia da versão antiga).

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('comando-imprimir-r6.spec: sem TEST_PG_URL — PULADO');

const RAIZ = join(__dirname, '..', '..', '..');
const MIGRATIONS = [
  '036_impressao.sql',
  '055_impressora_vias.sql',
  '092_impressora_escpos.sql',
  '100_terminal_impressora.sql',
  '120_impressora_local_usb.sql',
  '167_impressao_papel_multiplo.sql',
  '168_impressao_vias_etiqueta.sql',
  '177_impressao_edge_materializa.sql',
  '179_impressora_papel_etiqueta.sql',
  '180_impressora_linguagem_etiqueta.sql',
  '221_impressao_claim_lease.sql',
  '267_impressao_agente_maquina_fila.sql',
  '268_impressao_aviso_reimpressao.sql',
  '269_impressora_status_codepage_comando_destino.sql',
  '324_estacao_impressao.sql',
  '326_impressao_fila_antiga.sql',
  '327_impressao_regras_documento.sql',
];

const T = randomUUID();
const LOJA = randomUUID();
const LOJA_OUTRA = randomUUID();
const LOJA_VAZIA = randomUUID(); // loja sem impressora de cupom
const P1 = randomUUID(); // Caixa 1 (a padrão antes da atualização)
const P2 = randomUUID(); // Caixa 2 (a padrão depois)
const ETQ_R6 = randomUUID(); // etiquetadora da loja (a do comando de etiqueta)
const FILIAL_R6 = randomUUID(); // impressora que muda de loja
const ESTACAO = randomUUID(); // a estação de impressão que assume a impressora

jest.setTimeout(180_000);

descrever('impressão no servidor da loja — rodada 6 (Postgres real)', () => {
  const schema = `teste_impressao_r6_${Date.now()}`;
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const cenario = (item: string, extra: Record<string, unknown> = {}, timeout = 60_000) => {
    const p = spawnSync(process.execPath, [join(__dirname, 'comando-imprimir-r6.cenarios.mjs')], {
      encoding: 'utf8',
      timeout,
      env: {
        ...process.env,
        CENARIO_PG: JSON.stringify({
          schema, item, tenant: T, loja: LOJA, lojaOutra: LOJA_OUTRA, lojaVazia: LOJA_VAZIA, p1: P1, p2: P2, etqR6: ETQ_R6,
          filialR6: FILIAL_R6, estacao: ESTACAO, novaCupom: randomUUID(), impA: randomUUID(), impB: randomUUID(), impC: randomUUID(),
          edge: process.env.CENARIO_EDGE || undefined, daemon: process.env.CENARIO_DAEMON || undefined, ...extra,
        }),
      },
    });
    if (p.status !== 0) throw new Error(`cenário ${item} falhou: ${p.stderr || p.error}`);
    return JSON.parse(p.stdout.trim().split('\n').pop()!);
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${schema}` });
    await q(`create schema ${schema}`);
    await q(`create table empresa (id uuid primary key)`);
    await q(`create table complemento (id uuid primary key)`);
    await q(`create table equipamento (
      id uuid primary key, tenant_id uuid not null, unidade_id uuid, nome text,
      tipo text not null, papel text, ativo boolean not null default true,
      padrao boolean not null default false, created_at timestamptz not null default now())`);
    await q(`create table delivery_config (id uuid primary key)`);
    for (const m of MIGRATIONS) await q(readFileSync(join(RAIZ, '..', 'database', 'migrations', m), 'utf8'));
    await q(`insert into empresa (id) values ($1)`, [T]);
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, faz_cupom, padrao, created_at) values
         ($1,$3,$4,'Caixa 1','impressora','10.0.5.1',true,true, now() - interval '2 days'),
         ($2,$3,$4,'Caixa 2','impressora','10.0.5.2',true,false, now() - interval '1 day')`,
      [P1, P2, T, LOJA],
    );
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, faz_etiqueta, faz_cupom, linguagem_etiqueta, ativo) values
         ($1,$3,$4,'Zebra da cozinha','impressora','10.0.5.3',true,false,'zpl',true),
         ($2,$3,$5,'Caixa itinerante','impressora','10.0.6.1',false,true,'escpos',true)`,
      [ETQ_R6, FILIAL_R6, T, LOJA, LOJA_OUTRA],
    );
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, tipo) values ($1,$2,$3,'Estação do caixa','estacao_impressao')`, [ESTACAO, T, LOJA]);
  });

  afterAll(async () => {
    if (pool) {
      await q(apagarEsquemaDeTeste(schema));
      await pool.end();
    }
  });

  // ── IMP-R6-01 (parcial do ERR-1118) ──
  // O auditor: a impressora está desativada quando o comando tenta inserir a etiqueta; o cadastro a reativa antes da consulta que
  // explica por que a inserção não gravou. O tratador respondeu "já estava na fila (o mesmo comando)" com ZERO trabalhos, o recibo
  // reconheceu a repetição como concluída e a contagem continuou zero.
  it('IMP-R6-01: a impressora reativada entre a gravação e a explicação — o comando grava (nunca "já estava na fila" com a fila vazia)', () => {
    const r = cenario('imprimir-cadastro-muda');
    // Antes: { ok: true, resultado: 'já estava na fila (o mesmo comando)' } e 0 trabalhos.
    expect(r.reativada).toEqual({ ok: true, resultado: 'enfileirado' });
    expect(r.reativadaTrabalhos).toBe(1);
    // A repetição (com o recibo): não grava outra.
    expect(r.repeticao).toEqual({ ok: true, resultado: expect.stringMatching(/já tratado por este servidor/) });
    expect(r.repeticaoTrabalhos).toBe(1);
    // Uma ordem nova depois da reativação grava a sua (o controle do auditor).
    expect(r.novaOrdem).toEqual({ ok: true, resultado: 'enfileirado' });
    expect(r.novaOrdemTrabalhos).toBe(2);
    // Desativada DEPOIS da gravação: o trabalho está na fila (o worker dá o erro de impressora desativada).
    expect(r.desativadaDepois).toEqual({ ok: true, resultado: 'enfileirado' });
    expect(r.desativadaDepoisTrabalhos).toBe(1);
    // Desativada e continua: erro com o motivo, nada gravado.
    expect(r.desativada).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: a impressora Zebra da cozinha está desativada/) });
    expect(r.desativadaTrabalhos).toBe(0);
    // Filial: de outra loja na gravação e desta na explicação → grava; continua de outra loja → erro.
    expect(r.filialMudou).toEqual({ ok: true, resultado: 'enfileirado' });
    expect(r.filialMudouTrabalhos).toBe(1);
    expect(r.filial).toEqual({ ok: false, resultado: expect.stringMatching(/não é da loja deste servidor/) });
    expect(r.filialTrabalhos).toBe(0);
    // O cadastro que muda a cada instrução: o comando fica SEM confirmar (volta no próximo ciclo), sem recibo, fila vazia.
    expect(r.vaiEVolta).toEqual({ esperar: true, motivo: expect.stringMatching(/cadastro da impressora mudou/) });
    expect(r.vaiEVoltaTrabalhos).toBe(0);
    expect(r.vaiEVoltaRecibo).toBe(false);
  });

  // ── IMP-R6-04 (parcial do ERR-1117) ──
  // O auditor: o código anterior gravou a via de uma DANFE sem comanda na impressora A; impressa, a confirmação se perdeu, o agente
  // foi atualizado e a padrão passou a ser B; a mesma ordem voltou — dois trabalhos (um impresso em A, outro pendente em B).
  it('IMP-R6-04: a DANFE da versão anterior segura a repetição mesmo com a impressora padrão trocada na atualização', () => {
    const r = cenario('danfe-versao-anterior');
    // Antes: { ok: true, resultado: 'DANFE enfileirada' } e a 2ª DANFE pendente na Caixa 2.
    expect(r.trocada).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.trocadaDanfes).toEqual([{ imp: P1, status: 'impresso' }]);
    // Controle: a padrão mantida — uma (já era assim).
    expect(r.mantida).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.mantidaDanfes).toEqual([{ imp: P1, status: 'impresso' }]);
    // A impressora da 1ª via apagada depois: continua seguro.
    expect(r.apagada).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.apagadaDanfes).toBe(1);
    // Outra ordem (outro comando) com uma DANFE antiga na fila: grava a sua.
    expect(r.outraOrdem).toEqual({ ok: true, resultado: 'DANFE enfileirada' });
    expect(r.outraOrdemDanfes).toBe(2);
  });

  // ── IMP-R6-05 (parcial do ERR-1119) ──
  // O auditor: sem impressora de cupom, o agente encerra a ordem aos 21 min; a confirmação se perde; uma impressora é ativada e o
  // relógio é acertado para o minuto 10 antes da reentrega — a mesma ordem voltou como sucesso e criou uma via.
  it('IMP-R6-05: o erro da DANFE dado pelo prazo fica até a nuvem aceitar a confirmação — o relógio que volta não o desfaz', () => {
    const r = cenario('danfe-relogio');
    const erro = { ok: false, resultado: expect.stringMatching(/^não impresso: nenhuma impressora de cupom ativa nesta loja em 20 min/) };
    expect(r.t0).toEqual({ esperar: true });
    expect(r.t19).toEqual({ esperar: true });
    expect(r.t21).toEqual(erro);
    // Antes: { ok: true, resultado: 'DANFE enfileirada' } e uma DANFE.
    expect(r.t10).toEqual(erro);
    expect(r.t10Danfes).toBe(0);
    expect(r.t22).toEqual(erro); // sem o recuo (o controle do auditor)
    expect(r.t22Danfes).toBe(0);
    // A confirmação aceita tira tudo do comando; uma ordem nova tem o comportamento dela (sai com a impressora ativa).
    expect(r.esqueceu).toBe(true);
    expect(r.restouDoComando).toEqual([]);
    expect(r.novaOrdem).toEqual({ ok: true, resultado: 'DANFE enfileirada' });
    expect(r.novaOrdemDanfes).toBe(1);
    // O relógio que volta ANTES do prazo só alonga a espera: nem erro nem via.
    expect(r.antesT0).toEqual({ esperar: true });
    expect(r.antesT15).toEqual({ esperar: true });
    expect(r.antesVolta5).toEqual({ esperar: true });
    expect(r.antesDanfes).toBe(0);
  });

  it('IMP-R6-05: o servidor da loja só confirma o erro da DANFE gravado e o tira só com a confirmação aceita', () => {
    const s = readFileSync(join(RAIZ, 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
    const danfe = s.slice(s.indexOf('async function imprimirDanfeLocal('), s.indexOf("// Comando 'testar_impressora' (nuvem→edge)"));
    expect(danfe).toMatch(/const gravada = await gravarEsperaDanfe\(\);/);
    expect(danfe).toMatch(/if \(resposta\.ok === false && danfeSemDestinoDesde\.has\(chaveDoErroDaDanfe\(comandoId\)\) && !gravada\) \{\s*return \{ esperar: true,/);
    expect(s).toMatch(/return esperaDanfeGravada === texto;/);
    expect(s).toMatch(/if \(c\.comando === 'imprimir_danfe' && ack\?\.ok && esquecerDanfeDoComando\(danfeSemDestinoDesde, c\.id\)\) await gravarEsperaDanfe\(\);/);
  });

  // ── IMP-R6-12 ──
  // O auditor: o servidor começa um cupom de quatro vias; durante o lote a impressora passa a uma estação; a reserva de 120 s vence
  // depois da 3ª via — três originais no servidor, quatro vias de recuperação na estação e, depois, MAIS UMA ORIGINAL no servidor.
  // Controles: reatribuir sem vencer a reserva, ou vencer sem reatribuir — quatro envios e nenhuma captura pela estação.
  it('IMP-R6-12: o worker do servidor da loja para de mandar vias quando a estação assume o cupom (processo real, impressora de rede falsa)', () => {
    const r = cenario('posse-entre-vias', {}, 120_000);
    const msg = JSON.stringify({ eventos: r.eventos, log: r.log });
    // A (o achado): três originais, a estação assume — e NENHUMA original depois (antes: a 4ª original e o cupom dado por impresso).
    expect({ assumiu: r.estacaoAssumiu?.A, msg }).toEqual({ assumiu: true, msg });
    expect({ originais: r.originais.A, msg }).toEqual({ originais: 3, msg });
    expect(r.originalDepoisDaEstacao).toBe(0);
    expect(r.situacao.A).toEqual({ status: 'enviando', dono: 'estacao' }); // o cupom é da estação (não "impresso" por quem perdeu)
    // B: reatribuída sem a reserva vencer — a estação não assume e o servidor termina as quatro.
    expect(r.estacaoAssumiu.B).toBe(false);
    expect(r.originais.B).toBe(4);
    expect(r.situacao.B).toEqual({ status: 'impresso', dono: null });
    // C: a reserva venceu e ninguém assumiu — o servidor termina as quatro.
    expect(r.originais.C).toBe(4);
    expect(r.situacao.C).toEqual({ status: 'impresso', dono: null });
  });

  it('IMP-R6-12: a reserva cobre o envio de uma via (renovada antes de cada uma) e o worker para ao perder a posse', () => {
    const fila = readFileSync(join(RAIZ, 'edge', 'impressao-fila.mjs'), 'utf8');
    const escpos = readFileSync(join(RAIZ, 'edge', 'escpos.mjs'), 'utf8');
    const lease = Number(/export const LEASE_SEG = (\d+);/.exec(fila)![1]);
    const usb = Number(/PRINT_USB_LIMITE_MS \|\| (\d+)_?(\d*)\)/.exec(escpos)!.slice(1).join(''));
    expect(lease * 1000).toBeGreaterThan(usb); // a via USB mais lenta (o prazo do Windows) cabe numa reserva renovada
    const d = readFileSync(join(RAIZ, 'edge', 'impressao-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
    const laco = d.slice(d.indexOf('while (enviadas < vias) {'), d.indexOf('enviadas++;'));
    expect(laco).toMatch(/^while \(enviadas < vias\) \{[\s\S]*?if \(!\(await renovarPosse\(job\)\)\) \{\s*perdeu = true;\s*break;/);
  });
});
