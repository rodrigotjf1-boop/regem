import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { horaNoFuso } from '../../../common/data';
import { uuidDeChave } from '../../../common/id-deterministico';
import type { AreaPeloMister, LidoPeloMister, ProntoPeloMister, SemPronto } from '../../../common/pelo-mister';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { pilhaSemOsDados } from '../../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../../governo/governo.comum';
import { CameraPeloMisterService } from '../../camera-e-foto/camera-pelo-mister.service';
import { EntregadorPeloMisterService } from '../../entregador-de-fora/entregador-pelo-mister.service';
import { IaPeloMisterService } from '../../ia-do-dono/ia-pelo-mister.service';
import { LixoPeloMisterService } from '../../lixo/lixo-pelo-mister.service';
import { aFraseDaRecusa } from '../../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { PreparoPeloMisterService } from '../../quanto-preparar/preparo-pelo-mister.service';
import { ENDERECO_DO_REGEMCAST } from '../de-fora/catalogo';
import { ForaPeloMisterService } from '../de-fora/fora-pelo-mister.service';
import { TEXTOS_DAS_ACOES } from '../mister-acoes';
import { pinDaPagina } from '../mister-aprovacao.service';
import { MisterEntradaService, type QuemTocou } from '../mister-entrada.service';
import { semTabela } from '../mister-fiscal-avisos.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from '../mister-ferramentas.service';
import { linhas, pessoaDoGoverno as aPessoa } from '../mister-governo.comum';
import { comMotivo, MOTIVO_DO_PIN, motivoDoPerfil, type MotivoDaFerramenta } from '../mister-motivo';
import type { TurnoSemNome, TurnosSemNome } from '../mister-sem-nome';
import { FalhaDoEnvioDoMister, MisterNumeroService } from '../mister-numero.service';
import { botoesDaProposta } from '../mister-procedimentos';
import { MisterPropostasService } from '../mister-propostas.service';
import { lojaDaConversa, noEndereco } from '../mister-saude.service';
import type { Resposta } from '../mister.regras';
import type { Lugar, Peca } from './peca';
import {
  acaoDaPeca, acaoLigada, botoesDaPeca, cabeNaMensagem, ehAcaoDaPeca, ehAvisoDaPeca, falhouNaPeca, IDS_DAS_PECAS, lugarDaAcao, lugarDaConsulta, lugarDoAviso, motivoDaPeca, motivoDaRecusaDaPeca, PECAS, pecaDaAcao, pecaDaFerramenta, pecaDoAviso, pecaPodeIrA, preparadaNaPeca,
  TEXTOS_DAS_PECAS as T, type AcaoDasPecas, type FerramentaDaPeca, type IdDaPeca, type PropostaDaPeca, type TipoDasPecas,
} from './pecas';
import { botaoGravado, lerBotaoDaPeca, PREFIXO_DAS_PECAS, saiuDaPeca } from './pecas-avisos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PEÇAS PELO MISTER — a consulta, a proposta, o que se faz depois do toque, e os botões dos avisos. Um caminho só para todas: a área decide quem
// pode, o que sai e o motivo da recusa, e faz pelo serviço da tela dela.
//
//  • Os módulos das áreas são só da nuvem e não entram no do Mister (ERR-321): cada serviço é achado na hora, e só com a chave da peça ligada.
//  • O toque no botão de um aviso faz o que a mensagem mostrou, com o acesso de agora. O que mudou de lá para cá quem diz é a área, sem fazer nada.

/** O serviço de cada área. */
const SERVICOS: Record<IdDaPeca, Type<AreaPeloMister>> = { preparo: PreparoPeloMisterService, camera: CameraPeloMisterService, ia: IaPeloMisterService, entregador: EntregadorPeloMisterService, lixo: LixoPeloMisterService, sugestoes: ForaPeloMisterService };

/** O outro sistema que um botão abre. O endereço nunca vem do que está gravado. */
const OUTROS_SISTEMAS = { regemcast: { titulo: 'Abrir o RegemCast', url: ENDERECO_DO_REGEMCAST } } as const;

type Loja = { atual: string | null; nome: string };
type Feita = { feita: boolean; texto: string };
type NaoDeu = { erro: string; motivo?: MotivoDaFerramenta; rota?: string };
type Guardar = NonNullable<Parameters<MisterNumeroService['enviar']>[2]>;
interface Aviso { id: string; tenantId: string; unidadeId: string | null; tipo: string; situacao: string; dados: any }

export const TEXTOS_DO_TOQUE_NA_PECA = {
  naoESeu: 'Este aviso não é mais para você: o seu perfil não abre essa parte do Regem.',
  semPin: 'Para isto, falta o seu PIN de aprovação. Crie em Mister › Pessoas e toque de novo.',
  andando: 'Isto já está sendo feito. O resultado chega aqui.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const TOQUE = TEXTOS_DO_TOQUE_NA_PECA;

@Injectable()
export class MisterPecasService implements OnModuleInit {
  private readonly logger = new Logger('MisterPecas');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarPecas((nome, e, en, loja) => this.consultar(nome, e, en, loja));
    this.ferramentas.registrarSemNome((e) => this.turnosSemNome(e));
    this.entrada?.registrarBotao(PREFIXO_DAS_PECAS, (id, quem) => this.tocou(id, quem));
  }

  private area(id: IdDaPeca): AreaPeloMister | null {
    if (!PECAS[id].ligada()) return null;
    try {
      return this.moduleRef?.get(SERVICOS[id], { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  // ─── Consultar ─────────────────────────────────────────────────────────────

  async consultar(nome: FerramentaDaPeca, e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const id = pecaDaFerramenta(nome);
    const r = await this.pelaArea(id, e, 'naoLi', lugarDaConsulta(id, en), (area) => area.consultar(aPessoa(e), lojaDaConversa(e, loja), en, { valores: e.verValores }));
    if ('erro' in r) return recusaDaPeca(r);
    return { ok: true, dados: r.dados, ...(r.rota ? { abrir: [{ rotulo: r.rotulo ?? 'Abrir no Regem', url: noEndereco(r.rota) }] } : {}) };
  }

  /** Os turnos de que nenhuma consulta diz quem estava (OL4). A leitura que falhou esconde de todos. */
  async turnosSemNome(e: EscopoDoMister): Promise<TurnosSemNome> {
    try {
      const turnos: TurnoSemNome[] = [];
      for (const id of IDS_DAS_PECAS) turnos.push(...((await this.area(id)?.turnosSemNome?.(aPessoa(e))) ?? []));
      return turnos;
    } catch (err) {
      this.logger.error(`não li os turnos sem nome: nenhum nome sai (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return null;
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  /** A conferência do que foi ditado, sem gravar nada. */
  async preparar(e: EscopoDoMister, acao: AcaoDasPecas, en: Record<string, unknown>, loja: Loja): Promise<PropostaDaPeca | NaoDeu> {
    const id = pecaDaAcao(acao);
    if (!acaoLigada(acao)) return { erro: PECAS[id].indisponivel };
    const r = await this.pelaArea(id, e, 'naoPreparei', lugarDaAcao(acao), (area) => area.preparar(aPessoa(e), lojaDaConversa(e, loja), acao, en, { valores: e.verValores }));
    if ('erro' in r) return r;
    const p = preparadaNaPeca(acao, r);
    return acaoDaPeca(acao).nivel === 'pin' || cabeNaMensagem(acao, p.resumo) ? p : { erro: T.comprido(lugarDaAcao(acao).onde), rota: lugarDaAcao(acao).rota };
  }

  /** As recusas da consulta e da proposta, com o motivo. */
  private async pelaArea<R extends LidoPeloMister | ProntoPeloMister>(
    id: IdDaPeca, e: EscopoDoMister, falhou: 'naoLi' | 'naoPreparei', lugar: Lugar, fazer: (a: AreaPeloMister) => Promise<R | SemPronto>,
  ): Promise<R | NaoDeu> {
    const peca: Peca = PECAS[id];
    const area = this.area(id);
    if (!area) return { erro: peca.indisponivel };
    if (!peca.ve(e)) return { erro: peca.semAcesso, motivo: motivoDoPerfil(peca.quemVe) };
    if (e.pinPendente) return falhou === 'naoLi' ? { erro: SESSAO_PEDE_PIN } : { erro: T.pedeOPin, motivo: MOTIVO_DO_PIN };
    try {
      const r = await fazer(area);
      return 'erro' in r ? { erro: r.erro, motivo: motivoDaPeca(r, peca, lugar), rota: r.rota } : r;
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return { erro: aFraseDaRecusa(err) };
      this.logger.error(`${id}: a área não respondeu (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T[falhou](lugar.onde), rota: lugar.rota };
    }
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any; respondidaEm?: unknown }, e: EscopoDoMister): Promise<Feita> {
    const nao = (texto: string): Feita => ({ feita: false, texto });
    const acao = p.procedimento;
    if (!ehAcaoDaPeca(acao) || !acaoLigada(acao)) return nao(T.desligado);
    const area = this.area(pecaDaAcao(acao));
    const { lojaId, ditado } = p.parametros ?? {};
    if (!area || !ditado) return nao(T.desligado);
    // Cada toque é um pedido: a proposta igual, de outra hora, é a mesma linha.
    const chave = uuidDeChave('mister:peca:', p.id, ':', p.respondidaEm ? new Date(p.respondidaEm as any).toISOString() : '');
    try {
      const r = await area.fazer(aPessoa(e), acao, { lojaId: lojaId ?? null, ditado }, chave);
      return { feita: r.feito, texto: r.texto };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return nao(motivoDaRecusaDaPeca(aFraseDaRecusa(err)));
      this.logger.error(`a proposta ${p.id} (${acao}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(falhouNaPeca(acao));
    }
  }

  // ─── O toque no botão de um aviso ──────────────────────────────────────────

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDaPeca(botaoId);
    const a = b && quem.vinculos.length ? await this.oAviso(b.aviso, quem.vinculos.map((v) => v.tenantId)) : null;
    if (!b || !a || !ehAvisoDaPeca(a.tipo)) return false;
    try {
      if (!PECAS[pecaDoAviso(a.tipo)].ligada()) return await this.dizer(quem, { texto: PECAS[pecaDoAviso(a.tipo)].indisponivel });
      const e = await this.ferramentas.escopoDaTela(a.tenantId, quem.vinculos.find((v) => v.tenantId === a.tenantId)!.colaboradorId);
      if (!e || !eDela(a, e)) return await this.dizer(quem, { texto: TOQUE.naoESeu });
      return await this.fazerDoAviso({ ...a, tipo: a.tipo }, b.qual, e, quem);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return this.dizer(quem, { texto: `Não deu: ${motivoDaRecusaDaPeca(aFraseDaRecusa(err))}` });
      this.logger.error(`o botão do aviso ${a.tipo} não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem, { texto: TOQUE.falhou });
    }
  }

  private async fazerDoAviso(a: Aviso & { tipo: TipoDasPecas }, qual: number, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    const guardar: Guardar = { tenantId: e.tenantId, unidadeId: a.unidadeId, colaboradorId: e.colaboradorId, tipo: 'resposta' };
    const daTela = { titulo: 'Abrir no Regem', url: noEndereco(lugarDoAviso(a.tipo).rota) };
    const b = botaoGravado(a, qual);
    // Abrir a tela vale sempre, também depois que o aviso fechou.
    if (b && 'rota' in b) return this.dizer(quem, { texto: b.diz, link: { ...daTela, url: noEndereco(b.rota) } });
    if (b && 'fora' in b) return this.dizer(quem, { texto: b.diz, link: OUTROS_SISTEMAS[b.fora] });
    if (b && 'responde' in b) return this.dizer(quem, { texto: b.responde }, guardar);
    if (!b || a.situacao !== 'aberto' || !ehAcaoDaPeca(b.faz.acao) || !acaoLigada(b.faz.acao)) return this.dizer(quem, { texto: saiuDaPeca(a), link: daTela });
    const acao = b.faz.acao;
    const def = acaoDaPeca(acao);
    if (!def.pode(e)) return this.dizer(quem, { texto: TOQUE.naoESeu });
    // No WhatsApp, espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;
    if (def.nivel === 'pin' && (await pinDaPagina(this.db, e.tenantId, e.colaboradorId, 'tela')).tipo === 'criar') return this.dizer(quem, { texto: TOQUE.semPin });
    const g = await this.gravar(e, acao, preparadaNaPeca(acao, b.faz.pronto));
    if (!g) return this.dizer(quem, { texto: TOQUE.andando });
    if (def.nivel === 'pin') {
      await this.propostas.enviarLink(g.id, e.colaboradorId, quem.telefone, TEXTOS_DAS_ACOES.linkDaAcao(preparadaNaPeca(acao, b.faz.pronto).resumo, horaNoFuso(new Date(g.venceEm))));
      return true;
    }
    // V125: o toque já é o sim ao que a mensagem mostrou, e a proposta leva o mesmo conteúdo.
    return (await this.propostas.responder(botoesDaProposta(g.id, botoesDaPeca(acao))[0].id, quem)) ? true : this.dizer(quem, { texto: TOQUE.falhou });
  }

  /** A mesma linha que `propor_acao` grava: só a última espera resposta. */
  private gravar(e: EscopoDoMister, acao: AcaoDasPecas, p: PropostaDaPeca): Promise<{ id: string; venceEm: string | Date } | null> {
    const { nivel, prazoMin } = acaoDaPeca(acao);
    return this.propostas.gravarDaConversa(
      e.tenantId, p.unidadeId, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', p.alvo), acao, nivel, { ...p.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, prazoMin,
    );
  }

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async oAviso(id: string, empresas: readonly string[]): Promise<Aviso | null> {
    try {
      const [a] = linhas(await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, situacao, dados from mister_aviso
         where id = ${id}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`)) as Aviso[];
      return a ?? null;
    } catch (err) {
      if (semTabela(err)) return null;
      throw err;
    }
  }
  private async dizer(quem: QuemTocou, resposta: Resposta, guardar?: Guardar): Promise<true> {
    try {
      await this.numero.enviar(quem.telefone, resposta, guardar);
    } catch (err) {
      this.logger.warn(`a resposta do botão de uma peça não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

/** A mesma régua da entrega, com o perfil e a loja de agora. */
const eDela = (a: Aviso, e: EscopoDoMister): boolean => pecaPodeIrA(a, e) && (!a.unidadeId || e.lojas.some((l) => l.id === a.unidadeId));

/** A recusa, com o motivo e o link da tela quando é lá que se faz. */
export const recusaDaPeca = (r: NaoDeu): ResultadoDaFerramenta => ({
  ...(r.motivo ? comMotivo(r.erro, r.motivo) : { ok: false, dados: { erro: r.erro } }),
  ...(r.rota ? { abrir: [{ rotulo: 'Abrir no Regem', url: noEndereco(r.rota) }] } : {}),
});
