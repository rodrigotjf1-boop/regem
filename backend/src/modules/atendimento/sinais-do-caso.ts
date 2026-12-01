import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { chaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';
import { prazoParaOAcompanhar } from '../../common/prazo-do-pedido';
import { acompanharPedido } from '../whatsapp/acompanhar-pedido';
import type { MensagemDaConversa } from '../whatsapp/robo-do-outro-lado';
import { recadoAtivoSql } from './horario-da-equipe';
import { paraOResponsavelSql } from '../cardapio/assuntos-do-atendente';
import { ajustesDaTriagemDaLoja } from './triagem-da-loja';
import { baseDoCaso, comAHora, lerSinais, nivelDaSoma, sinal, type AjustesDaTriagem, type Nivel, type Sinal } from '../../common/triagem';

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
// Os outros sinais da tabela (Pix pago e o pedido não confirmado, cobrança em dobro, entregador na porta, item faltando com o
// entregador perto) a IA propõe pela conversa até o Regem ter como conferir cada um.

const logger = new Logger('SinaisDoCaso');

type Emitir = (evento: string, dados: any) => unknown;

/** Falas do cliente com até 3 s entre uma e outra são a mesma (a junção do atendente — V89); não contam como seguidas. */
export const JUNCAO_MS = 3000;

/** A palavra (alergia, alérgico, alergênico…) — nunca a interpretação do que aconteceu. */
const FALA_DE_ALERGIA = /al[eé]rg/i;

/** O pedido ainda está na cozinha: aceito ou não, antes de ficar pronto (nem saiu, nem acabou). */
const FORA_DA_COZINHA = new Set(['pronto', 'despachado', 'entregue', 'concluido', 'cancelado']);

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
 * Os sinais que o Regem confere ao ABRIR (ou somar) um caso pelo robô: o endereço com o pedido na rua e o pedido ligado (o
 * atraso, a alergia citada com ele na cozinha). Nunca rejeita: o que não deu para ler fica de fora (a IA ainda propõe).
 */
export async function sinaisConferidosPeloRegem(
  db: any,
  tenantId: string,
  o: { pedidoId?: string | null; comEndereco?: boolean; textos: readonly (string | null | undefined)[]; agora?: Date },
): Promise<Sinal[]> {
  const agora = o.agora ?? new Date();
  const r: Sinal[] = o.comEndereco ? [sinal('endereco_na_rua')] : [];
  const id = String(o.pedidoId ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return r;
  try {
    const q: any = await db.execute(sql`
      select p.id::text as id, p.status, p.tipo, p.canal, p.raw, p.criado_em as "criadoEm", p.confirmado_em as "confirmadoEm",
             p.pronto_em as "prontoEm", p.despachado_em as "despachadoEm", p.agendamento, p.retirada_tipo as "retiradaTipo",
             p.rastreio_token as "rastreioToken", p.ordem_parada as "ordemParada"
        from pedido_externo p
       where p.tenant_id = ${tenantId}::uuid and p.id = ${id}::uuid`);
    const p = ((q?.rows ?? q) ?? [])[0] ?? null;
    if (!p) return r;
    const prazo = (await prazoParaOAcompanhar(db, tenantId, [{ id }])).get(id) ?? null;
    return [...r, ...sinaisDoPedido(p, { prazo, textos: o.textos, agora })];
  } catch (e: any) {
    logger.warn(`sinais do pedido não conferidos (o caso abre com os da IA): ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
    return r;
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
