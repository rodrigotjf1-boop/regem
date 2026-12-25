// OS AVISOS DO FISCAL NO MISTER (fase FR4 de "Fiscal do restaurante", FR-11) — regras puras: nada aqui lê banco, rede ou relógio.
//
//  • Três avisos, só no WhatsApp do presidente, nenhum obrigatório: o que trava a nota (no dia), o que não combina e o contador (uma vez
//    por semana) e as datas (01/03/2027, a bebida em janeiro e a conta antes de cada janela do Simples).
//  • A identidade é do produto E do que não confere nele: quem já foi avisado não volta, e o corrigido que travou de novo volta.
//  • O que já se avisou está em `mister_aviso`. O pedido do gerente e o "já mandei ao contador" são linhas FECHADAS de lá, que a volta lê.
//    Quem fecha um aviso é o estado da conferência (o produto mudou), nunca o toque no botão.
//  • O nome do produto e o do contador vêm do cadastro, e o cadastro vem de fora (planilha, importação): entram limpos, sem endereço e sem
//    formatação. São dado, nunca ordem.
import { somarDias, dataNoFuso } from '../../common/data';
import { agoraEmSaoPaulo, diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import { diasEntre, segundaDaSemana } from '../../common/regras-escala';
import { DATA_OBRIGACAO_SIMPLES } from '../fiscal/ibscbs-simples';
import { INICIO_DA_REGRA_DA_BEBIDA } from '../fiscal-conferencia/fiscal-conferencia.bebida';
import { janelaDaEscolha, type Janela } from '../fiscal-conferencia/fiscal-conferencia.dentro-fora';
import type { ProdutoNoRetrato, RetratoFiscal } from '../fiscal-conferencia/fiscal-conferencia.retrato';
import type { MudancaNaTela } from '../fiscal-conferencia/fiscal-conferencia.telas';
import {
  CADASTRO_DO_CONTADOR, comMaiuscula, deFora, diaComSemana, emReais, noDia, nomes, plural,
} from '../fiscal-conferencia/fiscal-conferencia.textos';
import { feriadosNacionais } from '../perfil-cliente/calendario-regra';
import type { Situacao } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const TIPOS_DO_FISCAL = ['fiscal_trava', 'fiscal_contador', 'fiscal_datas'] as const;
export type TipoDoFiscal = (typeof TIPOS_DO_FISCAL)[number];
export const ehAvisoDoFiscal = (t: unknown): boolean => (TIPOS_DO_FISCAL as readonly unknown[]).includes(t);
/** Quem corrige, manda ao contador e escolhe é o presidente (FR-3, FR-12): é só a ele que estes avisos vão. */
export const fiscalPodeIrA = (a: { tipo: string }, nivel: string): boolean => !ehAvisoDoFiscal(a.tipo) || nivel === 'presidente';

/** O caminho da tela, como no menu. */
export const ONDE_FICA_A_CONFERENCIA = 'Financeiro › Notas fiscais › Conferência';

// ─── As marcas: linhas fechadas de `mister_aviso` ────────────────────────────────────────────────────────────────────────

/** O pedido do gerente vale por estes dias. Dentro deles, pedir de novo o mesmo produto não gera outro aviso. */
export const DIAS_DO_PEDIDO = 7;
export const chaveDoPedido = (produtoId: string): string => `pedido:${produtoId}`;

export type MandadoAoContador = 'bebida' | 'conta' | 'lembrete';
/** "Já mandei": a pergunta da bebida, a conta do mês, o lembrete de uma lista. */
export const marcaDoMandado = (assunto: MandadoAoContador, listaId: string | null = null): { tipo: TipoDoFiscal; chave: string } =>
  assunto === 'lembrete' ? { tipo: 'fiscal_contador', chave: `mandado:lembrete:${listaId}` } : { tipo: 'fiscal_datas', chave: `mandado:${assunto}` };

// ─── O de → para numa mensagem ───────────────────────────────────────────────────────────────────────────────────────────

function emMensagem(m: MudancaNaTela): string {
  if (m.de && m.para) return `${m.curto} de ${m.deTexto} para ${m.paraTexto}`;
  const hoje = `${m.curto} ${m.deTexto}`;
  return m.para ? `${hoje} vira ${m.paraTexto}` : `${hoje}, falta escolher`;
}
/** "NCM em branco vira 2106.90.90 e CFOP de 5102 para 5405". */
export const mudancasEscritas = (l: readonly MudancaNaTela[]): string => nomes(l.map(emMensagem), 9);

/** O aviso com botões cabe em 1.024 letras; as que sobram são do "Você pediu para eu voltar a falar disto". */
export const LETRAS_DO_AVISO = 940;

/** As linhas que cabem, e quantas ficaram de fora. */
export function linhasQueCabem(linhas: readonly string[], espaco: number): string {
  const ficam: string[] = [];
  let usadas = '• e mais 9999'.length;
  for (const l of linhas) {
    if (usadas + l.length + 1 > espaco) break;
    ficam.push(l);
    usadas += l.length + 1;
  }
  const faltam = linhas.length - ficam.length;
  return [...ficam, ...(faltam ? [`• e mais ${faltam}`] : [])].join('\n');
}

function detalhar(titulo: string, partes: { antes?: string; linhas?: string[]; depois?: string[] }): string {
  const depois = (partes.depois ?? []).filter(Boolean).join(' ');
  const espaco = LETRAS_DO_AVISO - titulo.length - (partes.antes ?? '').length - depois.length - 10;
  return [partes.antes, partes.linhas?.length ? linhasQueCabem(partes.linhas, espaco) : '', depois].filter(Boolean).join('\n\n');
}

// ─── O que a volta recebe ────────────────────────────────────────────────────────────────────────────────────────────────

/** Um aviso (ou uma marca) destes três tipos, dos últimos 120 dias. */
export type AvisoVisto = {
  unidadeId: string | null;
  tipo: string;
  chave: string;
  aberto: boolean;
  abertoEm: string;
  titulo: string;
  detalhe: string | null;
  dados: Record<string, any>;
};

/** O que a tela mostra de cada data. Nulo: não é o dia. `falhou`: não deu para ler agora, e o aviso aberto fica como está. */
export type DatasDoFiscal = { marco: MarcoLido | null | 'falhou'; bebida: BebidaLida | null | 'falhou'; conta: ContaLida | null | 'falhou' };
export type QualData = keyof DatasDoFiscal;

export type MarcoLido = {
  marco: { faltamDias: number; jaVale: boolean };
  lojas: { nome: string; itens: { titulo: string; situacao: string; detalhe: string }[] }[];
};
export type BebidaLida =
  | { aplica: false }
  | {
      aplica: true;
      conta: string;
      periodo: { texto: string };
      perdem: { vendaCentavos: number; impostoCentavos: number | null };
    };
export type ContaLida =
  | { situacao: 'pronta'; fora: { todas: { titulo: string } } }
  | { situacao: 'falta_receita' | 'escolher_loja' | 'sem_venda' | 'nao_se_aplica'; titulo: string; texto: string };

// ─── Os dias ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Aviso novo só nasce nestas horas. O pedido do gerente, a qualquer hora: tem gente esperando a nota. */
const DE = '09:00';
const ATE = '21:00';
/** O que travou a nota depois de um aviso espera estas horas pelo próximo: quem está cadastrando não recebe um por produto. */
const HORAS_ENTRE_OS_DA_TRAVA = 2;
const DIAS_ENTRE_OS_QUE_NAO_COMBINAM = 7;
/** Acima disto, o aviso é da lista inteira, até ela acabar. */
const PRODUTOS_POR_AVISO = 60;

const MARCO_DE = '2027-01-01';
const BEBIDA = { chave: `bebida:${INICIO_DA_REGRA_DA_BEBIDA}`, de: '2026-12-22', ate: '2027-01-15' };
/** O segundo aviso da janela: dez dias antes do fim. */
const DIA_DO_LEMBRETE = 20;

const mesAnterior = (dia: string): string => somarDias(`${dia.slice(0, 7)}-01`, -1).slice(0, 7);

/** A conta por dentro × por fora vai no mês antes da janela; dentro da janela, o aviso é o dela. */
function momentoDaConta(hoje: string): { janela: Janela; aberta: boolean } | null {
  const janela = janelaDaEscolha(hoje);
  return janela && (janela.aberta || hoje.slice(0, 7) === mesAnterior(janela.de)) ? { janela, aberta: janela.aberta } : null;
}

/** Quais contas a volta precisa ler hoje. As três leem a venda: fora do dia delas, nada é lido. */
export function datasDaVez(ajustes: Pick<RetratoFiscal['ajustes'], 'lembrarMarco' | 'contaDentroFora'>, agora: Date): QualData[] {
  const { dia } = agoraEmSaoPaulo(agora);
  return [
    ...(ajustes.lembrarMarco !== 'nao' && dia >= MARCO_DE && dia <= DATA_OBRIGACAO_SIMPLES ? (['marco'] as const) : []),
    ...(dia >= BEBIDA.de && dia <= BEBIDA.ate ? (['bebida'] as const) : []),
    ...(ajustes.contaDentroFora && momentoDaConta(dia) ? (['conta'] as const) : []),
  ];
}

/** Os dias úteis depois de `de`, até `ate`: de segunda a sexta, sem os feriados nacionais. */
export function diasUteisDepois(de: string, ate: string): number {
  const feriados = new Set<string>();
  for (let ano = Number(de.slice(0, 4)); ano <= Number(ate.slice(0, 4)); ano++) for (const f of feriadosNacionais(ano)) feriados.add(f.dia);
  let uteis = 0;
  for (let dia = somarDias(de, 1); dia <= ate; dia = somarDias(dia, 1)) if (![0, 6].includes(diaDaSemanaDe(dia)) && !feriados.has(dia)) uteis++;
  return uteis;
}

// ─── As situações ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AssuntoDoFiscal = 'trava' | 'gerente' | 'combina' | 'confirmou' | 'resposta' | 'marco' | 'bebida' | 'conta' | 'janela';

type Quando = { hoje: string; naHora: boolean; agora: Date };
type Mesa = { r: RetratoFiscal; vistos: AvisoVisto[]; quando: Quando };

const doAssunto = (vistos: AvisoVisto[], assunto: AssuntoDoFiscal): AvisoVisto[] => vistos.filter((a) => a.dados?.assunto === assunto);
const maisNovo = (l: AvisoVisto[]): AvisoVisto | null => l.reduce<AvisoVisto | null>((m, a) => (!m || a.abertoEm > m.abertoEm ? a : m), null);
const diaDe = (a: AvisoVisto): string => dataNoFuso(new Date(a.abertoEm));

/** Uma chave que nenhum aviso aberto usa: a mesma, duas vezes na volta, derrubaria a gravação de todos. */
function chaveLivre(base: string, vistos: AvisoVisto[]): string {
  let chave = base;
  for (let n = 2; vistos.some((a) => a.aberto && a.chave === chave); n++) chave = `${base}:${n}`;
  return chave;
}

function situacao(
  m: Mesa, tipo: TipoDoFiscal, assunto: AssuntoDoFiscal, chave: string,
  texto: { titulo: string; antes?: string; linhas?: string[]; depois?: string[] }, dados: Record<string, unknown> = {},
): Situacao {
  return {
    tenantId: m.r.tenantId, unidadeId: null, tipo, chave, titulo: texto.titulo, detalhe: detalhar(texto.titulo, texto),
    // Tudo o que o aviso precisa guardar sai de novo a cada volta: a renovação troca o que estava gravado.
    dados: { assunto, contador: !!m.r.contador?.temWhatsapp, ...dados },
  };
}

type ItemDoLote = { id: string; campos: string };
const itemDoLote = (p: ProdutoNoRetrato): ItemDoLote => ({ id: p.id, campos: p.campos.join('+') });

/** Os produtos do aviso que continuam do mesmo jeito. Sem a lista guardada, é o aviso da lista inteira. */
function queFicam(a: AvisoVisto, agora: ProdutoNoRetrato[]): ProdutoNoRetrato[] {
  const lote = a.dados.itens as ItemDoLote[] | null | undefined;
  if (!Array.isArray(lote)) return agora;
  const doLote = new Set(lote.map((i) => `${i.id}:${i.campos}`));
  return agora.filter((p) => doLote.has(`${p.id}:${p.campos.join('+')}`));
}

const dadosDoLote = (itens: ProdutoNoRetrato[], inteiro: boolean) => ({
  itens: inteiro ? null : itens.map(itemDoLote),
  quantos: itens.length,
  ...(itens.length === 1 ? { produtoId: itens[0].id, pronto: itens[0].pronto } : {}),
});

const linhaDoProduto = (p: ProdutoNoRetrato): string => `• ${deFora(p.nome)}: ${mudancasEscritas(p.mudancas)}`;
const frase = (p: ProdutoNoRetrato): string => `${comMaiuscula(mudancasEscritas(p.mudancas))}.`;
const CORRIGIR_UM = 'Corrigir pede o seu PIN e vale para as próximas notas.';
const FALTA_ESCOLHER = 'Alguém precisa escolher o código: pergunte ao contador, ou escolha na tela.';

/** Sem o WhatsApp do contador, o botão de mandar não vai: a frase diz onde cadastrar. */
const semContador = (m: Mesa): string =>
  m.r.contador?.temWhatsapp ? '' : `Para eu mandar ao contador, cadastre o WhatsApp dele em ${CADASTRO_DO_CONTADOR.texto}.`;
const quemE = (m: Mesa): string => deFora(m.r.contador?.chamado) || 'O contador';

function avisoDaTrava(m: Mesa, chave: string, itens: ProdutoNoRetrato[], inteiro: boolean): Situacao {
  const [p] = itens;
  if (itens.length === 1)
    return situacao(m, 'fiscal_trava', 'trava', chave,
      { titulo: `A nota com ${deFora(p.nome)} não sai`, antes: frase(p), depois: [p.pronto ? CORRIGIR_UM : FALTA_ESCOLHER] }, dadosDoLote(itens, inteiro));
  return situacao(m, 'fiscal_trava', 'trava', chave,
    { titulo: `A nota não sai com ${itens.length} produtos`, linhas: itens.map(linhaDoProduto), depois: ['A venda continua. A nota deles só sai depois de corrigir.'] },
    dadosDoLote(itens, inteiro));
}

function daTrava(m: Mesa, dosPedidos: ReadonlySet<string>): Situacao[] {
  const { trava } = m.r;
  if (!m.r.ajustes.avisarTrava || !trava.length) return [];
  const doTipo = doAssunto(m.vistos, 'trava');
  const abertos = doTipo.filter((a) => a.aberto);
  const inteiro = abertos.find((a) => !Array.isArray(a.dados.itens));
  if (inteiro) return [avisoDaTrava(m, inteiro.chave, trava, true)];

  const saida: Situacao[] = [];
  const avisados = new Set(dosPedidos);
  for (const a of abertos) {
    const ficam = queFicam(a, trava).filter((p) => !avisados.has(p.id));
    for (const p of ficam) avisados.add(p.id);
    if (ficam.length) saida.push(avisoDaTrava(m, a.chave, ficam, false));
  }
  const novos = trava.filter((p) => !avisados.has(p.id));
  const ultimo = maisNovo(doTipo);
  const passou = !ultimo || m.quando.agora.getTime() - Date.parse(ultimo.abertoEm) >= HORAS_ENTRE_OS_DA_TRAVA * 3_600_000;
  if (!novos.length || !m.quando.naHora || !passou) return saida;
  const chave = chaveLivre(`trava:${m.quando.hoje}:${novos[0].id}`, m.vistos);
  // Muito produto de uma vez (o cadastro que acabou de chegar): um aviso só, no lugar dos que havia.
  if (novos.length > PRODUTOS_POR_AVISO) return [avisoDaTrava(m, chave, trava, true)];
  return [...saida, avisoDaTrava(m, chave, novos, false)];
}

/** O gerente pediu: uma vez por pedido, enquanto o produto seguir sem conferir e sem ter ido ao contador. */
function dosPedidosDoGerente(m: Mesa): Situacao[] {
  const travam = new Set(m.r.trava.map((p) => p.id));
  const pedidos = new Set(m.vistos.flatMap((a) => (/^(pedido|gerente):/.test(a.chave) ? [a.chave.slice(a.chave.indexOf(':') + 1)] : [])));
  return [...m.r.trava, ...m.r.combina].flatMap((p) => {
    if (!pedidos.has(p.id)) return [];
    const chave = `gerente:${p.id}`;
    const avisos = m.vistos.filter((a) => a.chave === chave);
    const pedido = maisNovo(m.vistos.filter((a) => a.chave === chaveDoPedido(p.id)));
    const aberto = avisos.find((a) => a.aberto);
    const ultimo = maisNovo(avisos);
    const novo = !!pedido && diasEntre(diaDe(pedido), m.quando.hoje) < DIAS_DO_PEDIDO && (!ultimo || ultimo.abertoEm < pedido.abertoEm);
    if (!aberto && !novo) return [];
    const porNome = String((novo ? pedido : aberto)?.dados.porNome ?? '');
    return [
      situacao(m, 'fiscal_trava', 'gerente', chave,
        {
          titulo: `${deFora(porNome) || 'O gerente'} pediu para corrigir ${deFora(p.nome)}`,
          antes: `${travam.has(p.id) ? 'Com ele, a nota não sai' : 'A nota sai, mas declara errado'}: ${mudancasEscritas(p.mudancas)}.`,
          depois: [p.pronto ? CORRIGIR_UM : FALTA_ESCOLHER],
        },
        { ...dadosDoLote([p], false), porNome }),
    ];
  });
}

function doQueNaoCombina(m: Mesa): Situacao[] {
  const { combina } = m.r;
  if (!m.r.ajustes.avisarNaoCombina || !combina.length) return [];
  const { hoje, naHora } = m.quando;
  const doTipo = doAssunto(m.vistos, 'combina');
  const ultimo = maisNovo(doTipo);
  const aberto = maisNovo(doTipo.filter((a) => a.aberto));
  const daSemana = naHora && (!ultimo || diasEntre(diaDe(ultimo), hoje) >= DIAS_ENTRE_OS_QUE_NAO_COMBINAM);
  if (!aberto && !daSemana) return [];
  // O da semana leva tudo o que está em aberto; antes dele, o aviso só encolhe.
  const inteiro = daSemana ? combina.length > PRODUTOS_POR_AVISO : !Array.isArray(aberto!.dados.itens);
  const itens = daSemana ? combina : queFicam(aberto!, combina);
  if (!itens.length) return [];
  const [p] = itens;
  const depois = ['A nota sai, mas declara errado. Mande ao contador, ou corrija se já souber a resposta.', semContador(m)];
  return [
    situacao(m, 'fiscal_contador', 'combina', daSemana ? chaveLivre(`combina:${hoje}`, m.vistos) : aberto!.chave,
      itens.length === 1
        ? { titulo: `${deFora(p.nome)} tem um código que não combina`, antes: frase(p), depois }
        : { titulo: `${itens.length} produtos têm um código que não combina`, linhas: itens.map(linhaDoProduto), depois },
      dadosDoLote(itens, inteiro)),
  ];
}

/** O que o contador confirmou e falta corrigir: a partir do dia seguinte ao que a resposta foi marcada. */
function doConfirmado(m: Mesa): Situacao[] {
  const { confirmados: c, ajustes } = m.r;
  if (!c || !(ajustes.avisarTrava || ajustes.avisarNaoCombina) || c.marcadaEm >= m.quando.hoje) return [];
  const chave = `confirmou:${c.marcadaEm}`;
  if (!m.vistos.some((a) => a.aberto && a.chave === chave) && !m.quando.naHora) return [];
  const n = c.itens.length;
  return [
    situacao(m, 'fiscal_contador', 'confirmou', chave,
      {
        titulo: `${quemE(m)} confirmou ${plural(n, 'produto', 'produtos')}: falta corrigir`,
        linhas: c.itens.map(linhaDoProduto),
        depois: [`Para corrigir${n === 1 ? '' : ' de uma vez'}, responda enviar ${n}. Depois peço o seu PIN.`],
      },
      { quantos: n }),
  ];
}

/** O contador não respondeu: uma lista por vez, a mais antiga primeiro, e uma vez cada. */
function semResposta(m: Mesa): Situacao[] {
  const { lembrarContadorDias: dias } = m.r.ajustes;
  if (!dias) return [];
  const doTipo = doAssunto(m.vistos, 'resposta');
  const jaLembrou = (id: string) => m.vistos.some((a) => a.chave === marcaDoMandado('lembrete', id).chave);
  const aberta = m.r.esperando.find((l) => !jaLembrou(l.id) && doTipo.some((a) => a.aberto && a.chave === `resposta:${l.id}`));
  const lista =
    aberta ??
    (m.quando.naHora
      ? m.r.esperando.find((l) => !jaLembrou(l.id) && !doTipo.some((a) => a.chave === `resposta:${l.id}`) && diasUteisDepois(l.dia, m.quando.hoje) >= dias)
      : undefined);
  if (!lista) return [];
  return [
    situacao(m, 'fiscal_contador', 'resposta', `resposta:${lista.id}`,
      {
        titulo: `${quemE(m)} ainda não respondeu a lista de ${diaComSemana(lista.dia, m.quando.hoje)}`,
        antes: `Falta a resposta de ${plural(lista.faltam.length, 'produto', 'produtos')}: ${nomes(lista.faltam.map((n) => deFora(n)), 6)}.`,
        depois: [m.r.contador?.temWhatsapp ? 'Posso lembrar pelo WhatsApp. Mostro a mensagem antes de mandar.' : semContador(m)],
      },
      { listaId: lista.id }),
  ];
}

const minuscula = (t: string): string => (/^\p{Lu}\p{Lu}/u.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

/** O que falta para 01/03/2027, uma vez por semana ou por mês. O aviso da semana troca na segunda, às 9h. */
function doMarco(m: Mesa, lido: MarcoLido): Situacao[] {
  const { hoje, naHora } = m.quando;
  const pendentes = lido.lojas.flatMap((l) => {
    const itens = l.itens.filter((i) => i.situacao === 'falta' || i.situacao === 'conferir');
    return itens.length ? [{ nome: l.nome, itens }] : [];
  });
  if (!pendentes.length) return [];
  const daVez = `marco:${m.r.ajustes.lembrarMarco === 'mes' ? hoje.slice(0, 7) : segundaDaSemana(hoje)}`;
  const doTipo = doAssunto(m.vistos, 'marco');
  const aberto = maisNovo(doTipo.filter((a) => a.aberto));
  const chave = aberto?.chave === daVez || (naHora && !doTipo.some((a) => a.chave === daVez)) ? daVez : aberto?.chave;
  if (!chave) return [];
  const { jaVale, faltamDias } = lido.marco;
  return [
    situacao(m, 'fiscal_datas', 'marco', chave, {
      titulo: jaVale
        ? 'A nota do Simples já leva o IBS e a CBS, e ainda falta algo'
        : `${faltamDias === 1 ? 'Falta 1 dia' : `Faltam ${faltamDias} dias`} para a nota levar o IBS e a CBS`,
      antes: 'O que ainda falta:',
      linhas:
        lido.lojas.length === 1
          ? pendentes[0].itens.map((i) => `• ${i.titulo}${i.detalhe ? `: ${minuscula(deFora(i.detalhe, 140)).replace(/\.$/, '')}` : ''}`)
          : pendentes.map((l) => `• ${deFora(l.nome)}: ${nomes(l.itens.map((i) => minuscula(i.titulo)), 9)}`),
      depois: [`Cada item, com o caminho de quem resolve, está em ${ONDE_FICA_A_CONFERENCIA}.`],
    }, jaVale ? {} : { prazo: DATA_OBRIGACAO_SIMPLES }),
  ];
}

function daBebida(m: Mesa, b: BebidaLida): Situacao[] {
  const { hoje, naHora } = m.quando;
  if (hoje < BEBIDA.de || hoje > BEBIDA.ate || !b.aplica || b.perdem.vendaCentavos <= 0) return [];
  if (m.vistos.some((a) => a.chave === marcaDoMandado('bebida').chave)) return [];
  if (!naHora && !m.vistos.some((a) => a.aberto && a.chave === BEBIDA.chave)) return [];
  const { vendaCentavos, impostoCentavos } = b.perdem;
  const jaVale = hoje >= INICIO_DA_REGRA_DA_BEBIDA;
  const imposto = impostoCentavos === null ? '' : ` ${jaVale ? 'Pela regra nova, são' : 'Com a regra de janeiro, seriam'} ${emReais(impostoCentavos)} a mais de imposto.`;
  return [
    situacao(m, 'fiscal_datas', 'bebida', BEBIDA.chave, {
      titulo: `Refrigerante, energético e cerveja ${jaVale ? 'perderam' : 'perdem'} o desconto do PIS e da Cofins em 01/01`,
      antes: `${comMaiuscula(b.periodo.texto)}, a venda dessas bebidas foi de ${emReais(vendaCentavos)}.${imposto}`,
      depois: [b.conta, semContador(m)],
    }),
  ];
}

const QUEM_ESCOLHE = 'Quem escolhe é você, com o contador. Sem escolher, continua como está.';

/** A conta por dentro × por fora: no mês antes da janela, e na janela. Mandada ao contador, o aviso sai. */
function daConta(m: Mesa, conta: ContaLida): Situacao[] {
  const { hoje, naHora } = m.quando;
  const momento = momentoDaConta(hoje);
  if (!m.r.ajustes.contaDentroFora || !momento || conta.situacao === 'nao_se_aplica' || conta.situacao === 'sem_venda') return [];
  const { janela, aberta } = momento;
  const pronta = conta.situacao === 'pronta';
  const mandada = maisNovo(m.vistos.filter((a) => a.chave === marcaDoMandado('conta').chave));
  const mandadaEm = mandada ? diaDe(mandada) : '';
  const daVez = aberta ? `janela:${janela.de}` : `conta:${hoje.slice(0, 7)}`;
  const jaAberto = m.vistos.find((a) => a.aberto && a.chave === daVez);
  if (!jaAberto && !naHora) return [];

  const oQueDeu = conta.situacao === 'pronta' ? `${conta.fora.todas.titulo}, com crédito em todas as compras.` : `Falta um dado para a conta: ${minuscula(conta.titulo)}. ${conta.texto}`;
  if (!aberta) {
    if (mandadaEm.slice(0, 7) === hoje.slice(0, 7)) return [];
    return [
      situacao(m, 'fiscal_datas', 'conta', daVez,
        {
          titulo: pronta ? 'A conta por dentro e por fora do Simples está pronta' : 'A conta por dentro e por fora do Simples espera um dado',
          antes: oQueDeu,
          depois: [`A janela para escolher é de ${janela.quando} e vale ${janela.vale}.`, QUEM_ESCOLHE, pronta ? semContador(m) : ''],
        },
        { pronta }),
    ];
  }
  // Na janela: no começo e de novo no dia 20. Mandada depois que ela abriu, só no dia 20; depois dele, não volta.
  const doLembrete = `${janela.de.slice(0, 8)}${DIA_DO_LEMBRETE}`;
  const lembrar = hoje > doLembrete || (hoje === doLembrete && (naHora || jaAberto?.dados.marco === 'fim'));
  if (mandadaEm >= (lembrar ? doLembrete : janela.de)) return [];
  return [
    situacao(m, 'fiscal_datas', 'janela', daVez,
      {
        titulo: lembrar
          ? `A janela para pagar o IBS e a CBS por fora do Simples acaba em ${diaCurto(janela.ate)}`
          : 'Abriu a janela para pagar o IBS e a CBS por fora do Simples',
        antes: `Vai até ${diaComSemana(janela.ate, hoje)}, e vale ${janela.vale}.`,
        depois: [oQueDeu, QUEM_ESCOLHE, pronta ? semContador(m) : ''],
      },
      { pronta, marco: lembrar ? 'fim' : 'inicio', prazo: janela.ate }),
  ];
}

/** O aviso aberto que não dá para conferir agora: fica igual. */
export const comoEsta = (tenantId: string, a: AvisoVisto): Situacao => {
  const dados = { ...a.dados };
  for (const daVolta of ['marcoAnterior', 'cientes', 'envioEm']) delete dados[daVolta];
  return { tenantId, unidadeId: a.unidadeId, tipo: a.tipo as TipoDoFiscal, chave: a.chave, titulo: a.titulo, detalhe: a.detalhe ?? '', dados };
};

const ASSUNTOS_DA_DATA: Record<QualData, readonly AssuntoDoFiscal[]> = { marco: ['marco'], bebida: ['bebida'], conta: ['conta', 'janela'] };

/** Tudo o que pede o presidente agora, da empresa deste retrato. O aviso aberto que não sair daqui fecha. */
export function situacoesDoFiscal(r: RetratoFiscal, datas: DatasDoFiscal, vistos: AvisoVisto[], agora: Date): Situacao[] {
  const { dia: hoje, hhmm } = agoraEmSaoPaulo(agora);
  const m: Mesa = { r, vistos, quando: { hoje, naHora: hhmm >= DE && hhmm < ATE, agora } };
  const pedidos = dosPedidosDoGerente(m);
  const daData = <Q extends QualData>(qual: Q, monta: (lida: Exclude<DatasDoFiscal[Q], null | 'falhou'>) => Situacao[]): Situacao[] => {
    const lida = datas[qual];
    if (lida === 'falhou') return ASSUNTOS_DA_DATA[qual].flatMap((s) => doAssunto(vistos, s).filter((a) => a.aberto).map((a) => comoEsta(r.tenantId, a)));
    return lida ? monta(lida as Exclude<DatasDoFiscal[Q], null | 'falhou'>) : [];
  };
  return [
    ...pedidos,
    ...daTrava(m, new Set(pedidos.map((s) => String(s.dados!.produtoId)))),
    ...doQueNaoCombina(m),
    ...doConfirmado(m),
    ...semResposta(m),
    ...daData('marco', (x) => doMarco(m, x)),
    ...daData('bebida', (x) => daBebida(m, x)),
    ...daData('conta', (x) => daConta(m, x)),
  ];
}

// ─── Os botões ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const PREFIXO_DO_FISCAL = 'fisc:';
export type AcaoDoBotaoFiscal = 'corrigir' | 'ver' | 'mandar' | 'lembrar' | 'depois' | 'pedir' | 'deixa';
type Botao = { id: string; titulo: string };
const BOTAO = /^fisc:(corrigir|ver|mandar|lembrar|depois|pedir|deixa):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** `alvo`: o aviso; em "pedir" e "deixa" (a oferta ao gerente), o produto. */
export function lerBotaoDoFiscal(id: string): { acao: AcaoDoBotaoFiscal; alvo: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as AcaoDoBotaoFiscal, alvo: m[2].toLowerCase() } : null;
}
export const botaoDoFiscal = (acao: AcaoDoBotaoFiscal, alvo: string, titulo: string): Botao => ({ id: `${PREFIXO_DO_FISCAL}${acao}:${alvo}`, titulo });

/** Até três por aviso, com até 20 letras cada um: é o que o WhatsApp mostra. */
export function botoesDoFiscal(a: { id: string; tipo: string; dados?: any }, nivel: string): Botao[] {
  if (!ehAvisoDoFiscal(a.tipo) || !fiscalPodeIrA(a, nivel)) return [];
  const d = (a.dados ?? {}) as Record<string, any>;
  const corrigir = d.produtoId && d.pronto ? [botaoDoFiscal('corrigir', a.id, 'Corrigir')] : [];
  const mandar = (titulo: string, vale = true) => (d.contador && vale ? [botaoDoFiscal('mandar', a.id, titulo)] : []);
  const ver = botaoDoFiscal('ver', a.id, d.assunto === 'bebida' ? 'Ver a lista' : 'Ver na tela');
  const depois = botaoDoFiscal('depois', a.id, 'Agora não');
  const primeiro = (...opcoes: Botao[][]): Botao[] => opcoes.find((x) => x.length) ?? [];
  switch (d.assunto as AssuntoDoFiscal) {
    case 'trava':
    case 'gerente':
      return [...primeiro(corrigir, mandar('Mandar ao contador')), ver, depois];
    case 'combina':
      return [...primeiro(mandar('Mandar ao contador'), corrigir), ver, depois];
    case 'resposta':
      return [...(d.contador ? [botaoDoFiscal('lembrar', a.id, 'Lembrar o contador')] : []), ver, depois];
    case 'bebida':
      return [ver, ...mandar('Mandar a pergunta'), depois];
    case 'conta':
    case 'janela':
      return [...mandar('Mandar ao contador', !!d.pronta), ver, depois];
    default:
      return [ver, depois];
  }
}

/** "Agora não" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const soDaConversaNoFiscal = (id: string): boolean => id.startsWith(`${PREFIXO_DO_FISCAL}depois:`);

/** "Se ninguém responder: …", no cartão de Mister › Para você: o que acontece de verdade se ninguém fizer nada. */
export function semRespostaNoFiscal(dados: { assunto?: string } | null | undefined): string | null {
  switch (dados?.assunto as AssuntoDoFiscal) {
    case 'trava':
    case 'gerente':
      return 'a venda continua, e o código fica como está até alguém corrigir';
    case 'combina':
      return 'a nota continua saindo com os códigos de hoje';
    case 'confirmou':
      return 'nada é corrigido: os códigos ficam como estão';
    case 'resposta':
      return 'a lista continua esperando o contador';
    case 'bebida':
      return 'a regra de 01/01 vale do mesmo jeito';
    case 'conta':
    case 'janela':
      return 'sem escolher, continua por dentro do Simples, como hoje';
    default:
      return null;
  }
}
/** O dia até quando responder faz diferença, quando o aviso tem um. */
export const prazoDoFiscal = (a: { tipo: string; dados?: any }): unknown => (ehAvisoDoFiscal(a.tipo) ? a.dados?.prazo : null);

/** Onde a tela abre o assunto do aviso. */
export const rotaDoFiscal = (dados: { assunto?: string; produtoId?: string } | null | undefined): string =>
  dados?.assunto === 'conta' || dados?.assunto === 'janela'
    ? '/notas?aba=conta'
    : `/notas?aba=conferencia${dados?.produtoId ? `&produto=${dados.produtoId}` : ''}`;

/**
 * "Agora não": quando o Mister volta a falar deste aviso, no fuso da operação. O que trava a nota e o que espera uma resposta, no dia
 * seguinte. Na janela, meia hora depois do lembrete do dia 20: sai um só.
 */
export function quandoVoltar(assunto: AssuntoDoFiscal | string, hoje: string): { dia: string; hhmm: string } {
  if (assunto === 'janela') {
    const lembrete = `${hoje.slice(0, 8)}${DIA_DO_LEMBRETE}`;
    return hoje < lembrete ? { dia: lembrete, hhmm: '09:30' } : { dia: somarDias(hoje, 5), hhmm: '08:30' };
  }
  const dias = assunto === 'combina' || assunto === 'marco' || assunto === 'conta' ? 7 : assunto === 'bebida' ? 3 : 1;
  return { dia: somarDias(hoje, dias), hhmm: '08:30' };
}
export const fraseDaVolta = (v: { dia: string; hhmm: string }, hoje: string): string =>
  `Certo. Volto a falar disso ${v.dia === somarDias(hoje, 1) ? 'amanhã' : noDia(v.dia, hoje)}, às ${v.hhmm}, se ainda estiver assim.`;

/**
 * Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de
 * responder.
 */
export function fiscalPelaConexao<B extends { id: string }>(
  a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean,
): { texto: string; botoes: B[] } {
  if (!semJanela || !ehAvisoDoFiscal(a.tipo) || !m.botoes.length) return m;
  return { texto: `${m.texto}\n\nPara responder, abra Mister › Para você, no Regem.`, botoes: [] };
}
