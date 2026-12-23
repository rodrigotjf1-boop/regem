import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { ehDeEtiqueta as ehDeEtiquetaNaApi, etiquetaDeTeste as etiquetaDeTesteNaApi } from '../producao-pedido/fila-impressao-regras';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';
import { VIAS_MAX } from '../../common/regras-impressao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS COMANDOS DE IMPRESSÃO DA NUVEM NO SERVIDOR DA LOJA — auditoria da Impressão, RODADA 5 (01/12/2026), contra um Postgres de
// verdade (num schema descartável, com as migrations reais da fila — como `impressao-fila-r4.spec.ts`), pelo
// `comando-imprimir-r5.cenarios.mjs` (o `edge/comando-imprimir.mjs` é ESM):
//  • IMP-R4-08: a DANFE sem comanda não ganha a 2ª via quando a impressora padrão muda entre a entrega e a repetição;
//  • IMP-R4-09: o "imprimir" para a impressora desativada (ou de outra loja) é erro, e a espera da DANFE sem impressora não
//    recomeça ao reiniciar o serviço nem quando a confirmação do erro se perde;
//  • IMP-R4-11: o teste pelo comando (o que o Mister pede) numa etiquetadora ZPL/EPL sai como ETIQUETA, igual ao do painel.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('comando-imprimir-r5.spec: sem TEST_PG_URL — PULADO');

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
const P1 = randomUUID(); // impressora de cupom (a padrão no começo)
const P2 = randomUUID(); // outra impressora de cupom (vira a padrão)
const ETQ = randomUUID(); // etiquetadora ativa da loja
const INATIVA = randomUUID(); // etiquetadora DESATIVADA da loja
const LOJA_OUTRA = randomUUID();
const OUTRA = randomUUID(); // impressora de outra loja (desce para cá pela config da rede)
const LOJA_VAZIA = randomUUID(); // loja sem impressora de cupom
const EPL = randomUUID(); // etiquetadora EPL ativa da loja

jest.setTimeout(120_000);

descrever('comandos de impressão da nuvem no servidor da loja — rodada 5 (Postgres real)', () => {
  const schema = `teste_comando_imprimir_r5_${Date.now()}`;
  let pool: Pool;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const cenario = (item: string, extra: Record<string, unknown> = {}) => {
    const p = spawnSync(process.execPath, [join(__dirname, 'comando-imprimir-r5.cenarios.mjs')], {
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        ...process.env,
        CENARIO_PG: JSON.stringify({
          schema, item, tenant: T, loja: LOJA, p1: P1, p2: P2, etq: ETQ, epl: EPL, inativa: INATIVA, outraLoja: OUTRA, lojaVazia: LOJA_VAZIA,
          novaCupom: randomUUID(), ...extra,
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
      `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, faz_etiqueta, linguagem_etiqueta, ativo) values
         ($1,$4,$5,'Zebra','impressora','10.0.5.3',true,'zpl',true),
         ($2,$4,$5,'Argox velha','impressora','10.0.5.4',true,'epl',false),
         ($3,$4,$6,'Caixa da filial','impressora','10.0.6.1',false,'escpos',true),
         ($7,$4,$5,'Argox','impressora','10.0.5.5',true,'epl',true)`,
      [ETQ, INATIVA, OUTRA, T, LOJA, LOJA_OUTRA, EPL],
    );
  });

  afterAll(async () => {
    if (pool) {
      await q(apagarEsquemaDeTeste(schema));
      await pool.end();
    }
  });

  // ── IMP-R4-08 ──
  // O auditor: a mesma ordem duas vezes para a padrão gerou UM trabalho (ok); marcada a 1ª via como impressa, TROCADA a padrão e
  // reentregue a ordem: DOIS trabalhos (um impresso, outro pendente) — o id era comando + impressora de agora.
  it('IMP-R4-08: a DANFE sem comanda não sai de novo quando a impressora padrão muda entre a entrega e a repetição', () => {
    const r = cenario('danfe-padrao');
    expect(r.primeira).toEqual({ ok: true, resultado: 'DANFE enfileirada' });
    expect(r.repetida).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.depoisDaRepetida).toEqual([{ imp: P1, status: 'pendente' }]);
    // Antes: { ok: true, resultado: 'DANFE enfileirada' } e uma 2ª DANFE pendente na Caixa 2.
    expect(r.depoisDaTroca).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.fim).toEqual([{ imp: P1, status: 'impresso' }]);
    expect(r.comRecibo).toEqual({ ok: true, resultado: expect.stringMatching(/já tratado por este servidor/) });
    expect(r.fimComRecibo).toEqual(r.fim);
    // A DANFE gravada pela versão anterior (id = comando + impressora) segura a repetição depois da atualização.
    expect(r.legado).toEqual({ ok: true, resultado: 'DANFE já estava na fila' });
    expect(r.fimLegado).toHaveLength(1);
  });

  it('IMP-R4-08: o servidor da loja trata a DANFE pela função com teste e deixa o recibo do comando', () => {
    const s = readFileSync(join(RAIZ, 'edge', 'sync-daemon.mjs'), 'utf8');
    const danfe = s.slice(s.indexOf('async function imprimirDanfeLocal('), s.indexOf("// Comando 'testar_impressora' (nuvem→edge)"));
    expect(danfe).toMatch(/const resposta = await enfileirarDanfeDoComando\(\{/);
    expect(danfe).toMatch(/recibos: recibosDeComandos,/);
    expect(danfe).toMatch(/if \(resposta\.ok && comandoId\) \{\s*recibosDeComandos\.set\(String\(comandoId\), Date\.now\(\)\);\s*await gravarRecibos\(\);/);
    expect(s).not.toMatch(/idDoJobDoComando\(comandoId, alvo\)\]\)\)\.rowCount/); // a gravação antiga (id = comando + impressora)
  });

  // ── IMP-R4-09 ──
  // O auditor (1): o comando de ETIQUETA retornou sucesso e deixou um trabalho pendente para um equipamento já DESATIVADO (o teste
  // comum recusa o mesmo destino).
  it('IMP-R4-09: o "imprimir" para a impressora desativada ou de outra loja é ERRO com o motivo e não grava trabalho', () => {
    const r = cenario('imprimir-destino');
    // Antes: { ok: true, resultado: 'enfileirado' } e o trabalho pendente na Argox desativada (e na impressora da filial).
    expect(r.desativada).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: a impressora Argox velha está desativada — ative/) });
    expect(r.outraLoja).toEqual({ ok: false, resultado: expect.stringMatching(/^não impresso: a impressora Caixa da filial não é da loja deste servidor/) });
    expect(r.naoDesceu).toEqual({ esperar: true }); // a que ainda não desceu espera, como antes
    expect(r.ativa).toEqual({ ok: true, resultado: 'enfileirado' });
    expect(r.ativaDeNovo).toEqual({ ok: true, resultado: 'já estava na fila (o mesmo comando)' });
    expect(r.desativadaDepois).toEqual({ ok: true, resultado: 'já estava na fila (o mesmo comando)' });
    expect(r.outroComandoDesativada).toEqual({ ok: false, resultado: expect.stringMatching(/a impressora Zebra está desativada/) });
    expect(r.trabalhos).toEqual([{ imp: ETQ, n: 1 }]);
  });

  // Revisão de 22/12/2026 (achado 4): o papel do caixa do delivery que a nuvem manda ao servidor da loja saía com as vias do
  // cadastro da impressora — o comando não levava as vias da regra "Onde cada documento sai", nem o SQL as gravava.
  it('achado 4 (22/12): o comando "imprimir" grava as vias da regra (1 a 5, também em texto); fora disso, as do cadastro', () => {
    const r = cenario('imprimir-vias');
    expect(r.gravadas).toEqual({
      dois: { ok: true, vias: 2 },
      texto: { ok: true, vias: 2 },
      nove: { ok: true, vias: null }, // fora do limite: nunca recusa o comando — valem as do cadastro
      letra: { ok: true, vias: null },
      nulo: { ok: true, vias: null },
      sem: { ok: true, vias: null }, // o comando da nuvem de antes (sem o campo) segue como sempre
    });
    // O limite do servidor da loja é o MESMO da API (VIAS_MAX de common/regras-impressao.ts — ERR-1120: regra copiada no .mjs).
    expect(VIAS_MAX).toBe(5);
    expect(r.limites).toEqual([null, 1, VIAS_MAX, null, null, null, null]);
  });

  // O auditor (2): sem impressora de cupom, o processo contínuo devolveu erro aos 21 min, mas o REINICIADO no minuto 19 continuou
  // aguardando; e a confirmação do erro perdida fez o próprio processo voltar a esperar.
  it('IMP-R4-09: a espera da DANFE sem impressora não recomeça ao reiniciar nem quando a confirmação do erro se perde', () => {
    const r = cenario('danfe-espera');
    const erro = { ok: false, resultado: expect.stringMatching(/^não impresso: nenhuma impressora de cupom ativa nesta loja em 20 min/) };
    expect(r.t0).toEqual({ esperar: true });
    expect(r.t19).toEqual({ esperar: true });
    expect(r.t21).toEqual(erro); // antes: { esperar: true } (o reinício recomeçava os 20 min)
    expect(r.t22).toEqual(erro); // antes: { esperar: true } (o erro tirava a anotação e o comando voltava a esperar)
    expect(r.t23).toEqual(erro); // o desfecho fica até a nuvem aceitar a confirmação
    expect(r.anotado).toBe(true);
    expect(r.danfes).toEqual([]);
  });

  it('IMP-R4-09: o servidor da loja grava a espera da DANFE e só a tira com a confirmação aceita pela nuvem', () => {
    const s = readFileSync(join(RAIZ, 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');
    expect(s).toMatch(/const CHAVE_ESPERA_DANFE = 'danfe_esperando';/);
    expect(s).toMatch(/for \(const \[id, desde\] of recibosDoTexto\(await getState\(CHAVE_ESPERA_DANFE, '\{\}'\)\)\)/);
    expect(s).toMatch(/gravar: \(t\) => setState\(CHAVE_ESPERA_DANFE, t\),/);
    const danfe = s.slice(s.indexOf('async function imprimirDanfeLocal('), s.indexOf("// Comando 'testar_impressora' (nuvem→edge)"));
    expect(danfe).toMatch(/await carregarEsperaDanfe\(\);[\s\S]*enfileirarDanfeDoComando\(\{[\s\S]*await gravarEsperaDanfe\(\);[\s\S]*return resposta;/);
    // Rodada 6 (IMP-R6-05): a confirmação aceita tira a espera E o desfecho anotado do comando.
    expect(s).toMatch(/if \(c\.comando === 'imprimir_danfe' && ack\?\.ok && esquecerDanfeDoComando\(danfeSemDestinoDesde, c\.id\)\) await gravarEsperaDanfe\(\);/);
    const imprimir = s.slice(s.indexOf('async function imprimirDaNuvem('), s.indexOf("// Comando 'alterar_pedido'"));
    expect(imprimir).toMatch(/const resposta = await enfileirarImprimirDoComando\(\{/);
  });

  // ── IMP-R4-11 ──
  // O auditor: com os mesmos cadastros, Equipamentos gera ^XA (ZPL) e N (EPL); o tratador de TESTE que o Mister chama no servidor
  // da loja gerou 325 bytes iniciados por ESC @ nos dois destinos de etiqueta (a impressora de caixa ficou certa nos dois caminhos).
  const HOJE = '2026-12-01';
  const casos = [
    { template: null, imp: { nome: 'Zebra', linguagemEtiqueta: 'zpl', fazEtiqueta: true } },
    { template: { tamanho: '60x40', campos: null, codigoTipo: 'code128', modelo: 'classico' }, imp: { nome: 'Argox', linguagemEtiqueta: 'epl' } },
    {
      template: {
        tamanho: '50x30', codigoTipo: 'qr', modelo: 'moderno',
        campos: [{ campo: 'produto', visivel: true, negrito: true }, { campo: 'loja', visivel: false }, { campo: 'validade', visivel: true, negrito: true }],
      },
      imp: { nome: 'Bobina de etiqueta', linguagemEtiqueta: 'escpos', fazEtiqueta: true, fazCupom: false, fazProducao: false },
    },
    { template: { tamanho: '40x25', codigoTipo: 'nenhum', modelo: 'moderno', campos: [] }, imp: { nome: 'Etiquetadora com um nome muito comprido demais para caber', linguagemEtiqueta: 'ZPL' } },
    { template: { tamanho: '60x40', codigoTipo: 'ean13', modelo: 'classico' }, imp: { nome: 'Caixa', linguagemEtiqueta: 'escpos', fazEtiqueta: true, fazCupom: true } },
    { template: null, imp: { nome: 'Cozinha', linguagemEtiqueta: null, fazEtiqueta: true, fazProducao: true } },
    { template: null, imp: { nome: null, linguagemEtiqueta: 'epl' } },
  ];

  let rodadaEtiqueta: any;
  const etiqueta = () => (rodadaEtiqueta ??= cenario('teste-etiqueta', { casos, hojeFixo: HOJE }));

  it('IMP-R4-11: o teste pelo comando ("testar_impressora", o do Mister) numa etiquetadora ZPL/EPL grava a ETIQUETA — a impressora recebe ZPL/EPL', () => {
    const r = etiqueta();
    // A base sem o modelo da etiqueta: o tamanho padrão.
    expect(r.semModelo.resposta).toEqual({ ok: true, resultado: 'teste enfileirado em 1 impressora(s)' });
    expect(r.semModelo.conteudo).toBe(etiquetaDeTesteNaApi(null, { nome: 'Zebra' }, r.hoje));
    expect(r.semModelo.recebe).toMatchObject({ zpl: true, escposInit: false });
    // Com o modelo da empresa: o MESMO texto do "Imprimir teste" de Equipamentos (a API), e ZPL/EPL na saída.
    const modelo = { tamanho: '60x40', campos: null, codigoTipo: 'code128', modelo: 'classico' };
    expect(r.zpl.conteudo).toBe(etiquetaDeTesteNaApi(modelo, { nome: 'Zebra' }, r.hoje));
    expect(r.zpl.conteudo).toMatch(/^@ETIQUETA:60x40\n/);
    expect(r.zpl.recebe).toMatchObject({ zpl: true, escposInit: false }); // antes: ESC @ (ESC/POS) na Zebra
    expect(r.epl.conteudo).toBe(etiquetaDeTesteNaApi(modelo, { nome: 'Argox' }, r.hoje));
    expect(r.epl.recebe).toMatchObject({ epl: true, escposInit: false }); // antes: ESC @ na Argox
    // A impressora de caixa: o teste de texto de sempre, em ESC/POS.
    expect(r.cupom.conteudo).toMatch(/^\*\*\* TESTE REGEM \(via nuvem\) \*\*\*/);
    expect(r.cupom.recebe).toMatchObject({ escposInit: true });
    // O "hoje" no fuso da operação (o `hojeISO()` da API).
    expect(r.hoje).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('IMP-R4-11: a cópia da regra no servidor da loja é a MESMA da API (quem é etiquetadora e o texto da etiqueta), caso a caso', () => {
    const r = etiqueta();
    expect(r.copias).toHaveLength(casos.length);
    casos.forEach(({ template, imp }, i) => {
      expect(r.copias[i].eh).toBe(ehDeEtiquetaNaApi(imp as any));
      expect(r.copias[i].texto).toBe(etiquetaDeTesteNaApi(template as any, imp as any, HOJE));
    });
  });
});
