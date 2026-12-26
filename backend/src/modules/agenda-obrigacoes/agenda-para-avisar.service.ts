import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { dataNoFusoDaLoja } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg } from '../contas-a-pagar/contas.comum';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { acabou } from './agenda.regras';
import { avisosEmVigor, type AvisosDaAgenda } from './ajustes-da-agenda';
import { BaseDaAgenda } from './base-da-agenda.service';
import { CaixaDaAgendaService } from './caixa-da-agenda.service';
import { estadoDoContato, lerContador, type EstadoDoContato } from './contador-e-mes';
import type { Obrigacao } from './obrigacao-da-agenda';

// O QUE A AGENDA TEM A AVISAR — a leitura de todas as empresas, para a rotina de avisos do Mister. Só LÊ, e não conhece o Mister (ERR-625):
// devolve os fatos, e quem escreve a mensagem e escolhe a hora é ele.
//
//  • Só a empresa em que alguém já abriu a agenda, e só o que vence desde aquele dia: ligar a chave não cobra o que já passou.
//  • Cada empresa é relida a cada 10 minutos, e já na volta seguinte quando alguém mexe na agenda: a trilha diz que mudou, seja qual for o
//    processo que gravou.
//  • A que falha não para as outras e espera a vez dela, como todas. O aviso dela que está aberto continua como está (`naoLidas`), nunca
//    "resolvido" por falta de leitura.

const VALE_POR_MS = 10 * 60_000;
const EMPRESAS_POR_VOLTA = 40;
/** O caixa soma as vendas de meses e lê o extrato, e o aviso dele é um por semana. */
const O_CAIXA_VALE_POR_MS = 6 * 3_600_000;

export type ObrigacaoParaAvisar = Obrigacao & {
  /** O dia da última pergunta ao contador sobre ela, no calendário da loja. */
  perguntouEm: string | null;
  /** A data desta taxa é a do papel guardado em Vencimentos: o último dia dela quem avisa é o papel. */
  doPapel: boolean;
};
export type CaixaParaAvisar = NonNullable<Awaited<ReturnType<CaixaDaAgendaService['caixaDe']>>['conta']>;
export type DecimoParaAvisar = { ano: number; conta: NonNullable<ReturnType<CaixaDaAgendaService['decimoDe']>['conta']> };
export type EmpresaParaAvisar = {
  tenantId: string;
  /** O fuso da loja mais antiga, que é o da empresa. */
  fuso: string | null;
  comecouEm: string;
  avisos: AvisosDaAgenda;
  diaDaGuia: number;
  contador: { contato: EstadoDoContato; /** O presidente deixou o Mister mandar a pergunta por ele. */ pelaLoja: boolean };
  /** As que ainda não acabaram. */
  obrigacoes: ObrigacaoParaAvisar[];
  /** Nulo: o aviso está desligado, ou falta um dado para a conta. */
  caixa: CaixaParaAvisar | null;
  decimo: DecimoParaAvisar | null;
};
export type AgendaParaAvisar = { empresas: EmpresaParaAvisar[]; naoLidas: string[] };

/** `versao` = o último passo da trilha da empresa quando se leu. `dela` nula = não deu para ler. */
type Guardada = { em: number; versao: string; caixaEm: number; dela: EmpresaParaAvisar | null };

@Injectable()
export class AgendaParaAvisarService {
  private readonly log = new Logger('AgendaObrigacoes');
  private readonly guardadas = new Map<string, Guardada>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
    private readonly caixa: CaixaDaAgendaService,
  ) {}

  /** `empresas` = só estas (os testes); sem elas, todas. Com a agenda desligada, `null`. */
  async ler(empresas: readonly string[] | null, agora: Date): Promise<AgendaParaAvisar | null> {
    if (!agendaObrigacoesLigada()) return null;
    const versoes = new Map(
      linhas(
        await this.db.execute(sql`
          select aj.tenant_id::text as id, (select max(e.criado_em) from obrigacao_evento e where e.tenant_id = aj.tenant_id)::text as versao
            from obrigacao_ajuste aj join empresa emp on emp.id = aj.tenant_id and emp.deleted_at is null
           where ${empresas ? sql`aj.tenant_id = any(${listaPg(empresas)}::uuid[])` : sql`true`} order by aj.tenant_id`),
      ).map((l) => [String(l.id), String(l.versao ?? '')] as const),
    );
    const todas = [...versoes.keys()];
    const lidaEm = (t: string): number => this.guardadas.get(t)?.em ?? 0;
    const precisa = (t: string): boolean => this.guardadas.get(t)?.versao !== versoes.get(t) || Math.abs(agora.getTime() - lidaEm(t)) >= VALE_POR_MS;
    for (const t of todas.filter(precisa).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, EMPRESAS_POR_VOLTA)) this.guardadas.set(t, await this.reler(t, versoes.get(t)!, agora));
    if (!empresas) for (const t of [...this.guardadas.keys()]) if (!versoes.has(t)) this.guardadas.delete(t);
    return { empresas: todas.flatMap((t) => this.guardadas.get(t)?.dela ?? []), naoLidas: todas.filter((t) => !this.guardadas.get(t)?.dela) };
  }

  private async reler(tenantId: string, versao: string, agora: Date): Promise<Guardada> {
    const em = agora.getTime();
    const antes = this.guardadas.get(tenantId);
    // O caixa de antes serve enquanto ninguém mexe na agenda.
    const doCaixa = antes?.dela && antes.versao === versao && Math.abs(em - antes.caixaEm) < O_CAIXA_VALE_POR_MS ? { em: antes.caixaEm, conta: antes.dela.caixa } : null;
    try {
      return { em, versao, caixaEm: doCaixa?.em ?? em, dela: await this.daEmpresa(tenantId, agora, doCaixa) };
    } catch (e) {
      this.log.warn(`Avisos: não deu para ler a agenda de uma empresa: ${semOsDados(e)}`);
      return { em, versao, caixaEm: 0, dela: null };
    }
  }

  private async daEmpresa(tenantId: string, agora: Date, doCaixa: { conta: CaixaParaAvisar | null } | null): Promise<EmpresaParaAvisar | null> {
    const lida = await this.base.lerDaEmpresa(tenantId, agora, !doCaixa);
    if (!lida) return null;
    const { ajuste, cadastro } = lida;
    const avisos = avisosEmVigor(ajuste.avisos);
    const contador = await lerContador(this.db, tenantId);
    const abertas = lida.obrigacoes.filter((o) => !o.fora && !acabou(o.situacao) && o.vence >= ajuste.comecouEm);
    const perguntas = await this.perguntas(tenantId, abertas.flatMap((o) => o.linha?.id ?? []));
    const papeis = new Map(cadastro.lojas.map((l) => [l.id, l.taxa.papel]));
    const decimo = avisos.decimo ? this.caixa.decimoDe({ ...lida, lojas: cadastro.lojas }) : null;
    return {
      tenantId, fuso: cadastro.empresas[0]?.fuso ?? null, comecouEm: ajuste.comecouEm, avisos, diaDaGuia: ajuste.diaDaGuia,
      contador: { contato: estadoDoContato(contador, ajuste.contador), pelaLoja: ajuste.misterPergunta },
      obrigacoes: abertas.map((o) => {
        const em = perguntas.get(o.linha?.id ?? '');
        return { ...o, perguntouEm: em ? dataNoFusoDaLoja(em, o.fuso) : null, doPapel: o.tipo === 'taxa_prefeitura' && papeis.get(o.lojaId ?? '') === o.vence };
      }),
      caixa: !avisos.caixa ? null : doCaixa ? doCaixa.conta : (await this.caixa.caixaDe(tenantId, lida)).conta,
      decimo: decimo?.conta ? { ano: decimo.ano, conta: decimo.conta } : null,
    };
  }

  /** A última pergunta ao contador sobre cada uma. */
  private async perguntas(tenantId: string, obrigacoes: readonly string[]): Promise<Map<string, Date>> {
    if (!obrigacoes.length) return new Map();
    const r = linhas(
      await this.db.execute(sql`
        select e.obrigacao_id::text as id, max(e.criado_em) as em from obrigacao_evento e
         where e.obrigacao_id = any(${listaPg(obrigacoes)}::uuid[]) and e.tenant_id = ${tenantId}::uuid and e.acao = 'perguntou' group by e.obrigacao_id`),
    );
    return new Map(r.map((l) => [String(l.id), new Date(l.em)]));
  }
}
