import { diasEntre } from '../../common/regras-escala';
import { somarDias } from '../../common/data';
import { horaCurta, horasPorExtenso } from '../vaga-clt/conferencia-da-vaga';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS TEXTOS DO TURNO OFERECIDO (frente 3 da contratação, fase 6; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Convocação", seções 1 e 2). Funções PURAS: a tela, o WhatsApp e a página do trabalhador mostram as frases que saem daqui (a
// tela não monta frase — V74). Os literais são os do protótipo; o que não está nele vai marcado "fora do protótipo".

/** A convocação precisa de pelo menos 3 dias corridos (CLT, art. 452-A §1º). O dia de hoje não conta [confirmar com a contabilidade]. */
export const ANTECEDENCIA_MINIMA_DIAS = 3;
/** Oferecer com 5 dias: até 2 dias para a base dizer se pode e os 3 da convocação (proposta, protótipo A:81). */
export const ANTECEDENCIA_DA_OFERTA_DIAS = 5;

const DIAS = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];

function diaDaSemana(iso: string): string {
  return DIAS[new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).getUTCDay()];
}

/** "sáb., 23/01" — o dia como o aviso e a página mostram. */
export function diaCurto(iso: string): string {
  const d = String(iso).slice(0, 10);
  return `${diaDaSemana(d)}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

/** "sáb., 23/01/2027" — o dia como a gaveta mostra. */
export function diaComAno(iso: string): string {
  const d = String(iso).slice(0, 10);
  return `${diaCurto(d)}/${d.slice(0, 4)}`;
}

/** "19h às 3h". */
export function horarioCurto(inicio: string, fim: string): string {
  return `${horaCurta(String(inicio).slice(0, 5))} às ${horaCurta(String(fim).slice(0, 5))}`;
}

function minutosEntre(inicio: string, fim: string): number {
  const m = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  const d = m(String(fim).slice(0, 5)) - m(String(inicio).slice(0, 5));
  return d > 0 ? d : d + 24 * 60;
}

/** "19h às 3h, com 1 h de intervalo (21h às 22h)" — o horário da gaveta; sem intervalo, só "19h às 3h". */
export function horarioComIntervalo(t: { inicio: string; fim: string; pausaInicio?: string | null; pausaFim?: string | null }): string {
  const base = horarioCurto(t.inicio, t.fim);
  if (!t.pausaInicio || !t.pausaFim) return base;
  const dur = horasPorExtenso(minutosEntre(t.pausaInicio, t.pausaFim) / 60);
  return `${base}, com ${dur} de intervalo (${horarioCurto(t.pausaInicio, t.pausaFim)})`;
}

/** A função no meio da frase ("atendente de salão"). */
export function funcaoNaFrase(nome: unknown): string {
  return String(nome ?? '').trim().toLocaleLowerCase('pt-BR') || 'colaborador';
}

export interface Antecedencia {
  /** Os dias corridos de hoje (o dia da loja) até o dia do turno. */
  dias: number;
  /** `true` = 5 dias ou mais (o ✓ da gaveta); `'aviso'` = 3 ou 4 (oferece, sem o ✓ [confirmar]); `false` = menos de 3 (recusa). */
  ok: true | 'aviso' | false;
  /** "10 dias corridos". */
  texto: string;
  /** A frase da recusa (só com `ok = false`). */
  frase: string | null;
}

/**
 * A antecedência do turno pelo dia da LOJA (`dataDaLoja` — nunca o "hoje" do navegador, V46). Menos de 3 dias corridos: a
 * convocação não cabe mais, e o Regem recusa oferecer (CI-26). A frase com "Faltam {n} dias corridos" é a da tabela das
 * conferências; o "hoje" e o "já passou" ficam fora do protótipo.
 */
export function antecedenciaDoTurno(hoje: string, data: string): Antecedencia {
  const dias = diasEntre(hoje, data);
  const texto = dias === 1 ? '1 dia corrido' : `${dias} dias corridos`;
  if (dias >= ANTECEDENCIA_DA_OFERTA_DIAS) return { dias, ok: true, texto, frase: null };
  if (dias >= ANTECEDENCIA_MINIMA_DIAS) return { dias, ok: 'aviso', texto, frase: null };
  let frase: string;
  if (dias < 0) frase = 'Este turno já passou.';
  else if (dias === 0) frase = `O turno é hoje. A convocação precisa de pelo menos ${ANTECEDENCIA_MINIMA_DIAS} dias corridos.`;
  else if (dias === 1) frase = `Falta 1 dia corrido. A convocação precisa de pelo menos ${ANTECEDENCIA_MINIMA_DIAS}.`;
  else frase = `Faltam ${dias} dias corridos. A convocação precisa de pelo menos ${ANTECEDENCIA_MINIMA_DIAS}.`;
  return { dias, ok: false, texto, frase };
}

/**
 * "O prazo" da gaveta (A:81): "Ofereça com pelo menos 5 dias corridos: até 2 dias para a base dizer se pode e os 3 dias
 * corridos da convocação. Para sáb., 30/01: oferecer até seg., 25/01 e convocar até qua., 27/01."
 */
export function textoDoPrazo(data: string): { texto: string; oferecerAte: string; convocarAte: string } {
  const oferecerAte = somarDias(data, -ANTECEDENCIA_DA_OFERTA_DIAS);
  const convocarAte = somarDias(data, -ANTECEDENCIA_MINIMA_DIAS);
  const base = ANTECEDENCIA_DA_OFERTA_DIAS - ANTECEDENCIA_MINIMA_DIAS;
  return {
    texto:
      `Ofereça com pelo menos ${ANTECEDENCIA_DA_OFERTA_DIAS} dias corridos: até ${base} dias para a base dizer se pode e os ` +
      `${ANTECEDENCIA_MINIMA_DIAS} dias corridos da convocação. Para ${diaCurto(data)}: oferecer até ${diaCurto(oferecerAte)} ` +
      `e convocar até ${diaCurto(convocarAte)}.`,
    oferecerAte,
    convocarAte,
  };
}

/** O que vai em cada pessoa de "Quem recebe o aviso" (A:83). Sem celular na ficha: fora do protótipo. */
export function detalheDeQuemRecebe(funcao: unknown, temCelular: boolean): string {
  return `intermitente · ${funcaoNaFrase(funcao)} · ${temCelular ? 'o WhatsApp da admissão' : 'sem celular na ficha: o aviso não sai'}`;
}

/** A nota de quem recebe (A:84). */
export const NOTA_DE_QUEM_RECEBE =
  'Só quem já é intermitente da loja, com a função no contrato. Não recebe quem não pode pegar o turno: quem está no mês de ' +
  'férias, ou o menor de 18 num turno que passa das 22h.';

/** O custo (A:89). */
export const CUSTO_DO_AVISO =
  'Vai pelo número principal da loja, como modelo de mensagem da Meta (a dona do WhatsApp). cerca de R$ 0,04 por aviso se a ' +
  'Meta aceitar como mensagem de serviço; como marketing, cerca de R$ 0,32. A categoria e o valor ficam a confirmar.';

/** "O aviso sai para 1 pessoa." (A:90) */
export function rodapeDaOferta(n: number): string {
  return `O aviso sai para ${n} ${n === 1 ? 'pessoa' : 'pessoas'}.`;
}

/** A recusa sem ninguém para avisar (fora do protótipo). */
export function ninguemRecebe(funcao: unknown): string {
  return (
    `Ninguém recebe o aviso: a loja não tem intermitente com a função ${funcaoNaFrase(funcao)} no contrato que possa pegar ` +
    'este turno.'
  );
}

/** "A mensagem" da gaveta (A:86–88): o resumo do que a pessoa recebe. */
export function previaDaMensagem(p: { loja: string; data: string; inicio: string; fim: string; funcao: unknown }): string {
  return (
    `📅 Turno disponível · ${p.loja}\n` +
    `${diaCurto(p.data)}, ${horarioCurto(p.inicio, p.fim)} · ${funcaoNaFrase(p.funcao)}\n` +
    'Você pode? Isso ainda não é a convocação.'
  );
}

/**
 * O corpo do modelo `turno_disponivel` (A:96–99), com as 4 variáveis. Regras da Meta: não começa nem termina com variável, e
 * duas variáveis não ficam coladas — só espaço ou quebra de linha entre elas também é "colada" (o `validarCorpoTemplate` do
 * envio à Meta recusa). Por isso a linha do dia começa com "Quando:" (no protótipo, a linha da loja acaba numa variável e a
 * do dia começa em outra).
 */
export const CORPO_DO_MODELO_TURNO_DISPONIVEL =
  '📅 Turno disponível\n{{1}}\nQuando: {{2}}, {{3}} · {{4}}\nVocê pode? Isso ainda não é a convocação: se a loja precisar, ' +
  'ela convoca com 3 dias de antecedência, e você responde de novo.';

/** Texto de variável do modelo: a Meta recusa quebra de linha, tabulação e mais de 4 espaços seguidos. */
function variavel(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || '-';
}

/** As 4 variáveis do modelo: a loja, o dia, o horário e a função. */
export function variaveisDoAviso(p: { loja: string; data: string; inicio: string; fim: string; funcao: unknown }): string[] {
  return [variavel(p.loja), variavel(diaCurto(p.data)), variavel(horarioCurto(p.inicio, p.fim)), variavel(funcaoNaFrase(p.funcao))];
}

/** O corpo do aviso com as variáveis no lugar — a mensagem com botões (dentro das 24 h) e o `wa.me`. */
export function corpoDoAviso(p: { loja: string; data: string; inicio: string; fim: string; funcao: unknown }): string {
  const v = variaveisDoAviso(p);
  return CORPO_DO_MODELO_TURNO_DISPONIVEL.replace(/\{\{(\d)\}\}/g, (_x, n: string) => v[Number(n) - 1] ?? '');
}

/** O toque de cada botão: `of:<id do aviso>:p` ("Posso") e `of:<id do aviso>:n` ("Não posso"). */
export function payloadsDoAviso(avisoId: string): { posso: string; naoPosso: string } {
  return { posso: `of:${avisoId}:p`, naoPosso: `of:${avisoId}:n` };
}

export type RespostaDaOferta = 'posso' | 'nao_posso';

/** As frases que voltam à pessoa (A:101 e A:106). */
export function fraseDaResposta(resposta: RespostaDaOferta, t: { data: string; inicio: string; fim: string }): string {
  if (resposta === 'nao_posso') return 'Tudo bem, anotado. Isso não muda nada no seu contrato.';
  return (
    `Anotado: você pode no ${diaCurto(t.data)}, das ${horaCurta(String(t.inicio).slice(0, 5))} às ` +
    `${horaCurta(String(t.fim).slice(0, 5))}. Se a loja convocar, chega outra mensagem, com o "Aceito" e o "Não aceito".`
  );
}

/** O turno que já não está em aberto (excluído, com pessoa ou passado) — fora do protótipo. */
export const FRASE_OFERTA_ENCERRADA = 'Este turno não está mais em aberto. Obrigado por responder.';

export type ResultadoDoAviso = 'enviado' | 'equipe_na_conversa' | 'sem_telefone' | 'sem_modelo' | 'falhou';
/** Por que o modelo não serviu: a conexão por QR Code, a loja sem o WhatsApp ligado, ou o modelo sem a aprovação da Meta. */
export type PorQueSemModelo = 'qr' | 'sem_whatsapp' | 'modelo_pendente';

/**
 * Por que o aviso não saiu (fora do protótipo: a tela mostra por pessoa, com o botão do `wa.me`). `null` = saiu. O
 * `envio` gravado guarda só o resultado; sem o `porque` (a leitura depois), a frase de "sem modelo" fica geral.
 */
export function motivoDoAviso(resultado: string, nome: string, porque?: PorQueSemModelo | null): string | null {
  const quem = String(nome ?? '').trim().split(/\s+/)[0] || 'a pessoa';
  switch (resultado) {
    case 'enviado':
    case 'reservado':
      return null;
    case 'sem_telefone':
      return 'A ficha não tem um celular que sirva: o aviso não saiu.';
    case 'equipe_na_conversa':
      return `A equipe está na conversa com ${quem}: o aviso não saiu pelo WhatsApp da loja. Mande pelo seu WhatsApp.`;
    case 'sem_modelo':
      if (porque === 'qr')
        return 'A loja usa a conexão por QR Code: o aviso não sai sozinho por ela (arrisca o número da loja). Mande pelo seu WhatsApp.';
      if (porque === 'sem_whatsapp') return 'A loja não tem o WhatsApp ligado ao Regem: mande pelo seu WhatsApp.';
      if (porque === 'modelo_pendente')
        return (
          `O modelo do aviso ainda espera a aprovação da Meta, e ${quem} não falou com a loja nas últimas 24 horas. ` +
          'Mande pelo seu WhatsApp.'
        );
      return 'O aviso não saiu pelo WhatsApp da loja (sem o modelo aprovado pela Meta, ou pela conexão por QR Code).';
    case 'fora_da_janela':
      return `${quem} não falou com a loja nas últimas 24 horas: o aviso não saiu pelo WhatsApp da loja. Mande pelo seu WhatsApp.`;
    default:
      return 'O WhatsApp da loja não respondeu: o aviso não saiu. Mande pelo seu WhatsApp.';
  }
}

/**
 * A faixa da Escala depois de oferecer (A:37): "O aviso saiu para 1 pessoa (Ana Lima) às 10h20. As respostas aparecem aqui
 * no turno e em Pessoas › Contratação › Convocações." Conta só os que saíram; os outros têm a frase por pessoa.
 */
export function faixaDaOferta(nomesQueSairam: string[], hora: string, naoSairam: number): string {
  const n = nomesQueSairam.length;
  const partes: string[] = [];
  if (n)
    partes.push(
      `O aviso saiu para ${n} ${n === 1 ? 'pessoa' : 'pessoas'} (${nomesQueSairam.join(', ')}) às ${hora}. As respostas ` +
        'aparecem aqui no turno e em Pessoas › Contratação › Convocações.',
    );
  if (naoSairam)
    partes.push(
      naoSairam === 1
        ? '1 aviso não saiu pelo WhatsApp da loja: mande pelo seu WhatsApp.'
        : `${naoSairam} avisos não saíram pelo WhatsApp da loja: mande pelo seu WhatsApp.`,
    );
  return partes.join(' ');
}

/** "10h20" (e "10h" na hora cheia) — a hora de um instante no fuso da loja. */
export function horaNoFusoDaLoja(instante: Date, fuso: string | null | undefined): string {
  const f = (z: string) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instante);
  let hhmm: string;
  try {
    hhmm = f(fuso || 'America/Sao_Paulo');
  } catch {
    hhmm = f('America/Sao_Paulo');
  }
  return horaCurta(hhmm);
}
