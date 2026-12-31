import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerAlergenosDoCardapio } from '../cardapio/alergenos-do-cardapio';
import { lojasDaEmpresa, type Loja as LojaDaEmpresa } from '../compras-prontas/compras-prontas.comum';
import { WhatsappNumeroService } from '../whatsapp/whatsapp-numero.service';
import { linhas } from './campanhas.comum';
import { precoEmDm } from './campanhas.contas';
import { contarALista, diasEntreOfertas, minutoDeCostume, type Alvo, type Contagem, type Publico } from './proposta.leitura';
import { mesDe, TetoService } from './teto.service';

// QUEM RECEBE, com tudo o que decide isso numa vez só: as lojas, o intervalo entre duas ofertas, a parte que fica sem receber, por onde a
// mensagem sai e o que ainda cabe no teto do mês dela. A tela, a proposta nova e a ordem de mandar perguntam aqui, e por isso não discordam.

/** O modelo da Meta que leva o texto da proposta. */
export const MODELO_DA_PROPOSTA = 'oferta_da_loja';

/** Por onde a mensagem sai, e se já pode sair: na API oficial, só com o modelo aprovado pela Meta. */
export type Envio = { caminho: 'oficial' | 'qrcode' | null; modelo: 'nao_precisa' | 'nao_enviado' | 'em_analise' | 'aprovado' | 'recusado' };

/** Nenhuma proposta sozinha leva mais que esta parte do teto do mês: o resto fica para as automáticas e para as outras. */
export const PARTE_DA_PROPOSTA = 60;

export type Ajustes = { versao: number; tetoCentavos: number | null; porSemana: number; pctSemReceber: number; olhouEm: number | null; olharFalhou: boolean };
export type Contexto = {
  tenantId: string;
  agora: number;
  lojas: LojaDaEmpresa[];
  ajustes: Ajustes;
  diasEntreOfertas: number;
  envio: Envio;
  /** Quantas mensagens ainda cabem em cada mês, já lidas. */
  cabem: Map<string, number>;
};
export type ParaQuem = { id: string; unidadeId: string | null; publico: Publico; soMaiores: boolean; saiEm: number };

export async function lerAjustes(ex: Pick<DrizzleDB, 'execute'>, tenantId: string): Promise<Ajustes> {
  const [l] = linhas(await ex.execute(sql`
    select versao::int as versao, teto_centavos::int as teto, propostas_por_semana::int as por_semana, pct_sem_receber::int as pct,
           (extract(epoch from olhou_em) * 1000)::float8 as olhou, olhar_falhou as falhou
      from campanha_teto where tenant_id = ${tenantId}::uuid`));
  // Quem nunca mexeu nos ajustes está na versão 1: é a que a linha ganha quando nasce.
  return { versao: l?.versao ?? 1, tetoCentavos: l?.teto ?? null, porSemana: l?.por_semana ?? 1, pctSemReceber: l?.pct ?? 10, olhouEm: l?.olhou ?? null, olharFalhou: !!l?.falhou };
}

/** O produto da oferta tem álcool? Com ele, a campanha é só para quem disse ter 18 anos ou mais, mesmo que o texto não diga. */
export async function produtoTemAlcool(db: DrizzleDB, tenantId: string, produtoId: string | null): Promise<boolean> {
  if (!produtoId) return false;
  return (await lerAlergenosDoCardapio(db, tenantId, { produtoIds: [produtoId], sempre: true })).get(produtoId)?.alcool === 'sim';
}

const SITUACAO_DO_MODELO: Readonly<Record<string, Envio['modelo']>> = { aprovado: 'aprovado', pendente: 'em_analise', rejeitado: 'recusado', pausado: 'recusado' };

@Injectable()
export class QuemRecebeService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly numeros: WhatsappNumeroService, private readonly teto: TetoService) {}

  async contexto(tenantId: string, agora: number): Promise<Contexto> {
    const [lojas, ajustes, dias, envio] = await Promise.all([lojasDaEmpresa(this.db, tenantId), lerAjustes(this.db, tenantId), diasEntreOfertas(this.db, tenantId), this.porOndeSai(tenantId)]);
    return { tenantId, agora, lojas, ajustes, diasEntreOfertas: dias, envio, cabem: new Map() };
  }

  /** Pelo número de marketing, o mesmo das outras campanhas. */
  async porOndeSai(tenantId: string): Promise<Envio> {
    const numero = await this.numeros.resolver(tenantId, 'marketing');
    if (numero.provedor !== 'cloud') return { caminho: numero.instancia ? 'qrcode' : null, modelo: 'nao_precisa' };
    if (!numero.phoneId) return { caminho: null, modelo: 'nao_enviado' };
    const [m] = linhas(await this.db.execute(sql`
      select status from whatsapp_template where tenant_id = ${tenantId}::uuid and nome = ${MODELO_DA_PROPOSTA} and idioma = 'pt_BR'`));
    return { caminho: 'oficial', modelo: SITUACAO_DO_MODELO[m?.status] ?? 'nao_enviado' };
  }

  /** Quantas mensagens cabem no mês em que a proposta sai. Nulo: a mensagem não é cobrada, ou ninguém escolheu o teto. */
  async quantasCabem(c: Contexto, saiEm: number): Promise<number | null> {
    if (c.envio.caminho === 'qrcode' || c.ajustes.tetoCentavos === null) return null;
    const mes = mesDe(new Date(saiEm));
    const ja = c.cabem.get(mes);
    if (ja !== undefined) return ja;
    const { teto, livre } = (await this.teto.livreNoMes(this.db, c.tenantId, mes)) ?? { teto: 0, livre: 0 };
    const cabem = Math.floor(Math.min(livre, Math.floor((teto * PARTE_DA_PROPOSTA) / 100)) / precoEmDm('marketing'));
    c.cabem.set(mes, cabem);
    return cabem;
  }

  /** `limite`: um teto a mais, o de quantas a pessoa conferiu ou o do WhatsApp. */
  async alvo(c: Contexto, p: ParaQuem, limite: number | null = null): Promise<Alvo> {
    const cabem = await this.quantasCabem(c, p.saiEm);
    return {
      tenantId: c.tenantId, propostaId: p.id, publico: p.publico, soMaiores: p.soMaiores, saiEm: p.saiEm, agora: c.agora, pctSemReceber: c.ajustes.pctSemReceber,
      // Na empresa de uma loja só, o pedido antigo pode não dizer de qual é: é dela.
      unidadeId: c.lojas.length === 1 ? null : p.unidadeId, diasEntreOfertas: c.diasEntreOfertas,
      maximo: cabem === null ? limite : limite === null ? cabem : Math.min(cabem, limite),
    };
  }

  contar = async (c: Contexto, p: ParaQuem): Promise<Contagem> => contarALista(this.db, await this.alvo(c, p));

  async minutoDeCostume(c: Contexto, unidadeId: string | null, publico: Publico): Promise<number | null> {
    const loja = c.lojas.find((l) => l.id === unidadeId) ?? c.lojas[0];
    return minutoDeCostume(this.db, { tenantId: c.tenantId, agora: c.agora, publico, unidadeId: c.lojas.length === 1 ? null : unidadeId }, loja?.fuso ?? null);
  }
}
