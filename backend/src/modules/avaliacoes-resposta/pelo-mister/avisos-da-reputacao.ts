import { somarDias } from '../../../common/data';
import { diaCurto, diaDe, horaDe } from '../avaliacoes.comum';
import { falta, NOME_DO_LUGAR } from '../avaliacoes.regras';
import type { Lida } from '../avaliacoes.leitura';
import { NOME_DO_MOTIVO, porQue } from '../motivo-da-nota';
import type { MotivoNaTela } from '../motivos/motivos.leitura';
import { daLoja, type Decidido } from '../motivos/motivos.regras';
import type { Problema } from '../problemas/problemas.leitura';
import { costumeDe, prazoDaLei, type Conta, type Limites } from '../problemas/problemas.regras';
import { emReais, oQueHouve, plural, primeiroNome } from '../problemas/problemas.textos';
import { daFalaDelicada, oQueHouveComOEnvio } from '../textos-da-avaliacao';

// O QUE HÁ PARA AVISAR DAS AVALIAÇÕES E DE QUEM TEVE PROBLEMA (RC5; protótipo `mockups/regem-avaliacoes-e-clientes.html`, "No celular"). Puro: cada
// caso já vem com o texto, os botões e a quem ele serve; quando e a quem mandar é do Mister (`mister-avisos-reputacao.ts`).
//
//  • O que o cliente escreveu não entra em aviso nenhum: fica na tela e na resposta à pergunta, onde vai marcado como fala dele.
//  • Valor em reais fica à parte (`comValor`): só o presidente lê.

export const TIPOS_DA_REPUTACAO = ['avaliacao_nova', 'avaliacao_motivo', 'cliente_desculpa', 'desculpa_limite', 'avaliacao_semana'] as const;
export type TipoDaReputacao = (typeof TIPOS_DA_REPUTACAO)[number];

export const BOTOES_DO_AVISO = {
  publicar: 'Publicar', mudar: 'Mudar o texto', ver: 'Ver na tela', respostas: 'Ver as respostas', ideia: 'Ver a ideia', agora_nao: 'Agora não', avisar: 'Falei com a cozinha',
  mandar: 'Mandar com o brinde', so_desculpa: 'Só a desculpa', nao_mandar: 'Não mandar',
} as const;
export type BotaoDoCaso = keyof typeof BOTOES_DO_AVISO;

export interface CasoParaAvisar {
  tipo: TipoDaReputacao;
  de: 'nova' | 'motivo' | 'recado' | 'resultado' | 'desculpa' | 'pedido' | 'limite' | 'semana';
  /** A mesma coisa tem sempre a mesma chave; o que acabou e voltou é outra. */
  chave: string;
  /** A avaliação, o pedido ou a decisão de que se fala. */
  id: string | null;
  lojaId: string | null;
  /** Só quando a empresa tem mais de uma. */
  loja: string | null;
  fuso: string | null;
  titulo: string;
  detalhe: string;
  comValor?: string;
  para: 'todos' | 'presidente' | 'gerente';
  /** O segundo passo é a véspera do prazo: é ele que manda a outra mensagem. */
  passo: 1 | 2;
  /** Até quando responder faz diferença. */
  dia: string | null;
  botoes: { acao: BotaoDoCaso; titulo?: string }[];
  rota: string;
  /** Não abre aviso novo: só mantém o que já está aberto. */
  espera?: boolean;
  /** O que a mensagem mostrou e o botão manda, letra por letra. */
  texto?: string;
  motivo?: string;
}

export const ROTA_DAS_AVALIACOES = '/delivery/avaliacoes';
export const ROTA_DOS_PROBLEMAS = '/atendimento/problemas';
export const rotaDaAvaliacao = (id: string): string => `${ROTA_DAS_AVALIACOES}?avaliacao=${id}`;
export const rotaDoProblema = (id: string): string => `${ROTA_DOS_PROBLEMAS}?pedido=${id}`;

const linhas = (l: readonly (string | null | undefined | false)[]): string => l.filter(Boolean).join('\n');
const notaDita = (n: number | null): string => (n === null ? 'Avaliação' : `Nota ${String(n).replace('.', ',')}`);
const naLoja = (loja: string | null): string => (loja ? `, ${loja}` : '');
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

// ─── a avaliação nova ──────────────────────────────────────────────────

/** No Google ninguém corre contra o prazo: o aviso novo é da avaliação destes dias, e o aberto some depois destes. */
const [DIAS_NOVOS_DO_GOOGLE, DIAS_DO_GOOGLE] = [3, 14];
const LETRAS_NO_AVISO = 420;
const cortar = (t: string): string => (Array.from(t).length <= LETRAS_NO_AVISO ? t : `${Array.from(t).slice(0, LETRAS_NO_AVISO).join('')}…`);

export interface ParaAsNovas {
  avisarAte: number;
  temIa: boolean;
  /** A rotina já desistiu de escrever esta. */
  desistiu: (a: Lida) => boolean;
  /** As que já estão num motivo que se repete: o aviso dele fala por elas. */
  noMotivo: ReadonlySet<string>;
  varias: boolean;
  agora: number;
}
export function daNova(a: Lida, o: ParaAsNovas): CasoParaAvisar | null {
  if (a.sit !== 'responder' || a.lugar === 'regem' || !a.lojaId) return null;
  if ((a.nota ?? 5) > o.avisarAte) return null;
  const hoje = diaDe(o.agora, a.fuso);
  const google = a.lugar === 'google';
  if (google && somarDias(a.dia, DIAS_DO_GOOGLE) < hoje) return null;
  const naoSaiu = a.envio === 'recusada';
  const texto = naoSaiu ? a.envioTexto : a.delicada ? null : a.proposta;
  // A resposta ainda está sendo escrita: a mensagem sai com ela, a não ser que o prazo não espere.
  const vespera = !!a.prazo && somarDias(hoje, 1) >= a.prazo;
  if (!texto && !a.delicada && o.temIa && a.texto && !o.desistiu(a) && !vespera) return null;
  const daFala = a.delicada ? daFalaDelicada(a.delicada) : null;
  const motivo = a.motivo === 'outro' || a.motivo === 'elogio' ? '' : `: ${minuscula(NOME_DO_MOTIVO[a.motivo])}`;
  const medido = a.passos ? porQue(a.motivo, a.passos) : '';
  return {
    tipo: 'avaliacao_nova', de: 'nova', chave: a.id, id: a.id, lojaId: a.lojaId, loja: o.varias ? a.loja : null, fuso: a.fuso,
    titulo: `${notaDita(a.nota)} no ${NOME_DO_LUGAR[a.lugar]}${naLoja(o.varias ? a.loja : null)}${motivo}`,
    detalhe: linhas([
      google ? 'O Google não diz qual foi o pedido.' : a.pedido && `Pedido ${a.pedido}.`,
      medido && `Conferi: ${minuscula(medido)}.`,
      a.prazo && `Dá para responder até ${diaCurto(a.prazo)}${vespera ? `: vence ${falta(a.prazo, hoje)}` : ''}.`,
      naoSaiu && oQueHouveComOEnvio(a),
      daFala && `${daFala.titulo}. ${daFala.texto}`,
      texto && `Escrevi assim: "${cortar(texto)}"`,
      texto ? `${google ? '' : 'No iFood é uma resposta só. '}Publicar pede o seu PIN, na página do Regem.` : !daFala && 'Falta escrever a resposta.',
    ]),
    para: 'todos', passo: vespera ? 2 : 1, dia: a.prazo || null, rota: rotaDaAvaliacao(a.id),
    botoes: daFala ? [{ acao: 'ver' }] : texto ? [{ acao: 'publicar' }, { acao: 'mudar' }, { acao: 'ver' }] : [{ acao: 'mudar', titulo: 'Escrever' }, { acao: 'ver' }],
    ...((google && somarDias(a.dia, DIAS_NOVOS_DO_GOOGLE) < hoje) || (o.noMotivo.has(a.id) && !vespera) ? { espera: true } : {}),
  };
}

// ─── o motivo que se repete ──────────────────────────────────────────────

export interface ParaOMotivo {
  fuso: string | null;
  /** Quem cuida da loja e recebe o recado. Nulo: quem lê é que fala com a equipe. */
  avisar: string | null;
  /** Alguém da presidência recebe avisos do Mister. */
  temPresidente: boolean;
  /** A última decisão, também a que já não vale. */
  ultima: Decidido | undefined;
  prontas: boolean;
}
export function doMotivo(m: MotivoNaTela, o: ParaOMotivo): CasoParaAvisar | null {
  if (m.estado !== 'pede') return null;
  return {
    tipo: 'avaliacao_motivo', de: 'motivo', chave: `motivo:${m.lojaId ?? ''}:${m.motivo}:${o.ultima?.id ?? 'primeira'}`, id: null, lojaId: m.lojaId, loja: m.loja, fuso: o.fuso, motivo: m.motivo,
    // A loja já está no texto.
    titulo: m.titulo,
    detalhe: linhas([m.texto, o.prontas && 'Escrevi a resposta de cada avaliação que aceita uma.', 'Tenho uma ideia para a cozinha.']),
    // Quem cuida da loja recebe o recado depois, se a presidência quiser. Sem ela no Mister, o aviso é dele.
    para: o.avisar && o.temPresidente ? 'presidente' : 'todos', passo: 1, dia: null, rota: ROTA_DAS_AVALIACOES,
    botoes: [{ acao: 'respostas' }, { acao: 'ideia' }, { acao: 'agora_nao' }],
  };
}
/** "Avisar Paulo", se couber no botão. */
export const botaoDeAvisar = (quem: string | null): string => {
  const t = quem ? `Avisar ${quem}` : BOTOES_DO_AVISO.avisar;
  return t.length <= 20 ? t : 'Avisar a gerência';
};
/** O recado da presidência a quem cuida da loja. */
export function doRecado(d: Decidido, m: MotivoNaTela, fuso: string | null): CasoParaAvisar | null {
  if (!d.recado || d.decisao !== 'avisada' || m.estado !== 'olhando' || !m.lojaId) return null;
  return {
    tipo: 'avaliacao_motivo', de: 'recado', chave: `recado:${d.id}`, id: d.id, lojaId: m.lojaId, loja: m.loja, fuso, motivo: m.motivo,
    titulo: `Recado de ${primeiroNome(d.por) || 'quem cuida da empresa'}${naLoja(m.loja)}: ${minuscula(m.titulo)}`,
    detalhe: linhas([m.podeSer, `A ideia: ${minuscula(m.ideia)}`, m.comoSaber]),
    para: 'gerente', passo: 1, dia: d.olharAte, rota: ROTA_DAS_AVALIACOES, botoes: [{ acao: 'respostas' }],
  };
}
/** Por quantos dias o "como ficou" ainda é novidade. */
export const DIAS_DO_RESULTADO = 3;
/** "Olho as notas até tal dia e conto se a reclamação parou." `depois`: quantas chegaram com o mesmo motivo depois do aviso. */
export function doResultado(d: Decidido, depois: number, o: { loja: string | null; fuso: string | null; hoje: string }): CasoParaAvisar | null {
  if (d.decisao !== 'avisada' || o.hoje <= d.olharAte || o.hoje > somarDias(d.olharAte, DIAS_DO_RESULTADO)) return null;
  const nome = NOME_DO_MOTIVO[d.motivo];
  return {
    tipo: 'avaliacao_motivo', de: 'resultado', chave: `resultado:${d.id}`, id: d.id, lojaId: d.lojaId, loja: o.loja, fuso: o.fuso, motivo: d.motivo,
    titulo: depois ? `${nome}${naLoja(o.loja)}: ${depois === 1 ? 'chegou mais uma' : `chegaram mais ${depois}`}` : `${nome}${naLoja(o.loja)}: parou`,
    detalhe: depois
      ? `Olhei as notas${daLoja(o.loja)} de ${diaCurto(d.dia)} a ${diaCurto(d.olharAte)}, depois da conversa com a cozinha. Vale olhar de novo com ela.`
      : `Olhei as notas${daLoja(o.loja)} de ${diaCurto(d.dia)} a ${diaCurto(d.olharAte)}, depois da conversa com a cozinha, e ninguém mais reclamou disso.`,
    para: 'todos', passo: 1, dia: null, rota: ROTA_DAS_AVALIACOES, botoes: [{ acao: 'ver' }],
  };
}

// ─── a desculpa ────────────────────────────────────────────────────────

export interface ParaADesculpa {
  varias: boolean;
  quemManda: 'gerente' | 'presidente';
  /** O que a loja daria junto, com o preço de hoje. */
  brinde: { nome: string; valor: number } | null;
  /** A mensagem pronta, sem a parte do brinde. */
  mensagem: string;
  agora: number;
}
export function daDesculpa(p: Problema, o: ParaADesculpa): CasoParaAvisar | null {
  if (!p.lojaId || !['mandar', 'conferir', 'fechada'].includes(p.sit)) return null;
  const hoje = diaDe(o.agora, p.fuso);
  const prazo = prazoDaLei(p.dia);
  const vespera = somarDias(hoje, 1) >= prazo;
  const loja = o.varias ? p.loja : null;
  const nome = primeiroNome(p.nome) || (p.pedido ? `cliente do pedido ${p.pedido}` : 'cliente');
  const saiuCerto = p.conferencia?.o === 'saiu_certo';
  const houve = oQueHouve({ motivo: p.motivo, confirmado: p.confirmado && !saiuCerto, atraso: p.atraso, produtos: p.produtos });
  const costume = p.semHistorico ? '' : costumeDe(p.pedidos, p.primeiroPedido, p.ultimoPedido);
  const ate = p.conversaAte === null ? '' : `${diaDe(p.conversaAte, p.fuso) === hoje ? 'hoje' : diaCurto(diaDe(p.conversaAte, p.fuso))}, às ${horaDe(p.conversaAte, p.fuso)}`;
  const base = { tipo: 'cliente_desculpa' as const, id: p.id, lojaId: p.lojaId, loja, fuso: p.fuso, passo: vespera ? (2 as const) : (1 as const), dia: prazo, rota: rotaDoProblema(p.id) };
  const pediu = p.presidente && p.sit !== 'conferir';
  const daPessoa = [p.pedido && nome !== `cliente do pedido ${p.pedido}` && `Pedido ${p.pedido}${naLoja(loja)}.`, `${houve}.`, costume && `${costume}.`];
  if (p.sit === 'conferir')
    return {
      ...base, de: 'desculpa', chave: p.id, titulo: `Confira o pedido de ${nome}`, para: 'todos', botoes: [{ acao: 'ver', titulo: 'Ver o pedido' }],
      detalhe: linhas([...daPessoa, `Veja com a cozinha o que saiu. Sem isso, a desculpa não vai. Dá para responder até ${diaCurto(prazo)}.`]),
    };
  if (p.sit === 'fechada') {
    // A conversa fechou: a mensagem é paga, e quem decide vê o preço na tela. Só fala de novo na véspera do prazo, ou se alguém pediu.
    if (!pediu && !vespera) return null;
    return {
      ...base, de: pediu ? 'pedido' : 'desculpa', chave: pediu ? `pedido:${p.id}` : p.id, para: 'presidente', botoes: [{ acao: 'ver', titulo: 'Ver e responder' }],
      titulo: pediu ? `${primeiroNome(p.presidente!.por) || 'A gerência'} pediu a sua resposta a ${nome}` : `Falta responder a ${nome}`,
      detalhe: linhas([...daPessoa, `A conversa fechou, e a mensagem agora é paga. Dá para responder até ${diaCurto(prazo)}.`]),
    };
  }
  const junto = o.brinde && !saiuCerto ? o.brinde : null;
  const escrita = `Escrevi assim: "${o.mensagem}"`;
  const fim = `${ate ? `A conversa está aberta até ${ate}, e a mensagem sai de graça.` : `Dá para responder até ${diaCurto(prazo)}.`}`;
  const comO = (valor: string): string => linhas([...daPessoa, escrita, junto && `Com o brinde, vai junto: ${minuscula(junto.nome)}${valor}, no próximo pedido. Ele pede o seu PIN.`, fim]);
  return {
    ...base, de: pediu ? 'pedido' : 'desculpa', chave: pediu ? `pedido:${p.id}` : p.id, texto: o.mensagem, para: pediu || o.quemManda === 'presidente' ? 'presidente' : 'todos',
    titulo: pediu ? `${primeiroNome(p.presidente!.por) || 'A gerência'} pediu a sua resposta a ${nome}` : saiuCerto ? `Falta responder a ${nome}` : `Falta pedir desculpa a ${nome}`,
    detalhe: comO(''), ...(junto ? { comValor: comO(` (${emReais(junto.valor)})`) } : {}),
    botoes: [...(junto ? [{ acao: 'mandar' as const }] : []), { acao: 'so_desculpa', ...(junto ? {} : { titulo: saiuCerto ? 'Mandar a resposta' : 'Mandar a desculpa' }) }, { acao: 'nao_mandar' }],
  };
}

// ─── o limite e a semana ─────────────────────────────────────────────────

const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const nomeDoMes = (dia: string): string => MES[Number(dia.slice(5, 7)) - 1];

/** Sobra no mês menos do que um problema pode custar: a próxima desculpa pode ir sem brinde. Uma vez por mês. */
export function doLimite(l: Limites | null, saiuNoMes: number, hoje: string): CasoParaAvisar | null {
  if (!l || !saiuNoMes || l.mes - saiuNoMes >= l.caso) return null;
  const acabou = l.mes - saiuNoMes <= 0;
  const segue = 'Sem ele, sai só o pedido de desculpa. Mudar o limite pede o seu PIN, na tela.';
  return {
    tipo: 'desculpa_limite', de: 'limite', chave: `limite:${hoje.slice(0, 7)}`, id: null, lojaId: null, loja: null, fuso: null, para: 'presidente', passo: 1, dia: null, rota: ROTA_DOS_PROBLEMAS,
    titulo: `O limite dos brindes de ${nomeDoMes(hoje)} ${acabou ? 'acabou' : 'está acabando'}`,
    detalhe: linhas([!acabou && 'Sobra menos do que um problema pode custar.', segue]),
    comValor: linhas([`Já saíram ${emReais(saiuNoMes)}, de um limite de ${emReais(l.mes)}.`, segue]),
    botoes: [{ acao: 'ver', titulo: 'Ver o limite' }],
  };
}

export interface ASemana {
  /** A segunda-feira em que se conta, e a semana de que se fala. */
  segunda: string;
  de: string;
  ate: string;
  /** Do Regem e do iFood. A regra do Google não deixa somar a nota dele com a dos outros lugares. */
  avaliacoes: number;
  media: string;
  semResposta: number;
  noGoogle: number;
  limites: Limites | null;
  saiuNoMes: number;
  quemDeu: readonly { nome: string; valor: number }[];
  valeu: Conta;
}
export function daSemana(s: ASemana): CasoParaAvisar | null {
  if (!s.avaliacoes && !s.noGoogle && !s.quemDeu.length) return null;
  const deram = s.quemDeu.filter((q) => q.valor > 0).slice(0, 4).map((q) => `${primeiroNome(q.nome) || q.nome}, ${emReais(q.valor)}`);
  const texto = (valor: boolean): string =>
    linhas([
      `De ${diaCurto(s.de)} a ${diaCurto(s.ate)}.`,
      s.avaliacoes + s.noGoogle > 0 && (s.semResposta ? `${s.semResposta === 1 ? 'Falta responder uma' : `Falta responder ${s.semResposta}`}.` : 'Todas as que aceitam resposta foram respondidas.'),
      s.noGoogle > 0 && `No Google, ${s.noGoogle === 1 ? 'chegou 1 avaliação' : `chegaram ${s.noGoogle} avaliações`}.`,
      valor && s.saiuNoMes > 0 && `Os brindes de ${nomeDoMes(s.segunda)} somam ${emReais(s.saiuNoMes)}${s.limites ? `, de um limite de ${emReais(s.limites.mes)}` : ''}.${deram.length ? ` Quem deu: ${deram.join('; ')}.` : ''}`,
      s.valeu.gente > 0 && `De ${plural(s.valeu.gente, 'pessoa que recebeu', 'pessoas que receberam')} desculpa em 90 dias, ${s.valeu.voltaram === 1 ? '1 voltou' : `${s.valeu.voltaram} voltaram`} a pedir.`,
    ]);
  return {
    tipo: 'avaliacao_semana', de: 'semana', chave: `semana:${s.segunda}`, id: null, lojaId: null, loja: null, fuso: null, para: 'presidente', passo: 1, dia: null, rota: ROTA_DAS_AVALIACOES,
    titulo: s.avaliacoes ? `Na semana passada, ${plural(s.avaliacoes, 'avaliação', 'avaliações')} no Regem e no iFood${s.media ? `, média ${s.media}` : ''}` : 'As avaliações da semana passada',
    detalhe: texto(false), comValor: texto(true), botoes: [{ acao: 'ver', titulo: 'Ver cada uma' }],
  };
}

// ─── várias de uma vez ─────────────────────────────────────────────────────

/** Vários casos do mesmo assunto, na mesma loja, numa mensagem só. */
export function juntos(l: readonly CasoParaAvisar[]): Pick<CasoParaAvisar, 'titulo' | 'detalhe' | 'rota' | 'botoes' | 'dia'> {
  const [a] = l;
  const dia = l.flatMap((x) => (x.dia ? [x.dia] : [])).sort()[0] ?? null;
  const ate = dia ? ` A primeira vence em ${diaCurto(dia)}.` : '';
  const lista = l.slice(0, 5).map((x) => `• ${x.titulo}`);
  const resto = l.length > 5 ? `• e mais ${l.length - 5}` : null;
  if (a.tipo === 'cliente_desculpa')
    return { titulo: `${l.length} clientes esperam a sua resposta${naLoja(a.loja)}`, detalhe: linhas([...lista, resto, `Cada um se responde na tela.${ate}`]), rota: ROTA_DOS_PROBLEMAS, botoes: [{ acao: 'ver', titulo: 'Ver a lista' }], dia };
  return { titulo: `${l.length} avaliações esperam resposta${naLoja(a.loja)}`, detalhe: linhas([...lista, resto, `Cada uma se publica com o PIN, na tela.${ate}`]), rota: ROTA_DAS_AVALIACOES, botoes: [{ acao: 'ver', titulo: 'Ver a lista' }], dia };
}
