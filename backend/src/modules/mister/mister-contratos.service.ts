import { HttpException, Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { contratosDaLojaLigado } from '../../common/contratos-da-loja';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { lerPedidoDeRecado, lerQualContrato, mensagemDoRecado, mostreiOMesmo, oQueMostrei, type RecadoMostrado, resumoDoRecado } from '../contratos-da-loja/contratos-na-conversa';
import { ContratosPeloMisterService, type DeQuemE } from '../contratos-da-loja/contratos-pelo-mister.service';
import { PROCEDIMENTO_DO_RECADO, type PropostaDoRecado } from '../contratos-da-loja/proposta-do-recado';
import { minuscula } from '../cozinha/cozinha-contas';
import { codigoDoErro } from '../governo/governo.comum';
import { aFraseDaRecusa } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import type { TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { respostaDaManutencao as aResposta } from './mister-acoes-manutencao';
import { lerEnviar } from './mister-compras';
import { comAChave, fuiEuQuePedi, porQueOPin, PRAZO_DA_FRASE_MIN, PRAZO_DO_PIN_MIN, recadoMostrado, TEXTOS_DO_RECADO_DO_CONTRATO as T, veOsContratos } from './mister-contratos';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { codigoDe, linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comMotivo, motivoDoPerfil } from './mister-motivo';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import { lojaDaConversa } from './mister-saude.service';

// OS CONTRATOS DA LOJA PELO MISTER (CX5; as regras e as frases em `mister-contratos.ts` e, do lado da área, em `contratos-da-loja/contratos-na-conversa.ts`).
//
//  • `contratos_da_loja` responde com o que a tela mostra a esta pessoa. `recado_do_contrato` prepara, e o Regem mostra a mensagem.
//  • Quem manda é a pessoa, digitando "enviar" e o número, e quem lê a frase é o código, antes da IA. O que ela viu fica na proposta, e só isso vai: a porta do
//    envio confere o perfil, a loja, o contato e a confirmação de novo.
//  • As compras e a manutenção numeram na mesma fila: `enviar` responde só pelo que é de um recado, e devolve falso no resto.

type Vinculo = QuemTocou['vinculos'][number];
type Desfecho = { feita: boolean; texto: string };
type Loja = { atual: string | null; nome: string };
/** A proposta que espera a frase ou o PIN, ou que já anda. */
type Aberta = { id: string; nivel: string; situacao: string; venceEm: string; parametros: PropostaDoRecado };
const SEM_LOJA_DITA: Loja = { atual: null, nome: '' };

const nao = (texto: string): Desfecho => ({ feita: false, texto });
/** A mensagem mudou depois que a pessoa a viu: nada saiu, e ela vê de novo. */
const MUDOU: readonly unknown[] = ['FALTA_PIN', 'RECADO_MUDOU', 'CONTATO_MUDOU', 'CAIXA_MUDOU'];

@Injectable()
export class MisterContratosService implements OnModuleInit {
  private readonly logger = new Logger('MisterContratos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly auditoria?: AuditoriaService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarEnviar('contratos', (texto, quem) => this.enviar(texto, quem));
    this.ferramentas.registrarContratos({ consultar: (e, en, loja) => this.consultar(e, en, loja), recado: (e, en, loja) => this.pedir(e, en, loja) });
    this.propostas.registrarRecadosDosContratos((p) => this.executar(p));
  }

  /** Achada na hora: o módulo da área é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligada aqui, ou sem o módulo. */
  private area(): ContratosPeloMisterService | null {
    if (!contratosDaLojaLigado()) return null;
    try {
      return this.moduleRef?.get(ContratosPeloMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  // ─── O que a IA chama ──────────────────────────────────────────────────────────────────────

  /** `contratos_da_loja`: o que a tela desta pessoa mostra. Só lê. */
  consultar(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    return this.paraAIa(e, T.naoLi, async (area) => aResposta(await area.consultar(aPessoa(e), lojaDaConversa(e, loja), lerQualContrato(en))));
  }

  /** `recado_do_contrato`: a mensagem, para a pessoa conferir. Nada sai daqui. */
  pedir(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    return this.paraAIa(e, T.naoPreparei, async (area) => {
      const x = await area.preparar(aPessoa(e), lojaDaConversa(e, loja), lerPedidoDeRecado(en));
      if (x.que === 'erro') return aResposta({ ok: false, dados: x.dados, links: x.links });
      if (x.que === 'copiar') return aResposta({ ok: true, dados: x.dados, links: x.links, textos: [x.texto] });
      const mensagem = await this.mostrar(e, x.mostrado, null);
      return mensagem ? { ok: true, dados: recadoMostrado(x.mostrado), mensagens: [mensagem] } : { ok: false, dados: { erro: T.emAndamento } };
    });
  }

  /** As recusas das duas ferramentas, e o erro sem o que está no contrato. */
  private async paraAIa(e: EscopoDoMister, falhou: string, fazer: (area: ContratosPeloMisterService) => Promise<ResultadoDaFerramenta>): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = this.area();
    if (!area) return recusa(T.indisponivelAqui);
    if (!veOsContratos(e)) return comMotivo(T.semAcesso, motivoDoPerfil('o presidente ou o gerente da loja'));
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    try {
      return await fazer(area);
    } catch (err) {
      if (err instanceof HttpException) return recusa(aFraseDaRecusa(err));
      this.logger.error(`os contratos da loja não responderam (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(falhou);
    }
  }

  /** Guarda o que a pessoa vai ver e devolve a mensagem. `antes`: por que ela está vendo de novo. Nulo: esta mesma já está saindo. */
  private async mostrar(e: EscopoDoMister, o: RecadoMostrado, antes: string | null): Promise<(TextoInteiro & { chave: string }) | null> {
    const item = oQueMostrei(o.recado.previa);
    if (!item) return null;
    const par: PropostaDoRecado = {
      colaboradorId: e.colaboradorId,
      nivel: e.nivel,
      loja: o.lojaId,
      contratoId: o.contratoId,
      qual: o.recado.qual,
      numero: o.recado.previa.mensagens[0].numero,
      frase: o.recado.previa.frase,
      item,
      resumo: resumoDoRecado(o),
    };
    return (await this.guardar(e.tenantId, par, 'botao')) ? comAChave(mensagemDoRecado(o, antes), item) : null;
  }

  /** Uma proposta por pessoa e por recado: mostrar o que mudou troca a que esperava. */
  private guardar(tenantId: string, par: PropostaDoRecado, nivel: 'botao' | 'pin'): Promise<{ id: string; venceEm: string | Date } | null> {
    const chave = uuidDeChave('mister:recado:', tenantId, ':', par.colaboradorId, ':', par.item.id);
    return this.propostas.gravarDaConversa(tenantId, par.loja, chave, PROCEDIMENTO_DO_RECADO, nivel, { ...par }, nivel === 'pin' ? PRAZO_DO_PIN_MIN : PRAZO_DA_FRASE_MIN);
  }

  // ─── "Enviar 9", digitado ──────────────────────────────────────────────────────────────────

  /**
   * A frase digitada, antes da IA, da manutenção e das compras. Falso: o último pedido desta frase não foi meu, ou o número não é de um recado que esta pessoa
   * vê, e a mensagem segue o caminho de sempre.
   */
  async enviar(textoDela: string, quem: QuemTocou, agora = new Date()): Promise<boolean> {
    const numeros = lerEnviar(textoDela);
    const [v] = quem.vinculos;
    const area = numeros && v && comprasProntasLigada() ? this.area() : null;
    if (!numeros || !area) return false;
    let e: EscopoDoMister | null;
    let deQuem: DeQuemE;
    try {
      if (!fuiEuQuePedi(await this.oQuePediParaDigitar(v), numeros)) return false;
      e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
      if (!e || !veOsContratos(e)) return false;
      deQuem = await area.deQuemE(aPessoa(e), lojaDaConversa(e, SEM_LOJA_DITA), numeros, agora);
      if (deQuem.que === 'de_outro') return false;
    } catch (err) {
      // Sem saber de quem é o número, nada se responde por ele.
      this.logger.error(`não deu para saber de quem é o "enviar" digitado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return false;
    }
    if (deQuem.que !== 'este') return this.dizer(quem.telefone, T.umDeCadaVez);
    try {
      const resposta = await this.aoEnviar(area, e, deQuem, numeros[0], v, quem, agora);
      return resposta === null || this.dizer(quem.telefone, resposta);
    } catch (err) {
      if (err instanceof HttpException) return this.dizer(quem.telefone, aFraseDaRecusa(err));
      this.logger.error(`o "enviar" digitado falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem.telefone, T.falhou);
    }
  }

  /** Nulo: a resposta já saiu (o link do PIN, a mensagem mostrada de novo, o que deu). */
  private async aoEnviar(
    area: ContratosPeloMisterService,
    e: EscopoDoMister,
    { recado }: Extract<DeQuemE, { que: 'este' }>,
    numero: number,
    v: Vinculo,
    quem: QuemTocou,
    agora: Date,
  ): Promise<string | null> {
    const p = await this.aberta(v, numero);
    if (p && p.situacao !== 'proposta') return T.emAndamento;
    if (p?.nivel === 'pin') return T.faltaSoOPin(horaNoFuso(new Date(p.venceEm)));
    // No WhatsApp, espera o PIN da sessão. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return null;

    const u = aPessoa(e);
    const x = await area.mostrar(u, lojaDaConversa(e, SEM_LOJA_DITA), recado, agora);
    if (x.que !== 'mostrar') return String(x.dados.erro ?? x.dados.porQueNaoMando ?? T.falhou);
    const { previa } = x.mostrado.recado;
    if (!p || !mostreiOMesmo(p.parametros.item, oQueMostrei(previa))) {
      const m = await this.mostrar(e, x.mostrado, p ? T.mudou : T.confira);
      if (!m) return T.emAndamento;
      await this.numero.enviar(quem.telefone, { texto: m.texto }, { tenantId: v.tenantId, unidadeId: v.unidadeId, colaboradorId: v.colaboradorId, tipo: 'resposta', texto: m.memoria });
      return null;
    }

    if (previa.pin && (await area.semPin(u))) return T.semPin(numero, p.parametros.frase);
    const pronta = await this.guardar(e.tenantId, p.parametros, previa.pin ? 'pin' : 'botao');
    if (!pronta) return T.emAndamento;
    if (previa.pin) {
      await this.propostas.enviarLink(pronta.id, e.colaboradorId, quem.telefone, T.link(p.parametros.resumo, porQueOPin(previa), horaNoFuso(new Date(pronta.venceEm))));
      return null;
    }
    return (await this.autorizar(pronta.id, e, quem)) ? null : T.emAndamento;
  }

  /** A frase é a confirmação: de quem pediu, no prazo e uma vez só, como o toque num botão. Na tela, espera no que deu. */
  private async autorizar(id: string, e: EscopoDoMister, { telefone, wamid }: QuemTocou): Promise<boolean> {
    const final = telefone.slice(-4);
    const [mudou] = linhas(
      await this.db.execute(sql`
        update mister_proposta
           set situacao = 'autorizada', respondida_em = now(), autorizada_por = ${e.colaboradorId}::uuid, telefone_final = ${final}
         where id = ${id}::uuid and tenant_id = ${e.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DO_RECADO} and nivel = 'botao'
           and parametros ->> 'colaboradorId' = ${e.colaboradorId} and situacao = 'proposta' and vence_em > now()
        returning id`),
    );
    if (!mudou) return false;
    await this.auditoria
      ?.registrar({
        tenantId: e.tenantId,
        atorId: e.colaboradorId,
        atorPerfil: e.nivel,
        tipo: 'mister',
        acao: 'mister_proposta_autorizada',
        entidadeTipo: 'mister_proposta',
        entidadeId: id,
        detalhe: { procedimento: PROCEDIMENTO_DO_RECADO, final, pela: 'frase' },
        origem: wamid ? 'whatsapp' : 'tela',
      })
      .catch((err) => this.logger.warn(`a auditoria da proposta ${id} falhou (${codigoDoErro(err)})`));
    if (wamid) await this.dizer(telefone, T.mandando);
    const vai = this.propostas.executar(id).catch((err) => this.logger.error(`a proposta ${id} não executou (${codigoDoErro(err)})`, pilhaSemOsDados(err)));
    if (!wamid) await vai;
    return true;
  }

  /** A proposta mais nova desta pessoa com este número, que espera ou que já anda. */
  private async aberta(v: Vinculo, numero: number): Promise<Aberta | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, nivel, situacao, to_char(vence_em at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "venceEm", parametros
          from mister_proposta
         where tenant_id = ${v.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DO_RECADO} and parametros ->> 'colaboradorId' = ${v.colaboradorId}
           and parametros ->> 'numero' = ${String(numero)}
           and (situacao in ('autorizada', 'executando') or (situacao = 'proposta' and vence_em > now()))
         order by criada_em desc, id limit 1`),
    ) as unknown as Aberta[];
    return p ?? null;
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

  // ─── Depois da frase, ou do PIN ────────────────────────────────────────────────────────────

  /** Pela porta do envio, que confere tudo de novo. O que não se confirmou não é "feito" (V142). */
  async executar(p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }): Promise<Desfecho> {
    const { colaboradorId } = (p.parametros ?? {}) as Partial<PropostaDoRecado>;
    if (!p.autorizadaPor || p.autorizadaPor !== colaboradorId) return nao(T.soDeQuemPediu);
    const area = this.area();
    if (!area) return nao(T.indisponivel);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    if (!e || !veOsContratos(e)) return nao(T.mudouOAcesso);
    try {
      return await area.mandar(aPessoa(e), p.id);
    } catch (err) {
      if (err instanceof HttpException) return nao(MUDOU.includes(codigoDe(err)) ? T.mudouNoMeio : minuscula(aFraseDaRecusa(err)));
      this.logger.error(`o recado da proposta ${p.id} não se confirmou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.naoConfirmado);
    }
  }

  private async dizer(telefone: string, texto: string): Promise<true> {
    try {
      await this.numero.enviar(telefone, { texto });
    } catch (err) {
      this.logger.warn(`a resposta do recado não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}
