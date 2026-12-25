import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { daLoja } from '../vencimentos/leitor/ao-guardar';
import { NOME_DO_CONSUMO, VALE_OLHAR, acimaDoNormal, nomeDaBase, vendaFalada, type BaseDoConsumo } from '../vencimentos/leitor/consumo';
import { mudancaPorDia, type ConsumoDoMes } from '../vencimentos/leitor/contas';
import { mesEmTexto, quantidadeEmTexto } from '../vencimentos/leitor/ficha';
import { LIMITE_DE_PAGINAS } from '../vencimentos/leitor/leitor.regras';
import type { ParaQuem } from '../vencimentos/leitor/texto-para-mandar';
import { dataNaTela } from '../vencimentos/vencimentos.regras';
import { botoesDoVencimento } from './mister-acoes-vencimentos';
import { HORA_DO_AVISO_DO_VENCIMENTO, diaDoAvisoDaLoja } from './mister-avisos-vencimentos';
import type { Situacao } from './mister-avisos.regras';
import { aberturaDoPapel, botoesDaCaixa, papelFalado, papelVazio, type Botao, type FaseDoPapel } from './mister-leitor';

// OS AVISOS DO LEITOR DE DOCUMENTOS (LD3 e LD4; protótipo `mockups/regem-leitor-de-documentos.html`, "No celular" e Ajustes › Os avisos).
// As regras puras: quem lê o banco é o `mister-avisos-leitor.leitura.ts`, e quem entrega é a volta dos avisos.
//
//  • Só existem com `LEITOR_DE_PAPEIS` ligada. Nenhum é obrigatório. O texto é sempre o daqui, nunca escrito pela IA.
//  • `papel_mandado`: o papel que o gerente mandou e espera na caixa do presidente, só a ele. Na conversa vai o cartão inteiro, montado
//    na hora do envio (`MisterLeitorCaixaService`); o título e o detalhe, que a tela, o modelo da Meta e o histórico guardam, só dizem que
//    papel é, a loja e a data. Enquanto ele não sai da caixa não está em Vencimentos, e nenhum outro aviso fala do prazo dele: por isso
//    este lembra no dia seguinte, no último dia seguro e no dia do prazo.
//  • `consumo_fora_do_normal`: a conta de luz, água ou gás que subiu mais do que o ajuste, com a conta à mostra e o que olhar. Um por
//    conta. Quem guardou a conta já viu isso ao conferir: não recebe de novo.

export const AVISOS_DO_LEITOR = ['papel_mandado', 'consumo_fora_do_normal'] as const;
export type TipoDoLeitor = (typeof AVISOS_DO_LEITOR)[number];
export const ehAvisoDoLeitor = (t: unknown): t is TipoDoLeitor => (AVISOS_DO_LEITOR as readonly unknown[]).includes(t);

const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

// ───────────────────────────── o papel que espera na caixa do presidente ─────────────────────────────

export interface MandadoParaAvisar {
  tenantId: string;
  unidadeId: string;
  id: string;
  loja: string;
  fuso: string | null;
  mandadoPor: string | null;
  chegouEm: Date;
  /** A versão da leitura (`MandadoLido.versao`): o botão só faz o que a mensagem mostrou. */
  versao: string;
  /** O que a leitura deu (`LeituraDaTela.situacao`). */
  leu: string;
  tipo: string | null;
  paginas: number | null;
  aLer: number | null;
  /** A data que decide o papel. */
  data: { nome: string; dia: string; diaSeguro: string | null } | null;
  para: ParaQuem | null;
}

const COM_CARTAO: readonly string[] = ['lido', 'preco', 'suspeito'];
/** O lembrete é do dia seguinte, e nunca logo depois de chegar (o papel das 23h não lembra às 9h). */
const LEMBRA_DEPOIS_DE_MS = 12 * 3_600_000;

export type MarcoDoMandado = 'chegou' | 'lembrete' | 'dia_seguro' | 'prazo';

function oQueLeu(m: MandadoParaAvisar): string {
  switch (m.leu) {
    case 'lido':
      if (!m.data) return 'Não achei nele a data que decide.';
      return `${m.data.nome}: ${dataNaTela(m.data.dia)}.${m.data.diaSeguro ? ` O último dia seguro é ${dataNaTela(m.data.diaSeguro)}.` : ''}`;
    case 'preco': {
      const tem = `Ele tem ${m.paginas ?? m.aLer ?? 0} páginas`;
      return (m.aLer ?? 0) > LIMITE_DE_PAGINAS ? `${tem}: escolha as que importam.` : `${tem} e ainda não foi lido.`;
    }
    case 'suspeito':
      return 'Ele pede um Pix para uma pessoa. Não pague antes de confirmar com o órgão.';
    case 'ja_guardado':
      return 'O mesmo arquivo já está guardado em Vencimentos.';
    case 'nao_e_papel':
      return 'Ele não parece um papel da loja.';
    default:
      return 'Não consegui ler este papel.';
  }
}

/** O aviso do papel que espera. A leitura que muda não é outro marco: quem tocou em "Ler" já recebe o cartão, e não um lembrete junto. */
export function situacaoDoMandado(m: MandadoParaAvisar, agora: Date): Situacao {
  const dia = diaDoAvisoDaLoja(agora, m.fuso);
  const outroDia = dia > dataNoFusoDaLoja(m.chegouEm, fusoValido(m.fuso)) && agora.getTime() - m.chegouEm.getTime() >= LEMBRA_DEPOIS_DE_MS;
  const { data } = m;
  const marco: MarcoDoMandado = !outroDia ? 'chegou' : data && dia >= data.dia ? 'prazo' : data?.diaSeguro && dia >= data.diaSeguro ? 'dia_seguro' : 'lembrete';
  const espera = `${maiuscula(papelFalado(m.tipo))} ${daLoja(m.loja)}`;
  const titulo: Record<MarcoDoMandado, () => string> = {
    chegou: () => aberturaDoPapel({ ...papelVazio({ de: 'caixa', mandadoId: m.id, hash: '' }), tipo: m.tipo, loja: m.loja, mandadoPor: m.mandadoPor }).replace(/\.$/, ''),
    lembrete: () => `${espera} ainda espera você`,
    dia_seguro: () => `${espera} espera você, e ${dia === data!.diaSeguro ? 'hoje é o último dia seguro' : `o último dia seguro foi ${dataNaTela(data!.diaSeguro!)}`}`,
    prazo: () => `${espera} espera você, e o prazo ${dia === data!.dia ? 'é hoje' : `passou em ${dataNaTela(data!.dia)}`}`,
  };
  return {
    tenantId: m.tenantId,
    unidadeId: m.unidadeId,
    tipo: 'papel_mandado',
    chave: `mandado:${m.id}`,
    titulo: titulo[marco](),
    detalhe: `${oQueLeu(m)} Ele espera na sua caixa, em Vencimentos.`,
    dados: {
      marco,
      mandadoId: m.id,
      fase: COM_CARTAO.includes(m.leu) ? m.leu : null,
      aLer: m.aLer,
      para: m.para,
      versao: m.versao,
      venceEm: data?.dia ?? null,
      diaSeguro: data?.diaSeguro ?? null,
      soPresidente: true,
    },
  };
}

// ───────────────────────────── o consumo fora do normal ─────────────────────────────

export interface ContaParaComparar {
  tenantId: string;
  unidadeId: string;
  loja: string;
  fuso: string | null;
  agora: ConsumoDoMes;
  /** O normal da loja (`baseDoConsumo`). `null` = ainda não há com o que comparar, e nada se diz. */
  antes: BaseDoConsumo | null;
  /** O ajuste "Consumo fora do normal". `null` = "Não avisar". */
  acimaDe: number | null;
  papelId: string | null;
  /** O papel que só o presidente abre: a conta dele também. */
  soPresidente: boolean;
  guardou: string | null;
  /** O aviso desta conta já está aberto. */
  aberto: boolean;
}

/** De noite ninguém precisa saber da conta de luz: o aviso novo espera a manhã. */
const ATE_AS = 21;
const horaDaLoja = (agora: Date, fuso: string | null): number => Number(agora.toLocaleTimeString('en-GB', { timeZone: fusoValido(fuso), hour12: false }).slice(0, 2)) % 24;

/** Esta conta é para avisar agora? (Antes de somar a venda dos dois períodos, que custa duas consultas.) */
export function consumoParaAvisar(c: ContaParaComparar, agora: Date): boolean {
  if (!acimaDoNormal(mudancaPorDia(c.agora, c.antes), c.acimaDe)) return false;
  const hora = horaDaLoja(agora, c.fuso);
  return c.aberto || (hora >= HORA_DO_AVISO_DO_VENCIMENTO && hora < ATE_AS);
}

const porDia = (c: ConsumoDoMes): string => {
  const media = Math.round((c.consumo / c.dias) * 10) / 10;
  return `${quantidadeEmTexto(c.consumo, c.medida)} em ${c.dias} ${c.dias === 1 ? 'dia' : 'dias'}, ${quantidadeEmTexto(media, c.medida)} por dia`;
};

/** A conta à mostra, os dois lados por dia, e o que olhar. A venda ao lado é só para quem vê valores. */
export function situacaoDoConsumo(c: ContaParaComparar, venda: number | null): Situacao | null {
  const mudou = mudancaPorDia(c.agora, c.antes);
  if (!c.antes || mudou === null) return null;
  const mes = mesEmTexto(c.agora.mes);
  const linhas = [`${mes}: ${porDia(c.agora)}.`, `${maiuscula(nomeDaBase(c.antes))}: ${porDia(c.antes)}.`].join('\n');
  const detalhe = (comVenda: boolean): string => `${linhas}\n\n${comVenda ? `A venda ${vendaFalada(venda!)} no mesmo período. ` : ''}${VALE_OLHAR[c.agora.tipo]}`;
  return {
    tenantId: c.tenantId,
    unidadeId: c.unidadeId,
    tipo: 'consumo_fora_do_normal',
    chave: chaveDoConsumo(c.unidadeId, c.agora),
    titulo: `${NOME_DO_CONSUMO[c.agora.tipo]} · ${c.loja}: ${mudou}% acima do normal por dia em ${mes.split(' ')[0].toLowerCase()}`,
    detalhe: detalhe(false),
    dados: {
      marco: 'subiu',
      papelId: c.papelId,
      soPresidente: c.soPresidente,
      guardou: c.guardou,
      venda,
      ...(venda === null ? {} : { detalheComValor: detalhe(true) }),
    },
  };
}
export const chaveDoConsumo = (unidadeId: string, c: Pick<ConsumoDoMes, 'tipo' | 'mes'>): string => `consumo:${unidadeId}:${c.tipo}:${c.mes.slice(0, 7)}`;

// ───────────────────────────── quem recebe, os botões e o "Para você" ─────────────────────────────

/** Foi esta pessoa que guardou a conta? Ela já viu o consumo ao conferir. */
export const guardouAConta = (a: { tipo: string; dados?: unknown }, colaboradorId: string | null | undefined): boolean =>
  a.tipo === 'consumo_fora_do_normal' && !!colaboradorId && (a.dados as any)?.guardou === colaboradorId;

/** Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque e no "Para você". */
export function leitorPodeIrA(a: { tipo: string; dados?: unknown }, quem: { nivel?: string | null; colaboradorId?: string | null }): boolean {
  if (!ehAvisoDoLeitor(a.tipo)) return true;
  if (quem.nivel !== 'presidente' && (a.tipo === 'papel_mandado' || (a.dados as any)?.soPresidente === true)) return false;
  return !guardouAConta(a, quem.colaboradorId);
}

/** Pela conexão por QR Code não há botão. O do consumo só abre o papel: o aviso sai sem ele e não pede resposta. */
export const leitorPelaConexao = <B>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } =>
  semJanela && ehAvisoDoLeitor(a.tipo) ? { texto: m.texto, botoes: [] } : m;

export function botoesDoAvisoDoLeitor(a: { tipo: string; dados?: any }, nivel: string): Botao[] {
  const d = a.dados ?? {};
  if (a.tipo === 'consumo_fora_do_normal') return typeof d.papelId === 'string' ? botoesDoVencimento(d.papelId, { soVer: true }) : [];
  if (a.tipo !== 'papel_mandado' || nivel !== 'presidente' || typeof d.mandadoId !== 'string') return [];
  return botoesDaCaixa(d.mandadoId, d.fase ? { fase: d.fase as FaseDoPapel, aLer: typeof d.aLer === 'number' ? d.aLer : null } : null, (d.para as ParaQuem | null) ?? null, String(d.versao ?? ''));
}

const EH_DIA = /^\d{4}-\d{2}-\d{2}$/;
/** Até quando faz diferença responder: o prazo do papel. */
export function prazoDoAvisoDoLeitor(a: { tipo: string; dados?: any }): string | null {
  const dia = a.tipo === 'papel_mandado' ? (a.dados?.diaSeguro ?? a.dados?.venceEm) : null;
  return typeof dia === 'string' && EH_DIA.test(dia) ? dia : null;
}

/** O que acontece se ninguém responder. `null` = o aviso não é do leitor. */
export function semRespostaDoLeitor(a: { tipo: string; dados?: any }): string | null {
  switch (a.tipo) {
    case 'papel_mandado':
      return typeof a.dados?.venceEm === 'string' && EH_DIA.test(a.dados.venceEm) ? `o prazo de ${dataNaTela(a.dados.venceEm)} corre, e o papel continua na caixa` : 'o papel continua na caixa';
    case 'consumo_fora_do_normal':
      return 'nada muda: é só para você olhar';
    default:
      return null;
  }
}
