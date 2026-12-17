import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { ImpressaoController } from './impressao.controller';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FILA DE IMPRESSÃO DA NUVEM — auditoria da Impressão, RODADA 4 (30/11/2026), contra um Postgres de verdade (num schema
// descartável, com as migrations reais da fila — como `impressao-fila.spec.ts`):
//  • IMP-R4-03: a confirmação REPETIDA de um cupom já impresso não apaga o aviso de falha que outro cupom pôs na impressora;
//  • IMP-R4-04: o PC com 101 filas do Windows — a impressora USB na 101ª recebe o trabalho dela;
//  • IMP-R4-12: 300 descartes recentes não escondem o cupom com erro do painel (nem do "Reimprimir"); os totais são os reais;
//  • IMP-R3-01: a confirmação antiga de "Reimprimir" não reabre o cupom que voltou a falhar com o MESMO número de tentativas;
//  • IMP-R1-04: o aviso de erro sem a máquina (agente antigo) não solta a reserva de um agente identificado;
//  • IMP-R1-25: a saúde do servidor da loja presa atrás de uma trava é "não li" (503), não a lista sem o alerta;
//  • IMP-R4-11: "Imprimir teste" numa etiquetadora (ZPL/EPL, ou a dedicada a etiquetas) grava uma ETIQUETA, não ESC/POS.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('impressao-fila-r4.spec: sem TEST_PG_URL — PULADO');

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
const IMP = randomUUID(); // rede
const USB = randomUUID(); // USB ainda sem máquina aprendida
const ZPL = randomUUID(); // etiquetadora Zebra (ZPL)
const EPL = randomUUID(); // etiquetadora EPL
const BOBINA_ETQ = randomUUID(); // térmica de bobina dedicada a etiquetas (ESC/POS)

jest.setTimeout(120_000);

descrever('fila de impressão da nuvem — rodada 4 (Postgres real)', () => {
  const schema = `teste_impressao_r4_${Date.now()}`;
  let pool: Pool;
  let servico: ProducaoPedidoService;
  let controller: ImpressaoController;
  const edgeAntes = process.env.EDGE_MODE;
  const q = (s: string, p: any[] = []) => pool.query(s, p);
  const job = async (equip: string, conteudo = 'x', atrasoSeg = 0, status = 'pendente') =>
    (
      await q(
        `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, status, criado_em)
         values ($1,$2,$3,'cliente',$4,$5, now() - make_interval(secs => $6)) returning id`,
        [T, LOJA, equip, conteudo, status, atrasoSeg],
      )
    ).rows[0].id as string;
  const situacao = async (id: string) => (await q(`select status, tentativas, claim_por from impressao_job where id = $1`, [id])).rows[0];
  const tentativaDe = (lista: any[], id: string) => lista.find((x: any) => x.id === id)?.tentativa as string;
  const ctxAgente: any = { tenantId: T, unidadeId: LOJA, equipamentoId: randomUUID(), estacaoId: null };
  const saude = async (equip: string) =>
    (await q(`select falhas_seguidas, ultimo_erro, estado, estado_detalhe from impressora_status where equipamento_id = $1`, [equip])).rows[0];

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (o jest roda sem EDGE_MODE, como o CI)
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
    // O que a nuvem tem e a fila consulta: a saúde dos servidores das lojas, os comandos para eles e o modelo da etiqueta.
    await q(`alter table equipamento add column if not exists integrador text`);
    await q(`create table edge_status (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid,
      recebido_em timestamptz not null default now(), saude jsonb)`);
    await q(`create table edge_heartbeat (id uuid primary key default gen_random_uuid(), tenant_id uuid, unidade_id uuid,
      recebido_em timestamptz not null default now())`);
    await q(`create table edge_comando (id uuid primary key default gen_random_uuid(), tenant_id uuid, comando text,
      solicitado_por text, equipamento_id uuid, unidade_id uuid, dados jsonb, criado_em timestamptz not null default now())`);
    await q(`create table etiqueta_template (id uuid primary key default gen_random_uuid(), tenant_id uuid, padrao boolean,
      tamanho text, campos jsonb, codigo_tipo text, modelo text)`);
    await q(`insert into empresa (id) values ($1)`, [T]);
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host) values ($1,$2,$3,'Cozinha','impressora','10.0.0.1')`, [IMP, T, LOJA]);
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, tipo, conexao, dispositivo) values ($1,$2,$3,'USB nova','impressora','local','Fila 101')`, [
      USB, T, LOJA,
    ]);
    await q(
      `insert into equipamento (id, tenant_id, unidade_id, nome, tipo, host, faz_etiqueta, linguagem_etiqueta)
       values ($1,$2,$3,'Zebra','impressora','10.0.0.5',true,'zpl'), ($4,$2,$3,'Argox','impressora','10.0.0.6',true,'epl'),
              ($5,$2,$3,'Bobina de etiqueta','impressora','10.0.0.7',true,'escpos')`,
      [ZPL, T, LOJA, EPL, BOBINA_ETQ],
    );
    servico = Object.create(ProducaoPedidoService.prototype);
    (servico as any).db = drizzle(pool);
    (servico as any).agentesVistos = new Map(); // Object.create não roda os inicializadores de campo
    const sinal: any = { marca: () => 0, esperar: async () => undefined, ouvindo: false };
    controller = new ImpressaoController(servico, sinal);
  });

  afterAll(async () => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
    if (pool) {
      await q(apagarEsquemaDeTeste(schema));
      await pool.end();
    }
  });

  beforeEach(async () => {
    await q(`delete from impressao_job`);
    await q(`delete from impressora_status`);
    await q(`delete from edge_status`);
    await q(`delete from edge_comando`);
  });

  // ── IMP-R4-03 ──
  it('IMP-R4-03: a confirmação repetida do cupom A não zera a falha que B pôs na impressora (nem tira o "sem resposta")', async () => {
    const a = await job(IMP, 'A');
    const ta = tentativaDe(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-A' }), a);
    const corpoA = { maquina: 'CAIXA-A', tentativa: ta };
    expect(await controller.impresso(ctxAgente, a, corpoA)).toEqual({ ok: true }); // A confirmou — a resposta se perdeu
    // Outro agente: o cupom B, na MESMA impressora, falha de vez.
    const b = await job(IMP, 'B');
    const tb = tentativaDe(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-B' }), b);
    expect(await controller.erro(ctxAgente, b, { maquina: 'CAIXA-B', tentativa: tb, erro: 'sem papel', definitivo: true })).toEqual({ ok: true });
    expect(await saude(IMP)).toMatchObject({ falhas_seguidas: 1, ultimo_erro: 'sem papel' });
    const alerta = async () => (await servico.estadoImpressoras(T, LOJA)).find((x: any) => x.id === IMP);
    expect(await alerta()).toMatchObject({ semResponder: true, falhasSeguidas: 1 });
    // O reenvio da confirmação de A: reconhecido (o PC recebe 2xx), sem mexer na saúde. Antes: falhas 0 e o alerta sumia.
    expect(await controller.impresso(ctxAgente, a, corpoA)).toEqual({ ok: true, repetido: true });
    expect(await saude(IMP)).toMatchObject({ falhas_seguidas: 1, ultimo_erro: 'sem papel' });
    expect(await alerta()).toMatchObject({ semResponder: true, falhasSeguidas: 1 });
    expect((await situacao(a)).status).toBe('impresso');

    // O "sem resposta" (entrega incerta de C) também não vira "pronta" com o reenvio da confirmação certa de A.
    const c = await job(IMP, 'C');
    const tc = tentativaDe(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-B' }), c);
    await controller.impresso(ctxAgente, c, { maquina: 'CAIXA-B', tentativa: tc, incerta: 'confira se a via saiu' });
    expect(await saude(IMP)).toMatchObject({ estado: 'sem_resposta', estado_detalhe: 'confira se a via saiu' });
    expect(await controller.impresso(ctxAgente, a, corpoA)).toEqual({ ok: true, repetido: true });
    expect(await saude(IMP)).toMatchObject({ estado: 'sem_resposta', estado_detalhe: 'confira se a via saiu' });
    // O cupom certo SEGUINTE (uma confirmação nova) tira o aviso, como antes.
    const d = await job(IMP, 'D');
    const td = tentativaDe(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-A' }), d);
    expect(await controller.impresso(ctxAgente, d, { maquina: 'CAIXA-A', tentativa: td })).toEqual({ ok: true });
    expect(await saude(IMP)).toMatchObject({ falhas_seguidas: 0, estado: 'pronta' });
  });

  // ── IMP-R4-04 ──
  it('IMP-R4-04: o PC anuncia 101 filas do Windows — a USB recém-cadastrada na 101ª (e na 100ª) recebe o trabalho', async () => {
    const filas = Array.from({ length: 100 }, (_, i) => `Fila ${String(i + 1).padStart(3, '0')}`);
    const id = await job(USB, 'usb');
    // a USB na 101ª (antes: duas consultas devolviam zero)
    const r = await controller.pendentesEspera(ctxAgente, { maquina: 'CAIXA-9', dispositivos: [...filas, 'Fila 101'], espera: 0 }, { socket: {} });
    expect((r as any[]).map((x: any) => x.id)).toEqual([id]);
    // a USB na 100ª (o limite de antes ainda pegava)
    await q(`update impressao_job set status = 'pendente', claim_por = null, claim_ate = null where id = $1`, [id]);
    const na100 = [...filas.slice(0, 99), 'Fila 101'];
    expect(((await controller.pendentesEspera(ctxAgente, { maquina: 'CAIXA-9', dispositivos: na100, espera: 0 }, { socket: {} })) as any[]).map((x: any) => x.id)).toEqual([id]);
    // Outro caixa com o MESMO nome na 101ª fila: a 1ª impressão não fixa a máquina (o nome está repetido em dois PCs).
    await q(`update impressao_job set status = 'pendente', claim_por = null, claim_ate = null where id = $1`, [id]);
    await controller.pendentesEspera(ctxAgente, { maquina: 'CAIXA-8', dispositivos: [...filas, 'Fila 101'], espera: 0 }, { socket: {} });
    await q(`update impressao_job set status = 'pendente', claim_por = null, claim_ate = null where id = $1`, [id]);
    const t9 = tentativaDe((await controller.pendentesEspera(ctxAgente, { maquina: 'CAIXA-9', dispositivos: [...filas, 'Fila 101'], espera: 0 }, { socket: {} })) as any[], id);
    await controller.impresso(ctxAgente, id, { maquina: 'CAIXA-9', tentativa: t9 });
    expect((await q(`select agente_maquina from equipamento where id = $1`, [USB])).rows[0].agente_maquina).toBeNull();
  });

  // ── IMP-R4-12 ──
  it('IMP-R4-12: 300 descartes mais recentes não escondem o cupom com erro — o painel mostra a falha e o total real', async () => {
    const comErro = await job(IMP, 'falhou', 3600, 'erro');
    await q(
      `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, status, criado_em)
       select $1, $2, $3, 'cliente', 'velho', 'descartado', now() - make_interval(secs => g) from generate_series(1, 300) g`,
      [T, LOJA, IMP],
    );
    for (let i = 0; i < 3; i++) await job(IMP, `impresso ${i}`, 10 + i, 'impresso');
    const lista = await servico.filaRecente(T, LOJA);
    expect((lista as any[]).filter((j: any) => j.status === 'erro').map((j: any) => j.id)).toEqual([comErro]); // antes: nenhuma
    // os descartados entram como histórico (os mais recentes), sem tirar a vez de quem pede ação
    expect((lista as any[]).filter((j: any) => j.status === 'descartado').length).toBeLessThanOrEqual(40);
    // A versão com os TOTAIS (a tela nova): o que pede ação separado do histórico, com o número real de cada situação.
    const r: any = await controller.fila({ tenantId: T, unidadeId: LOJA } as any, '1');
    expect(r.itens.map((j: any) => j.id)).toContain(comErro);
    expect(r.totais).toEqual({ naFila: 0, falharam: 1, descartadas: 300, impressas: 3 });
    expect(r.itens.find((j: any) => j.id === comErro).versao).toMatch(/^[0-9a-f]{16}$/);
    // Sem o parâmetro, a resposta de sempre (a lista) — a tela antiga continua lendo.
    expect(Array.isArray(await controller.fila({ tenantId: T, unidadeId: LOJA } as any))).toBe(true);
  });

  // ── IMP-R4-12 (rodada 5) ── o cenário do auditor: 1 com erro, depois 300 pendentes (com 299 aparecia; o 300º a tirava).
  it('IMP-R4-12 (rodada 5): 300 pendentes mais novos não escondem o cupom com erro — e a outra filial mantém a falha dela', async () => {
    const LOJA_B = randomUUID();
    const comErro = await job(IMP, 'falhou', 3600, 'erro');
    const daOutra = (
      await q(
        `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, status, criado_em)
         values ($1,$2,$3,'cliente','falhou na B','erro', now() - interval '2 hours') returning id`,
        [T, LOJA_B, IMP],
      )
    ).rows[0].id as string;
    await q(
      `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, status, criado_em)
       select $1, $2, $3, 'cliente', 'esperando', 'pendente', now() - make_interval(secs => g) from generate_series(1, 300) g`,
      [T, LOJA, IMP],
    );
    const r: any = await controller.fila({ tenantId: T, unidadeId: LOJA } as any, '1');
    expect(r.totais).toEqual({ naFila: 300, falharam: 1, descartadas: 0, impressas: 0 });
    // Antes: a lista trazia os 300 pendentes e ZERO em erro — o título dizia "1 falhou" e não havia "Reimprimir".
    expect(r.itens.filter((j: any) => j.status === 'erro').map((j: any) => j.id)).toEqual([comErro]);
    expect(r.itens.filter((j: any) => j.status === 'pendente')).toHaveLength(300);
    // A outra filial: a falha dela continua lá, e uma não vê a da outra.
    const daB: any[] = await servico.filaRecente(T, LOJA_B);
    expect(daB.filter((j: any) => j.status === 'erro').map((j: any) => j.id)).toEqual([daOutra]);
    expect(r.itens.map((j: any) => j.id)).not.toContain(daOutra);
    expect(await servico.totaisDaFila(T, LOJA_B)).toEqual({ naFila: 0, falharam: 1, descartadas: 0, impressas: 0 });
  });

  // ── IMP-R5-01 ── o cenário do auditor: a via com erro reimpressa numa etiquetadora ZPL/EPL ativa da própria loja.
  it('IMP-R5-01: "Reimprimir" o cupom (ou a produção) numa etiquetadora ZPL/EPL é recusado com 409 e o trabalho fica em erro', async () => {
    const gestor: any = { tenantId: T, unidadeId: LOJA };
    const comVia = async (via: string, conteudo: string, equip = IMP) =>
      (
        await q(
          `insert into impressao_job (tenant_id, unidade_id, equipamento_id, via, conteudo, status, tentativas, erro)
           values ($1,$2,$3,$4,$5,'erro',5,'sem resposta') returning id`,
          [T, LOJA, equip, via, conteudo],
        )
      ).rows[0].id as string;
    const linha = async (id: string) => (await q(`select status, equipamento_id from impressao_job where id = $1`, [id])).rows[0];
    // O CUPOM (caixa) e a PRODUÇÃO: só ESC/POS. Antes o servidor aceitava e punha o cupom pendente na Zebra/Argox.
    for (const [via, nome] of [['cliente', 'o cupom'], ['producao', 'a via de produção']] as const) {
      for (const etq of [ZPL, EPL]) {
        const id = await comVia(via, `${via.toUpperCase()} 12\nX-BURGER`);
        await expect(controller.reimprimir(gestor, id, { equipamentoId: etq })).rejects.toMatchObject({
          status: 409,
          response: expect.objectContaining({ code: 'IMPRESSORA_NAO_SERVE', message: expect.stringContaining(`não imprime ${nome}`) }),
        });
        expect(await linha(id)).toEqual({ status: 'erro', equipamento_id: IMP }); // segue com erro, na impressora de antes
      }
      // A impressora de cupom (ESC/POS) da loja serve — e a bobina, mesmo a dedicada a etiquetas, fala ESC/POS.
      for (const boa of [IMP, BOBINA_ETQ]) {
        const id = await comVia(via, `${via.toUpperCase()} 13`);
        expect(await controller.reimprimir(gestor, id, { equipamentoId: boa })).toEqual({ ok: true });
        expect(await linha(id)).toEqual({ status: 'pendente', equipamento_id: boa });
      }
    }
    // A ETIQUETA sai em qualquer linguagem (ZPL, EPL ou a bobina em ESC/POS).
    for (const etq of [ZPL, EPL, BOBINA_ETQ]) {
      const id = await comVia('etiqueta', '@ETIQUETA:40x40\n@BALFACE\nVal 02/12', BOBINA_ETQ);
      expect(await controller.reimprimir(gestor, id, { equipamentoId: etq })).toEqual({ ok: true });
      expect(await linha(id)).toEqual({ status: 'pendente', equipamento_id: etq });
    }
    // O cupom que já tinha ido parar na etiquetadora: "a mesma impressora" também é recusada; para a de cupom, sai.
    const naZebra = await comVia('cliente', 'CUPOM 14', ZPL);
    await expect(controller.reimprimir(gestor, naZebra, {})).rejects.toMatchObject({ status: 409 });
    expect(await linha(naZebra)).toEqual({ status: 'erro', equipamento_id: ZPL });
    expect(await controller.reimprimir(gestor, naZebra, { equipamentoId: IMP })).toEqual({ ok: true });
    // A fila diz à tela o documento e a impressora de cada trabalho (a tela aplica a MESMA regra no seletor).
    const fila: any[] = await servico.filaRecente(T, LOJA);
    expect(fila.find((j) => j.id === naZebra)).toMatchObject({ documento: 'cupom', equipamentoId: IMP });
    const etiqueta = await comVia('etiqueta', '@ETIQUETA:40x40\nX', ZPL);
    expect((await servico.filaRecente(T, LOJA)).find((j: any) => j.id === etiqueta)).toMatchObject({ documento: 'etiqueta', equipamentoId: ZPL });
    // A recusa não vaza para outra loja: o gerente da loja B recebe 404 (não vê o trabalho), não a frase da impressora.
    const outraZebra = await comVia('cliente', 'CUPOM 15', ZPL);
    await expect(controller.reimprimir({ tenantId: T, unidadeId: randomUUID() } as any, outraZebra, {})).rejects.toMatchObject({ status: 404 });
  });

  // ── IMP-R3-01 ──
  it('IMP-R3-01: a reimpressão terminou em OUTRO erro definitivo com o mesmo contador 1 — a confirmação antiga recebe 409', async () => {
    process.env.EDGE_MODE = 'true'; // a reimpressão do próprio servidor (sem perguntar pelo servidor da loja)
    try {
      const gestor: any = { tenantId: T, unidadeId: null };
      const id = await job(IMP, 'R301');
      const t1 = tentativaDe(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-A' }), id);
      await controller.erro(ctxAgente, id, { maquina: 'CAIXA-A', tentativa: t1, erro: 'sem IP', definitivo: true });
      // Os dois diálogos abertos mostram o MESMO erro: 1 tentativa, a mesma versão.
      const visto = (await servico.filaRecente(T, LOJA)).find((j: any) => j.id === id) as any;
      expect(visto).toMatchObject({ status: 'erro', tentativas: 1 });
      const dialogo = { tentativas: visto.tentativas, versao: visto.versao };
      expect(await controller.reimprimir(gestor, id, dialogo)).toEqual({ ok: true }); // o 1º gestor
      const t2 = tentativaDe(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-B' }), id);
      await controller.erro(ctxAgente, id, { maquina: 'CAIXA-B', tentativa: t2, erro: 'sem IP', definitivo: true }); // falhou de novo: 1 tentativa
      expect(await situacao(id)).toMatchObject({ status: 'erro', tentativas: 1 });
      // O 2º gestor confirma o diálogo antigo: antes 200 e o cupom reabria (e um terceiro o reservava).
      await expect(controller.reimprimir(gestor, id, dialogo)).rejects.toMatchObject({ status: 409 });
      expect(await situacao(id)).toMatchObject({ status: 'erro', tentativas: 1 });
      expect(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-C' })).toHaveLength(0);
      // Quem relê a fila vê a versão nova e reimprime.
      const agora = (await servico.filaRecente(T, LOJA)).find((j: any) => j.id === id) as any;
      expect(agora.versao).not.toBe(visto.versao);
      expect(await controller.reimprimir(gestor, id, { tentativas: agora.tentativas, versao: agora.versao })).toEqual({ ok: true });
    } finally {
      delete process.env.EDGE_MODE;
    }
  });

  // ── IMP-R1-04 ──
  it('IMP-R1-04: o aviso de erro sem a máquina (agente antigo) não solta a reserva do agente identificado; o do antigo vale para a dele', async () => {
    const id = await job(IMP, 'R104');
    const tb = tentativaDe(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-B' }), id);
    // O agente ANTIGO manda o erro sem a máquina (o corpo de antes): antes o cupom voltava a "pendente" e um terceiro imprimia junto.
    expect(await controller.erro(ctxAgente, id, { erro: 'caiu', definitivo: false })).toMatchObject({ ignorado: true });
    expect(await situacao(id)).toMatchObject({ status: 'enviando', tentativas: 0 });
    expect(await servico.jobsPendentes(T, LOJA, { maquina: 'CAIXA-C' })).toHaveLength(0);
    expect(await controller.renovar(ctxAgente, id, { maquina: 'CAIXA-B', tentativa: tb })).toEqual({ ok: true });
    // A reserva do PRÓPRIO agente antigo (sem a máquina — `cloud#…`) segue valendo para o aviso dele.
    const antigo = await job(IMP, 'antigo');
    await servico.jobsPendentes(T, LOJA); // GET /pendentes, sem se identificar
    expect(await controller.erro(ctxAgente, antigo, { erro: 'caiu', definitivo: false })).toEqual({ ok: true });
    expect(await situacao(antigo)).toMatchObject({ status: 'pendente', tentativas: 1 });
  });

  // ── IMP-R1-25 ──
  it('IMP-R1-25: a saúde do servidor da loja presa atrás de uma trava responde "não li" (503), não a lista sem o alerta', async () => {
    await q(`insert into edge_status (tenant_id, unidade_id, saude) values ($1, $2, $3::jsonb)`, [
      T, LOJA, JSON.stringify({ impressorasSemResponder: [{ id: IMP, desde: new Date().toISOString(), erro: 'sem papel' }] }),
    ]);
    const curto = new Pool({ connectionString: URL_PG, options: `-c search_path=${schema} -c statement_timeout=150` });
    const s2: any = Object.create(ProducaoPedidoService.prototype);
    s2.db = drizzle(curto);
    const trava = await pool.connect();
    const daCozinha = async () => (await s2.estadoImpressoras(T, LOJA)).find((x: any) => x.id === IMP);
    try {
      expect(await daCozinha()).toMatchObject({ semResponder: true, ultimoErro: 'sem papel', origem: 'servidor_local' });
      await trava.query('begin');
      await trava.query('lock table edge_status in access exclusive mode');
      // Antes: 200 SEM o alerta (a leitura da saúde falhava calada).
      await expect(s2.estadoImpressoras(T, LOJA)).rejects.toMatchObject({ status: 503 });
      await trava.query('rollback');
      expect(await daCozinha()).toMatchObject({ semResponder: true, ultimoErro: 'sem papel' });
      // A base antiga SEM a tabela (o servidor que não guarda a saúde): só o que a nuvem sabe, sem erro.
      await q(`alter table edge_status rename to edge_status_fora`);
      try {
        expect(await daCozinha()).toMatchObject({ semResponder: false, origem: 'nuvem' });
      } finally {
        await q(`alter table edge_status_fora rename to edge_status`);
      }
    } finally {
      await trava.query('rollback').catch(() => undefined);
      trava.release();
      await curto.end();
    }
  });

  // ── IMP-R4-11 ──
  const recebe = (conteudo: string, linguagem: string) => {
    const r = spawnSync(process.execPath, [join(__dirname, 'teste-etiqueta.cenarios.mjs'), JSON.stringify({ conteudo, linguagem, largura: 80 })], {
      encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error(r.stderr || 'cenário falhou');
    return JSON.parse(r.stdout);
  };
  const ultimoTeste = async (equip: string) =>
    (await q(`select via, conteudo from impressao_job where equipamento_id = $1 and via = 'teste' order by criado_em desc limit 1`, [equip])).rows[0];

  it('IMP-R4-11: "Imprimir teste" numa etiquetadora ZPL/EPL grava uma ETIQUETA — a impressora recebe ZPL/EPL, não ESC @ … GS V', async () => {
    await q(`insert into etiqueta_template (tenant_id, padrao, tamanho, campos, codigo_tipo, modelo) values ($1, true, '60x40', null, 'code128', 'classico')`, [T]);
    try {
      for (const [equip, ling, forma] of [[ZPL, 'zpl', 'zpl'], [EPL, 'epl', 'epl']] as const) {
        expect(await servico.enfileirarTeste(T, equip)).toMatchObject({ ok: true });
        const j = await ultimoTeste(equip);
        expect(j.conteudo).toMatch(/^@ETIQUETA:60x40/); // o tamanho do modelo da loja
        expect(j.conteudo).toMatch(/TESTE/);
        const saida = recebe(j.conteudo, ling);
        expect(saida[forma]).toBe(true); // antes: ESC/POS na etiquetadora (e "sucesso")
        expect(saida.escposInit).toBe(false);
        expect(saida.corteEscpos).toBe(false);
      }
      // A térmica de bobina DEDICADA a etiquetas: a etiqueta de teste (em ESC/POS, pelo renderizador da etiqueta).
      expect(await servico.enfileirarTeste(T, BOBINA_ETQ)).toMatchObject({ ok: true });
      const bob = await ultimoTeste(BOBINA_ETQ);
      expect(bob.conteudo).toMatch(/^@ETIQUETA:60x40/);
      expect(recebe(bob.conteudo, 'escpos').escposInit).toBe(true);
      // A impressora de cupom de sempre: o teste de texto de sempre (ESC/POS).
      expect(await servico.enfileirarTeste(T, IMP)).toMatchObject({ ok: true });
      const cupom = await ultimoTeste(IMP);
      expect(cupom.conteudo).toMatch(/^\*\*\* TESTE REGEM \*\*\*/);
      expect(recebe(cupom.conteudo, 'escpos')).toMatchObject({ escposInit: true, corteEscpos: true });
    } finally {
      await q(`delete from etiqueta_template`);
    }
  });

  it('IMP-R4-11: com o servidor da loja ativo, a etiquetadora recebe a etiqueta pelo comando "imprimir"; a de cupom segue o "testar_impressora"', async () => {
    await q(`insert into edge_status (tenant_id, unidade_id, saude) values ($1, $2, '{}'::jsonb)`, [T, LOJA]);
    const SERV = randomUUID();
    await q(`insert into equipamento (id, tenant_id, unidade_id, nome, tipo) values ($1,$2,$3,'Servidor','servidor_local')`, [SERV, T, LOJA]);
    try {
      expect(await servico.enfileirarTeste(T, ZPL)).toMatchObject({ ok: true, edge: true });
      const [cmd] = (await q(`select comando, equipamento_id, dados from edge_comando where tenant_id = $1`, [T])).rows;
      expect(cmd).toMatchObject({ comando: 'imprimir', equipamento_id: SERV, dados: { equipamentoId: ZPL, via: 'teste' } });
      expect(cmd.dados.conteudo).toMatch(/^@ETIQUETA:40x40/); // sem modelo salvo: o tamanho padrão
      expect(recebe(cmd.dados.conteudo, 'zpl').zpl).toBe(true);
      expect(await q(`select 1 from impressao_job where equipamento_id = $1`, [ZPL]).then((r) => r.rowCount)).toBe(0); // nada na fila da nuvem
      await q(`delete from edge_comando`);
      expect(await servico.enfileirarTeste(T, IMP)).toMatchObject({ ok: true, edge: true });
      const [cupom] = (await q(`select comando, dados from edge_comando where tenant_id = $1`, [T])).rows;
      expect(cupom).toMatchObject({ comando: 'testar_impressora', dados: { equipamentoId: IMP } });
    } finally {
      await q(`delete from equipamento where id = $1`, [SERV]);
    }
  });
});
