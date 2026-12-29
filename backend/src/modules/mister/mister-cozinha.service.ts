import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados, semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import type { DestinoDaComida } from '../cozinha/cozinha-textos';
import { codigoDoErro } from '../governo/governo.comum';
import type { AlimentosMisterService } from '../seguranca-alimentos/alimentos-mister.service';
import { TarefaDefService } from '../tarefa/tarefa-def.service';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import {
  ACOES_DA_COZINHA, comODestino, motivoDaRecusaDaCozinha, ondeConferirNaCozinha, TEXTOS_DA_COZINHA_NO_MISTER as T, type AcaoDaCozinha, type ParametrosDaCozinha, type PedidoDaCozinha,
} from './mister-acoes-cozinha';
import { tocouNoAviso } from './mister-cozinha-avisos-toques';
import { ESPERAM_O_PIN, lerConsultaDaCozinha, recusaDoPerfil, respostaDaCozinha } from './mister-cozinha-consulta';
import { ehDestinoTocado, linhaDoQueEspera, type Erro } from './mister-cozinha-conversa';
import { lerACozinha } from './mister-cozinha-leitura';
import { fazerNaCozinha, prepararNaCozinha, type FeitoNaCozinha, type PropostaAutorizada } from './mister-cozinha-pedidos';
import { recusaDaAcaoDaCozinha, recusaEscrita } from './mister-cozinha-recusas';
import { lerBotaoDaCozinha, PREFIXO_DA_COZINHA } from './mister-cozinha-toques';
import { aLojaDaConversa, linhas, mensagemDe, servicoDosAlimentos, type Aqui } from './mister-cozinha.comum';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { origemDe, type OrigemDosNumeros } from './mister-imagem-numeros';
import { comMotivo, motivoDoPerfil } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { idDoBotao } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';

// A SEGURANÇA DOS ALIMENTOS NO MISTER (fase S5; as regras e as frases em `mister-acoes-cozinha.ts` e `mister-cozinha-*.ts`; os botões dos
// avisos, em `mister-cozinha-avisos-toques.ts`).
//
//  • QUEM CONDUZ É A IA (regra do dono). `cozinha_e_alimentos` lhe dá o que a tela mostra, com a régua da loja e do perfil de quem fala; as
//    seis ações passam por `propor_acao`, e nada muda antes do toque da pessoa.
//  • O que o Mister não faz (preencher medida que ninguém fez, dar outra hora, dizer que é seguro, de quem foi a culpa, falar com um órgão,
//    estender validade, mandar usar ou descartar) vai à IA como um dado da consulta e trava a gravação. Nunca responde no lugar dela.
//  • Com `SEGURANCA_DOS_ALIMENTOS` desligada, tudo recusa.

const DESLIGADA = 'a segurança dos alimentos não está ligada agora. Nada foi feito.';
const NAO_TRATEI = 'Não consegui tratar o toque agora. Tente de novo em instantes.';

@Injectable()
export class MisterCozinhaService implements OnModuleInit {
  private readonly logger = new Logger('MisterCozinha');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly tarefas?: TarefaInstanciaService,
    @Optional() private readonly defs?: TarefaDefService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DA_COZINHA, (id, quem) => this.tocou(id, quem));
    this.ferramentas.registrarCozinha((e, en, loja) => this.consulta(e, en, loja));
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  // ─── A consulta ──────────────────────────────────────────────────────────────

  /** `cozinha_e_alimentos`: o que a tela mostra a esta pessoa, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, aqui: Aqui): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const s = servicoDosAlimentos(this.moduleRef);
    if (!s) return recusa(T.indisponivel);
    const q = lerConsultaDaCozinha(en);
    const naoAbre = recusaDoPerfil(q.assunto, e);
    if (naoAbre) return comMotivo(naoAbre, motivoDoPerfil('o presidente'));
    if (e.pinPendente && ESPERAM_O_PIN.includes(q.assunto)) return recusa(SESSAO_PEDE_PIN);
    const agora = Date.now();
    try {
      const lido = await lerACozinha(s, e, q, aqui, agora);
      if ('erro' in lido) return recusa(lido.erro);
      const { dados, ...resto } = lido;
      return { ok: true, dados: respostaDaCozinha(q.assunto, dados, origemDe(en.__origem).falas[0] ?? null, await this.horaDaLoja(s, e, aqui, agora)), ...resto };
    } catch (err) {
      if (ehRecusa(err)) return recusa(mensagemDe(err));
      this.logger.error(`a consulta da cozinha (${q.assunto}) falhou — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  /** O que não foi medido na hora não entra com a hora que passou: "agora" é o do relógio da loja, e não o do servidor. */
  private async horaDaLoja(s: AlimentosMisterService, e: EscopoDoMister, aqui: Aqui, agora: number): Promise<string> {
    const id = aLojaDaConversa(e, aqui);
    return relogioDaLoja(id && (await s.loja(e.tenantId, id))?.fuso).hora(agora);
  }

  // ─── Propor ──────────────────────────────────────────────────────────────────

  /** A conferência do que a IA pediu, sem gravar nada. `origem`: o que a pessoa disse, de onde o número, a nota e o destino têm de vir. */
  async preparar(e: EscopoDoMister, c: ParametrosDaCozinha, aqui: Aqui, origem: OrigemDosNumeros): Promise<PedidoDaCozinha | Erro> {
    const s = servicoDosAlimentos(this.moduleRef);
    if (!s) return { erro: T.indisponivel };
    const agora = Date.now();
    try {
      const naoFaz = recusaDaAcaoDaCozinha(c.acao, origem.falas[0] ?? null, await this.horaDaLoja(s, e, aqui, agora));
      return naoFaz ? { erro: recusaEscrita(naoFaz) } : await prepararNaCozinha(s, e, c, aqui, origem, agora);
    } catch (err) {
      if (ehRecusa(err)) return { erro: mensagemDe(err) };
      this.logger.error(`o pedido da cozinha (${c.acao}) não foi preparado — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei };
    }
  }

  /** O que espera uma palavra desta pessoa, para o "TRABALHO EM ANDAMENTO" da conversa. Nunca lança. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (e.pinPendente || !servicoDosAlimentos(this.moduleRef)) return [];
    try {
      const abertas = linhas(
        await this.db.execute(sql`
          select procedimento, parametros from mister_proposta
           where tenant_id = ${e.tenantId}::uuid and situacao = 'proposta' and vence_em > clock_timestamp()
             and parametros ->> 'colaboradorId' = ${e.colaboradorId}
             and procedimento in (${sql.join(ACOES_DA_COZINHA.map((a) => sql`${a}`), sql`, `)})
           order by criada_em desc, id desc limit 5`),
      );
      return abertas.map(linhaDoQueEspera).filter((l): l is string => !!l);
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que espera a pessoa na cozinha — ${codigoDoErro(err)}`);
      return [];
    }
  }

  // ─── Fazer ───────────────────────────────────────────────────────────────────

  /** O que a proposta autorizada mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: PropostaAutorizada, e: EscopoDoMister): Promise<FeitoNaCozinha> {
    const s = servicoDosAlimentos(this.moduleRef);
    if (!s) return { feita: false, texto: DESLIGADA };
    try {
      return await fazerNaCozinha(s, p, e, { propostas: this.propostas, defs: this.defs, tarefas: this.tarefas }, Date.now());
    } catch (err) {
      if (ehRecusa(err)) {
        const r = err.getResponse();
        return { feita: false, texto: `${motivoDaRecusaDaCozinha(typeof r === 'string' ? { message: r } : r)}.` };
      }
      this.logger.error(`a proposta ${p.id} (${p.procedimento}) não foi executada — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return { feita: false, texto: `algo falhou no meio. Confira em ${ondeConferirNaCozinha(p.procedimento as AcaoDaCozinha)} antes de pedir de novo.` };
    }
  }

  // ─── Os botões ───────────────────────────────────────────────────────────────

  /** Os botões `coz:`, no WhatsApp e em Mister › Para você. */
  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDaCozinha(botaoId);
    if (!b || !quem.vinculos.length) return false;
    try {
      if (ehDestinoTocado(b.toque)) return await this.oDestino(b.toque, b.alvo, quem);
      const { db, ferramentas, propostas, numero, preferencia, logger } = this;
      return await tocouNoAviso({ db, ferramentas, propostas, numero, preferencia, servico: servicoDosAlimentos(this.moduleRef), logger }, b, quem);
    } catch (err) {
      this.logger.error(`o botão ${b.toque} da cozinha não foi tratado — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return this.falar(quem.telefone, NAO_TRATEI);
    }
  }

  /**
   * "Segue em uso", "Separei" e "Descartei": o destino entra na proposta que esperava por ele, e o toque é a autorização dela. A partir daí é o
   * caminho de toda proposta: quem pode, o prazo, o que já foi respondido e a gravação.
   */
  private async oDestino(destino: DestinoDaComida, propostaId: string, quem: QuemTocou): Promise<boolean> {
    const [p] = linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId", parametros ->> 'colaboradorId' as "colaboradorId" from mister_proposta
         where id = ${propostaId}::uuid and procedimento = 'comida_da_medida'
           and tenant_id in (${sql.join(quem.vinculos.map((v) => sql`${v.tenantId}::uuid`), sql`, `)})`),
    );
    if (!p) return false;
    const v = quem.vinculos.find((x) => x.tenantId === p.tenantId)!;
    // Quem decide é quem mediu: o toque de outra pessoa não muda a resposta dela.
    if (v.colaboradorId !== p.colaboradorId) return this.falar(quem.telefone, TEXTOS_DAS_ACOES.naoDisponivel);
    if (await this.propostas.sessaoPendente(p.tenantId, v.colaboradorId, quem.telefone)) return true;
    await this.db.execute(sql`
      update mister_proposta set parametros = parametros || ${JSON.stringify(comODestino(destino))}::jsonb
       where id = ${propostaId}::uuid and tenant_id = ${p.tenantId}::uuid and situacao = 'proposta' and vence_em > clock_timestamp()`);
    return this.propostas.responder(idDoBotao(propostaId, true), quem);
  }

  private async falar(telefone: string, texto: string): Promise<true> {
    try {
      await this.numero.enviar(telefone, { texto });
    } catch (err) {
      this.logger.warn(`a resposta do botão da cozinha não saiu — ${semOsDados(err)}`);
    }
    return true;
  }
}

/** O "não" dos serviços da tela, com o motivo escrito para a pessoa. O 5xx é falha, e vai para o log. */
const ehRecusa = (err: unknown): err is HttpException => err instanceof HttpException && err.getStatus() < 500;
