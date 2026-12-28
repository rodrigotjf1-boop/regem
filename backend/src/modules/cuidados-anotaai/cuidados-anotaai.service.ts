import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { exigirBooleano } from '../../common/exigir';
import { MINUTOS_PARA_CONFERIR_O_ENDERECO, QUER_CONFERIR_ENDERECO, TIPO_FORA_DA_AREA } from '../../common/conferir-endereco';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { abrirChamado, type Emitir } from '../atendimento/abrir-chamado';
import { areaDaLinha } from '../cardapio/area-de-entrega';
import { nomeDoBairroLimpo } from '../cardapio/robo-consultas';
import { PedidoTravaService } from '../pedido-trava/pedido-trava.service';
import { enderecoComparavel, pedeConferencia, pontoDoAnotaAi, textoDoCaso } from './endereco-fora-da-area';
import { sqlConfigDoPedido } from './pronto-do-anotaai';

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rows = (r: any): any[] => r?.rows ?? r ?? [];

export type AjusteDoAnotaAi = { avisaPronto: boolean; confereArea: boolean };

const COLUNAS: Record<keyof AjusteDoAnotaAi, string> = { avisaPronto: 'anotaai_avisa_pronto', confereArea: 'anotaai_confere_area' };

/** O que a tela mandou para o grupo "Pedidos do Anota AI", conferido: o ausente fica de fora e só verdadeiro ou falso entra. */
export function lerAjusteDoAnotaAi(dto: unknown): Partial<AjusteDoAnotaAi> {
  const d = (dto ?? {}) as Record<string, unknown>;
  const p: Partial<AjusteDoAnotaAi> = {};
  for (const k of ['avisaPronto', 'confereArea'] as const) if (d[k] !== undefined) p[k] = exigirBooleano(d[k], k);
  return p;
}

/** O pedido do Anota AI recém-gravado, como o `ingest` o devolve. */
export type PedidoQueEntrou = {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  canal: string | null;
  tipo: string | null;
  numero?: number | null;
  displayId?: string | null;
  clienteNome?: string | null;
  clienteTelefone?: string | null;
  enderecoRua?: string | null;
  enderecoNumero?: string | null;
  enderecoBairro?: string | null;
  agendamento?: Date | string | null;
  raw?: unknown;
};

/**
 * OS CUIDADOS COM O PEDIDO DO ANOTA AI (mig 652; os "sim" do dono de 28/12/2026): os dois ajustes da loja e a conferência do
 * endereço que parece fora da área. O aviso de "pronto" sai pela rotina do Delivery (`aviso-pronto-anotaai.processor.ts`).
 */
@Injectable()
export class CuidadosAnotaAiService {
  private readonly logger = new Logger('CuidadosAnotaAi');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly trava: PedidoTravaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  // ===================== Ajustes (cardapio_config da loja; sem linha dela, a da empresa) =====================

  private async linhaDoAjuste(tenantId: string, unidadeId: string | null) {
    return (
      rows(
        await this.db.execute(sql`
          select id, unidade_id, anotaai_avisa_pronto, anotaai_confere_area from cardapio_config
           where tenant_id = ${tenantId}::uuid
             and (${unidadeId && UUID.test(unidadeId) ? sql`unidade_id = ${unidadeId}::uuid or ` : sql``}unidade_id is null)
           order by (unidade_id is null), id limit 1`),
      )[0] ?? null
    );
  }

  private daLinha = (l: any): AjusteDoAnotaAi => ({ avisaPronto: l?.anotaai_avisa_pronto === true, confereArea: l?.anotaai_confere_area === true });

  /** `ligado` = a loja tem o Anota AI integrado (a tela só mostra o grupo com ele); `temCardapio` = há onde gravar. */
  async ajustes(tenantId: string, unidadeId: string | null): Promise<AjusteDoAnotaAi & { temCardapio: boolean; ligado: boolean }> {
    const loja = unidadeId && UUID.test(unidadeId) ? unidadeId : null;
    const [l, i] = await Promise.all([
      this.linhaDoAjuste(tenantId, loja),
      this.db.execute(sql`
        select 1 from integracao where tenant_id = ${tenantId}::uuid and canal = 'anotaai' and ativo
           ${loja ? sql`and (unidade_id = ${loja}::uuid or unidade_id is null)` : sql``} limit 1`),
    ]);
    return { ...this.daLinha(l), temCardapio: !!l, ligado: rows(i).length > 0 };
  }

  /** O que a rota confere ANTES de gravar qualquer grupo dos ajustes (V86). */
  async conferirAjustes(tenantId: string, unidadeId: string | null, parcial: Partial<AjusteDoAnotaAi>): Promise<void> {
    if (Object.keys(parcial).length && !(await this.linhaDoAjuste(tenantId, unidadeId)))
      throw new BadRequestException('A loja ainda não tem cardápio online: estes ajustes moram nele (Delivery › Configurações › Cardápio).');
  }

  /** Grava só o que mudou e só as colunas dele; de quê para quê fica na auditoria. */
  async salvarAjustes(user: AuthUser, unidadeId: string | null, parcial: Partial<AjusteDoAnotaAi>): Promise<void> {
    const l = await this.linhaDoAjuste(user.tenantId, unidadeId);
    if (!l) return;
    const antes = this.daLinha(l);
    const mudou = (Object.keys(parcial) as (keyof AjusteDoAnotaAi)[]).filter((k) => parcial[k] !== antes[k]);
    if (!mudou.length) return;
    const sets: SQL[] = mudou.map((k) => sql`${sql.raw(COLUNAS[k])} = ${parcial[k]}`);
    await this.db.execute(sql`
      update cardapio_config set ${sql.join(sets, sql`, `)}, updated_at = now()
       where id = ${l.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      unidadeId: l.unidade_id ?? null,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'config',
      acao: 'ajustou_pedidos_do_anotaai',
      origem: 'atendimento',
      entidadeTipo: 'cardapio_config',
      entidadeId: l.id,
      detalhe: {
        de: Object.fromEntries(mudou.map((k) => [k, antes[k]])),
        para: Object.fromEntries(mudou.map((k) => [k, parcial[k]])),
      },
    });
  }

  // ===================== O endereço fora da área =====================

  /**
   * O pedido acabou de ser gravado e ainda não foi aceito. Se o endereço pede conferência: o aviso na cozinha por 10 minutos (o
   * pedido agendado não precisa: há tempo) e o caso no Atendimento. Nunca cancela, nunca fala com o cliente e NUNCA rejeita — a
   * conferência que falhou não segura a venda. Devolve se avisou.
   */
  async aoEntrar(emitir: Emitir, p: PedidoQueEntrou, cozinhaSegura: () => Promise<boolean>): Promise<boolean> {
    if (ehServidorLocal() || p.canal !== 'anotaai' || p.tipo !== 'entrega') return false;
    try {
      if (!this.daLinha(await this.linhaDoAjuste(p.tenantId, p.unidadeId)).confereArea) return false;
      const motivo = pedeConferencia({ ponto: pontoDoAnotaAi(p.raw), bairro: p.enderecoBairro, ...(await this.ondeEntrega(p)) });
      if (!motivo || (await this.jaEntregou(p))) return false;
      const ate = p.agendamento ? null : await this.segurarNaCozinha(p, cozinhaSegura);
      await abrirChamado(
        this.db,
        emitir,
        p.tenantId,
        p.unidadeId,
        {
          tipo: TIPO_FORA_DA_AREA,
          cliente: p.clienteNome ?? undefined,
          telefone: p.clienteTelefone ?? undefined,
          pedidoNumero: p.displayId ? String(p.displayId) : p.numero != null ? String(p.numero) : undefined,
          pedidoId: p.id,
          mensagem: textoDoCaso({ motivo, bairro: nomeDoBairroLimpo(p.enderecoBairro) || null, ate: ate && horaNoFuso(ate) }),
          canal: 'anotaai',
          // Quem abriu foi o Regem: o cliente que escrever continua sendo atendido.
          naoCala: true,
        },
        null,
      );
      return true;
    } catch (e: any) {
      this.logger.warn(`endereço do pedido ${p.id} não conferido (o pedido segue): ${e?.message ?? e}`);
      return false;
    }
  }

  private async segurarNaCozinha(p: PedidoQueEntrou, cozinhaSegura: () => Promise<boolean>): Promise<Date | null> {
    try {
      if (!(await cozinhaSegura())) return null;
      const ate = new Date(Date.now() + MINUTOS_PARA_CONFERIR_O_ENDERECO * 60_000);
      const t = await this.trava.travar({
        id: uuidDeChave('fora-da-area', p.id),
        tenantId: p.tenantId,
        unidadeId: p.unidadeId,
        pedidoId: p.id,
        quer: QUER_CONFERIR_ENDERECO,
        ate,
      });
      return t ? ate : null;
    } catch (e: any) {
      this.logger.warn(`pedido ${p.id}: a cozinha não recebeu o aviso do endereço (o caso abre assim mesmo): ${e?.message ?? e}`);
      return null;
    }
  }

  /** As áreas desenhadas no ar e os bairros da lista, da loja do pedido (ou da empresa). */
  private async ondeEntrega(p: PedidoQueEntrou) {
    const daLoja = sql`tenant_id = ${p.tenantId}::uuid and (unidade_id is null or unidade_id is not distinct from ${p.unidadeId}::uuid)`;
    const [a, b] = await Promise.all([
      this.db.execute(sql`select * from cardapio_area_entrega where ${daLoja} and ativo order by ordem, criado_em`),
      this.db.execute(sql`select nome from cardapio_bairro where ${daLoja}`),
    ]);
    return { areas: rows(a).map(areaDaLinha), bairrosDaLoja: rows(b).map((x) => x.nome) };
  }

  /** A loja já entregou nesta rua e número, por qualquer canal? Sem rua ou número, não se sabe: vale como nunca. */
  private async jaEntregou(p: PedidoQueEntrou): Promise<boolean> {
    const numero = String(p.enderecoNumero ?? '').replace(/\D/g, '');
    const rua = enderecoComparavel(p.enderecoRua);
    if (!numero || rua.length < 3) return false;
    const ruas = rows(
      await this.db.execute(sql`
        select distinct endereco_rua as rua from pedido_externo
         where tenant_id = ${p.tenantId}::uuid and unidade_id is not distinct from ${p.unidadeId}::uuid
           and tipo = 'entrega' and status in ('entregue', 'concluido') and id <> ${p.id}::uuid
           and regexp_replace(coalesce(endereco_numero, ''), '\\D', '', 'g') = ${numero}`),
    );
    return ruas.some((l) => enderecoComparavel(l.rua) === rua);
  }

  /**
   * O caso se resolve sozinho quando alguém já decidiu: liberou o pedido, cancelou, ou ele saiu. O que ninguém viu fica aberto
   * mesmo depois de a cozinha seguir. Só na nuvem, pela rotina. Devolve quantos.
   */
  async resolverOsDecididos(emitir: Emitir, soDaEmpresa?: string): Promise<number> {
    const feitos = rows(
      await this.db.execute(sql`
        update atendimento_chamado ch set status = 'resolvido', resolvido_em = now(), aguardando_desde = null
          from pedido_externo p
         where ch.tipo = ${TIPO_FORA_DA_AREA} and ch.status = 'aberto' and p.id = ch.pedido_id and p.tenant_id = ch.tenant_id
           ${soDaEmpresa ? sql`and ch.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and (p.status in ('despachado', 'entregue', 'concluido', 'cancelado') or p.deleted_at is not null
                or exists (select 1 from pedido_trava t
                            where t.tenant_id = p.tenant_id and t.pedido_id = p.id and t.quer = ${QUER_CONFERIR_ENDERECO}
                              and t.situacao = 'liberada'))
        returning ch.id, ch.tenant_id`),
    );
    for (const f of feitos) emitir('atendimento.mudou', { tenantId: String(f.tenant_id), id: String(f.id), motivo: 'resolveu' });
    return feitos.length;
  }

  // ===================== O aviso de "ficou pronto" =====================

  /** As retiradas do Anota AI que ficaram prontas há pouco, das lojas que ligaram o aviso, ainda sem ele. */
  async prontosParaAvisar(limite: number, janelaMin: number, soDaEmpresa?: string): Promise<{ id: string; tenantId: string }[]> {
    return rows(
      await this.db.execute(sql`
        select p.id, p.tenant_id from pedido_externo p ${sqlConfigDoPedido('p')}
         where p.tenant_id in (select tenant_id from cardapio_config where anotaai_avisa_pronto)
           ${soDaEmpresa ? sql`and p.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and p.canal = 'anotaai' and p.tipo = 'retirada' and p.status = 'pronto' and p.deleted_at is null
           and p.cliente_telefone is not null and p.pronto_em > now() - make_interval(mins => ${janelaMin}::int)
           and c.anotaai_avisa_pronto
           and not exists (select 1 from retirada_espera e where e.id = p.id and e.pronto_avisado_em is not null)
         order by p.pronto_em, p.id limit ${limite}`),
    ).map((l) => ({ id: String(l.id), tenantId: String(l.tenant_id) }));
  }

  /** Pega a vez ANTES de mandar, com o pedido ainda pronto: duas réplicas ou duas voltas, um aviso só. */
  async pegarAVezDoPronto(p: { id: string; tenantId: string }): Promise<boolean> {
    return (
      rows(
        await this.db.execute(sql`
          insert into retirada_espera (id, tenant_id, unidade_id, pronto_avisado_em)
          select p.id, p.tenant_id, p.unidade_id, now() from pedido_externo p
           where p.id = ${p.id}::uuid and p.tenant_id = ${p.tenantId}::uuid and p.status = 'pronto' and p.tipo = 'retirada'
          on conflict (id) do update set pronto_avisado_em = excluded.pronto_avisado_em
           where retirada_espera.pronto_avisado_em is null
          returning id`),
      ).length > 0
    );
  }
}
