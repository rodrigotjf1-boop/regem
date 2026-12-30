import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { chaveDe } from './achado';
import type { AchadoLido } from './achados-guardados';
import { AchadosDaPessoaService, type LinhaPedida } from './achados-da-pessoa.service';
import { AchadosService } from './achados.service';
import { andamentoDoAchado, doDelivery, envioDo, resultadoDe, type DoResultado, type Envios, type Resultado } from './andamento';
import { linhas, semOsDados, sqlInstante } from './comum';
import { lerEnviosDaLoja } from './fatos-da-loja';
import { lerLeituras } from './leituras-guardadas';
import { APPS_DE_ENTREGA, type AppDeEntrega } from './perceber';
import type { Quadro } from './quadro';
import { QuadroService } from './quadro.service';

/** O que cada botão devolve. `quadro` nulo: ainda esperando, ou não deu para montar agora, e a tela lê de novo. */
export type Resposta = { resultado: Resultado; quadro: Quadro | null };

/** DEPOIS DE CADA BOTÃO: revê a loja, diz o que o aplicativo respondeu e devolve a tela já atualizada. */
@Injectable()
export class RespostaDasAcoesService {
  private readonly log = new Logger('LojasNosAplicativos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly achados: AchadosService,
    private readonly pessoa: AchadosDaPessoaService,
    private readonly conferencia: ConferenciaService,
    private readonly quadros: QuadroService,
  ) {}

  /** O efeito já saiu: uma falha daqui em diante é só da tela, e nunca vira "não deu". */
  async com(u: AuthUser, unidade: string | null, resultado: Resultado, agora: Date): Promise<Resposta> {
    const quadro = await this.quadros.montar(u, unidade, agora).catch((e) => {
      this.log.warn(`a ação terminou, e a tela não pôde ser refeita: ${semOsDados(e)}`);
      return null;
    });
    return { resultado, quadro };
  }

  /** Onde o pedido chegou, pelo que os aplicativos já responderam. */
  async de(u: AuthUser, unidade: string | null, linha: LinhaPedida, agora: Date, extra: Pick<DoResultado, 'recusas' | 'doTotem' | 'jaFicou'> = {}): Promise<Resposta> {
    const { loja } = linha;
    await this.achados.rever(u.tenantId, loja.id, agora);
    const lidos = await this.pessoa.deNovo(u, linha);
    const envios = await lerEnviosDaLoja(this.db, u.tenantId, loja.id);
    const resultado = resultadoDe(lidos, { ...extra, envios, lidoEm: await this.abertaEm(u.tenantId, loja.id), leuDeNovo: await this.leuDeNovo(u.tenantId, loja.id, lidos, envios) });
    // O que não deu pode ser pedido de novo na hora; o que ainda está a caminho segue marcado.
    if (resultado.como === 'nao_deu')
      await this.pessoa.soltar(u, loja, lidos.filter((a) => a.situacao === 'aberto' && (extra.recusas?.has(a.id) || andamentoDoAchado(a, envios)?.como !== 'indo')).map((a) => a.id));
    return this.com(u, unidade, resultado, agora);
  }

  /** Quando cada aplicativo mostrou a loja aberta, se é o que a última leitura diz. */
  private async abertaEm(tenantId: string, lojaId: string): Promise<Partial<Record<AppDeEntrega, string>>> {
    const de = (await lerLeituras(this.db, tenantId, [lojaId]))(lojaId);
    return Object.fromEntries(APPS_DE_ENTREGA.map((app) => [app, de.de(app, 'loja')] as const).filter(([, l]) => l.dados?.situacao === 'aberta').map(([app, l]) => [app, l.lidoEm!]));
  }
  /** O cardápio foi lido depois de o preço sair daqui? */
  private async leuDeNovo(tenantId: string, lojaId: string, lidos: readonly AchadoLido[], envios: Envios): Promise<boolean> {
    const [um] = lidos;
    const e = um.assunto === 'preco' && doDelivery(um.aplicativo) ? envioDo(um, envios) : null;
    if (!e) return false;
    const lidoEm = (await this.conferencia.itensGuardados(tenantId, lojaId, false))[um.aplicativo as AppDeEntrega].lidoEm;
    return !!lidoEm && Date.parse(lidoEm) > Date.parse(e.em);
  }

  /** Os que não entraram na fila: a empresa não tem o preço ou a pausa ligados naquele aplicativo, e nada vai sair daqui. */
  async semFila(tenantId: string, lojaId: string, lidos: readonly AchadoLido[], desde: string): Promise<Map<string, string>> {
    const envios = await lerEnviosDaLoja(this.db, tenantId, lojaId);
    const m = new Map<string, string>();
    for (const a of lidos.filter((x) => doDelivery(x.aplicativo))) {
      const e = envioDo(a, envios);
      if (e && (e.indo || Date.parse(e.em) >= Date.parse(desde))) continue;
      const oQue = a.assunto === 'preco' ? 'O preço' : a.assunto === 'foto' ? 'A foto' : 'A pausa de produto';
      m.set(a.id, `${oQue} ${a.aplicativo === 'ifood' ? 'no iFood' : 'na 99'} não está ${a.assunto === 'preco' ? 'ligado' : 'ligada'} no Regem desta empresa. Mude no aplicativo, ou fale com o suporte.`);
    }
    return m;
  }
  /** A hora do banco, que é a que ele carimba nos envios (V144). */
  async horaDoBanco(): Promise<string> {
    const [l] = linhas(await this.db.execute(sql`select ${sqlInstante(sql`clock_timestamp()`)} as em`));
    return l.em;
  }

  /** Para a auditoria: o que se arrumou, e onde. Sem valor em reais, que o gerente lê a trilha. */
  static oQue(lidos: readonly AchadoLido[]): Record<string, unknown> {
    const [um] = lidos;
    return { assunto: um.assunto, aplicativos: lidos.map((a) => a.aplicativo), ...(um.visto.nome ? { nome: um.visto.nome } : {}), chave: chaveDe(um) };
  }
}
