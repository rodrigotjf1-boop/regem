import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehPinDeAprovacao, TEXTOS_DA_APROVACAO, type PinDaPagina } from '../mister/mister-aprovacao';
import { ACAO_PIN_ERRADO_NA_AVALIACAO, conferirPinDoMister, pinDaPagina, pinTravadoNoDia } from '../mister/mister-aprovacao.service';
import { conflito, exigirDisponivel, exigirQuePublique, linhas, proibido, recusar } from './avaliacoes.comum';

/** Quantas vezes o PIN pode ser errado aqui, por pessoa, em 24 horas. */
export const TENTATIVAS_DO_PIN = 5;
/** Em que o PIN é usado: cada um tem o seu teto (o do dia, por pessoa, soma todos os lugares do Regem). */
export type AlvoDoPin = 'publicar' | 'desculpa' | 'limite';

const QUEM_AUTORIZA = ['presidente', 'gerente'] as const;
const BLOQUEADO = 'O PIN foi errado 5 vezes aqui. Tente de novo amanhã.';

/**
 * O que já foi autorizado com o PIN na página do Mister (RC5). Nenhuma rota chega aqui: a sessão da tela não tem esta origem, e quem monta a do
 * Mister é a execução da proposta, depois de o PIN ter sido conferido.
 */
export function exigirPeloMister(u: AuthUser): void {
  exigirDisponivel();
  exigirQuePublique(u);
  if (u.origem !== 'mister') throw proibido('Falta o PIN de aprovação.', 'FALTA_O_PIN');
}
export const jaConferido = async (): Promise<void> => undefined;

/**
 * O PIN DE APROVAÇÃO para publicar a resposta de uma avaliação (RC2), mandar a desculpa com um brinde e dizer quanto a loja pode dar (RC3). Quem confere é o mesmo lugar de sempre (`conferirPinDoMister`), e só o
 * PIN de aprovação vale aqui, nunca o do dia a dia (ERR-1936). O PIN nunca é gravado nem vai à auditoria.
 *
 * Chamar DEPOIS de tudo o que já impede (o papel, a versão, o texto) e ANTES de qualquer efeito, fora de transação. A tentativa é reservada
 * na mesma instrução que confere o teto (V98): cinco pedidos juntos não passam pelo quinto lugar.
 */
@Injectable()
export class AvaliacaoPinService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Que PIN esta pessoa digita aqui, com a frase secreta dela (a prova de que a tela é do Regem). */
  async pagina(u: AuthUser): Promise<PinDaPagina> {
    exigirDisponivel();
    exigirQuePublique(u);
    return pinDaPagina(this.db, u.tenantId, u.colaboradorId, 'tela');
  }

  async conferir(u: AuthUser, alvo: AlvoDoPin, pin: string): Promise<void> {
    const { tenantId, colaboradorId } = u;
    exigirQuePublique(u);
    if (!ehPinDeAprovacao(pin)) recusar(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    if (await pinTravadoNoDia(this.db, tenantId, colaboradorId))
      throw proibido('O PIN de aprovação foi errado vezes demais hoje. Tente de novo amanhã.', 'PIN_TRAVADO');

    const venceu = sql`p.erros_em < now() - interval '24 hours'`;
    const [reservada] = linhas(await this.db.execute(sql`
      insert into avaliacao_pin as p (tenant_id, colaborador_id, alvo, erros, erros_em)
      values (${tenantId}::uuid, ${colaboradorId}::uuid, ${alvo}, 1, now())
      on conflict (tenant_id, colaborador_id, alvo) do update
         set erros = case when ${venceu} then 1 else p.erros + 1 end,
             erros_em = case when ${venceu} or p.erros = 0 then now() else p.erros_em end
       where p.erros < ${TENTATIVAS_DO_PIN} or ${venceu}
      returning p.erros`));
    if (!reservada) throw conflito(BLOQUEADO, 'PIN_BLOQUEADO');
    const devolver = () =>
      this.db.execute(sql`
        update avaliacao_pin set erros = greatest(erros - 1, 0)
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and alvo = ${alvo}`);

    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin, QUEM_AUTORIZA, 'tela');
    } catch (e) {
      const motivo = e instanceof Error ? e.message : '';
      if (motivo !== PIN_INVALIDO) {
        // Não foi o PIN errado: a pessoa ainda não o criou, ou perdeu o acesso. A tentativa volta.
        await devolver();
        if (motivo === TEXTOS_DA_APROVACAO.crieAntes) throw proibido('Crie antes o seu PIN de aprovação, em Mister › Pessoas.', 'SEM_PIN');
        throw e;
      }
      const restam = Math.max(TENTATIVAS_DO_PIN - Number(reservada.erros), 0);
      await this.auditoria.registrar({
        tenantId, atorId: colaboradorId, atorPerfil: u.categoria, tipo: 'avaliacoes', acao: ACAO_PIN_ERRADO_NA_AVALIACAO, detalhe: { em: alvo, restam },
      });
      if (!restam) throw proibido(BLOQUEADO, 'PIN_BLOQUEADO', { restam });
      throw proibido(`PIN incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`, 'PIN_ERRADO', { restam });
    }
    await devolver();
  }
}
