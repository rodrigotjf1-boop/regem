import { contasConferidasLigada } from '../../../common/contas-conferidas';
import { somarDias } from '../../../common/data';
import { ContasLeituraService } from '../../contas-a-pagar/contas-leitura.service';
import { FinanceiroService } from '../../financeiro/financeiro.service';
import { completar, diaDe, naData, nomeCurto, plural, reaisDe, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/financeiro';
const VAZIO = completar('Nenhuma conta a pagar lançada', 'Lançar uma conta', TELA);
/** O máximo de contas que a lista do Financeiro devolve de uma vez. */
const NA_LISTA = 500;

interface Conta { nome: string; vencimento: string; centavos: number | null }

/** O que vence logo, igual com a conferência ligada ou desligada. `inteira`: a lista trouxe todas, e a soma pode ser dita. */
function dasQueVencem(c: ContextoDoQuadro, contas: readonly Conta[], quantas: number, inteira: boolean): Parte {
  const [amanha, ate] = [somarDias(c.hoje, 1), somarDias(c.hoje, 7)];
  const logo = contas.filter((x) => x.vencimento >= c.hoje && x.vencimento <= amanha).length;
  const daSoma = c.verValores && inteira && contas.every((x) => x.centavos !== null);
  const soma = contas.reduce((s, x) => s + (x.centavos ?? 0), 0);
  const fim = naData(c, ate, '').texto.replace(' · ', '');
  return {
    pede: se(logo, `${plural(logo, 'conta vence', 'contas vencem')} até amanhã`),
    fatos: [!quantas ? 'Nada a pagar nos próximos 7 dias' : daSoma ? `${reaisDe(soma)} a pagar até ${fim}` : `${plural(quantas, 'conta', 'contas')} a pagar até ${fim}`],
    datas: contas.map((x) => naData(c, x.vencimento, nomeCurto(x.nome, 50))),
  };
}

/** Contas a pagar com a conferência ligada: seguradas, vencidas e "O que paga primeiro". */
async function dasConferidas(c: ContextoDoQuadro): Promise<Parte> {
  const contas = c.achar(ContasLeituraService);
  const lista = await contas.listar(c.user, c.unidade, {});
  if (!lista.ligada) throw new Error('as contas conferidas estão desligadas');
  const n = (s: string) => lista.filtros.find((f) => f.situacao === s)?.n ?? 0;
  if (!lista.filtros.some((f) => f.n > 0)) return { falta: VAZIO };
  const primeiro = await contas.primeiro(c.user, c.unidade);
  const vence = dasQueVencem(
    c, primeiro.contas.map((x) => ({ nome: x.nome, vencimento: x.vencimento, centavos: x.valorCentavos })), primeiro.total, primeiro.total === primeiro.contas.length,
  );
  return {
    ...vence,
    pede: [
      ...se(n('segurada'), `${plural(n('segurada'), 'conta segurada', 'contas seguradas')} por suspeita`),
      ...se(n('vencida'), plural(n('vencida'), 'conta vencida', 'contas vencidas')),
      ...(vence.pede ?? []),
    ],
  };
}

/** Contas a pagar como sempre foi: as abertas pelo vencimento. */
async function dasAbertas(c: ContextoDoQuadro): Promise<Parte> {
  const financeiro = c.achar(FinanceiroService);
  const abertas: any[] = await financeiro.listar(c.tenantId, 'pagar', 'aberto', c.unidade, { limite: NA_LISTA });
  if (!abertas.length) {
    const algumaVez: any[] = await financeiro.listar(c.tenantId, 'pagar', undefined, c.unidade, { limite: 1 });
    return algumaVez.length ? { fatos: ['Nenhuma conta em aberto'] } : { falta: VAZIO };
  }
  const contas = abertas
    .filter((t) => t.vencimento)
    .map((t) => ({ nome: String(t.descricao || t.fornecedorNome || 'conta'), vencimento: diaDe(t.vencimento), centavos: Math.round(Number(t.saldo ?? t.valor) * 100) }));
  const vencidas = contas.filter((x) => x.vencimento < c.hoje);
  const daSemana = contas.filter((x) => x.vencimento <= somarDias(c.hoje, 7));
  const vence = dasQueVencem(c, daSemana, daSemana.length, abertas.length < NA_LISTA || daSemana.length < contas.length);
  return {
    ...vence,
    pede: [...se(vencidas.length, plural(vencidas.length, 'conta vencida', 'contas vencidas')), ...(vence.pede ?? [])],
    datas: contas.filter((x) => x.vencimento >= c.hoje).slice(0, 1).map((x) => naData(c, x.vencimento, nomeCurto(x.nome, 50))),
  };
}

export const FINANCEIRO: LeitorDaArea = {
  area: 'Financeiro', href: TELA, vazio: VAZIO,
  fontes: [
    { soPresidente: true, ligada: contasConferidasLigada, ler: dasConferidas },
    { soPresidente: true, ligada: () => !contasConferidasLigada(), ler: dasAbertas },
  ],
};
