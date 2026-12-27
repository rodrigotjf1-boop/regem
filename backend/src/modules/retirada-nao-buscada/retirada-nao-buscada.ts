import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { exigirBooleano } from '../../common/exigir';
import { chaveTelefone } from '../../common/telefone-chave';
import { semCelularDa99 } from '../../common/telefone-da-99';
import { MENSAGEM_MAX, normalizar, primeiroNome } from '../chegada/chegada';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RETIRADA QUE NINGUÉM BUSCA (pedido do dono, 26/12/2026; mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`).
// Os ajustes, a conta do tempo, a classificação e os textos — sem banco, testável.

/** Por quanto tempo um pedido não buscado conta (RS-8). */
export const DIAS_QUE_CONTAM = 180;
/** "Estou a caminho" e o "Esperar mais 10 min" da loja (RS-5). */
export const MINUTOS_A_MAIS = 10;
/** A rotina só olha o pedido pronto há até este tempo: o esquecido de ontem não acorda ninguém. */
export const HORAS_DA_ROTINA = 3;

export const PRAZOS_1 = [5, 10, 15, 20, 30] as const;
export const PRAZOS_2 = [10, 15, 20, 30, 40, 60] as const;
export const BLOQUEIA_COM = [2, 3, 4, 5] as const;
export const CONTA_DE = ['prometida', 'pronto'] as const;
export type ContaDe = (typeof CONTA_DE)[number];

export type AjusteDaRetirada = {
  avisaCliente: boolean;
  abreCaso: boolean;
  prazo1Min: number;
  prazo2Min: number;
  contaDe: ContaDe;
  bloqueia: boolean;
  bloqueiaCom: number;
  bloqueadoPagaAntes: boolean;
};

/** O aviso ao cliente, o caso e o bloqueio nascem DESLIGADOS (a loja liga); o contador do cartão vale para todas. */
export const AJUSTE_DA_RETIRADA_PADRAO: AjusteDaRetirada = {
  avisaCliente: false,
  abreCaso: false,
  prazo1Min: 10,
  prazo2Min: 20,
  contaDe: 'prometida',
  bloqueia: false,
  bloqueiaCom: 3,
  bloqueadoPagaAntes: false, // decisão do dono, 26/12/2026 (mig 630): bloqueado não retira, nem pagando antes
};

/** Campo do ajuste → a coluna de `cardapio_config` (mig 629). */
export const COLUNAS_DO_AJUSTE: Record<keyof AjusteDaRetirada, string> = {
  avisaCliente: 'retirada_avisa_cliente',
  abreCaso: 'retirada_abre_caso',
  prazo1Min: 'retirada_prazo1_min',
  prazo2Min: 'retirada_prazo2_min',
  contaDe: 'retirada_conta_de',
  bloqueia: 'retirada_bloqueia',
  bloqueiaCom: 'retirada_bloqueia_com',
  bloqueadoPagaAntes: 'retirada_bloqueado_paga_antes',
};

function daLista<T>(v: unknown, lista: readonly T[], mensagem: string): T {
  if (!(lista as readonly unknown[]).includes(v)) throw new BadRequestException(mensagem);
  return v as T;
}

/**
 * O que a tela mandou para o grupo "Retirada · pedido que ninguém busca", conferido (V16: ausente fica de fora; V15: liga e
 * desliga só com booleano). Os dois prazos entre si são conferidos por `conferirPrazos`, com o que já estava gravado.
 */
export function lerAjusteDaRetirada(dto: unknown): Partial<AjusteDaRetirada> {
  const d = (dto ?? {}) as Record<string, unknown>;
  const p: Partial<AjusteDaRetirada> = {};
  for (const k of ['avisaCliente', 'abreCaso', 'bloqueia', 'bloqueadoPagaAntes'] as const)
    if (d[k] !== undefined) p[k] = exigirBooleano(d[k], k);
  if (d.prazo1Min !== undefined) p.prazo1Min = daLista(d.prazo1Min, PRAZOS_1, `Primeiro prazo: escolha ${PRAZOS_1.join(', ')} minutos.`);
  if (d.prazo2Min !== undefined) p.prazo2Min = daLista(d.prazo2Min, PRAZOS_2, `Segundo prazo: escolha ${PRAZOS_2.join(', ')} minutos.`);
  if (d.contaDe !== undefined) p.contaDe = daLista(d.contaDe, CONTA_DE, 'Contar a partir de: do "Pronto" ou da hora prometida.');
  if (d.bloqueiaCom !== undefined) p.bloqueiaCom = daLista(d.bloqueiaCom, BLOQUEIA_COM, `Quantos pedidos bloqueiam: escolha ${BLOQUEIA_COM.join(', ')}.`);
  return p;
}

/** O segundo prazo vem depois do primeiro — sobre o que vai valer (o que veio e o que já estava). */
export function conferirPrazos(a: Pick<AjusteDaRetirada, 'prazo1Min' | 'prazo2Min'>): void {
  if (a.prazo2Min <= a.prazo1Min) throw new BadRequestException('O segundo prazo tem de ser maior que o primeiro.');
}

/** A linha de `cardapio_config` como ajuste (sem linha, ou valor torto no banco: o padrão daquele campo). */
export function ajusteDaLinha(row: any): AjusteDaRetirada {
  const x = AJUSTE_DA_RETIRADA_PADRAO;
  if (!row) return { ...x };
  const prazo1Min = Number(row.retirada_prazo1_min);
  const prazo2Min = Number(row.retirada_prazo2_min);
  const prazosValem = (PRAZOS_1 as readonly number[]).includes(prazo1Min) && (PRAZOS_2 as readonly number[]).includes(prazo2Min) && prazo2Min > prazo1Min;
  const com = Number(row.retirada_bloqueia_com);
  return {
    avisaCliente: row.retirada_avisa_cliente === true,
    abreCaso: row.retirada_abre_caso === true,
    prazo1Min: prazosValem ? prazo1Min : x.prazo1Min,
    prazo2Min: prazosValem ? prazo2Min : x.prazo2Min,
    contaDe: row.retirada_conta_de === 'pronto' ? 'pronto' : 'prometida',
    bloqueia: row.retirada_bloqueia === true,
    bloqueiaCom: (BLOQUEIA_COM as readonly number[]).includes(com) ? com : x.bloqueiaCom,
    bloqueadoPagaAntes: row.retirada_bloqueado_paga_antes === true,
  };
}

// ───────────────────────── o tempo ─────────────────────────

const APELIDO = /^[a-z_][a-z0-9_]*$/;
const apelido = (a: string) => {
  if (!APELIDO.test(a)) throw new Error(`apelido inválido: ${a}`);
  return sql.raw(a);
};

/**
 * DE QUANDO CONTA (RS-2), em SQL: o "Pronto" ou a hora prometida, a que vier depois; o pedido com horário marcado, nunca antes
 * dele. A hora prometida é a entrada do pedido + o tempo de retirada da loja — em todos os canais. Uma expressão só para a rotina,
 * a lista da Retirada e a resposta do cliente (V74). `p` = `pedido_externo`; `c` = a linha de `cardapio_config`.
 */
export function sqlDesdeQuando(p: string, c: string): SQL {
  const [a, b] = [apelido(p), apelido(c)];
  return sql`(case
      when ${a}.agendamento is not null then greatest(${a}.pronto_em, ${a}.agendamento)
      when ${b}.retirada_conta_de = 'pronto' then ${a}.pronto_em
      else greatest(${a}.pronto_em, ${a}.criado_em + make_interval(mins => coalesce(${b}.tempo_retirada_min, 0))) end)`;
}

/** O pedido espera o cliente no balcão? Pronto, de retirada, fora do totem (o cliente do totem está na loja). */
export function sqlEsperaOCliente(p: string): SQL {
  const a = apelido(p);
  return sql`(${a}.tipo = 'retirada' and ${a}.status = 'pronto' and ${a}.pronto_em is not null and ${a}.deleted_at is null
              and lower(${a}.canal) not in ('totem', 'gogem'))`;
}

/** Os prazos da linha `c`, com o padrão quando o banco tem um par que não vale (a mesma regra de `ajusteDaLinha`). */
export function sqlPrazo(c: string, qual: 1 | 2): SQL {
  const b = apelido(c);
  const vale = sql`(${b}.retirada_prazo1_min in (${sql.join(PRAZOS_1.map((n) => sql`${n}::int`), sql`, `)})
      and ${b}.retirada_prazo2_min in (${sql.join(PRAZOS_2.map((n) => sql`${n}::int`), sql`, `)})
      and ${b}.retirada_prazo2_min > ${b}.retirada_prazo1_min)`;
  return qual === 1
    ? sql`(case when ${vale} then ${b}.retirada_prazo1_min else ${AJUSTE_DA_RETIRADA_PADRAO.prazo1Min}::int end)`
    : sql`(case when ${vale} then ${b}.retirada_prazo2_min else ${AJUSTE_DA_RETIRADA_PADRAO.prazo2Min}::int end)`;
}

// ───────────────────────── quem é o cliente ─────────────────────────

/** Os canais em que o telefone do pedido é o do próprio cliente. A 99 entra à parte, só quando manda o celular. */
const CANAIS_COM_O_TELEFONE_DELE: readonly string[] = ['cardapio', 'manual', 'n8n', 'whatsapp', 'anotaai', 'cardapio_web'];
/** DDD e número: celular (9 dígitos) ou fixo. O 0800, o 4004 e o 0300 não passam. */
const NUMERO_DE_GENTE = /^[1-9][0-9](9[0-9]{8}|[2-8][0-9]{7})$/;

/**
 * A chave do cliente DESTE pedido, ou null quando o telefone não é dele (V161): no iFood é sempre o 0800 da central, e na 99 pode ser
 * o número virtual — os dois são de muitos clientes, e a conta juntaria todos numa pessoa só. Sem a chave, o pedido não conta para
 * ninguém nem mostra marca. Canal novo fica de fora até alguém conferir de quem é o telefone que ele manda.
 */
export function chaveDoCliente(p: { canal?: unknown; raw?: unknown; clienteTelefone?: unknown }): string | null {
  const canal = String(p.canal ?? '').trim().toLowerCase();
  if (canal === '99food' ? semCelularDa99(p.raw) : !CANAIS_COM_O_TELEFONE_DELE.includes(canal)) return null;
  const chave = chaveTelefone(p.clienteTelefone);
  return chave && NUMERO_DE_GENTE.test(chave) ? chave : null;
}

// ───────────────────────── a classificação ─────────────────────────

export type Classe = 'atencao' | 'alerta' | 'bloqueado';

/**
 * 1 pedido não buscado = atenção; um antes do limite = alerta; no limite = bloqueado (3, no pedido do dono). Com o bloqueio
 * desligado, quem chegou ao limite fica em alerta: a lista mostra, e nada é negado a ele.
 */
export function classeDe(pedidos: number, a: Pick<AjusteDaRetirada, 'bloqueia' | 'bloqueiaCom'>): Classe | null {
  if (!(pedidos > 0)) return null;
  if (pedidos >= a.bloqueiaCom) return a.bloqueia ? 'bloqueado' : 'alerta';
  return pedidos >= a.bloqueiaCom - 1 ? 'alerta' : 'atencao';
}

export type Decisao = { situacao: 'liberado' | 'bloqueado'; motivo: string | null; em: string; porNome: string | null };

export type SituacaoDoCliente = {
  pedidos: number;
  classe: Classe | null;
  /** Bloqueado por uma pessoa, com o motivo dela. */
  aMao: boolean;
  motivo: string | null;
};

/** A situação de um telefone numa loja: a decisão de uma pessoa vence a conta; liberado, a conta já veio só com o que é de depois. */
export function situacaoDe(pedidos: number, d: Decisao | null, a: AjusteDaRetirada): SituacaoDoCliente {
  if (d?.situacao === 'bloqueado') return { pedidos, classe: 'bloqueado', aMao: true, motivo: d.motivo };
  return { pedidos, classe: classeDe(pedidos, a), aMao: false, motivo: null };
}

export type Recusa = { code: 'RETIRADA_PAGAR_ANTES' | 'RETIRADA_INDISPONIVEL'; message: string };

/**
 * O bloqueado pede para retirar (RS-1): não retira, nem pagando antes no Pix — só na loja que ligou o ajuste. `provado` = o telefone é mesmo de quem
 * pede (o WhatsApp do atendente): só aí a mensagem conta o motivo — no site, qualquer um digita um telefone (V79).
 */
export function recusaDaRetirada(
  s: Pick<SituacaoDoCliente, 'classe'>,
  a: Pick<AjusteDaRetirada, 'bloqueadoPagaAntes'>,
  o: { pagaAntes: boolean; provado: boolean; temPix: boolean; temEntrega: boolean },
): Recusa | null {
  if (s.classe !== 'bloqueado') return null;
  // Já pago (ou sem nada a pagar): a loja que deixa retirar pagando antes deixa este, tenha ela o Pix ou não.
  if (a.bloqueadoPagaAntes && o.pagaAntes) return null;
  const podeComPix = a.bloqueadoPagaAntes && o.temPix;
  const porque = o.provado ? ', porque pedidos deste número não foram buscados' : '';
  return podeComPix
    ? {
        code: 'RETIRADA_PAGAR_ANTES',
        message: `Para retirar, este pedido precisa ser pago agora no Pix${porque}. Se achar que é engano, fale com a loja.`,
      }
    : {
        code: 'RETIRADA_INDISPONIVEL',
        message: `A retirada não está disponível neste cadastro${porque}.${o.temEntrega ? ' Você pode pedir para entregar.' : ''} Se achar que é engano, fale com a loja.`,
      };
}

// ───────────────────────── a resposta do cliente ─────────────────────────

export type Resposta = 'a_caminho' | 'nao_vou';
export const BOTOES_DO_AVISO = [
  { id: 'retirada:a_caminho', titulo: 'Estou a caminho' },
  { id: 'retirada:nao_vou', titulo: 'Não vou buscar' },
];

const A_CAMINHO = [
  'estou a caminho', 'to a caminho', 'tou a caminho', 'a caminho', 'ja estou a caminho', 'ja to a caminho',
  'estou indo', 'to indo', 'tou indo', 'ja estou indo', 'ja to indo', 'indo', 'ja vou', 'estou chegando', 'to chegando', 'tou chegando',
  'ja estou chegando', 'ja to chegando', 'chegando',
];
const EM_MINUTOS = /^(ja )?(chego|estou ai|to ai|chegarei)( ai)? (em|daqui a?)( uns)? (\d{1,2})( min| minuto| minutos| minutinhos)?$/;
const SOBRAS = /^( ja| agora| ai| sim| viu| ta| ok| obrigad[oa]| por favor)*$/;

/**
 * A resposta ao aviso? O toque no botão, ou a frase curta que só diz isso ("tô indo", "chego em 5"). Quem promete mais que os 10
 * minutos, pergunta ou conta outra coisa segue para o atendente — e "não vou buscar" escrito também: só o botão é inequívoco.
 */
export function lerResposta(texto: unknown, opcaoId?: string | null): Resposta | null {
  const doBotao = BOTOES_DO_AVISO.find((b) => b.id === opcaoId);
  if (doBotao) return doBotao.id === 'retirada:nao_vou' ? 'nao_vou' : 'a_caminho';
  const bruto = String(texto ?? '').trim();
  if (!bruto || bruto.length > MENSAGEM_MAX || bruto.includes('?')) return null;
  const n = normalizar(bruto);
  if (n === 'nao vou buscar') return 'nao_vou'; // o texto do botão do modelo da Meta, que volta como mensagem
  const m = EM_MINUTOS.exec(n);
  if (m) return Number(m[6]) <= MINUTOS_A_MAIS ? 'a_caminho' : null;
  const sem = n.replace(/^(oi|ola|sim|ok|opa) /, '');
  return A_CAMINHO.some((f) => sem === f || (sem.startsWith(f) && SOBRAS.test(sem.slice(f.length)))) ? 'a_caminho' : null;
}

// ───────────────────────── os textos ─────────────────────────

const comNome = (nome: unknown) => {
  const n = primeiroNome(nome);
  return n ? `Oi, ${n}! Seu` : 'Seu';
};
const comNumero = (numero: unknown) => {
  const n = String(numero ?? '').replace(/^#+/, '').trim();
  return n ? ` #${n}` : '';
};

/**
 * O aviso do primeiro prazo. Quem já pagou não ouve que o pedido vai ser cancelado (RS-4). Sem asterisco: o texto também vai ao
 * cardápio online, que não formata. `semBotao` = a loja no WhatsApp por QR: a resposta é escrita.
 */
export function textoDoAviso(p: { nome?: unknown; numero?: unknown; ate: string; pago: boolean; semBotao?: boolean }): string {
  const como = p.semBotao ? ' Responda "estou a caminho" ou "não vou buscar".' : '';
  if (p.pago) return `${comNome(p.nome)} pedido${comNumero(p.numero)}, já pago, está pronto e esperando você. Já está vindo?${como}`;
  return `${comNome(p.nome)} pedido${comNumero(p.numero)} está pronto e esperando você. Guardamos até as ${p.ate}; depois disso ele vai ser cancelado. Já está vindo?${como}`;
}

export function textoDaResposta(p: { resposta: Resposta; ate: string | null; cheguei: boolean }): string {
  if (p.resposta === 'nao_vou') return 'Entendi. Passei para a equipe da loja, que responde aqui.';
  const ate = p.ate ? `, e o seu pedido fica guardado até as *${p.ate}*` : '';
  return `Combinado! Avisei a loja${ate}.${p.cheguei ? ' Quando chegar, responda CHEGUEI.' : ''}`;
}

/** A mensagem do caso no Atendimento, para a equipe. */
export function textoDoCaso(p: {
  numero: unknown;
  minutos: number;
  avisoSaiu: boolean | null;
  avisadoAs: string | null;
  respondeu: Resposta | null;
  pago: boolean;
  total: string;
  vezes: number;
}): string {
  const n = String(p.numero ?? '').replace(/^#+/, '').trim();
  const partes = [
    p.respondeu === 'nao_vou'
      ? `O cliente respondeu que não vai buscar o pedido${n ? ` nº ${n}` : ''}.`
      : `O pedido${n ? ` nº ${n}` : ''} está pronto há ${p.minutos} min e ninguém veio buscar.`,
  ];
  if (p.respondeu === 'a_caminho') partes.push('O cliente disse que estava a caminho.');
  else if (p.respondeu == null && p.avisoSaiu === true) partes.push(`Lembrado${p.avisadoAs ? ` às ${p.avisadoAs}` : ''}, sem resposta.`);
  else if (p.respondeu == null && p.avisoSaiu === false) partes.push('O aviso ao cliente não saiu.');
  partes.push(p.pago ? `Já pago: ${p.total}.` : `A pagar na loja: ${p.total}.`);
  if (p.vezes > 0) partes.push(`Já deixou ${p.vezes} pedido${p.vezes === 1 ? '' : 's'} sem buscar.`);
  return partes.join(' ');
}

/** O motivo de uma pessoa ("liberar", "bloquear"): obrigatório, numa linha, até 200 letras. */
export function lerMotivo(v: unknown): string {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (t.length < 3) throw new BadRequestException('Escreva o motivo.');
  if (t.length > 200) throw new BadRequestException('O motivo tem até 200 letras.');
  return t;
}
