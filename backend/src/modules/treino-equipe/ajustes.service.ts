import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lojaDaTela } from '../cozinha/cozinha.comum';
import { asLojasDe, conflito, ehPresidente, exigirPresidente, naVezDoSalao, quemFaz, type Executor, type LojaVista } from '../regras-do-salao/salao.comum';
import { lerConfig, type ConfigDoTreino } from './aulas.leitura';
import type { AjustesDoTreinoDto } from './dto/treino.dto';
import { anotarTreino, exigirTreino } from './treino.comum';

const CAMPOS = ['porSemana', 'porErro'] as const;
export interface AjustesDoTreinoNaTela extends ConfigDoTreino {
  loja: { id: string; nome: string };
  /** Com mais de uma, a tela mostra o seletor. */
  lojas: { id: string; nome: string }[];
  /** Só o presidente muda: o gerente vê os da loja dele. */
  podeMudar: boolean;
}

/** OS AJUSTES DOS TREINOS, um conjunto por loja. "Mandar fora do turno" e "Ver quem errou a pergunta" não são ajustes: valem sempre. */
@Injectable()
export class AjustesDoTreinoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, lojaId?: string): Promise<AjustesDoTreinoNaTela> {
    exigirTreino();
    const lojas = await asLojasDe(this.db, u, unidade);
    return this.estado(this.db, u, lojaDaTela(lojas, lojaId), lojas);
  }

  /** Só o que veio muda; o resto fica como está. */
  async mudar(u: AuthUser, unidade: string | null, d: AjustesDoTreinoDto): Promise<AjustesDoTreinoNaTela> {
    exigirTreino();
    exigirPresidente(u);
    const lojas = await asLojasDe(this.db, u, unidade);
    const loja = lojaDaTela(lojas, d.lojaId);
    await naVezDoSalao(this.db, u.tenantId, async (tx) => {
      const antes = (await lerConfig(tx, u.tenantId, [loja.id]))(loja.id);
      const novo = { porSemana: d.porSemana ?? antes.porSemana, porErro: d.porErro ?? antes.porErro };
      const mudam = CAMPOS.filter((k) => novo[k] !== antes[k]);
      if (!mudam.length) return;
      if (antes.versao !== d.versao) throw conflito('Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { ajustes: await this.estado(tx, u, loja, lojas) });
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into treino_config (unidade_id, tenant_id, por_semana, por_erro, mudado_por, mudado_por_nome) values (${loja.id}::uuid, ${u.tenantId}::uuid, ${novo.porSemana}, ${novo.porErro}, ${quem.id}::uuid, ${quem.nome})
        on conflict (unidade_id) do update set por_semana = excluded.por_semana, por_erro = excluded.por_erro, versao = treino_config.versao + 1, mudado_por = excluded.mudado_por,
          mudado_por_nome = excluded.mudado_por_nome, updated_at = clock_timestamp()`);
      const dito = (x: typeof novo) => Object.fromEntries(mudam.map((k) => [k, x[k]]));
      await anotarTreino(this.auditoria, tx, u, 'ajustes', { de: dito(antes), para: dito(novo) }, { unidadeId: loja.id, tipo: 'treino_config', id: loja.id });
    });
    return this.estado(this.db, u, loja, lojas);
  }

  private async estado(ex: Executor, u: AuthUser, loja: LojaVista, lojas: readonly LojaVista[]): Promise<AjustesDoTreinoNaTela> {
    const config = (await lerConfig(ex, u.tenantId, [loja.id]))(loja.id);
    return { loja: { id: loja.id, nome: loja.nome }, lojas: lojas.map((l) => ({ id: l.id, nome: l.nome })), podeMudar: ehPresidente(u), ...config };
  }
}
