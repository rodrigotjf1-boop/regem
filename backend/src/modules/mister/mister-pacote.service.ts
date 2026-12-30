import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { deFora } from '../governo/governo.textos';
import { lerPerguntaDoPacote } from '../pacote-contador/pacote-na-conversa';
import { PacotePeloMisterService, type Pedido } from '../pacote-contador/pacote-pelo-mister.service';
import { pacoteDisponivel } from '../pacote-contador/pacote.comum';
import { DIAS_DA_EMPRESA, DIAS_DO_RETORNO } from '../ponto/afastamento';
import { AfastamentoService } from '../ponto/afastamento.service';
import { acharPessoa } from './link-de-conferencia';
import {
  anoteiAVolta, DEFINICOES_DO_PACOTE, doAfastamento, ehDoEnvio, falhouNoPacote, FEITO, motivoDaRecusaDoPacote, ONDE_FICA_O_PACOTE, podeNoPacote, propostaDoPacote, quantosDiasFora,
  TEXTOS_DO_PACOTE_NO_MISTER as T, type AcaoDoEnvio, type AcaoDoPacote, type DitadoDoAfastamento, type ParametrosDoPacote, type PropostaDoPacote,
} from './mister-acoes-pacote';
import { pinDaPagina } from './mister-aprovacao.service';
import { linhaDoPacote, TIPOS_DO_PACOTE } from './mister-avisos-pacote';
import { MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, mensagemDe, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comMotivo, MOTIVO_DO_PIN, type MotivoDaFerramenta } from './mister-motivo';
import type { MisterPropostasService } from './mister-propostas.service';
import { lojaDaConversa, noEndereco } from './mister-saude.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PACOTE DO CONTADOR NO MISTER (fase P5; as regras e as frases em `mister-acoes-pacote.ts` e, do lado do pacote, em `pacote-contador/pacote-na-conversa.ts`).
//
//  • `pacote_do_contador` responde com o que a tela mostra a quem pergunta: ao gerente, só o que falta da loja dele.
//  • Mandar e corrigir vão pelo PIN de aprovação; responder, cobrar e pedir o aviso, pelo toque. Quem grava é o serviço da tela, com a versão que a mensagem mostrou.
//  • Os dias em que alguém ficou fora vão pela porta do ponto. O motivo não tem campo em lugar nenhum daqui.

type Loja = { atual: string | null; nome: string };
/** `rota`: onde a tela resolve o que a conversa não faz. */
export type NaoDeuNoPacote = { erro: string; motivo?: MotivoDaFerramenta; rota?: string };
type Feita = { feita: boolean; texto: string };

/** Por quanto tempo um aviso entregue ainda é o assunto da conversa. */
const AVISO_NA_CONVERSA_MS = 72 * 60 * 60_000;
const SO_NA_TELA: MotivoDaFerramenta = { motivo: 'so_na_tela', caminhos: ['abrir a tela do Regem, pelo link que vai logo depois desta resposta'] };

/** Achado na hora: o módulo do pacote é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligado aqui, ou sem o módulo. */
export function servicoDoPacote(moduleRef: ModuleRef | undefined): PacotePeloMisterService | null {
  if (!pacoteDisponivel()) return null;
  try {
    return moduleRef?.get(PacotePeloMisterService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

/** Uma proposta por pessoa, ação e assunto, na chave que `propor_acao` usa: entre o toque e o pedido por escrito, só o último espera resposta. Nulo: já está sendo feita. */
export function gravarPedidoDoPacote(propostas: MisterPropostasService, e: EscopoDoMister, acao: AcaoDoPacote, p: PropostaDoPacote): Promise<{ id: string; venceEm: string | Date } | null> {
  const { nivel, prazoMin } = DEFINICOES_DO_PACOTE[acao];
  return propostas.gravarDaConversa(
    e.tenantId, p.unidadeId, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', `${p.alvo}:${p.unidadeId ?? 'empresa'}`), acao, nivel,
    { ...p.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, prazoMin,
  );
}

const abrir = (rota: string | undefined): Pick<ResultadoDaFerramenta, 'abrir'> => (rota ? { abrir: [{ rotulo: 'Pacote do contador', url: noEndereco(rota) }] } : {});
/** A recusa de `propor_acao`, com o link da tela quando é lá que se faz. */
export const recusaDoPacote = (r: NaoDeuNoPacote): ResultadoDaFerramenta => ({ ...(r.motivo ? comMotivo(r.erro, r.motivo) : { ok: false, dados: { erro: r.erro } }), ...abrir(r.rota) });

@Injectable()
export class MisterPacoteService implements OnModuleInit {
  private readonly logger = new Logger('MisterPacote');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarPacoteDoContador((e, en, loja) => this.consulta(e, en, loja));
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  // ─── A consulta ────────────────────────────────────────────────────────────

  /** `pacote_do_contador`: o que a tela desta pessoa mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const pacote = servicoDoPacote(this.moduleRef);
    if (!pacote) return recusa(T.indisponivel);
    if (semOPin(e)) return comMotivo(T.pinDaSessao, MOTIVO_DO_PIN);
    const q = lerPerguntaDoPacote(en);
    if ('erro' in q) return recusa(q.erro);
    try {
      const r = await pacote.consultar(aPessoa(e), lojaDaConversa(e, loja), q);
      return { ok: r.ok, dados: r.dados, ...abrir(r.rota) };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return recusa(mensagemDe(err));
      this.logger.error(`o pacote do contador não foi lido (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  /** O que se vai fazer, conferido com a tela de agora. Não grava nada. */
  async preparar(e: EscopoDoMister, c: ParametrosDoPacote, loja: Loja): Promise<PropostaDoPacote | NaoDeuNoPacote> {
    if (semOPin(e)) return { erro: T.pinDaSessao, motivo: MOTIVO_DO_PIN };
    if (c.acao === 'afastamento_anotar') return this.tentar(c.acao, () => this.oAfastamento(e, c, loja));
    return this.doEnvio(e, c.acao, { mes: c.mes, quem: c.quem, texto: c.texto });
  }

  /** O mesmo, a partir de um botão: `pessoa` e `pergunta` são as do aviso. */
  async doEnvio(e: EscopoDoMister, acao: AcaoDoEnvio, pedido: Pedido): Promise<PropostaDoPacote | NaoDeuNoPacote> {
    const pacote = servicoDoPacote(this.moduleRef);
    if (!pacote) return { erro: T.indisponivel };
    return this.tentar(acao, async () => {
      const p = await pacote.preparar(aPessoa(e), FEITO[acao], pedido);
      if ('erro' in p) return p.rota ? { ...p, motivo: SO_NA_TELA } : p;
      if (await this.faltaOPin(e, acao))
        return { erro: `${T.semPin} Cria-se em Mister › Pessoas.`, motivo: { motivo: 'falta_dado', caminhos: ['criar o PIN de aprovação em Mister › Pessoas, e pedir de novo', `fazer pela tela, em ${ONDE_FICA_O_PACOTE}`] } };
      return propostaDoPacote(acao, p);
    });
  }

  private async tentar(acao: AcaoDoPacote, fazer: () => Promise<PropostaDoPacote | NaoDeuNoPacote>): Promise<PropostaDoPacote | NaoDeuNoPacote> {
    try {
      return await fazer();
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return { erro: mensagemDe(err) };
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei(acao) };
    }
  }

  private async faltaOPin(e: EscopoDoMister, acao: AcaoDoEnvio): Promise<boolean> {
    return DEFINICOES_DO_PACOTE[acao].nivel === 'pin' && (await pinDaPagina(this.db, e.tenantId, e.colaboradorId, 'tela')).tipo === 'criar';
  }

  /** Quem, o primeiro dia fora e o dia da volta, com a conta que a tela do ponto mostra. */
  private async oAfastamento(e: EscopoDoMister, c: Extract<ParametrosDoPacote, { acao: 'afastamento_anotar' }>, loja: Loja): Promise<PropostaDoPacote | NaoDeuNoPacote> {
    const ponto = this.doPonto();
    if (!ponto) return { erro: T.naoPreparei(c.acao) };
    const [u, onde] = [aPessoa(e), lojaDaConversa(e, loja)];
    const { pessoas } = await ponto.pessoas(u, onde);
    const achada = acharPessoa(c.quem, pessoas);
    if (achada.tipo === 'nenhum') return { erro: `Não achei "${deFora(c.quem, 40)}" na equipe que esta pessoa vê. Peça o nome como está no cadastro.` };
    if (achada.tipo === 'escolher') return { erro: `Há mais de uma pessoa com esse nome: ${achada.opcoes.map((n) => deFora(n, 60)).join(', ')}. Pergunte qual, e mande o nome inteiro.` };
    const { pessoa } = achada;
    const ditado: DitadoDoAfastamento = { colaboradorId: pessoa.id, primeiroDia: c.primeiroDia, dias: quantosDiasFora(c) };
    const v = await ponto.previa(u, onde, ditado);
    if (v.jaAnotado && !v.ponto.abonar.length) return { erro: `Já está anotado: ${deFora(pessoa.nome, 60)} ficou fora nessas mesmas datas. Diga isso.` };
    if (!v.podeAnotar) return { erro: v.motivo ?? T.naoPreparei(c.acao) };
    const soma = [
      ...(v.passaDe15 ? [`Com este, passa de ${DIAS_DA_EMPRESA} dias fora: avise a contabilidade.`] : []), ...(v.dias >= DIAS_DO_RETORNO ? [`Com ${DIAS_DO_RETORNO} dias ou mais fora, a volta pede exame.`] : []),
    ].join(' ');
    const mostrado = doAfastamento({ nome: pessoa.nome, loja: e.nivel === 'presidente' ? pessoa.loja : null, primeiroDia: c.primeiroDia, volta: c.volta, dias: ditado.dias, soma, ponto: v.ponto.texto }, ditado);
    return propostaDoPacote(c.acao, mostrado, await this.lojaDe(e.tenantId, pessoa.id));
  }

  private doPonto(): AfastamentoService | null {
    if (!pacoteDisponivel()) return null;
    try {
      return this.moduleRef?.get(AfastamentoService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }
  private async lojaDe(tenantId: string, id: string): Promise<string | null> {
    const [l] = linhas(await this.db.execute(sql`select unidade_id::text as loja from colaborador where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`));
    return l?.loja ?? null;
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. A recusa vai com o motivo dela (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any; respondidaEm?: unknown }, e: EscopoDoMister): Promise<Feita> {
    const nao = (texto: string): Feita => ({ feita: false, texto });
    const acao = p.procedimento as AcaoDoPacote;
    const { ditado } = p.parametros ?? {};
    if (!podeNoPacote(e, acao)) return nao(T.perdeuOAcesso);
    if (!ditado) return nao(T.incompleto);
    try {
      if (!ehDoEnvio(acao)) return await this.anotar(e, ditado);
      const pacote = servicoDoPacote(this.moduleRef);
      if (!pacote) return nao(T.desligado);
      // Cada confirmação é um pedido: a proposta igual, de outra hora, é a mesma linha, e não pode valer como a de antes.
      const chave = uuidDeChave('mister:pacote:', p.id, ':', p.respondidaEm ? new Date(p.respondidaEm as any).toISOString() : hojeISO());
      return { feita: true, texto: semOSinal(await pacote.fazer(aPessoa(e), FEITO[acao], ditado, chave)) };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        const r = err.getResponse() as any;
        return nao(motivoDaRecusaDoPacote(typeof r === 'string' ? { message: r } : r));
      }
      this.logger.error(`a proposta ${p.id} (${acao}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(falhouNoPacote(acao));
    }
  }

  private async anotar(e: EscopoDoMister, d: DitadoDoAfastamento): Promise<Feita> {
    const ponto = this.doPonto();
    if (!ponto) return { feita: false, texto: T.desligado };
    const r = await ponto.anotar(aPessoa(e), lojaDaConversa(e, { atual: null, nome: '' }), { colaboradorId: d.colaboradorId, primeiroDia: d.primeiroDia, dias: d.dias });
    return { feita: true, texto: anoteiAVolta(deFora(r.nome, 60), r.volta, r.jaAnotado, doPontoFeito(r)) };
  }

  // ─── O que está em andamento ───────────────────────────────────────────────

  /** Os avisos do pacote que esta pessoa recebeu e continuam abertos: é por eles que "manda" e "responde que sim" têm de quê. Nunca lança. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (semOPin(e) || !servicoDoPacote(this.moduleRef)) return [];
    try {
      const desde = new Date(Date.now() - AVISO_NA_CONVERSA_MS).toISOString();
      const avisos = linhas(await this.db.execute(sql`
        select a.titulo, a.dados from mister_aviso a
         where a.tenant_id = ${e.tenantId}::uuid and a.situacao = 'aberto' and a.tipo in (${sql.join(TIPOS_DO_PACOTE.map((t) => sql`${t}`), sql`, `)})
           and (a.tipo = 'pacote_da_loja') = ${e.nivel !== 'presidente'}
           and exists (
             select 1 from jsonb_array_elements(a.entregas) x
              where (x ->> 'ok')::boolean and (x ->> 'em')::timestamptz > ${desde}::timestamptz
                and (x ->> 'colaboradorId' = ${e.colaboradorId}
                     or x ->> 'final' = (select right(g.telefone, 4) from mister_vinculo g
                                          where g.tenant_id = a.tenant_id and g.colaborador_id = ${e.colaboradorId}::uuid and g.ligado_em is not null limit 1)))
         order by a.aberto_em desc, a.id desc limit 5`));
      return avisos.map((a) => linhaDoPacote(a as any));
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que espera a pessoa no pacote do contador (${codigoDoErro(err)})`);
      return [];
    }
  }
}

/** O pacote do presidente tem valor e dado da equipe: sem ver valores (a sessão venceu, ou é o relatório que sai sozinho), ele não entra na conversa. */
const semOPin = (e: EscopoDoMister): boolean => !!e.pinPendente || (e.nivel === 'presidente' && !e.verValores);
/** O "✅" já abre a mensagem do que foi feito. */
const semOSinal = (t: string): string => t.replace(/\s*✅/g, '');
/** O que o ponto fez com os dias da escala. */
const doPontoFeito = (r: { abonados: number; ponto: { naSecullum: boolean } }): string =>
  r.ponto.naSecullum ? 'O ponto desta loja é na Secullum: o abono se lança lá também.' : r.abonados ? `${r.abonados === 1 ? '1 dia da escala saiu abonado' : `${r.abonados} dias da escala saíram abonados`}.` : '';
