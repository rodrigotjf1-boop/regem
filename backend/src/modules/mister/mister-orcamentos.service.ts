import { HttpException, Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { mesmosNumeros } from '../compras-prontas/envio/envio';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { minuscula } from '../cozinha/cozinha-contas';
import { codigoDoErro } from '../governo/governo.comum';
import { linhas } from '../manutencao/manutencao.comum';
import { aFraseDaRecusa } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import type { TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { type Destes, lerPedidoDeOrcamento, mensagemDoOrcamento, mostreiOMesmo, type OrcamentoMostrado, oQueMostrei, resumoDeMandar } from '../manutencao-nuvem/mister/orcamento-na-conversa';
import { OrcamentoPeloMisterService } from '../manutencao-nuvem/mister/orcamento-pelo-mister.service';
import { PROCEDIMENTO_DO_ORCAMENTO, type PropostaDoOrcamento } from '../manutencao-nuvem/orcamentos/proposta-do-orcamento';
import { respostaDaManutencao, TEXTOS_DA_MANUTENCAO_NO_MISTER } from './mister-acoes-manutencao';
import { lerEnviar } from './mister-compras';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { codigoDe, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { cuidaDaManutencao, QUEM_CUIDA } from './mister-manutencao.service';
import { comMotivo, motivoDoPerfil } from './mister-motivo';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import {
  comAChave,
  fuiEuQuePedi,
  orcamentoMostrado,
  porQueOPin,
  PRAZO_DA_FRASE_MIN,
  PRAZO_DO_PIN_MIN,
  TEXTOS_DO_ORCAMENTO as T,
} from './mister-orcamentos';
import { MisterPropostasService } from './mister-propostas.service';

// O PEDIDO DE ORÇAMENTO DA MANUTENÇÃO PELO MISTER (fase M4; as regras e as frases em `mister-orcamentos.ts` e, do lado da área, em
// `manutencao-nuvem/mister/orcamento-na-conversa.ts`).
//
//  • A IA prepara e o Regem mostra. Quem manda é a pessoa, digitando "enviar" e o número, e quem lê a frase é o código, antes da IA.
//  • O que ela viu fica na proposta, e só isso vai: a porta do envio confere a chave, o perfil, a loja e a confirmação de novo.
//  • As compras também usam "enviar" e o número, na mesma fila: `enviar` responde só pelo que é de um orçamento e devolve falso no resto.

type Vinculo = QuemTocou['vinculos'][number];
type Desfecho = { feita: boolean; texto: string };
/** A proposta que espera a frase ou o PIN, ou que já anda. */
type Aberta = { id: string; nivel: string; situacao: string; venceEm: string; parametros: PropostaDoOrcamento };

const nao = (texto: string): Desfecho => ({ feita: false, texto });
/** A mensagem mudou depois que a pessoa a viu: nada saiu, e ela vê de novo. */
const MUDOU: readonly unknown[] = ['FALTA_PIN', 'ORCAMENTO_MUDOU', 'CONTATO_MUDOU', 'TEXTO_MUDOU'];

@Injectable()
export class MisterOrcamentosService implements OnModuleInit {
  private readonly logger = new Logger('MisterOrcamentos');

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
    this.entrada?.registrarEnviar('manutencao', (texto, quem) => this.enviar(texto, quem));
    this.ferramentas.registrarOrcamentos((e, en, loja) => this.pedir(e, en, loja));
    this.propostas.registrarOrcamentos((p) => this.executar(p));
  }

  /** Achada na hora: o módulo da área é só da nuvem e não entra no do Mister (ERR-321). */
  private area(): OrcamentoPeloMisterService | null {
    try {
      return this.moduleRef?.get(OrcamentoPeloMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  // ─── O que a IA chama ──────────────────────────────────────────────────────────────────────

  /** `pedir_orcamento_da_manutencao`: a mensagem, para a pessoa conferir. Nada sai daqui. */
  async pedir(e: EscopoDoMister, en: Record<string, unknown>, loja: { atual: string | null }): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = this.area();
    if (!area) return recusa(TEXTOS_DA_MANUTENCAO_NO_MISTER.indisponivel);
    if (!cuidaDaManutencao(e)) return comMotivo(TEXTOS_DA_MANUTENCAO_NO_MISTER.semPermissao, motivoDoPerfil(QUEM_CUIDA));
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    try {
      const x = await area.preparar(aPessoa(e), loja.atual, lerPedidoDeOrcamento(en));
      if (x.que === 'erro') return respostaDaManutencao({ ok: false, dados: x.dados, links: x.links });
      if (x.que === 'copiar') return respostaDaManutencao({ ok: true, dados: x.dados, links: x.links, textos: [x.texto] });
      const mensagem = await this.mostrar(e, x.mostrado, null);
      return mensagem ? { ok: true, dados: orcamentoMostrado(x.mostrado.previa, x.nota), mensagens: [mensagem] } : recusa(T.emAndamento);
    } catch (err) {
      this.logger.error(`o pedido de orçamento não foi preparado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(TEXTOS_DA_MANUTENCAO_NO_MISTER.naoPreparei);
    }
  }

  /** Guarda o que a pessoa vai ver e devolve a mensagem. `antes`: por que ela está vendo de novo. Nulo: esta mesma já está saindo. */
  private async mostrar(e: EscopoDoMister, o: OrcamentoMostrado, antes: string | null): Promise<(TextoInteiro & { chave: string }) | null> {
    const itens = oQueMostrei(o.previa);
    const par: PropostaDoOrcamento = {
      colaboradorId: e.colaboradorId,
      nivel: e.nivel,
      loja: o.lojaId,
      orcamentoId: o.orcamentoId,
      numeros: o.previa.mensagens.map((m) => m.numero),
      frase: o.previa.frase,
      itens,
      resumo: resumoDeMandar(o),
    };
    if (!(await this.guardar(e.tenantId, par, 'botao'))) return null;
    const loja = e.lojas.length > 1 ? (e.lojas.find((l) => l.id === o.lojaId)?.nome ?? null) : null;
    return comAChave(mensagemDoOrcamento(o, loja, antes), itens);
  }

  /** Uma proposta por pessoa e por conjunto de mensagens: mostrar o que mudou troca a que esperava. */
  private guardar(tenantId: string, par: PropostaDoOrcamento, nivel: 'botao' | 'pin'): Promise<{ id: string; venceEm: string | Date } | null> {
    const chave = uuidDeChave('mister:orcamento:', tenantId, ':', par.colaboradorId, ':', par.itens.map((i) => i.id).sort().join());
    return this.propostas.gravarDaConversa(tenantId, par.loja, chave, PROCEDIMENTO_DO_ORCAMENTO, nivel, { ...par }, nivel === 'pin' ? PRAZO_DO_PIN_MIN : PRAZO_DA_FRASE_MIN);
  }

  // ─── "Enviar 9", digitado ──────────────────────────────────────────────────────────────────

  /**
   * A frase digitada, antes da IA e antes das compras. Falso: nenhum destes números é de um orçamento que esta pessoa vê, ou o último pedido desta frase não
   * foi meu, e a mensagem segue o caminho de sempre.
   */
  async enviar(textoDela: string, quem: QuemTocou, agora = Date.now()): Promise<boolean> {
    const numeros = lerEnviar(textoDela);
    const [v] = quem.vinculos;
    const area = numeros && v && comprasProntasLigada() ? this.area() : null;
    if (!numeros || !area) return false;
    let e: EscopoDoMister | null;
    let destes: Destes;
    try {
      e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
      if (!e || !cuidaDaManutencao(e)) return false;
      destes = await area.deQuemSao(aPessoa(e), e.presa, numeros, agora);
      if (destes.que === 'nao_achei' || destes.que === 'das_compras') return false;
      if (destes.que === 'deste' && !fuiEuQuePedi(await this.oQuePediParaDigitar(v), numeros)) return false;
    } catch (err) {
      // Sem saber de quem é o número, nada se responde por ele.
      this.logger.error(`não deu para saber de quem é o "enviar" digitado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return false;
    }
    if (destes.que !== 'deste') return this.dizer(quem.telefone, destes.que === 'misturados' ? T.misturados : T.deVarios);
    try {
      const resposta = await this.aoEnviar(area, e, destes, numeros, v, quem, agora);
      return resposta === null || this.dizer(quem.telefone, resposta);
    } catch (err) {
      if (err instanceof HttpException) return this.dizer(quem.telefone, aFraseDaRecusa(err));
      this.logger.error(`o "enviar" digitado falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem.telefone, T.falhou);
    }
  }

  /** Nulo: a resposta já saiu (o link do PIN, a mensagem mostrada de novo, o que deu). */
  private async aoEnviar(
    area: OrcamentoPeloMisterService,
    e: EscopoDoMister,
    destes: Extract<Destes, { que: 'deste' }>,
    numeros: readonly number[],
    v: Vinculo,
    quem: QuemTocou,
    agora: number,
  ): Promise<string | null> {
    const p = await this.aberta(v, numeros);
    if (p && p.situacao !== 'proposta') return T.emAndamento;
    if (p?.nivel === 'pin') return T.faltaSoOPin(horaNoFuso(new Date(p.venceEm)));
    // No WhatsApp, espera o PIN da sessão. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return null;

    const u = aPessoa(e);
    const x = await area.mostrar(u, destes, agora);
    if (x.que !== 'mostrar') return String(x.dados.erro ?? T.falhou);
    const { previa } = x.mostrado;
    if (!p || !mostreiOMesmo(p.parametros.itens, oQueMostrei(previa))) {
      const m = await this.mostrar(e, x.mostrado, p ? T.mudou : T.confira);
      if (!m) return T.emAndamento;
      await this.numero.enviar(quem.telefone, { texto: m.texto }, { tenantId: v.tenantId, unidadeId: v.unidadeId, colaboradorId: v.colaboradorId, tipo: 'resposta', texto: m.memoria });
      return null;
    }

    if (previa.pin && (await area.semPin(u))) return T.semPin(p.parametros.frase);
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
         where id = ${id}::uuid and tenant_id = ${e.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DO_ORCAMENTO} and nivel = 'botao'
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
        detalhe: { procedimento: PROCEDIMENTO_DO_ORCAMENTO, final, pela: 'frase' },
        origem: wamid ? 'whatsapp' : 'tela',
      })
      .catch((err) => this.logger.warn(`a auditoria da proposta ${id} falhou (${codigoDoErro(err)})`));
    if (wamid) await this.dizer(telefone, T.mandando);
    const vai = this.propostas.executar(id).catch((err) => this.logger.error(`a proposta ${id} não executou (${codigoDoErro(err)})`, pilhaSemOsDados(err)));
    if (!wamid) await vai;
    return true;
  }

  /** A proposta mais nova desta pessoa com estes números, que espera ou que já anda. */
  private async aberta(v: Vinculo, numeros: readonly number[]): Promise<Aberta | null> {
    const abertas = linhas(
      await this.db.execute(sql`
        select id::text as id, nivel, situacao, to_char(vence_em at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "venceEm", parametros
          from mister_proposta
         where tenant_id = ${v.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DO_ORCAMENTO} and parametros ->> 'colaboradorId' = ${v.colaboradorId}
           and (situacao in ('autorizada', 'executando') or (situacao = 'proposta' and vence_em > now()))
         order by criada_em desc, id limit 50`),
    ) as unknown as Aberta[];
    return abertas.find((p) => mesmosNumeros(numeros, p.parametros?.numeros ?? [])) ?? null;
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
    const { colaboradorId } = (p.parametros ?? {}) as Partial<PropostaDoOrcamento>;
    if (!p.autorizadaPor || p.autorizadaPor !== colaboradorId) return nao(T.soDeQuemPediu);
    const area = this.area();
    if (!area) return nao(T.indisponivel);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    if (!e || !cuidaDaManutencao(e)) return nao(T.mudouOAcesso);
    try {
      return await area.mandar(aPessoa(e), p.id);
    } catch (err) {
      if (err instanceof HttpException) return nao(MUDOU.includes(codigoDe(err)) ? T.mudouNoMeio : minuscula(aFraseDaRecusa(err)));
      this.logger.error(`o pedido de orçamento da proposta ${p.id} não se confirmou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.naoConfirmado);
    }
  }

  private async dizer(telefone: string, texto: string): Promise<true> {
    try {
      await this.numero.enviar(telefone, { texto });
    } catch (err) {
      this.logger.warn(`a resposta do pedido de orçamento não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}
