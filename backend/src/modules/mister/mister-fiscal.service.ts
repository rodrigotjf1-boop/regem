import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { hojeISO, horaNoFuso } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { FiscalConferenciaMisterService } from '../fiscal-conferencia/fiscal-conferencia-mister.service';
import { conferenciaFiscalDisponivel } from '../fiscal-conferencia/fiscal-conferencia.comum';
import type { AssuntoAoContador } from '../fiscal-conferencia/fiscal-conferencia.telas';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { enderecoDoApp } from './link-de-conferencia';
import { ACOES, TEXTOS_DAS_ACOES } from './mister-acoes';
import {
  BOTOES_DO_CONTADOR, codigosDaProposta, feitoNaCorrecao, linhaDoConfirmado, linhasDaMudanca, LINHAS_NA_PAGINA, motivoDaRecusa,
  perguntaAoContador, recusaDoEnviar, recusaDoNome, resumoDaCorrecao, resumoDosConfirmados, textoQueVai, TEXTOS_DO_FISCAL_NO_MISTER,
  type AcaoFiscal, type CodigosDitos, type ParametrosFiscais,
} from './mister-acoes-fiscal';
import { pinDaPagina } from './mister-aprovacao.service';
import {
  botoesDoFiscal, ehAvisoDoFiscal, fiscalPodeIrA, fraseDaVolta, lerBotaoDoFiscal, ONDE_FICA_A_CONFERENCIA, PREFIXO_DO_FISCAL, quandoVoltar,
  rotaDoFiscal, type AssuntoDoFiscal,
} from './mister-avisos-fiscal';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { type EscopoDoMister, MisterFerramentasService, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import {
  assuntoDaConsulta, baseDaConversa, ofertaDePedir, semUmProduto, sobreABebida, sobreAConta, sobreANota, sobreOMarco, sobreOProduto, SO_O_PRESIDENTE_VE,
  SUGESTOES_DE_NCM, type Oferta,
} from './mister-fiscal-conversa';
import type { OrigemDosNumeros } from './mister-imagem-numeros';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { botoesDaProposta } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O FISCAL DO RESTAURANTE PELA CONVERSA (fase FR4; protótipo `mockups/regem-fiscal-do-restaurante.html`, "No celular"). Tudo passa pelos
// MESMOS serviços da tela (`FiscalConferenciaMisterService`, achado na hora pelo `ModuleRef`: o módulo da conferência é só da nuvem).
//  • `conferencia_fiscal` responde "minha nota está certa?", "por que a nota do … não sai?", "o que falta para março?", "a bebida em janeiro"
//    e "por dentro ou por fora?", com a régua de quem vê: o gerente, sem valor e sem a conta.
//  • `corrigir_fiscal`, `corrigir_confirmados` e `mandar_ao_contador` (pela conversa ou pelo botão do aviso) são do presidente. A proposta
//    guarda o que a mensagem mostrou, e é isso que o serviço faz, com a régua de agora.
//  • Os botões `fisc:`: "Corrigir" (o link do PIN), "Mandar ao contador", "Ver na tela", "Agora não"; para o gerente, "Pedir ao presidente".
//  • Com `FISCAL_CONFERENCIA` desligada, tudo recusa.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const texto = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const T = TEXTOS_DO_FISCAL_NO_MISTER;

export const TEXTOS_DO_TOQUE_DO_FISCAL = {
  naoESeu: 'Esse botão não vale para você: corrigir os códigos fiscais é do presidente.',
  jaResolvido: `Esse aviso já foi resolvido. O que vale agora está em ${ONDE_FICA_A_CONFERENCIA}.`,
  mudou: `Esse aviso mudou depois da mensagem. Veja como está agora em ${ONDE_FICA_A_CONFERENCIA}.`,
  semLink: 'Não consegui mandar o link do PIN agora. Toque de novo em "Corrigir" daqui a pouco.',
  ver: `Está em ${ONDE_FICA_A_CONFERENCIA}.`,
  verAConta: 'Está em Financeiro › Notas fiscais › Por dentro × por fora.',
  deixa: 'Certo, não peço nada ao presidente.',
  semPermissao: 'O seu perfil não tem a permissão Fiscal no Regem. Fale com o presidente.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;

type Loja = { atual: string | null; nome: string };
type Preparada = { unidadeId: string | null; parametros: Record<string, unknown>; resumo: string; alvo: string };

@Injectable()
export class MisterFiscalService implements OnModuleInit {
  private readonly logger = new Logger(MisterFiscalService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DO_FISCAL, (id, quem) => this.tocou(id, quem));
    this.ferramentas.registrarConferenciaFiscal((e, en, loja) => this.consulta(e, en, loja));
  }

  /** O serviço da conferência, achado na hora. Sem ele, ou com a chave desligada, nada daqui funciona. */
  private servico(): FiscalConferenciaMisterService | null {
    if (!conferenciaFiscalDisponivel()) return null;
    try {
      return this.moduleRef?.get(FiscalConferenciaMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** A pessoa como o serviço da tela a vê. O gerente, na loja dele. */
  private pessoa(e: EscopoDoMister): AuthUser {
    return {
      tenantId: e.tenantId, colaboradorId: e.colaboradorId, categoria: e.nivel, unidadeId: this.unidade(e),
      nome: e.nome ?? null, permissoes: e.permissoes, origem: 'mister',
    } as AuthUser;
  }

  private unidade(e: EscopoDoMister): string | null {
    return e.nivel === 'presidente' ? null : (e.presa ?? null);
  }

  /** Corrigir pede o PIN de APROVAÇÃO, como na tela (V169): a página do link confere o PIN, mas não o cria. */
  private async faltaOPin(e: EscopoDoMister): Promise<boolean> {
    return (await pinDaPagina(this.db, e.tenantId, e.colaboradorId, 'tela')).tipo === 'criar';
  }

  // ─── A consulta ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** `conferencia_fiscal`: o que a tela mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const s = this.servico();
    if (!s) return recusa(T.indisponivel);
    if (e.nivel !== 'presidente' && !podeAcessar(e.permissoes, 'fiscal'))
      return recusa('O perfil desta pessoa não tem a permissão Fiscal no Regem. Quem responde sobre a nota é o presidente.');
    const u = this.pessoa(e);
    const unidade = loja.atual ?? this.unidade(e);
    const base = baseDaConversa(loja.nome, horaNoFuso(new Date()), e.nivel);
    const resposta = (dados: Record<string, unknown>): ResultadoDaFerramenta => ({ ok: true, dados: { ...base, ...dados } });
    try {
      const { assunto, produto } = assuntoDaConsulta(en);
      switch (assunto) {
        case 'produto': {
          if (!produto) return recusa(T.digaOProduto);
          const r = await this.sobreOProduto(s, e, u, unidade, produto);
          return { ...resposta(r.dados), ...(r.oferta ? { mensagens: [r.oferta] } : {}) };
        }
        case 'marco':
          return resposta(sobreOMarco(await s.telas.lojas(u, unidade), e.verValores));
        case 'bebida':
        case 'conta':
          if (e.nivel !== 'presidente') return recusa(SO_O_PRESIDENTE_VE);
          return resposta(
            assunto === 'bebida' ? sobreABebida(await s.telas.bebidas(u, unidade), e.verValores) : sobreAConta(await s.conta.ler(u, unidade), e.verValores),
          );
        default:
          return resposta(sobreANota(await s.telas.lista(u, unidade, {}), await s.telas.lojas(u, unidade), e, hojeISO()));
      }
    } catch (err: any) {
      if (err instanceof HttpException) return recusa(this.mensagemDe(err));
      throw err;
    }
  }

  /** O motivo como a tela o diz. Ele pode trazer o nome de um produto: passa pela mesma limpeza. */
  private mensagemDe(err: HttpException): string {
    const r = err.getResponse() as any;
    return deFora(String((typeof r === 'string' ? r : r?.message) ?? err.message), 260);
  }

  /** "Por que a nota do … não sai?": o produto pelo nome ou pelo código, com o motivo e, para o gerente, a oferta de pedir. */
  private async sobreOProduto(
    s: FiscalConferenciaMisterService, e: EscopoDoMister, u: AuthUser, unidade: string | null, dito: string,
  ): Promise<{ dados: Record<string, unknown>; oferta: Oferta | null }> {
    const achados = await s.telas.procurar(u, unidade, dito);
    if (achados.length !== 1) return { dados: semUmProduto(achados, dito), oferta: null };
    const p = await s.telas.produto(u, unidade, achados[0].id);
    const sugestoes = p.correcao?.escolher.includes('ncm') ? (await s.telas.ncm(u, { produtoId: p.id })).itens.slice(0, SUGESTOES_DE_NCM) : [];
    const pedido = e.nivel === 'presidente' ? await s.pedido.deQuem(e.tenantId, p.id) : null;
    const oferta = p.acoes.some((a) => a.chave === 'pedir') ? await this.oferta(p.id, p.nome) : null;
    return { dados: sobreOProduto(p, e, { sugestoes, pedidoPor: pedido?.porNome ?? null, comOferta: !!oferta }), oferta };
  }

  /** Os botões "Pedir ao presidente" e "Deixa". Pela conexão por QR Code não há botão: vai o caminho da tela. */
  private async oferta(produtoId: string, nome: string): Promise<Oferta | null> {
    return (await this.numero.ler()).provedor === 'evolution' ? null : ofertaDePedir(produtoId, nome);
  }

  /** O gerente pediu para corrigir (a recusa do perfil): a oferta de pedir ao presidente, do produto que ele disse. */
  async ofertaAoGerente(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<Oferta | null> {
    const s = this.servico();
    const dito = texto(en.produtoFiscal);
    if (!s || e.nivel !== 'gerente' || !dito || !podeAcessar(e.permissoes, 'fiscal')) return null;
    const u = this.pessoa(e);
    const unidade = loja.atual ?? this.unidade(e);
    const achados = await s.telas.procurar(u, unidade, dito);
    if (achados.length !== 1) return null;
    const p = await s.telas.produto(u, unidade, achados[0].id);
    return p.acoes.some((a) => a.chave === 'pedir') ? this.oferta(p.id, p.nome) : null;
  }

  // ─── Propor ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A conferência das três ações, sem gravar nada, com as mesmas recusas da gravação. O que a proposta guarda é o que a mensagem mostra
   * (V125). Pela conversa, `origem` diz de onde veio cada código e cada número (V132); no toque do aviso, vem tudo da conferência.
   */
  async preparar(e: EscopoDoMister, c: ParametrosFiscais, loja: Loja, origem: OrigemDosNumeros | null): Promise<Preparada | { erro: string }> {
    const s = this.servico();
    if (!s) return { erro: T.indisponivel };
    if (e.nivel !== 'presidente') return { erro: T.soPresidente };
    if (c.acao !== 'mandar_ao_contador' && (await this.faltaOPin(e))) return { erro: T.crieOPin };
    const u = this.pessoa(e);
    try {
      if (c.acao === 'corrigir_confirmados') return await this.prepararConfirmados(s, u, c.quantos, origem);
      const achado = c.produtoFiscal ? await this.umProduto(s, u, c.produtoFiscal) : null;
      if (achado && 'erro' in achado) return achado;
      if (c.acao === 'corrigir_fiscal') return await this.prepararUm(s, u, (achado as { id: string }).id, c.codigos, origem);
      return await this.prepararMensagem(s, u, { assunto: c.assunto, unidade: loja.atual, ids: achado ? [achado.id] : null, listaId: null }, c.texto, origem);
    } catch (err: any) {
      if (err instanceof HttpException) return { erro: this.mensagemDe(err) };
      throw err;
    }
  }

  private async umProduto(s: FiscalConferenciaMisterService, u: AuthUser, dito: string): Promise<{ id: string } | { erro: string }> {
    const achados = await s.telas.procurar(u, null, dito);
    return recusaDoNome(achados, dito) ?? { id: achados[0].id };
  }

  /** Um produto: os códigos da proposta da conferência, com os que a pessoa ditou no lugar. */
  private async prepararUm(
    s: FiscalConferenciaMisterService, u: AuthUser, produtoId: string, ditos: CodigosDitos, origem: OrigemDosNumeros | null,
  ): Promise<Preparada | { erro: string }> {
    const p = await s.telas.produto(u, null, produtoId);
    const codigos = codigosDaProposta(p, ditos, origem);
    if ('erro' in codigos) return codigos;

    const m = await s.correcao.mostrarUm(u, produtoId, codigos.para).catch((err: any) => {
      if (err instanceof HttpException && (err.getResponse() as any)?.code === 'NADA_MUDA') return { erro: T.jaSaoEsses(p.nome) };
      throw err;
    });
    if ('erro' in m) return m;
    const resumo = resumoDaCorrecao({ nome: m.nome, mudancas: m.mudancas, porque: p.porque[0]?.texto ?? null, comOContador: m.andamento === 'contador' });
    const pedido = await s.pedido.deQuem(u.tenantId, m.id);
    return {
      unidadeId: null,
      parametros: {
        acao: 'corrigir_fiscal', produtoId: m.id, nome: m.nome, versao: m.versao, de: m.de, para: m.para, linhas: linhasDaMudanca(m.mudancas),
        // C6b: quem pediu recebe o desfecho pela mesma marca do pedido ao presidente.
        ...(pedido ? { pedidaPor: pedido.por, pedidaPorNome: pedido.porNome, resumoDoPedido: resumo.slice(0, 400) } : {}),
      },
      resumo, alvo: `produto:${m.id}`,
    };
  }

  /** Vários de uma vez: só os que o contador confirmou, com o número de agora e a pessoa dizendo "enviar N". */
  private async prepararConfirmados(
    s: FiscalConferenciaMisterService, u: AuthUser, quantos: number, origem: OrigemDosNumeros | null,
  ): Promise<Preparada | { erro: string }> {
    const itens = await s.correcao.mostrarOsConfirmados(u);
    const recusa = recusaDoEnviar(itens.length, quantos, origem?.falas ?? []);
    if (recusa) return recusa;
    const escritas = itens.map(linhaDoConfirmado);
    return {
      unidadeId: null,
      parametros: {
        acao: 'corrigir_confirmados', quantos: itens.length, itens: itens.map(({ id, versao }) => ({ id, versao })), linhas: escritas.slice(0, LINHAS_NA_PAGINA),
      },
      resumo: resumoDosConfirmados(escritas),
      alvo: 'confirmados',
    };
  }

  /** A mensagem ao contador, montada pela conferência; o texto da pessoa entra no lugar, sem número que ninguém disse. */
  private async prepararMensagem(
    s: FiscalConferenciaMisterService, u: AuthUser, pedido: { assunto: AssuntoAoContador; unidade: string | null; ids: string[] | null; listaId: string | null },
    textoDaPessoa: string | null, origem: OrigemDosNumeros | null,
  ): Promise<Preparada | { erro: string }> {
    const pronto = await s.envio.preparar(u, pedido);
    const vai = textoQueVai(pronto.texto, textoDaPessoa, origem?.falas ?? []);
    if ('erro' in vai) return vai;
    return {
      unidadeId: null,
      parametros: { ...pronto, texto: vai.texto, acao: 'mandar_ao_contador' },
      resumo: perguntaAoContador({ chamado: pronto.contador.chamado, final: pronto.contador.final, texto: vai.texto, vaiJunto: pronto.vaiJunto }),
      alvo: `contador:${pedido.assunto}`,
    };
  }

  // ─── Fazer ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** O que a proposta autorizada mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string }> {
    const s = this.servico();
    if (!s) return { feita: false, texto: 'a conferência fiscal não está ligada agora. Nada foi feito.' };
    const u = this.pessoa(e);
    try {
      if (p.procedimento === 'mandar_ao_contador') {
        const r = await s.envio.mandarPelaProposta(u, p.id);
        return { feita: true, texto: r.mensagem };
      }
      return { feita: true, texto: feitoNaCorrecao(await s.correcao.corrigirPelaProposta(u, p.id)) };
    } catch (err: any) {
      if (err instanceof HttpException) {
        const r = err.getResponse() as any;
        return { feita: false, texto: `${motivoDaRecusa(typeof r === 'string' ? { message: r } : r, p.parametros ?? {})}.` };
      }
      this.logger.error(`a proposta ${p.id} (${p.procedimento}) não foi executada — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return { feita: false, texto: `algo falhou no meio. Confira em ${ONDE_FICA_A_CONFERENCIA} antes de pedir de novo.` };
    }
  }

  // ─── Os botões ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Os botões `fisc:`, no WhatsApp e em Mister › Para você. A pessoa é conferida AGORA: o acesso, o perfil e o botão que o aviso mostra a ela
   * agora.
   */
  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoFiscal(botaoId);
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!b || !empresas.length) return false;
    if (b.acao === 'pedir' || b.acao === 'deixa') return this.tocouNaOferta(b.acao, b.alvo, quem);
    const [a] = await this.semTabela(this.db.execute(sql`
      select id::text as id, tenant_id::text as "tenantId", tipo, situacao, dados from mister_aviso
       where id = ${b.alvo}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`));
    if (!a || !ehAvisoDoFiscal(a.tipo)) return false;
    const v = quem.vinculos.find((x) => x.tenantId === a.tenantId)!;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !fiscalPodeIrA(a, e.nivel)) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.naoESeu);
    if (a.situacao !== 'aberto') return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.jaResolvido);
    const s = this.servico();
    if (!s) return this.falarE(quem.telefone, T.indisponivel);
    if (!botoesDoFiscal(a, e.nivel).some((x) => x.id.toLowerCase() === botaoId.toLowerCase())) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.mudou);
    try {
      switch (b.acao) {
        case 'ver':
          return await this.falarE(quem.telefone, /conta|janela/.test(String(a.dados?.assunto)) ? TEXTOS_DO_TOQUE_DO_FISCAL.verAConta : TEXTOS_DO_TOQUE_DO_FISCAL.ver, {
            titulo: 'Abrir no Regem', url: `${enderecoDoApp()}${rotaDoFiscal(a.dados)}`,
          });
        case 'depois':
          return await this.depoisPeloToque(a, e, quem);
        case 'corrigir':
          return await this.corrigirPeloToque(s, a, e, quem.telefone);
        default:
          return await this.mandarPeloToque(s, a, e, b.acao, quem.telefone);
      }
    } catch (err: any) {
      if (err instanceof HttpException) return this.falarE(quem.telefone, this.mensagemDe(err));
      this.logger.error(`o botão ${b.acao} do aviso ${a.id} não foi tratado — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.falhou);
    }
  }

  /** "Corrigir": o produto do aviso, com os códigos propostos agora, e o link da página do PIN. */
  private async corrigirPeloToque(s: FiscalConferenciaMisterService, a: any, e: EscopoDoMister, telefone: string): Promise<true> {
    if (await this.faltaOPin(e)) return this.falarE(telefone, T.crieOPin);
    const pronta = await this.prepararUm(s, this.pessoa(e), String(a.dados?.produtoId ?? ''), {}, null);
    if ('erro' in pronta) return this.falarE(telefone, pronta.erro);
    const p = await this.gravar(e, 'corrigir_fiscal', pronta);
    if (!p) return this.falarE(telefone, T.emAndamento);
    const url = await this.propostas.enviarLink(p.id, e.colaboradorId, telefone, TEXTOS_DAS_ACOES.linkDaAcao(pronta.resumo, horaNoFuso(new Date(p.venceEm))));
    if (!url) await this.falar(telefone, TEXTOS_DO_TOQUE_DO_FISCAL.semLink);
    return true;
  }

  /** "Mandar ao contador" e "Lembrar o contador": a mensagem do assunto do aviso, com os botões "Mandar" e "Mudar o texto". */
  private async mandarPeloToque(s: FiscalConferenciaMisterService, a: any, e: EscopoDoMister, acao: 'mandar' | 'lembrar', telefone: string): Promise<true> {
    const d = (a.dados ?? {}) as Record<string, any>;
    const doAviso: Partial<Record<AssuntoDoFiscal, AssuntoAoContador>> = { bebida: 'bebida', conta: 'conta', janela: 'conta' };
    const assunto: AssuntoAoContador = acao === 'lembrar' ? 'lembrete' : (doAviso[d.assunto as AssuntoDoFiscal] ?? 'lista');
    const ids = assunto === 'lista' && Array.isArray(d.itens) ? d.itens.map((i: { id: string }) => String(i.id)) : null;
    const pronta = await this.prepararMensagem(s, this.pessoa(e), { assunto, unidade: null, ids, listaId: d.listaId ? String(d.listaId) : null }, null, null);
    if ('erro' in pronta) return this.falarE(telefone, pronta.erro);
    const p = await this.gravar(e, 'mandar_ao_contador', pronta);
    if (!p) return this.falarE(telefone, T.emAndamento);
    await this.numero
      .enviar(telefone, { texto: pronta.resumo, botoes: botoesDaProposta(p.id, BOTOES_DO_CONTADOR) })
      .catch((err: any) => this.logger.warn(`a pergunta da mensagem ao contador não saiu — ${err?.message ?? err}`));
    return true;
  }

  /** "Agora não": este aviso fica calado para esta pessoa até o dia de voltar; se continuar em aberto, ele volta. */
  private async depoisPeloToque(a: any, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.falhou);
    const hoje = hojeISO();
    const v = quandoVoltar(String(a.dados?.assunto ?? ''), hoje);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.falarE(quem.telefone, fraseDaVolta(v, hoje));
  }

  /** "Pedir ao presidente" e "Deixa": o produto da empresa de quem tocou, como está agora, pela mesma porta da tela. */
  private async tocouNaOferta(acao: 'pedir' | 'deixa', produtoId: string, quem: QuemTocou): Promise<boolean> {
    const [p] = await this.semTabela(this.db.execute(sql`
      select id::text as id, tenant_id::text as "tenantId" from produto
       where id = ${produtoId}::uuid and deleted_at is null and tenant_id in (${sql.join(quem.vinculos.map((v) => sql`${v.tenantId}::uuid`), sql`, `)})`));
    if (!p) return false;
    const v = quem.vinculos.find((x) => x.tenantId === p.tenantId)!;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.naoESeu);
    if (acao === 'deixa') return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.deixa);
    const s = this.servico();
    if (!s) return this.falarE(quem.telefone, T.indisponivel);
    if (e.nivel !== 'presidente' && !podeAcessar(e.permissoes, 'fiscal')) return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.semPermissao);
    try {
      const u = this.pessoa(e);
      const { versao } = await s.telas.produto(u, this.unidade(e), p.id);
      const r = await s.pedido.pedir(u, this.unidade(e), p.id, { versao });
      return this.falarE(quem.telefone, r.mensagem);
    } catch (err: any) {
      if (err instanceof HttpException) return this.falarE(quem.telefone, this.mensagemDe(err));
      this.logger.error(`o pedido ao presidente não foi feito — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return this.falarE(quem.telefone, TEXTOS_DO_TOQUE_DO_FISCAL.falhou);
    }
  }

  // ─── Miúdos ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Uma por pessoa, ação e alvo, na chave que `propor_acao` usa: entre o toque e o pedido por escrito, só o último espera resposta. */
  private gravar(e: EscopoDoMister, acao: AcaoFiscal, pronta: Preparada): Promise<{ id: string; venceEm: string | Date } | null> {
    const def = ACOES[acao];
    const alvo = `${pronta.alvo}:${pronta.unidadeId ?? 'empresa'}`;
    return this.propostas.gravarDaConversa(
      e.tenantId, pronta.unidadeId, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', alvo), acao, def.nivel,
      { ...pronta.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, def.prazoMin,
    );
  }

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async semTabela(consulta: Promise<any>): Promise<any[]> {
    try {
      return linhas(await consulta);
    } catch (err: any) {
      if (err?.code === '42P01' || err?.cause?.code === '42P01') return [];
      throw err;
    }
  }

  private async falar(telefone: string, mensagem: string, link?: { titulo: string; url: string }): Promise<void> {
    try {
      await this.numero.enviar(telefone, { texto: mensagem, ...(link ? { link } : {}) });
    } catch (err: any) {
      this.logger.warn(`a resposta do botão do fiscal não saiu — ${err?.message ?? err}`);
    }
  }

  private async falarE(telefone: string, mensagem: string, link?: { titulo: string; url: string }): Promise<true> {
    await this.falar(telefone, mensagem, link);
    return true;
  }
}
