import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehPinDeAprovacao, TEXTOS_DA_APROVACAO, type PinDaPagina } from '../mister/mister-aprovacao';
import { ACAO_PIN_ERRADO_NA_CONTA, conferirPinDoMister, pinDaPagina, pinTravadoNoDia } from '../mister/mister-aprovacao.service';
import { conflito, linhas, proibido, recusar, TEXTOS_DAS_CONTAS } from './contas.comum';

/** Quantas vezes o PIN pode ser errado na mesma coisa, por pessoa, em 24 horas. */
export const TENTATIVAS_DO_PIN = 5;

/** Em que a pessoa está usando o PIN: cada um tem o seu teto (o do dia, por pessoa, soma todos). A agenda de obrigações usa o mesmo. */
export type AlvoDoPin =
  | `conta:${string}` | `fornecedor:${string}` | `quem_cobra:${string}` | 'lancar_a_mao'
  | `guia:${string}` | `obrigacao:${string}` | 'contador';

/**
 * O PIN DE APROVAÇÃO nas contas a pagar (CB-3, CB-4, CB-6, CB-7, CB-14): quem confere é o mesmo lugar de sempre
 * (`conferirPinDoMister`), e o PIN nunca é gravado, nem vai à auditoria.
 *
 * Chamar DEPOIS de tudo o que já impede (a chave ligada, o papel, a loja, a situação da conta) e ANTES de qualquer efeito: o PIN
 * certo digitado à toa não vale nada, e o errado gasta uma tentativa. A tentativa é reservada na mesma instrução que confere o teto
 * (V98): cinco pedidos juntos não passam pelo quinto lugar.
 */
@Injectable()
export class PinDasContasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela (a prova de que a tela é do Regem). */
  pagina(u: { tenantId: string; colaboradorId: string }): Promise<PinDaPagina> {
    return pinDaPagina(this.db, u.tenantId, u.colaboradorId, 'tela');
  }

  async conferir(user: AuthUser, alvo: AlvoDoPin, pin: unknown, niveis: readonly ('presidente' | 'gerente')[], lojaId: string | null = null): Promise<void> {
    const { tenantId, colaboradorId } = user;
    if (!ehPinDeAprovacao(pin)) recusar(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    if (await pinTravadoNoDia(this.db, tenantId, colaboradorId)) throw proibido(TEXTOS_DAS_CONTAS.travadoNoDia, 'PIN_TRAVADO');
    const venceu = sql`p.erros_em < now() - interval '24 hours'`;
    const [reservada] = linhas(
      await this.db.execute(sql`
        insert into conta_pagar_pin as p (tenant_id, colaborador_id, alvo, erros, erros_em)
        values (${tenantId}::uuid, ${colaboradorId}::uuid, ${alvo}, 1, now())
        on conflict (tenant_id, colaborador_id, alvo) do update
           set erros = case when ${venceu} then 1 else p.erros + 1 end,
               erros_em = case when ${venceu} or p.erros = 0 then now() else p.erros_em end
         where p.erros < ${TENTATIVAS_DO_PIN} or ${venceu}
        returning p.erros`),
    );
    if (!reservada) throw conflito(TEXTOS_DAS_CONTAS.bloqueadoPeloPin, 'PIN_BLOQUEADO');
    const devolver = () =>
      this.db.execute(sql`
        update conta_pagar_pin set erros = greatest(erros - 1, 0)
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and alvo = ${alvo}`);
    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin, niveis, 'tela');
    } catch (e: any) {
      if (e?.message !== PIN_INVALIDO) {
        // Não foi o PIN errado: a pessoa ainda não o criou, ou perdeu o acesso. A tentativa volta.
        await devolver();
        if (e?.message === TEXTOS_DA_APROVACAO.crieAntes) throw proibido('Crie antes o seu PIN de aprovação.', 'SEM_PIN');
        throw e;
      }
      const restam = Math.max(TENTATIVAS_DO_PIN - Number(reservada.erros), 0);
      await this.auditoria.registrar({
        tenantId, atorId: colaboradorId, atorPerfil: user.categoria, tipo: 'financeiro', acao: ACAO_PIN_ERRADO_NA_CONTA, unidadeId: lojaId ?? undefined, detalhe: { em: alvo.split(':')[0], restam },
      } as any);
      const message = restam ? `PIN incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.` : TEXTOS_DAS_CONTAS.bloqueadoPeloPin;
      throw proibido(message, restam ? 'PIN_ERRADO' : 'PIN_BLOQUEADO');
    }
    await devolver();
  }
}
