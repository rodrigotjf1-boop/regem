import { somarDias } from '../../common/data';
import { proximoDiaUtil } from '../../common/dia-util';
import { diaCurto } from '../../common/horario-da-data';
import type { QuedaLida, Reajuste } from './contratos.banco';
import { diaBr, diaComSemana, emPorcento, emReais, mesNaFrase } from './contratos.textos';
import { daLoja, naLoja, type Contrato } from './data-que-vale';

// OS RECADOS dos contratos (protótipo `mockups/regem-caixa-e-contratos.html`, os diálogos de escrever): o que cada um diz, sobre o que ele é e a
// quem vai. O texto nasce do que está guardado; a pessoa lê, muda o que quiser e manda com "enviar" e o número. Nenhum deles contrata, renova ou
// paga: todos pedem. Puro.

export const RECADOS = ['boleto', 'perguntas', 'certificado', 'quedas', 'cancelar', 'devolver', 'compra'] as const;
export type QualRecado = (typeof RECADOS)[number];
/** Os que saem da gaveta de um contrato; o da compra sai do caixa dos próximos dias. */
export const RECADOS_DO_CONTRATO = RECADOS.filter((r): r is Exclude<QualRecado, 'compra'> => r !== 'compra');
export type RecadoDoContrato = (typeof RECADOS_DO_CONTRATO)[number];

export const TITULO_DO_RECADO: Record<QualRecado, string> = {
  boleto: 'Escrever sobre o boleto',
  perguntas: 'As perguntas ao corretor',
  certificado: 'Pedir o certificado',
  quedas: 'Pedir o desconto das quedas',
  cancelar: 'A carta de saída',
  devolver: 'Pedir a retirada',
  compra: 'Pedir outra data de entrega',
};
/** Na história: "Mandou: o pedido do certificado". */
export const NOME_DO_RECADO: Record<QualRecado, string> = {
  boleto: 'a pergunta sobre o boleto',
  perguntas: 'as perguntas ao corretor',
  certificado: 'o pedido do certificado',
  quedas: 'o pedido de desconto das quedas',
  cancelar: 'a carta de saída',
  devolver: 'o pedido de retirada',
  compra: 'o pedido de outra data de entrega',
};
/** A carta de saída acaba com um serviço que a loja usa: pede também o PIN. */
export const PEDE_PIN: ReadonlySet<QualRecado> = new Set<QualRecado>(['cancelar']);
export const PORQUE_DA_CARTA = 'O PIN entra porque esta carta acaba com um serviço que a loja usa.';
/** CX-13: o gerente pede só o que é da loja dele e não tem valor. */
export const DO_GERENTE: ReadonlySet<QualRecado> = new Set<QualRecado>(['quedas', 'devolver']);

const LEMBRO = 'Se não responderem, eu lembro daqui a 3 dias úteis.';
/** O que a tela diz depois de mandar. */
export const DEPOIS_DE_MANDAR: Record<QualRecado, string> = {
  boleto: LEMBRO,
  perguntas: LEMBRO,
  certificado: LEMBRO,
  quedas: 'Confira o desconto na próxima conta.',
  cancelar: 'Só troque depois de a internet nova estar funcionando.',
  devolver: 'Antes de sair, tire foto de todos os lados, ligado.',
  compra: 'Quando o fornecedor disser que sim, mude a data no caixa.',
};

/** Por que o Regem não manda este recado. Nulo: manda. O texto está sempre na tela, para copiar. */
export function porQueNaoManda(o: { ligado: boolean; temCadastro: boolean; presidente: boolean }): string | null {
  if (!o.ligado) return 'O envio pelo Regem ainda não está ligado nesta empresa. Copie o texto e mande você.';
  if (o.temCadastro) return null;
  return o.presidente
    ? 'Copie o texto e mande você. Para o Regem mandar, escolha a empresa em "Mudar os dados", na lista de Cadastros › Fornecedores.'
    : 'Copie o texto e mande você. Para o Regem mandar, o presidente escolhe a empresa nos dados do contrato.';
}

export const MINIMO_DO_RECADO = 20;
export const MAXIMO_DO_RECADO = 4000;
/** O texto que a pessoa mudou serve? A frase do que falta, ou nulo. */
export function conferirTextoDoRecado(texto: string): string | null {
  const n = texto.trim().length;
  if (n < MINIMO_DO_RECADO) return 'O texto ficou curto demais. Escreva o que você pede.';
  return n > MAXIMO_DO_RECADO ? `O texto passou de ${MAXIMO_DO_RECADO.toLocaleString('pt-BR')} letras. Encurte.` : null;
}

export interface Recado {
  /** De que mês, de que fim de contrato ou de quantas quedas ele fala: o mesmo assunto sai uma vez só. */
  sobre: string;
  assunto: string;
  texto: string;
}

/** O nome do que a loja tem, no meio de uma frase: "a internet da Loja Norte", "o freezer emprestado". */
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const DIAS_PARA_O_CERTIFICADO = 7;

export function recadoDoBoleto(c: Contrato, r: Reajuste): Recado {
  return {
    sobre: r.mes.slice(0, 7),
    assunto: `O boleto do aluguel de ${mesNaFrase(r.mes, c.hoje)}`,
    texto:
      `Bom dia. O aluguel de ${mesNaFrase(r.mes, c.hoje)} ${daLoja(c.loja)} veio em ${emReais(r.veioCentavos)}. ` +
      `Pelo contrato, o reajuste é o ${r.indice} de 12 meses, que foi de ${emPorcento(r.indiceCentesimos)}: daria ${emReais(r.certoCentavos)}. Podem conferir e mandar o boleto certo?`,
  };
}

/** O que se pergunta de cada cobertura que o papel não traz. */
const PERGUNTA_DA_FALTA: readonly { chave: string; pergunta: string }[] = [
  { chave: 'terceiros', pergunta: 'Se um cliente se machucar ou passar mal, está coberto?' },
  { chave: 'entrega', pergunta: 'E a entrega feita pela loja?' },
  { chave: 'loja_parada', pergunta: 'E a comida perdida quando falta luz?' },
];
export function recadoDasPerguntas(c: Contrato, somadosCentavos: number | null): Recado {
  const tem = new Set(c.doPapel.coberturas.map((k) => k.chave));
  const perguntas = [
    somadosCentavos
      ? `Hoje a loja tem ${emReais(somadosCentavos)} em equipamentos e estoque. O valor do incêndio ainda serve?`
      : 'Até quanto o seguro cobre no incêndio? O valor ainda serve para o que a loja tem hoje?',
    ...PERGUNTA_DA_FALTA.filter((p) => !tem.has(p.chave)).map((p) => p.pergunta),
    'Quando a loja troca um equipamento grande, preciso avisar?',
  ];
  const fim = c.acabaEm && c.conferido ? c.acabaEm : null;
  const abre = fim
    ? `O seguro ${daLoja(c.loja)} ${fim < c.hoje ? 'acabou' : 'acaba'} em ${fim.slice(0, 4) === c.hoje.slice(0, 4) ? diaCurto(fim) : diaBr(fim)}. Antes de renovar, preciso saber:`
    : `Sobre o seguro ${daLoja(c.loja)}, preciso saber:`;
  return {
    sobre: fim ?? c.hoje.slice(0, 7),
    assunto: `Antes de renovar o seguro ${daLoja(c.loja)}`,
    texto: [
      `Bom dia. ${abre}`,
      ...perguntas.map((p, i) => `${i + 1}. ${p}`),
    ].join('\n'),
  };
}

export function recadoDoCertificado(c: Contrato): Recado {
  return {
    sobre: c.hoje.slice(0, 7),
    assunto: 'O certificado da empresa de segurança',
    texto:
      `Bom dia. Para o contrato da segurança ${daLoja(c.loja)}, preciso do certificado de regularidade da Polícia Federal, dentro da validade. ` +
      `Pode mandar até ${diaComSemana(somarDias(c.hoje, DIAS_PARA_O_CERTIFICADO), c.hoje)}?`,
  };
}

const umaQueda = (q: QuedaLida): string => `dia ${q.dia.slice(8, 10)}, das ${q.das} às ${q.ate}`;
export function recadoDasQuedas(c: Contrato, mes: string, L: readonly QuedaLida[]): Recado {
  return {
    sobre: `${mes.slice(0, 7)}:${L.length}`,
    assunto: `As quedas da internet em ${mesNaFrase(mes, c.hoje)}`,
    texto:
      `Bom dia. Em ${mesNaFrase(mes, c.hoje)}, a internet ${daLoja(c.loja)} caiu ${L.length === 1 ? 'uma vez' : `${L.length} vezes`}: ${L.map(umaQueda).join('; ')}. ` +
      'Peço o desconto do tempo parado na próxima conta.',
  };
}

/** O primeiro dia útil depois da fidelidade; sem ela, ou já passada, o próximo dia útil. */
export function recadoDaSaida(c: Contrato): Recado {
  const depois = !!c.acabaEm && c.conferido && c.acabaEm > c.hoje;
  const dia = proximoDiaUtil(depois ? c.acabaEm! : c.hoje);
  return {
    // O dia muda a cada dia útil: o assunto é o fim da fidelidade ou, sem ela, o mês.
    sobre: depois ? c.acabaEm! : c.hoje.slice(0, 7),
    assunto: `Cancelamento da internet ${daLoja(c.loja)}`,
    texto:
      `Peço o cancelamento da internet ${daLoja(c.loja)} a partir de ${diaBr(dia)}${depois ? ', depois do fim da fidelidade' : ''}. ` +
      'Confirmem por escrito o número do pedido e a data da retirada do aparelho.',
  };
}

export function recadoDaDevolucao(c: Contrato): Recado {
  // O que vale para todas as lojas não tem um lugar só: vai o que a pessoa escreveu, ou nada.
  const onde = [c.lojaId ? naLoja(c.loja) : null, c.dados.onde].filter(Boolean).join(', ');
  return {
    sobre: c.hoje.slice(0, 7),
    assunto: `A retirada: ${c.nome}`,
    texto: `Bom dia. Peço a retirada: ${minuscula(c.nome)}.${onde ? ` Está ${onde}.` : ''} Podem dizer o dia e a hora, por escrito? Quem vier precisa deixar o papel da retirada, com o dia, a hora e o nome de quem levou.`,
  };
}

/** O recado da compra que o caixa dos próximos dias pede para outro dia. O texto é o que o caixa mostra (`caixa.textos.ts`): a mesma frase nos dois lugares. */
export const recadoDaCompra = (o: { chave: string; para: string; texto: string }): Recado => ({ sobre: `${o.chave}:${o.para}`.slice(0, 200), assunto: 'Outra data', texto: o.texto });

// ─── A resposta à proposta: só para copiar ─────────────────────────────────────────────

export const RESPOSTAS = ['nao_aceito', 'negociar', 'mais_prazo'] as const;
export type Resposta = (typeof RESPOSTAS)[number];
export const OPCOES_DA_RESPOSTA: { valor: Resposta; nome: string; detalhe: string }[] = [
  { valor: 'nao_aceito', nome: 'Não aceito', detalhe: 'Escrevo uma recusa educada' },
  { valor: 'negociar', nome: 'Aceito negociar', detalhe: 'Peço só o desconto, sem exclusividade' },
  { valor: 'mais_prazo', nome: 'Preciso de mais prazo', detalhe: 'Peço até o fim do mês' },
];
const fimDoMes = (hoje: string): string => {
  const [a, m] = hoje.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
/** O texto que a pessoa copia e responde no Portal. O Regem não responde por ela. */
export function textoDaResposta(r: Resposta, c: Contrato): string {
  // Perto da virada, "até o fim do mês" já é quase hoje: pede até o fim do outro.
  const este = fimDoMes(c.hoje);
  const ate = este < somarDias(c.hoje, 10) ? fimDoMes(somarDias(este, 1)) : este;
  switch (r) {
    case 'nao_aceito':
      return 'Bom dia. Agradeço a proposta. Fiz a conta, e a exclusividade não serve para a loja agora. Se houver uma condição sem exclusividade, quero conhecer.';
    case 'negociar':
      return `Bom dia. Agradeço a proposta. Não fecho com exclusividade, mas quero conversar sobre a comissão${c.dados.menosComissaoCentesimos ? ' menor' : ''} sem ela. Podem mandar por escrito?`;
    default:
      return `Bom dia. Recebi a proposta e estou lendo com calma. Preciso de prazo para responder até ${diaComSemana(ate, c.hoje)}. Podem confirmar por escrito?`;
  }
}
