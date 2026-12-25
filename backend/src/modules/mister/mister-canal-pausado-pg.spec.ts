import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Client, Pool } from 'pg';
import { eq, sql, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema';
import { MOTIVO_DO_DIA_FECHADO, recusadoNoDiaFechado } from '../../common/dia-fechado';
import { PAUSA_SAIU_DO_IFOOD, textoDaPausaComOutraHora, textoSemConfirmacao } from '../../common/pausa-do-canal';
import { chaveDoCancelamentoNaoFeitoNa99 } from '../integracoes/food99/food99-cancelamento';
import { chaveDoCancelamentoNaoFeito } from '../integracoes/ifood/ifood-cancelamento';
import type { Situacao } from './mister-avisos.regras';
import { MisterAvisosService } from './mister-avisos.service';
import { HORAS_DOS_PEDIDOS, consultaDosPedidos, reabrirCalados, situacoesDoCanalPausado } from './mister-canal-pausado';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANAL PAUSADO QUE CONTINUA RECEBENDO PEDIDOS (ERR-1939, 24/12/2026) — as leituras e a volta dos avisos contra Postgres
// (TEST_PG_URL). O banco de teste é o da LOJA: a leitura só usa tabelas que existem nele, e o `mister_aviso` (só da nuvem) entra
// como tabela temporária da conexão, sem DDL no banco dividido. O relógio é o da noite de 24/12/2026 (quinta), sempre passado de
// fora: nada daqui depende do dia em que o teste roda. Lojas, pedidos e números são inventados.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-canal-pausado-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

/** O instante de uma data ("12-24") e hora em São Paulo. */
const em = (dia: string, hhmm: string): Date => new Date(`2026-${dia}T${hhmm}:00-03:00`);
const minutosAntes = (d: Date, min: number): Date => new Date(d.getTime() - min * 60_000);
const AGORA = em('12-24', '20:55');
/** Quando a pausa de `pausar` começou. */
const DESDE = em('12-24', '19:55');
/** A loja da noite: todo dia das 18:00 às 00:30 (vira a meia-noite). */
const NOITE = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha: '00:30', ativo: true }));
const COM_OUTRA_HORA = textoDaPausaComOutraHora({ inicio: em('12-24', '21:00'), fim: em('12-25', '03:30'), ate: em('12-25', '00:30') });
const dialeto = new PgDialect();

type Canal = 'ifood' | '99food' | 'anotaai';
interface Empresa {
  t: string;
  lojas: string[];
}

descrever('ERR-1939: o canal pausado que continua recebendo pedidos (Postgres real)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const consultas: string[] = [];
  const db = drizzle(pool, { schema, logger: { logQuery: (texto) => void consultas.push(texto) } }) as any;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const so = (ts: string[]) => (col: string): SQL => sql`and ${sql.raw(col)} in (${sql.join(ts.map((t) => sql`${t}::uuid`), sql`, `)})`;
  const ler = (e: Empresa | Empresa[], agora = AGORA) => situacoesDoCanalPausado(db, so([e].flat().map((x) => x.t)), agora);

  /** Uma empresa com `lojas` lojas ("Loja 1"…) e um cardápio só, sem loja, com o horário da noite. */
  async function empresa(lojas = 1): Promise<Empresa> {
    const t = (await q(`insert into empresa (nome) values ('teste do canal pausado') returning id`))[0].id as string;
    empresas.push(t);
    const ids: string[] = [];
    for (let i = 1; i <= lojas; i++) ids.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, `Loja ${i}`]))[0].id);
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, aberto, horarios) values ($1, null, $2, true, true, $3::jsonb)`, [
      t,
      `teste-canal-${randomUUID()}`,
      JSON.stringify(NOITE),
    ]);
    return { t, lojas: ids };
  }

  /** A linha da pausa, como o painel e a rotina a deixam, feita há 1 hora (`mudouEm`: a última mudança dela); `loja` nula = a empresa inteira. */
  async function pausar(
    e: Empresa,
    canal: 'ifood' | 'food99',
    p: { desde?: Date; ate?: Date | null; loja?: string | null; situacao?: string | null; erro?: string | null; mudouEm?: Date } = {},
  ): Promise<string> {
    const id = randomUUID();
    const desde = p.desde ?? DESDE;
    await q(
      `insert into pausa_canal (id, tenant_id, unidade_id, canal, ate, motivo, pausado_em, externo_situacao, externo_erro, updated_at)
       values ($1, $2, $3, $4, $5, 'fechando', $6, $7, $8, $9)`,
      [
        id,
        e.t,
        p.loja === undefined ? e.lojas[0] : p.loja,
        canal,
        p.ate === undefined ? em('12-25', '00:30') : p.ate,
        desde,
        p.situacao === undefined ? 'aplicada' : p.situacao,
        p.erro ?? null,
        p.mudouEm ?? desde,
      ],
    );
    return id;
  }

  /** O que a auditoria guarda de quem reabriu o canal: o "Reabrir agora" do Regem, ou a pausa que saiu do aplicativo. */
  async function reabriu(e: Empresa, canal: string, quando: Date, p: { acao?: string; causa?: string; loja?: string | null; semHora?: boolean } = {}): Promise<void> {
    await q(
      `insert into audit_log (tenant_id, unidade_id, actor_tipo, tipo, acao, entidade_tipo, entidade_id, detalhe, origem, created_at)
       values ($1, $2, 'sistema', 'delivery', $3, 'pausa_canal', gen_random_uuid(), $4::jsonb, 'web', $5)`,
      [
        e.t,
        p.loja === undefined ? e.lojas[0] : p.loja,
        p.acao ?? 'pausa_no_canal_nao_vale',
        JSON.stringify({ canal, ...(p.acao ? {} : { causa: p.causa ?? 'saiu_do_canal' }), ...(p.semHora ? {} : { em: quando.toISOString() }) }),
        quando,
      ],
    );
  }

  async function diaEspecial(
    e: Empresa,
    data: string,
    p: { nome?: string; loja?: string | null; funcionamento?: string; conjunto?: string; pausar?: boolean; marcadoEm?: Date; excluido?: boolean } = {},
  ): Promise<void> {
    await q(
      `insert into horario_especial (tenant_id, unidade_id, data, nome, funcionamento, abre, fecha, conjunto, pausar_canais, updated_at, deleted_at)
       values ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        e.t,
        p.loja === undefined ? e.lojas[0] : p.loja,
        `2026-${data}`,
        p.nome ?? 'Véspera de Natal',
        p.funcionamento ?? 'fechada',
        p.funcionamento === 'horario' ? '18:00' : null,
        p.funcionamento === 'horario' ? '23:00' : null,
        p.conjunto ?? 'todos',
        p.pausar ?? true,
        p.marcadoEm ?? em('12-20', '10:00'),
        p.excluido ? em('12-21', '10:00') : null,
      ],
    );
  }

  /** O pedido como o canal o manda: a hora em que nasceu vai no pedido bruto; ele chega ao Regem 20 segundos depois. */
  const brutoDe: Record<Canal, (nasceuEm: Date) => any> = {
    ifood: (d) => ({ id: 'x', createdAt: d.toISOString(), customer: { name: 'Fulana de Teste', phone: '21900000000' } }),
    '99food': (d) => ({ order_id: 1, order_info: { create_time: Math.floor(d.getTime() / 1000) } }),
    anotaai: (d) => ({ info: { createdAt: d.toISOString(), check: 0 } }),
  };
  async function pedir(
    e: Empresa,
    canal: Canal,
    numero: number,
    nasceuEm: Date,
    p: { loja?: string | null; status?: string; raw?: any; pago?: boolean; agendamento?: Date; motivo?: string; canceladoEm?: Date | 'na entrada' } = {},
  ): Promise<string> {
    const criadoEm = new Date(nasceuEm.getTime() + 20_000);
    const externo = randomUUID();
    await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, external_id, tipo, status, total, itens, display_id, numero, criado_em, agendamento, raw, pago,
                                   motivo_cancelamento, cancelado_em)
       values ($1, $2, $3, $4, 'entrega', $5, 30, '[]'::jsonb, $6, $7, $8, $9, $10::jsonb, $11, $12, $13)`,
      [
        e.t,
        p.loja === undefined ? e.lojas[0] : p.loja,
        canal,
        externo,
        p.status ?? 'confirmado',
        `48${numero}`,
        numero,
        criadoEm,
        p.agendamento ?? null,
        JSON.stringify(p.raw ?? brutoDe[canal](nasceuEm)),
        p.pago ?? canal !== 'anotaai',
        p.motivo ?? null,
        p.canceladoEm === 'na entrada' ? criadoEm : (p.canceladoEm ?? null),
      ],
    );
    return externo;
  }

  beforeEach(() => {
    consultas.length = 0;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (empresas.length) {
      // A auditoria fica: ela só aceita linha nova.
      for (const t of ['pedido_externo', 'pausa_canal', 'horario_especial', 'cardapio_config', 'integracao', 'atendimento_chamado', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  });

  // ───────────────────────── a pausa que não segura o canal ─────────────────────────

  it('o iFood pausado há 1 hora e um pedido que nasceu agora: espera a conferência, e em 7 minutos é um aviso, com o número do pedido e o que fazer', async () => {
    const e = await empresa();
    const id = await pausar(e, 'ifood');
    await pedir(e, 'ifood', 12, AGORA);
    expect(await ler(e)).toEqual([]);
    expect(await ler(e, em('12-24', '21:02'))).toEqual([
      {
        tenantId: e.t,
        unidadeId: e.lojas[0],
        tipo: 'canal_desconectado',
        chave: `pausa:ifood:${id}:${DESDE.getTime()}`,
        titulo: 'Loja 1 · pedidos do iFood com ele pausado',
        detalhe:
          'Entrou 1 pedido do iFood com a pausa valendo (desde as 19:55, até amanhã às 00:30): #12 · iFood 4812. Foi às 20:55. Feche a loja agora no Gestor de Pedidos do iFood.',
        dados: { canal: 'ifood', causa: null, pedidos: 1, recusados: 0, dia: null, semResolvido: true },
      },
    ]);
  });

  it('o pedido que nasceu 1 minuto depois da pausa não quer dizer que ela falhou: nada', async () => {
    const e = await empresa();
    await pausar(e, 'ifood');
    await pedir(e, 'ifood', 12, minutosAntes(AGORA, 59));
    await pedir(e, 'ifood', 11, minutosAntes(AGORA, 65)); // e o de antes dela também não
    expect(await ler(e)).toEqual([]);
  });

  it('a pausa estendida conta de quando voltou ao iFood (a última mudança da linha), e não do começo dela', async () => {
    const e = await empresa();
    await pausar(e, 'ifood', { mudouEm: minutosAntes(AGORA, 20) });
    await pedir(e, 'ifood', 12, minutosAntes(AGORA, 21)); // no vão entre tirar a velha e pôr a nova
    expect(await ler(e)).toEqual([]);
    await pedir(e, 'ifood', 13, minutosAntes(AGORA, 18));
    expect((await ler(e)).map((s) => s.dados?.pedidos)).toEqual([1]);
  });

  it('o segundo pedido não abre outro aviso: a mesma chave e o mesmo título, contagem 2', async () => {
    const e = await empresa();
    await pausar(e, 'ifood');
    await pedir(e, 'ifood', 12, minutosAntes(AGORA, 15));
    const [um] = await ler(e);
    await pedir(e, 'ifood', 13, minutosAntes(AGORA, 10));
    const [dois, ...mais] = await ler(e);
    expect(mais).toEqual([]);
    expect([dois.chave, dois.titulo]).toEqual([um.chave, um.titulo]);
    expect([um.dados?.pedidos, dois.dados?.pedidos]).toEqual([1, 2]);
    expect(dois.detalhe).toContain('#12 · iFood 4812, #13 · iFood 4813. O primeiro foi às 20:40.');
  });

  it('a 99 é "99food" no pedido e "food99" na pausa: os dois se acham, e o do outro canal não conta', async () => {
    const e = await empresa();
    const id = await pausar(e, 'food99');
    await pedir(e, '99food', 30, minutosAntes(AGORA, 5));
    await pedir(e, '99food', 31, minutosAntes(AGORA, 4), { raw: { create_time: Math.floor(minutosAntes(AGORA, 4).getTime() / 1000) } }); // sem o `order_info`
    await pedir(e, 'ifood', 12, minutosAntes(AGORA, 5));
    const [s, ...mais] = await ler(e);
    expect(mais).toEqual([]);
    expect(s).toMatchObject({ chave: `pausa:food99:${id}:${DESDE.getTime()}`, titulo: 'Loja 1 · pedidos da 99 com ela pausada', dados: { canal: '99', pedidos: 2 } });
  });

  it('a hora que vale é a do canal: sem ela o pedido não conta, e o texto sem fuso é a hora da loja', async () => {
    const e = await empresa();
    await pausar(e, 'ifood');
    await pedir(e, 'ifood', 12, AGORA, { raw: { id: 'x' } });
    await pedir(e, 'ifood', 13, AGORA, { raw: { createdAt: 'agora há pouco' } });
    expect(await ler(e)).toEqual([]);
    await pedir(e, 'ifood', 14, AGORA, { raw: { createdAt: '2026-12-24T20:45:00' } }); // lido como UTC, seria 17:45: antes da pausa
    expect((await ler(e)).map((s) => s.detalhe)).toEqual([expect.stringContaining('#14 · iFood 4814. Foi às 20:45.')]);
  });

  it('a pausa que acabou, a que a equipe tirou e a que ela desfez no Gestor de Pedidos: nada', async () => {
    for (const p of [{ ate: minutosAntes(AGORA, 1) }, { ate: null }, { erro: PAUSA_SAIU_DO_IFOOD }]) {
      const e = await empresa();
      await pausar(e, 'ifood', p);
      await pedir(e, 'ifood', 12, minutosAntes(AGORA, 10));
      expect(await ler(e)).toEqual([]);
    }
  });

  it('o problema avisa também sem pedido nenhum: a pausa que ficou no iFood com outro horário e a que a 99 não confirma', async () => {
    const e = await empresa();
    const daNoventaENove = textoSemConfirmacao('food99', { codigo: 10102, aberta: null });
    await pausar(e, 'ifood', { desde: em('12-24', '18:00'), erro: COM_OUTRA_HORA });
    await pausar(e, 'food99', { desde: em('12-24', '18:00'), situacao: null, erro: daNoventaENove });
    const avisos = await ler(e);
    expect(avisos.map((s) => [s.titulo, s.detalhe]).sort()).toEqual([
      ['Loja 1 · a 99 não confirmou a pausa', `A 99 está pausada no Regem desde as 18:00, até amanhã às 00:30. ${daNoventaENove}`],
      ['Loja 1 · a pausa do iFood não está valendo', `O iFood está pausado no Regem desde as 18:00, até amanhã às 00:30. ${COM_OUTRA_HORA}`],
    ]);
  });

  it('a pausa da empresa inteira leva a loja do pedido', async () => {
    const e = await empresa(2);
    await pausar(e, 'ifood', { loja: null });
    await pedir(e, 'ifood', 12, minutosAntes(AGORA, 10), { loja: e.lojas[1] });
    expect(await ler(e)).toMatchObject([{ unidadeId: e.lojas[1], titulo: 'Loja 2 · pedidos do iFood com ele pausado' }]);
  });

  it('o pedido sem loja é da única loja da empresa; com duas, não dá para saber de qual', async () => {
    const [uma, duas] = [await empresa(1), await empresa(2)];
    for (const e of [uma, duas]) {
      await pausar(e, 'ifood');
      await pedir(e, 'ifood', 12, minutosAntes(AGORA, 10), { loja: null });
    }
    expect((await ler([uma, duas])).map((s) => [s.tenantId, s.unidadeId])).toEqual([[uma.t, uma.lojas[0]]]);
  });

  it('outra empresa e outra loja não se misturam, e a leitura pedida só para uma empresa não traz a outra', async () => {
    const [a, b] = [await empresa(2), await empresa(1)];
    await pausar(a, 'ifood', { loja: a.lojas[0] });
    await pausar(b, 'ifood');
    await pedir(a, 'ifood', 12, minutosAntes(AGORA, 10), { loja: a.lojas[1] }); // a loja 2 não está pausada
    await pedir(b, 'ifood', 20, minutosAntes(AGORA, 10));
    await pedir(b, 'ifood', 21, minutosAntes(AGORA, 9));
    expect((await ler([a, b])).map((s) => [s.tenantId, s.dados?.pedidos])).toEqual([[b.t, 2]]);
    expect(await ler(a)).toEqual([]);
    await pedir(a, 'ifood', 13, minutosAntes(AGORA, 8), { loja: a.lojas[0] });
    expect((await ler([a, b])).map((s) => [s.tenantId, s.unidadeId, s.dados?.pedidos]).sort()).toEqual([[a.t, a.lojas[0], 1], [b.t, b.lojas[0], 2]].sort());
    expect((await ler(a)).map((s) => s.tenantId)).toEqual([a.t]);
  });

  it('nada do cliente sai no aviso, e o pedido excluído e os de fora dos aplicativos não contam', async () => {
    const e = await empresa();
    await pausar(e, 'ifood');
    await pedir(e, 'ifood', 12, minutosAntes(AGORA, 10));
    await pedir(e, 'ifood', 13, minutosAntes(AGORA, 10));
    await q(`update pedido_externo set deleted_at = now() where tenant_id = $1 and numero = 13`, [e.t]);
    const avisos = await ler(e);
    expect(avisos.map((s) => s.dados?.pedidos)).toEqual([1]);
    expect(JSON.stringify(avisos)).not.toMatch(/Fulana|21900000000/);
  });

  // ───────────────────────── o dia fechado ─────────────────────────

  it('a Anota AI no dia fechado: o aviso do dia, com os que o Regem recusou contados', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-24');
    await pedir(e, 'anotaai', 21, em('12-24', '19:51'), { status: 'cancelado', motivo: MOTIVO_DO_DIA_FECHADO, canceladoEm: 'na entrada' });
    await pedir(e, 'anotaai', 22, em('12-24', '20:10'), { pago: true });
    // Cancelado pela equipe 5 minutos depois, com as mesmas palavras: entrou, mas não foi o Regem que recusou.
    await pedir(e, 'anotaai', 23, em('12-24', '20:20'), { status: 'cancelado', motivo: MOTIVO_DO_DIA_FECHADO, canceladoEm: em('12-24', '20:25') });
    // Sem o envelope `info`, como a Anota AI também manda.
    await pedir(e, 'anotaai', 24, em('12-24', '20:30'), { raw: { createdAt: em('12-24', '20:30').toISOString() } });
    const [s, ...mais] = await ler(e);
    expect(mais).toEqual([]);
    expect(s).toEqual({
      tenantId: e.t,
      unidadeId: e.lojas[0],
      tipo: 'canal_desconectado',
      chave: `fechada:anotaai:${e.lojas[0]}:2026-12-24`,
      titulo: 'Loja 1 · pedidos da Anota AI com a loja fechada (Véspera de Natal)',
      detalhe:
        'Entraram 4 pedidos da Anota AI com a loja fechada por dia especial (Véspera de Natal): #21 · Anota Aí 4821, #22 · Anota Aí 4822, #23 · Anota Aí 4823, #24 · Anota Aí 4824. ' +
        'O primeiro foi às 19:51. Feche a loja agora no painel da Anota AI. O Regem já recusou 1 deles sozinho. ' +
        '1 já está pago: a equipe decide se atende ou se cancela e devolve o valor. 1 segue em aberto em Delivery › Painel: atenda ou cancele.',
      dados: { canal: 'anotaai', dia: '2026-12-24', pedidos: 4, recusados: 1, semResolvido: true, marco: 'no_dia' },
    });
  });

  it('as colunas que a leitura traz bastam para dizer o "recusado pelo Regem" (`recusadoNoDiaFechado`): o mesmo que a linha inteira do pedido diz', async () => {
    const e = await empresa();
    const recusa = { status: 'cancelado', motivo: MOTIVO_DO_DIA_FECHADO, canceladoEm: 'na entrada' as const };
    const hora = em('12-24', '19:51');
    await pedir(e, 'anotaai', 1, hora, recusa);
    await pedir(e, 'anotaai', 2, hora, { ...recusa, canceladoEm: em('12-24', '19:56') }); // a equipe, depois
    await pedir(e, 'anotaai', 3, hora, { ...recusa, canceladoEm: undefined }); // cancelado sem a hora
    await pedir(e, 'anotaai', 4, hora, { ...recusa, motivo: 'Sem entregador' });
    await pedir(e, 'anotaai', 5, hora, { ...recusa, status: 'confirmado' });
    await pedir(e, 'anotaai', 6, hora, recusa);
    await q(`update pedido_externo set comanda_id = gen_random_uuid() where tenant_id = $1 and numero = 6`, [e.t]); // chegou a ter venda
    const r = await db.execute(consultaDosPedidos([{ tenantId: e.t, desde: em('12-24', '00:00'), agendados: false, lojas: null }], em('12-23', '09:00')));
    const daLeitura = r.rows.map((l: any) => [l.numero, recusadoNoDiaFechado(l)]).sort();
    const gravados = await db.select().from(schema.pedidoExterno).where(eq(schema.pedidoExterno.tenantId, e.t));
    expect(daLeitura).toEqual(gravados.map((p: any) => [p.numero, recusadoNoDiaFechado(p)]).sort());
    expect(daLeitura.filter(([, recusado]: [number, boolean]) => recusado)).toEqual([[1, true]]);
  });

  it('"já recusou" só com o aplicativo confirmando: o cancelamento pendente na integração e o caso aberto na central mudam o texto', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-24');
    const recusa = { status: 'cancelado', motivo: MOTIVO_DO_DIA_FECHADO, canceladoEm: 'na entrada' as const };
    const hora = em('12-24', '19:51');
    const feito = await pedir(e, 'ifood', 11, hora, recusa);
    const pendente = await pedir(e, 'ifood', 12, hora, recusa);
    const naoAceito = await pedir(e, 'ifood', 13, hora, recusa);
    const daEquipe = await pedir(e, 'ifood', 14, hora, { ...recusa, canceladoEm: em('12-24', '19:56') });
    const da99 = await pedir(e, '99food', 30, hora, recusa);
    const daAnota = await pedir(e, 'anotaai', 40, hora, { ...recusa, pago: false });
    const integracao = (canal: string, ids: string[], t = e.t, loja: string | null = e.lojas[0]) =>
      q(`insert into integracao (tenant_id, unidade_id, canal, ativo, config) values ($1, $2, $3, true, $4::jsonb)`, [
        t,
        loja,
        canal,
        JSON.stringify({ pendingCancels: Object.fromEntries(ids.map((id) => [id, { motivo: 'Loja fechada', tentativas: 3 }])) }),
      ]);
    const caso = (canal: string, chave: string, status = 'aberto', t = e.t) =>
      q(`insert into atendimento_chamado (tenant_id, unidade_id, tipo, canal, mensagem, externo_id, status) values ($1, null, 'mudanca', $2, 'x', $3, $4)`, [t, canal, chave, status]);
    await integracao('ifood', [pendente, daEquipe]);
    await integracao('anotaai', [daAnota]);
    await caso('ifood', `${chaveDoCancelamentoNaoFeito(naoAceito)}desistido`);
    await caso('ifood', `${chaveDoCancelamentoNaoFeito(feito)}desistido`, 'resolvido'); // a equipe já resolveu
    await caso('99food', `${chaveDoCancelamentoNaoFeitoNa99(da99)}desistido`);
    // De outra empresa, nem a pendência nem o caso com o mesmo número mudam os desta.
    const outra = await empresa();
    await integracao('ifood', [feito], outra.t, outra.lojas[0]);
    await caso('ifood', `${chaveDoCancelamentoNaoFeito(feito)}desistido`, 'aberto', outra.t);

    const textos = Object.fromEntries((await ler(e)).map((s) => [s.dados?.canal, s.detalhe]));
    expect(textos.ifood).toContain('O Regem já recusou 1 deles sozinho. O Regem pediu o cancelamento de #12 · iFood 4812, e o iFood ainda não confirmou:');
    expect(textos.ifood).toContain('O iFood não aceitou o cancelamento de #13 · iFood 4813: cancele no Gestor de Pedidos do iFood.');
    expect(textos['99']).toContain('A 99 não aceitou o cancelamento de #30 · 99Food 4830: cancele no app da 99.');
    expect(textos.anotaai).toContain('O Regem pediu o cancelamento de #40 · Anota Aí 4840, e a Anota AI ainda não confirmou: confira no painel da Anota AI.');
  });

  it('00:10 com a véspera aberta até 00:30: a loja está aberta, nada; 00:10 do dia seguinte ao fechado ainda é o dia fechado', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-24');
    await pedir(e, 'anotaai', 21, em('12-24', '00:10'));
    expect(await ler(e, em('12-24', '00:12'))).toEqual([]);
    expect(await ler(e)).toEqual([]);
    await pedir(e, 'anotaai', 22, em('12-25', '00:10'));
    expect((await ler(e, em('12-25', '00:12'))).map((s) => [s.chave, s.dados?.pedidos])).toEqual([[`fechada:anotaai:${e.lojas[0]}:2026-12-24`, 1]]);
    expect(await ler(e, em('12-25', '00:31'))).toEqual([]); // passou a madrugada: o dia fechado acabou
  });

  it('o agendado: para um dia aberto, nada; feito hoje para um dia fechado, o aviso daquele dia', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-24');
    await diaEspecial(e, '12-25', { nome: 'Natal' });
    const agendar = (numero: number, para: Date) =>
      pedir(e, 'ifood', numero, em('12-24', '14:00'), {
        agendamento: para,
        raw: { createdAt: em('12-24', '14:00').toISOString(), orderTiming: 'SCHEDULED', schedule: { deliveryDateTimeStart: para.toISOString() } },
      });
    await agendar(15, em('12-26', '20:00'));
    expect(await ler(e)).toEqual([]);
    await agendar(16, em('12-25', '20:00'));
    const [s, ...mais] = await ler(e);
    expect(mais).toEqual([]);
    expect(s).toMatchObject({
      chave: `fechada:ifood:${e.lojas[0]}:2026-12-25`,
      titulo: 'Loja 1 · pedidos agendados do iFood para um dia fechado (Natal)',
      detalhe:
        'Entrou 1 pedido agendado do iFood para 25/12, dia em que a loja está fechada (Natal): #16 · iFood 4816. ' +
        'Combine outro horário com o cliente ou cancele o pedido. Feche o dia 25/12 também no Gestor de Pedidos do iFood.',
    });
  });

  it('o agendado guardado sem o texto do canal vale pela hora gravada, feito antes ou depois de o dia ser marcado', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-25', { nome: 'Natal', marcadoEm: em('12-24', '20:00') });
    await pedir(e, 'ifood', 16, em('12-24', '14:00'), { agendamento: em('12-25', '20:00') });
    expect((await ler(e)).map((s) => s.chave)).toEqual([`fechada:ifood:${e.lojas[0]}:2026-12-25`]);
  });

  it('a equipe que reabriu o canal naquele dia fechado sabe dos pedidos: nada', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-24');
    await pausar(e, 'ifood', { desde: em('12-24', '18:00'), ate: null, situacao: 'reaberta' });
    await pedir(e, 'ifood', 12, em('12-24', '20:00'));
    await pedir(e, 'anotaai', 21, em('12-24', '20:00'));
    expect(await ler(e)).toEqual([]);
    // Tirada na véspera, a pausa não diz nada do dia fechado.
    const outra = await empresa();
    await diaEspecial(outra, '12-24');
    await pausar(outra, 'ifood', { desde: em('12-23', '21:00'), ate: null, situacao: 'reaberta' });
    await pedir(outra, 'ifood', 12, em('12-24', '20:00'));
    expect(await ler(outra)).toHaveLength(1);
  });

  it('reabriu, pausou 30 minutos no meio da noite e o pedido entrou depois: quem lembra da reabertura é a auditoria', async () => {
    const noite = async (p?: Parameters<typeof reabriu>[3], canal = 'ifood') => {
      const e = await empresa();
      await diaEspecial(e, '12-24');
      await pausar(e, 'ifood', { desde: em('12-24', '20:00'), ate: em('12-24', '20:30'), situacao: 'reaberta' });
      await pedir(e, 'ifood', 12, em('12-24', '20:45'));
      if (p) await reabriu(e, canal, em('12-24', '19:00'), p);
      return (await ler(e)).length;
    };
    expect(await noite()).toBe(1);
    expect(await noite({})).toBe(0);
    expect(await noite({ acao: 'reabriu_canal' })).toBe(0);
    expect(await noite({ loja: null })).toBe(0);
    expect(await noite({ semHora: true })).toBe(0); // a linha que veio de um servidor de loja antigo: vale a hora dela
    // A pausa que não valeu por outra causa, e a reabertura de outro canal, não querem dizer que a equipe abriu a loja no iFood.
    expect(await noite({ causa: 'outra_hora' })).toBe(1);
    expect(await noite({}, 'food99')).toBe(1);
  });

  it('com o aviso da pausa, o do dia não se repete: aquele cita o dia; e o outro canal tem o seu', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-24');
    const id = await pausar(e, 'ifood', { desde: em('12-24', '18:00'), erro: COM_OUTRA_HORA });
    for (const [n, h] of [[12, '19:51'], [13, '20:00'], [14, '20:51']] as const) await pedir(e, 'ifood', n, em('12-24', h));
    await pedir(e, 'anotaai', 21, em('12-24', '20:00'));
    const avisos = await ler(e);
    expect(avisos.map((s) => s.chave)).toEqual([`pausa:ifood:${id}:${em('12-24', '18:00').getTime()}`, `fechada:anotaai:${e.lojas[0]}:2026-12-24`]);
    expect(avisos[0].detalhe).toBe(
      'Entraram 3 pedidos do iFood com a pausa valendo (desde as 18:00, até amanhã às 00:30): #12 · iFood 4812, #13 · iFood 4813, #14 · iFood 4814. O primeiro foi às 19:51. ' +
        `${COM_OUTRA_HORA} A loja está marcada como fechada hoje (Véspera de Natal). 3 seguem em aberto em Delivery › Painel: atenda ou cancele.`,
    );
  });

  it('a pausa que acabou no meio do dia fechado não vira o aviso do dia; o pedido que entrou depois dela, sim', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-24');
    await pausar(e, 'food99', { desde: em('12-24', '18:00'), ate: em('12-24', '19:30'), situacao: 'reaberta' });
    await pedir(e, '99food', 30, em('12-24', '19:10'));
    expect(await ler(e)).toEqual([]);
    await pedir(e, '99food', 31, em('12-24', '20:00'));
    expect((await ler(e)).map((s) => [s.chave, s.dados?.pedidos])).toEqual([[`fechada:99food:${e.lojas[0]}:2026-12-24`, 1]]);
  });

  it('o pedido de antes de a loja marcar o dia como fechado entrou com ela aberta: nada', async () => {
    const e = await empresa();
    await diaEspecial(e, '12-24', { marcadoEm: em('12-24', '20:15') });
    await pedir(e, 'anotaai', 21, em('12-24', '19:51'));
    expect(await ler(e)).toEqual([]);
    await pedir(e, 'anotaai', 22, em('12-24', '20:20'));
    expect((await ler(e)).map((s) => s.dados?.pedidos)).toEqual([1]);
  });

  it('o dia da empresa inteira vale para as lojas dela; o "Outro horário" marcado por último, por cima, abre a loja', async () => {
    const e = await empresa(2);
    await diaEspecial(e, '12-24', { loja: null });
    for (const [i, loja] of e.lojas.entries()) await pedir(e, 'anotaai', 21 + i, em('12-24', '19:51'), { loja });
    expect((await ler(e)).map((s) => s.unidadeId).sort()).toEqual([...e.lojas].sort());
    await diaEspecial(e, '12-24', { loja: e.lojas[0], funcionamento: 'horario', nome: 'Ceia', marcadoEm: em('12-21', '10:00') });
    expect((await ler(e)).map((s) => s.unidadeId)).toEqual([e.lojas[1]]);
  });

  // ───────────────────────── o que é lido ─────────────────────────

  it('sem pausa valendo nem dia fechado, para nas duas leituras pequenas: os pedidos nem são lidos', async () => {
    const e = await empresa();
    await pausar(e, 'ifood', { ate: null });
    await pausar(e, 'food99', { ate: minutosAntes(AGORA, 5) });
    await diaEspecial(e, '12-24', { conjunto: 'retirada' });
    await diaEspecial(e, '12-24', { pausar: false });
    await diaEspecial(e, '12-24', { excluido: true });
    await diaEspecial(e, '12-23', { nome: 'Ontem' });
    await pedir(e, 'ifood', 12, minutosAntes(AGORA, 10));
    const tabelas = async () => {
      consultas.length = 0;
      expect(await ler(e)).toEqual([]);
      return consultas.map((c) => /from (\w+)/.exec(c.replace(/^\s*with dia as \(\s*select h\.\*/, ''))?.[1]);
    };
    expect(await tabelas()).toEqual(['pausa_canal', 'horario_especial']);
    // Com uma pausa valendo, os pedidos também; a memória da noite (a auditoria), só quando é dia fechado.
    await q(`update pausa_canal set ate = $2, pausado_em = $3 where tenant_id = $1 and canal = 'food99'`, [e.t, em('12-25', '00:30'), DESDE]);
    expect((await tabelas()).filter((t) => t === 'audit_log')).toEqual([]);
    expect(consultas).toHaveLength(4);
    await diaEspecial(e, '12-24', { marcadoEm: AGORA });
    expect((await tabelas()).filter((t) => t === 'audit_log')).toHaveLength(1);
  });

  it(`só os pedidos das últimas ${HORAS_DOS_PEDIDOS} horas, e do pedido bruto só os campos de hora`, async () => {
    const e = await empresa();
    await pausar(e, 'ifood', { desde: em('12-23', '01:00') });
    await pedir(e, 'ifood', 11, em('12-23', '08:00')); // há 36 h 55
    await pedir(e, 'ifood', 12, em('12-23', '09:30')); // há 35 h 25
    expect((await ler(e)).map((s) => s.dados?.pedidos)).toEqual([1]);
    const corte = new Date(AGORA.getTime() - HORAS_DOS_PEDIDOS * 3_600_000);
    const r = await db.execute(consultaDosPedidos([{ tenantId: e.t, desde: em('12-23', '01:00'), agendados: false, lojas: null }], corte));
    expect(r.rows.map((l: any) => l.hora)).toEqual([{ createdAt: em('12-23', '09:30').toISOString(), delivery: {}, order_info: {} }]);
  });

  it('a leitura que falha não lança (calaria os outros avisos da volta); no servidor da loja, sem a tabela dos avisos, nada', async () => {
    const e = await empresa();
    await pausar(e, 'ifood', { erro: COM_OUTRA_HORA });
    const avisou = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const falha = Object.assign(new Error('a conexão caiu'), { code: '57P01' });
    const caido = { execute: (c: SQL) => (/from horario_especial/.test(dialeto.sqlToQuery(c).sql) ? Promise.reject(falha) : db.execute(c)) } as any;
    expect(await situacoesDoCanalPausado(caido, so([e.t]), AGORA)).toEqual([]);
    expect(avisou).toHaveBeenCalledWith(expect.stringContaining('não li nesta volta — a conexão caiu'));
    // O banco de um servidor de loja antigo, sem a tabela da pausa: nem fala.
    avisou.mockClear();
    const semTabela = { execute: () => Promise.reject(Object.assign(new Error('não existe'), { cause: { code: '42P01' } })) } as any;
    expect(await situacoesDoCanalPausado(semTabela, so([e.t]), AGORA)).toEqual([]);
    expect(avisou).not.toHaveBeenCalled();
  });

  // ───────────────────────── com o `mister_aviso` (só da nuvem) numa conexão própria ─────────────────────────

  describe('a volta dos avisos', () => {
    // Uma conexão só: as tabelas temporárias são dela, e a leitura de verdade passa por ela também. Não é um Pool: ele descarta a
    // conexão a cada erro de SQL (as tabelas que só a nuvem tem), e as temporárias iriam junto.
    const um = new Client({ connectionString: URL_PG });
    const real = drizzle(um, { schema }) as any;
    // As outras fontes de `situacoes()` leem tabelas que só a nuvem tem: aqui elas vêm vazias, e a volta roda inteira. No CI outra spec
    // pode estar criando uma delas agora, ainda sem a coluna da migration seguinte (42703): também vem vazia. As leituras deste arquivo
    // rodam sem este desconto nos testes de cima.
    let falhar: RegExp | null = null;
    const daNuvem = {
      execute: async (c: SQL) => {
        if (falhar?.test(dialeto.sqlToQuery(c).sql)) throw new Error('a conexão caiu');
        try {
          return await real.execute(c);
        } catch (e: any) {
          if (['42P01', '42703'].includes(e?.cause?.code ?? e?.code)) return { rows: [] };
          throw e;
        }
      },
    } as any;
    const regra = { ligado: true, destinos: ['tela'], escalaMin: null, escalaPara: [], parametro: null };
    const config = { regrasDe: async (ts: string[]) => new Map(ts.map((t) => [t, new Map([['canal_desconectado', regra]])])) } as any;
    const avisos = new MisterAvisosService(daNuvem, config, {} as any, { ativo: async () => true, ativoNasLojas: async () => new Map() } as any);
    let entregas: string[] = [];
    let desfechos: string[] = [];
    const linhasDe = (t: string) => um.query(`select id, chave, situacao, titulo, dados from mister_aviso where tenant_id = $1 order by aberto_em`, [t]).then((r) => r.rows);

    beforeAll(async () => {
      await um.connect();
      await um.query(`
        create temp table mister_aviso (
          id uuid primary key default gen_random_uuid(), tenant_id uuid not null, unidade_id uuid, tipo text not null, chave text not null,
          situacao text not null default 'aberto', titulo text not null, detalhe text, dados jsonb not null default '{}'::jsonb,
          aberto_em timestamptz not null default clock_timestamp(), visto_em timestamptz not null default clock_timestamp(),
          escalado_em timestamptz, resolvido_em timestamptz, entregas jsonb not null default '[]'::jsonb)`);
      await um.query(`create unique index on mister_aviso (tenant_id, tipo, chave) where situacao = 'aberto'`);
    });
    afterAll(() => um.end());
    beforeEach(() => {
      falhar = null;
      entregas = [];
      desfechos = [];
      const s = avisos as any;
      const entregar = s.entregar.bind(avisos);
      jest.spyOn(s, 'entregar').mockImplementation(async (...a: any[]) => {
        entregas.push(`${a[2]} ${a[0].chave.split(':')[0]}`);
        return entregar(...a);
      });
      jest.spyOn(s, 'desfecho').mockImplementation(async (...a: any[]) => {
        desfechos.push(a[0].chave);
        return 0;
      });
    });

    it('a situação entra em situacoes(), a volta abre UM aviso, o pedido seguinte só renova, e o fim da pausa fecha sem "resolvido"', async () => {
      const e = await empresa();
      const id = await pausar(e, 'ifood');
      await pedir(e, 'ifood', 12, minutosAntes(AGORA, 10));
      expect((await avisos.situacoes([e.t], AGORA)).map((s) => s.chave)).toEqual([`pausa:ifood:${id}:${DESDE.getTime()}`]);
      expect(await avisos.volta([e.t], AGORA)).toMatchObject({ situacoes: 1, abertos: 1, entregas: 1 });
      await pedir(e, 'ifood', 13, minutosAntes(AGORA, 8));
      expect(await avisos.volta([e.t], AGORA)).toMatchObject({ situacoes: 1, abertos: 0, lembrados: 0, entregas: 0 });
      expect(await linhasDe(e.t)).toMatchObject([{ situacao: 'aberto', dados: { pedidos: 2 } }]);
      // Outro aviso do MESMO tipo, sem a marca, fecha com o "resolvido" de sempre.
      await um.query(`insert into mister_aviso (tenant_id, tipo, chave, titulo) values ($1, 'canal_desconectado', 'ifood:sem_resposta', 'O iFood parou')`, [e.t]);
      await q(`update pausa_canal set ate = $2 where id = $1`, [id, minutosAntes(AGORA, 1)]);
      expect(await avisos.volta([e.t], AGORA)).toMatchObject({ situacoes: 0, resolvidos: 2 });
      expect((await linhasDe(e.t)).map((a) => [a.chave.split(':')[0], a.situacao])).toEqual([
        ['pausa', 'resolvido'],
        ['ifood', 'resolvido'],
      ]);
      expect(desfechos).toEqual(['ifood:sem_resposta']);
      expect(entregas).toEqual(['abriu pausa']);
    });

    it('a pausa estendida: o problema some por um minuto e volta — é o mesmo aviso, sem outra mensagem', async () => {
      const e = await empresa();
      const erro = textoSemConfirmacao('food99', { codigo: 10102, aberta: null });
      const id = await pausar(e, 'food99', { situacao: null, erro });
      await avisos.volta([e.t], AGORA);
      const [aberto] = await linhasDe(e.t);
      // Estender troca o fim e zera o que a 99 respondeu; a rotina manda de novo e a 99 segue sem confirmar.
      await q(`update pausa_canal set ate = $2, externo_erro = null where id = $1`, [id, em('12-25', '01:00')]);
      expect(await avisos.volta([e.t], AGORA)).toMatchObject({ situacoes: 0, resolvidos: 1 });
      expect(await linhasDe(e.t)).toMatchObject([{ situacao: 'resolvido', dados: { fechou: 'resolvido' } }]);
      await q(`update pausa_canal set externo_erro = $2 where id = $1`, [id, erro]);
      expect(await avisos.volta([e.t], AGORA)).toMatchObject({ situacoes: 1, abertos: 0, lembrados: 0, entregas: 0 });
      const depois = await linhasDe(e.t);
      expect(depois).toMatchObject([{ id: aberto.id, situacao: 'aberto' }]);
      expect(depois[0].dados).not.toHaveProperty('fechou');
      expect([entregas, desfechos]).toEqual([['abriu pausa'], []]);
      // Outra pausa no mesmo canal é outro aviso.
      await q(`update pausa_canal set pausado_em = $2 where id = $1`, [id, minutosAntes(AGORA, 5)]);
      expect(await avisos.volta([e.t], AGORA)).toMatchObject({ abertos: 1, resolvidos: 1 });
      expect(entregas).toEqual(['abriu pausa', 'abriu pausa']);
    });

    it('a leitura que falha não fecha o aviso aberto, nem manda nada: ele segue como estava até a volta seguinte', async () => {
      const e = await empresa();
      await pausar(e, 'ifood', { erro: COM_OUTRA_HORA });
      await avisos.volta([e.t], AGORA);
      const antes = await linhasDe(e.t);
      const avisou = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      falhar = /from pausa_canal/;
      expect(await avisos.volta([e.t], AGORA)).toMatchObject({ situacoes: 1, abertos: 0, resolvidos: 0, entregas: 0 });
      expect(avisou).toHaveBeenCalledWith(expect.stringContaining('não li nesta volta'));
      const sem = (l: any[]) => l.map((a) => ({ ...a, dados: { ...a.dados, marcoAnterior: undefined } }));
      expect(sem(await linhasDe(e.t))).toEqual(sem(antes));
      expect([entregas, desfechos]).toEqual([['abriu pausa'], []]);
    });

    it('o agendado da véspera abre o aviso do dia; quando começa a entrar pedido no próprio dia, um lembrete — e um só', async () => {
      const e = await empresa();
      await diaEspecial(e, '12-24');
      await pedir(e, 'ifood', 15, em('12-23', '20:00'), { agendamento: em('12-24', '20:00') });
      expect(await avisos.volta([e.t], em('12-23', '20:05'))).toMatchObject({ abertos: 1 });
      expect(await avisos.volta([e.t], em('12-24', '18:00'))).toMatchObject({ abertos: 0, lembrados: 0 });
      await pedir(e, 'ifood', 16, em('12-24', '18:10'));
      expect(await avisos.volta([e.t], em('12-24', '18:11'))).toMatchObject({ abertos: 0, lembrados: 1 });
      await pedir(e, 'ifood', 17, em('12-24', '18:20'));
      expect(await avisos.volta([e.t], em('12-24', '18:21'))).toMatchObject({ abertos: 0, lembrados: 0 });
      expect(entregas).toEqual(['abriu fechada', 'lembrou fechada']);
    });

    it('reabre só o último aviso calado da mesma situação e da mesma empresa; o que tem "resolvido" segue o caminho de sempre', async () => {
      const [a, b] = [randomUUID(), randomUUID()];
      const chave = 'pausa:ifood:x:1';
      const por = (tenant: string, quando: string, tipo = 'canal_desconectado') =>
        um
          .query(`insert into mister_aviso (tenant_id, tipo, chave, titulo, situacao, aberto_em, resolvido_em) values ($1, $2, $3, 'x', 'resolvido', $4, $4) returning id`, [tenant, tipo, chave, quando])
          .then((r) => r.rows[0].id as string);
      await por(a, '2026-12-19T12:00:00Z'); // velho demais
      await por(a, '2026-12-24T12:00:00Z');
      const ultimo = await por(a, '2026-12-24T18:00:00Z');
      await por(b, '2026-12-24T18:00:00Z');
      const s = (dados: any, tenantId = a): Situacao => ({ tenantId, unidadeId: null, tipo: 'canal_desconectado', chave, titulo: 'x', detalhe: 'y', dados });
      const abertos = () => um.query(`select id from mister_aviso where situacao = 'aberto' and tenant_id = any($1::uuid[])`, [[a, b]]).then((r) => r.rows.map((l) => l.id));
      await reabrirCalados(real, [s({}), s(undefined)], AGORA);
      expect(await abertos()).toEqual([]);
      await reabrirCalados(real, [s({ semResolvido: true })], AGORA);
      expect(await abertos()).toEqual([ultimo]);
      // Com um aberto, nada a fazer (o índice não deixa dois) — e a repetição não muda nada.
      await reabrirCalados(real, [s({ semResolvido: true })], AGORA);
      expect(await abertos()).toEqual([ultimo]);
      // Só o de 5 dias atrás: a volta abre outro.
      const c = randomUUID();
      await por(c, '2026-12-19T12:00:00Z');
      await reabrirCalados(real, [s({ semResolvido: true }, c)], AGORA);
      expect((await um.query(`select situacao from mister_aviso where tenant_id = $1`, [c])).rows).toEqual([{ situacao: 'resolvido' }]);
    });

    it('os pedidos vêm pela empresa e pela data, no índice: das outras empresas e dos outros dias, nenhum é tocado', async () => {
      const [idx] = await q(`select indexdef from pg_indexes where schemaname = current_schema() and indexname = 'idx_pedido_externo_periodo'`);
      expect(idx?.indexdef).toMatch(/\(tenant_id, criado_em\)/);
      // O volume numa cópia da conexão (com os índices de verdade), nunca na tabela dividida: 40 empresas, 250 pedidos cada, em 30 dias.
      await um.query(`create temp table pedido_externo (like public.pedido_externo including defaults including indexes)`);
      try {
        const donos = [(await empresa()).t, (await empresa()).t, ...Array.from({ length: 38 }, () => randomUUID())];
        await um.query(
          `insert into pedido_externo (tenant_id, canal, external_id, tipo, status, total, itens, criado_em)
           select t, 'ifood', gen_random_uuid()::text, 'entrega', 'concluido', 30, '[]'::jsonb, $2::timestamptz - make_interval(mins => (n * 172.8)::int)
             from unnest($1::uuid[]) t cross join generate_series(1, 250) n`,
          [donos, AGORA],
        );
        await um.query('analyze pedido_externo');
        const alvos = donos.slice(0, 2).map((tenantId) => ({ tenantId, desde: em('12-24', '00:00'), agendados: true, lojas: null }));
        const corte = new Date(AGORA.getTime() - HORAS_DOS_PEDIDOS * 3_600_000);
        const r = await real.execute(sql`explain (analyze, format json) ${consultaDosPedidos(alvos, corte)}`);
        const nos: any[] = [];
        const andar = (n: any) => {
          nos.push(n);
          (n.Plans ?? []).forEach(andar);
        };
        andar(r.rows[0]['QUERY PLAN'][0].Plan);
        const leituras = nos.filter((n) => n['Relation Name'] === 'pedido_externo' || /pedido_externo/.test(n['Index Name'] ?? ''));
        expect(leituras.map((n) => n['Node Type']).join()).not.toMatch(/Seq Scan/);
        expect(leituras.map((n) => n['Index Cond'] ?? '').join(' ')).toMatch(/tenant_id[\s\S]*criado_em|criado_em[\s\S]*tenant_id/);
        // 36 h de 2 empresas a um pedido a cada 2 h 53: uns 13 de cada.
        const tocadas = leituras.reduce((s, n) => s + ((n['Actual Rows'] ?? 0) + (n['Rows Removed by Filter'] ?? 0)) * (n['Actual Loops'] ?? 1), 0);
        expect(tocadas).toBeGreaterThan(0);
        expect(tocadas).toBeLessThanOrEqual(60);
      } finally {
        await um.query('drop table pg_temp.pedido_externo');
      }
    });
  });
});
