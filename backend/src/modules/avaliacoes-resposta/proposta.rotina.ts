import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { avaliacoesComResposta } from '../../common/avaliacoes-com-resposta';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { lojasVisiveis } from '../cozinha/cozinha.comum';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import { EMPRESAS_EM_PARALELO, porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { instante, linhas, oErro, type Loja } from './avaliacoes.comum';
import { lerAvaliacoes } from './avaliacoes.leitura';
import { DIAS_DE_GUARDA_DO_GOOGLE, DIAS_PARA_RESPONDER_NO_IFOOD } from './avaliacoes.regras';
import { TENTATIVAS_DA_ROTINA, TEXTOS_POR_DIA } from './proposta';
import { PropostaDaRespostaService } from './proposta.service';

const MIN = 60_000;
const DIA_MS = 24 * 60 * MIN;
/** Quantas avaliações de cada empresa entram em cada volta. */
const POR_VOLTA = 10;
/** Depois da primeira tentativa, 15 minutos; depois da segunda, meia hora. */
const MINUTOS_ENTRE_TENTATIVAS = 15;

type Vez = { tenantId: string; id: string };

/**
 * Deixa a resposta escrita antes de a pessoa abrir a tela. Cada empresa tem o seu teto do dia, e a avaliação que não dá para responder sai da
 * frente das outras (V84).
 */
@Injectable()
export class PropostaDaRespostaRotina {
  private readonly log = new Logger('AvaliacoesComResposta');
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly proposta: PropostaDaRespostaService, private readonly ia: IaEmpresaService) {}

  // ONDE RODA: só na nuvem, e só com a peça ligada (a tabela é só nuvem, mig 647). A cada 5 minutos; a vez de cada avaliação mora no banco.
  @Interval(5 * MIN)
  async rodar(): Promise<void> {
    if (!avaliacoesComResposta() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e) {
      if (!semTabela(e)) this.log.error(`a volta das respostas prontas falhou: ${oErro(e)}`); // o banco sem a 647 ainda
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa`: só no teste (V32). */
  async volta(agora = Date.now(), soDaEmpresa?: string): Promise<{ escritas: number }> {
    if (!avaliacoesComResposta()) return { escritas: 0 };
    const vez: Vez[] = linhas(await this.db.execute(sql`
      select "tenantId", id from (
        select tenant_id::text as "tenantId", id::text as id, row_number() over (partition by tenant_id order by (texto is null) desc, avaliada_em desc, id) as ordem
          from avaliacao_externa
         where proposta is null and no_lugar = 'aberta' and dispensada_em is null and envio_situacao is null and proposta_tentativas < ${TENTATIVAS_DA_ROTINA}
           and (proposta_vez is null or proposta_vez <= ${instante(agora)} - make_interval(mins => ${MINUTOS_ENTRE_TENTATIVAS} * proposta_tentativas))
           and avaliada_em >= ${instante(agora - DIAS_DE_GUARDA_DO_GOOGLE * DIA_MS)}
           and (lugar = 'google' or (nota < 5 and texto is not null and avaliada_em >= ${instante(agora - (DIAS_PARA_RESPONDER_NO_IFOOD + 1) * DIA_MS)}))
           ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}) x
       where ordem <= ${POR_VOLTA} order by "tenantId", ordem`));
    const daEmpresa = new Map<string, Promise<{ lojas: Loja[]; temIa: boolean }>>();
    const empresa = (tenantId: string) => {
      const ja = daEmpresa.get(tenantId) ?? Promise.all([lojasVisiveis(this.db, { tenantId, categoria: 'presidente' }, null), this.ia.temAcesso(tenantId)]).then(([lojas, temIa]) => ({ lojas, temIa }));
      daEmpresa.set(tenantId, ja);
      return ja;
    };
    let escritas = 0;
    await porEmpresaComLimite(vez, EMPRESAS_EM_PARALELO, async ({ tenantId, id }) => {
      try {
        const { lojas, temIa } = await empresa(tenantId);
        const [a] = await lerAvaliacoes(this.db, { tenantId, lojas, semLoja: true, agora, id });
        if (!a || a.sit !== 'responder' || a.delicada) return void (await this.passar(tenantId, id));
        if (a.texto && !temIa) return;
        if ((await this.proposta.escrever(tenantId, a, { teto: TEXTOS_POR_DIA.rotina, tentativas: TENTATIVAS_DA_ROTINA, agora })) === 'escrita') escritas++;
      } catch (e) {
        this.log.warn(`uma resposta não foi escrita: ${oErro(e)}`);
      }
    });
    return { escritas };
  }

  /** Esta não ganha texto pronto: sai da frente das outras. Se ela voltar a esperar resposta, a pessoa pede na tela. */
  private async passar(tenantId: string, id: string): Promise<void> {
    await this.db.execute(sql`update avaliacao_externa set proposta_tentativas = ${TENTATIVAS_DA_ROTINA} where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
  }
}
