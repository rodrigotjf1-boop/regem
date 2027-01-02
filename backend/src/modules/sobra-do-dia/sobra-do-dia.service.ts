import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { agoraNaLoja, conflito, exigirLojas, naoAchei, recusa, type Executor, type Loja } from '../compras-prontas/compras-prontas.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { MOTIVO_DA_SOBRA, ORIGEM_DA_SOBRA } from '../desperdicio/motivos';
import { diaDeTrabalho } from '../mister/mister-analises';
import { NadaSobrouDto, SobrouDto } from './dto/sobra.dto';
import { lerLixoAqui } from './lixo-ajuste';
import { ehHoraDePerguntar, horaDePerguntar, palpiteDaSobra } from './palpite-do-fim-do-dia';
import { lerDoDia, lerItemDaLoja, lerRespostas, lerUltimasVendas, type FimDaSobra, type Resposta } from './sobra.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ItemDaSobra = { item: string; nome: string; unidade: string; preparado: number; palpite: number; resposta: { fim: FimDaSobra; quanto: number | null } | null };
export type SobraDaLoja = {
  loja: string;
  nome: string;
  /** O dia de trabalho: até as 6h da manhã, ainda é o de ontem. */
  dia: string;
  /** A partir de que horas a tela pergunta sozinha, e se já é essa hora. */
  desde: string;
  agora: boolean;
  /** Nada mais a perguntar hoje: cada item tem resposta, ou alguém disse que não sobrou nada. */
  respondida: boolean;
  nada: boolean;
  itens: ItemDaSobra[];
};
export type TelaDaSobra = { existe: boolean; perguntar: boolean; doar: boolean; lojas: SobraDaLoja[] };

/** A mesma resposta nas duas pontas é uma linha só: o id sai da loja, do dia e do item. */
export const idDaResposta = (loja: string, dia: string, item: string | null): string => uuidDeChave('sobra_do_dia', loja, dia, item ?? 'nada');
const mesmaQuantidade = (a: number | null, b: number | null | undefined) => Math.abs((a ?? 0) - (b ?? 0)) < 1e-6;

/**
 * "O QUE SOBROU HOJE?" A pergunta do fim do dia, item por item, com o palpite preenchido. "Foi para o lixo" baixa o estoque pela mesma porta de
 * Estoque › Desperdício; "Guardei" e "Não sobrou" só ficam anotados. Nas duas pontas: a loja responde também sem internet.
 */
@Injectable()
export class SobraDoDiaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly desperdicio: DesperdicioService,
  ) {}

  async tela(u: AuthUser, unidade: string | null, agora = new Date()): Promise<TelaDaSobra> {
    const aqui = await lerLixoAqui(this.db, u.tenantId);
    if (!aqui.perguntar) return { ...aqui, lojas: [] };
    const lojas: SobraDaLoja[] = [];
    for (const loja of await exigirLojas(this.db, u, unidade)) lojas.push(await this.daLoja(u.tenantId, loja, agora));
    return { ...aqui, lojas };
  }

  async daLoja(tenantId: string, loja: Loja, agora: Date): Promise<SobraDaLoja> {
    const { dia, hora } = hojeDaLoja(loja, agora);
    const [feitos, respostas, vendas] = [await lerDoDia(this.db, tenantId, loja, dia), await lerRespostas(this.db, tenantId, loja.id, dia), await lerUltimasVendas(this.db, tenantId, loja, dia)];
    const desde = horaDePerguntar(vendas);
    const doItem = new Map(respostas.filter((r) => r.item).map((r) => [r.item!, r]));
    const itens = feitos.map((f) => ({ item: f.item, nome: f.nome, unidade: f.unidade, preparado: f.preparado, palpite: palpiteDaSobra(f), resposta: dita(doItem.get(f.item)) }));
    const nada = respostas.some((r) => r.item === null);
    return { loja: loja.id, nome: loja.nome, dia, desde, agora: ehHoraDePerguntar(hora, desde), nada, respondida: nada || (itens.length > 0 && itens.every((i) => i.resposta !== null)), itens };
  }

  async responder(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ fim: FimDaSobra; quanto: number | null; repetida: boolean }> {
    await this.exigirPergunta(u.tenantId);
    const p = lerPelaPorta(SobrouDto, corpo);
    if (p.foto && p.fim !== 'lixo') throw recusa('A foto vai só com o que foi para o lixo.', 'CORPO_INVALIDO');
    if (p.fim === 'nada' && p.quanto !== undefined) throw recusa('"Não sobrou" não leva quantidade.', 'CORPO_INVALIDO');
    const loja = await this.lojaDaPergunta(u, unidade, p.loja, p.dia, agora);
    const item = await lerItemDaLoja(this.db, u.tenantId, loja.id, p.item);
    if (!item) throw naoAchei('Este produto não está no estoque desta loja.', 'ITEM_NAO_ENCONTRADO');
    const quanto = p.fim === 'nada' ? null : p.quanto!;
    const feito = (await lerDoDia(this.db, u.tenantId, loja, p.dia)).find((f) => f.item === item.id);
    const palpite = feito ? palpiteDaSobra(feito) : null;
    return this.naVez(loja.id, async (tx) => {
      const ja = (await lerRespostas(tx, u.tenantId, loja.id, p.dia)).find((r) => r.item === item.id);
      if (ja?.fim === 'lixo') {
        if (p.fim === 'lixo' && mesmaQuantidade(ja.quanto, quanto)) return { fim: ja.fim, quanto: ja.quanto, repetida: true };
        // A baixa do estoque já foi: voltar atrás é um acerto no produto, e o que foi a mais é outra anotação.
        throw conflito(`${item.nome} já foi anotado hoje. Para anotar mais, use "Registrar desperdício".`, 'JA_ANOTADO', { fim: ja.fim, quanto: ja.quanto });
      }
      if (ja?.fim === p.fim && mesmaQuantidade(ja.quanto, quanto)) return { fim: ja.fim, quanto: ja.quanto, repetida: true };
      let desperdicioId: string | null = null;
      if (p.fim === 'lixo') {
        const perda = await this.desperdicio.create(
          u.tenantId,
          {
            descricao: item.nome.length < 2 ? `${item.nome} (sobra)` : item.nome, itemId: item.id, quantidade: quanto!, motivo: MOTIVO_DA_SOBRA, data: p.dia,
            fotoRef: p.foto || undefined, chave: uuidDeChave('sobra_do_dia', loja.id, p.dia, item.id),
          },
          loja.id, tx, u.colaboradorId ?? null, ORIGEM_DA_SOBRA,
        );
        desperdicioId = perda.id;
      }
      await gravar(tx, u, loja.id, p.dia, { item: item.id, fim: p.fim, quanto, unidade: item.unidade }, palpite, desperdicioId);
      return { fim: p.fim, quanto, repetida: false };
    });
  }

  /** "Não sobrou nada" do que ainda não teve resposta: é um registro, e o dia deixa de ser um dia em branco. */
  async nadaSobrou(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ feito: true }> {
    await this.exigirPergunta(u.tenantId);
    const p = lerPelaPorta(NadaSobrouDto, corpo);
    const loja = await this.lojaDaPergunta(u, unidade, p.loja, p.dia, agora);
    await this.naVez(loja.id, (tx) => gravar(tx, u, loja.id, p.dia, { item: null, fim: 'nada', quanto: null, unidade: null }, null, null));
    return { feito: true };
  }

  private async exigirPergunta(tenantId: string): Promise<void> {
    if (!(await lerLixoAqui(this.db, tenantId)).perguntar) throw naoAchei('Página não encontrada.', 'NAO_EXISTE');
  }
  /** A loja que a pessoa vê, e o dia que a tela mostrava: depois das 6h, o dia já é outro. */
  private async lojaDaPergunta(u: AuthUser, unidade: string | null, id: string, dia: string, agora: Date): Promise<Loja> {
    const loja = (await exigirLojas(this.db, u, unidade)).find((l) => l.id === id);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const hoje = hojeDaLoja(loja, agora).dia;
    if (dia !== hoje) throw conflito('O dia da loja já virou. Atualize a tela e confira o que sobrou.', 'O_DIA_VIROU', { dia: hoje });
    return loja;
  }
  private naVez<T>(lojaId: string, fn: (tx: any) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sobra-do-dia:${lojaId}`}), 0)`);
        return fn(tx);
      }),
    );
  }
}

const dita = (r: Resposta | undefined): ItemDaSobra['resposta'] => (r ? { fim: r.fim, quanto: r.quanto } : null);
/** O dia de trabalho e a hora, no relógio da loja. */
export function hojeDaLoja(loja: Pick<Loja, 'fuso'>, agora: Date): { dia: string; hora: string } {
  const { dia, hora } = agoraNaLoja(loja.fuso, agora);
  return { dia: diaDeTrabalho(dia, Number(hora.slice(0, 2))), hora };
}

/** O que já foi para o lixo não volta: só o "guardei" e o "não sobrou" mudam de resposta. */
async function gravar(tx: Executor, u: AuthUser, lojaId: string, dia: string, r: Resposta, palpite: number | null, desperdicioId: string | null): Promise<void> {
  await tx.execute(sql`
    insert into lixo_resposta as x (id, tenant_id, unidade_id, dia, item_id, fim, quantidade, unidade_medida, palpite, desperdicio_id, respondido_por_id)
    values (${idDaResposta(lojaId, dia, r.item)}::uuid, ${u.tenantId}::uuid, ${lojaId}::uuid, ${dia}::date, ${r.item}::uuid, ${r.fim}, ${r.quanto}::numeric, ${r.unidade}, ${palpite}::numeric,
            ${desperdicioId}::uuid, ${u.colaboradorId ?? null}::uuid)
    on conflict (id) do update
       set fim = excluded.fim, quantidade = excluded.quantidade, unidade_medida = excluded.unidade_medida, palpite = excluded.palpite, desperdicio_id = excluded.desperdicio_id,
           respondido_por_id = excluded.respondido_por_id, updated_at = clock_timestamp()
     where x.fim <> 'lixo'`);
}
