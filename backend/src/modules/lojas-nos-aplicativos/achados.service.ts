import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { agoraEmSaoPaulo } from '../../common/horario-da-data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { pausaAutomaticaLigada } from '../cardapio/dias-especiais.service';
import { ConferenciaService, type ItensGuardados } from '../conferencia/conferencia.service';
import { gravarMudancas, lerVivos, type Gravado } from './achados-guardados';
import { lerAjuste } from './ajustes.service';
import { cardapioNoApp } from './cardapio-do-app';
import { linhas, naVezDaLoja, sqlInstante, type Executor } from './comum';
import { lerEnviosDaLoja, lerProdutos, lerRelogio, lerUso, pedidosPerdidos, vendaDeCostume, vendasGuardadas } from './fatos-da-loja';
import { LeituraDosAplicativosService, type Ligados } from './leitura-dos-aplicativos.service';
import { lerLeituras, lojaNoApp } from './leituras-guardadas';
import { turnoDe } from './linha-do-achado';
import {
  APPS_DE_ENTREGA, DO_CARDAPIO, perceberFeriado, perceberHorario, perceberLojaFechada, perceberNaTv, perceberNoCardapio, perceberPausaEsquecida, reconciliar,
  type AppDeEntrega, type Percebido,
} from './perceber';

/** Quantas vezes se começa de novo quando a leitura do cardápio muda no meio. */
const VEZES = 3;

/**
 * REVER UMA LOJA: compara o que está lido com o cadastro e guarda o que mudou. Não chama aplicativo nenhum: a rotina e o botão leem antes, e
 * aqui só se conclui. Quem reviu por último vale, porque tudo o que a conta usa é lido outra vez dentro da vez da loja.
 */
@Injectable()
export class AchadosService {
  private readonly log = new Logger('LojasNosAplicativos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly conferencia: ConferenciaService,
    private readonly leitura: LeituraDosAplicativosService,
  ) {}

  async rever(tenantId: string, lojaId: string, agora = new Date()): Promise<Gravado> {
    const ligados = await this.leitura.ligados(tenantId, lojaId);
    for (let vez = 1; vez <= VEZES; vez++) {
      // A lista dos itens se monta fora da transação. Se a leitura, ou o que a pessoa disse do preço, mudou até a vez chegar, monta-se outra vez.
      const selo = await this.selo(this.db, tenantId, lojaId);
      const itens = await this.conferencia.itensGuardados(tenantId, lojaId);
      const feito = await naVezDaLoja(this.db, lojaId, async (tx) => ((await this.selo(tx, tenantId, lojaId)) === selo ? this.comparar(tx, tenantId, lojaId, ligados, itens, agora) : null));
      if (feito) return feito;
    }
    this.log.warn(`a leitura do cardápio mudou ${VEZES} vezes enquanto a loja ${lojaId} era revista: fica para a próxima volta`);
    return { abriu: [], fechou: [] };
  }

  /** O que a lista dos itens leva de "Conferir com os apps": a leitura de cada um e os "Ignorar". */
  private async selo(ex: Executor, tenantId: string, lojaId: string): Promise<string> {
    const [l] = linhas(
      await ex.execute(sql`
        select (select coalesce(string_agg(l.canal || ${sqlInstante(sql`l.lido_em`)}, '|' order by l.canal), '') from conferencia_app_leitura l where l.tenant_id = ${tenantId}::uuid and l.unidade_id = ${lojaId}::uuid)
               || '#' || (select coalesce(md5(string_agg(i.canal || i.chave || coalesce(i.ate::text, ''), '|' order by i.canal, i.chave)), '') from conferencia_app_ignorado i
                           where i.tenant_id = ${tenantId}::uuid and i.unidade_id = ${lojaId}::uuid and i.tipo = 'item') as selo`),
    );
    return String(l.selo);
  }

  private async comparar(tx: Executor, tenantId: string, lojaId: string, ligados: Ligados, itens: Record<AppDeEntrega, ItensGuardados>, agora: Date): Promise<Gravado> {
    const viva = linhas(await tx.execute(sql`select 1 from unidade where id = ${lojaId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`));
    if (!viva.length) return { abriu: [], fechou: [] };
    const hoje = agoraEmSaoPaulo(agora).dia;
    const ajuste = await lerAjuste(tx, tenantId);
    const leituras = (await lerLeituras(tx, tenantId, [lojaId]))(lojaId);
    const produtos = await lerProdutos(tx, tenantId, lojaId, vendasGuardadas(leituras.de('regem', 'vendas').dados));
    const envios = await lerEnviosDaLoja(tx, tenantId, lojaId);
    const relogio = await lerRelogio(tx, tenantId, lojaId, agora);
    const guardados = await lerVivos(tx, tenantId, [lojaId]);
    const noApp = (app: AppDeEntrega) => lojaNoApp(leituras.de(app, 'loja'), relogio.pausaAcabou[app]);

    const semana = leituras.de('ifood', 'horario');
    const horario = perceberHorario(semana.lidoEm ? { em: semana.lidoEm, turnos: semana.dados } : null, relogio.semana, ajuste);
    const antes = guardados.find((g) => g.assunto === 'horario');
    // Os pedidos perdidos se contam uma vez por leitura nova do horário; no meio, vale a conta guardada.
    for (const a of horario.achados) if (a.leituraEm !== antes?.leituraEm) a.visto.perdidos = await pedidosPerdidos(tx, tenantId, lojaId, agora);

    const percebidos: Percebido[] = [
      ...APPS_DE_ENTREGA.map((app) => perceberNoCardapio(app, cardapioNoApp(itens[app]), produtos, envios, ajuste, agora)),
      ...APPS_DE_ENTREGA.map((app) => perceberLojaFechada(app, noApp(app), relogio, ajuste, agora)),
      perceberPausaEsquecida(produtos, guardados, ajuste),
      perceberNaTv(produtos, await lerUso(tx, tenantId, lojaId, 'regemboard'), agora),
      horario,
      perceberFeriado(relogio, noApp('ifood'), pausaAutomaticaLigada(), ajuste, agora),
    ].map((p) => soDosLigados(p, ligados));
    percebidos.push({
      achados: [],
      // O aplicativo desligado da loja, e o cardápio que não se lê mais por aqui: não há o que arrumar, nem como conferir.
      cobre: (x) => ligados[x.aplicativo] === false || (!!DO_CARDAPIO[x.assunto] && (x.aplicativo === 'ifood' || x.aplicativo === '99food') && ligados[x.aplicativo] === true && !itens[x.aplicativo].ligado),
    });

    const m = reconciliar(guardados, percebidos, hoje);
    const dono = new Map(guardados.map((g) => [g.id, g]));
    for (const x of [...m.novos, ...m.mudar.map((y) => ({ ...dono.get(y.id)!, visto: y.visto }))]) {
      const { visto: v } = x;
      if (x.assunto !== 'loja_fechada' || v.vendeNoTurno !== undefined || !v.dia || !v.deviaAbrir) continue;
      v.vendeNoTurno = await vendaDeCostume(tx, tenantId, lojaId, x.aplicativo as AppDeEntrega, v.dia, v.deviaAbrir, turnoDe(v.deviaAbrir).ate);
    }
    return gravarMudancas(tx, tenantId, lojaId, m, agora);
  }
}

/** Do aplicativo desligado nada se percebe; do que não deu para saber se está ligado, nada abre nem fecha. */
const soDosLigados = (p: Percebido, ligados: Ligados): Percebido => ({
  ...p, achados: p.achados.filter((a) => ligados[a.aplicativo] === true), cobre: (x) => ligados[x.aplicativo] === true && p.cobre(x),
});
