import { diasEntre } from '../../common/regras-escala';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { horaCurta, horasPorExtenso, reais } from '../vaga-clt/conferencia-da-vaga';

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

/**
 * Texto de variável do modelo: a Meta recusa quebra de linha, tabulação e mais de 4 espaços seguidos. `max`: o corte (o
 * aviso da convocação leva o motivo escrito no "Outro", até 300 letras, numa variável só).
 */
export function variavel(s: unknown, max = 200): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || '-';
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
      // Fase 7: o aviso da convocação (o fim do prazo, o desmarcar) fora das 24 h com o modelo ainda esperando a Meta.
      if (porque === 'modelo_pendente')
        return (
          `O modelo do aviso ainda espera a aprovação da Meta, e ${quem} não falou com a loja nas últimas 24 horas. ` +
          'Mande pelo seu WhatsApp.'
        );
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

// ═══════════════════════════════ A CONVOCAÇÃO (fase 7; protótipo, aba "Convocação", seções 3 a 6) ═══════════════════════════════

/** O sexo do cadastro (`colaborador_dados_pessoais.sexo`, mig 576): 'F', 'M' ou não informado. */
export type SexoDaPessoa = 'F' | 'M' | null;

function sexoDe(s: unknown): SexoDaPessoa {
  return s === 'F' || s === 'M' ? s : null;
}

/** O primeiro nome ("Ana" de "Ana Lima"). */
export function primeiroNomeDe(nome: unknown): string {
  return String(nome ?? '').trim().split(/\s+/)[0] || 'a pessoa';
}

/**
 * "a Ana" / "o Igor" — o artigo pelo sexo do cadastro. Sem o sexo informado, só o nome ("Igor"): o Regem não adivinha pelo
 * nome (fora do protótipo, que sempre tem o artigo).
 */
export function aPessoa(nome: unknown, sexo: unknown): string {
  const n = primeiroNomeDe(nome);
  const s = sexoDe(sexo);
  return s === 'F' ? `a ${n}` : s === 'M' ? `o ${n}` : n;
}

/** "A Ana" / "O Igor" / "Igor" — no começo da frase. */
export function APessoa(nome: unknown, sexo: unknown): string {
  const t = aPessoa(nome, sexo);
  return t.charAt(0).toLocaleUpperCase('pt-BR') + t.slice(1);
}

/** "da Ana" / "do Igor" / "de Igor". */
export function daPessoa(nome: unknown, sexo: unknown): string {
  const s = sexoDe(sexo);
  return `${s === 'F' ? 'da' : s === 'M' ? 'do' : 'de'} ${primeiroNomeDe(nome)}`;
}

/** "convocada" / "convocado" (nulo sem o sexo). */
function convocadaOuO(sexo: unknown): string | null {
  const s = sexoDe(sexo);
  return s === 'F' ? 'convocada' : s === 'M' ? 'convocado' : null;
}

const NOMES_DOS_DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

function diaDaSemanaNum(iso: string): number {
  return new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).getUTCDay();
}

/** "no sábado" / "na segunda" — o dia da semana com o artigo (sábado e domingo são masculinos). */
export function noDiaDaSemana(iso: string): string {
  const n = diaDaSemanaNum(iso);
  return `${n === 0 || n === 6 ? 'no' : 'na'} ${NOMES_DOS_DIAS[n]}`;
}

/** "o sáb., 23/01" / "a seg., 25/01". */
function oDia(iso: string): string {
  const n = diaDaSemanaNum(iso);
  return `${n === 0 || n === 6 ? 'o' : 'a'} ${diaCurto(iso)}`;
}

/** "02, 09 e 16/01" — os dias em ordem, o mês só quando muda (e no último): "26/12, 02 e 09/01". */
export function listaDeDias(isos: readonly string[]): string {
  const ds = [...isos].map((d) => String(d).slice(0, 10)).sort();
  const partes = ds.map((d, i) => {
    const prox = ds[i + 1];
    const mesmoMes = prox && prox.slice(0, 7) === d.slice(0, 7);
    return mesmoMes ? d.slice(8, 10) : `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  });
  if (partes.length <= 1) return partes.join('');
  return `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

/** "qua., 20/01, 10h40" — o dia e a hora de um instante no fuso da loja. */
export function diaEHoraNaLoja(instante: Date, fuso: string | null | undefined): string {
  return `${diaCurto(dataNoFusoDaLoja(instante, fuso || 'America/Sao_Paulo'))}, ${horaNoFusoDaLoja(instante, fuso)}`;
}

/** "20/01, 11h03" — a data curta e a hora de um instante no fuso da loja. */
export function dataEHoraNaLoja(instante: Date, fuso: string | null | undefined): string {
  const d = dataNoFusoDaLoja(instante, fuso || 'America/Sao_Paulo');
  return `${d.slice(8, 10)}/${d.slice(5, 7)}, ${horaNoFusoDaLoja(instante, fuso)}`;
}

/** "R$ 50,00" sem o "R$ " — a variável do modelo (o corpo já traz o "R$"). */
function valorSemMoeda(centavos: number): string {
  return reais(centavos).replace(/^R\$\s/, '');
}

/**
 * A hora da noite no texto (A:132, A:146): "vale 20% a mais" quando a do contrato é a do adicional de 20% (ou não veio); se o
 * contrato tem a hora da noite maior, o valor dela (fora do protótipo).
 */
export function valorDaNoite(horaDiaCentavos: number, horaNoiteCentavos: number | null | undefined): string {
  const h = Math.max(0, Math.trunc(horaDiaCentavos));
  const vinte = Math.floor((2 * h * 120 + 100) / 200);
  if (horaNoiteCentavos === null || horaNoiteCentavos === undefined || horaNoiteCentavos <= vinte) return '20% a mais';
  return reais(horaNoiteCentavos);
}

/** A hora do contrato no texto: "50,00" ou, para o entregador de moto, "50,00, mais 30% de periculosidade" (CLT, art. 193). */
export function horaNoTexto(valor: string, periculosidadePct: number | null | undefined): string {
  const pct = Math.max(0, Math.trunc(Number(periculosidadePct ?? 0)));
  return pct > 0 ? `${valor}, mais ${pct}% de periculosidade` : valor;
}

/** "O prazo da resposta" na gaveta e na mensagem: "até o fim de qui., 21/01 (1 dia útil)". */
export function prazoPorExtenso(diaUtil: string): string {
  return `até o fim de ${diaCurto(diaUtil)} (1 dia útil)`;
}

// ── A mensagem da convocação (A:143–147) e o modelo `convocacao_turno` ──

/**
 * O corpo do modelo `convocacao_turno` (A:143–147), com 7 variáveis: a loja, o dia, o horário com o intervalo, a função, a
 * hora, a hora da noite e o dia útil do prazo. Regras da Meta (o `validarCorpoTemplate`): não começa nem termina com
 * variável, nunca duas coladas (nem só com espaço entre elas). No protótipo o horário e o intervalo eram duas variáveis
 * coladas ("às {{4}}{{5}}"): aqui o horário inteiro é UMA ("19h às 3h, com 1 h de intervalo (21h às 22h)") — o texto que
 * chega é o mesmo. A hora da noite também é variável: o contrato com a noite acima dos 20% mostra o valor dela.
 */
export const CORPO_DO_MODELO_CONVOCACAO =
  '📋 Convocação · {{1}}\nTurno: {{2}}, das {{3}}.\nFunção: {{4}}.\nHora: R$ {{5}}; das 22h às 5h, a hora tem 52 min 30 s e ' +
  'vale {{6}}.\nResponda até o fim de {{7}} (1 dia útil). Sem resposta, vale como recusa. Recusar não muda nada no seu contrato.';

export interface TextoDaConvocacao {
  loja: string;
  data: string;
  inicio: string;
  fim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
  funcao: unknown;
  horaDiaCentavos: number;
  horaNoiteCentavos: number | null;
  /** 30 para o entregador de moto; 0 ou ausente para os outros. */
  periculosidadePct?: number | null;
  /** O dia útil do prazo (YYYY-MM-DD). */
  diaUtil: string;
}

/** As 7 variáveis do modelo `convocacao_turno`. */
export function variaveisDaConvocacao(p: TextoDaConvocacao): string[] {
  return [
    variavel(p.loja),
    variavel(diaComAno(p.data)),
    variavel(horarioComIntervalo({ inicio: p.inicio, fim: p.fim, pausaInicio: p.pausaInicio, pausaFim: p.pausaFim })),
    variavel(funcaoNaFrase(p.funcao)),
    variavel(horaNoTexto(valorSemMoeda(p.horaDiaCentavos), p.periculosidadePct)),
    variavel(valorDaNoite(p.horaDiaCentavos, p.horaNoiteCentavos)),
    variavel(diaCurto(p.diaUtil)),
  ];
}

/** O corpo da convocação com as variáveis no lugar — a mensagem com os botões (dentro das 24 h), o `wa.me` e a gaveta. */
export function corpoDaConvocacao(p: TextoDaConvocacao): string {
  const v = variaveisDaConvocacao(p);
  return CORPO_DO_MODELO_CONVOCACAO.replace(/\{\{(\d)\}\}/g, (_x, n: string) => v[Number(n) - 1] ?? '');
}

/** O toque de cada botão da convocação: `cv:<id>:a` ("Aceito") e `cv:<id>:n` ("Não aceito"). */
export function payloadsDaConvocacao(convocacaoId: string): { aceito: string; naoAceito: string } {
  return { aceito: `cv:${convocacaoId}:a`, naoAceito: `cv:${convocacaoId}:n` };
}

/** A nota abaixo da mensagem na gaveta (A:148). */
export const NOTA_DA_MENSAGEM_DA_CONVOCACAO =
  'O WhatsApp é o meio de convocar e de responder que o contrato diz (Portaria 671, art. 35). Custa como o aviso do turno.';

// ── O modelo `convocacao_aviso`: o fim do prazo e o desmarcar ──

/**
 * O corpo do modelo `convocacao_aviso` (fora das 24 h): a loja e o aviso, cada um numa variável, com texto entre elas (a Meta
 * recusa duas coladas). Dentro das 24 h, sai o aviso sozinho, como texto.
 */
export const CORPO_DO_MODELO_CONVOCACAO_AVISO = '📋 {{1}} avisa:\n{{2}}\nSeus turnos estão no link abaixo.';

export function variaveisDoAvisoDaConvocacao(loja: string, aviso: string): string[] {
  return [variavel(loja), variavel(aviso, 600)];
}

/** O aviso dentro das 24 h: o MESMO corpo do modelo (a pessoa lê a mesma mensagem dentro e fora da janela), com o link. */
export function textoDoAvisoDaConvocacao(loja: string, aviso: string, link: string): string {
  const v = variaveisDoAvisoDaConvocacao(loja, aviso);
  return `${CORPO_DO_MODELO_CONVOCACAO_AVISO.replace(/\{\{(\d)\}\}/g, (_x, n: string) => v[Number(n) - 1] ?? '')}\n${link}`;
}

/** O fim do prazo sem resposta (A:186), à pessoa. */
export function avisoDoFimDoPrazo(data: string): string {
  return `O prazo da convocação de ${diaCurto(data)} terminou sem resposta e vale como recusa. Isso não muda nada no seu contrato.`;
}

/** Os motivos do desmarcar (A:236–239). */
export const MOTIVOS_DO_DESMARCAR = {
  loja_fecha: 'A loja vai fechar no dia (falta de luz, obra, enchente)',
  evento_cancelado: 'O evento do dia foi cancelado',
  movimento_menor: 'Movimento menor que o previsto',
  outro: 'Outro (escrever)',
} as const;
export type MotivoDoDesmarcar = keyof typeof MOTIVOS_DO_DESMARCAR;

/** O motivo no meio da frase: o rótulo em minúscula, ou o texto escrito no "Outro". */
export function motivoDoDesmarcarNaFrase(motivo: string, texto: string | null | undefined): string {
  if (motivo === 'outro') return String(texto ?? '').trim().replace(/[.\s]+$/, '') || 'outro';
  const r = (MOTIVOS_DO_DESMARCAR as Record<string, string>)[motivo] ?? String(motivo);
  return r.charAt(0).toLocaleLowerCase('pt-BR') + r.slice(1);
}

/**
 * O aviso do desmarcar à pessoa [confirmar o texto com o dono — o protótipo só diz "A Ana recebeu o aviso no WhatsApp",
 * A:250]: "Turno desmarcado · {loja}\n{dia}, das {ini} às {fim}. Motivo: {motivo}." e, sem justo motivo, a multa.
 */
export function avisoDoDesmarcar(p: {
  loja: string;
  data: string;
  inicio: string;
  fim: string;
  motivo: string;
  texto: string | null;
  multaCentavos: number | null;
}): string {
  return `Turno desmarcado · ${p.loja}\n${corpoDoDesmarcar(p)}`;
}

function corpoDoDesmarcar(p: { data: string; inicio: string; fim: string; motivo: string; texto: string | null; multaCentavos: number | null }): string {
  const multa = p.multaCentavos ? ` A loja paga a multa de 50%: ${reais(p.multaCentavos)}, em até 30 dias.` : '';
  return `${diaCurto(p.data)}, das ${horarioCurto(p.inicio, p.fim)}. Motivo: ${motivoDoDesmarcarNaFrase(p.motivo, p.texto)}.${multa}`;
}

/**
 * O mesmo aviso numa linha, para a variável do modelo `convocacao_aviso` (a loja já vai na 1ª variável, e a Meta recusa
 * quebra de linha dentro de variável): "Turno desmarcado: sáb., 23/01, das 19h às 3h. Motivo: …".
 */
export function linhaDoDesmarcar(p: {
  data: string;
  inicio: string;
  fim: string;
  motivo: string;
  texto: string | null;
  multaCentavos: number | null;
}): string {
  return `Turno desmarcado: ${corpoDoDesmarcar(p)}`;
}

/**
 * O fim do diálogo depois de desmarcar (A:250): "A Ana recebeu o aviso no WhatsApp"; quando o aviso não saiu pelo WhatsApp
 * da loja, a frase de mandar pelo seu (fora do protótipo — o motivo e o `wa.me` vão junto, por pessoa).
 */
export function avisoDepoisDeDesmarcar(nome: unknown, sexo: unknown, saiu: boolean): string {
  return saiu ? `${APessoa(nome, sexo)} recebeu o aviso no WhatsApp` : 'O aviso não saiu pelo WhatsApp da loja: mande pelo seu WhatsApp.';
}

// ── A resposta da pessoa (A:182, A:184) ──

export type RespostaDaConvocacao = 'aceito' | 'nao_aceito';

/** As frases que voltam à pessoa: o "Aceito" (com o vale-transporte só para quem pediu o vale) e o "Não aceito". */
export function fraseDaRespostaDaConvocacao(
  resposta: RespostaDaConvocacao,
  t: { data: string; inicio: string; fim: string; vtQuer?: boolean | null },
): string {
  if (resposta === 'nao_aceito') return 'Tudo bem, anotado. Isso não muda nada no seu contrato.';
  const vt = t.vtQuer ? ' O vale-transporte do dia cai no seu cartão de transporte antes do turno.' : '';
  return `Aceito registrado: ${diaCurto(t.data)}, das ${horarioCurto(t.inicio, t.fim)}.${vt}`;
}

/** O prazo que passou (A:277), a convocação desmarcada pela loja e a que já não existe (fora do protótipo). */
export const FRASE_PRAZO_TERMINOU = 'O prazo terminou sem resposta: vale como recusa.';
export const FRASE_CONVOCACAO_DESMARCADA = 'A loja desmarcou este turno. Isso não muda nada no seu contrato.';

// ── Os eventos (A:189–195) ──

const PERFIS: Record<string, string> = { presidente: 'presidente', gerente: 'gerente', supervisao: 'supervisão', execucao: 'execução' };

/** "Paula Nunes (gerente)" — quem fez, no histórico. */
export function quemComPerfil(nome: unknown, perfil: unknown): string {
  const n = String(nome ?? '').trim() || 'alguém da loja';
  const p = PERFIS[String(perfil ?? '')];
  return p ? `${n} (${p})` : n;
}

export function eventoMandada(nome: unknown, perfil: unknown): string {
  return `Convocação mandada por ${quemComPerfil(nome, perfil)}, com a jornada`;
}

export function eventoEntregue(nome: unknown, sexo: unknown): string {
  return `Entregue no WhatsApp ${daPessoa(nome, sexo)}`;
}

export const EVENTO_LIDA = 'Lida';

/** "Aceito, pelo botão. O turno entra na Escala com a Ana." — e, com o turno já tomado, a frase do [confirmar]. */
export function eventoAceita(origem: 'whatsapp' | 'pagina', nome: unknown, sexo: unknown, ocupou: boolean): string {
  const por = origem === 'pagina' ? 'pela página' : 'pelo botão';
  return ocupou
    ? `Aceito, ${por}. O turno entra na Escala com ${aPessoa(nome, sexo)}.`
    : `Aceito, ${por}. O turno não estava mais em aberto na Escala.`;
}

/**
 * O "Aceito" de quem a Escala já pôs no MESMO dia e turno por outra vaga, depois da convocação: a pessoa não ocupa duas vagas
 * do mesmo turno (o índice único da Escala), e a vaga desta convocação segue em aberto [confirmar com o dono — fora do
 * protótipo].
 */
export function eventoAceitaJaNaEscala(origem: 'whatsapp' | 'pagina', nome: unknown, sexo: unknown): string {
  const por = origem === 'pagina' ? 'pela página' : 'pelo botão';
  return `Aceito, ${por}. ${APessoa(nome, sexo)} já estava na Escala neste turno por outra vaga: esta segue em aberto.`;
}

/**
 * "Não aceito, pelo botão. O turno volta a ficar em aberto." — e, com o turno que já não está em aberto na Escala (excluído,
 * ou com outra pessoa nele), a mesma frase do aceite que não ocupou [confirmar com o dono — fora do protótipo].
 */
export function eventoNaoAceita(origem: 'whatsapp' | 'pagina', turnoEmAberto = true): string {
  const por = origem === 'pagina' ? 'pela página' : 'pelo botão';
  return turnoEmAberto ? `Não aceito, ${por}. O turno volta a ficar em aberto.` : `Não aceito, ${por}. O turno não estava mais em aberto na Escala.`;
}

export const EVENTO_SEM_RESPOSTA = 'Sem resposta em 1 dia útil: vale como recusa (CLT, art. 452-A §2º)';

/** O desmarcar no histórico (fora do protótipo): quem, o motivo e a multa (ou o justo motivo). */
export function eventoDesmarcada(p: {
  nome: unknown;
  perfil: unknown;
  motivo: string;
  texto: string | null;
  multaCentavos: number | null;
  pessoa: unknown;
  sexo: unknown;
}): string {
  const multa = p.multaCentavos
    ? ` Sem justo motivo: multa de 50%, ${reais(p.multaCentavos)}, ${p.sexo === 'F' ? 'à' : p.sexo === 'M' ? 'ao' : 'para'} ${primeiroNomeDe(p.pessoa)}.`
    : ' Com justo motivo, sem multa.';
  return `Desmarcada por ${quemComPerfil(p.nome, p.perfil)}: ${motivoDoDesmarcarNaFrase(p.motivo, p.texto)}.${multa}`.slice(0, 500);
}

export function eventoMotivo(nome: unknown, perfil: unknown, motivo: string): string {
  return `Motivo da repetição, por ${quemComPerfil(nome, perfil)}: ${String(motivo).trim()}`.slice(0, 500);
}

// ── A gaveta "Convocar" (A:111–159) ──

/** "Convocar a Ana" / "Convocar o Igor" / "Convocar Igor". */
export function botaoDeConvocar(nome: unknown, sexo: unknown): string {
  return `Convocar ${aPessoa(nome, sexo)}`;
}

/** A:152. */
export function tudoCertoParaConvocar(nome: unknown, sexo: unknown): string {
  return `Tudo certo para convocar ${aPessoa(nome, sexo)}.`;
}

/** A:153: "O Igor não pode ser convocado para este turno: menos de 11 h de descanso." (sem o sexo: fora do protótipo). */
export function naoPodeSerConvocado(nome: unknown, sexo: unknown, motivoCurto: string): string {
  const c = convocadaOuO(sexo);
  return c
    ? `${APessoa(nome, sexo)} não pode ser ${c} para este turno: ${motivoCurto}.`
    : `Não dá para convocar ${aPessoa(nome, sexo)} para este turno: ${motivoCurto}.`;
}

/** A:150: "Por que o Igor de novo no sábado? (fica gravado)". */
export function perguntaDoMotivo(nome: unknown, sexo: unknown, data: string): string {
  return `Por que ${aPessoa(nome, sexo)} de novo ${noDiaDaSemana(data)}? (fica gravado)`;
}

/** A:151: o motivo não destrava a regra da Escala (só o descanso está no protótipo; as outras, fora dele). */
export function motivoNaoDestrava(nome: unknown, sexo: unknown, regra: string): string {
  const c = convocadaOuO(sexo);
  const fim = c ? `${aPessoa(nome, sexo)} não pode ser ${c} para este turno.` : `não dá para convocar ${aPessoa(nome, sexo)} para este turno.`;
  if (regra === 'interjornada') return `O motivo não destrava o descanso: com menos de 11 h, ${fim}`;
  if (regra === 'intrajornada') return `O motivo não destrava o intervalo: com mais de 6 h sem intervalo, ${fim}`;
  return `O motivo não destrava a Escala: com dois turnos ao mesmo tempo, ${fim}`;
}

/** A:154. */
export const O_REGEM_RECUSA_A_ANTECEDENCIA = 'O Regem recusa: menos de 3 dias corridos.';

/**
 * O dia útil da resposta que cai no dia do turno ou depois (feriados seguidos da loja): a pessoa ainda poderia responder com o
 * turno começando. A frase da especificação [confirmar o texto — não está no protótipo].
 */
export const FRASE_PRAZO_NO_DIA_DO_TURNO = 'O prazo da resposta (1 dia útil) terminaria no dia do turno. Convoque antes.';

/** A:155: "Mandada às 10h40." — e, quando a mensagem não saiu pelo WhatsApp da loja, "Gravada às 10h40" (fora do protótipo). */
export function estadoDepoisDeConvocar(saiu: boolean, hora: string): string {
  return saiu ? `Mandada às ${hora}.` : `Gravada às ${hora}: mande pelo seu WhatsApp.`;
}

/**
 * A:116, depois de mandar: "A Ana recebeu às 10h40. Ela responde até o fim de qui., 21/01 (1 dia útil); sem resposta, vale
 * como recusa. O Regem guarda o envio, a leitura e a resposta." (o "(parte 4)" do protótipo aponta a aba, fica de fora).
 */
export function resumoDepoisDeConvocar(nome: unknown, sexo: unknown, hora: string, diaUtil: string): string {
  const s = sexoDe(sexo);
  const ela = s === 'F' ? 'Ela' : s === 'M' ? 'Ele' : primeiroNomeDe(nome);
  return (
    `${APessoa(nome, sexo)} recebeu às ${hora}. ${ela} responde ${prazoPorExtenso(diaUtil)}; sem resposta, vale como ` +
    'recusa. O Regem guarda o envio, a leitura e a resposta.'
  );
}

/**
 * A recusa da gaveta pela antecedência (A:118), literal: "Faltam 2 dias corridos para sex., 22/01. A convocação precisa de pelo
 * menos 3 dias corridos (CLT, art. 452-A §1º): o último dia para convocar este turno foi ter., 19/01. Sem convocação, o turno
 * fica em aberto na Escala." O "1 dia", o "hoje" e o "já passou" ficam fora do protótipo.
 */
export function recusaPelaAntecedencia(hoje: string, data: string): string {
  const dias = diasEntre(hoje, data);
  if (dias < 0) return 'Este turno já passou.';
  const ultimo = diaCurto(somarDias(data, -ANTECEDENCIA_MINIMA_DIAS));
  const comeco =
    dias === 0 ? `O turno é hoje, ${diaCurto(data)}.` : dias === 1 ? `Falta 1 dia corrido para ${diaCurto(data)}.` : `Faltam ${dias} dias corridos para ${diaCurto(data)}.`;
  return (
    `${comeco} A convocação precisa de pelo menos ${ANTECEDENCIA_MINIMA_DIAS} dias corridos (CLT, art. 452-A §1º): o último ` +
    `dia para convocar este turno foi ${ultimo}. Sem convocação, o turno fica em aberto na Escala.`
  );
}

/** A:124: "3 dias corridos · hoje é o último dia para convocar" (e, com mais dias, até quando dá — fora do protótipo). */
export function antecedenciaNaGaveta(hoje: string, data: string): string {
  const dias = diasEntre(hoje, data);
  const texto = dias === 1 ? '1 dia corrido' : `${dias} dias corridos`;
  if (dias < ANTECEDENCIA_MINIMA_DIAS) return `${texto} · menos que os ${ANTECEDENCIA_MINIMA_DIAS} da convocação`;
  if (dias === ANTECEDENCIA_MINIMA_DIAS) return `${texto} · hoje é o último dia para convocar`;
  return `${texto} · dá para convocar até ${diaCurto(somarDias(data, -ANTECEDENCIA_MINIMA_DIAS))}`;
}

/** "a Ana" e o dia com o artigo, para o detalhe do ✓ da antecedência (A:130). */
export function detalheDaAntecedenciaOk(hoje: string, data: string): string {
  const dias = diasEntre(hoje, data);
  if (dias === ANTECEDENCIA_MINIMA_DIAS) return `Hoje, ${diaCurto(hoje)}, é o último dia para ${oDia(data)}.`;
  return `O último dia para convocar é ${diaCurto(somarDias(data, -ANTECEDENCIA_MINIMA_DIAS))}.`;
}

// ── Pessoas › Contratação › Convocações (A:200–220) ──

export const SITUACOES_DA_CONVOCACAO = ['esperando', 'aceita', 'nao_aceita', 'sem_resposta', 'desmarcada', 'trabalhada'] as const;
export type SituacaoDaLista = (typeof SITUACOES_DA_CONVOCACAO)[number];

/** Os rótulos das situações (A:201–206). */
export const ROTULOS_DAS_SITUACOES: Record<SituacaoDaLista, string> = {
  esperando: 'Esperando resposta',
  aceita: 'Aceitas',
  nao_aceita: 'Não aceitas',
  sem_resposta: 'Sem resposta',
  desmarcada: 'Desmarcadas',
  trabalhada: 'Trabalhadas',
};

/** O rótulo da linha (A:216): "Esperando resposta", "Aceita em 20/01, 11h03", "Não aceita", "Sem resposta: vale como recusa". */
export function rotuloDaLinha(situacao: string, respondidaEm: Date | null, fuso: string | null): string {
  switch (situacao) {
    case 'aceita':
      return respondidaEm ? `Aceita em ${dataEHoraNaLoja(respondidaEm, fuso)}` : 'Aceita';
    case 'nao_aceita':
      return 'Não aceita';
    case 'sem_resposta':
      return 'Sem resposta: vale como recusa';
    case 'desmarcada':
      return 'Desmarcada';
    case 'trabalhada':
      return 'Trabalhada';
    default:
      return 'Esperando resposta';
  }
}

/**
 * A 2ª linha (A:216–218): "Atendente de salão · convocada qua., 20/01, 10h40 · responder até o fim de qui., 21/01" e
 * "Auxiliar de cozinha · convocado ter., 19/01, 9h15 · aceitou ter., 19/01, 9h40". O "não aceitou", o prazo que terminou e o
 * desmarcar ficam fora do protótipo. O turno trabalhado (A:228, fase 8): "Atendente de salão · convocada qui., 14/01 · trabalhou; a
 * conta está em Contas do dia".
 */
export function detalheDaLinha(p: {
  funcao: unknown;
  sexo: unknown;
  situacao: string;
  convocadaEm: Date;
  respondidaEm: Date | null;
  desmarcadaEm: Date | null;
  diaUtil: string | null;
  fuso: string | null;
}): string {
  const funcao = String(p.funcao ?? '').trim() || 'Colaborador';
  const c = convocadaOuO(p.sexo);
  if (p.situacao === 'trabalhada') {
    const dia = diaCurto(dataNoFusoDaLoja(p.convocadaEm, p.fuso || 'America/Sao_Paulo'));
    return `${funcao} · ${c ? `${c} ${dia}` : `convocação em ${dia}`} · trabalhou; a conta está em Contas do dia`;
  }
  const quando = diaEHoraNaLoja(p.convocadaEm, p.fuso);
  const partes = [funcao, c ? `${c} ${quando}` : `convocação em ${quando}`];
  if (p.situacao === 'aceita' && p.respondidaEm) partes.push(`aceitou ${diaEHoraNaLoja(p.respondidaEm, p.fuso)}`);
  else if (p.situacao === 'nao_aceita' && p.respondidaEm) partes.push(`não aceitou ${diaEHoraNaLoja(p.respondidaEm, p.fuso)}`);
  else if (p.situacao === 'sem_resposta' && p.diaUtil) partes.push(`o prazo terminou ${diaCurto(p.diaUtil)}`);
  else if (p.situacao === 'desmarcada' && p.desmarcadaEm) partes.push(`desmarcada ${diaEHoraNaLoja(p.desmarcadaEm, p.fuso)}`);
  else if ((p.situacao === 'esperando' || p.situacao === 'enviando') && p.diaUtil) partes.push(`responder até o fim de ${diaCurto(p.diaUtil)}`);
  return partes.join(' · ');
}

/** O vazio da lista (A:212). */
export const VAZIO_DAS_CONVOCACOES = {
  titulo: 'Nenhuma convocação neste período',
  texto: 'Convoque pela Escala: no turno oferecido, toque em "Convocar".',
};

/** O texto do diálogo do desmarcar (A:233). */
export function textoDoDesmarcar(nome: unknown, sexo: unknown, data: string, inicio: string, fim: string): string {
  const nomeTodo = String(nome ?? '').trim();
  const artigo = sexo === 'F' ? 'A ' : sexo === 'M' ? 'O ' : '';
  return (
    `${artigo}${nomeTodo} aceitou o turno de ${diaComAno(data)}, das ${horarioCurto(inicio, fim)}. Desmarcar avisa ` +
    `${aPessoa(nome, sexo)} no WhatsApp e não volta atrás.`
  );
}

// ── A página do trabalhador (A:270–277) ──

/** "Intervalo das 21h às 22h · hora de R$ 50,00" (sem intervalo: só a hora — fora do protótipo). */
export function detalheNaPagina(p: {
  pausaInicio: string | null;
  pausaFim: string | null;
  horaDiaCentavos: number | null;
  periculosidadePct?: number | null;
}): string {
  const hora = p.horaDiaCentavos ? `hora de ${horaNoTexto(reais(p.horaDiaCentavos), p.periculosidadePct)}` : '';
  if (p.pausaInicio && p.pausaFim) return [`Intervalo das ${horarioCurto(p.pausaInicio, p.pausaFim)}`, hora].filter(Boolean).join(' · ');
  return hora ? hora.charAt(0).toLocaleUpperCase('pt-BR') + hora.slice(1) : '';
}

/** A situação da convocação na página: o prazo, o aceito, o não aceito, o prazo que passou. */
export function situacaoNaPagina(situacao: string, respondidaEm: Date | null, diaUtil: string | null, fuso: string | null): string {
  switch (situacao) {
    case 'aceita':
      return respondidaEm ? `Você aceitou em ${dataEHoraNaLoja(respondidaEm, fuso)}` : 'Você aceitou.';
    case 'nao_aceita':
      return 'Você não aceitou. Isso não muda nada no seu contrato.';
    case 'sem_resposta':
      return FRASE_PRAZO_TERMINOU;
    case 'desmarcada':
      return FRASE_CONVOCACAO_DESMARCADA;
    default:
      return diaUtil ? `Responda até o fim de ${diaCurto(diaUtil)}. Sem resposta, vale como recusa.` : 'Responda pelo botão.';
  }
}

// ── Por que a convocação não saiu pelo WhatsApp da loja (fora do protótipo: a tela mostra por pessoa, com o `wa.me`) ──

export function motivoDaConvocacao(resultado: string, nome: string, porque?: PorQueSemModelo | null): string | null {
  const quem = primeiroNomeDe(nome);
  switch (resultado) {
    case 'enviado':
    case 'reservado':
      return null;
    case 'sem_telefone':
      return 'A ficha não tem um celular que sirva: a convocação não saiu.';
    case 'equipe_na_conversa':
      return `A equipe está na conversa com ${quem}: a convocação não saiu pelo WhatsApp da loja. Mande pelo seu WhatsApp.`;
    case 'sem_modelo':
      if (porque === 'qr')
        return 'A loja usa a conexão por QR Code: a convocação não sai sozinha por ela (arrisca o número da loja). Mande pelo seu WhatsApp.';
      if (porque === 'sem_whatsapp') return 'A loja não tem o WhatsApp ligado ao Regem: mande pelo seu WhatsApp.';
      if (porque === 'modelo_pendente')
        return (
          `O modelo da convocação ainda espera a aprovação da Meta, e ${quem} não falou com a loja nas últimas 24 horas. ` +
          'Mande pelo seu WhatsApp.'
        );
      return 'A convocação não saiu pelo WhatsApp da loja (sem o modelo aprovado pela Meta, ou pela conexão por QR Code).';
    case 'fora_da_janela':
      // Fora das 24 h, o modelo da Meta ainda em análise (ou recusado): o envio grava `fora_da_janela` (a seção 2.5).
      if (porque === 'modelo_pendente')
        return (
          `O modelo da convocação ainda espera a aprovação da Meta, e ${quem} não falou com a loja nas últimas 24 horas. ` +
          'Mande pelo seu WhatsApp.'
        );
      return `${quem} não falou com a loja nas últimas 24 horas: a convocação não saiu pelo WhatsApp da loja. Mande pelo seu WhatsApp.`;
    default:
      return 'O WhatsApp da loja não respondeu: a convocação não saiu. Mande pelo seu WhatsApp.';
  }
}

/**
 * O aviso da gaveta "Convocar" ANTES de mandar, quando a convocação não vai sair sozinha pelo WhatsApp da loja (fora do
 * protótipo, como o da oferta): a conexão por QR Code, a loja sem o WhatsApp ligado, o modelo ainda sem a aprovação da Meta.
 */
export function avisoDoCanalDaConvocacao(canal: { tipo: 'cloud' | 'qr' | 'sem_whatsapp'; modelo: string | null }): string | null {
  if (canal.tipo === 'qr')
    return (
      'A loja usa a conexão por QR Code: a convocação não sai sozinha por ela (arrisca o número da loja). Depois de convocar, ' +
      'mande pelo seu WhatsApp: o Regem monta a mensagem.'
    );
  if (canal.tipo === 'sem_whatsapp')
    return 'A loja não tem o WhatsApp ligado ao Regem. Depois de convocar, mande pelo seu WhatsApp: o Regem monta a mensagem.';
  if (canal.modelo !== 'aprovado')
    return (
      'O modelo da convocação ainda espera a aprovação da Meta: agora ela só sai se a pessoa falou com a loja nas últimas 24 ' +
      'horas. Se não, o Regem monta a mensagem para você mandar pelo seu WhatsApp.'
    );
  return null;
}

// ── O que a gaveta e o histórico mostram (A:125, A:189–195) ──

/** "Quem disse que pode" (A:125): "Ana Lima, em seg., 18/01, 19h12". */
export function quemDissePodeNaGaveta(nome: unknown, instante: Date, fuso: string | null | undefined): string {
  return `${String(nome ?? '').trim()}, em ${diaEHoraNaLoja(instante, fuso)}`;
}

/** A linha do prazo no histórico (A:190), no dia útil: "21/01 · Prazo da resposta: até o fim do dia (1 dia útil)". */
export const LINHA_DO_PRAZO = 'Prazo da resposta: até o fim do dia (1 dia útil)';

/** "21/01" — o dia curto do histórico. */
export function diaDoHistorico(iso: string): string {
  const d = String(iso).slice(0, 10);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

// ── "Pede revisão: a mesma pessoa nos mesmos dias" (A:254–259) ──

const DIAS_NO_PLURAL = ['domingos', 'segundas', 'terças', 'quartas', 'quintas', 'sextas', 'sábados'];

/**
 * A linha da revisão (A:256): o título "Igor Campos · auxiliar de cozinha" e o detalhe "3 sábados seguidos à noite: 02, 09 e
 * 16/01 · o motivo de cada um fica gravado". O turno de dia sai sem o "à noite" (fora do protótipo).
 */
export function linhaDaRepeticao(p: { nome: unknown; funcao: unknown; datas: readonly string[]; noite: boolean }): {
  titulo: string;
  detalhe: string;
} {
  const ds = [...p.datas].map((d) => String(d).slice(0, 10)).sort();
  const n = ds.length ? diaDaSemanaNum(ds[0]) : 6;
  const masc = n === 0 || n === 6;
  const quantos = `${ds.length} ${DIAS_NO_PLURAL[n]} ${masc ? 'seguidos' : 'seguidas'}${p.noite ? ' à noite' : ''}`;
  return {
    titulo: `${String(p.nome ?? '').trim()} · ${funcaoNaFrase(p.funcao)}`,
    detalhe: `${quantos}: ${listaDeDias(ds)} · o motivo de cada um fica gravado`,
  };
}
