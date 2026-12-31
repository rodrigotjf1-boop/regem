// SÓ PARA AS SPECS de "Arrumar nos aplicativos" com Postgres (o jest só roda `.spec.ts`). Tudo acontece num esquema de cada spec: as tabelas da
// loja entram copiadas, vazias, e a fila do iFood, a da 99, a conferência, a 646 e a 661 entram inteiras por cima, com os gatilhos do cadastro, como na
// nuvem. Nada se cria nem se apaga nas tabelas que as outras specs dividem. O iFood e a 99 são falsos, e tudo aqui é inventado.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import { apagarEsquemaDeTeste, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { diaDaSemanaDe, somarDias } from '../../common/horario-da-data';
import { hojeISO } from '../../common/data';
import { TelemetriaExceptionFilter } from '../../common/telemetria-exception.filter';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { inserir, type Consulta } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { PausaDoCanalService } from '../delivery/pausa-do-canal.service';
import { Food99Service } from '../integracoes/food99/food99.service';
import { ProdutoService } from '../produto/produto.service';
import { PublicarIntegracoesService } from '../publicar-integracoes/publicar-integracoes.service';
import type { Aplicativo, Assunto } from './achado';
import { AchadosDaPessoaService } from './achados-da-pessoa.service';
import { AchadosService } from './achados.service';
import { AplicativosAjustesService } from './ajustes.service';
import { ArrumarService } from './arrumar.service';
import { EscolhasService } from './escolhas.service';
import { LeituraDosAplicativosService } from './leitura-dos-aplicativos.service';
import { MudancasComPinService } from './mudancas-com-pin.service';
import { PausaDaLojaService } from './pausa-da-loja.service';
import type { AppDeEntrega } from './perceber';
import { AplicativosPinService } from './pin.service';
import { PresidenteRecebeService } from './presidente-recebe.service';
import { QuadroService } from './quadro.service';
import { RespostaDasAcoesService } from './resposta-das-acoes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const URL_PG = process.env.TEST_PG_URL;
export const PIN = '730951';
export const PIN_ERRADO = '111111';

const CHAVES_DO_AMBIENTE = ['EDGE_MODE', 'LOJAS_NOS_APLICATIVOS', 'SEGREDOS_CHAVE', 'DIAS_ESPECIAIS_PAUSA_AUTOMATICA'];
const migration = (arquivo: string): string => readFileSync(join(__dirname, '../../../../database/migrations', arquivo), 'utf8').replace(/\r\n/g, '\n');
const semEsperar = (arquivo: string): string => migration(arquivo).replace(/^set local lock_timeout = '\d+s';/m, "set local lock_timeout = '300ms';");
export const A_646 = semEsperar('646_lojas_nos_aplicativos.sql');
export const A_661 = semEsperar('661_cancelamentos_para_contestar.sql');
/** As tabelas da loja que a frente lê ou grava, copiadas vazias. */
const DA_LOJA = [
  'empresa', 'unidade', 'perfil_acesso', 'funcao', 'colaborador', 'entitlement', 'integracao', 'categoria_produto', 'produto', 'produto_variacao', 'produto_combo_item', 'produto_pausa_estoque',
  'opcao', 'complemento_opcao', 'cardapio_config', 'horario_especial', 'pausa_canal', 'comanda', 'comanda_item', 'comanda_pagamento', 'pedido_externo', 'atendimento_chamado', 'audit_log', 'audit_cadeia_cabeca',
];
/** De outras migrations só da nuvem, uma tabela cada, com os índices dela. */
function soATabela(arquivo: string, tabela: string): string {
  const texto = migration(arquivo);
  const inicio = texto.indexOf(`create table if not exists ${tabela} (`);
  const fim = `alter table ${tabela} enable row level security;`;
  const ate = texto.indexOf(fim, inicio);
  if (inicio < 0 || ate < 0) throw new Error(`não achei a tabela ${tabela} na ${arquivo}`);
  return texto.slice(inicio, ate + fim.length);
}
const DA_NUVEM = [
  `${soATabela('295_integracao_token_loja.sql', 'integracao_token_loja')}
   alter table integracao_token_loja alter column unidade_id drop not null, drop constraint if exists ck_integracao_token_loja_escopos;`,
  `${soATabela('316_integracao_retrato_aviso.sql', 'integracao_retrato_mudanca')}
   alter table integracao_retrato_mudanca drop constraint if exists ck_integracao_retrato_mudanca_recurso;`,
  soATabela('598_mister_pin_de_aprovacao.sql', 'mister_aprovacao'),
  // A linha da vizinha está no meio: sem ela, a `equipamento`, que as outras specs dividem, fica em paz.
  soATabela('366_ponte_do_chat.sql', 'chat_plataforma_msg').replace('alter table chat_ponte enable row level security;', ''),
  ...[
    '370_orzuni_envio.sql', '371_orzuni_ocultar_pausa.sql', '399_onde_vende_sem_ocultar_no_ifood.sql', '400_orzuni_nome_descricao_codigo.sql', '542_orzuni_marcar_soma.sql',
    '402_food99_envio.sql', '404_food99_envio_opcao.sql', '405_conferencia_com_os_apps.sql', '406_ligar_produto_ao_app.sql',
  ].map(migration),
];

/**
 * O dia dos testes é sempre amanhã: o relógio da loja fica depois do relógio do banco a qualquer hora e em qualquer dia em que eles rodem
 * (ERR-2070). O que o banco carimba (a leitura do cardápio, o envio, a pausa do estoque) mantém a ordem entre si.
 */
export const DIA = somarDias(hojeISO(), 1);
export const DIA_DA_SEMANA = diaDaSemanaDe(DIA);
export const as = (hhmm: string, dia = DIA): Date => new Date(`${dia}T${hhmm}:00-03:00`);
/** Todos os dias, das 11:00 às 23:00. */
export const SEMANA = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '11:00', fecha: '23:00', ativo: true }));
const EM_INGLES = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
export const turnosDoIfood = (semana: readonly { dia: number; abre: string; fecha: string }[]) => ({
  shifts: semana.map((h) => ({ dia: EM_INGLES[h.dia], inicio: `${h.abre}:00`, duracao: (Number(h.fecha.slice(0, 2)) - Number(h.abre.slice(0, 2))) * 60 + Number(h.fecha.slice(3)) - Number(h.abre.slice(3)) })),
});

/** O que cada aplicativo falso mostra e responde. `null` ou `cai`: ele não respondeu. */
export type AplicativosFalsos = {
  /** A loja: aberta ou fechada em cada um. */
  aberta: Record<AppDeEntrega, boolean | null>;
  /** As pausas em vigor no iFood. */
  pausas: { id: string; descricao: string; inicio: string; fim: string }[];
  turnos: unknown;
  /** Pelo código do produto. */
  cardapio: Record<AppDeEntrega, Record<string, { preco: number; pausado?: boolean; foto?: string | null }>>;
  /** Os códigos que o iFood recusa na foto, com o motivo. */
  fotoRecusada: string | null;
  cai: Set<string>;
  chamadas: string[];
  totem: Set<string>;
  /** O presidente recebe os avisos pelo Mister. Na bancada do Mister, quem responde é a régua de verdade. */
  presidenteRecebe: boolean;
};

export type NovoProduto = { nome: string; codigo: string; preco?: number; ifood?: number | null; na99?: number | null; foto?: string | null; mais?: Record<string, unknown> };
export type Casa = {
  t: string;
  lojas: string[];
  pessoa(nome: string, categoria: string, o?: { unidade?: string | null; pin?: boolean }): Promise<AuthUser>;
  produto(p: NovoProduto): Promise<string>;
  /** Acabou (ou voltou) no estoque desta loja. */
  estoque(produto: string, acabou: boolean, loja?: string, motivo?: string | null): Promise<void>;
  /** As filas do iFood e da 99 andaram: o que esperava foi, com esta resposta. */
  filasAndaram(resultado?: string, quais?: string): Promise<number>;
  /** Passou um dia no banco: a leitura do cardápio já se faz de novo, e tudo mantém a ordem entre si. */
  passouUmTempo(): Promise<void>;
  tv(loja: string, leuEm: Date | null): Promise<void>;
  venda(loja: string, quando: Date, canal: string | null, itens: readonly { produto: string; quantidade: number; preco: number }[], status?: string): Promise<void>;
  /** Os achados vivos: "assunto:aplicativo:situacao". */
  vivos(loja?: string): Promise<string[]>;
  /** A linha crua de um achado, vivo ou não (o mais novo). */
  achado(assunto: Assunto, aplicativo: Aplicativo, loja?: string): Promise<any>;
};
export type Bancada = {
  esquema: string;
  pool: Pool;
  db: any;
  q: Consulta;
  auditoria: AuditoriaService;
  falsos: AplicativosFalsos;
  novaEmpresa(o?: { lojas?: readonly string[]; semana?: unknown; na99?: 'loja' | 'empresa' | false; conferir?: boolean }): Promise<Casa>;
  trilha(t: string, acao?: string): Promise<any[]>;
  comTudoNaFila(segurar: (c: PoolClient) => Promise<unknown>, quantas: number, disparar: () => Promise<unknown>[]): Promise<PromiseSettledResult<unknown>[]>;
  vezDaLoja(loja: string): (c: PoolClient) => Promise<unknown>;
  /** As linhas da conferência no fim da migration. */
  conferencia646: { objeto: string; ok: boolean }[];
  conferencia661: { objeto: string; ok: boolean }[];
  /** A 661 de novo, como a loja que recebe o mesmo arquivo duas vezes. */
  aplicarDeNovoA661(): Promise<{ objeto: string; ok: boolean }[]>;
  fechar(): Promise<void>;
};

export const doZero = (): AplicativosFalsos => ({
  aberta: { ifood: true, '99food': true }, pausas: [], turnos: turnosDoIfood(SEMANA), cardapio: { ifood: {}, '99food': {} }, fotoRecusada: null, cai: new Set(), chamadas: [], totem: new Set(), presidenteRecebe: false,
});

export async function abrirABancada(nome: string): Promise<Bancada> {
  const antes = CHAVES_DO_AMBIENTE.map((k) => [k, process.env[k]] as const);
  for (const k of CHAVES_DO_AMBIENTE) delete process.env[k];
  process.env.LOJAS_NOS_APLICATIVOS = '1';
  process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
  const esquema = `teste_${nome}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new Pool({ connectionString: URL_PG, max: 1 });
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${esquema},public`, application_name: esquema, max: 12 });
  const q: Consulta = async (texto, valores = []) => (await pool.query(texto, valores)).rows;
  const db = drizzle(pool, { schema }) as any;
  const falsos = doZero();
  let conferencia646: Bancada['conferencia646'] = [];
  let conferencia661: Bancada['conferencia661'] = [];

  const numaTransacao = (texto: string): Promise<any[]> =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r = (await c.query(texto)) as unknown as any[];
        await c.query('commit');
        return Array.isArray(r) ? r : [r];
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    }, 15, 100);
  const conferida = async (texto: string): Promise<{ objeto: string; ok: boolean }[]> => {
    const r = await numaTransacao(texto);
    return r[r.length - 1].rows;
  };
  const fechar = async (): Promise<void> => {
    for (const [k, v] of antes)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await admin.query(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await pool.end();
    await admin.end();
  };
  try {
    await admin.query(`create schema ${esquema}`);
    for (const x of DA_LOJA) await numaTransacao(`create table ${esquema}.${x} (like public.${x} including all);`);
    for (const texto of DA_NUVEM) await numaTransacao(texto);
    conferencia646 = await conferida(A_646);
    conferencia661 = await conferida(A_661);
  } catch (e) {
    await fechar();
    throw e;
  }

  const novaEmpresa: Bancada['novaEmpresa'] = async ({ lojas: nomes = ['Loja Centro'], semana = SEMANA, na99 = 'loja', conferir = true } = {}) => {
    const t = await inserir(q, 'empresa', { nome: 'Rede de Teste' });
    const da = (linha: Record<string, unknown>) => ({ tenant_id: t, ...linha });
    const lojas: string[] = [];
    for (const n of nomes) lojas.push(await inserir(q, 'unidade', da({ nome: n })));
    for (const modulo of ['ifood_pelo_orzuni', 'precos_na_99', ...(conferir ? ['conferir_apps'] : [])]) await inserir(q, 'entitlement', da({ modulo, ativo: true }));
    for (const loja of lojas) {
      await inserir(q, 'orzuni_ligacao', da({ unidade_id: loja, segredo_cifrado: 'v1:falso', prefixo: 'dms_lg_orzuni_x' }));
      if (semana) await inserir(q, 'cardapio_config', da({ unidade_id: loja, token: randomUUID(), horarios: semana }));
    }
    if (na99) await inserir(q, 'integracao', da({ unidade_id: na99 === 'loja' ? lojas[0] : null, canal: '99food', ativo: true, merchant_id: `shop-${t}`, client_id: 'app', client_secret: 'segredo', token: 'tk' }));
    const primeira = lojas[0];
    return {
      t, lojas,
      pessoa: async (quem, categoria, { unidade = null, pin = false } = {}) => {
        const funcao = await inserir(q, 'funcao', da({ nome: `${categoria} · ${quem}`, categoria }));
        const colaboradorId = await inserir(q, 'colaborador', da({ nome: quem, unidade_id: unidade, vinculo: 'clt', status: 'ativo', funcao_id: funcao }));
        if (pin)
          await q('insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, $4)', [t, colaboradorId, await bcrypt.hash(PIN, 4), cifrar('a frase do teste')]);
        return { tenantId: t, colaboradorId, categoria, nome: quem, permissoes: {} } as unknown as AuthUser;
      },
      produto: ({ nome: n, codigo, preco = 30, ifood = null, na99: em99 = null, foto = null, mais = {} }) =>
        inserir(q, 'produto', da({ nome: n, codigo, preco_venda: preco, no_ifood: ifood !== null, preco_ifood: ifood, na_99: em99 !== null, preco_99: em99, imagem_ref: foto, ...mais })),
      estoque: async (produto, acabou, loja = primeira, motivo = null) =>
        void (await q(
          `insert into produto_pausa_estoque (id, tenant_id, unidade_id, produto_id, pausado, motivo, updated_at) values ($1, $2, $3, $4, $5, $6, clock_timestamp())
           on conflict (unidade_id, produto_id) do update set pausado = excluded.pausado, motivo = excluded.motivo, updated_at = clock_timestamp()`,
          [randomUUID(), t, loja, produto, acabou, motivo],
        )),
      filasAndaram: async (resultado = 'aplicado', quais = '%') => {
        let n = 0;
        for (const fila of ['orzuni_envio', 'food99_envio'])
          n += (await q(`update ${fila} set situacao = 'feito', resultado = $2, enviado_em = clock_timestamp() where tenant_id = $1 and situacao = 'pendente' and tipo like $3 returning 1`, [t, resultado, quais])).length;
        return n;
      },
      passouUmTempo: async () =>
        void (await q(`do $$ begin
          perform set_config('regem.sync', 'on', true); -- o carimbo de quem grava fica como se manda (mig 259)
          update conferencia_app_leitura set lido_em = lido_em - interval '1 day', erro_em = erro_em - interval '1 day' where tenant_id = '${t}';
          update produto set updated_at = updated_at - interval '1 day' where tenant_id = '${t}';
          update produto_pausa_estoque set updated_at = updated_at - interval '1 day' where tenant_id = '${t}';
          update orzuni_envio set marcado_em = marcado_em - interval '1 day', enviado_em = enviado_em - interval '1 day' where tenant_id = '${t}';
          update food99_envio set marcado_em = marcado_em - interval '1 day', enviado_em = enviado_em - interval '1 day' where tenant_id = '${t}';
          perform set_config('session_replication_role', 'replica', true); -- a hora da pausa de cada canal vem da trilha, que não se muda (mig 023)
          update audit_log set created_at = created_at - interval '1 day' where tenant_id = '${t}' and acao = 'pausou_produto_no_canal';
        end $$`)),
      tv: async (loja, leuEm) => {
        await q(`delete from integracao_token_loja where tenant_id = $1 and unidade_id = $2 and cliente = 'regemboard'`, [t, loja]);
        await inserir(q, 'integracao_token_loja', da({
          unidade_id: loja, cliente: 'regemboard', prefixo: 'rgm_it_teste', token_hash: randomUUID(), escopos: ['catalogo.disponibilidade.ler'], autorizado_por: randomUUID(), autorizado_por_nome: 'Teste',
          autorizado_via: 'console_distribuicao', ultimo_uso_em: leuEm?.toISOString() ?? null,
        }));
      },
      venda: async (loja, quando, canal, itens, status = 'concluido') => {
        const total = itens.reduce((s, i) => s + i.quantidade * i.preco, 0).toFixed(2);
        const em = quando.toISOString();
        const id = await inserir(q, 'comanda', da({ unidade_id: loja, status: 'fechada', total, forma: 'Crédito', aberta_em: em, fechada_em: em }));
        for (const i of itens) await inserir(q, 'comanda_item', da({ comanda_id: id, produto_id: i.produto, descricao: 'item do teste', quantidade: i.quantidade, preco_unitario: i.preco }));
        if (canal)
          await inserir(q, 'pedido_externo', da({ unidade_id: loja, canal, tipo: 'entrega', status, total, criado_em: em, comanda_id: id, external_id: randomUUID(), pago: false, status_pagamento: 'na_entrega' }));
      },
      vivos: async (loja = primeira) =>
        (await q(`select assunto || ':' || aplicativo || ':' || situacao as x from aplicativo_achado where unidade_id = $1 and situacao <> 'resolvido' order by 1`, [loja])).map((l) => l.x),
      achado: async (assunto, aplicativo, loja = primeira) =>
        (await q('select * from aplicativo_achado where unidade_id = $1 and assunto = $2 and aplicativo = $3 order by aberto_em desc, updated_at desc limit 1', [loja, assunto, aplicativo]))[0],
    };
  };

  return {
    esquema, pool, db, q, auditoria: new AuditoriaService(db), falsos, novaEmpresa, conferencia646, conferencia661, aplicarDeNovoA661: () => conferida(A_661), fechar,
    trilha: (t, acao = '%') => q('select actor_id, acao, entidade_id, detalhe from audit_log where tenant_id = $1 and acao like $2 order by created_at, seq', [t, acao]),
    vezDaLoja: (loja) => (c) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`lojas-nos-aplicativos:${loja}`]),
    comTudoNaFila: async (segurar, quantas, disparar) => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await segurar(c);
        const { pid } = (await c.query('select pg_backend_pid() as pid')).rows[0];
        const todas = Promise.allSettled(disparar());
        for (let vez = 0; ; vez++) {
          const [{ n }] = await q(
            `with recursive presos as (
               select pid from pg_stat_activity where application_name = $2 and $1 = any(pg_blocking_pids(pid))
               union select a.pid from pg_stat_activity a join presos p on p.pid = any(pg_blocking_pids(a.pid)) where a.application_name = $2)
             select count(*)::int as n from presos`,
            [pid, esquema],
          );
          if (n >= quantas) break;
          if (vez > 400) throw new Error(`só ${n} na fila`);
          await new Promise((ok) => setTimeout(ok, 25));
        }
        await c.query('commit');
        return await todas;
      } finally {
        await c.query('rollback').catch(() => undefined);
        c.release();
      }
    },
  };
}

/** Os serviços da frente como o módulo os monta, com o iFood, a 99, o totem e a mídia falsos. */
export function servicosDa(b: Pick<Bancada, 'db' | 'auditoria' | 'falsos'>) {
  const f = b.falsos;
  const chamou = (o: string): boolean => {
    f.chamadas.push(o);
    return f.cai.has(o);
  };
  const orzuni = {
    lojasLigadas: async (t: string) => (await b.db.execute(`select unidade_id::text as id from orzuni_ligacao where tenant_id = '${t}' and revogada_em is null`)).rows.map((l: any) => l.id),
    situacaoAgora: async () => (chamou('ifood:loja') || f.aberta.ifood === null ? null : { painel: { status: { aberta: f.aberta.ifood } }, pausas: f.pausas }),
    horarioDaSemana: async () => (chamou('ifood:horario') ? null : f.turnos),
    remover: async (_t: string, _u: string, id: string) => {
      if (chamou('ifood:remover')) return { ok: false, repetir: true, erro: 'O iFood não respondeu agora.' };
      f.pausas = f.pausas.filter((p) => p.id !== id);
      if (!f.pausas.length) f.aberta.ifood = true;
      return { ok: true };
    },
  };
  const itensDo = (app: AppDeEntrega) => Object.entries(f.cardapio[app]);
  const leituraDoIfood = {
    disponivel: async () => ({ ok: true }),
    lerCardapio: async () =>
      chamou('ifood:cardapio')
        ? { ok: false, repetir: true, erro: 'O iFood não respondeu agora.' }
        : {
            ok: true, complementos: { grupos: [] },
            cardapio: { itens: itensDo('ifood').map(([pdv, i], ordem) => ({ pdv, nome: `Item ${pdv}`, categoria: 'Tudo', preco: i.preco, promo: null, status: i.pausado ? 'pausado' : 'no_ar', imagem: i.foto ?? null, ordem })) },
          },
  };
  const food99 = new Food99Service(b.db, null as any);
  food99.cardapioDaLoja = (async () =>
    chamou('99:cardapio')
      ? { errno: 1, errmsg: 'fora do ar' }
      : { errno: 0, errmsg: 'ok', data: { categories: [{ category_name: 'Tudo', app_item_ids: itensDo('99food').map(([pdv]) => pdv) }], items: itensDo('99food').map(([pdv, i]) => ({ app_item_id: pdv, item_name: `Item ${pdv}`, price: Math.round(i.preco * 100), status: i.pausado ? 2 : 1, is_sold_separately: true, head_img: i.foto ?? '' })), modifier_groups: [] } }) as any;
  food99.situacaoAgora = (async (_t: string, _u: string, agora: Date) => (chamou('99:loja') || f.aberta['99food'] === null ? null : { estado: f.aberta['99food'] ? 'aberta' : 'fechada', em: agora.toISOString() })) as any;
  food99.situacaoDaLoja = (async () => {
    if (chamou('99:abrir')) return { ok: false, errno: 500, errmsg: 'a 99 não respondeu' };
    f.aberta['99food'] = true;
    return { ok: true, errno: 0, errmsg: 'ok' };
  }) as any;
  const publicar = new PublicarIntegracoesService(b.db, null as any, null as any, { ligado: false } as any);
  publicar.totemLigado = async (_t, loja) => f.totem.has(String(loja));
  publicar.publicarNoTotem = async () => (chamou('totem:publicar') ? { publicado: false, frase: 'Guardado no Regem. O totem pega na próxima leitura, em até 5 min.', semConexao: false } : { publicado: true, frase: 'Publicado no totem.', semConexao: false });

  const fotoNoIfood = {
    mandar: async (_t: string, _u: string, _produto: string, imagem?: string) => {
      const caiu = chamou(imagem ? 'ifood:foto:quadrada' : 'ifood:foto');
      if (caiu || f.fotoRecusada) return { ok: false, chamou: true, nome: 'x', status: caiu ? 503 : 409, motivo: f.fotoRecusada ?? 'O iFood não respondeu agora. Tente de novo em instantes.' };
      return { ok: true, chamou: true, nome: 'x', resultado: 'aplicado', repetido: false, frase: 'A foto foi ao iFood.' };
    },
  };
  const conferencia = new ConferenciaService(b.db, b.auditoria, leituraDoIfood as any, food99, fotoNoIfood as any);
  const leitura = new LeituraDosAplicativosService(b.db, conferencia, orzuni as any, food99, publicar);
  const achados = new AchadosService(b.db, conferencia, leitura);
  const produto = new ProdutoService(b.db, b.auditoria, { flashProdutos: () => undefined } as any, {} as any);
  return { orzuni, food99, publicar, conferencia, leitura, achados, produto };
}
export type Servicos = ReturnType<typeof servicosDa>;

/** A régua de quem recebe, com a resposta que o teste escolher. */
export const quemRecebe = (b: Pick<Bancada, 'db' | 'falsos'>): PresidenteRecebeService =>
  Object.assign(new PresidenteRecebeService(b.db), { recebe: async () => b.falsos.presidenteRecebe });

/** As portas da aba, montadas como o módulo as monta. A pausa da loja inteira é a de verdade; só a ligação com cada canal é falsa. */
export function portasDa(b: Pick<Bancada, 'db' | 'auditoria' | 'falsos'>, s: Servicos = servicosDa(b), doPresidente: PresidenteRecebeService = quemRecebe(b)) {
  const { conferencia, leitura, achados, produto, orzuni, food99, publicar } = s;
  const naLoja = async (t: string, unidade: string | null) => {
    const l = await leitura.ligados(t, unidade!);
    const canal = (app: AppDeEntrega, nome: string) => ({ disponivel: l[app] === true, unidadeId: unidade, motivo: l[app] === true ? null : `${nome} não está nesta loja.`, lojaExterna: app === '99food' ? 'app|shop-1' : null });
    return { ifood: canal('ifood', 'O iFood'), food99: canal('99food', 'A 99') };
  };
  const pausaDoCanal = new PausaDoCanalService(b.db, b.auditoria, { canaisExternos: naLoja, acordar: async () => undefined } as any);
  const quadro = new QuadroService(b.db, achados, leitura, conferencia, pausaDoCanal, doPresidente);
  const pessoa = new AchadosDaPessoaService(b.db, achados);
  const respostas = new RespostaDasAcoesService(b.db, achados, pessoa, conferencia, quadro);
  const pin = new AplicativosPinService(b.db, b.auditoria);
  return {
    ...s, pausaDoCanal, quadro, pin, doPresidente,
    arrumar: new ArrumarService(b.db, pessoa, respostas, leitura, conferencia, produto, orzuni as any, food99, publicar, b.auditoria),
    comPin: new MudancasComPinService(b.db, pessoa, respostas, pin, conferencia, produto, b.auditoria),
    escolhas: new EscolhasService(b.db, pessoa, achados, respostas, leitura, conferencia, pin, b.auditoria, doPresidente),
    pausa: new PausaDaLojaService(b.db, pausaDoCanal, leitura, achados, pin, respostas),
    ajustes: new AplicativosAjustesService(b.db, b.auditoria),
  };
}
export type Portas = ReturnType<typeof portasDa>;

/** O motivo e os detalhes de uma recusa; quem não recusou reprova. */
export async function recusado(p: Promise<unknown>): Promise<{ code: string; status: number; message: string; details?: any }> {
  const e: any = await p.then((v) => Object.assign(new Error('não recusou'), { v }), (x) => x);
  if (typeof e?.getResponse !== 'function') throw e;
  return { status: e.getStatus(), ...e.getResponse() };
}

/** O corpo inteiro com que uma falha sai pela porta, com a situação dela: é o que os roteiros de tela guardam. */
export function pelaPorta(e: unknown): { status: number; corpo: any } {
  const saiu = { status: 0, corpo: null as any };
  const res = { headersSent: false, status: (s: number) => ((saiu.status = s), res), json: (c: any) => ((saiu.corpo = c), res), setHeader: () => undefined };
  const host: any = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ requestId: 'pedido-do-teste', url: '/x', method: 'POST' }), getResponse: () => res }) };
  new TelemetriaExceptionFilter().catch(e, host);
  return saiu;
}
export async function recusaPelaPorta(p: Promise<unknown>): Promise<{ status: number; corpo: any }> {
  const e: any = await p.then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return pelaPorta(e);
}
