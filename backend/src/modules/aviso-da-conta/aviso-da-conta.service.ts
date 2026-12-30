import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { COBRANCAS_COM_AVISO, type CobrancaComAviso } from '../../common/aviso-da-conta';
import { ehServidorLocal } from '../../common/modo';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { relogioDaLoja } from '../cozinha/cozinha-contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface AvisoDaConta {
  /** Falso: a tela de lançar não muda em nada. */
  ligado: boolean;
  /** O texto de cada cobrança que a regra do lugar não deixa, só enquanto a conferência da DMS vale. */
  regras: Partial<Record<CobrancaComAviso, { titulo: string; texto: string }>>;
  /** O que a loja disse que cada item é. */
  produtos: Record<string, 'couvert' | 'minima' | 'multa'>;
  /** A noite de agora tem show marcado: o couvert não pede aviso. */
  show: boolean;
  /** O dia do turno: "Tem show hoje" vale até ele virar, às 05:00. */
  noite: string | null;
}
const NADA: AvisoDaConta = { ligado: false, regras: {}, produtos: {}, show: false, noite: null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/**
 * O QUE A TELA DE LANÇAR PRECISA SABER (regras do salão, fase ST2): lido de `salao_na_conta` (mig 658), que a nuvem deriva e que desce à loja. Só
 * lê, nos dois lados, também sem internet. Nada aqui trava a venda: sem a linha, sem a tabela ou com a peça desligada, a resposta é "nada muda".
 */
@Injectable()
export class AvisoDaContaService {
  /** O relógio, num lugar só: as provas põem o delas. */
  agora: () => number = () => Date.now();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** A loja é a do caixa pareado; sem ele, a de quem pede; sem nenhuma, a única da empresa. */
  async ler(tenantId: string, unidade: string | null, terminalId?: string | null): Promise<AvisoDaConta> {
    if (!ehServidorLocal() && !regrasDoSalaoDisponivel()) return NADA;
    const terminal = terminalId && UUID.test(terminalId) ? terminalId : null;
    const loja = unidade && UUID.test(unidade) ? unidade : null;
    let linha: any;
    try {
      const r: any = await this.db.execute(sql`
        select n.regras, n.produtos, n.noites, u.timezone as fuso
          from salao_na_conta n join unidade u on u.id = n.unidade_id and u.tenant_id = n.tenant_id and u.deleted_at is null
         where n.tenant_id = ${tenantId}::uuid and n.ligado
           and n.unidade_id = coalesce(
             (select e.unidade_id from equipamento e where e.id = ${terminal}::uuid and e.tenant_id = ${tenantId}::uuid and e.ativo),
             ${loja}::uuid,
             (select case when count(*) = 1 then (array_agg(x.id))[1] end from unidade x where x.tenant_id = ${tenantId}::uuid and x.deleted_at is null))
         limit 1`);
      linha = (r.rows ?? r)[0];
    } catch (e) {
      if (semTabela(e)) return NADA; // o servidor da loja ainda sem a 658
      throw e;
    }
    if (!linha) return NADA;
    const relogio = relogioDaLoja(linha.fuso);
    const agora = this.agora();
    const hoje = relogio.dia(agora);
    const noite = relogio.turno(agora);
    const regras: AvisoDaConta['regras'] = {};
    for (const c of COBRANCAS_COM_AVISO) {
      const x = linha.regras?.[c];
      if (x && typeof x.titulo === 'string' && typeof x.texto === 'string' && String(x.ate ?? '') >= hoje) regras[c] = { titulo: x.titulo, texto: x.texto };
    }
    if (!Object.keys(regras).length) return NADA;
    const produtos = Object.fromEntries(Object.entries(linha.produtos ?? {}).filter(([, tipo]) => !!regras[tipo as CobrancaComAviso])) as AvisoDaConta['produtos'];
    return { ligado: true, regras, produtos, show: Array.isArray(linha.noites) && linha.noites.includes(noite), noite };
  }
}
