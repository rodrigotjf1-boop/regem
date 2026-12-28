import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { CasoInteiro, CasoLido, NAO_MUDA_O_CASO, PassosFeitos, TipoDoEventoDoCaso, casoInteiro, oQueTem } from './caso-lido';
import { AcaoDoCaso, QuemOlha, acoesDoCaso, podeOPasso } from './caso.frases';
import { abreOsAparelhos } from './caso-alcance';
import { TEXTOS, conflito, ehPresidente, linhas, nomeDoAutor, proibido, type Executor } from './dados.comum';
import { PassoId, passosDoCaso } from './vazamento.regras';
import { AcaoNaTrilha, Guardado, VezDoPedidoService, oGuardado } from './vez-do-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface EventoNovo { tipo: TipoDoEventoDoCaso; detalhe?: Record<string, unknown> }

/** Quem está pedindo, para saber que passos são dele. */
export const quemOlha = (u: AuthUser): QuemOlha => ({ eu: u.colaboradorId, presidente: ehPresidente(u), desliga: abreOsAparelhos(u) });

/**
 * A VEZ DO CASO: o que toda escrita do caso de vazamento divide, na mesma ordem da do pedido (`vez-do-pedido.service.ts`): segura a linha, acha a
 * repetição do próprio toque, confere a versão que a pessoa viu (V141), confere se cabe (a mesma conta que a tela mostrou) e só então grava, com
 * o evento e a trilha na mesma transação. Rede nenhuma aqui dentro (V167).
 */
@Injectable()
export class VezDoCasoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
  ) {}

  naVez<T>(u: AuthUser, unidade: string | null, id: string, agora: Date, fn: (tx: any, x: CasoInteiro) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() => this.db.transaction(async (tx: any) => fn(tx, await casoInteiro(tx, u, unidade, id, agora, { travar: true }))));
  }

  /** O mesmo, sem transação: o que dá para recusar antes do PIN, da rede e do efeito de outro serviço. */
  olhar(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<CasoInteiro> {
    return casoInteiro(this.db, u, unidade, id, agora);
  }

  conferirVersao(x: CasoInteiro, versao: number): void {
    if (x.c.versao !== versao) throw conflito(TEXTOS.casoMudou, 'MUDOU', { versao: x.c.versao });
  }

  /** Isto cabe no caso, agora? É a mesma lista que a tela mostrou (V74). */
  conferirAcao(x: CasoInteiro, acao: AcaoDoCaso): void {
    if (!acoesDoCaso(x.c, x.envios).includes(acao)) throw conflito(TEXTOS.casoNaoCabe, 'NAO_CABE');
  }

  /** O passo é deste caso, é desta pessoa e ainda falta? */
  conferirPasso(x: CasoInteiro, u: AuthUser, passo: PassoId): void {
    if (!passosDoCaso(oQueTem(x.c)).some((p) => p.id === passo)) throw conflito(TEXTOS.casoNaoCabe, 'NAO_CABE');
    if (!podeOPasso(x.c, quemOlha(u), passo)) throw passo === 'sessoes' ? proibido(TEXTOS.passoComOPresidente, 'COM_O_PRESIDENTE') : proibido(TEXTOS.passoDosAparelhos, 'SEM_APARELHOS');
    if (x.feitos[passo as keyof PassosFeitos]) throw conflito(TEXTOS.passoJaFeito, 'JA_FEITO');
  }

  /**
   * É o mesmo toque de novo? O caso está uma versão à frente da que a pessoa viu, e a última mudança é a dela, com a mesma escolha: a primeira
   * resposta se perdeu no caminho, e a segunda recebe o que já foi feito (V149).
   */
  jaFoi(x: CasoInteiro, u: { colaboradorId: string }, versao: number, tipo: TipoDoEventoDoCaso, igual: (d: Record<string, any>) => boolean = () => true): boolean {
    if (x.c.versao !== versao + 1) return false;
    const e = x.eventos.filter((y) => !NAO_MUDA_O_CASO.has(y.tipo)).pop();
    return !!e && e.tipo === tipo && e.porId === u.colaboradorId && igual(e.detalhe);
  }

  /** A repetição devolve como está; a versão velha, 409. Nulo: é a vez deste toque. */
  repetiu(x: CasoInteiro, u: { colaboradorId: string }, versao: number, tipo: TipoDoEventoDoCaso, igual?: (d: Record<string, any>) => boolean): Guardado | null {
    if (this.jaFoi(x, u, versao, tipo, igual)) return oGuardado(x.c);
    this.conferirVersao(x, versao);
    return null;
  }

  /** Muda as colunas e sobe a versão; os eventos e a trilha vão juntos. O detalhe da trilha nunca leva nome, motivo nem texto. */
  async mudar(tx: any, c: CasoLido, u: AuthUser, campos: readonly SQL[], eventos: readonly EventoNovo[], acao: AcaoNaTrilha, detalhe: Record<string, unknown> = {}): Promise<Guardado> {
    const [l] = linhas(
      await tx.execute(sql`
        update dados_caso set ${sql.join([...campos, sql`versao = versao + 1`, sql`atualizado_em = now()`], sql`, `)}
         where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid returning versao`),
    );
    for (const e of eventos) await this.anotar(tx, c, u, e);
    await this.trilha(tx, c, u, acao, detalhe);
    return { id: c.id, numero: c.numero, versao: Number(l.versao) };
  }

  /** Uma linha em "O que aconteceu". Só acréscimo: correção é linha nova. */
  async anotar(ex: Executor, c: Pick<CasoLido, 'id' | 'tenantId'>, u: AuthUser, e: EventoNovo): Promise<void> {
    await ex.execute(sql`
      insert into dados_caso_evento (tenant_id, caso_id, tipo, por_id, por_nome, detalhe)
      values (${c.tenantId}::uuid, ${c.id}::uuid, ${e.tipo}, ${u.colaboradorId}::uuid, ${nomeDoAutor(u)}, ${JSON.stringify(e.detalhe ?? {})}::jsonb)`);
  }

  trilha(tx: any, c: Pick<CasoLido, 'id' | 'numero' | 'lojaId'>, u: AuthUser, acao: AcaoNaTrilha, detalhe: Record<string, unknown> = {}): Promise<void> {
    return this.vez.trilhaDe(tx, u, acao, { tipo: 'dados_caso', id: c.id, lojaId: c.lojaId }, { numero: c.numero, ...detalhe });
  }
}
