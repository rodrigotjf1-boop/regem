import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { lerUltimos } from '../../compras-prontas/envio/envio.banco';
import { lerAparelhos } from '../../manutencao/manutencao-dados';
import { type Executor, podeMudar } from '../../manutencao/manutencao.comum';
import { lerNaConta } from '../consertos/aparelhos-na-conta';
import { lerALuz } from '../luz/luz.leitura';
import { type LojaNaNuvem, lojasNaNuvem, veValoresNa } from '../manutencao-nuvem.comum';
import { lerOrcamentosDePe } from '../orcamentos/orcamentos-de-pe';
import { oQuePedeNaNuvem, type ParaPedir, type PedeNaTela, pedeNaTela } from './pede.regras';

/** Tudo o que decide "O que pede você", lido uma vez: a tela, o aviso e a conversa com o Mister partem daqui. */
export async function lerParaPedir(ex: Executor, tenantId: string, lojas: readonly LojaNaNuvem[], agora: number): Promise<ParaPedir> {
  const { perguntas, casos } = await lerALuz(ex, tenantId, lojas, agora);
  const orcamentos = await lerOrcamentosDePe(ex, tenantId, lojas);
  const envios = await lerUltimos(ex, tenantId, orcamentos.flatMap(({ o }) => o.empresas.flatMap((e) => e.rascunhoId ?? [])));
  const emUso = (await lerAparelhos(ex, tenantId, lojas.map((l) => l.id))).filter((a) => a.emUso);
  return { lojas, perguntas, casos, orcamentos, envios, aparelhos: await lerNaConta(ex, tenantId, lojas, emUso, agora) };
}

/** O que a parte da nuvem acrescenta a "O que pede você", em Tarefas › Manutenção › Agenda. */
@Injectable()
export class PedeService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async lista(u: AuthUser, unidade: string | null, agora = Date.now()): Promise<PedeNaTela> {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return pedeNaTela(oQuePedeNaNuvem(await lerParaPedir(this.db, u.tenantId, lojas, agora), { ve: (l) => veValoresNa(u, l), muda: podeMudar(u) }));
  }
}
