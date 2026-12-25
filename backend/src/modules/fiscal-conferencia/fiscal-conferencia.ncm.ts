import { sql, type SQL } from 'drizzle-orm';
import type { Codigos } from '../../common/codigos-fiscais';
import { hojeNaUf, ncmsFaltando, versaoVigente, type VersaoIbpt } from '../fiscal/ibpt/ibpt-tabela';
import { linhas, recusa, type Executor } from './fiscal-conferencia.comum';
import type { Contexto } from './fiscal-conferencia.regras';
import { ncmComPontos } from './fiscal-conferencia.textos';

// A TABELA DO NCM na conferência: conferir se o código existe e ajudar a escolher. A tabela é a do IBPT que a nuvem já guarda (mig
// 291); a descrição, a do mesmo arquivo (`fiscal_ncm`, mig 614). O Regem não escolhe o NCM de ninguém: mostra os que a casa já usa e
// o texto oficial.

/** Quantos códigos a busca devolve. */
export const MAX_DA_BUSCA = 20;

/** A tabela em vigor num dos estados das lojas. O NCM é o mesmo no país inteiro: vale a primeira que houver. */
async function tabelaEmVigor(ex: Executor, contextos: Contexto[], agora: Date): Promise<VersaoIbpt | null> {
  for (const uf of new Set(contextos.flatMap((c) => (c.uf ? [c.uf] : [])))) {
    const versao = await versaoVigente(ex, uf, hojeNaUf(uf, agora));
    if (versao) return versao;
  }
  return null;
}

/** Os NCM que uma mudança traz e o produto ainda não tem: só eles são conferidos na tabela. */
export const ncmsNovos = (alvos: { p: { codigos: Codigos }; para: Partial<Codigos> | null }[]): string[] => [
  ...new Set(alvos.flatMap(({ p, para }) => (para?.ncm && para.ncm !== p.codigos.ncm ? [para.ncm] : []))),
];

/** Recusa o NCM que não está na tabela em vigor. Sem tabela no estado das lojas, não há com o que conferir: passa. */
export async function exigirNcmDaTabela(ex: Executor, contextos: Contexto[], ncms: string[], agora: Date): Promise<void> {
  if (!ncms.length) return;
  const tabela = await tabelaEmVigor(ex, contextos, agora);
  const [fora] = tabela ? await ncmsFaltando(ex, tabela.id, ncms) : [];
  if (fora)
    throw recusa(
      `O NCM ${ncmComPontos(fora)} não está na tabela em vigor. Confira o número; se ele é novo, mude no cadastro do produto.`,
      'NCM_FORA_DA_TABELA', { ncm: fora },
    );
}

const COM_ACENTO = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const SEM_ACENTO = 'aaaaaeeeeiiiiooooouuuucn';
/** Minúsculas e sem acento, no banco. As maiúsculas acentuadas entram na lista: no banco em C, o `lower` não as muda. */
const limpo = (coluna: SQL) =>
  sql`translate(lower(${coluna}), ${COM_ACENTO + COM_ACENTO.toUpperCase()}, ${SEM_ACENTO + SEM_ACENTO})`;

const palavras = (busca: string): string[] =>
  busca.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length > 1).slice(0, 6);

export type NcmAchado = {
  ncm: string;
  /** "2106.90.90". */
  escrito: string;
  /** O texto da tabela oficial; `null` enquanto a DMS não mandar o arquivo de novo. */
  descricao: string | null;
  /** Um produto da casa que já usa este código, e quantos usam. */
  exemplo: string | null;
  quantos: number;
};

/**
 * Os códigos para a pessoa escolher: primeiro os que os produtos da casa já usam (os da mesma categoria na frente), depois os da
 * tabela oficial. Com número, procura pelo começo do código; com texto, pela descrição e pelo nome do produto. Sem busca, só os da casa.
 */
export async function buscarNcm(
  ex: Executor, tenantId: string, contextos: Contexto[], q: { busca: string; produtoId: string | null }, agora: Date,
) {
  const digitos = /^[\d.\s-]+$/.test(q.busca) ? q.busca.replace(/\D/g, '') : '';
  const termos = digitos ? [] : palavras(q.busca);
  const tudo = !q.busca.trim();
  const temBusca = !!digitos || termos.length > 0;
  const casa = (texto: SQL, ncm: SQL): SQL =>
    digitos ? sql`${ncm} like ${`${digitos}%`}` : sql.join(termos.map((t) => sql`${limpo(texto)} like ${`%${t}%`}`), sql` and `);

  const daCasa = !tudo && !temBusca ? [] : linhas(await ex.execute(sql`
    with usados as (
      select regexp_replace(coalesce(p.ncm, ''), '\\D', '', 'g') as ncm, p.id, p.nome,
             coalesce(p.categoria_id = (select a.categoria_id from produto a
                                         where a.tenant_id = ${tenantId}::uuid and a.id = ${q.produtoId}::uuid), false) as da_categoria
        from produto p
       where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.ativo and p.id is distinct from ${q.produtoId}::uuid
    )
    select u.ncm, max(n.descricao) as descricao, count(*)::int as quantos,
           (array_agg(u.nome order by u.da_categoria desc, u.nome collate "C", u.id))[1] as exemplo
      from usados u left join fiscal_ncm n on n.ncm = u.ncm
     where length(u.ncm) = 8 ${temBusca ? sql`and ${casa(sql`(coalesce(n.descricao, '') || ' ' || u.nome)`, sql`u.ncm`)}` : sql``}
     group by u.ncm
     order by bool_or(u.da_categoria) desc, count(*) desc, u.ncm
     limit ${MAX_DA_BUSCA + 1}`));

  const tabela = await tabelaEmVigor(ex, contextos, agora);
  const [{ tem: temDescricoes }] = linhas(await ex.execute(sql`select exists (select 1 from fiscal_ncm) as tem`));
  const emVigor = (ncm: SQL) =>
    tabela ? sql`and exists (select 1 from ibpt_aliquota a where a.versao_id = ${tabela.id}::uuid and a.ncm = ${ncm} and a.ex = '')` : sql``;
  let daTabela: { ncm: string; descricao: string | null }[] = [];
  if (temBusca && temDescricoes)
    daTabela = linhas(await ex.execute(sql`
      select n.ncm, n.descricao from fiscal_ncm n
       where ${casa(sql`n.descricao`, sql`n.ncm`)} ${emVigor(sql`n.ncm`)}
       order by (${limpo(sql`n.descricao`)} like ${`${termos[0] ?? ''}%`}) desc, length(n.descricao), n.ncm
       limit ${MAX_DA_BUSCA + 1}`));
  else if (digitos && tabela)
    daTabela = linhas(await ex.execute(sql`
      select a.ncm, null as descricao from ibpt_aliquota a
       where a.versao_id = ${tabela.id}::uuid and a.ex = '' and length(a.ncm) = 8 and a.ncm like ${`${digitos}%`}
       order by a.ncm limit ${MAX_DA_BUSCA + 1}`));

  const usados = new Set(daCasa.map((c) => c.ncm));
  const itens: NcmAchado[] = [
    ...daCasa.map((c) => ({ ncm: c.ncm, descricao: c.descricao ?? null, exemplo: String(c.exemplo), quantos: Number(c.quantos) })),
    ...daTabela.filter((t) => !usados.has(t.ncm)).map((t) => ({ ncm: t.ncm, descricao: t.descricao ?? null, exemplo: null, quantos: 0 })),
  ].map((i) => ({ ...i, escrito: ncmComPontos(i.ncm) }));
  return {
    itens: itens.slice(0, MAX_DA_BUSCA),
    temMais: itens.length > MAX_DA_BUSCA,
    /** `false` = a DMS ainda não mandou as descrições: a busca por texto só acha o que a casa já usa. */
    temDescricoes: !!temDescricoes,
    /** A tabela que confere o código: a versão e até quando vale. */
    tabela: tabela ? { versao: tabela.versao, ate: tabela.vigenciaFim } : null,
  };
}
