import { diaCurto } from '../../common/horario-da-data';
import { lojasEscritas } from '../agenda-obrigacoes/agenda.textos';
import type { FalaDaAgenda } from '../agenda-obrigacoes/caixa-da-agenda';
import { emReais, nomes, plural } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { NOME_DO_APP, type DasFormas } from './entradas-do-caixa';
import type { LidoDoQueEntra } from './entradas-do-caixa.leitura';
import type { FicouFora } from './saidas-do-caixa.leitura';

// O QUE FICOU FORA DA CONTA, ESCRITO — a conta que deixa algo de fora sem dizer engana tanto quanto a errada. Funções puras.

/** Como os avisos da agenda de impostos a chamam aqui, que é outra tela. */
export const FALA_DO_CAIXA: FalaDaAgenda = {
  de: 'da agenda de impostos', em: 'na agenda de impostos', nasContas: 'em Contas a pagar', naAgenda: 'na agenda',
  semRegime: (dela) => `Os impostos ${dela} não estão na agenda, e ficaram fora da conta.`,
  semGente: (dela, varias) => `Ninguém ${dela} está de carteira assinada no cadastro: a conta não tem salário${varias ? ' dela' : ''}.`,
};

/** A empresa que não usa a agenda: o que falta dela se diz à parte (`avisosSemAgenda`). */
export const SEM_FALAR_DA_AGENDA: FalaDaAgenda = { ...FALA_DO_CAIXA, semRegime: null, semGente: null };

/** Sem a agenda de impostos lida, o que só ela sabe. `temAAba`: ela está ligada, e ninguém a abriu ainda. */
export type SemAgenda = { folha: boolean; imposto: boolean; temAAba: boolean };
export function avisosSemAgenda({ folha, imposto, temAAba }: SemAgenda): string[] {
  if (!folha && !imposto) return [];
  const [oQue, um] = [[folha && 'Os salários', imposto && (folha ? 'o imposto do mês' : 'O imposto do mês')].filter(Boolean).join(' e '), !folha];
  return [`${oQue} não ${um ? 'está' : 'estão'} em Contas a pagar, e ${um ? 'ficou' : 'ficaram'} fora da conta.${temAAba ? ' Abra Impostos e obrigações uma vez, e a conta passa a ter.' : ''}`];
}

const daLoja = (L: DasFormas['novas'], um: string, varias: string): string => `${lojasEscritas(L.map((l) => l.nome))} ${L.length > 1 ? varias : um}`;

/** `comTaxas`: a tela onde se diz a taxa combinada existe (é da conciliação). */
export function avisosDoQueEntra(e: Omit<LidoDoQueEntra, 'formas' | 'repasses' | 'peso' | 'fracos'>, o: { comTaxas: boolean }): string[] {
  const ondeSeDiz = o.comTaxas ? ' Diga a taxa e o prazo em Formas de pagamento › Taxas do mês.' : '';
  return [
    ...(!e.semHistorico && e.novas.length ? [`${daLoja(e.novas, 'vende', 'vendem')} no Regem há menos de 4 semanas: a média ainda pode mudar.`] : []),
    ...e.paradas.map((l) => `${lojasEscritas([l.nome])} não vende desde ${diaCurto(l.desde)}: não contei venda nela.`),
    ...(e.semTaxa.length ? [`Falta a taxa combinada de ${nomes(e.semTaxa.map((n) => n.toLowerCase()))}: contei o valor cheio, no dia de banco seguinte.${ondeSeDiz}`] : []),
    ...(e.semPrazo.length ? [`Ficou fora: ${nomes(e.semPrazo.map((n) => n.toLowerCase()))}. Sem o prazo combinado, não sei o dia em que cai.${ondeSeDiz}`] : []),
    ...e.appsDeFora.map((x) =>
      `Vendido pelo ${NOME_DO_APP[x.app]} e pago nele nas últimas 4 semanas: ${emReais(x.centavos)}. Vejo a venda, não o que ele desconta: fica fora até o extrato mostrar 4 semanas do que ele deposita.`),
    ...(e.semLojaCentavos ? [`${emReais(e.semLojaCentavos)} vendidos sem loja, nas últimas 8 semanas, ficaram fora da média.`] : []),
  ];
}

/** O contrato que cobra todo mês, sem conta lançada, e de que falta o valor ou o dia. */
export const avisosDosContratos = (L: readonly string[]): string[] =>
  L.length ? [`Sem o valor ou o dia de pagar, e fora da conta: ${nomes(L)}. Complete em Vencimentos › Contratos.`] : [];

export function avisosDoQueSai(f: FicouFora & { semVencimento: readonly string[] }): string[] {
  const { quantas, centavos } = f.aConferir;
  return [
    ...(f.semVencimento.length ? [`Sem vencimento em Contas a pagar, e fora da conta: ${nomes(f.semVencimento)}.`] : []),
    ...(quantas ? [`${plural(quantas, 'conta espera', 'contas esperam')} a sua conferência em Contas a pagar, e ${quantas > 1 ? 'ficaram' : 'ficou'} fora: ${emReais(centavos)}.`] : []),
    ...(f.naoChegaram.length ? [`Já devia ter chegado neste mês, e ficou fora: ${nomes(f.naoChegaram)}.`] : []),
    ...(f.semValor.length ? [`Conta de todo mês que ainda não veio com valor, e ficou fora: ${nomes(f.semValor)}.`] : []),
    ...(f.orcamentosSemDia.length ? [`Conserto escolhido, sem o dia marcado, e fora da conta: ${nomes(f.orcamentosSemDia)}.`] : []),
    ...(f.comprasPeloCaixa ? ['A compra paga com o dinheiro do caixa ficou fora do costume: a que chega no estoque já conta pela entrega.'] : []),
  ];
}
