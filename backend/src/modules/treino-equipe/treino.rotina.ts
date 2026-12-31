import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { treinoDaEquipeDisponivel } from '../../common/treino-da-equipe';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { semTabela } from '../contas-a-pagar/contas.comum';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import { porEmpresaComLimite } from '../integracoes/ifood/ifood.poller';
import { BaseDoSalaoService, type LojaNoSalao } from '../regras-do-salao/base-do-salao.service';
import type { PessoaDaEquipe } from '../regras-do-salao/equipe-e-turnos';
import { linhas, listaPg, naVezDoSalao, oErro, type Executor, type LojaVista } from '../regras-do-salao/salao.comum';
import { passouDoPrazo } from '../saude-trabalho/saude-trabalho.rotina';
import { alcanca, estaNoAr, lerTreinos, type AulaDeAgora } from './aulas.leitura';
import { ehNova, procedimentoDoErro, TIPOS_DE_ERRO, type Erro, type Motivo } from './contas-do-treino';
import { contarErros } from './erros-repetidos';
import { EscreverAulaService } from './escrever-aula.service';
import { chaveDoProcedimento, lerProcedimentos, type ProcedimentoDaCasa } from './procedimentos-da-casa';
import { AULAS_POR_DIA, TENTATIVAS } from './proposta-da-aula';

const EMPRESAS_AO_MESMO_TEMPO = 2;
/** Mais que isto esperando o gestor vira pilha, e ninguém lê nenhuma. As que ele mesmo pediu não contam. */
export const PROPOSTAS_ABERTAS = 3;
/** Uma aula mandada há pouco ainda não teve tempo de acabar com o erro. */
const DIAS_PARA_FAZER_EFEITO = 30;
const DIA_MS = 86_400_000;

export interface DaVolta {
  propostas: number;
  entraram: number;
  escritas: number;
  falharam: number;
}

// O QUE OS TREINOS FAZEM SOZINHOS (fase ST3): quem entra na função recebe as aulas dela, e o Regem PROPÕE uma aula quando entra gente nova na
// função de um procedimento ou quando o mesmo erro se repete. Só propõe: quem manda é o gestor, depois de ler. Sem procedimento que fale do
// erro, nada é proposto aqui, e a tela pede o procedimento.
@Injectable()
export class TreinoRotina {
  private readonly log = new Logger('TreinoDaEquipe');
  private andando = false;
  private limpando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoSalaoService,
    private readonly escrever: EscreverAulaService,
    private readonly ia: IaEmpresaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ONDE RODA: só na nuvem, com a peça ligada (as tabelas são só nuvem, mig 663). De hora em hora, pelo relógio: a condição olha o que está
  // gravado, e um deploy não pula ninguém (V104).
  @Cron('50 12 * * * *', { timeZone: 'America/Sao_Paulo' })
  async volta(): Promise<void> {
    if (ehServidorLocal() || !treinoDaEquipeDisponivel() || this.andando) return;
    this.andando = true;
    try {
      const v = await this.proporTodas();
      if (v.propostas || v.entraram || v.escritas || v.falharam)
        this.log.log(`Treinos: ${v.propostas} aula(s) proposta(s), ${v.escritas} escrita(s), ${v.entraram} pessoa(s) nova(s) em aulas no ar; ${v.falharam} empresa(s) ficaram para a próxima volta.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A volta dos treinos falhou: ${oErro(e)}`);
    } finally {
      this.andando = false;
    }
  }

  /** `soDaEmpresa`: só para os testes (V32). */
  async proporTodas(soDaEmpresa?: string): Promise<DaVolta> {
    const porEmpresa = new Map<string, LojaVista[]>();
    // Só onde há de onde tirar uma aula, ou uma aula para dar a quem entra.
    for (const l of linhas(
      await this.db.execute(sql`
        select u.tenant_id::text as "tenantId", u.id::text as id, u.nome, u.timezone as fuso from unidade u
         where u.deleted_at is null ${soDaEmpresa ? sql`and u.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and (exists (select 1 from guia g where g.tenant_id = u.tenant_id and g.deleted_at is null and g.estado = 'ativo')
             or exists (select 1 from documento_controlado d where d.tenant_id = u.tenant_id and d.deleted_at is null and d.estado = 'vigente')
             or exists (select 1 from alimentos_assinatura a where a.tenant_id = u.tenant_id)
             or exists (select 1 from treino_aula t where t.tenant_id = u.tenant_id and t.apagada_em is null))
         order by 1, 2`),
    ))
      porEmpresa.set(l.tenantId, [...(porEmpresa.get(l.tenantId) ?? []), { id: l.id, nome: String(l.nome ?? ''), fuso: l.fuso ?? null }]);
    const total: DaVolta = { propostas: 0, entraram: 0, escritas: 0, falharam: 0 };
    if (!porEmpresa.size) return total;
    const regras = await this.base.asRegras();
    await porEmpresaComLimite([...porEmpresa].map(([tenantId, vistas]) => ({ tenantId, vistas })), EMPRESAS_AO_MESMO_TEMPO, async ({ tenantId, vistas }) => {
      try {
        const lojas = await this.base.lojas(this.db, tenantId, vistas, regras);
        // A leitura das contas é a parte comprida: fica fora da vez de quem grava.
        const erros = await contarErros(this.db, tenantId, lojas, this.base.agora());
        for (const loja of lojas) {
          const feito = await naVezDoSalao(this.db, tenantId, (tx) => this.naLoja(tx, tenantId, loja, erros.get(loja.id)!));
          total.propostas += feito.propostas;
          total.entraram += feito.entraram;
        }
        total.escritas += await this.escreverAsQueFaltam(tenantId, vistas);
      } catch (e) {
        total.falharam++;
        this.log.warn(`Os treinos não andaram numa empresa nesta volta (${oErro(e)}); ficam para a próxima.`);
      }
    });
    return total;
  }

  private async naLoja(tx: Executor, tenantId: string, loja: LojaNoSalao, erros: ReadonlyMap<Erro, number>): Promise<{ propostas: number; entraram: number }> {
    const lido = await lerTreinos(tx, tenantId, [loja], this.base.agora());
    const equipe = lido.equipe.get(loja.id) ?? [];
    const novas = equipe.filter((p) => p.primeiroTurno && ehNova(p.primeiroTurno, loja.hoje));
    let entraram = 0;
    for (const a of lido.aulas.filter((x) => x.aula.novos && estaNoAr(x))) entraram += await this.porNaAula(tx, tenantId, a, alcanca(a.aula, novas));

    const abertas = lido.aulas.filter((a) => !a.aula.mandadaEm && a.aula.motivo !== 'pedido').length;
    const faltam = TIPOS_DE_ERRO.filter((e) => (erros.get(e) ?? 0) >= lido.config(loja.id).porErro);
    let vagas = PROPOSTAS_ABERTAS - abertas;
    if (vagas <= 0 || (!faltam.length && !novas.length)) return { propostas: 0, entraram };
    const daCasa = await lerProcedimentos(tx, tenantId, { id: loja.id, hoje: loja.hoje, uf: loja.lugar?.uf ?? null });
    const doProcedimento = new Map<string, AulaDeAgora[]>();
    for (const a of lido.aulas) {
      const chave = chaveDoProcedimento({ origem: a.aula.origem, id: a.aula.procedimentoId });
      doProcedimento.set(chave, [...(doProcedimento.get(chave) ?? []), a]);
    }
    let propostas = 0;
    const propor = async (p: ProcedimentoDaCasa, motivo: Motivo, chave: string, o: { erro?: Erro; quantos?: number; novas?: PessoaDaEquipe[] }): Promise<void> => {
      if (vagas <= 0) return;
      const id = uuidDeChave('treino:', chave);
      const [nova] = linhas(
        await tx.execute(sql`
          insert into treino_aula (id, tenant_id, unidade_id, origem, procedimento_id, procedimento, procedimento_marca, versao_em, motivo, erro, erro_quantos, funcoes, novos, criado_em)
          values (${id}::uuid, ${tenantId}::uuid, ${loja.id}::uuid, ${p.origem}, ${p.id}, ${p.nome}, ${p.marca}, ${p.versaoEm}::timestamptz, ${motivo}, ${o.erro ?? null}, ${o.quantos ?? null}, ${listaPg(p.funcoes)}::uuid[],
                  ${!doProcedimento.has(chaveDoProcedimento(p))}, ${new Date(this.base.agora()).toISOString()}::timestamptz)
          on conflict (id) do nothing returning id::text as id`),
      );
      if (!nova) return; // já foi proposta neste mês, e alguém a tirou ou a mandou
      vagas--;
      propostas++;
      for (const n of o.novas ?? [])
        await tx.execute(sql`insert into treino_quem (aula_id, colaborador_id, tenant_id, nova_desde) values (${id}::uuid, ${n.id}::uuid, ${tenantId}::uuid, ${n.primeiroTurno}::date) on conflict do nothing`);
    };
    const mes = loja.hoje.slice(0, 7);
    // O guia é dado a uma função: é por ela que se sabe quem começa. O documento e o procedimento da cozinha têm a leitura deles.
    for (const p of daCasa.filter((x) => x.origem === 'guia' && x.funcoes.length && !doProcedimento.has(chaveDoProcedimento(x)))) {
      const nela = novas.filter((n) => n.funcaoId && p.funcoes.includes(n.funcaoId));
      if (nela.length) await propor(p, 'gente', `gente:${loja.id}:${chaveDoProcedimento(p)}:${mes}`, { novas: nela });
    }
    for (const erro of faltam) {
      const p = procedimentoDoErro(erro, daCasa);
      const jaTem = p && (doProcedimento.get(chaveDoProcedimento(p)) ?? []).some((a) => !a.aula.mandadaEm || a.situacao === 'refazer' || Date.parse(a.aula.mandadaEm) > this.base.agora() - DIAS_PARA_FAZER_EFEITO * DIA_MS);
      if (p && !jaTem) await propor(p, 'erro', `erro:${loja.id}:${erro}:${mes}`, { erro, quantos: erros.get(erro) });
    }
    return { propostas, entraram };
  }

  /** Quem entrou na função passa a receber as que já estão no ar. */
  private async porNaAula(tx: Executor, tenantId: string, a: AulaDeAgora, novas: readonly PessoaDaEquipe[]): Promise<number> {
    const tem = new Set(a.aula.quem.map((q) => q.id));
    const entram = novas.filter((n) => !tem.has(n.id));
    for (const n of entram)
      await tx.execute(sql`insert into treino_quem (aula_id, colaborador_id, tenant_id, nova_desde) values (${a.aula.id}::uuid, ${n.id}::uuid, ${tenantId}::uuid, ${n.primeiroTurno}::date) on conflict do nothing`);
    return entram.length;
  }

  /** As que ainda não têm texto, até o teto do dia: o gestor abre e já lê a aula. */
  private async escreverAsQueFaltam(tenantId: string, vistas: readonly LojaVista[]): Promise<number> {
    if (!(await this.ia.temAcesso(tenantId))) return 0;
    const faltam = linhas(
      await this.db.execute(sql`
        select id::text as id, unidade_id::text as loja from treino_aula
         where tenant_id = ${tenantId}::uuid and apagada_em is null and nome is null and ia_tentativas < ${TENTATIVAS.rotina} and unidade_id = any(${listaPg(vistas.map((v) => v.id))}::uuid[])
         order by ia_tentativas, ordem limit ${AULAS_POR_DIA.rotina}`),
    );
    let escritas = 0;
    for (const f of faltam) {
      const loja = vistas.find((v) => v.id === f.loja)!;
      if ((await this.escrever.escrever(tenantId, loja, f.id, { teto: AULAS_POR_DIA.rotina, tentativas: TENTATIVAS.rotina })) === 'escrita') escritas++;
    }
    return escritas;
  }

  // ONDE RODA: só na nuvem, com a peça ligada. De madrugada, pelo relógio: o que não saiu hoje sai amanhã.
  @Cron('0 45 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async limpar(): Promise<void> {
    if (ehServidorLocal() || !treinoDaEquipeDisponivel() || this.limpando) return;
    this.limpando = true;
    try {
      const { pessoas } = await this.tirarAulasAntigas();
      if (pessoas) this.log.log(`Treinos: saíram as aulas de ${pessoas} pessoa(s) que deixaram a empresa.`);
    } catch (e) {
      if (!semTabela(e)) this.log.error(`A limpeza dos treinos falhou: ${oErro(e)}`);
    } finally {
      this.limpando = false;
    }
  }

  /** O que cada um fez fica pelo mesmo prazo dos outros treinos (o ajuste da Saúde e segurança, 5 anos de fábrica) e sai sozinho. */
  async tirarAulasAntigas(agora = new Date(), soDaEmpresa?: string): Promise<{ pessoas: number }> {
    const passou = passouDoPrazo(dataNoFuso(agora));
    const empresas = linhas(
      await this.db.execute(sql`
        select distinct c.tenant_id::text as id from colaborador c left join sst_ajuste a on a.tenant_id = c.tenant_id
         where ${passou} and exists (select 1 from treino_quem q where q.tenant_id = c.tenant_id and q.colaborador_id = c.id) ${soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``} order by 1`),
    );
    let pessoas = 0;
    for (const { id } of empresas) {
      pessoas += await naVezDoSalao(this.db, id, async (tx) => {
        const [l] = linhas(
          await tx.execute(sql`
            with quem as materialized (
              select c.id from colaborador c left join sst_ajuste a on a.tenant_id = c.tenant_id where c.tenant_id = ${id}::uuid and ${passou}),
            sairam as (delete from treino_quem q using quem where q.tenant_id = ${id}::uuid and q.colaborador_id = quem.id returning q.colaborador_id)
            select count(distinct colaborador_id)::int as pessoas from sairam`),
        );
        const n = Number(l.pessoas);
        if (n) await this.auditoria.registrarNaTransacao(tx, { tenantId: id, atorId: null, atorPerfil: null, atorTipo: 'sistema', tipo: 'colaborador', acao: 'treino_expurgo', detalhe: { pessoas: n }, origem: 'rotina' });
        return n;
      });
    }
    return { pessoas };
  }
}
