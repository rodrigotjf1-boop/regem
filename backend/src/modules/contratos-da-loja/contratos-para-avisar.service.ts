import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { dataNoFuso } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import { avisosDoContrato, type AvisoDoContrato, type TipoDeAvisoDoContrato } from './avisos-do-contrato';
import { lerContratos, lojasDaPessoa } from './contratos.banco';
import { emUmaLinha, lerAjuste, linhas, listaPg } from './contratos.comum';
import { ContratosDaLojaService } from './contratos.service';

// O QUE OS CONTRATOS TÊM A AVISAR (CX-11) — a leitura de todas as empresas, para a rotina de avisos do Mister. Só LÊ, e não conhece o Mister (ERR-625):
// devolve os fatos e as frases, e quem escolhe a hora e manda é ele. O mesmo jeito do caixa dos próximos dias (`caixa-para-avisar.service.ts`).
//
//  • Cada empresa é relida a cada 6 horas, na virada do dia e já na volta seguinte quando alguém mexe num contrato, num papel ou num recado. Antes de
//    uma mensagem nova, o Mister pede a leitura de agora (`reler`).
//  • A que falha não para as outras. O aviso dela que está aberto continua como está (`naoLidas`).

const VALE_POR_MS = 6 * 3_600_000;
const TENTAR_DE_NOVO_EM_MS = 10 * 60_000;
const EMPRESAS_POR_VOLTA = 10;

export type AvisoParaMandar = AvisoDoContrato & { fuso: string | null };
/** O papel de Vencimentos e qual dos avisos daqui fala por ele. */
export interface PapelQueFala {
  id: string;
  tipo: TipoDeAvisoDoContrato;
}
const quemFala = (tipo: string): TipoDeAvisoDoContrato => (tipo === 'aluguel' ? 'aluguel_prazo' : 'contrato_data');
export interface ContratosDaEmpresa {
  tenantId: string;
  lidaEm: number;
  avisos: AvisoParaMandar[];
  /**
   * Os papéis de Vencimentos que são o aluguel ou o seguro de um contrato com a data conferida: quem fala da data é o aviso daqui, e o do papel se cala. O
   * que ninguém conferiu continua com o aviso de lá.
   */
  papeis: PapelQueFala[];
}
export interface ContratosParaAvisar {
  empresas: ContratosDaEmpresa[];
  /** As que falharam e as que ainda esperam a vez. `papeis`: os aluguéis e os seguros da que só espera, que ainda não se sabe de quem são. */
  naoLidas: { tenantId: string; papeis: PapelQueFala[] }[];
}

type Versao = { versao: string; papeis: PapelQueFala[] };
type Guardada = { em: number; versao: string; dela: ContratosDaEmpresa | null };

@Injectable()
export class ContratosParaAvisarService {
  private readonly log = new Logger('ContratosDaLoja');
  private readonly guardadas = new Map<string, Guardada>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitor: LeitorService,
    private readonly contratos: ContratosDaLojaService,
  ) {}

  /** `empresas` = só estas (os testes); sem elas, todas. Com os contratos desligados, `null`. */
  async ler(empresas: readonly string[] | null, agora: Date): Promise<ContratosParaAvisar | null> {
    if (!contratosDaLojaLigado()) return null;
    const versoes = await this.versoes(empresas, agora);
    const todas = [...versoes.keys()];
    const lidaEm = (t: string): number => this.guardadas.get(t)?.em ?? 0;
    const precisa = (t: string): boolean => {
      const g = this.guardadas.get(t);
      return g?.versao !== versoes.get(t)!.versao || Math.abs(agora.getTime() - g!.em) >= (g!.dela ? VALE_POR_MS : TENTAR_DE_NOVO_EM_MS);
    };
    for (const t of todas.filter(precisa).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, EMPRESAS_POR_VOLTA)) await this.guardar(t, versoes.get(t)!.versao, agora);
    if (!empresas) for (const t of [...this.guardadas.keys()]) if (!versoes.has(t)) this.guardadas.delete(t);
    const vale = (t: string): ContratosDaEmpresa | null => (precisa(t) ? null : this.guardadas.get(t)!.dela);
    return {
      empresas: todas.flatMap((t) => vale(t) ?? []),
      // A que falhou fica com o aviso do papel: um repetido é melhor do que nenhum.
      naoLidas: todas.filter((t) => !vale(t)).map((t) => ({ tenantId: t, papeis: precisa(t) ? versoes.get(t)!.papeis : [] })),
    };
  }

  /** Os contratos desta empresa agora, para a mensagem que vai sair. Nulo: não deu para ler, e ela espera a volta seguinte. */
  async reler(tenantId: string, agora: Date): Promise<ContratosDaEmpresa | null> {
    const v = (await this.versoes([tenantId], agora)).get(tenantId);
    return v === undefined ? null : (await this.guardar(tenantId, v.versao, agora)).dela;
  }

  private async versoes(empresas: readonly string[] | null, agora: Date): Promise<Map<string, Versao>> {
    const L = linhas(
      await this.db.execute(sql`
        select emp.id::text as id, coalesce(p.papeis, '[]'::jsonb) as papeis,
               concat_ws('|', ${dataNoFuso(agora)}::text, c.quando, p.quando, p.quantos,
                 (select max(greatest(r.criado_em, r.desfeito_em)) from contrato_loja_reajuste r where r.tenant_id = emp.id),
                 (select max(greatest(e.terminou_em, e.respondido_em)) from contrato_loja_recado k join compra_envio e on e.rascunho_id = k.rascunho_id and e.tenant_id = k.tenant_id where k.tenant_id = emp.id),
                 (select a.updated_at from contrato_loja_ajuste a where a.tenant_id = emp.id)) as versao
          from empresa emp
          left join lateral (select max(x.updated_at) as quando from contrato_loja x where x.tenant_id = emp.id) c on true
          left join lateral (
            select max(x.atualizado_em) as quando, count(*) as quantos, jsonb_agg(jsonb_build_object('id', x.id, 'tipo', x.tipo) order by x.id) filter (where x.apagado_em is null and x.substituido_em is null) as papeis
              from vencimento_papel x where x.tenant_id = emp.id and x.tipo in ('aluguel', 'seguro') and x.situacao = 'guardado') p on true
         where emp.deleted_at is null and (c.quando is not null or p.quando is not null) ${empresas ? sql`and emp.id = any(${listaPg(empresas)}::uuid[])` : sql``}
         order by emp.id`),
    );
    return new Map(L.map((l) => [String(l.id), { versao: String(l.versao), papeis: ((l.papeis ?? []) as { id: string; tipo: string }[]).map((p) => ({ id: p.id, tipo: quemFala(p.tipo) })) }] as const));
  }

  private async guardar(tenantId: string, versao: string, agora: Date): Promise<Guardada> {
    let dela: ContratosDaEmpresa | null = null;
    try {
      dela = await this.daEmpresa(tenantId, agora);
    } catch (e) {
      this.log.warn(`Avisos: não deu para ler os contratos de uma empresa: ${emUmaLinha(e)}`);
    }
    const g: Guardada = { em: agora.getTime(), versao, dela };
    this.guardadas.set(tenantId, g);
    return g;
  }

  private async daEmpresa(tenantId: string, agora: Date): Promise<ContratosDaEmpresa> {
    // A rotina lê o que o presidente vê: quem recebe cada aviso é o `soPresidente` dele que diz.
    const presidente = { tenantId, categoria: 'presidente' } as AuthUser;
    const lojas = await lojasDaPessoa(this.db, presidente, null, agora);
    const todos = await lerContratos(this.db, this.leitor, presidente, lojas, { comEncerrados: true });
    const L = todos.filter((c) => !c.encerradoEm);
    const { ajuste } = await lerAjuste(this.db, tenantId);
    const aMais = await this.contratos.juntar(presidente, L, lojas, ajuste);
    return {
      tenantId,
      lidaEm: agora.getTime(),
      avisos: L.flatMap((c) => avisosDoContrato(c, aMais.get(c.id)!, ajuste).map((a) => ({ ...a, fuso: (lojas.find((l) => l.id === c.lojaId) ?? lojas[0])?.fuso ?? null }))),
      papeis: todos.flatMap((c) => (c.papel && (c.encerradoEm || (c.conferido && c.acabaEm)) ? [{ id: c.papel.id, tipo: quemFala(c.tipo) }] : [])),
    };
  }
}
