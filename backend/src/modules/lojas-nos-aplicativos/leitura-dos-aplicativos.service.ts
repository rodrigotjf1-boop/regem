import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { agoraEmSaoPaulo } from '../../common/horario-da-data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { leituraDa99, leituraDoIfood, type LeituraDoAplicativo } from '../cardapio/situacao-no-aplicativo';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { Food99Service } from '../integracoes/food99/food99.service';
import { OrzuniPausaService } from '../orzuni/orzuni-pausa.service';
import { PublicarIntegracoesService } from '../publicar-integracoes/publicar-integracoes.service';
import type { Aplicativo } from './achado';
import { linhas, semOsDados } from './comum';
import { contarVendas, vendasParaGuardar } from './fatos-da-loja';
import { semanaDoIfood } from './horario-no-aplicativo';
import { gravarFalha, gravarLeitura } from './leituras-guardadas';
import type { AppDeEntrega } from './perceber';

/** Ligado, desligado, ou não deu para saber agora (nulo). */
export type Ligados = Record<Aplicativo, boolean | null> & {
  /** A 99 está ligada à empresa sem dizer de qual loja, e há mais de uma: não se sabe com qual comparar, e ela fica de fora. */
  da99SemLoja: boolean;
};

// LER OS APLICATIVOS, sempre pelos serviços que já existem: o iFood pelo Orzuni, a 99 pela integração dela, o cardápio dos dois por "Conferir
// com os apps". Nenhuma leitura aqui muda nada em lugar nenhum. A rede fica fora de transação, e cada resposta é gravada por si.
@Injectable()
export class LeituraDosAplicativosService {
  private readonly log = new Logger('LojasNosAplicativos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly conferencia: ConferenciaService,
    private readonly orzuni: OrzuniPausaService,
    private readonly food99: Food99Service,
    private readonly publicar: PublicarIntegracoesService,
  ) {}

  /** Em que aplicativos esta loja está ligada. Só o banco: nenhum deles é chamado. */
  async ligados(tenantId: string, lojaId: string): Promise<Ligados> {
    const saber = (oQue: string, p: Promise<boolean | null>): Promise<boolean | null> =>
      p.catch((e) => {
        this.log.warn(`não deu para saber se ${oQue} está ligado (loja ${lojaId}): ${semOsDados(e)}`);
        return null;
      });
    let da99SemLoja = false;
    const na99 = async (): Promise<boolean> => {
      const ig = await this.food99.integracaoDoTenant(tenantId);
      if (!ig?.appShopId) return false;
      if (ig.unidadeId) return ig.unidadeId === lojaId;
      const lojas = linhas(await this.db.execute(sql`select id::text as id from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null limit 2`));
      da99SemLoja = lojas.length > 1;
      return lojas.length === 1 && lojas[0].id === lojaId;
    };
    const [ifood, da99, gogem, regemboard] = await Promise.all([
      saber('o iFood', this.orzuni.lojasLigadas(tenantId).then((l) => l.includes(lojaId))),
      saber('a 99', na99()),
      saber('o totem', this.publicar.totemLigado(tenantId, lojaId)),
      saber('a TV', this.publicar.tvLigada(tenantId, lojaId)),
    ]);
    return { ifood, '99food': da99, gogem, regemboard, da99SemLoja };
  }

  /** A loja está aberta no aplicativo ligado? Nulo: ele não respondeu, e a leitura de antes continua, com a hora dela. */
  async lerLoja(tenantId: string, lojaId: string, app: AppDeEntrega, agora = new Date()): Promise<LeituraDoAplicativo | null> {
    const lida = app === 'ifood' ? await this.noIfood(tenantId, lojaId, agora) : leituraDa99(await this.food99.situacaoAgora(tenantId, lojaId, agora), true);
    const onde = { tenantId, lojaId, app, fonte: 'loja' as const };
    if (!lida) {
      await gravarFalha(this.db, onde, agora);
      return null;
    }
    const em = agora.toISOString();
    await gravarLeitura(this.db, onde, agora, { ...lida, em });
    return { ...lida, em };
  }
  private async noIfood(tenantId: string, lojaId: string, agora: Date): Promise<LeituraDoAplicativo | null> {
    const s = await this.orzuni.situacaoAgora(tenantId, lojaId);
    return s && leituraDoIfood(s.painel, s.pausas, agora);
  }

  /** O horário da semana no iFood. O da 99 não se lê por fora do aplicativo dela. */
  async lerHorario(tenantId: string, lojaId: string, agora = new Date()): Promise<boolean> {
    const lido = await this.orzuni.horarioDaSemana(tenantId, lojaId);
    const onde = { tenantId, lojaId, app: 'ifood' as const, fonte: 'horario' as const };
    if (!lido || !semanaDoIfood(lido)) {
      await gravarFalha(this.db, onde, agora);
      return false;
    }
    await gravarLeitura(this.db, onde, agora, lido);
    return true;
  }

  /** O cardápio, por "Conferir com os apps": é lá que a leitura fica, com a falha, se houver. */
  async lerCardapio(tenantId: string, lojaId: string, app: AppDeEntrega): Promise<{ ok: boolean; motivo: string | null }> {
    const r = await this.conferencia.conferir(tenantId, lojaId, app, true);
    return { ok: r.estado === 'ok' && !r.erro && !r.lendoAgora, motivo: r.erro ?? r.motivo };
  }

  /** Quanto cada produto vendeu em 30 dias: uma conta por dia. */
  async contarVendas(tenantId: string, lojaId: string, agora = new Date()): Promise<void> {
    const vendas = await contarVendas(this.db, tenantId, lojaId, agoraEmSaoPaulo(agora).dia);
    await gravarLeitura(this.db, { tenantId, lojaId, app: 'regem', fonte: 'vendas' }, agora, vendasParaGuardar(vendas));
  }
}
