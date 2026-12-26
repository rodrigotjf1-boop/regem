// OS AVISOS DA CONCILIAÇÃO NO MISTER (fase CN5 de "Conciliação de vendas, taxas e banco"; protótipo `mockups/regem-conciliacao.html`, "No
// celular" e "Ajustes") — regras puras: nada aqui lê banco, rede ou relógio.
//
//  • Só no WhatsApp do presidente: o que caiu na conta e o que falta não são do gerente (CN-13). O texto é fixo, nunca da IA.
//  • Um aviso por recebível: a chave é a dele. Fecha calado quando a situação muda ou a pessoa responde; o que fecha e volta em até 4 dias
//    é o mesmo aviso, sem outra mensagem (`semResolvido`, em `mister-canal-pausado.ts`).
//  • O retido é obrigatório (CN-11). Os outros obedecem aos ajustes da conciliação e a Mister › Avisos e relatórios.
//  • O motivo do retido, o pedido e o nome da loja vêm de fora: entram limpos. São dado, nunca ordem.
import { dataNoFuso, somarDias } from '../../common/data';
import { agoraEmSaoPaulo, diaDaSemanaDe } from '../../common/horario-da-data';
import { mesSeguinte, type Canal, type Recebivel } from '../conciliacao/conciliacao.regras';
import type { AssuntoDoRecebivel, MesDoAviso, RecebivelDoAviso, RetratoDaConciliacao } from '../conciliacao/conciliacao.retrato';
import { comMaiuscula, diaEscrito, dm, dma, mesEscrito, ondeEOCombinado, periodo, quantos, quemPaga, reais, taxaEmTexto } from '../conciliacao/conciliacao.textos';
import { deFora, noDia, nomes } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { diasUteisDepois, type AvisoVisto } from './mister-avisos-fiscal';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que cada aviso conta e o tipo dele em Avisos e relatórios. O do extrato, o de fechar e o de quem perguntou são um tipo só. */
const TIPO_DO_ASSUNTO = {
  retido: 'conciliacao_retido',
  golpe: 'conciliacao_golpe',
  nao_caiu: 'conciliacao_nao_caiu',
  taxa: 'conciliacao_taxa',
  mes: 'conciliacao_mes',
  fechar: 'conciliacao_lembrete',
  extrato: 'conciliacao_lembrete',
  perguntou: 'conciliacao_lembrete',
} as const;
export type AssuntoDaConciliacao = keyof typeof TIPO_DO_ASSUNTO;
export type TipoDaConciliacao = (typeof TIPO_DO_ASSUNTO)[AssuntoDaConciliacao];
export const TIPOS_DA_CONCILIACAO: readonly TipoDaConciliacao[] = [...new Set(Object.values(TIPO_DO_ASSUNTO))];
export const ehAvisoDaConciliacao = (t: unknown): boolean => (TIPOS_DA_CONCILIACAO as readonly unknown[]).includes(t);
/** Quem vê os repasses e o banco é o presidente (CN-13): é só a ele que estes avisos vão. */
export const conciliacaoPodeIrA = (a: { tipo: string }, nivel: string): boolean => !ehAvisoDaConciliacao(a.tipo) || nivel === 'presidente';

/** Os caminhos da tela, como no menu. */
export const ONDE_FICA_A_CONCILIACAO = 'Financeiro › Banco e repasses › Conciliação';
export const ONDE_IMPORTAR_O_EXTRATO = 'Financeiro › Banco e repasses › Extrato';

// ─── Quando ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Aviso novo só nasce nestas horas. */
const DE = '09:00';
const ATE = '21:00';
/** Avisos novos de "não caiu" e de taxa por dia, os maiores primeiro: o primeiro extrato pode trazer meses de uma vez. */
const NOVOS_POR_DIA = 5;
const COM_TETO: readonly string[] = ['nao_caiu', 'taxa'];
/** Quantos dias antes do fim do prazo o Pix devolvido é lembrado. */
const DIAS_DO_FIM = 10;

type Mesa = { r: RetratoDaConciliacao; vistos: readonly AvisoVisto[]; hoje: string; naHora: boolean };

const diaDe = (a: AvisoVisto): string => dataNoFuso(new Date(a.abertoEm));
const aberto = (m: Mesa, chave: string): AvisoVisto | undefined => m.vistos.find((a) => a.aberto && a.chave === chave);

function situacao(m: Mesa, assunto: AssuntoDaConciliacao, chave: string, unidadeId: string | null, texto: { titulo: string; detalhe: string }, dados: Record<string, unknown> = {}): Situacao {
  // Tudo o que o aviso precisa guardar sai de novo a cada volta: a renovação troca o que estava gravado.
  return { tenantId: m.r.tenantId, unidadeId, tipo: TIPO_DO_ASSUNTO[assunto], chave, ...texto, dados: { assunto, ...dados, semResolvido: true } };
}

// ─── Os recebíveis ───────────────────────────────────────────────────────────────────────────────────────────────────────

const daLoja = (r: Recebivel): string => (r.unidadeId ? ` da ${deFora(r.loja, 40)}` : '');
const PAGAM_REPASSE: readonly Canal[] = ['ifood', '99', 'anota'];

/** O que a pessoa lê. O de quem paga vem com as palavras da tela (`conciliacao.textos.ts`). */
function emPalavras({ assunto, linha, centavos, contas, extratoAte }: RecebivelDoAviso, hoje: string): { titulo: string; detalhe: string } {
  const r = linha.recebivel;
  const e = r.extra;
  const quem = quemPaga(r.canal);
  const dias = r.de && r.ate ? periodo(r.de, r.ate) : null;
  switch (assunto) {
    case 'retido': {
      const informado = linha.informadoCentavos ?? 0;
      const previsto = r.previsto ? `, previsto para ${diaEscrito(r.previsto)},` : '';
      const parte = centavos < informado;
      return {
        titulo: `${comMaiuscula(quem.ele)} reteve ${parte ? 'uma parte do' : 'um'} repasse${daLoja(r)}`,
        detalhe:
          `${comMaiuscula(quem.ele)} informou que ${parte ? `${reais(centavos)} do repasse` : 'o repasse'} de ${reais(informado)}${previsto} ${parte ? 'ficaram retidos' : 'ficou retido'}.` +
          `${e?.motivoDoRetido ? ` Motivo informado: ${deFora(e.motivoDoRetido, 200).replace(/\.$/, '')}.` : ''}\n\nVocê reconhece o contrato?`,
      };
    }
    case 'golpe':
      return {
        titulo: `Um Pix${r.canal === 'pix' ? ' do cardápio' : ''}${daLoja(r)} foi devolvido por suspeita de golpe`,
        detalhe:
          `Saiu ${reais(centavos)}${e?.devolvidoEm ? ` ${noDia(e.devolvidoEm, hoje)}` : ''}: ${quem.ele} devolveu o Pix${e?.pedido ? ` do pedido ${deFora(e.pedido, 20)}` : ''}` +
          `${e?.pagoEm ? `, pago ${noDia(e.pagoEm, hoje)},` : ''} porque quem pagou disse ao banco dele que foi golpe.\n\n` +
          `Não é erro de caixa.${e?.entregueEm ? ' O pedido foi entregue.' : ''}${e?.contestarAte ? ` Dá para contestar até ${dma(e.contestarAte)}, ${quem.porEle}.` : ''}`,
      };
    case 'nao_caiu':
      return {
        titulo: `${PAGAM_REPASSE.includes(r.canal) ? 'O repasse' : 'O dinheiro'} ${quem.dele}${daLoja(r)} não caiu`,
        detalhe:
          `${reais(centavos)}${dias ? `, das vendas de ${dias}` : ''}, previsto para ${diaEscrito(r.previsto!)}.\n\n` +
          `Procurei no extrato${extratoAte ? ` até ${dm(extratoAte)}` : ''}${contas.length ? `, ${contas.length === 1 ? 'na conta' : 'nas contas'} final ${nomes(contas)}` : ''}, e não achei este valor.`,
      };
    case 'taxa': {
      const t = r.taxa;
      const nome = deFora(r.nome.replace(' · ', ', '), 80);
      return {
        titulo: `${comMaiuscula(quem.ele)}${daLoja(r)} cobrou acima do combinado`,
        detalhe:
          t?.cobrada != null && t.combinada != null
            ? `${nome}: cobrou ${taxaEmTexto(t.cobrada)}${dias ? ` nas vendas de ${dias}` : ''}. O combinado em ${ondeEOCombinado(r.canal)} é ${taxaEmTexto(t.combinada)}.\n\n` +
              `São ${reais(centavos)} a mais em ${reais(t.baseCentavos)} de vendas.`
            : `${nome}: cobrou ${reais(centavos)} a mais do que o combinado${dias ? ` nas vendas de ${dias}` : ''}.`,
      };
    }
  }
}

/** O Pix que a pessoa acabou de marcar como devolvido não vira aviso no mesmo dia: ela está com ele na tela. */
const marcadoHoje = (m: Mesa, r: Recebivel): boolean => r.marcas.some((k) => k.tipo === 'golpe' && dataNoFuso(new Date(k.em)) === m.hoje);

function doRecebivel(m: Mesa, x: RecebivelDoAviso, chave: string): Situacao {
  const r = x.linha.recebivel;
  const prazo = x.assunto === 'golpe' ? r.extra?.contestarAte : undefined;
  const noFim = !!prazo && m.hoje >= somarDias(prazo, -DIAS_DO_FIM) && (m.naHora || aberto(m, chave)?.dados.marco === 'fim');
  return situacao(m, x.assunto, chave, r.unidadeId, emPalavras(x, m.hoje), {
    mes: x.mes,
    recebivel: r.chave,
    canal: r.canal,
    ...(prazo ? { prazo, marco: noFim ? 'fim' : 'inicio' } : {}),
  });
}

function dosRecebiveis(m: Mesa): Situacao[] {
  const { avisarNaoCaiu, avisarTaxa, avisarGolpe, avisoMinimoCentavos } = m.r.ajustes;
  const interessa: Record<AssuntoDoRecebivel, (x: RecebivelDoAviso) => boolean> = {
    retido: () => true,
    golpe: ({ linha }) => avisarGolpe && (linha.recebivel.extra?.contestarAte ?? m.hoje) >= m.hoje,
    nao_caiu: (x) => avisarNaoCaiu && x.centavos >= avisoMinimoCentavos,
    taxa: (x) => avisarTaxa && x.centavos >= avisoMinimoCentavos,
  };
  const deHoje = m.vistos.filter((a) => diaDe(a) === m.hoje);
  let cabem = NOVOS_POR_DIA - deHoje.filter((a) => COM_TETO.includes(a.dados.assunto)).length;
  const saida: Situacao[] = [];
  for (const x of m.r.recebiveis.filter((r) => interessa[r.assunto](r)).sort((a, b) => b.centavos - a.centavos || (a.linha.recebivel.chave < b.linha.recebivel.chave ? -1 : 1))) {
    const chave = `${x.assunto}:${x.linha.recebivel.chave}`;
    // O aberto fica. O que já saiu hoje, fechou e voltou é o mesmo aviso: não espera a hora nem conta de novo.
    if (!aberto(m, chave) && !deHoje.some((a) => a.chave === chave)) {
      if (!m.naHora || marcadoHoje(m, x.linha.recebivel)) continue;
      if (COM_TETO.includes(x.assunto)) {
        if (cabem <= 0) continue;
        cabem -= 1;
      }
    }
    saida.push(doRecebivel(m, x, chave));
  }
  return saida;
}

// ─── O mês e o extrato ───────────────────────────────────────────────────────────────────────────────────────────────────

function mesQueBateu(m: Mesa, x: MesDoAviso): { titulo: string; detalhe: string } {
  const nome = mesEscrito(x.mes);
  const diferenca = Math.abs(x.deviaCentavos - x.caiuCentavos);
  return {
    titulo: `${comMaiuscula(nome)} bateu com o extrato`,
    detalhe:
      `${quantos(x.recebiveis, 'recebível', 'recebíveis')}: ${reais(x.deviaCentavos)} deviam cair e ${diferenca ? `${reais(x.caiuCentavos)} caíram` : 'caíram'}.` +
      `${diferenca ? ` A diferença de ${reais(diferenca)} ${x.aceitos === 1 ? 'é 1 ajuste já aceito' : `são ${x.aceitos} ajustes já aceitos`}.` : ''}` +
      `${x.semDado ? ` ${x.semDado === 1 ? 'Ficou 1 fora da conta' : `Ficaram ${x.semDado} fora da conta`}, sem o dado para conferir.` : ''}\n\n` +
      `Quer fechar ${nome}${m.r.lojas > 1 ? `, nas ${m.r.lojas} lojas` : ''}? Fechado, nada dele muda sem você reabrir.`,
  };
}

/**
 * Um mês por vez, o mais novo que o extrato cobre inteiro. Sem nada pedindo a pessoa, o convite para fechar; no dia escolhido em Ajustes
 * ("Lembrar de fechar o mês"), o lembrete.
 */
function doMes(m: Mesa): Situacao[] {
  const x = m.r.meses.at(-1);
  if (!x) return [];
  const { avisarMesBateu, lembrarFecharDia: dia } = m.r.ajustes;
  const passou = dia !== null && m.hoje >= `${mesSeguinte(x.mes)}-${String(dia).padStart(2, '0')}`;
  const bateu = !x.pedem && avisarMesBateu;
  const chave = `${bateu ? 'mes' : 'fechar'}:${x.mes}`;
  const jaAberto = aberto(m, chave);
  if (!(jaAberto || m.naHora) || !(bateu || passou)) return [];
  const dados = { mes: x.mes, pedem: x.pedem };
  if (bateu) return [situacao(m, 'mes', chave, null, mesQueBateu(m, x), { ...dados, marco: passou && (m.naHora || jaAberto?.dados.marco === 'lembrar') ? 'lembrar' : 'bateu' })];
  const nome = mesEscrito(x.mes);
  return [
    situacao(m, 'fechar', chave, null, {
      titulo: `${comMaiuscula(nome)} ainda está aberto`,
      detalhe: x.pedem
        ? `O extrato já cobre o mês inteiro. ${x.pedem === 1 ? '1 recebível pede você' : `${x.pedem} recebíveis pedem você`} antes de fechar.\n\nEstão em ${ONDE_FICA_A_CONCILIACAO}, no mês de ${nome}.`
        : 'O extrato já cobre o mês inteiro e nada pede você: dá para fechar.',
    }, dados),
  ];
}

/** O extrato que ficou para trás: toda segunda ou todo dia útil, às 9h, até ele cobrir o último dia útil antes do lembrete. */
function doExtrato(m: Mesa): Situacao[] {
  const { lembrarExtrato: quando } = m.r.ajustes;
  if (quando === 'nao') return [];
  const doTipo = m.vistos.filter((a) => a.dados.assunto === 'extrato');
  const ehDia = quando === 'segunda' ? diaDaSemanaDe(m.hoje) === 1 : diasUteisDepois(somarDias(m.hoje, -1), m.hoje) === 1;
  const novo = ehDia && m.naHora && !doTipo.some((a) => a.chave === `extrato:${m.hoje}`);
  const dia = novo ? m.hoje : doTipo.find((a) => a.aberto)?.chave.slice('extrato:'.length);
  if (!dia) return [];
  const atrasadas = m.r.extratos.filter((x) => diasUteisDepois(x.ate, somarDias(dia, -1)) > 0);
  if (!atrasadas.length) return [];
  return [
    situacao(m, 'extrato', `extrato:${dia}`, null, {
      titulo: `Falta o extrato do banco ${atrasadas.length === 1 ? `da ${deFora(atrasadas[0].loja, 40)}` : `de ${atrasadas.length} lojas`}`,
      detalhe:
        `${comMaiuscula(nomes(atrasadas.map((x) => `o da ${deFora(x.loja, 40)} vai até ${dm(x.ate)}`)))}.\n\n` +
        `Sem ele, não dá para dizer que um repasse não caiu, e o mês não fecha. Baixe o OFX de cada conta no site do banco e importe em ${ONDE_IMPORTAR_O_EXTRATO}.`,
    }),
  ];
}

/** A marca de quem perguntou dos repasses e pediu para avisar (`mister-recebiveis.service.ts`): um aviso já fechado, com quem e de que loja. */
export const MARCA_DE_QUEM_PERGUNTOU = 'pediu';

/** O presidente fica sabendo quem perguntou, no dia e no seguinte. Nenhum número saiu na conversa, e nenhum vai aqui. */
function deQuemPerguntou(m: Mesa): Situacao[] {
  return m.vistos
    .filter((a) => a.dados.assunto === MARCA_DE_QUEM_PERGUNTOU && diaDe(a) >= somarDias(m.hoje, -1))
    .flatMap((a) => {
      const chave = `perguntou:${a.dados.pessoa}:${diaDe(a)}`;
      if (!m.naHora && !aberto(m, chave)) return [];
      const quem = `${a.dados.quem ? deFora(a.dados.quem, 40) : 'A gerência'}${a.dados.loja ? `, da ${deFora(a.dados.loja, 40)},` : ''}`;
      return [
        situacao(m, 'perguntou', chave, null, {
          titulo: `${quem} quis saber dos repasses`,
          detalhe: `Eu disse que isso fica com você e não mostrei número nenhum. O que caiu e o que falta está em ${ONDE_FICA_A_CONCILIACAO}.`,
        }),
      ];
    });
}

/** Tudo o que a conciliação tem a avisar agora, da empresa deste retrato. O aviso aberto que não sair daqui fecha. */
export function situacoesDaConciliacao(r: RetratoDaConciliacao, vistos: readonly AvisoVisto[], agora: Date): Situacao[] {
  const { dia: hoje, hhmm } = agoraEmSaoPaulo(agora);
  const m: Mesa = { r, vistos, hoje, naHora: hhmm >= DE && hhmm < ATE };
  return [...dosRecebiveis(m), ...doMes(m), ...doExtrato(m), ...deQuemPerguntou(m)];
}

// ─── Os botões ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const PREFIXO_DA_CONCILIACAO = 'conc:';
const ACOES = ['texto', 'ver', 'depois', 'reconheco', 'naoreconheco', 'fechar', 'perguntei', 'contestei', 'avisar', 'naoprecisa'] as const;
export type AcaoDoBotaoDaConciliacao = (typeof ACOES)[number];
type Botao = { id: string; titulo: string };
const BOTAO = new RegExp(`^${PREFIXO_DA_CONCILIACAO}(${ACOES.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');

/** `alvo`: o aviso; em "Avisar" e "Não precisa", da conversa com a gerência, a empresa. */
export function lerBotaoDaConciliacao(id: string): { acao: AcaoDoBotaoDaConciliacao; alvo: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as AcaoDoBotaoDaConciliacao, alvo: m[2].toLowerCase() } : null;
}
export const botaoDaConciliacao = (acao: AcaoDoBotaoDaConciliacao, alvo: string, titulo: string): Botao => ({ id: `${PREFIXO_DA_CONCILIACAO}${acao}:${alvo}`, titulo });

/** O WhatsApp mostra até 20 letras por botão. */
const LETRAS_DO_BOTAO = 20;
const botaoDoTexto = (canal: Canal): string => {
  const titulo = `Texto para ${quemPaga(canal).ele}`;
  return titulo.length <= LETRAS_DO_BOTAO ? titulo : 'Montar o texto';
};

/** Até três por aviso. Nenhum paga, transfere ou contesta: o texto quem manda é a pessoa. */
export function botoesDaConciliacao(a: { id: string; tipo: string; dados?: any }, nivel: string): Botao[] {
  if (!ehAvisoDaConciliacao(a.tipo) || !conciliacaoPodeIrA(a, nivel)) return [];
  const d = (a.dados ?? {}) as Record<string, any>;
  const botao = (acao: AcaoDoBotaoDaConciliacao, titulo: string) => botaoDaConciliacao(acao, a.id, titulo);
  const ver = botao('ver', 'Ver na tela');
  const depois = botao('depois', 'Agora não');
  switch (d.assunto as AssuntoDaConciliacao) {
    case 'retido':
      return [botao('reconheco', 'Reconheço'), botao('naoreconheco', 'Não reconheço'), ver];
    case 'golpe':
      return [botao('texto', 'Texto para contestar'), ver, depois];
    case 'nao_caiu':
    case 'taxa':
      return [botao('texto', botaoDoTexto(d.canal)), ver, depois];
    case 'mes':
    case 'fechar':
      return [...(d.pedem ? [] : [botao('fechar', `Fechar ${mesEscrito(d.mes)}`)]), ver, depois];
    default:
      // O extrato volta sozinho no próximo dia de lembrar; quem perguntou, some no dia seguinte.
      return [ver];
  }
}

/** "Agora não" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const soDaConversaNaConciliacao = (id: string): boolean => id.startsWith(`${PREFIXO_DA_CONCILIACAO}depois:`);

/** "Se ninguém responder: …", no cartão de Mister › Para você: o que acontece de verdade se ninguém fizer nada. */
export function semRespostaNaConciliacao(a: { tipo: string; dados?: any }): string | null {
  if (!ehAvisoDaConciliacao(a.tipo)) return null;
  switch (a.dados?.assunto as AssuntoDaConciliacao) {
    case 'retido':
      return 'o dinheiro continua retido, e o mês não fecha';
    case 'golpe':
      return 'passado o prazo, não dá mais para contestar';
    case 'nao_caiu':
      return 'continua como "Não caiu", e eu olho de novo a cada extrato importado';
    case 'taxa':
      return 'nada muda na cobrança, e a diferença continua na lista';
    case 'extrato':
      return 'nada novo é conferido até o extrato chegar';
    case 'perguntou':
      return 'quem perguntou só sabe que isso fica com você';
    default:
      return 'o mês continua aberto';
  }
}
/** O dia até quando responder faz diferença: só o Pix devolvido tem um. */
export const prazoDaConciliacao = (a: { tipo: string; dados?: any }): unknown => (ehAvisoDaConciliacao(a.tipo) ? a.dados?.prazo : null);

/** Onde a tela abre o assunto do aviso. */
export function rotaDaConciliacao(d: { assunto?: string; mes?: string; recebivel?: string } | null | undefined): string {
  if (d?.assunto === 'extrato') return '/financeiro/banco?aba=extrato';
  return `/financeiro/banco?aba=conciliacao${d?.mes ? `&mes=${d.mes}` : ''}${d?.recebivel ? `&recebivel=${encodeURIComponent(d.recebivel)}` : ''}`;
}

/** "Agora não": quando o Mister volta a falar deste aviso, no fuso da operação. */
export function quandoVoltarNaConciliacao(d: { assunto?: string; prazo?: string } | null | undefined, hoje: string): { dia: string; hhmm: string } {
  const em = (dias: number) => ({ dia: somarDias(hoje, dias), hhmm: '08:30' });
  if (d?.assunto === 'fechar') return em(5);
  if (d?.assunto !== 'golpe' || !d.prazo) return em(3);
  const lembrete = somarDias(d.prazo, -DIAS_DO_FIM);
  if (hoje >= lembrete) return em(3);
  // Meia hora depois do lembrete do prazo: sai um só.
  return em(7).dia < lembrete ? em(7) : { dia: lembrete, hhmm: '09:30' };
}

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function conciliacaoPelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela || !ehAvisoDaConciliacao(a.tipo) || !m.botoes.length) return m;
  return { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] };
}
