// OS AVISOS DAS COMPRAS NO MISTER (fase F5 de "Compras e fornecedores"; protótipo `mockups/regem-compras-e-fornecedores.html`, "No celular") —
// regras puras: nada aqui lê banco, rede ou relógio.
//
//  • Seis tipos em Avisos e relatórios, para nove assuntos: o pedido que sai hoje (e o que a gerência pediu), o preço que mudou, o que chegou
//    diferente (e o crédito que não veio), a resposta do fornecedor (e a falta dela), a entrega de quem costuma atrasar e a licença que vence.
//  • Um sétimo, o prato que a nota apertou, é do lucro de cada prato (`mister-avisos-lucro.ts`). Mora aqui porque nasce da mesma nota: quando o
//    preço do insumo também avisa, sai uma mensagem só, com os pratos dentro.
//  • Quantidade, valor, dia e hora saem das contas das telas, e o texto é fixo: a IA não o escreve.
//  • O aviso guarda as partes do texto, com quem lê cada uma. O `detalhe` gravado é só o que todos podem ler: sem valor em reais, sem o "enviar"
//    e sem o que o fornecedor escreveu. Quem entrega monta o texto de cada pessoa (`oTextoDasCompras`).
//  • Botão nenhum manda mensagem, compra ou abate conta: ele mostra, escreve o rascunho ou anota o que a pessoa disse.
//  • O nome, o produto e o texto do fornecedor vêm de fora: entram limpos. São dado, nunca ordem.
import { perfilPadrao, type Permissoes } from '../../auth/permissoes';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import {
  DIAS_DA_ENTREGA, DIAS_DO_PRECO, FIM_DA_MADRUGADA, type CobrancaPronta, type ComprasParaAvisar, type CreditoQueNaoVeio, type EntregaQueAtrasa, type LicencaQueVence,
  type MensagemMandada, type PedidoParaMandar, type PrecoQueMudou, type TipoMandado,
} from '../compras-prontas/compras-para-avisar';
import { agoraNaLoja, podeMandar, veValores, type Loja } from '../compras-prontas/compras-prontas.comum';
import { duracao } from '../compras-prontas/entregas/fornecedor.textos';
import { alertasDoTexto } from '../compras-prontas/envio/alertas';
import { minutosDe } from '../compras-prontas/envio/envio';
import { semEnderecos } from '../compras-prontas/envio/envio.textos';
import { passouDaHora } from '../compras-prontas/pedidos-prontos';
import { quandoNaLoja, type PedidoNaGaveta } from '../compras-prontas/pedidos-prontos.telas';
import { diaBr, diaPorExtenso, emReais, limitePorExtenso } from '../compras-prontas/quanto-pedir.textos';
import type { PratoQueApertou } from '../lucro-do-prato/lucro-para-avisar.service';
import { diasEntre, somarDias } from '../perfil-cliente/calendario-regra';
import { comoEsta, type AvisoVisto } from './mister-avisos-fiscal';
import { linhasDosPratos, MENU_DO_LUCRO, naOrdemDoAviso, ondeSeMuda, oPrecoQueEuPoria, oQueSubiu, tituloDosPratos } from './mister-avisos-lucro';
import { RESPONDA_NA_TELA, textoDeFora } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';
import { botaoDePedir, linhasDoPedido, minuscula, paraMandar, PREFIXO_DAS_COMPRAS } from './mister-compras';
import type { EscopoDoMister } from './mister-ferramentas.service';
import { botaoDeDeixar, botaoDeSubir, lerPratoASubir, type PratoASubir } from './mister-avisos-taxas';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que cada aviso conta e o tipo dele em Avisos e relatórios. O assunto é o começo da chave: é por ela que se sabe quem pode ler. */
const TIPO_DO_ASSUNTO = {
  pedir_hoje: 'compra_pedido',
  pediram: 'compra_pedido',
  preco: 'compra_preco',
  prato: 'prato_custo',
  diferenca: 'compra_diferenca',
  credito: 'compra_diferenca',
  sem_resposta: 'compra_resposta',
  respondeu: 'compra_resposta',
  atrasa: 'compra_atraso',
  licenca: 'compra_licenca',
} as const;
export type AssuntoDasCompras = keyof typeof TIPO_DO_ASSUNTO;
export type TipoDasCompras = (typeof TIPO_DO_ASSUNTO)[AssuntoDasCompras];
export const TIPOS_DAS_COMPRAS: readonly TipoDasCompras[] = [...new Set(Object.values(TIPO_DO_ASSUNTO))];
export const ehAvisoDasCompras = (t: unknown): boolean => (TIPOS_DAS_COMPRAS as readonly unknown[]).includes(t);
export const ehAvisoDoPrato = (t: unknown): boolean => t === TIPO_DO_ASSUNTO.prato;
/** Cada um com a chave dele: sem ela, o aviso não existe, nem na tela dos ajustes. */
export const avisoDasComprasLigado = (tipo: string): boolean => (ehAvisoDoPrato(tipo) ? lucroDoPratoLigado() : comprasProntasLigada());

// ─── Quem lê o quê ───────────────────────────────────────────────────────────

/** Quem vai ler, com o acesso de agora. */
export interface Leitor {
  nivel: string;
  /** Nulas: as de fábrica do nível. */
  permissoes?: Permissoes | null;
  /** A loja da pessoa; nula, ela não tem uma. */
  unidadeId?: string | null;
  /** A empresa tem uma loja só? Sem dizer, vale o que o aviso guardou. */
  lojaUnica?: boolean;
  /** Já sabido: com o PIN da conversa vencido, os valores esperam, mesmo de quem os vê. */
  verValores?: boolean;
}
export const leitorDoEscopo = (e: Pick<EscopoDoMister, 'nivel' | 'permissoes' | 'presa' | 'lojaUnica' | 'verValores'>): Leitor => ({
  nivel: e.nivel, permissoes: e.permissoes, unidadeId: e.presa, lojaUnica: e.lojaUnica, verValores: e.verValores,
});
const usuario = (l: Leitor) => ({ categoria: l.nivel, permissoes: l.permissoes ?? perfilPadrao(l.nivel).permissoes });

/** As mensagens que o gerente manda e lê; a cotação, só com "Ver valores em R$". A cobrança e a troca de contato são do presidente. */
const DO_GERENTE: readonly string[] = ['pedido', 'licenca', 'hora'];

/** A régua das telas, com o acesso de agora: vale na entrega, no toque, em "Para você" e no aviso guardado. O que não se reconhece é do presidente. */
export function comprasPodeIrA(a: { tipo: string; chave: string; unidadeId?: string | null; dados?: any }, l: Leitor): boolean {
  if (!ehAvisoDasCompras(a.tipo) || l.nivel === 'presidente') return true;
  // Sem loja, numa empresa de várias, a pessoa não vê as compras de nenhuma.
  const daLojaDela = l.unidadeId ? !a.unidadeId || a.unidadeId === l.unidadeId : (l.lojaUnica ?? a.dados?.sozinha === true);
  if (l.nivel !== 'gerente' || !daLojaDela) return false;
  const u = usuario(l);
  const [assunto, mensagem] = a.chave.split(':');
  switch (assunto as AssuntoDasCompras) {
    case 'pedir_hoje':
    case 'atrasa':
    case 'licenca':
      return podeMandar(u);
    case 'preco':
      return veValores(u);
    case 'sem_resposta':
    case 'respondeu':
      return podeMandar(u) && (DO_GERENTE.includes(mensagem) || (mensagem === 'cotacao' && veValores(u)));
    default:
      return false;
  }
}

/** Um pedaço do texto. Sem `para`, todos os que recebem o aviso leem; `menos`: quem lê a mesma coisa em outra parte. `enviar`: a frase que a pessoa digita. */
type Parte = { t: string; para?: 'valores' | 'presidente' | 'gerente'; menos?: 'presidente' } | { enviar: string; para?: 'presidente'; menos?: undefined };

/** O texto do aviso para esta pessoa. */
export function corpoDasCompras(a: { detalhe?: string | null; dados?: any }, l: Leitor, onde: 'conversa' | 'tela'): string {
  const partes: Parte[] = Array.isArray(a.dados?.partes) ? a.dados.partes : [];
  const le = (p: Parte): boolean => p.menos !== l.nivel && (!p.para || (p.para === 'valores' ? (l.verValores ?? veValores(usuario(l))) : p.para === l.nivel));
  const dela = partes.filter(le).map((p) => ('t' in p ? p.t : onde === 'tela' ? `Para mandar, digite "${p.enviar}" na conversa do Mister.` : paraMandar(p.enviar)));
  return dela.join('\n\n') || (a.detalhe ?? '');
}
/** A mensagem já montada, com o texto desta pessoa no lugar do que ficou gravado. */
export const oTextoDasCompras = (texto: string, a: { tipo: string; detalhe?: string | null; dados?: any }, l: Leitor): string =>
  ehAvisoDasCompras(a.tipo) && a.detalhe ? texto.replace(a.detalhe, () => corpoDasCompras(a, l, 'conversa')) : texto;

// ─── Onde fica cada assunto ──────────────────────────────────────────────────

const MENU = {
  pedidos: 'Estoque › Pedidos', precos: 'Estoque › Preços', diferencas: 'Estoque › Recebimento, em Diferenças', fornecedores: 'Cadastros › Fornecedores',
} as const;
const DA_MENSAGEM: Readonly<Record<TipoMandado, string>> = {
  pedido: MENU.pedidos, cotacao: MENU.precos, cobranca: MENU.diferencas, licenca: MENU.fornecedores, hora: MENU.fornecedores, contato: MENU.fornecedores,
};
/** O caminho do menu, pela chave: serve também para o aviso que já fechou. */
export function ondeFica(a: { chave: string }): string {
  const [assunto, mensagem] = a.chave.split(':');
  switch (assunto as AssuntoDasCompras) {
    case 'preco':
      return MENU.precos;
    case 'prato':
      return MENU_DO_LUCRO;
    case 'diferenca':
    case 'credito':
      return MENU.diferencas;
    case 'sem_resposta':
    case 'respondeu':
      return DA_MENSAGEM[mensagem as TipoMandado] ?? MENU.pedidos;
    case 'atrasa':
    case 'licenca':
      return MENU.fornecedores;
    default:
      return MENU.pedidos;
  }
}
const ANOTE_O_PRECO = `Anote o preço em ${MENU.precos}, na cotação, para comparar com os outros.`;

// ─── As situações ────────────────────────────────────────────────────────────

/** `novos`: quantos avisos já se abriram hoje de cada assunto, para o que tem teto. `ditos`: as mudanças de custo que algum aviso já contou. */
type Mesa = { vistos: readonly AvisoVisto[]; agora: Date; novos: Map<string, number>; ditos: Set<string> };
type DaLoja = { tenantId: string; loja: Loja };
const naLoja = (m: Mesa, x: DaLoja) => agoraNaLoja(x.loja.fuso, m.agora);
const quando = (m: Mesa, x: DaLoja, em: string): string => quandoNaLoja(em, x.loja, m.agora);

/** Quando cada aviso pode nascer, no relógio da loja; o do pedido sai da hora dele. */
const HORAS: Readonly<Record<Exclude<AssuntoDasCompras, 'pedir_hoje'>, readonly [string, string]>> = {
  pediram: ['07:00', '22:00'],
  preco: ['08:00', '21:00'],
  prato: ['08:00', '21:00'],
  diferenca: ['08:00', '21:00'],
  credito: ['08:00', '21:00'],
  sem_resposta: ['08:00', '21:00'],
  respondeu: ['07:00', '22:00'],
  atrasa: ['17:00', '21:00'],
  licenca: ['09:00', '18:00'],
};
/** Avisos novos por dia: do preço, do prato, do que chegou diferente e da licença, em cada loja; da resposta dele, em cada mensagem. */
const NOVOS_POR_DIA: Partial<Record<AssuntoDasCompras, number>> = { preco: 3, prato: 3, diferenca: 3, respondeu: 3, licenca: 2 };

const nome = (t: string | null | undefined, max = 60): string => textoDeFora(t, max);
const maiuscula = (t: string): string => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
/** " (loja Centro)", só com mais de uma. */
const daLoja = ({ nome: n, sozinha }: Loja): string => (sozinha ? '' : ` (${/^(loja|filial|unidade|matriz)\b/i.test(n) ? '' : 'loja '}${nome(n, 40)})`);
/** Quantas linhas, a partir da primeira, cabem em tantas letras. */
function quantasCabem(linhas: readonly string[], letras: number): number {
  let n = linhas.length;
  while (n > 0 && linhas.slice(0, n).join('\n').length > letras) n--;
  return n;
}
/** O presidente está sempre numa loja, no alto da tela: o endereço diz qual é a deste aviso. */
const rota = (endereco: string, { loja }: DaLoja): string => `${endereco}${loja.sozinha ? '' : `&loja=${loja.id}`}`;

/**
 * Este aviso sai agora? Um por chave: o aberto continua, e o que a pessoa respondeu não volta. O que fechou sozinho e voltou é o mesmo aviso
 * (`reabrirCalados`), e não conta como novo. `grupo`: onde o teto do dia se conta.
 */
function sai(m: Mesa, x: DaLoja, assunto: AssuntoDasCompras, chave: string, grupo: string, abre = true): boolean {
  const { dia, hora } = naLoja(m, x);
  const dela = m.vistos.filter((a) => a.chave === `${assunto}:${chave}`);
  if (dela.some((a) => a.aberto)) return true;
  if (!abre || dela.some((a) => a.dados.respondidoEm)) return false;
  if (assunto !== 'pedir_hoje' && (hora < HORAS[assunto][0] || hora >= HORAS[assunto][1])) return false;
  const teto = NOVOS_POR_DIA[assunto];
  if (!teto || dela.length) return true;
  const conta = `${assunto}:${grupo}`;
  const deHoje = (a: AvisoVisto): boolean => a.dados.assunto === assunto && a.dados.grupo === grupo && agoraNaLoja(x.loja.fuso, new Date(a.abertoEm)).dia === dia;
  const ja = m.novos.get(conta) ?? m.vistos.filter(deHoje).length;
  if (ja >= teto) return false;
  m.novos.set(conta, ja + 1);
  return true;
}

/** `vale`: até quando o aviso faz sentido, se não der para ler de novo. */
type Dados = { rota: string; grupo?: string; vale?: { limiteDia: string; limiteHora: string | null }; [campo: string]: unknown };
function situacao(x: DaLoja, assunto: AssuntoDasCompras, chave: string, titulo: string, partes: readonly (Parte | null)[], dados: Dados): Situacao {
  const dele = partes.filter((p): p is Parte => !!p);
  return {
    tenantId: x.tenantId, unidadeId: x.loja.id, tipo: TIPO_DO_ASSUNTO[assunto], chave: `${assunto}:${chave}`, titulo: `${titulo}${daLoja(x.loja)}`,
    detalhe: dele.flatMap((p) => ('t' in p && !p.para ? [p.t] : [])).join('\n\n'),
    // A renovação troca tudo o que estava gravado: o que o aviso precisa guardar sai de novo a cada volta.
    dados: { assunto, ...dados, fuso: x.loja.fuso, sozinha: x.loja.sozinha, partes: dele, semResolvido: true },
  };
}

// ─── O pedido que sai hoje, e o que a gerência pediu ─────────────────────────

const DIA = 24 * 60;
/**
 * Em minutos contados da meia-noite do dia do limite (negativo: na véspera): 5 horas antes, das 8h em diante, e o lembrete 1 hora antes. O limite
 * de madrugada se avisa na noite de antes, com a loja aberta.
 */
function quandoAvisar(limiteHora: string | null): { abre: number; lembra: number } {
  if (!limiteHora) return { abre: 10 * 60, lembra: 16 * 60 };
  const limite = minutosDe(limiteHora);
  if (limiteHora < FIM_DA_MADRUGADA) return { abre: Math.min(limite - 5 * 60, -3 * 60), lembra: Math.min(limite - 60, -60) };
  return { abre: Math.max(6 * 60, Math.min(Math.max(8 * 60, limite - 5 * 60), limite - 60)), lembra: limite - 60 };
}

/** O texto com botão vai até 1.024 letras: o que passa disto fica para "Ver a mensagem". */
const LETRAS_DO_CORPO = 800;
/** As linhas do pedido como a mensagem as escreve: é por elas, iguais e todas, que o "enviar" digitado depois sabe o que a pessoa viu. */
function comoEleVai(p: PedidoParaMandar, antes: readonly Parte[], depois: readonly (Parte | null)[], soOPresidente: boolean): { partes: (Parte | null)[]; inteiro: boolean } {
  const todas = linhasDoPedido(p.texto);
  const oResto = [...antes, ...depois].reduce((n, x) => n + (x && 't' in x ? x.t.length + 2 : 0), 100 + (p.falta?.length ?? 0));
  const cabem = quantasCabem(todas, LETRAS_DO_CORPO - oResto);
  const faltam = todas.length - cabem;
  const linhas = [`Está pronto, é o rascunho ${p.numero}:`, ...todas.slice(0, cabem), ...(faltam ? [`e mais ${faltam} ${faltam > 1 ? 'produtos' : 'produto'}`] : [])];
  const para = soOPresidente ? ({ para: 'presidente' } as const) : {};
  const fim: Parte = p.falta ? { t: p.falta } : faltam ? { t: 'Não coube inteiro aqui: confira a mensagem antes de mandar.', ...para } : { enviar: `enviar ${p.numero}`, ...para };
  return { partes: [...antes, { t: linhas.join('\n') }, ...depois, fim], inteiro: !faltam };
}
const oValor = ({ centavos, semPreco }: PedidoParaMandar): Parte => ({
  t: centavos
    ? `Dá ${emReais(centavos)}, pelos preços da última nota${semPreco ? `, sem contar ${semPreco > 1 ? `os ${semPreco} produtos` : 'o produto'} sem preço` : ''}.`
    : 'Nenhum destes produtos tem preço de nota.',
  para: 'valores',
});
const quemPediu = (p: PedidoParaMandar): string => nome(p.pediu?.nome, 40) || 'A gerência';

function doPedido(m: Mesa, p: PedidoParaMandar): Situacao[] {
  const { dia, hora } = naLoja(m, p);
  const limite = { limiteDia: p.limiteDia, limiteHora: p.limiteHora };
  if (passouDaHora(limite, { dia, hora })) return [];
  const { abre, lembra } = quandoAvisar(p.limiteHora);
  const agora = minutosDe(hora) - DIA * diasEntre(dia, p.limiteDia);
  const marco = agora >= lembra ? 'fim' : 'inicio';
  const dados = { rascunho: p.id, versao: p.versao, falta: !!p.falta, data: p.limiteDia, vale: limite, rota: rota(`/operacao?aba=compras&pronto=${p.id}`, p) };
  const { acao, porque } = p.gerente;
  const saem: Situacao[] = [];

  const deHoje = `${p.id}:${p.limiteDia}`;
  if (sai(m, p, 'pedir_hoje', deHoje, p.loja.id, agora >= abre && !p.pediu)) {
    const eventos: Parte | null = p.eventos.length ? { t: p.eventos.slice(0, 2).join(' ') } : null;
    const doGerente: Parte | null = acao === 'mandar' ? null : { t: p.pediu ? `${quemPediu(p)} já pediu ao presidente.` : (porque ?? 'Quem manda é o presidente.'), para: 'gerente' };
    const { partes, inteiro } = comoEleVai(p, [], [eventos, oValor(p), doGerente], acao !== 'mandar');
    const ate = !p.limiteHora ? 'hoje' : `${p.limiteDia === dia ? 'hoje ' : ''}até ${p.limiteHora.startsWith('01') ? 'a' : 'as'} ${p.limiteHora}${p.limiteDia === dia ? '' : ' desta madrugada'}`;
    saem.push(situacao(p, 'pedir_hoje', deHoje, `O pedido para ${nome(p.fornecedor)} precisa sair ${ate}`, partes, { ...dados, marco, inteiro, gerente: p.pediu && acao === 'pedir' ? 'pediu' : acao }));
  }
  if (p.pediu && sai(m, p, 'pediram', `${p.id}:${p.pediu.em}`, p.loja.id)) {
    const { partes, inteiro } = comoEleVai(p, porque ? [{ t: porque }] : [], [oValor(p), { t: `${limitePorExtenso(limite, dia)}.` }], false);
    // Com o aviso do dia aberto, o lembrete é o dele: um só por pedido.
    const lembrete = saem.length ? 'inicio' : marco;
    saem.push(situacao(p, 'pediram', `${p.id}:${p.pediu.em}`, `${quemPediu(p)} pediu para você mandar o pedido para ${nome(p.fornecedor)}`, partes, { ...dados, marco: lembrete, inteiro }));
  }
  return saem;
}

// ─── O preço ─────────────────────────────────────────────────────────────────

function doPreco(m: Mesa, p: PrecoQueMudou, lucro: DoLucro): Situacao | null {
  const g = p.gaveta;
  const chave = `${p.loja.id}:${g.itemId}:${p.dia}`;
  const dele = m.vistos.filter((a) => a.chave === `preco:${chave}`);
  const ditos = dele.flatMap(pratosDitos);
  const aberto = dele.find((a) => a.aberto);
  // Sem ler os pratos, o que já falou deles fica como está: refeito agora, sairia sem o que a pessoa leu.
  if (aberto && ditos.length && !lucro.pratos) return comoEsta(p.tenantId, aberto);
  if (!sai(m, p, 'preco', chave, p.loja.id)) return null;
  const caro = p.situacao !== 'barato';
  const daNota = (x: PratoQueApertou): boolean => x.loja.id === p.loja.id && x.causas[0]?.itemId === g.itemId && x.causas[0].dia === p.dia;
  // O prato entra quando o aviso nasce. Depois da mensagem mandada, o que apertar tem o aviso dele.
  const pratos = naOrdemDoAviso((lucro.pratos ?? []).filter((x) => (dele.length ? ditos.includes(x.id) : caro && lucro.junta && daNota(x) && !m.ditos.has(x.id))));
  for (const x of pratos) m.ditos.add(x.id);
  const contados = [...new Set([...ditos, ...pratos.map((x) => x.id)])];
  const aMais = caro && g.mes.aMais?.rotulo === 'A mais por mês' ? g.mes.aMais.valor : null;
  const prato = caro ? g.pratos?.linhas.find((l) => l.sobra.antes !== l.sobra.agora) : undefined;
  const [mudou] = p.aviso.split(/\.(?:\s|$)/);
  return situacao(p, 'preco', chave, `${nome(g.nome)} ${mudou}`, [
    { t: `A nota é de ${diaBr(p.dia)}${g.fornecedor ? `, de ${nome(g.fornecedor)}` : ''}. ${g.topo.texto}` },
    aMais ? { t: `No ritmo da loja, são ${aMais} a mais por mês.`, para: 'valores' } : null,
    // Com os pratos na mensagem, o presidente lê a conta de cada um deles, e uma só.
    prato
      ? { t: `O prato que mais sente é ${nome(prato.nome)}: a sobra vai de ${prato.sobra.antes} para ${prato.sobra.agora} do preço.`, para: 'valores', ...(pratos.length ? { menos: 'presidente' as const } : {}) }
      : null,
    ...(pratos.length ? partesDosPratos(pratos, LETRAS_DOS_PRATOS.noPreco) : []),
  ], {
    grupo: p.loja.id, item: g.itemId, insumo: nome(g.nome), caro, vale: { limiteDia: somarDias(p.dia, DIAS_DO_PRECO + 1), limiteHora: null }, rota: rota(`/operacao?aba=precos&insumo=${g.itemId}`, p),
    ...(contados.length ? { pratos: contados } : {}),
    ...(pratos.length ? osPratos(pratos) : {}),
  });
}

// ─── O prato que a nota apertou ──────────────────────────────────────────────

/** O lucro de cada prato nesta empresa. */
export interface DoLucro {
  /** Nulo: não deu para ler agora. */
  pratos: readonly PratoQueApertou[] | null;
  /** O preço do insumo também vai ao presidente, e nenhum calou um dos dois: os pratos entram no aviso dele. */
  junta: boolean;
  /** O aviso só do prato já pode nascer: os preços foram olhados com esta mudança à vista, ou ela já esperou o bastante. */
  naoEspera: (p: PratoQueApertou) => boolean;
}
const SEM_LUCRO: DoLucro = { pratos: [], junta: false, naoEspera: () => true };
/** As mudanças de custo que este aviso contou: o que já foi dito não se diz de novo, nem em outro aviso. */
const pratosDitos = (a: AvisoVisto): string[] => (Array.isArray(a.dados.pratos) ? a.dados.pratos : []);

/** Os pratos de que o aviso fala agora, e o que tem o preço sugerido na frase. O preço não se guarda: ele se relê no toque. A variação se muda no cadastro. */
function osPratos(pratos: readonly PratoQueApertou[]): { quais: string[]; sobe: PratoASubir | null } {
  const p = pratos.find((x) => x.sugestao);
  return { quais: [...new Set(pratos.map((x) => x.prato))], sobe: p && !p.prato.includes(':') ? { prato: p.prato, lugar: p.sugestao!.lugar } : null };
}

const LETRAS_DOS_PRATOS = { noPreco: 220, sozinho: 350 };
/** O antes e o depois de cada um, o preço que resolve e onde se muda. */
function partesDosPratos(pratos: readonly PratoQueApertou[], letras: number): Parte[] {
  const linhas = linhasDosPratos(pratos);
  const cabem = Math.max(1, quantasCabem(linhas, letras));
  const mais = linhas.length - cabem;
  const preco = oPrecoQueEuPoria(pratos);
  const partes = [[...linhas.slice(0, cabem), ...(mais ? [`E mais ${mais}.`] : [])].join('\n'), ...(preco ? [preco] : []), ondeSeMuda(!!preco, pratos[0].loja.sozinha)];
  return partes.map((t): Parte => ({ t, para: 'presidente' }));
}

/** Um aviso por leva: os pratos desta loja que nenhum outro contou. O aberto segue com os dele, enquanto algum ainda estiver apertado. */
function dosPratos(m: Mesa, pratos: readonly PratoQueApertou[], naoEspera: DoLucro['naoEspera']): Situacao[] {
  const aviso = (dela: readonly PratoQueApertou[], chave: string, contados: readonly string[]): Situacao => {
    const lista = naOrdemDoAviso(dela);
    const [{ loja, prato }] = lista;
    const dia = lista.reduce((d, p) => (p.dia > d ? p.dia : d), '');
    return situacao(lista[0], 'prato', chave, tituloDosPratos(lista), [{ t: oQueSubiu(lista) }, ...partesDosPratos(lista, LETRAS_DOS_PRATOS.sozinho)], {
      grupo: loja.id, pratos: contados, ...osPratos(lista), vale: { limiteDia: somarDias(dia, DIAS_DO_PRECO + 1), limiteHora: null },
      rota: rota(`/catalogo?aba=lucro${lista.length === 1 ? `&prato=${encodeURIComponent(prato)}` : ''}`, lista[0]),
    });
  };
  const continuam = m.vistos.flatMap((a) => {
    if (!a.aberto || a.dados.assunto !== 'prato') return [];
    const contados = pratosDitos(a);
    const dela = pratos.filter((p) => contados.includes(p.id));
    return dela.length ? [aviso(dela, a.chave.slice('prato:'.length), contados)] : [];
  });
  const novos = pratos.filter((p) => !m.ditos.has(p.id) && naoEspera(p));
  const nascem = [...new Set(novos.map((p) => p.loja.id))].flatMap((loja) => {
    const dela = novos.filter((p) => p.loja.id === loja);
    const contados = dela.map((p) => p.id).sort();
    const chave = `${loja}:${contados[0]}`;
    return sai(m, dela[0], 'prato', chave, loja) ? [aviso(dela, chave, contados)] : [];
  });
  return [...continuam, ...nascem];
}

// ─── O que chegou diferente, e o crédito que não veio ────────────────────────

const LETRAS_DAS_DIFERENCAS = 550;
function doQueVeioDiferente(m: Mesa, c: CobrancaPronta): Situacao | null {
  const recente = agoraNaLoja(c.loja.fuso, new Date(c.conferidaEm)).dia >= somarDias(naLoja(m, c).dia, -DIAS_DA_ENTREGA);
  if (!sai(m, c, 'diferenca', c.id, c.loja.id, recente)) return null;
  const todas = c.diferencas.map((d) => {
    const em = quando(m, c, d.conferidaEm);
    return `${maiuscula(textoDeFora(d.oQue, 200))}. ${d.conferiu ? `Quem conferiu foi ${nome(d.conferiu, 40)}, ${em}` : `Conferida ${em}`}${d.comFoto ? ', com foto' : ''}.`;
  });
  const cabem = Math.max(1, quantasCabem(todas, LETRAS_DAS_DIFERENCAS));
  const mais = todas.length - cabem;
  return situacao(c, 'diferenca', c.id, `A entrega de ${nome(c.fornecedor)} veio diferente`, [
    { t: [...todas.slice(0, cabem), ...(mais > 0 ? [`E mais ${mais}, em ${MENU.diferencas}.`] : [])].join('\n') },
    { t: `A mensagem pedindo o crédito está pronta: é o rascunho ${c.numero}. Nada vai antes de você conferir.` },
    c.centavos ? { t: `O crédito é de ${emReais(c.centavos)}.`, para: 'valores' } : null,
  ], {
    grupo: c.loja.id, rascunho: c.id, diferencas: c.diferencas.map((d) => d.id),
    rota: rota(c.diferencas.length === 1 ? `/operacao?aba=recebimento&diferenca=${c.diferencas[0].id}` : '/operacao?aba=recebimento&parte=diferencas', c),
  });
}

function doCredito(m: Mesa, c: CreditoQueNaoVeio): Situacao | null {
  const chave = `${c.id}:${c.entregouDepois}`;
  if (!sai(m, c, 'credito', chave, c.loja.id, c.entregouDepois >= somarDias(naLoja(m, c).dia, -DIAS_DA_ENTREGA))) return null;
  return situacao(c, 'credito', chave, `Confira se o crédito de ${nome(c.fornecedor)} veio`, [
    { t: `Ele prometeu acertar ${nome(c.produto)} (${minuscula(textoDeFora(c.titulo, 100))}) e entregou de novo em ${diaPorExtenso(c.entregouDepois)}. Veja na nota dessa entrega se o crédito veio.` },
    c.centavos ? { t: `São ${emReais(c.centavos)}.`, para: 'valores' } : null,
    c.rascunho ? { t: `Se não veio, a cobrança está escrita: é o rascunho ${c.rascunho.numero}.` } : null,
  ], { rascunho: c.rascunho?.id ?? null, diferencas: [c.id], rota: rota(`/operacao?aba=recebimento&diferenca=${c.id}`, c) });
}

// ─── A resposta do fornecedor, e a falta dela ────────────────────────────────

const AO_QUE: Readonly<Record<TipoMandado, (x: MensagemMandada) => string>> = {
  pedido: (x) => `ao pedido ${x.numero}`,
  cotacao: (x) => (x.produto ? `à cotação de ${nome(x.produto)}` : `à cotação ${x.numero}`),
  cobranca: (x) => `à cobrança ${x.numero}`,
  licenca: () => 'ao pedido da licença sanitária',
  hora: () => 'ao pedido de outra hora de entrega',
  contato: () => 'ao aviso da troca de contato',
};
/** O endereço que abre a conversa com ele. */
function rotaDaMensagem(x: MensagemMandada): string {
  switch (x.tipo) {
    case 'pedido':
      return rota('/operacao?aba=compras', x);
    case 'cotacao':
      return rota(`/operacao?aba=precos${x.cotacaoId ? `&cotacao=${x.cotacaoId}` : ''}`, x);
    case 'cobranca':
      return rota('/operacao?aba=recebimento&parte=diferencas', x);
    default:
      return `/cadastros?secao=fornecedor&fornecedor=${x.fornecedorId}`;
  }
}

function semResposta(m: Mesa, x: MensagemMandada): Situacao | null {
  const chave = `${x.tipo}:${x.id}`;
  if (!x.semResposta || !x.responderAte || !sai(m, x, 'sem_resposta', chave, x.id)) return null;
  return situacao(x, 'sem_resposta', chave, `${nome(x.fornecedor)} não respondeu ${AO_QUE[x.tipo](x)}`, [
    { t: `A mensagem foi ${quando(m, x, x.mandadaEm)}, ${x.canal === 'email' ? 'por e-mail' : 'pelo WhatsApp da loja'}. Era para responder até ${quando(m, x, x.responderAte)}.` },
    x.canal === 'email' ? { t: 'A resposta por e-mail vai para quem mandou: se ela já chegou, toque em "Ele já respondeu".' } : null,
    { t: `Quem liga é você: eu não cobro resposta sozinho.${x.telefone ? ` O telefone do cadastro é ${nome(x.telefone, 30)}.` : ''}` },
  ], { envio: x.id, mensagem: x.tipo, rota: rotaDaMensagem(x) });
}

function respondeu(m: Mesa, x: MensagemMandada): Situacao | null {
  const chave = `${x.tipo}:${x.id}:${x.resposta?.em}`;
  if (!x.resposta || !sai(m, x, 'respondeu', chave, x.id, x.resposta.parou)) return null;
  const eAgora: Partial<Record<TipoMandado, string>> = {
    cotacao: `${ANOTE_O_PRECO} Quem escolhe é você.`,
    contato: `Quem respondeu foi o contato antigo. Se ele não reconhece a troca, ligue antes de mandar o próximo pedido. O cadastro está em ${MENU.fornecedores}.`,
  };
  return situacao(x, 'respondeu', chave, `${nome(x.fornecedor)} respondeu ${AO_QUE[x.tipo](x)}`, [
    { t: `Ele escreveu: "${textoDeFora(semEnderecos(x.resposta.texto), 300)}"`, para: 'valores' },
    ...alertasDoTexto(x.resposta.texto).map((t) => ({ t })),
    { t: eAgora[x.tipo] ?? `A conversa inteira está em ${DA_MENSAGEM[x.tipo]}.` },
  ], { grupo: x.id, envio: x.id, mensagem: x.tipo, rota: rotaDaMensagem(x) });
}

// ─── A entrega de amanhã de quem costuma atrasar ─────────────────────────────

/** O mesmo fornecedor não volta antes disto, mesmo entregando dia sim, dia não. */
const DIAS_SEM_REPETIR = 7;
function doAtraso(m: Mesa, x: EntregaQueAtrasa): Situacao | null {
  const dele = `${x.loja.id}:${x.fornecedorId}`;
  const chave = `${dele}:${x.entregaEm}`;
  const desde = m.agora.getTime() - DIAS_SEM_REPETIR * DIA * 60_000;
  const jaFalei = m.vistos.some((a) => a.chave.startsWith(`atrasa:${dele}:`) && a.chave !== `atrasa:${chave}` && Date.parse(a.abertoEm) > desde);
  if (!sai(m, x, 'atrasa', chave, x.loja.id, !jaFalei)) return null;
  return situacao(x, 'atrasa', chave, `${nome(x.fornecedor)} costuma atrasar, e a próxima entrega é ${diaPorExtenso(x.entregaEm)}`, [
    { t: `Das últimas ${x.de} entregas, ${x.atrasos} chegaram depois do combinado: em média, ${duracao(x.mediaMin)} de atraso. O combinado é às ${x.combinadaAs}.` },
    { t: `Se quiser, eu escrevo o pedido para ele vir às ${x.pedeAs}, e você confere antes de mandar.` },
  ], {
    fornecedor: x.fornecedorId, pede: x.pedeAs, data: x.entregaEm, vale: { limiteDia: x.entregaEm, limiteHora: x.combinadaAs },
    rota: `/cadastros?secao=fornecedor&fornecedor=${x.fornecedorId}`,
  });
}

// ─── A licença do fornecedor que vence ───────────────────────────────────────

/** Uma vez quando faltam 30 dias, e outra se ela vencer sem a nova. A que a loja já pediu só volta vencida. */
function daLicenca(m: Mesa, x: LicencaQueVence): Situacao | null {
  const venceu = x.dias < 0;
  if (x.pedidaEm && !venceu) return null;
  const chave = `${x.fornecedorId}:${x.id}:${venceu ? 'venceu' : 'vence'}`;
  if (!sai(m, x, 'licenca', chave, x.loja.id)) return null;
  const quando = x.dias === 0 ? 'vence hoje' : `${venceu ? 'venceu' : 'vence'} em ${diaBr(x.validade)}`;
  return situacao(x, 'licenca', chave, `A licença sanitária de ${nome(x.fornecedor)} ${quando}`, [
    x.pedidaEm ? { t: `A loja pediu a nova em ${diaBr(x.pedidaEm)}, e ela ainda não foi guardada no Regem.` } : null,
    { t: `Ele vende alimento à loja. ${x.pedidaEm ? 'Se quiser, eu escrevo o pedido de novo' : 'Se quiser, eu escrevo o pedido da nova'}, e você confere antes de mandar. Quando ela chegar, guarde a foto em ${MENU.fornecedores}.` },
  ], { grupo: x.loja.id, fornecedor: x.fornecedorId, data: venceu ? undefined : x.validade, rota: `/cadastros?secao=fornecedor&fornecedor=${x.fornecedorId}` });
}

// ─── Tudo de uma empresa ─────────────────────────────────────────────────────

/** Os itens desta empresa em cada assunto; nulo, não deu para ler agora. */
export type DaEmpresa = { [K in keyof ComprasParaAvisar]: readonly NonNullable<ComprasParaAvisar[K]>['itens'][number][] | null };

/** Tudo o que as compras e o lucro de cada prato têm a avisar agora. O aviso aberto que não sair daqui fecha. */
export function situacoesDasCompras(tenantId: string, c: DaEmpresa, vistos: readonly AvisoVisto[], agora: Date, lucro: DoLucro = SEM_LUCRO): Situacao[] {
  const m: Mesa = { vistos, agora, novos: new Map(), ditos: new Set(vistos.flatMap(pratosDitos)) };
  // O que não se leu agora fica como estava, enquanto ainda faz sentido.
  const comoEstavam = (assuntos: readonly AssuntoDasCompras[]): Situacao[] =>
    vistos
      .filter((a) => a.aberto && assuntos.includes(a.dados.assunto) && !(a.dados.vale && passouDaHora(a.dados.vale, agoraNaLoja(a.dados.fuso ?? null, agora))))
      .map((a) => comoEsta(tenantId, a));
  const ou = <T>(itens: readonly T[] | null, assuntos: readonly AssuntoDasCompras[], fazer: (x: T) => (Situacao | null)[]): Situacao[] =>
    itens ? itens.flatMap(fazer).filter((s): s is Situacao => !!s) : comoEstavam(assuntos);
  const maiorNaFrente = c.cobrancas && [...c.cobrancas].sort((a, b) => b.centavos - a.centavos || (a.id < b.id ? -1 : 1));
  const aQueVencePrimeiro = c.licencas && [...c.licencas].sort((a, b) => a.dias - b.dias || (a.id < b.id ? -1 : 1));
  return [
    ...ou(c.pedidos, ['pedir_hoje', 'pediram'], (p) => doPedido(m, p)),
    // O preço antes do prato: o que entrou na mensagem dele não ganha outra.
    ...ou(c.precos, ['preco'], (p) => [doPreco(m, p, lucro)]),
    ...(lucro.pratos ? dosPratos(m, lucro.pratos, lucro.naoEspera) : comoEstavam(['prato'])),
    ...ou(maiorNaFrente, ['diferenca'], (x) => [doQueVeioDiferente(m, x)]),
    ...ou(c.creditos, ['credito'], (x) => [doCredito(m, x)]),
    ...ou(c.mandadas, ['sem_resposta', 'respondeu'], (x) => [semResposta(m, x), respondeu(m, x)]),
    ...ou(c.atrasos, ['atrasa'], (x) => [doAtraso(m, x)]),
    ...ou(aQueVencePrimeiro, ['licenca'], (x) => [daLicenca(m, x)]),
  ];
}

// ─── Os botões ───────────────────────────────────────────────────────────────

const ACOES = ['conta', 'abrir', 'mostrar', 'cotar', 'falo', 'veio', 'hora', 'licenca', 'respondeu', 'agoranao'] as const;
export type AcaoDoAviso = (typeof ACOES)[number];
type Botao = { id: string; titulo: string };
const BOTAO = new RegExp(`^${PREFIXO_DAS_COMPRAS}(${ACOES.join('|')}):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$`, 'i');
export function lerBotaoDoAviso(id: string): { acao: AcaoDoAviso; aviso: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as AcaoDoAviso, aviso: m[2].toLowerCase() } : null;
}

/** Até três por aviso, os que esta pessoa pode tocar. O "Agora não" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const botoesDasCompras = (a: { id: string; tipo: string; chave: string; unidadeId?: string | null; dados?: any }, l: Leitor, onde: 'conversa' | 'tela' = 'conversa'): Botao[] =>
  todosOsBotoes(a, l).filter((b) => onde === 'conversa' || !b.id.startsWith(`${PREFIXO_DAS_COMPRAS}agoranao:`));

function todosOsBotoes(a: { id: string; tipo: string; chave: string; unidadeId?: string | null; dados?: any }, l: Leitor): Botao[] {
  if (!ehAvisoDasCompras(a.tipo) || !comprasPodeIrA(a, l)) return [];
  const d = (a.dados ?? {}) as Record<string, any>;
  const botao = (acao: AcaoDoAviso, titulo: string): Botao => ({ id: `${PREFIXO_DAS_COMPRAS}${acao}:${a.id}`, titulo });
  const agoraNao = botao('agoranao', 'Agora não');
  // O preço do prato, só ao presidente: o toque o relê e leva ao PIN.
  const sobe = l.nivel === 'presidente' ? lerPratoASubir(d) : null;
  const subir = sobe ? [botaoDeSubir(a.id, sobe)] : [];
  switch (d.assunto as AssuntoDasCompras) {
    case 'pedir_hoje':
    case 'pediram': {
      const [conta, mudar] = [botao('conta', 'Ver a conta'), botao('abrir', 'Mudar')];
      if (l.nivel === 'presidente' || d.gerente === 'mandar') return d.inteiro || d.falta ? [conta, mudar] : [botao('mostrar', 'Ver a mensagem'), conta, mudar];
      return d.gerente === 'pedir' ? [botaoDePedir(d.rascunho, d.versao), conta, mudar] : [conta, mudar];
    }
    case 'preco':
      return [...subir, ...(d.caro && podeMandar(usuario(l)) ? [botao('cotar', 'Escrever a cotação')] : []), ...(sobe && d.caro ? [] : [botao('abrir', 'Abrir no Regem')]), agoraNao];
    case 'prato':
      return [...subir, botao('abrir', 'Ver a conta'), botaoDeDeixar(a.id), ...(sobe ? [] : [agoraNao])];
    case 'diferenca':
      return [botao('mostrar', 'Ver a mensagem'), botao('falo', 'Eu falo com ele'), agoraNao];
    case 'credito':
      return [botao('veio', 'Já veio'), ...(d.rascunho ? [botao('mostrar', 'Cobrar de novo')] : []), botao('falo', 'Eu falo com ele')];
    case 'sem_resposta':
      return [botao('respondeu', 'Ele já respondeu'), botao('abrir', 'Abrir no Regem'), agoraNao];
    case 'respondeu':
      return [botao('abrir', d.mensagem === 'cotacao' ? 'Ver a comparação' : 'Abrir no Regem')];
    case 'atrasa':
      return [botao('hora', `Pedir às ${d.pede}`), agoraNao];
    case 'licenca':
      return [botao('licenca', 'Pedir a licença'), botao('abrir', 'Abrir no Regem'), agoraNao];
    default:
      return [];
  }
}

/** Estes só mostram: sem eles, a mensagem não perde a resposta. */
const SO_MOSTRA = new RegExp(`^${PREFIXO_DAS_COMPRAS}(?:conta|abrir):`);
/**
 * Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso sai sem eles e com o lugar de responder, como
 * nas contas a pagar. O "enviar" digitado serve do mesmo jeito.
 */
export function comprasPelaConexao<B extends { id: string }>(texto: string, botoes: B[], semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela) return { texto, botoes };
  return { texto: botoes.some((b) => !SO_MOSTRA.test(b.id)) ? `${texto}\n\n${RESPONDA_NA_TELA}` : texto, botoes: [] };
}

// ─── O que o Mister responde ao toque ────────────────────────────────────────

const LETRAS_DA_CONTA = 3000;
/** De onde saiu cada quantidade, como a gaveta do pedido mostra. */
export function aContaDoPedido(p: PedidoNaGaveta): string {
  const todas = p.itens.filter((i) => i.embalagens > 0).map((i) => `• ${nome(i.nome)}, ${i.quantidade}: ${i.conta}.${i.quemMudou ? ` Quem mudou a quantidade foi ${nome(i.quemMudou, 40)}.` : ''}`);
  const cabem = Math.max(1, quantasCabem(todas, LETRAS_DA_CONTA));
  const faltam = todas.length - cabem;
  return [
    `*A conta do rascunho ${p.numero}, para ${nome(p.fornecedor.nome)}*\nFeita ${p.contaEm}.`,
    p.fechado,
    todas.length ? [...todas.slice(0, cabem), ...(faltam > 0 ? [`E mais ${faltam}, em ${MENU.pedidos}.`] : [])].join('\n') : 'Nenhum produto está neste pedido agora.',
  ].filter(Boolean).join('\n\n');
}

export const TEXTOS_DO_AVISO_DAS_COMPRAS = {
  naoESeu: 'O seu acesso às compras mudou, e este aviso não é mais para você.',
  semOLucro: 'O lucro de cada prato não está ligado no Regem agora. O preço do prato se muda em Delivery › Gestão do catálogo.',
  soOPresidente: 'Este aviso fala do custo dos pratos, que só o presidente vê.',
  fechou: (a: { chave: string }): string => `Este aviso já fechou. Como está agora fica em ${ondeFica(a)}.`,
  mudou: (a: { chave: string }): string => `Isto mudou desde a mensagem. Como está agora fica em ${ondeFica(a)}.`,
  abra: (a: { chave: string }): string => `Está em ${ondeFica(a)}.`,
  /** `pergunta`: o aviso do crédito vai a alguém que o recebe. Só então o Mister promete perguntar. */
  falo: (pergunta: boolean): string =>
    pergunta ? 'Combinado. Quando ele entregar de novo, eu pergunto se o crédito veio.' : `Combinado. A diferença espera a próxima entrega dele em ${MENU.diferencas}.`,
  veio: `Anotado: está acertada. Se foi engano, reabra em ${MENU.diferencas}.`,
  respondeu: (a: { chave: string }): string => (a.chave.split(':')[1] === 'cotacao' ? `Anotado: ele respondeu. ${ANOTE_O_PRECO}` : 'Anotado: ele respondeu.'),
  cotarComQuem: (insumo: string): string =>
    `Falta dizer a quem mais pedir o preço, ou quanto cotar. Escreva aqui "cota ${insumo} com" e os nomes dos fornecedores, ou abra o insumo em ${MENU.precos} e toque em "Pedir cotação".`,
  cotacaoJaFoi: `As mensagens desta cotação já foram. As respostas ficam em ${MENU.precos}.`,
  /** "amanhã, às 09:00" */
  depois: (volta: string): string => `Combinado. Volto a falar disto ${volta}, se ainda valer.`,
  /** Os que não voltam no dia seguinte, com o que fica valendo. */
  naoVolta: {
    atrasa: 'Combinado: a entrega segue na hora combinada.', licenca: `Combinado. Ela continua em ${MENU.fornecedores}.`,
  } as Partial<Record<AssuntoDasCompras, string>>,
  falhou: 'Não deu agora no Regem. Tente daqui a pouco, ou pela tela.',
} as const;

// ─── Em Mister › Para você ───────────────────────────────────────────────────

/** "Se ninguém responder: …": o que acontece de verdade se ninguém fizer nada. */
const SEM_RESPOSTA: Readonly<Record<AssuntoDasCompras, string>> = {
  pedir_hoje: 'o pedido não sai, e a hora dele passa',
  pediram: 'o pedido não sai',
  preco: 'nada muda, e o preço continua em Estoque › Preços',
  prato: 'o preço fica como está, e o prato continua em Lucro de cada prato',
  diferenca: 'a cobrança não sai, e a diferença continua em Estoque › Recebimento',
  credito: 'a diferença continua como "Prometido e não veio"',
  sem_resposta: 'ninguém cobra a resposta dele',
  respondeu: 'ninguém responde a ele',
  atrasa: 'a entrega segue na hora combinada',
  licenca: 'ninguém pede a nova, e a loja fica com a licença vencida dele',
};
export const semRespostaNasCompras = (a: { tipo: string; dados?: any }): string | null =>
  ehAvisoDasCompras(a.tipo) ? (SEM_RESPOSTA[a.dados?.assunto as AssuntoDasCompras] ?? null) : null;
/** O dia até quando responder faz diferença: o do pedido e o da entrega. */
export function prazoDasCompras(a: { tipo: string; dados?: any }): string | null {
  const dia = ehAvisoDasCompras(a.tipo) ? a.dados?.data : null;
  return typeof dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : null;
}
