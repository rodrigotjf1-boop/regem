import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { faixasUsadas, inssDaConta, irAConfirmar, MULTA_TEM_INSS, tabelaDoInss, TABELAS_DO_INSS, type TabelaDoInss } from '../../common/inss-do-mes';
import { iso, linhas, type ContaLida } from './conta-lida';
import { abaixoDoMinimo, inssDaGaveta, nomeDoMes, textoDoIr, type ContaAntes, type InssDaGaveta } from './textos-da-conta';
import { valeDaConta } from './vale-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PRÉVIA DO PAGAMENTO (frente 3 da contratação, fase 8, CI-3): o INSS pelo acumulado do mês e o líquido de uma conta. UMA função
// para a tela (a gaveta, o diálogo) e para a gravação, que refaz a prévia DENTRO da transação, depois da trava do mês da pessoa,
// e compara com o que a tela viu (V74, V111, V141).
//
// A competência é o mês do PAGAMENTO no fuso da loja ("com base nos valores pagos no período mensal", CLT, art. 452-A §8º)
// [confirmar com a contabilidade]; o acumulado é da pessoa na EMPRESA inteira (o mesmo empregador) [confirmar]. A multa do
// desmarcar não entra no INSS nem no imposto de renda (`MULTA_TEM_INSS`).

export interface PreviaDoPagamento {
  competencia: string;
  mes: string;
  contasAntes: Array<{ dia: string; brutoCentavos: number; inssCentavos: number }>;
  brutoDoMesCentavos: number;
  inssDoMesCentavos: number;
  faixas: string;
  retidoAntesCentavos: number;
  inssCentavos: number;
  liquidoCentavos: number;
  fgtsCentavos: number;
  /** As contas já pagas no mês que esta prévia viu: se outra entrar no meio, a gravação recusa. */
  marcaDoMes: string;
  ir: { aConfirmar: boolean; texto: string };
  tabela: { ano: number; daCompetencia: boolean };
  abaixoDoMinimo: boolean;
  /** O desconto do vale-transporte deste turno (mig 600): já fora do líquido. */
  vale: { valeCentavos: number | null; percentual: number; baseCentavos: number; descontoCentavos: number };
}

/** A prévia com o que só o servidor usa (o dia inteiro de cada conta e a tabela). */
export interface PreviaInterna extends PreviaDoPagamento {
  antes: Array<ContaAntes & { id: string }>;
  tabelaUsada: TabelaDoInss;
}

/** "2027-01-01" do dia do pagamento. */
export const competenciaDoDia = (dia: string): string => `${dia.slice(0, 7)}-01`;

/** As contas do tipo turno já pagas da pessoa na competência (a empresa inteira), fora a própria, na ordem do turno. */
async function contasPagasNoMes(
  exec: any,
  c: Pick<ContaLida, 'id' | 'tenantId' | 'colaboradorId'>,
  competencia: string,
  antesDe: Date | null,
): Promise<PreviaInterna['antes']> {
  return linhas(
    await exec.execute(sql`
      select cd.id::text as id, to_char(cd.data, 'YYYY-MM-DD') as data, cd.bruto_centavos, cd.inss_centavos, ${iso('cd.paga_em')} as paga_em
        from conta_do_dia cd
       where cd.tenant_id = ${c.tenantId}::uuid and cd.colaborador_id = ${c.colaboradorId}::uuid
         and cd.competencia_inss = ${competencia}::date and cd.situacao in ('paga', 'recibo_confirmado') and cd.tipo = 'turno'
         and cd.id is distinct from ${c.id}::uuid
         ${antesDe ? sql`and cd.paga_em < ${antesDe.toISOString()}::timestamptz` : sql``}
       order by cd.data, cd.id`),
  ).map((x) => ({ id: String(x.id), data: String(x.data), brutoCentavos: Number(x.bruto_centavos ?? 0), inssCentavos: Number(x.inss_centavos ?? 0) }));
}

/** 16 letras do sha256 da competência e das contas que entraram na soma (pelo id, com o INSS de cada uma). */
export function marcaDoMes(competencia: string, antes: Array<{ id: string; inssCentavos: number }>): string {
  const ids = [...antes].sort((a, b) => (a.id < b.id ? -1 : 1)).map((x) => `${x.id}:${x.inssCentavos}`);
  return createHash('sha256').update(`${competencia}|${ids.join(',')}`).digest('hex').slice(0, 16);
}

const soma = (xs: number[]): number => xs.reduce((s, x) => s + x, 0);
const diaMes = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export async function previaDoPagamento(exec: any, c: ContaLida, competencia: string): Promise<PreviaInterna> {
  const { tabela, daCompetencia } = tabelaDoInss(competencia);
  const daMulta = c.tipo === 'multa' && !MULTA_TEM_INSS;
  const antes = daMulta ? [] : await contasPagasNoMes(exec, c, competencia, null);
  const bruto = c.brutoCentavos ?? 0;
  const retidoAntes = soma(antes.map((x) => x.inssCentavos));
  const r = daMulta
    ? { brutoDoMes: bruto, inssDoMes: 0, inss: 0 }
    : inssDaConta({ brutoAntes: soma(antes.map((x) => x.brutoCentavos)), retidoAntes, bruto, tabela });
  const aConfirmar = !daMulta && irAConfirmar(r.brutoDoMes);
  // O vale vem da mesma conta lida (na gravação, a lida DEPOIS da trava): a tela e o lançamento descontam o mesmo (V74).
  const v = valeDaConta(c);
  return {
    competencia,
    mes: nomeDoMes(competencia),
    contasAntes: antes.map((x) => ({ dia: diaMes(x.data), brutoCentavos: x.brutoCentavos, inssCentavos: x.inssCentavos })),
    brutoDoMesCentavos: r.brutoDoMes,
    inssDoMesCentavos: r.inssDoMes,
    faixas: faixasUsadas(r.brutoDoMes, tabela),
    retidoAntesCentavos: retidoAntes,
    inssCentavos: r.inss,
    liquidoCentavos: bruto - r.inss - v.descontoCentavos,
    fgtsCentavos: c.fgtsCentavos ?? 0,
    marcaDoMes: marcaDoMes(competencia, antes),
    ir: { aConfirmar, texto: textoDoIr(aConfirmar, competencia, r.brutoDoMes) },
    tabela: { ano: tabela.ano, daCompetencia },
    abaixoDoMinimo: !daMulta && abaixoDoMinimo(r.brutoDoMes, competencia),
    vale: { valeCentavos: v.valeCentavos, percentual: v.percentual, baseCentavos: v.baseCentavos, descontoCentavos: v.descontoCentavos },
    antes,
    tabelaUsada: tabela,
  };
}

/** A prévia como sai para a tela (só os campos do contrato). */
export function previaPublica(p: PreviaInterna): PreviaDoPagamento {
  const { antes: _a, tabelaUsada: _t, ...resto } = p;
  return resto;
}

/** O bloco do INSS de uma conta ainda não paga, pela prévia. */
export function inssDaPrevia(c: ContaLida, p: PreviaInterna): InssDaGaveta {
  return inssDaGaveta({
    competencia: p.competencia,
    antes: p.antes,
    data: c.data,
    bruto: c.brutoCentavos ?? 0,
    brutoDoMes: p.brutoDoMesCentavos,
    inssDoMes: p.inssDoMesCentavos,
    retidoAntes: p.retidoAntesCentavos,
    inss: p.inssCentavos,
    tabela: p.tabelaUsada,
    daCompetencia: p.tabela.daCompetencia,
    irAConfirmar: p.ir.aConfirmar,
    nome: c.nome,
    sexo: c.sexo,
  });
}

/** O bloco do INSS da conta paga: os valores congelados no lançamento, com as contas que já estavam pagas antes dela. */
export async function inssCongelado(exec: any, c: ContaLida): Promise<InssDaGaveta> {
  const competencia = c.competencia ?? competenciaDoDia(c.data);
  const tabela = TABELAS_DO_INSS.find((t) => String(t.ano) === c.tabelaInss) ?? tabelaDoInss(competencia).tabela;
  const brutoDoMes = c.brutoMesCentavos ?? c.brutoCentavos ?? 0;
  return inssDaGaveta({
    competencia,
    antes: await contasPagasNoMes(exec, c, competencia, c.pagaEm),
    data: c.data,
    bruto: c.brutoCentavos ?? 0,
    brutoDoMes,
    inssDoMes: c.inssMesCentavos ?? 0,
    retidoAntes: c.retidoAntesCentavos ?? 0,
    inss: c.inssCentavos ?? 0,
    tabela,
    daCompetencia: tabela.ano === Number(competencia.slice(0, 4)),
    irAConfirmar: c.irAConfirmar === true,
    nome: c.nome,
    sexo: c.sexo,
  });
}
