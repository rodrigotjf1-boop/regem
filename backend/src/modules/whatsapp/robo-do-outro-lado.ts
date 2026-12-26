import { sql } from 'drizzle-orm';
import { chaveTelefone } from '../../common/telefone-chave';
import { normalizar } from '../cardapio/robo-consultas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ROBÔ DO OUTRO LADO (Bloco 4 do plano de 31/10/2026 — pedido do dono: "detecção de respostas automáticas para não
// conversar com outro chatbot, sem confundir humano"). Do outro lado pode estar a resposta automática de outra empresa
// (o WhatsApp Business de um fornecedor, um menu "digite 1", outro assistente virtual) — e os dois robôs ficam
// respondendo um ao outro sem fim, pelo número da loja.
//
// A regra aprovada: DOIS sinais diferentes, ou o TETO de mensagens, e o Regem deixa a mensagem do robô SEM RESPOSTA. Um sinal
// sozinho nunca basta: gente de verdade escreve "não entendi sua mensagem", cola um endereço comprido logo depois da pergunta ou
// manda a mesma pergunta duas vezes. Os sinais:
//   • texto de resposta automática ("mensagem automática", "digite 1", "opção inválida", "em breve retornaremos", "estou
//     processando sua mensagem", um menu numerado de 3 linhas ou mais);
//   • rapidez: duas mensagens compridas que chegam poucos segundos depois da nossa — mais rápido do que alguém lê e digita
//     (botão tocado e mensagem curta não contam);
//   • repetição: a mesma mensagem comprida chegando de novo (o menu que volta, o "opção inválida").
// O teto é o laço que nenhum pedido de verdade alcança: mensagens demais nossas ou dele em 10 minutos.
// Só olha o que CHEGOU (as nossas respostas nunca contam como sinal).
//
// NENHUM CASO NO ATENDIMENTO (dono, 26/12/2026): "quando detectar um robô não tem necessidade de jogar para atendimento". Até ali o
// detector abria um chamado "Parece um atendimento automático do outro lado" e a conversa ficava calada até alguém resolver — o
// mesmo robô escrevia às 7h e às 21h, todo dia, e a equipe tinha 8 desses casos num mês; e a PESSOA que escreveu depois do robô, do
// mesmo número, ficou sem resposta. Agora a decisão é por MENSAGEM, sem nada gravado:
//   • a mensagem que parece do robô fica sem resposta (só o log);
//   • a que parece de uma PESSOA — curta, tocada, falada, ou escrita sem pressa — é respondida, mesmo com o robô na conversa
//     (`deUmaPessoa`), com um teto menor de respostas nossas (`TETO_COM_SINAIS`), para um robô de frases curtas não segurar a gente;
//   • o robô JÁ CONHECIDO fica sem resposta desde a primeira mensagem do dia: o mesmo texto automático que este número já mandou
//     duas vezes ou mais nos últimos 30 dias (`textosAutomaticosDoNumero`; só na API oficial, a que grava a conversa).

export type MensagemDaConversa = { direcao: 'entrada' | 'saida'; texto: string | null; tipo?: string | null; em: Date };

/** A conversa olhada: os últimos 30 minutos. */
export const JANELA_MIN = 30;
/** Resposta comprida que chega em até 4 s depois da nossa: ninguém lê e digita tão rápido. */
export const RAPIDO_MS = 4000;
export const CARACTERES_DA_RAPIDA = 40;
export const CARACTERES_DA_REPETIDA = 15;
/** O teto em 10 minutos. Um pedido inteiro conduzido pelo Regem leva umas 15 respostas nossas. */
export const TETO_SAIDAS = 30;
export const TETO_ENTRADAS = 40;
/** Com os sinais de robô na conversa, as respostas nossas em 10 minutos param aqui (a pessoa que assumiu cabe nelas). */
export const TETO_COM_SINAIS = 8;
/** Texto que chega em até 1 minuto depois da nossa, comprido: não dá para dizer que é de uma pessoa. */
export const SEM_PRESSA_MS = 60_000;
/** O robô já conhecido: o mesmo texto automático nos últimos 30 dias. */
export const DIAS_DO_CONHECIDO = 30;
const DEZ_MIN = 10 * 60_000;

export type Sinal = 'texto_automatico' | 'rapidez' | 'repeticao';
export type Avaliacao = { robo: boolean; sinais: Sinal[]; teto: boolean };

const AUTOMATICA: RegExp[] = [
  /\b(mensagem|resposta|atendimento) automatic[ao]\b/,
  /\benviada automaticamente\b/,
  /\bassistente virtual\b/,
  /\bsou (o |a |um |uma )?(robo|bot|chatbot|assistente)\b/,
  /\bdigite (o numero|a opcao|uma opcao|\d)/,
  /\b(escolha|selecione) (uma|a) (das )?opc(ao|oes)\b/,
  /\bopcao invalida\b/,
  /\bnao (entendi|reconheci) (a |sua |a sua )?(mensagem|resposta|opcao)\b/,
  /\bobrigad[oa] (por|pelo) (entrar em )?contato\b/,
  /\bem breve (retornaremos|responderemos|entraremos|um de nossos|um atendente|voce sera atendid)/,
  /\b(nosso|o) horario de atendimento\b/,
  /\bfora do (nosso )?horario\b/,
  /\bprotocolo( de atendimento)?( n| numero)? ?\d{4,}/,
  // O robô que avisa que está pensando (25 e 26/12/2026: "Aguarde um momento, estou processando sua mensagem 🤖").
  /\b(estou|estamos) processando (a )?sua (mensagem|solicitacao|resposta)\b/,
];

/** "1 - Pedidos / 2 - Financeiro / 3 - Falar com…": três linhas ou mais começando por número (ou 1️⃣) e um separador. */
export function menuNumerado(texto: unknown): boolean {
  const linhas = String(texto ?? '').split(/\r?\n/);
  const numeradas = linhas.filter((l) => /^\s*(\*?\d{1,2}\*?\s*[-–).:]|[0-9]️?⃣)\s*\S/.test(l));
  return numeradas.length >= 3;
}

/** Texto típico de resposta automática (ou um menu numerado). */
export function textoAutomatico(texto: unknown): boolean {
  if (menuNumerado(texto)) return true;
  const t = normalizar(texto);
  return !!t && AUTOMATICA.some((r) => r.test(t));
}

const ehDigitada = (m: MensagemDaConversa) => !m.tipo || m.tipo === 'text';

/**
 * A conversa recente diz que do outro lado é um robô? `conversa` em qualquer ordem; `agora` é a hora da mensagem que
 * acabou de chegar (ela já deve estar na conversa).
 */
export function avaliarRoboDoOutroLado(conversa: MensagemDaConversa[], agora: Date = new Date()): Avaliacao {
  const desde = agora.getTime() - JANELA_MIN * 60_000;
  const recente = conversa
    .filter((m) => m && m.em instanceof Date && !isNaN(m.em.getTime()) && m.em.getTime() >= desde && m.em.getTime() <= agora.getTime() + 60_000)
    .sort((a, b) => a.em.getTime() - b.em.getTime());
  const entradas = recente.filter((m) => m.direcao === 'entrada');
  const sinais: Sinal[] = [];

  if (entradas.some((m) => textoAutomatico(m.texto))) sinais.push('texto_automatico');

  // Rapidez: a mensagem comprida digitada que chega logo depois da nossa — duas vezes.
  let rapidas = 0;
  let ultimaSaida: number | null = null;
  for (const m of recente) {
    if (m.direcao === 'saida') {
      ultimaSaida = m.em.getTime();
      continue;
    }
    if (ultimaSaida != null && ehDigitada(m) && String(m.texto ?? '').trim().length >= CARACTERES_DA_RAPIDA) {
      const dt = m.em.getTime() - ultimaSaida;
      if (dt >= 0 && dt <= RAPIDO_MS) rapidas++;
    }
    ultimaSaida = null; // só a primeira resposta depois da nossa conta
  }
  if (rapidas >= 2) sinais.push('rapidez');

  // Repetição: a mesma mensagem comprida mais de uma vez.
  const vistas = new Map<string, number>();
  for (const m of entradas) {
    const t = normalizar(m.texto);
    if (t.length < CARACTERES_DA_REPETIDA) continue;
    vistas.set(t, (vistas.get(t) ?? 0) + 1);
  }
  if ([...vistas.values()].some((n) => n >= 2)) sinais.push('repeticao');

  const dezMin = agora.getTime() - DEZ_MIN;
  const ultimos = recente.filter((m) => m.em.getTime() >= dezMin);
  const teto =
    ultimos.filter((m) => m.direcao === 'saida').length >= TETO_SAIDAS || ultimos.filter((m) => m.direcao === 'entrada').length >= TETO_ENTRADAS;

  return { robo: teto || sinais.length >= 2, sinais, teto };
}

/** A mensagem que acabou de chegar, como o portão a recebe. */
export type MensagemDeAgora = { texto: string | null; tipo?: string | null };

/** Chega ao Regem sem conteúdo nenhum: o WhatsApp não entrega o que é (enquete, lista de outro robô…). */
const SEM_CONTEUDO = new Set(['unsupported', 'unknown', 'system']);

/**
 * Com o robô na conversa, ESTA mensagem é de uma pessoa? A que foi tocada, falada ou é uma foto ou localização; a escrita curta
 * ("oi", "tem alguém aí?"); e a comprida que não chegou logo depois da nossa. Nunca a que não trouxe conteúdo, a de texto
 * automático e a que repete, palavra por palavra, outra que este número já mandou.
 */
export function deUmaPessoa(atual: MensagemDeAgora, conversa: MensagemDaConversa[], agora: Date = new Date()): boolean {
  const tipo = String(atual?.tipo ?? 'text');
  if (SEM_CONTEUDO.has(tipo)) return false;
  if (tipo !== 'text') return true;
  const texto = String(atual?.texto ?? '').trim();
  if (!texto || textoAutomatico(texto)) return false;
  const t = normalizar(texto);
  if (t.length >= CARACTERES_DA_REPETIDA && conversa.filter((m) => m.direcao === 'entrada' && normalizar(m.texto) === t).length >= 2) return false;
  if (texto.length < CARACTERES_DA_RAPIDA) return true;
  const nossas = conversa.filter((m) => m.direcao === 'saida' && m.em.getTime() <= agora.getTime()).map((m) => m.em.getTime());
  return !nossas.length || agora.getTime() - Math.max(...nossas) > SEM_PRESSA_MS;
}

/** As nossas mensagens dos últimos 10 minutos. */
const nossasEmDezMin = (conversa: MensagemDaConversa[], agora: Date) =>
  conversa.filter((m) => m.direcao === 'saida' && m.em.getTime() >= agora.getTime() - DEZ_MIN).length;

/** Vale perguntar ao histórico se é um robô já conhecido? Só a mensagem sem conteúdo e a de texto automático (o resto não consulta). */
export function podeSerRoboConhecido(atual: MensagemDeAgora): boolean {
  return SEM_CONTEUDO.has(String(atual?.tipo ?? 'text')) || textoAutomatico(atual?.texto);
}

// ───────────────────────── a conversa recente ─────────────────────────

const linhasDe = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/** API oficial: a conversa dos últimos 30 minutos, do que o Regem grava (`whatsapp_mensagem`, mig 215 — só nuvem). */
export async function conversaRecenteOficial(db: any, tenantId: string, telefone: string): Promise<MensagemDaConversa[]> {
  const r = await db.execute(sql`
    select direcao, texto, tipo, criado_em
      from whatsapp_mensagem
     where tenant_id = ${tenantId}::uuid and telefone = ${telefone}
       and criado_em >= now() - make_interval(mins => ${JANELA_MIN}::int)
     order by criado_em desc
     limit 80`);
  return linhasDe(r).map((x: any) => ({
    direcao: x.direcao === 'saida' ? 'saida' : 'entrada',
    texto: x.texto ?? null,
    tipo: x.tipo ?? null,
    em: x.criado_em instanceof Date ? x.criado_em : new Date(x.criado_em),
  }));
}

// Evolution: o Regem não grava as mensagens dela — a conversa recente fica na memória deste processo (como o "juntar
// mensagens" e o registro de envios): com mais de uma réplica, cada uma vê parte da conversa e o detector só fica mais
// lento para decidir (nunca cala à toa). A chave é a instância + a chave do telefone.
const MAX_POR_CONVERSA = 60;
const MAX_CONVERSAS = 5000;
const memoria = new Map<string, MensagemDaConversa[]>();

export const chaveDaMemoria = (instancia: unknown, telefone: unknown): string | null => {
  const k = chaveTelefone(String(telefone ?? ''));
  const i = String(instancia ?? '').trim();
  return k && i ? `${i}:${k}` : null;
};

/** Guarda uma mensagem da conversa (entrada ou a resposta do Regem), tirando o que passou da janela. */
export function anotarNaMemoria(chave: string | null, m: MensagemDaConversa): void {
  if (!chave) return;
  const desde = m.em.getTime() - JANELA_MIN * 60_000;
  const lista = (memoria.get(chave) ?? []).filter((x) => x.em.getTime() >= desde);
  lista.push(m);
  if (lista.length > MAX_POR_CONVERSA) lista.splice(0, lista.length - MAX_POR_CONVERSA);
  memoria.delete(chave); // reinsere no fim: a mais antiga sai primeiro quando passa do limite
  memoria.set(chave, lista);
  if (memoria.size > MAX_CONVERSAS) {
    const primeira = memoria.keys().next().value;
    if (primeira !== undefined) memoria.delete(primeira);
  }
}

export function conversaNaMemoria(chave: string | null): MensagemDaConversa[] {
  return chave ? [...(memoria.get(chave) ?? [])] : [];
}

/** Só para teste. */
export function esquecerConversas(): void {
  memoria.clear();
}

// ───────────────────────── calar ─────────────────────────

/**
 * API oficial: este número já mandou o MESMO texto automático duas vezes ou mais nos últimos 30 dias? São os dois sinais de sempre
 * (texto automático e repetição), lidos do que ficou gravado: o robô que escreve todo dia fica sem resposta desde a primeira
 * mensagem. Uma consulta pelo índice da conversa, e só quando a mensagem pode ser de robô (`podeSerRoboConhecido`).
 */
export async function roboJaConhecido(db: any, tenantId: string, telefone: string): Promise<boolean> {
  const r = await db.execute(sql`
    select texto, count(*)::int as vezes
      from whatsapp_mensagem
     where tenant_id = ${tenantId}::uuid and telefone = ${telefone} and direcao = 'entrada' and tipo = 'text' and texto is not null
       and criado_em >= now() - make_interval(days => ${DIAS_DO_CONHECIDO}::int)
     group by texto
    having count(*) >= 2
     order by 2 desc, 1
     limit 50`);
  return linhasDe(r).some((x: any) => normalizar(x.texto).length >= CARACTERES_DA_REPETIDA && textoAutomatico(x.texto));
}

export type PorQueCalou = 'robo' | 'robo_conhecido' | 'teto';

/**
 * O portão do robô do outro lado, nas duas vias: a mensagem que acabou de chegar fica sem resposta? Nada é gravado e nenhum caso é
 * aberto — a próxima mensagem é decidida de novo. `gravada` = a conversa está no banco (API oficial), e o robô já conhecido
 * pode ser procurado nela.
 */
export async function portaoDoRoboDoOutroLado(
  db: any,
  e: { tenantId: string; telefone: string; conversa: MensagemDaConversa[]; atual: MensagemDeAgora; gravada?: boolean },
): Promise<{ calar: boolean; porque: PorQueCalou | null; avaliacao: Avaliacao }> {
  const agora = new Date(Math.max(Date.now(), ...e.conversa.map((m) => m.em.getTime())));
  const avaliacao = avaliarRoboDoOutroLado(e.conversa, agora);
  if (avaliacao.teto) return { calar: true, porque: 'teto', avaliacao };
  if (avaliacao.robo) {
    if (!deUmaPessoa(e.atual, e.conversa, agora)) return { calar: true, porque: 'robo', avaliacao };
    const demais = nossasEmDezMin(e.conversa, agora) >= TETO_COM_SINAIS;
    return { calar: demais, porque: demais ? 'teto' : null, avaliacao };
  }
  if (e.gravada && podeSerRoboConhecido(e.atual) && (await roboJaConhecido(db, e.tenantId, e.telefone)))
    return { calar: true, porque: 'robo_conhecido', avaliacao };
  return { calar: false, porque: null, avaliacao };
}
