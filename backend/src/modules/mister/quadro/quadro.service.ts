import { BadRequestException, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { AuthUser } from '../../../auth/auth-user';
import { podeAcessar } from '../../../auth/permissoes';
import { dataNoFuso, horaNoFuso } from '../../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { ehArea, type Area } from '../mister-areas';
import { usuarioDaTela } from '../mister-contas.service';
import { MisterFerramentasService, type EscopoDoMister } from '../mister-ferramentas.service';
import { MisterParaVoceService } from '../mister-para-voce.service';
import type { NivelDoMister } from '../mister-agente.regras';
import { leitoresDe } from './leitores';
import { areaDaFerramenta, quadroNaConversa } from './quadro-ferramenta';
import { lerArea, plural, semDado, type ContextoDoQuadro, type LeitorDaArea, type LinhaDoQuadro } from './quadro.comum';

// O QUADRO DAS ÁREAS (PV2a): Mister › Para você, a ferramenta `quadro_das_areas` da conversa e quem mais precisar saber como a loja está.
// A lista de áreas nasce aqui, pelo acesso de AGORA da pessoa: a que ela não pode ver nem é lida.

/** Quantas áreas são lidas ao mesmo tempo: o quadro não segura as conexões das telas. */
const DE_CADA_VEZ = 3;
const SEM_LOJA = { texto: 'O seu cadastro não está ligado a uma loja. Quem acerta é o presidente.', completar: null };

export interface CartaoEsperando {
  id: string;
  titulo: string;
  /** Até quando responder: um instante ou o dia. */
  ate: string | null;
}
export interface AreaDoQuadro extends LinhaDoQuadro {
  /** O que está em "O que espera por você" desta área. */
  esperando: CartaoEsperando[];
}
export interface QuadroDasAreas {
  lidoEm: string;
  nivel: NivelDoMister;
  /** A loja que o quadro mostra. Nula: todas as lojas da empresa. */
  loja: { id: string; nome: string } | null;
  areas: AreaDoQuadro[];
}

/** A área com cartão esperando a pessoa sempre pede: o quadro nunca diz "em dia" do que está na lista logo acima. */
export function comOQueEspera(l: LinhaDoQuadro, esperando: CartaoEsperando[]): AreaDoQuadro {
  if (!esperando.length || l.situacao === 'pede') return { ...l, esperando };
  return { ...l, situacao: 'pede', numero: plural(esperando.length, 'resposta sua esperada', 'respostas suas esperadas'), esperando };
}

/** Faz todos, `n` de cada vez, e devolve na ordem do pedido. */
export async function deCadaVez<T, R>(n: number, itens: readonly T[], fazer: (item: T) => Promise<R>): Promise<R[]> {
  const saida = new Array<R>(itens.length);
  let proximo = 0;
  const um = async (): Promise<void> => {
    while (proximo < itens.length) {
      const i = proximo++;
      saida[i] = await fazer(itens[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, um));
  return saida;
}

@Injectable()
export class MisterQuadroService implements OnModuleInit {
  private readonly logger = new Logger('MisterQuadro');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly paraVoce: MisterParaVoceService,
    private readonly modulos: ModuleRef,
    private readonly ferramentas: MisterFerramentasService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarQuadro(async (e, en, loja) => {
      const area = areaDaFerramenta(en.areaDaLoja);
      if (area && !leitoresDe(e.nivel).some((l) => l.area === area)) return { ok: false, dados: { erro: `A área ${area} é só do presidente.` } };
      const agora = new Date();
      return { ok: true, dados: quadroNaConversa(await this.montar(e, loja.atual, area, agora), horaNoFuso(agora)) };
    });
  }

  /** A tela: a loja do filtro e, no "Tentar de novo", só uma área. */
  async daTela(user: AuthUser, q: { loja?: unknown; area?: unknown }): Promise<QuadroDasAreas> {
    const e = await this.paraVoce.escopo(user);
    return this.montar(e, this.paraVoce.lojaDoFiltro(e, q.loja), this.areaDoFiltro(e, q.area));
  }

  private areaDoFiltro(e: EscopoDoMister, area: unknown): Area | null {
    if (area === undefined || area === null || area === '') return null;
    if (!ehArea(area) || !leitoresDe(e.nivel).some((l) => l.area === area)) throw new BadRequestException('Área desconhecida.');
    return area;
  }

  /** O mesmo quadro para a tela e para a conversa. `loja` já conferida entre as da pessoa. */
  async montar(e: EscopoDoMister, loja: string | null, soArea: Area | null = null, agora = new Date()): Promise<QuadroDasAreas> {
    const leitores = leitoresDe(e.nivel).filter((l) => !soArea || l.area === soArea);
    const lidoEm = agora.toISOString();
    if (e.semLoja) return { lidoEm, nivel: e.nivel, loja: null, areas: leitores.map((l) => ({ ...semDado(l, SEM_LOJA, null), esperando: [] })) };
    // O gerente só tem a loja dele, mesmo quando ninguém escolheu uma.
    const unidade = loja ?? e.presa ?? null;
    const c = this.contexto(e, unidade, agora);
    const pode = (chave: string): boolean => podeAcessar(e.permissoes, chave as never);
    const [linhas, esperando] = await Promise.all([
      deCadaVez(DE_CADA_VEZ, leitores, (l) => lerArea(l, c, pode, (erro) => this.anotar(l, erro))),
      this.paraVoce.esperando(e, loja),
    ]);
    return {
      lidoEm,
      nivel: e.nivel,
      loja: (unidade && c.lojas[0]) || (e.lojas.length === 1 ? e.lojas[0] : null),
      areas: linhas.map((l) => comOQueEspera(l, esperando.filter((i) => i.area === l.area).map(({ id, titulo, ate }) => ({ id, titulo, ate })))),
    };
  }

  private contexto(e: EscopoDoMister, unidade: string | null, agora: Date): ContextoDoQuadro {
    return {
      db: this.db, user: usuarioDaTela(e), tenantId: e.tenantId, presidente: e.nivel === 'presidente', unidade,
      lojas: unidade ? e.lojas.filter((l) => l.id === unidade) : e.lojas,
      agora, hoje: dataNoFuso(agora), verValores: e.verValores && !e.pinPendente,
      achar: (classe) => this.modulos.get(classe, { strict: false }),
    };
  }

  /** A área que não respondeu já diz isso na tela; aqui fica o motivo, para o suporte. */
  private anotar(l: LeitorDaArea, erro: unknown): void {
    this.logger.warn(`a área "${l.area}" não foi lida inteira: ${String((erro as Error)?.message ?? erro).slice(0, 200)}`);
  }
}
