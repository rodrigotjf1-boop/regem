import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { COBRANCAS_COM_AVISO, type CobrancaComAviso } from '../../common/aviso-da-conta';
import { somarDias } from '../../common/data';
import { idConfigDaLoja } from '../../common/id-deterministico';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import type { Regra } from '../vencimento-regras/vencimento-regras';
import { BaseDoSalaoService, type LojaNoSalao } from './base-do-salao.service';
import { noitesEntre } from './noite.leitura';
import { ehCerta } from './regra-daqui';
import { linhas, listaPg, type Executor, type LojaVista } from './salao.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O título do aviso na comanda. */
export const TITULO_DO_AVISO: Record<CobrancaComAviso, string> = {
  couvert: 'Hoje não tem show marcado',
  minima: 'Consumação mínima não pode ser cobrada',
  multa: 'Multa por comanda perdida não pode ser cobrada',
  balcao: 'No balcão, os 10% não se cobram',
};
/** Quantas noites descem de uma vez: a loja sem internet por semanas ainda sabe dos shows marcados. */
export const NOITES_QUE_DESCEM = 60;

export interface NaContaDaLoja {
  ligado: boolean;
  regras: Partial<Record<CobrancaComAviso, { titulo: string; texto: string; ate: string }>>;
  produtos: Record<string, 'couvert' | 'minima' | 'multa'>;
  noites: string[];
}
const DESLIGADO: NaContaDaLoja = { ligado: false, regras: {}, produtos: {}, noites: [] };

/** O que a tela de lançar precisa saber. Só a regra conferida nos 180 dias, com o último dia em que ela vale: vencida lá, o aviso para sozinho. */
export function oQueDesce(loja: Pick<LojaNoSalao, 'config' | 'regra'>, noites: readonly string[], disponivel: boolean): NaContaDaLoja {
  if (!disponivel || !loja.config.avisarNaComanda || !loja.config.respostas) return DESLIGADO;
  const regras: NaContaDaLoja['regras'] = {};
  for (const c of COBRANCAS_COM_AVISO) {
    const r = loja.regra(`cobranca_${c}`);
    if (ehCerta(r)) regras[c] = { titulo: TITULO_DO_AVISO[c], texto: r.lei, ate: r.valeAte };
  }
  const produtos: NaContaDaLoja['produtos'] = {};
  for (const i of [...loja.config.itens].sort((a, b) => (a.id < b.id ? -1 : 1))) if (i.tipo !== 'nada' && regras[i.tipo]) produtos[i.id] = i.tipo;
  return Object.keys(regras).length ? { ligado: true, regras, produtos, noites: [...new Set(noites)].sort() } : DESLIGADO;
}

/**
 * A LINHA QUE DESCE À LOJA (mig 658): a nuvem deriva da configuração, das regras do lugar e das noites marcadas; ninguém a edita. Só grava quando
 * algo mudou, para o sync não levar a mesma linha a cada volta. Com a chave desligada ela diz "desligado", e a comanda volta ao que era.
 */
@Injectable()
export class NaContaService {
  constructor(private readonly base: BaseDoSalaoService) {}

  async derivar(tx: Executor, tenantId: string, lojas: readonly Pick<LojaVista, 'id' | 'nome' | 'fuso'>[], regras?: readonly Regra[]): Promise<number> {
    if (!lojas.length) return 0;
    const disponivel = regrasDoSalaoDisponivel();
    const lidas = await this.base.lojas(tx, tenantId, lojas, regras);
    const ids = lidas.map((l) => l.id);
    const primeira = lidas.reduce((d, l) => (l.noite < d ? l.noite : d), lidas[0].noite);
    const noites = await noitesEntre(tx, tenantId, ids, somarDias(primeira, -1), somarDias(primeira, NOITES_QUE_DESCEM));
    const gravadas = new Map(
      linhas(
        await tx.execute(sql`select unidade_id::text as loja, ligado, regras, produtos, noites from salao_na_conta where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(ids)}::uuid[]) for update`),
      ).map((l: any) => [String(l.loja), assinatura({ ligado: l.ligado, regras: l.regras, produtos: l.produtos, noites: l.noites })]),
    );
    let mudaram = 0;
    for (const loja of lidas) {
      const novo = oQueDesce(loja, noites.filter((n) => n.lojaId === loja.id).map((n) => n.dia), disponivel);
      const antes = gravadas.get(loja.id);
      // A loja que nunca teve aviso não ganha uma linha só para dizer "desligado".
      if (antes === assinatura(novo) || (!antes && !novo.ligado)) continue;
      await tx.execute(sql`
        insert into salao_na_conta (id, tenant_id, unidade_id, ligado, regras, produtos, noites)
        values (${idConfigDaLoja('salao_na_conta', tenantId, loja.id)}::uuid, ${tenantId}::uuid, ${loja.id}::uuid, ${novo.ligado}, ${JSON.stringify(novo.regras)}::jsonb, ${JSON.stringify(novo.produtos)}::jsonb,
                ${JSON.stringify(novo.noites)}::jsonb)
        on conflict (id) do update set ligado = excluded.ligado, regras = excluded.regras, produtos = excluded.produtos, noites = excluded.noites, updated_at = clock_timestamp()`);
      mudaram++;
    }
    return mudaram;
  }
}

/** O jsonb volta com as chaves em outra ordem: a comparação é pelo conteúdo. */
function assinatura(v: NaContaDaLoja): string {
  const ordenar = (x: any): any =>
    Array.isArray(x) ? x.map(ordenar) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, ordenar(x[k])])) : x;
  return JSON.stringify(ordenar(v));
}
