import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { DeliveryService } from '../delivery/delivery.service';
import { reaisDeCentavos } from '../delivery/valor-na-porta';
import { DE_FABRICA, lerAjuste, lerCorrida, lerPreco, type Corrida } from './banco';
import { conflito, diaDaLoja, exigirGestao, exigirLigado, exigirLojas, exigirPresidente, linhas, naAuditoria, naoAchei, naVezDaLoja, recusa, semOsDados, type Executor, type Loja } from './comum';
import { doMinuto, noMinuto, RITMO_PADRAO, viagem } from './contas';
import { oQueFalta, type Destino } from './corpo-do-ifood';
import { CepDto, ChamarDto, EsperarDto, PedidoDto, PedirDto } from './dto/entregador-de-fora.dto';
import { ListaDoDeForaService, type LojaLida, type NaLista } from './lista.service';
import { APARECEU_DEPOIS } from './passos.service';
import { lerPedidos, type PedidoLido } from './pedidos.leitura';
import { EntregadorDeForaPinService } from './pin.service';
import { PortaDoIfoodService } from './porta.service';
import { motivoDeNaoChamar, PrecosDoDeForaService } from './precos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O preço vale um dia no iFood, mas a hora de chegar não: mais velho que isto, o Regem pede outro antes de chamar. */
const PRECO_SERVE_MS = 15 * 60_000;
/** O mesmo lugar de antes: a rua, o número, o bairro, o CEP e a cidade. O complemento e a referência não mudam o preço nem o ponto. */
const mesmoLugar = (a: PedidoLido['destino'], b: PedidoLido['destino']): boolean => (['rua', 'numero', 'bairro', 'cep', 'cidade', 'uf'] as const).every((c) => a[c] === b[c]);
const saiu = () => conflito('Este pedido não está mais esperando entregador.', 'PEDIDO_SAIU');

/**
 * CHAMAR, PEDIR, ESPERAR E OFERECER O PIX (EF1 e EF2). Chamar é do presidente, com o PIN dele, para UM valor: o preço que subiu pede outra
 * aprovação. A ordem de tudo:
 *   1. conferir o que impede, sem gravar nada e sem gastar tentativa de PIN;
 *   2. o PIN;
 *   3. um preço novo, se o da tela envelheceu;
 *   4. numa transação, na vez da loja: o pedido travado e conferido de novo, e a corrida gravada só se couber no teto do pedido e no do dia,
 *      na MESMA instrução que soma o dia (V98);
 *   5. depois do commit, o chamado. O que ele respondeu volta para a corrida; a resposta que se perdeu vira "não sei se foi", e dela nunca sai
 *      outro chamado: quem resolve são os avisos do iFood, ou a pessoa que conferir no Portal.
 */
@Injectable()
export class ChamarDeForaService {
  private readonly log = new Logger('EntregadorDeFora');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly lista: ListaDoDeForaService,
    private readonly precos: PrecosDoDeForaService,
    private readonly porta: PortaDoIfoodService,
    private readonly pin: EntregadorDeForaPinService,
    private readonly delivery: DeliveryService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O pedido como a tela o mostra agora, na loja que a pessoa vê. */
  private async achar(u: AuthUser, unidade: string | null, pedidoId: string, agora: Date): Promise<{ l: LojaLida; n: NaLista }> {
    for (const loja of await exigirLojas(this.db, u, unidade)) {
      const [da] = linhas(
        await this.db.execute(sql`
          select 1 as da from pedido_externo p where p.id = ${pedidoId}::uuid and p.tenant_id = ${u.tenantId}::uuid and p.deleted_at is null
             and (p.unidade_id = ${loja.id}::uuid or (p.unidade_id is null and ${loja.sozinha}))`),
      );
      if (!da) continue;
      const l = await this.lista.daLoja(u.tenantId, loja, agora);
      const n = l.pedidos.find((x) => x.pedido.id === pedidoId);
      if (!n) throw saiu();
      return { l, n };
    }
    throw naoAchei('Pedido não encontrado.', 'PEDIDO_NAO_ENCONTRADO');
  }

  private async precoDaTela(u: AuthUser, precoId: string, pedidoId: string) {
    const q = await lerPreco(this.db, u.tenantId, precoId);
    if (!q || q.pedidoId !== pedidoId || q.centavos == null || !q.cotacaoId || !q.chegaEm || !q.valeAte) throw conflito('Este preço não vale mais. Peça outro.', 'PRECO_VENCEU');
    return { id: q.id, cotacaoId: q.cotacaoId, centavos: q.centavos, valeAte: q.valeAte, chegaEm: q.chegaEm, pedidoEm: q.pedidoEm };
  }

  async chamar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirPresidente(u);
    const p = lerPelaPorta(ChamarDto, corpo);
    // O segundo toque é a mesma corrida: devolve a que já existe, sem PIN e sem chamar de novo.
    const ja = await this.pelaChave(this.db, u.tenantId, p);
    if (ja) return this.resposta(ja, true);

    const { l, n } = await this.achar(u, unidade, p.pedidoId, agora);
    motivoDeNaoChamar(n);
    if (!l.servico.ligado) throw conflito('Nenhum serviço de entrega está ligado nesta loja.', 'SEM_SERVICO');
    const daTela = await this.precoDaTela(u, p.precoId, p.pedidoId);
    if (p.centavos !== daTela.centavos) throw this.mudou(daTela);
    this.caber(l, daTela.centavos);
    await this.pin.conferir(u, p.pin);

    let vale = daTela;
    if (daTela.valeAte <= agora || agora.getTime() - daTela.pedidoEm.getTime() > PRECO_SERVE_MS) {
      const novo = await this.precos.perguntar(u.tenantId, l.loja, n, agora);
      if (!novo.ok) throw conflito(novo.frase, 'SEM_PRECO');
      // O PIN aprovou um valor: mais caro que ele, pede outra aprovação (EF-9).
      if (novo.centavos > p.centavos) throw this.mudou({ ...novo });
      vale = { ...novo, pedidoEm: agora };
    }

    const feita = await naVezDaLoja(this.db, l.loja.id, (tx) => this.reservar(tx, u, l.loja, p, vale, n, agora));
    if ('ja' in feita) return this.resposta(feita.ja, true);
    const { corridaId, destino } = feita;
    const r = await this.porta.chamar(u.tenantId, l.loja.id, destino, { cotacaoId: vale.cotacaoId, corridaId });
    await this.anotar(u.tenantId, corridaId, p.pedidoId, r).catch((e) =>
      // A corrida já está gravada como "não sei se foi": os avisos do iFood a resolvem.
      this.log.error(`a resposta do chamado da corrida ${corridaId} não foi gravada: ${semOsDados(e)}`),
    );
    const corrida = (await lerCorrida(this.db, u.tenantId, corridaId))!;
    await this.auditoria.registrar(
      naAuditoria(u, 'chamou_entregador_de_fora', { corrida: corridaId, pedido: n.pedido.numero, servico: 'ifood', centavos: vale.centavos, aprovado: p.centavos, situacao: corrida.situacao }, l.loja.id, p.pedidoId),
    );
    return this.resposta(corrida, false);
  }

  private mudou = (q: { id: string; centavos: number; chegaEm: Date }) =>
    conflito(`O preço agora é ${reaisDeCentavos(q.centavos)}. Confira e aprove de novo.`, 'PRECO_MUDOU', { precoId: q.id, centavos: q.centavos, chega: q.chegaEm.toISOString() });

  /** Antes do PIN, para ninguém digitar à toa. Quem garante é a gravação. */
  private caber(l: LojaLida, centavos: number): void {
    if (centavos > l.ajuste.tetoPedido) throw this.acimaDoTeto(l.ajuste.tetoPedido);
    if (l.gasto.centavos + centavos > l.ajuste.tetoDia) throw this.acabouODia(l.ajuste.tetoDia);
  }
  private acimaDoTeto = (teto: number) => conflito(`Passa do teto de ${reaisDeCentavos(teto)} por pedido.`, 'ACIMA_DO_TETO');
  private acabouODia = (teto: number) => conflito(`Passa do limite de ${reaisDeCentavos(teto)} por dia desta loja.`, 'TETO_DO_DIA');

  /** A corrida no banco, antes de sair daqui. Tudo pelo `tx` (V136). */
  private async reservar(
    tx: any, u: AuthUser, loja: Loja, p: ChamarDto, vale: { id: string; cotacaoId: string; centavos: number; chegaEm: Date }, n: NaLista, agora: Date,
  ): Promise<{ ja: Corrida } | { corridaId: string; destino: Destino }> {
    const ja = await this.pelaChave(tx, u.tenantId, p);
    if (ja) return { ja };
    await tx.execute(sql`select id from pedido_externo where id = ${p.pedidoId}::uuid and tenant_id = ${u.tenantId}::uuid for update`);
    const [ped] = await lerPedidos(tx, sql`p.id = ${p.pedidoId}::uuid and p.tenant_id = ${u.tenantId}::uuid and p.deleted_at is null`);
    await this.conferirTravado(tx, ped, n);
    // O preço e o ponto são do endereço que se leu antes: se ele mudou no meio, a corrida iria ao lugar antigo.
    if (!mesmoLugar(ped.destino, n.pedido.destino)) throw conflito('O endereço do pedido mudou agora. Peça o preço de novo.', 'ENDERECO_MUDOU');
    const destino: Destino = { ...ped.destino, lat: n.ponto!.lat, lng: n.ponto!.lng };
    const falta = oQueFalta(destino);
    if (falta.length) throw recusa(`Para um de fora levar, falta ${falta.join(', ')}.`, 'FALTA_DADO', { falta });

    const dia = diaDaLoja(loja, agora);
    const [nova] = linhas(
      await tx.execute(sql`
        insert into entrega_fora_corrida (tenant_id, unidade_id, servico, chave, dia, cotacao_id, aprovado_centavos, centavos, prev_chega_em, prometido_em, quem_id, quem_nome, pedida_por_nome, pediu_em)
        select ${u.tenantId}::uuid, ${loja.id}::uuid, 'ifood', ${p.chave}::uuid, ${dia}::date, ${vale.cotacaoId}, ${p.centavos}::int, ${vale.centavos}::int, ${vale.chegaEm.toISOString()}::timestamptz,
               ${n.pronto.prometido == null ? null : doMinuto(n.pronto.prometido).toISOString()}::timestamptz, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null},
               ${n.recado?.tipo === 'pedir' ? n.recado.quem : null}, ${agora.toISOString()}::timestamptz
          from (select coalesce(max(a.teto_pedido), ${DE_FABRICA.tetoPedido}::int) as pedido, coalesce(max(a.teto_dia), ${DE_FABRICA.tetoDia}::int) as dia
                  from entrega_fora_ajuste a where a.tenant_id = ${u.tenantId}::uuid) teto
         cross join (select coalesce(sum(c.centavos + c.taxa_centavos), 0) as centavos from entrega_fora_corrida c
                      where c.tenant_id = ${u.tenantId}::uuid and c.unidade_id = ${loja.id}::uuid and c.dia = ${dia}::date and c.cobranca <> 'nada') gasto
         where ${vale.centavos}::int <= teto.pedido and gasto.centavos + ${vale.centavos}::int <= teto.dia
        returning id::text as id`),
    );
    if (!nova) {
      const a = await lerAjuste(tx, u.tenantId);
      throw vale.centavos > a.tetoPedido ? this.acimaDoTeto(a.tetoPedido) : this.acabouODia(a.tetoDia);
    }
    await tx.execute(sql`insert into entrega_fora_corrida_pedido (corrida_id, pedido_id, tenant_id) values (${nova.id}::uuid, ${p.pedidoId}::uuid, ${u.tenantId}::uuid)`);
    await tx.execute(sql`
      update entrega_fora_recado set fim_em = clock_timestamp(), fim = 'chamou', fim_por = ${u.colaboradorId ?? null}::uuid
       where tenant_id = ${u.tenantId}::uuid and pedido_id = ${p.pedidoId}::uuid and fim_em is null`);
    return { corridaId: nova.id, destino };
  }

  /** O pedido com a linha travada: pode ter mudado entre a tela e agora. */
  private async conferirTravado(tx: any, ped: PedidoLido | undefined, n: NaLista): Promise<void> {
    if (!ped || (ped.status !== 'pronto' && !(ped.status === 'despachado' && n.pedido.status === 'despachado'))) throw saiu();
    const [viva] = linhas(await tx.execute(sql`select 1 as viva from entrega_fora_corrida_pedido where pedido_id = ${ped.id}::uuid and viva`));
    if (viva) throw conflito('Já tem um entregador de fora com este pedido.', 'JA_TEM_CORRIDA');
    if (ped.entregador) throw conflito(`O pedido já está com ${ped.entregador.nome ?? 'um entregador da casa'}.`, 'JA_TEM_QUEM_LEVA');
    if (ped.receber != null) throw conflito('O cliente paga na porta. Este pedido só vai com os da casa.', 'A_RECEBER');
    if (!ped.daCasa || ped.logisticaDoCanal || ped.agendado) throw conflito('Este pedido não vai com o entregador de fora.', 'PEDIDO_DE_FORA');
    if (ped.travado) throw conflito('O cliente está mudando este pedido. Espere ele terminar.', 'PEDIDO_TRAVADO');
  }

  /** O que o iFood respondeu. Um aviso dele pode ter chegado antes: o que já se sabe não volta atrás. */
  private async anotar(tenantId: string, corridaId: string, pedidoId: string, r: Awaited<ReturnType<PortaDoIfoodService['chamar']>>): Promise<void> {
    const c = sql`id = ${corridaId}::uuid and tenant_id = ${tenantId}::uuid`;
    if (r.foi === 'sim') {
      await this.db.transaction(async (tx: any) => {
        await tx.execute(sql`
          update entrega_fora_corrida
             set externo_id = coalesce(externo_id, ${r.externoId}), registrada_em = case when recusou_em is null then coalesce(registrada_em, clock_timestamp()) end,
                 atencao = case when recusou_em is not null then ${APARECEU_DEPOIS} else atencao end, updated_at = clock_timestamp()
           where ${c}`);
        if (r.rastreioUrl)
          await tx.execute(sql`update entrega_fora_corrida_pedido set rastreio_url = ${r.rastreioUrl} where corrida_id = ${corridaId}::uuid and pedido_id = ${pedidoId}::uuid`);
      });
      return;
    }
    if (r.foi === 'duvida') {
      await this.db.execute(sql`update entrega_fora_corrida set sem_resposta_em = clock_timestamp(), updated_at = clock_timestamp() where ${c} and registrada_em is null`);
      return;
    }
    await this.db.transaction(async (tx: any) => {
      const fechou = linhas(
        await tx.execute(sql`
          update entrega_fora_corrida set recusou_em = clock_timestamp(), fim_em = clock_timestamp(), cobranca = 'nada', motivo = ${r.frase}, updated_at = clock_timestamp()
           where ${c} and registrada_em is null and fim_em is null returning id`),
      );
      if (fechou.length) await tx.execute(sql`update entrega_fora_corrida_pedido set viva = false where corrida_id = ${corridaId}::uuid`);
    });
  }

  /** A corrida desta mesma intenção. A chave com outro pedido ou outro valor não é repetição: a resposta seria de uma corrida que não é a pedida (V149). */
  private async pelaChave(ex: Executor, tenantId: string, p: ChamarDto): Promise<Corrida | null> {
    const [l] = linhas(
      await ex.execute(sql`
        select c.id::text as id, c.aprovado_centavos = ${p.centavos}::int and exists (select 1 from entrega_fora_corrida_pedido cp where cp.corrida_id = c.id and cp.pedido_id = ${p.pedidoId}::uuid) as igual
          from entrega_fora_corrida c where c.tenant_id = ${tenantId}::uuid and c.chave = ${p.chave}::uuid`),
    );
    if (l && !l.igual) throw conflito('Este chamado já foi feito, com outro pedido ou outro preço. Atualize a tela.', 'OUTRO_CHAMADO');
    return l ? lerCorrida(ex, tenantId, l.id) : null;
  }

  private resposta(c: Corrida, jaFoi: boolean) {
    return { jaFoi, corrida: { id: c.id, situacao: c.situacao, centavos: c.centavos, motivo: c.motivo, chega: c.prevChegaEm.toISOString() } };
  }

  // ── o que não chama ninguém ─────────────────────────────────────────────────────────

  /** O gerente pede ao presidente: fica na tela dele, com o preço que o gerente viu. Não chama. */
  async pedir(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(PedirDto, corpo);
    const { l, n } = await this.achar(u, unidade, p.pedidoId, agora);
    motivoDeNaoChamar(n);
    const q = await this.precoDaTela(u, p.precoId, p.pedidoId);
    if (q.centavos > l.ajuste.tetoPedido) throw this.acimaDoTeto(l.ajuste.tetoPedido);
    if (n.recado?.tipo === 'pedir' && n.recado.precoId === q.id) return { ok: true, jaFoi: true };
    await this.guardarRecado(u, l.loja, p.pedidoId, sql`'pedir', ${q.id}::uuid, ${q.centavos}::int, null, null`);
    await this.auditoria.registrar(naAuditoria(u, 'pediu_entregador_de_fora', { pedido: n.pedido.numero, centavos: q.centavos }, l.loja.id, p.pedidoId));
    return { ok: true, jaFoi: false };
  }

  /** "Agora não" do presidente ao pedido do gerente, e "Voltar atrás" do "Esperar". */
  async fecharRecado(u: AuthUser, unidade: string | null, corpo: unknown) {
    exigirLigado();
    exigirGestao(u);
    const { pedidoId } = lerPelaPorta(PedidoDto, corpo);
    const lojas = await exigirLojas(this.db, u, unidade);
    const [l] = linhas(
      await this.db.execute(sql`
        update entrega_fora_recado set fim_em = clock_timestamp(), fim = case when tipo = 'pedir' then 'nao' else 'trocou' end, fim_por = ${u.colaboradorId ?? null}::uuid
         where tenant_id = ${u.tenantId}::uuid and pedido_id = ${pedidoId}::uuid and fim_em is null and unidade_id in (${sql.join(lojas.map((x) => sql`${x.id}::uuid`), sql`, `)})
        returning tipo, unidade_id::text as loja`),
    );
    // Já tinha sido fechado por outra pessoa: o que se queria está feito.
    if (l) await this.auditoria.registrar(naAuditoria(u, l.tipo === 'pedir' ? 'negou_entregador_de_fora' : 'desistiu_de_esperar_entregador', {}, l.loja, pedidoId));
    return { ok: true, jaFoi: !l };
  }

  /** A loja espera alguém da casa: o Regem para de propor o de fora neste pedido e, se a pessoa quis, diz ao cliente a hora nova. */
  async esperar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(EsperarDto, corpo);
    const { l, n } = await this.achar(u, unidade, p.pedidoId, agora);
    if (n.situacao === 'chamada') throw conflito('Já tem um entregador de fora com este pedido.', 'JA_TEM_CORRIDA');
    if (n.pedido.entregador) throw conflito(`O pedido já está com ${n.pedido.entregador.nome ?? 'um entregador da casa'}.`, 'JA_TEM_QUEM_LEVA');
    const e = l.pessoas.find((x) => x.id === p.colaboradorId);
    if (!e || e.faltou) throw conflito('Esta pessoa não está entregando agora nesta loja.', 'NAO_ESTA_NA_LOJA');
    const chega = n.daCasa?.quem === e.id ? n.daCasa.chega : e.volta != null && n.pronto.km != null ? Math.max(noMinuto(agora), e.volta) + viagem(n.pronto.km, l.ritmo ?? RITMO_PADRAO) : null;
    if (chega == null) throw conflito(`Não sei a que horas ${e.nome} entrega este pedido.`, 'NAO_SEI_A_HORA');
    const chegaEm = doMinuto(chega);
    await this.guardarRecado(u, l.loja, p.pedidoId, sql`'esperar', null, null, ${e.id}::uuid, ${chegaEm.toISOString()}::timestamptz`);
    await this.auditoria.registrar(naAuditoria(u, 'vai_esperar_entregador_da_casa', { pedido: n.pedido.numero, entregador: e.nome, chega: chegaEm.toISOString(), avisou: p.avisarCliente }, l.loja.id, p.pedidoId));
    const aviso = p.avisarCliente ? await this.delivery.avisarDeQuemLeva(u.tenantId, p.pedidoId, { aviso: 'hora_nova', chega: chegaEm }) : null;
    return { ok: true, entregador: e.nome, chega: chegaEm.toISOString(), aviso: aviso ? { saiu: aviso.saiu, motivo: aviso.motivo ?? null } : null };
  }

  /** O pedido a receber não vai com o de fora (EF-5): quem quiser pagar antes, no Pix, pode ir. Quem troca a forma é o atendente, como sempre. */
  async oferecerPix(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const { pedidoId } = lerPelaPorta(PedidoDto, corpo);
    const { l, n } = await this.achar(u, unidade, pedidoId, agora);
    if (!l.ajuste.oferecerPix) throw conflito('Oferecer o Pix está desligado nos ajustes.', 'PIX_DESLIGADO');
    if (!n.pedido.daCasa) throw conflito('Pedido de outro aplicativo não vai com o entregador de fora.', 'PEDIDO_DE_FORA');
    if (n.pedido.receber == null) throw conflito('Este pedido já está pago.', 'JA_PAGO');
    if (n.situacao === 'chamada' || n.pedido.entregador) throw saiu();
    if (n.daCasa?.ok) throw conflito('Um entregador da casa chega a tempo neste pedido.', 'TEM_DA_CASA');
    const r = await this.delivery.avisarDeQuemLeva(u.tenantId, pedidoId, { aviso: 'oferta_pix' });
    if (r.saiu) await this.auditoria.registrar(naAuditoria(u, 'ofereceu_pix_para_o_de_fora', { pedido: n.pedido.numero }, l.loja.id, pedidoId));
    return { saiu: r.saiu, jaFoi: r.jaFoi === true, motivo: r.motivo ?? null };
  }

  /** O CEP que faltava no pedido: a porta do iFood não recebe sem ele, e o cardápio não obriga. Só completa o vazio. */
  async completarCep(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const { pedidoId, cep } = lerPelaPorta(CepDto, corpo);
    const { l, n } = await this.achar(u, unidade, pedidoId, agora);
    if (n.situacao === 'chamada') throw conflito('Já tem um entregador de fora com este pedido.', 'JA_TEM_CORRIDA');
    const gravou = linhas(
      await this.db.execute(sql`
        update pedido_externo set endereco_cep = ${cep.replace(/\D/g, '')}, updated_at = now()
         where id = ${pedidoId}::uuid and tenant_id = ${u.tenantId}::uuid and coalesce(endereco_cep, '') = '' returning id`),
    );
    if (gravou.length) await this.auditoria.registrar(naAuditoria(u, 'completou_cep_do_pedido', { pedido: n.pedido.numero }, l.loja.id, pedidoId));
    return { ok: true, jaFoi: !gravou.length };
  }

  private async guardarRecado(u: AuthUser, loja: Loja, pedidoId: string, valores: ReturnType<typeof sql>): Promise<void> {
    await naVezDaLoja(this.db, loja.id, async (tx) => {
      await tx.execute(sql`
        update entrega_fora_recado set fim_em = clock_timestamp(), fim = 'trocou', fim_por = ${u.colaboradorId ?? null}::uuid
         where tenant_id = ${u.tenantId}::uuid and pedido_id = ${pedidoId}::uuid and fim_em is null`);
      await tx.execute(sql`
        insert into entrega_fora_recado (tenant_id, unidade_id, pedido_id, quem_id, quem_nome, tipo, preco_id, centavos, colaborador_id, chega_em)
        values (${u.tenantId}::uuid, ${loja.id}::uuid, ${pedidoId}::uuid, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}, ${valores})`);
    });
  }
}
