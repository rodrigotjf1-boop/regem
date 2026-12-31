import { HttpException, Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { mesmosNumeros } from '../compras-prontas/envio/envio';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { lerPerguntaDoLucro } from '../lucro-do-prato/lucro-na-conversa';
import { aRecusaEmTexto, LucroPeloMisterService, type PerguntaPreparada } from '../lucro-do-prato/lucro-pelo-mister.service';
import { type DestaPergunta, lerPerguntaDita, mensagemDaPergunta, type PerguntaPronta, resumoDaPergunta } from '../lucro-do-prato/taxas/pergunta-na-conversa';
import { PROCEDIMENTO_DA_PERGUNTA, type PropostaDaPergunta } from '../lucro-do-prato/taxas/proposta-da-pergunta';
import type { TextoInteiro } from '../manutencao-nuvem/mister/na-conversa';
import { mostreiOMesmo, oQueMostrei } from '../manutencao-nuvem/mister/orcamento-na-conversa';
import { linhaDasTaxas, taxasPodeIrA, TIPOS_DAS_TAXAS } from './mister-avisos-taxas';
import { lerEnviar } from './mister-compras';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { codigoDe, linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comAChaveDaPergunta, doPresidente, fuiEuQuePedi, naoSaiu, perguntaMostrada, TEXTOS_DA_PERGUNTA as T, TEXTOS_DO_LUCRO } from './mister-lucro';
import { comMotivo, MOTIVO_DO_PIN } from './mister-motivo';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { porQueOPin, PRAZO_DA_FRASE_MIN, PRAZO_DO_PIN_MIN } from './mister-orcamentos';
import { MisterPropostasService } from './mister-propostas.service';
import { lojaDaConversa, noEndereco } from './mister-saude.service';

// O LUCRO DE CADA PRATO, AS TAXAS E O CONSUMO NO MISTER (fase LP5): a consulta `lucro_e_taxas`, a mensagem `pergunta_a_operadora` e o "enviar 71" digitado. As
// regras e as frases em `mister-lucro.ts` e, do lado da área, em `lucro-do-prato/lucro-na-conversa.ts` e `taxas/pergunta-na-conversa.ts`.
//
//  • A consulta responde com o que a tela mostra a quem pergunta: ao gerente, as contas sem reais; as taxas e o desconto no Pix, só ao presidente.
//  • A IA prepara e o Regem mostra. Quem manda é a pessoa, digitando "enviar" e o número, e quem lê a frase é o código, antes da IA.
//  • O que ela viu fica na proposta, e só isso vai: a porta do envio confere a chave, o perfil, a loja, a leitura do dia da norma e a confirmação de novo.

type Loja = { atual: string | null; nome: string };
type Vinculo = QuemTocou['vinculos'][number];
type Desfecho = { feita: boolean; texto: string };
/** A proposta que espera a frase ou o PIN, ou que já anda. */
type Aberta = { id: string; nivel: string; situacao: string; venceEm: string; parametros: PropostaDaPergunta };

/** Por quanto tempo o aviso recebido ainda é assunto da conversa. */
const AVISO_NA_CONVERSA_MS = 72 * 60 * 60_000;
const nao = (texto: string): Desfecho => ({ feita: false, texto });
/** A mensagem mudou depois que a pessoa a viu: nada saiu, e ela vê de novo. */
const MUDOU: readonly unknown[] = ['FALTA_PIN', 'NUMEROS_MUDARAM', 'CONTATO_MUDOU', 'TEXTO_MUDOU'];

/** Esta parte tem valor da empresa: sem ver valores (a sessão venceu, ou é o relatório que sai sozinho), ela não entra na conversa. */
export const semOPinDoLucro = (e: EscopoDoMister): boolean => !!e.pinPendente || (e.nivel === 'presidente' && !e.verValores);

/** Achado na hora: o módulo do lucro é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligado aqui, ou sem o módulo. */
export function servicoDoLucro(moduleRef: ModuleRef | undefined): LucroPeloMisterService | null {
  if (!lucroDoPratoLigado()) return null;
  try {
    return moduleRef?.get(LucroPeloMisterService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

const abrir = (link: { rotulo: string; rota: string } | undefined): Pick<ResultadoDaFerramenta, 'abrir'> => (link ? { abrir: [{ rotulo: link.rotulo, url: noEndereco(link.rota) }] } : {});

@Injectable()
export class MisterLucroService implements OnModuleInit {
  private readonly logger = new Logger('MisterLucro');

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
    this.entrada?.registrarEnviar('lucro', (texto, quem) => this.enviar(texto, quem));
    this.ferramentas.registrarLucro({ consulta: (e, en, loja) => this.consulta(e, en, loja), pergunta: (e, en, loja) => this.pedir(e, en, loja) });
    this.propostas.registrarPergunta((p) => this.executar(p));
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  // ─── A consulta ────────────────────────────────────────────────────────────

  /** `lucro_e_taxas`: o que a tela desta pessoa mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja, agora = new Date()): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = servicoDoLucro(this.moduleRef);
    if (!area) return recusa(TEXTOS_DO_LUCRO.indisponivel);
    if (semOPinDoLucro(e)) return comMotivo(TEXTOS_DO_LUCRO.pinDaSessao, MOTIVO_DO_PIN);
    const q = lerPerguntaDoLucro(en);
    if ('erro' in q) return recusa(q.erro);
    const soDele = doPresidente(q.assunto, e.nivel);
    if (soDele) return soDele;
    try {
      const r = await area.consultar(aPessoa(e), lojaDaConversa(e, loja), q, agora);
      return { ok: r.ok, dados: r.dados, ...abrir(r.link) };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return recusa(aRecusaEmTexto(err));
      this.logger.error(`o lucro e as taxas não foram lidos (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(TEXTOS_DO_LUCRO.naoLi);
    }
  }

  // ─── A pergunta à operadora ────────────────────────────────────────────────

  /** `pergunta_a_operadora`: a mensagem, para a pessoa conferir. Nada sai daqui. */
  async pedir(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja, agora = Date.now()): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = servicoDoLucro(this.moduleRef);
    if (!area) return recusa(TEXTOS_DO_LUCRO.indisponivel);
    const soDele = doPresidente('pergunta', e.nivel);
    if (soDele) return soDele;
    if (semOPinDoLucro(e)) return comMotivo(TEXTOS_DO_LUCRO.pinDaSessao, MOTIVO_DO_PIN);
    const dita = lerPerguntaDita(en);
    if ('erro' in dita) return recusa(dita.erro);
    try {
      const x = await area.prepararPergunta(aPessoa(e), lojaDaConversa(e, loja), dita, agora);
      if (x.que === 'erro') return { ok: false, dados: x.dados, ...abrir(x.link) };
      if (x.que === 'copiar') return { ok: true, dados: x.dados, ...abrir(x.link), mensagens: [{ texto: x.texto.texto, memoria: x.texto.memoria }] };
      const mensagem = await this.mostrar(e, x.pronta, null);
      return mensagem ? { ok: true, dados: perguntaMostrada(x.pronta), mensagens: [mensagem] } : recusa(T.emAndamento);
    } catch (err) {
      this.logger.error(`a pergunta à operadora não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(TEXTOS_DO_LUCRO.naoPreparei);
    }
  }

  /** O mesmo, a partir do botão "Ver a mensagem" de um aviso, com os números de agora. Nulo: a mensagem saiu. Senão, o que dizer no lugar dela. */
  async peloBotao(e: EscopoDoMister, qual: { loja: string; mes: string; operadora: string }, quem: QuemTocou, agora = Date.now()): Promise<PerguntaPreparada | null> {
    const area = servicoDoLucro(this.moduleRef);
    if (!area) return { que: 'erro', dados: { erro: TEXTOS_DO_LUCRO.indisponivel } };
    // O aviso guarda o nome da operadora sem acento e sem maiúscula: a mensagem leva o da conciliação.
    const x = await area.prepararPergunta(aPessoa(e), qual.loja, { operadora: qual.operadora, mes: qual.mes }, agora);
    if (x.que !== 'mostrar') return x;
    const m = await this.mostrar(e, x.pronta, null);
    if (!m) return { que: 'erro', dados: { erro: T.emAndamento } };
    await this.mandarATela(quem.telefone, m, e.tenantId, qual.loja, e.colaboradorId);
    return null;
  }

  /** Guarda o que a pessoa vai ver e devolve a mensagem. `antes`: por que ela está vendo de novo. Nulo: esta mesma já está saindo. */
  private async mostrar(e: EscopoDoMister, p: PerguntaPronta, antes: string | null): Promise<(TextoInteiro & { chave: string }) | null> {
    const par: PropostaDaPergunta = {
      colaboradorId: e.colaboradorId,
      nivel: e.nivel,
      loja: p.lojaId,
      perguntaId: p.perguntaId,
      operadora: p.operadora,
      numeros: p.previa.mensagens.map((m) => m.numero),
      frase: p.previa.frase,
      itens: oQueMostrei(p.previa),
      resumo: resumoDaPergunta(p),
    };
    if (!(await this.guardar(e.tenantId, par, 'botao'))) return null;
    const loja = e.lojas.length > 1 ? (e.lojas.find((l) => l.id === p.lojaId)?.nome ?? null) : null;
    return comAChaveDaPergunta(mensagemDaPergunta(p, loja, antes), p.perguntaId);
  }

  /** Uma proposta por pessoa e por pergunta: mostrar o que mudou troca a que esperava. */
  private guardar(tenantId: string, par: PropostaDaPergunta, nivel: 'botao' | 'pin'): Promise<{ id: string; venceEm: string | Date } | null> {
    const chave = uuidDeChave('mister:pergunta:', tenantId, ':', par.colaboradorId, ':', par.perguntaId);
    return this.propostas.gravarDaConversa(tenantId, par.loja, chave, PROCEDIMENTO_DA_PERGUNTA, nivel, { ...par }, nivel === 'pin' ? PRAZO_DO_PIN_MIN : PRAZO_DA_FRASE_MIN);
  }

  // ─── "Enviar 71", digitado ─────────────────────────────────────────────────

  /**
   * A frase digitada, antes da IA, da manutenção e das compras. Falso: nenhum destes números é de uma pergunta que esta pessoa vê, ou o último pedido desta
   * frase não foi meu, e a mensagem segue o caminho de sempre.
   */
  async enviar(textoDela: string, quem: QuemTocou, agora = Date.now()): Promise<boolean> {
    const numeros = lerEnviar(textoDela);
    const [v] = quem.vinculos;
    const area = numeros && v && comprasProntasLigada() ? servicoDoLucro(this.moduleRef) : null;
    if (!numeros || !area) return false;
    let e: EscopoDoMister | null;
    let desta: DestaPergunta;
    try {
      e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
      if (!e || e.nivel !== 'presidente') return false;
      desta = await area.deQualPergunta(aPessoa(e), null, numeros);
      if (desta.que === 'nao_achei' || desta.que === 'de_outra') return false;
      if (desta.que === 'desta' && !fuiEuQuePedi(await this.oQuePediParaDigitar(v), numeros)) return false;
    } catch (err) {
      // Sem saber de quem é o número, nada se responde por ele.
      this.logger.error(`não deu para saber de quem é o "enviar" digitado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return false;
    }
    if (desta.que !== 'desta') return this.dizer(quem.telefone, desta.que === 'misturados' ? T.misturados : T.deVarias);
    try {
      const resposta = await this.aoEnviar(area, e, desta, numeros, v, quem, agora);
      return resposta === null || this.dizer(quem.telefone, resposta);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return this.dizer(quem.telefone, aRecusaEmTexto(err));
      this.logger.error(`o "enviar" digitado falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem.telefone, T.falhou);
    }
  }

  /** Nulo: a resposta já saiu (o link do PIN, a mensagem mostrada de novo, o que deu). */
  private async aoEnviar(
    area: LucroPeloMisterService,
    e: EscopoDoMister,
    desta: Extract<DestaPergunta, { que: 'desta' }>,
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
    const x = await area.mostrarPergunta(u, desta, agora);
    if (x.que !== 'mostrar') return String(x.dados.erro ?? x.dados.naoSaiDaqui ?? T.falhou);
    const { previa } = x.pronta;
    if (!p || !mostreiOMesmo(p.parametros.itens, oQueMostrei(previa))) {
      const m = await this.mostrar(e, x.pronta, p ? T.mudou : T.confira);
      if (!m) return T.emAndamento;
      await this.mandarATela(quem.telefone, m, v.tenantId, v.unidadeId, v.colaboradorId);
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
         where id = ${id}::uuid and tenant_id = ${e.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DA_PERGUNTA} and nivel = 'botao'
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
        detalhe: { procedimento: PROCEDIMENTO_DA_PERGUNTA, final, pela: 'frase' },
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
         where tenant_id = ${v.tenantId}::uuid and procedimento = ${PROCEDIMENTO_DA_PERGUNTA} and parametros ->> 'colaboradorId' = ${v.colaboradorId}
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

  // ─── O que esta pessoa recebeu ─────────────────────────────────────────────

  /** Os avisos daqui, e os do prato, que ela recebeu há pouco e continuam abertos: é por eles que "pergunta para eles" e "deixa assim" têm de quê. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (semOPinDoLucro(e) || !servicoDoLucro(this.moduleRef)) return [];
    const presidente = e.nivel === 'presidente';
    if (!presidente && e.nivel !== 'gerente') return [];
    try {
      const desde = new Date(Date.now() - AVISO_NA_CONVERSA_MS).toISOString();
      const tipos = presidente ? [...TIPOS_DAS_TAXAS, 'prato_custo'] : ['relogio_agua'];
      const avisos = linhas(
        await this.db.execute(sql`
          select a.tipo, a.titulo, a.unidade_id::text as "unidadeId", a.dados from mister_aviso a
           where a.tenant_id = ${e.tenantId}::uuid and a.situacao = 'aberto' and a.tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})
             and exists (
               select 1 from jsonb_array_elements(a.entregas) x
                where (x ->> 'ok')::boolean and (x ->> 'em')::timestamptz > ${desde}::timestamptz
                  and (x ->> 'colaboradorId' = ${e.colaboradorId}
                       or x ->> 'final' = (select right(g.telefone, 4) from mister_vinculo g
                                            where g.tenant_id = a.tenant_id and g.colaborador_id = ${e.colaboradorId}::uuid and g.ligado_em is not null limit 1)))
           order by a.aberto_em desc, a.id desc limit 5`),
      ) as unknown as { tipo: string; titulo: string; unidadeId: string | null; dados: Record<string, unknown> | null }[];
      return avisos.filter((a) => taxasPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa })).map(linhaDasTaxas);
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que a pessoa recebeu do lucro e das taxas (${codigoDoErro(err)})`);
      return [];
    }
  }

  // ─── Depois da frase, ou do PIN ────────────────────────────────────────────

  /** Pela porta do envio, que confere tudo de novo. O que não se confirmou não é "feito" (V142). */
  async executar(p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }, agora = Date.now()): Promise<Desfecho> {
    const { colaboradorId, operadora } = (p.parametros ?? {}) as Partial<PropostaDaPergunta>;
    if (!p.autorizadaPor || p.autorizadaPor !== colaboradorId) return nao(T.soDeQuemPediu);
    const area = servicoDoLucro(this.moduleRef);
    if (!area) return nao(T.indisponivel);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    if (!e || e.nivel !== 'presidente') return nao(T.mudouOAcesso);
    try {
      return await area.mandarPergunta(aPessoa(e), p.id, operadora ?? 'operadora', agora);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return nao(MUDOU.includes(codigoDe(err)) ? T.mudouNoMeio : naoSaiu(aRecusaEmTexto(err)));
      this.logger.error(`a pergunta à operadora da proposta ${p.id} não se confirmou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.naoConfirmado);
    }
  }

  private async mandarATela(telefone: string, m: TextoInteiro, tenantId: string, unidadeId: string | null, colaboradorId: string): Promise<void> {
    await this.numero.enviar(telefone, { texto: m.texto }, { tenantId, unidadeId, colaboradorId, tipo: 'resposta', texto: m.memoria });
  }

  private async dizer(telefone: string, texto: string): Promise<true> {
    try {
      await this.numero.enviar(telefone, { texto });
    } catch (err) {
      this.logger.warn(`a resposta da pergunta à operadora não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

