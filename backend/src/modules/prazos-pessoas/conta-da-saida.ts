import { somarDias } from '../../common/data';
import {
  anosDeCasa, avos, diasEntre, licencaDoPai, margemDaDataBase, prazoDaRescisao, proximaDataBase, somarMeses, type DataBase, type PrazoDaRescisao,
} from './contas-dos-prazos';
import { periodoDeFerias, valorDasFerias } from './ferias';
import { diasDeAviso, FERIAS, type ChaveDaFonte } from './regras-dos-prazos';
import { diaBr, diaComSemana, plural } from './textos';

// ANTES DE DESLIGAR (DP-7): a conta de UMA pessoa, num dia, sem justa causa. É estimativa em centavos inteiros, e quem fecha é a
// contabilidade. Mostra o que pesa e quanto custa; não compara ninguém, não sugere quem sai e nunca vira lista. Sem banco e sem relógio.
//
// É a conta do script do protótipo (`saidaDe`), com o que ele deixou de lado por não aparecer no exemplo: mais de um período de férias em
// aberto, o período seguinte que o aviso alcança, o 13º do ano em que o contrato termina e o mês da admissão. O que não dá para calcular
// sai em `foraDaConta`, com o motivo: nunca vale zero.

export interface QuemSai {
  /** O primeiro nome, para a frase. */
  nome: string;
  admissao: string;
  /** Em centavos. Nulo: a loja ainda não informou, e a conta mostra só o que pesa. */
  salario: number | null;
  /** Quantos períodos de férias já foram tirados. Nulo: falta o dia das últimas férias. */
  tiradas: number | null;
  /** Do período em aberto mais antigo, quantos dias já foram tirados. */
  diasJaTirados: number;
  /** O último dia da parte da experiência em que ela está. Nulo no contrato sem prazo. */
  experienciaAte: string | null;
  /** O primeiro dia da licença do pai: o certo, senão o previsto. */
  licencaEm: string | null;
  /** "Tem proteção até": só a data, nunca o motivo (DP-8). */
  protegidaAte: string | null;
  /** Os dias de afastamento somados em 60, pela conta de hoje. */
  diasAfastada: number;
}

export interface RegrasDaLoja {
  dataBase: DataBase | null;
  /** A convenção conferida manda homologar quem tem mais de tantos anos de casa. Nulo: nenhuma diz isso. */
  homologaDepoisDe: number | null;
  /** Como a convenção é chamada na frase: "A convenção do Rio". */
  convencao: string;
  feriadosDaCidade: readonly string[];
}

export type ChaveDoItem =
  | 'dias' | 'aviso' | 'decimo' | 'ferias_vencidas' | 'ferias_atuais' | 'multa_fgts' | 'salario_da_data_base' | 'metade_do_prazo';
export interface ItemDaSaida {
  chave: ChaveDoItem;
  nome: string;
  nota: string;
  /** Centavos. */
  valor: number;
  fonte: ChaveDaFonte | null;
}

export type ChaveDoPeso = 'experiencia' | 'data_base' | 'protecao' | 'licenca' | 'homologacao' | 'afastamento';
export interface OQuePesa {
  chave: ChaveDoPeso;
  tom: 'crit' | 'warn' | 'info';
  titulo: string;
  texto: string;
  fonte: ChaveDaFonte | null;
}

export interface ContaDaSaida {
  dia: string;
  /** Dias de aviso prévio. Zero na experiência. */
  aviso: number;
  /** O dia em que o contrato termina, contando o aviso, mesmo pago e não trabalhado (DP-9). */
  fim: string;
  naExperiencia: boolean;
  resumo: string;
  pesa: OQuePesa[];
  itens: ItemDaSaida[];
  /** Nulo quando falta o salário. */
  total: number | null;
  rodape: string;
  /** O que não entrou na conta, com o motivo. */
  foraDaConta: string[];
  /** Quando a rescisão tem de estar paga. */
  pagar: PrazoDaRescisao;
  /** O primeiro dia em que a demissão deixa de custar o salário da data-base. Nulo quando ela não custa. */
  depois: string | null;
}

const dois = (n: number): string => String(n).padStart(2, '0');
const oMaior = (a: string, b: string): string => (a > b ? a : b);
const oMenor = (a: string, b: string): string => (a < b ? a : b);

/** Os doze avos do 13º no ano em que o contrato termina: cada mês com 15 dias ou mais. */
function mesesDoDecimo(admissao: string, fim: string): number {
  const ano = fim.slice(0, 4);
  let n = 0;
  for (let mes = 1; mes <= Number(fim.slice(5, 7)); mes++) {
    const primeiro = `${ano}-${dois(mes)}-01`;
    const de = oMaior(primeiro, admissao);
    const ate = oMenor(somarDias(somarMeses(primeiro, 1), -1), fim);
    if (ate >= de && diasEntre(de, ate) + 1 >= 15) n++;
  }
  return n;
}

/** 8% por mês, mais o do 13º (13/12), e 40% disso: 0,08 × 13/12 × 0,4 = 13/375. */
const quarentaPorCentoDoFgts = (salario: number, admissao: string, fim: string): number => Math.round((salario * avos(admissao, fim) * 13) / 375);
const SALDO_NA_CAIXA = 'Pelo salário de hoje. O saldo certo está na Caixa';

/** Os dias trabalhados no mês da saída: no mês da admissão, contam a partir dela. O mês tem 30 dias. */
const diasNoMes = (admissao: string, dia: string): number =>
  Math.min(30, diasEntre(oMaior(`${dia.slice(0, 7)}-01`, admissao), dia) + 1);

export function contaDaSaida(dia: string, hoje: string, p: QuemSai, loja: RegrasDaLoja): ContaDaSaida {
  const por = (d: string): string => diaComSemana(d, hoje);
  const naExperiencia = p.experienciaAte !== null && dia <= p.experienciaAte;
  const falta = p.experienciaAte === null ? 0 : Math.max(0, diasEntre(dia, p.experienciaAte));
  const anos = anosDeCasa(p.admissao, dia);
  const aviso = naExperiencia ? 0 : diasDeAviso(anos);
  const fim = somarDias(dia, aviso);
  const { salario } = p;

  const pesa: OQuePesa[] = [];
  const itens: ItemDaSaida[] = [];
  const foraDaConta: string[] = [];
  const somar = (chave: ChaveDoItem, nome: string, valor: number, nota: string, fonte: ChaveDaFonte | null = null): void => {
    if (salario !== null) itens.push({ chave, nome, valor, nota, fonte });
  };
  const sal = salario ?? 0;
  let depois: string | null = null;

  if (p.experienciaAte !== null) {
    pesa.push(
      falta
        ? {
            chave: 'experiencia', tom: 'warn', titulo: `Está em experiência até ${por(p.experienciaAte)}`,
            texto: 'Encerrar no dia não tem aviso nem os 40% do FGTS. Antes, a loja paga metade dos dias que faltam e os 40% do FGTS.', fonte: 'clt',
          }
        : {
            chave: 'experiencia', tom: 'info', titulo: `A experiência acaba em ${por(p.experienciaAte)}`,
            texto: 'Depois desse dia o contrato é normal, com aviso e os 40% do FGTS.', fonte: 'clt',
          },
    );
    if (falta) {
      somar('metade_do_prazo', 'Metade dos dias que faltam', Math.round((sal * falta) / 60), `${plural(falta, 'dia', 'dias')} até o fim`, 'clt');
      somar('multa_fgts', '40% do FGTS', quarentaPorCentoDoFgts(sal, p.admissao, fim), SALDO_NA_CAIXA, 'fgtsAntesDoFim');
    }
  }

  if (!naExperiencia) {
    const noMes = diasNoMes(p.admissao, dia);
    somar('dias', 'Dias trabalhados no mês', Math.round((sal * noMes) / 30), plural(noMes, 'dia', 'dias'));
    somar('aviso', 'Aviso prévio', Math.round((sal * aviso) / 30), `${aviso} dias: 30, mais 3 por ano de casa`, 'avisoPrevio');

    const treze = mesesDoDecimo(p.admissao, fim);
    somar('decimo', `13º de ${fim.slice(0, 4)}`, Math.round((sal * treze) / 12), `${treze}/12, contando o aviso`);
    if (fim.slice(0, 4) !== dia.slice(0, 4)) foraDaConta.push(`O 13º de ${dia.slice(0, 4)}: some se ainda não foi pago.`);

    if (p.tiradas === null) {
      foraDaConta.push(`As férias: falta o dia das últimas férias de ${p.nome}.`);
    } else {
      let n = p.tiradas;
      let tirados = p.diasJaTirados;
      let vencidas = 0;
      let abertos = 0;
      let emDobro = 0;
      for (; periodoDeFerias(p.admissao, n).fim <= dia; n++) {
        const dobro = periodoDeFerias(p.admissao, n).limite < dia;
        vencidas += valorDasFerias(sal, FERIAS.dias - tirados) * (dobro ? 2 : 1);
        abertos++;
        if (dobro) emDobro++;
        tirados = 0;
      }
      if (abertos) {
        const dobro = !emDobro ? '' : emDobro === abertos ? ', em dobro' : `. ${plural(emDobro, 'período em dobro', 'períodos em dobro')}`;
        const quantos = abertos > 1 ? `${abertos} períodos, com o terço` : 'Com o terço';
        somar('ferias_vencidas', 'Férias que já venceram', vencidas, `${quantos}${dobro}`, 'clt');
      }
      const atual = periodoDeFerias(p.admissao, n);
      const doAtual = Math.min(12, avos(atual.inicio, oMenor(fim, atual.fim)));
      const doSeguinte = fim > atual.fim ? avos(somarDias(atual.fim, 1), fim) : 0;
      const nota = doSeguinte ? `${doAtual}/12, e mais ${doSeguinte}/12 do período seguinte, com o terço` : `${doAtual}/12, com o terço`;
      somar('ferias_atuais', 'Férias do período atual', Math.round((sal * (doAtual + doSeguinte) * 4) / 36), nota, 'clt');
    }

    somar('multa_fgts', '40% do FGTS', quarentaPorCentoDoFgts(sal, p.admissao, fim), SALDO_NA_CAIXA, 'fgts');

    if (loja.dataBase) {
      const base = proximaDataBase(loja.dataBase, fim);
      const margem = margemDaDataBase(base);
      if (fim >= margem) {
        somar('salario_da_data_base', 'Um salário, por ser perto do reajuste', sal, `O contrato termina em ${diaBr(fim)}`, 'pertoDoReajuste');
        let x = dia;
        while (somarDias(x, diasDeAviso(anosDeCasa(p.admissao, x))) < base) x = somarDias(x, 1);
        depois = x;
        pesa.push({
          chave: 'data_base', tom: 'crit', titulo: 'O aviso termina perto do reajuste',
          texto: `Com ${aviso} dias de aviso, o contrato vai até ${por(fim)}. De ${diaBr(margem)} a ${diaBr(somarDias(base, -1))}, custa um salário a mais. Demitindo a partir de ${por(x)}, não custa, e a conta sai com o salário já reajustado.`,
          fonte: 'fimDoAviso',
        });
      }
    }
  }

  // A proteção vale também na experiência.
  if (p.licencaEm) {
    const l = licencaDoPai(p.licencaEm);
    if (fim >= l.inicio && dia <= l.protegeAte)
      pesa.push({
        chave: 'licenca', tom: 'crit',
        titulo: dia >= l.inicio ? `Não pode ser demitido até ${por(l.protegeAte)}` : 'O aviso entra na proteção',
        texto: `Tem proteção de ${diaBr(l.inicio)} a ${diaBr(l.protegeAte)}. Demitir sem justa causa nesse tempo pode custar o período em dobro. Fale com o advogado antes.`,
        fonte: 'licencaDoPai',
      });
  }
  if (p.protegidaAte && dia <= p.protegidaAte)
    pesa.push({
      chave: 'protecao', tom: 'crit', titulo: `Tem proteção até ${por(p.protegidaAte)}`,
      texto: 'Demitir sem justa causa antes disso pode custar caro. Fale com o advogado antes.', fonte: null,
    });
  if (!naExperiencia && loja.homologaDepoisDe !== null && anos >= loja.homologaDepoisDe)
    pesa.push({
      chave: 'homologacao', tom: 'info', titulo: 'A saída é homologada no sindicato',
      texto: `${plural(anos, 'ano', 'anos')} de casa. ${loja.convencao} pede ${loja.homologaDepoisDe > 0 ? `para quem tem mais de ${plural(loja.homologaDepoisDe, 'ano', 'anos')}` : 'em toda saída'}.`,
      fonte: null,
    });
  if (p.diasAfastada > 0)
    pesa.push({
      chave: 'afastamento', tom: 'warn', titulo: `Teve ${plural(p.diasAfastada, 'dia', 'dias')} de afastamento em 60`,
      texto: 'Confirme com a contabilidade se a pessoa tem alguma proteção.', fonte: null,
    });

  const pagar = prazoDaRescisao(dia, loja.feriadosDaCidade);
  return {
    dia, aviso, fim, naExperiencia, pesa, itens, foraDaConta, pagar, depois,
    resumo: naExperiencia ? 'Na experiência não há aviso prévio.' : `Aviso de ${aviso} dias. Trabalhado ou pago, o contrato termina em ${por(fim)}.`,
    total: salario === null ? null : itens.reduce((s, i) => s + i.valor, 0),
    rodape: naExperiencia
      ? `${falta ? 'Mais' : 'Só'} os dias trabalhados, o 13º e as férias do período. A contabilidade calcula.`
      : `Com o aviso pago, sem trabalhar. A rescisão sai em 10 dias: até ${por(pagar.prazo)}. O valor certo é o da contabilidade.`,
  };
}

/** O intermitente recebe férias, 13º e FGTS a cada dia trabalhado: a saída dele é pela média do que recebeu, e só a contabilidade tem. */
export const SAIDA_DO_INTERMITENTE =
  'Quem é intermitente recebe as férias e o 13º em cada dia trabalhado. A conta da saída é pela média do que já recebeu, e quem faz é a contabilidade.';
