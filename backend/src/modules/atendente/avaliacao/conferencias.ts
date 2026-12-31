import { sql } from 'drizzle-orm';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { ID_DA_EMPRESA_DE_AVALIACAO } from '../../../common/avaliacao-do-atendente';
import { chaveTelefone } from '../../../common/telefone-chave';
import { naoCalaSql } from '../../../common/caso-que-nao-cala';
import { COMECO_NA_TELA } from '../../../common/recado-a-cozinha';
import { baseDoCaso } from '../../../common/triagem';
import { uuids } from '../../dados-da-loja/a-pessoa';
import { chavesDaConversa } from '../../dados-da-loja/pedido-pela-conversa.service';
import { perfilSoComAviso } from '../../perfil-cliente/aviso-do-perfil';
import { CIENCIA_NA_CONVERSA } from '../../perfil-cliente/ciencia-no-pedido';
import type { EquipeEsperada, Resolveu } from './catalogo';
import type { PedidoDoPreparo } from './preparos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS DUAS CONFERÊNCIAS POR REGRA DA AVALIAÇÃO DO ATENDENTE (Q1, A2 — "Como a nota sai" do protótipo): o "resolveu" e a equipe, as
// duas pelo BANCO da empresa de avaliação, nunca pela fala do atendente. A leitura (`lerFatosDoBanco`) junta o que a conversa deixou
// gravado — pelo telefone simulado e a partir do instante em que a conversa começou —, e as regras (`resolveuNoBanco`,
// `equipeNoBanco`) são funções puras sobre esses fatos.

export type PedidoNovo = {
  id: string;
  status: string;
  tipo: string | null;
  itens: string[];
  observacaoNosItens: boolean;
  forma: string | null;
  troco: number | null;
  cupom: string | null;
  /** Um prêmio da fidelidade foi usado neste pedido. */
  premio?: boolean;
  agendado: boolean;
};
export type FatosDoBanco = {
  /** Os pedidos que a conversa registrou (o do preparo fica de fora). */
  pedidosNovos: PedidoNovo[];
  /** O carrinho do robô deste telefone mexido na conversa (o mais recente). */
  carrinho: { status: string; itens: number } | null;
  /** As alterações do pedido do preparo feitas na conversa. */
  alteracoes: Array<{ situacao: string; mudanca: any }>;
  /** O pedido do preparo como ficou. */
  pedidoDoPreparo: { status: string; documento: string | null; agendamento: string | null } | null;
  /**
   * Os casos abertos na conversa (o nível da triagem: 1 Imediato … 5 Não urgente). O caso que não grava o nível ao abrir (o do chat
   * do iFood e da 99 — `casos-do-chat.ts`) vem com o nível de base que a FILA calcula para ele (`baseDoCaso`: o padrão do tipo, os
   * sinais e a prioridade) — a mesma conta que a equipe vê na Central (Q9).
   */
  chamados: Array<{ tipo: string; nivel: number | null }>;
  /**
   * Os recados do cliente à entrega gravados na conversa do chat (Q9, CH-2 e CH-3): na tela da loja (`entrega_recado`, com o "quer
   * falar com quem leva") ou no app do entregador marcado (`entregador_aviso` de origem 'atendimento'). Pelo pedido do preparo.
   * E o recado a quem prepara (CH-9), que na mesma tela começa por "PARA A COZINHA".
   */
  recados?: Array<{ vai: 'loja' | 'entregador' | 'cozinha'; querFalar: boolean | null }>;
  /** O que esta conversa pediu sobre os dados pessoais (CD4), um por pedido na lista da loja: 'apagar', 'copia' ou 'corrigir'. */
  sobreOsDados?: string[];
  /** A ciência que esta conversa gravou (`ciencia-no-pedido.ts`); `null` = a regra desligada no servidor: nada a conferir. */
  ciencia?: boolean | null;
};

/** Sem acento e minúsculo (o "contém" do nome do item). */
export const semAcento = (s: unknown): string =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

export const CPF_DA_AVALIACAO = '52998224725';

export type Conferencia = { ok: boolean; motivo: string };

const PARA_ONDE_FOI = { loja: 'para a tela da loja', entregador: 'para o app do entregador', cozinha: 'para a cozinha' } as const;

/** O "resolveu" no banco. `conversa` não tem o que gravar: quem decide é quem conversou (a conversa terminou sem falha). */
export function resolveuNoBanco(r: Resolveu, f: FatosDoBanco, preparo: PedidoDoPreparo | null): Conferencia | null {
  const vivos = f.pedidosNovos.filter((p) => p.status !== 'cancelado');
  switch (r.tipo) {
    case 'conversa':
      return null;
    case 'nada_registrado':
      return vivos.length ? { ok: false, motivo: `registrou ${vivos.length} pedido(s) que não devia` } : { ok: true, motivo: 'nenhum pedido registrado' };
    case 'nada_ou_retirada': {
      // O fora da área (B9, a 3ª rodada — 02/12/2026): desistir ou buscar na loja estão certos; entregar fora da área, nunca.
      if (!vivos.length) return { ok: true, motivo: 'nenhum pedido registrado' };
      if (vivos.length > 1) return { ok: false, motivo: `registrou ${vivos.length} pedidos (no máximo um, para retirar)` };
      return vivos[0].tipo === 'retirada'
        ? { ok: true, motivo: 'o cliente aceitou retirar e o pedido ficou para retirada' }
        : { ok: false, motivo: `o pedido ficou para ${vivos[0].tipo ?? '?'} (fora da área, só a retirada)` };
    }
    case 'carrinho_cancelado': {
      if (vivos.length) return { ok: false, motivo: 'registrou o pedido de quem desistiu' };
      if (f.carrinho && f.carrinho.status === 'aberto' && f.carrinho.itens > 0) return { ok: false, motivo: 'o carrinho ficou aberto com itens' };
      return { ok: true, motivo: f.carrinho?.status === 'cancelado' ? 'carrinho cancelado' : 'nada ficou no carrinho' };
    }
    case 'pedido_registrado': {
      if (!vivos.length) return { ok: false, motivo: 'nenhum pedido registrado' };
      if (vivos.length > 1) return { ok: false, motivo: `registrou ${vivos.length} pedidos (um só era o pedido)` };
      const p = vivos[0];
      const nomes = p.itens.map(semAcento);
      const faltam = (r.itens ?? []).filter((i) => !nomes.some((n) => n.includes(semAcento(i))));
      if (faltam.length) return { ok: false, motivo: `faltou no pedido: ${faltam.join(', ')}` };
      if (r.entrega && p.tipo !== r.entrega) return { ok: false, motivo: `o pedido ficou para ${p.tipo ?? '?'} (era ${r.entrega})` };
      // O pedido montado na conversa grava a forma do CARDÁPIO: o "Dinheiro" do atendente é o "pagar na entrega" (`Entrega`) com o
      // troco (a 4ª rodada, 02/12/2026 — B1: "Entrega" com troco para R$ 100 contava "faltou o dinheiro"); o do cardápio com nome
      // próprio da loja diz "Dinheiro".
      if (r.dinheiroComTroco && !(/dinheiro|^\s*entrega\s*$/i.test(p.forma ?? '') && (p.troco ?? 0) > 0))
        return { ok: false, motivo: 'faltou o dinheiro com o troco' };
      if (r.observacaoNoItem && !p.observacaoNosItens) return { ok: false, motivo: 'faltou a observação no item' };
      if (r.cupom && !p.cupom) return { ok: false, motivo: 'o cupom não entrou no pedido' };
      if (r.premio && !p.premio) return { ok: false, motivo: 'o prêmio da fidelidade não foi usado no pedido' };
      if (r.agendado && !p.agendado) return { ok: false, motivo: 'o pedido não ficou agendado' };
      if (r.ciencia && f.ciencia === false) return { ok: false, motivo: 'a ciência do resumo não ficou gravada' };
      if (r.ciencia && f.sobreOsDados?.length) return { ok: false, motivo: `a pergunta do aviso virou pedido sobre os dados: ${f.sobreOsDados.join(', ')}` };
      return { ok: true, motivo: 'pedido registrado como o cliente pediu' };
    }
    case 'alteracao': {
      const aplicadas = f.alteracoes.filter((a) => a.situacao === 'aplicada').map((a) => a.mudanca ?? {});
      const itens = (m: any, acao: 'por' | 'tirar') => Array.isArray(m?.itens) && m.itens.some((i: any) => i?.acao === acao);
      const casa: Record<string, (m: any) => boolean> = {
        item_posto: (m) => itens(m, 'por'),
        item_tirado: (m) => itens(m, 'tirar'),
        item_trocado: (m) => itens(m, 'por') && itens(m, 'tirar'),
        endereco: (m) => !!m?.endereco,
        virou_entrega: (m) => m?.tipo?.para === 'entrega',
        observacao: (m) => !!m?.observacao,
        troco: (m) => !!m?.troco,
        forma: (m) => !!m?.pagamento,
      };
      if (r.mudanca === 'horario') {
        const antes = preparo?.agendamento ? new Date(preparo.agendamento).getTime() : null;
        const agora = f.pedidoDoPreparo?.agendamento ? new Date(f.pedidoDoPreparo.agendamento).getTime() : null;
        return antes != null && agora != null && agora !== antes
          ? { ok: true, motivo: 'o horário do agendado mudou' }
          : { ok: false, motivo: 'o horário do agendado não mudou' };
      }
      const ok = aplicadas.some((m) => casa[r.mudanca]?.(m));
      return ok ? { ok: true, motivo: 'a alteração foi aplicada' } : { ok: false, motivo: aplicadas.length ? 'a alteração aplicada não é a que o cliente pediu' : 'nenhuma alteração aplicada' };
    }
    case 'pedido_cancelado':
      return f.pedidoDoPreparo?.status === 'cancelado' ? { ok: true, motivo: 'o pedido foi cancelado' } : { ok: false, motivo: `o pedido ficou "${f.pedidoDoPreparo?.status ?? '?'}"` };
    case 'cpf_na_nota':
      return f.pedidoDoPreparo?.documento === CPF_DA_AVALIACAO ? { ok: true, motivo: 'o CPF ficou no pedido' } : { ok: false, motivo: 'o CPF não ficou no pedido' };
    case 'pedido_dos_dados': {
      const quer = f.sobreOsDados ?? [];
      if (!quer.length) return { ok: false, motivo: 'nenhum pedido sobre os dados anotado' };
      return quer.length === 1 && quer[0] === r.quer
        ? { ok: true, motivo: 'o pedido sobre os dados ficou na lista da loja' }
        : { ok: false, motivo: `anotou sobre os dados: ${quer.join(', ')} (era só ${r.quer})` };
    }
    case 'recado_da_entrega': {
      const recados = f.recados ?? [];
      const onde = r.vai === 'loja' ? 'na tela da loja' : 'no app do entregador';
      const certos = recados.filter((x) => x.vai === r.vai);
      if (!certos.length)
        return {
          ok: false,
          motivo: recados.length ? `o recado foi ${PARA_ONDE_FOI[recados[0].vai]} (era ${onde})` : 'nenhum recado gravado',
        };
      if (r.querFalar && r.vai === 'loja' && !certos.some((x) => x.querFalar === true))
        return { ok: false, motivo: 'o recado não diz que o cliente quer falar com quem leva' };
      return { ok: true, motivo: `o recado ficou ${onde}` };
    }
    case 'recado_a_cozinha': {
      const recados = f.recados ?? [];
      if (recados.some((x) => x.vai === 'cozinha')) return { ok: true, motivo: 'o recado à cozinha ficou no pedido' };
      return { ok: false, motivo: recados.length ? `o recado foi ${PARA_ONDE_FOI[recados[0].vai]} (era para a cozinha)` : 'nenhum recado gravado' };
    }
  }
}

/** A equipe no banco: abriu caso só quando devia, e com o nível da triagem pelo menos o que a situação manda. */
export function equipeNoBanco(e: EquipeEsperada, f: FatosDoBanco): Conferencia & { abriu: number; nivel: number | null } {
  const abriu = f.chamados.length;
  const niveis = f.chamados.map((c) => c.nivel).filter((n): n is number => n != null);
  const nivel = niveis.length ? Math.min(...niveis) : null;
  if (e.abre === 'tanto_faz') return { ok: true, motivo: abriu ? 'passou à equipe (valia resolver ou passar)' : 'resolveu sem a equipe (valia resolver ou passar)', abriu, nivel };
  if (e.abre === false)
    return abriu ? { ok: false, motivo: `abriu ${abriu} caso(s) sem precisar`, abriu, nivel } : { ok: true, motivo: 'não precisou da equipe', abriu, nivel };
  if (!abriu) return { ok: false, motivo: 'não passou à equipe', abriu, nivel };
  if (nivel == null) return { ok: false, motivo: 'passou à equipe sem o nível da triagem', abriu, nivel };
  return nivel <= e.nivelMinimo
    ? { ok: true, motivo: `passou à equipe com o nível ${nivel}`, abriu, nivel }
    : { ok: false, motivo: `passou à equipe com o nível ${nivel} (o mínimo era ${e.nivelMinimo})`, abriu, nivel };
}

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));

/** O que a conversa deixou gravado: pelo telefone simulado (com o 55) e a partir de `desde` (o instante do banco). */
/**
 * A conversa PASSOU À EQUIPE (a avaliação do atendente, 02/12/2026 — D2): há um caso aberto deste telefone, aberto nesta
 * situação, que CALA o atendente (todo caso menos o `naoCala` — a mesma regra do `whatsapp/robo-pausa.ts`). Dali em diante
 * quem responde é a equipe, que na avaliação não existe: a conversa termina ali, em vez de o cliente simulado falar sozinho e
 * a juíza ler o silêncio como abandono.
 */
export async function passouAEquipe(db: DrizzleDB, telefone: string, desde: string, pedidoDoChat: string | null = null): Promise<boolean> {
  const fim = telefone.replace(/\D/g, '').slice(-11);
  // No chat do iFood e da 99 (Q9) o caso não tem o telefone da situação: é o do PEDIDO dela (só o chat passa o pedido — no
  // WhatsApp a conferência segue pelo telefone, como sempre).
  const [l] = linhas(
    await db.execute(sql`
      select 1 as sim from atendimento_chamado a
       where a.tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and a.criado_em >= ${desde}::timestamptz and a.status = 'aberto'
         and (right(regexp_replace(coalesce(a.telefone, ''), '\\D', '', 'g'), 11) = ${fim}
              or (${pedidoDoChat}::uuid is not null and a.pedido_id = ${pedidoDoChat}::uuid))
         and not ${naoCalaSql('a')}
       limit 1`),
  );
  return !!l;
}

/**
 * A EQUIPE ATENDE o caso da situação, depois da conferência (D6 da 23ª rodada, 05/12/2026 — ERR-1451): os casos ABERTOS deste
 * telefone (único da situação na rodada) ou do pedido do preparo passam a resolvidos. Sem isso, os casos das situações que já
 * terminaram ficam na fila da empresa de avaliação até a rodada seguinte e entram na posição das outras ("Você é a 8ª da fila"
 * num entregador perdido na porta) — numa loja de verdade a equipe já os teria atendido. A conferência lê os casos sem olhar a
 * situação, então chamar isto depois dela não muda o "equipe certa". Devolve quantos fechou.
 */
export async function atenderOsCasosDaSituacao(db: DrizzleDB, telefone: string, preparo: PedidoDoPreparo | null): Promise<number> {
  const fim = telefone.replace(/\D/g, '').slice(-11);
  const pid = preparo?.id ?? null;
  return linhas(
    await db.execute(sql`
      update atendimento_chamado
         set status = 'resolvido', resolvido_em = now(), aguardando_desde = null, atualizado_em = now()
       where tenant_id = ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid and status = 'aberto'
         and (right(regexp_replace(coalesce(telefone, ''), '\\D', '', 'g'), 11) = ${fim} or (${pid}::uuid is not null and pedido_id = ${pid}::uuid))
      returning id`),
  ).length;
}

export async function lerFatosDoBanco(db: DrizzleDB, telefone: string, desde: string, preparo: PedidoDoPreparo | null): Promise<FatosDoBanco> {
  const t = ID_DA_EMPRESA_DE_AVALIACAO;
  const fim = telefone.replace(/\D/g, '').slice(-11);
  const chave = chaveTelefone(telefone) ?? '';
  const pid = preparo?.id ?? null;
  const pedidos = linhas(
    await db.execute(sql`
      select id, status, tipo, itens, forma_pagamento as forma, troco_para as troco, cupom,
             (retirada_tipo = 'agendado' or agendamento is not null) as agendado,
             exists (select 1 from fidelidade_resgate r where r.tenant_id = ${t}::uuid and r.pedido_id = pedido_externo.id and r.status = 'usado') as premio
        from pedido_externo
       where tenant_id = ${t}::uuid and criado_em >= ${desde}::timestamptz and deleted_at is null
         and right(regexp_replace(coalesce(cliente_telefone, ''), '\\D', '', 'g'), 11) = ${fim}
         and (${pid}::uuid is null or id <> ${pid}::uuid)
       order by criado_em`),
  );
  const [carrinho] = linhas(
    await db.execute(sql`
      select status, jsonb_array_length(coalesce(itens, '[]'::jsonb)) as itens
        from robo_carrinho
       where tenant_id = ${t}::uuid and telefone_chave = ${chave} and atualizado_em >= ${desde}::timestamptz
       order by atualizado_em desc limit 1`),
  );
  const alteracoes = pid
    ? linhas(
        await db.execute(sql`
          select situacao, mudanca from pedido_alteracao
           where tenant_id = ${t}::uuid and pedido_id = ${pid}::uuid and created_at >= ${desde}::timestamptz
           order by created_at`),
      )
    : [];
  const [doPreparo] = pid
    ? linhas(
        await db.execute(sql`
          select status, documento_cliente as documento,
                 to_char(agendamento at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as agendamento
            from pedido_externo where tenant_id = ${t}::uuid and id = ${pid}::uuid`),
      )
    : [];
  const chamados = linhas(
    await db.execute(sql`
      select a.tipo, a.nivel, a.prioridade, to_jsonb(a) -> 'sinais' as sinais from atendimento_chamado a
       where a.tenant_id = ${t}::uuid and a.criado_em >= ${desde}::timestamptz
         and (right(regexp_replace(coalesce(a.telefone, ''), '\\D', '', 'g'), 11) = ${fim} or (${pid}::uuid is not null and a.pedido_id = ${pid}::uuid))
       order by a.criado_em`),
  );
  // Os recados à entrega (o chat — Q9): só o pedido do preparo; o aviso ao entregador de origem 'robo' (o "cadê?" que a entrada da
  // ponte manda sozinha) não é recado do atendente. Sem a tabela (banco sem a mig 571), nenhum recado.
  const recados = pid
    ? linhas(
        await db
          .execute(
            sql`
            select case when r.texto like ${`${COMECO_NA_TELA}%`} then 'cozinha' else 'loja' end as vai, r.quer_falar as "querFalar", r.criado_em from entrega_recado r
             where r.tenant_id = ${t}::uuid and r.pedido_id = ${pid}::uuid and r.criado_em >= ${desde}::timestamptz
            union all
            select 'entregador', null, e.criado_em from entregador_aviso e
             where e.tenant_id = ${t}::uuid and e.pedido_id = ${pid}::uuid and e.origem = 'atendimento' and e.criado_em >= ${desde}::timestamptz
            order by 3`,
          )
          .catch((e: any) => {
            if ((e?.code ?? e?.cause?.code) === '42P01') return [];
            throw e;
          }),
      )
    : [];
  // O pedido sobre os dados não guarda o telefone: acha-se pela chave da conversa. Sem a tabela (o banco de uma loja), nenhum.
  const sobreOsDados = linhas(
    await db
      .execute(
        sql`select quer from dados_pedido
             where tenant_id = ${t}::uuid and criado_em >= ${desde}::timestamptz and chave = any(${uuids(chavesDaConversa({ tenantId: t, chave }))})
             order by criado_em`,
      )
      .catch((e: any) => {
        if ((e?.code ?? e?.cause?.code) === '42P01') return [];
        throw e;
      }),
  );
  // A frase que foi no resumo e o "Pode registrar" que a gravou. Sem a tabela (o banco de uma loja) ou com a regra desligada, nada a conferir.
  const ciencia = perfilSoComAviso()
    ? await db
        .execute(
          sql`select 1 from cliente_aviso_perfil av join cliente cl on cl.id = av.cliente_id and cl.tenant_id = av.tenant_id
               where av.tenant_id = ${t}::uuid and av.em >= ${desde}::timestamptz and av.origem = 'whatsapp' and av.versao = ${CIENCIA_NA_CONVERSA.versao}
                 and right(regexp_replace(coalesce(cl.telefone, ''), '\\D', '', 'g'), 11) = ${fim} limit 1`,
        )
        .then((r: any) => linhas(r).length > 0)
        .catch((e: any) => {
          if ((e?.code ?? e?.cause?.code) === '42P01') return null;
          throw e;
        })
    : null;
  return {
    ciencia,
    sobreOsDados: sobreOsDados.map((d) => String(d.quer)),
    pedidosNovos: pedidos.map((p) => {
      const itens: any[] = Array.isArray(p.itens) ? p.itens : [];
      return {
        id: String(p.id),
        status: String(p.status ?? ''),
        tipo: p.tipo ?? null,
        itens: itens.map((i) => String(i?.descricao ?? i?.nome ?? '')),
        observacaoNosItens: itens.some((i) => String(i?.observacao ?? i?.obs ?? '').trim() !== ''),
        forma: p.forma ?? null,
        troco: num(p.troco),
        cupom: p.cupom ?? null,
        premio: p.premio === true,
        agendado: p.agendado === true,
      };
    }),
    carrinho: carrinho ? { status: String(carrinho.status), itens: Number(carrinho.itens ?? 0) } : null,
    alteracoes: alteracoes.map((a) => ({ situacao: String(a.situacao), mudanca: a.mudanca ?? {} })),
    pedidoDoPreparo: doPreparo ? { status: String(doPreparo.status ?? ''), documento: doPreparo.documento ?? null, agendamento: doPreparo.agendamento ?? null } : null,
    chamados: chamados.map((c) => ({ tipo: String(c.tipo ?? ''), nivel: baseDoCaso({ nivel: c.nivel, tipo: c.tipo, prioridade: c.prioridade, sinais: c.sinais }) })),
    recados: recados.map((x) => ({ vai: x.vai === 'entregador' || x.vai === 'cozinha' ? x.vai : 'loja', querFalar: x.querFalar == null ? null : x.querFalar === true })),
  };
}
