import { diaEscrito, mesEscrito, mesSeguinte } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { deFora, diaBr, emReais, nomes } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { fimDoMes } from '../perfil-cliente/calendario-regra';
import { comparaveis, custoDoDinheiro, NOME_DO_CREDITO, PARTE_DO_PRONAMPE, pronampe, propostasEmOrdem, TIPOS_DE_CREDITO, type FaltaNaProposta, type Proposta } from './credito';
import type { JuroGuardado } from './juros-do-banco-central';

// AS PALAVRAS de "Quanto custa o dinheiro" (CX-7 e CX-8) — funções puras. Aqui nada se pede, se contrata nem se manda a banco nenhum: a tela
// compara o que a pessoa trouxe, e o que a proposta não disse aparece como falta.

/** "17%" · "2,30%", com `fixas`. */
export const porCento = (n: number, casas = 1, fixas = false): string => `${n.toLocaleString('pt-BR', { minimumFractionDigits: fixas ? casas : 0, maximumFractionDigits: casas })}%`;

// ─── Quanto sai do bolso ──────────────────────────────────────────────────────────────────

export const PRECISO_DE = [500_000, 1_000_000, 2_000_000] as const;
export const POR_QUANTOS_DIAS = [7, 30, 90] as const;

/** "24 a 30/11/2026" · "28/11 a 04/12/2026". */
const semanaEscrita = (j: { de: string; ate: string }): string => (j.de.slice(0, 7) === j.ate.slice(0, 7) ? `${j.de.slice(8)} a ${diaBr(j.ate)}` : `${diaBr(j.de).slice(0, 5)} a ${diaBr(j.ate)}`);

export type QuantoSaiDoBolso = {
  topo: string;
  tipos: { tipo: string; nome: string; porAno: string | null; /** Só quando não é a mesma semana das outras. */ semana: string | null }[];
  /** Todas as combinações da tela, na ordem dos tipos. Nulo: falta a taxa. */
  contas: { valorCentavos: number; dias: number; custos: (number | null)[] }[];
  dica: string;
};
export function quantoSaiDoBolso(juros: readonly JuroGuardado[]): QuantoSaiDoBolso {
  const maisNova = juros.reduce<JuroGuardado | null>((m, j) => (!m || j.ate > m.ate ? j : m), null);
  const taxa = (tipo: string): JuroGuardado | undefined => juros.find((j) => j.tipo === tipo);
  return {
    topo: maisNova ? `Taxas da semana de ${semanaEscrita(maisNova)}, do Banco Central` : 'Faltam as taxas da semana, do Banco Central',
    tipos: TIPOS_DE_CREDITO.map((tipo) => {
      const j = taxa(tipo);
      return { tipo, nome: NOME_DO_CREDITO[tipo], porAno: j ? porCento(j.porAno * 100) : null, semana: j && maisNova && j.ate !== maisNova.ate ? `Da semana de ${semanaEscrita(j)}` : null };
    }),
    contas: PRECISO_DE.flatMap((valorCentavos) => POR_QUANTOS_DIAS.map((dias) => ({
      valorCentavos, dias, custos: TIPOS_DE_CREDITO.map((tipo) => { const j = taxa(tipo); return j ? custoDoDinheiro(valorCentavos, dias, j.porAno) : null; }),
    }))),
    dica: maisNova
      ? 'É o meio da lista do Banco Central para empresas. O seu banco pode cobrar mais ou menos. Faltam a tarifa e o imposto.'
      : 'O Regem lê a lista do Banco Central uma vez por dia. Quando ela chegar, a conta aparece aqui.',
  };
}

// ─── As propostas ──────────────────────────────────────────────────────────────────────

export type PropostaGuardada = Proposta & { id: string; deQuem: string };
export type PropostaNaTela = {
  id: string; nome: string; etiqueta: string | null; emprestam: string; juroMes: string; parcelaCentavos: number; alemDoJuroCentavos: number; totalCentavos: number;
  porAno: string | null; falta: string | null;
};
export const O_QUE_FALTA: Record<FaltaNaProposta, string> = { seguro: 'o seguro', tarifa: 'a tarifa', imposto: 'o imposto' };
export const emprestam = (p: Pick<Proposta, 'valorCentavos' | 'vezes'>): string => `${emReais(p.valorCentavos)} em ${p.vezes} ${p.vezes === 1 ? 'vez' : 'vezes'}`;

/** Da mais barata à mais cara, com o que faltou em cada uma. */
export function propostasNaTela(propostas: readonly PropostaGuardada[]): { frase: string | null; linhas: PropostaNaTela[] } {
  const L = propostasEmOrdem(propostas);
  const linhas = L.map((p, i): PropostaNaTela => {
    const { falta, parcelaCentavos, alemDoJuroCentavos, totalCentavos, porAno } = p.conta;
    return {
      id: p.id, nome: p.deQuem, emprestam: emprestam(p), juroMes: porCento(p.juroMesMilesimos / 1000, 2, true), parcelaCentavos, alemDoJuroCentavos, totalCentavos,
      // Com um pedaço faltando, ela pode não ser a mais barata: o total só sobe.
      etiqueta: i || L.length < 2 ? null : falta.length ? 'A mais barata, pelo que ela diz' : 'A mais barata',
      porAno: porAno === null ? null : porCento(porAno),
      falta: falta.length ? `Falta ${nomes(falta.map((f) => O_QUE_FALTA[f]))} na proposta: o total é maior do que este.` : null,
    };
  });
  return { frase: fraseDasPropostas(L), linhas };
}
function fraseDasPropostas(emOrdem: readonly PropostaGuardada[]): string | null {
  if (!emOrdem.length) return null;
  if (emOrdem.length === 1) return 'Ponha a outra proposta para comparar: o que conta é o total pago, e não só o juro do mês.';
  if (!comparaveis(emOrdem)) return 'Elas emprestam valores ou prazos diferentes. A ordem é pelo que cada uma custa por ano, com tudo somado.';
  const todas = `${emOrdem.length === 2 ? 'As duas' : `As ${emOrdem.length}`} emprestam ${emprestam(emOrdem[0])}.`;
  const menorJuro = Math.min(...emOrdem.map((p) => p.juroMesMilesimos));
  if (emOrdem[0].juroMesMilesimos === menorJuro) return todas;
  return `${todas} A de juro menor ${emOrdem.length === 2 ? 'sai mais cara' : 'não é a mais barata'}.`;
}

// ─── O Pronampe ───────────────────────────────────────────────────────────────────────

export type PronampeNaTela = { linhas: { titulo: string; centavos: number }[]; falta: string | null; dicas: string[] };
/** `faturamentoCentavos` nulo: o Regem não tem as vendas do ano inteiro, e a conta não se faz pela metade. */
export function pronampeNaTela({ ano, faturamentoCentavos }: { ano: number; faturamentoCentavos: number | null }): PronampeNaTela {
  const p = faturamentoCentavos === null ? null : pronampe(faturamentoCentavos);
  return {
    linhas: p ? [
      { titulo: `Vendas de ${ano} no Regem`, centavos: p.faturamentoCentavos }, { titulo: `${PARTE_DO_PRONAMPE}% delas`, centavos: p.parteCentavos },
      { titulo: 'O teto nos bancos públicos', centavos: p.tetoCentavos }, { titulo: 'Até quanto dá para pedir', centavos: p.ateCentavos },
    ] : [],
    falta: p ? null : `Falta o ano de ${ano} inteiro de venda no Regem. O limite é de até ${PARTE_DO_PRONAMPE}% do faturamento do ano: o contador tem o número.`,
    dicas: [
      'Vale a receita que está na declaração da empresa: confira com o contador.',
      'Empresa em que quem manda é uma mulher pode pedir até 50% do faturamento.',
      'Em troca, a loja mantém o número de empregados até 60 dias depois da última parcela.',
    ],
  };
}

// ─── No nome da empresa ───────────────────────────────────────────────────────────────────

/** O que Vencimentos › Caixas do governo já guarda do relatório do Banco Central. Com aquela parte ligada, é lá que se marca, e é ela que lembra. */
export type BcNoGoverno = { registratoEm: string | null; proximo: string | null; protegeEm: string | null };
const EM_VENCIMENTOS = { rotulo: 'Ver em Vencimentos', rota: '/vencimentos?parte=caixas&abrir=banco_central' };

/** De quanto em quanto tempo olhar o Registrato, quando quem lembra é o caixa. */
export const MESES_DO_REGISTRATO = 3;
/** O mesmo dia, 3 meses depois; no mês mais curto, o último dele. */
export function proximoRegistrato(olhouEm: string): string {
  const mes = mesSeguinte(olhouEm.slice(0, 7), MESES_DO_REGISTRATO);
  const dia = `${mes}-${olhouEm.slice(8)}`;
  const fim = fimDoMes(`${mes}-01`);
  return dia > fim ? fim : dia;
}
export type NoNomeDaEmpresa = {
  qual: 'registrato' | 'protege'; titulo: string; texto: string; feitoEm: string | null; estaNaHora: boolean;
  /** Onde se marca. Nulo: aqui mesmo. */
  onde: { rotulo: string; rota: string } | null;
};
export function noNomeDaEmpresa(o: { hoje: string; registratoEm: string | null; protegeEm: string | null; lembrar: boolean; noGoverno: BcNoGoverno | null }): NoNomeDaEmpresa[] {
  const { registratoEm, protegeEm } = o.noGoverno ?? o;
  const proximo = o.noGoverno ? o.noGoverno.proximo : registratoEm && proximoRegistrato(registratoEm);
  const naHora = !!proximo && proximo <= o.hoje;
  const diz = naHora ? ' Está na hora de olhar de novo.' : proximo && (o.noGoverno || o.lembrar) ? ` O próximo é ${diaEscrito(proximo)}.` : '';
  const onde = o.noGoverno ? EM_VENCIMENTOS : null;
  return [
    {
      qual: 'registrato', titulo: 'Olhar o Registrato', feitoEm: registratoEm, estaNaHora: naHora || !registratoEm, onde,
      texto: `Mostra os empréstimos e as contas no nome da empresa.${registratoEm ? ` Olhado em ${diaBr(registratoEm)}.${diz}` : ''}`,
    },
    { qual: 'protege', titulo: 'Ligar o BC Protege+', feitoEm: protegeEm, estaNaHora: false, onde, texto: `Impede abrir conta em nome da empresa sem você.${protegeEm ? ` Ligado em ${diaBr(protegeEm)}.` : ''}` },
  ];
}

// ─── O que sai sem ninguém ver ───────────────────────────────────────────────────────────────

/** Uma linha do extrato, com o sinal: entrada positiva, saída negativa. A descrição já vem mascarada. */
export type LinhaDoBanco = { lojaId: string; dia: string; centavos: number; descricao: string; doAplicativo: boolean };
export type SaiSemVer = { oQue: 'antecipacao' | 'juro'; titulo: string; texto: string; mes: string; lojaId: string; centavos: number };

const ANTECIPOU = /\bANTECIP(ACAO|ACOES|ADO|ADA)?\b/;
const JURO = /\b(JUROS?|ENCARGOS?)\b/;
/** O juro de uma conta atrasada, de um empréstimo ou de um imposto não é o do limite; e o rendimento não é custo. */
const DE_OUTRA_COISA = /\b(EMPRESTIMOS?|FINANCIAMENTOS?|PARCELAS?|CONSORCIO|CAPITALIZACAO|CARTAO|CARTOES|FATURA|BOLETO|TITULOS?|IMPOSTOS?|TRIBUTOS?|DARF|DAS|GPS|GARE|FGTS|INSS|ICMS|ISS|IPTU|IPVA|ALUGUEL|FORNECEDOR(ES)?|REND(IMENTOS?)?|CDB|POUPANCA|APLICACAO)\b/;

const ehJuroDoLimite = (l: LinhaDoBanco): boolean => l.centavos < 0 && JURO.test(l.descricao) && !DE_OUTRA_COISA.test(l.descricao);
const somaDoJuro = (L: readonly LinhaDoBanco[]): { centavos: number; dias: number } => ({ centavos: -L.reduce((s, l) => s + l.centavos, 0), dias: new Set(L.map((l) => l.dia)).size });

export type JuroDoLimite = { mes: string; centavos: number; dias: number };
/** O juro do limite da empresa inteira no mês mais novo em que ele aparece: neste ou no passado. É o que o aviso conta, uma vez por mês. */
export function juroDoLimite(L: readonly LinhaDoBanco[], hoje: string): JuroDoLimite | null {
  for (const mes of [hoje.slice(0, 7), mesSeguinte(hoje.slice(0, 7), -1)]) {
    const dele = L.filter((l) => l.dia.startsWith(mes) && ehJuroDoLimite(l));
    if (dele.length) return { mes, ...somaDoJuro(dele) };
  }
  return null;
}
/** "R$ 41,80 em janeiro, em 3 dias." */
export const juroEscrito = (j: JuroDoLimite): string => `${emReais(j.centavos)} em ${mesEscrito(j.mes)}, em ${j.dias === 1 ? '1 dia' : `${j.dias} dias`}.`;

/**
 * O que o extrato mostra que ninguém pediu: a venda antecipada e o juro do limite, por loja, no último mês fechado; sem nada nele, no mês de
 * agora. O banco não diz quanto a antecipação custou: a tela também não inventa.
 */
export function oQueSaiSemVer(L: readonly LinhaDoBanco[], o: { hoje: string; lojas: readonly { id: string; nome: string }[] }): SaiSemVer[] {
  const desteMes = o.hoje.slice(0, 7);
  const passado = mesSeguinte(desteMes, -1);
  const nome = (id: string): string => (o.lojas.length > 1 ? `, ${deFora(o.lojas.find((x) => x.id === id)?.nome, 40)}` : '');
  const doMes = (linhas: readonly LinhaDoBanco[]): { mes: string; dele: LinhaDoBanco[] } => {
    const [antes, agora] = [passado, desteMes].map((mes) => ({ mes, dele: linhas.filter((l) => l.dia.startsWith(mes)) }));
    return antes.dele.length ? antes : agora;
  };
  return o.lojas.flatMap(({ id }) => {
    const daLoja = L.filter((l) => l.lojaId === id);
    const saem: SaiSemVer[] = [];
    const a = doMes(daLoja.filter((l) => l.centavos > 0 && ANTECIPOU.test(l.descricao)));
    if (a.dele.length) {
      const [centavos, n] = [a.dele.reduce((s, l) => s + l.centavos, 0), a.dele.length];
      const quem = a.dele.every((l) => l.doAplicativo) ? 'Se ninguém pediu, confira no aplicativo quem deixou ligado.' : 'Se ninguém pediu, peça para desligar: a maquininha tem 4 dias úteis.';
      saem.push({ oQue: 'antecipacao', titulo: `Venda antecipada${nome(id)}`, texto: `${n === 1 ? '1 depósito antecipado' : `${n} depósitos antecipados`} em ${mesEscrito(a.mes)}, ${emReais(centavos)}. ${quem}`, mes: a.mes, lojaId: id, centavos });
    }
    const j = doMes(daLoja.filter(ehJuroDoLimite));
    if (j.dele.length) {
      const soma = somaDoJuro(j.dele);
      saem.push({ oQue: 'juro', titulo: `Juro do limite da conta${nome(id)}`, texto: juroEscrito({ mes: j.mes, ...soma }), mes: j.mes, lojaId: id, centavos: soma.centavos });
    }
    return saem;
  });
}
