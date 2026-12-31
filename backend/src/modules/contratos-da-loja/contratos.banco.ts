import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja, hojeISO } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { lojasVisiveis } from '../contas-a-pagar/contas.comum';
import type { LeitorService } from '../vencimentos/leitor/leitor.service';
import { semOsAditivos } from '../vencimentos/leitor/leitor.sql';
import { ehPresidente, linhas, listaPg, type Executor } from './contratos.comum';
import { gerenteVeOContrato } from './contratos.regras';
import { montarContrato, SEM_PAPEL, type Contrato, type LinhaDoContrato, type PapelLigado } from './data-que-vale';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CONTRATOS, LIDOS DO BANCO: as linhas daqui, cada uma com o papel de Vencimentos em uso (o mais novo, quando ele foi renovado) e os aditivos
// dele, e o aluguel e o seguro que só existem lá. Quem diz o que vale é `montarContrato`; quem o gerente vê, `gerenteVeOContrato`: o que não é dele
// nem sai daqui.

export const TODAS_AS_LOJAS = 'Todas as lojas';
export interface LojaDoContrato {
  id: string;
  nome: string;
  fuso: string | null;
  hoje: string;
}
/** As lojas que a pessoa vê, com o dia de hoje de cada uma. */
export async function lojasDaPessoa(ex: Executor, user: Pick<AuthUser, 'tenantId' | 'categoria'>, unidade: string | null, agora = new Date()): Promise<LojaDoContrato[]> {
  return (await lojasVisiveis(ex, user, unidade)).map((l) => ({ ...l, hoje: dataNoFusoDaLoja(agora, fusoValido(l.fuso)) }));
}

/** Os tipos de papel de Vencimentos que são contrato mesmo sem ninguém abrir esta parte. */
const TIPOS_QUE_JA_SAO = sql.raw(`('aluguel', 'seguro')`);

/** O papel de cada contrato e os que o renovaram, do mais antigo para o mais novo (`n`). Sessenta renovações é mais do que um contrato tem. */
const cadeiaDosPapeis = (tenantId: string, quais: SQL): SQL => sql`
  cadeia (contrato_id, papel_id, encerrado_em, n) as (
    select c.id, c.papel_id, c.encerrado_em, 0 from contrato_loja c where c.tenant_id = ${tenantId}::uuid and c.papel_id is not null ${quais}
    union all
    select k.contrato_id, v.id, k.encerrado_em, k.n + 1 from cadeia k join vencimento_papel v on v.substitui_id = k.papel_id and v.tenant_id = ${tenantId}::uuid
     where k.n < 60)`;

const doBanco = (l: any): LinhaDoContrato => ({
  id: l.id, lojaId: l.lojaId ?? null, tipo: l.tipo, ramo: l.ramo ?? null, nome: String(l.nome), comQuem: l.comQuem ?? null, papelId: l.papelId ?? null, fornecedorId: l.fornecedorId ?? null,
  valorCentavos: l.valorCentavos === null ? null : Number(l.valorCentavos), diaDoMes: l.diaDoMes === null ? null : Number(l.diaDoMes), comecaEm: l.comecaEm ?? null, acabaEm: l.acabaEm ?? null,
  conferidoEm: l.conferidoEm ? new Date(l.conferidoEm).toISOString() : null, conferidoPorNome: l.conferidoPorNome ?? null, papelFim: l.papelFim ?? null, certificadoAte: l.certificadoAte ?? null,
  dados: l.dados ?? {}, versao: Number(l.versao), encerradoEm: l.encerradoEm ? new Date(l.encerradoEm).toISOString() : null,
});

export interface OQueLer {
  /** Só este. */
  id?: string;
  /** Também os que já acabaram para a loja. */
  comEncerrados?: boolean;
}

/** Os contratos que a pessoa vê. O presidente vê sempre os que valem para todas as lojas, também com uma loja escolhida no alto da tela. */
export async function lerContratos(ex: Executor, leitor: Pick<LeitorService, 'conjuntos'>, user: AuthUser, lojas: readonly LojaDoContrato[], o: OQueLer = {}): Promise<Contrato[]> {
  if (!lojas.length) return [];
  const { tenantId } = user;
  const presidente = ehPresidente(user);
  const ids = listaPg(lojas.map((l) => l.id));
  const umSo = o.id ? sql`and c.id = ${o.id}::uuid` : sql``;
  const daLista = sql`and (c.unidade_id = any(${ids}::uuid[]) ${presidente ? sql`or c.unidade_id is null` : sql``}) ${umSo} ${o.comEncerrados ? sql`` : sql`and c.encerrado_em is null`}`;
  const cruas = linhas(
    await ex.execute(sql`
      with recursive ${cadeiaDosPapeis(tenantId, daLista)}
      select c.id::text as id, c.unidade_id::text as "lojaId", c.tipo, c.ramo, c.nome, coalesce(c.com_quem, f.nome) as "comQuem", c.papel_id::text as "papelId", f.id::text as "fornecedorId",
             c.valor_centavos as "valorCentavos", c.dia_do_mes as "diaDoMes", c.comeca_em::text as "comecaEm", c.acaba_em::text as "acabaEm", c.conferido_em as "conferidoEm",
             c.conferido_por_nome as "conferidoPorNome", c.papel_fim::text as "papelFim", c.certificado_ate::text as "certificadoAte", c.dados, c.versao, c.encerrado_em as "encerradoEm",
             (select p.id::text from cadeia k join vencimento_papel p on p.id = k.papel_id and p.tenant_id = c.tenant_id
               where k.contrato_id = c.id and p.apagado_em is null and p.substituido_em is null order by k.n desc limit 1) as "emUso"
        from contrato_loja c left join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id and f.deleted_at is null
       where c.tenant_id = ${tenantId}::uuid ${daLista}
       order by c.criado_em, c.id`),
  );
  const minhas = cruas.map((l) => ({ linha: doBanco(l), emUso: (l.emUso ?? null) as string | null })).filter(({ linha }) => presidente || gerenteVeOContrato(linha));
  // O aluguel e o seguro guardados em Vencimentos que ainda não têm linha aqui. São só do presidente, como lá.
  const soLa: string[] = presidente
    ? linhas(
        await ex.execute(sql`
          with recursive ${cadeiaDosPapeis(tenantId, sql``)}
          select p.id::text as id from vencimento_papel p
           where p.tenant_id = ${tenantId}::uuid and p.unidade_id = any(${ids}::uuid[]) and p.tipo in ${TIPOS_QUE_JA_SAO} and p.situacao = 'guardado'
             and p.apagado_em is null and p.substituido_em is null ${o.id ? sql`and p.id = ${o.id}::uuid` : sql``} ${semOsAditivos}
             and not exists (select 1 from vencimento_ficha s where s.papel_id = p.id and s.tenant_id = p.tenant_id and s.suspeito)
             and not exists (select 1 from cadeia k where k.papel_id = p.id and (k.encerrado_em is null or p.criado_em <= k.encerrado_em))
             and not exists (select 1 from contrato_loja c where c.id = p.id and c.tenant_id = p.tenant_id)
           order by p.criado_em, p.id`),
      ).map((l) => String(l.id))
    : [];
  const papeis = await lerPapeis(ex, leitor, user, [...minhas.map((x) => x.emUso).filter((x): x is string => !!x), ...soLa]);
  const onde = (lojaId: string | null) => {
    const l = lojas.find((x) => x.id === lojaId);
    return { loja: l?.nome ?? TODAS_AS_LOJAS, hoje: l?.hoje ?? hojeISO() };
  };
  const paraQuemVe = (c: Contrato): Contrato => (presidente ? c : semOQueEDoPresidente(c));
  return [
    ...minhas.map(({ linha, emUso }) => paraQuemVe(montarContrato(linha, (emUso && papeis.get(emUso)) || null, onde(linha.lojaId)))),
    ...soLa.flatMap((id) => {
      const p = papeis.get(id);
      return p ? [montarContrato(null, p, onde(p.lojaId))] : [];
    }),
  ];
}

/** O contrato como o gerente o recebe: sem valor nenhum, e sem o papel, que é do presidente. Tudo o que se mostra a ele parte daqui (CX-13). */
export const semOQueEDoPresidente = (c: Contrato): Contrato => ({
  ...c, valorCentavos: null, diaDoMes: null, pagaAte: null, papel: null, doPapel: SEM_PAPEL, dados: { ...(c.dados.sobre ? { sobre: c.dados.sobre } : {}), ...(c.dados.onde ? { onde: c.dados.onde } : {}) },
});

/**
 * Os papéis em uso, cada um com os aditivos dele. A data de um contrato é uma só para quem quer que olhe: por isso ela se lê aqui pela régua do
 * presidente, e quem monta a gaveta do gerente não mostra nada do papel.
 */
async function lerPapeis(ex: Executor, leitor: Pick<LeitorService, 'conjuntos'>, user: AuthUser, ids: readonly string[]): Promise<Map<string, PapelLigado>> {
  const de = new Map<string, PapelLigado>();
  if (!ids.length) return de;
  const lidos = linhas(
    await ex.execute(sql`
      select p.id::text as id, p.tipo, p.nome, p.unidade_id::text as "lojaId", p.arquivo_bytes is not null as "temArquivo", p.criado_em as "guardadoEm", p.criado_por_nome as "guardadoPor", u.timezone as fuso
        from vencimento_papel p join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id
       where p.tenant_id = ${user.tenantId}::uuid and p.id = any(${listaPg(ids)}::uuid[])`),
  );
  const conjuntos = await leitor.conjuntos({ ...user, categoria: 'presidente' }, ids, hojeISO(), ex);
  for (const l of lidos) {
    const conjunto = conjuntos.get(l.id);
    if (conjunto)
      de.set(l.id, {
        id: l.id, tipo: l.tipo, nome: String(l.nome), lojaId: l.lojaId, temArquivo: !!l.temArquivo, guardadoEm: dataNoFusoDaLoja(new Date(l.guardadoEm), fusoValido(l.fuso)),
        guardadoPor: l.guardadoPor ?? null, conjunto,
      });
  }
  return de;
}

// ─── O que cada contrato tem a mais ────────────────────────────────────────────────────

export interface Reajuste {
  id: string;
  mes: string;
  baseCentavos: number;
  veioCentavos: number;
  certoCentavos: number;
  indice: string;
  indiceCentesimos: number;
  indiceMes: string;
  fonte: string;
}
/** O boleto conferido mais novo de cada contrato. */
export async function lerReajustes(ex: Executor, tenantId: string, contratos: readonly string[]): Promise<Map<string, Reajuste>> {
  if (!contratos.length) return new Map();
  const r = linhas(
    await ex.execute(sql`
      select distinct on (contrato_id) contrato_id::text as contrato, id::text as id, mes::text as mes, base_centavos as "baseCentavos", veio_centavos as "veioCentavos", certo_centavos as "certoCentavos",
             indice, indice_centesimos as "indiceCentesimos", indice_mes::text as "indiceMes", fonte
        from contrato_loja_reajuste where tenant_id = ${tenantId}::uuid and contrato_id = any(${listaPg(contratos)}::uuid[]) and desfeito_em is null
       order by contrato_id, mes desc`),
  );
  return new Map(
    r.map(({ contrato, ...l }) => [
      contrato,
      { ...l, baseCentavos: Number(l.baseCentavos), veioCentavos: Number(l.veioCentavos), certoCentavos: Number(l.certoCentavos), indiceCentesimos: Number(l.indiceCentesimos) } as Reajuste,
    ]),
  );
}

export interface QuedaLida {
  id: string;
  dia: string;
  das: string;
  ate: string;
}
/**
 * As vezes em que o servidor da loja ficou sem internet desde aquele dia (mig 659), que ninguém anotou neste contrato: a pessoa só confirma. Fica de
 * fora a que já foi anotada ou tirada (o id é o mesmo), a que cai dentro de uma anotada à mão, a de menos de um minuto e a de mais de um dia, que a
 * anotação não diz. O computador que desligou não é queda da internet.
 */
export async function lerQuedasVistas(ex: Executor, tenantId: string, contratoId: string, loja: { id: string; fuso: string | null }, de: string): Promise<QuedaLida[]> {
  const fuso = fusoValido(loja.fuso);
  return linhas(
    await ex.execute(sql`
      select v.id::text as id, v.ini::date::text as dia, to_char(v.ini, 'HH24:MI') as das, to_char(v.fim, 'HH24:MI') as ate
        from (select q.id, q.caiu_em at time zone ${fuso}::text as ini, q.voltou_em at time zone ${fuso}::text as fim
                from lucro_internet_queda q
               where q.tenant_id = ${tenantId}::uuid and q.unidade_id = ${loja.id}::uuid and q.conclusao = 'internet'
                 and q.caiu_em >= ${de}::date::timestamp at time zone ${fuso}::text and q.voltou_em - q.caiu_em < interval '1 day') v
       where to_char(v.ini, 'HH24:MI') <> to_char(v.fim, 'HH24:MI')
         and not exists (
               select 1 from contrato_loja_queda a
                where a.tenant_id = ${tenantId}::uuid and a.contrato_id = ${contratoId}::uuid
                  and (a.id = v.id or (a.tirada_em is null and a.dia + a.das < v.fim and a.dia + a.ate + case when a.ate <= a.das then interval '1 day' else interval '0' end > v.ini)))
       order by v.ini, v.id limit 60`),
  ) as QuedaLida[];
}
/** As quedas da internet entre dois dias (os dois contam), na ordem em que aconteceram. */
export async function lerQuedas(ex: Executor, tenantId: string, contratoId: string, de: string, ate: string): Promise<QuedaLida[]> {
  return linhas(
    await ex.execute(sql`
      select id::text as id, dia::text as dia, to_char(das, 'HH24:MI') as das, to_char(ate, 'HH24:MI') as ate from contrato_loja_queda
       where tenant_id = ${tenantId}::uuid and contrato_id = ${contratoId}::uuid and tirada_em is null and dia between ${de}::date and ${ate}::date
       order by dia, das, id`),
  ) as QuedaLida[];
}
