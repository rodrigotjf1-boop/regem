import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { diasEntre, ehDia, segundaDaSemana } from '../../common/regras-escala';
import { acabou, guiaDoContador } from '../agenda-obrigacoes/agenda.regras';
import type { EmpresaParaAvisar, ObrigacaoParaAvisar } from '../agenda-obrigacoes/agenda-para-avisar.service';
import { fraseDoVencimento, nomeNaMensagem, ONDE_FICA_A_AGENDA, ONDE_FICAM_OS_AJUSTES, oVerbo } from '../agenda-obrigacoes/agenda.textos';
import { diaEscrito, mesDoDia, mesEscrito, mesSeguinte } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { OBRIGACOES, temAvisoObrigatorio, type Tipo } from '../agenda-obrigacoes/obrigacoes';
import { comMaiuscula, deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { anteciparAoBanco, diaDeBancoAntes, passarAoBanco } from '../perfil-cliente/calendario-regra';
import type { Situacao } from './mister-avisos.regras';
import { diaMes, reaisDe } from './mister-avisos-contas';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import { diaDoAvisoDaLoja } from './mister-avisos-vencimentos';

// OS AVISOS DA AGENDA DE IMPOSTOS E OBRIGAÇÕES (fase O3; protótipo `mockups/regem-agenda-obrigacoes.html`, "No celular" e Ajustes › Quando
// o Regem avisa; AO-3, AO-9 a AO-11 e AO-15). As regras puras: quem lê a agenda é o `AgendaParaAvisarService`, e quem entrega é a volta dos
// avisos. A data, o valor e o nome saem do código.
//
//  • Todos vão SÓ ao presidente (AO-15). O título vai no modelo da Meta: nunca leva valor.
//  • Um só é OBRIGATÓRIO (`mister-travas.ts`): o do último dia seguro, para o que se paga e tem multa. Sai uma vez por obrigação, também com
//    os avisos em pausa. Enquanto falta a guia, sai um dia com banco antes: ela precisa chegar a tempo.
//  • Uma obrigação tem UM aviso por vez: o obrigatório cala o da guia que não chegou, e este cala o do vencimento. A guia lançada é uma conta
//    a pagar, e quem avisa dela é Contas a pagar. Quem acabou de perguntar ao contador, ou de mandar a guia, só volta a ouvir no próximo dia
//    de aviso.
//  • Nenhum botão paga. Lançar pede o PIN de aprovação, e a pergunta ao contador só sai com o toque do presidente.

export const TIPOS_DA_AGENDA = [
  'obrigacao_dia_seguro', 'obrigacao_sem_guia', 'obrigacao_vence', 'obrigacao_declaracao', 'obrigacao_janela', 'obrigacao_caixa', 'obrigacao_decimo', 'obrigacao_pedido',
] as const;
export type TipoDaAgenda = (typeof TIPOS_DA_AGENDA)[number];
export const ehAvisoDaAgenda = (t: unknown): t is TipoDaAgenda => (TIPOS_DA_AGENDA as readonly unknown[]).includes(t);
/** Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque e no "Para você". */
export const agendaPodeIrA = (a: { tipo: string }, nivel: string | null | undefined): boolean => !ehAvisoDaAgenda(a.tipo) || nivel === 'presidente';

export type Botao = { id: string; titulo: string };
/** Os botões da agenda começam assim: `agd:<ação>[:<a obrigação, a guia ou o dia>[:<a versão>]][@<a marca da empresa>]`. */
export const PREFIXO_DA_AGENDA = 'agd:';
const botao = (acao: string, titulo: string, ...partes: string[]): Botao => ({ id: `${PREFIXO_DA_AGENDA}${[acao, ...partes].join(':')}`, titulo });
export const BOTOES_DA_AGENDA = {
  /** O Mister manda a pergunta pelo WhatsApp da loja. */
  pergunta: (obrigacaoId: string) => botao('pergunta', 'Pergunta ao contador', obrigacaoId),
  /** O mesmo, com o contato que ninguém confirmou à vista: `contato` diz qual número a pessoa viu. */
  podeMandar: (obrigacaoId: string, contato: string) => botao('manda', 'Pode mandar', obrigacaoId, contato),
  /** O texto pronto, para a pessoa mandar do WhatsApp dela. */
  mensagem: (obrigacaoId: string) => botao('pergunta', 'Mensagem pronta', obrigacaoId),
  mandarAoContador: (obrigacaoId: string) => botao('pergunta', 'Mandar ao contador', obrigacaoId),
  verAsPerguntas: (obrigacaoId: string) => botao('perguntas', 'Ver as perguntas', obrigacaoId),
  euCuido: (obrigacaoId: string) => botao('cuido', 'Eu cuido', obrigacaoId),
  comigo: (obrigacaoId: string) => botao('cuido', 'A guia está comigo', obrigacaoId, 'comigo'),
  lancar: (guiaId: string, versao: string) => botao('lancar', 'Lançar', guiaId, versao),
  agoraNao: (guiaId: string) => botao('agoranao', 'Agora não', guiaId),
  ver: (obrigacaoId: string) => botao('ver', 'Ver na agenda', obrigacaoId),
  verOCaixa: () => botao('caixa', 'Ver a conta'),
  lembraEm: (dia: string) => botao('lembra', `Me lembra em ${diaMes(dia)}`, dia),
  verODecimo: () => botao('decimo', 'Ver a conta'),
  lembraODecimo: () => botao('decimotodomes', 'Me lembra todo dia 5'),
  deixa: () => botao('deixa', 'Agora não'),
} as const;
/** O id da obrigação existe em qualquer empresa, e um telefone pode ter duas: o botão diz de qual delas ele é, pelo começo do id da empresa. */
export const marcaDaEmpresa = (tenantId: string): string => tenantId.toLowerCase().replace(/-/g, '').slice(0, 8);
export const daEmpresa = (tenantId: string, botoes: readonly Botao[]): Botao[] => botoes.map((b) => ({ ...b, id: `${b.id}@${marcaDaEmpresa(tenantId)}` }));

// ─── O que os fatos dizem ─────────────────────────────────────────────────────────────

/** O que mais avisa, na empresa e no Regem inteiro. */
export type QuemMaisAvisa = {
  /** Contas a pagar avisa da conta lançada. */
  contas: boolean;
  /** O Fiscal do restaurante leva as perguntas da janela do IBS e da CBS, com a conta da loja. */
  fiscal: boolean;
  /** As obrigações com o aviso obrigatório aberto: `tenantId|chave`. Ele não fecha até ela estar paga. */
  obrigatorios: ReadonlySet<string>;
};

/** O que venceu fica nos avisos até 30 dias depois. */
const DEPOIS_DE_VENCER = 30;
/** Entre um dia de perguntar e outro, só dia com banco conta. */
const maisUteis = (dia: string, n: number): string => {
  let d = dia;
  for (let i = 0; i < n; i++) d = passarAoBanco(somarDias(d, 1));
  return d;
};

/** A guia certa ainda não chegou. A de outra empresa ou de outro mês não conta. */
const faltaAGuia = (o: ObrigacaoParaAvisar): boolean =>
  !!OBRIGACOES[o.tipo].guia && !o.naConta && o.parada !== 'nas_contas' && !o.guias.some((g) => g.agora === 'chegou' && g.resultado.situacao !== 'nunca');
const seguro = (o: ObrigacaoParaAvisar): string => o.ultimoDiaSeguro ?? o.vence;
/** Ligar a agenda não cobra o último dia seguro que já tinha passado. */
const temObrigatorio = (e: EmpresaParaAvisar, o: ObrigacaoParaAvisar): boolean => temAvisoObrigatorio(o.tipo) && seguro(o) >= e.comecouEm;
const abreOObrigatorio = (o: ObrigacaoParaAvisar): string => (faltaAGuia(o) ? diaDeBancoAntes(seguro(o)) : seguro(o));
export const chaveDoDiaSeguro = (o: Pick<ObrigacaoParaAvisar, 'id' | 'vence'>): string => `${o.id}|${o.vence}`;
/** O obrigatório já saiu, e só ele fala desta obrigação. A guia que chega depois não o cala: falta pagar. */
const oObrigatorioFala = (e: EmpresaParaAvisar, o: ObrigacaoParaAvisar, dia: string, mais: Pick<QuemMaisAvisa, 'obrigatorios'>): boolean =>
  temObrigatorio(e, o) && (dia >= abreOObrigatorio(o) || mais.obrigatorios.has(`${e.tenantId}|${chaveDoDiaSeguro(o)}`));

const base = (e: EmpresaParaAvisar, o: ObrigacaoParaAvisar): Pick<Situacao, 'tenantId' | 'unidadeId'> => ({ tenantId: e.tenantId, unidadeId: o.lojaId });
type Acao = 'pergunta' | 'mensagem' | 'mandar' | 'perguntas' | 'cuido' | 'comigo' | 'lancar' | 'ver';
const dados = (o: ObrigacaoParaAvisar, marco: string, acoes: Acao[], prazo: string): Record<string, unknown> => {
  const guia = o.guias.find((g) => g.agora === 'chegou' && g.resultado.situacao === 'confere');
  return { marco, obrigacaoId: o.id, vence: o.vence, prazo, acoes, soPresidente: true, ...(guia ? { guia: { id: guia.id, versao: guia.versao } } : {}) };
};

/** O que dá para fazer com o contador, e o fim da frase. */
function comOContador(e: EmpresaParaAvisar, pergunta: string, deNovo: boolean): { frase: string; acao: Acao | null } {
  const { contato, pelaLoja } = e.contador;
  if (contato === 'mudou') return { frase: `O contato do contador mudou fora da agenda. Confirme quem é, com o PIN, em ${ONDE_FICAM_OS_AJUSTES}, antes de qualquer pergunta.`, acao: null };
  if (contato === 'falta') return { frase: `Falta o WhatsApp do contador em ${ONDE_FICAM_OS_AJUSTES}. Quer a mensagem pronta para você mandar?`, acao: 'mensagem' };
  return pelaLoja ? { frase: deNovo ? 'Pergunto de novo?' : pergunta, acao: 'pergunta' } : { frase: 'Quer a mensagem pronta para mandar a ele?', acao: 'mensagem' };
}
const daPergunta = (acao: Acao | null): Acao[] => (acao ? [acao] : []);

// ─── O último dia seguro (AO-9) ───────────────────────────────────────────────────────────

/** "De 25/12 a 27/12 não há banco." O que há entre o último dia seguro e o vencimento. */
function semBancoEntre(o: ObrigacaoParaAvisar): string {
  const [de, ate] = [somarDias(seguro(o), 1), somarDias(o.vence, -1)];
  return de > ate ? '' : de === ate ? ` No dia ${diaMes(de)} não há banco.` : ` De ${diaMes(de)} a ${diaMes(ate)} não há banco.`;
}

function oQueFaltaFazer(o: ObrigacaoParaAvisar, dia: string): { titulo: string; frase: string; acoes: Acao[] } {
  if (o.naConta) return { titulo: 'falta pagar', frase: 'A guia está em Financeiro › Contas a pagar. Lançar não paga: quem paga é você, no banco.', acoes: ['ver'] };
  if (o.parada === 'nas_contas')
    return { titulo: 'a guia está segurada', frase: 'A guia ficou segurada em Financeiro › Contas a pagar. Veja lá quem recebe antes de pagar.', acoes: ['ver'] };
  if (faltaAGuia(o))
    return {
      titulo: 'a guia não chegou',
      frase: seguro(o) >= dia ? `A guia precisa chegar até ${diaEscrito(seguro(o))} para o pagamento sair a tempo.` : 'Peça a guia hoje, e pague assim que ela chegar.', acoes: [],
    };
  if (o.parada === 'segurada') return { titulo: 'a guia está segurada', frase: 'A guia que chegou não bate com a agenda. Veja o que é antes de pagar.', acoes: ['ver'] };
  if (o.parada === 'para_lancar') return { titulo: 'a guia chegou e falta pagar', frase: 'A guia chegou e bate com a agenda. Lance com o PIN, e pague no banco.', acoes: ['lancar', 'ver'] };
  return { titulo: 'falta pagar', frase: `Quem paga é você, no banco. Depois de pagar, dê baixa com o PIN em ${ONDE_FICA_A_AGENDA}.`, acoes: ['ver'] };
}

export function situacaoDoDiaSeguro(e: EmpresaParaAvisar, o: ObrigacaoParaAvisar, agora: Date, mais: Pick<QuemMaisAvisa, 'obrigatorios'>): Situacao | null {
  if (acabou(o.situacao)) return null;
  const dia = diaDoAvisoDaLoja(agora, o.fuso);
  if (!oObrigatorioFala(e, o, dia, mais) || somarDias(o.vence, DEPOIS_DE_VENCER) < dia) return null;
  const falta = oQueFaltaFazer(o, dia);
  const contador = comOContador(e, 'Pergunto ao contador?', o.perguntouEm !== null);
  const vence = `${comMaiuscula(oVerbo(o.tipo, o.vence < dia))} ${diaEscrito(o.vence)}`;
  const quando = o.vence < dia
    ? `${vence}, e não consta o pagamento.`
    : `${vence}. Último dia seguro: ${diaEscrito(seguro(o))}${seguro(o) === dia ? ', hoje' : seguro(o) < dia ? ', que já passou' : ''}.${seguro(o) >= dia ? semBancoEntre(o) : ''}`;
  return {
    ...base(e, o), tipo: 'obrigacao_dia_seguro', chave: chaveDoDiaSeguro(o),
    titulo: `${nomeNaMensagem(o)} · ${falta.titulo}`,
    detalhe: [quando, `${falta.frase}${faltaAGuia(o) ? ` ${contador.frase}` : ''}`].join('\n\n'),
    // Um marco só: sai uma vez por obrigação.
    dados: dados(o, 'dia_seguro', faltaAGuia(o) ? [...daPergunta(contador.acao), 'comigo'] : falta.acoes, seguro(o)),
  };
}

// ─── A guia que não chegou (AO-3) ───────────────────────────────────────────────────────────

/** O primeiro dia útil desde que ela deveria ter chegado, e de novo a cada tantos, até o último dia seguro. Quem acabou de perguntar espera. */
export function diasDePerguntar(o: Pick<ObrigacaoParaAvisar, 'guiaAte' | 'ultimoDiaSeguro' | 'perguntouEm'>, cada: number): string[] {
  if (!o.guiaAte || !o.ultimoDiaSeguro) return [];
  const chega = passarAoBanco(o.guiaAte);
  const espera = o.perguntouEm ? maisUteis(o.perguntouEm, cada) : chega;
  const dias: string[] = [];
  for (let d = espera > chega ? espera : chega; d <= o.ultimoDiaSeguro; d = maisUteis(d, cada)) dias.push(d);
  return dias;
}

export function situacaoDaGuiaQueNaoChegou(e: EmpresaParaAvisar, o: ObrigacaoParaAvisar, agora: Date, mais: Pick<QuemMaisAvisa, 'obrigatorios'>): Situacao | null {
  if (o.situacao !== 'semguia' || !o.guiaAte || o.doPapel) return null;
  const dia = diaDoAvisoDaLoja(agora, o.fuso);
  if (dia < o.guiaAte || oObrigatorioFala(e, o, dia, mais)) return null;

  if (!guiaDoContador(o.tipo)) {
    if (dia >= seguro(o)) return null;
    return {
      ...base(e, o), tipo: 'obrigacao_sem_guia', chave: o.id,
      titulo: `${nomeNaMensagem(o)}: emita a guia`,
      detalhe: `${fraseDoVencimento(o, dia)} A guia não vem pelo correio: você emite no site da prefeitura, com o login da empresa.\n\nCom a guia na mão, mande aqui a foto ou o PDF, e eu confiro.`,
      dados: dados(o, 'emitir', ['cuido'], seguro(o)),
    };
  }

  const marco = diasDePerguntar(o, Number(e.avisos.semGuia)).filter((d) => d <= dia).pop();
  if (!marco) return null;
  const contador = comOContador(e, 'Pergunto ao contador?', o.perguntouEm !== null);
  const chegou = o.perguntouEm
    ? `A última pergunta ao contador foi em ${diaMes(o.perguntouEm)}, e a guia ainda não chegou.`
    : `Ela costuma chegar até ${diaMes(o.guiaAte)}, e ainda não chegou.`;
  return {
    ...base(e, o), tipo: 'obrigacao_sem_guia', chave: o.id,
    titulo: `${nomeNaMensagem(o)}: a guia não chegou`,
    detalhe: `${fraseDoVencimento(o, dia)} ${chegou}\n\n${contador.frase}`,
    dados: dados(o, marco, [...daPergunta(contador.acao), 'cuido'], seguro(o)),
  };
}

// ─── O que vence (Ajustes › Quando o Regem avisa) ───────────────────────────────────────────────────

const DO_CONTADOR_DIA_20: ReadonlySet<Tipo> = new Set<Tipo>(['fgts', 'inss_ir', 'inss_13']);
/** Os dias em que este aviso sai, pelo que a empresa escolheu. O que não tem ajuste avisa no último dia seguro e quando passa. */
export function diasDoVencimento(e: Pick<EmpresaParaAvisar, 'avisos'>, o: Pick<ObrigacaoParaAvisar, 'tipo' | 'vence' | 'ultimoDiaSeguro'>): string[] {
  if (o.tipo === 'das') return [...String(e.avisos.das).split('-').map((d) => `${mesDoDia(o.vence)}-${d}`), o.vence].sort();
  if (DO_CONTADOR_DIA_20.has(o.tipo)) return [somarDias(o.vence, -Number(e.avisos.fgtsInss)), o.vence];
  if (OBRIGACOES[o.tipo].area === 'folha') return [somarDias(o.vence, -Number(e.avisos.salario))];
  return [o.ultimoDiaSeguro ?? o.vence, somarDias(o.vence, 1)];
}

/** O último dia em que alguém perguntou ao contador ou mandou a guia: a resposta do aviso daquele dia a pessoa já teve. */
const mexeuEm = (o: Pick<ObrigacaoParaAvisar, 'perguntouEm' | 'guias' | 'fuso'>): string =>
  [o.perguntouEm ?? '', ...o.guias.map((g) => (g.mandada ? dataNoFusoDaLoja(new Date(g.mandada.em), o.fuso) : ''))].reduce((a, b) => (a > b ? a : b));

/** "faltam 5 dias (quinta, 07/01)", "é hoje (quinta, 07/01)" */
function faltam(vence: string, dia: string): string {
  const n = diasEntre(dia, vence);
  const quando = diaEscrito(vence);
  return n > 1 ? `faltam ${n} dias (${quando})` : n === 1 ? `é amanhã (${quando})` : n === 0 ? `é hoje (${quando})` : `passou do dia (${diaMes(vence)})`;
}

/** "Com o total da folha que o contador mandou e se o caixa cobre." */
function aFolhaEOCaixa(e: EmpresaParaAvisar, o: ObrigacaoParaAvisar): string {
  const total = o.valorCentavos !== null && !o.estimado ? `O total da folha é ${reaisDe(o.valorCentavos)}.` : `Falta o total da folha: quando o contador mandar, informe em ${ONDE_FICA_A_AGENDA}.`;
  if (!e.caixa) return total;
  const { falta } = e.caixa;
  if (falta && falta.dia <= o.vence) return `${total} Pelo extrato, o caixa não cobre: faltam ${reaisDe(falta.centavos)} em ${diaMes(falta.dia)}.`;
  // Só o que tem valor entrou na conta: sem ele, não se diz que cobre.
  return e.caixa.semValor.length ? total : `${total} Pelo extrato, o caixa cobre.`;
}

function comoEstaAGuia(e: EmpresaParaAvisar, o: ObrigacaoParaAvisar, dia: string): { frase: string; acoes: Acao[] } {
  if (OBRIGACOES[o.tipo].area === 'folha') return { frase: aFolhaEOCaixa(e, o), acoes: ['ver'] };
  if (o.naConta) return { frase: 'A guia está em Financeiro › Contas a pagar. Lançar não paga: quem paga é você, no banco.', acoes: ['ver'] };
  if (faltaAGuia(o)) {
    if (!guiaDoContador(o.tipo)) return { frase: 'A guia se emite no site da prefeitura. Com ela na mão, mande aqui a foto ou o PDF.', acoes: ['ver'] };
    if (o.guiaAte && dia >= o.guiaAte) return { frase: 'A guia ainda não chegou. Peça ao contador hoje, e mande aqui a foto ou o PDF quando ela chegar.', acoes: ['ver'] };
    return { frase: `${o.guiaAte ? `A guia costuma chegar até ${diaMes(o.guiaAte)}. ` : ''}Quando ela chegar, mande aqui a foto ou o PDF, e eu confiro.`, acoes: ['ver'] };
  }
  const valor = o.valorDe === 'guia' && o.valorCentavos !== null ? `, ${reaisDe(o.valorCentavos)}` : '';
  if (o.parada === 'para_lancar') return { frase: `A guia chegou${valor}, e bate com a agenda. Lanço nas contas a pagar?`, acoes: ['lancar', 'ver'] };
  if (o.parada === 'nas_contas') return { frase: 'A guia ficou segurada em Financeiro › Contas a pagar. Veja lá quem recebe antes de pagar.', acoes: ['ver'] };
  const contador = comOContador(e, 'Pergunto ao contador?', o.perguntouEm !== null);
  return { frase: `A guia que chegou${valor} não bate com a agenda, e ficou segurada. ${contador.frase}`, acoes: [...daPergunta(contador.acao), 'ver'] };
}

export function situacaoDaQueVence(e: EmpresaParaAvisar, o: ObrigacaoParaAvisar, agora: Date, mais: Pick<QuemMaisAvisa, 'contas' | 'obrigatorios'>): Situacao | null {
  if (OBRIGACOES[o.tipo].especie !== 'pagar' || acabou(o.situacao) || o.doPapel || (o.naConta && mais.contas)) return null;
  const dia = diaDoAvisoDaLoja(agora, o.fuso);
  const marco = diasDoVencimento(e, o).filter((d) => d <= dia).pop();
  if (!marco || marco <= mexeuEm(o) || somarDias(o.vence, DEPOIS_DE_VENCER) < dia) return null;
  // Desde que o obrigatório sai, só ele fala; no dia em que vence, este lembra uma vez.
  if (oObrigatorioFala(e, o, dia, mais) && !(marco === dia && dia === o.vence)) return null;
  const guia = comoEstaAGuia(e, o, dia);
  return {
    ...base(e, o), tipo: 'obrigacao_vence', chave: o.id,
    titulo: `${nomeNaMensagem(o)}: ${faltam(o.vence, dia)}`,
    detalhe: `${fraseDoVencimento(o, dia)}\n\n${guia.frase}`,
    dados: dados(o, marco, guia.acoes, seguro(o) >= dia ? seguro(o) : o.vence),
  };
}

// ─── A declaração sem o recibo ──────────────────────────────────────────────────────────────

/** O contador entrega; quem guarda a prova é a loja. Uma vez, no dia seguinte ao prazo. */
export function situacaoDaDeclaracao(e: EmpresaParaAvisar, o: ObrigacaoParaAvisar, agora: Date): Situacao | null {
  if (OBRIGACOES[o.tipo].especie !== 'declarar' || acabou(o.situacao)) return null;
  const dia = diaDoAvisoDaLoja(agora, o.fuso);
  if (dia <= o.vence || somarDias(o.vence, DEPOIS_DE_VENCER) < dia) return null;
  const contador = comOContador(e, 'Pergunto a ele?', o.perguntouEm !== null);
  return {
    ...base(e, o), tipo: 'obrigacao_declaracao', chave: o.id,
    titulo: `${nomeNaMensagem(o)}: falta o recibo`,
    detalhe: `${fraseDoVencimento(o, dia)} Quem entrega é o contador. Se ele já entregou, junte o recibo em ${ONDE_FICA_A_AGENDA}.\n\n${contador.frase}`,
    dados: dados(o, 'sem_recibo', [...daPergunta(contador.acao), 'cuido'], somarDias(o.vence, DEPOIS_DE_VENCER)),
  };
}

// ─── A janela de escolha (AO-8) ─────────────────────────────────────────────────────────────

const ANTES_DE_FECHAR = 10;
export function situacaoDaJanela(e: EmpresaParaAvisar, o: ObrigacaoParaAvisar, agora: Date, mais: Pick<QuemMaisAvisa, 'fiscal'>): Situacao | null {
  if (OBRIGACOES[o.tipo].especie !== 'escolher' || !o.abre || (o.tipo === 'janela_ibs_cbs' && mais.fiscal)) return null;
  const dia = diaDoAvisoDaLoja(agora, o.fuso);
  if (dia > o.vence) return null;
  const primeiro = e.avisos.janelas === 'abre' ? o.abre : `${mesSeguinte(mesDoDia(o.abre), -1)}-15`;
  const marco = [primeiro, somarDias(o.vence, -ANTES_DE_FECHAR)].filter((d) => d <= dia).pop();
  if (!marco) return null;
  const { contato, pelaLoja } = e.contador;
  return {
    ...base(e, o), tipo: 'obrigacao_janela', chave: o.id,
    titulo: `${nomeNaMensagem(o)}: a janela ${dia < o.abre ? `abre em ${diaMes(o.abre)}` : `fecha em ${diaMes(o.vence)}`}`,
    detalhe: `De ${diaMes(o.abre)} a ${diaMes(o.vence)}. ${o.oQueE}\n\nQuem escolhe é você com o contador. As perguntas para ele estão prontas.`,
    dados: dados(o, marco, ['perguntas', ...(contato === 'mudou' ? [] : [contato !== 'falta' && pelaLoja ? ('mandar' as const) : ('mensagem' as const)])], o.vence),
  };
}

// ─── O caixa e o 13º (AO-10 e AO-11) ──────────────────────────────────────────────────────────

const SAEM_NA_MENSAGEM = 3;
const LEMBRAR_ANTES = 3;
/** Três dias antes do dia em que falta, num dia com banco: dá tempo de separar. */
export function diaDeLembrar(falta: string, hoje: string): string | null {
  const d = anteciparAoBanco(somarDias(falta, -LEMBRAR_ANTES));
  return d > hoje ? d : null;
}

export function situacaoDoCaixa(e: EmpresaParaAvisar, agora: Date): Situacao | null {
  const falta = e.caixa?.falta;
  const dia = diaDoAvisoDaLoja(agora, e.fuso);
  if (!e.caixa || !falta || falta.dia < dia) return null;
  const saem = e.caixa.dias.find((d) => d.dia === falta.dia)?.saem ?? [];
  const sobram = saem.length - SAEM_NA_MENSAGEM;
  const nesseDia = saem.length ? `Nesse dia saem: ${saem.slice(0, SAEM_NA_MENSAGEM).map((s) => `${deFora(s.nome, 60)}, ${reaisDe(s.centavos)}`).join('; ')}${sobram > 0 ? `; e mais ${sobram}` : ''}. ` : '';
  const lembrar = diaDeLembrar(falta.dia, dia);
  return {
    tenantId: e.tenantId, unidadeId: null, tipo: 'obrigacao_caixa', chave: 'caixa',
    titulo: `O caixa não cobre ${falta.folha ? 'os salários' : 'as contas'} de ${diaMes(falta.dia)}`,
    detalhe: `${e.caixa.faixa.titulo}. ${nesseDia}${e.caixa.faixa.texto}\n\nQuer ver a conta dia a dia?`,
    // Uma vez por semana.
    dados: { marco: segundaDaSemana(dia), prazo: falta.dia, soPresidente: true, ...(lembrar ? { lembrar } : {}) },
  };
}

const DIA_DO_DECIMO = 5;
const ATE_O_DIA = 11;
export function situacaoDoDecimo(e: EmpresaParaAvisar, agora: Date): Situacao | null {
  const dia = diaDoAvisoDaLoja(agora, e.fuso);
  const [mes, n] = [mesDoDia(dia), Number(dia.slice(8))];
  if (!e.decimo || n < DIA_DO_DECIMO || n > ATE_O_DIA) return null;
  const { ano, conta } = e.decimo;
  if (mes < conta.de || mes > conta.ate) return null;
  // A conta inteira quando ela nasce e quando é refeita; nos outros meses, só o que separar.
  const inteira = mes === conta.de || mes.endsWith('-01') || mes.endsWith('-09');
  const setembro = conta.refeita ? ' A conta já está com a folha de agosto.' : mes < `${ano}-09` ? ' Em setembro, refaço a conta com a folha de agosto.' : '';
  return {
    tenantId: e.tenantId, unidadeId: null, tipo: 'obrigacao_decimo', chave: `decimo:${mes}`,
    titulo: `13º de ${ano}: quanto separar em ${mesEscrito(mes)}`,
    detalhe: inteira
      ? `O 13º de ${ano} deve dar perto de ${reaisDe(conta.totalCentavos)}, com o FGTS. ${conta.frase}${setembro}\n\nEu lembro todo dia ${DIA_DO_DECIMO}.`
      : `Separe ${reaisDe(conta.porMesCentavos)} este mês. ${conta.frase}`,
    dados: { marco: mes, prazo: `${mes}-${ATE_O_DIA}`, soPresidente: true },
  };
}

// ─── O pedido do gerente ───────────────────────────────────────────────────────────────

/** "Avisar o presidente", na gaveta: a linha fechada que guarda o pedido (`agenda-obrigacoes/pedido-ao-presidente.service.ts`), e o aviso que sai dela. */
export type PedidoDoGerente = { tenantId: string; id: string; unidadeId: string | null; obrigacaoId: string; nome: string; quem: string | null; faixa: string };
export const situacaoDoPedidoDaAgenda = (p: PedidoDoGerente): Situacao => ({
  tenantId: p.tenantId, unidadeId: p.unidadeId, tipo: 'obrigacao_pedido', chave: `pedido:${p.id}`,
  titulo: `${p.nome}: ${p.quem ? deFora(p.quem, 40) : 'o gerente'} pediu para você olhar`,
  detalhe: p.faixa,
  dados: { marco: 'pediu', obrigacaoId: p.obrigacaoId, acoes: ['ver'], soPresidente: true },
});

// ─── Tudo de uma empresa ────────────────────────────────────────────────────────────────

/** Os avisos desta empresa neste instante: por obrigação, no máximo um. No dia em que vence, o obrigatório e o lembrete do dia. */
export function situacoesDaEmpresa(e: EmpresaParaAvisar, agora: Date, mais: QuemMaisAvisa & { /** O caixa dos próximos dias já fala da falta de dinheiro desta empresa. */ caixa?: boolean }): Situacao[] {
  const daObrigacao = (o: ObrigacaoParaAvisar): (Situacao | null)[] => {
    const semGuia = situacaoDaGuiaQueNaoChegou(e, o, agora, mais);
    return [situacaoDoDiaSeguro(e, o, agora, mais), semGuia ?? situacaoDaQueVence(e, o, agora, mais), situacaoDaDeclaracao(e, o, agora), situacaoDaJanela(e, o, agora, mais)];
  };
  return [...e.obrigacoes.flatMap(daObrigacao), mais.caixa ? null : situacaoDoCaixa(e, agora), situacaoDoDecimo(e, agora)].filter((s): s is Situacao => s !== null);
}

// ─── No WhatsApp e no "Para você" ─────────────────────────────────────────────────────────────

const texto = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
/** Os botões de um aviso aberto. Quem toca é conferido de novo na hora. */
export const botoesDoAvisoDaAgenda = (a: { tipo: string; tenantId: string; dados?: any }, nivel: string | null | undefined): Botao[] =>
  ehAvisoDaAgenda(a.tipo) && nivel === 'presidente' ? daEmpresa(a.tenantId, botoesDe(a)) : [];
function botoesDe(a: { tipo: string; dados?: any }): Botao[] {
  const d = a.dados ?? {};
  if (a.tipo === 'obrigacao_caixa') return [BOTOES_DA_AGENDA.verOCaixa(), ...(ehDia(d.lembrar) ? [BOTOES_DA_AGENDA.lembraEm(d.lembrar)] : [])];
  if (a.tipo === 'obrigacao_decimo') return [BOTOES_DA_AGENDA.verODecimo()];
  const id = texto(d.obrigacaoId);
  if (!id) return [];
  const DE: Record<Acao, () => Botao | null> = {
    pergunta: () => BOTOES_DA_AGENDA.pergunta(id), mensagem: () => BOTOES_DA_AGENDA.mensagem(id), mandar: () => BOTOES_DA_AGENDA.mandarAoContador(id),
    perguntas: () => BOTOES_DA_AGENDA.verAsPerguntas(id), cuido: () => BOTOES_DA_AGENDA.euCuido(id), comigo: () => BOTOES_DA_AGENDA.comigo(id), ver: () => BOTOES_DA_AGENDA.ver(id),
    lancar: () => (texto(d.guia?.id) && texto(d.guia?.versao) ? BOTOES_DA_AGENDA.lancar(d.guia.id, d.guia.versao) : null),
  };
  return ((d.acoes ?? []) as Acao[]).flatMap((x) => DE[x]?.() ?? []);
}

/** Uma obrigação, um cartão: o obrigatório aberto fica no lugar dos outros avisos dela. */
export const jaNoObrigatorio = (a: { tipo: string; dados?: any }, abertos: readonly { tipo: string; aberto: boolean; dados?: any }[]): boolean =>
  ehAvisoDaAgenda(a.tipo) && a.tipo !== 'obrigacao_dia_seguro' && !!a.dados?.obrigacaoId
  && abertos.some((x) => x.aberto && x.tipo === 'obrigacao_dia_seguro' && x.dados?.obrigacaoId === a.dados.obrigacaoId);

/** Até quando faz diferença responder. */
export const prazoDoAvisoDaAgenda = (a: { tipo: string; dados?: any }): string | null => (ehAvisoDaAgenda(a.tipo) && ehDia(a.dados?.prazo) ? a.dados.prazo : null);

/** O que acontece se ninguém responder, no "Para você". `null` = o aviso não é da agenda. */
export function seNinguemResponderDaAgenda(a: { tipo: string; dados?: any }, hoje: string): string | null {
  const vence = ehDia(a.dados?.vence) ? (a.dados.vence as string) : null;
  switch (a.tipo) {
    case 'obrigacao_dia_seguro': return vence && vence >= hoje ? `vence ${diaEscrito(vence)}, e o pagamento pode não sair a tempo` : 'continua em aberto, com a multa e os juros de cada dia';
    case 'obrigacao_sem_guia': return 'ninguém pergunta ao contador, e eu volto a lembrar antes do último dia seguro';
    case 'obrigacao_vence': return vence ? `continua em aberto na agenda, com o vencimento em ${diaMes(vence)}` : 'continua em aberto na agenda';
    case 'obrigacao_declaracao': return 'a agenda continua sem a prova de que foi entregue';
    case 'obrigacao_janela': return 'fica como está até a próxima janela';
    case 'obrigacao_caixa': return ehDia(a.dados?.prazo) ? `o dinheiro pode faltar em ${diaMes(a.dados.prazo)}` : 'o dinheiro pode faltar';
    case 'obrigacao_decimo': return 'no mês que vem eu lembro de novo';
    case 'obrigacao_pedido': return 'nada muda na agenda';
    default: return null;
  }
}

/** Ver não pede resposta; perguntar, cuidar e lançar pedem. */
const SO_MOSTRAM: ReadonlySet<string> = new Set(['ver', 'perguntas', 'caixa', 'decimo']);
const soMostra = (b: { id: string }): boolean => SO_MOSTRAM.has(b.id.slice(PREFIXO_DA_AGENDA.length).split(/[:@]/)[0]);
/** Pela conexão por QR Code não há botão: o aviso sai com o lugar de responder (a régua das notas de compra). */
export function agendaPelaConexao<B extends { id: string }>(a: { tipo: string }, r: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela || !ehAvisoDaAgenda(a.tipo)) return r;
  return { texto: r.botoes.some((b) => !soMostra(b)) ? `${r.texto}\n\n${RESPONDA_NA_TELA}` : r.texto, botoes: [] };
}
