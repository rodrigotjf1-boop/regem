import { sql } from 'drizzle-orm';
import { agoraEmSaoPaulo } from '../../../common/horario-da-data';
import { linhas, type Executor } from '../../compras-prontas/compras-prontas.comum';
import { lerProdutos, lerRelogio, type Relogio } from '../../lojas-nos-aplicativos/fatos-da-loja';
import type { Linha } from './banco';
import { horaDaLoja, noHorarioDeGente, type HoraDaLoja } from './contas';

// O QUE O REGEM JÁ SABE DE CADA SUGESTÃO — a mesma leitura antes de avisar, na conversa e depois do toque. Só lê, pela conexão de quem chama.
//
//  • O item que a loja tirou de venda, pausou no iFood ou marcou como "É de propósito" não é novidade: a sugestão fecha sem avisar ninguém. O estoque, as
//    pausas e a venda vêm da leitura da Gestão do catálogo, para as duas telas dizerem o mesmo.
//  • O totem e a TV com um pedido de manutenção aberto já estão sendo cuidados.
//  • A hora: o aparelho desligado com a loja fechada espera ela abrir.

export type JaSeSabe = 'saiu_do_cardapio' | 'inativo' | 'tirado_de_venda' | 'esgotado' | 'pausado_aqui' | 'de_proposito';
/** Completa "X-Salada: …". */
export const POR_QUE_JA_SE_SABE: Readonly<Record<JaSeSabe, string>> = {
  saiu_do_cardapio: 'não está mais no cardápio do Regem',
  inativo: 'está desativado no Regem',
  tirado_de_venda: 'foi tirado de venda no Regem',
  esgotado: 'está esgotado no estoque',
  pausado_aqui: 'está pausado no iFood pelo Regem',
  de_proposito: 'está marcado como "É de propósito"',
};

export interface OQueSeSabe {
  /** Cada produto destas sugestões. Nome nulo: ele saiu do cardápio. */
  itens: ReadonlyMap<string, { nome: string | null; sabe: JaSeSabe | null }>;
  /** Os aparelhos com um pedido de manutenção aberto, por `refDoAparelho`. */
  emManutencao: ReadonlySet<string>;
  /** O Regem pausou o iFood inteiro agora. */
  ifoodEmPausa: boolean;
  relogio: Pick<Relogio, 'semana' | 'especiais'> | null;
}
export const NADA_SE_SABE: OQueSeSabe = { itens: new Map(), emManutencao: new Set(), ifoodEmPausa: false, relogio: null };

const ehItem = (l: Linha): boolean => l.tipo === 'cardapio.item_fora_do_ar';
const ehAparelho = (l: Linha): boolean => l.tipo === 'totem.parado' || l.tipo === 'tv.parada';

/** O nome do aparelho no pedido de manutenção: "Totem 3" fica como está; "Salão" vira "Totem Salão". */
export function oAparelho(l: Pick<Linha, 'tipo' | 'conteudo'>): string {
  const nome = String(l.conteudo.fatos.aparelho_nome ?? '').trim();
  const tipo = l.tipo === 'tv.parada' ? 'TV' : 'Totem';
  return new RegExp(`^${tipo}(?![\\p{L}\\p{N}])`, 'iu').test(nome) ? nome : `${tipo} ${nome}`.trim();
}
/** Para comparar dois nomes escritos de jeitos diferentes. */
export const refDoAparelho = (nome: string): string => nome.trim().toLowerCase().replace(/\s+/g, ' ');

const ABERTOS = sql`('aberto', 'em_andamento', 'concluido_parcial')`;
export async function aparelhosEmManutencao(ex: Executor, tenantId: string, lojaId: string): Promise<Set<string>> {
  const lidos = linhas(
    await ex.execute(sql`
      select distinct p.equipamento_ref as ref from pedido_manutencao p
       where p.tenant_id = ${tenantId}::uuid and p.unidade_id = ${lojaId}::uuid and p.deleted_at is null and p.status in ${ABERTOS} and btrim(coalesce(p.equipamento_ref, '')) <> ''`),
  );
  return new Set(lidos.map((l) => refDoAparelho(String(l.ref))));
}

/** O que se sabe destas sugestões, que são todas desta loja. */
export async function oQueSeSabe(ex: Executor, tenantId: string, lojaId: string | null, quais: readonly Linha[], agora: Date): Promise<OQueSeSabe> {
  if (!lojaId || !quais.length) return NADA_SE_SABE;
  const relogio = await lerRelogio(ex, tenantId, lojaId, agora);
  return {
    itens: quais.some(ehItem) ? await osItens(ex, tenantId, lojaId, quais, agora) : NADA_SE_SABE.itens,
    emManutencao: quais.some(ehAparelho) ? await aparelhosEmManutencao(ex, tenantId, lojaId) : NADA_SE_SABE.emManutencao,
    ifoodEmPausa: relogio.pausados.has('ifood'),
    relogio,
  };
}

async function osItens(ex: Executor, tenantId: string, lojaId: string, quais: readonly Linha[], agora: Date): Promise<OQueSeSabe['itens']> {
  const produtos = await lerProdutos(ex, tenantId, lojaId, new Map());
  // Só o "voltou": foi deste, que está à venda no Regem e pausado no iFood, que alguém disse que é assim mesmo.
  const deProposito = new Set(
    linhas(
      await ex.execute(sql`
        select a.produto_id::text as id from aplicativo_achado a
         where a.tenant_id = ${tenantId}::uuid and a.unidade_id = ${lojaId}::uuid and a.aplicativo = 'ifood' and a.assunto = 'voltou' and a.situacao = 'proposito'
           and a.produto_id is not null and (a.quieto_ate is null or a.quieto_ate >= ${agoraEmSaoPaulo(agora).dia}::date)`),
    ).map((l) => String(l.id)),
  );
  const m = new Map<string, { nome: string | null; sabe: JaSeSabe | null }>();
  for (const l of quais.filter(ehItem)) {
    const id = String(l.conteudo.produtoId ?? '');
    const p = produtos.get(id);
    const sabe: JaSeSabe | null =
      !p ? 'saiu_do_cardapio'
      : !p.ativo ? 'inativo'
      : p.foraDeVenda ? 'tirado_de_venda'
      : p.esgotado ? 'esgotado'
      : 'ifood' in p.canais ? 'pausado_aqui'
      : deProposito.has(id) ? 'de_proposito'
      : null;
    m.set(id, { nome: p?.nome ?? null, sabe });
  }
  return m;
}

/**
 * Os produtos de que a Gestão do catálogo já avisou ("voltou e segue pausado no iFood"), com o aviso dela ainda aberto: é o mesmo item, visto pelos dois
 * lados. A sugestão de fora espera calada, e fala se o outro fechar e o item continuar fora do ar.
 */
export async function avisadosPelaGestao(ex: Executor, tenantId: string, lojaId: string | null, quais: readonly Linha[]): Promise<Set<string>> {
  if (!lojaId || !quais.some(ehItem)) return new Set();
  const lidos = linhas(
    await ex.execute(sql`
      select distinct a.produto_id::text as id from mister_aviso v
        join aplicativo_achado a on a.tenant_id = v.tenant_id and v.dados -> 'ids' ? a.id::text
       where v.tenant_id = ${tenantId}::uuid and v.tipo = 'aplicativo_produto' and v.situacao = 'aberto'
         and a.unidade_id = ${lojaId}::uuid and a.aplicativo = 'ifood' and a.assunto = 'voltou' and a.situacao = 'aberto' and a.produto_id is not null`),
  );
  return new Set(lidos.map((l) => String(l.id)));
}
export const jaAvisada = (l: Linha, avisados: ReadonlySet<string>): boolean => ehItem(l) && avisados.has(String(l.conteudo.produtoId ?? ''));

/** Por que esta não é novidade. Nulo: é. */
export const jaSeSabe = (l: Linha, s: OQueSeSabe): JaSeSabe | null => (ehItem(l) ? (s.itens.get(String(l.conteudo.produtoId ?? ''))?.sabe ?? null) : null);
/** Alguém já cuida dela: o pedido de manutenção está aberto. */
export const jaSeCuida = (l: Linha, s: OQueSeSabe): boolean => ehAparelho(l) && s.emManutencao.has(refDoAparelho(oAparelho(l)));

const MIN = 60_000;
/** Ao abrir e ao fechar, liga-se e desliga-se aparelho: espera-se. */
const PERTO_DE_ABRIR_OU_FECHAR_MS = 10 * MIN;
/**
 * É hora de dizer isto a alguém? O item, com a loja aberta ou no horário comercial dela (dá tempo de religar antes de abrir). O totem e a TV, só com a loja
 * aberta. A campanha, no horário comercial. A loja sem horário cadastrado: o comercial.
 */
export function horaDeDizer(tipo: Linha['tipo'], s: OQueSeSabe, fuso: string | null, agora: Date): boolean {
  if (tipo === 'campanha.espera_aprovacao' || !s.relogio) return noHorarioDeGente(agora, fuso);
  const em = (ms: number): HoraDaLoja => horaDaLoja(s.relogio!, new Date(agora.getTime() + ms));
  if (em(0) === 'sem_horario') return noHorarioDeGente(agora, fuso) && !(tipo === 'cardapio.item_fora_do_ar' && s.ifoodEmPausa);
  if (tipo === 'cardapio.item_fora_do_ar') return !s.ifoodEmPausa && (em(0) === 'aberta' || noHorarioDeGente(agora, fuso));
  return [-PERTO_DE_ABRIR_OU_FECHAR_MS, 0, PERTO_DE_ABRIR_OU_FECHAR_MS].every((d) => em(d) === 'aberta');
}
