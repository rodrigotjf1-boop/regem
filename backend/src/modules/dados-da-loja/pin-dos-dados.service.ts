import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehPinDeAprovacao, TEXTOS_DA_APROVACAO, type PinDaPagina } from '../mister/mister-aprovacao';
import { ACAO_PIN_ERRADO_NOS_DADOS, conferirPinDoMister, pinDaPagina, pinTravadoNoDia } from '../mister/mister-aprovacao.service';
import { TEXTOS, conflito, linhas, proibido, recusar } from './dados.comum';

/** Quantas vezes o PIN pode ser errado no mesmo pedido, por pessoa, em 24 horas. */
export const TENTATIVAS_DO_PIN = 5;

/** Em que a pessoa está usando o PIN: cada um tem o seu teto (o do dia, por pessoa, soma todos). */
export type AlvoDoPin = `pedido:${string}` | `caso:${string}` | 'advogado:';

/**
 * O PIN DE APROVAÇÃO no pedido de dados: apagar, entregar a cópia e entregar a gravação (CD-2, CD-7 e CD-10); e no caso de vazamento: mandar ao
 * advogado, decidir não avisar e mudar o contato dele (CD-11 e CD-12). Quem confere é o mesmo lugar de sempre (`conferirPinDoMister`), e o PIN nunca
 * é gravado, nem vai à auditoria.
 *
 * Chamar DEPOIS de tudo o que já impede (o papel, o pedido, a versão, a conferência de quem é, a frase escrita) e ANTES de qualquer efeito. A
 * tentativa é reservada na mesma instrução que confere o teto (V98): cinco pedidos juntos não passam pelo quinto lugar.
 */
@Injectable()
export class PinDosDadosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela (a prova de que a tela é do Regem). */
  pagina(u: { tenantId: string; colaboradorId: string }): Promise<PinDaPagina> {
    return pinDaPagina(this.db, u.tenantId, u.colaboradorId, 'tela');
  }

  async conferir(u: AuthUser, alvo: AlvoDoPin, pin: unknown, lojaId: string | null = null): Promise<void> {
    const { tenantId, colaboradorId } = u;
    if (!ehPinDeAprovacao(pin)) recusar(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    if (await pinTravadoNoDia(this.db, tenantId, colaboradorId)) throw proibido(TEXTOS.travadoNoDia, 'PIN_TRAVADO');
    const venceu = sql`p.erros_em < now() - interval '24 hours'`;
    const [reservada] = linhas(
      await this.db.execute(sql`
        insert into dados_pin as p (tenant_id, colaborador_id, alvo, erros, erros_em)
        values (${tenantId}::uuid, ${colaboradorId}::uuid, ${alvo}, 1, now())
        on conflict (tenant_id, colaborador_id, alvo) do update
           set erros = case when ${venceu} then 1 else p.erros + 1 end,
               erros_em = case when ${venceu} or p.erros = 0 then now() else p.erros_em end
         where p.erros < ${TENTATIVAS_DO_PIN} or ${venceu}
        returning p.erros`),
    );
    if (!reservada) throw conflito(TEXTOS.bloqueadoPeloPin, 'PIN_BLOQUEADO');
    const devolver = () =>
      this.db.execute(sql`
        update dados_pin set erros = greatest(erros - 1, 0)
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and alvo = ${alvo}`);
    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin, ['presidente'], 'tela');
    } catch (e: any) {
      if (e?.message !== PIN_INVALIDO) {
        // Não foi o PIN errado: a pessoa ainda não o criou, ou perdeu o acesso. A tentativa volta.
        await devolver();
        if (e?.message === TEXTOS_DA_APROVACAO.crieAntes) throw proibido(TEXTOS.semPin, 'SEM_PIN');
        throw e;
      }
      const restam = Math.max(TENTATIVAS_DO_PIN - Number(reservada.erros), 0);
      await this.auditoria.registrar({
        tenantId, atorId: colaboradorId, atorPerfil: u.categoria, tipo: 'lgpd', acao: ACAO_PIN_ERRADO_NOS_DADOS, unidadeId: lojaId, detalhe: { em: alvo.split(':')[0], restam },
      });
      const message = restam ? `PIN incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.` : TEXTOS.bloqueadoPeloPin;
      throw proibido(message, restam ? 'PIN_ERRADO' : 'PIN_BLOQUEADO');
    }
    await devolver();
  }
}
