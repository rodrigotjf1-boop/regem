import { sql, type SQL } from 'drizzle-orm';
import { decifrar } from '../../common/cifra-segredo';
import { micros, STATUS_DO_TITULO } from '../contas-a-pagar/conta-agora';
import { centavos, inteiro, linhas, listaPg, type Executor } from '../contas-a-pagar/contas.comum';
import type { Identidade } from './agenda.regras';
import { lerGuia, type GuiaLida } from './guia.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE FICOU GRAVADO: a linha de cada obrigação (o que uma pessoa disse ou fez) e as guias dela, com a conta a pagar de cada uma. É a única
// leitura das duas tabelas: a lista, a gaveta e toda gravação, já com a linha travada, passam por aqui.

/** Quem fez e quando. */
export type Autor = { nome: string | null; em: string };
const autor = (nome: unknown, em: unknown): Autor | null => (em ? { nome: nome == null ? null : String(nome), em: new Date(em as string).toISOString() } : null);
const texto = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

export type LinhaGravada = Identidade & {
  id: string;
  /** "0" enquanto ninguém gravou nada nela: ela pode ter nascido só para a trilha apontar. */
  versao: string;
  lojaId: string | null;
  disse: 'confere' | 'outra_data' | 'nao_tem' | null;
  contadorData: string | null;
  contador: Autor | null;
  /** O líquido, o que a loja paga. */
  valorCentavos: number | null;
  brutaCentavos: number | null;
  valor: Autor | null;
  pagaEm: string | null;
  pagaCentavos: number | null;
  comprovanteRef: string | null;
  baixa: Autor | null;
  entregueEm: string | null;
  recibo: string | null;
  reciboRef: string | null;
  entrega: Autor | null;
  confirmadaEm: string | null;
};

/** As da empresa a partir de um ano, ou só estas. */
export async function lerLinhas(ex: Executor, tenantId: string, quais: { desdeOAno: number } | { estas: readonly Identidade[]; travar?: boolean }): Promise<LinhaGravada[]> {
  const de = (k: keyof Identidade): string => listaPg('estas' in quais ? quais.estas.map((o) => o[k]) : []);
  const filtro = 'estas' in quais
    ? sql`and (o.tipo, o.competencia, o.lugar) in (select * from unnest(${de('tipo')}::text[], ${de('competencia')}::text[], ${de('lugar')}::text[]))`
    : sql`and o.competencia >= ${String(quais.desdeOAno)}`;
  const r = linhas(
    await ex.execute(sql`
      select o.id::text as id, case when o.criado_em = o.updated_at then '0' else ${micros(sql`o.updated_at`)} end as versao, o.unidade_id::text as loja, o.tipo, o.competencia, o.lugar,
             o.contador_disse as disse, to_char(o.contador_data, 'YYYY-MM-DD') as "contadorData", o.contador_em as "contadorEm", o.contador_por_nome as "contadorPor",
             o.valor_centavos as valor, o.bruta_centavos as bruta, o.valor_em as "valorEm", o.valor_por_nome as "valorPor",
             to_char(o.paga_em, 'YYYY-MM-DD') as "pagaEm", o.paga_centavos as paga, o.comprovante_ref as comprovante, o.baixa_em as "baixaEm", o.baixa_por_nome as "baixaPor",
             to_char(o.entregue_em, 'YYYY-MM-DD') as "entregueEm", o.recibo, o.recibo_ref as "reciboRef", o.recibo_em as "reciboEm", o.recibo_por_nome as "reciboPor",
             to_char(o.confirmada_em, 'YYYY-MM-DD') as "confirmadaEm"
        from obrigacao o where o.tenant_id = ${tenantId}::uuid ${filtro}
       order by o.competencia, o.tipo, o.lugar ${'travar' in quais && quais.travar ? sql`for update` : sql``}`),
  );
  return r.map((l) => ({
    id: l.id, versao: String(l.versao), lojaId: l.loja ?? null, tipo: l.tipo, competencia: l.competencia, lugar: l.lugar,
    disse: l.disse ?? null, contadorData: texto(l.contadorData), contador: autor(l.contadorPor, l.contadorEm),
    valorCentavos: inteiro(l.valor), brutaCentavos: inteiro(l.bruta), valor: autor(l.valorPor, l.valorEm),
    pagaEm: texto(l.pagaEm), pagaCentavos: inteiro(l.paga), comprovanteRef: texto(l.comprovante), baixa: autor(l.baixaPor, l.baixaEm),
    entregueEm: texto(l.entregueEm), recibo: texto(l.recibo), reciboRef: texto(l.reciboRef), entrega: autor(l.reciboPor, l.reciboEm),
    confirmadaEm: texto(l.confirmadaEm),
  }));
}

/** Há alguma coisa gravada que a lista precisa mostrar, mesmo que a empresa não tenha mais esta obrigação. */
export const temMarca = (l: LinhaGravada): boolean =>
  l.pagaEm !== null || l.entregueEm !== null || l.confirmadaEm !== null || l.valorCentavos !== null || l.brutaCentavos !== null;

export type EstadoDaGuia =
  /** Está na agenda, à espera do presidente. */
  | 'chegou'
  /** Foi lançada, e a conferência de quem recebe a segurou em Contas a pagar: é de lá que se libera ou se descarta. */
  | 'segurada_nas_contas'
  | 'lancada' | 'paga' | 'descartada';

export type GuiaNaAgenda = {
  id: string;
  obrigacaoId: string;
  versao: string;
  agora: EstadoDaGuia;
  lida: GuiaLida;
  /** O Pix ou o código guardado não se lê mais: a guia tem de ser mandada de novo. */
  fechada: boolean;
  identidade: string;
  origem: 'digitada' | 'foto' | 'arquivo' | 'email';
  fotoRef: string | null;
  mandada: Autor | null;
  /** O contador confirmou o que não batia. */
  confirmada: Autor | null;
  lancada: Autor | null;
  contaId: string | null;
  tituloId: string | null;
  /** A loja da conta a pagar. Nula: ainda não há conta, ou ela foi lançada sem loja (a foto que o Mister lançou). */
  naContaLoja: string | null;
  /** O valor e o vencimento da conta a pagar: podem ter sido corrigidos lá. */
  naContaCentavos: number | null;
  naContaVence: string | null;
  pagaEm: string | null;
  pagaCentavos: number | null;
};

/**
 * O estado sai da CONTA, não do que a agenda gravou: a guia que ficou segurada em Contas a pagar e foi liberada lá aparece lançada, e a conta
 * descartada, desfeita ou cancelada lá devolve a guia à agenda.
 */
function estadoDaGuia(l: any): EstadoDaGuia {
  if (l.titulo) return l.tituloStatus === 'pago' ? 'paga' : 'lancada';
  if (l.situacao === 'descartada') return 'descartada';
  return l.conta && ['segurada', 'conferir'].includes(l.contaSituacao) ? 'segurada_nas_contas' : 'chegou';
}

/** O que está gravado volta a ser a guia lida, pela mesma porta: o segmento e o valor do código saem do código. */
function reler(l: any): { lida: GuiaLida; fechada: boolean } {
  const dita = { mes: texto(l.mes), documento: texto(l.documento), quemRecebe: texto(l.quemRecebe), vencimento: texto(l.vencimento), valorCentavos: inteiro(l.valor) };
  let copiaECola: string | null = null;
  try {
    copiaECola = l.pix ? decifrar(l.pix) : null;
  } catch {
    copiaECola = null;
  }
  const r = l.pix && !copiaECola ? null : lerGuia({ ...dita, linhaDigitavel: texto(l.linhaDigitavel), pixCopiaECola: copiaECola });
  if (r?.ok) return { lida: r.guia, fechada: false };
  // Uma guia que não se lê não derruba a lista: aparece com o que ela diz, sem nada que sirva para pagar.
  return { lida: { ...dita, codigoDeBarras: null, linhaDigitavel: null, segmento: null, pix: null, valorNoCodigo: null }, fechada: true };
}

/** As guias de umas obrigações, uma pelo id ou a de uma identidade. A que chegou primeiro vem antes. */
export async function lerGuias(ex: Executor, tenantId: string, quais: { obrigacoes: readonly string[] } | { id: string } | { identidade: string }): Promise<GuiaNaAgenda[]> {
  const filtro: SQL = 'obrigacoes' in quais ? sql`g.obrigacao_id = any(${listaPg(quais.obrigacoes)}::uuid[])` : 'id' in quais ? sql`g.id = ${quais.id}::uuid` : sql`g.identidade = ${quais.identidade}`;
  const r = linhas(
    await ex.execute(sql`
      select g.id::text as id, g.obrigacao_id::text as obrigacao, ${micros(sql`g.updated_at`)} as versao, g.situacao, g.origem, g.identidade, g.mes, g.documento, g.quem_recebe as "quemRecebe",
             to_char(g.vencimento, 'YYYY-MM-DD') as vencimento, g.valor_centavos as valor, g.linha_digitavel as "linhaDigitavel", g.pix, g.foto_ref as "fotoRef",
             g.mandada_em as "mandadaEm", g.mandada_por_nome as "mandadaPor", g.confirmada_em as "confirmadaEm", g.confirmada_por_nome as "confirmadaPor",
             coalesce(c.lancada_em, g.lancada_em) as "lancadaEm", coalesce(c.lancada_por_nome, g.lancada_por_nome) as "lancadaPor",
             c.id::text as conta, c.situacao as "contaSituacao", coalesce(c.unidade_id, t.unidade_id)::text as "contaLoja", t.id::text as titulo, t.valor as "tituloValor", to_char(t.vencimento, 'YYYY-MM-DD') as "tituloVence",
             case when t.id is not null then ${STATUS_DO_TITULO} end as "tituloStatus",
             p.centavos as pago, to_char(p.dia, 'YYYY-MM-DD') as "pagoEm"
        from obrigacao_guia g
        left join conta_pagar c on c.id = g.conta_id and c.tenant_id = g.tenant_id
        left join titulo_financeiro t on t.id = coalesce(c.titulo_id, g.titulo_id) and t.tenant_id = g.tenant_id and t.tipo = 'pagar' and t.status <> 'cancelado'
        left join lateral (
          select round(sum(b.valor) * 100)::bigint as centavos, max(b.data) as dia from lancamento_caixa b
           where b.tenant_id = g.tenant_id and b.titulo_id = t.id and b.tipo = 'saida' and b.estorno_de is null
             and not exists (select 1 from lancamento_caixa x where x.tenant_id = b.tenant_id and x.estorno_de = b.id)) p on true
       where g.tenant_id = ${tenantId}::uuid and ${filtro}
       order by g.mandada_em, g.id`),
  );
  return r.map((l) => {
    const agora = estadoDaGuia(l);
    return {
      id: l.id, obrigacaoId: l.obrigacao, versao: String(l.versao), agora, ...reler(l), identidade: l.identidade, origem: l.origem, fotoRef: texto(l.fotoRef),
      mandada: autor(l.mandadaPor, l.mandadaEm), confirmada: autor(l.confirmadaPor, l.confirmadaEm), lancada: agora === 'lancada' || agora === 'paga' ? autor(l.lancadaPor, l.lancadaEm) : null,
      contaId: texto(l.conta), tituloId: texto(l.titulo), naContaLoja: texto(l.contaLoja), naContaCentavos: l.titulo ? centavos(l.tituloValor) : null, naContaVence: l.titulo ? texto(l.tituloVence) : null,
      pagaEm: agora === 'paga' ? texto(l.pagoEm) : null, pagaCentavos: agora === 'paga' ? inteiro(l.pago) : null,
    };
  });
}
