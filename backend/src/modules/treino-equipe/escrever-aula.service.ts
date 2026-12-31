import { BadGatewayException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { FalhaDaIa, IaEmpresaService } from '../ia/ia-empresa.service';
import { BaseDoSalaoService } from '../regras-do-salao/base-do-salao.service';
import { conflito, linhas, mudouNoMeio, naVezDoSalao, oErro, type LojaVista } from '../regras-do-salao/salao.comum';
import { ESPERA_DA_IA_MS, lerTreinos, type AulaDeAgora } from './aulas.leitura';
import { AulasService, gravarTexto, type AulaNaGaveta } from './aulas.service';
import type { ProcedimentoDaCasa } from './procedimentos-da-casa';
import { aulaDaIa, AULAS_POR_DIA, FORMATO_DA_AULA, pedidoDaAula, RECURSO_DA_AULA, SAIDA_DA_AULA, TENTATIVAS } from './proposta-da-aula';
import type { TextoDaAula } from './so-do-procedimento';
import { aulaNaoAchada } from './treino.comum';

const MODELO = 'claude-haiku-5-5';
/** O prazo das duas tentativas juntas, bem dentro da espera de quem tomou a vez. */
const PRAZO_MS = 40_000;
/** Menos que isto não dá para uma segunda tentativa. */
const MENOR_PRAZO_MS = 12_000;

/** Escreveu; a IA falhou ou disse o que o procedimento não diz; ou não era a vez (alguém escreve agora, o dia já deu, ou a aula mudou). */
export type DaEscrita = 'escrita' | 'nao_deu' | 'sem_vez';

/**
 * A AULA ESCRITA PELA IA para o gestor ler (fase ST3): a rotina escreve antes, e a gaveta pede quando o texto não está ali. O que a IA disse e o
 * procedimento não diz é jogado fora aqui: o gestor nunca vê uma proposta que não saiu inteira do que a casa escreveu.
 */
@Injectable()
export class EscreverAulaService {
  private readonly log = new Logger('TreinoDaEquipe');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ia: IaEmpresaService,
    private readonly base: BaseDoSalaoService,
    private readonly aulas: AulasService,
  ) {}

  /** "Escrever a aula": a pessoa pede, e a gaveta volta com o texto. */
  async pedir(u: AuthUser, unidade: string | null, lojaId: string, versao: number, id: string): Promise<AulaNaGaveta> {
    const { loja } = await this.aulas.deQuemGrava(u, unidade, lojaId);
    if (!(await this.ia.temAcesso(u.tenantId))) throw new ServiceUnavailableException({ message: 'A empresa ainda não tem IA ligada. Escreva a aula você mesmo.', code: 'IA_SEM_ACESSO' });
    const foi = await this.escrever(u.tenantId, loja, id, { teto: AULAS_POR_DIA.tela, tentativas: TENTATIVAS.tela, versao });
    if (foi === 'sem_vez') throw conflito('Já estou escrevendo esta, ou as aulas de hoje acabaram. Escreva você mesmo, ou volte daqui a pouco.', 'ESCREVENDO');
    if (foi === 'nao_deu') throw new BadGatewayException({ message: 'Não consegui tirar uma aula deste procedimento agora. Escreva você mesmo, ou tente de novo daqui a pouco.', code: 'IA_FORA' });
    return this.aulas.gaveta(u, loja, id);
  }

  async escrever(tenantId: string, loja: LojaVista, id: string, o: { teto: number; tentativas: number; versao?: number }): Promise<DaEscrita> {
    const agora = this.base.agora();
    // A vez, a tentativa e o teto do dia são conferidos e gravados antes de gastar, com uma empresa por vez (V98 e V129).
    const vez = await naVezDoSalao(this.db, tenantId, async (tx): Promise<{ p: ProcedimentoDaCasa; versao: number } | null> => {
      const a = await this.daLoja(tx, tenantId, loja, id, agora);
      if (o.versao !== undefined && a.aula.versao !== o.versao) throw mudouNoMeio();
      if (!a.procedimento || !(a.situacao === 'pedir' || a.situacao === 'refazer') || a.aula.escrevendo || a.aula.tentativas >= o.tentativas) return null;
      const [{ hoje }] = linhas(
        await tx.execute(sql`select coalesce(sum(ia_tentativas), 0)::int as hoje from treino_aula where tenant_id = ${tenantId}::uuid and ia_em >= ${instanteDe(dataNoFuso(new Date(agora)))}`),
      );
      if (Number(hoje) >= o.teto) return null;
      await tx.execute(sql`update treino_aula set ia_escrevendo = true, ia_em = ${new Date(agora).toISOString()}::timestamptz, ia_tentativas = ia_tentativas + 1 where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
      return { p: a.procedimento, versao: a.aula.versao };
    });
    if (!vez) return 'sem_vez';
    const texto = await this.daIa(tenantId, loja.id, vez.p);
    return naVezDoSalao(this.db, tenantId, async (tx): Promise<DaEscrita> => {
      const a = await this.daLoja(tx, tenantId, loja, id, agora).catch(() => null);
      if (!a) return 'sem_vez'; // tiraram a aula enquanto ela escrevia
      // Alguém escreveu por cima, ou o procedimento mudou enquanto a IA lia: este texto seria do de antes.
      const mudou = a.aula.versao !== vez.versao || a.procedimento?.marca !== vez.p.marca;
      if (texto && !mudou) await gravarTexto(tx, a, texto, 'ia');
      else await tx.execute(sql`update treino_aula set ia_escrevendo = false where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
      return mudou ? 'sem_vez' : texto ? 'escrita' : 'nao_deu';
    });
  }

  private async daLoja(tx: Parameters<typeof lerTreinos>[0], tenantId: string, loja: LojaVista, id: string, agora: number): Promise<AulaDeAgora> {
    const { aulas } = await lerTreinos(tx, tenantId, [await this.base.uma(tx, tenantId, loja)], agora, { aula: id });
    if (!aulas.length) throw aulaNaoAchada();
    return aulas[0];
  }

  private async daIa(tenantId: string, unidadeId: string, p: ProcedimentoDaCasa): Promise<TextoDaAula | null> {
    const comecou = Date.now();
    let sobrou: string[] = [];
    try {
      for (let vez = 0; vez < 2; vez++) {
        const prazoMs = Math.min(ESPERA_DA_IA_MS, PRAZO_MS) - (Date.now() - comecou);
        if (vez && prazoMs < MENOR_PRAZO_MS) return null;
        const { system, mensagem } = pedidoDaAula(p, sobrou);
        const r = await this.ia.pedir(tenantId, { recurso: RECURSO_DA_AULA, unidadeId, modelo: MODELO, ...SAIDA_DA_AULA, prazoMs, system, messages: [{ role: 'user', content: mensagem }], formato: FORMATO_DA_AULA });
        // O texto cortado no meio não serve: a aula sairia pela metade.
        const lida = r.recusou || r.parou === 'max_tokens' ? null : aulaDaIa(r.texto, p);
        if (!lida) return null;
        if (!lida.sobrou.length) return lida.texto;
        sobrou = lida.sobrou;
      }
      this.log.warn(`a aula da IA disse o que o procedimento não diz (${sobrou.length} ponto(s)) e foi jogada fora`);
    } catch (e) {
      this.log.warn(`a IA não escreveu a aula: ${e instanceof FalhaDaIa ? e.motivo : oErro(e)}`);
    }
    return null;
  }
}
