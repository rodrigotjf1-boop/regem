import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { mesclarAjusteIfood } from '../../atendimento/chat-ifood.service';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { exigirDisponivel, exigirPresidente, instante, linhas, naTrilha, quemFaz, recusar, type Executor } from '../avaliacoes.comum';
import { googleNoAr } from '../google/google-config';
import { lerAjuste, type Ajuste } from '../problemas/limite';
import { ProblemasService } from '../problemas/problemas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que a tela mostra e muda. O limite tem a porta dele, com o PIN; publicar a resposta e o convite do Google não se ajustam. */
export interface ValoresDosAjustes extends Pick<Ajuste, 'lerGoogle' | 'avisarAte' | 'tom' | 'quemManda' | 'soConversaAberta' | 'resumoSemanal'> {
  /** O mesmo ajuste de Delivery › Configurações › Atendimento. Nulo: a empresa não tem o iFood ligado, e não há o que ler. */
  lerIfood: boolean | null;
}
const SO_ELE = 'Estes ajustes são do presidente.';
const DA_LINHA = ['lerGoogle', 'avisarAte', 'tom', 'quemManda', 'soConversaAberta', 'resumoSemanal'] as const;

/**
 * MISTER › AVISOS E RELATÓRIOS › "AVALIAÇÕES E CLIENTES" (protótipo `mockups/regem-avaliacoes-e-clientes.html`, "Ajustes"; mig 662). Só o
 * presidente. Só o que veio muda (V16), e tudo de uma vez: a leitura do iFood mora na integração dele, e sai na mesma gravação das outras.
 */
@Injectable()
export class AjustesDasAvaliacoesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly problemas: ProblemasService,
  ) {}

  async ler(u: AuthUser) {
    exigirDisponivel();
    exigirPresidente(u, SO_ELE);
    const [valores, limite] = await Promise.all([this.valores(this.db, u.tenantId), this.problemas.limiteDoPresidente(u)]);
    return { valores, googleNoAr: googleNoAr(), ...limite };
  }

  async salvar(u: AuthUser, d: Partial<ValoresDosAjustes>) {
    exigirDisponivel();
    exigirPresidente(u, SO_ELE);
    const pedidos = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined && v !== null)) as Partial<ValoresDosAjustes>;
    if (!Object.keys(pedidos).length) recusar('Diga ao menos um ajuste.', 'CORPO_INVALIDO');
    const { de, para } = await repetirNoImpasse(() => this.db.transaction((tx) => this.gravar(tx, u, pedidos)));
    if (Object.keys(para).length) await naTrilha(this.auditoria, u, 'ajustes_mudados', { de, para }, { unidadeId: null, tipo: 'avaliacao_ajuste', id: u.tenantId });
    return this.ler(u);
  }

  /** Igual ao que já valia, nada é gravado, e a versão não anda. */
  private async gravar(tx: Executor, u: AuthUser, pedidos: Partial<ValoresDosAjustes>): Promise<{ de: Record<string, unknown>; para: Record<string, unknown> }> {
    const quem = quemFaz(u);
    // A linha existe antes da trava: dois presidentes salvando ao mesmo tempo passam um de cada vez, e nenhum desfaz o do outro.
    await tx.execute(sql`insert into avaliacao_ajuste (tenant_id, versao) values (${u.tenantId}::uuid, 0) on conflict (tenant_id) do nothing`);
    await lerAjuste(tx, u.tenantId, true);
    const antes = await this.valores(tx, u.tenantId);
    if (pedidos.lerIfood !== undefined && antes.lerIfood === null) recusar('O iFood não está ligado nesta empresa. Ligue em Delivery › Configurações › Integrações.', 'SEM_IFOOD', 409);
    const mudou = (Object.keys(pedidos) as (keyof ValoresDosAjustes)[]).filter((k) => antes[k] !== pedidos[k]);
    if (!mudou.length) return { de: {}, para: {} };
    if (mudou.includes('lerIfood')) await mesclarAjusteIfood(tx, u.tenantId, { avaliacoes: pedidos.lerIfood === true });
    if (mudou.some((k) => (DA_LINHA as readonly string[]).includes(k))) {
      const a = { ...antes, ...pedidos };
      await tx.execute(sql`
        update avaliacao_ajuste
           set ler_google = ${a.lerGoogle}, avisar_ate = ${a.avisarAte}, tom = ${a.tom}, quem_manda = ${a.quemManda}, so_conversa_aberta = ${a.soConversaAberta},
               resumo_semanal = ${a.resumoSemanal}, atualizado_em = ${instante(Date.now())}, atualizado_por = ${quem.id}::uuid, versao = versao + 1
         where tenant_id = ${u.tenantId}::uuid`);
    }
    return { de: Object.fromEntries(mudou.map((k) => [k, antes[k]])), para: Object.fromEntries(mudou.map((k) => [k, pedidos[k]])) };
  }

  private async valores(ex: Executor, tenantId: string): Promise<ValoresDosAjustes> {
    const a = await lerAjuste(ex, tenantId);
    const [i] = linhas(await ex.execute(sql`
      select config #> '{atendimentoIfood,avaliacoes}' as ligado from integracao where tenant_id = ${tenantId}::uuid and canal = 'ifood' and ativo order by created_at, id limit 1`)) as any[];
    return {
      lerIfood: i ? i.ligado === true : null, lerGoogle: a.lerGoogle, avisarAte: a.avisarAte, tom: a.tom, quemManda: a.quemManda, soConversaAberta: a.soConversaAberta, resumoSemanal: a.resumoSemanal,
    };
  }
}
