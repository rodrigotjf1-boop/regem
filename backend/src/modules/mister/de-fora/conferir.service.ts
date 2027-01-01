import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { linhas, listaPg, lojasDaEmpresa, type Executor, type Loja } from '../../compras-prontas/compras-prontas.comum';
import { envioParaTela } from '../../orzuni/envios-do-alvo';
import { ABERTA, fechar, fecharSemAcesso, lerLinhas, type Linha } from './banco';
import { TIPOS_DE_FORA, type TipoDeFora } from './catalogo';
import { avisadosPelaGestao, horaDeDizer, jaAvisada, jaSeCuida, jaSeSabe, oAparelho, oQueSeSabe, refDoAparelho, type OQueSeSabe } from './o-que-o-regem-sabe';

// O QUE O REGEM CONFERE SOZINHO, a cada minuto, das sugestões abertas. Não avisa ninguém: diz quais estão prontas para virar aviso.
//
//  • A que perdeu o acesso, a que venceu e a que o Regem já sabia fecham caladas.
//  • As da mesma loja e do mesmo tipo entram juntas num GRUPO, que é um aviso só: espera-se um pouco as que vêm atrás, e entre um aviso e outro da mesma
//    loja e tipo passa pelo menos uma hora. O aparelho que liga e desliga não avisa a cada vez.
//  • O item de que a Gestão do catálogo já avisou espera calado enquanto o aviso dela estiver aberto: um assunto, um aviso.
//  • A religada que o iFood respondeu depois do toque fecha com a resposta dele.

const MIN = 60_000;
/** As que chegam em sequência entram no mesmo aviso, e a que se resolve logo não incomoda ninguém. */
export const ESPERA_AS_OUTRAS_MS = 5 * MIN;
export const ENTRE_UM_AVISO_E_OUTRO_MS = 60 * MIN;
/** A fila do iFood desiste em 24 horas. Depois disto, sem resposta nenhuma, ela não vem mais. */
const HORAS_SEM_RESPOSTA = 25;
/** O conserto foi dado como feito, e o outro sistema ainda vê o aparelho parado. */
const DEPOIS_DO_CONSERTO_MIN = 15;
export const DIAS_GUARDADA = 90;

export type NaFila = 'esperando' | 'confirmou' | 'recusou' | 'nao_respondeu';
/** Quem tocou ainda pode estar esperando a resposta na hora: até aqui, quem fecha é o toque. */
const DO_TOQUE_S = 60;
/** O que a fila do iFood respondeu de cada pedida, desde que foi pedida. `haMaisDeS`: só as pedidas há mais que isto. */
export async function oQueAFilaDiz(ex: Executor, ids: readonly string[], haMaisDeS = 0): Promise<Map<string, NaFila>> {
  if (!ids.length) return new Map();
  const lidas = linhas(
    await ex.execute(sql`
      select s.id::text as sugestao, s.pedida_em < now() - make_interval(hours => ${HORAS_SEM_RESPOSTA}::int) as velha, e.id is not null as tem,
             e.tipo, e.situacao, e.resultado, e.resposta, e.tentativas, e.unidade_id, e.marcado_em as quando
        from sugestao_de_fora s
        left join orzuni_envio e on e.tenant_id = s.tenant_id and e.unidade_id = s.unidade_id and e.tipo = 'status_item' and e.ref_id = (s.conteudo->>'produtoId')::uuid and e.marcado_em >= s.pedida_em
       where s.id = any(${listaPg(ids)}::uuid[]) and s.pedida_em <= now() - make_interval(secs => ${haMaisDeS}::int)`),
  );
  const diz = (l: any): NaFila => {
    if (!l.tem) return l.velha ? 'nao_respondeu' : 'esperando';
    const { situacao } = envioParaTela(l);
    if (situacao === 'na_fila' || situacao === 'enviando') return 'esperando';
    return situacao === 'aplicado' || situacao === 'sem_mudanca' ? 'confirmou' : situacao === 'desistiu' ? 'nao_respondeu' : 'recusou';
  };
  return new Map(lidas.map((l) => [String(l.sugestao), diz(l)]));
}
/** Fecha as que já têm resposta. `depois`: a pessoa já tinha recebido a resposta do toque, e a recusa ainda precisa ser dita. */
export async function fecharAsRespondidas(ex: Executor, ids: readonly string[], respostas: ReadonlyMap<string, NaFila>, depois: boolean, agora: Date): Promise<void> {
  const com = (r: NaFila): string[] => ids.filter((id) => respostas.get(id) === r);
  await fechar(ex, com('confirmou'), { situacao: 'feita' }, agora);
  await fechar(ex, com('recusou'), { situacao: 'nao_deu', motivo: depois ? 'ifood_recusou_depois' : 'ifood_recusou' }, agora);
  await fechar(ex, com('nao_respondeu'), { situacao: 'nao_deu', motivo: 'ifood_nao_respondeu' }, agora);
}

const pedidaReligar = (l: Linha): boolean => l.pedidaEm !== null && l.efeito === 'religar_no_ifood';
const pedidaManutencao = (l: Linha): boolean => l.pedidaEm !== null && l.efeito === 'pedir_manutencao';

@Injectable()
export class ConferirSugestoesService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** As que não valem mais fecham de uma vez, em todas as empresas. Depois, as empresas com alguma aberta. `soDaEmpresa`: só para os testes (V32). */
  async asEmpresas(agora: Date, soDaEmpresa?: string): Promise<string[]> {
    const so = soDaEmpresa ? sql`and s.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    await repetirNoImpasse(() => fecharSemAcesso(this.db, soDaEmpresa));
    // A que foi pedida ao iFood espera a resposta dele, com o prazo passado ou não.
    await repetirNoImpasse(async () => {
      await this.db.execute(sql`
        update sugestao_de_fora s set situacao = 'vencida', fechada_em = ${agora.toISOString()}::timestamptz, mexida_em = ${agora.toISOString()}::timestamptz
         where s.situacao = 'aberta' and s.vence_em <= ${agora.toISOString()}::timestamptz and (s.pedida_em is null or s.efeito is distinct from 'religar_no_ifood') ${so}`);
    });
    return linhas(await this.db.execute(sql`select distinct s.tenant_id::text as id from sugestao_de_fora s where s.situacao = 'aberta' ${so} order by 1`)).map((l) => String(l.id));
  }

  /** Uma empresa, uma loja por vez. Cada loja é uma transação curta, e só ela espera outra conferência da mesma loja. */
  async daEmpresa(tenantId: string, agora: Date): Promise<void> {
    const lojas: (Loja | null)[] = [null, ...(await lojasDaEmpresa(this.db, tenantId))];
    const comAberta = new Set(
      linhas(await this.db.execute(sql`select distinct s.unidade_id::text as id from sugestao_de_fora s where s.tenant_id = ${tenantId}::uuid and s.situacao = 'aberta'`)).map((l) => (l.id === null ? '' : String(l.id))),
    );
    for (const loja of lojas.filter((l) => comAberta.has(l?.id ?? ''))) {
      await repetirNoImpasse(() =>
        this.db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sugestao-de-fora:loja:${tenantId}:${loja?.id ?? ''}`}), 0)`);
          await this.daLoja(tx, tenantId, loja, agora);
        }),
      );
    }
  }

  private async daLoja(tx: Executor, tenantId: string, loja: Loja | null, agora: Date): Promise<void> {
    const lojaId = loja?.id ?? null;
    const abertas = await lerLinhas(tx, sql`s.tenant_id = ${tenantId}::uuid and s.unidade_id is not distinct from ${lojaId}::uuid and s.situacao = 'aberta'`, true);
    const pedidas = abertas.filter(pedidaReligar).map((l) => l.id);
    await fecharAsRespondidas(tx, pedidas, await oQueAFilaDiz(tx, pedidas, DO_TOQUE_S), true, agora);

    const sabe = await oQueSeSabe(tx, tenantId, lojaId, abertas, agora);
    await this.soltarOConserto(tx, tenantId, abertas.filter((l) => pedidaManutencao(l) && !jaSeCuida(l, sabe)), agora);
    const livres = abertas.filter((l) => l.pedidaEm === null);
    const sabidas = livres.filter((l) => jaSeSabe(l, sabe));
    await fechar(tx, sabidas.map((l) => l.id), { situacao: 'encerrada', motivo: 'ja_se_sabia' }, agora);
    const semAviso = livres.filter((l) => !l.grupo && !sabidas.includes(l) && !jaSeCuida(l, sabe) && Date.parse(l.venceEm) > agora.getTime());
    const avisados = await avisadosPelaGestao(tx, tenantId, lojaId, semAviso);
    const novas = semAviso.filter((l) => !jaAvisada(l, avisados));
    for (const tipo of TIPOS_DE_FORA) await this.agrupar(tx, tenantId, loja, tipo, novas.filter((l) => l.tipo === tipo), sabe, agora);
  }

  private async agrupar(tx: Executor, tenantId: string, loja: Loja | null, tipo: TipoDeFora, novas: readonly Linha[], sabe: OQueSeSabe, agora: Date): Promise<void> {
    if (!novas.length || !horaDeDizer(tipo, sabe, loja?.fuso ?? null, agora)) return;
    if (Math.min(...novas.map((l) => Date.parse(l.abertaEm))) > agora.getTime() - ESPERA_AS_OUTRAS_MS) return;
    const [u] = linhas(
      await tx.execute(sql`
        select exists (select 1 from sugestao_de_fora s
                        where s.tenant_id = ${tenantId}::uuid and s.unidade_id is not distinct from ${loja?.id ?? null}::uuid and s.tipo = ${tipo}
                          and s.agrupada_em > ${new Date(agora.getTime() - ENTRE_UM_AVISO_E_OUTRO_MS).toISOString()}::timestamptz) as agora_ha_pouco`),
    );
    if (u.agora_ha_pouco) return;
    await tx.execute(sql`
      update sugestao_de_fora s set grupo = ${randomUUID()}::uuid, agrupada_em = ${agora.toISOString()}::timestamptz
       where s.id = any(${listaPg(novas.map((l) => l.id))}::uuid[]) and s.situacao = 'aberta' and s.grupo is null`);
  }

  /** O pedido de manutenção acabou e o aparelho continua parado: volta a ser novidade. Também o que ficou marcado sem o pedido ter nascido. */
  private async soltarOConserto(tx: Executor, tenantId: string, semPedido: readonly Linha[], agora: Date): Promise<void> {
    for (const l of semPedido) {
      const [u] = linhas(
        await tx.execute(sql`
          select max(extract(epoch from coalesce(p.resolvido_em, p.updated_at)) * 1000)::float8 as em from pedido_manutencao p
           where p.tenant_id = ${tenantId}::uuid and p.unidade_id = ${l.lojaId}::uuid and lower(regexp_replace(btrim(coalesce(p.equipamento_ref, '')), '\\s+', ' ', 'g')) = ${refDoAparelho(oAparelho(l))}`),
      );
      const fim = Math.max(Number(u?.em ?? 0), Date.parse(l.pedidaEm!)) + DEPOIS_DO_CONSERTO_MIN * MIN;
      if (Date.parse(l.lidoEm) <= fim || agora.getTime() <= fim) continue;
      await tx.execute(sql`update sugestao_de_fora s set pedida_em = null, pedida_por = null, efeito = null, grupo = null where s.id = ${l.id}::uuid and s.situacao = 'aberta'`);
    }
  }

  /** O que se guarda: 90 dias depois de fechada, e as contagens das recusas pelo mesmo tempo. */
  async limpar(agora: Date, soDaEmpresa?: string): Promise<number> {
    const r: any = await this.db.execute(sql`
      delete from sugestao_de_fora s where s.fechada_em < ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_GUARDADA}::int) ${soDaEmpresa ? sql`and s.tenant_id = ${soDaEmpresa}::uuid` : sql``}`);
    if (!soDaEmpresa) await this.db.execute(sql`delete from sugestao_de_fora_recusa where ultima_em < ${agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_GUARDADA}::int)`);
    return Number(r?.rowCount ?? 0);
  }
}

/** As abertas, no prazo, que já têm grupo: o que se avisa. */
export const PRONTAS = (agora: Date) => sql`${ABERTA(agora)} and s.grupo is not null and s.pedida_em is null`;
