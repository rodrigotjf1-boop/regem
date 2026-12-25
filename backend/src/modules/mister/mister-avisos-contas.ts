import { dataNoFusoDaLoja, horaNoFuso, somarDias } from '../../common/data';
import { recebedorDoPix } from '../../common/documento-por-foto';
import { diasEntre, ehDia } from '../../common/regras-escala';
import { categoriaDe } from '../contas-a-pagar/contas.regras';
import type { ContaComCorte, ContaEsperada, ContaNoExtrato, ContaSegurada, ContaVencendo, FornecedorQueMudou } from '../contas-a-pagar/contas-para-avisar.service';
import { doServico } from '../contas-a-pagar/corte-de-consumo';
import type { Situacao } from './mister-avisos.regras';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import { diaDoAvisoDaLoja } from './mister-avisos-vencimentos';

// OS AVISOS DAS CONTAS A PAGAR (fase C3; protótipo `mockups/regem-contas-a-pagar.html`, "No celular" e Ajustes › Avisos; CB-6 a CB-10 e
// CB-13). As regras puras: quem lê as contas é o `ContasParaAvisarService`, e quem entrega é a volta dos avisos.
//
//  • Só existem com `CONTAS_CONFERIDAS` ligada. Dois são OBRIGATÓRIOS (`mister-travas.ts`): o aviso de corte e a mudança de como um
//    fornecedor recebe. Saem mesmo com os avisos em pausa, com o texto fixo daqui — nunca reescrito pela IA.
//  • O título vai no modelo da Meta e a quem não vê valores: nunca leva o valor. Nos que vão também ao gerente, o valor fica à parte
//    (`detalheComValor`), e cada pessoa recebe o texto que pode ler.
//  • Nenhum botão paga. "Já paguei" só para os avisos; dar baixa é com o extrato ou com o PIN de aprovação.
//  • Aluguel e seguro são do presidente (`soPresidente`), na entrega e no "Para você".

export const TIPOS_DAS_CONTAS = ['conta_aviso_de_corte', 'conta_fornecedor_mudou', 'conta_segurada', 'conta_fornecedor_pediu', 'conta_nao_chegou', 'conta_no_extrato', 'conta_golpe_do_pix'] as const;
export type TipoDasContas = (typeof TIPOS_DAS_CONTAS)[number];
export const ehAvisoDasContas = (t: unknown): t is TipoDasContas => (TIPOS_DAS_CONTAS as readonly unknown[]).includes(t);

type Botao = { id: string; titulo: string };
/** Os botões das contas começam assim: `cta:<ação>:<conta>[:<a versão, a linha do extrato ou o dia>]`. */
export const PREFIXO_DAS_CONTAS = 'cta:';

export const reaisDe = (c: number): string => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const diaMes = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'] as const;
const semana = (iso: string): number => new Date(`${iso}T12:00:00Z`).getUTCDay();
/** "segunda, 28/12" */
export const diaDaSemana = (iso: string): string => `${SEMANA[semana(iso)]}, ${diaMes(iso)}`;
/** "na segunda, 28/12", "no sábado, 26/12" */
export const noDia = (iso: string): string => `${[0, 6].includes(semana(iso)) ? 'no' : 'na'} ${diaDaSemana(iso)}`;
/** "vence em 28/12", "venceu em 07/12" */
export const venceEm = (vencimento: string, hoje: string): string => `${vencimento < hoje ? 'venceu' : 'vence'} em ${diaMes(vencimento)}`;
const naLoja = (loja: string | null | undefined): string => (loja ? ` · ${loja}` : '');
const juntar = (partes: (string | null | undefined | false)[], com: string): string => partes.filter((p): p is string => !!p).join(com);

// ─────────────────────────────── a conta perto de vencer ───────────────────────────────

/** De 3 dias antes a 30 dias depois do vencimento (a antecedência de cada empresa é conferida na volta, com a regra dela). */
const ANTES_DE_VENCER = 3;
const DEPOIS_DE_VENCER = 30;
/** Pelo WhatsApp o Pix sai sozinho na mensagem seguinte, para copiar inteiro. */
const PIX_NA_MENSAGEM = 'Esta conta tem Pix: o copia e cola vem na próxima mensagem.';
const PIX_NA_CONVERSA = 'Esta conta tem Pix: peça o copia e cola ao Mister, na conversa.';

/**
 * Toda conta lançada, no mesmo aviso do boleto de sempre (a mesma chave: o que já está aberto continua). Lembra um dia antes, no dia e
 * quando passa.
 */
export function situacaoDaContaVencendo(c: ContaVencendo, agora: Date): Situacao | null {
  const dias = diasEntre(diaDoAvisoDaLoja(agora, c.fuso), c.vencimento);
  if (dias > ANTES_DE_VENCER || dias < -DEPOIS_DE_VENCER) return null;
  const dia = diaMes(c.vencimento);
  const quando = dias > 1 ? `vence em ${dias} dias (${dia})` : dias === 1 ? `vence amanhã (${dia})` : dias === 0 ? `vence hoje (${dia})` : `venceu em ${dia} e não foi marcada como paga`;
  const paraOPix = c.pix ? recebedorDoPix(c.pix) : null;
  const detalhe = (depoisDePagar: string) => juntar([
    c.linhaDigitavel && `Linha digitável: ${c.linhaDigitavel}`,
    c.pix && `${PIX_NA_MENSAGEM}${paraOPix ? ` Pix para: ${paraOPix}.` : ''}`,
    !c.linhaDigitavel && !c.pix && 'Não tenho o código para pagar: ele está no papel ou no site da empresa.',
    depoisDePagar,
  ], '\n\n');
  return {
    tenantId: c.tenantId,
    unidadeId: c.lojaId,
    tipo: 'boleto_vencendo',
    chave: `boleto:${c.tituloId}`,
    // Este aviso só vai a quem vê valores (`PERMISSAO_DO_AVISO`), como sempre foi.
    titulo: `Conta ${quando} · ${c.quem} · ${reaisDe(c.centavos)}`,
    detalhe: detalhe('Depois de pagar no banco, toque em "Já paguei": eu paro de avisar e procuro o pagamento no extrato.'),
    dados: {
      marco: dias > 1 ? 'antes' : dias === 1 ? 'vespera' : dias === 0 ? 'dia' : 'vencido',
      contaId: c.id, tituloId: c.tituloId, vencimento: c.vencimento, dias, soPresidente: c.soPresidente,
      // O botão "Já paguei" é só do presidente.
      detalheDoGerente: detalhe('Quem diz que já pagou é o presidente: aí eu paro de avisar e procuro o pagamento no extrato.'),
      ...(c.documentoId ? { documentoId: c.documentoId } : {}),
      ...(c.pix ? { pix: c.pix } : {}),
    },
  };
}

// ─────────────────────────────── a conta segurada ───────────────────────────────

/** A mensagem com botões é cortada em 1.024 letras, e o fim dela diz por onde confirmar: só cabem os primeiros motivos. */
const MOTIVOS_NA_MENSAGEM = 3;

/** Na hora, só ao presidente (CB-3). Se o gerente pede que ele olhe, sai de novo, com o nome de quem pediu. */
export function situacaoDaContaSegurada(c: ContaSegurada, agora: Date): Situacao {
  const quando = c.vencimento ? venceEm(c.vencimento, dataNoFusoDaLoja(agora, c.fuso)) : null;
  const sobram = c.motivos.length - MOTIVOS_NA_MENSAGEM;
  const motivos = [...c.motivos.slice(0, MOTIVOS_NA_MENSAGEM), ...(sobram > 0 ? [`E mais ${sobram}: veja na conta.`] : [])];
  const ligue = c.fornecedor
    ? `Antes de pagar, ligue para ${c.fornecedor}${c.telefone ? ` no ${c.telefone}, o número do seu cadastro` : ''}, nunca no número da cobrança.`
    : 'Antes de pagar, confirme pelo caminho oficial de quem cobra, nunca pelo telefone que veio na cobrança.';
  return {
    tenantId: c.tenantId,
    unidadeId: c.lojaId,
    tipo: 'conta_segurada',
    chave: `conta:${c.id}`,
    titulo: `Conta segurada: ${c.quem}${naLoja(c.loja)}`,
    detalhe: juntar([
      c.pediu && `${c.pediu.nome ?? 'O gerente'} pediu para você olhar.`,
      juntar([c.centavos != null && reaisDe(c.centavos), quando], ' · '),
      `Segurei e não lancei${motivos.length ? `:\n${motivos.map((m) => `• ${m}`).join('\n')}` : '.'}`,
      ligue,
    ], '\n\n'),
    dados: {
      marco: c.pediu ? `pediu:${c.pediu.em}` : 'segurada', contaId: c.id, versao: c.versao, vencimento: c.vencimento, doFornecedor: !!c.fornecedor, soPresidente: true,
      ...(c.centavos ? {} : { semValor: true }),
    },
  };
}

/** O gerente recebeu um pedido de "a conta mudou": o presidente fica sabendo, e nada muda (CB-7). */
export function situacaoDoPedidoDeMudanca(p: { tenantId: string; id: string; fornecedor: string; quem: string | null }): Situacao {
  return {
    tenantId: p.tenantId,
    unidadeId: null,
    tipo: 'conta_fornecedor_pediu',
    chave: `pedido:${p.id}`,
    titulo: `${p.fornecedor}: pediram para mudar a conta em que recebe`,
    detalhe: `${p.quem ?? 'O gerente'} me contou que chegou um pedido para mudar a conta deste fornecedor. Não mudei nada e não guardei o número que veio.\n\n"A conta mudou" é o jeito mais comum do golpe com fornecedor. Ligue para ele no número do seu cadastro. Se for verdade, quem muda é você, em Cadastros › Fornecedores.`,
    dados: { marco: 'pediu', soPresidente: true },
  };
}

// ─────────────────────────────── o aviso de corte ───────────────────────────────

export const corteDe = (categoria: string): string => `Aviso de corte${doServico(categoria)}`;

/** CB-10: na hora em que o papel é lido, e de novo no último dia seguro. Vai ao presidente e ao gerente da loja. */
export function situacaoDoCorte(c: ContaComCorte, agora: Date): Situacao {
  const dia = diaDoAvisoDaLoja(agora, c.fuso);
  const chegouODia = !!c.ultimoDia && c.ultimoDia <= dia;
  const conta = (comValor: boolean) => juntar([c.quem, comValor && c.centavos != null && reaisDe(c.centavos), c.vencimento && venceEm(c.vencimento, dia)], ' · ');
  const quando = c.aPartirDe
    ? juntar([`O corte pode começar em ${diaMes(c.aPartirDe)}.`, c.ultimoDia && (chegouODia && c.ultimoDia < dia ? `O último dia seguro para pagar era ${diaMes(c.ultimoDia)}.` : `Último dia seguro para pagar: ${diaMes(c.ultimoDia)}.`)], ' ')
    : 'O papel não diz o dia do corte. Confirme com a empresa e pague quanto antes.';
  const falta = c.naLista ? null : 'Esta conta ainda não foi lançada. Confira quem recebe em Financeiro › Contas a pagar antes de pagar.';
  const detalhe = (comValor: boolean) => juntar([`${conta(comValor)}.`, quando, falta], '\n\n');
  return {
    tenantId: c.tenantId,
    unidadeId: c.lojaId,
    tipo: 'conta_aviso_de_corte',
    chave: `corte:${c.id}`,
    titulo: `${corteDe(c.categoria)}${naLoja(c.loja)}${chegouODia && c.ultimoDia === dia ? ': hoje é o último dia seguro para pagar' : ''}`,
    detalhe: detalhe(false),
    dados: { marco: chegouODia ? 'ultimo_dia' : 'chegou', contaId: c.id, naLista: c.naLista, aPartirDe: c.aPartirDe, ultimoDia: c.ultimoDia, detalheComValor: detalhe(true) },
  };
}

// ─────────────────────────────── a conta de todo mês que não chegou ───────────────────────────────

/** CB-8: três dias depois do dia em que costuma chegar, e de novo a cada seis. */
const ATRASO = 3;
const DE_NOVO = 6;
const DE_FABRICA: Record<string, string> = { luz: 'de luz', agua: 'de água', gas: 'de gás', internet: 'de internet' };
/** "A conta de luz", `A conta "Contador"` */
export const aContaDe = (nome: string): string => (DE_FABRICA[categoriaDe(nome)] ? `A conta ${DE_FABRICA[categoriaDe(nome)]}` : `A conta "${nome}"`);
/** O dia em que o Mister pergunta de novo, se ela não aparecer. */
export function perguntaDeNovo(esperada: string, dia: string): string {
  const voltas = Math.max(0, Math.floor((diasEntre(esperada, dia) - ATRASO) / DE_NOVO));
  return somarDias(esperada, ATRASO + DE_NOVO * (voltas + 1));
}
export const chaveDaEsperada = (c: { id: string; esperada: string }): string => `${c.id}:${c.esperada}`;

export function situacaoDaContaQueNaoChegou(c: ContaEsperada, agora: Date): Situacao | null {
  const dia = diaDoAvisoDaLoja(agora, c.fuso);
  const dias = diasEntre(c.esperada, dia);
  if (dias < ATRASO) return null;
  return {
    tenantId: c.tenantId,
    unidadeId: c.lojaId,
    tipo: 'conta_nao_chegou',
    chave: chaveDaEsperada(c),
    titulo: `${aContaDe(c.nome)}${c.loja ? ` da loja ${c.loja.replace(/^loja\s+/i, '')}` : ''} ainda não chegou`,
    detalhe: `Ela costuma chegar até o dia ${c.ate}. Hoje é ${diaMes(dia)}, e ela não apareceu. Consegue ver no site da empresa, ou me mandar a foto quando ela chegar?\n\nSe ela não aparecer, pergunto de novo ${noDia(perguntaDeNovo(c.esperada, dia))}.`,
    dados: { marco: `volta:${Math.floor((dias - ATRASO) / DE_NOVO)}`, todoMesId: c.id, esperada: c.esperada, soPresidente: c.soPresidente },
  };
}

// ─────────────────────────────── o pagamento no extrato ───────────────────────────────

/** CB-5: quem tocou "Já paguei" recebe a linha do banco, e um toque dá a baixa. */
export function situacaoDoExtrato(c: ContaNoExtrato): Situacao {
  return {
    tenantId: c.tenantId,
    unidadeId: c.lojaId,
    tipo: 'conta_no_extrato',
    chave: `extrato:${c.id}:${c.linha.id}`,
    titulo: `Achei no extrato um pagamento que pode ser o de ${c.quem}`,
    detalhe: `${c.linha.descricao ? `${c.linha.descricao}, ` : ''}${reaisDe(c.centavos)}, em ${diaMes(c.linha.data)}. O valor bate com a conta. Dou a baixa?`,
    dados: { marco: 'achei', contaId: c.id, linhaId: c.linha.id, soPresidente: true },
  };
}

// ─────────────────────────────── o fornecedor que mudou ───────────────────────────────

/** O que mudou, em palavras: a conta e a chave nunca vão na mensagem. */
export function oQueMudou(campos: readonly string[]): string {
  const partes = [
    campos.includes('cnpj') && 'o CNPJ',
    campos.some((c) => ['banco', 'agencia', 'conta', 'conta_tipo', 'contaTipo'].includes(c)) && 'a conta do banco',
    campos.some((c) => c.toLowerCase().startsWith('pix')) && 'a chave Pix',
  ].filter((p): p is string => !!p);
  return partes.length > 1 ? `${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}` : (partes[0] ?? 'como ele recebe');
}

/** CB-7: todo presidente e o gerente da loja ficam sabendo que alguém mudou como um fornecedor recebe. */
export function situacaoDoFornecedorQueMudou(f: FornecedorQueMudou): Situacao {
  const em = new Date(f.em);
  return {
    tenantId: f.tenantId,
    unidadeId: null,
    tipo: 'conta_fornecedor_mudou',
    chave: `mudou:${f.id}`,
    titulo: `Mudou como o fornecedor ${f.fornecedor} recebe`,
    detalhe: `Mudou ${oQueMudou(f.campos)}. Quem mudou: ${f.quem ?? 'o presidente'}, em ${diaMes(dataNoFusoDaLoja(em, null))} às ${horaNoFuso(em)}, com o PIN de aprovação.\n\nSe ninguém da empresa fez isso, não pague este fornecedor e confira em Cadastros › Fornecedores.`,
    dados: { marco: 'mudou', fornecedorId: f.fornecedorId },
  };
}

// ─────────────────────────────── o golpe do Pix ───────────────────────────────

/** CB-13: o Banco Central dá 80 dias, contados do Pix, para pedir a devolução. */
export const DIAS_PARA_CONTESTAR = 80;
/** De quantos em quantos dias o Mister pergunta se o banco respondeu. */
const PERGUNTA_A_CADA = 5;
export type PassoDoGolpe = 'contou' | 'provas' | 'pediu';
/** O que o aviso guarda do golpe. A conta e a chave de quem recebeu nunca ficam aqui. */
export interface GolpeAberto { tenantId: string; unidadeId: string | null; contaId: string; quem: string; pixEm: string; passo: PassoDoGolpe; passoEm: string; comprovanteId: string | null }

export const prazoDoGolpe = (pixEm: string): string => somarDias(pixEm, DIAS_PARA_CONTESTAR);

/** A pergunta de cinco em cinco dias. Depois do prazo, some: não há mais o que pedir. */
export function situacaoDoGolpe(g: GolpeAberto, agora: Date): Situacao | null {
  const hoje = diaDoAvisoDaLoja(agora, null);
  const prazo = prazoDoGolpe(g.pixEm);
  if (hoje > prazo) return null;
  const voltas = Math.max(0, Math.floor(diasEntre(g.passoEm, hoje) / PERGUNTA_A_CADA));
  const pediu = g.passo === 'pediu';
  return {
    tenantId: g.tenantId,
    unidadeId: g.unidadeId,
    tipo: 'conta_golpe_do_pix',
    chave: `golpe:${g.contaId}`,
    titulo: pediu ? `O banco já respondeu sobre o Pix de ${g.quem}?` : `Você já pediu a devolução do Pix de ${g.quem}?`,
    detalhe: pediu
      ? `Você pediu a devolução do Pix de ${diaMes(g.pixEm)}. Me conte o que o banco respondeu. Se não respondeu, pergunto de novo em ${PERGUNTA_A_CADA} dias.`
      : `O Pix de ${diaMes(g.pixEm)} foi para outra pessoa. Quem pede a devolução é você, no aplicativo do seu banco, até ${diaMes(prazo)}/${prazo.slice(0, 4)}. Quanto antes, maior a chance.`,
    dados: { marco: `${g.passo}:${voltas}`, contaId: g.contaId, quem: g.quem, pixEm: g.pixEm, passo: g.passo, passoEm: g.passoEm, comprovanteId: g.comprovanteId, soPresidente: true },
  };
}

// ─────────────────────────────── quem recebe e os botões ───────────────────────────────

const SO_DO_PRESIDENTE: readonly string[] = ['conta_segurada', 'conta_fornecedor_pediu', 'conta_no_extrato', 'conta_golpe_do_pix'];

/** Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque e no "Para você". */
export function contaPodeIrA(a: { tipo: string; dados?: unknown }, nivel: string | null | undefined): boolean {
  if (nivel === 'presidente' || (a.tipo !== 'boleto_vencendo' && !ehAvisoDasContas(a.tipo))) return true;
  return !SO_DO_PRESIDENTE.includes(a.tipo) && (a.dados as any)?.soPresidente !== true;
}

/**
 * O texto do aviso para esta pessoa: com o valor da conta para quem o vê, e sem o botão que só o presidente tem. Na tela não há mensagem
 * seguinte: o Pix se pede na conversa.
 */
export function paraEstaPessoa(texto: string, a: { detalhe?: string | null; dados?: unknown }, p: { nivel: string | null | undefined; veValores: boolean; naTela?: boolean }): string {
  const d = (a.dados ?? {}) as { detalheComValor?: unknown; detalheDoGerente?: unknown };
  const outro = p.nivel !== 'presidente' && typeof d.detalheDoGerente === 'string' ? d.detalheDoGerente : p.veValores && typeof d.detalheComValor === 'string' ? d.detalheComValor : null;
  const dito = outro && a.detalhe ? texto.split(a.detalhe).join(outro) : texto;
  return p.naTela ? dito.split(PIX_NA_MENSAGEM).join(PIX_NA_CONVERSA) : dito;
}

/** Até quando faz diferença responder. */
export function prazoDoAvisoDaConta(a: { tipo: string; dados?: any }): string | null {
  const d = a.dados ?? {};
  const dia = a.tipo === 'conta_segurada' ? d.vencimento : a.tipo === 'conta_aviso_de_corte' ? d.ultimoDia : a.tipo === 'conta_golpe_do_pix' && ehDia(d.pixEm) ? prazoDoGolpe(d.pixEm) : null;
  return ehDia(dia) ? dia : null;
}

/** O que acontece se ninguém responder, no "Para você". `null` = o aviso não é de uma conta. */
export function seNinguemResponderAConta(a: { tipo: string; dados?: any }, hoje: string): string | null {
  const d = a.dados ?? {};
  switch (a.tipo) {
    case 'conta_segurada': return 'a conta continua segurada, fora das contas a pagar';
    case 'conta_aviso_de_corte':
      if (!ehDia(d.aPartirDe)) return 'o aviso continua aberto até a conta ser paga';
      return d.aPartirDe > hoje ? `o corte pode começar em ${diaMes(d.aPartirDe)}` : 'o corte já pode acontecer';
    case 'conta_fornecedor_pediu': return 'nada muda no cadastro do fornecedor';
    case 'conta_fornecedor_mudou': return 'a mudança continua valendo';
    case 'conta_nao_chegou': return ehDia(d.esperada) ? `pergunto de novo em ${diaMes(perguntaDeNovo(d.esperada, hoje))}` : 'pergunto de novo daqui a alguns dias';
    case 'conta_no_extrato': return 'a conta continua esperando o comprovante';
    case 'conta_golpe_do_pix': {
      const prazo = ehDia(d.pixEm) ? prazoDoGolpe(d.pixEm) : null;
      return prazo ? `o prazo para pedir a devolução acaba em ${diaMes(prazo)}/${prazo.slice(0, 4)}` : null;
    }
    default: return null;
  }
}

/** O aviso é de uma conta daqui? O do vencimento é o de sempre, e só o da conta conferida leva a conta. */
export const ehDeUmaConta = (a: { tipo: string; dados?: unknown }): boolean => ehAvisoDasContas(a.tipo) || (a.tipo === 'boleto_vencendo' && !!(a.dados as any)?.contaId);
/** O Pix da mensagem seguinte: vai a todos que recebem o aviso da conta, com botão ou sem (o gerente, a conexão por QR Code). */
export function pixDaConta(a: { tipo: string; dados?: unknown }): string | null {
  const pix = ehDeUmaConta(a) ? (a.dados as any)?.pix : null;
  return typeof pix === 'string' && pix ? pix : null;
}

/**
 * Pela conexão por QR Code não há botão, e um "1" respondido autoriza a última proposta da pessoa, que é outra coisa: o aviso sai sem os
 * botões e com o lugar de responder (a régua das notas de compra). O que só abre a conta ou o papel não pede resposta.
 */
export function contaPelaConexao<B extends { id: string }>(texto: string, botoes: B[], semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela) return { texto, botoes };
  const pedeResposta = botoes.some((b) => !b.id.startsWith(`${PREFIXO_DAS_CONTAS}ver:`) && !b.id.startsWith('doc:pdf:'));
  return { texto: pedeResposta ? `${texto}\n\n${RESPONDA_NA_TELA}` : texto, botoes: [] };
}

/** "Mando a foto" só vale na conversa: na tela não há por onde mandar uma. */
export const contaSoNaConversa = (botaoId: string): boolean => botaoId.startsWith(`${PREFIXO_DAS_CONTAS}foto:`);

const botao = (acao: string, titulo: string, ...partes: (string | null | undefined)[]): Botao => ({ id: `${PREFIXO_DAS_CONTAS}${[acao, ...partes.filter((p) => p)].join(':')}`, titulo });

export const BOTOES = {
  verAConta: (contaId: string) => botao('ver', 'Ver a conta', contaId),
  jaPaguei: (contaId: string) => botao('pago', 'Já paguei', contaId),
  /** `comprovanteId`: o que a pessoa mandou por foto, que vira a prova da baixa (e do golpe, abaixo). */
  baixaComPin: (contaId: string, comprovanteId?: string) => botao('baixa', 'Dar baixa com o PIN', contaId, comprovanteId),
  desfazerJaPaguei: (contaId: string) => botao('despago', 'Desfazer', contaId),
  liguei: (contaId: string, versao: string, doFornecedor: boolean) => botao('liguei', doFornecedor ? 'Liguei: é dele' : 'Conferi: é real', contaId, versao),
  naoEDele: (contaId: string, versao: string, doFornecedor: boolean) => botao('naoedele', doFornecedor ? 'Não é dele' : 'Não é de verdade', contaId, versao),
  lancar: (contaId: string, versao: string) => botao('lancar', 'Lançar', contaId, versao),
  agoraNao: (contaId: string) => botao('agoranao', 'Agora não', contaId),
  darABaixa: (contaId: string, linhaId: string) => botao('extrato', 'Dar a baixa', contaId, linhaId),
  naoEEste: (contaId: string, linhaId: string) => botao('naoeste', 'Não é este', contaId, linhaId),
  mandoAFoto: (todoMesId: string) => botao('foto', 'Mando a foto', todoMesId),
  debito: (todoMesId: string, esperada: string) => botao('debito', 'Débito automático', todoMesId, esperada),
  naoVemMais: (todoMesId: string) => botao('naovem', 'Não vem mais', todoMesId),
  juntarAsProvas: (contaId: string, comprovanteId?: string) => botao('provas', 'Juntar as provas', contaId, comprovanteId),
  jaPediADevolucao: (contaId: string, comprovanteId?: string) => botao('pedi', 'Já pedi a devolução', contaId, comprovanteId),
  devolveram: (contaId: string) => botao('voltou', 'Devolveram', contaId),
  naoDevolveram: (contaId: string) => botao('naovoltou', 'Não devolveram', contaId),
  podeAvisar: (contaId: string) => botao('avisa', 'Pode avisar', contaId),
  podeAvisarDoFornecedor: (fornecedorId: string) => botao('avisaforn', 'Pode avisar', fornecedorId),
  deixa: (id: string) => botao('deixa', 'Deixa', id),
  oQueDizQuemCobra: (quemCobraId: string) => botao('fonte', 'Ver o que ele diz', quemCobraId),
} as const;

const texto = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Os botões de um aviso aberto das contas, para quem o recebe. Quem toca é conferido de novo na hora. */
export function botoesDoAvisoDasContas(a: { tipo: string; dados?: any }, nivel: string): Botao[] {
  const presidente = nivel === 'presidente';
  const d = a.dados ?? {};
  const contaId = texto(d.contaId);
  switch (a.tipo) {
    case 'boleto_vencendo':
      if (!presidente || !contaId) return [];
      return [BOTOES.jaPaguei(contaId), texto(d.documentoId) ? { id: `doc:pdf:${d.documentoId}`, titulo: 'Ver o PDF' } : BOTOES.verAConta(contaId)];
    case 'conta_segurada': {
      const versao = texto(d.versao);
      const doFornecedor = d.doFornecedor === true;
      if (!presidente || !contaId) return [];
      // Sem o valor não há o que liberar: a conta se lança à mão, com o papel.
      return [
        ...(versao && d.semValor !== true ? [BOTOES.liguei(contaId, versao, doFornecedor)] : []),
        ...(versao ? [BOTOES.naoEDele(contaId, versao, doFornecedor)] : []),
        BOTOES.verAConta(contaId),
      ];
    }
    case 'conta_aviso_de_corte':
      if (!contaId) return [];
      return presidente && d.naLista === true ? [BOTOES.jaPaguei(contaId), BOTOES.verAConta(contaId)] : [BOTOES.verAConta(contaId)];
    case 'conta_nao_chegou': {
      const mensal = texto(d.todoMesId);
      return mensal && texto(d.esperada) ? [BOTOES.mandoAFoto(mensal), BOTOES.debito(mensal, d.esperada), BOTOES.naoVemMais(mensal)] : [];
    }
    case 'conta_no_extrato':
      return presidente && contaId && texto(d.linhaId) ? [BOTOES.darABaixa(contaId, d.linhaId), BOTOES.naoEEste(contaId, d.linhaId)] : [];
    case 'conta_golpe_do_pix':
      if (!presidente || !contaId) return [];
      return d.passo === 'pediu' ? [BOTOES.devolveram(contaId), BOTOES.naoDevolveram(contaId)] : [BOTOES.juntarAsProvas(contaId), BOTOES.jaPediADevolucao(contaId)];
    default:
      return [];
  }
}
