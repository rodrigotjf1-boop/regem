import { HttpException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { horaNoFuso, hojeISO } from '../../common/data';
import type { ComprovanteLido } from '../../common/documento-por-foto';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehDia } from '../../common/regras-escala';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AvisoAoPresidenteService } from '../contas-a-pagar/aviso-ao-presidente.service';
import { codigosDoTexto, diaNoTexto, valorNoTexto } from '../contas-a-pagar/codigos-do-texto';
import { ehDeQuemFalou, paraQuemFoi, type ContaDoPagamento } from '../contas-a-pagar/comprovante-da-conta';
import { contaDaPessoa, exigirAcao, exigirValor, exigirVersao, lerConta, type ContaAgora } from '../contas-a-pagar/conta-agora';
import { ContasAPagarService } from '../contas-a-pagar/contas-a-pagar.service';
import { ContasDeTodoMesService } from '../contas-a-pagar/contas-de-todo-mes.service';
import { ContasLeituraService } from '../contas-a-pagar/contas-leitura.service';
import { ESPERANDO_COM_BOTOES } from '../contas-a-pagar/contas-na-conversa';
import { suspeitasNaTela } from '../contas-a-pagar/contas-na-tela';
import { ContasParaAvisarService } from '../contas-a-pagar/contas-para-avisar.service';
import { ContasPeloMisterService, pilhaSemOsDados, semOsDados, type PessoaDoMister, type RespostaDaCobranca } from '../contas-a-pagar/contas-pelo-mister.service';
import { categoriaDe, ehCategoria, soDoPresidente, type Categoria, type Situacao } from '../contas-a-pagar/contas.regras';
import { exigirPresidente, linhas, listaPg, lojaDaEscrita, UUID } from '../contas-a-pagar/contas.comum';
import { hojeNaLoja } from '../contas-a-pagar/extrato-das-contas';
import { PinDasContasService } from '../contas-a-pagar/pin-das-contas.service';
import { comoEleCobra } from '../contas-a-pagar/quem-cobra.service';
import { MidiaService } from '../midia/midia.service';
import { enderecoDoApp } from './link-de-conferencia';
import { BOTOES, chaveDaEsperada, diaMes, PREFIXO_DAS_CONTAS, prazoDoGolpe, situacaoDoGolpe, type PassoDoGolpe } from './mister-avisos-contas';
import { diaDoAvisoDaLoja } from './mister-avisos-vencimentos';
import {
  CABE_COM_BOTOES, COMO_SE_RESOLVE_A_CONTA, FEITO_NAS_CONTAS, FERRAMENTA_DA_MUDANCA, FERRAMENTA_DE_CONFERIR, MOTIVO_DE_LIBERAR, podeNasContas, PRAZO_DO_PIN_MIN, PROCEDIMENTO_DA_BAIXA,
  PROCEDIMENTO_DE_LANCAR, PROCEDIMENTO_DE_LIBERAR, QUEM_MEXE_NAS_CONTAS, respostaDoComprovante, respostaDoGolpe, resumoDaBaixa, resumoDeLancar, resumoDeLiberar, SIGA_NAS_CONTAS, textoDaCobranca, textoDaMudanca, textoDoLinkDasContas,
  textosDaOrigem, TEXTOS_DAS_CONTAS_NA_CONVERSA as T, TEXTOS_DO_GOLPE as G, type ComprovanteGuardado, type ContasDoMister, type FerramentaDasContas,
} from './mister-contas';
import { MisterDocumentosService } from './mister-documentos.service';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { DOCUMENTO_PEDE_PIN, MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { temEncaminhada } from './mister-midia.regras';
import { comMotivo, motivoDoPerfil } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import type { Resposta } from './mister.regras';
import { gerarProvasDoPix, nomeDasProvas } from './provas-do-pix';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS A PAGAR PELO MISTER (fase C3; os textos e as regras em `mister-contas.ts`). Fala com os mesmos serviços da tela Financeiro ›
// Contas a pagar, como a pessoa: a loja dela, o papel dela e as mesmas recusas.
//
//  • Só na nuvem e com `CONTAS_CONFERIDAS` ligada. Nada aqui paga, transfere ou contesta: liberar, lançar e dar baixa viram uma proposta
//    de PIN, e quem confirma é quem pediu, na página do Regem.
//  • Cada toque confere de novo a pessoa e a conta: o botão é de uma mensagem que pode ter dias.
//  • O que está escrito numa cobrança é dado de outra pessoa. O número de conta que veio numa conversa não é guardado nem repetido.

/** O comprovante que ainda pode ser o do pagamento de que a pessoa fala. */
const DIAS_DO_COMPROVANTE = 90;
const MAIOR_FOTO = 10 * 1024 * 1024;
/** Os toques que não mudam nada nem mostram valor: não esperam o PIN da sessão. */
const SEM_EFEITO: readonly string[] = ['ver', 'agoranao', 'foto', 'fonte'];
/** Quantas contas de cada situação a consulta leva à IA. */
const POR_SITUACAO = 5;

/** "Não deu: …" — o que a pessoa lê depois do PIN quando nada foi feito. */
type NaoDeu = { feita: false; texto: string };
const nao = (texto: string): NaoDeu => ({ feita: false, texto });

interface Toque { acao: string; id: string; resto: string | null }
/** O comprovante guardado, com o endereço da foto (que só o PDF e a baixa usam). */
interface Comprovante extends ComprovanteGuardado { fotoRef: string | null }

const texto = (v: unknown): string => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();

/** O motivo que o serviço da tela deu (a recusa dele, 4xx); erro de verdade não vira frase. */
export function motivoDaTela(e: unknown): { frase: string; codigo: string | null; detalhes: any } | null {
  if (!(e instanceof HttpException) || e.getStatus() >= 500) return null;
  const r = e.getResponse() as any;
  const frase = typeof r === 'string' ? r : r?.message;
  return typeof frase === 'string' && frase ? { frase, codigo: r?.code ?? null, detalhes: r?.details ?? null } : null;
}

export const usuarioDaTela = (e: EscopoDoMister): AuthUser => ({ tenantId: e.tenantId, colaboradorId: e.colaboradorId, categoria: e.nivel, unidadeId: e.presa, nome: e.nome, permissoes: e.permissoes });
const pessoa = (e: EscopoDoMister): PessoaDoMister => ({ tenantId: e.tenantId, colaboradorId: e.colaboradorId, nivel: e.nivel, loja: e.presa, nome: e.nome, veValores: e.verValores });

@Injectable()
export class MisterContasService implements OnModuleInit, ContasDoMister {
  private readonly logger = new Logger('MisterContas');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly entrada: MisterEntradaService,
    private readonly documentos: MisterDocumentosService,
    private readonly numero: MisterNumeroService,
    private readonly midia: MidiaService,
    private readonly contas: ContasAPagarService,
    private readonly leitura: ContasLeituraService,
    private readonly peloMister: ContasPeloMisterService,
    private readonly pin: PinDasContasService,
    private readonly aviso: AvisoAoPresidenteService,
    private readonly deTodoMes: ContasDeTodoMesService,
    private readonly paraAvisar: ContasParaAvisarService,
  ) {}

  onModuleInit(): void {
    this.documentos.registrarContas(this);
    this.entrada.registrarBotao(PREFIXO_DAS_CONTAS, (botaoId, quem) => this.tocar(botaoId, quem));
    this.propostas.registrarContas((p) => this.executar(p));
    this.ferramentas.registrarContas({ atender: (nome, e, en) => this.atender(nome, e, en), resumo: (e, lojaId, busca) => this.resumo(e, lojaId, busca) });
  }

  // ── o que os documentos pedem ─────────────────────────────────────────────────────────

  async quemManda(p: { tenantId: string; colaboradorId: string }): Promise<PessoaDoMister | null> {
    const e = contasConferidasLigada() ? await this.ferramentas.escopoDaTela(p.tenantId, p.colaboradorId) : null;
    return e && podeNasContas(e) ? pessoa(e) : null;
  }

  /** Há botões nesta conversa? Pela conexão por QR Code, não: lá o "1" responde a outra pergunta. Na tela, sempre. */
  private async comBotoes(naTela = false): Promise<boolean> {
    return naTela || !(await this.numero.semJanela());
  }

  async responder(p: PessoaDoMister, r: RespostaDaCobranca, documentoId: string | null, naTela = false): Promise<Resposta> {
    const c = r.conta;
    if (!c || r.como === 'lancada' || r.como === 'respondido') return { texto: r.texto };
    const presidente = p.nivel !== 'gerente';
    const avisa = async (tipo: 'conta_segurada' | 'conta_aviso_de_corte', frase: string): Promise<string> =>
      !presidente && (await this.aviso.recebe(p.tenantId, c.lojaId, tipo)) ? `\n\n${frase}` : '';
    const outraFoto = presidente && r.dele && documentoId ? [{ id: `doc:outra:${documentoId}`, titulo: 'Mandar outra foto' }] : [];
    let depois = '';
    let botoes: { id: string; titulo: string }[] = [];
    switch (r.como) {
      case 'segurada':
        depois = await avisa('conta_segurada', T.avisoAoPresidente);
        botoes = !presidente
          ? [...(c.quemCobraId ? [BOTOES.oQueDizQuemCobra(c.quemCobraId)] : []), BOTOES.verAConta(c.id)]
          : [...(r.valorCentavos ? [BOTOES.liguei(c.id, c.versao, c.doFornecedor)] : []), BOTOES.naoEDele(c.id, c.versao, c.doFornecedor), BOTOES.verAConta(c.id)];
        break;
      case 'conferir':
        if (c.comCorte) depois = await avisa('conta_aviso_de_corte', T.avisoDoCorteAoPresidente);
        botoes = r.valorCentavos ? [BOTOES.lancar(c.id, c.versao), BOTOES.agoraNao(c.id), ...outraFoto] : [BOTOES.verAConta(c.id), ...outraFoto];
        break;
      default: {
        const aberta = c.base === 'aberta' || c.base === 'esperando';
        if (!c.comCorte || !aberta) return { texto: r.texto };
        depois = await avisa('conta_aviso_de_corte', T.avisoDoCorteAoPresidente);
        botoes = [...(presidente && c.base === 'aberta' ? [BOTOES.jaPaguei(c.id)] : []), BOTOES.verAConta(c.id)];
      }
    }
    const falta = r.como === 'conferir' && !r.valorCentavos;
    const comBotoes = `${falta ? r.texto : r.comBotoes}${depois}`;
    return (await this.comBotoes(naTela)) && comBotoes.length <= CABE_COM_BOTOES ? { texto: comBotoes, botoes } : { texto: `${r.texto}${depois}` };
  }

  async comprovante(p: PessoaDoMister, lido: ComprovanteLido, documentoId: string): Promise<Resposta> {
    if (p.nivel === 'gerente') return { texto: T.soOPresidenteDaBaixa };
    const { valorCentavos, data, recebedorNome, recebedorDocumento } = lido;
    const achadas = valorCentavos == null ? [] : await this.peloMister.peloPagamento(p, { valorCentavos, dia: data });
    return respostaDoComprovante(achadas, { id: documentoId, pix: lido.forma === 'pix', data, valorCentavos, recebedorNome, recebedorDocumento }, hojeISO(), await this.comBotoes());
  }

  // ── o toque num botão das contas ───────────────────────────────────────────────────────

  /** Devolve se achou de que o botão fala. A pessoa e a conta são conferidas de novo a cada toque. */
  async tocar(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const m = /^cta:([a-z]+):([0-9a-f-]{36})(?::(.+))?$/i.exec(String(botaoId));
    if (!m || !UUID.test(m[2])) return false;
    const toque: Toque = { acao: m[1], id: m[2].toLowerCase(), resto: m[3] ?? null };
    if (toque.acao === 'deixa') return this.dizer(quem.telefone, T.certo);
    if (!contasConferidasLigada()) return this.dizer(quem.telefone, T.desligada);
    const v = await this.deQuemE(toque, quem);
    if (!v) return false;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !podeNasContas(e)) return this.dizer(quem.telefone, T.semAcesso);
    if (!SEM_EFEITO.includes(toque.acao) && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return true;
    try {
      const r = await this.fazer(toque, { ...e, naTela: !quem.wamid }, quem.telefone);
      return r === false ? false : r === null ? true : this.dizer(quem.telefone, r);
    } catch (err: any) {
      const motivo = motivoDaTela(err);
      if (!motivo) this.logger.error(`o toque "${toque.acao}" falhou: ${semOsDados(err)}`, pilhaSemOsDados(err));
      return this.dizer(quem.telefone, !motivo ? T.falhou : motivo.codigo === 'CONTA_MUDOU' ? T.mudou : motivo.frase);
    }
  }

  private async dizer(telefone: string, r: Resposta | string): Promise<true> {
    try {
      await this.numero.enviar(telefone, typeof r === 'string' ? { texto: r } : r);
    } catch (e: any) {
      this.logger.warn(`a resposta de um botão das contas não saiu: ${e?.motivo ?? semOsDados(e)}`);
    }
    return true;
  }

  /** De qual empresa da pessoa é o que o botão aponta. */
  private async deQuemE({ acao, id }: Toque, quem: QuemTocou): Promise<QuemTocou['vinculos'][number] | null> {
    if (!quem.vinculos.length) return null;
    const delas = sql`${listaPg(quem.vinculos.map((v) => v.tenantId))}::uuid[]`;
    const consulta = ['foto', 'debito', 'naovem'].includes(acao)
      ? sql`select tenant_id::text as t from conta_todo_mes where id = ${id}::uuid and tenant_id = any(${delas})`
      : acao === 'avisaforn'
        ? sql`select tenant_id::text as t from fornecedor where id = ${id}::uuid and tenant_id = any(${delas})`
        : acao === 'fonte'
          ? sql`select tenant_id::text as t from quem_cobra where id = ${id}::uuid and (tenant_id is null or tenant_id = any(${delas}))`
          : sql`
              select tenant_id::text as t from conta_pagar where id = ${id}::uuid and tenant_id = any(${delas})
              union all select tenant_id::text from titulo_financeiro where id = ${id}::uuid and tenant_id = any(${delas}) limit 1`;
    const [achada] = linhas(await this.db.execute(consulta));
    // A linha da DMS em "Quem cobra de verdade" é de todas as empresas: vale a primeira da pessoa.
    return achada ? (quem.vinculos.find((v) => !achada.t || v.tenantId === achada.t) ?? null) : null;
  }

  /** O que cada botão faz. `null` = a resposta já saiu (o link do PIN, o PDF); `false` = botão que ninguém conhece. */
  private async fazer({ acao, id, resto }: Toque, e: EscopoDoMister, telefone: string): Promise<Resposta | string | null | false> {
    const user = usuarioDaTela(e);
    const p = pessoa(e);
    switch (acao) {
      case 'foto': return T.mandeAFoto;
      case 'debito': return this.noDebito(e, id, resto);
      case 'naovem':
        await this.deTodoMes.naoVemMais(user, e.presa, id);
        this.paraAvisar.esquecer(e.tenantId);
        return T.naoVemMais;
      case 'avisaforn': return (await this.aviso.doFornecedor(user, id)).frase;
      case 'fonte': return this.fonte(e, id);
    }
    const c = await contaDaPessoa(this.db, user, e.presa, id);
    switch (acao) {
      case 'ver':
        return { texto: `A conta de ${c.quem} está em Financeiro › Contas a pagar.`, link: { titulo: 'Abrir a conta', url: `${enderecoDoApp()}/financeiro?conta=${c.id}` } };
      case 'agoranao': return c.base === 'conferir' ? T.agoraNao : T.mudou;
      case 'avisa': return (await this.aviso.daConta(user, c)).frase;
      case 'lancar': {
        exigirAcao(c, user, 'lancar');
        exigirVersao(c, resto ?? '');
        exigirValor(c);
        const resumo = resumoDeLancar(c, { centavos: e.verValores ? c.valorCentavos : null, categoria: c.categoria, foraDoCadastro: c.porque === 'fornecedor_novo' });
        return this.pedirOPin(e, telefone, c, PROCEDIMENTO_DE_LANCAR, resumo, c.valorCentavos, { categoria: c.categoria });
      }
      case 'liguei': {
        exigirAcao(c, user, 'liberar');
        exigirVersao(c, resto ?? '');
        exigirValor(c);
        const motivo = MOTIVO_DE_LIBERAR[c.fornecedorId ? 'fornecedor' : 'orgao'];
        return this.pedirOPin(e, telefone, c, PROCEDIMENTO_DE_LIBERAR, resumoDeLiberar(c, { centavos: c.valorCentavos, motivos: suspeitasNaTela(c.motivos), motivo }), c.valorCentavos, { motivo });
      }
      case 'naoedele':
        await this.contas.descartar(user, e.presa, c.id, { versao: resto ?? '', motivo: 'golpe' });
        return T.naoEDele;
      case 'pago': return e.nivel === 'presidente' ? this.jaPaguei(p, c) : T.soOPresidenteDaBaixa;
      case 'despago': return e.nivel === 'presidente' ? this.peloMister.desfazerJaPaguei(p, c.id) : T.soOPresidenteDaBaixa;
      case 'baixa': return this.pedirABaixa(e, telefone, c, resto);
      case 'extrato':
        await this.contas.baixaPeloExtrato(user, e.presa, c.id, { versao: c.versao, linhaId: resto ?? '' });
        return T.baixaPeloExtrato;
      case 'naoeste': return this.naoEEste(e, c, resto);
      case 'provas': return this.provas(e, telefone, c.id, resto);
      case 'pedi': return this.pediADevolucao(e, c.id, resto);
      case 'voltou': return this.oBancoRespondeu(e, c, true);
      case 'naovoltou': return this.oBancoRespondeu(e, c, false);
      default: return false;
    }
  }

  private async jaPaguei(p: PessoaDoMister, c: ContaAgora): Promise<Resposta | string> {
    const r = await this.peloMister.jaPaguei(p, c.id);
    if (!r.esperando) return r.texto;
    return { texto: `${r.texto.split('\n\n')[0]}\n\n${ESPERANDO_COM_BOTOES}`, botoes: [BOTOES.baixaComPin(c.id), BOTOES.desfazerJaPaguei(c.id)] };
  }

  /** A conta de todo mês que está em débito automático: não se pergunta mais por ela neste mês. */
  private async noDebito(e: EscopoDoMister, todoMesId: string, esperada: string | null): Promise<string> {
    if (!ehDia(esperada)) return T.perguntaEncerrada;
    const marcadas = linhas(
      await this.db.execute(sql`
        update mister_aviso a set dados = coalesce(a.dados, '{}'::jsonb) || '{"respondida": "debito"}'::jsonb
         where a.tenant_id = ${e.tenantId}::uuid and a.tipo = 'conta_nao_chegou' and a.chave = ${chaveDaEsperada({ id: todoMesId, esperada })}
           and exists (select 1 from conta_todo_mes m where m.id = ${todoMesId}::uuid and m.tenant_id = a.tenant_id and (${e.presa}::uuid is null or m.unidade_id = ${e.presa}::uuid))
        returning a.id`),
    );
    if (!marcadas.length) return T.perguntaEncerrada;
    this.paraAvisar.esquecer(e.tenantId);
    return T.debito;
  }

  /** "Ver o que ele diz": como quem cobra trabalha, com a fonte. */
  private async fonte(e: EscopoDoMister, id: string): Promise<Resposta | string> {
    const [q] = linhas(
      await this.db.execute(sql`
        select nome, tenant_id is null as "daDms", como_cobra as "comoCobra", canal, banco, nunca, fontes from quem_cobra
         where id = ${id}::uuid and (tenant_id is null or tenant_id = ${e.tenantId}::uuid)`),
    );
    if (!q) return T.sumiu;
    const comoCobra = q.daDms ? texto(q.comoCobra) : comoEleCobra(q as Parameters<typeof comoEleCobra>[0]);
    const fonte = Array.isArray(q.fontes) ? q.fontes.find((f: any) => typeof f?.url === 'string' && /^https:\/\//.test(f.url)) : null;
    const dito = `${q.nome}: ${comoCobra}`;
    return fonte ? { texto: `${dito}\n\nDe onde vem: ${texto(fonte.texto)}.`, link: { titulo: 'Abrir a página', url: fonte.url } } : dito;
  }

  /** O pagamento do extrato que não é o desta conta: a procura não o oferece de novo. */
  private async naoEEste(e: EscopoDoMister, c: ContaAgora, linhaId: string | null): Promise<Resposta | string> {
    exigirPresidente(usuarioDaTela(e));
    const [linha] = UUID.test(linhaId ?? '')
      ? linhas(await this.db.execute(sql`select to_char(data, 'YYYY-MM-DD') as dia from banco_lancamento where id = ${linhaId}::uuid and tenant_id = ${e.tenantId}::uuid`))
      : [];
    if (!linha) return T.mudou;
    if (c.base !== 'aberta' && c.base !== 'esperando') return T.mudou;
    await this.peloMister.anotarNaConta(pessoa(e), c.id, 'nao_e_este', { linhaId, dia: linha.dia });
    return { texto: T.naoEEste, botoes: [BOTOES.baixaComPin(c.id)] };
  }

  // ── o que pede o PIN de aprovação ─────────────────────────────────────────────────────

  private async temPin(e: { tenantId: string; colaboradorId: string }): Promise<boolean> {
    return (await this.pin.pagina(e)).tipo !== 'criar';
  }

  /**
   * A proposta de quem pediu, com o link da página do PIN: uma por conta e por o que fazer. Pedir de novo com a conta mudada troca a que
   * esperava, e o link dela deixa de valer (V125). Quem ainda não criou o PIN de aprovação não recebe link: o do dia a dia não vale aqui.
   */
  private async pedirOPin(
    e: EscopoDoMister, telefone: string, c: ContaAgora, procedimento: string, resumo: string, valorCentavos: number | null, mais: Record<string, unknown>,
  ): Promise<string | null> {
    if (!(await this.temPin(e))) return T.semPin;
    const parametros = {
      colaboradorId: e.colaboradorId, nivel: e.nivel, loja: c.lojaId,
      resumo, contaId: c.id, tituloId: c.tituloId, versao: c.versao, valorCentavos: e.verValores ? valorCentavos : null, ...mais,
    };
    const avisoId = uuidDeChave('mister:contas:', e.tenantId, ':', e.colaboradorId, ':', procedimento, ':', c.tituloId ?? c.id);
    const prop = await this.propostas.gravarDaConversa(e.tenantId, c.lojaId, avisoId, procedimento, 'pin', parametros, PRAZO_DO_PIN_MIN);
    if (!prop) return T.emAndamento;
    if (procedimento === PROCEDIMENTO_DA_BAIXA) await this.umaBaixaSo(e, c.tituloId, prop.id);
    await this.propostas.enviarLink(prop.id, e.colaboradorId, telefone, textoDoLinkDasContas(resumo, horaNoFuso(new Date(prop.venceEm))));
    return null;
  }

  /** Uma baixa à espera por conta: a que a pessoa acabou de pedir, pelo botão ou por escrito, toma o lugar da outra (ERR-1952). */
  async umaBaixaSo(e: Pick<EscopoDoMister, 'tenantId' | 'colaboradorId'>, tituloId: string | null, esta: string): Promise<void> {
    if (!tituloId) return;
    await this.db.execute(sql`
      update mister_proposta set situacao = 'vencida', concluida_em = clock_timestamp(), resultado = 'substituída por um pedido novo'
       where tenant_id = ${e.tenantId}::uuid and situacao = 'proposta' and procedimento in ('pagar_conta', ${PROCEDIMENTO_DA_BAIXA}) and id <> ${esta}::uuid
         and parametros ->> 'tituloId' = ${tituloId} and parametros ->> 'colaboradorId' = ${e.colaboradorId} and parametros ->> 'planoId' is null`);
  }

  private async pedirABaixa(e: EscopoDoMister, telefone: string, c: ContaAgora, comprovanteId: string | null): Promise<string | null> {
    exigirAcao(c, usuarioDaTela(e), 'baixa_com_pin');
    const k = comprovanteId ? await this.comprovanteDe(e.tenantId, comprovanteId) : null;
    const hoje = await hojeNaLoja(this.db, e.tenantId, c.lojaId);
    const pagoEm = k?.data && k.data <= hoje ? k.data : hoje;
    const centavos = c.saldoCentavos ?? c.valorCentavos;
    const resumo = resumoDaBaixa(c, { centavos: e.verValores ? centavos : null, pagoEm, comComprovante: !!k?.fotoRef });
    return this.pedirOPin(e, telefone, c, PROCEDIMENTO_DA_BAIXA, resumo, centavos, { pagoEm, ...(k?.fotoRef ? { comprovanteRef: k.fotoRef } : {}) });
  }

  /**
   * Depois do PIN certo: só quem pediu, com o acesso de AGORA. A recusa da tela (a conta que mudou, a que deixou de conferir) vira "não
   * deu", com o motivo, e nada fica pela metade.
   */
  async executar(p: { id: string; tenantId: string; procedimento: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }): Promise<{ feita: boolean; texto: string }> {
    const par = (p.parametros ?? {}) as Record<string, any>;
    if (!p.autorizadaPor || p.autorizadaPor !== String(par.colaboradorId ?? '')) return nao(T.soDeQuemPediu);
    if (!contasConferidasLigada()) return nao(T.foiDesligada);
    if (p.nivel !== 'pin') return nao(T.pedeOPin);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    if (!e) return nao(T.acessoMudou);
    const contaId = String(par.contaId ?? '');
    const versao = String(par.versao ?? '');
    return this.depoisDoPin(e, async (user) => {
      if (p.procedimento === PROCEDIMENTO_DE_LANCAR) {
        const r = await this.contas.lancarComOPinConferido(user, e.presa, contaId, { versao, categoria: par.categoria });
        const c = await lerConta(this.db, p.tenantId, contaId);
        return { feita: true, texto: FEITO_NAS_CONTAS.lancou(c?.quem ?? 'quem recebe', !!r.juntou, await this.oQueLembrar(c)) };
      }
      if (p.procedimento === PROCEDIMENTO_DE_LIBERAR) {
        await this.contas.liberarComOPinConferido(user, e.presa, contaId, { versao, liguei: true, motivo: String(par.motivo ?? '') });
        const c = await lerConta(this.db, p.tenantId, contaId);
        return { feita: true, texto: FEITO_NAS_CONTAS.liberou(c?.quem ?? 'quem recebe', !!c?.fornecedorId) };
      }
      const pagoEm = String(par.pagoEm ?? '');
      await this.contas.baixaComOPinConferido(user, e.presa, contaId, { versao, chave: `mister-${p.id}`, pagoEm, ...(par.comprovanteRef ? { comprovanteRef: String(par.comprovanteRef) } : {}) });
      const c = await lerConta(this.db, p.tenantId, contaId);
      return { feita: true, texto: FEITO_NAS_CONTAS.deuBaixa(c?.quem ?? 'quem recebe', pagoEm) };
    });
  }

  /** O que pede o PIN, com o acesso de agora. A recusa da tela é dita como ela é; um erro de verdade não afirma o que ficou. */
  private async depoisDoPin<R>(e: EscopoDoMister, fazer: (user: AuthUser) => Promise<R>): Promise<R | NaoDeu> {
    try {
      if (!contasConferidasLigada()) return nao(T.foiDesligada);
      if (!podeNasContas(e)) return nao(T.acessoMudou);
      if (!(await this.temPin(e))) return nao(T.semPinAgora);
      return await fazer(usuarioDaTela(e));
    } catch (err) {
      const motivo = motivoDaTela(err);
      if (!motivo) {
        this.logger.error(`o que pedia o PIN falhou: ${semOsDados(err)}`, pilhaSemOsDados(err));
        return nao(T.naoConfirmado);
      }
      if (motivo.codigo === 'CONTA_SEGURADA') return nao(FEITO_NAS_CONTAS.continuaSegurada(Array.isArray(motivo.detalhes?.motivos) ? motivo.detalhes.motivos.map(String) : []));
      const frase = motivo.codigo === 'CONTA_MUDOU' ? T.mudou : motivo.frase;
      return nao(`${frase.charAt(0).toLowerCase()}${frase.slice(1)}`);
    }
  }

  // ── `propor_acao`: lançar uma conta ditada e dar baixa, pela porta da tela ──────────────────────

  /** A recusa da tela antes da pergunta vira a frase que volta à IA. */
  private async antesDoPin<R>(e: EscopoDoMister, ver: (user: AuthUser) => Promise<R | { erro: string }>): Promise<R | { erro: string }> {
    try {
      if (!podeNasContas(e)) return { erro: T.semAcesso };
      return (await this.temPin(e)) ? await ver(usuarioDaTela(e)) : { erro: T.semPinNaConversa };
    } catch (err) {
      const motivo = motivoDaTela(err);
      if (!motivo) this.logger.error(`a conferência antes do PIN falhou: ${semOsDados(err)}`, pilhaSemOsDados(err));
      return { erro: !motivo ? T.falhou : motivo.codigo === 'CONTA_MUDOU' ? T.mudou : motivo.frase };
    }
  }

  /** `lancar_conta`: a loja e a categoria com que a conta entra, para o "Vou fazer" mostrar o que vai ser gravado. */
  antesDeLancar(
    e: EscopoDoMister, loja: string | null, x: { descricao: string; categoria: string | null; fornecedorId: string | null },
  ): Promise<{ lojaId: string; loja: string | null; categoria: Categoria } | { erro: string }> {
    return this.antesDoPin(e, async (user) => {
      const escolhida = e.presa ?? loja;
      if (!escolhida && e.lojas.length > 1) return { erro: T.qualLoja(e.lojas.map((l) => l.nome)) };
      const daConta = await lojaDaEscrita(this.db, user, escolhida, null);
      // "Imposto da empresa" é a categoria que só a guia da agenda grava: ditada com esse nome, a conta entra como taxa.
      const [dita, daDescricao] = [x.categoria, x.descricao].map((t) => categoriaDe(t)).map((c) => (c === 'imposto' ? 'taxa' : c));
      // O papel de aluguel ou de seguro é do presidente, qualquer que seja a categoria que a pessoa disse.
      if (e.nivel !== 'presidente' && (soDoPresidente(dita) || soDoPresidente(daDescricao))) return { erro: T.soOPresidenteLanca };
      const categoria = dita !== 'outra' ? dita : daDescricao !== 'outra' ? daDescricao : x.fornecedorId ? 'fornecedor' : 'outra';
      return { lojaId: daConta.id, loja: e.lojas.length > 1 ? daConta.nome : null, categoria };
    });
  }

  /** Depois do PIN certo: a mesma porta de "Lançar à mão". */
  async lancarDitada(
    e: EscopoDoMister, p: { id: string; unidadeId: string | null }, x: { descricao: string; valor: number; vencimento: string; fornecedorId?: string | null; categoriaDaConta?: unknown },
  ): Promise<{ feita: true; juntou: boolean } | NaoDeu> {
    if (!p.unidadeId || !ehCategoria(x.categoriaDaConta)) return nao(T.foiLigada);
    const conta = {
      chave: `mister-${p.id}`, descricao: x.descricao, valor: x.valor, vencimento: x.vencimento, categoria: x.categoriaDaConta, lojaId: p.unidadeId,
      ...(x.fornecedorId ? { fornecedorId: x.fornecedorId } : {}),
    };
    return this.depoisDoPin(e, async (user) => {
      const r = await this.contas.lancarAMaoComOPinConferido(user, e.presa, conta);
      return r.situacao === 'segurada' ? nao(FEITO_NAS_CONTAS.ficouSegurada(r.motivos ?? [])) : { feita: true, juntou: !!r.juntou };
    });
  }

  /** `pagar_conta`: a conta como a tela a mostra agora, com o que falta pagar. */
  antesDaBaixa(e: EscopoDoMister, loja: string | null, tituloId: string): Promise<{ versao: string; saldo: number; hoje: string } | { erro: string }> {
    return this.antesDoPin(e, async (user) => {
      const c = await contaDaPessoa(this.db, user, e.presa ?? loja, tituloId);
      exigirAcao(c, user, 'baixa_com_pin');
      return { versao: c.versao, saldo: (c.saldoCentavos ?? c.valorCentavos ?? 0) / 100, hoje: await hojeNaLoja(this.db, e.tenantId, c.lojaId) };
    });
  }

  /** Depois do PIN certo: a baixa da tela, com a forma que a pessoa disse. Se a conta mudou, nada é gravado. */
  async baixaDitada(
    e: EscopoDoMister, p: { id: string }, b: { tituloId: string; versao?: string; pagoEm: string; forma: 'dinheiro' | 'pix' | 'cartao' | 'transferencia' },
  ): Promise<{ feita: true } | NaoDeu> {
    const { tituloId, versao, pagoEm, forma } = b;
    if (!versao) return nao(T.foiLigada);
    return this.depoisDoPin(e, async (user) => {
      await this.contas.baixaComOPinConferido(user, e.presa, tituloId, { versao, chave: `mister-${p.id}`, pagoEm }, forma);
      return { feita: true };
    });
  }

  /** O que a tabela da DMS diz que quem cobra nunca faz ("Nunca recebe em dinheiro."). */
  private async oQueLembrar(c: ContaAgora | null): Promise<string | null> {
    if (!c?.quemCobraId) return null;
    const [q] = linhas(await this.db.execute(sql`select nunca from quem_cobra where id = ${c.quemCobraId}::uuid and tenant_id is null and acabou_em is null`));
    return q?.nunca ? texto(q.nunca) : null;
  }

  // ── o golpe do Pix ───────────────────────────────────────────────────────────────────

  private paraComprovante(l: any): Comprovante {
    const k = l.lido ?? {};
    const valor = Number(k.valorCentavos);
    return {
      id: String(l.id), pix: k.forma === 'pix', data: ehDia(k.data) ? k.data : null, valorCentavos: Number.isFinite(valor) && valor > 0 ? valor : null,
      recebedorNome: k.recebedorNome ? String(k.recebedorNome) : null, recebedorDocumento: k.recebedorDocumento ? String(k.recebedorDocumento) : null, fotoRef: l.fotoRef ? String(l.fotoRef) : null,
    };
  }
  private async comprovanteDe(tenantId: string, id: string): Promise<Comprovante | null> {
    if (!UUID.test(id)) return null;
    const [l] = linhas(
      await this.db.execute(sql`
        select id::text as id, dados -> 'comprovante' as lido, dados ->> 'fotoRef' as "fotoRef" from mister_documento
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and motivo = 'comprovante'`),
    );
    return l ? this.paraComprovante(l) : null;
  }
  private async comprovantesGuardados(tenantId: string): Promise<Comprovante[]> {
    return linhas(
      await this.db.execute(sql`
        select id::text as id, dados -> 'comprovante' as lido, dados ->> 'fotoRef' as "fotoRef" from mister_documento
         where tenant_id = ${tenantId}::uuid and motivo = 'comprovante' and criado_em >= now() - make_interval(days => ${DIAS_DO_COMPROVANTE}::int)
         order by criado_em desc, id limit 50`),
    ).map((l) => this.paraComprovante(l));
  }

  private async golpeAberto(c: ContaAgora, tenantId: string): Promise<{ passo: PassoDoGolpe; pixEm: string; comprovanteId: string | null } | null> {
    if (!c.contaId) return null; // o acompanhamento nasce com a linha da conferência
    const [a] = linhas(
      await this.db.execute(sql`
        select dados from mister_aviso where tenant_id = ${tenantId}::uuid and tipo = 'conta_golpe_do_pix' and chave = ${`golpe:${c.contaId}`} and situacao = 'aberto'`),
    );
    return a?.dados ? { passo: a.dados.passo, pixEm: String(a.dados.pixEm ?? ''), comprovanteId: a.dados.comprovanteId ?? null } : null;
  }

  /**
   * O acompanhamento, com a data do Pix: a volta dos avisos pergunta de cinco em cinco dias. Nasce de um toque ou de a pessoa contar que o
   * fornecedor não recebeu; a foto do comprovante sozinha não o abre (o valor igual pode ser coincidência).
   */
  private async acompanhar(p: PessoaDoMister, conta: ContaAgora, quem: string, k: Comprovante | null, passo: PassoDoGolpe): Promise<'anotado' | 'sem_data' | 'prazo_acabou'> {
    const aberto = await this.golpeAberto(conta, p.tenantId);
    const pixEm = (k?.pix ? k.data : null) ?? aberto?.pixEm ?? null;
    if (!ehDia(pixEm)) return 'sem_data';
    // O que já foi pedido ao banco não volta a "junte as provas".
    if (aberto?.passo === 'pediu' && passo !== 'pediu') return 'anotado';
    const agora = new Date();
    const golpe = { tenantId: p.tenantId, unidadeId: conta.lojaId, quem, pixEm, passo, passoEm: diaDoAvisoDaLoja(agora, null), comprovanteId: k?.id ?? aberto?.comprovanteId ?? null };
    if (!situacaoDoGolpe({ ...golpe, contaId: conta.id }, agora)) return 'prazo_acabou';
    const contaId = (aberto ? conta : await this.peloMister.anotarNaConta(p, conta.id, 'golpe_do_pix', { dia: prazoDoGolpe(pixEm) }))?.contaId ?? conta.id;
    const s = situacaoDoGolpe({ ...golpe, contaId }, agora)!;
    await this.db.execute(sql`
      insert into mister_aviso as a (tenant_id, unidade_id, tipo, chave, titulo, detalhe, dados)
      values (${p.tenantId}::uuid, ${conta.lojaId}::uuid, ${s.tipo}, ${s.chave}, ${s.titulo}, ${s.detalhe ?? null}, ${JSON.stringify(s.dados)}::jsonb)
      on conflict (tenant_id, tipo, chave) where situacao = 'aberto'
      do update set titulo = excluded.titulo, detalhe = excluded.detalhe, dados = coalesce(a.dados, '{}'::jsonb) || excluded.dados`);
    return 'anotado';
  }

  /** A conta do golpe, com quem devia receber e o comprovante: o do botão, ou o que o acompanhamento guardou. */
  private async doGolpe(e: EscopoDoMister, contaId: string, comprovanteId: string | null) {
    exigirPresidente(usuarioDaTela(e));
    const p = pessoa(e);
    const achada = await this.peloMister.comQuemRecebe(p, contaId);
    if (!achada) return null;
    const id = comprovanteId ?? (await this.golpeAberto(achada.conta, e.tenantId))?.comprovanteId ?? null;
    return { p, ...achada, quem: achada.devia.nome ?? achada.conta.quem, k: id ? await this.comprovanteDe(e.tenantId, id) : null };
  }

  /** "Juntar as provas": o PDF sai primeiro; só depois se anota. */
  private async provas(e: EscopoDoMister, telefone: string, contaId: string, comprovanteId: string | null): Promise<Resposta | string> {
    const g = await this.doGolpe(e, contaId, comprovanteId);
    if (!g) return T.sumiu;
    const v = await this.leitura.ver(usuarioDaTela(e), e.presa, g.conta.id);
    const fotos: { titulo: string; imagem: Buffer }[] = [];
    for (const [titulo, ref] of [['A cobrança', g.conta.fotoRef], ['O comprovante', g.k?.fotoRef ?? null]] as const) {
      const foto = ref ? await this.midia.lerDaEmpresa(e.tenantId, ref, MAIOR_FOTO).catch(() => null) : null;
      // O PDF só desenha JPEG e PNG.
      if (foto && ['image/jpeg', 'image/png'].includes(foto.mime)) fotos.push({ titulo, imagem: foto.buffer });
    }
    const pdf = await gerarProvasDoPix({
      empresa: e.empresa,
      em: new Date().toISOString(),
      conta: { quem: g.conta.quem, valorCentavos: g.conta.valorCentavos, vencimento: g.conta.vencimento, situacao: v.rotulo, deOndeVeio: v.deOndeVeio.texto },
      devia: g.devia,
      cobranca: (v.quemRecebe?.linhas ?? []).map((l) => ({ oQue: l.oQue, chegou: l.naCobranca ?? '—', noRegem: l.comoDeveSer ?? '—', resultado: l.rotulo })),
      comprovante: g.k,
      oQueAconteceu: v.oQueAconteceu.map(({ quando, texto: t, quem }) => ({ quando, texto: t, quem })),
      fotos,
    });
    await this.numero.enviarDocumento(telefone, pdf, nomeDasProvas({ quem: g.quem, pixEm: g.k?.data ?? null }), G.juntei(fotos.length > 0));
    await this.peloMister.anotarNaConta(g.p, g.conta.id, 'provas_do_pix');
    const agora = (await this.peloMister.comQuemRecebe(g.p, g.conta.id))?.conta ?? g.conta;
    const como = await this.acompanhar(g.p, agora, g.quem, g.k, 'provas');
    if (como === 'prazo_acabou') return G.prazoAcabou;
    return { texto: como === 'anotado' ? G.depoisDasProvas : G.depoisDasProvasSemData, botoes: [BOTOES.jaPediADevolucao(agora.id, g.k?.id)] };
  }

  private async pediADevolucao(e: EscopoDoMister, contaId: string, comprovanteId: string | null): Promise<string> {
    const g = await this.doGolpe(e, contaId, comprovanteId);
    if (!g) return T.sumiu;
    const anotada = await this.peloMister.anotarNaConta(g.p, g.conta.id, 'pediu_devolucao');
    const como = await this.acompanhar(g.p, { ...g.conta, contaId: anotada?.contaId ?? g.conta.contaId }, g.quem, g.k, 'pediu');
    return como === 'anotado' ? G.pediu : como === 'sem_data' ? G.pediuSemData : G.prazoAcabou;
  }

  private async oBancoRespondeu(e: EscopoDoMister, c: ContaAgora, voltou: boolean): Promise<string> {
    exigirPresidente(usuarioDaTela(e));
    const fechados = c.contaId
      ? linhas(
          await this.db.execute(sql`
            update mister_aviso set situacao = 'resolvido', resolvido_em = clock_timestamp()
             where tenant_id = ${e.tenantId}::uuid and tipo = 'conta_golpe_do_pix' and chave = ${`golpe:${c.contaId}`} and situacao = 'aberto' returning id`),
        )
      : [];
    if (!fechados.length) return G.encerrado;
    await this.peloMister.anotarNaConta(pessoa(e), c.id, 'golpe_encerrado', { voltou });
    return voltou ? G.devolveram(c.base, c.quem) : G.naoDevolveram;
  }

  // ── as ferramentas da IA ─────────────────────────────────────────────────────────────

  /** As três ferramentas. Nunca lança: a recusa vira a frase que volta à IA. */
  async atender(nome: FerramentaDasContas, e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    if (!contasConferidasLigada()) return recusa(T.desligada);
    if (!podeNasContas(e)) return comMotivo(T.semPerfil, motivoDoPerfil(QUEM_MEXE_NAS_CONTAS));
    // A sessão com PIN pendente segura a cobrança, como segura a foto. "A nossa conta mudou" não mostra nem muda nada: responde sempre.
    if (e.pinPendente && nome !== FERRAMENTA_DA_MUDANCA) return recusa(DOCUMENTO_PEDE_PIN);
    try {
      if (nome === FERRAMENTA_DE_CONFERIR) return await this.conferirCobranca(e, en);
      if (nome === FERRAMENTA_DA_MUDANCA) return await this.mudouAConta(e, texto(en.fornecedor));
      return await this.golpe(e, texto(en.de_quem));
    } catch (err: any) {
      const motivo = motivoDaTela(err);
      if (motivo) return recusa(motivo.frase);
      this.logger.error(`${nome} falhou: ${semOsDados(err)}`, pilhaSemOsDados(err));
      return recusa(T.falhou);
    }
  }

  /** A cobrança que chegou escrita: os códigos saem do texto como ele veio, e ela entra pelo mesmo caminho da foto. */
  private async conferirCobranca(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    const escrito = textoDaCobranca(textosDaOrigem(en.__origem), en.valor, temEncaminhada);
    const codigos = codigosDoTexto(escrito);
    const r = await this.documentos.cobrancaPorMensagem(pessoa(e), {
      lojaId: e.presa ?? (e.lojaUnica ? (e.lojas[0]?.id ?? null) : null),
      escrito,
      codigos,
      beneficiario: texto(en.quem_cobra).slice(0, 120) || null,
      valorCentavos: codigos.boleto?.valorCentavos ?? codigos.pix?.valorCentavos ?? valorNoTexto(en.valor, escrito),
      vencimento: codigos.boleto?.vencimento ?? diaNoTexto(en.vencimento, escrito),
      naTela: e.naTela === true,
    });
    return { ok: true, dados: { resultado: r.como, siga: SIGA_NAS_CONTAS.conferi }, mensagens: [{ ...r.resposta, chave: `documento:${r.documentoId}` }] };
  }

  private async golpe(e: EscopoDoMister, dito: string): Promise<ResultadoDaFerramenta> {
    const pronta = (r: Resposta, resultado: string): ResultadoDaFerramenta => ({ ok: true, dados: { resultado, siga: SIGA_NAS_CONTAS.golpe }, mensagens: [{ ...r, chave: 'golpe' }] });
    if (e.nivel !== 'presidente') return pronta({ texto: G.gerente }, 'fale_com_o_presidente');
    const p = pessoa(e);
    const contas = dito ? await this.peloMister.peloNome(p, dito) : [];
    const guardados = contas.length ? await this.comprovantesGuardados(e.tenantId) : [];
    const pares = contas.flatMap((a) => guardados.filter((k) => k.valorCentavos != null && k.valorCentavos === a.conta.valorCentavos).map((k) => ({ ...a, k, foi: paraQuemFoi(k.recebedorDocumento, a.devia) })));
    const quemDevia = (a: ContaDoPagamento) => a.devia.nome ?? a.conta.quem;
    const outro = pares.find((x) => x.foi === 'outro');
    if (outro) {
      if (outro.k.pix) await this.acompanhar(p, outro.conta, quemDevia(outro), outro.k, 'contou');
      const conta = (await this.peloMister.comQuemRecebe(p, outro.conta.id))?.conta ?? outro.conta;
      const comBotoes = await this.comBotoes(e.naTela);
      return pronta(respostaDoGolpe({ conta, devia: outro.devia, comprovante: outro.k, hoje: hojeISO(), disseQueNaoRecebeu: true, comBotoes }), 'foi_para_outro');
    }
    const certo = pares.find((x) => x.foi === 'certo');
    if (certo) return pronta({ texto: G.recebeuCerto(quemDevia(certo)) }, 'foi_para_o_certo');
    return pares.length ? pronta({ texto: G.naoDaParaVer(quemDevia(pares[0])) }, 'nao_da_para_ver') : pronta({ texto: G.semComprovante }, 'falta_o_comprovante');
  }

  /** "A nossa conta mudou": nada muda pela conversa, e o número que veio não é guardado. */
  private async mudouAConta(e: EscopoDoMister, dito: string): Promise<ResultadoDaFerramenta> {
    const presidente = e.nivel === 'presidente';
    const achados = !presidente && dito
      ? linhas(await this.db.execute(sql`select id::text as id, nome from fornecedor where tenant_id = ${e.tenantId}::uuid and deleted_at is null`)).filter((f) => ehDeQuemFalou(dito, [f.nome]))
      : [];
    const oferece = achados.length === 1 && (await this.comBotoes(e.naTela)) && (await this.aviso.recebe(e.tenantId, null, 'conta_fornecedor_pediu'));
    const id = oferece ? String(achados[0].id) : null;
    const mensagem = { texto: textoDaMudanca(presidente, !!id), ...(id ? { botoes: [BOTOES.podeAvisarDoFornecedor(id), BOTOES.deixa(id)] } : {}), chave: 'mudou-a-conta' };
    return { ok: true, dados: { resultado: 'nada_mudou', siga: SIGA_NAS_CONTAS.mudanca }, mensagens: [mensagem] };
  }

  /** O que a consulta das contas a pagar ganha com a conferência ligada. `null` = desligada: a consulta é a de sempre. */
  async resumo(e: EscopoDoMister, lojaId: string | null, busca: string): Promise<Record<string, unknown> | null> {
    if (!contasConferidasLigada() || !podeNasContas(e)) return null;
    const user = usuarioDaTela(e);
    const unidade = e.presa ?? lojaId;
    const [lista, primeiro, faltam] = await Promise.all([
      this.leitura.listar(user, unidade, busca ? { busca } : {}),
      busca ? null : this.leitura.primeiro(user, unidade),
      busca ? null : this.leitura.naoChegaram(user, unidade),
    ]);
    if (!lista.ligada) return null;
    const valor = (centavos: number | null) => (centavos == null ? null : centavos / 100);
    const vence = (dia: string | null) => (dia ? diaMes(dia) : null);
    const da = (situacao: Situacao) => ({
      quantas: lista.filtros.find((f) => f.situacao === situacao)?.n ?? 0,
      contas: lista.itens.filter((i) => i.situacao === situacao).slice(0, POR_SITUACAO)
        .map((i) => ({ quem: i.quem, loja: i.loja, valor: valor(i.valorCentavos), vencimento: vence(i.vencimento), ...(i.suspeitas.length ? { motivo: i.suspeitas.join('; ') } : {}) })),
    });
    return {
      seguradasPorSuspeita: da('segurada'),
      aConferir: da('conferir'),
      esperandoOComprovante: da('comprovante'),
      ...(faltam ? { deTodoMesQueNaoChegaram: faltam.contas.slice(0, POR_SITUACAO).map((c) => `${c.titulo}: ${c.texto}`) } : {}),
      ...(primeiro
        ? { oQuePagaPrimeiro: primeiro.contas.slice(0, POR_SITUACAO).map((c) => ({ quem: c.nome, loja: c.loja, valor: valor(c.valorCentavos), vencimento: vence(c.vencimento), porque: c.porque })) }
        : {}),
      comoSeResolve: COMO_SE_RESOLVE_A_CONTA,
    };
  }
}
