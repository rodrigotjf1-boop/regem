import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { uniformeGuardado, type Uniforme } from '../contrato/uniforme';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { prazosDasPessoasDisponivel, prazosParaEla } from '../prazos-pessoas/prazos-pessoas.comum';
import { contarSituacoes, exameDeSaida, mesesDoExame, ordemDaLista, type Situacao } from './contas-da-saude';
import { FiltroDaEquipeDto } from './dto/saude-trabalho.dto';
import {
  comMaiuscula, faixaDaEquipe, foraDaLista, oQuePedeVoce, seloDoGrupo, type ExameDeSaidaNaTela, type Faixa, type PedeVoce,
} from './frases-da-saude';
import { gavetaDaPessoa, gavetaDeQuemSaiu, linhaDaPessoa, pedidoQueVale, type GavetaDaPessoa, type LinhaDaPessoa } from './pessoa-na-tela';
import { DE_ONDE_VEIO, ehMaquina, EXAME, GRUPOS, PALAVRAS_DO_TREINO, type Grupo } from './regras-da-saude';
import { SaudeCasoService } from './saude-caso.service';
import {
  ehPresidente, exigirDisponivel, idDaPessoa, linhas, naoAchei, oQueVe, oQueVeDaPessoa, podeGravar, porQueSoLe, saudeESegurancaDisponivel, type Executor,
} from './saude-trabalho.comum';
import { lerEquipeDaSaude, oQueVale, type EquipeDaSaude, type PessoaLida, type QuemSaiu } from './saude-trabalho.leitura';

// A LISTA E A GAVETA da saúde e segurança. As duas, e a resposta de cada gravação, saem da mesma leitura (`lerEquipeDaSaude`) e das mesmas
// contas: a linha, a contagem, a faixa, "O que pede você" e a gaveta nunca se desencontram (V74).

// ─── Uma pessoa aberta ───────────────────────────────────────────────────────

/** Quem trabalha hoje (`x`) ou quem saiu há pouco (`s`), como quem pede a vê. */
export type Aberta = { e: EquipeDaSaude; x: PessoaLida; s: null } | { e: EquipeDaSaude; x: null; s: QuemSaiu };

/**
 * A pessoa como está agora, no recorte de quem pede. De outra loja, de outra empresa, fora da equipe ou inexistente: a mesma resposta, que
 * não diz qual das quatro (V130).
 */
export async function abrirPessoa(ex: Executor, u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<Aberta> {
  const e = await lerEquipeDaSaude(ex, oQueVeDaPessoa(u, unidade), agora, [id]);
  const [x] = e.pessoas;
  if (x) return { e, x, s: null };
  const [s] = e.sairam;
  if (s) return { e, x: null, s };
  throw naoAchei('Esta pessoa não está na equipe de hoje.', 'PESSOA_NAO_ENCONTRADA');
}

/** O uniforme que a loja da pessoa dá (Pessoas › Contratação › Ajustes): as peças dele também são entregues por aqui. */
export async function uniformeDaLoja(ex: Executor, tenantId: string, loja: string | null): Promise<Uniforme | null> {
  if (!loja) return null;
  const [l] = linhas(await ex.execute(sql`select uniforme from contratacao_ajuste where tenant_id = ${tenantId}::uuid and unidade_id = ${loja}::uuid`));
  return uniformeGuardado(l?.uniforme ?? null);
}

/** A gaveta de quem foi aberto, com o que quem pede pode fazer nela. */
export async function gavetaDe(ex: Executor, u: AuthUser, a: Aberta): Promise<GavetaDaPessoa> {
  const saidaNaRescisao = prazosDasPessoasDisponivel();
  if (a.s) return gavetaDeQuemSaiu(a.s, porQueSoLe(u, a.s), saidaNaRescisao);
  const { e, x } = a;
  return gavetaDaPessoa(x, {
    v: oQueVale(e, x.loja), ajustes: e.ajustes, funcoes: e.funcoes, uniforme: await uniformeDaLoja(ex, u.tenantId, x.loja.id), soLe: porQueSoLe(u, { id: x.p.id, nivel: x.nivel }),
    saidaNaRescisao,
  });
}

// ─── A lista ─────────────────────────────────────────────────────────────────

/** "O que cada função pede", como a tela mostra. Quem muda é o presidente, por outra porta. */
export interface GrupoNaTela {
  grupo: Grupo;
  nome: string;
  /** "Exame todo ano", já com o ajuste da empresa. */
  selo: string;
  deOnde: string;
  equipamento: readonly string[];
  /** As máquinas em que alguém do grupo só mexe com o treino: "Moedor de carne". */
  maquinas: string[];
  /** As funções do cadastro que apontam para ele. */
  funcoes: string[];
}

export interface ListaDaEquipe {
  hoje: string;
  presidente: boolean;
  /** Falso para o suporte da DMS, que só lê. */
  podeGravar: boolean;
  /** Para o filtro: só quando quem pede vê mais de uma. */
  lojas: Array<{ id: string; nome: string }>;
  faixa: Faixa | null;
  pede: PedeVoce[];
  cadaFuncao: GrupoNaTela[];
  contagem: Record<Situacao | 'todos', number>;
  linhas: LinhaDaPessoa[];
  /** Quantas pessoas há, sem filtro, e de quantas ninguém disse nem uma data de exame. */
  datas: { pessoas: number; semNenhuma: number };
  foraDaLista: ReturnType<typeof foraDaLista>;
}

export function gruposNaTela(e: Pick<EquipeDaSaude, 'ajustes' | 'pede' | 'funcoes'>): GrupoNaTela[] {
  const v = { ajuste: e.ajustes, pede: e.pede };
  return GRUPOS.map((grupo) => {
    const g = e.pede[grupo];
    const doAjuste = e.ajustes.exames === 'anual' && g.meses > EXAME.mesesComRisco;
    return {
      grupo, nome: g.nome, selo: seloDoGrupo(mesesDoExame(grupo, v)), deOnde: doAjuste ? 'Do ajuste da empresa, todo ano para todos' : comMaiuscula(DE_ONDE_VEIO[g.origem]),
      equipamento: g.equipamento, maquinas: g.treinos.filter(ehMaquina).map((t) => PALAVRAS_DO_TREINO[t].nome),
      funcoes: [...e.funcoes.values()].filter((f) => f.grupo === grupo && !f.excluida).map((f) => f.nome),
    };
  });
}

/** As funções de quem está na equipe, e as de quem vai mudar, que ninguém ligou a um grupo. */
export function funcoesSemGrupo(e: Pick<EquipeDaSaude, 'pessoas' | 'funcoes'>): Array<{ id: string; nome: string }> {
  const usadas = new Set(e.pessoas.flatMap((x) => [x.funcaoId, x.mudanca?.funcaoId ?? null]));
  return [...e.funcoes.values()].filter((f) => usadas.has(f.id) && f.grupo === null).map(({ id, nome }) => ({ id, nome }));
}

const simples = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

@Injectable()
export class SaudeTrabalhoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly casos: SaudeCasoService) {}

  /** Se a tela existe (o menu usa a mesma régua, em `/modulos/meus`). */
  disponibilidade(): { disponivel: boolean } {
    return { disponivel: saudeESegurancaDisponivel() };
  }

  /** A lista do filtro, com quantos há em cada situação. A faixa e o que pede a pessoa não mudam com o filtro. */
  async lista(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<ListaDaEquipe> {
    exigirDisponivel();
    const f = lerPelaPorta(FiltroDaEquipeDto, consulta);
    const visao = oQueVe(u, unidade);
    const e = await lerEquipeDaSaude(this.db, visao, agora);
    const todas = e.pessoas
      .map((x) => ({
        x, p: x.p, id: x.p.id, nome: x.p.nome, conta: x.conta, loja: x.loja, pedidoPara: pedidoQueVale(x)?.paraODia ?? null, comOutro: porQueSoLe(u, { id: x.p.id, nivel: x.nivel }) !== null,
      }))
      .sort(ordemDaLista);
    const busca = simples((f.busca ?? '').trim());
    const doFiltro = todas.filter(
      ({ x }) => (visao.unidade !== null || !f.loja || x.loja.id === f.loja.toLowerCase()) && (!busca || simples([x.p.nome, x.p.funcao, x.loja.nome].join(' ')).includes(busca)),
    );
    return {
      hoje: e.lojas.de(visao.unidade).hoje, presidente: visao.presidente, podeGravar: podeGravar(u),
      lojas: visao.unidade || e.lojas.todas.length < 2 ? [] : e.lojas.todas.map((l) => ({ id: l.id!, nome: l.nome })),
      faixa: faixaDaEquipe(todas, e.ajustes),
      pede: [...(await this.casos.pedem(u, unidade, agora)), ...oQuePedeVoce(todas, await this.saidas(u, e), ehPresidente(u) ? funcoesSemGrupo(e).map((x) => x.nome) : [])],
      cadaFuncao: gruposNaTela(e), contagem: contarSituacoes(doFiltro),
      linhas: doFiltro.filter(({ conta }) => !f.situacao || conta.situacao === f.situacao).map(({ x }) => linhaDaPessoa(x, oQueVale(e, x.loja))),
      datas: { pessoas: todas.length, semNenhuma: todas.filter(({ conta }) => !conta.exame).length }, foraDaLista: foraDaLista(e),
    };
  }

  /**
   * Quem saiu e ainda deve o exame de saída, só para quem pode anotá-lo. Com os prazos das pessoas ligados, ele é um passo da rescisão: some
   * daqui para quem não tem aquela tela, em vez de pedir o que a pessoa não consegue fazer.
   */
  private async saidas(u: AuthUser, e: EquipeDaSaude): Promise<ExameDeSaidaNaTela[]> {
    const devem = e.sairam.filter((s) => porQueSoLe(u, s) === null).flatMap((s) => {
      const { ate, situacao } = exameDeSaida(s.exames, s.saiuEm);
      return situacao === 'falta' ? [{ id: s.id, nome: s.nome, loja: s.loja.id, ate, hoje: s.loja.hoje }] : [];
    });
    if (devem.length && prazosDasPessoasDisponivel() && !(await prazosParaEla(this.db, u))) return [];
    return devem;
  }

  async gaveta(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<GavetaDaPessoa> {
    exigirDisponivel();
    return gavetaDe(this.db, u, await abrirPessoa(this.db, u, unidade, idDaPessoa(id), agora));
  }
}
