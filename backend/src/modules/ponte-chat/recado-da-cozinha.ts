import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { segredoDoRoboOk } from '../../common/segredo-robo';
import {
  falaDeRestricaoDeSaude,
  recadoACozinhaLimpo,
  recadoNaTelaDaLoja,
  type RecadoNaCozinha,
  type RecadoParaACozinha,
} from '../../common/recado-a-cozinha';
import { modoEntrega } from '../entregador/modo-entrega';
import { type Emitir, conversaDaChave } from './atendente-no-chat';
import { MIN_DO_RECADO_REPETIDO, SITUACAO_ENCERRADA, mensagemDoRecado, pedidoDoRecado } from './recado-da-entrega';
import { type CozinhaNaoDa, destinoDaCozinha } from './robo-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECADO DO CLIENTE À COZINHA PELO CHAT DO iFOOD E DA 99 (CH-9 a CH-11 do `mockups/regem-chat-ponte-como-whatsapp.html`). O
// cliente pede algo que não muda preço nem item ("sem cebola", "manda ketchup") e o atendente passa pela ferramenta
// `recado_para_a_cozinha`: ao cartão da cozinha e à via, com o aviso de pedido alterado, enquanto o pedido está sendo feito; à tela
// da loja quando ele já ficou pronto. Item a mais, troca, endereço e cancelamento não passam por aqui: no iFood é o próprio cliente
// que pede pelo app, e a loja aceita no Gestor (`mudanca-pelo-app.ts`).
// O atendente só diz "avisei a cozinha" com a resposta desta rota, que diz onde o recado ficou de verdade (V131).

/** Quem leva o recado à cozinha (`DeliveryService.recadoNaCozinha`). Sem ele, o recado fica na tela da loja. */
export type LevarACozinha = (o: RecadoParaACozinha) => Promise<RecadoNaCozinha>;

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));

/** O nome do item como o cliente disse — só para achar o item; o recado é o outro campo. */
const ITEM_MAX = 80;

export type CorpoDoRecadoACozinha = { recado: string; item: string; pedido: string };

const CAMPOS_DO_CORPO = new Set(['recado', 'item', 'pedido', 'instancia']);

/** Confere o corpo ANTES de ler qualquer coisa (V158): só os campos da ferramenta, cada um com o tipo certo; o resto é 400. */
export function conferirCorpoDoRecadoACozinha(dto: unknown): CorpoDoRecadoACozinha {
  if (dto != null && (typeof dto !== 'object' || Array.isArray(dto))) throw new BadRequestException('Corpo do recado inválido.');
  const b: Record<string, unknown> = (dto as any) ?? {};
  const demais = Object.keys(b).filter((k) => !CAMPOS_DO_CORPO.has(k));
  if (demais.length) throw new BadRequestException(`Campos que o recado não aceita: ${demais.join(', ')}.`);
  if (b.recado != null && typeof b.recado !== 'string') throw new BadRequestException('recado: tem de ser texto.');
  if (b.item != null && typeof b.item !== 'string') throw new BadRequestException('item: tem de ser texto.');
  if (b.pedido != null && typeof b.pedido !== 'string' && typeof b.pedido !== 'number')
    throw new BadRequestException('pedido: tem de ser o número do pedido.');
  if (b.instancia != null && typeof b.instancia !== 'string') throw new BadRequestException('instancia: tem de ser texto.');
  return { recado: (b.recado as string) ?? '', item: (b.item as string) ?? '', pedido: b.pedido == null ? '' : String(b.pedido) };
}

export type MotivoDaCozinha = 'sem_recado' | 'sem_pedido' | 'pedido_nao_achado' | CozinhaNaoDa;

export type RespostaDaCozinha =
  | { ok: true; foiPara: 'cozinha' | 'loja'; jaEstava: boolean; numero: string | null; mensagem: string }
  | { ok: false; motivo: MotivoDaCozinha; numero?: string | null; pedidos?: string[]; mensagem: string };

const E_ALERGIA =
  ' O cliente falou de alergia ou restrição: chame também a equipe agora (chamar_atendente, tipo mudanca) e não garanta que o pedido fica sem o ingrediente nem sem contato com ele.';

/**
 * "Se a cozinha não tiver visto, me avisa?" (G8 da avaliação de 02/01/2027, ERR-2210): sem isto, a IA inventou que o cliente veria no app do iFood se
 * o recado foi atendido. Ninguém devolve essa resposta: nem a cozinha, nem o app.
 */
export const SEM_RETORNO =
  ' Só se ele perguntar se a cozinha viu, ou pedir para ser avisado: diga que você não tem como saber nem avisar depois, e que, se o pedido chegar diferente, é só dizer nesta conversa. O aplicativo não mostra se o recado foi atendido: nunca diga que mostra.';

/** A frase de cada resposta à IA: onde o recado ficou, o que dizer e o que não prometer; na recusa, o motivo exato (V131). */
export function mensagemDaCozinha(
  r: { ok: true; foiPara: 'cozinha' | 'loja'; jaEstava: boolean } | { ok: false; motivo: MotivoDaCozinha },
  o: { numero?: string | null; status?: string | null; pedidos?: string[]; saude?: boolean } = {},
): string {
  const n = o.numero ? ` #${String(o.numero).replace(/^#/, '')}` : '';
  if (r.ok) {
    const saude = `${SEM_RETORNO}${o.saude ? E_ALERGIA : ''}`;
    if (r.foiPara === 'cozinha')
      return (
        (r.jaEstava
          ? `A cozinha já tinha esse recado, no pedido${n}. Diga ao cliente que a cozinha já está avisada — não prometa que ainda dá tempo.`
          : `Recado gravado no cartão da cozinha, no pedido${n}. Diga ao cliente que você avisou a cozinha — não prometa que ainda dá tempo.`) + saude
      );
    if (o.status === 'pronto' || o.status === 'despachado')
      return `O pedido${n} já está pronto: o recado ${r.jaEstava ? 'já estava na' : 'foi para a'} tela da loja. Diga ao cliente que o pedido já está pronto e que você pediu para a loja ver se ainda dá — não prometa.${saude}`;
    return `O recado ${r.jaEstava ? 'já estava na' : 'foi para a'} tela da loja, no pedido${n}. Diga ao cliente que você avisou a loja — não diga que a cozinha já viu nem prometa que ainda dá tempo.${saude}`;
  }
  switch (r.motivo) {
    case 'sem_recado':
      return 'Faltou o recado: mande o que o cliente pediu para a cozinha, com as palavras dele.';
    case 'sem_pedido':
    case 'dois_pedidos':
    case 'pedido_nao_achado':
      return mensagemDoRecado({ ok: false, motivo: r.motivo }, { pedidos: o.pedidos });
    case 'pedido_encerrado':
      return `O pedido${n} ${SITUACAO_ENCERRADA[String(o.status)] ?? 'não está mais em andamento'}: a cozinha não tem mais o que mudar. Diga isso ao cliente, sem acrescentar outro motivo; se ele tiver um problema com o pedido, chame a equipe.`;
    case 'ja_saiu':
      return `O pedido${n} já saiu para entrega: a cozinha não tem mais o que mudar. Diga isso ao cliente, sem acrescentar outro motivo; se ele quiser resolver com a loja, chame a equipe.`;
    case 'com_a_equipe':
      return `Nesta loja, pedido de mudança é com a equipe: chame a equipe com o que o cliente pediu (chamar_atendente, tipo mudanca) e diga a ele que a equipe responde, sem acrescentar outro motivo — não diga que avisou a cozinha.`;
  }
}

/**
 * Grava o recado na tela da loja (Painel do Delivery e "Quem leva?"), uma vez: o mesmo texto no mesmo pedido, aberto ou dos
 * últimos 30 minutos, não entra de novo. Devolve o id, ou null quando já estava.
 */
export async function gravarRecadoNaTela(
  db: any,
  r: { tenantId: string; unidadeId: string | null; pedidoId: string; canal: string; texto: string },
): Promise<string | null> {
  const [novo] = linhas(
    await db.execute(sql`
      insert into entrega_recado (tenant_id, unidade_id, pedido_id, canal, origem, texto, quer_falar)
      select ${r.tenantId}::uuid, ${r.unidadeId}::uuid, ${r.pedidoId}::uuid, ${r.canal}, 'chat', ${r.texto}, false
       where not exists (
         select 1 from entrega_recado ja
          where ja.tenant_id = ${r.tenantId}::uuid and ja.pedido_id = ${r.pedidoId}::uuid and ja.texto = ${r.texto}
            and ja.criado_em > now() - make_interval(mins => ${MIN_DO_RECADO_REPETIDO}))
      on conflict (pedido_id, md5(texto)) where visto_em is null do nothing
      returning id`),
  );
  return novo ? String(novo.id) : null;
}

/**
 * Leva o recado de UM pedido ao destino que a regra deu (`destinoDaCozinha`) e avisa a tela depois de gravar. A MESMA porta da
 * ferramenta do atendente e do pedido oficial do iFood (V74).
 */
export async function levarRecado(
  db: any,
  emitir: Emitir | undefined,
  cozinha: LevarACozinha | undefined,
  p: { tenantId: string; unidadeId: string | null; pedidoId: string; canal: string; comandaId: string | null },
  o: { vaiPara: 'cozinha' | 'loja'; texto: string; item?: string | null; peloAppDoIfood?: boolean; agora: Date },
): Promise<RecadoNaCozinha> {
  const naTela = recadoNaTelaDaLoja({ texto: o.texto, item: o.item, peloAppDoIfood: o.peloAppDoIfood });
  const gravado: { id: string | null } = { id: null };
  const gravar = async (tx: any) => {
    gravado.id = await gravarRecadoNaTela(tx, { ...p, texto: naTela });
    return !!gravado.id;
  };
  const r: RecadoNaCozinha =
    o.vaiPara === 'cozinha' && cozinha
      ? await cozinha({ tenantId: p.tenantId, comandaId: p.comandaId, item: o.item || null, texto: o.texto, agora: o.agora, gravar })
      : { onde: 'loja', jaEstava: !(await gravar(db)), papel: 'sem_impressora' };
  if (gravado.id) emitir?.('entrega.recado', { tenantId: p.tenantId, unidadeId: p.unidadeId, pedidoId: p.pedidoId, id: gravado.id });
  return r;
}

/**
 * A ferramenta `recado_para_a_cozinha` (rota `POST publico/bot/pedido/recado-da-cozinha`, só na nuvem): a senha do robô e a chave
 * `chat:` da conversa — a empresa, a loja e o pedido saem dela, nunca do que a IA escreveu (V79). Decide pela mesma regra do
 * campo `recadoParaACozinha` que a IA lê, e responde o que foi feito, não o que se esperava.
 */
export async function recadoDaCozinhaNoChat(
  db: any,
  emitir: Emitir | undefined,
  cozinha: LevarACozinha | undefined,
  segredo: string,
  instancia: string,
  dto: CorpoDoRecadoACozinha,
): Promise<RespostaDaCozinha> {
  if (!segredoDoRoboOk(segredo)) throw new UnauthorizedException('Não autorizado.');
  const c = await conversaDaChave(db, instancia);
  if (!c) throw new NotFoundException('Conversa do chat não encontrada.');
  const recusa = (motivo: MotivoDaCozinha, o: Parameters<typeof mensagemDaCozinha>[1] = {}): RespostaDaCozinha => ({
    ok: false,
    motivo,
    ...(o.pedidos ? { pedidos: o.pedidos } : { numero: o.numero ?? null }),
    mensagem: mensagemDaCozinha({ ok: false, motivo }, o),
  });
  const texto = recadoACozinhaLimpo(dto?.recado);
  if (!texto) return recusa('sem_recado');
  const achado = await pedidoDoRecado(db, c.tenantId, c.pedidoId, dto?.pedido);
  if ('motivo' in achado) return recusa(achado.motivo, { pedidos: achado.pedidos });
  const p = achado.pedido;
  const ctx = { numero: p.numero ? String(p.numero) : null, status: String(p.status ?? '') };
  const destino = destinoDaCozinha({ status: ctx.status, modo: modoEntrega({ tipo: p.tipo, canal: p.canal, raw: p.raw }), mudaPedido: p.mudaPedido });
  if (!destino.vaiPara) return recusa(destino.naoDa!, ctx);
  const r = await levarRecado(
    db,
    emitir,
    cozinha,
    { tenantId: c.tenantId, unidadeId: p.unidadeId ?? null, pedidoId: String(p.id), canal: p.canal, comandaId: p.comandaId ?? null },
    { vaiPara: destino.vaiPara, texto, item: recadoACozinhaLimpo(dto?.item, ITEM_MAX), agora: new Date() },
  );
  const feito = { ok: true as const, foiPara: r.onde, jaEstava: r.jaEstava };
  return { ...feito, numero: ctx.numero, mensagem: mensagemDaCozinha(feito, { ...ctx, saude: falaDeRestricaoDeSaude(`${dto?.item ?? ''} ${texto}`) }) };
}
