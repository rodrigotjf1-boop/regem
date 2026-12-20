// O PEDIDO OFERECIDO AO MEI PRESTADOR (frente 5 da contratação, fase 11; CI-10; migs 594 e 596). Protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Entregadores", passos 1 a 3: ele fica disponível de onde estiver, a loja
// oferece o pedido no "Quem leva?", e ele aceita ou recusa no app. O aceite fica gravado e o pedido sai pelo MESMO `despachar` do
// Painel, com as travas dele. Recusar não tem efeito nenhum: nada aqui conta recusa, nem a guarda fora da própria oferta.
//
//  • AS OFERTAS SÓ EXISTEM NA NUVEM (o app fala com ela). O servidor da loja manda o pedido e pede à nuvem (`…/loja`), com a loja do
//    TOKEN; sem resposta, a escrita devolve 503 com o motivo e a leitura diz `semConexao` — nunca "sem oferta" calado (V37).
//  • O ACEITE TEM TRÊS PASSOS (V141, V147): pega a vez numa gravação condicional, no prazo do relógio do BANCO, com a marca
//    `MOTIVO_SAINDO`; despacha; grava o fim. O processo que cair no meio deixa a marca: a repetição do aceite continua dali, e a
//    rotina fecha o que ficou para trás. Nada de rede dentro de transação (V167).
//  • A situação de toda leitura sai da `situacaoDaOferta` (V74): a vencida nunca aparece aberta, mesmo antes de a rotina passar.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { hojeISO } from '../../common/data';
import { condUnidadeOuRede, sqlUnidadeOuRede } from '../../common/filtro-unidade';
import { ehServidorLocal } from '../../common/modo';
import { ehFuncaoDeEntregador, type SituacaoDaPasta } from '../../common/motofrete';
import { ehPrestador, MINUTOS_DA_OFERTA, VINCULO_PRESTADOR } from '../../common/prestador';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pedidoExterno } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lojaParaOTrabalhador } from '../convocacao/link-do-trabalhador';
import { chamarANuvem, type Transporte } from '../edge/chamada-a-nuvem';
import { documentosTravam, situacaoDosEntregadores } from '../entregador/situacao-dos-entregadores';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { EdgeFlashSyncService } from '../sync/edge-flash-sync.service';
import { CABECALHO_EMPRESA_DA_LOJA } from '../whatsapp/whatsapp-da-loja.controller';
import { DeliveryService, type SituacaoNoDespacho } from './delivery.service';
import {
  aceiteEmAndamento,
  JA_SAIU,
  type LinhaDaOferta,
  MINUTOS_SAINDO,
  MOTIVO_LOJA_DESISTIU,
  MOTIVO_NAO_CONFIRMOU,
  MOTIVO_PEDIDO_CANCELADO,
  MOTIVO_SAINDO,
  MOTIVO_SAIU_COM_OUTRO,
  motivoDoDespacho,
  type Oferta,
  type OfertaNoApp,
  ofertaParaALoja,
  ofertaParaOApp,
  type PedidoDeOferta,
  type Recusa,
  recusaDoPedido,
  situacaoDaOferta,
} from './oferta-ao-prestador';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const iso = (v: any): string => new Date(v).toISOString();

/** Quanto tempo a oferta respondida continua na tela do app ("Você aceitou o #318"). */
const MINUTOS_RECENTE = 10;
/** Quanto a nuvem tem para responder ao servidor da loja (o prazo é TOTAL — V106). */
const PRAZO_DA_LEITURA_MS = 5_000;
const PRAZO_DA_ESCRITA_MS = 15_000;
/** O "Quem leva?" não espera a nuvem mais que isto: sem internet, o despacho da loja continua. */
const PRAZO_DA_SITUACAO_MS = 2_500;
const CACHE_DA_SITUACAO_MS = 10_000;
const CACHE_SEM_CONEXAO_MS = 15_000;
const CACHE_DO_NOME_MS = 5 * 60_000;

const COLUNAS = sql`
  o.id::text as id, o.pedido_id::text as pedido_id, o.colaborador_id::text as colaborador_id, c.nome, o.situacao, o.motivo,
  o.substituto_id::text as substituto_id, s.nome as substituto, o.oferecida_em, o.vence_em, o.respondida_em,
  (o.vence_em <= clock_timestamp()) as venceu,
  coalesce(o.respondida_em < clock_timestamp() - make_interval(mins => ${sql.raw(String(MINUTOS_SAINDO))}), false) as saindo_ha_muito,
  extract(epoch from (o.vence_em - clock_timestamp()))::float8 as faltam,
  (coalesce(o.respondida_em, least(o.vence_em, clock_timestamp()))
     > clock_timestamp() - make_interval(mins => ${sql.raw(String(MINUTOS_RECENTE))})) as recente,
  p.status as pedido_status, p.entregador_id::text as pedido_entregador_id, p.unidade_id::text as pedido_unidade_id,
  p.numero, p.endereco_bairro as bairro`;
const DE_ONDE = sql`
  from entregador_oferta o
  join pedido_externo p on p.id = o.pedido_id and p.tenant_id = o.tenant_id
  join colaborador c on c.id = o.colaborador_id and c.tenant_id = o.tenant_id
  left join entregador_substituto s on s.id = o.substituto_id and s.tenant_id = o.tenant_id`;

function daLinha(x: any): LinhaDaOferta {
  return {
    id: String(x.id),
    pedidoId: String(x.pedido_id),
    colaboradorId: String(x.colaborador_id),
    nome: String(x.nome ?? ''),
    situacao: x.situacao,
    motivo: x.motivo ?? null,
    substitutoId: x.substituto_id ?? null,
    substituto: x.substituto ?? null,
    oferecidaEm: iso(x.oferecida_em),
    venceEm: iso(x.vence_em),
    respondidaEm: x.respondida_em ? iso(x.respondida_em) : null,
    venceu: x.venceu === true,
    saindoHaMuito: x.saindo_ha_muito === true,
    faltamSegundos: Number(x.faltam) || 0,
    recente: x.recente === true,
    pedidoStatus: String(x.pedido_status ?? ''),
    pedidoEntregadorId: x.pedido_entregador_id ?? null,
    pedidoUnidadeId: x.pedido_unidade_id ?? null,
    numero: x.numero == null ? null : Number(x.numero),
    bairro: String(x.bairro ?? '').trim() || null,
  };
}

const recusar = (r: Recusa): HttpException => {
  const corpo = { code: r.code, message: r.message };
  if (r.status === 404) return new NotFoundException(corpo);
  return r.status === 400 ? new BadRequestException(corpo) : new ConflictException(corpo);
};

/** Quem oferece ou cancela, para a auditoria. */
export interface QuemOferece {
  id: string | null;
  nome: string | null;
  perfil: string | null;
  origem: 'web' | 'servidor_loja';
}

/** O MEI do token no app. */
interface PrestadorDoApp {
  id: string;
  nome: string;
  telefone: string | null;
  unidadeId: string | null;
}

/** O que o app do MEI mostra. `prestador: false` = os outros vínculos, com a fila de sempre. */
export interface TelaDoPrestador {
  prestador: boolean;
  disponivel: boolean;
  /** A loja dele ("Burger da Praça · Centro"). */
  loja: string | null;
  substituto: { id: string; nome: string } | null;
  /** As abertas primeiro, depois as respondidas nos últimos minutos. */
  ofertas: OfertaNoApp[];
}

@Injectable()
export class OfertaAoPrestadorService implements OnModuleInit {
  private readonly logger = new Logger('OfertaAoPrestador');
  /** Quem leva o pedido à nuvem (o spec troca pelo falso). */
  protected transporteDaNuvem?: Transporte;
  /** Só no servidor da loja: a última resposta da nuvem por empresa (a disponibilidade e a pasta do "Quem leva?"). */
  private readonly situacoes = new Map<string, { ate: number; dados: Promise<Map<string, SituacaoNoDespacho> | null> }>();
  private readonly nomes = new Map<string, { ate: number; nome: string }>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly delivery: DeliveryService,
    private readonly flash: EdgeFlashSyncService,
    @Optional() private readonly travas?: PedidoTravaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  /** O "Quem leva?" (Painel e KDS) mostra a disponibilidade e a pasta: o `DeliveryService` não pode depender deste (circular). */
  onModuleInit(): void {
    this.delivery.definirSituacaoDosPrestadores?.((tenantId, pessoas) => this.situacaoParaODespacho(tenantId, pessoas));
  }

  // ── Na tela da loja (os dois lados) ───────────────────────────────────────────────────────────────────────────────────────

  async oferecer(user: AuthUser, atual: string | null, d: PedidoDeOferta): Promise<{ oferta: Oferta; jaFeito?: boolean }> {
    this.exigirLoja(atual);
    if (!ehServidorLocal()) {
      const quem: QuemOferece = { id: user.colaboradorId ?? null, nome: user.nome ?? null, perfil: user.categoria ?? null, origem: 'web' };
      return this.oferecerNaNuvem(user.tenantId, atual, d, quem);
    }
    // O pedido vive no servidor da loja: a etapa, quem ficou com ele e a trava do cliente se conferem AQUI antes de pedir à nuvem.
    const ped = await this.pedidoDaLoja(this.db, user.tenantId, atual, d.pedidoId);
    if (!ped) throw new NotFoundException({ code: 'PEDIDO_NAO_ENCONTRADO', message: 'Pedido não encontrado.' });
    const recusa = recusaDoPedido(ped);
    if (recusa) throw recusar(recusa);
    await this.travas?.exigirSemTrava(user.tenantId, d.pedidoId);
    await this.prestadorEscolhido(user.tenantId, d.colaboradorId);
    // A nuvem precisa ter este pedido, na etapa de agora (nunca rejeita; o que falhar, a nuvem diz que ainda não chegou).
    await this.flash.enviarAgora('pedido_externo', [d.pedidoId], 'pedido oferecido → nuvem');
    return this.escreverNaNuvem(user.tenantId, '/delivery/ofertas/loja', { ...d, atorId: user.colaboradorId ?? null });
  }

  async listar(tenantId: string, atual: string | null, pedidos: string[]): Promise<{ ofertas: Oferta[]; semConexao?: boolean }> {
    if (atual === NIL_UUID || !pedidos.length) return { ofertas: [] };
    if (!ehServidorLocal()) return { ofertas: await this.listarNaNuvem(tenantId, atual, pedidos) };
    const r = await this.naNuvem('GET', `/delivery/ofertas/loja?pedidos=${pedidos.join(',')}`, tenantId, undefined, PRAZO_DA_LEITURA_MS);
    if ('j' in r && Array.isArray(r.j?.ofertas)) return { ofertas: r.j.ofertas as Oferta[] };
    this.logger.warn(`ofertas: a nuvem não respondeu — ${'motivo' in r ? r.motivo : 'resposta sem a lista'}`);
    return { ofertas: [], semConexao: true };
  }

  async cancelar(user: AuthUser, atual: string | null, id: string): Promise<{ oferta: Oferta; jaFeito?: boolean }> {
    this.exigirLoja(atual);
    if (!ehServidorLocal()) {
      const quem: QuemOferece = { id: user.colaboradorId ?? null, nome: user.nome ?? null, perfil: user.categoria ?? null, origem: 'web' };
      return this.cancelarNaNuvem(user.tenantId, atual, id, quem);
    }
    return this.escreverNaNuvem(user.tenantId, `/delivery/ofertas/${id}/cancelar/loja`, { atorId: user.colaboradorId ?? null });
  }

  /**
   * O que o "Quem leva?" mostra de cada pessoa: a disponibilidade (só do MEI) e a pasta do motofrete. Na nuvem, do banco. No
   * servidor da loja, da nuvem — e SÓ quando há um MEI na lista: a loja sem MEI não espera a internet para despachar. Sem
   * resposta, `null` (a tela diz "sem conexão"), nunca "indisponível" (V153). Nunca rejeita: o despacho não depende disto.
   */
  async situacaoParaODespacho(
    tenantId: string,
    pessoas: { id: string; vinculo: string | null }[],
  ): Promise<Map<string, SituacaoNoDespacho> | null> {
    if (!pessoas.length) return new Map();
    if (!ehServidorLocal()) return this.situacaoNaNuvem(tenantId, pessoas.map((p) => p.id));
    if (!pessoas.some((p) => ehPrestador(p.vinculo))) return null;
    const agora = Date.now();
    const guardada = this.situacoes.get(tenantId);
    if (guardada && guardada.ate > agora) return guardada.dados;
    const dados: Promise<Map<string, SituacaoNoDespacho> | null> = this.naNuvem(
      'GET',
      '/delivery/entregadores-para-despacho/loja',
      tenantId,
      undefined,
      PRAZO_DA_SITUACAO_MS,
    ).then((r) => {
      if ('j' in r && Array.isArray(r.j?.pessoas))
        return new Map<string, SituacaoNoDespacho>(
          (r.j.pessoas as any[]).map((p) => [String(p.id), { disponivel: p.disponivel ?? null, pasta: p.pasta ?? null }]),
        );
      this.logger.warn(`"Quem leva?": a nuvem não respondeu — ${'motivo' in r ? r.motivo : 'resposta sem a lista'}`);
      this.situacoes.set(tenantId, { ate: Date.now() + CACHE_SEM_CONEXAO_MS, dados });
      return null;
    });
    this.situacoes.set(tenantId, { ate: agora + CACHE_DA_SITUACAO_MS, dados });
    return dados;
  }

  // ── Na nuvem ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  async situacaoNaNuvem(tenantId: string, ids: string[]): Promise<Map<string, SituacaoNoDespacho>> {
    const mapa = await situacaoDosEntregadores(this.db, tenantId, ids, hojeISO());
    return new Map(
      [...mapa].map(([id, s]) => [id, { disponivel: ehPrestador(s.vinculo) ? s.disponivel : null, pasta: s.pasta.situacao as SituacaoDaPasta }]),
    );
  }

  /** A resposta ao servidor da loja: a situação dos entregadores da empresa do TOKEN. */
  async situacaoParaALoja(tenantId: string): Promise<{ pessoas: ({ id: string } & SituacaoNoDespacho)[] }> {
    const pessoas = await this.delivery.entregadoresParaDespacho(tenantId);
    const mapa = await this.situacaoNaNuvem(tenantId, pessoas.map((p) => p.id));
    return { pessoas: [...mapa].map(([id, s]) => ({ id, ...s })) };
  }

  /** `veioDaLoja` = o servidor da loja pediu: o pedido que a nuvem ainda não tem é "não chegou", não "não existe". */
  async oferecerNaNuvem(
    tenantId: string,
    atual: string | null,
    d: PedidoDeOferta,
    quem: QuemOferece,
    veioDaLoja = false,
  ): Promise<{ oferta: Oferta; jaFeito?: boolean }> {
    const naoAchei = () =>
      new NotFoundException(
        veioDaLoja
          ? { code: 'PEDIDO_NAO_CHEGOU', message: 'O pedido ainda não chegou à nuvem. Tente de novo em alguns segundos.' }
          : { code: 'PEDIDO_NAO_ENCONTRADO', message: 'Pedido não encontrado.' },
      );
    if (!(await this.pedidoDaLoja(this.db, tenantId, atual, d.pedidoId))) throw naoAchei();
    const eu = await this.prestadorEscolhido(tenantId, d.colaboradorId);
    const situacao = (await situacaoDosEntregadores(this.db, tenantId, [d.colaboradorId], hojeISO())).get(d.colaboradorId);
    const travaDocumento = situacao?.pasta.impede === true && (await documentosTravam(this.db, tenantId));

    const r = await this.db.transaction(async (tx: any) => {
      // O pedido preso serializa dois "Oferecer" e o despacho de outra tela: a etapa conferida aqui é a que vale na gravação.
      const ped = await this.pedidoDaLoja(tx, tenantId, atual, d.pedidoId, true);
      if (!ped) throw naoAchei();
      // As deste pedido que já acabaram (o prazo passou, ninguém gravou ainda) são fechadas antes da nova.
      const vivas = await this.ler(
        tx,
        sql`o.tenant_id = ${tenantId}::uuid and o.pedido_id = ${d.pedidoId}::uuid
            and (o.situacao = 'aberta' or (o.situacao = 'aceita' and o.motivo = ${MOTIVO_SAINDO}))`,
      );
      await this.gravarOsFins(tx, vivas);
      const aberta = vivas.find((o) => situacaoDaOferta(o).situacao === 'aberta');
      // A mesma oferta outra vez (o toque repetido, a resposta que não chegou à loja): devolve a que está valendo (V149).
      if (aberta?.colaboradorId === d.colaboradorId) return { id: aberta.id, jaFeito: true };
      if (aberta)
        throw new ConflictException({
          code: 'OFERTA_ABERTA',
          message: `Este pedido já foi oferecido a ${aberta.nome}. Espere a resposta ou desista dessa oferta antes de oferecer a outra pessoa.`,
        });
      const recusa = recusaDoPedido(ped);
      if (recusa) throw recusar(recusa);
      await this.travas?.exigirSemTrava(tenantId, d.pedidoId, tx);
      if (!situacao?.disponivel)
        throw new ConflictException({
          code: 'PRESTADOR_INDISPONIVEL',
          message: `${eu.nome} não está disponível para pedidos agora: ele liga e desliga isso no app.`,
        });
      if (travaDocumento)
        throw new ConflictException({
          code: 'DOCUMENTO_IMPEDE',
          message: `${eu.nome} tem documento do motofrete vencido ou faltando, e a loja escolheu travar a oferta nesse caso.`,
        });
      const [nova] = linhas(
        await tx.execute(sql`
          insert into entregador_oferta (tenant_id, unidade_id, pedido_id, colaborador_id, oferecida_por, oferecida_por_nome, vence_em)
          values (${tenantId}::uuid, ${ped.unidadeId ?? null}::uuid, ${d.pedidoId}::uuid, ${d.colaboradorId}::uuid,
                  ${quem.id}::uuid, ${quem.nome}, clock_timestamp() + make_interval(mins => ${MINUTOS_DA_OFERTA}::int))
          returning id::text as id`),
      );
      return { id: String(nova.id), jaFeito: false };
    });
    const oferta = await this.uma(tenantId, sql`o.id = ${r.id}::uuid`);
    if (!r.jaFeito) await this.auditar(tenantId, quem, 'pedido_oferecido', oferta);
    return { oferta: ofertaParaALoja(oferta), ...(r.jaFeito ? { jaFeito: true } : {}) };
  }

  async listarNaNuvem(tenantId: string, atual: string | null, pedidos: string[]): Promise<Oferta[]> {
    if (!pedidos.length) return [];
    const ids = sql.join(pedidos.map((p) => sql`${p}::uuid`), sql`, `);
    const r = await this.db.execute(sql`
      select distinct on (o.pedido_id) ${COLUNAS} ${DE_ONDE}
       where o.tenant_id = ${tenantId}::uuid and o.pedido_id in (${ids}) ${sqlUnidadeOuRede('p.unidade_id', atual)}
       order by o.pedido_id, o.oferecida_em desc, o.id desc`);
    return linhas(r).map((x) => ofertaParaALoja(daLinha(x)));
  }

  /** "Desistir da oferta". A que já acabou sem ele aceitar devolve como está (a loja queria a oferta fechada, e ela está). */
  async cancelarNaNuvem(
    tenantId: string,
    atual: string | null,
    id: string,
    quem: QuemOferece,
  ): Promise<{ oferta: Oferta; jaFeito?: boolean }> {
    const qual = sql`o.id = ${id}::uuid ${sqlUnidadeOuRede('p.unidade_id', atual)}`;
    const antes = await this.uma(tenantId, qual);
    const [feito] = linhas(
      await this.db.execute(sql`
        update entregador_oferta
           set situacao = 'cancelada', motivo = ${MOTIVO_LOJA_DESISTIU}, respondida_em = clock_timestamp()
         where id = ${antes.id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'aberta' and vence_em > clock_timestamp()
        returning id`),
    );
    const agora = await this.uma(tenantId, qual);
    if (feito) {
      await this.auditar(tenantId, quem, 'oferta_cancelada', agora);
      return { oferta: ofertaParaALoja(agora) };
    }
    const s = situacaoDaOferta(agora).situacao;
    if (s === 'aceita' || aceiteEmAndamento(agora))
      throw new ConflictException({
        code: 'OFERTA_JA_ACEITA',
        message: `${agora.nome} já aceitou: o pedido é dele. Para trocar quem leva, use a troca de entregador do pedido.`,
      });
    return { oferta: ofertaParaALoja(agora), jaFeito: true };
  }

  // ── No app do entregador (a nuvem; a pessoa é a do token) ─────────────────────────────────────────────────────────────────

  /** O MEI do token, ou `null` nos outros vínculos (a fila de sempre). Lido do cadastro: o token não traz o vínculo. */
  async prestadorDoApp(user: AuthUser): Promise<PrestadorDoApp | null> {
    if (!ehFuncaoDeEntregador(user.funcaoNome)) return null;
    const [c] = linhas(
      await this.db.execute(sql`
        select nome, telefone, unidade_id::text as unidade_id, vinculo::text as vinculo
          from colaborador where id = ${user.colaboradorId}::uuid and tenant_id = ${user.tenantId}::uuid`),
    );
    if (!c || !ehPrestador(c.vinculo)) return null;
    return { id: user.colaboradorId, nome: String(c.nome ?? ''), telefone: c.telefone ?? null, unidadeId: c.unidade_id ?? null };
  }

  async doApp(user: AuthUser): Promise<TelaDoPrestador> {
    const eu = await this.prestadorDoApp(user);
    if (!eu) return { prestador: false, disponivel: false, loja: null, substituto: null, ofertas: [] };
    const [situacoes, minhas] = await Promise.all([
      situacaoDosEntregadores(this.db, user.tenantId, [eu.id], hojeISO()),
      this.ler(
        this.db,
        sql`o.tenant_id = ${user.tenantId}::uuid and o.colaborador_id = ${eu.id}::uuid
            and o.oferecida_em > now() - interval '1 hour'`,
      ),
    ]);
    const abertas = minhas.filter((o) => situacaoDaOferta(o).situacao === 'aberta');
    const fechadas = minhas.filter((o) => !abertas.includes(o) && o.recente).slice(0, 3);
    if (abertas.length)
      await this.db.execute(sql`
        update entregador_oferta set vista_em = clock_timestamp()
         where tenant_id = ${user.tenantId}::uuid and vista_em is null
           and id in (${sql.join(abertas.map((o) => sql`${o.id}::uuid`), sql`, `)})`);
    const s = situacoes.get(eu.id);
    const ofertas: OfertaNoApp[] = [];
    for (const o of [...abertas.reverse(), ...fechadas]) ofertas.push(ofertaParaOApp(o, await this.nomeDaLojaPara(user.tenantId, o.pedidoUnidadeId)));
    return {
      prestador: true,
      disponivel: s?.disponivel === true,
      loja: await this.nomeDaLojaPara(user.tenantId, eu.unidadeId),
      substituto: s?.substituto ? { id: s.substituto.id, nome: s.substituto.nome } : null,
      ofertas,
    };
  }

  /** Está disponível agora? (O `estadoFila` do app.) */
  async disponivel(tenantId: string, colaboradorId: string): Promise<boolean> {
    return (await situacaoDosEntregadores(this.db, tenantId, [colaboradorId], hojeISO())).get(colaboradorId)?.disponivel === true;
  }

  /**
   * O pedaço do `where` que tira da fila dos outros entregadores o pedido que o MEI está decidindo: o 1º da fila não é chamado nem
   * leva, no "Procurar pedido", o que a loja ofereceu a outro. Nunca rejeita: sem esta leitura, a fila anda como antes.
   */
  async foraDasOfertas(tenantId: string): Promise<SQL> {
    try {
      const abertas = linhas(
        await this.db.execute(sql`
          select pedido_id::text as id from entregador_oferta
           where situacao = 'aberta' and tenant_id = ${tenantId}::uuid and vence_em > clock_timestamp()`),
      );
      if (!abertas.length) return sql``;
      return sql`and pedido_externo.id not in (${sql.join(abertas.map((o) => sql`${o.id}::uuid`), sql`, `)})`;
    } catch (e: any) {
      this.logger.warn(`fila: as ofertas abertas não foram lidas — ${e?.message ?? e}`);
      return sql``;
    }
  }

  /** "Disponível para pedidos": liga e desliga, de onde estiver — sem posição e sem cerca. */
  async ficarDisponivel(user: AuthUser, disponivel: boolean): Promise<{ disponivel: boolean }> {
    const eu = await this.exigirPrestador(user);
    const [gravou] = linhas(
      await this.db.execute(sql`
        insert into entregador_cadastro (colaborador_id, tenant_id, disponivel_em)
        select c.id, c.tenant_id, case when ${disponivel}::boolean then now() end
          from colaborador c
         where c.id = ${eu.id}::uuid and c.tenant_id = ${user.tenantId}::uuid and c.vinculo::text = ${VINCULO_PRESTADOR}
        on conflict (colaborador_id) do update set disponivel_em = excluded.disponivel_em
        returning (disponivel_em is not null) as disponivel`),
    );
    if (!gravou) throw this.soDoPrestador();
    // Quem virou MEI com a fila antiga aberta sai dela e solta o que tinha reservado: esses pedidos passam a ser oferecidos.
    await this.db.execute(sql`
      delete from entregador_fila where colaborador_id = ${eu.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
    await this.db.execute(sql`
      update pedido_externo set entregador_id = null, entregador_nome = null, reservado_em = null
       where tenant_id = ${user.tenantId}::uuid and entregador_id = ${eu.id}::uuid
         and status = 'pronto' and reservado_em is not null and saida_id is null`);
    return { disponivel: gravou.disponivel === true };
  }

  async indicarSubstituto(user: AuthUser, nome: string): Promise<{ substituto: { id: string; nome: string }; jaFeito?: boolean }> {
    const eu = await this.exigirPrestador(user);
    const [novo] = linhas(
      await this.db.execute(sql`
        insert into entregador_substituto (tenant_id, colaborador_id, nome, indicado_por)
        values (${user.tenantId}::uuid, ${eu.id}::uuid, ${nome}, 'app')
        on conflict (colaborador_id) where retirado_em is null do nothing
        returning id::text as id, nome`),
    );
    if (novo) return { substituto: { id: String(novo.id), nome: String(novo.nome) } };
    const vale = (await situacaoDosEntregadores(this.db, user.tenantId, [eu.id], hojeISO())).get(eu.id)?.substituto;
    if (vale && vale.nome.toLocaleLowerCase('pt-BR') === nome.toLocaleLowerCase('pt-BR'))
      return { substituto: { id: vale.id, nome: vale.nome }, jaFeito: true };
    throw new ConflictException({
      code: 'JA_TEM_SUBSTITUTO',
      message: `Você já indicou ${vale?.nome ?? 'outra pessoa'}. Tire essa indicação antes de indicar outra.`,
    });
  }

  async tirarSubstituto(user: AuthUser): Promise<{ ok: true; jaFeito?: boolean }> {
    const eu = await this.exigirPrestador(user);
    const r = linhas(
      await this.db.execute(sql`
        update entregador_substituto set retirado_em = clock_timestamp()
         where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${eu.id}::uuid and retirado_em is null
        returning id`),
    );
    return r.length ? { ok: true } : { ok: true, jaFeito: true };
  }

  /**
   * "Aceitar" e "Recusar". A repetição da mesma resposta devolve o que já foi gravado (V141); a resposta diferente, a que chegou
   * depois do prazo e a da oferta que a loja tirou voltam 409 com o motivo. O aceite que o despacho recusou volta 200 com a oferta
   * `cancelada` e o motivo: a resposta dele foi recebida, o pedido é que não pôde sair.
   */
  async responder(user: AuthUser, id: string, d: { aceita: boolean; substitutoId: string | null }): Promise<{ oferta: OfertaNoApp }> {
    const eu = await this.exigirPrestador(user);
    const qual = sql`o.id = ${id}::uuid and o.colaborador_id = ${eu.id}::uuid`;
    const devolver = async (o: LinhaDaOferta) => ({ oferta: ofertaParaOApp(o, await this.nomeDaLojaPara(user.tenantId, o.pedidoUnidadeId)) });

    // Duas voltas no máximo: a gravação que perdeu a vez relê e responde pelo que ficou gravado.
    for (let volta = 0; volta < 2; volta++) {
      const o = await this.uma(user.tenantId, qual);
      const agora = situacaoDaOferta(o);
      const mesmoSubstituto = (o.substitutoId ?? null) === (d.substitutoId ?? null);
      // O aceite que ficou no meio (a conexão caiu, o processo reiniciou): continua de onde parou.
      if (aceiteEmAndamento(o) && d.aceita && mesmoSubstituto) return devolver(await this.sair(user, eu, o));
      if (agora.situacao !== 'aberta' || aceiteEmAndamento(o)) {
        const repetida = d.aceita ? agora.situacao === 'aceita' && mesmoSubstituto : agora.situacao === 'recusada';
        if (repetida) return devolver(o);
        throw this.jaRespondida(o, agora.situacao, agora.motivo);
      }
      if (!d.aceita) {
        if (await this.gravarResposta(user.tenantId, eu.id, o.id, 'recusada', null)) return devolver(await this.uma(user.tenantId, qual));
        continue;
      }
      await this.conferirQuemVai(user.tenantId, eu.id, d.substitutoId);
      if (await this.gravarResposta(user.tenantId, eu.id, o.id, 'aceita', d.substitutoId))
        return devolver(await this.sair(user, eu, await this.uma(user.tenantId, qual)));
    }
    const fim = await this.uma(user.tenantId, qual);
    const s = situacaoDaOferta(fim);
    if (s.situacao === (d.aceita ? 'aceita' : 'recusada')) return devolver(fim);
    throw this.jaRespondida(fim, s.situacao, s.motivo);
  }

  // ── A rotina ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Grava o fim das ofertas que já acabaram: a vencida, a do pedido que saiu ou foi cancelado e a do aceite que ficou no meio. A
   * condição vai no `where` (V84); quem decide o fim é a `situacaoDaOferta`. `soDaEmpresa` só no teste (V32).
   */
  async fecharAsQueAcabaram(soDaEmpresa?: string, limite = 500): Promise<number> {
    const acabaram = await this.ler(
      this.db,
      sql`${soDaEmpresa ? sql`o.tenant_id = ${soDaEmpresa}::uuid and` : sql``}
          ((o.situacao = 'aberta'
              and (o.vence_em <= clock_timestamp() or p.status not in ('confirmado', 'pronto') or p.entregador_id is not null))
           or (o.situacao = 'aceita' and o.motivo = ${MOTIVO_SAINDO}
              and (o.respondida_em < clock_timestamp() - make_interval(mins => ${MINUTOS_SAINDO}::int)
                   or p.status not in ('confirmado', 'pronto'))))`,
      limite,
    );
    return this.gravarOsFins(this.db, acabaram);
  }

  // ── Por dentro ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async ler(exec: any, onde: SQL, limite = 200): Promise<LinhaDaOferta[]> {
    const r = await exec.execute(sql`
      select ${COLUNAS} ${DE_ONDE} where ${onde} order by o.oferecida_em desc, o.id desc limit ${limite}`);
    return linhas(r).map(daLinha);
  }

  private async uma(tenantId: string, onde: SQL): Promise<LinhaDaOferta> {
    const [o] = await this.ler(this.db, sql`o.tenant_id = ${tenantId}::uuid and ${onde}`, 1);
    if (!o) throw new NotFoundException({ code: 'OFERTA_NAO_ENCONTRADA', message: 'Oferta não encontrada.' });
    return o;
  }

  /** Grava o fim só da que continua como foi lida: quem respondeu no meio vence. Devolve quantas fechou. */
  private async gravarOsFins(exec: any, lidas: LinhaDaOferta[]): Promise<number> {
    const mudar = lidas
      .filter((o) => o.situacao === 'aberta' || aceiteEmAndamento(o))
      .map((o) => ({ o, fim: situacaoDaOferta(o) }))
      .filter((x) => x.fim.situacao !== 'aberta');
    if (!mudar.length) return 0;
    const valores = sql.join(
      mudar.map(
        ({ o, fim }) => sql`(${o.id}::uuid, ${o.situacao}::text, ${o.motivo}::text, ${fim.situacao}::text, ${fim.motivo}::text)`,
      ),
      sql`, `,
    );
    const r = await exec.execute(sql`
      update entregador_oferta o
         set situacao = v.situacao, motivo = v.motivo,
             respondida_em = case v.situacao when 'vencida' then o.vence_em else coalesce(o.respondida_em, clock_timestamp()) end
        from (values ${valores}) as v(id, antes, motivo_antes, situacao, motivo)
       where o.id = v.id and o.situacao = v.antes and o.motivo is not distinct from v.motivo_antes
      returning o.id`);
    return linhas(r).length;
  }

  /**
   * A resposta dele, só enquanto a oferta está aberta e no prazo. A linha é presa ANTES de conferir o prazo: quem esperou atrás de
   * outra gravação é julgado pela hora em que pegou a vez, não pela de quando chegou.
   */
  private async gravarResposta(
    tenantId: string,
    colaboradorId: string,
    id: string,
    resposta: 'aceita' | 'recusada',
    substitutoId: string | null,
  ): Promise<boolean> {
    return this.db.transaction(async (tx: any) => {
      await tx.execute(sql`
        select 1 from entregador_oferta
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid for update`);
      const r = await tx.execute(sql`
        update entregador_oferta
           set situacao = ${resposta}, substituto_id = ${substitutoId}::uuid, respondida_em = clock_timestamp(),
               motivo = ${resposta === 'aceita' ? MOTIVO_SAINDO : null}
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid
           and situacao = 'aberta' and vence_em > clock_timestamp()
        returning id`);
      return linhas(r).length > 0;
    });
  }

  /** O pedido sai com ele pelo MESMO "Despachar" do Painel; o que o despacho recusar cancela a oferta, com o motivo. */
  private async sair(user: AuthUser, eu: PrestadorDoApp, o: LinhaDaOferta): Promise<LinhaDaOferta> {
    let motivo: string | null = null;
    for (let tentativa = 1; ; tentativa++) {
      const r = await this.despacharOAceito(user.tenantId, eu, o);
      motivo = r.motivo;
      if (!motivo) break;
      // O pedido é quem diz: a repetição do aceite acha o pedido já na rua com ele, e isso é aceite, não recusa. Se nem a leitura
      // responder, a exceção sobe e a marca fica — a repetição ou a rotina resolvem, sem inventar o fim (V142).
      const [p] = await this.db
        .select({ status: pedidoExterno.status, entregadorId: pedidoExterno.entregadorId })
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.id, o.pedidoId), eq(pedidoExterno.tenantId, user.tenantId)));
      const status = String(p?.status ?? '');
      if (JA_SAIU.includes(status)) motivo = String(p.entregadorId ?? '') === eu.id ? null : MOTIVO_SAIU_COM_OUTRO;
      else if (status === 'cancelado') motivo = MOTIVO_PEDIDO_CANCELADO;
      // A cozinha marcou "Pronto" no instante do aceite: a etapa mudou debaixo do despacho, e o pedido continua dele. De novo.
      else if (r.mudouDeEtapa && tentativa < 3) continue;
      break;
    }
    const gravou = linhas(
      await this.db.execute(
        motivo
          ? sql`update entregador_oferta set situacao = 'cancelada', motivo = ${motivo}
                 where id = ${o.id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'aceita' and motivo = ${MOTIVO_SAINDO}
                returning id`
          : sql`update entregador_oferta set situacao = 'aceita', motivo = null
                 where id = ${o.id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao in ('aceita', 'cancelada')
                   and motivo is not null
                returning id`,
      ),
    );
    const fim = await this.uma(user.tenantId, sql`o.id = ${o.id}::uuid`);
    if (!motivo && gravou.length)
      await this.auditar(user.tenantId, { id: eu.id, nome: eu.nome, perfil: user.categoria ?? null, origem: 'web' }, 'oferta_aceita', fim);
    return fim;
  }

  /** Uma tentativa do despacho: o motivo da recusa, ou `null` se o pedido saiu com ele. Nunca rejeita. */
  private async despacharOAceito(
    tenantId: string,
    eu: PrestadorDoApp,
    o: LinhaDaOferta,
  ): Promise<{ motivo: string | null; mudouDeEtapa?: boolean }> {
    try {
      const row: any = await this.delivery.despachar(tenantId, o.pedidoId, {
        entregadorId: eu.id,
        entregadorNome: eu.nome,
        entregadorTelefone: eu.telefone,
        oPrestadorEscolheu: true,
      });
      // Outro despacho levou o pedido no meio: o `despachar` devolve o pedido de agora, com quem o levou.
      return { motivo: String(row?.entregadorId ?? '') === eu.id ? null : MOTIVO_SAIU_COM_OUTRO };
    } catch (e: any) {
      if (e instanceof HttpException) {
        const resposta = e.getResponse();
        const semCodigo = !(resposta && typeof resposta === 'object' && (resposta as any).code);
        return { motivo: motivoDoDespacho(resposta, String(e.message ?? '')), mudouDeEtapa: semCodigo && e.getStatus() === 409 };
      }
      this.logger.error(`aceite da oferta ${o.id}: o despacho falhou — ${e?.message ?? e}`, e?.stack);
      return { motivo: MOTIVO_NAO_CONFIRMOU };
    }
  }

  private async conferirQuemVai(tenantId: string, colaboradorId: string, substitutoId: string | null): Promise<void> {
    const s = (await situacaoDosEntregadores(this.db, tenantId, [colaboradorId], hojeISO())).get(colaboradorId);
    if (substitutoId && s?.substituto?.id !== substitutoId)
      throw new ConflictException({ code: 'SUBSTITUTO_MUDOU', message: 'A indicação de quem vai no seu lugar mudou. Escolha de novo.' });
    const pasta = substitutoId ? s?.substituto?.pasta : s?.pasta;
    if (pasta?.impede && (await documentosTravam(this.db, tenantId)))
      throw new ConflictException({
        code: 'DOCUMENTO_IMPEDE',
        message: substitutoId
          ? `A loja ainda não tem os documentos de ${s?.substituto?.nome} em dia. Fale com a loja antes de aceitar com ele.`
          : 'Há documento seu vencido ou faltando na loja. Fale com a loja antes de aceitar.',
      });
  }

  private jaRespondida(o: LinhaDaOferta, situacao: string, motivo: string | null): ConflictException {
    if (situacao === 'vencida')
      return new ConflictException({ code: 'OFERTA_VENCIDA', message: 'O prazo para responder acabou. Se ainda precisar, a loja oferece de novo.' });
    if (situacao === 'cancelada')
      return new ConflictException({ code: 'OFERTA_CANCELADA', message: motivo ?? 'A oferta não vale mais.' });
    return new ConflictException({
      code: 'OFERTA_RESPONDIDA',
      message:
        situacao === 'recusada'
          ? 'Você já recusou este pedido. Se mudou de ideia, fale com a loja.'
          : `Você já aceitou este pedido${o.substituto ? ` com ${o.substituto}` : ''}. Para mudar, fale com a loja.`,
    });
  }

  private soDoPrestador(): ForbiddenException {
    return new ForbiddenException('Só o entregador MEI prestador recebe pedidos oferecidos.');
  }
  private async exigirPrestador(user: AuthUser): Promise<PrestadorDoApp> {
    const eu = await this.prestadorDoApp(user);
    if (!eu) throw this.soDoPrestador();
    return eu;
  }

  private exigirLoja(atual: string | null): void {
    if (atual === NIL_UUID) throw new BadRequestException('Sua conta não tem loja: peça ao presidente para ligar você a uma loja.');
  }

  private async pedidoDaLoja(exec: any, tenantId: string, atual: string | null, id: string, prender = false): Promise<any | null> {
    const consulta = exec
      .select()
      .from(pedidoExterno)
      .where(
        and(
          eq(pedidoExterno.id, id),
          eq(pedidoExterno.tenantId, tenantId),
          isNull(pedidoExterno.deletedAt),
          condUnidadeOuRede(pedidoExterno.unidadeId, atual),
        ),
      );
    const [p] = prender ? await consulta.for('no key update') : await consulta;
    return p ?? null;
  }

  /** A pessoa escolhida na loja: da empresa, entregador ativo e MEI. Vale nos dois lados (o vínculo desce pelo sync). */
  private async prestadorEscolhido(tenantId: string, id: string): Promise<{ id: string; nome: string }> {
    const [c] = linhas(
      await this.db.execute(sql`
        select c.nome, c.vinculo::text as vinculo, c.status, f.nome as funcao
          from colaborador c left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
         where c.id = ${id}::uuid and c.tenant_id = ${tenantId}::uuid`),
    );
    if (!c || c.status !== 'ativo' || !ehFuncaoDeEntregador(c.funcao))
      throw new NotFoundException({ code: 'ENTREGADOR_NAO_ENCONTRADO', message: 'Este entregador não está na lista da empresa.' });
    if (!ehPrestador(c.vinculo))
      throw new BadRequestException({ code: 'NAO_E_PRESTADOR', message: `${c.nome} não é MEI prestador: despache o pedido direto com ele.` });
    return { id, nome: String(c.nome ?? '') };
  }

  private async nomeDaLojaPara(tenantId: string, unidadeId: string | null): Promise<string> {
    const chave = `${tenantId}:${unidadeId ?? ''}`;
    const guardado = this.nomes.get(chave);
    if (guardado && guardado.ate > Date.now()) return guardado.nome;
    const nome = await lojaParaOTrabalhador(this.db, tenantId, unidadeId);
    if (this.nomes.size > 500) this.nomes.clear();
    this.nomes.set(chave, { ate: Date.now() + CACHE_DO_NOME_MS, nome });
    return nome;
  }

  private async auditar(tenantId: string, quem: QuemOferece, acao: string, o: LinhaDaOferta): Promise<void> {
    await this.auditoria?.registrar({
      tenantId,
      unidadeId: o.pedidoUnidadeId,
      atorId: quem.id,
      atorPerfil: quem.perfil,
      tipo: 'delivery',
      acao,
      entidadeTipo: 'pedido_externo',
      entidadeId: o.pedidoId,
      detalhe: { oferta: o.id, pedido: o.numero, entregador: { id: o.colaboradorId, nome: o.nome }, substituto: o.substituto },
      origem: quem.origem,
    });
  }

  // ── O servidor da loja pede à nuvem (V37, V121) ───────────────────────────────────────────────────────────────────────────

  /** Uma escrita pela nuvem: a recusa dela volta à tela como está; sem resposta, 503 com o motivo (repetir é seguro). */
  private async escreverNaNuvem(tenantId: string, caminho: string, corpo: unknown): Promise<{ oferta: Oferta; jaFeito?: boolean }> {
    const r = await this.naNuvem('POST', caminho, tenantId, corpo, PRAZO_DA_ESCRITA_MS);
    if ('j' in r && r.j?.oferta) return r.j;
    if ('status' in r && r.corpo?.code && [400, 404, 409].includes(Number(r.status)))
      throw new HttpException({ statusCode: r.status, ...r.corpo }, Number(r.status));
    this.logger.warn(`oferta: a nuvem não respondeu — ${'motivo' in r ? r.motivo : 'resposta sem a oferta'}`);
    throw new ServiceUnavailableException({
      code: 'SEM_CONEXAO_COM_A_NUVEM',
      message: 'O servidor da loja não conseguiu falar com a nuvem agora. Tente de novo em alguns segundos ou escolha outro entregador.',
    });
  }

  /** Nunca rejeita: a falha vira o motivo, com o código e a frase que a nuvem mandou. */
  private async naNuvem(
    metodo: 'GET' | 'POST',
    caminho: string,
    tenantId: string,
    corpo: unknown,
    prazoTotalMs: number,
  ): Promise<{ j: any } | { motivo: string; status?: number; corpo?: { code?: string; message?: string } }> {
    const nuvem = String(process.env.CLOUD_API ?? '').replace(/\/$/, '');
    const token = process.env.SYNC_TOKEN ?? '';
    if (!nuvem || !token) return { motivo: 'sem CLOUD_API/SYNC_TOKEN no servidor da loja' };
    try {
      const { resposta } = await chamarANuvem(`${nuvem}${caminho}`, {
        metodo,
        headers: {
          'x-sync-token': token,
          [CABECALHO_EMPRESA_DA_LOJA]: tenantId,
          ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        corpo: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        prazoTotalMs,
        transporte: this.transporteDaNuvem,
      });
      const j: any = await resposta.json().catch(() => null);
      if (resposta.ok) return { j };
      return {
        motivo: `HTTP ${resposta.status}`,
        status: resposta.status,
        corpo: typeof j?.code === 'string' ? { code: j.code, message: typeof j?.message === 'string' ? j.message.slice(0, 400) : undefined } : undefined,
      };
    } catch (e: any) {
      return { motivo: e?.message ?? String(e) };
    }
  }

  /** Quem ofereceu ou cancelou pelo servidor da loja: conferido AQUI (pessoa ativa da empresa do token); o nome, do cadastro. */
  async atorDaLoja(tenantId: string, atorId: string | null): Promise<QuemOferece> {
    if (atorId) {
      const [c] = linhas(
        await this.db.execute(
          sql`select nome from colaborador where id = ${atorId}::uuid and tenant_id = ${tenantId}::uuid and status = 'ativo'`,
        ),
      );
      if (c) return { id: atorId, nome: String(c.nome ?? '') || null, perfil: null, origem: 'servidor_loja' };
    }
    return { id: null, nome: null, perfil: null, origem: 'servidor_loja' };
  }
}
