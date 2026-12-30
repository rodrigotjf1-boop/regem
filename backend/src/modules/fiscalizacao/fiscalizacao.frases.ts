import { somarDias } from '../../common/data';
import { diaComSemana, diaCurto, plural, quandoCai, reais, type Faixa, type Tom } from '../dados-da-loja/dados.frases';
import { diasEntre } from '../perfil-cliente/calendario-regra';
import { dataNaTela } from '../vencimentos/vencimentos.regras';
import type { Caso, Nomes } from './caso';
import { quemRecebe } from './pasta.regras';
import { LEIS_LIDAS_EM, LEI_DA_PRIMEIRA_VISITA, conferirComALei, leiDoDesconto, quantoTempo, type LugarDaRegra } from './fiscalizacao.leis';
import {
  DiasDeFolga, EventoDoCaso, HORAS_DE_FOLGA, Momento, NOME_DO_ORGAO, NOME_DO_TIPO, Orgao, Responde, Situacao, TipoDoCaso, contaDesde, diaDoPrazo, diasDeQuemResponde, ehFimDeSemana,
  emHoras, faltaSoResponder, fimDe, passou, restam, semExpediente, soArruma, ultimoComExpediente, valeComoLido,
} from './fiscalizacao.regras';

// OS TEXTOS DO PAPEL DE FISCAL (QF1; protótipo `mockups/regem-quando-o-fiscal-chega.html`): a faixa, a lista, as duas datas com a conta à mostra, o que
// ajuda e o que atrapalha, e o que aconteceu. Funções puras: o serviço lê o banco, e a tela e o aviso do Mister só mostram o que sai daqui (V74).
//
// O que NUNCA se diz (um teste varre a área): que a loja errou, que é para pagar, que a defesa saiu sem o protocolo, e nada do que o papel
// escreve como se fosse uma ordem.

export type { Faixa, Tom } from '../dados-da-loja/dados.frases';
export { diaComSemana, diaCurto, plural, quandoCai, reais } from '../dados-da-loja/dados.frases';

/** Uma linha de "o quê" e "quanto": a gaveta desenha em duas colunas. */
export interface LinhaDeDados { rotulo: string; valor: string; nota?: string }
export interface Fonte { lei: string; link: string }
/** Um ponto a favor, contra, ou a confirmar. */
export interface Argumento { titulo: string; detalhe: string; rotulo: string; tom: Tom; fonte: Fonte | null }

// ── datas e nomes ──────────────────────────────────────────────────────────────────────────────────────────

/** "quinta, 08/04, às 15:00". */
export const emQue = (m: Momento, hoje: string): string => `${diaComSemana(m.dia, hoje)}${m.hora ? `, às ${m.hora}` : ''}`;
/** "08/04, às 15:00". */
export const emCurto = (m: Momento, hoje: string): string => `${diaCurto(m.dia, hoje)}${m.hora ? `, às ${m.hora}` : ''}`;
/** "hoje, às 15:00", "em 4 dias". */
const quando = (m: Momento, hoje: string): string => `${quandoCai(m.dia, hoje)}${m.hora ? `, às ${m.hora}` : ''}`;

export const nomeDoOrgao = (c: { orgao: Orgao; orgaoNome: string | null }): string => (c.orgao === 'outro' && c.orgaoNome ? c.orgaoNome : NOME_DO_ORGAO[c.orgao]);
const DO_ORGAO: Record<Orgao, string> = {
  vigilancia: 'da Vigilância', procon: 'do Procon', trabalho: 'do fiscal do trabalho', bombeiros: 'dos bombeiros', prefeitura: 'da prefeitura', balanca: 'do fiscal da balança',
  outro: 'deste órgão',
};
export const doOrgao = (o: Orgao): string => DO_ORGAO[o];

/** O que se entrega ao órgão. */
export const oQueSai = (tipo: TipoDoCaso): 'defesa' | 'resposta' => (tipo === 'auto' ? 'defesa' : 'resposta');
/** "para Reis Advogados", "ao advogado". */
export function aQuem(r: Exclude<Responde, 'loja'>, n: Nomes): string {
  const nome = r === 'advogado' ? n.advogado : n.contadora;
  return nome ? `para ${nome}` : r === 'advogado' ? 'ao advogado' : 'à contabilidade';
}
/** Quem faz, no começo da frase: "Reis Advogados", "O advogado", "A loja". */
export const quemResponde = (r: Responde, n: Nomes): string =>
  r === 'loja' ? 'A loja' : r === 'advogado' ? (n.advogado ?? 'O advogado') : (n.contadora ?? 'A contabilidade');

/** O que é o caso, embaixo do nome do órgão. */
export const queEhIsto = (c: Pick<Caso, 'papel' | 'tipo'>): string => (c.papel === 'na_caixa' ? 'Papel esperando você' : c.papel === 'sem_papel' ? 'Só orientou' : NOME_DO_TIPO[c.tipo]);
/** "Procon, Loja Centro". */
export const orgaoELoja = (c: Caso): string => `${nomeDoOrgao(c)}, ${c.loja}`;

// ── o que falta, em uma frase ─────────────────────────────────────────────────────────────────────────────

/** Por que ainda não há data: o papel espera na caixa, ou ninguém disse o prazo. */
const faltaAData = (c: Caso): string => (c.papel === 'na_caixa' ? 'Falta conferir o papel' : c.prazo === 'sem' ? 'O papel não diz o prazo' : 'Falta conferir o prazo');
const faltaArrumar = (c: Caso): string => `Falta arrumar ${plural(c.pontos.total - c.pontos.feitos, 'coisa', 'coisas')}`;

/** Na faixa vermelha, depois do nome do órgão. */
function oUrgente(c: Caso, n: Nomes): string {
  const hoje = c.agora.dia;
  if (soArruma(c)) return c.ultimo ? (passou(c.ultimo, c.agora) ? `era para arrumar até ${emQue(c.ultimo, hoje)}` : `arrume até ${quando(c.ultimo, hoje)}`) : 'falta arrumar o que ele pediu';
  if (!c.ultimo || !c.seguro) return faltaAData(c).toLowerCase();
  if (passou(c.ultimo, c.agora)) return `o prazo acabou em ${emQue(c.ultimo, hoje)}`;
  if (passou(c.seguro, c.agora)) return `o último é ${quando(c.ultimo, hoje)}`;
  return `${c.responde === 'loja' ? 'responda' : `mande ${aQuem(c.responde, n)}`} até ${quando(c.seguro, hoje)}`;
}
/** A faixa do alto da lista. */
export function faixaDosUrgentes(l: readonly Caso[], n: Nomes): Faixa {
  const u = l.filter((c) => c.situacao === 'urgente');
  if (!u.length) return { tom: 'ok', titulo: 'Nenhum prazo apertado', texto: '' };
  const mais = u.length - 3;
  const texto = u.slice(0, 3).map((c) => `${nomeDoOrgao(c)}: ${oUrgente(c, n)}.`).join(' ');
  return { tom: 'crit', titulo: plural(u.length, 'papel urgente', 'papéis urgentes'), texto: mais > 0 ? `${texto} E mais ${mais}.` : texto };
}

/** Uma linha de "O que pede você". */
export function oQuePede(c: Caso, n: Nomes): string {
  const hoje = c.agora.dia;
  if (soArruma(c)) return c.ultimo ? `${faltaArrumar(c)}, até ${emQue(c.ultimo, hoje)}` : faltaArrumar(c);
  if (!c.ultimo || !c.seguro) return faltaAData(c);
  if (passou(c.ultimo, c.agora)) return `O prazo acabou em ${emQue(c.ultimo, hoje)}`;
  if (faltaSoResponder(c)) return `Já está arrumado. Falta responder`;
  if (passou(c.seguro, c.agora)) return `O ${osDois(c).seguro.toLowerCase()} passou. O último é ${emQue(c.ultimo, hoje)}`;
  const quem = quemRecebe(c);
  return `${quem ? `Mandar a pasta ${aQuem(quem, n)}` : 'Responder'} até ${emQue(c.seguro, hoje)}`;
}

/** Embaixo da situação, na lista. */
export function notaDaSituacao(c: Caso): string {
  const hoje = c.agora.dia;
  if (c.situacao === 'fim') {
    if (c.papel === 'sem_papel' || !c.encerradoDia) return c.pontos.arrumadoDia ? `Arrumado em ${diaCurto(c.pontos.arrumadoDia, hoje)}` : 'Não pediu nada';
    const dia = diaCurto(c.encerradoDia, hoje);
    return c.multaPaga ? `Multa paga em ${dia}` : c.decisao === 'multa' ? `A multa ficou, em ${dia}` : `${maiuscula(oQueSai(c.tipo))} aceita em ${dia}`;
  }
  if (c.situacao === 'espera') return `${maiuscula(oQueSai(c.tipo))} entregue ${quandoCai(c.entregueDia as string, hoje)}`;
  if (soArruma(c)) return c.ultimo ? `Arrumar até ${diaCurto(c.ultimo.dia, hoje)}` : faltaArrumar(c);
  if (!c.ultimo || !c.seguro) return faltaAData(c);
  if (passou(c.ultimo, c.agora)) return `O prazo acabou ${quando(c.ultimo, hoje)}`;
  if (passou(c.seguro, c.agora)) return `O último é ${quando(c.ultimo, hoje)}`;
  return `Dia seguro: ${quando(c.seguro, hoje)}`;
}
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** O pedido com hora marcada fala em "horário" e em "momento"; os outros, em "dia". */
const osDois = (c: Pick<Caso, 'prazo'>): { seguro: string; ultimo: string } =>
  emHoras(c.prazo) ? { seguro: 'Horário seguro', ultimo: 'Último momento' } : { seguro: 'Dia seguro', ultimo: 'Último dia' };

/** Na coluna "Último dia". */
export function ultimoNaLista(c: Caso): string {
  const hoje = c.agora.dia;
  if (c.entregueDia && !c.encerradoDia) return `Entregue em ${diaCurto(c.entregueDia, hoje)}`;
  if (c.ultimo) return emCurto(c.ultimo, hoje);
  return c.papel === 'sem_papel' || c.prazo === 'sem' ? 'Sem prazo' : 'Falta conferir';
}
/** Na coluna "Dia seguro". Nulo quando não há resposta a dar. */
export const seguroNaLista = (c: Caso): string | null => (c.seguro && !c.entregueDia && !c.encerradoDia ? emCurto(c.seguro, c.agora.dia) : null);

export interface NosProximosDias { id: string; quando: string; texto: string; qual: string; tom: Tom }
/** Uma linha de "Os próximos dias". */
export function nosProximosDias(e: EventoDoCaso, c: Caso): NosProximosDias {
  const perto = diasEntre(c.agora.dia, e.quando.dia) <= 1;
  return {
    id: c.id, quando: emQue(e.quando, c.agora.dia), texto: orgaoELoja(c), qual: { seguro: 'Dia seguro', ultimo: 'Último dia', arrumar: 'Arrumar até' }[e.qual],
    tom: !perto ? 'neu' : e.qual === 'ultimo' ? 'crit' : 'warn',
  };
}

// ── a gaveta ───────────────────────────────────────────────────────────────────────────────────────────────

const A_PROXIMA_PODE_MULTAR = 'Esta foi a visita que orienta. A próxima já pode multar.';
/** "Faltam 28h40.", "Hoje é o dia 2 de 10.", "Faltam 15 dias." */
function quantoFalta(c: Caso): string {
  const ultimo = c.ultimo as Momento;
  const horas = restam(ultimo, c.agora);
  if (horas) return ` Faltam ${horas}.`;
  const p = c.prazo;
  const desde = contaDesde(c);
  if (p && p !== 'sem' && 'quantos' in p && p.unidade === 'dias' && desde) {
    const n = diaDoPrazo(desde, c.agora.dia);
    return n > 0 ? ` Hoje é o dia ${n} de ${p.quantos}.` : ' O prazo começa a contar amanhã.';
  }
  const dias = diasEntre(c.agora.dia, ultimo.dia);
  return dias > 1 ? ` Faltam ${dias} dias.` : '';
}

/** O que mais importa agora, no alto da gaveta. */
export function topoDoCaso(c: Caso): Faixa {
  const hoje = c.agora.dia;
  const saiu = oQueSai(c.tipo);
  if (c.situacao === 'fim') {
    if (c.papel === 'sem_papel' || !c.encerradoDia) {
      const feito = c.pontos.arrumadoDia ? `Arrumado em ${diaComSemana(c.pontos.arrumadoDia, hoje)}.` : 'Ele não pediu nada.';
      return { tom: 'ok', titulo: 'Encerrado', texto: `${feito} ${A_PROXIMA_PODE_MULTAR}` };
    }
    const dia = diaComSemana(c.encerradoDia, hoje);
    if (c.multaPaga) return { tom: 'ok', titulo: 'Encerrado', texto: `A multa foi paga em ${dia}.` };
    if (c.decisao === 'multa') return { tom: 'info', titulo: 'Encerrado', texto: `A multa ficou${c.decisaoValor ? `, de ${reais(c.decisaoValor)}` : ''}. A decisão chegou em ${dia}.` };
    return { tom: 'ok', titulo: 'Encerrado', texto: `A ${saiu} foi aceita em ${dia}.` };
  }
  if (c.situacao === 'espera') {
    const n = diasEntre(c.entregueDia as string, hoje);
    return {
      tom: 'info', titulo: `Esperando a decisão${n > 0 ? ` há ${plural(n, 'dia', 'dias')}` : ''}`,
      texto: `A ${saiu} foi entregue em ${diaComSemana(c.entregueDia as string, hoje)}, ${c.protocolo ? `com o protocolo ${c.protocolo}` : 'sem número de protocolo'}.`,
    };
  }
  const tom: Tom = c.situacao === 'urgente' ? 'crit' : 'warn';
  if (soArruma(c)) {
    const ate = c.ultimo ? `Até ${emQue(c.ultimo, hoje)}. ` : '';
    return { tom, titulo: faltaArrumar(c), texto: `${ate}${A_PROXIMA_PODE_MULTAR}` };
  }
  if (c.papel === 'na_caixa') return { tom: 'crit', titulo: 'Falta conferir o papel', texto: 'O prazo já pode estar correndo. Abra o papel e guarde com as datas.' };
  if (!c.ultimo || !c.seguro) {
    const comoSaber = c.prazo === 'sem' ? 'Pergunte a quem responde quanto tempo a loja tem, e anote aqui.' : 'Veja no papel quanto tempo a loja tem, e em que dia ele chegou.';
    return { tom: 'crit', titulo: faltaAData(c), texto: `Ele já pode estar correndo. ${comoSaber}` };
  }
  const ultimo = emQue(c.ultimo, hoje);
  if (passou(c.ultimo, c.agora)) return { tom: 'crit', titulo: `O prazo acabou em ${ultimo}`, texto: `Se a ${saiu} já saiu, anote o protocolo. Se não saiu, fale hoje com quem responde.` };
  if (faltaSoResponder(c)) return { tom, titulo: 'Já está arrumado. Falta responder', texto: `Até ${ultimo}. O ${osDois(c).seguro.toLowerCase()} ${passou(c.seguro, c.agora) ? 'passou' : `é ${emQue(c.seguro, hoje)}`}.` };
  const texto = `O último é ${ultimo}.${quantoFalta(c)}`;
  if (passou(c.seguro, c.agora)) return { tom, titulo: `O ${osDois(c).seguro.toLowerCase()} passou`, texto };
  const perto = diasEntre(hoje, c.seguro.dia) <= 1;
  return { tom, titulo: `O ${osDois(c).seguro.toLowerCase()} é ${perto ? quando(c.seguro, hoje) : emQue(c.seguro, hoje)}`, texto };
}

/** "O que o papel diz", ou "O que ele falou" quando não deixou papel. */
export function oQueDiz(c: Caso): { titulo: string; linhas: LinhaDeDados[] } {
  const hoje = c.agora.dia;
  const linhas: LinhaDeDados[] = [];
  if (c.papel === 'sem_papel') linhas.push({ rotulo: 'Deixou papel?', valor: 'Não' });
  if (c.assunto) linhas.push({ rotulo: c.papel === 'sem_papel' ? 'Pediu' : c.tipo === 'informacao' ? 'Pede' : 'Diz que', valor: c.assunto });
  if (c.papel === 'papel' && c.tipo === 'auto') linhas.push({ rotulo: 'Multa', valor: c.multa ? reais(c.multa) : c.multa === 0 ? 'O papel não traz multa' : 'O papel não diz o valor' });
  if (c.desconto) {
    const ate = c.desconto.ate ? ` até ${diaCurto(c.desconto.ate, hoje)}` : '';
    linhas.push({ rotulo: 'Desconto', valor: `${String(c.desconto.porcento).replace('.', ',')}%${ate}`, ...(c.desconto.desiste ? { nota: 'É desistir da defesa' } : {}) });
  }
  if (c.numero) linhas.push({ rotulo: 'Número', valor: c.numero });
  return { titulo: c.papel === 'sem_papel' ? 'O que ele falou' : 'O que o papel diz', linhas };
}

const NOTA_DO_PRAZO = { dias: 'Não diz "úteis". Conto corridos, que acabam antes', dias_uteis: 'Sem sábado, domingo e feriado', horas: 'Corridas, com hora marcada' } as const;
/** "O prazo": de onde a conta sai, o último dia e o dia seguro. Depois de entregue, não há o que contar. */
export function oPrazo(c: Caso, n: Nomes, folga: DiasDeFolga): LinhaDeDados[] {
  if (c.papel !== 'papel' || c.entregueDia || c.encerradoDia || soArruma(c)) return [];
  const hoje = c.agora.dia;
  const p = c.prazo;
  const linhas: LinhaDeDados[] = [{ rotulo: 'A loja soube em', valor: c.recebidoDia ? emQue({ dia: c.recebidoDia, hora: c.recebidoHora }, hoje) : 'Falta dizer' }];
  if (!p) linhas.push({ rotulo: 'Prazo escrito', valor: 'Falta conferir no papel' });
  else if (p === 'sem') linhas.push({ rotulo: 'Prazo escrito', valor: 'O papel não diz', nota: 'Pergunte a quem responde, e anote aqui' });
  else if ('ate' in p) linhas.push({ rotulo: 'Prazo escrito', valor: `Até ${diaComSemana(p.ate, hoje)}` });
  else linhas.push({ rotulo: 'Prazo escrito', valor: quantoTempo(p.quantos, p.unidade), nota: NOTA_DO_PRAZO[p.unidade] });
  if (!c.ultimo || !c.seguro) return linhas;
  const { seguro, ultimo } = osDois(c);
  const antes = ultimoComExpediente(c.ultimo, c.feriados);
  linhas.push({ rotulo: ultimo, valor: emQue(c.ultimo, hoje), ...(antes ? { nota: `Cai num dia sem expediente. Conte com ${diaComSemana(antes, hoje)}` } : {}) });
  linhas.push({ rotulo: seguro, valor: emQue(c.seguro, hoje), nota: aContaDoSeguro(c, n, folga) });
  return linhas;
}
/** "Dá 5 dias para Reis Advogados, sem cair no fim de semana", "24 horas antes". */
function aContaDoSeguro(c: Caso, n: Nomes, folga: DiasDeFolga): string {
  const ultimo = c.ultimo as Momento;
  const seguro = c.seguro as Momento;
  const horas = emHoras(c.prazo);
  const dias = diasDeQuemResponde(c.responde, folga);
  const alvo = somarDias(ultimo.dia, horas ? -HORAS_DE_FOLGA / 24 : -dias);
  if (c.recebidoDia === seguro.dia && seguro.dia !== alvo) return 'O papel já chegou em cima da hora';
  const puxado = semExpediente(alvo, c.feriados) ? `, sem cair ${ehFimDeSemana(alvo) ? 'no fim de semana' : 'em dia parado'}` : '';
  if (horas) return `${HORAS_DE_FOLGA} horas antes${puxado}`;
  return `Dá ${plural(dias, 'dia', 'dias')} ${c.responde === 'loja' ? 'à loja' : aQuem(c.responde, n)}${puxado}`;
}

/** O prazo do papel contra o da lei (QF-3): só fala quando os dois são diferentes. */
export const aLeiDiz = (c: Caso, loja: LugarDaRegra | null) => (c.papel === 'papel' && !c.entregueDia && !c.encerradoDia ? conferirComALei(c, loja) : null);

/** O que se sabe para a visita que só orienta (QF-5). */
export interface OutrasVezes {
  /** Micro ou pequena empresa? `null` = o Regem não sabe. */
  pequena: boolean | null;
  /** A última vez que este órgão esteve nesta loja, ou mandou papel, antes deste. */
  nestaLoja: string | null;
  /** O último auto deste órgão em outra loja da empresa. */
  emOutra: { loja: string; dia: string } | null;
}
export interface AntesDePagar { itens: Argumento[]; dica: string }
/** "Antes de pagar": o que ajuda, o que atrapalha e o preço do desconto. Quem decide é a pessoa, com o advogado. */
export function antesDePagar(c: Caso, o: OutrasVezes, loja: LugarDaRegra | null): AntesDePagar | null {
  if (c.tipo !== 'auto' || c.papel !== 'papel' || c.entregueDia || c.encerradoDia) return null;
  const hoje = c.agora.dia;
  const itens: Argumento[] = [];
  const fonte = LEI_DA_PRIMEIRA_VISITA;
  if (o.pequena === false) itens.push({ titulo: 'A visita que só orienta não vale aqui', detalhe: 'Ela é da micro e da pequena empresa', rotulo: 'Bom saber', tom: 'neu', fonte });
  else if (!o.nestaLoja) {
    const nenhuma = `não achei visita ${doOrgao(c.orgao)} antes nesta loja`;
    itens.push(
      o.pequena
        ? { titulo: 'Pode ter direito à visita que só orienta', detalhe: `A empresa é pequena, e ${nenhuma}`, rotulo: 'A favor', tom: 'ok', fonte }
        : { titulo: 'Pode ter direito à visita que só orienta', detalhe: `Vale para a micro e a pequena empresa, e ${nenhuma}. O porte da sua, confirme com a contabilidade`, rotulo: 'A confirmar', tom: 'info', fonte },
    );
  } else itens.push({ titulo: 'Pode contar como repetição', detalhe: `Já teve visita ou papel ${doOrgao(c.orgao)} nesta loja em ${diaCurto(o.nestaLoja, hoje)}`, rotulo: 'Contra', tom: 'crit', fonte });
  if (o.emOutra) {
    itens.push({ titulo: 'Pode contar como repetição', detalhe: `A ${o.emOutra.loja} teve um auto ${doOrgao(c.orgao)} em ${diaCurto(o.emOutra.dia, hoje)}`, rotulo: 'Contra', tom: 'crit', fonte });
  }
  const d = oDesconto(c, loja);
  if (d) itens.push(d);
  return { itens, dica: 'A visita que só orienta não vale para quem repete o erro, fraude, quem atrapalha o fiscal, empregado sem registro, risco alto, imposto e mesa na calçada. Quem decide é o advogado.' };
}
/** O desconto do papel; sem ele, o da lei. O que a loja perde vai junto, sempre (QF-6). */
function oDesconto(c: Caso, loja: LugarDaRegra | null): Argumento | null {
  const dela = leiDoDesconto(c.orgao, loja);
  if (c.desconto) {
    const ate = c.desconto.ate ? ` até ${diaCurto(c.desconto.ate, c.agora.dia)}` : ' logo';
    const perde = c.desconto.desiste ? 'O papel diz que é desistir da defesa' : (dela?.perde ?? 'Pode ser desistir da defesa. Pergunte antes');
    return { titulo: `${String(c.desconto.porcento).replace('.', ',')}% a menos para quem paga${ate}`, detalhe: perde, rotulo: 'Tem preço', tom: 'warn', fonte: dela };
  }
  if (!dela) return null;
  return {
    titulo: `${dela.porcento}% a menos para quem paga em ${dela.dias} dias`, detalhe: `${dela.perde}. É a regra da lei: confira no papel`, rotulo: 'Tem preço', tom: 'warn',
    fonte: { lei: `${dela.lei}, lida em ${dataNaTela(LEIS_LIDAS_EM)}`, link: dela.link },
  };
}

/** A caixa eletrônica do Ministério do Trabalho: o aviso vale como lido em 15 dias, mesmo fechado. */
export function aCaixaDoMinisterio(c: Caso): string | null {
  if (c.orgao !== 'trabalho' || !c.caixaDia || c.entregueDia || c.encerradoDia) return null;
  const hoje = c.agora.dia;
  const lido = valeComoLido(c.caixaDia);
  const entrou = `O aviso entrou em ${diaComSemana(c.caixaDia, hoje)}`;
  if (c.recebidoDia && c.recebidoDia < lido) return `${entrou} e foi aberto em ${diaComSemana(c.recebidoDia, hoje)}. Depois de 15 dias, em ${diaComSemana(lido, hoje)}, valeria como lido mesmo fechado.`;
  return `${entrou}. Depois de 15 dias, em ${diaComSemana(lido, hoje)}, ele vale como lido mesmo fechado: é desse dia que o prazo conta.`;
}

/**
 * O recado a quem responde: o que chegou, quando, e as duas datas. Só fatos: nem o que o papel aponta, nem o valor, nem uma opinião sobre a multa. Quem
 * manda é a pessoa, com o papel junto.
 */
export function recadoParaQuemResponde(c: Caso): string {
  const hoje = c.agora.dia;
  const oPapel = `${NOME_DO_TIPO[c.tipo]}${c.numero ? ` nº ${c.numero}` : ''}${c.recebidoDia ? `, recebido em ${emQue({ dia: c.recebidoDia, hora: c.recebidoHora }, hoje)}` : ''}`;
  const chegou = `Chegou um papel de fiscal na ${c.loja}. ${nomeDoOrgao(c)}: ${oPapel}.`;
  if (!c.ultimo || !c.seguro) return `${chegou} ${c.prazo === 'sem' ? 'Ele não diz prazo' : 'Ainda não confirmei o prazo'}. Posso mandar o papel?`;
  const p = c.prazo;
  const escrito = p && p !== 'sem' ? ('ate' in p ? '' : ` O prazo escrito é de ${quantoTempo(p.quantos, p.unidade)}.`) : '';
  const { ultimo } = osDois(c);
  return `${chegou}${escrito} Pela minha conta, o ${ultimo.toLowerCase()} é ${emQue(c.ultimo, hoje)}${passou(c.seguro, c.agora) ? '' : `, e quero deixar tudo com você até ${emQue(c.seguro, hoje)}`}. Posso mandar o papel?`;
}

// ── a parte da loja ────────────────────────────────────────────────────────────────────────────────────────

export interface PontoDito { texto: string; ate: string | null; feitoDia: string | null; comFoto: boolean; com: string | null }
/** "Até sexta, 09/04", "Até hoje", "Era até quarta, 07/04"; feito, "Com foto" ou "Sem foto". */
export function rotuloDoPonto(p: PontoDito, hoje: string): { texto: string; tom: Tom } {
  if (p.feitoDia) return p.comFoto ? { texto: 'Com foto', tom: 'ok' } : { texto: 'Sem foto', tom: 'neu' };
  if (!p.ate) return { texto: 'Falta arrumar', tom: 'warn' };
  if (p.ate < hoje) return { texto: `Era até ${diaComSemana(p.ate, hoje)}`, tom: 'crit' };
  return { texto: p.ate === hoje ? 'Até hoje' : `Até ${diaComSemana(p.ate, hoje)}`, tom: 'warn' };
}
export const detalheDoPonto = (p: PontoDito, hoje: string): string => (p.feitoDia ? `Feito em ${diaCurto(p.feitoDia, hoje)}` : p.com ? `Com ${p.com}` : 'Com quem cuida da loja');

/** A faixa do gerente: o papel não é dele, a parte da loja é. */
export function faixaDoGerente(abertas: number, feitas: number): Faixa {
  return {
    tom: 'info', titulo: 'O papel do fiscal fica com o presidente',
    texto: abertas + feitas ? `Aqui está a sua parte: ${plural(abertas, 'coisa aberta', 'coisas abertas')} e ${plural(feitas, 'feita', 'feitas')}.` : 'Quando houver alguma coisa para arrumar, ela aparece aqui.',
  };
}
/** Na lista de visitas do gerente. */
export const visitaDoGerente = (v: { dia: string; pelaCaixa: boolean }, hoje: string): string => `${v.pelaCaixa ? 'Pela caixa eletrônica, em' : 'Em'} ${diaCurto(v.dia, hoje)}`;

export const NOME_DO_CHIP: Record<Situacao, Tom> = { urgente: 'crit', corre: 'warn', espera: 'info', fim: 'neu' };
/** O dia em que o caso acabou, para a lista. */
export const acabouEm = (c: Caso): string => fimDe(c);
