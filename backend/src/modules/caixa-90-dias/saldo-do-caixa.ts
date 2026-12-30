import { somarDias } from '../../common/data';
import { diaCurto } from '../../common/horario-da-data';
import { diasEntre } from '../../common/regras-escala';
import { lojasEscritas } from '../agenda-obrigacoes/agenda.textos';
import type { EmpresaDaAgenda } from '../agenda-obrigacoes/cadastro-da-agenda';
import { diaEscrito } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { buracos } from '../banco-repasses/banco-repasses.regras';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import type { ContaDoCaixa, LeituraDoCaixa } from '../mister/mister-caixa-banco';
import { passarAoBanco, semBanco } from '../perfil-cliente/calendario-regra';
import type { SaldoDoCaixa } from './e-se';

// DE ONDE SAI O SALDO (CX-2) — o do extrato de cada conta, com o dia dele; sem ele, o que a pessoa disse. O extrato velho, ou com um pedaço
// faltando, não começa a conta: um saldo que não é o de agora viraria "com folga" sem ser. Funções puras.

/** O saldo que a pessoa digitou, da empresa inteira. `quando`: o instante, para saber se veio um extrato depois. */
export type SaldoDigitado = { centavos: number; dia: string; quando: Date; quem: string };

/** O dia com banco antes daquele. A Quarta de Cinzas conta: o banco abre à tarde, e o extrato dela existe. */
function bancoAntesDe(dia: string): string {
  let d = somarDias(dia, -1);
  while (semBanco(d)) d = somarDias(d, -1);
  return d;
}
/** O último dia de banco, ou o de antes dele: na sexta, vale o de quarta em diante; na segunda, o de quinta. */
export const saldoServe = (em: string, hoje: string): boolean => em <= hoje && em >= bancoAntesDe(bancoAntesDe(hoje));

/** Um pedaço que falta mais atrás que isto não muda o que se diz de agora. */
const DIAS_SEM_FALHA = 28;
/** O arquivo costuma acabar antes do dia do saldo, no último dia que teve movimento. */
const FOLGA_DO_PERIODO = 7;

/**
 * O primeiro pedaço que falta no extrato, nas últimas 4 semanas que ele diz cobrir: os dias entre dois arquivos, ou o trecho sem nenhum
 * lançamento em que a loja vendeu (o banco cortou o arquivo). O extrato que só começa agora não tem falha: ainda não chegou lá.
 */
export function pedacoQueFalta(l: LeituraDoCaixa, conta: Pick<ContaDoCaixa, 'id' | 'unidadeId'>, saldoEm: string): { de: string; ate: string } | null {
  const periodos = l.periodos.filter((p) => p.contaId === conta.id);
  if (!periodos.length) return null;
  const [comecou] = periodos.map((p) => p.de).sort();
  const coberto = periodos.reduce((maior, p) => (p.ate > maior ? p.ate : maior), '');
  const ate = coberto < saldoEm ? coberto : saldoEm;
  const [, de] = [comecou, somarDias(saldoEm, 1 - DIAS_SEM_FALHA)].sort();
  const lancados = l.dias.filter((d) => d.contaId === conta.id && d.dia >= de && d.dia <= ate).map((d) => d.dia);
  const vendeu = (b: { de: string; ate: string }): boolean => l.vendas.some((v) => (v.unidadeId === null || v.unidadeId === conta.unidadeId) && v.dia >= b.de && v.dia <= b.ate);
  const faltam: { de: string; ate: string }[] = de > ate ? [] : buracos(lancados, de, ate).filter(vendeu);
  for (let d = de; d <= ate; d = somarDias(d, 1)) {
    if (semBanco(d) || periodos.some((p) => p.de <= d && d <= p.ate)) continue;
    const ultimo = faltam[faltam.length - 1];
    if (ultimo && passarAoBanco(somarDias(ultimo.ate, 1)) === d) ultimo.ate = d;
    else faltam.push({ de: d, ate: d });
  }
  if (diasEntre(ate, saldoEm) > FOLGA_DO_PERIODO) faltam.push({ de: somarDias(ate, 1), ate: saldoEm });
  return faltam.sort((a, b) => (a.de < b.de ? -1 : 1))[0] ?? null;
}

export type SaldoDeHoje = {
  /** Vazio: falta o saldo, e a conta não começa. */
  saldos: SaldoDoCaixa[];
  de: 'extrato' | 'digitado' | null;
  centavos: number;
  /** O dia do saldo mais antigo entre as contas. */
  em: string | null;
  digitado: SaldoDigitado | null;
  /** O que o extrato não tem, com o dia até onde ele vai. */
  faltam: string[];
  avisos: string[];
};

/** Cada empresa precisa de um extrato que sirva. O que a pessoa disse vale até o próximo extrato, que sempre vale mais. */
export function saldoDeHoje(o: {
  hoje: string; leitura: LeituraDoCaixa; empresas: readonly { escopo: string; lojas: readonly Pick<EmpresaDaAgenda['lojas'][number], 'id' | 'nome'>[] }[];
  digitado: SaldoDigitado | null; ultimaImportacao: Date | null;
}): SaldoDeHoje {
  const { hoje, leitura: l, empresas } = o;
  const saldos: SaldoDoCaixa[] = [];
  const faltam: string[] = [];
  const avisos: string[] = [];
  const contaDa = (lojaId: string): ContaDoCaixa | undefined => l.contas.find((c) => c.unidadeId === lojaId);
  for (const e of empresas) {
    const semConta = e.lojas.filter((x) => !contaDa(x.id));
    if (semConta.length === e.lojas.length) {
      if (e.lojas.length) faltam.push(`Ainda não há extrato do banco${empresas.length > 1 ? ` da ${e.escopo}` : ''}.`);
      continue;
    }
    const desta: { lojaId: string; centavos: number; em: string }[] = [];
    for (const loja of e.lojas) {
      const c = contaDa(loja.id);
      if (!c) continue;
      const nome = l.contas.length > 1 ? ` da ${deFora(loja.nome, 40)}` : '';
      if (c.saldoCentavos === null || !c.saldoEm) {
        faltam.push(`O último extrato${nome} não trouxe o saldo da conta.`);
        continue;
      }
      if (!saldoServe(c.saldoEm, hoje)) {
        faltam.push(`O último extrato${nome} é de ${diaEscrito(c.saldoEm)}.`);
        continue;
      }
      const pedaco = pedacoQueFalta(l, c, c.saldoEm);
      if (pedaco) {
        const dias = pedaco.de === pedaco.ate ? `falta o dia ${diaCurto(pedaco.de)}` : `faltam os dias ${diaCurto(pedaco.de)} a ${diaCurto(pedaco.ate)}`;
        faltam.push(`O extrato${nome} vai até ${diaCurto(somarDias(pedaco.de, -1))}: ${dias}.`);
        continue;
      }
      desta.push({ lojaId: loja.id, centavos: c.saldoCentavos, em: c.saldoEm });
    }
    // A loja sem conta própria recebe na da empresa: na de saldo mais antigo, que é a que ainda não viu o dinheiro dela.
    const [maisAntiga] = [...desta].sort((a, b) => (a.em < b.em ? -1 : a.em > b.em ? 1 : 0));
    for (const s of desta) saldos.push({ lojas: [s.lojaId, ...(s === maisAntiga ? semConta.map((x) => x.id) : [])], centavos: s.centavos, em: s.em });
    if (semConta.length) avisos.push(`Não há extrato de ${lojasEscritas(semConta.map((x) => x.nome))}: se ${semConta.length > 1 ? 'elas têm' : 'ela tem'} conta própria no banco, o dinheiro que está lá não entrou na conta.`);
  }

  const temExtrato = !faltam.length && saldos.length > 0;
  const dito = o.digitado && saldoServe(o.digitado.dia, hoje) ? o.digitado : null;
  if (dito && (!temExtrato || !o.ultimaImportacao || dito.quando > o.ultimaImportacao))
    return { saldos: [{ lojas: null, centavos: dito.centavos, em: dito.dia }], de: 'digitado', centavos: dito.centavos, em: dito.dia, digitado: dito, faltam: [], avisos: faltam };
  if (!temExtrato) return { saldos: [], de: null, centavos: 0, em: null, digitado: null, faltam, avisos: [] };
  return { saldos, de: 'extrato', centavos: saldos.reduce((s, x) => s + x.centavos, 0), em: saldos.map((s) => s.em).sort()[0], digitado: null, faltam: [], avisos };
}
