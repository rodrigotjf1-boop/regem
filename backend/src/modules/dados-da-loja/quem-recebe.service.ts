import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { chaveDoCaso } from '../mister/mister-avisos-dos-casos';
import { ehAvisoObrigatorio } from '../mister/mister-travas';
import { gerenciaRecebe, misterAvisa, presidenteRecebe, regraDaEmpresa } from '../mister/presidente-recebe';
import { ModuloService } from '../modulo/modulo.service';
import { NIVEL, todaAEquipe } from './cameras-lidas';
import type { ComoSabe } from './caso.frases';
import type { CasoLido } from './caso-lido';
import { ehPresidente, linhas, semTabela } from './dados.comum';

/** O aviso do Mister sai mesmo? `true` = alguém recebe a mensagem em até um minuto (o da gerência, na hora). */
export interface ComOAviso { avisa?: boolean }
/**
 * Como um aviso está agora, para os Ajustes: a pessoa não desliga (`sempre`), ligado, ligado mas sem ninguém que receba, ou desligado. Nulo: não deu para
 * ler, e a tela só diz onde se vê.
 */
export type ComoAvisa = 'sempre' | 'ligado' | 'ninguem' | 'desligado' | null;
export interface AvisosNosAjustes { caso: ComoAvisa; copia: ComoAvisa }

/**
 * A VERDADE SOBRE O AVISO: quem fez a parte da loja, e quem tocou em "Lembrar", fica sabendo se a mensagem sai pelo Mister ou se o outro só vai
 * ver na tela. É a mesma régua da entrega. Sem conseguir ler, `false`: a tela não promete o que não sabe. Sempre depois da gravação, e fora dela.
 *
 * Nada do Mister importa este módulo de volta: ele lê só as regras puras e o banco.
 */
@Injectable()
export class QuemRecebeService {
  private readonly log = new Logger('DadosDaLoja');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly modulos?: ModuloService,
  ) {}

  /** A gerência da loja recebe o "Lembrar"? */
  gerencia(tenantId: string, lojaId: string | null): Promise<boolean> {
    return this.ler(() => gerenciaRecebe(this.db, this.modulos, tenantId, lojaId, 'dados_parte_da_loja'), false);
  }

  /** Quem abre um caso fica sabendo antes: o Mister avisa o presidente? Nulo: quem abre é ele. */
  async doCaso(u: AuthUser, lojaId: string | null): Promise<boolean | null> {
    return ehPresidente(u) ? null : this.ler(() => presidenteRecebe(this.db, this.modulos, u.tenantId, lojaId, 'dados_caso'), false);
  }

  /** O presidente já sabe deste caso? Só pela mensagem ENTREGUE: a segurada pela pausa, pelo teto ou pelo silêncio não conta. Ou porque foi ele que abriu. */
  presidenteSabe(c: Pick<CasoLido, 'tenantId' | 'id' | 'criadoPor'>): Promise<ComoSabe | null> {
    return this.ler<ComoSabe | null>(async () => {
      const [l] = linhas(
        await this.db.execute(sql`
          select exists (select 1 from ${todaAEquipe(c.tenantId)} and c.id = ${c.criadoPor}::uuid and ${NIVEL} = 'presidente') as abriu,
                 exists (select 1 from mister_aviso a cross join lateral jsonb_array_elements(a.entregas) e
                          where a.tenant_id = ${c.tenantId}::uuid and a.tipo = 'dados_caso' and a.chave = ${chaveDoCaso(c.id, 'avisar')}
                            and e ->> 'destino' = 'presidente' and e ->> 'ok' = 'true') as recebeu`),
      );
      return l?.abriu ? 'abriu' : l?.recebeu ? 'recebeu' : null;
    }, null);
  }

  /** O aviso de um caso e o da cópia de segurança parada (o que o vigia do servidor da loja já manda), como estão na empresa agora. */
  nosAjustes(tenantId: string): Promise<AvisosNosAjustes> {
    return this.ler<AvisosNosAjustes>(async () => {
      if (!(await misterAvisa(this.modulos, tenantId, null))) return { caso: 'desligado', copia: 'desligado' };
      const [doCaso, daCopia] = [await regraDaEmpresa(this.db, tenantId, 'dados_caso'), await regraDaEmpresa(this.db, tenantId, 'servidor_tecnico')];
      const recebe = doCaso.ligado && (await presidenteRecebe(this.db, this.modulos, tenantId, null, 'dados_caso'));
      return {
        caso: recebe ? (ehAvisoObrigatorio('dados_caso') ? 'sempre' : 'ligado') : doCaso.ligado ? 'ninguem' : 'desligado',
        copia: daCopia.ligado ? 'ligado' : 'desligado',
      };
    }, { caso: null, copia: null });
  }

  /** A loja fez a parte dela. Quem não é o presidente leva a resposta com "ele recebe o aviso?"; o presidente já está olhando. */
  async daParteFeita<T extends object>(u: AuthUser, lojaId: string | null, feito: T): Promise<T & ComOAviso> {
    if (ehPresidente(u)) return feito;
    return { ...feito, avisa: await this.ler(() => presidenteRecebe(this.db, this.modulos, u.tenantId, lojaId, 'dados_pedido_pronto'), false) };
  }

  private async ler<T>(f: () => Promise<T>, senao: T): Promise<T> {
    try {
      return await f();
    } catch (e: any) {
      if (!semTabela(e)) this.log.warn(`não deu para ver quem recebe o aviso dos dados da loja (${e?.code ?? e?.cause?.code ?? 'erro'})`);
      return senao;
    }
  }
}
