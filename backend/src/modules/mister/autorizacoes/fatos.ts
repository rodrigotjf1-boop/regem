import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { diaCurto } from '../../../common/horario-da-data';
import { instanteDoRelogio } from '../../../common/relogio-no-fuso';
import { fusoValido } from '../../../common/dia-util';
import { lojasNosAplicativosLigado } from '../../../common/lojas-nos-aplicativos';
import { MAX_TENTATIVAS_CONSULTA_DA_NOTA, RECUO_DA_CONSULTA_MIN } from '../../fiscal/fiscal.service';
import { CLIENTE_DO_PEDIDO_DE_PLANO } from '../../integracao-api/marketing-pedido-plano.regras';
import { chaveDoAvisoDoLiame } from '../mister-avisos-marketing';
import { ultimoDiaDoPlano } from '../mister-marketing';
import { pedidoDePlanoLigado } from '../mister-pedido-plano';
import { reinicioServe } from '../mister-procedimentos';
import type { Tipo } from './catalogo';
import { hojeNa, linhas, listaPg, sqlInstante, turnosAbertos, type Executor, type Loja } from './comum';
import { diasEntre } from './contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS FATOS (AG12, fase SQ1; SQ-2). Cada tipo do catálogo tem UM leitor, que lê o registro do Regem: a pausa por falta e o movimento do
// estoque, o episódio do vigia, a nota sem resposta, o aviso que o Liame mandou. Nenhum lê conversa, foto, e-mail, observação de pedido
// nem o que a IA concluiu: um texto que imita o fato não está em nenhuma dessas tabelas.
//
// O mesmo leitor responde duas vezes: na rotina, para achar o que aconteceu, e de novo dentro da transação que guarda o lugar no limite —
// entre uma e outra, alguém pode ter resolvido.

export interface Fato {
  /** A identidade dele no registro. O mesmo fato usa a autorização uma vez só. */
  chave: string;
  em: string;
  unidadeId: string;
  /** O nome do que se mexe: o produto, a impressora, a nota. */
  oQue: string;
  dados: Record<string, unknown>;
  /** O aviso que faria a mesma pergunta à pessoa. */
  aviso: { tipo: string; chave: string | null; ids?: string[] } | null;
}

/** O relógio do banco, ou o instante que o teste escolheu. */
const daHora = (agora: Date | null) => sql`coalesce(${agora ? agora.toISOString() : null}::timestamptz, now())`;
const ids = (lojas: readonly Loja[]) => listaPg(lojas.map((l) => l.id));
/** A linha antiga, sem loja, é da única loja da empresa. Com mais de uma, ninguém sabe de qual: não é fato. */
const daLoja = (lojas: readonly Loja[], unidadeId: string | null): Loja | null =>
  lojas.find((l) => l.id === unidadeId) ?? (unidadeId === null && lojas.length === 1 && lojas[0].sozinha ? lojas[0] : null);
const curto = (t: unknown, max = 160): string => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function fatosDe(tipo: Tipo, ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date | null = null): Promise<Fato[]> {
  if (!lojas.length) return Promise.resolve([]);
  switch (tipo) {
    case 'religar':
      return produtosQueVoltaram(ex, tenantId, lojas, agora);
    case 'plano':
      return planosAcabando(ex, tenantId, lojas, agora);
    case 'impressao':
      return impressorasParadas(ex, tenantId, lojas, agora);
    case 'teste':
      return impressorasQueVoltaram(ex, tenantId, lojas, agora);
    case 'nota':
      return notasSemResposta(ex, tenantId, lojas, agora);
    case 'de_fora':
      // O pedido que ninguém da casa leva a tempo depende do preço e da hora de agora: quem acha é o serviço do entregador de fora (`uso.service.ts`).
    case 'boleto':
      // O fato é a foto que chega, e quem confere é `boleto.service.ts`, na hora. A rotina não procura boleto nenhum.
      return Promise.resolve([]);
  }
}

// ── o produto que voltou ──

/** O que faz o estoque subir de verdade: a nota que entrou e a contagem. O ajuste solto e a devolução de uma venda não contam. */
export const ENTROU_PELA_NOTA_OU_CONTAGEM = ['recebimento_item', 'compra_item', 'contagem_item', 'saldo_contado'] as const;
/** O movimento e a volta do produto são gravados juntos; a loja com servidor manda os dois em viagens diferentes. */
const FOLGA_DO_MOVIMENTO_MIN = 30;

async function produtosQueVoltaram(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date | null): Promise<Fato[]> {
  if (!lojasNosAplicativosLigado()) return [];
  const lidos = linhas(
    await ex.execute(sql`
      with recursive voltou as (
        select a.id, a.unidade_id, a.produto_id, a.aplicativo, (a.visto ->> 'desde')::timestamptz as desde, p.nome, p.ficha_id, p.item_id
          from aplicativo_achado a
          join produto p on p.id = a.produto_id and p.tenant_id = a.tenant_id and p.deleted_at is null and coalesce(p.ativo, true)
         where a.tenant_id = ${tenantId}::uuid and a.unidade_id = any(${ids(lojas)}::uuid[]) and a.situacao = 'aberto' and a.assunto = 'voltou'
           and a.visto ->> 'porque' = 'estoque' and a.visto ->> 'desde' is not null
           -- O aplicativo que alguém pausou à mão é escolha de quem pausou: continua como está.
           and not coalesce(p.canais_pausados, '[]'::jsonb) ? a.aplicativo
           and (a.visto ->> 'desde')::timestamptz <= ${daHora(agora)}
      ), partes(produto_id, ficha_id, item_id, nivel) as (
        select v.produto_id, v.ficha_id, v.item_id, 0 from voltou v
        union
        select x.produto_id, x.ficha_id, x.item_id, x.nivel
          from (select pt.produto_id, pt.ficha_id, pt.nivel from partes pt where pt.nivel < 6) pt
          cross join lateral (
            select pt.produto_id, fi.sub_ficha_id as ficha_id, fi.item_id, pt.nivel + 1 as nivel
              from ficha_ingrediente fi where fi.ficha_id = pt.ficha_id and fi.deleted_at is null
            union all
            select pt.produto_id, c.ficha_id, c.item_id, pt.nivel + 1
              from produto_combo_item ci join produto c on c.id = ci.componente_produto_id and c.tenant_id = ${tenantId}::uuid
             where pt.nivel = 0 and ci.combo_produto_id = pt.produto_id and ci.deleted_at is null) x
      )
      select v.unidade_id::text as "unidadeId", v.produto_id::text as "produtoId", v.nome, ${sqlInstante(sql`v.desde`)} as desde,
             array_agg(v.id::text order by v.id) as ids, array_agg(v.aplicativo order by v.aplicativo) as aplicativos
        from voltou v
       where exists (
         select 1 from partes pt join movimento_estoque m on m.item_id = pt.item_id
          where pt.produto_id = v.produto_id and m.tenant_id = ${tenantId}::uuid and (m.unidade_id = v.unidade_id or m.unidade_id is null)
            and m.quantidade > 0 and m.ref_tipo in (${sql.join(ENTROU_PELA_NOTA_OU_CONTAGEM.map((r) => sql`${r}`), sql`, `)})
            and m.created_at between v.desde - make_interval(mins => ${FOLGA_DO_MOVIMENTO_MIN}::int) and v.desde + make_interval(mins => ${FOLGA_DO_MOVIMENTO_MIN}::int))
       group by v.unidade_id, v.produto_id, v.nome, v.desde
       order by v.desde, v.produto_id`),
  );
  return lidos.map((l) => ({
    chave: `religar:${l.unidadeId}:${l.produtoId}:${l.desde}`, em: l.desde, unidadeId: l.unidadeId, oQue: curto(l.nome) || 'Produto',
    dados: { ids: l.ids, produtoId: l.produtoId, aplicativos: l.aplicativos }, aviso: { tipo: 'aplicativo_produto', chave: null, ids: l.ids },
  }));
}

// ── o plano de postagens que acaba ──

export const DIAS_PARA_PEDIR_O_PLANO = 5;
export const HORA_DE_PEDIR_O_PLANO = '10:00';

/** Os que estão na hora de pedir. */
const planosAcabando = async (ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date | null): Promise<Fato[]> =>
  (await lerPlanos(ex, tenantId, lojas, agora)).filter((p) => p.chegou).map((p) => p.fato);
/** Os que vão acabar sem o próximo pronto, com o instante em que o Mister pediria (`em`): é a próxima vez que a tela mostra. */
export const planosPorPedir = async (ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date | null = null): Promise<Fato[]> =>
  lojas.length ? (await lerPlanos(ex, tenantId, lojas, agora)).map((p) => p.fato) : [];

async function lerPlanos(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date | null): Promise<{ fato: Fato; chegou: boolean }[]> {
  if (!pedidoDePlanoLigado()) return [];
  const lidos = linhas(
    await ex.execute(sql`
      select r.unidade_id::text as "unidadeId", r.referencia, r.blocos -> 'aviso' ->> 'prazo' as prazo, ${daHora(agora)} as agora,
             (select to_char(max(p.periodo_ate), 'YYYY-MM-DD') from marketing_pedido_plano p
               where p.tenant_id = r.tenant_id and p.unidade_id = r.unidade_id and p.cliente = r.cliente
                 and p.situacao in ('aguardando', 'buscado', 'pronto', 'ja_havia')) as "pedidoAte"
        from marketing_resumo r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = any(${ids(lojas)}::uuid[]) and r.cliente = ${CLIENTE_DO_PEDIDO_DE_PLANO}
         and r.tipo = 'aviso' and r.situacao_aviso = 'aberto' and r.blocos -> 'aviso' ->> 'tipo' = 'plano_acabando'
       order by r.gerado_em desc, r.referencia collate "C"`),
  );
  const planos = new Map<string, { fato: Fato; chegou: boolean }>();
  for (const l of lidos) {
    const loja = daLoja(lojas, l.unidadeId);
    const prazo = l.prazo ? new Date(l.prazo) : null;
    if (!loja || !prazo || Number.isNaN(prazo.getTime()) || planos.has(loja.id)) continue;
    const quando = new Date(l.agora);
    const hoje = hojeNa(loja, quando);
    const ultimo = ultimoDiaDoPlano(prazo, loja.fuso);
    if (diasEntre(hoje, ultimo) < 0 || (l.pedidoAte && l.pedidoAte > ultimo)) continue;
    // Cinco dias antes, às 10:00. O aviso que chegou depois disso: às 10:00 de hoje, e nunca de madrugada.
    const marcado = somarDias(ultimo, -DIAS_PARA_PEDIR_O_PLANO);
    const comeca = instanteDoRelogio(`${marcado < hoje ? hoje : marcado}T${HORA_DE_PEDIR_O_PLANO}`, fusoValido(loja.fuso));
    if (!comeca) continue;
    const fato: Fato = {
      chave: `plano:${loja.id}:${ultimo}`, em: comeca.toISOString(), unidadeId: loja.id, oQue: `Plano que acaba em ${diaCurto(ultimo)}`,
      dados: { ultimoDia: ultimo, referencia: String(l.referencia) }, aviso: { tipo: 'marketing_plano_acabando', chave: chaveDoAvisoDoLiame(loja.id, String(l.referencia)) },
    };
    planos.set(loja.id, { fato, chegou: quando >= comeca });
  }
  return [...planos.values()];
}

// ── a impressora ──

/** Quanto tempo ela fica parada até o Mister reiniciar, e a idade máxima da última conversa com o computador dela. */
export const PARADA_MIN = 2;
export const RESPONDEU_HA_MIN = 3;
/** Para a via de teste: o tempo que ela ficou fora, e até quando a volta é novidade. */
export const FORA_MAIS_DE_MIN = 5;
export const VOLTOU_HA_MIN = 30;

/** A impressora do episódio, pela chave que o vigia grava. */
const daImpressora = (chave: unknown): { servidorId: string; impressoraId: string } | null => {
  const m = /^srv:([0-9a-f-]{36}):impressora:(.+)$/i.exec(String(chave ?? ''));
  return m ? { servidorId: m[1], impressoraId: m[2] } : null;
};

/** Só com a loja aberta: de madrugada, ninguém espera via nenhuma. */
async function comALojaAberta(ex: Executor, tenantId: string, lojas: readonly Loja[], lidos: any[], fato: (l: any, loja: Loja, i: { servidorId: string; impressoraId: string }) => Fato): Promise<Fato[]> {
  if (!lidos.length) return [];
  const abertas = await turnosAbertos(ex, tenantId, lojas);
  return lidos.flatMap((l) => {
    const loja = daLoja(lojas, l.unidadeId);
    const i = daImpressora(l.chave);
    return loja && i && abertas.has(loja.id) ? [fato(l, loja, i)] : [];
  });
}

async function impressorasParadas(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date | null): Promise<Fato[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select i.id::text as id, i.unidade_id::text as "unidadeId", i.chave, i.evidencia ->> 'nome' as nome, i.evidencia ->> 'motivo' as motivo, s.versao,
             ${sqlInstante(sql`i.primeira_em`)} as em, (s.saude ->> 'impressaoPendentes')::numeric as esperando
        from vigia_incidente i
        join edge_status s on s.equipamento_id = i.equipamento_id and s.tenant_id = i.tenant_id
       where i.tenant_id = ${tenantId}::uuid and i.regra = 'impressora_parada' and i.situacao = 'aberto' and i.evidencia ->> 'motivo' = 'sem_responder'
         and (i.unidade_id = any(${ids(lojas)}::uuid[]) or i.unidade_id is null)
         and i.primeira_em <= ${daHora(agora)} - make_interval(mins => ${PARADA_MIN}::int)
         and s.recebido_em >= ${daHora(agora)} - make_interval(mins => ${RESPONDEU_HA_MIN}::int)
         and jsonb_typeof(s.saude -> 'impressaoPendentes') = 'number' and (s.saude ->> 'impressaoPendentes')::numeric > 0
       order by i.primeira_em, i.id`),
  );
  return comALojaAberta(ex, tenantId, lojas, lidos.filter(reinicioServe), (l, loja, i) => ({
    chave: `impressao:${l.id}`, em: l.em, unidadeId: loja.id, oQue: curto(l.nome) || 'Impressora',
    dados: { ...i, incidenteId: l.id }, aviso: { tipo: 'impressora', chave: `vigia:impressora_parada:${l.chave}` },
  }));
}

async function impressorasQueVoltaram(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date | null): Promise<Fato[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select i.id::text as id, i.unidade_id::text as "unidadeId", i.chave, i.evidencia ->> 'nome' as nome, ${sqlInstante(sql`i.fechado_em`)} as em
        from vigia_incidente i
        join equipamento q on q.id::text = i.evidencia ->> 'impressoraId' and q.tenant_id = i.tenant_id and coalesce(q.ativo, true)
       where i.tenant_id = ${tenantId}::uuid and i.regra = 'impressora_parada' and i.situacao = 'recuperado' and i.evidencia ->> 'motivo' = 'sem_responder'
         and (i.unidade_id = any(${ids(lojas)}::uuid[]) or i.unidade_id is null)
         and i.fechado_em > ${daHora(agora)} - make_interval(mins => ${VOLTOU_HA_MIN}::int) and i.fechado_em <= ${daHora(agora)}
         and i.fechado_em - i.primeira_em > make_interval(mins => ${FORA_MAIS_DE_MIN}::int)
         -- Caiu de novo: não voltou.
         and not exists (select 1 from vigia_incidente o where o.tenant_id = i.tenant_id and o.regra = i.regra and o.chave = i.chave and o.situacao = 'aberto')
         -- A que o próprio Mister reiniciou já mostrou que imprime: as vias que esperavam saíram.
         and not exists (select 1 from mister_autorizacao_uso u where u.tenant_id = i.tenant_id and u.tipo = 'impressao' and u.fato = 'impressao:' || i.id::text and u.saiu_em is not null)
       order by i.fechado_em, i.id`),
  );
  return comALojaAberta(ex, tenantId, lojas, lidos, (l, loja, i) => ({
    chave: `teste:${l.id}`, em: l.em, unidadeId: loja.id, oQue: curto(l.nome) || 'Impressora', dados: { ...i, incidenteId: l.id }, aviso: null,
  }));
}

// ── a nota sem resposta ──

/** O Regem já pergunta sozinho, no recuo da SEFAZ. O Mister só entra quando essa pergunta não veio no tempo dela. */
export const FOLGA_DA_CONSULTA_MIN = 7;

async function notasSemResposta(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date | null): Promise<Fato[]> {
  const recuo = sql`(${`{${RECUO_DA_CONSULTA_MIN.join(',')}}`}::int[])[least(n.tentativas_consulta, ${RECUO_DA_CONSULTA_MIN.length - 1}::int) + 1]`;
  const pode = sql`(coalesce(n.consultada_em, n.created_at) + make_interval(mins => ${recuo} + ${FOLGA_DA_CONSULTA_MIN}::int))`;
  const lidos = linhas(
    await ex.execute(sql`
      select n.id::text as id, n.unidade_id::text as "unidadeId", n.numero, n.serie, n.tentativas_consulta as tentativas, ${sqlInstante(pode)} as em
        from nota_fiscal n
       where n.tenant_id = ${tenantId}::uuid and n.status = 'pendente' and not coalesce(n.simulada, false) and n.chave is not null
         and (n.unidade_id = any(${ids(lojas)}::uuid[]) or n.unidade_id is null)
         and n.tentativas_consulta < ${MAX_TENTATIVAS_CONSULTA_DA_NOTA}::int and ${pode} <= ${daHora(agora)}
       order by n.created_at, n.id limit 100`),
  );
  return lidos.flatMap((l) => {
    const loja = daLoja(lojas, l.unidadeId);
    if (!loja) return [];
    return [{
      // Cada pergunta é um fato: a mesma nota, ainda sem resposta depois do recuo, pede outra.
      chave: `nota:${l.id}:${l.tentativas}`, em: l.em, unidadeId: loja.id, oQue: `Nota ${l.numero}`, dados: { notaId: l.id, serie: l.serie },
      aviso: { tipo: 'nota_sem_resposta', chave: `nota:${l.id}` },
    }];
  });
}
