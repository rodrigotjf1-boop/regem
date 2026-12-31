import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, somarDias } from '../../common/data';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { treinoDaEquipeDisponivel } from '../../common/treino-da-equipe';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { BaseDoSalaoService, type LojaNoSalao } from '../regras-do-salao/base-do-salao.service';
import { avisosDasAulas, avisosDasCobrancas, avisosDoCurso, avisosDoShow, avisosDoSom, type AvisoDoSalao } from '../regras-do-salao/avisos-do-salao';
import { lerCobrancas } from '../regras-do-salao/cobrancas.leitura';
import { situacaoDaPlaca, type Cobranca, type SituacaoDaPlaca } from '../regras-do-salao/contas-do-salao';
import { CursoService } from '../regras-do-salao/curso.service';
import { contarAsNoites, noitesEntre } from '../regras-do-salao/noite.leitura';
import { lerPlacas } from '../regras-do-salao/placas.leitura';
import { linhas, listaPg, oErro } from '../regras-do-salao/salao.comum';
import { lerSons } from '../regras-do-salao/som.service';
import type { Regra } from '../vencimento-regras/vencimento-regras';
import { lerTreinos, porQueAgora } from './aulas.leitura';

// O QUE O SALÃO E OS TREINOS TÊM A AVISAR (fase ST5) — a leitura de todas as empresas, para a rotina de avisos do Mister. Só LÊ, e não conhece o Mister (ERR-625):
// devolve os fatos e as frases (`avisos-do-salao.ts`), e quem escolhe a hora e manda é ele. O mesmo jeito dos contratos (`contratos-para-avisar.service.ts`).
//
//  • Cada empresa é relida a cada 10 minutos, na virada do dia e já na volta seguinte quando alguém mexe. As contas dos 30 dias, que são a parte comprida, a cada
//    6 horas. Antes de uma mensagem nova, o Mister pede a leitura de agora (`reler`), com as contas junto.
//  • A que falha não para as outras. O aviso dela que está aberto continua como está (`naoLidas`).

const VALE_POR_MS = 10 * 60_000;
const CONTAS_POR_MS = 6 * 3_600_000;
const EMPRESAS_POR_VOLTA = 10;

export type AvisoParaMandar = AvisoDoSalao & { fuso: string | null };
export interface SalaoDaEmpresa {
  tenantId: string;
  lidaEm: number;
  avisos: AvisoParaMandar[];
}
export interface SalaoParaAvisar {
  empresas: SalaoDaEmpresa[];
  /** As que falharam e as que ainda esperam a vez. */
  naoLidas: { tenantId: string }[];
}
type Contas = { em: number; dia: string; versao: string; porLoja: ReadonlyMap<string, Cobranca[]> };
type Guardada = { em: number; versao: string; dela: SalaoDaEmpresa | null };

@Injectable()
export class SalaoParaAvisarService {
  private readonly log = new Logger('RegrasDoSalao');
  private readonly guardadas = new Map<string, Guardada>();
  private readonly contas = new Map<string, Contas>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly curso: CursoService,
  ) {}

  /** `empresas` = só estas (os testes); sem elas, todas. Com as duas peças desligadas, `null`. */
  async ler(empresas: readonly string[] | null, agora: Date): Promise<SalaoParaAvisar | null> {
    if (!regrasDoSalaoDisponivel() && !treinoDaEquipeDisponivel()) return null;
    const versoes = await this.versoes(empresas, agora);
    const todas = [...versoes.keys()];
    const lidaEm = (t: string): number => this.guardadas.get(t)?.em ?? 0;
    const precisa = (t: string): boolean => {
      const g = this.guardadas.get(t);
      return g?.versao !== versoes.get(t) || Math.abs(agora.getTime() - g!.em) >= VALE_POR_MS;
    };
    const pedem = todas.filter(precisa).sort((a, b) => lidaEm(a) - lidaEm(b)).slice(0, EMPRESAS_POR_VOLTA);
    if (pedem.length) {
      const regras = await this.base.asRegras();
      for (const t of pedem) await this.guardar(t, versoes.get(t)!, agora, regras, false);
    }
    if (!empresas)
      for (const t of [...this.guardadas.keys()])
        if (!versoes.has(t)) {
          this.guardadas.delete(t);
          this.contas.delete(t);
        }
    const vale = (t: string): SalaoDaEmpresa | null => (precisa(t) ? null : this.guardadas.get(t)!.dela);
    return { empresas: todas.flatMap((t) => vale(t) ?? []), naoLidas: todas.filter((t) => !vale(t)).map((tenantId) => ({ tenantId })) };
  }

  /** Como está agora nesta empresa, para a mensagem que vai sair. Nulo: não deu para ler, e ela espera a volta seguinte. */
  async reler(tenantId: string, agora: Date): Promise<SalaoDaEmpresa | null> {
    const versao = (await this.versoes([tenantId], agora)).get(tenantId);
    return versao === undefined ? null : (await this.guardar(tenantId, versao, agora, await this.base.asRegras(), true)).dela;
  }

  /** Só quem já contou o que a loja faz, marcou um show, anotou um curso ou uma reclamação, ou tem uma aula. */
  private async versoes(empresas: readonly string[] | null, agora: Date): Promise<Map<string, string>> {
    const L = linhas(
      await this.db.execute(sql`
        with v as (
          select tenant_id, updated_at as quando from salao_config
          union all select tenant_id, updated_at from salao_noite
          union all select tenant_id, greatest(criado_em, desfeito_em) from salao_curso
          union all select tenant_id, greatest(criado_em, baixou_em, desfeito_em) from salao_som
          union all select tenant_id, greatest(criado_em, desfeita_em) from salao_cobranca
          union all select tenant_id, criado_em from salao_placa_foto
          union all select tenant_id, updated_at from treino_aula)
        select emp.id::text as id, concat_ws('|', ${dataNoFuso(agora)}::text, max(v.quando), count(*), ${regrasDoSalaoDisponivel()}::boolean, ${treinoDaEquipeDisponivel()}::boolean) as versao
          from v join empresa emp on emp.id = v.tenant_id
         where emp.deleted_at is null ${empresas ? sql`and emp.id = any(${listaPg(empresas)}::uuid[])` : sql``}
         group by emp.id order by emp.id`),
    );
    return new Map(L.map((l) => [String(l.id), String(l.versao)]));
  }

  private async guardar(tenantId: string, versao: string, agora: Date, regras: Regra[], comAsContas: boolean): Promise<Guardada> {
    let dela: SalaoDaEmpresa | null = null;
    try {
      dela = { tenantId, lidaEm: agora.getTime(), avisos: await this.daEmpresa(tenantId, versao, agora.getTime(), regras, comAsContas) };
    } catch (e) {
      this.log.warn(`Avisos: não deu para ler o salão de uma empresa: ${oErro(e)}`);
    }
    const g: Guardada = { em: agora.getTime(), versao, dela };
    this.guardadas.set(tenantId, g);
    return g;
  }

  private async daEmpresa(tenantId: string, versao: string, agora: number, regras: Regra[], comAsContas: boolean): Promise<AvisoParaMandar[]> {
    const vistas = linhas(
      await this.db.execute(sql`select id::text as id, btrim(nome) as nome, timezone as fuso from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by created_at, id`),
    ).map((l) => ({ id: String(l.id), nome: String(l.nome ?? ''), fuso: (l.fuso as string | null) ?? null }));
    if (!vistas.length) return [];
    const lojas = await this.base.lojas(this.db, tenantId, vistas, regras);
    const avisos = [
      ...(regrasDoSalaoDisponivel() ? await this.doSalao(tenantId, versao, lojas, agora, comAsContas) : []),
      ...(treinoDaEquipeDisponivel() ? await this.dasAulas(tenantId, lojas, agora) : []),
    ];
    return avisos.map((a) => ({ ...a, fuso: vistas.find((v) => v.id === a.lojaId)?.fuso ?? null }));
  }

  private async doSalao(tenantId: string, versao: string, lojas: LojaNoSalao[], agora: number, comAsContas: boolean): Promise<AvisoDoSalao[]> {
    const ids = lojas.map((l) => l.id);
    // As lojas podem estar em fusos diferentes: a janela vai da primeira noite à última, mais os dois dias de antecedência.
    const deAgora = lojas.map((l) => l.noite).sort();
    const noites = await noitesEntre(this.db, tenantId, ids, deAgora[0], somarDias(deAgora[deAgora.length - 1], 2));
    const placas = new Map<string, SituacaoDaPlaca>(noites.length ? (await lerPlacas(this.db, tenantId, lojas)).filter((x) => x.p.id === 'couvert').map((x) => [x.loja.id, situacaoDaPlaca(x.naLoja, x.loja.hoje)] as const) : []);
    const contadas = noites.length ? await contarAsNoites(this.db, tenantId, lojas, noites, placas) : [];
    const sons = await lerSons(this.db, tenantId, lojas);
    const curso = await this.curso.ler(this.db, tenantId, lojas);
    const cobrancas = await this.asCobrancas(tenantId, versao, lojas, agora, comAsContas);
    const jaDito = new Set<string>();
    return lojas.flatMap((l) => {
      const daLoja = { id: l.id, nome: l.nome, hoje: l.hoje, noite: l.noite, instante: (dia: string, hora: string) => l.relogio.instante(dia, hora) };
      const doCurso = curso.lojas.find((x) => x.id === l.id)!;
      // Quem trabalha em duas lojas tem um curso só: a primeira fala dele.
      const cursos = curso.pessoas.filter((p) => p.lojaId === l.id && p.situacao !== 'conferindo' && p.curso && !jaDito.has(p.curso.id)).map((p) => ({ id: p.curso!.id, nome: p.nome, vence: p.curso!.vence }));
      for (const c of cursos) jaDito.add(c.id);
      return [
        ...avisosDoShow(daLoja, l.config.listaDaNoite, contadas.filter((c) => c.noite.lojaId === l.id), agora),
        ...avisosDasCobrancas(daLoja, l.config.avisarCobrancas, cobrancas.get(l.id) ?? []),
        ...avisosDoSom(daLoja, sons),
        ...avisosDoCurso(daLoja, l.config.cursoDias, cursos, doCurso.descobertas),
      ];
    });
  }

  /** As contas dos 30 dias, com a leitura guardada por algumas horas. O que alguém decidiu ou marcou no meio lê de novo na hora. */
  private async asCobrancas(tenantId: string, versao: string, lojas: LojaNoSalao[], agora: number, deAgora: boolean): Promise<ReadonlyMap<string, Cobranca[]>> {
    const querem = lojas.filter((l) => l.config.respostas && l.config.avisarCobrancas !== 'tela');
    if (!querem.length) return new Map();
    const dia = querem.map((l) => l.hoje).join('|');
    const g = this.contas.get(tenantId);
    if (!deAgora && g && g.dia === dia && g.versao === versao && Math.abs(agora - g.em) < CONTAS_POR_MS) return g.porLoja;
    const porLoja = new Map((await lerCobrancas(this.db, tenantId, querem)).map((x) => [x.loja.id, x.cobrancas]));
    this.contas.set(tenantId, { em: agora, dia, versao, porLoja });
    return porLoja;
  }

  /** A que alguém pediu na tela não avisa: quem pediu sabe dela. A que o procedimento mudou avisa sempre. */
  private async dasAulas(tenantId: string, lojas: LojaNoSalao[], agora: number): Promise<AvisoDoSalao[]> {
    const { aulas } = await lerTreinos(this.db, tenantId, lojas, agora);
    return lojas.flatMap((l) =>
      avisosDasAulas(
        { id: l.id, nome: l.nome, hoje: l.hoje, noite: l.noite },
        aulas.flatMap((a) =>
          a.loja.id === l.id && a.procedimento && a.aula.texto && (a.situacao === 'refazer' || (a.situacao === 'pedir' && a.aula.motivo !== 'pedido'))
            ? [{ id: a.aula.id, nome: a.aula.texto.nome, situacao: a.situacao, porQue: porQueAgora(a), marca: a.procedimento.marca }]
            : [],
        ),
      ),
    );
  }
}
