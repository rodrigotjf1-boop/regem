import { semAcento } from '../../conciliacao/conciliacao.regras';
import { dma, mesEscrito, reais, taxaEmTexto } from '../../conciliacao/conciliacao.textos';
import { emLista } from '../../compras-prontas/quanto-pedir.textos';
import { nomeIgual, type OutraCobranca, type RegraDoVale, type ValeDoMes } from '../vale-da-lei';
import { nomeCurto } from './norma-do-vale';

// A MENSAGEM À OPERADORA DO VALE (LP3): os números do relatório dela, o limite que alguém da DMS leu hoje e uma pergunta. Nunca diz que a norma
// foi descumprida nem chama a operadora de nada: quem diz se houve erro é ela, ou o Ministério. A pessoa muda o texto, menos os números; e a
// frase que acusa não sai.

/** Os números que a mensagem leva. Guardados quando a pessoa a vê, e conferidos de novo na hora de sair. */
export interface NumerosDaPergunta {
  operadora: string;
  mes: string;
  vendas: number | null;
  vendeuCentavos: number;
  taxaCentesimos: number | null;
  naTaxaCentavos: number;
  outras: OutraCobranca[];
  aMaisCentavos: number;
  /** Só quando passou do prazo. */
  demora: { dias: number; vendaEm: string; pagoEm: string } | null;
  tetoCentesimos: number;
  prazoDias: number;
  norma: string;
}
export const numerosDaPergunta = (v: ValeDoMes, mes: string, limite: RegraDoVale, norma: string | null): NumerosDaPergunta => ({
  operadora: v.operadora,
  mes,
  vendas: v.vendas,
  vendeuCentavos: v.vendeuCentavos,
  taxaCentesimos: v.taxaCentesimos,
  naTaxaCentavos: v.naTaxaCentavos,
  outras: v.outras,
  aMaisCentavos: v.aMaisCentavos,
  demora: v.passouDoPrazo && v.demora ? { dias: v.demora.dias, vendaEm: v.demora.vendaEm, pagoEm: v.demora.pagoEm } : null,
  tetoCentesimos: limite.tetoCentesimos,
  prazoDias: limite.prazoDias,
  norma: nomeCurto(norma) || 'norma do vale',
});
/** A ordem das chaves não conta: o banco devolve o `jsonb` na ordem dele. */
export const mesmosNumerosDaPergunta = (a: unknown, b: NumerosDaPergunta): boolean => emOrdem(a) === emOrdem(b);
const emOrdem = (x: unknown): string =>
  JSON.stringify(x, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : 1))) : v));

const noMes = (mes: string): string => `Em ${mesEscrito(mes)} de ${mes.slice(0, 4)}`;
const quantosDias = (n: number): string => `${n} ${n === 1 ? 'dia' : 'dias'}`;

export interface MensagemDaPergunta {
  assunto: string;
  texto: string;
  /** Os números que ficam no texto, mesmo quando a pessoa o muda. */
  ficam: string[];
}
/** `de`: "Burger da Praça, loja Centro" (`lerQuemPede`). `cnpj`: com a máscara, quando a loja tem. */
export function perguntaAOperadora(n: NumerosDaPergunta, de: string, cnpj: string | null): MensagemDaPergunta {
  const cobrou = n.aMaisCentavos > 0;
  const ficam: string[] = [];
  const fica = (t: string): string => (ficam.includes(t) ? t : (ficam.push(t), t));
  const partes = [`Olá. Quem escreve é ${de}${cnpj ? `, CNPJ ${cnpj}` : ''}.`];

  const venda = `${noMes(n.mes)}, vendemos ${fica(reais(n.vendeuCentavos))} no vale${n.vendas ? `, em ${n.vendas.toLocaleString('pt-BR')} ${n.vendas === 1 ? 'venda' : 'vendas'}` : ''}.`;
  if (cobrou) {
    const taxa = n.taxaCentesimos !== null && n.naTaxaCentavos > 0 ? ` No relatório de vocês, a taxa foi de ${fica(taxaEmTexto(n.taxaCentesimos))}.` : '';
    const veio = n.outras.length ? ` Veio também: ${emLista(n.outras.map((o) => `${minuscula(o.rotulo)}, ${fica(reais(o.centavos))}`))}.` : '';
    partes.push(`${venda}${taxa}${veio} O limite que lemos no ${n.norma} é uma taxa de até ${fica(taxaEmTexto(n.tetoCentesimos))}, sem outra cobrança.`);
    partes.push(`Pelas nossas contas, a diferença é de ${fica(reais(n.aMaisCentavos))}. Podem nos explicar por que a cobrança foi essa e como a diferença volta?`);
  }
  if (n.demora) {
    const { dias, vendaEm, pagoEm } = n.demora;
    partes.push(
      `${cobrou ? 'O' : `${venda} O`} repasse mais demorado levou ${fica(quantosDias(dias))}: da venda de ${dma(vendaEm)} ao pagamento em ${dma(pagoEm)}. O prazo que lemos no ${n.norma} é de até ${fica(`${n.prazoDias} dias corridos`)}. Podem nos explicar o que houve e em quantos dias vamos receber daqui para a frente?`,
    );
  }
  partes.push('Se precisarem, mandamos a lista das vendas, com o dia, o valor e a taxa de cada uma.', 'Obrigado.');
  return { assunto: `Pergunta sobre o vale de ${mesEscrito(n.mes)}: ${de}`, texto: partes.join('\n\n'), ficam };
}
const minuscula = (s: string): string => (/^[A-ZÀ-Ú][a-zà-ú]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** As palavras que acusam. A mensagem pergunta: com uma destas, ela não sai. */
const ACUSA = /\b(infrat\w*|infrac\w*|ilega\w*|ilicit\w*|irregular\w*|descumpr\w*|viola\w*|crime\w*|criminos\w*|abusiv\w*|fraud\w*|golp\w*|roub\w*|desonest\w*|indevid\w*)/;
const limpo = (t: string): string => t.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
/** Por que o texto que a pessoa mudou não pode ir; nulo = pode. */
export function conferirAPergunta(m: Pick<MensagemDaPergunta, 'ficam'>, escrito: string): string | null {
  const t = limpo(escrito);
  const falta = m.ficam.find((f) => !t.includes(limpo(f)));
  if (falta) return `Deixe "${limpo(falta)}" no texto: é o número que a operadora vai conferir.`;
  const [acusa] = ACUSA.exec(semAcento(t)) ?? [];
  return acusa ? `Tire "${palavraDe(t, acusa)}" do texto: a mensagem traz os números e pergunta. Quem diz se houve erro é a operadora.` : null;
}
/** A palavra como a pessoa escreveu, com o acento dela. */
const palavraDe = (texto: string, semAcentos: string): string => texto.split(/[^\p{L}\p{N}]+/u).find((p) => semAcento(p) === semAcentos) ?? semAcentos;

// ─── A quem mandar ───────────────────────────────────────────────────────────

export interface Cadastrado {
  id: string;
  nome: string;
}
/** O fornecedor com o nome da operadora: igual ou, se houver um só, o que contém um ao outro. Dois parecidos: a pessoa resolve no cadastro. */
export function acharNoCadastro(operadora: string, fornecedores: readonly Cadastrado[]): Cadastrado | null {
  const o = nomeIgual(operadora);
  if (!o) return null;
  const iguais = fornecedores.filter((f) => nomeIgual(f.nome) === o);
  if (iguais.length) return iguais.length === 1 ? iguais[0] : null;
  const contem = (a: string, b: string): boolean => b.length >= 4 && ` ${a} `.includes(` ${b} `);
  const parecidos = fornecedores.filter((f) => contem(nomeIgual(f.nome), o) || contem(o, nomeIgual(f.nome)));
  return parecidos.length === 1 ? parecidos[0] : null;
}

