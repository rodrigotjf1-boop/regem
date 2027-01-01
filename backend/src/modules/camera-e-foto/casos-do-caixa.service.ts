import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lojasVisiveis } from '../cozinha/cozinha.comum';
import {
  daJanela, deQualTurno, lerCancelados, lerCasos, lerIguais, lerNomes, lerOQueHouve, lerSangriasSemTipo, lerTurnosDasJanelas, lerTurnosFechados, semCruzar, type Cancelado, type CasoGravado, type TurnoLido,
} from './caixa.leitura';
import {
  DIAS_DO_CASO, foge, nomeDoCaixa, nomesDaEquipe, semExplicar, VERSAO_DA_REGRA, type LinhaDoCaso, type TipoDoCaso,
} from './contas-do-caixa';
import { instante, lerAjuste, linhas, listaPg, naVez, RelogioDaPeca, type Executor } from './foto.comum';
import { naHoraDela, type LojaNaFoto } from './fotos.leitura';
import { explicar } from './o-que-o-caixa-explica';

const [MINUTO, HORA, DIA] = [60_000, 3_600_000, 86_400_000];
/** O turno descansa 15 minutos antes da conta: o que o servidor da loja ainda está mandando chega nesse tempo. */
export const DESCANSO_DO_TURNO = 15 * MINUTO;
const DIAS_OLHADOS = 10;
const DIAS_DO_CASO_ABERTO = 30;
/** Depois do primeiro dia, a correção que chega atrasada é procurada duas vezes por dia. */
const DE_NOVO = 12 * HORA;
/** O caso que o próprio caixa explica fica um dia na lista antes de fechar. */
const FECHA_SOZINHO = DIA;

export const idDoCaso = (turnoId: string, tipo: TipoDoCaso): string => uuidDeChave('caixa-caso', turnoId, tipo);

interface Proposta {
  turno: TurnoLido;
  loja: LojaNaFoto;
  tipo: TipoDoCaso;
  iguais: number[];
  /** Vazia: o turno não fugiu do comum. */
  linhas: LinhaDoCaso[];
}
/** A comparação é pelo que está escrito, e não pela ordem em que o banco devolve os campos. */
const comoEsta = (L: readonly LinhaDoCaso[]): string => JSON.stringify(L.map((l) => [l.id, l.oque, l.em, l.hora, l.numero, l.nome, l.centavos, l.explica ? Object.entries(l.explica).sort(([a], [b]) => (a < b ? -1 : 1)) : null]));

/**
 * OS CASOS DO CAIXA (fase OL2): o turno que fechou com muito mais cancelamento do que o comum daquele dia da semana, ou com sangria sem o tipo dito. O caso
 * é uma fotografia: a hora, o pedido, o valor e o que o caixa explica, no fim do turno. A correção que chega depois refaz o que ainda está aberto; o que o
 * presidente já fechou, nunca. Quem estava no caixa não é lido, nem gravado.
 */
@Injectable()
export class CasosDoCaixaService {
  /** Quando cada turno foi olhado por último. Só poupa leitura: quem reinicia olha todos de novo, e chega aos mesmos casos. */
  private readonly olhados = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
  ) {}

  /** As empresas que ligaram a conferência. */
  async asEmpresas(soDaEmpresa?: string): Promise<string[]> {
    const so = soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``;
    return linhas(await this.db.execute(sql`select tenant_id::text as id from camera_foto_ajuste where caixa_ligado ${so} order by tenant_id`)).map((l) => String(l.id));
  }

  /** Olha os turnos que fecharam e grava os que fugiram do comum. Devolve quantos casos novos nasceram. */
  async avaliar(tenantId: string): Promise<number> {
    const agora = this.relogio.agora();
    const aj = await lerAjuste(this.db, tenantId);
    if (!aj.caixaLigado || aj.caixaLigadoEm === null) return 0;
    const lojas = new Map(naHoraDela(await lojasVisiveis(this.db, { tenantId, categoria: 'presidente' }, null), agora).map((l) => [l.id, l]));
    const abertos = new Map((await lerCasos(this.db, tenantId, sql`k.fechado_em is null and k.conversa is null and k.turno_fechado_em >= ${instante(agora - DIAS_DO_CASO_ABERTO * DIA)}`)).map((c) => [c.id, c]));
    const turnos = (await lerTurnosFechados(this.db, tenantId, Math.max(aj.caixaLigadoEm, agora - DIAS_OLHADOS * DIA), agora - DESCANSO_DO_TURNO, [...abertos.values()].map((c) => c.sessaoId))).filter(
      (t) => t.lojaId && lojas.has(t.lojaId) && t.fechadaEm !== null && this.precisaOlhar(t, agora),
    );
    const propostas = turnos.length ? await this.propor(tenantId, turnos, lojas, abertos, aj.aPartirDe) : [];
    const novos = await this.gravar(tenantId, propostas, lojas, agora);
    for (const t of turnos) this.olhados.set(t.id, agora);
    for (const [id, em] of this.olhados) if (em < agora - DIAS_DO_CASO_ABERTO * DIA) this.olhados.delete(id);
    return novos;
  }
  private precisaOlhar(t: TurnoLido, agora: number): boolean {
    const em = this.olhados.get(t.id);
    return em === undefined || agora - (t.fechadaEm ?? 0) < DIA || agora - em >= DE_NOVO;
  }

  private async propor(tenantId: string, turnos: readonly TurnoLido[], lojas: ReadonlyMap<string, LojaNaFoto>, abertos: ReadonlyMap<string, CasoGravado>, aPartirDe: number): Promise<Proposta[]> {
    const deles = await this.canceladosDe(tenantId, turnos);
    const sangrias = await lerSangriasSemTipo(this.db, tenantId, turnos.map((t) => t.id));
    const saida: Proposta[] = [];
    for (const turno of turnos) {
      const loja = lojas.get(turno.lojaId as string) as LojaNaFoto;
      const meus = deles.get(turno.id) ?? [];
      // O caso que já nasceu não some porque o ajuste subiu depois: some só se perdeu cancelamento.
      const minimo = Math.min(aPartirDe, abertos.get(idDoCaso(turno.id, 'cancela'))?.linhas.length ?? aPartirDe);
      const iguais = meus.length >= minimo ? await this.oComum(tenantId, turno, loja) : [];
      saida.push({ turno, loja, tipo: 'cancela', iguais, linhas: foge('cancela', meus.length, iguais, minimo) ? await this.asLinhas(tenantId, loja, meus) : [] });
      saida.push({
        turno, loja, tipo: 'sangria', iguais: [],
        linhas: sangrias.filter((s) => s.turnoId === turno.id).map((s) => ({
          id: s.id, oque: 'sangria', em: new Date(s.em).toISOString(), hora: loja.relogio.hora(s.em), numero: null, nome: null, centavos: s.centavos, explica: null, dita: null,
        })),
      });
    }
    return saida;
  }
  private async canceladosDe(tenantId: string, turnos: readonly TurnoLido[]): Promise<Map<string, Cancelado[]>> {
    const janelas = semCruzar(turnos.map(daJanela));
    const [abertosNaHora, cancelados] = [await lerTurnosDasJanelas(this.db, tenantId, janelas), await lerCancelados(this.db, tenantId, janelas)];
    const saida = new Map<string, Cancelado[]>();
    for (const c of cancelados) {
      const turno = deQualTurno(c, abertosNaHora);
      if (turno) saida.set(turno, [...(saida.get(turno) ?? []), c]);
    }
    return saida;
  }
  private async oComum(tenantId: string, turno: TurnoLido, loja: LojaNaFoto): Promise<number[]> {
    const iguais = await lerIguais(this.db, tenantId, turno, loja);
    const deles = await this.canceladosDe(tenantId, iguais);
    return iguais.map((t) => deles.get(t.id)?.length ?? 0);
  }
  private async asLinhas(tenantId: string, loja: LojaNaFoto, C: readonly Cancelado[]): Promise<LinhaDoCaso[]> {
    const { houve, itens } = await lerOQueHouve(this.db, tenantId, loja, C);
    const explica = explicar(C.map((c) => ({ id: c.id, oque: c.oque, em: c.em, comandaId: c.comandaId, itens: c.item ? [c.item] : (itens.get(c.id) ?? []), sistema: c.sistema, pedidoId: c.pedidoId })), houve);
    return [...C].sort((a, b) => a.em - b.em || (a.id < b.id ? -1 : 1)).map((c) => ({
      id: c.id, oque: c.oque, em: new Date(c.em).toISOString(), hora: loja.relogio.hora(c.em), numero: c.numero, nome: c.oque === 'item' ? c.nome : c.numero === null && c.mesa ? `Mesa ${c.mesa}` : null,
      centavos: c.centavos, explica: explica.get(c.id) ?? null, dita: null,
    }));
  }

  /** Tudo de uma empresa numa gravação só, na vez dela. O presidente que mexeu no meio vence: o caso que ele fechou não é refeito. */
  private async gravar(tenantId: string, P: readonly Proposta[], lojas: ReadonlyMap<string, LojaNaFoto>, agora: number): Promise<number> {
    const nomes = P.some((p) => p.linhas.length) ? nomesDaEquipe(await lerNomes(this.db, tenantId)) : new Set<string>();
    return naVez(this.db, 'caixa', tenantId, async (tx) => {
      if (!(await lerAjuste(tx, tenantId)).caixaLigado) return 0;
      const ids = P.map((p) => idDoCaso(p.turno.id, p.tipo));
      const gravados = new Map((await lerCasos(tx, tenantId, sql`k.id = any(${listaPg(ids)}::uuid[])`)).map((c) => [c.id, c]));
      let novos = 0;
      for (const [i, p] of P.entries()) {
        const antes = gravados.get(ids[i]);
        if (antes ? antes.fechadoEm !== null || antes.conversa : !p.linhas.length) continue;
        if (!antes) {
          await tx.execute(sql`
            insert into caixa_caso (id, tenant_id, unidade_id, sessao_id, tipo, caixa, dia, iguais, linhas, regra, turno_fechado_em, lido_em, total)
            values (${ids[i]}::uuid, ${tenantId}::uuid, ${p.loja.id}::uuid, ${p.turno.id}::uuid, ${p.tipo}, ${nomeDoCaixa(p.turno.terminal, p.turno.origem, nomes)}, ${p.loja.relogio.dia(p.turno.abertaEm)}::date,
                    ${JSON.stringify(p.iguais)}::jsonb, ${JSON.stringify(p.linhas)}::jsonb, ${VERSAO_DA_REGRA}, ${instante(p.turno.fechadaEm as number)}, ${instante(agora)}, ${p.linhas.length})
            on conflict do nothing`);
          novos++;
          continue;
        }
        const ditas = new Map(antes.linhas.flatMap((l) => (l.dita ? [[l.id, l.dita] as const] : [])));
        if (!p.linhas.length) {
          if (!ditas.size) await tx.execute(sql`delete from caixa_caso where id = ${antes.id}::uuid and tenant_id = ${tenantId}::uuid`);
          continue;
        }
        if (comoEsta(p.linhas) === comoEsta(antes.linhas) && JSON.stringify(p.iguais) === JSON.stringify(antes.iguais)) continue;
        await tx.execute(sql`
          update caixa_caso set linhas = ${JSON.stringify(p.linhas.map((l) => ({ ...l, dita: ditas.get(l.id) ?? null })))}::jsonb, iguais = ${JSON.stringify(p.iguais)}::jsonb, regra = ${VERSAO_DA_REGRA},
                 total = ${p.linhas.length}, versao = versao + 1, lido_em = ${instante(agora)}, updated_at = clock_timestamp()
           where id = ${antes.id}::uuid and tenant_id = ${tenantId}::uuid`);
      }
      await this.fecharOsProntos(tx, tenantId, lojas, agora);
      return novos;
    });
  }

  /** Fecha o que o próprio caixa explicou inteiro, um dia depois, e o "vou acompanhar" que chegou ao fim. */
  private async fecharOsProntos(tx: Executor, tenantId: string, lojas: ReadonlyMap<string, LojaNaFoto>, agora: number): Promise<void> {
    const prontos = (await lerCasos(tx, tenantId, sql`k.fechado_em is null`)).filter((c) => {
      const hoje = lojas.get(c.lojaId)?.hoje;
      if (c.conversa) return !!hoje && !!c.conversa.ate && c.conversa.ate < hoje;
      return !semExplicar(c).length && c.turnoFechadoEm <= agora - FECHA_SOZINHO;
    });
    if (prontos.length)
      await tx.execute(sql`
        update caixa_caso set fechado_em = ${instante(agora)}, versao = versao + 1, updated_at = clock_timestamp() where tenant_id = ${tenantId}::uuid and id = any(${listaPg(prontos.map((c) => c.id))}::uuid[])`);
  }

  /**
   * 90 dias depois de fechar (ou do turno, se ninguém fechou), o caso vira a contagem do mês: saem as linhas, o turno, o caixa, o dia e a conversa, e o id
   * deixa de sair do turno. Vale com a conferência ligada ou não. `soDaEmpresa`: só para os testes (V32).
   */
  async virarContagem(soDaEmpresa?: string): Promise<number> {
    const so = soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``;
    return this.db.transaction(async (tx) => {
      const ids = linhas(
        await tx.execute(sql`
          select id::text as id from caixa_caso where sessao_id is not null and coalesce(fechado_em, turno_fechado_em) < ${instante(this.relogio.agora() - DIAS_DO_CASO * DIA)} ${so} order by id for update`),
      ).map((l) => String(l.id));
      if (!ids.length) return 0;
      // O recorte sai antes: 90 dias é o máximo dele também, e ele aponta para o id que vai mudar (mig 667).
      await tx.execute(sql`delete from caixa_recorte where caso_id = any(${listaPg(ids)}::uuid[])`);
      await tx.execute(sql`
        update caixa_caso set id = gen_random_uuid(), sessao_id = null, caixa = '', dia = date_trunc('month', dia)::date, iguais = '[]'::jsonb, linhas = '[]'::jsonb, conversa = null, toques = '{}'::jsonb,
               turno_fechado_em = date_trunc('month', dia)::timestamptz, lido_em = date_trunc('month', dia)::timestamptz, criado_em = date_trunc('month', dia)::timestamptz,
               fechado_em = date_trunc('month', dia)::timestamptz, versao = versao + 1, updated_at = clock_timestamp()
         where id = any(${listaPg(ids)}::uuid[])`);
      return ids.length;
    });
  }
}
