import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { podeAcessar } from '../../auth/permissoes';
import { uuidDeChave } from '../../common/id-deterministico';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { treinoDaEquipeDisponivel } from '../../common/treino-da-equipe';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { escrito } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { aFraseDaRecusa } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { lerPerguntaDoSalao } from '../regras-do-salao/salao-na-conversa';
import { dadosDoRecado, SalaoPeloMisterService, type OuErro, type ProntoDoSalao } from '../regras-do-salao/salao-pelo-mister.service';
import type { RecadoNaTela } from '../regras-do-salao/recados.service';
import { lerPerguntaDosTreinos } from '../treino-equipe/treinos-na-conversa';
import { TreinosPeloMisterService } from '../treino-equipe/treinos-pelo-mister.service';
import { respostaDaManutencao as aResposta } from './mister-acoes-manutencao';
import {
  cabeNaMensagemDoSalao, ehDosTreinos, falhouNoSalao, mensagemDoRecadoDoSalao, motivoDaRecusaDoSalao, pedidoDoSalao, preparadaNoSalao, QUEM_CUIDA_DO_SALAO, TEXTOS_DO_SALAO_NO_MISTER as T, veOSalao,
  type AcaoDoSalao, type PropostaDoSalao,
} from './mister-acoes-salao';
import { lerEnviar, pedeEsteEnviar } from './mister-compras';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comMotivo, MOTIVO_DO_PIN, motivoDoPerfil, type MotivoDaFerramenta } from './mister-motivo';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import { lojaDaConversa } from './mister-saude.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS REGRAS DO SALÃO E O TREINO DA EQUIPE PELO MISTER (fase ST5; as regras e as frases em `mister-acoes-salao.ts` e, do lado das áreas, em
// `regras-do-salao/salao-na-conversa.ts` e `treino-equipe/treinos-na-conversa.ts`).
//
//  • As consultas respondem com o que a tela mostra a esta pessoa, pelos serviços dela, com as mesmas recusas. A regra da cidade em conferência não é dita como certa.
//  • O que grava pede o toque num botão. A lista da noite e o resumo das cobranças só saem com "enviar" e o número, e quem lê a frase é o código, antes da IA.
//  • Mexer na conta, devolver dinheiro, mudar a escala e dizer quem errou a pergunta da aula não existem em nenhuma das duas portas.

type Loja = { atual: string | null; nome: string };
type Vinculo = QuemTocou['vinculos'][number];
type Feita = { feita: boolean; texto: string };
const SEM_LOJA_DITA: Loja = { atual: null, nome: '' };

@Injectable()
export class MisterSalaoService implements OnModuleInit {
  private readonly logger = new Logger('MisterSalao');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarEnviar('salao', (texto, quem) => this.enviar(texto, quem));
    this.ferramentas.registrarSalao({
      salao: (e, en, loja) => this.consultarOSalao(e, en, loja), recado: (e, en, loja) => this.recado(e, en, loja),
      treinos: (e, en, loja) => this.consultarOsTreinos(e, en, loja), aula: (e, en, loja) => this.aula(e, en, loja),
    });
  }

  // As duas áreas são achadas na hora: os módulos delas são só da nuvem e não entram no do Mister (ERR-321). Nulo: desligada aqui, ou sem o módulo.
  private achar<S>(ligada: boolean, servico: Type<S>): S | null {
    if (!ligada) return null;
    try {
      return this.moduleRef?.get(servico, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }
  private salao = (): SalaoPeloMisterService | null => this.achar(regrasDoSalaoDisponivel(), SalaoPeloMisterService);
  private treinos = (): TreinosPeloMisterService | null => this.achar(treinoDaEquipeDisponivel(), TreinosPeloMisterService);

  // ─── O que a IA chama ──────────────────────────────────────────────────────────────────────

  /** `salao_da_loja`: só lê. As contas abertas são de quem abre as mesas, ou o caixa. */
  consultarOSalao(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const pode = (chave: 'mesas' | 'pdv'): boolean => e.nivel === 'presidente' || podeAcessar(e.permissoes, chave);
    return this.paraAIa(e, this.salao(), T.salaoIndisponivel, T.naoLi, async (area) =>
      aResposta(await area.consultar(aPessoa(e), lojaDaConversa(e, loja), lerPerguntaDoSalao(en), { valores: e.verValores, contas: pode('mesas') || pode('pdv') })),
    );
  }
  /** `recado_do_salao`: a mensagem, para a pessoa conferir. Nada sai daqui. */
  recado(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    return this.paraAIa(e, this.salao(), T.salaoIndisponivel, T.naoPreparei, async (area) => {
      const qual = en.qualRecado === 'cobrancas' ? 'cobrancas' : en.qualRecado === 'lista' ? 'lista' : null;
      if (!qual) return { ok: false, dados: { erro: 'Diga em qualRecado se é a lista da noite (lista) ou o resumo das cobranças (cobrancas).' } };
      const r = await area.prepararRecado(aPessoa(e), lojaDaConversa(e, loja), { qual, paraQuem: escrito(en.paraQuem, 80), dia: escrito(en.diaDoShow, 10) });
      return 'erro' in r ? { ok: false, dados: { erro: r.erro } } : { ok: true, dados: dadosDoRecado(r), mensagens: [mensagemDoRecadoDoSalao(r.recado)] };
    });
  }
  /** `treinos_da_equipe`: só lê. */
  consultarOsTreinos(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    return this.paraAIa(e, this.treinos(), T.treinosIndisponivel, T.naoLi, async (area) => aResposta(await area.consultar(aPessoa(e), lojaDaConversa(e, loja), lerPerguntaDosTreinos(en))));
  }
  /** `preparar_aula`: a proposta, tirada do procedimento da casa. Nada chega à equipe. */
  aula(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    return this.paraAIa(e, this.treinos(), T.treinosIndisponivel, T.naoPreparei, async (area) =>
      aResposta(await area.preparar(aPessoa(e), lojaDaConversa(e, loja), { procedimento: escrito(en.procedimento, 120), deNovo: en.escreverDeNovo === true })),
    );
  }

  /** As recusas das quatro ferramentas, com o motivo. */
  private async paraAIa<S>(e: EscopoDoMister, area: S | null, indisponivel: string, falhou: string, fazer: (area: S) => Promise<ResultadoDaFerramenta>): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    if (!area) return recusa(indisponivel);
    if (!veOSalao(e)) return comMotivo(T.semAcesso, motivoDoPerfil(QUEM_CUIDA_DO_SALAO));
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    try {
      return await fazer(area);
    } catch (err) {
      if (err instanceof HttpException) return recusa(aFraseDaRecusa(err));
      this.logger.error(`o salão ou os treinos não responderam (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(falhou);
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────────────────────

  /** A conferência do que foi ditado, sem gravar nada. */
  async preparar(e: EscopoDoMister, acao: AcaoDoSalao, en: Record<string, unknown>, loja: Loja): Promise<PropostaDoSalao | { erro: string; motivo?: MotivoDaFerramenta }> {
    const area = ehDosTreinos(acao) ? this.treinos() : this.salao();
    if (!area) return { erro: ehDosTreinos(acao) ? T.treinosIndisponivel : T.salaoIndisponivel };
    if (e.pinPendente) return { erro: T.pedeOPin, motivo: MOTIVO_DO_PIN };
    try {
      const r = await this.oQueVaiFazer(e, acao, en, lojaDaConversa(e, loja));
      if ('erro' in r) return r;
      const p = preparadaNoSalao(acao, r);
      return cabeNaMensagemDoSalao(acao, p.resumo) ? p : { erro: T.comprido };
    } catch (err) {
      if (err instanceof HttpException) return { erro: aFraseDaRecusa(err) };
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei };
    }
  }
  private oQueVaiFazer(e: EscopoDoMister, acao: AcaoDoSalao, en: Record<string, unknown>, unidade: string | null): Promise<OuErro<ProntoDoSalao>> {
    const u = aPessoa(e);
    const ditado = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
    switch (acao) {
      case 'salao_na_porta': return this.salao()!.prepararPorta(u, unidade, ditado(en.doSalao));
      case 'salao_som': return this.salao()!.prepararSom(u, unidade, ditado(en.doSalao));
      case 'salao_som_baixou': return this.salao()!.prepararBaixou(u, unidade);
      case 'salao_perguntar': return this.salao()!.prepararPergunta(u, unidade, ditado(en.doSalao));
      case 'aula_mandar': return this.treinos()!.prepararMandar(u, unidade, ditado(en.daAula));
    }
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any; respondidaEm?: unknown }, e: EscopoDoMister): Promise<Feita> {
    const nao = (texto: string): Feita => ({ feita: false, texto });
    const acao = p.procedimento as AcaoDoSalao;
    const area = ehDosTreinos(acao) ? this.treinos() : this.salao();
    const { lojaId, ditado } = p.parametros ?? {};
    if (!area || !lojaId || !ditado) return nao(T.desligado);
    // Cada toque é um pedido: a proposta igual, de outra hora, é a mesma linha.
    const chave = uuidDeChave('mister:salao:', p.id, ':', p.respondidaEm ? new Date(p.respondidaEm as any).toISOString() : '');
    try {
      return { feita: true, texto: await this.gravar(acao, aPessoa(e), lojaId, ditado, chave) };
    } catch (err) {
      if (err instanceof HttpException) {
        const r = err.getResponse() as any;
        return nao(motivoDaRecusaDoSalao(typeof r === 'string' ? { message: r } : r));
      }
      this.logger.error(`a proposta ${p.id} (${acao}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(falhouNoSalao(acao));
    }
  }
  private gravar(acao: AcaoDoSalao, u: ReturnType<typeof aPessoa>, lojaId: string, ditado: any, chave: string): Promise<string> {
    switch (acao) {
      case 'salao_na_porta': return this.salao()!.anotarPorta(u, lojaId, ditado);
      case 'salao_som': return this.salao()!.anotarSom(u, lojaId, ditado, chave);
      case 'salao_som_baixou': return this.salao()!.anotarBaixou(u, lojaId, ditado);
      case 'salao_perguntar': return this.salao()!.perguntar(u, lojaId, ditado, chave);
      case 'aula_mandar': return this.treinos()!.mandar(u, lojaId, ditado);
    }
  }

  // ─── "Enviar 12", digitado ─────────────────────────────────────────────────────────────────

  /**
   * A frase digitada, antes da IA. Falso: o último pedido desta frase foi de outra área, ou o número não é de um recado do salão que esta pessoa pode mandar, e a
   * mensagem segue o caminho de sempre.
   */
  async enviar(textoDela: string, quem: QuemTocou): Promise<boolean> {
    const numeros = lerEnviar(textoDela);
    const [v] = quem.vinculos;
    const area = numeros && v ? this.salao() : null;
    if (!numeros || !area) return false;
    let e: EscopoDoMister | null;
    let mostrei: boolean;
    let achados: Awaited<ReturnType<SalaoPeloMisterService['peloNumero']>>;
    try {
      const ultimo = (await this.oQuePediParaDigitar(v)).find((t) => pedeEsteEnviar(t, numeros));
      if (ultimo !== undefined && !pedidoDoSalao(ultimo)) return false;
      mostrei = ultimo !== undefined;
      e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
      if (!e || !veOSalao(e)) return false;
      achados = await area.peloNumero(aPessoa(e), lojaDaConversa(e, SEM_LOJA_DITA), numeros);
      if (!achados.length) return false;
    } catch (err) {
      // Sem saber de quem é o número, nada se responde por ele.
      this.logger.error(`não deu para saber de quem é o "enviar" digitado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return false;
    }
    if (numeros.length > 1) return this.dizer(quem.telefone, T.umDeCadaVez);
    const [r] = achados;
    if (r.mandadoEm) return this.dizer(quem.telefone, T.jaFoi(r.para.nome));
    // No WhatsApp, espera o PIN da sessão. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return true;
    if (!mostrei) return this.mostrarDeNovo(v, quem, r, T.confira);
    try {
      const { para } = await area.mandar(aPessoa(e), r, textoDela.replace(/["'“”‘’*_.!]/g, '').trim());
      return await this.dizer(quem.telefone, T.mandei(para.nome));
    } catch (err) {
      // O que a lista diz mudou: nada saiu, e a pessoa vê como ficou.
      const agora = err instanceof HttpException ? ((err.getResponse() as any)?.details?.recado as RecadoNaTela | undefined) : undefined;
      if (agora) return this.mostrarDeNovo(v, quem, agora, T.mudou);
      if (err instanceof HttpException) return this.dizer(quem.telefone, aFraseDaRecusa(err));
      this.logger.error(`o "enviar" digitado falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem.telefone, T.falhou);
    }
  }

  /** O que o Mister disse a esta pessoa com a palavra "enviar", no WhatsApp e na tela, da mais nova para a mais antiga. */
  private async oQuePediParaDigitar(v: Vinculo): Promise<string[]> {
    return linhas(
      await this.db.execute(sql`
        select texto from (
          select texto, enviada_em as em from mister_enviada
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.colaboradorId}::uuid and enviada_em > now() - interval '24 hours' and texto ~* '\\menviar\\M'
          union all
          select texto, em from mister_tela
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.colaboradorId}::uuid and de = 'mister' and em > now() - interval '24 hours' and texto ~* '\\menviar\\M') x
         order by em desc limit 20`),
    ).map((l) => String(l.texto ?? ''));
  }

  private mostrarDeNovo(v: Vinculo, quem: QuemTocou, r: RecadoNaTela, antes: string): Promise<true> {
    const m = mensagemDoRecadoDoSalao(r, antes);
    return this.dizer(quem.telefone, m.texto, { tenantId: v.tenantId, unidadeId: v.unidadeId, colaboradorId: v.colaboradorId, tipo: 'resposta', texto: m.memoria });
  }
  private async dizer(telefone: string, texto: string, registro?: Parameters<MisterNumeroService['enviar']>[2]): Promise<true> {
    try {
      await this.numero.enviar(telefone, { texto }, registro);
    } catch (err) {
      this.logger.warn(`a resposta do recado do salão não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}
