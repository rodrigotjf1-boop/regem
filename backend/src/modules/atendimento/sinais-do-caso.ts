import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { ehServidorLocal } from '../../common/modo';
import { prazoParaOAcompanhar } from '../../common/prazo-do-pedido';
import { acompanharPedido } from '../whatsapp/acompanhar-pedido';
import type { MensagemDaConversa } from '../whatsapp/robo-do-outro-lado';
import { recadoAtivoSql } from './horario-da-equipe';
import { paraOResponsavelSql } from '../cardapio/assuntos-do-atendente';
import { ajustesDaTriagemDaLoja } from './triagem-da-loja';
import { SINAL_DA_FALA, falaDelicadaNoCaso } from './fala-delicada';
import { TRIAGEM_PADRAO, baseDoCaso, comAHora, lerSinais, nivelDaSoma, sinal, type AjustesDaTriagem, type Nivel, type Sinal } from '../../common/triagem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS SINAIS QUE O REGEM CONFERE SOZINHO (T1b da triagem — Q2 do docs/plano-atendente-qualidade.md; protótipo
// `mockups/regem-triagem-atendimento.html`, a tabela "Sinal → nível mínimo"). A IA propõe o nível pela conversa (o tom, a
// reação alérgica, a cobrança em dobro); o Regem confere o que é OBJETIVO — o estado do pedido, o relógio, a contagem das
// mensagens — e vale o maior (Q-4). Nada aqui interpreta a fala do cliente: a única leitura de texto é a PALAVRA "alergia"
// (a régua do protótipo, TR-6: "a conversa fala de alergia" com o pedido na cozinha).
//
//  • pedido_atrasado (Muito urgente): o pedido passou da previsão da loja + a tolerância — a MESMA conta do aviso automático
//    de atraso e do acompanhar do atendente (`acompanharPedido`, C3);
//  • endereco_na_rua (Muito urgente): o endereço novo de um pedido que já saiu (o caso nasce com o endereço — PR 3b-2);
//  • alergia_com_pedido (Muito urgente): a conversa fala de alergia e o pedido ainda está na cozinha (dá tempo de avisar);
//  • mensagens_seguidas (Muito urgente, TR-12): o cliente mandou N mensagens em até X minutos sem ninguém responder no meio
//    (os ajustes da loja; a junção de 3 s conta como uma) — conferido na ENTRADA da mensagem, com o caso aberto (o robô
//    calado espera a equipe; é aí que a pessoa insiste).
// T1c (01/12/2026 — os quatro que faltavam da tabela; sem migration):
//  • pix_nao_confirmado (Imediato): o cliente mandou o comprovante e o Regem não confirma o pagamento — quem soma é o PORTEIRO
//    do comprovante (`cardapio/comprovante-do-cliente.service.ts`), nos caminhos em que ele chama a equipe;
//  • cobranca_em_dobro (Imediato): o pedido e o seu possível repetido (a marca `repetido_de` da mig 360 — a MESMA régua do
//    painel e do KDS), os dois pagos antes (online ou no Pix aprovado), nenhum cancelado e ninguém confirmou "São dois
//    pedidos" (`pedido_repetido_ok`);
//  • entregador_na_porta (Imediato): o pedido saiu e a posição do entregador, de até 3 min atrás, está a até 150 m do endereço
//    (o dobro do raio do aviso de chegada) — o cliente chamando com o entregador ali é "não se acharam";
//  • item_faltando_perto (Muito urgente): o pedido foi entregue há até 15 min, o entregador ainda está perto (o ajuste "Entregador perto" da loja, padrão 500 m) e a conversa
//    fala de item faltando ou errado (só a PALAVRA, como a alergia).
// A posição do entregador e o endereço geocodificado são da nuvem (`entregador_chegada` é só-nuvem): no servidor da loja essa
// parte não roda (V1) e o caso abre com o resto.

const logger = new Logger('SinaisDoCaso');

type Emitir = (evento: string, dados: any) => unknown;

/** Falas do cliente com até 3 s entre uma e outra são a mesma (a junção do atendente — V89); não contam como seguidas. */
export const JUNCAO_MS = 3000;

/** A palavra (alergia, alérgico, alergênico…) — nunca a interpretação do que aconteceu. */
const FALA_DE_ALERGIA = /al[eé]rg/i;

/** O pedido ainda está na cozinha: aceito ou não, antes de ficar pronto (nem saiu, nem acabou). */
const FORA_DA_COZINHA = new Set(['pronto', 'despachado', 'entregue', 'concluido', 'cancelado']);

/** As palavras de item faltando ou errado (a régua da alergia: só a PALAVRA — nada interpreta o que aconteceu). */
const FALA_DE_ITEM = /falt|errad|trocad|n[aã]o veio|veio sem|esquec/i;

/** "Na porta": a posição do entregador de até 3 min atrás, a até 150 m do endereço (o dobro do raio de 70 m do aviso de chegada). */
export const NA_PORTA_M = 150;
export const POSICAO_VALE_MS = 3 * 60_000;
/** "Ainda perto" depois de entregar: até 15 min da entrega; a distância é o ajuste da loja "Entregador perto" (`pertoM`,
 *  Triagem · sinais — padrão 500 m), o mesmo número que a tela mostra (V74). */
export const PERTO_DEPOIS_MS = 15 * 60_000;

export type Ponto = { lat: number; lng: number };
export type PosicaoDoEntregador = (Ponto & { em: Date }) | null;

/** A distância em metros entre dois pontos (haversine — a mesma conta da cerca de chegada do app do entregador). */
export function distanciaM(a: Ponto, b: Ponto): number {
  const R = 6371000;
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const instante = (v: unknown): number | null => {
  if (v == null) return null;
  const t = new Date(v as any).getTime();
  return Number.isFinite(t) ? t : null;
};

/**
 * O entregador e o endereço (T1c) — regra pura sobre o pedido, a última posição do entregador DESTE pedido e o endereço
 * geocodificado: na porta com o pedido na rua, ou ainda perto logo depois de entregar com a conversa falando de item faltando.
 * Posição velha (mais de 3 min) ou sem endereço: nada (não se adivinha).
 */
export function sinaisDoEntregador(
  p: Record<string, unknown> | null,
  o: { posicao: PosicaoDoEntregador; destino: Ponto | null; textos: readonly (string | null | undefined)[]; agora: Date; pertoM?: number },
): Sinal[] {
  if (!p || p.tipo === 'retirada' || !o.posicao || !o.destino) return [];
  const pertoM = Number.isFinite(o.pertoM) && Number(o.pertoM) > 0 ? Number(o.pertoM) : TRIAGEM_PADRAO.pertoM;
  const agora = o.agora.getTime();
  const em = instante(o.posicao.em);
  if (em == null || agora - em > POSICAO_VALE_MS) return [];
  const d = distanciaM(o.posicao, o.destino);
  if (!Number.isFinite(d)) return [];
  const status = String(p.status ?? '');
  if (status === 'despachado' && d <= NA_PORTA_M) return [sinal('entregador_na_porta', `O entregador está a ${Math.round(d)} m do endereço e o pedido não foi entregue`)];
  const entregue = instante(p.entregueEm) ?? instante(p.concluidoEm);
  if (
    (status === 'entregue' || status === 'concluido') &&
    entregue != null &&
    agora - entregue <= PERTO_DEPOIS_MS &&
    d <= pertoM &&
    o.textos.some((t) => typeof t === 'string' && FALA_DE_ITEM.test(t))
  )
    return [sinal('item_faltando_perto', `O entregador ainda está a ${Math.round(d)} m (entregou há ${Math.max(0, Math.round((agora - entregue) / 60_000))} min)`)];
  return [];
}

/** A cobrança em dobro (T1c): o pedido e o seu possível repetido, os dois pagos antes e nenhum confirmado como dois pedidos. */
export const sinaisDaCobranca = (p: Record<string, unknown> | null): Sinal[] =>
  p?.emDobro === true ? [sinal('cobranca_em_dobro', 'Dois pedidos iguais pagos antes, sem "São dois pedidos"')] : [];

/**
 * TR-12: quantas mensagens o cliente mandou SEGUIDAS — depois da última que saiu para ele (o robô, a equipe), dentro da janela.
 * As que chegam com até 3 s uma da outra contam como uma (a mesma frase partida).
 */
export function mensagensSeguidas(conversa: readonly MensagemDaConversa[], agora: Date, janelaMin: number): number {
  const ate = agora.getTime();
  const desde = ate - Math.max(0, janelaMin) * 60_000;
  const ordenada = [...conversa].filter((m) => m?.em instanceof Date && Number.isFinite(m.em.getTime())).sort((a, b) => a.em.getTime() - b.em.getTime());
  let ultimaSaida = -Infinity;
  for (const m of ordenada) if (m.direcao === 'saida' && m.em.getTime() <= ate) ultimaSaida = m.em.getTime();
  let n = 0;
  let antes: number | null = null;
  for (const m of ordenada) {
    const t = m.em.getTime();
    if (m.direcao !== 'entrada' || t <= ultimaSaida || t < desde || t > ate) continue;
    if (antes == null || t - antes > JUNCAO_MS) n++;
    antes = t;
  }
  return n;
}

/** O sinal das mensagens seguidas pelos ajustes da loja (TR-12), ou nenhum. */
export function sinalDasMensagensSeguidas(conversa: readonly MensagemDaConversa[], agora: Date, a: AjustesDaTriagem): Sinal | null {
  const n = mensagensSeguidas(conversa, agora, a.janelaMin);
  return n >= a.mensagensSeguidas ? sinal('mensagens_seguidas', `${n} mensagens seguidas sem resposta`) : null;
}

/** O que o Regem confere no pedido ligado ao caso — regra pura sobre a linha já lida (o teste monta a linha). */
export function sinaisDoPedido(
  p: Record<string, unknown> | null,
  o: { prazo: Parameters<typeof acompanharPedido>[1]['prazo']; textos: readonly (string | null | undefined)[]; agora: Date },
): Sinal[] {
  if (!p) return [];
  const r: Sinal[] = [];
  // Sem a previsão ao vivo do entregador, o `chamarAEquipe` do acompanhar é exatamente "passou do prometido + a tolerância"
  // (a régua do aviso automático de atraso, mig 347).
  const a = acompanharPedido(p as any, { basePublica: '', prazo: o.prazo ?? null, agora: o.agora });
  if (a?.chamarAEquipe) r.push(sinal('pedido_atrasado', `O pedido passou ${a.atrasadoMin ?? 0} min da previsão`));
  const status = String(p.status ?? '');
  if (status && !FORA_DA_COZINHA.has(status) && o.textos.some((t) => typeof t === 'string' && FALA_DE_ALERGIA.test(t)))
    r.push(sinal('alergia_com_pedido'));
  return r;
}

/**
 * Os sinais que o Regem confere ao ABRIR (ou somar) um caso pelo robô: a fala delicada (alguém passou mal, menor com bebida
 * alcoólica, os dados pessoais — não depende de pedido), o endereço com o pedido na rua e o pedido ligado (o atraso, a alergia
 * citada com ele na cozinha). Nunca rejeita: o que não deu para ler fica de fora (a IA ainda propõe).
 */
export async function sinaisConferidosPeloRegem(
  db: any,
  tenantId: string,
  o: { pedidoId?: string | null; comEndereco?: boolean; textos: readonly (string | null | undefined)[]; agora?: Date },
): Promise<Sinal[]> {
  const agora = o.agora ?? new Date();
  const fala = falaDelicadaNoCaso(o.textos);
  const r: Sinal[] = [...(fala ? [sinal(SINAL_DA_FALA[fala])] : []), ...(o.comEndereco ? [sinal('endereco_na_rua')] : [])];
  const id = String(o.pedidoId ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return r;
  try {
    // `emDobro` (T1c): a MESMA marca do possível repetido do painel (`repetido_de`, mig 360), nos dois sentidos, os dois pagos
    // antes e sem a confirmação "São dois pedidos" de nenhum dos dois.
    const q: any = await db.execute(sql`
      select p.id::text as id, p.status, p.tipo, p.canal, p.raw, p.criado_em as "criadoEm", p.confirmado_em as "confirmadoEm",
             p.pronto_em as "prontoEm", p.despachado_em as "despachadoEm", p.agendamento, p.retirada_tipo as "retiradaTipo",
             p.rastreio_token as "rastreioToken", p.ordem_parada as "ordemParada", p.entregue_em as "entregueEm",
             p.concluido_em as "concluidoEm", p.entregador_id::text as "entregadorId", p.unidade_id::text as "unidadeId",
             (p.status <> 'cancelado' and (p.pago_online or p.status_pagamento = 'aprovado')
              and exists (
                select 1 from pedido_externo o
                 where o.tenant_id = p.tenant_id and o.id <> p.id
                   and (o.id = p.repetido_de or o.repetido_de = p.id)
                   and o.status <> 'cancelado' and (o.pago_online or o.status_pagamento = 'aprovado')
                   and not exists (select 1 from pedido_repetido_ok k where k.tenant_id = p.tenant_id and k.pedido_id in (p.id, o.id))
              )) as "emDobro"
        from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid and p.id = ${id}::uuid`);
    const p = ((q?.rows ?? q) ?? [])[0] ?? null;
    if (!p) return r;
    const prazo = (await prazoParaOAcompanhar(db, tenantId, [{ id }])).get(id) ?? null;
    const doEntregador = await posicaoParaOsSinais(db, tenantId, p);
    // O "perto" é o ajuste da loja do pedido (lido só quando há posição para comparar).
    const pertoM = doEntregador.posicao ? (await ajustesDaTriagemDaLoja(db, tenantId, p.unidadeId ?? null)).pertoM : TRIAGEM_PADRAO.pertoM;
    return [
      ...r,
      ...sinaisDoPedido(p, { prazo, textos: o.textos, agora }),
      ...sinaisDaCobranca(p),
      ...sinaisDoEntregador(p, { ...doEntregador, textos: o.textos, agora, pertoM }),
    ];
  } catch (e: any) {
    logger.warn(`sinais do pedido não conferidos (o caso abre com os da IA): ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
    return r;
  }
}

/**
 * A última posição do entregador DESTE pedido e o endereço geocodificado pela cerca de chegada (T1c). Só na nuvem (V1 — a
 * `entregador_chegada` é só-nuvem; o app do entregador manda a posição para a nuvem) e só com o pedido na rua ou recém-entregue
 * por um entregador da loja. Falhou a leitura: sem posição (os outros sinais seguem — nunca rejeita).
 */
export async function posicaoParaOsSinais(
  db: any,
  tenantId: string,
  p: Record<string, unknown>,
): Promise<{ posicao: PosicaoDoEntregador; destino: Ponto | null }> {
  const nada = { posicao: null, destino: null };
  const entregador = String(p.entregadorId ?? '');
  if (ehServidorLocal() || !/^[0-9a-f-]{36}$/i.test(entregador) || !['despachado', 'entregue', 'concluido'].includes(String(p.status ?? '')))
    return nada;
  try {
    const q: any = await db.execute(sql`
      select ec.lat::float8 as "dLat", ec.lng::float8 as "dLng", ep.lat::float8 as lat, ep.lng::float8 as lng, ep.atualizado_em as em
        from entregador_chegada ec
        join entregador_posicao ep on ep.colaborador_id = ${entregador}::uuid and ep.tenant_id = ${tenantId}::uuid
       where ec.tenant_id = ${tenantId}::uuid and ec.pedido_id = ${String(p.id)}::uuid
         and ec.lat is not null and ec.lng is not null`);
    const l = ((q?.rows ?? q) ?? [])[0];
    if (!l) return nada;
    return { posicao: { lat: Number(l.lat), lng: Number(l.lng), em: new Date(l.em) }, destino: { lat: Number(l.dLat), lng: Number(l.dLng) } };
  } catch (e: any) {
    logger.warn(`posição do entregador não conferida (o caso abre sem ela): ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
    return nada;
  }
}

/**
 * Soma sinais NOVOS a um caso aberto (a linha como o Drizzle lê): grava os sinais e, se pedem mais urgência que a base, o
 * nível novo com o relógio recomeçando (a regra da soma — `nivelDaSoma`, TR-5: depois de uma mudança à mão só sinal novo
 * sobe). Gravação condicional aos sinais lidos (dois somando ao mesmo tempo: o segundo não apaga o primeiro — volta false).
 * Devolve se SUBIU o nível (a tela é avisada como caso novo).
 */
export async function somarSinaisAoCaso(db: any, emitir: Emitir, tenantId: string, caso: any, sinais: readonly Sinal[]): Promise<boolean> {
  const antes = lerSinais(caso.sinais);
  const novos = sinais.filter((s) => !antes.some((x) => x.codigo === s.codigo));
  if (!novos.length) return false;
  const juntos = lerSinais([...antes, ...comAHora(novos)]); // os novos com a hora (o histórico da cor)
  const subido = nivelDaSoma({
    base: baseDoCaso(caso),
    nivelManual: caso.nivelManual,
    novoNivel: Math.min(...novos.map((s) => s.nivel)) as Nivel,
    novosSinais: novos,
  });
  const lidos = caso.sinais == null ? null : JSON.stringify(caso.sinais);
  const r: any = await db.execute(sql`
    update atendimento_chamado
       set sinais = ${JSON.stringify(juntos)}::jsonb
           ${subido != null ? sql`, nivel = ${subido}::smallint, nivel_desde = now()` : sql``}
     where tenant_id = ${tenantId}::uuid and id = ${caso.id}::uuid and status = 'aberto'
       and coalesce(sinais, 'null'::jsonb) = coalesce(${lidos}::jsonb, 'null'::jsonb)
    returning id`);
  if (!((r?.rows ?? r) ?? []).length) return false;
  if (subido != null) emitir('atendimento.novo', { tenantId, chamado: { ...caso, sinais: juntos, nivel: subido } });
  else emitir('atendimento.mudou', { tenantId, id: caso.id, motivo: 'sinais' });
  return subido != null;
}

/** O caso ABERTO como a soma de sinais lê (`somarSinaisAoCaso`), ou nada. */
async function casoAbertoParaSomar(db: any, tenantId: string, id: string): Promise<any | null> {
  const q: any = await db.execute(sql`
    select id::text as id, tenant_id as "tenantId", unidade_id as "unidadeId", tipo, canal, cliente, mensagem, prioridade, status,
           nivel, nivel_manual as "nivelManual", sinais, criado_em as "criadoEm"
      from atendimento_chamado
     where tenant_id = ${tenantId}::uuid and id = ${id}::uuid and status = 'aberto'`);
  return ((q?.rows ?? q) ?? [])[0] ?? null;
}

/**
 * A fala delicada no caso dos OUTROS canais (Direct, Messenger, comentário, chat do iFood e da 99): eles abrem o caso pelo
 * caminho deles, sem a triagem do WhatsApp — o sinal entra aqui, depois de aberto, e o nível sobe pela mesma regra da soma.
 * Nunca rejeita: o caso já está na fila.
 */
export async function somarAFalaDelicada(db: any, emitir: Emitir, tenantId: string, chamadoId: unknown, textos: readonly (string | null | undefined)[]): Promise<void> {
  const fala = falaDelicadaNoCaso(textos);
  const id = String(chamadoId ?? '');
  if (!fala || !/^[0-9a-f-]{36}$/i.test(id)) return;
  try {
    const caso = await casoAbertoParaSomar(db, tenantId, id);
    if (caso) await somarSinaisAoCaso(db, emitir, tenantId, caso, [sinal(SINAL_DA_FALA[fala])]);
  } catch (e: any) {
    logger.warn(`a fala delicada não somou ao caso (ele segue na fila): ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
  }
}

/**
 * TODOS os sinais no caso que ACABOU de nascer na conversa do chat do iFood e da 99 (24/12/2026): ele abre pelo caminho da
 * ponte (`casosDoChat`), sem ninguém conferir o pedido — "cadê meu pedido?" com o pedido atrasado ficava Pouco urgente, e no
 * WhatsApp a mesma pergunta é Muito urgente (V74, a mesma lição do ERR-1903). Aqui o Regem confere os mesmos sinais
 * (`sinaisConferidosPeloRegem`: o atraso, a alergia com o pedido na cozinha, a cobrança em dobro, o entregador na porta, o item
 * faltando com ele por perto, a fala delicada) e o nível sobe pela regra da soma. NÃO avisa a tela: quem abriu o caso avisa uma
 * vez só, depois, já com o nível certo. Devolve se subiu. Nunca rejeita: o caso já está na fila.
 */
export async function conferirSinaisDoCasoNovo(
  db: any,
  tenantId: string,
  chamadoId: unknown,
  o: { pedidoId?: string | null; textos: readonly (string | null | undefined)[]; agora?: Date },
): Promise<boolean> {
  const id = String(chamadoId ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  try {
    const sinais = await sinaisConferidosPeloRegem(db, tenantId, o);
    if (!sinais.length) return false;
    const caso = await casoAbertoParaSomar(db, tenantId, id);
    return caso ? await somarSinaisAoCaso(db, () => undefined, tenantId, caso, sinais) : false;
  } catch (e: any) {
    logger.warn(`sinais do caso novo não conferidos (ele segue na fila): ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
    return false;
  }
}

/**
 * A MENSAGEM DO CLIENTE CHEGOU (a entrada do WhatsApp — API oficial ou Evolution): com um caso dele aberto na fila da equipe,
 * confere as mensagens seguidas (TR-12) pelos ajustes da loja do caso e soma o sinal. `lerConversa` só é chamada se há caso
 * aberto (a leitura da conversa custa). O recado que espera a equipe e o recado para o responsável não sobem (fora do horário
 * nada toca — TR-7). Nunca rejeita (é chamada no caminho de entrada da mensagem, que não pode cair por isto — V3).
 */
export async function conferirMensagensSeguidas(
  db: any,
  emitir: Emitir,
  tenantId: string,
  telefone: string | null | undefined,
  lerConversa: () => Promise<MensagemDaConversa[]> | MensagemDaConversa[],
  agora: Date = new Date(),
): Promise<boolean> {
  try {
    const k = chaveTelefone(telefone);
    if (!k || !tenantId) return false;
    const q: any = await db.execute(sql`
      select c.id, c.unidade_id as "unidadeId", c.nivel, c.tipo, c.prioridade, c.sinais, c.nivel_manual as "nivelManual"
        from atendimento_chamado c
       where c.tenant_id = ${tenantId}::uuid and c.status = 'aberto'
         and ${sqlChaveTelefone(sql`c.telefone`)} = ${k}
         and not ${recadoAtivoSql('c')} and not ${paraOResponsavelSql('c')}
       order by c.criado_em desc
       limit 1`);
    const caso = ((q?.rows ?? q) ?? [])[0];
    if (!caso || lerSinais(caso.sinais).some((s) => s.codigo === 'mensagens_seguidas')) return false;
    const ajustes = await ajustesDaTriagemDaLoja(db, tenantId, caso.unidadeId ?? null);
    const s = sinalDasMensagensSeguidas(await lerConversa(), agora, ajustes);
    if (!s) return false;
    return await somarSinaisAoCaso(db, emitir, tenantId, caso, [s]);
  } catch (e: any) {
    logger.warn(`mensagens seguidas não conferidas: ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
    return false;
  }
}
