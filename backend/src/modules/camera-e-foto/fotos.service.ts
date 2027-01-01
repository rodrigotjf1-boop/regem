import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { treinoDaTarefa } from '../saude-trabalho/tarefa-da-maquina';
import { idTarefaInstancia, uuidDeChave } from '../../common/id-deterministico';
import {
  acabamAntes, asSemanas, brs, caiHa, doMesDeAgora, faltaNa, frase, maiuscula, minha, oQueNaoBate, ORDEM_DAS_FOTOS, plural, podeLer, type SituacaoDaFoto, type TipoDaFoto,
} from './contas-das-fotos';
import { AjustesDasFotosService, type AjustesDasFotosNaTela } from './ajustes-das-fotos.service';
import { aLojaDaGravacao, anotarFoto, asLojasDe, exigirFotos, exigirQueGrave, lerAjuste, linhas, naoAchei, naVez, podeGravar, quemFaz, recusar, RelogioDaPeca, type Executor, type SituacaoDaLeitura } from './foto.comum';
import {
  aRepetidaNaoTemGente, DIAS_DA_FOTO, lerCertas, lerFotos, lerFranquia, MINUTOS_ANTES_DO_TURNO, naHoraDela, proximosTurnos, ultimosRecados, type FotoCerta, type FotoLida, type LojaNaFoto,
} from './fotos.leitura';
import { TURNO_QUE_VALE } from '../regras-do-salao/equipe-e-turnos';
import { DE_QUAL_TAREFA, foiPedida, tituloIgual, valeParaATarefa } from './marcas-da-tarefa';

export interface LojaNaTela {
  id: string;
  nome: string;
  /** "hoje, às 16:45": quando a certa apareceria "antes do próximo turno". Nulo: ninguém na Escala até amanhã. */
  antesDoTurno: string | null;
}
export interface FotoNaLista {
  id: string;
  nome: string;
  lojaId: string;
  loja: string;
  tarefa: string;
  dia: string;
  /** "Domingo, 11/07". */
  quando: string;
  hora: string;
  situacao: SituacaoDaFoto;
  oQueNaoBate: string;
  pontos: number;
}
export interface CertaNaTela {
  id: string;
  tarefaId: string;
  tarefa: string;
  lojaId: string;
  loja: string;
  nome: string;
  tipo: TipoDaFoto;
  pontos: string[];
  versao: number;
  /** "20/05". */
  desde: string;
  url: string;
}
/** "O que pede você": mandar a certa (o id é o dela, com a posição dos pontos que faltam) ou pedir outra foto (o id é o da foto). */
export type PedeVoce = { faz: 'mandar'; id: string; lojaId: string; nome: string; texto: string; faltam: number[] } | { faz: 'outra'; id: string; lojaId: string; nome: string; texto: string };
export interface AsFotosNaTela {
  hoje: string;
  podeGravar: boolean;
  lojas: LojaNaTela[];
  /** O que a leitura respondeu por último. Nula: ninguém perguntou ainda. */
  leitura: SituacaoDaLeitura | null;
  fotos: FotoNaLista[];
  certas: CertaNaTela[];
  pede: PedeVoce[];
  semanas: { lojaId: string; loja: string; semanas: { iguais: number; total: number }[]; caiHa: number }[];
  /** As fotos do mês. `acabam`: o dia, só quando é antes de o mês virar. `lendo`: tudo, só prato e vitrine, ou nada. */
  mes: { usadas: number; total: number; acabam: string | null; lendo: 'tudo' | 'prato_vitrine' | 'nada' } | null;
  ajustes: AjustesDasFotosNaTela;
}
export interface UmaFotoNaTela extends FotoNaLista {
  tipo: TipoDaFoto;
  /** O endereço, só quando a leitura disse que não tem gente. */
  foto: string | null;
  porQueNaoAparece: 'gente' | 'sem_saber' | null;
  oQue: { ponto: string; resposta: 'sim' | 'nao' | 'nao_da_para_ver' }[];
  /** A foto certa que valia na hora dela. */
  certa: { url: string; desde: string };
  /** A que vale agora: é ela que se manda e que se troca. */
  agora: CertaNaTela | null;
  /** A posição, na certa de agora, dos pontos que faltaram nesta. */
  faltam: number[];
  motivo: string | null;
  pedida: boolean;
  outra: { veio: boolean } | null;
}

const SEM_ACHAR = () => naoAchei('Esta foto não está mais aqui. Atualize a tela.', 'FOTO_NAO_ENCONTRADA');
/** Diferente não é foto ruim: para ela existe a certa. Para as outras, só uma foto nova resolve. */
const PEDE_OUTRA: readonly SituacaoDaFoto[] = ['repetida', 'escura', 'sem_leitura'];

export const certaNaTela = (c: FotoCerta, loja: LojaNaFoto): CertaNaTela => {
  const desde = loja.relogio.dia(c.desde);
  return { id: c.id, tarefaId: c.tarefaId, tarefa: c.tarefa, lojaId: loja.id, loja: loja.nome, nome: c.nome, tipo: c.tipo, pontos: c.pontos, versao: c.versao, desde: `${desde.slice(8, 10)}/${desde.slice(5, 7)}`, url: c.url };
};
const naLista = (f: FotoLida, loja: LojaNaFoto): FotoNaLista => ({
  id: f.id, nome: f.nome, lojaId: loja.id, loja: loja.nome, tarefa: f.tarefa, dia: f.dia, quando: maiuscula(brs(f.dia, loja.hoje)), hora: loja.relogio.hora(f.em), situacao: f.situacao,
  oQueNaoBate: oQueNaoBate(f, loja.hoje), pontos: f.pontos.length,
});

/** Em quantas fotos faltou cada ponto da certa, depois da última vez em que ela foi mandada para a cozinha. */
export const vezesDeCadaPonto = (c: FotoCerta, dela: readonly FotoLida[], recados: ReadonlyMap<string, number>): number[] =>
  c.pontos.map((p) => dela.filter((f) => f.situacao === 'diferente' && f.em > (recados.get(c.tarefaId) ?? 0) && faltaNa(f).includes(p)).length);
/** A posição dos que faltaram, o que mais faltou primeiro. */
export const osQueFaltam = (vezes: readonly number[]): number[] => vezes.map((n, i) => [n, i]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i);

/** O que pede uma pessoa: o prato que saiu diferente depois da última vez em que a certa foi mandada, e a última foto de cada tarefa que não serviu. */
export function oQuePede(fotos: readonly FotoLida[], certas: readonly FotoCerta[], recados: ReadonlyMap<string, number>, lojas: readonly LojaNaFoto[]): PedeVoce[] {
  const mandar: PedeVoce[] = [];
  const outra: PedeVoce[] = [];
  const nome = (n: string, loja: LojaNaFoto) => (lojas.length > 1 ? `${n}, ${loja.nome}` : n);
  for (const c of certas) {
    const loja = lojas.find((l) => l.id === c.lojaId);
    const dela = fotos.filter((f) => f.tarefaId === c.tarefaId);
    if (!loja || !dela.length) continue;
    const vezes = vezesDeCadaPonto(c, dela, recados);
    const faltam = osQueFaltam(vezes);
    if (faltam.length)
      mandar.push({ faz: 'mandar', id: c.id, lojaId: loja.id, nome: nome(c.nome, loja), faltam, texto: `${faltam.map((i) => `${c.pontos[i]}: diferente em ${plural(vezes[i], 'foto', 'fotos')}`).join('. ')}.` });
    const ultima = dela.reduce((a, b) => (b.em > a.em ? b : a));
    if (PEDE_OUTRA.includes(ultima.situacao) && !ultima.outra)
      outra.push({
        faz: 'outra', id: ultima.id, lojaId: loja.id, nome: nome(c.nome, loja),
        texto: ultima.situacao === 'repetida' ? `A de ${brs(ultima.dia, loja.hoje)} é a mesma de ${brs(ultima.repetida!, loja.hoje)}.` : `Na de ${brs(ultima.dia, loja.hoje)}, não deu para ver.`,
      });
  }
  return [...mandar, ...outra];
}

/**
 * CHECKLIST & REGISTROS › "FOTOS" (fase OL1): a foto que a equipe já tira na tarefa, ao lado da certa da casa, ponto por ponto. O presidente vê todas
 * as lojas; o gerente, a dele. Quem tirou não está em lugar nenhum daqui.
 */
@Injectable()
export class FotosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly relogio: RelogioDaPeca,
    private readonly ajustes: AjustesDasFotosService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async aba(u: AuthUser, unidade: string | null): Promise<AsFotosNaTela> {
    exigirFotos();
    const agora = this.relogio.agora();
    const lojas = naHoraDela(await asLojasDe(this.db, u, unidade), agora);
    const ids = lojas.map((l) => l.id);
    const daLoja = (id: string) => lojas.find((l) => l.id === id)!;
    const fotos = await lerFotos(this.db, u.tenantId, lojas);
    const certas = await lerCertas(this.db, u.tenantId, ids);
    const ajuste = await lerAjuste(this.db, u.tenantId);
    const franquia = await lerFranquia(this.db, u.tenantId);
    const turnos = await proximosTurnos(this.db, u.tenantId, lojas, agora);
    const recados = await ultimosRecados(this.db, u.tenantId, ids);
    const hoje = lojas[0].hoje;
    const mes = franquia && doMesDeAgora(franquia, hoje);
    return {
      hoje,
      podeGravar: podeGravar(u),
      lojas: lojas.map((l) => ({ id: l.id, nome: l.nome, antesDoTurno: turnos.has(l.id) ? quandoSai(turnos.get(l.id)! - MINUTOS_ANTES_DO_TURNO * 60_000, l) : null })),
      leitura: ajuste.leitura,
      fotos: [...fotos].sort((a, b) => ORDEM_DAS_FOTOS[a.situacao] - ORDEM_DAS_FOTOS[b.situacao] || b.em - a.em || (a.id < b.id ? -1 : 1)).map((f) => naLista(f, daLoja(f.lojaId))),
      certas: certas.map((c) => certaNaTela(c, daLoja(c.lojaId))),
      pede: oQuePede(fotos, certas, recados, lojas),
      semanas: lojas.flatMap((l) => {
        const semanas = asSemanas(fotos.filter((f) => f.lojaId === l.id), l.hoje);
        return semanas.some((s) => s.total) ? [{ lojaId: l.id, loja: l.nome, semanas, caiHa: caiHa(semanas) }] : [];
      }),
      mes: mes && {
        usadas: mes.usados, total: mes.total, acabam: acabamAntes(mes, hoje),
        lendo: podeLer('limpeza', mes, hoje, ajuste.quandoAcabando) === 'pode' ? 'tudo' : podeLer('prato', mes, hoje, ajuste.quandoAcabando) === 'pode' ? 'prato_vitrine' : 'nada',
      },
      ajustes: await this.ajustes.naTela(u, ajuste),
    };
  }

  /** A gaveta: a certa e a de agora, lado a lado, e ponto por ponto. */
  async uma(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<UmaFotoNaTela> {
    exigirFotos();
    const { foto, loja } = await this.achar(this.db, u, unidade, lojaId, id);
    const [certa] = await lerCertas(this.db, u.tenantId, [loja.id], { id: foto.certaId });
    const [agora] = await lerCertas(this.db, u.tenantId, [loja.id], { tarefaId: foto.tarefaId });
    const semGente = foto.gente === false || (foto.situacao === 'repetida' && (await aRepetidaNaoTemGente(this.db, u.tenantId, foto.id)));
    return {
      ...naLista(foto, loja), tipo: foto.tipo, foto: semGente ? foto.url : null, porQueNaoAparece: semGente ? null : foto.gente ? 'gente' : 'sem_saber',
      oQue: foto.respostas ? foto.pontos.map((ponto, i) => ({ ponto, resposta: foto.respostas![i] })) : [],
      certa: { url: certa.url, desde: certaNaTela(certa, loja).desde },
      agora: agora ? certaNaTela(agora, loja) : null,
      faltam: agora ? agora.pontos.flatMap((p, i) => (faltaNa(foto).includes(p) ? [i] : [])) : [],
      motivo: foto.situacao === 'sem_leitura' || foto.situacao === 'esperando' ? foto.motivo : null,
      pedida: foto.pedida, outra: foto.outra,
    };
  }

  /**
   * As tarefas da loja que podem ganhar uma foto certa, uma por título: a de todo dia nasce de novo a cada dia, e é uma só. As dos últimos 30 dias e as
   * que se repetem sozinhas, primeiro as que já chegam com foto.
   */
  async tarefas(u: AuthUser, unidade: string | null, lojaId: string): Promise<{ id: string; titulo: string; fotos: number; versao: number }[]> {
    exigirFotos();
    const [loja] = naHoraDela([await aLojaDaGravacao(this.db, u, unidade, lojaId)], this.relogio.agora());
    return linhas(
      await this.db.execute(sql`
        with dias as (
          select i.tarefa_def_id as id, count(*) filter (where i.fotos <> '[]'::jsonb)::int as fotos from tarefa_instancia i
           where i.tenant_id = ${u.tenantId}::uuid and i.unidade_id = ${loja.id}::uuid and i.data >= ${somarDias(loja.hoje, -DIAS_DA_FOTO)}::date and i.deleted_at is null
           group by 1),
        titulos as (
          select ${tituloIgual(sql`d.titulo`)} as igual, (array_agg(d.id order by d.created_at desc, d.id))[1] as id, coalesce(sum(x.fotos), 0)::int as fotos
            from tarefa_def d left join dias x on x.id = d.id
           where d.tenant_id = ${u.tenantId}::uuid and d.unidade_id = ${loja.id}::uuid and d.deleted_at is null and not ${foiPedida(sql`d`)} and (x.id is not null or d.recorrencia_tipo <> 'avulsa')
           group by 1)
        select d.id::text as id, d.titulo, t.fotos,
               coalesce((select c.versao from foto_certa c where c.tenant_id = d.tenant_id and c.unidade_id = d.unidade_id and c.saiu_em is null and ${valeParaATarefa(sql`c`, sql`d`)}
                          order by c.tarefa_def_id = d.id desc, c.versao desc, c.id limit 1), 0)::int as versao
          from titulos t join tarefa_def d on d.id = t.id
         order by t.fotos desc, t.igual collate "C", d.id`),
    ).map((l) => ({ id: String(l.id), titulo: String(l.titulo), fotos: Number(l.fotos), versao: Number(l.versao) }));
  }

  /**
   * "Pedir outra": uma tarefa de hoje para quem está com a desta foto, ou para quem está escalado no lugar dela. Uma por foto: dois toques, ou duas
   * pessoas, chegam à mesma. A que ninguém tem fica em aberto, na lista da loja.
   */
  async pedirOutra(u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<{ feito: string; repetido?: boolean }> {
    exigirFotos();
    exigirQueGrave(u);
    return naVez(this.db, 'foto', u.tenantId, async (tx) => {
      const { foto, loja } = await this.achar(tx, u, unidade, lojaId, id);
      if (foto.outra) return { feito: foto.outra.veio ? 'A outra foto já veio.' : 'A outra foto já está pedida em Tarefas.', repetido: true };
      if (!PEDE_OUTRA.includes(foto.situacao)) recusar('Esta foto já foi comparada. Atualize a tela.', 'FOTO_JA_SERVE', 409);
      const [agora] = await lerCertas(tx, u.tenantId, [loja.id], { tarefaId: foto.tarefaId });
      if (!agora) recusar('Esta tarefa não tem mais foto certa.', 'SEM_FOTO_CERTA', 409);
      const [def] = linhas(
        await tx.execute(sql`
          with de as (
            select i.tenant_id, i.unidade_id, d.setor_id, d.funcao_id, d.etiqueta_id, coalesce(i.colaborador_resolvido_id, d.colaborador_override_id) as fez
              from foto_conferida f join tarefa_instancia i on i.id = f.tarefa_instancia_id and i.tenant_id = f.tenant_id join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id
             where f.id = ${foto.id}::uuid and f.tenant_id = ${u.tenantId}::uuid),
          turno as (
            select e.colaborador_id, e.etiqueta_id, e.id from escala_alocacao e
             where e.tenant_id = ${u.tenantId}::uuid and e.unidade_id = ${loja.id}::uuid and e.data = ${loja.hoje}::date and e.colaborador_id is not null and ${TURNO_QUE_VALE})
          select de.setor_id::text as setor, de.funcao_id::text as funcao, de.etiqueta_id::text as etiqueta,
                 coalesce((select i.colaborador_resolvido_id from foto_certa c join tarefa_instancia i on i.tenant_id = c.tenant_id and i.unidade_id = c.unidade_id and i.data = ${loja.hoje}::date and i.deleted_at is null
                             join tarefa_def d on d.id = i.tarefa_def_id and d.tenant_id = i.tenant_id and ${valeParaATarefa(sql`c`, sql`d`)}
                            where c.id = ${agora.id}::uuid and i.colaborador_resolvido_id is not null order by i.id limit 1),
                          (select t.colaborador_id from turno t where t.colaborador_id = de.fez limit 1),
                          (select t.colaborador_id from turno t where t.etiqueta_id = de.etiqueta_id order by t.id limit 1))::text as dono
            from de`),
      );
      const titulo = `Tirar outra foto: ${foto.tarefa}`.slice(0, 200);
      const treino = await treinoDaTarefa(tx, u.tenantId, { lojaId: loja.id, titulo, dia: loja.hoje, horario: null, donoId: def?.dono ?? null }, new Date(this.relogio.agora()));
      const dono = treino ? null : (def?.dono ?? null);
      const novaId = uuidDeChave('foto-outra:', foto.id);
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into tarefa_def (id, tenant_id, unidade_id, setor_id, funcao_id, origem, titulo, descricao, etiqueta_id, recorrencia_tipo, recorrencia_config, prioridade, criado_por_id, criado_por_nivel)
        values (${novaId}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${def?.setor ?? null}::uuid, ${def?.funcao ?? null}::uuid, 'avulsa', ${titulo},
                ${`Tire uma foto nova, de perto e com luz. O que tem de aparecer: ${minha(frase(agora.pontos))}.`}, ${def?.etiqueta ?? null}::uuid, 'avulsa', ${JSON.stringify({ [DE_QUAL_TAREFA]: foto.tarefaId })}::jsonb,
                'alta', ${quem.id}::uuid, ${u.categoria})
        on conflict (id) do nothing`);
      await tx.execute(sql`
        insert into tarefa_instancia (id, tenant_id, unidade_id, tarefa_def_id, data, etiqueta_id, funcao_id, setor_id, colaborador_resolvido_id)
        values (${idTarefaInstancia(novaId, loja.id, loja.hoje)}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${novaId}::uuid, ${loja.hoje}::date, ${def?.etiqueta ?? null}::uuid, ${def?.funcao ?? null}::uuid,
                ${def?.setor ?? null}::uuid, ${dono}::uuid)
        on conflict (id) do nothing`);
      await tx.execute(sql`update foto_conferida set outra_tarefa_id = ${novaId}::uuid, updated_at = clock_timestamp() where id = ${foto.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await anotarFoto(this.auditoria, tx, u, 'outra_pedida', { foto: foto.nome, dia: foto.dia }, { unidadeId: loja.id, tipo: 'foto_conferida', id: foto.id });
      return { feito: dono ? 'Pedi outra foto. Ela está em Tarefas, com quem está no turno.' : 'Pedi outra foto. Ela está em Tarefas, em aberto: dê a alguém.' };
    });
  }

  /** A foto que a tela mostrou, conferida entre as lojas que a pessoa vê. */
  async achar(ex: Executor, u: AuthUser, unidade: string | null, lojaId: string, id: string): Promise<{ foto: FotoLida; loja: LojaNaFoto }> {
    const [loja] = naHoraDela([await aLojaDaGravacao(ex, u, unidade, lojaId)], this.relogio.agora());
    const [foto] = await lerFotos(ex, u.tenantId, [loja], id);
    if (!foto) throw SEM_ACHAR();
    return { foto, loja };
  }
}

/** "hoje, às 16:45", "amanhã, às 09:45". */
export function quandoSai(ms: number, loja: LojaNaFoto): string {
  const dia = loja.relogio.dia(ms);
  return `${dia === loja.hoje ? 'hoje' : dia === somarDias(loja.hoje, 1) ? 'amanhã' : brs(dia, loja.hoje)}, às ${loja.relogio.hora(ms)}`;
}
