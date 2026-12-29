import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../../common/id-deterministico';
import { ehServidorLocal } from '../../../common/modo';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { semOsDados, semTabela } from '../../compras-prontas/compras-prontas.comum';
import { instante, linhas } from '../../manutencao/manutencao.comum';
import { haviaCaixaAberto, lerHorarioNoInstante, lerLojasComPergunta, lerQuedasSemVolta, type LojaComPergunta, type QuedaSemVolta } from './queda.leitura';
import { comoEstava, foraDoAr, nossoLadoParou } from './queda.regras';

/** O servidor parado há mais que isto não é queda de agora: a loja trocou de computador, ou fechou por uns dias. */
const SUMICO_DE_AGORA_MS = 24 * 3_600_000;

export interface VoltaDaQueda {
  novas: number;
  voltaram: number;
  falharam: number;
}

/**
 * FOI QUEDA DE LUZ? (M3; MT-8). A cada minuto, nas lojas que ligaram a pergunta: o servidor que parou de dar sinal com a loja aberta vira UMA
 * linha, com o instante do último sinal; quando ele volta, a hora da volta entra nela. Não é outro vigia: a batida é a que já existe.
 *
 *  • A MESMA QUEDA LIDA DUAS VEZES é a mesma linha: o id sai do servidor e do instante do último sinal (a volta repetida, a réplica a mais e o
 *    reinício caem no `on conflict`). Duas quedas na mesma noite têm dois últimos sinais, e são duas.
 *  • COM A LOJA FECHADA, nada. Fora do horário, só um caixa aberto sustenta a pergunta, e ela espera o servidor voltar para confirmar: quem fecha
 *    o caixa e desliga o computador não teve queda.
 *  • O NOSSO LADO: logo depois que o Regem sobe, o sinal de todos está velho, e ninguém é dado como fora do ar.
 *  • A loja que falha não segura as outras, e volta na próxima vez.
 */
@Injectable()
export class QuedaRotina {
  private readonly log = new Logger('QuedaDeLuz');
  private rodando = false;
  private nosso: { subiuEm: number; ultimaVoltaEm: number | null; voltouEm: number | null } = { subiuEm: Date.now(), ultimaVoltaEm: null, voltouEm: null };
  /** O sumiço de cada loja que já foi conferido, com ou sem pergunta: não se lê o horário dela de novo a cada minuto da madrugada. */
  private readonly conferidos = new Map<string, number>();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem — é ela que recebe a batida dos servidores das lojas, e as tabelas da mig 641 são só dela.
  @Interval(60_000)
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const v = await this.volta();
      if (v.novas || v.voltaram || v.falharam) this.log.log(`Queda de luz: ${v.novas} nova(s), ${v.voltaram} com a volta, ${v.falharam} que falhou(falharam).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 641 ainda
      this.log.error(`A volta da queda de luz falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta. `soDaEmpresa` e `subiuEm`: só no teste (V32). */
  async volta(agora = Date.now(), soDaEmpresa?: string, subiuEm = this.nosso.subiuEm): Promise<VoltaDaQueda> {
    const conta: VoltaDaQueda = { novas: 0, voltaram: 0, falharam: 0 };
    const { espera, voltouEm } = nossoLadoParou({ ...this.nosso, subiuEm }, agora);
    this.nosso = { subiuEm, ultimaVoltaEm: agora, voltouEm };

    for (const q of await lerQuedasSemVolta(this.db, soDaEmpresa)) await this.umaVez(conta, q.id, async () => (conta.voltaram += await this.voltou(q)));
    if (espera) return conta;
    for (const l of await lerLojasComPergunta(this.db, soDaEmpresa)) {
      const sumiu = foraDoAr(l.ultimoSinal, agora, l.minutos) && agora - l.ultimoSinal <= SUMICO_DE_AGORA_MS;
      if (!sumiu) this.conferidos.delete(l.lojaId);
      else if (this.conferidos.get(l.lojaId) !== l.ultimoSinal) await this.umaVez(conta, l.lojaId, async () => (conta.novas += await this.caiu(l)));
    }
    return conta;
  }

  private async umaVez(conta: VoltaDaQueda, quem: string, fazer: () => Promise<unknown>): Promise<void> {
    try {
      await fazer();
    } catch (e) {
      if (semTabela(e)) throw e;
      conta.falharam++;
      this.log.warn(`${quem}: ${semOsDados(e)}`);
    }
  }

  /** O servidor voltou: a hora entra na linha. A que só o caixa sustentava e que ele não confirma sai: ninguém chegou a ver a pergunta. */
  private async voltou(q: QuedaSemVolta): Promise<number> {
    if (q.peloCaixa && !(await haviaCaixaAberto(this.db, q.tenantId, q.lojaId, q.caiuEm))) {
      await this.db.execute(sql`
        delete from queda_de_luz q where q.id = ${q.id}::uuid and q.tenant_id = ${q.tenantId}::uuid and q.voltou_em is null and q.resposta is null
           and not exists (select 1 from caso_de_luz c where c.queda_id = q.id)`);
      return 0;
    }
    const gravada = linhas(
      await this.db.execute(sql`update queda_de_luz set voltou_em = ${instante(q.ultimoSinal)} where id = ${q.id}::uuid and tenant_id = ${q.tenantId}::uuid and voltou_em is null returning id`),
    );
    return gravada.length;
  }

  private async caiu(l: LojaComPergunta): Promise<number> {
    const estava = comoEstava(await lerHorarioNoInstante(this.db, l, l.ultimoSinal), l.ultimoSinal);
    const nova = estava === null ? [] : linhas(
      await this.db.execute(sql`
        insert into queda_de_luz (id, tenant_id, unidade_id, servidor_id, origem, caiu_em, pelo_caixa)
        values (${uuidDeChave('queda-de-luz:servidor', l.servidorId, String(l.ultimoSinal))}::uuid, ${l.tenantId}::uuid, ${l.lojaId}::uuid, ${l.servidorId}::uuid, 'servidor',
                ${instante(l.ultimoSinal)}, ${estava === 'caixa'})
        on conflict do nothing returning id`),
    );
    this.conferidos.set(l.lojaId, l.ultimoSinal);
    return nova.length;
  }
}
