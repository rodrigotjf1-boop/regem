import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../common/id-deterministico';
import { lojasNosAplicativosLigado } from '../../common/lojas-nos-aplicativos';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { AplicativosPeloMisterService, type FeitoNoAplicativo } from '../lojas-nos-aplicativos/aplicativos-pelo-mister.service';
import type { Pronto, SemPronto } from '../lojas-nos-aplicativos/na-conversa';
import {
  DEFINICOES_DOS_APLICATIVOS, falhouNosAplicativos, lerPerguntaDosAplicativos, motivoDaRecusaDosAplicativos, ondeConferirOsAplicativos, podeNosAplicativos, propostaDosAplicativos,
  TEXTOS_DOS_APLICATIVOS_NO_MISTER as T, type AcaoDosAplicativos, type ParametrosDosAplicativos, type PropostaDosAplicativos,
} from './mister-acoes-aplicativos';
import { pinDaPagina } from './mister-aprovacao.service';
import { aplicativoPodeIrA, linhaDosAplicativos, TIPOS_DOS_APLICATIVOS } from './mister-avisos-aplicativos';
import { MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, mensagemDe, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comMotivo, MOTIVO_DO_PIN, type MotivoDaFerramenta } from './mister-motivo';
import type { MisterPropostasService } from './mister-propostas.service';
import { lojaDaConversa, noEndereco } from './mister-saude.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS LOJAS NOS APLICATIVOS NO MISTER (fase AP5; as regras e as frases em `mister-acoes-aplicativos.ts` e, do lado da tela, em `lojas-nos-aplicativos/na-conversa.ts`).
//
//  • `aplicativos_da_loja` responde com o que a tela mostra a quem pergunta: ao gerente, só a loja dele, e nenhum valor.
//  • Arrumar e anotar vão pelo toque; preço e foto, pelo PIN do presidente. Quem faz é o serviço da tela, com o que a mensagem mostrou.
//  • O aplicativo demora a mostrar o que mudou: "feito" só com a confirmação dele. Enquanto ela não vem, a proposta espera, e a rotina pergunta de novo sem pedir de novo.

type Loja = { atual: string | null; nome: string };
/** `rota`: onde a tela resolve o que a conversa não faz. */
export type NaoDeuNosAplicativos = { erro: string; motivo?: MotivoDaFerramenta; rota?: string };
type Feita = { feita: boolean; texto: string; esperar?: boolean };

/** Por quanto tempo um aviso entregue ainda é o assunto da conversa. */
const AVISO_NA_CONVERSA_MS = 72 * 60 * 60_000;
const SO_NA_TELA: MotivoDaFerramenta = { motivo: 'so_na_tela', caminhos: ['abrir a tela do Regem, pelo link que vai logo depois desta resposta'] };

/** Achado na hora: o módulo das lojas nos aplicativos é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligado aqui, ou sem o módulo. */
export function servicoDosAplicativos(moduleRef: ModuleRef | undefined): AplicativosPeloMisterService | null {
  if (!lojasNosAplicativosLigado()) return null;
  try {
    return moduleRef?.get(AplicativosPeloMisterService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

/** Uma proposta por pessoa, ação e item, na chave que `propor_acao` usa: entre o toque e o pedido por escrito, só o último espera resposta. Nulo: já está sendo feita. */
export function gravarPedidoDosAplicativos(propostas: MisterPropostasService, e: EscopoDoMister, acao: AcaoDosAplicativos, p: PropostaDosAplicativos): Promise<{ id: string; venceEm: string | Date } | null> {
  const { nivel, prazoMin } = DEFINICOES_DOS_APLICATIVOS[acao];
  return propostas.gravarDaConversa(
    e.tenantId, p.unidadeId, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', `${p.alvo}:${p.unidadeId ?? 'empresa'}`), acao, nivel,
    { ...p.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, prazoMin,
  );
}

const abrir = (rota: string | undefined): Pick<ResultadoDaFerramenta, 'abrir'> => (rota ? { abrir: [{ rotulo: 'Abrir no Regem', url: noEndereco(rota) }] } : {});
/** A recusa de `propor_acao`, com o link da tela quando é lá que se faz. */
export const recusaDosAplicativos = (r: NaoDeuNosAplicativos): ResultadoDaFerramenta => ({ ...(r.motivo ? comMotivo(r.erro, r.motivo) : { ok: false, dados: { erro: r.erro } }), ...abrir(r.rota) });

@Injectable()
export class MisterAplicativosService implements OnModuleInit {
  private readonly logger = new Logger('MisterAplicativos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarAplicativos((e, en, loja) => this.consulta(e, en, loja));
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  // ─── A consulta ────────────────────────────────────────────────────────────

  /** `aplicativos_da_loja`: o que a tela desta pessoa mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const s = servicoDosAplicativos(this.moduleRef);
    if (!s) return recusa(T.indisponivel);
    if (semOPin(e)) return comMotivo(T.pinDaSessao, MOTIVO_DO_PIN);
    const q = lerPerguntaDosAplicativos(en);
    if ('erro' in q) return recusa(q.erro);
    try {
      const r = await s.consultar(aPessoa(e), lojaDaConversa(e, loja), q);
      return 'erro' in r ? { ...recusa(r.erro), ...abrir(r.rota) } : { ok: r.ok, dados: r.dados };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return recusa(mensagemDe(err));
      this.logger.error(`as lojas nos aplicativos não foram lidas (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  /** O que se vai fazer, conferido com a tela de agora. Não grava e não chama aplicativo nenhum. */
  async preparar(e: EscopoDoMister, c: ParametrosDosAplicativos, loja: Loja): Promise<PropostaDosAplicativos | NaoDeuNosAplicativos> {
    if (semOPin(e)) return { erro: T.pinDaSessao, motivo: MOTIVO_DO_PIN };
    return this.doPedido(e, c.acao, (s) => s.preparar(aPessoa(e), lojaDaConversa(e, loja), c.pedido));
  }

  /** O mesmo, a partir de um botão: `pegar` diz o que o aviso oferecia. */
  async doPedido(e: EscopoDoMister, acao: AcaoDosAplicativos, pegar: (s: AplicativosPeloMisterService) => Promise<Pronto | SemPronto>): Promise<PropostaDosAplicativos | NaoDeuNosAplicativos> {
    const s = servicoDosAplicativos(this.moduleRef);
    if (!s) return { erro: T.indisponivel };
    try {
      const p = await pegar(s);
      if ('erro' in p) return p.rota ? { ...p, motivo: SO_NA_TELA } : p;
      if (await this.faltaOPin(e, acao))
        return {
          erro: `${T.semPin} Cria-se em Mister › Pessoas.`,
          motivo: { motivo: 'falta_dado', caminhos: ['criar o PIN de aprovação em Mister › Pessoas, e pedir de novo', `fazer pela tela, em ${ondeConferirOsAplicativos(acao)}`] },
        };
      return propostaDosAplicativos(acao, p);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return { erro: mensagemDe(err) };
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei(acao) };
    }
  }

  private async faltaOPin(e: EscopoDoMister, acao: AcaoDosAplicativos): Promise<boolean> {
    return DEFINICOES_DOS_APLICATIVOS[acao].nivel === 'pin' && (await pinDaPagina(this.db, e.tenantId, e.colaboradorId, 'tela')).tipo === 'criar';
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /**
   * O que a mensagem mostrou, pelo serviço da tela. A recusa vai com o motivo dela (V131). `esperar`: o aplicativo ainda não mostrou a mudança; a proposta fica marcada, e
   * na volta seguinte daqui só se pergunta, nunca se pede de novo.
   */
  async executar(p: { id: string; procedimento: string; parametros: any }, e: EscopoDoMister): Promise<Feita> {
    const nao = (texto: string): Feita => ({ feita: false, texto });
    const acao = p.procedimento as AcaoDosAplicativos;
    const { ditado, esperandoOAplicativo } = p.parametros ?? {};
    if (!podeNosAplicativos(e, acao)) return nao(T.perdeuOAcesso);
    if (!ditado) return nao(T.incompleto);
    const s = servicoDosAplicativos(this.moduleRef);
    if (!s) return nao(T.desligado);
    try {
      return comoFeita(esperandoOAplicativo ? await s.acompanhar(aPessoa(e), ditado) : await s.fazer(aPessoa(e), ditado));
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        const r = err.getResponse() as any;
        return nao(motivoDaRecusaDosAplicativos(typeof r === 'string' ? { message: r } : r));
      }
      this.logger.error(`a proposta ${p.id} (${acao}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      // Já foi pedido: uma leitura que falha não é "não deu". A volta seguinte pergunta de novo.
      return esperandoOAplicativo ? { feita: true, texto: '', esperar: true } : nao(falhouNosAplicativos(acao));
    }
  }

  // ─── O que está em andamento ───────────────────────────────────────────────

  /** Os avisos daqui que esta pessoa recebeu e continuam abertos: é por eles que "abre", "é de propósito" e "contestei" têm de quê. Nunca lança. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (semOPin(e) || !servicoDosAplicativos(this.moduleRef)) return [];
    try {
      const desde = new Date(Date.now() - AVISO_NA_CONVERSA_MS).toISOString();
      const avisos = linhas(await this.db.execute(sql`
        select a.titulo, a.tipo, a.unidade_id::text as "unidadeId", a.dados from mister_aviso a
         where a.tenant_id = ${e.tenantId}::uuid and a.situacao = 'aberto' and a.tipo in (${sql.join(TIPOS_DOS_APLICATIVOS.map((t) => sql`${t}`), sql`, `)})
           ${e.nivel === 'presidente' ? sql`` : sql`and a.unidade_id = any(${`{${e.lojas.map((l) => l.id).join(',')}}`}::uuid[])`}
           and exists (
             select 1 from jsonb_array_elements(a.entregas) x
              where (x ->> 'ok')::boolean and (x ->> 'em')::timestamptz > ${desde}::timestamptz
                and (x ->> 'colaboradorId' = ${e.colaboradorId}
                     or x ->> 'final' = (select right(g.telefone, 4) from mister_vinculo g
                                          where g.tenant_id = a.tenant_id and g.colaborador_id = ${e.colaboradorId}::uuid and g.ligado_em is not null limit 1)))
         order by a.aberto_em desc, a.id desc limit 5`)) as any[];
      return avisos.filter((a) => aplicativoPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa, permissoes: e.permissoes })).map((a) => linhaDosAplicativos(a));
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que espera a pessoa nas lojas dos aplicativos (${codigoDoErro(err)})`);
      return [];
    }
  }
}

const comoFeita = (r: FeitoNoAplicativo): Feita => ({ feita: r.como !== 'nao_deu', texto: r.como === 'nao_deu' ? motivoDaRecusaDosAplicativos({ message: r.texto }) : r.texto, ...(r.como === 'indo' ? { esperar: true } : {}) });
/** Ao presidente vão valores: sem ver valores (a sessão venceu, ou é o relatório que sai sozinho), isto não entra na conversa. */
const semOPin = (e: EscopoDoMister): boolean => !!e.pinPendente || (e.nivel === 'presidente' && !e.verValores);
