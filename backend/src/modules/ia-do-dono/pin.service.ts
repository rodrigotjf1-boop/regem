import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehPinDeAprovacao, TEXTOS_DA_APROVACAO, type PinDaPagina } from '../mister/mister-aprovacao';
import { ACAO_PIN_ERRADO_NA_IA_DO_DONO, conferirPinDoMister, pinDaPagina, pinsErradosNoDia } from '../mister/mister-aprovacao.service';
import { PIN_ERRADOS_NO_DIA } from '../mister/mister-pin-falado';
import { naAuditoria, proibido, recusa, type Quem } from './comum';

const TRAVADO = 'O PIN de aprovação foi errado vezes demais hoje. Tente de novo amanhã.';
type Conferido = 'certo' | 'travado' | 'sem_pin' | { restam: number };

/**
 * O PIN de aprovação que liga, muda, renova e religa uma IA. Só o do presidente que está na tela. Quem confere é o lugar de sempre
 * (`conferirPinDoMister`), e ele nunca é gravado.
 *
 * O teto é o do dia da pessoa, que soma todos os lugares do Regem. A contagem, a conferência e a linha do erro andam na mesma vez: dez pedidos
 * juntos não passam pelo décimo lugar (V98). Chamar DEPOIS de tudo o que já impede, e ANTES de qualquer gravação.
 */
@Injectable()
export class IaDoDonoPinService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela (a prova de que a tela é do Regem). */
  pagina(u: Pick<Quem, 'tenantId' | 'colaboradorId'>): Promise<PinDaPagina> {
    return pinDaPagina(this.db, u.tenantId, u.colaboradorId, 'tela');
  }

  async conferir(u: Quem, pin: unknown, em: string): Promise<void> {
    if (pin === undefined || pin === null || pin === '') throw recusa('Digite o seu PIN de aprovação.', 'FALTA_PIN');
    if (typeof pin !== 'string' || !ehPinDeAprovacao(pin)) throw recusa(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    const r = await repetirNoImpasse(() => this.db.transaction((tx) => this.naVez(tx, u, pin, em)));
    if (r === 'certo') return;
    if (r === 'sem_pin') throw proibido('Crie antes o seu PIN de aprovação, em Mister › Pessoas.', 'SEM_PIN');
    if (r === 'travado') throw proibido(TRAVADO, 'PIN_TRAVADO');
    if (!r.restam) throw proibido(TRAVADO, 'PIN_BLOQUEADO', { restam: 0 });
    throw proibido(`PIN incorreto. ${r.restam === 1 ? 'Resta 1 tentativa' : `Restam ${r.restam} tentativas`}.`, 'PIN_ERRADO', { restam: r.restam });
  }

  private async naVez(tx: Pick<DrizzleDB, 'execute'>, u: Quem, pin: string, em: string): Promise<Conferido> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pin-da-autorizacao:${u.colaboradorId}`}), 0)`);
    const erros = await pinsErradosNoDia(tx, u.tenantId, u.colaboradorId);
    if (erros >= PIN_ERRADOS_NO_DIA) return 'travado';
    try {
      await conferirPinDoMister(tx, u.tenantId, u.colaboradorId, pin, ['presidente'], 'tela');
      return 'certo';
    } catch (e) {
      const motivo = e instanceof Error ? e.message : '';
      if (motivo === TEXTOS_DA_APROVACAO.crieAntes) return 'sem_pin';
      if (motivo !== PIN_INVALIDO) throw e;
      const restam = PIN_ERRADOS_NO_DIA - erros - 1;
      await this.auditoria.registrarNaTransacao(tx, { ...naAuditoria(u, '', { em, restam }), acao: ACAO_PIN_ERRADO_NA_IA_DO_DONO });
      return { restam };
    }
  }
}
