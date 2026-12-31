import { sql, type SQL } from 'drizzle-orm';
import { FUSO_SQL } from '../../common/fuso-sql';
import { emMs, instante, linhas, listaPg, type Executor } from './campanhas.comum';
import { precoEmDm } from './campanhas.contas';
import type { AchadoDaLei } from './o-que-a-lei-nao-deixa';
import type { Parou } from './parar-campanha';
import type { Publico } from './proposta.leitura';
import type { ContaDoPedido, Motivo, Porque } from './proposta.montagem';

// AS CAMPANHAS DA ABA "PROPOSTAS", como estão gravadas: as que esperam, as seguradas, as marcadas, as que não saíram e as mandadas. As que alguém criou na aba
// Campanhas entram também, porque gastam do mesmo teto. Só leitura, e nada aqui decide quem vê o quê: isso é de `propostas.service.ts`.

const DIA_MS = 24 * 60 * 60_000;
/** Até quando a segurada e a que não saiu ficam à vista, e até quando a que já saiu. */
export const DIAS_DA_SEGURADA = 30;
export const DIAS_DA_MANDADA = 60;

/** Na tela: esperando o presidente, segurada pela lei, marcada para sair, a que não saiu porque o preço ou o prato mudou, e a que saiu. */
export type Situacao = 'pedir' | 'segurada' | 'marcada' | 'nao_saiu' | 'mandada';
export type SituacaoGravada = 'esperando' | 'segurada' | 'marcada' | 'nao_saiu' | 'desistida' | 'dispensada' | 'passou';

/** A campanha que nasceu da proposta, ou a que foi criada na aba Campanhas. */
export type CampanhaFeita = {
  id: string; status: string; enviadas: number; pendentes: number; controle: number; primeiraEm: number | null; ultimaEm: number | null; comecaEm: number;
  /** O que ela já gastou (ou vai gastar), em décimos de milésimo de real. */
  gastouDm: number; vaiGastarDm: number;
};
export type Proposta = {
  id: string; numero: number; motivo: Motivo; situacao: SituacaoGravada; nome: string; mensagem: string; lojaId: string | null; saiEm: number;
  produtoId: string | null; variacaoId: string | null; publico: Publico; porque: Porque; conta: ContaDoPedido | null; soMaiores: boolean; lei: AchadoDaLei | null;
  criadaEm: number; criadaPor: string | null; pedidaEm: number | null; pedidaPor: string | null; decididaEm: number | null; decididaPor: string | null;
  porqueNao: string | null; envioPedido: string | null; parou: Parou | null; versao: number; campanha: CampanhaFeita | null;
};
/** A da aba Campanhas: sem proposta, sem loja (ela alcança os clientes da empresa) e sem a conta do pedido. */
export type CampanhaAvulsa = { id: string; nome: string; mensagem: string; criadaEm: number; criadaPor: string | null; feita: CampanhaFeita };

/** O que se sabe de uma campanha (apelido `c`) pelos envios dela e pelo livro do teto. A que saiu antes do teto vale pelo preço publicado. */
const daCampanha = (): SQL => sql`
  cross join lateral (
    select count(*) filter (where e.status = 'enviado')::int as enviadas, count(*) filter (where e.status = 'pendente')::int as pendentes,
           count(*) filter (where e.status = 'controle')::int as controle, min(e.enviado_em) filter (where e.status = 'enviado') as primeira, max(e.enviado_em) filter (where e.status = 'enviado') as ultima
      from campanha_envio e where e.campanha_id = c.id and e.tenant_id = c.tenant_id) n
  cross join lateral (
    select count(*)::int as no_livro, coalesce(sum(g.preco_dm), 0)::float8 as gastou from campanha_gasto g where g.campanha_id = c.id and g.tenant_id = c.tenant_id and g.devolvido_em is null) g
  left join campanha_teto_reserva r on r.campanha_id = c.id`;
const colunasDaCampanha = (): SQL => {
  const preco = sql`(case when c.template_nome is null then 0 else ${precoEmDm('marketing')}::int end)`;
  return sql`c.id::text as "campanhaId", c.status as "campanhaStatus", n.enviadas, n.pendentes, n.controle, ${emMs(sql`n.primeira`)} as "primeiraEm", ${emMs(sql`n.ultima`)} as "ultimaEm",
    ${emMs(sql`coalesce(c.inicia_em, c.criado_em)`)} as "comecaEm",
    (case when g.no_livro > 0 then g.gastou else n.enviadas * ${preco} end)::float8 as "gastouDm", coalesce(r.preco_dm::bigint * r.faltam, n.pendentes * ${preco})::float8 as "vaiGastarDm"`;
};
const feitaDe = (l: any): CampanhaFeita | null =>
  l.campanhaId
    ? {
        id: l.campanhaId, status: String(l.campanhaStatus), enviadas: Number(l.enviadas), pendentes: Number(l.pendentes), controle: Number(l.controle), primeiraEm: l.primeiraEm ?? null, ultimaEm: l.ultimaEm ?? null,
        comecaEm: Number(l.comecaEm), gastouDm: Number(l.gastouDm), vaiGastarDm: Number(l.vaiGastarDm),
      }
    : null;

/** Saiu: já foi uma mensagem, ou a campanha acabou sem ter para quem ir. */
export const jaSaiu = (c: CampanhaFeita): boolean => c.enviadas > 0 || c.status === 'concluida';
export const situacaoNaTela = (p: Pick<Proposta, 'situacao' | 'campanha'>): Situacao | null => {
  if (p.situacao === 'esperando') return 'pedir';
  if (p.situacao === 'segurada' || p.situacao === 'nao_saiu') return p.situacao;
  // A campanha apagada na aba Campanhas leva a proposta dela junto.
  if (p.situacao === 'marcada' && p.campanha) return jaSaiu(p.campanha) ? 'mandada' : 'marcada';
  return null;
};

/** As lojas que a pessoa vê, e as propostas de todas as lojas. */
export type Onde = { tenantId: string; lojas: readonly string[]; agora: number; /** Até quantos dias atrás vai a que já saiu. */ dias?: number };
const daLoja = (o: Onde): SQL => sql`(p.unidade_id is null or p.unidade_id = any(${listaPg(o.lojas)}::uuid[]))`;

/** As da lista (as que ainda dizem alguma coisa), ou uma só, em qualquer situação. */
export async function lerPropostas(ex: Executor, o: Onde, id?: string): Promise<Proposta[]> {
  const quais = id
    ? sql`p.id = ${id}::uuid`
    : sql`(p.situacao = 'esperando' or (p.situacao = 'segurada' and p.criada_em >= ${instante(o.agora - DIAS_DA_SEGURADA * DIA_MS)})
           or (p.situacao = 'nao_saiu' and p.sai_em >= ${instante(o.agora - DIAS_DA_SEGURADA * DIA_MS)})
           or (p.situacao = 'marcada' and p.sai_em >= ${instante(o.agora - (o.dias ?? DIAS_DA_MANDADA) * DIA_MS)}))`;
  const lidas = linhas(await ex.execute(sql`
    select p.id::text as id, p.numero::int as numero, p.motivo, p.situacao, p.nome, p.mensagem, p.unidade_id::text as "lojaId", ${emMs(sql`p.sai_em`)} as "saiEm", p.produto_id::text as "produtoId", p.variacao_id::text as "variacaoId", p.parou,
           p.publico, p.porque, p.conta, p.so_maiores as "soMaiores", p.lei, ${emMs(sql`p.criada_em`)} as "criadaEm", p.criada_por_nome as "criadaPor",
           ${emMs(sql`p.pedida_em`)} as "pedidaEm", p.pedida_por_nome as "pedidaPor", ${emMs(sql`p.decidida_em`)} as "decididaEm", p.decidida_por_nome as "decididaPor",
           p.porque_nao as "porqueNao", p.envio_pedido::text as "envioPedido", p.versao::int as versao, x.*
      from campanha_proposta p
      left join lateral (select ${colunasDaCampanha()} from campanha c ${daCampanha()} where c.id = p.campanha_id and c.tenant_id = p.tenant_id) x on true
     where p.tenant_id = ${o.tenantId}::uuid and ${daLoja(o)} and ${quais}
     order by p.sai_em, p.numero`));
  return lidas.map((l) => ({
    id: l.id, numero: l.numero, motivo: l.motivo, situacao: l.situacao, nome: l.nome, mensagem: l.mensagem, lojaId: l.lojaId ?? null, saiEm: Number(l.saiEm), produtoId: l.produtoId ?? null, variacaoId: l.variacaoId ?? null,
    publico: l.publico, porque: l.porque ?? {}, conta: l.conta ?? null, soMaiores: !!l.soMaiores, lei: l.lei ?? null, criadaEm: Number(l.criadaEm), criadaPor: l.criadaPor ?? null,
    pedidaEm: l.pedidaEm ?? null, pedidaPor: l.pedidaPor ?? null, decididaEm: l.decididaEm ?? null, decididaPor: l.decididaPor ?? null, porqueNao: l.porqueNao ?? null,
    envioPedido: l.envioPedido ?? null, parou: l.parou ?? null, versao: l.versao, campanha: feitaDe(l),
  }));
}

/** As criadas na aba Campanhas, sem proposta. */
export async function lerAvulsas(ex: Executor, tenantId: string, agora: number, { id, dias = DIAS_DA_MANDADA }: { id?: string; dias?: number } = {}): Promise<CampanhaAvulsa[]> {
  const lidas = linhas(await ex.execute(sql`
    select c.mensagem, 'Campanha de ' || to_char(c.criado_em at time zone ${FUSO_SQL}, 'DD/MM') as nome, ${emMs(sql`c.criado_em`)} as "criadaEm",
           (select co.nome from colaborador co where co.id = c.criado_por and co.tenant_id = c.tenant_id) as "criadaPor", ${colunasDaCampanha()}
      from campanha c ${daCampanha()}
     where c.tenant_id = ${tenantId}::uuid and not exists (select 1 from campanha_proposta p where p.campanha_id = c.id)
       and ${id ? sql`c.id = ${id}::uuid` : sql`(c.criado_em >= ${instante(agora - dias * DIA_MS)} or (c.status in ('enviando', 'pausada') and n.pendentes > 0))`}
     order by c.criado_em desc, c.id`));
  return lidas.map((l) => ({ id: l.campanhaId, nome: l.nome, mensagem: String(l.mensagem ?? ''), criadaEm: Number(l.criadaEm), criadaPor: l.criadaPor ?? null, feita: feitaDe(l)! }));
}
