import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { FUSO_OPERACAO, dataNoFuso, somarDias } from '../../common/data';
import { conferirCupomDoGestor, cupomForaDeVigor, type TipoDoCupom } from '../cardapio/regras-do-cupom';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As regras de calendário e de cadastro das campanhas de Delivery › Marketing, num arquivo só (auditoria de Promoções R1,
// 04/12/2026 — PROMO-R1-16, 17 e 18). O "agora" chega de fora (o relógio do serviço), para o teste fixar a hora.

/** O teto do "não pede há N dias" da Recuperação de clientes (dez anos). A tela usa o mesmo número. */
export const RECUPERACAO_MAX_DIAS = 3650;
/** O teto da validade do cupom automático da campanha, em dias. A tela usa o mesmo número. */
export const CUPOM_MAX_DIAS = 365;

const DIA_DA_SEMANA: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** O dia da semana (0 = domingo … 6 = sábado) e a hora (HH:MM) de um instante, no fuso da operação. */
export function momentoNaOperacao(agora: Date): { dia: number; hhmm: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: FUSO_OPERACAO, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(agora)
      .map((x) => [x.type, x.value]),
  );
  return { dia: DIA_DA_SEMANA[p.weekday] ?? 0, hhmm: `${String(Number(p.hour) % 24).padStart(2, '0')}:${p.minute}` };
}

/** "22:00" e "22:00:00" (a coluna `time` volta com os segundos) viram "22:00:00"; vazio vira null. */
function horaCompleta(v: unknown): string | null {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  return s.length === 5 ? `${s}:00` : s;
}

/**
 * A campanha pode mandar AGORA? Só as agendadas têm janela; as outras mandam sempre.
 *
 * PROMO-R1-17: a faixa que atravessa a meia-noite (sexta das 22h às 2h) tem a madrugada do dia em que ela COMEÇOU — sexta
 * 22h → sábado 2h. Antes, o dia da semana era conferido pelo dia do relógio: a sexta 1h (madrugada da faixa de quinta)
 * passava e o sábado 1h (madrugada da faixa de sexta) era barrado. A virada da semana segue a mesma conta (sábado 22h →
 * domingo 2h; a madrugada de domingo é da faixa de sábado).
 *
 * Campanha antiga com só o início ou só o fim (o cadastro recusa isso desde 04/12/2026) continua valendo o dia todo.
 */
export function dentroDaJanelaDaCampanha(camp: any, agora: Date): boolean {
  if (!camp?.agendada) return true;
  if (camp.inicia_em && agora < new Date(camp.inicia_em)) return false;
  if (camp.termina_em && agora > new Date(camp.termina_em)) return false;
  const { dia, hhmm } = momentoNaOperacao(agora);
  const ini = horaCompleta(camp.hora_inicio);
  const fim = horaCompleta(camp.hora_fim);
  let diaDaFaixa = dia;
  if (ini && fim) {
    const h = `${hhmm}:00`;
    if (ini <= fim) {
      if (h < ini || h > fim) return false;
    } else if (h >= ini) {
      diaDaFaixa = dia; // o começo da faixa, antes da meia-noite: é de hoje
    } else if (h <= fim) {
      diaDaFaixa = (dia + 6) % 7; // a madrugada: é da faixa que começou ontem
    } else {
      return false;
    }
  }
  const dias: unknown[] | null = Array.isArray(camp.dias_semana) && camp.dias_semana.length ? camp.dias_semana : null;
  if (dias && !dias.map(Number).includes(diaDaFaixa)) return false;
  return true;
}

const FORMATO_DA_HORA = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/**
 * O horário de envio da campanha (PROMO-R1-17, decisão do dono de 04/12/2026 — a recomendada): os dois vazios = o dia todo;
 * os dois preenchidos = a faixa; SÓ um deles é recusado (400) antes de gravar qualquer coisa — com início às 19h e sem fim,
 * a rotina mandava ao meio-dia.
 */
export function lerHorarioDaCampanha(horaInicio: unknown, horaFim: unknown): { horaInicio: string | null; horaFim: string | null } {
  const ler = (v: unknown, nome: string): string | null => {
    if (v == null || v === '') return null;
    if (typeof v !== 'string' || !FORMATO_DA_HORA.test(v.trim()))
      throw new BadRequestException(`O horário de ${nome} da campanha precisa estar no formato HH:MM.`);
    return v.trim();
  };
  const ini = ler(horaInicio, 'início');
  const fim = ler(horaFim, 'fim');
  if (ini && !fim)
    throw new BadRequestException('Informe também o horário de fim da campanha (ou deixe os dois horários vazios para mandar o dia todo).');
  if (fim && !ini)
    throw new BadRequestException('Informe também o horário de início da campanha (ou deixe os dois horários vazios para mandar o dia todo).');
  return { horaInicio: ini, horaFim: fim };
}

/** Inteiro positivo vindo do corpo ou da consulta: número inteiro, ou texto só com dígitos. O resto vira NaN. */
function inteiro(v: unknown): number {
  if (typeof v === 'number') return Number.isInteger(v) ? v : NaN;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return NaN;
}

/**
 * Os dias do "não pede há N dias" da Recuperação de clientes (PROMO-R1-18): inteiro de 1 a RECUPERACAO_MAX_DIAS, na prévia e
 * no criar. Antes, −1 (ou 0, ou vazio) tirava o filtro e a campanha de recuperação ia para quem comprou ontem. Fora da
 * Recuperação, o valor não conta.
 */
export function lerDiasDeRecuperacao(segmento: unknown, valor: unknown): number | undefined {
  if (segmento !== 'recuperacao') return undefined;
  const n = inteiro(valor);
  if (!Number.isInteger(n) || n < 1 || n > RECUPERACAO_MAX_DIAS)
    throw new BadRequestException(`Recuperação de clientes: informe os dias sem pedir como um número inteiro, de 1 a ${RECUPERACAO_MAX_DIAS}.`);
  return n;
}

/** Os dias de validade do cupom automático: inteiro de 1 a CUPOM_MAX_DIAS; vazio = sem duração (vale a data fixa, se houver). */
export function lerDuracaoDoCupom(valor: unknown): number | null {
  if (valor == null || valor === '') return null;
  const n = inteiro(valor);
  if (!Number.isInteger(n) || n < 1 || n > CUPOM_MAX_DIAS)
    throw new BadRequestException(`A validade do cupom precisa ser um número inteiro de dias, de 1 a ${CUPOM_MAX_DIAS}.`);
  return n;
}

/**
 * A validade (AAAA-MM-DD) do cupom de N dias criado agora (PROMO-R1-16): N dias depois do DIA DA OPERAÇÃO. Antes, a conta
 * era em UTC — às 22h de 04/12 em São Paulo já é 05/12 em UTC, e o cupom de 1 dia ganhava o dia 06/12.
 */
export function validadeDoCupom(agora: Date, dias: number): string {
  return somarDias(dataNoFuso(agora), dias);
}

// ─── O CUPOM DA CAMPANHA (auditoria de Promoções R1b, 06/12/2026 — PROMO-R1-32 e PROMO-R1-54) ────────────────────────────────
// Antes, o código ia para a campanha sem conferência nenhuma: o cupom que JÁ existia (o frete grátis da campanha anterior, que o
// formulário guardou) era reaproveitado calado para a campanha de 10% — os clientes recebiam "10% de desconto" com um código de
// frete grátis; e o código que NÃO existia (com "Criar o cupom" desmarcado) era gravado na campanha e mandado a todos sem cupom
// nenhum por trás. Agora uma decisão só, a mesma na conferência da tela (`GET /campanhas/cupom`) e no criar (dentro da transação
// que grava a campanha — V74):
//  · sem código → a campanha não leva cupom;
//  · código novo: com "Criar o cupom" → cria com o tipo, o valor e a validade pedidos; sem → 400 (não existe);
//  · código que existe: desativado, vencido ou esgotado → 400 com o motivo (a campanha mandaria um código que não vale);
//    com "Criar o cupom" e outro tipo, valor ou validade → 409 com o cupom gravado (a campanha nunca troca o cupom calada);
//    sem "Criar o cupom" (usar o cupom como está) → só o tipo de campanha confere: frete grátis pede cupom de frete grátis, e a de
//    desconto, cupom de desconto. O "Válido de" no futuro não recusa: a campanha agendada pode começar antes dele.

/** O cupom já gravado com o código da campanha, como a decisão lê (`usos` = os usos gravados, de todos os clientes). */
export type CupomGravado = {
  codigo: string;
  tipo: string;
  valor: unknown;
  validade: unknown;
  maxUsos?: unknown;
  ativo: boolean;
  usos: number;
};

/** O que a campanha pede do cupom: o código e, com `criar`, o tipo, o valor e a validade do cupom que ela criaria. */
export type CupomPedido = {
  codigo: string;
  criar: boolean;
  /** O tipo que a campanha anuncia: frete grátis ou desconto (percentual ou valor). */
  familia: 'fretegratis' | 'desconto';
  tipo: TipoDoCupom;
  /** Conferido pelo `conferirCupomDoGestor` (texto numérico); '0' no frete grátis e fora do "criar". */
  valor: string;
  validade: string | null;
  maxPorCliente: number | null;
};

/** Um campo do cupom gravado que difere do que a campanha pede. */
export type DivergenciaDoCupom = { campo: 'tipo' | 'valor' | 'validade'; gravado: string; pedido: string };

/** O cupom em poucas palavras, para a tela e para o 409. */
export type ResumoDoCupom = { codigo: string; tipo: string; valor: string; validade: string | null; ativo: boolean; descricao: string };

export type DecisaoDoCupom =
  | { acao: 'nenhum' }
  | { acao: 'criar'; pedido: CupomPedido }
  | { acao: 'usar'; pedido: CupomPedido; cupom: ResumoDoCupom }
  | {
      acao: 'recusar';
      status: 400 | 409;
      code: 'CUPOM_NAO_EXISTE' | 'CUPOM_INATIVO' | 'CUPOM_VENCIDO' | 'CUPOM_ESGOTADO' | 'CUPOM_DIFERENTE';
      message: string;
      cupom: ResumoDoCupom | null;
      divergencias: DivergenciaDoCupom[];
    };

/** O dia (AAAA-MM-DD) de uma coluna `date` — texto do banco ou `Date`; vazio = sem data. */
function diaDe(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}
const diaBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const numeroBr = (v: unknown) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/** "frete grátis", "10% de desconto", "R$ 5 de desconto". */
export function descricaoDoTipo(tipo: string, valor: unknown): string {
  if (tipo === 'fretegratis') return 'frete grátis';
  if (tipo === 'valor') return `R$ ${Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} de desconto`;
  return `${numeroBr(valor)}% de desconto`;
}
const descricaoDaValidade = (validade: string | null) => (validade ? `vale até ${diaBr(validade)}` : 'sem data de fim');

/** O cupom gravado em poucas palavras ("frete grátis, vale até 05/12/2026"). */
export function resumoDoCupom(c: CupomGravado): ResumoDoCupom {
  const validade = diaDe(c.validade);
  const valor = c.tipo === 'fretegratis' ? '0' : String(Number(c.valor ?? 0));
  return {
    codigo: c.codigo,
    tipo: c.tipo,
    valor,
    validade,
    ativo: !!c.ativo,
    descricao: `${descricaoDoTipo(c.tipo, valor)}, ${descricaoDaValidade(validade)}${c.ativo ? '' : ' (desativado)'}`,
  };
}

/**
 * O cupom que a campanha pede, conferido (400 com o motivo antes de qualquer gravação — V86). `agora` = o relógio do serviço
 * (a validade de N dias conta do dia da operação — PROMO-R1-16). `null` = a campanha não leva cupom.
 */
export function lerCupomDaCampanha(tipoCampanha: string, dto: any, agora: Date): CupomPedido | null {
  const codigo = String(dto?.cupomCodigo ?? '').trim().toUpperCase();
  if (!codigo) return null;
  if (codigo.length > 40) throw new BadRequestException('O código do cupom tem no máximo 40 caracteres.');
  const criar = dto?.criarCupom === true;
  const tipo: TipoDoCupom =
    tipoCampanha === 'frete_gratis' ? 'fretegratis' : ['valor', 'fretegratis'].includes(dto?.cupomTipo) ? dto.cupomTipo : 'percentual';
  const familia = tipo === 'fretegratis' ? 'fretegratis' : 'desconto';
  if (!criar) return { codigo, criar, familia, tipo, valor: '0', validade: null, maxPorCliente: null };
  const duracao = lerDuracaoDoCupom(dto?.cupomDuracaoDias);
  const validade = duracao ? validadeDoCupom(agora, duracao) : dto?.cupomValidade || null;
  // O cupom da campanha passa pela MESMA conferência do cadastro de cupons (PROMO-R1-05, V109).
  const c = conferirCupomDoGestor({ tipo, valor: dto?.cupomValor, validade, maxPorCliente: dto?.cupomMaxPorCliente });
  return { codigo, criar, familia, tipo: c.tipo, valor: c.valor, validade: c.validade, maxPorCliente: c.maxPorCliente };
}

/** A decisão sobre o cupom da campanha (ver o começo desta seção). `hoje` = o dia da operação (`hojeISO()`). */
export function decidirCupomDaCampanha(pedido: CupomPedido | null, gravado: CupomGravado | null, hoje: string): DecisaoDoCupom {
  if (!pedido) return { acao: 'nenhum' };
  const { codigo } = pedido;
  if (!gravado) {
    if (pedido.criar) return { acao: 'criar', pedido };
    return {
      acao: 'recusar',
      status: 400,
      code: 'CUPOM_NAO_EXISTE',
      message:
        `Não há cupom com o código ${codigo}: a campanha mandaria um código que não vale. Marque "Criar o cupom no Regem" ` +
        'para a campanha criar o cupom, ou use o código de um cupom que já existe (PDV · Balcão › Cupons).',
      cupom: null,
      divergencias: [],
    };
  }
  const resumo = resumoDoCupom(gravado);
  const recusa = (code: 'CUPOM_INATIVO' | 'CUPOM_VENCIDO' | 'CUPOM_ESGOTADO', message: string): DecisaoDoCupom => ({
    acao: 'recusar',
    status: 400,
    code,
    message,
    cupom: resumo,
    divergencias: [],
  });
  const ajuste = 'Use outro código ou ajuste o cupom em PDV · Balcão › Cupons.';
  if (!gravado.ativo) return recusa('CUPOM_INATIVO', `O cupom ${codigo} está desativado: a campanha mandaria um código que não vale. ${ajuste}`);
  // A mesma régua do cardápio para o vencido e o esgotado (V74), sem o "Válido de" (a campanha pode começar antes dele).
  const fora = cupomForaDeVigor({ validade: gravado.validade, maxUsos: gravado.maxUsos }, gravado.usos, hoje);
  if (fora === 'Cupom expirado.')
    return recusa('CUPOM_VENCIDO', `O cupom ${codigo} venceu em ${diaBr(resumo.validade ?? hoje)}: a campanha mandaria um código que não vale. ${ajuste}`);
  if (fora) return recusa('CUPOM_ESGOTADO', `O cupom ${codigo} esgotou (o limite de usos foi atingido): a campanha mandaria um código que não vale. ${ajuste}`);

  const divergencias: DivergenciaDoCupom[] = [];
  const familiaGravada = gravado.tipo === 'fretegratis' ? 'fretegratis' : 'desconto';
  if (pedido.criar) {
    if (gravado.tipo !== pedido.tipo)
      divergencias.push({ campo: 'tipo', gravado: descricaoDoTipo(gravado.tipo, resumo.valor), pedido: descricaoDoTipo(pedido.tipo, pedido.valor) });
    else if (pedido.tipo !== 'fretegratis' && Number(resumo.valor) !== Number(pedido.valor))
      divergencias.push({ campo: 'valor', gravado: descricaoDoTipo(gravado.tipo, resumo.valor), pedido: descricaoDoTipo(pedido.tipo, pedido.valor) });
    if (resumo.validade !== (pedido.validade ?? null))
      divergencias.push({ campo: 'validade', gravado: descricaoDaValidade(resumo.validade), pedido: descricaoDaValidade(pedido.validade) });
  } else if (familiaGravada !== pedido.familia) {
    divergencias.push({
      campo: 'tipo',
      gravado: descricaoDoTipo(gravado.tipo, resumo.valor),
      pedido: pedido.familia === 'fretegratis' ? 'frete grátis' : 'desconto',
    });
  }
  if (divergencias.length)
    return {
      acao: 'recusar',
      status: 409,
      code: 'CUPOM_DIFERENTE',
      message:
        `O código ${codigo} já é de um cupom com outros dados (${resumo.descricao}); a campanha pede ` +
        `${divergencias.map((d) => d.pedido).join(', ')}. A campanha não troca o cupom: use outro código` +
        (pedido.criar ? ' ou desmarque "Criar o cupom no Regem" para usar o cupom como ele está.' : ' ou escolha o tipo de campanha do cupom.'),
      cupom: resumo,
      divergencias,
    };
  return { acao: 'usar', pedido, cupom: resumo };
}

// ─── A CHAVE DA CRIAÇÃO (PROMO-R1-36, V149) ───────────────────────────────────────────────────────────────────────────────────
// A tela manda uma chave por intenção de criar (a mesma até chegar a resposta, também depois de recarregar): o id da campanha sai
// dela (`uuidDeChave('campanha', empresa, chave)`), e a assinatura do pedido inteiro fica gravada na campanha. O reenvio com a
// mesma chave e o mesmo pedido devolve a campanha já criada; com outro pedido, 409 com a campanha gravada.

const FORMA_DA_CHAVE = /^[A-Za-z0-9_-]{8,100}$/;

/** A chave da criação, se veio (vazia = sem chave — o Mister cria sem); fora do formato → 400. */
export function lerChaveDaCriacao(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !FORMA_DA_CHAVE.test(v.trim()))
    throw new BadRequestException('A chave da criação da campanha veio fora do formato: recarregue a tela e crie de novo.');
  return v.trim();
}

/** O texto estável de um valor: chaves em ordem, `undefined` fora (o mesmo pedido dá sempre o mesmo texto). */
function textoEstavel(v: unknown): string {
  const normal = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map((y) => (y === undefined ? null : normal(y)));
    if (x && typeof x === 'object' && !(x instanceof Date)) {
      const o = x as Record<string, unknown>;
      return Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => ((acc[k] = normal(o[k])), acc), {});
    }
    return x;
  };
  return JSON.stringify(normal(v) ?? null);
}

/** A assinatura (sha256) do pedido de criação já normalizado — o que a repetição compara (V149). */
export function assinaturaDaCriacao(pedido: Record<string, unknown>): string {
  return createHash('sha256').update(textoEstavel(pedido)).digest('hex');
}

// ─── AS LISTAS DO MARKETING EM PÁGINAS (PROMO-R1-55 e PROMO-R1-56, V39) ──────────────────────────────────────────────────────
// O histórico parava nas 50 campanhas mais novas (a 51ª, ainda em envio, sumia da lista que oferece "pausar") e a lista de quem
// pediu SAIR parava em 500 e mostrava 500 como o total. Agora: páginas pela posição (criação + id, sem perder os microssegundos),
// o filtro no `where` e o total contado no banco, à parte da página.

/** As situações do histórico que a tela filtra (o `status` gravado). "Em envio" = `enviando` (ativa ou aguardando a janela). */
export const SITUACOES_DO_HISTORICO = ['enviando', 'pausada', 'concluida'] as const;
export type SituacaoDoHistorico = (typeof SITUACOES_DO_HISTORICO)[number];
/** O tamanho padrão e o teto de uma página (a tela usa o mesmo número). */
export const PAGINA_DAS_LISTAS = 20;
export const PAGINA_MAX_DAS_LISTAS = 100;
/** O teto da busca na lista de SAIR (a tela usa o mesmo número). */
export const BUSCA_MAX_DA_SAIDA = 60;

const FORMA_DA_POSICAO = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export type PosicaoDaLista = { criado: string; id: string };

function lerPosicao(v: unknown): PosicaoDaLista | null {
  if (v === undefined || v === null || v === '') return null;
  const m = typeof v === 'string' ? FORMA_DA_POSICAO.exec(v.trim()) : null;
  if (!m || Number.isNaN(Date.parse(m[1]))) throw new BadRequestException('Posição da lista inválida: recarregue a tela.');
  return { criado: m[1], id: m[2].toLowerCase() };
}

function lerLimite(v: unknown): number {
  if (v === undefined || v === null || v === '') return PAGINA_DAS_LISTAS;
  const n = inteiro(v);
  if (!Number.isInteger(n) || n < 1 || n > PAGINA_MAX_DAS_LISTAS)
    throw new BadRequestException(`Página inválida: peça de 1 a ${PAGINA_MAX_DAS_LISTAS} linhas.`);
  return n;
}

export type ConsultaDoHistorico = { situacao: SituacaoDoHistorico | null; apos: PosicaoDaLista | null; limite: number };
export type ConsultaDaSaida = { busca: string | null; apos: PosicaoDaLista | null; limite: number };

/** A consulta do histórico de campanhas (`GET /campanhas`): situação da lista fechada, posição e tamanho — o resto é 400 (V158). */
export function lerConsultaDoHistorico(q: { situacao?: unknown; apos?: unknown; limite?: unknown } = {}): ConsultaDoHistorico {
  let situacao: SituacaoDoHistorico | null = null;
  if (q.situacao !== undefined && q.situacao !== null && q.situacao !== '') {
    if (!(SITUACOES_DO_HISTORICO as readonly unknown[]).includes(q.situacao))
      throw new BadRequestException('Situação inválida: escolha em envio, pausada ou concluída.');
    situacao = q.situacao as SituacaoDoHistorico;
  }
  return { situacao, apos: lerPosicao(q.apos), limite: lerLimite(q.limite) };
}

/** A consulta da lista de SAIR (`GET /campanhas/optout`): busca (nome ou número), posição e tamanho. */
export function lerConsultaDaSaida(q: { busca?: unknown; apos?: unknown; limite?: unknown } = {}): ConsultaDaSaida {
  let busca: string | null = null;
  if (q.busca !== undefined && q.busca !== null && q.busca !== '') {
    if (typeof q.busca !== 'string') throw new BadRequestException('Busca inválida.');
    const b = q.busca.trim();
    if (b.length > BUSCA_MAX_DA_SAIDA) throw new BadRequestException(`A busca tem no máximo ${BUSCA_MAX_DA_SAIDA} caracteres.`);
    busca = b || null;
  }
  return { busca, apos: lerPosicao(q.apos), limite: lerLimite(q.limite) };
}
