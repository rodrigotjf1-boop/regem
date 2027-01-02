import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { uuidDeChave } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { agoraNaLoja, conflito, exigirLojas, naAuditoria, naoAchei, recusa, UUID, type Loja } from '../compras-prontas/compras-prontas.comum';
import { quanto } from '../compras-prontas/quanto-pedir.textos';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { diaCurto } from '../cozinha/cozinha-textos';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { exigirGestao, exigirLigado, hojeNaLoja, linhas, semOsDados, type Executor } from '../quanto-preparar/preparo.comum';
import { lerItens } from '../quanto-preparar/preparo.leitura';
import { lerLotes } from '../sobra-do-dia/sobra.leitura';
import { DecidirDto, SeiOMotivoDto, TestarDto, UsarPrimeiroDto } from './dto/lixo.dto';
import { lerMudancas } from './lixo.leitura';
import { LixoService } from './lixo.service';
import { DIAS_DE_SILENCIO, emTeste } from './o-que-se-repete';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O QUE A PESSOA DECIDE SOBRE O LIXO: testar a mudança, deixar ou voltar, dizer que já sabe o motivo e mandar a cozinha usar um lote primeiro. Nada
 * daqui roda sozinho, e nada muda preço, promoção ou mensagem a cliente. A mudança entra na lista do preparo como um teto, e o lote marcado faz a
 * lista parar de pedir o item.
 */
@Injectable()
export class LixoAcoesService {
  private readonly log = new Logger('Lixo');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly lixo: LixoService,
    private readonly avisos: AlertaKdsService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A proposta se refaz na hora: a que mudou volta com a de agora, e nada é gravado. O segundo toque encontra o teste do primeiro. */
  async testar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ id: string; datas: string[]; menos: number; repetida: boolean }> {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(TestarDto, corpo);
    const loja = await this.daPessoa(u, unidade, p.loja);
    const { proposta, linha, lido } = await this.lixo.doItem(u.tenantId, loja, p.item, agora);
    const ja = linha.teste;
    if (ja) {
      if (Math.abs((ja.menos ?? 0) - p.menos) < 1e-6) return { id: ja.id, datas: datasDoTeste(ja.desde, ja.ate), menos: ja.menos!, repetida: true };
      throw conflito(`${linha.nome} já tem uma mudança em teste. Decida a primeira antes de começar outra.`, 'JA_EM_TESTE');
    }
    if (!proposta) throw recusa('Só dá para testar uma quantidade menor no que a loja prepara e sobra no mesmo dia da semana.', 'SEM_PROPOSTA');
    if (Math.abs(proposta.menos - p.menos) > 1e-6) throw conflito('A conta mudou desde que você abriu. Confira a de agora.', 'A_CONTA_MUDOU', { menos: proposta.menos, datas: proposta.datas });
    const [desde, ate] = [proposta.datas[0], proposta.datas[proposta.datas.length - 1]];
    const id = uuidDeChave('lixo_teste', loja.id, p.item, desde);
    await this.naVez(loja.id, async (tx) => {
      // Duas pessoas ao mesmo tempo: a segunda espera e encontra o teste da primeira. O que alguém voltou atrás pode recomeçar.
      if ((await lerMudancas(tx, u.tenantId, [loja.id], lido.lojas[0].hoje, { item: p.item })).some(emTeste)) return;
      await tx.execute(sql`
        insert into lixo_mudanca as m (id, tenant_id, unidade_id, item_id, tipo, situacao, menos, fazia, dia_semana, desde, ate, por_id)
        values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${p.item}::uuid, 'teste', 'teste', ${proposta.menos}::numeric, ${proposta.fazia}::numeric, ${proposta.diaSemana}::smallint, ${desde}::date,
                ${ate}::date, ${u.colaboradorId ?? null}::uuid)
        on conflict (id) do update
           set situacao = 'teste', menos = excluded.menos, fazia = excluded.fazia, ate = excluded.ate, por_id = excluded.por_id, versao = m.versao + 1, updated_at = clock_timestamp()`);
    });
    await this.auditoria.registrar(naAuditoria(u, 'testou_fazer_menos', { item: linha.nome, menos: proposta.menos, datas: proposta.datas }, 'item_estoque', p.item, loja.id));
    return { id, datas: proposta.datas, menos: proposta.menos, repetida: false };
  }

  /** "Deixar assim" e "Voltar como era", também da que já tinha ficado. Outra pessoa decidiu antes: a tela recebe o aviso e relê. */
  async decidir(u: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<{ fim: 'ficou' | 'voltou'; repetida: boolean }> {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(DecidirDto, corpo);
    const lojas = UUID.test(id) ? await exigirLojas(this.db, u, unidade) : [];
    const r = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [m] = linhas(
          await tx.execute(sql`
            select m.situacao, m.versao, m.unidade_id::text as loja, m.item_id::text as item, i.nome from lixo_mudanca m join item_estoque i on i.id = m.item_id and i.tenant_id = m.tenant_id
             where m.id = ${UUID.test(id) ? id : null}::uuid and m.tenant_id = ${u.tenantId}::uuid and m.tipo = 'teste' for update of m`),
        );
        if (!m || !lojas.some((l) => l.id === m.loja)) throw naoAchei('Mudança não encontrada.', 'NAO_ENCONTRADA');
        if (m.situacao === p.fim) return { repetida: true as const };
        if (Number(m.versao) !== p.versao || m.situacao === 'voltou') throw conflito('Alguém já decidiu esta mudança. Atualize e confira como ficou.', 'JA_DECIDIDA', { situacao: m.situacao });
        await tx.execute(sql`update lixo_mudanca set situacao = ${p.fim}, versao = versao + 1, updated_at = clock_timestamp() where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        return { repetida: false as const, nome: m.nome as string, item: m.item as string, loja: m.loja as string };
      }),
    );
    if (!r.repetida) await this.auditoria.registrar(naAuditoria(u, p.fim === 'ficou' ? 'deixou_fazendo_menos' : 'voltou_a_quantidade', { item: r.nome }, 'item_estoque', r.item, r.loja));
    return { fim: p.fim, repetida: r.repetida };
  }

  /** "Já sei o motivo": o item sai do cartão e dos avisos por 30 dias. O texto é da loja, e nunca vai à conversa. */
  async seiOMotivo(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ ate: string }> {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(SeiOMotivoDto, corpo);
    const texto = p.texto.trim().replace(/\s+/g, ' ');
    if (texto.length < 3) throw recusa('Conte em poucas palavras o que aconteceu.', 'CORPO_INVALIDO');
    const loja = await this.daPessoa(u, unidade, p.loja);
    const { linha } = await this.lixo.doItem(u.tenantId, loja, p.item, agora);
    if (!linha.repete) throw conflito('Este produto não se repete mais: não há aviso para parar.', 'NAO_SE_REPETE');
    const { dia: hoje } = hojeNaLoja(loja, agora);
    const ate = somarDias(hoje, DIAS_DE_SILENCIO);
    await this.db.execute(sql`
      insert into lixo_mudanca as m (id, tenant_id, unidade_id, item_id, tipo, situacao, desde, ate, texto, por_id)
      values (${uuidDeChave('lixo_motivo', loja.id, p.item, hoje)}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${p.item}::uuid, 'motivo', 'sabe', ${hoje}::date, ${ate}::date, ${texto}, ${u.colaboradorId ?? null}::uuid)
      on conflict (id) do update set texto = excluded.texto, por_id = excluded.por_id, versao = m.versao + 1, updated_at = clock_timestamp()`);
    await this.auditoria.registrar(naAuditoria(u, 'disse_o_motivo_do_lixo', { item: linha.nome, ate }, 'item_estoque', p.item, loja.id));
    return { ate };
  }

  /**
   * "Usar primeiro": o lote marcado e o recado na tela da cozinha, na nuvem e na loja. Dois toques, um recado. O que já venceu não se usa. A marca
   * sai sozinha quando o lote acaba ou vence.
   */
  async usarPrimeiro(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ vale: boolean; avisou: boolean; repetida: boolean }> {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(UsarPrimeiroDto, corpo);
    const loja = await this.daPessoa(u, unidade, p.loja);
    const { dia: hoje } = agoraNaLoja(loja.fuso, agora);
    const lote = (await lerLotes(this.db, u.tenantId, loja)).find((l) => l.id === p.lote);
    if (!lote && p.vale) throw conflito('Este lote já acabou.', 'LOTE_ACABOU');
    if (lote?.validade && lote.validade < hoje && p.vale) throw recusa(`Este lote de ${lote.nome} já venceu. Passou da data da etiqueta, vai para o lixo.`, 'VENCIDO');
    if (p.vale && p.naoPreparar && !(await lerItens(this.db, u.tenantId, loja)).some((i) => i.id === lote!.item)) throw recusa('A loja não prepara este produto: não há o que parar de preparar.', 'NAO_PREPARA');
    const mudou = linhas(
      lote
        ? await this.db.execute(sql`
            insert into lote_primeiro as x (id, tenant_id, unidade_id, item_id, nao_preparar, vale, pedido_por_id)
            values (${lote.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${lote.item}::uuid, ${p.naoPreparar}, ${p.vale}, ${u.colaboradorId ?? null}::uuid)
            on conflict (id) do update
               set nao_preparar = excluded.nao_preparar, vale = excluded.vale, pedido_por_id = excluded.pedido_por_id, updated_at = clock_timestamp()
             where x.vale is distinct from excluded.vale or x.nao_preparar is distinct from excluded.nao_preparar
            returning id`)
        : await this.db.execute(sql`
            update lote_primeiro set vale = false, updated_at = clock_timestamp() where id = ${p.lote}::uuid and tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and vale returning id`),
    );
    if (!mudou.length) return { vale: p.vale, avisou: p.vale, repetida: true };
    const avisou = p.vale ? await this.avisarACozinha(u, loja, lote!, p.naoPreparar) : false;
    await this.auditoria.registrar(
      naAuditoria(u, p.vale ? 'mandou_usar_o_lote_primeiro' : 'voltou_atras_no_lote_primeiro', { item: lote?.nome ?? null, codigo: lote?.codigo ?? null, naoPreparar: p.vale && p.naoPreparar }, 'lote', p.lote, loja.id),
    );
    return { vale: p.vale, avisou, repetida: false };
  }

  /** O recado fica na tela da cozinha até o "Ciente". Se não sair, a tela diz: a marca já está gravada, e a pessoa avisa de viva voz. */
  private async avisarACozinha(u: AuthUser, loja: Loja, lote: { id: string; nome: string; unidade: string; codigo: string | null; validade: string | null; resta: number }, naoPreparar: boolean): Promise<boolean> {
    try {
      const { situacao } = await this.avisos.guardarEMostrar(
        {
          tenantId: u.tenantId, unidadeId: loja.id, tipo: 'loja', origem: 'Usar primeiro', titulo: `Use primeiro: ${lote.nome}`, prioridade: 'media', fica: true, naLoja: true, ref: lote.id,
          detalhe: [
            `${lote.codigo ? `Lote ${lote.codigo}. ` : ''}Restam ${quanto(lote.resta, lote.unidade)}${lote.validade ? `, até ${diaCurto(lote.validade)}` : ''}.`, ...(naoPreparar ? ['Não preparar mais enquanto ele não acabar.'] : []),
          ].join(' '),
        },
        { soGravado: true },
      );
      return situacao !== 'sem_gravar';
    } catch (e) {
      this.log.error(`o recado do lote à cozinha não saiu: ${semOsDados(e)}`);
      return false;
    }
  }

  private async daPessoa(u: AuthUser, unidade: string | null, id: string): Promise<Loja> {
    const loja = (await exigirLojas(this.db, u, unidade)).find((l) => l.id === id);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    return loja;
  }
  private naVez<T>(lojaId: string, fn: (tx: Executor) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lixo:${lojaId}`}), 0)`);
        return fn(tx);
      }),
    );
  }
}

/** As datas de um teste que já existe: a mesma do começo ao fim, de semana em semana. */
function datasDoTeste(desde: string, ate: string | null): string[] {
  const datas = [desde];
  while (ate && datas[datas.length - 1] < ate) datas.push(somarDias(datas[datas.length - 1], 7));
  return datas;
}
