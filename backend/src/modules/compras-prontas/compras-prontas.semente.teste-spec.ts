// SÓ PARA SPECS — a loja do protótipo dentro do Postgres, com os números de `compras-prontas.teste-spec.ts`: as vendas dia a dia, as
// notas, os dias de entrega, os jogos e o preço público. Tudo inventado; a cidade também, para os jogos daqui não aparecerem em outra spec.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo, TRAVA_DA_EMPRESA } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { somarDias } from '../perfil-cliente/calendario-regra';
import {
  AGORA, DESDE, FORNECEDORES, HOJE, INSUMOS, insumo, JOGO, JOGOS_PASSADOS, MERCADO, NOTAS, PRATOS, type ChaveFornecedor,
} from './compras-prontas.teste-spec';
import { segundaDaSemana, type Fonte } from './conab';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Consulta = (texto: string, valores?: unknown[]) => Promise<any[]>;
type Linha = Record<string, unknown>;

/** Todas as linhas num comando só: a tabela dá o tipo de cada coluna, e as que faltam ficam com o padrão dela. */
export async function inserirVarias(q: Consulta, tabela: string, linhas: readonly Linha[]): Promise<void> {
  if (!linhas.length) return;
  const colunas = Object.keys(linhas[0]).join(', ');
  await q(`insert into ${tabela} (${colunas}) select ${colunas} from jsonb_populate_recordset(null::${tabela}, $1::jsonb)`, [JSON.stringify(linhas)]);
}
export async function inserir(q: Consulta, tabela: string, linha: Linha): Promise<string> {
  const id = (linha.id as string) ?? randomUUID();
  await inserirVarias(q, tabela, [{ ...linha, id }]);
  return id;
}

// ─── O que toda spec daqui confere ───────────────────────────────────────────

export const depois = (minutos: number, de = AGORA) => new Date(de.getTime() + minutos * 60_000);
/** A recusa pelo `code`, e o que ela traz junto quando o teste diz. */
export const recusa = (p: Promise<unknown>, code: string, details?: unknown) =>
  expect(p).rejects.toMatchObject({ response: { code, ...(details === undefined ? {} : { details }) } });
/** O e-mail de quem entra no Regem é único no banco inteiro, e as specs correm juntas no mesmo banco: ele leva a empresa dentro (ERR-2066). */
export const emailDe = (u: Pick<AuthUser, 'tenantId' | 'nome'>) => `${u.nome!.toLowerCase()}.${u.tenantId.slice(0, 8)}@loja.test`;
/** No que deu cada um dos que correram juntos: "fez", ou o código da recusa. */
export const deram = (r: PromiseSettledResult<unknown>[]) =>
  r.map((x) => (x.status === 'fulfilled' ? 'fez' : ((x.reason as any)?.response?.code ?? String(x.reason))));

// ─── O banco de uma spec da frente ───────────────────────────────────────────

const CHAVES_DO_AMBIENTE = ['EDGE_MODE', 'COMPRAS_PRONTAS', 'NOTAS_SEFAZ', 'SEGREDOS_CHAVE', 'RESEND_API_KEY', 'MAIL_FROM', 'APP_URL'];
/** O que só o envio usa, cada migration com a última coluna que ela cria: a que já entrou não é reaplicada (ERR-539). */
const DO_ENVIO: readonly [arquivo: string, tabela: string, coluna: string][] = [
  ['598_mister_pin_de_aprovacao.sql', 'mister_aprovacao', 'frase'],
  ['215_whatsapp_mensagem.sql', 'whatsapp_mensagem', 'wamid'],
  ['226_campanha_marketing.sql', 'marketing_optout', 'telefone'],
  ['300_marketing_consentimento.sql', 'marketing_consentimento', 'telefone_chave'],
  ['227_whatsapp_template.sql', 'whatsapp_template', 'corpo'],
  ['229_whatsapp_template_botoes_carrossel.sql', 'whatsapp_template', 'cards'],
  ['236_whatsapp_template_evento.sql', 'whatsapp_template', 'evento'],
  ['239_whatsapp_template_cabecalho_midia.sql', 'whatsapp_template', 'cabecalho_midia_ref'],
  ['240_whatsapp_template_lto_cabecalho_var.sql', 'whatsapp_template', 'cabecalho_exemplo'],
  ['342_robo_pausa_e_config.sql', 'robo_config', 'pausa_minutos'],
];
/** O que as specs daqui deixam em cada empresa, na ordem em que sai. */
const TABELAS = [
  'compra_diferenca', 'compra_licenca', 'destilado_entrada', 'compra_envio', 'compra_rascunho', 'compra_cotacao', 'compra_rascunho_loja', 'compra_fornecedor', 'compra_insumo', 'compra_ajuste', 'compra_pin', 'compra_item', 'compra_lista',
  'mister_aprovacao', 'whatsapp_mensagem', 'whatsapp_template', 'robo_pausa', 'marketing_optout', 'marketing_consentimento', 'pedido_externo',
  // A conta a pagar que o pedido recebido cria.
  'titulo_financeiro',
  'movimento_estoque', 'recebimento_item',
  'recebimento', 'produto', 'ficha_ingrediente', 'ficha_tecnica', 'item_fornecedor', 'item_conversao', 'item_estoque_unidade', 'item_estoque', 'fornecedor', 'comanda',
  'fiscal_config', 'cardapio_config', 'evento_loja', 'colaborador', 'funcao', 'unidade',
];

/** O que a migration 635 só faz onde as compras prontas existem: as diferenças, a licença, os ajustes e a lei do plástico. */
export function aParteDaNuvem(): string {
  const texto = readFileSync(join(__dirname, '../../../../database/migrations/635_entrega_do_fornecedor.sql'), 'utf8').replace(/\r\n/g, '\n');
  const inicio = texto.indexOf(`do $$ begin\n  if to_regclass(current_schema() || '.compra_rascunho') is null then return; end if;`);
  const fim = texto.indexOf('-- ===== Conferência');
  if (inicio < 0 || fim < inicio) throw new Error('não achei a parte da nuvem na 635');
  return texto.slice(inicio, fim);
}

export type Bancada = {
  pool: Pool;
  db: any;
  q: Consulta;
  /** Quem usa o Regem numa empresa. `verValores`: a permissão "Ver valores em R$" de quem não é presidente. */
  pessoa(tenantId: string, nome: string, categoria: string, unidade: string | null, verValores?: boolean): Promise<AuthUser>;
  /** O PIN de aprovação e a frase secreta de alguém. */
  comPin(u: AuthUser, pin: string, frase: string): Promise<void>;
  /** O e-mail de cada um, o de `emailDe`: é para lá que vai a resposta do fornecedor. */
  comEmail(...quem: AuthUser[]): Promise<void>;
  /** Segura a vez da loja noutra conexão até `quantas` ficarem na fila atrás dela, e só então solta (V72). */
  comAVezPresa(lojaId: string, quantas: number, disparar: () => Promise<unknown>[], comTodasNaFila?: () => Promise<unknown>): Promise<PromiseSettledResult<unknown>[]>;
  /** Apaga o que as empresas do teste deixaram e devolve o ambiente como estava. */
  fechar(empresas: readonly string[]): Promise<void>;
};

/**
 * A migration daqui roda ao lado de quem grava: ela já segura as tabelas das compras quando pede a do estoque, e o recebimento faz o contrário. No
 * cruzamento o Postgres espera 1 segundo e derruba um dos dois, às vezes o vizinho. Com a espera menor que isso, quem desiste é a migration, e ela
 * tenta de novo.
 */
const ESPERA_CURTA = "set local lock_timeout = '300ms';";

/**
 * O Postgres com as migrations da frente, na nuvem e com a chave ligada. `envio`: também o PIN de aprovação e o WhatsApp da loja. `denovo`: passa a 623
 * por cima dela mesma, para provar que ela pode rodar duas vezes. Basta uma spec fazer isso.
 */
export async function abrirABancada(nome: string, { envio = false, denovo = false } = {}): Promise<Bancada> {
  const antes = CHAVES_DO_AMBIENTE.map((k) => [k, process.env[k]] as const);
  for (const k of CHAVES_DO_AMBIENTE) delete process.env[k];
  process.env.COMPRAS_PRONTAS = '1';
  process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
  const pool = new Pool({ connectionString: process.env.TEST_PG_URL, application_name: nome, max: 12 });
  const q: Consulta = async (texto, valores = []) => (await pool.query(texto, valores)).rows;
  const aplicar = (arq: string, forcar = false) =>
    repetirNaCorridaDeCatalogo(async () => {
      // A 226 e a 227 também mexem na campanha, que nada daqui usa e que o banco do teste pode não ter.
      const texto = readFileSync(join(__dirname, '../../../../database/migrations', arq), 'utf8')
        .replace(/^alter table campanha\b[^;]*;/gm, '')
        .replace(/^set local lock_timeout = '\d+s';/m, ESPERA_CURTA);
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (forcar || !(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(texto));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    }, 15, 100);
  /**
   * A 635 roda nas duas pontas, e o banco do teste já nasce com a parte da loja. Falta o bloco da nuvem, que pede a trava de tabelas que o banco
   * inteiro usa (o insumo, pela chave estrangeira): só o primeiro o aplica, e quem vem depois confere com a `empresa` travada e pula (ERR-539).
   */
  const aplicarAParteDaNuvem = () =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(TRAVA_DA_EMPRESA);
        const { rows } = await c.query(`select to_regclass(current_schema() || '.compra_licenca') is not null as existe`);
        if (!rows[0].existe) await c.query(aParteDaNuvem());
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    });
  const fechar = async (empresas: readonly string[]) => {
    for (const [k, v] of antes)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    // A trilha da auditoria não se apaga: a empresa de teste fica, sem nada dentro.
    for (const tabela of TABELAS) await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
    await q('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await pool.end();
  };
  try {
    for (const arq of ['461_calendario_da_loja.sql', '470_pulso_eventos_e_clima.sql', '623_pedido_pronto_e_precos.sql']) await aplicar(arq);
    if (denovo) await aplicar('623_pedido_pronto_e_precos.sql', true);
    await aplicarAParteDaNuvem();
    for (const [arq, tabela, coluna] of envio ? DO_ENVIO : []) {
      const ja = await q('select 1 from pg_attribute where attrelid = to_regclass($1) and attname = $2 and not attisdropped', [tabela, coluna]);
      if (!ja.length) await aplicar(arq, true);
    }
  } catch (e) {
    await fechar([]);
    throw e;
  }
  return {
    pool, db: drizzle(pool, { schema }), q, fechar,
    pessoa: async (tenantId, quem, categoria, unidade, verValores = false) => {
      const funcao = await inserir(q, 'funcao', { tenant_id: tenantId, nome: `${categoria} · ${quem}`, categoria });
      const colaboradorId = await inserir(q, 'colaborador', { tenant_id: tenantId, nome: quem, unidade_id: unidade, vinculo: 'clt', status: 'ativo', funcao_id: funcao });
      return { tenantId, colaboradorId, categoria, nome: quem, permissoes: verValores ? { ver_financeiro: true } : {} } as unknown as AuthUser;
    },
    comPin: async (u, pin, frase) => {
      await q('insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, $4)', [
        u.tenantId, u.colaboradorId, await bcrypt.hash(pin, 4), cifrar(frase),
      ]);
    },
    comEmail: async (...quem) => {
      for (const u of quem) await q('update colaborador set email = $2 where id = $1', [u.colaboradorId, emailDe(u)]);
    },
    comAVezPresa: async (lojaId, quantas, disparar, comTodasNaFila) => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pedido-pronto:${lojaId}`]);
        const { pid } = (await c.query('select pg_backend_pid() as pid')).rows[0];
        const feitas = Promise.allSettled(disparar());
        for (let vez = 0; ; vez++) {
          const [{ n }] = await q('select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))', [pid]);
          if (n >= quantas) break;
          if (vez > 400) throw new Error(`só ${n} na fila`);
          await new Promise((r) => setTimeout(r, 25));
        }
        await comTodasNaFila?.();
        await c.query('commit');
        return await feitas;
      } finally {
        await c.query('rollback').catch(() => undefined);
        c.release();
      }
    },
  };
}

// ─── A loja do protótipo ─────────────────────────────────────────────────────

/** A base de eventos é de todas as empresas: a spec que semeia os jogos usa a cidade dela, e não vê os da outra que roda ao lado. */
export const CIDADE = 3399990;
const chaveDosJogos = (cidade: number) => `teste-compras:${cidade}:`;
export const aoMeioDia = (dia: string) => `${dia}T12:00:00-03:00`;
export const diasEntreOsDois = (de: string, ate: string): string[] => {
  const dias: string[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) dias.push(d);
  return dias;
};

/** Um movimento de estoque, com o que o serviço de verdade grava em cada caso. */
export type Movimento = {
  item: string;
  tipo: 'entrada' | 'saida' | 'ajuste';
  quantidade: number;
  dia: string;
  motivo?: string;
  custo?: number;
  ref?: [tipo: string, id: string];
  corrige?: string;
  loja?: string | null;
};
export const linhaDoMovimento = (tenantId: string, lojaId: string | null, m: Movimento): Linha & { id: string } => ({
  id: randomUUID(), tenant_id: tenantId, unidade_id: m.loja === undefined ? lojaId : m.loja, item_id: m.item, tipo: m.tipo, quantidade: m.quantidade,
  data: m.dia, motivo: m.motivo ?? null, custo_unitario: m.custo ?? null, ref_tipo: m.ref?.[0] ?? null, ref_id: m.ref?.[1] ?? null, corrige_id: m.corrige ?? null,
});

/** A nota recebida como o Recebimento a grava: o documento, a linha dele e a entrada no estoque. Devolve a entrada de cada linha. */
export async function receberNota(
  q: Consulta, tenantId: string, lojaId: string | null, n: { fornecedor: string | null; dia: string; itens: { item: string; quantidade: number; custo: number }[] },
): Promise<string[]> {
  const nota = await inserir(q, 'recebimento', { tenant_id: tenantId, unidade_id: lojaId, fornecedor_id: n.fornecedor, data: n.dia, status: 'conferido' });
  const itens = n.itens.map((i) => ({ ...i, id: randomUUID() }));
  await inserirVarias(q, 'recebimento_item', itens.map((i) => ({
    id: i.id, tenant_id: tenantId, recebimento_id: nota, item_id: i.item, qtd_esperada: i.quantidade, qtd_recebida: i.quantidade, custo_unitario: i.custo,
  })));
  const movimentos = itens.map((i) =>
    linhaDoMovimento(tenantId, lojaId, { item: i.item, tipo: 'entrada', quantidade: i.quantidade, custo: i.custo, dia: n.dia, motivo: 'recebimento', ref: ['recebimento_item', i.id] }));
  await inserirVarias(q, 'movimento_estoque', movimentos);
  return movimentos.map((m) => m.id);
}

export type LojaDoPrototipo = {
  centro: string;
  norte: string;
  fornecedor: Record<ChaveFornecedor, string>;
  /** O id de cada insumo, pela chave. */
  item: Record<string, string>;
  /** A comanda de cada dia vendido. */
  comanda: Map<string, string>;
};

/** A loja do Centro, com tudo; a do Norte existe e não tem nada. */
export async function semearALojaDoPrototipo(q: Consulta, tenantId: string, cidade = CIDADE): Promise<LojaDoPrototipo> {
  const daqui = { tenant_id: tenantId };
  const centro = await inserir(q, 'unidade', { ...daqui, nome: 'Centro' });
  const norte = await inserir(q, 'unidade', { ...daqui, nome: 'Norte' });
  await q(`insert into fiscal_config (tenant_id, unidade_id, uf, codigo_uf, codigo_municipio, municipio) values ($1, $2, 'RJ', 33, $3, 'Cidade de Teste')`, [tenantId, centro, cidade]);

  const chaves = Object.keys(FORNECEDORES) as ChaveFornecedor[];
  const fornecedor = Object.fromEntries(chaves.map((c) => [c, randomUUID()])) as Record<ChaveFornecedor, string>;
  await inserirVarias(q, 'fornecedor', chaves.map((c) => ({
    ...daqui, id: fornecedor[c], nome: FORNECEDORES[c].nome, contato: FORNECEDORES[c].contato, telefone: '(21) 90000-0000', email: `${c}@exemplo.test`,
  })));
  await inserirVarias(q, 'compra_fornecedor', chaves.flatMap((c) => {
    const e = FORNECEDORES[c].entrega;
    return e ? [{ ...daqui, fornecedor_id: fornecedor[c], dias: e.dias, entrega_as: e.entregaAs, pede_ate: e.pedeAte }] : [];
  }));

  const item = Object.fromEntries(INSUMOS.map((i) => [i.chave, randomUUID()]));
  await inserirVarias(q, 'item_estoque', INSUMOS.map((i) => ({
    ...daqui, id: item[i.chave], unidade_id: centro, nome: i.nome, unidade_medida: i.un, estoque_minimo: i.min, fornecedor_id: fornecedor[i.de],
  })));
  await inserirVarias(q, 'item_conversao', INSUMOS.map((i) => ({ ...daqui, id: randomUUID(), item_id: item[i.chave], unidade_de: i.emb, fator: i.por, unidade_para: i.un })));
  // Dois insumos têm um segundo fornecedor no cadastro: não são "um fornecedor só".
  await inserirVarias(q, 'item_fornecedor', ['blend', 'frango'].map((c) => ({ ...daqui, id: randomUUID(), item_id: item[c], fornecedor_id: fornecedor.queijos })));

  const dias = diasEntreOsDois(DESDE, somarDias(HOJE, -1));
  const comanda = new Map(dias.map((d) => [d, randomUUID()]));
  await inserirVarias(q, 'comanda', dias.map((d) => ({
    ...daqui, id: comanda.get(d), unidade_id: centro, status: 'fechada', forma: 'dinheiro', total: 100, aberta_em: aoMeioDia(d), fechada_em: aoMeioDia(d),
  })));
  await inserirVarias(q, 'movimento_estoque', dias.flatMap((d) =>
    INSUMOS.map((i) =>
      linhaDoMovimento(tenantId, centro, {
        item: item[i.chave], tipo: 'saida', quantidade: i.usa + (JOGOS_PASSADOS.includes(d) ? (i.jogo ?? 0) : 0), dia: d, motivo: 'venda', ref: ['venda', comanda.get(d) as string],
      }),
    ),
  ));

  // Uma nota por fornecedor e dia, com tudo o que veio nela.
  const notas = new Map<string, { fornecedor: string; dia: string; itens: { item: string; quantidade: number; custo: number }[] }>();
  for (const { chave, por, veio, notas: precos } of NOTAS)
    for (const [dia, centavos] of precos) {
      const de = insumo(chave).de;
      const nota = notas.get(`${de}|${dia}`) ?? { fornecedor: fornecedor[de], dia, itens: [] };
      nota.itens.push({ item: item[chave], quantidade: veio, custo: centavos / 100 / por });
      notas.set(`${de}|${dia}`, nota);
    }
  for (const n of notas.values()) await receberNota(q, tenantId, centro, n);

  await acertarOSaldo(q, tenantId, centro, Object.fromEntries(INSUMOS.map((i) => [item[i.chave], i.tem])));
  await q('insert into compra_ajuste (tenant_id, ultimo_numero) values ($1, 3)', [tenantId]);
  // A spec de antes apagou o que semeou, e o banco ainda acha estas tabelas vazias: sem isto, cada leitura custa vinte vezes mais.
  await q('analyze movimento_estoque, item_estoque, item_conversao, recebimento, recebimento_item, comanda, fornecedor');
  return { centro, norte, fornecedor, item, comanda };
}

/** Uma contagem deixa cada insumo com o saldo dito. */
export async function acertarOSaldo(q: Consulta, tenantId: string, lojaId: string, saldos: Record<string, number>): Promise<void> {
  await q(
    `insert into movimento_estoque (tenant_id, unidade_id, item_id, tipo, quantidade, motivo, data)
     select $1::uuid, $2::uuid, t.item, 'ajuste',
            t.tem - coalesce((select sum(case m.tipo when 'saida' then -m.quantidade else m.quantidade end) from movimento_estoque m
                               where m.tenant_id = $1::uuid and m.unidade_id = $2::uuid and m.item_id = t.item), 0), 'contagem', $4::date
       from jsonb_to_recordset($3::jsonb) as t(item uuid, tem numeric)`,
    [tenantId, lojaId, JSON.stringify(Object.entries(saldos).map(([item, tem]) => ({ item, tem }))), somarDias(HOJE, -1)],
  );
}

/** Os outros quatro pedidos da tela do protótipo: um atrasado, um a caminho, um que veio com falta e um que veio certo. */
export async function semearOsOutrosPedidos(q: Consulta, tenantId: string, p: LojaDoPrototipo): Promise<void> {
  const daqui = { tenant_id: tenantId, unidade_id: p.centro };
  const novo = (nome: string) => inserir(q, 'item_estoque', { ...daqui, nome, unidade_medida: 'unidade' });
  const [caixa, saco] = [await novo('Caixa de hambúrguer'), await novo('Saco de papel')];
  type Leva = [item: string, pediu: number, custo: number, veio?: number];
  const pedidos: { nome: string; de: ChaveFornecedor; enviado: string; por: string; dia: string; chegou?: string; leva: Leva[] }[] = [
    { nome: 'Embalagens de janeiro', de: 'claro', enviado: '2027-01-07T16:20', por: 'email', dia: '2027-01-11', leva: [[caixa, 200, 1.32], [saco, 150, 1.48]] },
    { nome: 'Carne para sexta', de: 'serra', enviado: '2027-01-11T10:05', por: 'whatsapp', dia: '2027-01-15', leva: [[p.item.blend, 40, 33.7], [p.item.frango, 30, 21.5]] },
    {
      nome: 'Verdura de segunda', de: 'horti', enviado: '2027-01-08T15:10', por: 'whatsapp', dia: '2027-01-11', chegou: '2027-01-11T09:35',
      leva: [[p.item.tomate, 60, 8, 48], [p.item.alface, 36, 2.5, 36], [p.item.cebola, 20, 4.2, 20]],
    },
    {
      nome: 'Queijo da semana', de: 'mesa', enviado: '2027-01-06T11:02', por: 'email', dia: '2027-01-07', chegou: '2027-01-07T10:00',
      leva: [[p.item.mucarela, 32, 39.9, 32], [p.item.cheddar, 20, 37, 20]],
    },
  ];
  for (const x of pedidos) {
    const lista = await inserir(q, 'compra_lista', {
      ...daqui, nome: x.nome, fornecedor_id: p.fornecedor[x.de], data_recebimento: x.dia, status: x.chegou ? 'recebida' : 'aberta',
      recebida_em: x.chegou ? `${x.chegou}:00-03:00` : null, enviado_em: `${x.enviado}:00-03:00`, enviado_canal: x.por, created_at: `${x.enviado}:00-03:00`,
    });
    await inserirVarias(q, 'compra_item', x.leva.map(([item, pediu, custo, veio]) => ({
      id: randomUUID(), tenant_id: tenantId, lista_id: lista, item_id: item, quantidade: pediu, custo_unitario: custo, qtd_recebida: veio ?? null, divergencia: (veio ?? pediu) < pediu ? 'parcial' : 'ok',
    })));
  }
}

/** O jogo de domingo e os dois que já passaram, na base de eventos (que é de todas as empresas). */
export async function semearOsJogos(q: Consulta, cidade = CIDADE): Promise<void> {
  await apagarOsJogos(q, cidade);
  await inserirVarias(q, 'pulso_evento', [JOGO, ...JOGOS_PASSADOS].map((dia) => ({
    id: randomUUID(), chave: `${chaveDosJogos(cidade)}${dia}`, tipo: 'jogo', nome: 'Azulão x Estrela', dia_inteiro: false, inicio: `${dia}T19:00:00.000Z`,
    fuso: 'America/Sao_Paulo', abrangencia: [{ nivel: 'municipio', valor: String(cidade) }], situacao: 'confirmado', versao: 1,
  })));
}
export const apagarOsJogos = (q: Consulta, cidade = CIDADE) => q(`delete from pulso_evento where chave like $1`, [`${chaveDosJogos(cidade)}%`]);

const CABECALHO: Record<Fonte, string> = {
  semanal: 'produto;classificao_produto;id_produto;uf;regiao;ano;mes;data_inicial_final_semana;semana;dsc_nivel_comercializacao;valor_produto_kg',
  ceasa: 'municipio_ceasa;cod_ibge_municipio;uf_ceasa;dsc_ceasa;dsc_produto;sig_unidade_medida;data_preco;preco_diario',
};
/**
 * Os dois arquivos públicos da Conab, INVENTADOS no formato deles: as publicações do protótipo em cada estado, com o preço de lá
 * multiplicado (`{ RJ: 1, SP: 2 }`: em São Paulo, tudo custa o dobro).
 */
export function arquivosDaConab(estados: Record<string, number> = { RJ: 1, SP: 2 }): Record<Fonte, string> {
  const linha = (m: (typeof MERCADO)[number], uf: string, vezes: number) =>
    [m.antes, m.agora].map(([dia, centavos]) => {
      const preco = ((centavos * vezes) / 100).toFixed(2).replace('.', ',');
      const br = (d: string, sinal: string) => d.split('-').reverse().join(sinal);
      return m.fonte === 'semanal'
        ? `${m.produto};;4711;${uf};REGIAO;2027;1;${br(segundaDaSemana(dia), '-')} - ${br(dia, '-')};2;ATACADO;${preco}`
        : `CIDADE DE TESTE;${CIDADE};${uf};CEASA INVENTADA;${m.produto};${insumo(m.chave).un === 'kg' ? 'KG' : 'UN'};${br(dia, '/')};${preco}`;
    });
  const arquivo = (fonte: Fonte) =>
    [CABECALHO[fonte], ...MERCADO.filter((m) => m.fonte === fonte).flatMap((m) => Object.entries(estados).flatMap(([uf, vezes]) => linha(m, uf, vezes)))].join('\r\n');
  return { semanal: arquivo('semanal'), ceasa: arquivo('ceasa') };
}

/** Os pratos que levam muçarela, com o resto do custo num ingrediente à parte. Devolve o produto de cada um. */
export async function semearOsPratos(q: Consulta, tenantId: string, lojaId: string, mucarela: string): Promise<Record<string, string>> {
  const produtos: Record<string, string> = {};
  for (const p of PRATOS) {
    const resto = await inserir(q, 'item_estoque', { tenant_id: tenantId, unidade_id: lojaId, nome: `Resto do ${p.nome}`, unidade_medida: 'unidade', custo_medio: p.resto / 100 });
    const ficha = await inserir(q, 'ficha_tecnica', { tenant_id: tenantId, nome: p.nome, rendimento: 1 });
    await inserirVarias(q, 'ficha_ingrediente', [
      { id: randomUUID(), tenant_id: tenantId, ficha_id: ficha, item_id: mucarela, insumo_nome: 'Muçarela', quantidade: p.mucarela / 1000, unidade: 'kg' },
      { id: randomUUID(), tenant_id: tenantId, ficha_id: ficha, item_id: resto, insumo_nome: 'Resto', quantidade: 1, unidade: 'unidade' },
    ]);
    produtos[p.nome] = await inserir(q, 'produto', { tenant_id: tenantId, unidade_id: lojaId, nome: p.nome, ficha_id: ficha, preco_venda: p.venda / 100 });
  }
  return produtos;
}
