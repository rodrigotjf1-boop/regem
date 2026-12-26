import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehPinDeAprovacao, TEXTOS_DA_APROVACAO, type PinDaPagina } from '../mister/mister-aprovacao';
import { ACAO_PIN_ERRADO_NA_CONCILIACAO, conferirPinDoMister, pinDaPagina, pinTravadoNoDia } from '../mister/mister-aprovacao.service';
import { conflito, proibido, recusa } from './conciliacao.comum';
import { linhasDe } from './conciliacao.fontes';

/** Quantas vezes cada pessoa pode errar o PIN na conciliação, em 24 horas. */
export const TENTATIVAS_DO_PIN = 5;

/** Em que a pessoa está usando o PIN: vai à auditoria do PIN errado. O teto é um só para a área toda. */
export type UsoDoPin = 'aceitar' | 'reconhecer' | 'casar' | 'desfazer' | 'fechar' | 'reabrir' | 'taxa' | 'resumo';

const BLOQUEADO = 'O PIN foi errado 5 vezes na conciliação. Tente de novo amanhã.';

/**
 * O PIN DE APROVAÇÃO nas decisões da conciliação. Quem confere é o lugar de sempre (`conferirPinDoMister`): o PIN nunca é gravado nem
 * vai à auditoria.
 *
 * Chamar DEPOIS de tudo o que já impede (a chave ligada, o papel, o mês, o que a pessoa viu) e ANTES de qualquer efeito. A tentativa é
 * reservada na mesma instrução que confere o teto (V98): cinco pedidos juntos não passam pelo quinto lugar.
 */
@Injectable()
export class ConciliacaoPinService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela (a prova de que a tela é do Regem). */
  pagina(u: Pick<AuthUser, 'tenantId' | 'colaboradorId'>): Promise<PinDaPagina> {
    return pinDaPagina(this.db, u.tenantId, u.colaboradorId, 'tela');
  }

  async conferir(u: AuthUser, em: UsoDoPin, pin: string): Promise<void> {
    const { tenantId, colaboradorId } = u;
    if (!ehPinDeAprovacao(pin)) throw recusa(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    if (await pinTravadoNoDia(this.db, tenantId, colaboradorId)) throw proibido('O PIN de aprovação foi errado vezes demais hoje. Tente de novo amanhã.', 'PIN_TRAVADO');

    const venceu = sql`p.pin_erros_em < now() - interval '24 hours'`;
    const [reservada] = linhasDe(
      await this.db.execute(sql`
        insert into conciliacao_pin as p (tenant_id, colaborador_id, pin_erros, pin_erros_em)
        values (${tenantId}::uuid, ${colaboradorId}::uuid, 1, now())
        on conflict (tenant_id, colaborador_id) do update
           set pin_erros = case when ${venceu} then 1 else p.pin_erros + 1 end,
               pin_erros_em = case when ${venceu} or p.pin_erros = 0 then now() else p.pin_erros_em end
         where p.pin_erros < ${TENTATIVAS_DO_PIN} or ${venceu}
        returning p.pin_erros`),
    );
    if (!reservada) throw conflito(BLOQUEADO, 'PIN_BLOQUEADO');
    const devolver = () =>
      this.db.execute(sql`
        update conciliacao_pin set pin_erros = greatest(pin_erros - 1, 0)
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid`);

    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin, ['presidente'], 'tela');
    } catch (e) {
      const motivo = e instanceof Error ? e.message : '';
      if (motivo !== PIN_INVALIDO) {
        // Não foi o PIN errado: a pessoa ainda não o criou, ou perdeu o acesso. A tentativa volta.
        await devolver();
        if (motivo === TEXTOS_DA_APROVACAO.crieAntes) throw proibido('Crie antes o seu PIN de aprovação.', 'SEM_PIN');
        throw e;
      }
      const restam = Math.max(TENTATIVAS_DO_PIN - Number(reservada.pin_erros), 0);
      await this.auditoria.registrar({
        tenantId,
        atorId: colaboradorId,
        atorPerfil: u.categoria,
        tipo: 'financeiro',
        acao: ACAO_PIN_ERRADO_NA_CONCILIACAO,
        detalhe: { em, restam },
      });
      if (!restam) throw proibido(BLOQUEADO, 'PIN_BLOQUEADO', { restam });
      throw proibido(`PIN incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`, 'PIN_ERRADO', { restam });
    }
    await devolver();
  }
}
