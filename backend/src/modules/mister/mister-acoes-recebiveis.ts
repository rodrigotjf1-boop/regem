// ACEITAR A DIFERENÇA E FECHAR O MÊS PELO MISTER (fase CN5 de "Conciliação de vendas, taxas e banco", CN-6 e CN-12) — regras puras. Quem lê o
// banco e faz é `mister-recebiveis.service.ts`, sempre pelos serviços da tela.
//
//  • `aceitar_diferenca`: um recebível por pedido, o que a consulta mostrou, com o motivo nas palavras da pessoa (V132).
//  • `fechar_conciliacao`: o mês inteiro, em todas as lojas, só quando o extrato o cobre e nada mais pede a pessoa.
//  • As duas são do presidente, com o PIN de aprovação, e nenhuma move dinheiro. Casar à mão, reconhecer o retido, desfazer, reabrir e mudar
//    o combinado são só na tela.
import { ehMes, type Situacao, type TipoDoAjuste } from '../conciliacao/conciliacao.regras';
import { comMaiuscula, mesEscrito, quantos, reais } from '../conciliacao/conciliacao.textos';
import { deFora, nomes } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { ONDE_FICA_A_CONCILIACAO } from './mister-avisos-recebiveis';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ACOES_DA_CONCILIACAO = ['aceitar_diferenca', 'fechar_conciliacao'] as const;
export type AcaoDaConciliacao = (typeof ACOES_DA_CONCILIACAO)[number];
export const ehAcaoDaConciliacao = (a: unknown): a is AcaoDaConciliacao => (ACOES_DA_CONCILIACAO as readonly unknown[]).includes(a);
export type ParametrosDaConciliacao =
  | { acao: 'aceitar_diferenca'; mes: string; chave: string; motivo: string }
  | { acao: 'fechar_conciliacao'; mes: string };

/** O motivo do ajuste, com o tamanho da tela. */
const MOTIVO_MIN = 3;
const MOTIVO_MAX = 300;

export const TEXTOS_DA_CONCILIACAO_NO_MISTER = {
  indisponivel: 'A conciliação não está ligada nesta conta.',
  soPresidente: 'Quem vê os repasses e o banco, aceita a diferença e fecha o mês é o presidente.',
  pinDaSessao: 'Os repasses e o banco têm valores, e eles aparecem depois do PIN.',
  crieOPin: 'Para aceitar uma diferença ou fechar o mês, crie antes o seu PIN de aprovação, em Mister › Pessoas.',
  digaOMes: 'Diga em mesDaConciliacao o mês a fechar, no formato AAAA-MM.',
  digaORecebivel: 'Consulte conciliacao_do_banco e copie em recebivelDaConciliacao o campo "recebivel" da linha, como veio. Não mostre esse código à pessoa.',
  naoAcheiORecebivel: 'Este recebível não está mais neste mês. Consulte conciliacao_do_banco de novo e copie o campo "recebivel" da linha, como veio.',
  pecaOMotivo: 'Falta o motivo. Pergunte à pessoa por que aceitar (vai para o histórico, com o nome dela) e mande em motivoDaDiferenca, nas palavras dela.',
  motivoSemOrigem: 'O motivo tem de ser o que a pessoa disse nesta conversa. Pergunte a ela e use as palavras dela.',
  emAndamento: 'Esse mesmo pedido já foi autorizado e está em andamento. O resultado chega na conversa.',
} as const;
const T = TEXTOS_DA_CONCILIACAO_NO_MISTER;

const linha = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/** O mês e a chave num campo só: a IA copia, e a régua da chave é a da tela (`dto/conciliacao.dto.ts`). */
const REFERENCIA = /^(20\d{2}-(?:0[1-9]|1[0-2]))\|([0-9A-Za-z:_-]{1,160})$/;
export const referenciaDoRecebivel = (mes: string, chave: string): string => `${mes}|${chave}`;
export function lerReferencia(v: unknown): { mes: string; chave: string } | null {
  const m = REFERENCIA.exec(linha(v));
  return m ? { mes: m[1], chave: m[2] } : null;
}

/** O formato do pedido (V134: o vazio é "não disse"). O que depende do banco se confere no serviço. */
export function conferirConciliacao(acao: AcaoDaConciliacao, en: Record<string, unknown>): { parametros: ParametrosDaConciliacao; resumo: string } | { erro: string } {
  if (acao === 'fechar_conciliacao') {
    const mes = linha(en.mesDaConciliacao);
    return ehMes(mes) ? { parametros: { acao, mes }, resumo: `Fechar ${mesEscrito(mes)}.` } : { erro: T.digaOMes };
  }
  const qual = lerReferencia(en.recebivelDaConciliacao);
  if (!qual) return { erro: T.digaORecebivel };
  const motivo = linha(en.motivoDaDiferenca);
  if (motivo.length < MOTIVO_MIN || motivo.length > MOTIVO_MAX) return { erro: T.pecaOMotivo };
  return { parametros: { acao, ...qual, motivo }, resumo: 'Aceitar a diferença de um recebível.' };
}

/** O que a mensagem mostrou e a proposta guarda (V125). */
export interface PedidoPronto { parametros: Record<string, unknown>; resumo: string; alvo: string }

/** Do recebível aberto (a resposta da gaveta), o que o pedido de aceitar usa. */
export interface RecebivelLido {
  mes: string;
  mesAberto: boolean;
  linha: { chave: string; versao: string; situacao: Situacao; nome: string; detalhe: string; loja: string; unidadeId: string | null };
  faixa: { titulo: string; texto: string };
  acoes: { aceitar: { tipo: TipoDoAjuste; centavos: number } | null };
}

/** Por que este recebível não tem o que aceitar, e o caminho que serve (V131). */
export function porQueNaoAceita(r: RecebivelLido): string {
  if (!r.mesAberto) return `${comMaiuscula(mesEscrito(r.mes))} está fechado. Para mudar, reabra o mês na tela, em ${ONDE_FICA_A_CONCILIACAO}.`;
  switch (r.linha.situacao) {
    case 'retido':
      return 'O repasse retido não se aceita: a pessoa diz se reconhece o contrato. "Reconheço", com o PIN, e "Não reconheço" ficam na tela.';
    case 'semvenda':
      return 'Este dinheiro entrou sem venda: não há diferença a aceitar. Pergunte à pessoa o que é e use classificar_banco.';
    case 'faltadado':
      return 'Falta o dado para conferir: ninguém informou quanto devia cair, então não há diferença a aceitar.';
    case 'caminho':
      return 'Este recebível ainda está a caminho: não há diferença a aceitar.';
    case 'acima':
      return 'A taxa confere; o que passou do combinado foi o prazo. Na tela, o botão é "Ciente do prazo".';
    // O dinheiro chegou depois de a pessoa aceitar que não vinha: a frase da tela já diz o caminho.
    case 'diferenca':
      return `${r.faixa.titulo}. ${r.faixa.texto} Desfazer é na tela.`;
    case 'aceito':
      return 'Esta diferença já foi aceita. Para voltar atrás, desfaça na tela.';
    case 'bateu':
      return 'Este recebível bateu: não há diferença a aceitar.';
    default:
      return `Não há o que aceitar neste recebível agora. Veja como ele está em ${ONDE_FICA_A_CONCILIACAO}.`;
  }
}

/** "Repasse da 99, semana de 30/11 a 06/12, 22 pedidos, da Loja Norte". */
function qualRecebivel(l: RecebivelLido['linha']): string {
  const partes = [l.nome, l.detalhe].map((t) => deFora(t.replace(/\s·\s/g, ', '), 120)).filter(Boolean);
  return `${partes.join(', ')}${l.unidadeId ? `, da ${deFora(l.loja, 40)}` : ''}`;
}
function fraseDoAceite({ tipo, centavos }: { tipo: TipoDoAjuste; centavos: number }): string {
  const valor = reais(Math.abs(centavos));
  if (tipo === 'nao_caiu') return `aceitar que ${valor} não vem`;
  if (tipo === 'golpe') return `aceitar a perda de ${valor}`;
  if (tipo === 'taxa') return `aceitar ${valor} cobrados a mais`;
  return `aceitar a diferença de ${valor}${centavos < 0 ? ', que veio a mais' : ''}`;
}
export function prontoParaAceitar(r: RecebivelLido, motivo: string): PedidoPronto | { erro: string } {
  const { aceitar } = r.acoes;
  if (!aceitar) return { erro: porQueNaoAceita(r) };
  const frase = fraseDoAceite(aceitar);
  const qual = qualRecebivel(r.linha);
  const dito = `Motivo: "${deFora(motivo, MOTIVO_MAX)}"`;
  return {
    parametros: {
      acao: 'aceitar_diferenca', mes: r.mes, chave: r.linha.chave, versao: r.linha.versao, motivo,
      titulo: `${comMaiuscula(frase)}?`, linhas: [qual, dito], centavos: Math.abs(aceitar.centavos),
    },
    resumo: `Vou ${frase}: ${qual}.\n${dito}.\nVira um ajuste de conciliação: nenhum dinheiro se move, e dá para desfazer na tela.`,
    alvo: `recebivel:${r.mes}:${r.linha.chave}`,
  };
}

/** Do mês da tela, em todas as lojas e sem filtro, o que o pedido de fechar usa. */
export interface MesParaFechar {
  mes: string;
  nome: string;
  versao: string;
  fechamento: { texto: string } | null;
  lojas: readonly { nome: string }[];
  conta: { recebiveis: number; deviaCentavos: number; caiuCentavos: number };
  lista: { contagem: readonly { situacao: string; n: number }[] };
  fechar: { pode: boolean; motivos: readonly { texto: string }[]; resumoPara: string | null } | null;
}
export function prontoParaFechar(m: MesParaFechar): PedidoPronto | { erro: string } {
  const mes = mesEscrito(m.mes);
  if (m.fechamento) return { erro: `${m.nome} já está fechado. ${m.fechamento.texto}` };
  if (!m.fechar?.pode) return { erro: `${comMaiuscula(mes)} ainda não fecha. ${(m.fechar?.motivos ?? []).map((x) => x.texto).join(' ')}`.trim() };
  const quantosHa = (situacao: string) => m.lista.contagem.find((c) => c.situacao === situacao)?.n ?? 0;
  const aceitos = quantosHa('aceito');
  const semDado = quantosHa('faltadado');
  const varias = m.lojas.length > 1;
  const conta = [
    `${quantos(m.conta.recebiveis, 'recebível', 'recebíveis')}: ${reais(m.conta.deviaCentavos)} deviam cair e ${reais(m.conta.caiuCentavos)} caíram`,
    ...(aceitos ? [quantos(aceitos, 'ajuste aceito', 'ajustes aceitos')] : []),
    ...(semDado ? [`${semDado === 1 ? 'Fica 1' : `Ficam ${semDado}`} fora da conta, sem o dado para conferir`] : []),
  ];
  const { resumoPara } = m.fechar;
  return {
    parametros: {
      acao: 'fechar_conciliacao', mes: m.mes, versao: m.versao, titulo: `Fechar ${mes}?`,
      linhas: [
        ...conta,
        ...(varias ? [`Vale para as ${m.lojas.length} lojas: ${nomes(m.lojas.map((l) => deFora(l.nome, 40)))}`] : []),
        ...(resumoPara ? [`O resumo do mês vai para ${resumoPara}`] : []),
      ],
    },
    // O endereço da contabilidade fica na página do PIN: à IA vai só que o resumo sai.
    resumo: `Vou fechar ${mes}${varias ? `, nas ${m.lojas.length} lojas` : ''}. ${conta.join('. ')}.${resumoPara ? ' O resumo do mês vai para a contabilidade.' : ''}\nFechado, nada dele muda sem você reabrir.`,
    alvo: `mes:${m.mes}`,
  };
}

/** O que a página do PIN e "Para você" mostram: só o que ficou gravado na proposta, nunca relido. */
export function apresentacaoDaConciliacao(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null; valor: number | null; botao: string } | null {
  const d = p.parametros ?? {};
  if (!ehAcaoDaConciliacao(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  const aceitar = p.procedimento === 'aceitar_diferenca';
  return {
    titulo: String(d.titulo),
    itens: d.linhas.map(String),
    detalhe: aceitar
      ? 'Vira um ajuste de conciliação, com o seu nome e o motivo. Nenhum dinheiro se move. Dá para desfazer na tela enquanto o mês estiver aberto.'
      : 'Fechado, nada dele muda sem você reabrir.',
    // Em reais, como nas contas a pagar.
    valor: typeof d.centavos === 'number' ? d.centavos / 100 : null,
    botao: aceitar ? 'Aceitar' : 'Fechar o mês',
  };
}

/** "Não deu: …": o motivo exato (V131), começando em minúscula e sem o ponto final. */
export function motivoDaRecusaDaConciliacao(r: { message?: unknown; code?: unknown }, p: { procedimento: string; mes?: unknown }): string {
  const mes = ehMes(p.mes) ? mesEscrito(p.mes) : 'o mês';
  const frase = deFora(String(r.message ?? ''), 260).replace(/[.\s]+$/, '');
  if (r.code === 'MUDOU')
    return p.procedimento === 'fechar_conciliacao'
      ? `${mes} mudou depois da mensagem. Nada foi fechado: me peça de novo e eu mostro como está agora`
      : 'este recebível mudou depois da mensagem. Nada foi aceito: me peça de novo e eu mostro como está agora';
  if (r.code === 'AINDA_NAO_FECHA') return `${mes} ainda não fecha. ${frase}`;
  if (r.code === 'NADA_A_ACEITAR') return 'não há mais o que aceitar neste recebível. Nada foi feito';
  return /^\p{Lu}{2}/u.test(frase) ? frase : frase.charAt(0).toLowerCase() + frase.slice(1);
}
