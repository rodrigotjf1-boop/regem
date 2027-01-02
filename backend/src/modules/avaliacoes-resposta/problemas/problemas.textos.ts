import { temOferta, temValor } from '../../../common/resposta-publica';
import { diaCurto } from '../avaliacoes.comum';
import { diasEntre, prazoDaLei, type Limites, type MotivoDoProblema, type NaoCabe, type PorQueNao, type SituacaoDoProblema } from './problemas.regras';

// O QUE SE DIZ DE QUEM TEVE PROBLEMA (RC3 e RC4; protótipo `mockups/regem-avaliacoes-e-clientes.html`). Puro: a tela, a mensagem e o Mister
// dizem a mesma frase. O texto do cliente não entra em nenhuma: ele é lido ao lado, nunca repetido (o registro do mês vai para fora da loja).

export type Tom = 'crit' | 'warn' | 'info' | 'ok';
export interface Topo {
  tom: Tom;
  titulo: string;
  texto: string;
}

/** "R$ 14,00", sem quebrar a linha entre o sinal e o número. */
export const emReais = (centavos: number): string => `R$\u00a0${(centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
const minuscula = (t: string): string => (/^\p{Lu}(?:\p{Ll}|\s)/u.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const juntar = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

// ─── o que aconteceu ─────────────────────────────────────────────────────

export interface OQueHouve {
  motivo: MotivoDoProblema | null;
  confirmado: boolean;
  /** Minutos depois do combinado. */
  atraso: number | null;
  /** O que a equipe marcou no caso. */
  produtos: readonly string[];
}
/** O que aconteceu, numa frase. Enquanto ninguém confirmou, quem diz é o cliente. */
export function oQueHouve(p: OQueHouve): string {
  const o = juntar(p.produtos.slice(0, 3).map(minuscula));
  const certo: Record<MotivoDoProblema, string> = {
    atraso: p.atraso ? `O pedido chegou ${plural(p.atraso, 'minuto', 'minutos')} atrasado` : 'O pedido chegou atrasado',
    faltou: o ? `Faltou ${o}` : 'Faltou algo no pedido',
    errado: o ? `Veio trocado: ${o}` : 'Veio algo trocado',
    murcha: 'A batata chegou murcha',
    frio: o ? `Chegou frio: ${o}` : 'O pedido chegou frio',
    embalagem: 'A embalagem chegou aberta ou derramou',
    entregador: 'Houve um problema na entrega',
    cobranca: 'Houve um erro na cobrança',
  };
  const dito: Record<MotivoDoProblema, string> = {
    atraso: 'O cliente diz que demorou', faltou: 'O cliente diz que faltou algo', errado: 'O cliente diz que veio trocado', murcha: 'O cliente diz que a batata veio murcha',
    frio: 'O cliente diz que chegou frio', embalagem: 'O cliente reclamou da embalagem', entregador: 'O cliente reclamou da entrega', cobranca: 'O cliente reclamou da cobrança',
  };
  if (!p.motivo) return 'O cliente reclamou do pedido';
  return p.confirmado ? certo[p.motivo] : dito[p.motivo];
}

// ─── a mensagem ───────────────────────────────────────────────────────────

/** O primeiro nome, para a saudação. O que não parece nome ("Cliente", um número) fica de fora. */
export function primeiroNome(nome: string | null | undefined): string {
  const p = String(nome ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^\p{L}[\p{L}'-]{1,24}$/u.test(p) || /^(?:cliente|consumidor|visitante|teste|sr|sra|dona?)$/i.test(p)) return '';
  return p[0].toUpperCase() + (p === p.toUpperCase() ? p.slice(1).toLowerCase() : p.slice(1));
}

/** O que a loja reconhece, numa frase: é ela que vai na mensagem livre e no modelo da Meta. */
export function oQueReconhece(p: OQueHouve & { saiuCerto: boolean }): string {
  if (p.saiuCerto) return 'Conferimos com a cozinha, e ele saiu completo.';
  const o = juntar(p.produtos.slice(0, 3).map(minuscula));
  const houve: Record<MotivoDoProblema, string> = {
    atraso: p.atraso ? `O seu pedido chegou ${plural(p.atraso, 'minuto', 'minutos')} depois do combinado, e a culpa foi nossa.` : 'O seu pedido demorou mais do que o combinado, e a culpa foi nossa.',
    faltou: o ? `O seu pedido saiu sem ${o}, e o erro foi nosso.` : 'O seu pedido saiu incompleto, e o erro foi nosso.',
    errado: 'O seu pedido saiu trocado, e o erro foi nosso.',
    murcha: 'A sua batata esperou demais para sair e chegou murcha.',
    frio: 'O seu pedido esperou demais e chegou frio.',
    embalagem: 'A embalagem do seu pedido não aguentou o caminho, e isso é com a gente.',
    entregador: 'A entrega do seu pedido não foi como devia, e isso é com a gente.',
    cobranca: 'Erramos na cobrança do seu pedido.',
  };
  return p.motivo ? houve[p.motivo] : 'O seu pedido não saiu como devia, e o erro foi nosso.';
}

const oi = (nome: string | null): string => `Oi${primeiroNome(nome) ? `, ${primeiroNome(nome)}` : ''}.`;
/** O pedido de desculpa, pronto para a pessoa ler antes. `saiuCerto`: a cozinha conferiu e o pedido saiu inteiro. */
export function mensagemDe(p: OQueHouve & { nome: string | null; saiuCerto: boolean }): string {
  if (p.saiuCerto) return `${oi(p.nome)} Conferi o seu pedido com a cozinha, e ele saiu completo. Sinto muito pelo susto. Se puder, me mande uma foto do que chegou, que eu olho de novo.`;
  return `${oi(p.nome)} ${oQueReconhece(p)} Desculpe.`;
}
/** Pedir a foto, com educação e sem duvidar de ninguém. */
export const pedidoDaFoto = (nome: string | null, pedido: string | null): string =>
  `${oi(nome)} Vi a sua mensagem${pedido ? ` sobre o pedido ${pedido}` : ''}, e quero resolver. Se puder, me mande uma foto do que chegou.`;

export const LETRAS_DA_MENSAGEM = { min: 10, max: 600 } as const;
/** Por que o texto da desculpa não pode sair como está, ou nulo. A tela, o envio e o Mister conferem por aqui. */
export function porQueNaoServe(texto: string): { motivo: 'curta' | 'comprida' | 'oferta'; diz: string } | null {
  const letras = Array.from(texto.trim()).length;
  if (letras < LETRAS_DA_MENSAGEM.min) return { motivo: 'curta', diz: 'Escreva um pouco mais: a mensagem está curta.' };
  if (letras > LETRAS_DA_MENSAGEM.max) return { motivo: 'comprida', diz: `A mensagem passou de ${LETRAS_DA_MENSAGEM.max} letras.` };
  // O que se promete no texto não passa pelo limite nem vira cupom: a pessoa ficaria esperando um brinde que não existe.
  if (temValor(texto) || temOferta(texto)) return { motivo: 'oferta', diz: 'Tire o valor e o brinde do texto: o que a loja dá entra em "Vai junto", com o cupom e a validade.' };
  return null;
}

/** A parte que o Regem escreve depois do texto da pessoa: o brinde, o código e até quando vale. Ela não se edita. */
export const fraseDoCupom = (o: { nome: string; valor: number; codigo: string; ate: string }): string =>
  `No próximo pedido, tem ${minuscula(o.nome)} por nossa conta: use o cupom ${o.codigo} no cardápio e saem ${emReais(o.valor)} do total. Vale até ${diaCurto(o.ate)}.`;
export const fraseDoPremio = (o: { nome: string; link: string; ate: string }): string => `Tem um presente para o seu próximo pedido (${o.nome}), que vale até ${diaCurto(o.ate)}: ${o.link}`;

// ─── o alto da gaveta e o porquê ────────────────────────────────────────────────

const NAO: Readonly<Record<PorQueNao, string>> = {
  falei: 'A loja já falou com a pessoa.',
  nao_foi_erro: 'A equipe conferiu: não foi erro da loja.',
  outro: 'A loja escolheu não mandar.',
  no_atendimento: 'O caso foi resolvido em Atendimento.',
  sair: 'Esta pessoa pediu para não receber mensagens. Se for preciso, fale por outro caminho.',
  sem_telefone: 'O pedido não tem o telefone da pessoa.',
  sem_whatsapp: 'O WhatsApp da loja não está ligado.',
  prazo: 'Passaram os 5 dias da resposta.',
};
export const porQueNaoVai = (p: PorQueNao): string => NAO[p];

export interface ParaOTopo {
  sit: SituacaoDoProblema;
  porQueNao: PorQueNao | null;
  dia: string;
  /** "hoje, às 21:20". Vazio: a conversa não tem hora para fechar. */
  conversaAte: string;
  saiuCerto: boolean;
  mandadaDia: string | null;
  voltouDia: string | null;
  valeAte: string | null;
  /** Como está o envio. Nulo: nada foi mandado. */
  situacao: 'mandando' | 'mandada' | 'incerta' | null;
  esperando: boolean;
}
export function topoDoProblema(p: ParaOTopo): Topo {
  if (p.sit === 'mandar')
    return p.conversaAte ? { tom: 'warn', titulo: `Conversa aberta até ${p.conversaAte}`, texto: 'Até lá, a mensagem é de graça.' } : { tom: 'warn', titulo: p.saiuCerto ? 'Falta responder' : 'Falta pedir desculpa', texto: `Responda até ${diaCurto(prazoDaLei(p.dia))}. A mensagem é de graça.` };
  if (p.sit === 'conferir') return { tom: 'warn', titulo: 'Falta a loja conferir', texto: `Sem confirmar, a desculpa não sai. Responda até ${diaCurto(prazoDaLei(p.dia))}.` };
  if (p.sit === 'fechada')
    return { tom: 'warn', titulo: 'A conversa fechou', texto: `${p.esperando ? 'Estou esperando a pessoa chamar. A' : 'Mas a'} resposta tem prazo: ${diaCurto(prazoDaLei(p.dia))}.` };
  if (p.sit === 'nao') return { tom: 'info', titulo: 'Não vai mensagem', texto: p.porQueNao ? NAO[p.porQueNao] : '' };
  if (p.situacao === 'mandando') return { tom: 'info', titulo: 'Saindo agora', texto: 'A mensagem está indo para o WhatsApp.' };
  if (p.situacao === 'incerta') return { tom: 'warn', titulo: 'O WhatsApp não confirmou', texto: 'A mensagem pode ter chegado. Olhe a conversa e diga aqui se ela saiu.' };
  if (p.sit === 'voltou') {
    const dias = p.mandadaDia && p.voltouDia ? diasEntre(p.mandadaDia, p.voltouDia) : 0;
    return { tom: 'ok', titulo: 'Voltou a pedir', texto: dias ? `${plural(dias, 'dia', 'dias')} depois da desculpa.` : 'No mesmo dia da desculpa.' };
  }
  return { tom: 'info', titulo: 'Ainda não voltou', texto: p.valeAte ? `O brinde vale até ${diaCurto(p.valeAte)}.` : 'A desculpa foi sem brinde.' };
}

// ─── o limite ─────────────────────────────────────────────────────────────

/** Por que o brinde não vai junto. O gerente lê sem valores. */
export function porQueNaoCabe(n: NaoCabe, o: { l: Limites | null; valores: boolean; liberaEm?: string | null }): string {
  if (n === 'sem_limite') return 'A loja ainda não disse quanto pode dar.';
  if (n === 'caso') return o.valores && o.l ? `Passa do limite por problema, de ${emReais(o.l.caso)}.` : 'Passa do limite por problema.';
  if (n === 'cliente') return `Esta pessoa já ganhou um brinde há pouco.${o.liberaEm ? ` O próximo pode ir a partir de ${diaCurto(o.liberaEm)}.` : ''}`;
  return n === 'dia' ? 'O limite de hoje desta loja acabou.' : 'O limite do mês acabou.';
}

// ─── o registro do mês ──────────────────────────────────────────────────────

/** O assunto de uma reclamação, com frase fixa: nada do que o cliente escreveu vai para fora da loja (RC-14). */
export function assuntoDoRegistro(p: OQueHouve): string {
  if (!p.motivo) return 'Reclamação do pedido';
  return oQueHouve({ ...p, confirmado: true });
}
export const NOME_DO_LUGAR_DO_REGISTRO = {
  regem: 'Regem', ifood: 'iFood', '99food': '99', google: 'Google', reclame_aqui: 'Reclame Aqui', consumidor: 'consumidor.gov.br', balcao: 'Balcão', telefone: 'Telefone', outro: 'Outro lugar',
} as const;
export type LugarDoRegistro = keyof typeof NOME_DO_LUGAR_DO_REGISTRO;
