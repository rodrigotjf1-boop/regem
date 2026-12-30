import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { ehEmpresaDeAvaliacao } from '../../common/avaliacao-do-atendente';
import { versaoInformada } from '../equipamento/presenca.service';
import { CANAIS, CanalDaPonte, PAGINA_NAO_ABRIU, VIVA_POR_MS, ehCanalDaPonte } from './lideranca';
import type { PonteCtx } from './ponte-chat.guard';
import { MensagemDoCliente, RoboNoCaso, casosDoChat, chaveDaConversa, chaveDoMapa, chaveSql, conversasDoLote } from './casos-do-chat';
import {
  CHAMEI_A_EQUIPE,
  type ModoDoRoboNoChat,
  type PedidoParaOAtendente,
  type SemEnvio,
  agendadoDoPedido,
  decidirNoChat,
  detalheDoPedidoNoChat,
  fraseForaDoHorarioNoChat,
  intencaoDoCliente,
  modoDaLinha,
  pedidoParaOAtendente,
} from './robo-do-chat';
import { avisarCasosNovos } from './casos-novos-do-chat';
import { respostasQueNaoSairam } from './resposta-que-nao-saiu';
import { type PrazoDoPedido, prazoParaOAcompanhar } from '../../common/prazo-do-pedido';
import { doisPedidosSql, entregadorDoRecadoSql } from './recado-da-entrega';
import {
  abrirMudancasPeloApp,
  cuidarDasMudancasPeloApp,
  levarAsMudancasACozinha,
  mudancaPeloApp,
  mudancasPedidasNoApp,
  respostaDaMudanca,
  temCasoDaMudancaSql,
} from './mudanca-pelo-app';
import {
  type CardapioDoChat,
  type ItemDaFila,
  atendenteDisponivel,
  cardapioDoChat,
  casoQueCalaSql,
  desmarcarEntregues,
  enfileirarNoChat,
  lojaFalouSql,
  marcarEntregues,
  mensagemDoChatParaORobo,
  porQueNaoEnviaPeloCanal,
  quemRespondePeloCanalNoBanco,
  semRespostaDoAtendente,
} from './atendente-no-chat';
import {
  ERRO_A_LOJA_JA_FALOU,
  ERRO_CHAT_FORA_30_MIN,
  ERRO_CHAT_INDISPONIVEL,
  ERRO_PASSOU_DA_HORA,
  ESPERA_CHAT_INDISPONIVEL_S,
  pareceChatDa99Fora,
} from './chat-indisponivel';
import { type SituacaoDaEquipe, chaveDaLoja, situacoesPorLoja } from '../atendimento/horario-da-equipe';
import { DeliveryService } from '../delivery/delivery.service';
import { modoEntrega } from '../entregador/modo-entrega';
import { entregarAoRobo } from '../whatsapp/entregar-ao-robo';
import { avisarEntregador, motivoDaMensagem } from '../../common/aviso-ao-entregador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PONTE DO CHAT do iFood e da 99 (mig 366) — o lado da NUVEM. O programa da ponte, no PC da loja, fica com o Gestor do
// iFood e o portal da 99 abertos (a pessoa entra com o login dela) e conversa com a nuvem por quatro chamadas:
//   • estado   — o sinal de vida (a cada ~30 s): em quais plataformas está logada; a resposta diz se a ponte está ligada
//                nos ajustes e, por canal, se ESTA ponte responde ou fica de reserva (`lideranca.ts`);
//   • mensagens — o que chegou no chat (do cliente, ou da loja escrito fora do Regem): entra uma vez só (canal + id da
//                mensagem na plataforma), ligado ao pedido pelo id ou pelo número do pedido na plataforma;
//   • pegar    — a vez na fila de SAÍDA (avisos, robô, equipe): só a ponte que responde pelo canal pega, e pega com
//                prazo (90 s) — duas pontes, duas réplicas da nuvem, nunca a mesma mensagem (`for update skip locked`);
//   • resultado — enviada (com o id que a plataforma deu) ou não (volta para a fila; na 3ª falha, "falhou").
// Mensagem de saída que não saiu em 30 min não sai mais (um "saiu para entrega" de meia hora atrás só confunde).
// O AVISO QUE PERDEU O SENTIDO também não sai: "saiu para entrega" e "o entregador está chegando" de um pedido que já foi
// entregue, concluído ou cancelado viram "cancelada" — na hora de pegar e no resultado que não saiu. Visto em 07/11 na 99:
// os pedidos despachados e concluídos ~10 s depois saíram da lista "em andamento" do portal, a ponte não os achou e o
// aviso ficava "falhou" (um alarme falso). O "obrigado" é justamente para depois da entrega: segue como era.

// O CHAT DA 99 QUE NÃO ABRE (ERR-556, `chat-indisponivel.ts`): com o pedido aberto, a mensagem espera e tenta de novo.
const PRAZO_ENVIO_S = 90;
const TENTATIVAS = 3;
/** Os avisos que só fazem sentido com o pedido a caminho. */
const AVISOS_DO_CAMINHO = ['saiu', 'chegando'] as const;
/** O pedido que já não está a caminho. */
const PEDIDO_ENCERRADO = ['entregue', 'concluido', 'cancelado'] as const;
export const ERRO_AVISO_SEM_SENTIDO = 'o pedido já tinha sido entregue, concluído ou cancelado: o aviso perdeu o sentido';
/** A resposta do robô que esperava na fila e uma pessoa da loja falou na conversa depois dela. */
export const ERRO_A_LOJA_FALOU = 'a loja falou na conversa antes de o robô enviar: a resposta perdeu o sentido';
/** Condição SQL (na linha `alias` de `chat_plataforma_msg`): aviso do caminho cujo pedido já foi encerrado. */
const avisoSemSentido = (alias: string) => sql`(${sql.raw(alias)}.autor = 'aviso'
  and ${sql.raw(alias)}.motivo in (${sql.join(AVISOS_DO_CAMINHO.map((m) => sql`${m}`), sql`, `)})
  and exists (select 1 from pedido_externo pe
               where pe.id = ${sql.raw(alias)}.pedido_id and pe.tenant_id = ${sql.raw(alias)}.tenant_id
                 and pe.status in (${sql.join(PEDIDO_ENCERRADO.map((s) => sql`${s}`), sql`, `)})))`;
const LOTE_SAIDA = 10;
const LOTE_ENTRADA = 50;
/** Por quantos minutos depois da última mensagem do ENTREGADOR no chat o robô deixa a conversa com ele (09/11/2026). */
export const MIN_CONVERSA_DO_ENTREGADOR = 15;

const linhas = (r: any): any[] => (r?.rows ?? r) as any[];
const texto = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
};
/** O cliente no IM da 99 (só dígitos, como o `receive_address.uid` do pedido) — ou null. */
const clienteDa99 = (v: unknown): string | null => {
  const t = typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : typeof v === 'string' ? v.trim() : '';
  return /^\d{6,25}$/.test(t) ? t : null;
};

export type PapelNoCanal = 'responde' | 'reserva' | 'fora';

/**
 * Uma conversa que vai ao atendente virtual (F5): a mensagem pronta e as falas, para cair nas regras se a entrega falhar.
 * `ids` = as falas marcadas como entregues (`robo_entregue_em`) — juntadas, mais de uma; sem ele, só `msgId`.
 */
export type ParaOAtendente = {
  msgId: string;
  mensagem: any;
  falas: MensagemDoCliente[];
  ids?: string[];
  /**
   * F2a da Q9: o pedido da conversa e como montar o campo `pedido` com o prazo (a hora que o app prometeu, a chuva, a cozinha
   * cheia) e com o que o cliente pediu pelo app do iFood — lidos na entrega ao atendente, fora da transação que recebe as falas
   * (`comOPrazo`).
   */
  pedidoId?: string;
  montarPedido?: (prazo: PrazoDoPedido | null, mudancaPedidaNoApp?: string | null) => PedidoParaOAtendente;
};

// JUNTAR AS FALAS SEGUIDAS DO CLIENTE NO CHAT (10/11/2026, pedido 1948): o cliente escreveu uma frase em 4 pedaços em 15 s;
// cada pedaço chegou num lote da ponte e foi SOZINHO ao atendente — 4 execuções da IA ao mesmo tempo, cada uma lendo a
// memória da conversa (Redis do n8n, por `de`) antes de as outras gravarem: 4 respostas fora de contexto. Como no WhatsApp
// (`whatsapp/juntar-mensagens.ts`), a conversa espera `ROBO_JUNTAR_CHAT_MS` (padrão 10 s — o chat da plataforma é mais lento
// que o WhatsApp e quem digita no app manda em pedaços) por mais falas; chegando outra, a espera recomeça, até o teto de 30 s
// contado da primeira; parando, vai UMA mensagem com os textos em linhas. Em memória deste processo (como no WhatsApp): o
// processo que cai antes de soltar deixa as falas marcadas, e a rotina "o atendente não respondeu" (V88) abre o caso.
export const ESPERA_PARA_JUNTAR_PADRAO_MS = 10_000;
export const TETO_PARA_JUNTAR_MS = 30_000;

/** A espera para juntar (0 = entrega na hora). No jest, 0 — salvo se o teste definir a env. */
export function esperaParaJuntar(env: NodeJS.ProcessEnv = process.env): number {
  const v = env.ROBO_JUNTAR_CHAT_MS;
  if (v === undefined || v.trim() === '') return env.NODE_ENV === 'test' ? 0 : ESPERA_PARA_JUNTAR_PADRAO_MS;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, TETO_PARA_JUNTAR_MS) : ESPERA_PARA_JUNTAR_PADRAO_MS;
}

/** Quanto ainda esperar por mais falas: a espera inteira, até o teto contado da primeira fala do grupo. */
export function esperaDaVez(ms: number, desde: number, agora: number): number {
  return Math.max(0, Math.min(ms, desde + TETO_PARA_JUNTAR_MS - agora));
}

/** As entregas da mesma conversa numa só: os textos em linhas, a fala respondida = a última, todas as falas e marcas. */
export function juntarFalas(itens: ParaOAtendente[]): ParaOAtendente {
  if (itens.length === 1) return itens[0];
  const ultimo = itens[itens.length - 1];
  const ids = itens.flatMap((i) => i.ids ?? [i.msgId]);
  return {
    msgId: ultimo.msgId,
    ids,
    falas: itens.flatMap((i) => i.falas),
    mensagem: {
      ...ultimo.mensagem,
      texto: itens
        .map((i) => String(i.mensagem?.texto ?? '').trim())
        .filter(Boolean)
        .join('\n'),
      mensagensJuntadas: ids.length,
      mensagemIds: ids,
    },
    // O pedido da conversa é o da ÚLTIMA leitura (a mesma do `mensagem` acima).
    ...(ultimo.montarPedido ? { pedidoId: ultimo.pedidoId, montarPedido: ultimo.montarPedido } : {}),
  };
}

type Juntando = { itens: ParaOAtendente[]; desde: number; timer: ReturnType<typeof setTimeout> | null; fim: Promise<void>; soltar: () => void };

@Injectable()
export class PonteChatService {
  private readonly logger = new Logger('PonteChat');
  /** A busca da entrega ao robô (o teste troca por uma de mentira e confere o corpo que sai). */
  buscar: typeof fetch = (url, init) => fetch(url, init);
  /** As entregas ao atendente em andamento (rodam depois da resposta à ponte; o teste espera por elas). */
  private readonly entregas = new Set<Promise<void>>();
  /** As conversas que esperam mais falas antes de ir ao atendente (por empresa e conversa). */
  private readonly juntando = new Map<string, Juntando>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // Avisa a tela Atendimento (tempo real) do caso que o chat abriu ou somou (Etapa 2). Opcional: os testes montam sem.
    @Optional() private readonly events?: EventEmitter2,
    // A previsão "20h15" que o robô diz (Etapa 3) — a mesma conta do aviso "saiu". Opcional: sem ela, sai sem a hora.
    @Optional() private readonly delivery?: DeliveryService,
  ) {}

  /** A ponte está ligada nos ajustes da empresa? Sem linha em robo_config = desligada (nasce desligada). */
  async ligada(tenantId: string): Promise<boolean> {
    return (await this.ajustesDoChat(tenantId)).ligada;
  }

  /**
   * Ligada, "o robô responde no chat" (Etapa 3) — os dois nascem desligados — e QUEM responde (F5, mig 383: 'regras' ou
   * 'atendente', nasce 'regras'). O modo é lido pelo `to_jsonb` da linha: num banco sem a 383 a leitura não falha (vale
   * 'regras', como antes).
   */
  async ajustesDoChat(tenantId: string): Promise<{ ligada: boolean; roboResponde: boolean; roboModo: ModoDoRoboNoChat }> {
    const [r] = linhas(
      await this.db.execute(sql`
        select chat_ponte_ligada, chat_robo_responde, to_jsonb(rc) ->> 'chat_robo_modo' as chat_robo_modo
          from robo_config rc where rc.tenant_id = ${tenantId}::uuid`),
    );
    return { ligada: r?.chat_ponte_ligada === true, roboResponde: r?.chat_robo_responde === true, roboModo: modoDaLinha(r?.chat_robo_modo) };
  }

  /**
   * Quem responde pelo canal na loja da ponte: as pontes da MESMA loja (ou sem loja, ambas), ativas, não revogadas, com
   * sinal há no máximo 2 min — e a regra única de `quemResponde` (mora em `atendente-no-chat.ts`, para a resposta do
   * atendente virtual usar a mesma regra).
   */
  async quemRespondePeloCanal(tenantId: string, unidadeId: string | null, canal: CanalDaPonte): Promise<string | null> {
    return quemRespondePeloCanalNoBanco(this.db, tenantId, unidadeId, canal);
  }

  /**
   * O sinal de vida da ponte. Devolve se a ponte está ligada e, por canal, o papel DESTA ponte. `pausada` (mig 368): a
   * pessoa pausou a ponte NAQUELE PC — fica anotado desde quando (o 1º sinal pausado; os seguintes mantêm a hora) e a
   * ponte não responde por canal nenhum (a reserva assume); o sinal sem `pausada: true` retoma.
   * `desde` (24/12/2026): em cada canal logado, desde quando ESTA ponte responde sem parar — o sinal que vem dentro dos 2 min,
   * logado e sem pausa, mantém a hora; senão recomeça agora. É o que separa a mensagem que ficou na fila com a ponte ligada
   * (o canal parou de enviar — `canal-mudo.ts`) da que esperou o PC ligar.
   */
  async estado(p: PonteCtx, dto: any): Promise<{ ligada: boolean; canais: Record<CanalDaPonte, PapelNoCanal> }> {
    const plataformas: Record<string, { logado: boolean; lendo?: true; pagina?: typeof PAGINA_NAO_ABRIU }> = {};
    for (const c of CANAIS) {
      const v = dto?.plataformas?.[c];
      if (!v || typeof v !== 'object') continue;
      // `lendo` (4a, a 99): a ponte LÊ o chat do canal, mas ainda não envia por ele — não responde nem é reserva (só o
      // `logado` conta para quem envia); a faixa diz "só lendo". `pagina`: a página não abriu — não é falta de login
      if (v.logado === true) plataformas[c] = { logado: true };
      else if (v.lendo === true) plataformas[c] = { logado: false, lendo: true };
      else plataformas[c] = v.pagina === PAGINA_NAO_ABRIU ? { logado: false, pagina: PAGINA_NAO_ABRIU } : { logado: false };
    }
    const versao = versaoInformada(dto?.versao);
    const maquina = texto(dto?.maquina, 80);
    const pausada = dto?.pausada === true;
    await this.db.execute(sql`
      insert into chat_ponte (equipamento_id, tenant_id, unidade_id, plataformas, versao, maquina, visto_em, atualizado_em, pausada_em)
      values (${p.id}::uuid, ${p.tenantId}::uuid, ${p.unidadeId}::uuid,
              (select coalesce(jsonb_object_agg(x.canal, case when (x.v ->> 'logado')::boolean then x.v || jsonb_build_object('desde', now()) else x.v end), '{}'::jsonb)
                 from jsonb_each(${JSON.stringify(plataformas)}::jsonb) as x(canal, v)),
              ${versao}, ${maquina}, now(), now(), case when ${pausada} then now() end)
      on conflict (equipamento_id) do update
         set tenant_id = excluded.tenant_id, unidade_id = excluded.unidade_id,
             plataformas = (
               select coalesce(jsonb_object_agg(x.canal,
                        case when (x.v ->> 'logado')::boolean and chat_ponte.pausada_em is null
                                  and chat_ponte.visto_em > now() - make_interval(secs => ${VIVA_POR_MS / 1000})
                                  and coalesce((chat_ponte.plataformas -> x.canal ->> 'logado')::boolean, false)
                                  and chat_ponte.plataformas -> x.canal ->> 'desde' is not null
                             then x.v || jsonb_build_object('desde', chat_ponte.plataformas -> x.canal -> 'desde')
                             else x.v end), '{}'::jsonb)
                 from jsonb_each(excluded.plataformas) as x(canal, v)),
             versao = excluded.versao, maquina = excluded.maquina, visto_em = now(), atualizado_em = now(),
             pausada_em = case when ${pausada} then coalesce(chat_ponte.pausada_em, now()) end`);
    const ligada = await this.ligada(p.tenantId);
    const canais = {} as Record<CanalDaPonte, PapelNoCanal>;
    for (const c of CANAIS) {
      if (pausada || !plataformas[c]?.logado) canais[c] = 'fora';
      else canais[c] = (await this.quemRespondePeloCanal(p.tenantId, p.unidadeId, c)) === p.id ? 'responde' : 'reserva';
    }
    return { ligada, canais };
  }

  /**
   * As mensagens que a ponte leu no chat. Entram de uma vez (uma consulta, set-based) e uma vez só: a mesma mensagem da
   * plataforma (canal + id dela) não entra de novo — a ponte reenvia o que não teve resposta, e duas pontes leem o mesmo
   * chat. O pedido é achado pelo id na plataforma ou, sem ele, pelo número exibido (dos últimos 2 dias).
   * Etapa 2: a mensagem NOVA do cliente abre ou soma o caso da conversa na fila do Atendimento (`casos-do-chat.ts`), na
   * mesma transação — mensagem e caso entram juntos ou nada entra (a ponte reenvia e a conta fecha). A tela é avisada
   * depois do commit.
   * Etapa 3: com "o robô responde no chat" ligado, o robô decide cada conversa ANTES (`robo-do-chat.ts`): responde o
   * "cadê meu pedido?" (sem caso), não faz nada no agradecimento, fica quieto com o caso aberto, e chama a equipe no
   * resto (o caso nasce com o resumo dele e o cliente recebe "já chamei a equipe" uma vez).
   */
  async receber(
    p: PonteCtx,
    dto: any,
    /**
     * Só a AVALIAÇÃO DO ATENDENTE (Q9, F2a — "a conversa inteira conferida na avaliação antes de ir ao ar"): o mesmo caminho da
     * entrada até a mensagem pronta para o atendente (com o prazo), mas ela VOLTA na resposta (`aoAtendente`) em vez de ir ao
     * robô em segundo plano — a avaliação chama o atendente ela mesma, com o coletor e o uso medido. Recusada fora da empresa de
     * avaliação: numa loja de verdade, a conversa ficaria sem resposta.
     */
    opcoes: { naoEntregar?: boolean } = {},
  ): Promise<{
    recebidas: number;
    repetidas: number;
    recusadas: number;
    casosNovos?: number;
    casosSomados?: number;
    roboRespondeu?: number;
    /** Conversas entregues ao atendente virtual (F5) — a resposta dele vem depois, pela rota do robô. */
    paraOAtendente?: number;
    /** Só com `naoEntregar` (a avaliação): as mensagens prontas para o atendente, com o pedido e o prazo. */
    aoAtendente?: any[];
    desligada?: true;
  }> {
    if (opcoes.naoEntregar && !ehEmpresaDeAvaliacao(p.tenantId)) throw new Error('naoEntregar só vale para a empresa de avaliação do atendente.');
    const lista: any[] = Array.isArray(dto?.mensagens) ? dto.mensagens : [];
    if (lista.length > LOTE_ENTRADA) throw new BadRequestException(`No máximo ${LOTE_ENTRADA} mensagens por vez.`);
    // Desligada nos ajustes: o chat fica só no Gestor de cada plataforma — nada de conversa de cliente gravada aqui. A
    // resposta avisa a ponte (ela para de mandar e esvazia a fila dela).
    const ajustes = await this.ajustesDoChat(p.tenantId);
    if (!ajustes.ligada) return { recebidas: 0, repetidas: 0, recusadas: 0, desligada: true };
    const validas: any[] = [];
    let recusadas = 0;
    for (const m of lista) {
      const canal = m?.canal;
      const id = texto(m?.id, 120);
      const corpo = typeof m?.texto === 'string' ? m.texto.slice(0, 2000) : '';
      const autor = m?.autor === 'cliente' || m?.autor === 'loja' ? m.autor : null;
      if (!ehCanalDaPonte(canal) || !id || !corpo.trim() || !autor) {
        recusadas += 1;
        continue;
      }
      validas.push({
        canal,
        ext: id,
        pedext: texto(m?.pedido?.externo, 120),
        pednum: texto(m?.pedido?.numero, 40),
        // 99 (Etapa 4a): a conversa não diz o pedido — diz o CLIENTE (o uid dele no IM da 99 = `receive_address.uid`)
        cli99: canal === '99food' ? clienteDa99(m?.pedido?.cliente99) : null,
        cliente: texto(m?.cliente, 120),
        autor,
        texto: corpo,
      });
    }
    if (!validas.length) return { recebidas: 0, repetidas: 0, recusadas };
    // A transação inteira repete se o banco a derrubar por impasse (40P01): ela é idempotente (as falas entram com
    // `on conflict do nothing`, e a que caiu voltou inteira). O impasse visto no CI (ERR-481): a trava da empresa
    // (robo_config) contra uma migration que trava a `empresa` e altera o robo_config ao mesmo tempo.
    const { r, casos, mudancas, respondeu, paraOAtendente } = await repetirNoImpasse(() => this.db.transaction(async (tx) => {
      // O pedido: pelo id na plataforma; sem ele, pelo número exibido; sem os dois (99), pelo CLIENTE — o pedido mais
      // recente dele na 99 (dos últimos 2 dias). O id e o número que faltam saem do pedido ligado: a conversa fica com a
      // mesma chave dos avisos que a nuvem manda (`ext:` — `chaveDaConversa`), e não vira duas.
      const r = linhas(await tx.execute(sql`
      with entrada as (
        select * from jsonb_to_recordset(${JSON.stringify(validas)}::jsonb)
          as x(canal text, ext text, pedext text, pednum text, cli99 text, cliente text, autor text, texto text)
      ), ligada as (
        select e.*, pe.id as pedido_id, pe.unidade_id as pedido_unidade, pe.external_id as pedido_ext, pe.display_id as pedido_num
          from entrada e
          left join lateral (
            select pe.id, pe.unidade_id, pe.external_id, pe.display_id from pedido_externo pe
             where pe.tenant_id = ${p.tenantId}::uuid and pe.canal = e.canal
               and pe.criado_em > now() - interval '2 days'
               and ((e.pedext is not null and pe.external_id = e.pedext)
                 or (e.pedext is null and e.pednum is not null and pe.display_id = e.pednum)
                 or (e.pedext is null and e.pednum is null and e.cli99 is not null
                     and pe.raw -> 'receive_address' ->> 'uid' = e.cli99))
             order by pe.criado_em desc
             limit 1) pe on true
      )
      insert into chat_plataforma_msg
        (tenant_id, unidade_id, canal, pedido_id, pedido_externo, pedido_numero, cliente_nome, direcao, autor, texto,
         externo_msg_id, estado, ponte_id)
      select ${p.tenantId}::uuid,
             coalesce(l.pedido_unidade, ${p.unidadeId}::uuid),
             l.canal, l.pedido_id, coalesce(l.pedext, l.pedido_ext), coalesce(l.pednum, l.pedido_num), l.cliente, 'entrada',
             l.autor, l.texto, l.ext, 'recebida', ${p.id}::uuid
        from ligada l
      on conflict (tenant_id, canal, externo_msg_id) where externo_msg_id is not null do nothing
      returning id, canal, autor, pedido_id as "pedidoId", pedido_externo as "pedidoExterno", pedido_numero as "pedidoNumero",
                cliente_nome as "cliente", unidade_id as "unidadeId", texto, criado_em as "criadoEm"`));
      const doCliente: MensagemDoCliente[] = r.filter((m) => m.autor === 'cliente');
      // O pedido de mudança feito pela tela do pedido no app do iFood (ERR-1961): um caso próprio, com o prazo da plataforma.
      const mudancas = await abrirMudancasPeloApp(tx, p.tenantId, doCliente);
      // HORÁRIO DA EQUIPE (mig 379): a situação da equipe de cada loja do lote — fora do horário, o caso novo nasce como
      // recado para a abertura. Lida pela conexão comum (uma leitura que falhe não derruba esta transação).
      const equipe = doCliente.length ? await situacoesPorLoja(this.db, p.tenantId, doCliente.map((m) => m.unidadeId ?? null)) : undefined;
      if (!ajustes.roboResponde) {
        const demais = doCliente.filter((m) => !mudancas.tratadas.has(String(m.id)));
        return { r, mudancas, casos: await casosDoChat(tx, p.tenantId, demais, undefined, equipe), respondeu: null, paraOAtendente: [] };
      }
      return { r, mudancas, ...(await this.roboECasos(tx, p.tenantId, doCliente, equipe, ajustes.roboModo, !!opcoes.naoEntregar)) };
    }), { aoRepetir: (t) => this.logger.warn(`ponte do chat: impasse no banco ao receber (empresa ${p.tenantId}); repetindo (${t})`) });
    // A observação pedida pelo app vai à cozinha ANTES de o caso tocar na tela: ele já toca dizendo o que foi feito.
    const daMudanca = await levarAsMudancasACozinha(
      this.db,
      (e, d) => this.events?.emit(e, d),
      this.delivery ? (o) => this.delivery!.recadoNaCozinha(o) : undefined,
      p.tenantId,
      mudancas.novos,
      (t) => this.logger.warn(t),
    );
    await avisarCasosNovos(this.db, (e, d) => this.events?.emit(e, d), p.tenantId, [...casos.novos, ...daMudanca]);
    for (const id of casos.somados) this.events?.emit('atendimento.mudou', { tenantId: p.tenantId, id, motivo: 'cliente_escreveu_no_chat' });
    // O ATENDENTE VIRTUAL (F5): as conversas dele vão ao robô DEPOIS de gravar (a resposta confere o caso e o limite no banco),
    // sem segurar a resposta à ponte. Nunca rejeita (V3): a entrega que falha cai no robô por regras. Na avaliação
    // (`naoEntregar`), a mensagem pronta volta na resposta — com o prazo lido como na entrega (`comOPrazo`).
    let aoAtendente: any[] | undefined;
    if (opcoes.naoEntregar) {
      await this.comOPrazo(p.tenantId, paraOAtendente);
      aoAtendente = paraOAtendente.map((it) => it.mensagem);
    } else if (paraOAtendente.length) this.entregarAoAtendente(p.tenantId, paraOAtendente);
    // O cliente perguntou pelo pedido ou reclamou de demora no chat, com o pedido a caminho: o entregador fica sabendo no
    // app (mig 391) — com o robô ligado ou não. Depois de gravar; nunca derruba a resposta à ponte.
    await this.avisarOsEntregadores(p.tenantId, r);
    return {
      recebidas: r.length,
      repetidas: validas.length - r.length,
      recusadas,
      casosNovos: casos.novos.length + daMudanca.length,
      casosSomados: casos.somados.length,
      ...(respondeu === null ? {} : { roboRespondeu: respondeu }),
      ...(paraOAtendente.length ? { paraOAtendente: paraOAtendente.length } : {}),
      ...(aoAtendente ? { aoAtendente } : {}),
    };
  }

  /**
   * O AVISO AO ENTREGADOR pelas falas do cliente no chat (mig 391): uma vez por pedido e motivo no lote ("cadê?" e "tá
   * demorando" no mesmo lote = um aviso de cada); o índice único da 391 faz o resto (o aviso aberto não repete).
   */
  private async avisarOsEntregadores(tenantId: string, recebidas: any[]): Promise<void> {
    const vistos = new Set<string>();
    for (const m of recebidas) {
      if (m?.autor !== 'cliente' || !m?.pedidoId) continue;
      const motivo = motivoDaMensagem(m.texto);
      if (!motivo || vistos.has(`${m.pedidoId}|${motivo}`)) continue;
      vistos.add(`${m.pedidoId}|${motivo}`);
      await avisarEntregador(this.db, { tenantId, pedidoId: String(m.pedidoId), origem: 'robo', motivo, texto: String(m.texto ?? '') }).catch(
        (e: any) => this.logger.warn(`aviso ao entregador pelo chat (pedido ${m.pedidoId}) não gravado: ${e?.message ?? e}`),
      );
    }
  }

  /**
   * O robô (por regras ou o atendente virtual) e os casos de um lote de falas do cliente, na transação de quem chama: a
   * decisão por conversa (`roboNoLote`), os casos do que não ficou com o robô, o "já chamei a equipe" do caso que ele
   * chamou e as respostas na fila de saída. As conversas do atendente ficam marcadas como entregues (`robo_entregue_em`)
   * ANTES da entrega — quem chama entrega depois do commit.
   */
  private async roboECasos(
    tx: any,
    tenantId: string,
    doCliente: MensagemDoCliente[],
    equipe: Map<string, SituacaoDaEquipe> | undefined,
    modo: ModoDoRoboNoChat,
    /** A avaliação (`naoEntregar`): quem chama entrega ao atendente ele mesmo — o atendente conta como pronto. */
    atendentePorQuemChama = false,
  ): Promise<{ casos: { novos: any[]; somados: string[] }; respondeu: number; paraOAtendente: ParaOAtendente[] }> {
    const robo = await this.roboNoLote(tx, tenantId, doCliente, modo, atendentePorQuemChama);
    const paraCasos = doCliente.filter((m) => !robo.semCaso.has(chaveDoMapa({ canal: m.canal, chave: chaveDaConversa(m) ?? '' })));
    const casos = await casosDoChat(tx, tenantId, paraCasos, robo.chamar, equipe);
    // "Já chamei a equipe" — uma vez, no caso que o robô acabou de chamar (e só se algum PC envia pelo canal). Se o caso
    // nasceu RECADO (fora do horário da equipe), no lugar dele vai a frase de fora do horário, pela trava da plataforma.
    const chamados: ItemDaFila[] = casos.novos
      .filter((n) => {
        const k = chaveDoMapa({ canal: n.canal, chave: n.detalhe?.chat?.chave });
        return robo.chamar.has(k) && !robo.semEnvio.has(k);
      })
      .map((n) => ({
        canal: n.canal,
        pedido_id: n.pedido_id ?? null,
        pedido_externo: n.detalhe?.chat?.pedidoExterno ?? null,
        pedido_numero: n.detalhe?.chat?.pedidoNumero ?? null,
        cliente: n.cliente ?? null,
        unidade_id: n.unidade_id ?? null,
        texto: n.detalhe?.recado ? fraseForaDoHorarioNoChat(equipe?.get(chaveDaLoja(n.unidade_id)), n.detalhe.recado) : CHAMEI_A_EQUIPE,
      }));
    await enfileirarNoChat(tx, tenantId, [...robo.respostas, ...chamados]);
    await marcarEntregues(
      tx,
      tenantId,
      robo.paraOAtendente.map((a) => a.msgId),
    );
    return { casos, respondeu: robo.respostas.length, paraOAtendente: robo.paraOAtendente };
  }

  /**
   * Entrega as conversas ao atendente virtual (o robô com IA do n8n), em segundo plano. A que o robô não recebeu (fora do
   * ar, recusou, sem endereço) perde a marca e segue o robô POR REGRAS — refeito numa transação nova, com a trava da empresa
   * (a conversa pode ter mudado no meio: caso aberto, outra fala). Nunca rejeita (V3); o motivo vai para o log.
   */
  private entregarAoAtendente(tenantId: string, itens: ParaOAtendente[]): void {
    const ms = esperaParaJuntar();
    if (!ms) {
      this.entregarAgora(tenantId, itens);
      return;
    }
    for (const it of itens) {
      const k = `${tenantId}|${it.mensagem?.de ?? it.msgId}`;
      let g = this.juntando.get(k);
      if (!g) {
        let soltar: () => void = () => {};
        const fim = new Promise<void>((r) => (soltar = r));
        g = { itens: [], desde: Date.now(), timer: null, fim, soltar };
        this.juntando.set(k, g);
        // O teste espera pelo grupo que ainda junta (`esperarEntregas`); ao soltar, a entrega dele já entrou na lista.
        this.entregas.add(fim);
        void fim.finally(() => this.entregas.delete(fim));
      }
      if (g.timer) clearTimeout(g.timer);
      g.itens.push(it);
      // Cada fala nova recomeça a espera, até o teto contado da primeira (quem digita sem parar não espera para sempre).
      const falta = esperaDaVez(ms, g.desde, Date.now());
      const grupo = g;
      grupo.timer = setTimeout(() => {
        this.juntando.delete(k);
        this.entregarAgora(tenantId, [juntarFalas(grupo.itens)]);
        grupo.soltar();
      }, falta);
    }
  }

  /** A entrega de fato (as conversas já juntadas). */
  /**
   * F2a da Q9 (CH-5): o campo `pedido` com o prazo, lido AGORA (na entrega — depois da espera para juntar as falas), pela MESMA
   * leitura do WhatsApp (`prazoParaOAcompanhar`: a hora que o app prometeu, a chuva e a cozinha cheia), e com o que o cliente
   * pediu pelo app do iFood (CH-12). Uma leitura de cada para o lote; nunca rejeita — sem elas, o pedido vai como foi montado (o
   * atendente não inventa).
   */
  private async comOPrazo(tenantId: string, itens: ParaOAtendente[]): Promise<void> {
    const com = itens.filter((it) => it.montarPedido && it.pedidoId);
    if (!com.length) return;
    const [prazos, mudancas] = await Promise.all([
      prazoParaOAcompanhar(
        this.db,
        tenantId,
        com.map((it) => ({ id: it.pedidoId })),
      ).catch(() => new Map<string, PrazoDoPedido>()),
      mudancasPedidasNoApp(
        this.db,
        tenantId,
        com.map((it) => String(it.pedidoId)),
      ).catch(() => new Map<string, string>()),
    ]);
    for (const it of com) {
      try {
        const id = String(it.pedidoId);
        it.mensagem = { ...it.mensagem, pedido: it.montarPedido!(prazos.get(id) ?? null, mudancas.get(id) ?? null) };
      } catch (e: any) {
        this.logger.warn(`atendente no chat: o prazo do pedido ${it.pedidoId} não entrou (${e?.message ?? e}) — vai sem a hora prometida`);
      }
    }
  }

  private entregarAgora(tenantId: string, itens: ParaOAtendente[]): void {
    const tarefa = (async () => {
      await this.comOPrazo(tenantId, itens);
      const falharam: ParaOAtendente[] = [];
      await Promise.all(
        itens.map(async (it) => {
          if (!(await entregarAoRobo(it.mensagem, this.buscar))) falharam.push(it);
        }),
      );
      if (!falharam.length) return;
      this.logger.warn(`atendente virtual no chat: o robô não recebeu ${falharam.length} conversa(s) (empresa ${tenantId}) — segue o robô por regras`);
      const falas = falharam.flatMap((f) => f.falas);
      const equipe = await situacoesPorLoja(this.db, tenantId, falas.map((m) => m.unidadeId ?? null));
      const { casos } = await this.db.transaction(async (tx) => {
        await desmarcarEntregues(
          tx,
          tenantId,
          falharam.flatMap((f) => f.ids ?? [f.msgId]),
        );
        return this.roboECasos(tx, tenantId, falas, equipe, 'regras');
      });
      await avisarCasosNovos(this.db, (e, d) => this.events?.emit(e, d), tenantId, casos.novos);
      for (const id of casos.somados) this.events?.emit('atendimento.mudou', { tenantId, id, motivo: 'cliente_escreveu_no_chat' });
    })().catch((e: any) => this.logger.warn(`atendente virtual no chat (empresa ${tenantId}): ${e?.message ?? e}`));
    this.entregas.add(tarefa);
    void tarefa.finally(() => this.entregas.delete(tarefa));
  }

  /** Só para teste: espera as entregas ao atendente em andamento (e o que elas fizerem ao falhar). */
  async esperarEntregas(): Promise<void> {
    while (this.entregas.size) await Promise.all([...this.entregas]);
  }

  /** A rotina "o atendente virtual não respondeu" (V88) — `atendente-no-chat.ts`; o processador chama a cada minuto. */
  semRespostaDoAtendente(): Promise<number> {
    return semRespostaDoAtendente(this.db, (e, d) => this.events?.emit(e, d), this.logger);
  }

  /** A resposta do robô ou da equipe que não chegou ao cliente vira caso (`resposta-que-nao-saiu.ts`) — também a cada minuto. */
  respostasQueNaoSairam(soDaEmpresa?: string): Promise<number> {
    return respostasQueNaoSairam(this.db, (e, d) => this.events?.emit(e, d), this.logger, soDaEmpresa);
  }

  /** Os casos do pedido de mudança feito pelo app do iFood que não têm mais o que fazer se fecham (`mudanca-pelo-app.ts`). */
  mudancasPeloApp(soDaEmpresa?: string): Promise<number> {
    return cuidarDasMudancasPeloApp(this.db, (e, d) => this.events?.emit(e, d), this.logger, soDaEmpresa);
  }

  /**
   * O ROBÔ no lote (Etapa 3), dentro da transação e com a trava da empresa — duas pontes trazendo falas do mesmo pedido
   * não fazem o robô responder duas vezes. Uma leitura para todas as conversas: caso aberto, quantas respostas o robô já
   * deu ao pedido na última hora e o pedido (situação, saída, quem entrega). A previsão só para quem o robô vai responder.
   * F5 (mig 383) — modo 'atendente': também quantas falas o atendente virtual já deu ao pedido na hora e o cardápio ativo da
   * loja (o que ele consulta); a conversa que é dele vira `paraOAtendente` (a mensagem pronta, com o pedido).
   */
  private async roboNoLote(
    tx: any,
    tenantId: string,
    msgs: MensagemDoCliente[],
    modo: ModoDoRoboNoChat = 'regras',
    atendentePorQuemChama = false,
  ): Promise<{ semCaso: Set<string>; chamar: Map<string, RoboNoCaso>; semEnvio: Set<string>; respostas: ItemDaFila[]; paraOAtendente: ParaOAtendente[] }> {
    const semCaso = new Set<string>();
    const chamar = new Map<string, RoboNoCaso>();
    const semEnvio = new Set<string>(); // chamou a equipe, mas ninguém envia pelo canal: sem o "já chamei a equipe"
    const respostas: ItemDaFila[] = [];
    const paraOAtendente: ParaOAtendente[] = [];
    const conversas = conversasDoLote(msgs);
    if (!conversas.length) return { semCaso, chamar, semEnvio, respostas, paraOAtendente };
    const atendente = modo === 'atendente';
    // O cardápio ativo da loja (o que o atendente consulta) — uma leitura por loja do lote, só no modo do atendente.
    const cardapioPor = new Map<string, Promise<CardapioDoChat | null>>();
    const cardapio = (unidade: string | null) => {
      const k = unidade ?? '';
      if (!cardapioPor.has(k)) cardapioPor.set(k, cardapioDoChat(this.db, tenantId, unidade).catch(() => null));
      return cardapioPor.get(k)!;
    };
    // Na avaliação (`naoEntregar`), quem chama responde pelo atendente: ele conta como pronto mesmo com a empresa de avaliação fora
    // do `ATENDENTE_NO_REGEM` (a avaliação chama o `responder` direto, como no WhatsApp).
    const disponivel = atendente && (atendentePorQuemChama || atendenteDisponivel(tenantId));
    // O canal ENVIA para a loja da conversa? A regra de `porQueNaoEnviaPeloCanal`: um PC da ponte responde por ele e as
    // mensagens estão saindo. Uma leitura por canal e loja do lote (poucas), nunca por mensagem; na transação de quem chama.
    const semEnvioPor = new Map<string, SemEnvio | null>();
    const semEnvioDe = async (canal: CanalDaPonte, unidade: string | null): Promise<SemEnvio | null> => {
      const k = `${canal}|${unidade ?? ''}`;
      if (!semEnvioPor.has(k)) semEnvioPor.set(k, await porQueNaoEnviaPeloCanal(tx, tenantId, unidade, canal));
      return semEnvioPor.get(k) ?? null;
    };
    await tx.execute(sql`select 1 from robo_config where tenant_id = ${tenantId}::uuid for update`);
    const dados = linhas(
      await tx.execute(sql`
        with g as (
          select * from jsonb_to_recordset(${JSON.stringify(conversas.map((c) => ({ canal: c.canal, chave: c.chave, pedido_id: c.pedido_id, pedido_externo: c.pedido_externo, ultima_id: c.ultima_id })))}::jsonb)
            as x(canal text, chave text, pedido_id uuid, pedido_externo text, ultima_id text)
        )
        select g.canal, g.chave,
               -- o RECADO que espera a abertura (mig 379) não cala o robô: ele segue respondendo o que sabe; nem o recado
               -- para o responsável que espera alguém (mig 381 — no chat do iFood/99 ele não nasce, mas a regra é uma só)
               exists (select 1 from atendimento_chamado a
                        where a.tenant_id = ${tenantId}::uuid and a.canal = g.canal and a.detalhe #>> '{chat,chave}' = g.chave
                          and ${casoQueCalaSql('a')}) as "casoAberto",
               (select count(*)::int from chat_plataforma_msg m
                 where m.tenant_id = ${tenantId}::uuid and m.canal = g.canal and m.direcao = 'saida' and m.autor = 'robo'
                   and m.texto <> ${CHAMEI_A_EQUIPE} and m.criado_em > now() - interval '1 hour'
                   and ((g.pedido_id is not null and m.pedido_id = g.pedido_id)
                     or (g.pedido_externo is not null and m.pedido_externo = g.pedido_externo))) as "respostasNaHora",
               -- as falas do ATENDENTE VIRTUAL na conversa na última hora (só no modo dele: a coluna é da 383)
               ${
                 atendente
                   ? sql`(select count(*)::int from chat_plataforma_msg m
                           where m.tenant_id = ${tenantId}::uuid and m.canal = g.canal and m.direcao = 'saida' and m.autor = 'robo'
                             and m.robo_ia and m.criado_em > now() - interval '1 hour' and ${chaveSql('m')} = g.chave)`
                   : sql`0`
               } as "falasDoAtendente",
               -- a PRIMEIRA fala do cliente na conversa (2 dias): a chave chat: do atendente, a mesma em toda a conversa
               ${
                 atendente
                   ? sql`(select m.id from chat_plataforma_msg m
                           where m.tenant_id = ${tenantId}::uuid and m.canal = g.canal and m.direcao = 'entrada' and m.autor = 'cliente'
                             and m.criado_em > now() - interval '2 days' and ${chaveSql('m')} = g.chave
                           order by m.criado_em, m.id limit 1)`
                   : sql`null::uuid`
               } as "primeiraFala",
               -- o ENTREGADOR do pedido escreveu ao cliente pelo app há pouco (09/11/2026): a fala do cliente é para ele —
               -- o robô fica quieto, como no caso aberto
               (pe.entregador_id is not null and exists (
                  select 1 from chat_plataforma_msg m
                   where m.tenant_id = ${tenantId}::uuid and m.pedido_id = pe.id and m.direcao = 'saida' and m.autor = 'equipe'
                     and m.autor_id = pe.entregador_id
                     and m.criado_em > now() - make_interval(mins => ${MIN_CONVERSA_DO_ENTREGADOR}))) as "entregadorFalou",
               -- uma pessoa da LOJA está conversando com o cliente pela plataforma (Gestor do iFood, app da 99 — o eco do
               -- que o Regem mandou não conta), dentro da pausa da loja: o robô fica quieto (10/11/2026, pedido 1948)
               ${lojaFalouSql({ tenantId, canal: sql`g.canal`, chave: sql`g.chave` })} as "lojaFalou",
               -- a última fala é o pedido de mudança feito pelo app do iFood, e já tem o caso dele
               ${temCasoDaMudancaSql(tenantId, sql`g.canal`, sql`g.ultima_id`)} as "temMudanca",
               (select rc.muda_pedido from robo_config rc where rc.tenant_id = ${tenantId}::uuid limit 1) as "mudaPedido",
               pe.id as "pedidoId", pe.status, pe.despachado_em as "despachadoEm", pe.cliente_nome as "clienteDoPedido",
               pe.tipo, pe.canal as "canalDoPedido", pe.raw, pe.display_id as "numeroDoPedido",
               -- o pedido INTEIRO para o atendente (F2a da Q9 — CH-1, CH-5, CH-6): os itens, o pagamento, o agendado…
               pe.itens, pe.observacao, pe.pagamentos, pe.pago, pe.total, pe.valor_pago_cliente as "valorPagoCliente",
               pe.troco_para as "trocoPara", pe.forma_pagamento as "formaPagamento", pe.motivo_cancelamento as "motivoCancelamento",
               -- o entregador da loja só com o app ligado agora: decide o recadoVaiPara (a MESMA conta da ferramenta — V74)
               ${entregadorDoRecadoSql(tenantId, 'pe')} as "entregadorId",
               pe.criado_em as "criadoEm", pe.agendamento, pe.retirada_tipo as "retiradaTipo",
               -- CH-8: na 99 a conversa é do CLIENTE (o uid), não do pedido — outro pedido dele em andamento nos mesmos 2 dias
               -- da ligação (a do receber) = dois pedidos: o atendente pergunta qual antes de passar recado. A MESMA conta
               -- da ferramenta do recado (V74)
               ${doisPedidosSql('pe')} as "doisPedidos"
          from g
          left join pedido_externo pe on pe.tenant_id = ${tenantId}::uuid and pe.id = g.pedido_id`),
    );
    const porChave = new Map(dados.map((d) => [chaveDoMapa(d), d]));
    for (const c of conversas) {
      const k = chaveDoMapa(c);
      const d = porChave.get(k);
      const canal = c.canal as 'ifood' | '99food';
      const pedido = d?.pedidoId
        ? {
            status: String(d.status ?? ''),
            despachadoEm: d.despachadoEm ?? null,
            modo: modoEntrega({ tipo: d.tipo, canal: d.canalDoPedido, raw: d.raw }),
            cliente: d.clienteDoPedido ?? c.cliente,
            canal,
            // CH-6: o agendado ainda por vir não é "em preparo" (nem para o robô por regras)
            agendadoPara: agendadoDoPedido({ agendamento: d.agendamento, raw: d.raw, canal: d.canalDoPedido }),
          }
        : null;
      const intencao = intencaoDoCliente(c.texto);
      const motivoSemEnvio = await semEnvioDe(canal, c.unidade_id ?? null);
      const podeEnviar = !motivoSemEnvio;
      // O entregador conversando com o cliente cala o robô como o caso aberto (a fala vai para o caso e para o app dele).
      const calado = d?.casoAberto === true || d?.entregadorFalou === true;
      // A LOJA conversando pela plataforma (escreveu no Gestor do iFood ou no app da 99, dentro da pausa da loja): nem robô
      // nem caso — quem está na conversa já vê a fala do cliente lá. Com caso aberto ou o entregador falando, segue a regra
      // deles.
      if (!calado && d?.lojaFalou === true) {
        semCaso.add(k);
        continue;
      }
      const card = disponivel && !calado && intencao !== 'agradecimento' ? await cardapio(c.unidade_id ?? null) : null;
      // O atendente recebe o pedido com a previsão sempre que a loja entrega (ele pode precisar dela para qualquer pergunta).
      const paraOAtendenteAgora = !!card && podeEnviar;
      // A previsão é a mesma conta do aviso "saiu" (só quando ele pode responder e a loja entrega).
      const precisaDaHora =
        podeEnviar && (intencao === 'onde_esta' || paraOAtendenteAgora) && !!pedido && pedido.modo !== 'logistica_canal' && pedido.modo !== 'retirada';
      const horaPrevista = precisaDaHora && this.delivery ? await this.delivery.horaPrevistaDoPedido(tenantId, d.pedidoId).catch(() => null) : null;
      const decisao = decidirNoChat({
        intencao,
        casoAberto: calado,
        respostasNaHora: Number(d?.respostasNaHora ?? 0),
        pedido,
        horaPrevista,
        fala: c.texto,
        canal,
        envia: podeEnviar,
        semEnvio: motivoSemEnvio,
        modo,
        atendentePronto: !!card && !!c.ultima_id,
        falasDoAtendenteNaHora: Number(d?.falasDoAtendente ?? 0),
      });
      // O pedido de mudança feito pelo app do iFood já tem o caso dele, com o prazo: a conversa não abre outro. O robô por regras só
      // diz que a loja recebeu; o atendente virtual segue, e lê o pedido no campo `mudancaPedidaNoApp`.
      const mudancas = d?.temMudanca === true ? c.textos.map((t) => mudancaPeloApp(t)) : [];
      const mudanca = mudancas.every(Boolean) ? mudancas[mudancas.length - 1] : null;
      if (mudanca && decisao.acao === 'chamar_equipe') {
        semCaso.add(k);
        if (podeEnviar)
          respostas.push({ canal: c.canal, pedido_id: c.pedido_id, pedido_externo: c.pedido_externo, pedido_numero: c.pedido_numero, cliente: c.cliente, unidade_id: c.unidade_id, texto: respostaDaMudanca(mudanca.tipo, pedido?.cliente ?? c.cliente) });
        continue;
      }
      if (decisao.acao === 'atendente' && card && c.ultima_id) {
        semCaso.add(k);
        const numero = d?.numeroDoPedido ?? c.pedido_numero;
        // F2a da Q9 (CH-1, CH-5, CH-6, CH-8): o pedido INTEIRO. O prazo (a hora que o app prometeu, a chuva, a cozinha cheia)
        // é lido na ENTREGA ao atendente, fora desta transação (`comOPrazo`) — uma leitura dele que falhe não derruba as falas.
        const detalhe = pedido ? detalheDoPedidoNoChat(d) : null;
        const montar =
          pedido && detalhe
            ? (prazo: PrazoDoPedido | null, mudancaPedidaNoApp: string | null = null) =>
                pedidoParaOAtendente(pedido, numero, horaPrevista, { ...detalhe, prazo, mudancaPedidaNoApp })
            : null;
        paraOAtendente.push({
          msgId: c.ultima_id,
          falas: msgs.filter((m) => m.canal === c.canal && chaveDaConversa(m) === c.chave),
          mensagem: mensagemDoChatParaORobo({
            tenantId,
            chaveId: d?.primeiraFala ? String(d.primeiraFala) : c.ultima_id,
            mensagemId: c.ultima_id,
            canal,
            cliente: c.cliente,
            texto: c.textos.join('\n'),
            em: c.em,
            cardapio: card,
            pedido: montar ? montar(null) : null,
          }),
          ...(montar ? { pedidoId: String(d.pedidoId), montarPedido: montar } : {}),
        });
      } else if (decisao.acao === 'responder') {
        semCaso.add(k);
        respostas.push({ canal: c.canal, pedido_id: c.pedido_id, pedido_externo: c.pedido_externo, pedido_numero: c.pedido_numero, cliente: c.cliente, unidade_id: c.unidade_id, texto: decisao.texto });
      } else if (decisao.acao === 'nada') semCaso.add(k);
      else if (decisao.acao === 'chamar_equipe') {
        chamar.set(k, { resumo: decisao.resumo, urgente: decisao.urgente });
        if (!podeEnviar) semEnvio.add(k);
      }
      // 'quieto': segue para os casos (soma no caso aberto).
    }
    return { semCaso, chamar, semEnvio, respostas, paraOAtendente };
  }

  /**
   * A vez na fila de saída de um canal. Só a ponte que RESPONDE pelo canal pega (as outras ouvem "reserva"); antes de
   * pegar, o que venceu o prazo volta para a fila (ou falha na 3ª vez) e o que passou de 30 min é cancelado.
   */
  async pegar(p: PonteCtx, dto: any): Promise<{ papel: PapelNoCanal | 'desligada'; itens: any[] }> {
    const canal = dto?.canal;
    if (!ehCanalDaPonte(canal)) throw new BadRequestException('Canal inválido: use "ifood" ou "99food".');
    if (!(await this.ligada(p.tenantId))) return { papel: 'desligada', itens: [] };
    const quem = await this.quemRespondePeloCanal(p.tenantId, p.unidadeId, canal);
    if (quem !== p.id) return { papel: quem ? 'reserva' : 'fora', itens: [] };
    const daLoja = sql`(m.unidade_id is null or ${p.unidadeId}::uuid is null or m.unidade_id = ${p.unidadeId}::uuid)`;
    await this.db.execute(sql`
      update chat_plataforma_msg m
         set estado = case when m.tentativas >= ${TENTATIVAS} then 'falhou' else 'pendente' end,
             erro = case when m.tentativas >= ${TENTATIVAS} then 'a ponte não confirmou o envio' else m.erro end,
             ponte_id = null, vence_em = null
       where m.tenant_id = ${p.tenantId}::uuid and m.canal = ${canal} and m.direcao = 'saida'
         and m.estado = 'enviando' and m.vence_em < now() and ${daLoja}`);
    await this.db.execute(sql`
      update chat_plataforma_msg m
         set estado = 'cancelada', vence_em = null,
             erro = case when m.erro = ${ERRO_CHAT_INDISPONIVEL} then ${ERRO_CHAT_FORA_30_MIN} else ${ERRO_PASSOU_DA_HORA} end
       where m.tenant_id = ${p.tenantId}::uuid and m.canal = ${canal} and m.direcao = 'saida'
         and m.estado = 'pendente' and m.criado_em < now() - interval '30 minutes' and ${daLoja}`);
    // O aviso do caminho de um pedido já encerrado não vai à ponte (ver o topo do arquivo).
    await this.db.execute(sql`
      update chat_plataforma_msg m
         set estado = 'cancelada', erro = ${ERRO_AVISO_SEM_SENTIDO}
       where m.tenant_id = ${p.tenantId}::uuid and m.canal = ${canal} and m.direcao = 'saida'
         and m.estado = 'pendente' and ${daLoja} and ${avisoSemSentido('m')}`);
    // A resposta do ROBÔ na fila que ficou velha: uma pessoa da loja falou na conversa depois de ela ser criada — pela
    // plataforma ou pelo Regem (10/11/2026, pedido 1948 — as 4 respostas saíram depois do "ok avisei ao entregador" da loja
    // pelo Gestor). Não sai.
    await this.db.execute(sql`
      update chat_plataforma_msg m
         set estado = 'cancelada', erro = ${ERRO_A_LOJA_FALOU}
       where m.tenant_id = ${p.tenantId}::uuid and m.canal = ${canal} and m.direcao = 'saida'
         and m.estado = 'pendente' and m.autor = 'robo' and ${daLoja}
         and ${lojaFalouSql({ tenantId: p.tenantId, canal: sql`m.canal`, chave: chaveSql('m'), desde: sql`m.criado_em`, equipeDoRegem: true })}`);
    // A fala da EQUIPE que esperava o chat da 99 voltar (ERR-556): se a loja já falou com o cliente pelo app, ela não sai
    // depois, fora de hora. Só o que a loja escreveu na plataforma conta (as outras falas da equipe na fila saem em ordem).
    await this.db.execute(sql`
      update chat_plataforma_msg m
         set estado = 'cancelada', erro = ${ERRO_A_LOJA_JA_FALOU}, vence_em = null
       where m.tenant_id = ${p.tenantId}::uuid and m.canal = ${canal} and m.direcao = 'saida'
         and m.estado = 'pendente' and m.autor = 'equipe' and m.erro = ${ERRO_CHAT_INDISPONIVEL} and ${daLoja}
         and ${lojaFalouSql({ tenantId: p.tenantId, canal: sql`m.canal`, chave: chaveSql('m'), desde: sql`m.criado_em` })}`);
    const itens = linhas(await this.db.execute(sql`
      with alvo as (
        select m.id from chat_plataforma_msg m
         where m.tenant_id = ${p.tenantId}::uuid and m.canal = ${canal} and m.direcao = 'saida'
           and m.estado = 'pendente' and ${daLoja}
           -- esperando o chat voltar (ERR-556): na "pendente", vence_em é a hora de tentar de novo
           and (m.vence_em is null or m.vence_em <= now())
           -- a conversa sai em ordem: nada passa na frente da mensagem mais antiga que espera na MESMA conversa
           and not exists (
             select 1 from chat_plataforma_msg antes
              where antes.tenant_id = m.tenant_id and antes.canal = m.canal and antes.direcao = 'saida'
                and antes.estado = 'pendente' and antes.vence_em > now() and antes.criado_em < m.criado_em
                and ${chaveSql('antes')} = ${chaveSql('m')})
         order by m.criado_em
         limit ${LOTE_SAIDA}
         for update skip locked
      )
      update chat_plataforma_msg m
         set estado = 'enviando', ponte_id = ${p.id}::uuid, tentativas = m.tentativas + 1,
             vence_em = now() + make_interval(secs => ${PRAZO_ENVIO_S})
        from alvo
       where m.id = alvo.id
      returning m.id, m.canal, m.pedido_externo as "pedidoExterno", m.pedido_numero as "pedidoNumero",
                m.cliente_nome as "cliente", m.texto, m.motivo, m.criado_em as "criadoEm"`));
    itens.sort((a, b) => new Date(a.criadoEm).getTime() - new Date(b.criadoEm).getTime());
    return { papel: 'responde', itens };
  }

  /**
   * O resultado de um envio. Enviada: guarda o id que a plataforma deu (se a ponte já tinha trazido o PRÓPRIO envio
   * como "mensagem da loja" — o eco —, o eco sai e fica o envio). Enviada vale mesmo depois do prazo — e também depois
   * de a nuvem ter dado a mensagem como falha ou cancelada (a ponte confirmou pelo eco: ela SAIU; o registro fica com a
   * verdade e nada a manda de novo). A mesma confirmação de novo não é erro (a ponte repete o que não teve resposta).
   * Não enviada: só a ponte que pegou; volta para a fila, ou falha (3ª vez ou falha definitiva, como o chat do pedido
   * já fechado).
   */
  async resultado(p: PonteCtx, id: string, dto: any): Promise<{ ok: true; estado: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(String(id ?? ''))) throw new BadRequestException('Mensagem inválida.');
    const enviada = dto?.ok === true;
    const ext = texto(dto?.id, 120);
    const erro = texto(dto?.erro, 300);
    const definitivo = dto?.definitivo === true;
    // O chat da 99 que não abriu, com o pedido ainda aberto no NOSSO cadastro (ERR-556): não é fim de conversa — volta para
    // a fila, sem gastar tentativa, e tenta de novo depois da espera (até os 30 min de sempre).
    const chatFora = sql`(${pareceChatDa99Fora(erro)}::boolean and m.canal = '99food'
      and not exists (select 1 from pedido_externo pe
                       where pe.id = m.pedido_id and pe.tenant_id = m.tenant_id
                         and pe.status in (${sql.join(PEDIDO_ENCERRADO.map((s) => sql`${s}`), sql`, `)})))`;
    const r = await this.db.transaction(async (tx) => {
      if (enviada && ext)
        await tx.execute(sql`
          delete from chat_plataforma_msg eco
           using chat_plataforma_msg envio
           where envio.id = ${id}::uuid and envio.tenant_id = ${p.tenantId}::uuid
             and eco.tenant_id = envio.tenant_id and eco.canal = envio.canal and eco.externo_msg_id = ${ext}
             and eco.direcao = 'entrada' and eco.autor = 'loja'`);
      return linhas(
        await tx.execute(
          enviada
            ? sql`
              update chat_plataforma_msg
                 set estado = 'enviada', enviado_em = now(), externo_msg_id = coalesce(${ext}, externo_msg_id),
                     erro = null, vence_em = null, ponte_id = ${p.id}::uuid
               where id = ${id}::uuid and tenant_id = ${p.tenantId}::uuid and direcao = 'saida'
                 and estado in ('enviando', 'pendente', 'falhou', 'cancelada')
              returning estado`
            : sql`
              update chat_plataforma_msg m
                 set estado = case when ${avisoSemSentido('m')} then 'cancelada'
                                   when ${chatFora} then 'pendente'
                                   when ${definitivo} or m.tentativas >= ${TENTATIVAS} then 'falhou' else 'pendente' end,
                     erro = case when ${avisoSemSentido('m')} then ${ERRO_AVISO_SEM_SENTIDO}
                                 when ${chatFora} then ${ERRO_CHAT_INDISPONIVEL}
                                 else coalesce(${erro}, 'a ponte não conseguiu enviar') end,
                     tentativas = case when ${chatFora} then greatest(m.tentativas - 1, 0) else m.tentativas end,
                     vence_em = case when ${chatFora} then now() + make_interval(secs => ${ESPERA_CHAT_INDISPONIVEL_S}) end,
                     ponte_id = null
               where m.id = ${id}::uuid and m.tenant_id = ${p.tenantId}::uuid and m.direcao = 'saida'
                 and m.estado = 'enviando' and m.ponte_id = ${p.id}::uuid
              returning m.estado`,
        ),
      );
    });
    if (r.length) return { ok: true, estado: r[0].estado };
    // A confirmação repetida de um envio que já está como enviado: responde igual (idempotente), sem mexer em nada.
    if (enviada) {
      const [ja] = linhas(
        await this.db.execute(sql`
          select estado from chat_plataforma_msg
           where id = ${id}::uuid and tenant_id = ${p.tenantId}::uuid and direcao = 'saida' and estado = 'enviada'`),
      );
      if (ja) return { ok: true, estado: 'enviada' };
    }
    throw new ConflictException('Esta mensagem não está mais com esta ponte (já saiu, venceu o prazo ou foi cancelada).');
  }
}
