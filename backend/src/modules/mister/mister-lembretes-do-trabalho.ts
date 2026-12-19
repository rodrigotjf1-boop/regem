import { dataNoFuso, horaNoFuso, somarDias } from '../../common/data';
import { feriadosNacionais } from '../perfil-cliente/calendario-regra';
import type { Situacao } from './mister-avisos.regras';

// OS DOIS LEMBRETES DO TRABALHO (C6 do AG0; levantamento "áreas esquecidas" do hub, 4.40 e 4.16). Não pedem dado novo: só a
// data. Os dois nascem DESLIGADOS (a regra do custo mínimo: fora das 24 horas, o aviso do Mister vai pelo modelo pago da
// Meta) — a empresa liga em Mister › Avisos e relatórios › "Pessoas e ponto". Texto fixo, sem IA, sem link e sem dado de
// pessoa. O Regem nunca abre a caixa do governo nem o portal: só lembra (abrir vale como "recebi" — é da pessoa).
//
// 1) A caixa do fiscal do trabalho (Domicílio Eletrônico Trabalhista, DET): toda segunda, às 9h da loja. O que chega lá vale
//    como lido em 15 dias, mesmo sem abrir (Ministério do Trabalho, "Utilização do DET"). Fica aberto até as 9h da quarta (a
//    segunda sem a rodada ainda avisa na terça) e fecha calado.
// 2) O repasse do consignado dos empregados (Crédito do Trabalhador): nos dias 10, 15 e 18, às 9h da loja, até o prazo —
//    dia 20, ou o dia útil antes dele (FGTS Digital, perguntas frequentes: "vencem até o dia 20 do mês seguinte à competência";
//    não sendo dia útil, antecipa). Descontar e não repassar dá multa de 30% sobre o retido (Lei 15.179/2025, art. 3º). Um
//    aviso por mês; os dias 15 e 18 são lembretes do mesmo aviso (o marco). Fecha calado depois do prazo.

/** A hora da loja em que os dois lembretes abrem. */
export const HORA_DOS_LEMBRETES_DO_TRABALHO = 9;
/** Os dias do mês em que o consignado avisa (o primeiro abre, os outros lembram). */
export const MARCOS_DO_CONSIGNADO = [10, 15, 18] as const;
/** O dia do repasse do consignado (com o FGTS); não sendo dia útil, antecipa. */
export const DIA_DO_REPASSE = 20;

const diaDaSemana = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const NOME_DO_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const NOME_DO_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** O "hoje" dos lembretes: o dia da loja, ou o anterior antes das 9h (nada sai de madrugada). */
function diaDoLembrete(agora: Date): string {
  const hoje = dataNoFuso(agora);
  return Number(horaNoFuso(agora).slice(0, 2)) < HORA_DOS_LEMBRETES_DO_TRABALHO ? somarDias(hoje, -1) : hoje;
}

/** A segunda-feira da semana do aviso do DET, quando ele vale (de segunda às 9h até quarta às 9h); fora disso, `null`. */
export function semanaDoDet(agora: Date): string | null {
  const dia = diaDoLembrete(agora);
  const semana = diaDaSemana(dia);
  if (semana === 1) return dia;
  if (semana === 2) return somarDias(dia, -1);
  return null;
}

/** É dia útil (nem sábado, nem domingo, nem feriado nacional por lei)? */
function ehDiaUtil(d: string): boolean {
  const semana = diaDaSemana(d);
  if (semana === 0 || semana === 6) return false;
  return !feriadosNacionais(Number(d.slice(0, 4))).some((f) => f.dia === d);
}

/** O prazo do repasse do consignado no mês (`AAAA-MM`): o dia 20, ou o último dia útil antes dele. */
export function prazoDoRepasse(mes: string): string {
  let d = `${mes}-${String(DIA_DO_REPASSE).padStart(2, '0')}`;
  while (!ehDiaUtil(d)) d = somarDias(d, -1);
  return d;
}

export interface MarcoDoConsignado {
  /** O mês do prazo (`AAAA-MM`): a chave do aviso. */
  mes: string;
  /** O mês da folha em que a parcela foi descontada (`AAAA-MM`): o anterior. */
  competencia: string;
  prazo: string;
  /** 10, 15 ou 18: o dia que abriu ou que lembra. */
  marco: number;
}

/** O consignado agora: do dia 10 às 9h até o fim do dia do prazo; fora disso, `null`. */
export function marcoDoConsignado(agora: Date): MarcoDoConsignado | null {
  const hoje = dataNoFuso(agora);
  const dia = diaDoLembrete(agora);
  const mes = hoje.slice(0, 7);
  // Antes das 9h do dia 1 o "dia do lembrete" é o do mês anterior — já passado do prazo: fora.
  if (dia.slice(0, 7) !== mes) return null;
  const prazo = prazoDoRepasse(mes);
  if (hoje > prazo) return null;
  const n = Number(dia.slice(8, 10));
  const marco = [...MARCOS_DO_CONSIGNADO].reverse().find((m) => n >= m);
  if (!marco) return null;
  const [ano, m] = mes.split('-').map(Number);
  const competencia = m === 1 ? `${ano - 1}-12` : `${ano}-${String(m - 1).padStart(2, '0')}`;
  return { mes, competencia, prazo, marco };
}

const porExtenso = (d: string) => `${NOME_DO_DIA[diaDaSemana(d)]}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** O aviso do DET da semana (a chave é a segunda-feira: um por semana, sem lembrete). */
export function situacaoDoDet(tenantId: string, semana: string): Situacao {
  return {
    tenantId,
    unidadeId: null,
    tipo: 'det_semanal',
    chave: `det:${semana}`,
    titulo: 'Olhe a caixa do fiscal do trabalho (DET)',
    detalhe:
      'O Ministério do Trabalho fala com a empresa pelo Domicílio Eletrônico Trabalhista, no gov.br. O que chega lá vale como lido em 15 dias, mesmo sem abrir, e o prazo para responder começa a correr. Se a contabilidade cuida da caixa, confirme com ela.',
    dados: { semana },
  };
}

/** O aviso do consignado do mês (a chave é o mês; os dias 15 e 18 lembram pelo marco). O título leva a DATA do prazo. */
export function situacaoDoConsignado(tenantId: string, c: MarcoDoConsignado): Situacao {
  const folha = NOME_DO_MES[Number(c.competencia.slice(5, 7)) - 1];
  return {
    tenantId,
    unidadeId: null,
    tipo: 'consignado_do_mes',
    chave: `consignado:${c.mes}`,
    titulo: `Consignado dos empregados: o repasse vence ${porExtenso(c.prazo)}`,
    detalhe: `Se algum empregado pegou o empréstimo consignado pela Carteira de Trabalho Digital (Crédito do Trabalhador), a parcela descontada na folha de ${folha} é paga na guia do FGTS Digital até ${c.prazo.slice(8, 10)}/${c.prazo.slice(5, 7)}. Confira no Portal Emprega Brasil, no gov.br, ou com a contabilidade. Descontar e não repassar dá multa de 30% sobre o valor retido.`,
    dados: { marco: c.marco, mes: c.mes, competencia: c.competencia, prazo: c.prazo },
  };
}
