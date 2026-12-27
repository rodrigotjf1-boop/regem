import { sql } from 'drizzle-orm';
import { oQueVale, semAPaginaDoAditivo, type PapelDoConjunto } from '../vencimentos/leitor/aditivo';
import type { CampoLido } from '../vencimentos/leitor/ficha';
import {
  comoAFrase, itensDaConvencao, pisoEspecialDe, resumoDaConvencao, soOQueAGerenciaVe, valoresDaConvencao, type ItemDaConvencao, type ItemDigitado, type ValoresDaConvencao,
} from './convencao';
import type { ConvencaoNaGaveta } from './gaveta-do-prazo';
import type { ConvencaoDosPrazos } from './linhas-dos-prazos';
import { linhas, listaPg, versaoDe, type Executor, type Visao } from './prazos-pessoas.comum';
import type { Lojas } from './prazos-pessoas.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONVENÇÕES GUARDADAS, com o que vale em cada uma. As cláusulas do papel vêm da ficha do leitor de documentos, com os aditivos por cima
// (a mesma junção de Vencimentos), e continuam aqui mesmo com o leitor desligado. As digitadas vêm da própria convenção.
//
// Só vale para as contas o que alguém CONFERIU como está agora: mudou uma cláusula depois, a data-base, a multa e a homologação somem das
// contas até a nova conferência. Quem pede sem `comValores` não recebe o piso, a multa nem nada escrito em reais.

export interface QuemFez {
  em: string;
  por: string | null;
  nome: string | null;
}
export interface ConvencaoLida {
  id: string;
  nome: string;
  papel: {
    id: string;
    nome: string;
    temArquivo: boolean;
    pdf: boolean;
    /** O leitor tirou as cláusulas dele. */
    lido: boolean;
    /** Chegou outro no lugar. */
    maisNovo: { id: string; nome: string } | null;
  } | null;
  itens: ItemDaConvencao[];
  digitados: ItemDigitado[];
  resumo: string;
  /** Quem conferiu o que está escrito AGORA. Nula: ninguém ainda, ou mudou depois. */
  conferida: QuemFez | null;
  mudouDepois: boolean;
  /** "A contabilidade confirmou que é esta." */
  confirmada: QuemFez | null;
  guardadaEm: string;
  /** Os ids das lojas que a seguem, na ordem do nome. */
  lojas: string[];
  valores: ValoresDaConvencao;
  versao: string;
}

const quemFez = (em: unknown, por: unknown, nome: unknown): QuemFez | null =>
  em ? { em: new Date(em as string).toISOString(), por: (por as string) ?? null, nome: (nome as string) ?? null } : null;

/** O que o papel e os aditivos dele dizem, por papel. */
async function lerFichas(ex: Executor, tenantId: string, papeis: readonly string[]): Promise<Map<string, CampoLido[]>> {
  const lidas = papeis.length
    ? linhas(
        await ex.execute(sql`
          select coalesce(f.aditivo_de, f.papel_id)::text as raiz, p.id::text as id, p.nome, f.campos
            from vencimento_ficha f
            join vencimento_papel p on p.id = f.papel_id and p.tenant_id = f.tenant_id and p.apagado_em is null
           where f.tenant_id = ${tenantId}::uuid and f.familia = 'convencao' and not f.suspeito
             and (f.papel_id = any(${listaPg(papeis)}::uuid[]) or f.aditivo_de = any(${listaPg(papeis)}::uuid[]))
           order by (f.aditivo_de is not null), p.criado_em, p.id`),
      )
    : [];
  const fichas = new Map<string, CampoLido[]>();
  for (const raiz of papeis) {
    const conjunto = lidas
      .filter((l) => l.raiz === raiz)
      .map((l): PapelDoConjunto => ({ id: l.id, nome: l.nome, campos: Array.isArray(l.campos) ? l.campos : [], venceEm: null, folgaDias: 0, perguntas: [], pedePor: [], datas: [] }));
    if (conjunto.length) fichas.set(raiz, semAPaginaDoAditivo(oQueVale('convencao', conjunto)));
  }
  return fichas;
}

/** Todas as guardadas pela empresa, da mais antiga à mais nova. `soEsta`: só ela. */
export async function lerConvencoes(ex: Executor, v: Pick<Visao, 'tenantId' | 'comValores'>, lojas: Pick<Lojas, 'todas'>, soEsta?: string): Promise<ConvencaoLida[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome, c.itens, to_char(c.guardada_em, 'YYYY-MM-DD') as guardada_em, c.atualizado_em,
             c.conferida_em, c.conferida_por::text as conferida_por, c.conferida_por_nome, c.conferida_resumo,
             c.confirmada_em, c.confirmada_por::text as confirmada_por, c.confirmada_por_nome,
             p.id::text as papel_id, p.nome as papel_nome, (p.arquivo_bytes is not null) as tem_arquivo, (p.arquivo_mime = 'application/pdf') as pdf,
             n.id::text as novo_id, n.nome as novo_nome,
             (select array_agg(l.unidade_id::text) from prazo_pessoa_convencao_loja l where l.convencao_id = c.id and l.tenant_id = c.tenant_id) as lojas
        from prazo_pessoa_convencao c
        left join vencimento_papel p on p.id = c.papel_id and p.tenant_id = c.tenant_id and p.tipo = 'convencao' and p.apagado_em is null
        left join lateral (
          select x.id, x.nome from vencimento_papel x
           where x.substitui_id = p.id and x.tenant_id = p.tenant_id and x.tipo = 'convencao' and x.apagado_em is null
           order by x.criado_em desc, x.id limit 1) n on true
       where c.tenant_id = ${v.tenantId}::uuid and c.apagada_em is null ${soEsta ? sql`and c.id = ${soEsta}::uuid` : sql``}
       order by c.criado_em, c.id`),
  );
  const fichas = await lerFichas(ex, v.tenantId, [...new Set(lidas.map((l) => l.papel_id).filter(Boolean) as string[])]);
  return lidas.map((l): ConvencaoLida => {
    const doPapel = l.papel_id ? (fichas.get(l.papel_id) ?? []) : [];
    const digitados: ItemDigitado[] = Array.isArray(l.itens) ? l.itens : [];
    const todos = itensDaConvencao(doPapel, digitados);
    const resumo = resumoDaConvencao(todos);
    const conferida = quemFez(l.conferida_em, l.conferida_por, l.conferida_por_nome);
    const vale = conferida !== null && l.conferida_resumo === resumo;
    const itens = v.comValores ? todos : soOQueAGerenciaVe(todos);
    const delas = lojas.todas.map((x) => x.id!).filter((id) => ((l.lojas as string[] | null) ?? []).includes(id));
    return {
      id: l.id, nome: l.nome,
      papel: l.papel_id
        ? {
            id: l.papel_id, nome: l.papel_nome, temArquivo: l.tem_arquivo === true, pdf: l.tem_arquivo === true && l.pdf === true, lido: doPapel.length > 0,
            maisNovo: l.novo_id ? { id: l.novo_id, nome: l.novo_nome } : null,
          }
        : null,
      itens, digitados: v.comValores ? digitados : [], resumo, conferida: vale ? conferida : null, mudouDepois: conferida !== null && !vale,
      confirmada: quemFez(l.confirmada_em, l.confirmada_por, l.confirmada_por_nome), guardadaEm: l.guardada_em, lojas: delas, valores: valoresDaConvencao(itens),
      versao: versaoDe([l.id, new Date(l.atualizado_em).toISOString(), l.papel_id, resumo, delas]),
    };
  });
}

/** Um papel de Vencimentos que pode ser o de uma convenção, com o que o leitor já tirou dele. */
export interface PapelDeConvencao {
  id: string;
  nome: string;
  temArquivo: boolean;
  /** A convenção guardada que já o usa. */
  de: string | null;
  itens: ItemDaConvencao[];
}
/** Os papéis de convenção guardados em Vencimentos, do mais novo ao mais velho. O aditivo não entra: ele vem junto com o papel dele. */
export async function lerPapeisDeConvencao(ex: Executor, tenantId: string): Promise<PapelDeConvencao[]> {
  const lidos = linhas(
    await ex.execute(sql`
      select p.id::text as id, p.nome, (p.arquivo_bytes is not null) as tem_arquivo, c.id::text as de
        from vencimento_papel p
        left join prazo_pessoa_convencao c on c.papel_id = p.id and c.tenant_id = p.tenant_id and c.apagada_em is null
       where p.tenant_id = ${tenantId}::uuid and p.tipo = 'convencao' and p.apagado_em is null
         and not exists (select 1 from vencimento_ficha f where f.papel_id = p.id and f.tenant_id = p.tenant_id and f.aditivo_de is not null)
       order by p.criado_em desc, p.id`),
  );
  const fichas = await lerFichas(ex, tenantId, lidos.map((l) => l.id as string));
  return lidos.map((l): PapelDeConvencao => ({ id: l.id, nome: l.nome, temArquivo: l.tem_arquivo === true, de: l.de ?? null, itens: itensDaConvencao(fichas.get(l.id) ?? [], []) }));
}

/** A convenção que uma loja segue. Quem não tem loja só tem a dele quando todas as lojas seguem a mesma. */
export function convencaoDaLoja(convencoes: readonly ConvencaoLida[], unidade: string | null, lojas: Pick<Lojas, 'todas'>): ConvencaoLida | null {
  if (unidade) return convencoes.find((c) => c.lojas.includes(unidade)) ?? null;
  return convencoes.find((c) => c.lojas.length > 0 && c.lojas.length === lojas.todas.length) ?? null;
}

/** O que a lista precisa dela. Sem a conferência, a data-base não vira prazo. */
export const paraALista = (c: ConvencaoLida, lojas: Pick<Lojas, 'todas'>): ConvencaoDosPrazos => ({
  id: c.id, nome: c.nome, dataBase: c.conferida ? c.valores.dataBase : null, desde: c.guardadaEm,
  lojas: lojas.todas.filter((l) => c.lojas.includes(l.id!)).map((l) => l.nome), lojasDaEmpresa: lojas.todas.length,
});

/** O que as frases da gaveta e da conta da saída dizem dela. Nula: não há, ou ninguém conferiu como está. */
export const paraAGaveta = (c: ConvencaoLida | null, piso: number | null = null): ConvencaoNaGaveta | null =>
  c?.conferida
    ? { nome: comoAFrase(c.nome), fim: c.valores.fim, pisoEspecial: pisoEspecialDe(c.valores, piso), multa: c.valores.multa, homologaDepoisDe: c.valores.homologaDepoisDe }
    : null;
