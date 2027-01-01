import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { gastosDaFrase } from '../../entregador-de-fora/para-a-frase';
import { ehTipo, type Tipo } from './catalogo';
import { hojeNa, linhas, listaPg, sqlInstante, turnosAbertos, type Executor, type Loja } from './comum';
import { estaViva, situacaoDe, type Fim, type Situacao, type SituacaoDoUso, type UsoParaContar } from './contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA das autorizações: as linhas do banco viram o que `contas.ts` entende. A tela, a rotina, a reserva e o aviso passam por aqui.

export interface Autorizacao {
  id: string;
  raizId: string;
  tipo: Tipo;
  /** As da frase, pela ordem do cadastro, menos as que saíram do Regem. */
  lojas: Loja[];
  /** Em quais delas alguém já parou. */
  fora: string[];
  limite: number;
  /** Até quanto cada um. Nulo nos tipos sem valor. */
  valorCentavos: number | null;
  dias: number;
  de: string;
  ate: string;
  frase: string;
  fica: string;
  marca: string;
  porta: number;
  assinadaPor: string;
  assinadaEm: string;
  fim: Fim | null;
  fimEm: string | null;
  fimPor: string | null;
  fimMotivo: string | null;
  versao: number;
  /** A mais nova da história dela: as de antes deram lugar. */
  ultima: boolean;
  situacao: Situacao;
}
/** As lojas em que ela ainda vale. */
export const lojasDela = (a: Pick<Autorizacao, 'lojas' | 'fora'>): Loja[] => a.lojas.filter((l) => !a.fora.includes(l.id));

export interface Uso extends UsoParaContar {
  id: string;
  autorizacaoId: string;
  raizId: string;
  tipo: Tipo;
  unidadeId: string;
  fato: string;
  oQue: string;
  dados: Record<string, any>;
  situacao: SituacaoDoUso;
  resultado: string | null;
  propostaId: string | null;
  pedidoPlanoId: string | null;
  em: string;
  fechadoEm: string | null;
  naoEraPorque: string | null;
  naoEraEm: string | null;
}

export type QuaisLer = {
  /** Só estas. */
  ids?: readonly string[];
  /** Todas da mesma história. */
  raiz?: string;
  tipo?: Tipo;
  /** Só as que ninguém encerrou (a que venceu ainda vem: quem diz é a conta). */
  semFim?: boolean;
  /** Trava as linhas: a reserva e a última conferência leem e gravam em cima. */
  travar?: boolean;
};

/** As autorizações da empresa, com a situação de agora. A de um tipo que o código não conhece mais não vem. */
export async function lerAutorizacoes(ex: Executor, tenantId: string, lojas: readonly Loja[], agora: Date, q: QuaisLer = {}): Promise<Autorizacao[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select a.id::text as id, a.raiz_id::text as "raizId", a.tipo, a.lojas::text[] as lojas, a.limite, a.valor_centavos as "valorCentavos", a.dias, to_char(a.de, 'YYYY-MM-DD') as de, to_char(a.ate, 'YYYY-MM-DD') as ate,
             a.frase, a.fica, a.marca, a.porta, a.assinada_por::text as "assinadaPor", ${sqlInstante(sql`a.assinada_em`)} as "assinadaEm", a.fim, ${sqlInstante(sql`a.fim_em`)} as "fimEm",
             a.fim_por::text as "fimPor", a.fim_motivo as "fimMotivo", a.versao,
             not exists (select 1 from mister_autorizacao n where n.tenant_id = a.tenant_id and n.raiz_id = a.raiz_id and n.assinada_em > a.assinada_em) as ultima,
             array(select f.unidade_id::text from mister_autorizacao_fora f where f.autorizacao_id = a.id) as fora
        from mister_autorizacao a
       where a.tenant_id = ${tenantId}::uuid
         ${q.ids ? sql`and a.id = any(${listaPg(q.ids)}::uuid[])` : sql``} ${q.raiz ? sql`and a.raiz_id = ${q.raiz}::uuid` : sql``} ${q.tipo ? sql`and a.tipo = ${q.tipo}` : sql``} ${q.semFim ? sql`and a.fim is null` : sql``}
       order by a.assinada_em desc, a.id ${q.travar ? sql`for update of a` : sql``}`),
  ).filter((l) => ehTipo(l.tipo));
  if (!lidas.length) return [];
  const turnos = await turnosAbertos(ex, tenantId, lojas);
  return lidas.map((l) => {
    const dela = lojas.filter((x) => l.lojas.includes(x.id));
    return { ...l, valorCentavos: l.valorCentavos === null ? null : Number(l.valorCentavos), lojas: dela, situacao: situacaoEm(l, dela.filter((x) => !l.fora.includes(x.id)), turnos, agora, lojas) };
  });
}

/** Ela vale enquanto valer em alguma das lojas: cada uma tem o seu relógio e o seu turno. */
function situacaoEm(a: { ate: string; fim: Fim | null }, dela: readonly Loja[], turnos: Map<string, string>, agora: Date, todas: readonly Loja[]): Situacao {
  const olha = dela.length ? dela : todas.slice(0, 1);
  const cada = olha.map((l) => situacaoDe(a, hojeNa(l, agora), turnos.get(l.id) ?? null));
  return cada.find(estaViva) ?? cada[0] ?? situacaoDe(a, hojeNa({ fuso: null }, agora));
}

/** Desde quando os usos interessam: o mês passado inteiro, ou desde a assinatura mais antiga que ainda aparece. */
const DIAS_DE_USO = 95;

/** Os usos dessas histórias, do mais novo ao mais velho. */
export async function lerUsos(ex: Executor, tenantId: string, raizes: readonly string[], hoje: string): Promise<Uso[]> {
  if (!raizes.length) return [];
  const usos: Uso[] = linhas(
    await ex.execute(sql`
      select u.id::text as id, u.autorizacao_id::text as "autorizacaoId", u.raiz_id::text as "raizId", u.tipo, u.unidade_id::text as "unidadeId", u.fato, u.o_que as "oQue", u.dados,
             u.situacao, u.resultado, u.proposta_id::text as "propostaId", u.pedido_plano_id::text as "pedidoPlanoId", to_char(u.dia, 'YYYY-MM-DD') as dia,
             ${sqlInstante(sql`coalesce(u.saiu_em, u.criado_em)`)} as em, ${sqlInstante(sql`u.fechado_em`)} as "fechadoEm",
             u.nao_era is not null as "naoEra", u.nao_era as "naoEraPorque", ${sqlInstante(sql`u.nao_era_em`)} as "naoEraEm"
        from mister_autorizacao_uso u
       where u.tenant_id = ${tenantId}::uuid and u.raiz_id = any(${listaPg(raizes)}::uuid[]) and u.dia >= ${somarDias(hoje, -DIAS_DE_USO)}::date
       order by u.ordem desc`),
  );
  // O que gasta conta pelo que custou de verdade: a corrida que não foi cobrada devolve o lugar. A que ainda não saiu conta pelo preço aprovado.
  const queGastam = usos.filter((u) => u.tipo === 'de_fora');
  if (!queGastam.length) return usos;
  const custou = await gastosDaFrase(ex, tenantId, queGastam.map((u) => u.id));
  return usos.map((u) => (u.tipo === 'de_fora' ? { ...u, centavos: custou.get(u.id) ?? Number(u.dados.centavos ?? 0) } : u));
}

/** A loja em que alguém parou uma que vale em mais: quem, quando e por quê. */
export interface Fora {
  autorizacaoId: string;
  unidadeId: string;
  por: string;
  motivo: string | null;
  em: string;
}
export async function lerForas(ex: Executor, tenantId: string, autorizacoes: readonly string[]): Promise<Fora[]> {
  if (!autorizacoes.length) return [];
  return linhas(
    await ex.execute(sql`
      select f.autorizacao_id::text as "autorizacaoId", f.unidade_id::text as "unidadeId", f.saiu_por::text as por, f.motivo, ${sqlInstante(sql`f.saiu_em`)} as em
        from mister_autorizacao_fora f where f.tenant_id = ${tenantId}::uuid and f.autorizacao_id = any(${listaPg(autorizacoes)}::uuid[]) order by f.saiu_em desc`),
  );
}

/** Quem é quem, para "assinou" e "parou": o nome do cadastro, também de quem já saiu. */
export async function nomesDe(ex: Executor, tenantId: string, ids: readonly (string | null)[]): Promise<Map<string, { nome: string; nivel: string | null }>> {
  const quais = [...new Set(ids.filter((x): x is string => !!x))];
  if (!quais.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome, coalesce(p.nivel, f.categoria::text) as nivel from colaborador c
        left join funcao f on f.id = c.funcao_id left join perfil_acesso p on p.id = c.perfil_acesso_id
       where c.tenant_id = ${tenantId}::uuid and c.id = any(${listaPg(quais)}::uuid[])`),
  );
  return new Map(lidos.map((l) => [l.id, { nome: String(l.nome ?? ''), nivel: l.nivel ?? null }]));
}
