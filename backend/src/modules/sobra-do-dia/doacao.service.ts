import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { custoMedioDaSaida } from '../../common/custo-loja';
import { uuidDeChave } from '../../common/id-deterministico';
import { conferirInsumosVivos } from '../../common/insumo-vivo';
import { consumirLotes } from '../../common/lotes';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { travarInsumos } from '../../common/trava-do-insumo';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { movimentoEstoque } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { agoraNaLoja, conflito, exigirLojas, linhas, listaPg, naAuditoria, naoAchei, recusa, veValores, type Executor, type Loja } from '../compras-prontas/compras-prontas.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { lerSaldos } from '../quanto-preparar/preparo.leitura';
import { DoacaoDto, LotesParaDoarDto } from './dto/sobra.dto';
import { lerLixoAqui } from './lixo-ajuste';
import { lerItemDaLoja, lerLotes, type LoteLido } from './sobra.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const DIAS_DA_LISTA_DE_DOACOES = 90;
export type DoacaoLida = { id: string; loja: string; lojaNome: string; dia: string; nome: string; quanto: number; unidade: string; quemLevou: string; centavos: number | null };

/**
 * A DOAÇÃO DO ALIMENTO: o que foi, quanto, para quem e quando, com as duas confirmações de quem entregou. Sai do estoque por um movimento dela,
 * e fica fora da conta do desperdício. O que já venceu não se doa: quem recusa é o servidor. Nas duas pontas.
 */
@Injectable()
export class DoacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /** As dos últimos 90 dias, da mais nova à mais antiga. */
  async listar(u: AuthUser, unidade: string | null, agora = new Date()): Promise<{ existe: boolean; valores: boolean; lojas: { id: string; nome: string }[]; doacoes: DoacaoLida[] }> {
    const [aqui, valores] = [await lerLixoAqui(this.db, u.tenantId), veValores(u)];
    if (!aqui.existe) return { existe: false, valores, lojas: [], doacoes: [] };
    const lojas = new Map((await exigirLojas(this.db, u, unidade)).map((l) => [l.id, l]));
    const lidas = linhas(
      await this.db.execute(sql`
        select id::text as id, unidade_id::text as loja, to_char(dia, 'YYYY-MM-DD') as dia, item_nome, quantidade::float8 as quanto, unidade_medida, quem_levou,
               round(quantidade * nullif(custo_unitario, 0) * 100)::float8 as centavos
          from doacao_alimento
         where tenant_id = ${u.tenantId}::uuid and unidade_id = any(${listaPg([...lojas.keys()])}::uuid[]) and dia >= ${somarDias(agora.toISOString().slice(0, 10), -DIAS_DA_LISTA_DE_DOACOES)}::date
         order by dia desc, created_at desc, id`),
    );
    return {
      existe: true, valores, lojas: [...lojas.values()].map(({ id, nome }) => ({ id, nome })),
      doacoes: lidas.map((l) => ({
        id: l.id, loja: l.loja, lojaNome: lojas.get(l.loja)?.nome ?? '', dia: l.dia, nome: String(l.item_nome), quanto: Number(l.quanto), unidade: String(l.unidade_medida ?? ''), quemLevou: String(l.quem_levou),
        centavos: valores && l.centavos !== null ? Number(l.centavos) : null,
      })),
    };
  }

  /** Os lotes que ainda se podem doar: dentro da validade hoje, no calendário da loja. Sem data, a pessoa confere na etiqueta. */
  async lotes(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<{ unidade: string; lotes: { lote: string; codigo: string | null; validade: string | null; resta: number }[]; vencido: number }> {
    await this.exigirDoacao(u.tenantId);
    const p = lerPelaPorta(LotesParaDoarDto, consulta);
    const loja = await this.daPessoa(u, unidade, p.loja);
    const item = await lerItemDaLoja(this.db, u.tenantId, loja.id, p.item);
    if (!item) throw naoAchei('Este produto não está no estoque desta loja.', 'ITEM_NAO_ENCONTRADO');
    const { podem, vencido } = separar(await lerLotes(this.db, u.tenantId, loja, { item: item.id }), agoraNaLoja(loja.fuso, agora).dia);
    return { unidade: item.unidade, lotes: podem.map((l) => ({ lote: l.id, codigo: l.codigo, validade: l.validade, resta: l.resta })), vencido };
  }

  async registrar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ id: string; repetida: boolean }> {
    await this.exigirDoacao(u.tenantId);
    const p = lerPelaPorta(DoacaoDto, corpo);
    const quem = p.quemLevou.trim().replace(/\s+/g, ' ');
    if (quem.length < 3) throw recusa('Diga quem levou: o banco de alimentos ou a entidade.', 'CORPO_INVALIDO');
    const loja = await this.daPessoa(u, unidade, p.loja);
    const id = uuidDeChave('doacao', u.tenantId, p.chave);
    const dia = agoraNaLoja(loja.fuso, agora).dia;
    const r = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        // O mesmo produto espera a vez: o que resta no lote se lê depois da trava, e duas doações do mesmo lote não passam do que ele tem.
        await travarInsumos(tx, u.tenantId, [p.item]);
        const ja = await jaRegistrada(tx, u.tenantId, id);
        if (ja) {
          if (ja.loja === loja.id && ja.item === p.item && Math.abs(ja.quanto - p.quanto) < 1e-6 && ja.lote === (p.lote ?? null) && ja.quem === quem) return { id, repetida: true as const, nome: ja.nome };
          throw conflito('Esta doação já foi registrada com outros dados. Feche, confira na lista e registre de novo se for outra.', 'JA_REGISTRADA');
        }
        await conferirInsumosVivos(tx, u.tenantId, [p.item], 'registrar esta doação');
        const item = await lerItemDaLoja(tx, u.tenantId, loja.id, p.item);
        if (!item) throw naoAchei('Este produto não está no estoque desta loja.', 'ITEM_NAO_ENCONTRADO');
        await this.conferirLote(tx, u.tenantId, loja, item, p, dia);
        const custo = await custoMedioDaSaida(tx, u.tenantId, item.id, loja.id);
        const [mov] = await tx
          .insert(movimentoEstoque)
          .values({
            id: uuidDeChave('movimento_da_doacao', id), tenantId: u.tenantId, unidadeId: loja.id, itemId: item.id, tipo: 'saida', quantidade: String(p.quanto), custoUnitario: custo ?? undefined,
            motivo: 'doacao', refTipo: 'doacao', refId: id, data: dia,
          })
          .returning({ id: movimentoEstoque.id });
        await consumirLotes(tx, u.tenantId, item.id, p.quanto, mov.id, p.lote ?? null);
        await tx.execute(sql`
          insert into doacao_alimento (id, tenant_id, unidade_id, dia, item_id, item_nome, lote_id, quantidade, unidade_medida, custo_unitario, quem_levou, na_validade, na_temperatura, registrado_por_id)
          values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${dia}::date, ${item.id}::uuid, ${item.nome}, ${p.lote ?? null}::uuid, ${p.quanto}::numeric, ${item.unidade}, ${custo}::numeric, ${quem},
                  ${p.naValidade}, ${p.naTemperatura}, ${u.colaboradorId ?? null}::uuid)`);
        return { id, repetida: false as const, nome: item.nome };
      }),
    );
    if (!r.repetida) {
      this.events?.emit('estoque.baixado', { tenantId: u.tenantId });
      await this.auditoria.registrar(naAuditoria(u, 'doou_alimento', { item: r.nome, quanto: p.quanto }, 'item_estoque', p.item, loja.id));
    }
    return { id: r.id, repetida: r.repetida };
  }

  /** O lote escolhido precisa estar dentro da validade hoje e ter a quantidade. Com lote bom no estoque, a pessoa escolhe de qual saiu. */
  private async conferirLote(tx: Executor, tenantId: string, loja: Loja, item: { id: string; nome: string; unidade: string }, p: DoacaoDto, hoje: string): Promise<void> {
    const lidos = await lerLotes(tx, tenantId, loja, { item: item.id });
    const { podem, vencido } = separar(lidos, hoje);
    if (p.lote) {
      const lote = lidos.find((l) => l.id === p.lote);
      if (!lote) throw conflito('Este lote já acabou. Escolha outro.', 'LOTE_ACABOU');
      if (!podem.includes(lote)) throw recusa(`Este lote de ${item.nome} já venceu. Vencido não se doa.`, 'VENCIDO');
      if (p.quanto > lote.resta + 1e-6) throw conflito('O lote tem menos do que isso. Confira a quantidade.', 'PASSA_DO_LOTE', { resta: lote.resta });
      return;
    }
    if (podem.length) throw recusa('Escolha de qual lote saiu a doação.', 'ESCOLHA_O_LOTE');
    if (!vencido) return;
    // Só há lote vencido: o que ainda se pode doar é o saldo sem ele.
    const bom = (await lerSaldos(tx, tenantId, loja, [item.id], hoje)).get(item.id) ?? 0;
    if (p.quanto > bom + 1e-6) throw recusa(`O que resta de ${item.nome} já venceu. Vencido não se doa.`, 'VENCIDO');
  }

  private async exigirDoacao(tenantId: string): Promise<void> {
    if (!(await lerLixoAqui(this.db, tenantId)).doar) throw naoAchei('Página não encontrada.', 'NAO_EXISTE');
  }
  private async daPessoa(u: AuthUser, unidade: string | null, id: string): Promise<Loja> {
    const loja = (await exigirLojas(this.db, u, unidade)).find((l) => l.id === id);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    return loja;
  }
}

/** O que se pode doar e quanto já venceu: o dia da validade ainda serve. */
function separar(lotes: readonly LoteLido[], hoje: string): { podem: LoteLido[]; vencido: number } {
  const venceu = (l: LoteLido) => l.validade !== null && l.validade < hoje;
  return { podem: lotes.filter((l) => !venceu(l)), vencido: Number(lotes.filter(venceu).reduce((s, l) => s + l.resta, 0).toPrecision(12)) };
}

async function jaRegistrada(tx: Executor, tenantId: string, id: string): Promise<{ loja: string; item: string; lote: string | null; quanto: number; quem: string; nome: string } | null> {
  const [l] = linhas(
    await tx.execute(sql`
      select unidade_id::text as loja, item_id::text as item, lote_id::text as lote, quantidade::float8 as quanto, quem_levou, item_nome from doacao_alimento where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`),
  );
  return l ? { loja: l.loja, item: l.item, lote: l.lote ?? null, quanto: Number(l.quanto), quem: l.quem_levou, nome: l.item_nome } : null;
}
