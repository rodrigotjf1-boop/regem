import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { transacaoComDepois, type Depois } from '../../common/transacao-com-depois';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, listaPg, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { diaBr } from '../contas-a-pagar/contas.regras';
import { AgendaLeituraService, type GavetaDaAgenda } from './agenda-leitura.service';
import { pegarAVez, TEXTOS_DA_AGENDA } from './agenda.comum';
import { acoesDaObrigacao, idDaObrigacao, type Acao } from './agenda.regras';
import { BaseDaAgenda } from './base-da-agenda.service';
import { lerGuias, lerLinhas, type LinhaGravada } from './guias-da-agenda';
import { montarObrigacao, type Obrigacao } from './obrigacao-da-agenda';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A GRAVAÇÃO DA AGENDA — cada escrita na MESMA ordem:
//   1. a chave ligada e o papel;  2. o corpo pela porta (`lerPelaPorta`);  3. a obrigação que a pessoa vê;
//   4. já está como ela pediu? devolve o que está feito (V149);  5. dá para fazer agora, e é a obrigação que ela viu?;
//   6. o PIN, quando pede;  7. a transação: uma por vez na empresa, a linha travada, 4 e 5 de novo, e só então grava.
// O PIN vem depois de tudo o que já impede: a tentativa não se gasta à toa. Nenhuma escrita daqui paga nada.

/** A obrigação como está AGORA, com a linha dela travada até o fim da transação. */
export type Travada = Obrigacao & { linha: LinhaGravada };

export type Mexida<T> = {
  /** Já está do jeito pedido: um segundo toque, ou outra pessoa fez o mesmo. */
  jaEsta: (o: Obrigacao) => boolean;
  /** Tudo o que impede, com a recusa. Roda antes do PIN e, outra vez, com a linha travada. */
  pode: (o: Obrigacao) => void;
  /** O PIN, e o que mais se faz antes de abrir a transação. */
  antes?: (o: Obrigacao) => Promise<void>;
  gravar: (tx: DrizzleDB, o: Travada, depois: Depois) => Promise<T>;
};

/** A resposta de toda escrita numa obrigação: a gaveta como ficou. Nula: ela saiu da agenda. */
export type SaidaDaAgenda = { ok: true; /** O mesmo pedido outra vez: nada foi feito de novo. */ repetido?: true; obrigacao: GavetaDaAgenda | null };

/** Na ordem em que vieram. A linha nasce quando há o que gravar, com a versão "0" (`criado_em = updated_at`); quem chama pegou a vez da empresa. */
export async function travarVarias(tx: DrizzleDB, tenantId: string, L: readonly Obrigacao[]): Promise<Travada[]> {
  await tx.execute(sql`
    insert into obrigacao (tenant_id, unidade_id, tipo, competencia, lugar, criado_em, updated_at)
    select ${tenantId}::uuid, x.loja, x.tipo, x.competencia, x.lugar, now(), now()
      from unnest(${listaPg(L.map((o) => o.lojaId ?? 'NULL'))}::uuid[], ${listaPg(L.map((o) => o.tipo))}::text[], ${listaPg(L.map((o) => o.competencia))}::text[],
                  ${listaPg(L.map((o) => o.lugar))}::text[]) as x(loja, tipo, competencia, lugar)
    on conflict (tenant_id, tipo, competencia, lugar) do nothing`);
  const linhas = await lerLinhas(tx, tenantId, { estas: L, travar: true });
  const guias = await lerGuias(tx, tenantId, { obrigacoes: linhas.map((l) => l.id) });
  const porId = new Map(linhas.map((l) => [idDaObrigacao(l), l]));
  return L.map((o) => {
    const linha = porId.get(o.id) as LinhaGravada;
    return montarObrigacao(o, linha, guias.filter((g) => g.obrigacaoId === linha.id)) as Travada;
  });
}
export const travar = async (tx: DrizzleDB, tenantId: string, o: Obrigacao): Promise<Travada> => (await travarVarias(tx, tenantId, [o]))[0];

/** O que muda numa guia dela muda a obrigação: quem estava com a gaveta aberta grava pela versão de agora, ou recebe o 409. */
export async function tocar(tx: DrizzleDB, tenantId: string, obrigacaoId: string): Promise<void> {
  await tx.execute(sql`update obrigacao set updated_at = clock_timestamp() where id = ${obrigacaoId}::uuid and tenant_id = ${tenantId}::uuid`);
}

export function exigirVersao(o: Obrigacao, versao: string): void {
  if ((o.linha?.versao ?? '0') !== versao) throw conflito(TEXTOS_DA_AGENDA.mudou, 'OBRIGACAO_MUDOU', { situacao: o.situacao });
}

/** Pela mesma função que mostra o botão. A recusa diz por que, e onde se faz. */
export function exigirAcao(o: Obrigacao, acao: Acao, presidente = true): void {
  if (acoesDaObrigacao(o, presidente).includes(acao)) return;
  const agoraNao = conflito('Isto não se faz nesta obrigação agora. Veja como ela está.', 'NAO_DA_AGORA', { situacao: o.situacao });
  if (!presidente) throw agoraNao;
  const nasContas = acao === 'perguntar' ? undefined : o.guias.find((g) => g.agora !== 'chegou');
  if (nasContas) throw conflito('A guia desta obrigação está em Contas a pagar. É lá que se dá baixa, se libera e se desfaz.', 'NAS_CONTAS', { contaId: nasContas.contaId ?? nasContas.tituloId });
  if (o.situacao === 'paga' || o.situacao === 'confirmada')
    throw conflito(`Esta obrigação já consta como paga${o.pagaEm ? ` em ${diaBr(o.pagaEm)}` : ''}. Para mudar, desfaça a baixa antes.`, 'JA_PAGA', { pagaEm: o.pagaEm });
  if (o.situacao === 'entregue') throw conflito(`${o.nome} já está entregue. Para mudar, tire o recibo antes.`, 'JA_ENTREGUE', { entregueEm: o.entregueEm });
  throw agoraNao;
}

@Injectable()
export class GravacaoDaAgenda {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
    private readonly leitura: AgendaLeituraService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Toda gravação da agenda passa por aqui: a vez da empresa é a primeira instrução, e o que não é do banco sai depois de confirmar. */
  naVez<T>(tenantId: string, fn: (tx: DrizzleDB, depois: Depois) => Promise<T>): Promise<T> {
    return transacaoComDepois(this.db, async (tx, depois) => {
      await pegarAVez(tx, tenantId);
      return fn(tx, depois);
    });
  }

  /** Os passos 3 a 7 de uma escrita numa obrigação só. Nulo: já estava como a pessoa pediu. */
  async fazer<T>(user: AuthUser, unidade: string | null, id: string, m: Mexida<T>): Promise<{ feito: T } | null> {
    const { o } = await this.base.achar(user, unidade, id);
    if (m.jaEsta(o)) return null;
    m.pode(o);
    await m.antes?.(o);
    return this.naVez(user.tenantId, async (tx, depois) => {
      const agora = await travar(tx, user.tenantId, o);
      if (m.jaEsta(agora)) return null;
      m.pode(agora);
      return { feito: await m.gravar(tx, agora, depois) };
    });
  }
  /** O mesmo, com a gaveta como ficou. */
  async mexer(user: AuthUser, unidade: string | null, id: string, m: Mexida<void>): Promise<SaidaDaAgenda> {
    const feito = await this.fazer(user, unidade, id, m);
    return this.saida(user, unidade, id, feito === null);
  }

  /** Como a obrigação ficou, lida depois de confirmar. */
  async saida(user: AuthUser, unidade: string | null, id: string, repetido = false): Promise<SaidaDaAgenda> {
    return { ok: true, ...(repetido ? { repetido: true as const } : {}), obrigacao: await this.gaveta(user, unidade, id) };
  }
  async gaveta(user: AuthUser, unidade: string | null, id: string): Promise<GavetaDaAgenda | null> {
    try {
      return await this.leitura.abrir(user, unidade, id);
    } catch (e: any) {
      // A regra não a tem mais, e a marca que a mantinha na lista acabou de sair: está feito, e não há gaveta para mostrar.
      if (e?.response?.code === 'OBRIGACAO_NAO_ENCONTRADA') return null;
      throw e;
    }
  }

  /** Quem fez o quê. Nenhum valor: a auditoria da empresa é lida também por quem não vê o imposto. */
  auditar(quem: QuemFaz, acao: string, o: { obrigacao?: Travada; detalhe?: Record<string, unknown> } = {}): Promise<unknown> {
    return this.auditoria.registrar({
      tenantId: quem.tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao: `agenda_${acao}`, unidadeId: o.obrigacao?.lojaId ?? undefined,
      ...(o.obrigacao ? { entidadeTipo: 'obrigacao', entidadeId: o.obrigacao.linha.id } : {}),
      detalhe: { ...(o.obrigacao ? { obrigacao: o.obrigacao.id } : {}), ...o.detalhe },
    });
  }
}

