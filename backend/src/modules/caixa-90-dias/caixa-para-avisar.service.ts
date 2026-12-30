import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { mesSeguinte } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { linhas, listaPg } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { governoDisponivel } from '../governo/governo.comum';
import { BaseDoCaixaService } from './base-do-caixa.service';
import { lerODito } from './caixa-90-dias.comum';
import { apertoDeAvisar } from './caixa.regras';
import { fraseDaSaida, motivoDoAperto } from './caixa.textos';
import type { TaxasDoDinheiro } from './credito';
import { lerLinhasSemVer } from './dinheiro.leitura';
import { juroDoLimite, proximoRegistrato, type JuroDoLimite } from './dinheiro.textos';
import { oQueResolve, prever, type BaseDoCaixa } from './e-se';
import { lerJuros, taxasDe } from './juros-do-banco-central';
import { saldoNaMensagem } from './tela-do-caixa';

// O QUE O CAIXA DOS PRÓXIMOS DIAS TEM A AVISAR (CX-5) — a leitura de todas as empresas, para a rotina de avisos do Mister. Só LÊ, e não conhece
// o Mister (ERR-625): devolve os fatos e as frases da tela, e quem escolhe a hora e escreve a mensagem é ele.
//
//  • Só a empresa em que o presidente já abriu o caixa: ligar a chave não faz ninguém receber aviso de uma conta que nunca viu.
//  • A conta soma meses de venda e o extrato: cada empresa é relida a cada 6 horas, e já na volta seguinte quando alguém mexe no caixa ou chega
//    um extrato. Antes de uma mensagem nova, o Mister pede a leitura de agora (`reler`).
//  • A que falha não para as outras e espera a vez dela. O aviso dela que está aberto continua como está (`naoLidas`).

const VALE_POR_MS = 6 * 3_600_000;
/** A que falhou tenta de novo mais cedo, sem passar na frente das outras. */
const TENTAR_DE_NOVO_EM_MS = 10 * 60_000;
const EMPRESAS_POR_VOLTA = 10;

export type ApertoParaAvisar = {
  /** O primeiro dia em que a falta chega ao valor combinado, e o mais baixo. */
  desde: string;
  dia: string;
  faltaCentavos: number;
  /** Falta o bastante para um aviso novo. Falso: só mantém o que já está aberto. */
  avisa: boolean;
  motivo: string;
  saida: string | null;
};
export type CaixaDaEmpresa = {
  tenantId: string;
  fuso: string | null;
  lidaEm: number;
  avisarAntes: number;
  /** Nula: falta o saldo, a folha ou a venda, e meia conta não avisa. */
  conta: { aperto: ApertoParaAvisar | null; saldo: string } | null;
  juro: JuroDoLimite | null;
  /** O dia de olhar o Registrato outra vez. Nulo: o lembrete está desligado, ou sai por Vencimentos › Caixas do governo. */
  registrato: string | null;
};
/** `naoLidas`: as que falharam e as que ainda esperam a vez. */
export type CaixaParaAvisar = { empresas: CaixaDaEmpresa[]; naoLidas: string[] };

/** `versao`: quando alguém mexeu em cada parte do caixa da empresa, ou importou um extrato, na hora em que se leu. */
type Guardada = { em: number; versao: string; dela: CaixaDaEmpresa | null };

@Injectable()
export class CaixaParaAvisarService {
  private readonly log = new Logger('Caixa90Dias');
  private readonly guardadas = new Map<string, Guardada>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoCaixaService,
  ) {}

  /** `empresas` = só estas (os testes); sem elas, todas. Com o caixa desligado, `null`. */
  async ler(empresas: readonly string[] | null, agora: Date): Promise<CaixaParaAvisar | null> {
    if (!caixa90DiasLigado()) return null;
    const versoes = await this.versoes(empresas);
    const todas = [...versoes.keys()];
    const lidaEm = (t: string): number => this.guardadas.get(t)?.em ?? 0;
    const precisa = (t: string): boolean => {
      const g = this.guardadas.get(t);
      return g?.versao !== versoes.get(t) || Math.abs(agora.getTime() - g!.em) >= (g!.dela ? VALE_POR_MS : TENTAR_DE_NOVO_EM_MS);
    };
    for (const t of todas.filter(precisa).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, EMPRESAS_POR_VOLTA)) await this.guardar(t, versoes.get(t)!, agora);
    if (!empresas) for (const t of [...this.guardadas.keys()]) if (!versoes.has(t)) this.guardadas.delete(t);
    // A que mudou e ainda não teve a vez não responde pelo caixa de antes: ele pode já estar resolvido.
    const vale = (t: string): CaixaDaEmpresa | null => (precisa(t) ? null : this.guardadas.get(t)!.dela);
    return { empresas: todas.flatMap((t) => vale(t) ?? []), naoLidas: todas.filter((t) => !vale(t)) };
  }

  /** O caixa desta empresa agora, para a mensagem que vai sair. Nulo: não deu para ler, e ela espera a volta seguinte. */
  async reler(tenantId: string, agora: Date): Promise<CaixaDaEmpresa | null> {
    const versao = (await this.versoes([tenantId])).get(tenantId);
    return versao === undefined ? null : (await this.guardar(tenantId, versao, agora)).dela;
  }

  private async versoes(empresas: readonly string[] | null): Promise<Map<string, string>> {
    const L = linhas(
      await this.db.execute(sql`
        select aj.tenant_id::text as id,
               concat_ws('|', aj.updated_at,
                 (select max(s.criado_em) from caixa_dias_saldo s where s.tenant_id = aj.tenant_id),
                 (select max(greatest(d.criado_em, d.desfeita_em)) from caixa_dias_data d where d.tenant_id = aj.tenant_id),
                 (select max(i.criado_em) from banco_importacao i where i.tenant_id = aj.tenant_id)) as versao
          from caixa_dias_ajuste aj join empresa emp on emp.id = aj.tenant_id and emp.deleted_at is null
         where ${empresas ? sql`aj.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql`true`} order by aj.tenant_id`),
    );
    return new Map(L.map((l) => [String(l.id), String(l.versao)] as const));
  }

  private async guardar(tenantId: string, versao: string, agora: Date): Promise<Guardada> {
    let dela: CaixaDaEmpresa | null = null;
    try {
      dela = await this.daEmpresa(tenantId, agora);
    } catch (e) {
      this.log.warn(`Avisos: não deu para ler o caixa de uma empresa: ${semOsDados(e)}`);
    }
    const g: Guardada = { em: agora.getTime(), versao, dela };
    this.guardadas.set(tenantId, g);
    return g;
  }

  private async daEmpresa(tenantId: string, agora: Date): Promise<CaixaDaEmpresa> {
    const { guardado, ...dito } = await lerODito(this.db, tenantId);
    const { ajuste } = guardado;
    const l = await this.base.ler(tenantId, dito, agora);
    const fuso = l.cadastro.empresas[0]?.fuso ?? null;
    const doBanco = ajuste.avisarJuro ? await lerLinhasSemVer(this.db, tenantId, { de: `${mesSeguinte(l.hoje.slice(0, 7), -1)}-01`, ate: l.hoje }) : [];
    return {
      tenantId, fuso, lidaEm: agora.getTime(), avisarAntes: ajuste.avisarAntes,
      conta: l.base ? { aperto: oAperto(l.base, taxasDe(await lerJuros(this.db, l.hoje)), ajuste.soSeFaltarCentavos), saldo: saldoNaMensagem(l.saldo) } : null,
      juro: juroDoLimite(doBanco, l.hoje),
      registrato: ajuste.lembrarRegistrato && !governoDisponivel() ? proximoRegistrato(guardado.registratoEm ?? (await this.abriuEm(tenantId, fuso, l.hoje))) : null,
    };
  }

  /** Quem nunca disse que olhou começa a contar do dia em que abriu o caixa. */
  private async abriuEm(tenantId: string, fuso: string | null, hoje: string): Promise<string> {
    const [l] = linhas(await this.db.execute(sql`select criado_em as em from caixa_dias_ajuste where tenant_id = ${tenantId}::uuid`));
    return l ? dataNoFusoDaLoja(new Date(l.em), fuso) : hoje;
  }
}

/** A falta menor que a combinada não abre aviso, mas mantém o que já saiu: o aperto continua lá. */
function oAperto(b: BaseDoCaixa, taxas: TaxasDoDinheiro, soSeFaltarCentavos: number): ApertoParaAvisar | null {
  const como = prever(b);
  const daVez = apertoDeAvisar(como.semanas, soSeFaltarCentavos);
  const a = daVez ?? apertoDeAvisar(como.semanas, 1);
  return a && {
    desde: a.desde, dia: a.baixo.dia, faltaCentavos: -a.baixo.centavos, avisa: !!daVez,
    motivo: motivoDoAperto(como.dias, a.baixo, b.entra), saida: fraseDaSaida(oQueResolve(b, como, taxas), a.baixo.dia),
  };
}
