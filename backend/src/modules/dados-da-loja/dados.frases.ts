import { reais as reaisSemCifrao } from '../../common/documento-por-foto';
import { fusoValido } from '../../common/dia-util';
import { diaDaSemana, diasEntre } from '../perfil-cliente/calendario-regra';
import type { EventoLido } from './dados.comum';
import {
  DIAS_DA_LEI, ERROS_DA_COPIA, EventoDoPrazo, Fecho, NOME_DE_POR_ONDE, NOME_DO_QUE_QUER, Quem, Quer, diaDoPrazo, levouDias, parteDaLoja, precisaConferir,
} from './dados.regras';
import type { Contagem, ContagemDaEquipe } from './o-que-tem';
import { APAGAR_A_FICHA, Desfecho, OndeFicou, PedidoComConta, PedidoLido, paraAConta } from './pedido-lido';

// OS TEXTOS DO PEDIDO DE DADOS (CD1; protótipo `mockups/regem-dados-da-loja.html`): a faixa, quem é, o prazo, o que sai e o que fica, o que
// aconteceu e a resposta pronta. Funções puras: o serviço lê o banco, a tela e o aviso só mostram o que sai daqui.
//
// O que NUNCA se diz (um teste varre a área): que "não foi nada", que a pessoa pode mandar foto de documento, e o nome de quem pediu num
// aviso. Da pessoa se fala sem supor se é ela ou ele.

export type Tom = 'crit' | 'warn' | 'info' | 'ok' | 'neu';
export interface Faixa { tom: Tom; titulo: string; texto: string }
export interface Item { titulo: string; detalhe: string; tom: Tom; destino: string }

// ── datas, horas e números ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "19/05", com o ano quando não é o de `hoje`. */
export const diaCurto = (iso: string, hoje: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}${iso.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${iso.slice(0, 4)}`}`;
/** "18/05/2027", com o ano sempre: a data que fica no papel. */
export const dataInteira = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** "quarta, 19/05". */
export const diaComSemana = (iso: string, hoje: string): string => `${SEMANA[diaDaSemana(iso)]}, ${diaCurto(iso, hoje)}`;
/** Um "hoje" que nunca é o de ninguém: com ele, as datas de um papel que se guarda saem sempre com o ano. */
export const COM_O_ANO = '0000-01-01';
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
/** "1.204". */
export const mil = (n: number): string => n.toLocaleString('pt-BR');
/** "há 5 dias", "hoje", "amanhã", "em 6 dias". */
export function quandoCai(dia: string, hoje: string): string {
  const n = diasEntre(hoje, dia);
  return n < 0 ? `há ${plural(-n, 'dia', 'dias')}` : n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
}
/** "20h", "20h30". */
export const horaCurta = (h: string): string => {
  const [a, b] = h.split(':');
  return `${Number(a)}h${b === '00' ? '' : b}`;
};
export const reais = (centavos: number): string => `R$ ${reaisSemCifrao(centavos)}`;
export const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
export const primeiroNome = (t: string | null | undefined): string => String(t ?? '').trim().split(/\s+/)[0] ?? '';
/** "a, b e c". */
export const junta = (l: readonly string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
/** O dia e a hora de um instante, no relógio da loja. */
export function naLoja(em: Date, fuso: string | null): { dia: string; hora: string } {
  const timeZone = fusoValido(fuso);
  return { dia: em.toLocaleDateString('en-CA', { timeZone }), hora: em.toLocaleTimeString('en-GB', { timeZone, hour12: false }).slice(0, 5) };
}
/** "19/05, 20:10": quando aconteceu, no relógio da loja. */
export function quandoFoi(em: Date, fuso: string | null, hoje: string): string {
  const { dia, hora } = naLoja(em, fuso);
  return `${diaCurto(dia, hoje)}, ${hora}`;
}
/** "agosto a abril", "abril"; com o ano quando atravessa um. Os meses vão como "AAAA-MM". */
export function deMesAMes(de: string, ate: string): string {
  const nome = (m: string) => MESES[Number(m.slice(5, 7)) - 1];
  if (de === ate) return nome(de);
  return de.slice(0, 4) === ate.slice(0, 4) ? `${nome(de)} a ${nome(ate)}` : `${nome(de)} de ${de.slice(0, 4)} a ${nome(ate)} de ${ate.slice(0, 4)}`;
}

// ── o pedido ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SEM_NOME: Record<Quem, string> = { cliente: 'Cliente', candidato: 'Candidato', equipe: 'Quem trabalhou na loja', outra: 'Outra pessoa' };
/** O nome na tela; depois que os dados saem, "Cliente nº 51". */
export const tituloDoPedido = (p: Pick<PedidoLido, 'nome' | 'quem' | 'numero'>): string => p.nome ?? `${SEM_NOME[p.quem]} nº ${p.numero}`;

/** O que a pessoa quer, como a lista mostra. */
export function oQueQuer(p: { quem: Quem; quer: Quer; gravadoOnde?: string | null }): string {
  if (p.quem === 'candidato' && p.quer === 'apagar') return APAGAR_A_FICHA;
  return p.quer === 'gravacao' && p.gravadoOnde ? `${NOME_DO_QUE_QUER.gravacao}: ${p.gravadoOnde}` : NOME_DO_QUE_QUER[p.quer];
}

/** "das 20h às 21h", "às 20h" ou nada. */
export const aHora = (p: Pick<PedidoLido, 'gravadoDe' | 'gravadoAte'>): string =>
  p.gravadoDe && p.gravadoAte ? `das ${horaCurta(p.gravadoDe)} às ${horaCurta(p.gravadoAte)}` : p.gravadoDe ? `às ${horaCurta(p.gravadoDe)}` : '';
/** "salão, das 20h às 21h". */
const oTrecho = (p: PedidoLido): string => [p.gravadoOnde, aHora(p)].filter(Boolean).join(', ');
/** "Câmera: salão. Sábado, 15/05, das 20h às 21h.": a gravação, nos diálogos. */
export const trechoDaGravacao = (p: PedidoComConta): string =>
  p.gravadoDia ? `${p.gravadoOnde ? `Câmera: ${p.gravadoOnde}. ` : ''}${maiuscula([diaComSemana(p.gravadoDia, p.hoje), aHora(p)].filter(Boolean).join(', '))}.` : '';

/** Quem fez, visto por quem olha: "Você", ou o primeiro nome. */
export const quemFez = (id: string | null, nome: string | null, eu: string): string => (id && id === eu ? 'Você' : primeiroNome(nome) || 'Alguém da equipe');

/** Quem anotou, ou a própria pessoa: "Pelo WhatsApp da loja", "Na loja, com Marina". */
export function porOndeChegou(p: PedidoLido, eu: string): string {
  const quem = p.criadoPor ? quemFez(p.criadoPor, p.criadoPorNome, eu) : '';
  return `${NOME_DE_POR_ONDE[p.porOnde]}${quem ? `, com ${quem === 'Você' ? 'você' : quem}` : ''}`;
}

export interface QuemE { estado: 'conferido' | 'falta' | 'nao_precisa'; texto: string }
/** "Quem é": como a loja soube, ou o que falta para saber (CD-4). */
export function quemE(p: PedidoComConta, eu: string, temCelular: boolean): QuemE {
  if (!precisaConferir(p.quer)) return { estado: 'nao_precisa', texto: 'A gravação não vai para quem pediu. Vai para a polícia ou a Justiça.' };
  const dia = p.provaDia ? diaComSemana(p.provaDia, p.hoje) : '';
  if (p.prova === 'codigo') return { estado: 'conferido', texto: `O código no telefone ${p.quem === 'candidato' ? 'da ficha' : 'do cadastro'} bateu em ${dia}.` };
  if (p.prova === 'documento') return { estado: 'conferido', texto: `${quemFez(p.provaPor, p.provaPorNome, eu)} viu o documento, na loja, em ${dia}. Sem foto.` };
  if (p.feitoDia) return { estado: 'nao_precisa', texto: 'Por este pedido, ninguém conferiu quem é.' };
  const vejam = 'veja o documento, na loja, sem tirar foto';
  if (p.recusouDia) return { estado: 'falta', texto: `Em ${diaComSemana(p.recusouDia, p.hoje)}, o documento não bateu, ou a pessoa não quis mostrar. Nada sai até alguém conferir.` };
  return { estado: 'falta', texto: temCelular ? `Mande um código ao telefone do cadastro, ou ${vejam}.` : `${maiuscula(vejam)}.` };
}

/** O que basta saber de um pedido para dizer o que falta nele: a tela e o aviso do Mister usam a mesma frase (V74). */
export type OQueFaltaSaber = Parameters<typeof paraAConta>[0] & Pick<PedidoComConta, 'quem' | 'ligado'>;
/** O que ainda falta, numa frase curta: "Falta conferir quem é". */
export function oQueFalta(p: OQueFaltaSaber): string {
  const falta = parteDaLoja(paraAConta(p));
  if (falta) return falta === 'gravacao' ? 'Falta separar a gravação' : 'Falta conferir quem é';
  if (p.quer === 'gravacao') return 'Falta entregar a gravação';
  if (soResponder(p)) return 'Falta responder';
  return { apagar: 'Falta apagar', copia: 'Falta entregar a cópia', corrigir: 'Falta corrigir' }[p.quer];
}
/** Conferido, mas sem o que apagar nem copiar: o presidente responde e fecha. */
const soResponder = (p: Pick<PedidoComConta, 'ligado' | 'quem' | 'quer'>): boolean => !p.ligado || (p.quem === 'equipe' && p.quer === 'apagar');

/** O que falta e até quando: a linha de "O que pede você". Passou do dia seguro: vale o último. */
export function oQuePede(p: PedidoComConta): string {
  const falta = parteDaLoja(paraAConta(p));
  const passou = p.situacao === 'passou';
  if (p.semPrazo) return 'A gravação está separada. Só sai para a polícia ou a Justiça';
  if (p.ultimo < p.hoje) return p.quer === 'gravacao' ? `${oQueFalta(p)}. O gravador já apagou em ${diaComSemana(p.ultimo, p.hoje)}` : `${oQueFalta(p)}. O último dia foi ${diaComSemana(p.ultimo, p.hoje)}`;
  const ate = diaComSemana(passou ? p.ultimo : p.seguro, p.hoje);
  if (falta || passou) return `${oQueFalta(p)}. Até ${ate}`;
  const pronto = soResponder(p) ? 'responder' : { apagar: 'apagar', copia: 'entregar a cópia', corrigir: 'corrigir' }[p.quer];
  return `Pronto para ${pronto}, até ${ate}`;
}

/** A frase de cada pedido na faixa "N pedidos passaram do dia seguro". */
export const passouDoDia = (p: PedidoComConta): string =>
  `${tituloDoPedido(p)}: ${minuscula(oQueFalta(p))}. ${p.ultimo < p.hoje ? 'O último dia foi' : 'O último dia é'} ${diaComSemana(p.ultimo, p.hoje)}.`;

/** Embaixo da situação, na lista: "Em 9 dias", "O último é em 2 dias", "Dia seguro: amanhã". */
export function notaDaSituacao(p: Pick<PedidoComConta, 'situacao' | 'pediuDia' | 'feitoDia' | 'ultimo' | 'seguro' | 'hoje' | 'semPrazo'>): string {
  if (p.situacao === 'feito') {
    const n = levouDias({ dia: p.pediuDia, feitoDia: p.feitoDia }) ?? 0;
    return n ? `Em ${plural(n, 'dia', 'dias')}` : 'Na hora';
  }
  if (p.situacao === 'passou') return `${p.ultimo < p.hoje ? 'O último foi' : 'O último é'} ${quandoCai(p.ultimo, p.hoje)}`;
  return p.semPrazo ? 'Já está separada' : `Dia seguro: ${quandoCai(p.seguro, p.hoje)}`;
}

/** A faixa do alto da tela: quantos passaram do dia seguro, e o que falta em cada um. */
export function faixaDosQuePassaram(l: readonly PedidoComConta[]): Faixa | null {
  const passaram = l.filter((p) => p.situacao === 'passou');
  if (!passaram.length) return null;
  const mais = passaram.length - 3;
  const texto = passaram.slice(0, 3).map(passouDoDia).join(' ');
  return { tom: 'warn', titulo: `${plural(passaram.length, 'pedido passou', 'pedidos passaram')} do dia seguro`, texto: mais > 0 ? `${texto} E mais ${mais}.` : texto };
}

export interface NosProximosDias { id: string; dia: string; texto: string; qual: string; tom: Tom }
/** Uma linha de "Os próximos dias". */
export function nosProximosDias(e: EventoDoPrazo, p: PedidoComConta): NosProximosDias {
  const ultimo = e.qual === 'ultimo';
  return {
    id: p.id, dia: diaComSemana(e.dia, p.hoje), texto: [tituloDoPedido(p), p.loja].filter(Boolean).join(', '),
    qual: ultimo ? (p.quer === 'gravacao' ? 'O gravador apaga' : 'Último dia') : 'Dia seguro', tom: ultimo ? (e.faltam <= 2 ? 'crit' : 'neu') : e.faltam <= 1 ? 'warn' : 'neu',
  };
}

const DESFECHO: Record<Desfecho, string> = {
  apagado: 'Os dados saíram',
  dados_apagados: 'Os dados saíram por outro caminho: a pessoa excluiu a conta no cardápio, ou outro pedido dela foi atendido',
  copia_impressa: 'A cópia foi entregue, impressa, na loja',
  copia_link: 'A cópia foi entregue, num link com código',
  corrigido: 'Os dados foram corrigidos',
  gravacao_policia: 'A gravação foi entregue à polícia',
  gravacao_justica: 'A gravação foi entregue à Justiça',
  gravacao_apagou: 'O gravador apagou antes de alguém pedir a gravação',
  respondido: 'A pessoa foi respondida',
  desistiu: 'A pessoa desistiu do pedido',
  nao_era: 'Quem pediu não era a pessoa',
};
export const comoAcabou = (d: Desfecho): string => DESFECHO[d];
/** Os jeitos de fechar, como o diálogo pergunta. */
export const NOME_DO_FECHO: Record<Fecho, string> = {
  corrigido: 'Já corrigi os dados', respondido: 'Já respondi à pessoa', gravacao_apagou: 'O gravador já apagou a gravação', desistiu: 'A pessoa desistiu do pedido', nao_era: 'Não era a pessoa',
};

/** A faixa do alto da gaveta. */
export function topoDoPedido(p: PedidoComConta): Faixa {
  if (p.situacao === 'feito') {
    const n = levouDias({ dia: p.pediuDia, feitoDia: p.feitoDia }) ?? 0;
    const saiu = p.desfecho === 'apagado' || p.desfecho === 'dados_apagados';
    return { tom: 'ok', titulo: n ? `Feito em ${plural(n, 'dia', 'dias')}` : 'Feito na hora', texto: `${DESFECHO[p.desfecho as Desfecho]}. A prova ficou guardada${saiu ? ', sem os dados da pessoa' : ''}.` };
  }
  const ultimo = diaComSemana(p.ultimo, p.hoje);
  const seguro = diaComSemana(p.seguro, p.hoje);
  if (p.quer === 'gravacao') {
    if (p.semPrazo) return { tom: 'info', titulo: 'A gravação está separada', texto: `Ela só sai para a polícia ou a Justiça, com o pedido na mão.${p.ultimo < p.hoje ? ` No gravador, ela já foi apagada, em ${ultimo}.` : ''}` };
    if (p.ultimo < p.hoje) return { tom: 'crit', titulo: 'O gravador já apagou', texto: `Foi em ${ultimo}, e ninguém separou o trecho.` };
    return { tom: p.situacao === 'passou' ? 'warn' : 'info', titulo: 'Esperando a loja separar o trecho', texto: `O gravador apaga em ${ultimo}.` };
  }
  const n = diaDoPrazo(p.pediuDia, p.hoje);
  if (p.ultimo < p.hoje) return { tom: 'crit', titulo: 'O prazo da lei acabou', texto: `Foi em ${ultimo}, ${quandoCai(p.ultimo, p.hoje)}. ${oQueFalta(p)}.` };
  if (p.situacao === 'passou') return { tom: 'warn', titulo: 'O dia seguro passou', texto: `O último é ${ultimo}. Hoje é o dia ${n} de ${DIAS_DA_LEI}.` };
  const datas = `O dia seguro é ${seguro}. O último é ${ultimo}.`;
  if (p.situacao === 'loja') return { tom: 'info', titulo: 'Falta conferir quem é', texto: datas };
  const pronto = soResponder(p) ? 'responder' : { apagar: 'apagar', copia: 'entregar a cópia', corrigir: 'corrigir' }[p.quer];
  return { tom: 'info', titulo: `Pronto para você ${pronto}`, texto: datas };
}

export interface LinhaDeDados { rotulo: string; valor: string; nota?: string }
/** "O pedido": quem, o que quer, quando e por onde. */
export function oPedido(p: PedidoComConta, eu: string): LinhaDeDados[] {
  return [
    { rotulo: 'Quem', valor: [SEM_NOME[p.quem], p.loja].filter(Boolean).join(', ') },
    { rotulo: 'Quer', valor: oQueQuer(p) },
    { rotulo: 'Pediu em', valor: `${diaComSemana(p.pediuDia, p.hoje)}${p.pediuHora ? `, às ${p.pediuHora}` : ''}` },
    { rotulo: 'Por onde', valor: porOndeChegou(p, eu) },
    { rotulo: 'Número', valor: String(p.numero) },
  ];
}

/** "O prazo": os 15 dias da lei, ou o gravador. Pedido feito não tem mais prazo. */
export function oPrazo(p: PedidoComConta, folga: number): LinhaDeDados[] {
  if (p.situacao === 'feito') return [];
  const seguro = diaComSemana(p.seguro, p.hoje);
  if (p.quer === 'gravacao') {
    return [
      { rotulo: 'Gravado em', valor: diaComSemana(p.gravadoDia as string, p.hoje) },
      { rotulo: 'O gravador guarda', valor: plural(p.guardaDias as number, 'dia', 'dias') },
      { rotulo: p.ultimo < p.hoje ? 'Apagou em' : 'Apaga em', valor: diaComSemana(p.ultimo, p.hoje) },
      p.semPrazo ? { rotulo: 'Separada em', valor: diaComSemana(p.separadoDia as string, p.hoje) } : { rotulo: 'Dia seguro', valor: seguro, nota: 'O último dia com gente no escritório antes disso' },
    ];
  }
  const puxado = diasEntre(p.seguro, p.ultimo) !== folga;
  return [
    { rotulo: 'A lei dá', valor: `${DIAS_DA_LEI} dias` },
    { rotulo: 'Último dia', valor: diaComSemana(p.ultimo, p.hoje) },
    { rotulo: 'Dia seguro', valor: seguro, nota: `${folga} dias antes${puxado ? ', sem cair em dia parado' : ''}` },
  ];
}

// ── a parte da gerência ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface ParteDaGerencia { tipo: 'documento' | 'gravacao'; titulo: string; texto: string }
/** O que a gerência faz neste pedido (CD-13): ver o documento, ou separar o trecho. O nome só vai quando ela precisa atender a pessoa. */
export function parteDaGerencia(p: PedidoComConta): ParteDaGerencia | null {
  const falta = parteDaLoja(paraAConta(p));
  if (!falta) return null;
  const dia = p.seguro >= p.hoje ? p.seguro : p.ultimo;
  const ate = dia >= p.hoje ? `Até ${diaComSemana(dia, p.hoje)}` : `O último dia foi ${diaComSemana(dia, p.hoje)}`;
  if (falta === 'documento') return { tipo: falta, titulo: `Ver o documento: ${tituloDoPedido(p)}`, texto: `Na loja, sem tirar foto. ${ate}` };
  const trecho = oTrecho(p);
  return { tipo: falta, titulo: `Separar a gravação de ${diaComSemana(p.gravadoDia as string, p.hoje)}`, texto: `${trecho ? `${maiuscula(trecho)}. ` : ''}${ate}` };
}
const POR_ONDE_CURTO: Record<PedidoLido['porOnde'], string> = { whatsapp: 'pelo WhatsApp', loja: 'na loja', telefone: 'por telefone', email: 'por e-mail' };
/** O pedido na lista da gerência: o nome só quando falta a parte dela; nos outros, só que ele existe e com quem está. */
export function pedidoParaAGerencia(p: PedidoComConta): { nome: string | null; titulo: string; texto: string; com: 'voce' | 'presidente' | 'feito' } {
  const minha = p.situacao !== 'feito' && !!parteDaLoja(paraAConta(p));
  const pediu = `Pediu em ${diaCurto(p.pediuDia, p.hoje)}`;
  if (minha) return { nome: p.nome, titulo: tituloDoPedido(p), texto: `${oQueQuer(p)}. ${pediu}`, com: 'voce' };
  const quem = { cliente: 'Um cliente', candidato: 'Um candidato', equipe: 'Alguém da equipe', outra: 'Outra pessoa' }[p.quem];
  return { nome: null, titulo: `${quem}, ${POR_ONDE_CURTO[p.porOnde]}`, texto: pediu, com: p.situacao === 'feito' ? 'feito' : 'presidente' };
}

// ── o que a loja tem ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const item = (titulo: string, detalhe: string, tom: Tom, destino: string): Item => ({ titulo, detalhe, tom, destino });

/**
 * As linhas de "O que sai e o que fica" (apagar) e de "O que vai na cópia". Só o que existe vira linha, e a quantidade é a que o servidor
 * contou. `feito`: a mesma lista depois, pela contagem que ficou na prova.
 */
/** A loja decide uma vez por pessoa e por loja: com mais de uma loja, há mais de uma decisão. */
const decisaoDaRetirada = (c: Contagem): string => (c.decisaoRetirada > 1 ? `${c.decisaoRetirada} decisões sobre a retirada` : 'Decisão sobre a retirada');

export function oQueSai(c: Contagem, daVagaPrimeiro: boolean, feito = false): Item[] {
  const apaga = feito ? 'Saiu' : 'Apaga';
  const semNome = feito ? 'Ficou sem o nome' : 'Sem o nome';
  const junto = feito ? 'Saiu junto' : 'Some junto';
  const fica = feito ? 'Ficou' : 'Fica';
  const ganhos = [c.pontos ? plural(c.pontos, 'ponto', 'pontos') : '', c.premios ? plural(c.premios, 'prêmio', 'prêmios') : ''].filter(Boolean).join(' e ');
  const cadastro: Item[] = [
    ...(c.cadastros ? [item(c.cadastros > 1 ? `${c.cadastros} cadastros com o mesmo telefone` : 'Cadastro', `Nome, telefone${c.enderecos ? ` e ${plural(c.enderecos, 'endereço', 'endereços')}` : ' e escolhas'}`, 'crit', apaga)] : []),
    ...(c.conversas ? [item('Conversas', 'No WhatsApp da loja', 'crit', apaga)] : []),
    ...(c.pedidos ? [item(plural(c.pedidos, 'pedido', 'pedidos'), `${c.pedidos === 1 ? 'Fica' : 'Ficam'} sem nome, telefone e endereço`, 'warn', semNome)] : []),
    ...(c.cashback ? [item('Cashback', `A pessoa ${feito ? 'perdeu' : 'perde'} ${reais(c.cashback)}`, 'warn', junto)] : []),
    ...(ganhos ? [item('Pontos e prêmios', ganhos, 'warn', junto)] : []),
    ...(c.avaliacoes ? [item(plural(c.avaliacoes, 'avaliação', 'avaliações'), 'A nota fica, sem o comentário', 'warn', semNome)] : []),
    ...(c.casos ? [item(`${plural(c.casos, 'caso', 'casos')} no Atendimento`, 'Sem o nome e sem a conversa', 'warn', semNome)] : []),
    // A conta e a decisão são o bloqueio de quem não busca o pedido: quem confirma precisa saber que ele acaba junto.
    ...(c.naoBuscadas ? [item(plural(c.naoBuscadas, 'retirada não buscada', 'retiradas não buscadas'), feito ? 'A conta voltou a zero' : 'A conta volta a zero, e o bloqueio por ela acaba', 'crit', apaga)] : []),
    ...(c.decisaoRetirada ? [item(decisaoDaRetirada(c), feito ? 'O que a loja decidiu deixou de valer' : 'O que a loja decidiu deixa de valer', 'crit', apaga)] : []),
    ...(c.notas ? [item(plural(c.notas, 'nota fiscal', 'notas fiscais'), 'A lei manda guardar por 5 anos', 'neu', fica)] : []),
    ...(c.semPromocao ? [item('Lista de quem não recebe promoção', 'É ela que garante que nenhuma promoção chega', 'neu', fica)] : []),
  ];
  const vaga: Item[] = [
    ...(c.fichas ? [item(c.fichas > 1 ? `${c.fichas} fichas de vaga` : 'Ficha da vaga', 'Nome, telefone e respostas', 'crit', apaga)] : []),
    ...(c.entrevistas ? [item('Conversa da entrevista', 'No WhatsApp da loja', 'crit', apaga)] : []),
    ...(c.talentos ? [item('Banco de talentos', 'Tinha aceitado receber aviso de vaga', 'crit', feito ? 'Saiu' : 'Sai')] : []),
    ...(c.decisoes ? [item('Decisão da vaga', 'Por 2 anos: é a prova de que ela foi justa', 'neu', fica)] : []),
  ];
  return daVagaPrimeiro ? [...vaga, ...cadastro] : [...cadastro, ...vaga];
}

/** O que vai na cópia de quem é cliente ou candidato. As mesmas contagens, com outro destino. */
export function oQueVai(c: Contagem, daVagaPrimeiro: boolean, feito = false): Item[] {
  const vai = feito ? 'Foi' : 'Vai';
  const ganhos = [c.cashback ? `${reais(c.cashback)} de cashback` : '', c.pontos ? plural(c.pontos, 'ponto', 'pontos') : '', c.premios ? plural(c.premios, 'prêmio', 'prêmios') : ''].filter(Boolean);
  const cadastro: Item[] = [
    ...(c.cadastros ? [item('Cadastro', c.enderecos ? plural(c.enderecos, 'endereço', 'endereços') : '', 'ok', vai)] : []),
    ...(c.pedidos ? [item(plural(c.pedidos, 'pedido', 'pedidos'), '', 'ok', vai)] : []),
    ...(c.notas ? [item(plural(c.notas, 'nota fiscal', 'notas fiscais'), '', 'ok', vai)] : []),
    ...(ganhos.length ? [item('Benefícios', ganhos.length < 2 ? ganhos[0] : `${ganhos.slice(0, -1).join(', ')} e ${ganhos[ganhos.length - 1]}`, 'ok', vai)] : []),
    ...(c.conversas ? [item('Conversas', 'No WhatsApp da loja', 'ok', vai)] : []),
    ...(c.avaliacoes ? [item(plural(c.avaliacoes, 'avaliação', 'avaliações'), '', 'ok', vai)] : []),
    ...(c.casos ? [item(`${plural(c.casos, 'caso', 'casos')} no Atendimento`, 'O assunto e como acabou', 'ok', vai)] : []),
    ...(c.naoBuscadas ? [item(plural(c.naoBuscadas, 'retirada não buscada', 'retiradas não buscadas'), '', 'ok', vai)] : []),
    ...(c.decisaoRetirada ? [item(decisaoDaRetirada(c), 'O que a loja decidiu, quando e por quê', 'ok', vai)] : []),
    ...(c.semPromocao ? [item('Lista de quem não recebe promoção', 'O número está nela', 'ok', vai)] : []),
  ];
  const vaga: Item[] = [
    ...(c.fichas ? [item(c.fichas > 1 ? `${c.fichas} fichas de vaga` : 'Ficha da vaga', 'As respostas, a experiência e os cursos', 'ok', vai)] : []),
    ...(c.talentos ? [item('Banco de talentos', 'Tinha aceitado receber aviso de vaga', 'ok', vai)] : []),
    ...(c.decisoes ? [item('Decisão da vaga', '', 'ok', vai)] : []),
  ];
  return daVagaPrimeiro ? [...vaga, ...cadastro] : [...cadastro, ...vaga];
}

/** Quem trabalha ou trabalhou na loja: o que vai na cópia, ou por que nada sai a pedido. `contador`: o primeiro nome de quem faz a contabilidade. */
export function daEquipe(c: ContagemDaEquipe, quer: 'copia' | 'outro', contador: string | null, feito = false): Item[] {
  const [tom, destino]: [Tom, string] = quer === 'copia' ? ['ok', feito ? 'Foi' : 'Vai'] : ['neu', feito ? 'Ficou' : 'Fica'];
  const guardar = 'A lei manda guardar por 5 anos, e por mais 2 depois da saída';
  const prova = 'A loja prova com isso que cumpriu a norma. Sai sozinho, anos depois da saída';
  const comQuem = contador ?? 'a contabilidade';
  const periodo = c.pontoDe && c.pontoAte ? (c.pontoDe === c.pontoAte ? `Só ${deMesAMes(c.pontoDe, c.pontoAte)}` : `De ${deMesAMes(c.pontoDe, c.pontoAte)}`) : '';
  const copia = quer === 'copia';
  const semOTexto = c.contratos && c.semValores ? 'Sem o texto do contrato, que traz o salário' : '';
  return [
    item(c.contratos ? 'Cadastro e contrato' : 'Cadastro', copia ? semOTexto : guardar, tom, destino),
    ...(c.ferias ? [item('Férias e licença', copia ? '' : guardar, tom, destino)] : []),
    ...(c.marcacoes ? [item('Ponto', copia ? periodo : guardar, tom, destino)] : []),
    ...(c.recibos ? [item('Recibos de pagamento', copia ? plural(c.recibos, 'mês', 'meses') : guardar, tom, destino)] : []),
    ...(c.fotos ? [item('Fotos do ponto', copia ? 'Só as dos últimos 90 dias. As outras já saíram' : 'Cada uma sai sozinha, 90 dias depois', tom, destino)] : []),
    ...(c.treinos || c.entregas || c.nomeacoes ? [item('Treinos e equipamento de proteção', copia ? '' : prova, tom, destino)] : []),
    ...(c.acidentes ? [item('Acidentes de trabalho', copia ? 'O que a loja anotou. O papel do médico não está no Regem' : prova, tom, destino)] : []),
    c.exames
      ? item('Exames', copia ? `O dia e o tipo. O papel de cada um está com ${comQuem}` : prova, tom, destino)
      : item('Exames', `O Regem não guarda. Estão com ${comQuem}`, 'info', 'Com a contabilidade'),
    // O que a gerência não vê não vai na cópia que ela pediu: o presidente entrega (DP-4).
    ...(copia && c.semValores ? [item(c.semAcidentes ? 'Salário, proteção e acidente de trabalho' : 'Salário e proteção', 'Quem anotou o pedido foi a gerência. Se a pessoa quiser, é você quem entrega', 'info', 'Fica de fora')] : []),
    ...(copia && c.comprovantes ? [item('Comprovante da rescisão', 'A cópia diz que ele existe. A pessoa vê na loja', 'info', 'Na loja')] : []),
    ...(copia && c.escalas ? [item('Nome de colega', 'Aparece na escala. Sai coberto', 'neu', 'Fica de fora')] : []),
  ];
}

/** A gravação: o trecho e o cadastro de quem pediu, que não muda. */
export function daGravacao(p: PedidoComConta): Item[] {
  const quando = maiuscula([diaComSemana(p.gravadoDia as string, p.hoje), aHora(p)].filter(Boolean).join(', '));
  const [tom, destino]: [Tom, string] =
    p.desfecho === 'gravacao_policia' || p.desfecho === 'gravacao_justica' ? ['ok', 'Entregue']
      : p.separadoDia ? ['ok', 'Separada']
        : p.desfecho === 'gravacao_apagou' || p.ultimo < p.hoje ? ['crit', 'O gravador apagou'] : p.feitoDia ? ['neu', 'Não foi separada'] : ['warn', 'Falta separar'];
  return [
    item(p.gravadoOnde ? `Câmera: ${p.gravadoOnde}` : 'Câmera', quando, tom, destino),
    p.ligado ? item('Cadastro', 'Não muda com este pedido', 'neu', 'Fica') : item('Cadastro', 'Nenhum ligado a este pedido', 'neu', 'Nada'),
  ];
}
export const SEM_CADASTRO: Item = item('Cadastro', 'Nenhum ligado a este pedido', 'neu', 'Nada');

/** Onde se corrige cada coisa: o nome, no próprio "Já corrigi"; o resto, onde ele nasceu. Quem trabalha na loja, no cadastro dele. */
export function ondeCorrige(c: Contagem | null, equipe: boolean): Item[] {
  if (equipe) return [item('Cadastro', 'O nome, o CPF e o nascimento', 'info', 'Em Cadastros › Colaboradores')];
  if (!c?.cadastros && !c?.fichas) return [];
  return [
    item('Nome', 'Escreva o certo em "Já corrigi"', 'info', 'Aqui'),
    ...(c.enderecos ? [item(plural(c.enderecos, 'endereço', 'endereços'), 'A pessoa tira o errado e põe o certo, em "Sua conta"', 'info', 'No cardápio')] : []),
    ...(c.fichas ? [item('Ficha da vaga', 'Mandar de novo, com o mesmo WhatsApp, atualiza a que está aqui', 'info', 'Na página de vagas')] : []),
  ];
}

export const TITULO_DA_LISTA: Record<Quer, string> = {
  apagar: 'O que sai e o que fica', copia: 'O que vai na cópia', corrigir: 'Onde corrigir', gravacao: 'A gravação', promocao: 'O que mudou',
};

/** O pedido em andamento segura tudo: por que o "Apagar" espera. */
export function seguraPeloPedido(numeros: readonly (number | null)[]): string | null {
  if (!numeros.length) return null;
  return `${numeros.length === 1 ? (numeros[0] == null ? 'Um pedido está' : `O pedido nº ${numeros[0]} está`) : `${numeros.length} pedidos estão`} em andamento. Os dados só saem depois da entrega.`;
}

/** Quem passou mal pode cobrar a loja depois. `ultimo`: o dia do caso mais novo, no relógio da loja. */
export function antesDeApagarASaude(quantos: number, ultimo: string, hoje: string): string | null {
  if (!quantos) return null;
  const quando = diaCurto(ultimo, hoje);
  return [
    quantos === 1 ? `Em ${quando}, esta pessoa disse que passou mal.` : `Esta pessoa disse ${quantos} vezes que passou mal, a última em ${quando}.`,
    'Apagar tira também o que ela contou, e é com isso que a loja se defende se ela for à Justiça ou se a Vigilância perguntar.',
    'A lei deixa guardar o que serve para essa defesa: fale com o advogado antes.',
  ].join(' ');
}

// ── o que aconteceu ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const ONDE_FICOU: Record<OndeFicou, string> = { pendrive: 'num pendrive, no cofre', computador: 'no computador da loja, numa pasta com senha' };

/** A frase de um evento, para quem está olhando. */
export function fraseDoEvento(e: EventoLido, eu: string): string {
  const quem = quemFez(e.porId, e.porNome, eu);
  const pessoa = !e.porId;
  const d = e.detalhe ?? {};
  switch (e.tipo) {
    case 'pediu': return pessoa ? 'A pessoa pediu pela conversa' : `${quem} anotou o pedido`;
    case 'achou_cadastro': return d.como === 'escolha' ? `${quem} ligou o cadastro ao pedido` : 'Achei o cadastro pelo telefone';
    case 'codigo_mandado': return pessoa ? 'Mandei o código ao telefone do cadastro' : `${quem} mandou o código ao telefone do cadastro`;
    case 'codigo_nao_saiu': return 'O código não saiu pelo WhatsApp';
    case 'codigo_errado': return 'O código digitado não bateu';
    case 'codigo_fechou': return 'Três códigos errados: esse não vale mais';
    case 'conferiu': return d.como === 'documento' ? `${quem} viu o documento, na loja` : 'O código bateu';
    case 'nao_conferiu': return `${quem} pediu o documento: não bateu, ou a pessoa não quis mostrar`;
    case 'lembrou': return `${quem} lembrou a gerência`;
    case 'separou': return `${quem} separou a gravação${d.onde in ONDE_FICOU ? `, ${ONDE_FICOU[d.onde as OndeFicou]}` : ''}`;
    case 'cashback_avisado': return d.foi === false ? 'O aviso do cashback não saiu pelo WhatsApp da loja' : `${quem} avisou do cashback`;
    case 'copia_pronta': return d.como === 'link' ? `${quem} gerou a cópia, num link com código` : `${quem} gerou a cópia, para entregar na loja`;
    case 'copia_aberta': return 'A pessoa abriu a cópia';
    case 'copia_venceu': return d.como === 'erros' ? `${ERROS_DA_COPIA} códigos errados na página da cópia: o link não abre mais, e o arquivo saiu` : 'O prazo da cópia venceu, e o arquivo saiu';
    case 'respondeu': return d.foi === false ? 'A resposta não saiu pelo WhatsApp da loja' : 'A resposta foi, pelo WhatsApp da loja';
    case 'fechou': return `${quem}: ${minuscula(DESFECHO[d.como as Desfecho] ?? 'o pedido foi fechado')}`;
  }
}

// ── a resposta pronta ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** O texto para o presidente copiar e mandar de onde a pessoa falou com a loja (CD-10 e CD-4). `null`: não há o que responder. */
export function respostaPronta(p: PedidoComConta, assinatura: string, temCelular: boolean, cashback = 0): string | null {
  if (p.situacao === 'feito') return null;
  const oi = p.nome ? `Oi, ${primeiroNome(p.nome)}.` : 'Oi.';
  const partes = (...t: string[]) => [oi, ...t, assinatura].filter(Boolean).join('\n\n');
  if (p.quer === 'gravacao') {
    const dia = diaComSemana(p.gravadoDia as string, p.hoje);
    if (!p.separadoDia && p.ultimo < p.hoje) return partes(`O nosso gravador guarda as imagens por ${plural(p.guardaDias as number, 'dia', 'dias')}, e as de ${dia} já saíram. Não temos mais essa gravação.`);
    const trecho = oTrecho(p);
    return partes(
      `${p.separadoDia ? `A gravação de ${dia} está guardada.` : `Pedimos à loja para guardar a gravação de ${dia}.`} Nela aparecem outras pessoas, por isso entregamos só à polícia ou à Justiça.`,
      `Faça o boletim de ocorrência e diga que a loja tem a gravação${trecho ? ` (${trecho})` : ''}. Quando a polícia pedir, nós entregamos.`,
    );
  }
  if (!p.prova) {
    return partes(
      `Recebemos o seu pedido em ${diaCurto(p.pediuDia, p.hoje)}. Para os seus dados irem só para você, precisamos conferir quem é.`,
      `Passe na loja com um documento com foto. Ninguém tira foto dele nem anota o número.${temCelular ? ' Se preferir, avise, e mandamos um código ao telefone do seu cadastro.' : ''}`,
    );
  }
  if (p.quem === 'equipe' && p.quer === 'apagar') {
    return partes(
      'O contrato, o ponto e os recibos de quem trabalhou aqui não saem: a lei manda guardar por 5 anos, e por mais 2 depois da saída. Eles ficam só para isso.',
      'Se quiser, entregamos uma cópia de tudo.',
    );
  }
  if (!p.ligado) return partes('Procuramos com o que você nos passou, e a loja não tem cadastro seu. Se você usou outro telefone, escreva qual foi.');
  if (p.quer === 'apagar' && cashback > 0) return avisoDoCashback(p.nome, cashback);
  return p.quer === 'corrigir' ? partes('Recebemos o seu pedido de correção. Escreva o que está errado e como é o certo.') : null;
}

/** O aviso do cashback que vai sumir (CD-2). O presidente muda o texto antes de mandar. */
export const avisoDoCashback = (nome: string | null, centavos: number): string =>
  `Oi${nome ? `, ${primeiroNome(nome)}` : ''}! Os seus dados estão prontos para sair.\n\nVocê tem ${reais(centavos)} de cashback, e ele some junto. Quer usar antes ou pode apagar assim mesmo?`;

/** O que o "Apagar" diz antes: como a pessoa fica sabendo. O telefone que o código provou recebe a resposta; sem isso, o presidente a manda. */
export const comoRecebeAResposta = (peloCodigo: boolean): string =>
  peloCodigo ? 'A pessoa recebe a resposta no WhatsApp.' : 'Depois, copie a resposta e mande de onde a pessoa falou com você.';

/** A resposta depois do apagar: o que saiu, o que ficou e por quê, e o número para falar disso com a loja. */
export function respostaDepoisDeApagar(nome: string | null, numero: number, c: Contagem, assinatura: string): string {
  return [
    `Oi${nome ? `, ${primeiroNome(nome)}` : ''}. Os seus dados saíram do nosso cadastro${c.pedidos ? ', e os seus pedidos ficaram sem o seu nome, o seu telefone e o seu endereço' : ''}.`,
    c.notas ? `Ficou só o que a lei manda guardar: ${c.notas === 1 ? 'a nota fiscal da sua compra' : 'as notas fiscais das suas compras'}, por 5 anos.` : '',
    c.decisoes ? 'A decisão sobre a sua vaga fica por 2 anos: é a prova de que ela foi justa.' : '',
    c.semPromocao ? 'O seu número segue na lista de quem não recebe promoção: é ela que garante que nenhuma chega.' : '',
    `O número do seu pedido é ${numero}. Com ele, a loja acha a prova do que foi feito.`,
    assinatura,
  ].filter(Boolean).join('\n\n');
}

// ── a cópia ──────────────────────────────────────────────────────────────────────────────────────
/** A primeira linha da cópia: de onde os dados vieram e para que servem. */
export const DE_ONDE_VEM =
  'Os dados vieram de você: dos seus pedidos, do cardápio, das mensagens e da ficha da vaga. A loja usa para preparar e entregar o pedido, emitir a nota e responder a você.';
export const DE_ONDE_VEM_DA_EQUIPE = 'Os dados vieram da sua admissão, do ponto, da escala e do que a loja anotou do contrato, das férias, dos exames e dos treinos. A loja usa para registrar o trabalho, pagar, cuidar dos prazos e da segurança.';
/** A mensagem com o link, para o presidente copiar e mandar. O código não vai nela. */
export const textoDoLink = (nome: string | null, url: string, ate: string, assinatura: string): string =>
  [
    nome ? `Oi, ${primeiroNome(nome)}.` : 'Oi.', `A cópia dos seus dados está neste link:\n${url}`, `Ela abre com um código, que vai por outro caminho, e vale até ${ate}.`, assinatura,
  ].filter(Boolean).join('\n\n');
/** Quantas fotos do ponto foram na cópia, quando não foram todas. */
export const quantasFotos = (foram: number, de: number): string =>
  foram ? `${foram === 1 ? 'Vai 1 foto' : `Vão ${foram} fotos`}, de ${de}. As outras, peça para ver na loja.` : 'As fotos não couberam aqui. Peça para ver na loja.';

/** "Paulo, Loja Centro": quem assina a resposta. */
export const assinaturaDe = (nome: string | null, loja: string | null): string => [primeiroNome(nome), loja].filter(Boolean).join(', ');
