import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { lerPixCopiaECola } from '../../common/boleto';
import { chaveSegredosDisponivel, cifrar } from '../../common/cifra-segredo';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { exigirAcao, lerConta, lojaOuUnica, type ContaAgora } from './conta-agora';
import { conflito, linhas, telefoneDoCadastro, TEXTOS_DAS_CONTAS, UUID, type AcaoDaConta, type Executor, type QuemFaz } from './contas.comum';
import { categoriaDe } from './contas.regras';
import { dizAConferir, dizJaNasContas, dizLancada, dizSegurada, FRASES_DO_JA_PAGUEI, type Papel } from './contas-na-conversa';
import { GravacaoDasContas, type Depois, type Lancada } from './gravacao-das-contas.service';
import { abrir, QuemRecebeService, type Cobranca, type Conferida, type Lugar } from './quem-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS A PAGAR PELO MISTER — o que a foto, a nota e o "Já paguei" da conversa fazem com a conferência ligada. O Mister continua com
// o que já fazia (ler o papel, falar, os botões); aqui a cobrança passa pela mesma régua da tela, e a conta muda pelas mesmas peças
// (`GravacaoDasContas`).
//
//  • Entra sozinha só a foto em que TUDO confere (D-AG-62): o código de barras, o CNPJ igual ao do cadastro e um banco que já era dele.
//  • Liberar uma suspeita, lançar o resto e dar baixa são da tela, com o PIN de aprovação ou com a prova. Nada aqui paga.
//  • Quem chama já conferiu que a pessoa é o presidente desta empresa. Este arquivo não importa nada do Mister (ERR-625).

export interface PessoaDoMister { tenantId: string; colaboradorId: string }
const doPresidente = (p: PessoaDoMister): QuemFaz => ({ tenantId: p.tenantId, colaboradorId: p.colaboradorId, categoria: 'presidente', nome: null });

/** O que houve com a cobrança de um documento. */
export interface RespostaDaCobranca {
  /** `respondido` = o documento já teve resposta: nada foi feito, e a frase é de quem chama. */
  como: 'lancada' | 'segurada' | 'conferir' | 'ja_nas_contas' | 'respondido';
  texto: string;
  tituloId: string | null;
  valorCentavos: number | null;
  /** A conta é deste documento, e não de outro que já tinha trazido a mesma cobrança. */
  dele: boolean;
}
const RESPONDIDO: RespostaDaCobranca = { como: 'respondido', texto: '', tituloId: null, valorCentavos: null, dele: false };

/** A parcela de uma nota, ou a compra feita em outro lugar. */
export interface ContaDaNota { descricao: string; valorCentavos: number; vencimento: string | null }

/** O que se fez com um documento: a conta em que ele ficou, e o lançamento, quando ela entrou sozinha. */
interface Feito { id: string; jaEstava: boolean; dele: boolean; lancada: Lancada | null }

/** Alguém respondeu ao documento no meio: tudo se desfaz. */
class JaRespondido extends Error {}

const recusa = (e: unknown): boolean => e instanceof HttpException && e.getStatus() < 500;
const LANCADA_DA_NOTA: { acao: AcaoDaConta } = { acao: 'lancada_do_recebimento' };

/**
 * O Pix impresso como a foto trouxe, também o que está em outro nome: é esse o sinal do golpe, e a leitura de sempre o joga fora. Fica
 * cifrado no documento; sem a chave dos segredos, só o nome de quem recebe.
 */
export function pixLidoParaGuardar(pix: string | null | undefined): Record<string, string> {
  const p = lerPixCopiaECola(pix);
  if (!p) return {};
  return chaveSegredosDisponivel() ? { pixLido: cifrar(p.copiaECola) } : p.nome ? { pixLidoNome: p.nome } : {};
}
function pixDoDocumento(dados: any): Cobranca['pix'] {
  const p = lerPixCopiaECola(abrir(dados?.pixLido) ?? dados?.pix);
  if (p) return { chave: p.chave, nome: p.nome, url: p.url, txid: p.txid, valorCentavos: p.valorCentavos };
  return dados?.pixLidoNome ? { chave: null, nome: String(dados.pixLidoNome) } : null;
}

/** O boleto (ou a conta) que o Mister guardou. */
interface Documento extends Papel {
  situacao: string;
  motivo: string | null;
  tituloId: string | null;
  lojaId: string | null;
  linhaDigitavel: string | null;
  codigoDeBarras: string | null;
  dados: any;
  /** A conta dele que espera na conferência (a conferir ou segurada). */
  naConferencia: string | null;
}
/** Ainda falta resolver: espera a resposta, ou é o lançamento que parou no meio, sem a conta (FIN-R6-02). */
const emAberto = (d: Pick<Documento, 'situacao' | 'tituloId'>): boolean => d.situacao === 'confirmar' || (d.situacao === 'lancado' && !d.tituloId);

export function cobrancaDoDocumento(d: Omit<Documento, 'situacao' | 'motivo' | 'tituloId' | 'naConferencia' | 'tipo'>): Cobranca {
  const codigo = /^\d{44}$/.test(d.codigoDeBarras ?? '') ? (d.codigoDeBarras as string) : null;
  const pix = pixDoDocumento(d.dados);
  const tipo = codigo ? (codigo.startsWith('8') ? 'arrecadacao' : 'boleto') : pix ? 'pix' : 'sem_codigo';
  return {
    // O que chegou encaminhado é a mensagem de outra pessoa: quem "nunca cobra por mensagem" fica segurado.
    origem: d.dados?.encaminhada === true ? 'mensagem' : 'foto',
    lojaId: d.lojaId,
    tipo,
    codigoDeBarras: codigo,
    linhaDigitavel: d.linhaDigitavel,
    segmento: tipo === 'arrecadacao' ? Number((codigo as string)[1]) : null,
    nome: d.beneficiario,
    documento: d.dados?.cnpj ?? null,
    pix,
    valorCentavos: d.valorCentavos,
    vencimento: d.vencimento,
  };
}

/**
 * A foto do presidente entra sozinha (D-AG-62)? Só o boleto em que quem recebe foi comparado de verdade: o CNPJ da cobrança igual ao do
 * cadastro e um banco que já era dele. Achado pelo nome ou pelo valor, ninguém comparou quem recebe.
 */
export function entraSozinha(c: Pick<Cobranca, 'tipo' | 'valorCentavos'>, k: Pick<Conferida, 'resultado' | 'fornecedor'>): boolean {
  const confere = (oQue: 'cnpj' | 'banco', como: string) => k.resultado.comparacao.some((l) => l.oQue === oQue && l.confere === como);
  return c.tipo === 'boleto' && (c.valorCentavos ?? 0) > 0 && k.resultado.veredito === 'bateu' && k.fornecedor?.achadoPor === 'cnpj' && confere('cnpj', 'confere') && confere('banco', 'ja_usado');
}

@Injectable()
export class ContasPeloMisterService {
  private readonly log = new Logger('ContasAPagar');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly gravacao: GravacaoDasContas,
    private readonly quemRecebe: QuemRecebeService,
    private readonly financeiro: FinanceiroService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Desligada (o padrão), o Mister segue pelo caminho de sempre. */
  ligada(): boolean {
    return contasConferidasLigada();
  }

  // ── a foto do boleto ou da conta ──────────────────────────────────────────────────────────────────────────────────────────

  /**
   * O documento lido vira a conta dele: segurada, a conferir ou — quando tudo confere — nas contas. O toque repetido responde como a
   * conta está, sem gravar nada. `tituloDeAntes` = o id que a conta teria pelo caminho antigo: o lançamento que tinha parado no meio
   * quando a conferência foi ligada não vira outra conta.
   */
  async conferirODocumento(p: PessoaDoMister, documentoId: string, tituloDeAntes: string): Promise<RespostaDaCobranca> {
    const d = await this.documento(this.db, p.tenantId, documentoId);
    if (!d) return RESPONDIDO;
    if (d.naConferencia) return this.comoFicou(p.tenantId, d, { id: d.naConferencia, jaEstava: true, dele: true, lancada: null });
    if (!emAberto(d)) return RESPONDIDO;
    // A cidade da loja se lê antes: dentro da transação, tudo é dela.
    const lugar = await this.quemRecebe.lugarDaLoja(p.tenantId, d.lojaId);
    try {
      const feito = await this.gravacao.emTransacao((tx, depois) => this.guardarODocumento(tx, doPresidente(p), documentoId, tituloDeAntes, lugar, depois));
      return await this.comoFicou(p.tenantId, d, feito);
    } catch (e) {
      if (e instanceof JaRespondido) return RESPONDIDO;
      throw e;
    }
  }

  private async guardarODocumento(tx: DrizzleDB, quem: QuemFaz, documentoId: string, tituloDeAntes: string, lugar: Lugar | null, depois: Depois): Promise<Feito> {
    const { tenantId } = quem;
    // Dois toques juntos no mesmo documento: o segundo espera e responde com o que o primeiro fez.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`conta-do-documento|${documentoId}`}, 0))`);
    const d = await this.documento(tx, tenantId, documentoId);
    if (d?.naConferencia) return { id: d.naConferencia, jaEstava: true, dele: true, lancada: null };
    if (!d || !emAberto(d)) throw new JaRespondido();
    if (d.situacao === 'lancado' && (await this.ligarAContaDeAntes(tx, tenantId, documentoId, tituloDeAntes))) return { id: tituloDeAntes, jaEstava: true, dele: true, lancada: null };

    const c = cobrancaDoDocumento(d);
    const g = await this.gravacao.guardar(tx, quem, c, lugar, { id: uuidDeChave('conta-do-documento', tenantId, documentoId), documentoId, fotoRef: d.dados?.fotoRef ?? null }, depois);
    // O documento por último (a ordem das travas), e como ele está agora: a conta que já existia pode tê-lo fechado junto dela.
    const [agora] = linhas(
      await tx.execute(sql`
        select d.situacao, d.titulo_id::text as "tituloId", coalesce(c.documento_id = d.id, false) as dele
          from mister_documento d join conta_pagar c on c.id = ${g.id}::uuid and c.tenant_id = d.tenant_id
         where d.id = ${documentoId}::uuid and d.tenant_id = ${tenantId}::uuid for update of d`),
    );
    if (!agora) throw new JaRespondido();
    if (!emAberto(agora)) {
      if (g.jaNasContas && agora.dele) return { id: g.id, jaEstava: true, dele: true, lancada: null };
      throw new JaRespondido();
    }
    if (g.jaNasContas || !agora.dele) {
      // A cobrança já é de outro documento, ou já está nas contas: este sai do caminho.
      await tx.execute(sql`
        update mister_documento set situacao = 'recusado', motivo = 'repetido', respondido_em = now(), atualizado_em = clock_timestamp()
         where id = ${documentoId}::uuid and tenant_id = ${tenantId}::uuid`);
      return { id: g.id, jaEstava: true, dele: false, lancada: null };
    }
    if (agora.situacao === 'lancado')
      await tx.execute(sql`
        update mister_documento set situacao = 'confirmar', respondido_em = null, atualizado_em = clock_timestamp()
         where id = ${documentoId}::uuid and tenant_id = ${tenantId}::uuid`);

    // 'sozinho' = a leitura conferiu o código, e a empresa deixa o boleto conferido entrar sem perguntar. A cobrança que já esteve aqui e
    // saiu por outro motivo (descartada, desfeita) não volta sozinha às contas: alguém a tirou.
    let lancada: Lancada | null = null;
    if (d.motivo === 'sozinho' && g.situacao === 'conferir' && (g.nova || g.saiuAntes === 'outra_foto') && entraSozinha(c, g.conferida)) {
      const conta = await this.gravacao.travar(tx, tenantId, { id: g.id, contaId: g.id, tituloId: null });
      lancada = await this.gravacao.porNasContas(tx, quem, conta, { como: 'sozinha', categoria: conta.categoria, fornecedorId: conta.fornecedorId }, depois);
      if (conta.todoMesId) await this.quemRecebe.aprenderDeQuemE(tx, tenantId, conta.todoMesId, { nome: conta.recebeNome, cnpj: conta.recebeCnpj, codigoDeBarras: conta.codigoDeBarras });
    }
    return { id: g.id, jaEstava: g.jaEstava, dele: true, lancada };
  }

  /** A conta que o caminho antigo criou para este documento e não chegou a ligar a ele. */
  private async ligarAContaDeAntes(tx: Executor, tenantId: string, documentoId: string, tituloId: string): Promise<boolean> {
    return linhas(
      await tx.execute(sql`
        update mister_documento d set titulo_id = t.id, respondido_em = coalesce(d.respondido_em, now()), atualizado_em = clock_timestamp()
          from titulo_financeiro t
         where d.id = ${documentoId}::uuid and d.tenant_id = ${tenantId}::uuid and d.situacao = 'lancado' and d.titulo_id is null
           and t.id = ${tituloId}::uuid and t.tenant_id = d.tenant_id and t.tipo = 'pagar' and t.status <> 'cancelado'
        returning d.id`),
    ).length > 0;
  }

  /** O que se diz da conta, lida depois de gravar. */
  private async comoFicou(tenantId: string, papel: Papel, f: Feito): Promise<RespostaDaCobranca> {
    const c = await lerConta(this.db, tenantId, f.id);
    if (!c || c.base === 'fora') return RESPONDIDO;
    const daConta = { tituloId: c.tituloId, valorCentavos: c.valorCentavos, dele: f.dele };
    if (c.base === 'segurada') {
      const telefone = await telefoneDoCadastro(this.db, tenantId, c.fornecedorId);
      return { como: 'segurada', texto: dizSegurada(c, papel, { jaEstava: f.jaEstava, telefone }), ...daConta };
    }
    if (c.base === 'conferir') return { como: 'conferir', texto: dizAConferir(c, papel), ...daConta };
    return f.lancada ? { como: 'lancada', texto: dizLancada(c, papel, f.lancada.juntou), ...daConta } : { como: 'ja_nas_contas', texto: dizJaNasContas(c), ...daConta };
  }

  private async documento(ex: Executor, tenantId: string, documentoId: string): Promise<Documento | null> {
    if (!UUID.test(documentoId)) return null;
    const [d] = linhas(
      await ex.execute(sql`
        select d.situacao, d.motivo, case when d.tipo = 'conta' then 'conta' else 'boleto' end as tipo, d.beneficiario, d.valor_centavos as "valorCentavos",
               to_char(d.vencimento, 'YYYY-MM-DD') as vencimento, d.linha_digitavel as "linhaDigitavel", d.codigo_barras as "codigoDeBarras",
               d.titulo_id::text as "tituloId", coalesce(d.dados, '{}'::jsonb) as dados, ${lojaOuUnica(sql`d.unidade_id`, tenantId)}::text as "lojaId",
               (select c.id::text from conta_pagar c where c.tenant_id = d.tenant_id and c.documento_id = d.id and c.situacao in ('segurada', 'conferir')
                 order by c.mandada_em desc, c.id limit 1) as "naConferencia"
          from mister_documento d
         where d.id = ${documentoId}::uuid and d.tenant_id = ${tenantId}::uuid and d.tipo in ('boleto', 'conta')`),
    );
    return d ? { ...d, valorCentavos: d.valorCentavos == null ? null : Number(d.valorCentavos) } : null;
  }

  /**
   * "Mandar outra foto": a cobrança que só espera o "sim" sai, para a foto nova entrar no lugar dela. A segurada fica: outra foto não tira
   * a suspeita. `sem_conta` = este documento não passou pela conferência.
   */
  async outraFoto(p: PessoaDoMister, documentoId: string): Promise<'sem_conta' | 'saiu' | 'segurada' | 'respondido'> {
    const quem = doPresidente(p);
    const d = await this.documento(this.db, p.tenantId, documentoId);
    if (!d?.naConferencia) return 'sem_conta';
    const c = await lerConta(this.db, p.tenantId, d.naConferencia);
    if (c?.base === 'segurada') return 'segurada';
    if (c?.base !== 'conferir') return 'respondido';
    try {
      await this.gravacao.tirar(quem, c, {
        situacao: 'descartada', motivo: 'outra_foto',
        podeAgora: (a) => {
          if (a.base !== 'conferir') throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU', { situacao: a.base });
          exigirAcao(a, quem, 'descartar');
        },
      });
      return 'saiu';
    } catch (e) {
      if (recusa(e)) return 'respondido';
      throw e;
    }
  }

  // ── "Já paguei" e o "Desfazer" ────────────────────────────────────────────────────────────────────────────────────────────

  /** A palavra da pessoa não é prova: a conta para de avisar e espera o extrato ou o PIN (CB-6). Nada entra no livro. */
  async jaPaguei(p: PessoaDoMister, tituloId: string): Promise<{ texto: string; esperando: boolean }> {
    const quem = doPresidente(p);
    const jaEsta = (c: ContaAgora | null) => ({
      esperando: c?.base === 'esperando',
      texto: c?.base === 'esperando' ? FRASES_DO_JA_PAGUEI.jaEsperava : c?.base === 'paga' ? FRASES_DO_JA_PAGUEI.jaPaga : c?.base === 'segurada' ? FRASES_DO_JA_PAGUEI.segurada
        : c?.base === 'conferir' ? FRASES_DO_JA_PAGUEI.aConferir : c?.base === 'aberta' ? TEXTOS_DAS_CONTAS.mudou : FRASES_DO_JA_PAGUEI.fora,
    });
    const c = await lerConta(this.db, p.tenantId, tituloId);
    if (c?.base !== 'aberta') return jaEsta(c);
    try {
      const anotou = await this.gravacao.jaPaguei(quem, c, 'conversa', (a) => exigirAcao(a, quem, 'ja_paguei'));
      return { esperando: true, texto: anotou ? FRASES_DO_JA_PAGUEI.anotei : FRASES_DO_JA_PAGUEI.jaEsperava };
    } catch (e) {
      if (!recusa(e)) throw e;
      return jaEsta(await lerConta(this.db, p.tenantId, tituloId));
    }
  }

  /** O "Já paguei" foi engano: a conta volta a avisar. A baixa que já fechou só se desfaz na tela. */
  async desfazerJaPaguei(p: PessoaDoMister, tituloId: string): Promise<string> {
    const quem = doPresidente(p);
    const naoDa = (c: ContaAgora | null): string => (!c || c.base === 'fora' ? FRASES_DO_JA_PAGUEI.fora : c.base === 'paga' ? FRASES_DO_JA_PAGUEI.baixaFeita : FRASES_DO_JA_PAGUEI.naoEsperava);
    const c = await lerConta(this.db, p.tenantId, tituloId);
    if (c?.base !== 'esperando') return naoDa(c);
    try {
      await this.gravacao.desfazerJaPaguei(quem, c, (a) => exigirAcao(a, quem, 'desfazer_ja_paguei'));
      return FRASES_DO_JA_PAGUEI.desfeito;
    } catch (e) {
      if (!recusa(e)) throw e;
      return naoDa(await lerConta(this.db, p.tenantId, tituloId));
    }
  }

  /** "Desfazer" o lançamento, na conversa ou em Mister › Documentos: só a conta sem baixa. */
  async desfazerLancamento(p: PessoaDoMister, tituloId: string, onde: 'pela_conversa' | 'pela_tela'): Promise<'feito' | 'nao_da'> {
    const quem = doPresidente(p);
    try {
      const c = await lerConta(this.db, p.tenantId, tituloId);
      if (!c) return 'nao_da';
      exigirAcao(c, quem, 'desfazer_lancamento');
      await this.gravacao.tirar(quem, c, { situacao: 'desfeita', motivo: onde, podeAgora: (a) => exigirAcao(a, quem, 'desfazer_lancamento') });
      return 'feito';
    } catch (e: any) {
      if (!recusa(e)) this.log.error(`Desfazer o lançamento ${tituloId}: ${semOsDados(e)}`);
      return 'nao_da';
    }
  }

  // ── a nota e o cupom que o Mister lançou ──────────────────────────────────────────────────────────────────────────────────

  /**
   * As parcelas da nota, todas juntas ou nenhuma. A mercadoria já foi conferida por uma pessoa: só o valor se compara, e a parcela acima do
   * dobro da média fica segurada, fora das contas.
   */
  async lancarAsParcelas(
    p: PessoaDoMister,
    nota: { lojaId: string | null; fornecedorId: string | null; categoria: string | null; fotoRef: string | null; origem: 'recebimento' | 'compra'; origemId: string },
    parcelas: readonly ContaDaNota[],
  ): Promise<{ titulos: string[]; seguradas: number }> {
    return this.gravacao.emTransacao(async (tx, depois) => {
      const titulos: string[] = [];
      let seguradas = 0;
      for (const x of parcelas) {
        if (await this.segurou(tx, p, nota, x)) seguradas += 1;
        else titulos.push(await this.lancarADaNota(tx, p, nota, x, LANCADA_DA_NOTA, depois));
      }
      return { titulos, seguradas };
    });
  }

  /** A compra paga em outro lugar: a pessoa disse que pagou, e a palavra dela não é prova. A conta espera o comprovante. */
  async lancarDeOutroLugar(
    p: PessoaDoMister, compra: { lojaId: string | null; fornecedorId: string | null; categoria: string | null; pedidoId: string }, x: ContaDaNota,
  ): Promise<'segurada' | 'esperando' | 'aberta'> {
    const de = { ...compra, fotoRef: null, origem: 'compra' as const, origemId: compra.pedidoId };
    const tituloId = await this.gravacao.emTransacao(async (tx, depois) => ((await this.segurou(tx, p, de, x)) ? null : this.lancarADaNota(tx, p, de, x, LANCADA_DA_NOTA, depois)));
    if (!tituloId) return 'segurada';
    try {
      return (await this.jaPaguei(p, tituloId)).esperando ? 'esperando' : 'aberta';
    } catch (e) {
      // A conta entrou; só o "já paguei" ficou por dizer, e o botão do aviso ainda o diz.
      this.log.warn(`O "já paguei" da conta ${tituloId} não ficou anotado: ${semOsDados(e)}`);
      return 'aberta';
    }
  }

  /** O cupom fiscal de uma compra já paga no balcão: a despesa entra e, em seguida, a baixa, com o próprio cupom como prova. */
  async lancarOCupom(p: PessoaDoMister, cupom: { lojaId: string | null; fornecedorId: string | null; categoria: string | null; fotoRef: string | null; origemId: string | null }, x: ContaDaNota): Promise<string> {
    return this.gravacao.emTransacao((tx, depois) => this.lancarADaNota(tx, p, { ...cupom, origem: 'foto' }, x, { acao: 'chegou', detalhe: { origem: 'foto' } }, depois));
  }

  async pagarOCupom(p: PessoaDoMister, tituloId: string, o: { documentoId: string; dia: string; forma?: 'dinheiro' | 'pix' | 'cartao' | 'transferencia'; fotoRef: string | null }): Promise<void> {
    const quem = doPresidente(p);
    const c = await lerConta(this.db, p.tenantId, tituloId);
    if (!c) throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU');
    await this.gravacao.darBaixa(quem, c, {
      chave: `cupom-${o.documentoId}`, pagoEm: o.dia, forma: o.forma, prova: 'cupom', comprovanteRef: o.fotoRef, podeAgora: (a) => exigirAcao(a, quem, 'baixa_com_pin'),
    });
  }

  /** "Desfazer" do cupom lançado como despesa: a baixa se desfaz, e a conta sai. */
  async desfazerOCupom(p: PessoaDoMister, tituloId: string, onde: 'pela_conversa' | 'pela_tela'): Promise<'feito' | 'nao_da'> {
    const quem = doPresidente(p);
    try {
      const c = await lerConta(this.db, p.tenantId, tituloId);
      if (c?.temBaixa) await this.gravacao.desfazerBaixa(quem, c, (a) => exigirAcao(a, quem, 'desfazer_baixa'));
    } catch (e) {
      if (!recusa(e)) this.log.error(`Desfazer a baixa do cupom ${tituloId}: ${semOsDados(e)}`);
      return 'nao_da';
    }
    return this.desfazerLancamento(p, tituloId, onde);
  }

  /** A parcela que não passa pela média do fornecedor: nasce segurada. */
  private segurou(tx: DrizzleDB, p: PessoaDoMister, de: { lojaId: string | null; fornecedorId: string | null; fotoRef: string | null; origem: 'recebimento' | 'compra'; origemId: string }, x: ContaDaNota): Promise<boolean> {
    if (!de.fornecedorId) return Promise.resolve(false);
    return this.quemRecebe.segurarAContaDaMercadoria(tx, {
      tenantId: p.tenantId, unidadeId: de.lojaId, fornecedorId: de.fornecedorId, descricao: x.descricao, valorCentavos: x.valorCentavos, vencimento: x.vencimento,
      origem: de.origem, origemId: de.origemId, atorId: p.colaboradorId, fotoRef: de.fotoRef,
    });
  }

  /** O título pelo Financeiro de sempre, com a linha da conferência na mesma transação. */
  private async lancarADaNota(
    tx: DrizzleDB, p: PessoaDoMister, de: { lojaId: string | null; fornecedorId: string | null; categoria: string | null; fotoRef: string | null; origem: 'recebimento' | 'compra' | 'foto'; origemId: string | null },
    x: ContaDaNota, nasceu: { acao: AcaoDaConta; detalhe?: Record<string, unknown> }, depois: Depois,
  ): Promise<string> {
    const { tenantId, colaboradorId } = p;
    const valor = x.valorCentavos / 100;
    const t: any = await this.financeiro.criar(
      tenantId, colaboradorId, 'presidente',
      {
        tipo: 'pagar', descricao: x.descricao, valor, vencimento: x.vencimento ?? undefined, categoria: de.categoria ?? undefined, fornecedorId: de.fornecedorId ?? undefined, fotoRef: de.fotoRef ?? undefined,
      } as any,
      de.lojaId,
      { conferida: true, tx, origem: 'mister', origemId: de.origemId },
    );
    const tituloId = String(t.id);
    await this.gravacao.adotar(tx, tenantId, { tituloId, origem: de.origem, categoria: categoriaDe(de.categoria) }, nasceu);
    depois(() => this.auditoria.registrar({
      tenantId, atorId: colaboradorId, atorPerfil: 'presidente', tipo: 'financeiro', acao: 'criou_titulo', entidadeTipo: 'titulo_financeiro', entidadeId: tituloId,
      detalhe: { descricao: x.descricao, valor, tipo: 'pagar', conferida: true },
    } as any));
    return tituloId;
  }
}

/** O erro para o log, sem os valores da consulta: o Drizzle põe os parâmetros na mensagem dele, e ali pode estar quem recebe. */
export function semOsDados(e: any): string {
  const erro = e?.cause ?? e;
  return `${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`;
}
