import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { hojeISO, horaNoFuso } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ConciliacaoMisterService } from '../conciliacao/conciliacao-mister.service';
import { conciliacaoDisponivel } from '../conciliacao/conciliacao.regras';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { ModuloService } from '../modulo/modulo.service';
import { enderecoDoApp } from './link-de-conferencia';
import { ACOES, TEXTOS_DAS_ACOES } from './mister-acoes';
import { motivoDito } from './mister-acoes-notas-compra';
import {
  motivoDaRecusaDaConciliacao, prontoParaAceitar, prontoParaFechar, TEXTOS_DA_CONCILIACAO_NO_MISTER, type AcaoDaConciliacao, type ParametrosDaConciliacao, type PedidoPronto,
} from './mister-acoes-recebiveis';
import { pinDaPagina } from './mister-aprovacao.service';
import { fraseDaVolta } from './mister-avisos-fiscal';
import {
  botaoDaConciliacao, botoesDaConciliacao, conciliacaoPodeIrA, ehAvisoDaConciliacao, lerBotaoDaConciliacao, MARCA_DE_QUEM_PERGUNTOU, ONDE_FICA_A_CONCILIACAO,
  ONDE_IMPORTAR_O_EXTRATO, PREFIXO_DA_CONCILIACAO, quandoVoltarNaConciliacao, rotaDaConciliacao, type AcaoDoBotaoDaConciliacao,
} from './mister-avisos-recebiveis';
import { CABE_COM_BOTOES } from './mister-contas';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { type EscopoDoMister, MisterFerramentasService, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { comMotivo, MOTIVO_DO_PIN } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import {
  baseDaConversa, lerConsulta, mensagemDeQuemNaoReconhece, mensagemDoTexto, mesesDaConsulta, recusaAoGerente, sobreAsTaxas, sobreOMes, sobreOsRepasses,
  type TaxasNaConversa,
} from './mister-recebiveis-conversa';
import { presidenteRecebe } from './presidente-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONCILIAÇÃO PELA CONVERSA (fase CN5; protótipo `mockups/regem-conciliacao.html`, "No celular"). Tudo passa pelos MESMOS serviços da tela
// (`ConciliacaoMisterService`, achado na hora pelo `ModuleRef`: o módulo da conciliação é só da nuvem). Nada aqui paga, transfere ou contesta.
//  • `conciliacao_do_banco` responde "o repasse caiu?", "quanto a maquininha cobrou?" e "o mês fechou?". Só ao presidente: o gerente recebe o
//    motivo, sem número nenhum, e a oferta de avisar o presidente de que ele perguntou.
//  • `aceitar_diferenca` e `fechar_conciliacao` são propostas: guardam o que a mensagem mostrou, e quem faz é o serviço da tela, depois do PIN
//    de aprovação.
//  • Os botões `conc:` dos avisos: o texto pronto (quem manda é a pessoa), "Fechar" (o link do PIN), "Não reconheço", "Ver na tela", "Agora não".
//  • Com `CONCILIACAO` desligada, tudo recusa.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const T = TEXTOS_DA_CONCILIACAO_NO_MISTER;

export const TEXTOS_DO_TOQUE_DA_CONCILIACAO = {
  naoESeu: 'Esse botão não vale para você: os repasses e o banco são do presidente.',
  jaResolvido: `Esse aviso já foi resolvido. O que vale agora está em ${ONDE_FICA_A_CONCILIACAO}.`,
  mudou: `Esse aviso mudou depois da mensagem. Veja como está agora em ${ONDE_FICA_A_CONCILIACAO}.`,
  semLink: 'Não consegui mandar o link do PIN agora. Toque de novo no botão daqui a pouco.',
  ver: `Está em ${ONDE_FICA_A_CONCILIACAO}.`,
  verOExtrato: `Baixe o OFX de cada conta no site do banco e importe em ${ONDE_IMPORTAR_O_EXTRATO}.`,
  reconheco: 'Para reconhecer o contrato, abra o repasse na tela e toque em "Reconheço": ela pede o seu PIN de aprovação.',
  perguntei: 'Anotei que você perguntou. Volto a olhar a cada extrato importado.',
  contestei: 'Anotei que você contestou. Se o dinheiro voltar, ele aparece no extrato.',
  oferta: 'Quer que eu avise o presidente que você perguntou?',
  avisado: 'Combinado: o presidente vai saber que você perguntou.',
  naoRecebe: 'O presidente não recebe este aviso pelo Mister. Conte a ele você mesmo.',
  naoPrecisa: 'Certo, não aviso.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const D = TEXTOS_DO_TOQUE_DA_CONCILIACAO;

/** Só mostram o caminho ou adiam: não esperam o PIN da sessão. */
const SEM_VALOR_NEM_EFEITO: readonly AcaoDoBotaoDaConciliacao[] = ['ver', 'depois', 'reconheco'];
/** Os dois vão na mensagem do texto pronto, e não no aviso: em que avisos cada um vale. */
const DEPOIS_DO_TEXTO: Partial<Record<AcaoDoBotaoDaConciliacao, readonly string[]>> = { perguntei: ['nao_caiu', 'taxa'], contestei: ['golpe'] };
/** O Mister escolhe da lista inteira do mês o que contar. */
const LISTA_INTEIRA = 100_000;

/** O que a tela responde com "atualize": na conversa, foi o aviso que ficou velho. */
const FICOU_VELHO: readonly unknown[] = ['RECEBIVEL_NAO_ENCONTRADO', 'MUDOU', 'NAO_CABE'];
const codigoDe = (err: HttpException): unknown => (err.getResponse() as any)?.code;

type Loja = { atual: string | null; nome: string };
type Preparada = PedidoPronto & { unidadeId: string | null };

@Injectable()
export class MisterRecebiveisService implements OnModuleInit {
  private readonly logger = new Logger(MisterRecebiveisService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly modulos?: ModuloService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DA_CONCILIACAO, (id, quem) => this.tocou(id, quem));
    this.ferramentas.registrarConciliacaoDoBanco((e, en, loja) => this.consulta(e, en, loja));
  }

  /** O serviço da conciliação, achado na hora. Sem ele, ou com a chave desligada, nada daqui funciona. */
  private servico(): ConciliacaoMisterService | null {
    if (!conciliacaoDisponivel()) return null;
    try {
      return this.moduleRef?.get(ConciliacaoMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** A pessoa como o serviço da tela a vê. O presidente, em todas as lojas: aceitar é de um recebível, e fechar é da empresa inteira. */
  private pessoa(e: EscopoDoMister): AuthUser {
    return {
      tenantId: e.tenantId, colaboradorId: e.colaboradorId, categoria: e.nivel, unidadeId: null, nome: e.nome ?? null, permissoes: e.permissoes, origem: 'mister',
    } as AuthUser;
  }

  /** As duas ações pedem o PIN de APROVAÇÃO, como na tela: a página do link confere o PIN, mas não o cria. */
  private async faltaOPin(e: EscopoDoMister): Promise<boolean> {
    return (await pinDaPagina(this.db, e.tenantId, e.colaboradorId, 'tela')).tipo === 'criar';
  }

  /** O motivo como a tela o diz. Ele pode trazer o nome de uma loja: passa pela mesma limpeza. */
  private mensagemDe(err: HttpException): string {
    const r = err.getResponse() as any;
    return deFora(String((typeof r === 'string' ? r : r?.message) ?? err.message), 260);
  }

  // ─── A consulta ──────────────────────────────────────────────────────────────────────

  /** `conciliacao_do_banco`: o que a tela mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const s = this.servico();
    if (!s) return recusa(T.indisponivel);
    if (e.nivel !== 'presidente') return this.aoGerente(e);
    if (!e.verValores) return comMotivo(T.pinDaSessao, MOTIVO_DO_PIN);
    const hoje = hojeISO();
    const q = lerConsulta(en, hoje);
    if ('erro' in q) return recusa(q.erro);
    try {
      return { ok: true, dados: { ...baseDaConversa(loja.nome, horaNoFuso(new Date())), ...(await this.ler(s, this.pessoa(e), loja.atual, q, hoje)) } };
    } catch (err: any) {
      if (err instanceof HttpException) return recusa(this.mensagemDe(err));
      throw err;
    }
  }

  private async ler(s: ConciliacaoMisterService, u: AuthUser, unidade: string | null, q: Exclude<ReturnType<typeof lerConsulta>, { erro: string }>, hoje: string): Promise<Record<string, unknown>> {
    const meses = mesesDaConsulta(q, hoje);
    if (q.assunto === 'taxas') {
      const lidas: TaxasNaConversa[] = [];
      for (const mes of meses) lidas.push((await s.taxas.doMes(u, unidade, { mes })) as unknown as TaxasNaConversa);
      return sobreAsTaxas(lidas, q.canal);
    }
    const oMes = (mes: string, canal = q.canal) => s.leitura.mes(u, unidade, { mes, ...(canal ? { canal } : {}) }, LISTA_INTEIRA);
    // A conta do mês é de todos os canais: "o mês fechou?" não filtra.
    if (q.assunto === 'mes') return sobreOMes(await oMes(meses[0], null), (await s.leitura.meses(u)).meses);
    const lidos: Awaited<ReturnType<typeof oMes>>[] = [];
    for (const mes of meses) lidos.push(await oMes(mes));
    return sobreOsRepasses(lidos);
  }

  /** O gerente que perguntou ou pediu uma das ações: o motivo, os caminhos que existem e, se o presidente recebe, a oferta de avisar. */
  async aoGerente(e: EscopoDoMister): Promise<ResultadoDaFerramenta> {
    const s = this.servico();
    const oferta = s && e.nivel === 'gerente' && (e.naTela || !(await this.numero.semJanela())) && (await this.oPresidenteRecebe(s, e.tenantId)) ? this.oferta(e.tenantId) : null;
    return { ...recusaAoGerente({ abreAsTaxas: !!s && podeAcessar(e.permissoes, 'formas_pagamento'), comOferta: !!oferta }), ...(oferta ? { mensagens: [oferta] } : {}) };
  }

  private oferta(tenantId: string) {
    return {
      texto: D.oferta,
      botoes: [botaoDaConciliacao('avisar', tenantId, 'Avisar'), botaoDaConciliacao('naoprecisa', tenantId, 'Não precisa')],
      chave: `oferta-conciliacao:${tenantId}`,
    };
  }

  /** Só se oferece e só se promete o aviso que sai. */
  private async oPresidenteRecebe(s: ConciliacaoMisterService, tenantId: string): Promise<boolean> {
    try {
      return (await presidenteRecebe(this.db, this.modulos, tenantId, null, 'conciliacao_lembrete')) && (await s.olha(tenantId));
    } catch (err: any) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver se o presidente recebe o aviso — ${err?.message ?? err}`);
      return false;
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────────────

  /**
   * A conferência das duas ações, sem gravar nada, com as mesmas recusas da gravação. O que a proposta guarda é o que a mensagem mostra
   * (V125). `falas`: o que a pessoa disse na conversa, de onde o motivo tem de vir (V132).
   */
  async preparar(e: EscopoDoMister, c: ParametrosDaConciliacao, falas: readonly string[]): Promise<Preparada | { erro: string }> {
    const s = this.servico();
    if (!s) return { erro: T.indisponivel };
    if (e.nivel !== 'presidente') return { erro: T.soPresidente };
    if (await this.faltaOPin(e)) return { erro: T.crieOPin };
    if (c.acao === 'aceitar_diferenca' && !motivoDito(c.motivo, falas)) return { erro: T.motivoSemOrigem };
    const u = this.pessoa(e);
    try {
      const pronta =
        c.acao === 'fechar_conciliacao'
          ? prontoParaFechar(await s.leitura.mes(u, null, { mes: c.mes }))
          : prontoParaAceitar(await s.leitura.recebivel(u, null, { mes: c.mes, chave: c.chave }), c.motivo);
      return 'erro' in pronta ? pronta : { ...pronta, unidadeId: null };
    } catch (err: any) {
      if (err instanceof HttpException) return { erro: codigoDe(err) === 'RECEBIVEL_NAO_ENCONTRADO' ? T.naoAcheiORecebivel : this.mensagemDe(err) };
      throw err;
    }
  }

  // ─── Fazer ────────────────────────────────────────────────────────────────────────

  /** O que a proposta autorizada mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string }> {
    const s = this.servico();
    if (!s) return { feita: false, texto: 'a conciliação não está ligada agora. Nada foi feito.' };
    const u = this.pessoa(e);
    try {
      const r = p.procedimento === 'fechar_conciliacao' ? await s.decisoes.fecharPelaProposta(u, p.id) : await s.decisoes.aceitarPelaProposta(u, p.id);
      return { feita: true, texto: r.feito };
    } catch (err: any) {
      if (err instanceof HttpException) {
        const r = err.getResponse() as any;
        return { feita: false, texto: `${motivoDaRecusaDaConciliacao(typeof r === 'string' ? { message: r } : r, { procedimento: p.procedimento, mes: p.parametros?.mes })}.` };
      }
      this.logger.error(`a proposta ${p.id} (${p.procedimento}) não foi executada — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return { feita: false, texto: `algo falhou no meio. Confira em ${ONDE_FICA_A_CONCILIACAO} antes de pedir de novo.` };
    }
  }

  // ─── Os botões ──────────────────────────────────────────────────────────────────────

  /**
   * Os botões `conc:`, no WhatsApp e em Mister › Para você. A pessoa é conferida AGORA: o acesso, o perfil e o botão que o aviso mostra a ela
   * agora.
   */
  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDaConciliacao(botaoId);
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!b || !empresas.length) return false;
    if (b.acao === 'avisar' || b.acao === 'naoprecisa') return this.tocouNaOferta(b.acao, b.alvo, quem);
    const [a] = await this.osAvisos(sql`id = ${b.alvo}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`);
    if (!a || !ehAvisoDaConciliacao(a.tipo)) return false;
    const v = quem.vinculos.find((x) => x.tenantId === a.tenantId)!;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !conciliacaoPodeIrA(a, e.nivel)) return this.falarE(quem.telefone, D.naoESeu);
    if (a.situacao !== 'aberto') return this.falarE(quem.telefone, D.jaResolvido);
    const s = this.servico();
    if (!s) return this.falarE(quem.telefone, T.indisponivel);
    const vale = DEPOIS_DO_TEXTO[b.acao]?.includes(a.dados?.assunto) ?? botoesDaConciliacao(a, e.nivel).some((x) => x.id.toLowerCase() === botaoId.toLowerCase());
    if (!vale) return this.falarE(quem.telefone, D.mudou);
    try {
      // No WhatsApp, o que mostra valor ou muda algo espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
      if (quem.wamid && !SEM_VALOR_NEM_EFEITO.includes(b.acao) && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return true;
      return await this.tratar(s, b.acao, a, e, quem);
    } catch (err: any) {
      if (err instanceof HttpException) return this.falarE(quem.telefone, FICOU_VELHO.includes(codigoDe(err)) ? D.mudou : this.mensagemDe(err));
      this.logger.error(`o botão ${b.acao} do aviso ${a.id} não foi tratado — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return this.falarE(quem.telefone, D.falhou);
    }
  }

  private async tratar(s: ConciliacaoMisterService, acao: AcaoDoBotaoDaConciliacao, a: any, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    const u = this.pessoa(e);
    const d = a.dados ?? {};
    const deste = { mes: String(d.mes ?? ''), chave: String(d.recebivel ?? '') };
    const naTela = { titulo: 'Abrir no Regem', url: `${enderecoDoApp()}${rotaDaConciliacao(d)}` };
    switch (acao) {
      case 'depois':
        return this.depoisPeloToque(a, e, quem);
      case 'fechar':
        return this.fecharPeloToque(s, deste.mes, e, quem.telefone);
      case 'texto':
        return this.textoPeloToque(s, a, deste, u, quem);
      case 'perguntei':
      case 'contestei':
        await s.decisoes.anotar(u, { ...deste, tipo: acao });
        return this.falarE(quem.telefone, D[acao]);
      case 'naoreconheco':
        await s.decisoes.anotar(u, { ...deste, tipo: 'nao_reconheco' });
        return this.falarE(quem.telefone, mensagemDeQuemNaoReconhece(d.canal), naTela);
      case 'reconheco':
        return this.falarE(quem.telefone, D.reconheco, naTela);
      default:
        return this.falarE(quem.telefone, d.assunto === 'extrato' ? D.verOExtrato : D.ver, naTela);
    }
  }

  /** O texto pronto da gaveta, para a pessoa copiar e mandar. Logo depois, "Já perguntei" ou "Já contestei". */
  private async textoPeloToque(s: ConciliacaoMisterService, a: any, deste: { mes: string; chave: string }, u: AuthUser, quem: QuemTocou): Promise<true> {
    const r = await s.leitura.recebivel(u, null, deste);
    if (!r.pergunta) return this.falarE(quem.telefone, D.mudou);
    const texto = mensagemDoTexto(a.dados.assunto, r.linha.canal, r.pergunta.texto, r.contestar && !r.contestar.passou ? r.contestar.ate : null);
    const golpe = a.dados.assunto === 'golpe';
    const anota = golpe ? r.acoes.contestei : r.acoes.perguntei;
    const cabe = texto.length <= CABE_COM_BOTOES && (!quem.wamid || !(await this.numero.semJanela()));
    await this.enviar(quem.telefone, { texto, ...(anota && cabe ? { botoes: [botaoDaConciliacao(golpe ? 'contestei' : 'perguntei', a.id, golpe ? 'Já contestei' : 'Já perguntei')] } : {}) });
    return true;
  }

  /** "Fechar novembro": o mês como está agora, e o link da página do PIN. */
  private async fecharPeloToque(s: ConciliacaoMisterService, mes: string, e: EscopoDoMister, telefone: string): Promise<true> {
    if (await this.faltaOPin(e)) return this.falarE(telefone, T.crieOPin);
    const pronta = prontoParaFechar(await s.leitura.mes(this.pessoa(e), null, { mes }));
    if ('erro' in pronta) return this.falarE(telefone, pronta.erro);
    const p = await this.gravar(e, 'fechar_conciliacao', pronta);
    if (!p) return this.falarE(telefone, T.emAndamento);
    const url = await this.propostas.enviarLink(p.id, e.colaboradorId, telefone, TEXTOS_DAS_ACOES.linkDaAcao(pronta.resumo, horaNoFuso(new Date(p.venceEm))));
    return url ? true : this.falarE(telefone, D.semLink);
  }

  /** "Agora não": este aviso fica calado para esta pessoa até o dia de voltar; se continuar em aberto, ele volta. */
  private async depoisPeloToque(a: any, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.falarE(quem.telefone, D.falhou);
    const hoje = hojeISO();
    const v = quandoVoltarNaConciliacao(a.dados, hoje);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.falarE(quem.telefone, fraseDaVolta(v, hoje));
  }

  /** "Avisar" e "Não precisa", na conversa com a gerência. */
  private async tocouNaOferta(acao: 'avisar' | 'naoprecisa', tenantId: string, quem: QuemTocou): Promise<boolean> {
    const v = quem.vinculos.find((x) => x.tenantId === tenantId);
    if (!v) return false;
    if (acao === 'naoprecisa') return this.falarE(quem.telefone, D.naoPrecisa);
    try {
      const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
      if (!e) return await this.falarE(quem.telefone, D.naoESeu);
      const s = this.servico();
      if (!s) return await this.falarE(quem.telefone, T.indisponivel);
      if (!(await this.oPresidenteRecebe(s, tenantId))) return await this.falarE(quem.telefone, D.naoRecebe);
      await this.anotarQuemPerguntou(e);
      return await this.falarE(quem.telefone, D.avisado);
    } catch (err: any) {
      this.logger.error(`o pedido para avisar o presidente não foi anotado — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return this.falarE(quem.telefone, D.falhou);
    }
  }

  /** Uma marca por pessoa e por dia: um aviso já fechado. É dele que a rotina abre o do presidente (`deQuemPerguntou`). */
  private async anotarQuemPerguntou(e: EscopoDoMister): Promise<void> {
    // `presa` só existe na empresa de mais de uma loja: é nela que dizer a loja ajuda.
    const dados = { assunto: MARCA_DE_QUEM_PERGUNTOU, pessoa: e.colaboradorId, quem: e.nome ?? null, loja: e.lojas.find((l) => l.id === e.presa)?.nome ?? null };
    const chave = `${MARCA_DE_QUEM_PERGUNTOU}:${e.colaboradorId}:${hojeISO()}`;
    await this.db.transaction(async (tx) => {
      // Dois toques juntos: uma marca só.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`conciliacao-pediu|${e.tenantId}|${chave}`}, 0))`);
      await tx.execute(sql`
        insert into mister_aviso (tenant_id, tipo, chave, situacao, titulo, dados, resolvido_em)
        select ${e.tenantId}::uuid, 'conciliacao_lembrete', ${chave}::text, 'resolvido', 'Pergunta sobre os repasses', ${JSON.stringify(dados)}::jsonb, clock_timestamp()
         where not exists (select 1 from mister_aviso where tenant_id = ${e.tenantId}::uuid and tipo = 'conciliacao_lembrete' and chave = ${chave}::text)`);
    });
  }

  // ─── Miúdos ────────────────────────────────────────────────────────────────────────

  /** Uma por pessoa, ação e alvo, na chave que `propor_acao` usa: entre o toque e o pedido por escrito, só o último espera resposta. */
  private gravar(e: EscopoDoMister, acao: AcaoDaConciliacao, pronta: PedidoPronto): Promise<{ id: string; venceEm: string | Date } | null> {
    const def = ACOES[acao];
    return this.propostas.gravarDaConversa(
      e.tenantId, null, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', `${pronta.alvo}:empresa`), acao, def.nivel,
      { ...pronta.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, def.prazoMin,
    );
  }

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async osAvisos(quais: ReturnType<typeof sql>): Promise<any[]> {
    try {
      return linhas(await this.db.execute(sql`select id::text as id, tenant_id::text as "tenantId", tipo, situacao, dados from mister_aviso where ${quais}`));
    } catch (err: any) {
      if (semTabela(err)) return [];
      throw err;
    }
  }

  private async enviar(telefone: string, m: Parameters<MisterNumeroService['enviar']>[1]): Promise<void> {
    try {
      await this.numero.enviar(telefone, m);
    } catch (err: any) {
      this.logger.warn(`a resposta do botão da conciliação não saiu — ${err?.message ?? err}`);
    }
  }

  private async falarE(telefone: string, texto: string, link?: { titulo: string; url: string }): Promise<true> {
    await this.enviar(telefone, { texto, ...(link ? { link } : {}) });
    return true;
  }
}
