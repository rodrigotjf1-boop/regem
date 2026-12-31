import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { avaliacoesComResposta } from '../../common/avaliacoes-com-resposta';
import { hojeISO } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AvaliacoesPeloMisterService, type PedidoDaReputacao } from '../avaliacoes-resposta/pelo-mister/avaliacoes-pelo-mister.service';
import type { SemPronto } from '../avaliacoes-resposta/pelo-mister/na-conversa';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import {
  DEFINICOES_DA_REPUTACAO, falhouNaReputacao, lerPerguntaDaReputacao, motivoDaRecusaDaReputacao, ondeConferirAReputacao, podeNaReputacao, propostaDaReputacao, temValorNaReputacao,
  TEXTOS_DA_REPUTACAO_NO_MISTER as T, type AcaoDaReputacao, type ParametrosDaReputacao, type PropostaDaReputacao,
} from './mister-acoes-reputacao';
import { pinDaPagina } from './mister-aprovacao.service';
import { linhaDaReputacao, reputacaoPodeIrA, TIPOS_DA_REPUTACAO } from './mister-avisos-reputacao';
import { MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, mensagemDe, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comMotivo, MOTIVO_DO_PIN, type MotivoDaFerramenta } from './mister-motivo';
import type { MisterPropostasService } from './mister-propostas.service';
import { lojaDaConversa, noEndereco } from './mister-saude.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS AVALIAÇÕES E QUEM TEVE PROBLEMA NO MISTER (fase RC5; as regras e as frases em `mister-acoes-reputacao.ts` e, do lado da tela, em
// `avaliacoes-resposta/pelo-mister/na-conversa.ts`).
//
//  • `clientes_e_avaliacoes` responde com o que a tela mostra a quem pergunta: ao gerente, só a loja dele, e nenhum valor.
//  • Publicar e mandar com brinde vão pelo PIN; a desculpa sozinha e o recado, pelo toque. Quem faz é o serviço da tela, com o que a mensagem mostrou.
//  • Um sim faz uma vez só: a tentativa é da resposta da pessoa, e a repetição da mesma devolve o que a primeira fez (V149).

type Loja = { atual: string | null; nome: string };
/** `rota`: onde a tela resolve o que a conversa não faz. */
export type NaoDeuNaReputacao = { erro: string; motivo?: MotivoDaFerramenta; rota?: string };
type Feita = { feita: boolean; texto: string };

/** Por quanto tempo um aviso entregue ainda é o assunto da conversa. */
const AVISO_NA_CONVERSA_MS = 72 * 60 * 60_000;
const SO_NA_TELA: MotivoDaFerramenta = { motivo: 'so_na_tela', caminhos: ['abrir a tela do Regem, pelo link que vai logo depois desta resposta'] };

/** Achado na hora: o módulo das avaliações é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligado aqui, ou sem o módulo. */
export function servicoDaReputacao(moduleRef: ModuleRef | undefined): AvaliacoesPeloMisterService | null {
  if (!avaliacoesComResposta()) return null;
  try {
    return moduleRef?.get(AvaliacoesPeloMisterService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

/** Uma proposta por pessoa, ação e assunto, na chave que `propor_acao` usa: entre o toque e o pedido por escrito, só o último espera resposta. Nulo: já está sendo feita. */
export function gravarPedidoDaReputacao(propostas: MisterPropostasService, e: EscopoDoMister, acao: AcaoDaReputacao, p: PropostaDaReputacao): Promise<{ id: string; venceEm: string | Date } | null> {
  const { nivel, prazoMin } = DEFINICOES_DA_REPUTACAO[acao];
  return propostas.gravarDaConversa(
    e.tenantId, p.unidadeId, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', `${p.alvo}:${p.unidadeId ?? 'empresa'}`), acao, nivel,
    { ...p.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, prazoMin,
  );
}

const abrir = (rota: string | undefined): Pick<ResultadoDaFerramenta, 'abrir'> => (rota ? { abrir: [{ rotulo: 'Abrir no Regem', url: noEndereco(rota) }] } : {});
/** A recusa de `propor_acao`, com o link da tela quando é lá que se faz. */
export const recusaDaReputacao = (r: NaoDeuNaReputacao): ResultadoDaFerramenta => ({ ...(r.motivo ? comMotivo(r.erro, r.motivo) : { ok: false, dados: { erro: r.erro } }), ...abrir(r.rota) });

@Injectable()
export class MisterReputacaoService implements OnModuleInit {
  private readonly logger = new Logger('MisterReputacao');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarReputacao((e, en, loja) => this.consulta(e, en, loja));
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  // ─── A consulta ────────────────────────────────────────────────────────────

  /** `clientes_e_avaliacoes`: o que a tela desta pessoa mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const s = servicoDaReputacao(this.moduleRef);
    if (!s) return recusa(T.indisponivel);
    const q = lerPerguntaDaReputacao(en);
    if ('erro' in q) return recusa(q.erro);
    if (semOPin(e, temValorNaReputacao(q.assunto))) return comMotivo(T.pinDaSessao, MOTIVO_DO_PIN);
    try {
      const r = await s.consultar(aPessoa(e), lojaDaConversa(e, loja), q);
      return 'erro' in r ? { ...recusa(r.erro), ...abrir(r.rota) } : { ok: r.ok, dados: r.dados };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return recusa(mensagemDe(err));
      this.logger.error(`as avaliações e quem teve problema não foram lidos (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  /** O que se vai fazer, conferido com a tela de agora. Não grava, não publica e não manda nada. */
  async preparar(e: EscopoDoMister, c: ParametrosDaReputacao, loja: Loja): Promise<PropostaDaReputacao | NaoDeuNaReputacao> {
    if (semOPin(e, temValorNaReputacao(c.acao))) return { erro: T.pinDaSessao, motivo: MOTIVO_DO_PIN };
    return this.doPedido(e, c.acao, lojaDaConversa(e, loja), c.pedido);
  }

  /** O mesmo, a partir de um botão: a loja e o que se pede são os do aviso. */
  async doPedido(e: EscopoDoMister, acao: AcaoDaReputacao, unidade: string | null, pedido: PedidoDaReputacao): Promise<PropostaDaReputacao | NaoDeuNaReputacao> {
    const s = servicoDaReputacao(this.moduleRef);
    if (!s) return { erro: T.indisponivel };
    try {
      const p = await s.preparar(aPessoa(e), unidade, pedido);
      if ('erro' in p) return naTela(p);
      if (await this.faltaOPin(e, acao))
        return {
          erro: `${T.semPin} Cria-se em Mister › Pessoas.`,
          motivo: { motivo: 'falta_dado', caminhos: ['criar o PIN de aprovação em Mister › Pessoas, e pedir de novo', `fazer pela tela, em ${ondeConferirAReputacao(acao)}, também com o PIN`] },
        };
      return propostaDaReputacao(acao, p);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return { erro: mensagemDe(err) };
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei(acao) };
    }
  }

  private async faltaOPin(e: EscopoDoMister, acao: AcaoDaReputacao): Promise<boolean> {
    return DEFINICOES_DA_REPUTACAO[acao].nivel === 'pin' && (await pinDaPagina(this.db, e.tenantId, e.colaboradorId, 'tela')).tipo === 'criar';
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /**
   * O que a mensagem mostrou, pelo serviço da tela, que confere de novo a versão, o texto, a pessoa e o limite. A recusa vai com o motivo dela (V131). A mesma linha de proposta
   * volta a ser usada no pedido seguinte: a tentativa é da RESPOSTA da pessoa, nunca só da linha.
   */
  async executar(p: { id: string; procedimento: string; parametros: any; respondidaEm?: unknown }, e: EscopoDoMister): Promise<Feita> {
    const nao = (texto: string): Feita => ({ feita: false, texto });
    const acao = p.procedimento as AcaoDaReputacao;
    const ditado = p.parametros?.ditado;
    if (!podeNaReputacao(e, acao)) return nao(T.perdeuOAcesso);
    if (!ditado) return nao(T.incompleto);
    const s = servicoDaReputacao(this.moduleRef);
    if (!s) return nao(T.desligado);
    const sim = p.respondidaEm ? new Date(p.respondidaEm as string | Date).toISOString() : hojeISO();
    try {
      const r = await s.fazer(aPessoa(e), ditado, uuidDeChave('mister:reputacao:', p.id, ':', sim));
      return r.feita ? r : nao(motivoDaRecusaDaReputacao({ message: r.texto }));
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        const r = err.getResponse() as any;
        return nao(motivoDaRecusaDaReputacao(typeof r === 'string' ? { message: r } : r));
      }
      this.logger.error(`a proposta ${p.id} (${acao}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(falhouNaReputacao(acao));
    }
  }

  // ─── O que está em andamento ───────────────────────────────────────────────

  /** Os avisos daqui que esta pessoa recebeu e continuam abertos: é por eles que "manda", "deixa mais curto" e "agora não" têm de quê. Nunca lança. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (e.pinPendente || !servicoDaReputacao(this.moduleRef)) return [];
    try {
      const desde = new Date(Date.now() - AVISO_NA_CONVERSA_MS).toISOString();
      const avisos = linhas(await this.db.execute(sql`
        select a.titulo, a.tipo, a.unidade_id::text as "unidadeId", a.dados from mister_aviso a
         where a.tenant_id = ${e.tenantId}::uuid and a.situacao = 'aberto' and a.tipo in (${sql.join(TIPOS_DA_REPUTACAO.map((t) => sql`${t}`), sql`, `)})
           ${e.nivel === 'presidente' ? sql`` : sql`and a.unidade_id = any(${`{${e.lojas.map((l) => l.id).join(',')}}`}::uuid[])`}
           and exists (
             select 1 from jsonb_array_elements(a.entregas) x
              where (x ->> 'ok')::boolean and (x ->> 'em')::timestamptz > ${desde}::timestamptz
                and (x ->> 'colaboradorId' = ${e.colaboradorId}
                     or x ->> 'final' = (select right(g.telefone, 4) from mister_vinculo g
                                          where g.tenant_id = a.tenant_id and g.colaborador_id = ${e.colaboradorId}::uuid and g.ligado_em is not null limit 1)))
         order by a.aberto_em desc, a.id desc limit 5`)) as any[];
      return avisos.filter((a) => reputacaoPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa, permissoes: e.permissoes })).map((a) => linhaDaReputacao(a));
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que espera a pessoa nas avaliações (${codigoDoErro(err)})`);
      return [];
    }
  }
}

const naTela = (p: SemPronto): NaoDeuNaReputacao => (p.rota ? { ...p, motivo: SO_NA_TELA } : p);
/** Sem o PIN da sessão, nada entra na conversa. O que tem valor também espera quem vê valores: a sessão venceu, ou é o relatório que sai sozinho. */
const semOPin = (e: EscopoDoMister, temValor: boolean): boolean => !!e.pinPendente || (temValor && e.nivel === 'presidente' && !e.verValores);
