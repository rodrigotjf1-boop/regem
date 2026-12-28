import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehPinDeAprovacao, TEXTOS_DA_APROVACAO, type PinDaPagina } from '../mister/mister-aprovacao';
import { ACAO_PIN_ERRADO_NA_COMPRA, conferirPinDoMister, pinDaPagina, pinTravadoNoDia } from '../mister/mister-aprovacao.service';
import { conflito, exigirLigada, linhas, naAuditoria, proibido, recusa } from './compras-prontas.comum';

/** Quantas vezes o PIN pode ser errado na mesma coisa, por pessoa, em 24 horas. */
export const TENTATIVAS_DO_PIN = 5;

/** Em que a pessoa está usando o PIN: cada um tem o seu teto (o do dia, por pessoa, soma todos). */
export type AlvoDoPin = 'mandar' | 'teto' | 'abater' | 'contato';

const BLOQUEADO = 'O PIN foi errado 5 vezes aqui. Tente de novo amanhã.';

/** O que a pessoa pediu precisa do PIN, e ele não veio: a tela abre o campo. Nada foi gravado, e nenhuma tentativa se gastou. */
export const faltaPin = (porque: string) => recusa(porque, 'FALTA_PIN');

/**
 * O PIN DE APROVAÇÃO das compras: mandar acima do teto, a um fornecedor novo ou a um contato que mudou, cobrar uma diferença, abater o crédito
 * na conta, mudar o contato do fornecedor e mudar o teto (CF-3, CF-4, CF-10, CF-11 e CF-14). Quem
 * confere é o mesmo lugar de sempre (`conferirPinDoMister`): o PIN do dia a dia não serve aqui (ERR-1936), e ele nunca é gravado.
 *
 * Chamar DEPOIS de tudo o que já impede (a chave ligada, o papel, o que a pessoa viu, o "enviar" digitado) e ANTES de qualquer efeito. A
 * tentativa é reservada na mesma instrução que confere o teto (V98): cinco pedidos juntos não passam pelo quinto lugar.
 */
@Injectable()
export class ComprasPinService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela (a prova de que a tela é do Regem). */
  async pagina(u: Pick<AuthUser, 'tenantId' | 'colaboradorId'>): Promise<PinDaPagina> {
    exigirLigada();
    return pinDaPagina(this.db, u.tenantId, u.colaboradorId, 'tela');
  }

  /** `niveis`: quem pode aprovar isto. O teto é só do presidente; o pedido, de quem o manda. */
  async conferir(u: AuthUser, alvo: AlvoDoPin, pin: string, niveis: readonly ('presidente' | 'gerente')[]): Promise<void> {
    const { tenantId, colaboradorId } = u;
    if (!ehPinDeAprovacao(pin)) throw recusa(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    if (await pinTravadoNoDia(this.db, tenantId, colaboradorId))
      throw proibido('O PIN de aprovação foi errado vezes demais hoje. Tente de novo amanhã.', 'PIN_TRAVADO');

    const venceu = sql`p.erros_em < now() - interval '24 hours'`;
    const [reservada] = linhas(await this.db.execute(sql`
      insert into compra_pin as p (tenant_id, colaborador_id, alvo, erros, erros_em)
      values (${tenantId}::uuid, ${colaboradorId}::uuid, ${alvo}, 1, now())
      on conflict (tenant_id, colaborador_id, alvo) do update
         set erros = case when ${venceu} then 1 else p.erros + 1 end,
             erros_em = case when ${venceu} or p.erros = 0 then now() else p.erros_em end
       where p.erros < ${TENTATIVAS_DO_PIN} or ${venceu}
      returning p.erros`));
    if (!reservada) throw conflito(BLOQUEADO, 'PIN_BLOQUEADO');
    const devolver = () =>
      this.db.execute(sql`
        update compra_pin set erros = greatest(erros - 1, 0)
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and alvo = ${alvo}`);

    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin, niveis, 'tela');
    } catch (e) {
      const motivo = e instanceof Error ? e.message : '';
      if (motivo !== PIN_INVALIDO) {
        // Não foi o PIN errado: a pessoa ainda não o criou, ou perdeu o acesso. A tentativa volta.
        await devolver();
        if (motivo === TEXTOS_DA_APROVACAO.crieAntes) throw proibido('Crie antes o seu PIN de aprovação.', 'SEM_PIN');
        throw e;
      }
      const restam = Math.max(TENTATIVAS_DO_PIN - Number(reservada.erros), 0);
      await this.auditoria.registrar(naAuditoria(u, ACAO_PIN_ERRADO_NA_COMPRA, { em: alvo, restam }));
      if (!restam) throw proibido(BLOQUEADO, 'PIN_BLOQUEADO', { restam });
      throw proibido(`PIN incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`, 'PIN_ERRADO', { restam });
    }
    await devolver();
  }
}
