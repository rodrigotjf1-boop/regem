import { somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { JANELA_DA_SOMA, somaDos60, ultimoDia, type Periodo } from '../ponto/afastamento';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { anteciparAoBanco, quintoDiaUtil } from './dia-de-banco';
import { ANTES_DA_DATA_BASE, CORRIGIR_FOLHA_ANTES, diasDaLicencaDoPai, EXPERIENCIA_DECIDIR_ANTES, LICENCA_DO_PAI, RESCISAO } from './regras-dos-prazos';

// AS CONTAS DOS PRAZOS DAS PESSOAS, sem banco e sem relógio: quem chama diz o dia da loja. Datas em AAAA-MM-DD, dias inteiros. A prova é o
// script do protótipo: as mesmas pessoas, no mesmo dia, dão as mesmas datas (`contas-dos-prazos.spec.ts`). As férias têm arquivo próprio
// (`ferias.ts`), e a saída também (`conta-da-saida.ts`).

export { somarDias, somarMeses, diasEntre };

/** Quantos meses inteiros vão de `de` até `ate`, contando o dia `ate`: 01/03 a 31/12 são 10. */
export function mesesCompletos(de: string, ate: string): number {
  if (ate < de) return 0;
  // Por baixo, pelos meses do calendário; o ajuste é de um ou dois passos, nunca uma volta por mês de casa.
  let n = Math.max(0, (Number(ate.slice(0, 4)) - Number(de.slice(0, 4))) * 12 + Number(ate.slice(5, 7)) - Number(de.slice(5, 7)) - 1);
  while (somarMeses(de, n + 1) <= somarDias(ate, 1)) n++;
  return n;
}

/** Os doze avos de `de` a `ate`: cada mês inteiro, e mais um se sobram 15 dias ou mais. */
export function avos(de: string, ate: string): number {
  if (ate < de) return 0;
  const n = mesesCompletos(de, ate);
  return n + (diasEntre(somarMeses(de, n), ate) + 1 >= 15 ? 1 : 0);
}

/** Os anos de casa completos no dia: o aniversário da admissão já conta. */
export function anosDeCasa(admissao: string, dia: string): number {
  let n = Math.max(0, Number(dia.slice(0, 4)) - Number(admissao.slice(0, 4)) - 1);
  while (somarMeses(admissao, 12 * (n + 1)) <= dia) n++;
  return n;
}

// ─── Experiência ─────────────────────────────────────────────────────────────

/** Até quando decidir: três dias antes do fim de cada parte, para dar tempo de preparar e assinar o papel. */
export const decidirAExperienciaAte = (fim: string): string => somarDias(fim, -EXPERIENCIA_DECIDIR_ANTES);

// ─── Rescisão ────────────────────────────────────────────────────────────────

export interface PrazoDaRescisao {
  /** 10 dias corridos depois do último dia de trabalho. */
  prazo: string;
  /** O último dia com banco, com dois dias de folga. */
  seguro: string;
}
export function prazoDaRescisao(ultimoDiaDeTrabalho: string, feriadosDaCidade: readonly string[] = []): PrazoDaRescisao {
  const prazo = somarDias(ultimoDiaDeTrabalho, RESCISAO.dias);
  return { prazo, seguro: anteciparAoBanco(somarDias(prazo, -RESCISAO.folga), feriadosDaCidade) };
}

// ─── Afastamentos que se somam ───────────────────────────────────────────────

export interface SomaDosAfastamentos {
  /** Os que entram na soma de hoje, do mais antigo ao mais novo. */
  quais: Periodo[];
  dias: number;
  /** Até este dia, um novo afastamento ainda soma todos eles inteiros dentro dos 60 dias. */
  ate: string;
  /** O dia em que o mais antigo deixa de contar. */
  sai: string;
}

/**
 * A soma de hoje, pela mesma conta de quem anota um afastamento (`somaDos60`): os que já terminaram há até 60 dias, e o que está correndo.
 * O que está marcado para depois de hoje ainda não entra. Nula quando não há nenhum.
 */
export function afastamentosDeHoje(todos: readonly Periodo[], hoje: string): SomaDosAfastamentos | null {
  const comecados = todos.filter((p) => p.primeiroDia <= hoje);
  const correndo = comecados.filter((p) => ultimoDia(p) >= hoje).sort((a, b) => b.primeiroDia.localeCompare(a.primeiroDia))[0];
  const alvo: Periodo = correndo ?? { primeiroDia: hoje, dias: 0 };
  const { dias } = somaDos60(alvo, comecados);
  const inicio = somarDias(alvo.primeiroDia, -JANELA_DA_SOMA);
  const quais = comecados
    .filter((p) => p === correndo || (ultimoDia(p) < alvo.primeiroDia && ultimoDia(p) >= inicio))
    .sort((a, b) => a.primeiroDia.localeCompare(b.primeiroDia));
  if (!quais.length) return null;
  const inteiros = somarDias(quais[0].primeiroDia, JANELA_DA_SOMA);
  const emParte = somarDias(ultimoDia(quais[0]), JANELA_DA_SOMA);
  return { quais, dias, ate: inteiros >= hoje ? inteiros : emParte, sai: somarDias(emParte, 1) };
}

// ─── Licença do pai ──────────────────────────────────────────────────────────

export interface LicencaDoPai {
  dias: number;
  inicio: string;
  fim: string;
  /** Sem demissão sem justa causa até aqui. */
  protegeAte: string;
  /** O último dia seguro para cobrir os turnos dele. */
  cobrirAte: string;
}
export function licencaDoPai(nascimento: string): LicencaDoPai {
  const dias = diasDaLicencaDoPai(nascimento);
  const fim = somarDias(nascimento, dias - 1);
  return {
    dias,
    inicio: nascimento,
    fim,
    protegeAte: somarMeses(fim, LICENCA_DO_PAI.mesesDeProtecao),
    cobrirAte: somarDias(nascimento, -LICENCA_DO_PAI.cobrirAntes),
  };
}

// ─── Data-base e folha ───────────────────────────────────────────────────────

/** O dia e o mês em que os salários da categoria são reajustados. */
export interface DataBase {
  dia: number;
  mes: number;
}

const dois = (n: number): string => String(n).padStart(2, '0');

/** A primeira data-base DEPOIS de `dia` (nunca ele mesmo): no próprio dia, o salário novo já vale. */
export function proximaDataBase(base: DataBase, dia: string): string {
  const doAno = (ano: number): string => {
    // 29/02 não existe em todo ano: vale o último dia de fevereiro.
    const ultimo = new Date(Date.UTC(ano, base.mes, 0)).getUTCDate();
    return `${ano}-${dois(base.mes)}-${dois(Math.min(base.dia, ultimo))}`;
  };
  const ano = Number(dia.slice(0, 4));
  return doAno(ano) > dia ? doAno(ano) : doAno(ano + 1);
}

/** O primeiro dos 30 dias em que um contrato que termina custa um salário a mais. */
export const margemDaDataBase = (dataBase: string): string => somarDias(dataBase, -ANTES_DA_DATA_BASE);

export interface PagamentoDoSalario {
  /** O 5º dia útil: o dia do pagamento. */
  dia: string;
  /** O último dia do mês que este pagamento paga. */
  doMes: string;
  /** O último dia seguro para corrigir a folha. */
  seguro: string;
}
/** O próximo pagamento de salário a partir de `hoje` (ele mesmo, se for hoje). */
export function proximoPagamento(hoje: string, feriadosDaCidade: readonly string[] = []): PagamentoDoSalario {
  const [ano, mes] = hoje.split('-').map(Number);
  let dia = quintoDiaUtil(ano, mes, feriadosDaCidade);
  if (dia < hoje) dia = mes === 12 ? quintoDiaUtil(ano + 1, 1, feriadosDaCidade) : quintoDiaUtil(ano, mes + 1, feriadosDaCidade);
  return {
    dia,
    doMes: somarDias(`${dia.slice(0, 7)}-01`, -1),
    seguro: anteciparAoBanco(somarDias(dia, -CORRIGIR_FOLHA_ANTES), feriadosDaCidade),
  };
}

/** Quanto falta por mês para o piso, em centavos, e desde quando: o começo do piso ou o dia em que a pessoa entrou, o que for depois. */
export interface AbaixoDoPiso {
  porMes: number;
  desde: string;
  meses: number;
  total: number;
}
export function abaixoDoPiso(p: { salario: number; piso: number; pisoDesde: string; admissao: string | null; ate: string }): AbaixoDoPiso | null {
  const porMes = p.piso - p.salario;
  if (porMes <= 0) return null;
  const desde = p.admissao && p.admissao > p.pisoDesde ? p.admissao : p.pisoDesde;
  const meses = mesesCompletos(desde, p.ate);
  return { porMes, desde, meses, total: porMes * meses };
}
