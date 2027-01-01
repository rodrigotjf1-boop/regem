// SÓ PARA AS SPECS do quanto preparar com Postgres (o jest só roda `.spec.ts`). A bancada é a do lucro de cada prato: o que é só da nuvem sobe
// num esquema de cada spec, e o cadastro, as vendas e as ordens vão nas tabelas da loja, em empresas que só o teste usa. Tudo inventado.
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { inserir, inserirVarias, linhaDoMovimento } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { abrirABancada as abrirADoLucro, aoMeioDia, type Bancada as BancadaDoLucro, type Casa as CasaDoLucro } from '../lucro-do-prato/lucro.semente.teste-spec';
import { OrdemProducaoService } from '../ordem-producao/ordem-producao.service';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { ProducaoService } from '../producao/producao.service';
import { ContaDoPreparoService } from './conta-do-preparo.service';
import { ABERTAS, EM_TESTE, HOJE, itensDoDesenho, lojaDoDesenho } from './desenho-do-preparo.teste-spec';
import { refazer, VERSAO_DA_CONTA } from './dias-parecidos';
import { PreparoAjustesService } from './preparo-ajustes.service';
import { PreparoDitoService } from './preparo-dito.service';
import { PreparoOrdensService } from './preparo-ordens.service';
import { PreparoController } from './preparo.controller';
import { PreparoRotina } from './preparo.rotina';
import { PreparoService } from './preparo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export { aoMeioDia, inserir, inserirVarias };
export { pelaPorta, recusado, recusaPelaPorta, URL_PG } from '../lucro-do-prato/lucro.semente.teste-spec';
/** As 14h de hoje, no relógio da loja do desenho. */
export const AGORA = new Date(`${HOJE}T14:00:00-03:00`);
export const as = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);

export type NovoItem = {
  unidade?: string;
  /** Quanto a receita rende, e em quê; sem dizer, na unidade do item. */
  rende?: number;
  rendeEm?: string;
  validade?: number | null;
  /** O custo de 1 unidade, em reais. */
  custo?: number;
  /** Outros insumos da receita, por unidade do que ela rende. */
  leva?: Record<string, number>;
  /** Só desta loja; sem dizer, da empresa. */
  loja?: string | null;
};
export type ItemDoTeste = { item: string; ficha: string };
export type Casa = CasaDoLucro & {
  /** O que a loja faz e guarda: o insumo do estoque e a ficha que o produz. */
  preparado(nome: string, o?: NovoItem): Promise<ItemDoTeste>;
  /** A venda baixou o estoque: o quanto saiu de um item em cada dia. `hora`: a do relógio da loja. */
  saiu(loja: string | null, item: string, dias: Readonly<Record<string, number>>, o?: { hora?: string; comanda?: string; ref?: string; diaDoBanco?: string }): Promise<void>;
  /** Quantas vendas a loja teve em cada dia, ao meio-dia. */
  pedidos(loja: string | null, dias: Readonly<Record<string, number>>): Promise<void>;
  /** Uma contagem deixa o item com este saldo na loja. */
  conta(loja: string, item: string, saldo: number, dia?: string): Promise<void>;
  /** Uma ordem que a cozinha começou e terminou, com os minutos que demorou. */
  feita(loja: string, ficha: string, quantidade: number, minutos: number, o?: { dia?: string; unidade?: string; status?: string }): Promise<string>;
};
export type Bancada = Omit<BancadaDoLucro, 'novaEmpresa'> & { novaEmpresa(lojas?: readonly string[]): Promise<Casa> };

const DO_TESTE = ['movimento_lote', 'lote', 'ordem_producao', 'tarefa_instancia', 'produto_pausa_estoque', 'dia_especial'];
const CHAVES = ['QUANTO_PREPARAR', 'LUCRO_DO_PRATO', 'EDGE_MODE'];

export async function abrirABancada(nome: string, o: { agora?: string | null; textos?: readonly string[] } = {}): Promise<Bancada> {
  const antes = CHAVES.map((k) => [k, process.env[k]] as const);
  const b = await abrirADoLucro(nome, { agora: AGORA.toISOString(), migrations: ['419_mister_avisos.sql', '461_calendario_da_loja.sql', '470_pulso_eventos_e_clima.sql', '653_quanto_preparar.sql'], ...o });
  // Só a chave daqui: nada do quanto preparar pode depender da de outra peça.
  delete process.env.LUCRO_DO_PRATO;
  process.env.QUANTO_PREPARAR = '1';
  const empresas: string[] = [];
  return {
    ...b,
    novaEmpresa: async (lojas) => {
      const casa = await b.novaEmpresa(lojas);
      empresas.push(casa.t);
      return comPreparo(b, casa);
    },
    fechar: async () => {
      for (const tabela of DO_TESTE) await b.q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await semGatilhos(b.pool, (c) => c.query('delete from comanda where tenant_id = any($1::uuid[])', [empresas]));
      await b.fechar();
      for (const [k, v] of antes)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    },
  };
}

/** O mesmo, numa empresa que outra bancada abriu. */
export function comPreparo({ q, pool }: Pick<BancadaDoLucro, 'q' | 'pool'>, casa: CasaDoLucro): Casa {
  const { t } = casa;
  return {
    ...casa,
    preparado: async (nome, { unidade = 'un', rende = 1, rendeEm = unidade, validade = 3, custo = 1, leva = {}, loja = null } = {}) => {
      const linhas = Object.entries(leva).map(([item, por]) => ({ nome: 'insumo do teste', item, quantidade: por * rende }));
      const ficha = await casa.ficha(nome, [{ nome: 'o resto', custo: custo * rende }, ...linhas], { rendimento: rende, rendimento_unidade: rendeEm, validade_dias: validade });
      const item = await inserir(q, 'item_estoque', { tenant_id: t, unidade_id: loja, nome, unidade_medida: unidade, ficha_id: ficha });
      return { item, ficha };
    },
    saiu: (loja, item, dias, { hora = '20:00', comanda, ref = 'venda', diaDoBanco } = {}) =>
      inserirVarias(q, 'movimento_estoque', Object.entries(dias).map(([dia, quantidade]) => ({
        ...linhaDoMovimento(t, loja, { item, tipo: 'saida', quantidade, dia: diaDoBanco ?? dia, motivo: ref, ref: [ref, comanda ?? randomUUID()] }), created_at: as(dia, hora).toISOString(),
      }))),
    pedidos: async (loja, dias) => venderNosDias(pool, t, loja, Object.entries(dias).map(([dia, n]) => [dia, n, null])),
    conta: async (loja, item, saldo, dia = somarDias(HOJE, -1)) =>
      void (await q(
        `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data)
         select $1::uuid, $2::uuid, $3::uuid, 'ajuste', $4::numeric - coalesce(sum(case m.tipo when 'saida' then -m.quantidade else m.quantidade end), 0), 'contagem', $5::date
           from movimento_estoque m where m.tenant_id = $1::uuid and m.unidade_id = $2::uuid and m.item_id = $3::uuid`,
        [t, loja, item, saldo, dia],
      )),
    feita: (loja, ficha, quantidade, minutos, { dia = somarDias(HOJE, -3), unidade = 'un', status = 'concluida_total' } = {}) => {
      const inicio = as(dia, '15:00');
      return inserir(q, 'ordem_producao', {
        tenant_id: t, unidade_id: loja, ficha_id: ficha, quantidade_planejada: quantidade, quantidade_produzida: quantidade, unidade, data_producao: dia, status, iniciada_em: inicio.toISOString(),
        concluida_em: new Date(inicio.getTime() + minutos * 60_000).toISOString(), created_at: inicio.toISOString(),
      });
    },
  };
}

/** As vendas são dezenas de milhares de linhas: entram e saem sem os gatilhos da comanda, que nada daqui confere. */
async function semGatilhos(pool: BancadaDoLucro['pool'], fn: (c: PoolClient) => Promise<unknown>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('set local session_replication_role = replica');
    await fn(c);
    await c.query('commit');
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

/** Quantas vendas em cada dia. Com o ritmo, até as 21h40 chegam 88% delas, e até as 22h20, 95%; sem ele, todas ao meio-dia. */
const venderNosDias = (pool: BancadaDoLucro['pool'], t: string, loja: string | null, dias: readonly (readonly [dia: string, n: number, ritmo: true | null])[]): Promise<void> =>
  semGatilhos(pool, (c) =>
    c.query(
      `insert into comanda (id, tenant_id, unidade_id, status, forma, total, aberta_em, fechada_em)
       select gen_random_uuid(), $1::uuid, $2::uuid, 'fechada', 'dinheiro', 50, x.quando, x.quando
         from (select ((d.dia || case when not d.ritmo then ' 12:00' when i - 0.5 < 0.88 * d.n then ' 20:00' when i - 0.5 < 0.95 * d.n then ' 22:00' else ' 22:40' end)::timestamp at time zone 'America/Sao_Paulo') as quando
                 from jsonb_to_recordset($3::jsonb) as d(dia text, n int, ritmo boolean) cross join lateral generate_series(1, d.n) i) x`,
      [t, loja, JSON.stringify(dias.map(([dia, n, ritmo]) => ({ dia, n, ritmo: ritmo ?? false })))],
    ),
  );

/** Os serviços da frente montados como o módulo os monta. */
export function servicosDo(b: Pick<Bancada, 'db' | 'auditoria'>) {
  const contas = new ContaDoPreparoService(b.db);
  const ordens = new OrdemProducaoService(b.db, new ProducaoService(b.db, b.auditoria), b.auditoria);
  const tela = new PreparoService(b.db, contas);
  const [abre, dito, ajustes] = [new PreparoOrdensService(b.db, tela, ordens, b.auditoria), new PreparoDitoService(b.db, contas, b.auditoria), new PreparoAjustesService(b.db, contas, b.auditoria)];
  return { contas, ordens, tela, abre, dito, ajustes, rotina: new PreparoRotina(b.db, contas), porta: new PreparoController(tela, abre, dito, ajustes) };
}

// ─── O desenho dentro do banco ───────────────────────────────────────────────

const NOMES: Record<string, string> = {
  burger: 'Hambúrguer de 150 g', batata: 'Batata cortada', molho: 'Molho da casa', cebola: 'Cebola caramelizada', frango: 'Filé de frango marinado', brownie: 'Brownie', costela: 'Costela desfiada',
};
/** Em reais, 1 unidade ou 1 kg: é o que separa a folga de cada um. */
const CUSTOS: Record<string, number> = { burger: 4.1, batata: 6.9, molho: 14.8, cebola: 12.5, frango: 23.9, brownie: 3.9, costela: 52 };
const PRATOS: [nome: string, leva: Record<string, number>][] = [
  ['Da Casa', { burger: 1, molho: 0.025 }], ['Duplo da Praça', { burger: 2, cebola: 0.04, molho: 0.025 }], ['Bacon e cheddar', { burger: 1, molho: 0.025 }], ['Batata frita', { batata: 0.3 }],
  ['Combo da Praça', { batata: 0.15 }], ['Batata com cheddar', { batata: 0.3 }], ['Pote de molho', { molho: 0.06 }], ['Costela na brasa', { costela: 0.16, cebola: 0.03 }],
  ['Frango crocante', { frango: 0.14 }], ['Salada com frango', { frango: 0.12 }], ['Brownie com sorvete', { brownie: 1 }], ['Combo Doce', { brownie: 1 }],
];
/** O que a regra fixa do calendário não tem, e a loja cadastrou. */
const DA_LOJA: [dia: string, nome: string, tipo: string][] = [
  ['2027-02-06', 'Carnaval', 'outro'], ['2027-02-07', 'Carnaval', 'outro'], ['2027-03-28', 'Páscoa', 'outro'], ['2027-04-23', 'São Jorge', 'feriado_municipal'], ['2027-05-28', 'Emenda do feriado', 'outro'],
  ['2027-06-10', 'Show na praça', 'show'],
];
/** O Dia dos Namorados do ano passado, uma sexta: quanto cada loja vendeu, contra 100 nas sextas de antes. */
export const NAMORADOS = { dia: '2026-06-12', c: 131, n: 112 };
const CONGELADOS: [nome: string, unidade: string, pacote: number, cada: number, tem: { c: number; n: number }][] = [
  ['Carne moída', 'kg', 2, 0.15, { c: 3, n: 2 }], ['Pão de brioche', 'un', 12, 1, { c: 24, n: 12 }],
];

export type Desenho = {
  casa: Casa;
  t: string;
  lojas: { c: string; n: string };
  /** O item e a ficha de cada chave do desenho ("burger"). */
  de: Record<string, ItemDoTeste>;
  congelado: Record<string, string>;
  presidente: AuthUser;
  gerente: AuthUser;
};
/** `burger-c`, a partir do que a lista devolve. */
export function noDesenho(d: Desenho, l: { loja: string; item: string }): string {
  const chave = Object.keys(d.de).find((k) => d.de[k].item === l.item);
  return `${chave}-${l.loja === d.lojas.c ? 'c' : 'n'}`;
}

/** As duas lojas do desenho: 158 dias de venda, os 13 itens, as ordens que mediram o tempo, o que já tem e as duas ordens de hoje. */
export async function semearODesenho(b: Pick<Bancada, 'q' | 'pool' | 'novaEmpresa'>, cidade: number): Promise<Desenho> {
  const { q } = b;
  const casa = await b.novaEmpresa(['Loja Centro', 'Loja Norte']);
  const { t } = casa;
  const lojas = { c: casa.lojas[0], n: casa.lojas[1] };
  const da = (l: Record<string, unknown>) => ({ tenant_id: t, ...l });
  const itens = itensDoDesenho();

  const congelado: Record<string, string> = {};
  for (const [nome, unidade] of CONGELADOS) congelado[nome] = await inserir(q, 'item_estoque', da({ nome, unidade_medida: unidade }));
  const de: Record<string, ItemDoTeste> = {};
  for (const { id, item } of itens) {
    const chave = id.split('-')[0];
    de[chave] ??= await casa.preparado(NOMES[chave], {
      unidade: item.un, rende: item.passo, custo: CUSTOS[chave], leva: chave === 'burger' ? Object.fromEntries(CONGELADOS.map(([nome, , , cada]) => [congelado[nome], cada])) : {},
    });
  }
  for (const [nome, leva] of PRATOS) {
    const ficha = await casa.ficha(nome, Object.entries(leva).map(([k, quantidade]) => ({ nome: NOMES[k], item: de[k].item, quantidade })));
    await casa.prato({ nome, ficha, venda: 30 });
  }

  for (const lj of ['c', 'n'] as const) {
    const loja = lojas[lj];
    await q(`insert into fiscal_config (tenant_id, unidade_id, uf, codigo_uf, codigo_municipio, municipio) values ($1, $2, 'RJ', 33, $3, 'Cidade de Teste')`, [t, loja, cidade]);
    const antes = Array.from({ length: 8 }, (_, k) => somarDias(NAMORADOS.dia, -7 * (k + 1))).filter((d) => d !== '2026-05-01').map((d) => [d, 100, null] as const);
    await venderNosDias(b.pool, t, loja, [...antes, [NAMORADOS.dia, NAMORADOS[lj], null], ...[...lojaDoDesenho(lj).pedidos].map(([d, n]) => [d, n, true] as const)]);
  }
  await inserirVarias(q, 'clima_municipio_dia', [...lojaDoDesenho('c').chuva].map((dia) => ({ municipio: cidade, dia, chuva_na_vespera: true })));
  await inserirVarias(q, 'evento_loja', DA_LOJA.map(([dia, nome, tipo]) => da({ id: randomUUID(), unidade_id: null, nome, tipo, dia, repete: 'nao' })));

  for (const { id, loja: lj, item, serie, contexto, tem } of itens) {
    const [loja, { item: itemId, ficha }] = [lojas[lj], de[id.split('-')[0]]];
    await casa.saiu(loja, itemId, Object.fromEntries([...serie.dias].map(([dia, d]) => [dia, d.saiu])));
    await casa.conta(loja, itemId, tem);
    // Três quantidades, cada uma com os minutos do desenho: a reta passa por elas.
    for (const [k, vezes] of [4, 8, 12].entries()) await casa.feita(loja, ficha, item.passo * vezes, item.base + item.cada * item.passo * vezes, { unidade: item.un, dia: somarDias(HOJE, -10 - k) });
    await inserirVarias(q, 'preparo_item', [da({ unidade_id: loja, item_id: itemId, pronto_ate: item.pronto })]);
    await inserirVarias(q, 'preparo_dia', [...serie.dias].filter(([, d]) => d.acabouAs).map(([dia, d]) => da({ id: randomUUID(), unidade_id: loja, item_id: itemId, dia, tipo: 'acabou', motivo: 'Acabou', hora: d.acabouAs, sabido_em: dia })));
    // O que ficou gravado em cada manhã: é a conta do dia, e os itens em teste só têm os últimos dias.
    const refeitos = refazer(serie, contexto, HOJE).slice(EM_TESTE.includes(id) ? -8 : 0);
    await inserirVarias(q, 'preparo_previsao', refeitos.map((d) => da({
      unidade_id: loja, item_id: itemId, dia: d.dia, versao: VERSAO_DA_CONTA, unidade: item.un, dias: 8, media: d.previsto.toFixed(4), previsto: d.previsto.toFixed(4), folga: item.folga,
    })));
    if (ABERTAS.includes(id))
      await inserir(q, 'ordem_producao', da({
        unidade_id: loja, ficha_id: ficha, item_saida_id: itemId, quantidade_planejada: id === 'batata-c' ? 24 : 10, unidade: item.un, data_producao: HOJE, status: 'liberada',
        hora_inicio: id === 'batata-c' ? '16:45' : '16:10', hora_fim: item.pronto, created_at: as(HOJE, id === 'batata-c' ? '13:32' : '13:34').toISOString(), origem: 'preparo',
      }));
  }
  for (const [nome, , pacote, , tem] of CONGELADOS)
    for (const lj of ['c', 'n'] as const)
      await inserirVarias(q, 'preparo_item', [da({ unidade_id: lojas[lj], item_id: congelado[nome], pacote, tem_quanto: tem[lj], tem_saiu: 0, tem_dia: HOJE, tem_em: as(HOJE, '13:00').toISOString(), tem_por_nome: 'Quem olhou' })]);
  // Sem isto o banco ainda acha as tabelas vazias, e cada leitura custa vinte vezes mais.
  await q('analyze comanda, movimento_estoque, item_estoque');
  return { casa, t, lojas, de, congelado, presidente: await casa.pessoa('Dono', 'presidente'), gerente: await casa.pessoa('Gerente da Norte', 'gerente', { unidade: lojas.n }) };
}
