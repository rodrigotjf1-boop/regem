import type { AuthUser } from '../../../auth/auth-user';
import type { RelogioDaLoja } from '../../cozinha/cozinha-contas';
import { minuscula } from '../../cozinha/cozinha-contas';
import { diaDito } from '../../cozinha/cozinha-textos';
import { diaDaEntrega } from '../../compras-prontas/cotacao/leitura-da-proposta';
import { juntar } from '../../manutencao/manutencao-textos';
import type { QuemManda } from '../ajustes/ajustes-da-nuvem';
import type { EmpresaLida, OrcamentoLido } from './orcamentos.leitura';

// AS REGRAS DO ORÇAMENTO DE MANUTENÇÃO (M2; MT-6). Funções puras: a tela, a porta que manda, a conta "consertar ou trocar?", o aviso e o Mister
// passam pelas mesmas.
//
//  • O REGEM NÃO ESCOLHE NEM CONTRATA. Ele pede, mostra lado a lado e anota a escolha de uma pessoa.
//  • SÓ SAI COM "ENVIAR" E O NÚMERO (é o envio das compras). O contato novo, o que mudou, ou mais de uma empresa pedem também o PIN.
//  • O QUE A EMPRESA ESCREVE É DADO. O preço vale quando alguém da loja anota; daqui sai, no máximo, uma sugestão para o campo.
//  • O ORÇAMENTO ABERTO ACABA quando o serviço é feito: ninguém precisa encerrar, e desfazer a anotação do serviço o traz de volta.

/** Quantas empresas cabem num orçamento, somando os pedidos: o "de cada vez" é o ajuste da loja. */
export const EMPRESAS_NO_ORCAMENTO = 10;
export const O_QUE_ATE = 200;

// ───────────────────────────────────────────── quem manda ────────────────────────────────────

/** Nulo = manda. Anotar a resposta é do gerente e do presidente; escolher, de quem vê os valores. */
export function porQueNaoPede(u: Pick<AuthUser, 'categoria'>, quemManda: QuemManda): string | null {
  if (u.categoria === 'presidente') return null;
  if (u.categoria !== 'gerente') return 'Quem pede orçamento é o presidente ou o gerente da loja.';
  return quemManda === 'gerente' ? null : 'O presidente deixou os pedidos de orçamento só com ele.';
}

/** O limite da loja: o ajuste "Quantas empresas de cada vez". */
export const quantasDeCadaVez = (quantas: number): string => `Nesta loja, o pedido vai para ${quantas === 1 ? 'uma empresa' : `até ${quantas} empresas`} de cada vez.`;

export interface ParaOPin {
  /** Para quantas empresas sai. */
  quantas: number;
  /** As que nunca entregaram nada nem fizeram um serviço nesta empresa. */
  novos: readonly string[];
  /** As que mudaram de contato desde o último envio. */
  mudaram: readonly string[];
}
export const pedeOPin = (p: ParaOPin): boolean => p.quantas > 1 || p.novos.length > 0 || p.mudaram.length > 0;
/** Por que o PIN entra: a frase que fica em cima do campo. */
export function porqueDoPin(p: ParaOPin): string[] {
  const { quantas, novos, mudaram } = p;
  const varias = quantas > 1 ? 'sai para mais de uma empresa' : '';
  const novo = !novos.length ? '' : quantas > 1 ? `${novos.length === 1 ? 'uma é contato novo' : `${novos.length} são contatos novos`} (${juntar(novos)})` : `${novos[0]} é contato novo`;
  return [
    ...(varias || novo ? [`O PIN entra porque ${[varias, novo].filter(Boolean).join(', e ')}.`] : []),
    ...(mudaram.length ? [`O contato de ${juntar(mudaram)} mudou desde o último envio. Se a mudança chegou por mensagem, telefone antes, no número que você já tinha.`] : []),
  ];
}

// ───────────────────────────────────────────── a mensagem ─────────────────────────────────────

const limpo = (t: string): string => t.replace(/\s+/g, ' ').trim();
/** "limpeza do duto, com laudo (coifa e duto)": o serviço da agenda, como a empresa lê. */
export const oQueDoServico = (s: { nome: string; que: string }): string => limpo(s.que ? `${minuscula(s.que)} (${minuscula(s.nome)})` : minuscula(s.nome)).slice(0, O_QUE_ATE);
/** "conserto (geladeira dos molhos, Frimaq GX-400)": o que a pessoa completa com o defeito. */
export const oQueDoAparelho = (a: { nome: string; marcaModelo: string | null }): string =>
  limpo(`conserto (${[minuscula(a.nome), a.marcaModelo].filter(Boolean).join(', ')})`).slice(0, O_QUE_ATE);

/** A linha que diz o que se pede: sem ela, ninguém sabe o que está orçando. */
export const linhaDoServico = (oQue: string): string => `Serviço: ${limpo(oQue)}`;
export const assuntoDoOrcamento = (de: string): string => `Pedido de orçamento: ${limpo(de)}`;
export const textoDoOrcamento = (p: { de: string; oQue: string; ate: string | null; hoje: string }): string =>
  [
    `Olá. Aqui é da ${limpo(p.de)}. Queremos um orçamento.`,
    '',
    linhaDoServico(p.oQue),
    `Precisamos até: ${p.ate && p.ate > p.hoje ? diaDito(p.ate, p.hoje) : 'o quanto antes'}`,
    '',
    'Por favor, mande o preço, o dia em que podem vir e a garantia do serviço.',
  ].join('\n');
/** Por que o texto que a pessoa mudou não pode ir; nulo = pode. */
export const conferirTextoDoOrcamento = (oQue: string, escrito: string): string | null =>
  limpo(escrito).includes(linhaDoServico(oQue)) ? null : `Deixe "${linhaDoServico(oQue)}" no texto: com todas orçando a mesma coisa, dá para comparar.`;

// ───────────────────────────────────────────── o que vale agora ────────────────────────────────

/** Uma vez em que o serviço foi feito, ou o aparelho consertado: o dia, e quando alguém anotou. */
export interface Feito {
  dia: string;
  em: number;
}
/** O orçamento ainda está de pé? Ele acaba quando alguém anota o serviço feito do dia do pedido em diante. */
export const aindaVale = (o: Pick<OrcamentoLido, 'encerradoEm' | 'criadoEm'>, feitos: readonly Feito[], relogio: Pick<RelogioDaLoja, 'dia'>): boolean =>
  o.encerradoEm === null && !feitos.some((f) => f.em > o.criadoEm && f.dia >= relogio.dia(o.criadoEm));

export const responderam = <T extends Pick<EmpresaLida, 'precoCentavos'>>(empresas: readonly T[]): T[] => empresas.filter((e) => e.precoCentavos !== null);

export interface OrcamentoDeAgora {
  empresaId: string;
  nome: string;
  valorCentavos: number;
  /** Quando alguém anotou. */
  dia: string;
  escolhida: boolean;
}
/** O orçamento que entra na conta: o escolhido; sem escolha, o menor dos que responderam (no empate, o primeiro pedido). */
export function orcamentoDeAgora(o: Pick<OrcamentoLido, 'empresas'> | null, relogio: Pick<RelogioDaLoja, 'dia'>): OrcamentoDeAgora | null {
  const comPreco = responderam(o?.empresas ?? []);
  const e = comPreco.find((x) => x.escolhidaEm !== null) ?? comPreco.reduce<EmpresaLida | null>((menor, x) => (!menor || x.precoCentavos! < menor.precoCentavos! ? x : menor), null);
  return e ? { empresaId: e.id, nome: e.nome, valorCentavos: e.precoCentavos!, dia: relogio.dia(e.anotadoEm!), escolhida: e.escolhidaEm !== null } : null;
}

// ───────────────────────────────────────────── a sugestão, lida por código ──────────────────────────────

export interface Sugestao {
  precoCentavos: number | null;
  vemEm: string | null;
}
const EM_REAIS = /r\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/gi;
/**
 * O preço e o dia que a empresa escreveu, para a pessoa conferir no campo: só quando há UM valor em reais e um dia certo. Dois preços, preço
 * sem "R$" ou "a combinar" ficam vazios. `dia` = quando ela escreveu, no relógio da loja.
 */
export function sugestaoDe(mensagens: readonly { dia: string; texto: string }[], hoje: string): Sugestao | null {
  const valores = new Set<number>();
  const dias = new Set<string>();
  for (const m of mensagens) {
    for (const [, inteiro, centavos] of m.texto.matchAll(EM_REAIS)) valores.add(Number(inteiro.replace(/\./g, '')) * 100 + Number((centavos ?? '').padEnd(2, '0') || 0));
    const dia = diaDaEntrega(m.texto, m.dia);
    if (dia && dia >= hoje) dias.add(dia);
  }
  const [preco] = valores;
  const [dia] = dias;
  const s = { precoCentavos: valores.size === 1 && preco > 0 ? preco : null, vemEm: dias.size === 1 ? dia : null };
  return s.precoCentavos === null && s.vemEm === null ? null : s;
}
