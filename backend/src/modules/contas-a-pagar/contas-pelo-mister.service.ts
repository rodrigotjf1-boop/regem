import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { lerPixCopiaECola } from '../../common/boleto';
import { chaveSegredosDisponivel, cifrar } from '../../common/cifra-segredo';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { FUSO_OPERACAO } from '../../common/data';
import { cabecalho, type AvisoDeCorteLido } from '../../common/documento-por-foto';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehDia } from '../../common/regras-escala';
import { SALDO_DO_TITULO } from '../../common/saldo-do-titulo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { ehDeQuemFalou, type ContaDoPagamento } from './comprovante-da-conta';
import { exigirAcao, lerConta, lojaOuUnica, type ContaAgora } from './conta-agora';
import { anotar, conflito, linhas, listaPg, lojasVisiveis, telefoneDoCadastro, TEXTOS_DAS_CONTAS, UUID, veAConta, type AcaoDaConta, type Executor, type QuemFaz } from './contas.comum';
import { acoesDaConta, categoriaDe, type Acao } from './contas.regras';
import { dizAConferir, dizJaNasContas, dizLancada, dizOCorte, dizSegurada, FRASES_DO_JA_PAGUEI, SO_O_PRESIDENTE_VE, type Papel } from './contas-na-conversa';
import { datasDoCorte } from './corte-de-consumo';
import { hojeNaLoja } from './extrato-das-contas';
import { GravacaoDasContas, type Depois, type Lancada } from './gravacao-das-contas.service';
import { abrir, QuemRecebeService, type Cobranca, type Conferida, type Lugar } from './quem-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS A PAGAR PELO MISTER — o que a foto, a nota e o "Já paguei" da conversa fazem com a conferência ligada. O Mister continua com
// o que já fazia (ler o papel, falar, os botões); aqui a cobrança passa pela mesma régua da tela, e a conta muda pelas mesmas peças
// (`GravacaoDasContas`).
//
//  • Entra sozinha só a foto do PRESIDENTE em que TUDO confere (D-AG-62): o código de barras, o CNPJ igual ao do cadastro e um banco que
//    já era dele. A do gerente espera o PIN dele (CB-4).
//  • Liberar uma suspeita, lançar o resto e dar baixa pedem o PIN de aprovação ou a prova, na tela ou pelo link. Nada aqui paga.
//  • Quem chama já conferiu a pessoa: quem é, de que empresa, e a loja do gerente. Este arquivo não importa nada do Mister (ERR-625).

/** Quem manda pela conversa. Sem o nível, é o presidente: o caminho de sempre só atende a ele. `loja`: a do gerente (nula = a única da empresa). */
export interface PessoaDoMister { tenantId: string; colaboradorId: string; nivel?: 'presidente' | 'gerente'; loja?: string | null; nome?: string | null; veValores?: boolean }
const quemE = (p: PessoaDoMister): QuemFaz => ({ tenantId: p.tenantId, colaboradorId: p.colaboradorId, categoria: p.nivel ?? 'presidente', nome: p.nome ?? null });

/** A conta da resposta, para os botões: o que ESTA pessoa pode fazer com ela, e a versão que a mensagem mostra. */
export interface ContaNaResposta { id: string; versao: string; base: ContaAgora['base']; lojaId: string | null; doFornecedor: boolean; quemCobraId: string | null; comCorte: boolean; acoes: Acao[] }

/** O que houve com a cobrança de um documento. */
export interface RespostaDaCobranca {
  /** `respondido` = o documento já teve resposta: nada foi feito, e a frase é de quem chama. */
  como: 'lancada' | 'segurada' | 'conferir' | 'ja_nas_contas' | 'respondido';
  texto: string;
  /** O mesmo, para a mensagem que leva os botões embaixo. */
  comBotoes: string;
  tituloId: string | null;
  valorCentavos: number | null;
  /** A conta é deste documento, e não de outro que já tinha trazido a mesma cobrança. */
  dele: boolean;
  conta: ContaNaResposta | null;
}
const RESPONDIDO: RespostaDaCobranca = { como: 'respondido', texto: '', comBotoes: '', tituloId: null, valorCentavos: null, dele: false, conta: null };

/** A parcela de uma nota, ou a compra feita em outro lugar. */
export interface ContaDaNota { descricao: string; valorCentavos: number; vencimento: string | null }

/** O pagamento se procura entre as contas de até tantos dias, e no máximo estas. */
const DIAS_DO_PAGAMENTO = 90;
const CONTAS_DO_PAGAMENTO = 6;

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

/** O aviso de corte que a leitura achou no papel. Sem data nenhuma, ainda é um aviso de corte. */
function corteDoDocumento(dados: any): AvisoDeCorteLido | null {
  const a = dados?.avisoDeCorte;
  return a && typeof a === 'object' ? { em: ehDia(a.em) ? a.em : null, aPartirDe: ehDia(a.aPartirDe) ? a.aPartirDe : null } : null;
}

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
    if (d.naConferencia) return this.comoFicou(p, d, { id: d.naConferencia, jaEstava: true, dele: true, lancada: null });
    if (!emAberto(d)) return RESPONDIDO;
    // A cidade da loja se lê antes: dentro da transação, tudo é dela.
    const lugar = await this.quemRecebe.lugarDaLoja(p.tenantId, d.lojaId);
    try {
      const feito = await this.gravacao.emTransacao((tx, depois) => this.guardarODocumento(tx, quemE(p), documentoId, tituloDeAntes, lugar, depois));
      return await this.comoFicou(p, d, feito);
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
    const corte = corteDoDocumento(d.dados);
    // O aviso de corte sem código não é outra cobrança: é o recado sobre uma conta que já está aqui.
    const avisada = corte && !d.codigoDeBarras ? await this.aContaDoAviso(tx, tenantId, d) : null;
    if (corte && avisada) {
      const contaId = avisada.contaId ?? (await this.gravacao.adotar(tx, tenantId, avisada));
      await this.anotarOCorte(tx, quem, { ...avisada, contaId }, corte, d.beneficiario);
      await this.jaTinhaVindo(tx, tenantId, documentoId);
      return { id: contaId, jaEstava: true, dele: false, lancada: null };
    }

    const g = await this.gravacao.guardar(tx, quem, c, lugar, { id: uuidDeChave('conta-do-documento', tenantId, documentoId), documentoId, fotoRef: d.dados?.fotoRef ?? null }, depois);
    if (corte) {
      const conta = await lerConta(tx, tenantId, g.id);
      if (conta) await this.anotarOCorte(tx, quem, conta, corte, d.beneficiario);
    }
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
      await this.jaTinhaVindo(tx, tenantId, documentoId);
      return { id: g.id, jaEstava: true, dele: false, lancada: null };
    }
    if (agora.situacao === 'lancado')
      await tx.execute(sql`
        update mister_documento set situacao = 'confirmar', respondido_em = null, atualizado_em = clock_timestamp()
         where id = ${documentoId}::uuid and tenant_id = ${tenantId}::uuid`);

    // 'sozinho' = a leitura conferiu o código, e a empresa deixa o boleto conferido entrar sem perguntar. A cobrança que já esteve aqui e
    // saiu por outro motivo (descartada, desfeita) não volta sozinha às contas: alguém a tirou. E só a foto do presidente entra assim.
    let lancada: Lancada | null = null;
    if (quem.categoria === 'presidente' && d.motivo === 'sozinho' && g.situacao === 'conferir' && (g.nova || g.saiuAntes === 'outra_foto') && entraSozinha(c, g.conferida)) {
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

  /** Este papel não vira conta: a cobrança dele já está aqui. */
  private async jaTinhaVindo(tx: Executor, tenantId: string, documentoId: string): Promise<void> {
    await tx.execute(sql`
      update mister_documento set situacao = 'recusado', motivo = 'repetido', respondido_em = now(), atualizado_em = clock_timestamp()
       where id = ${documentoId}::uuid and tenant_id = ${tenantId}::uuid`);
  }

  /** A conta de que o aviso de corte fala, já travada: a da mesma loja, com o valor e o vencimento que ele traz. Só quando é uma só. */
  private async aContaDoAviso(tx: Executor, tenantId: string, d: Documento): Promise<ContaAgora | null> {
    if (!d.lojaId || !d.valorCentavos || !d.vencimento) return null;
    const achadas = linhas(
      await tx.execute(sql`
        select c.id::text as id from conta_pagar c
         where c.tenant_id = ${tenantId}::uuid and c.situacao in ('segurada', 'conferir') and c.valor_centavos = ${d.valorCentavos}::bigint and c.vencimento = ${d.vencimento}::date
           and ${lojaOuUnica(sql`c.unidade_id`, tenantId)} = ${d.lojaId}::uuid
        union all
        select t.id::text from titulo_financeiro t
         where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status <> 'cancelado' and round(t.valor * 100)::bigint = ${d.valorCentavos}::bigint and t.vencimento = ${d.vencimento}::date
           and ${lojaOuUnica(sql`t.unidade_id`, tenantId)} = ${d.lojaId}::uuid
         limit 5`),
    );
    const contas: ContaAgora[] = [];
    for (const a of achadas) {
      const c = await lerConta(tx, tenantId, a.id);
      if (c && c.base !== 'fora' && !['fornecedor', 'aluguel', 'seguro'].includes(c.categoria)) contas.push(c);
    }
    if (contas.length !== 1) return null;
    const conta = await this.gravacao.travar(tx, tenantId, contas[0]);
    return conta.base === 'fora' ? null : conta;
  }

  /** O aviso fica na conta (CB-10): ela vai para o alto da lista, e a rotina avisa o presidente e o gerente. O aviso mais velho não apaga o mais novo. */
  private async anotarOCorte(tx: Executor, quem: QuemFaz, c: ContaAgora, aviso: AvisoDeCorteLido, doPapel: string | null): Promise<void> {
    const categoria = c.categoria === 'outra' ? categoriaDe(doPapel) : c.categoria;
    const datas = datasDoCorte({ categoria, avisoEm: aviso.em, impressa: aviso.aPartirDe });
    if (c.corte && ((aviso.em && c.corte.avisoEm && aviso.em < c.corte.avisoEm) || (aviso.em === c.corte.avisoEm && datas.aPartirDe === c.corte.aPartirDe))) return;
    await this.gravacao.mudar(tx, quem.tenantId, c.contaId as string, {
      corte_aviso_em: sql`${aviso.em}::date`,
      corte_recebido_em: sql`${await hojeNaLoja(tx, quem.tenantId, c.lojaId)}::date`,
      corte_a_partir_de: sql`${datas.aPartirDe}::date`,
      corte_ultimo_dia: sql`${datas.ultimoDia}::date`,
    });
    await anotar(tx, c.contaId as string, quem, 'aviso_de_corte', { dia: datas.aPartirDe });
  }

  /** O que se diz da conta, lida depois de gravar. O gerente não ouve o telefone do fornecedor, e o valor só quando vê valores. */
  private async comoFicou(p: PessoaDoMister, lido: Papel, f: Feito): Promise<RespostaDaCobranca> {
    const c = await lerConta(this.db, p.tenantId, f.id);
    if (!c || c.base === 'fora') return RESPONDIDO;
    const gerente = p.nivel === 'gerente';
    const veValores = p.veValores !== false;
    const papel: Papel = veValores ? lido : { tipo: lido.tipo, beneficiario: lido.beneficiario, valorCentavos: null, vencimento: lido.vencimento };
    // Aluguel, seguro e a cobrança que já é de outra loja: o gerente não ouve nada da conta, e nenhum botão vai a ele.
    const loja = p.loja ?? null;
    const ve = !gerente || veAConta(quemE(p), loja, await lojasVisiveis(this.db, quemE(p), loja), c);
    const corte = ve ? dizOCorte(c) : null;
    const resposta = (como: RespostaDaCobranca['como'], texto: string, comBotoes = texto): RespostaDaCobranca => ({
      como,
      texto: corte ? `${corte}\n\n${texto}` : texto,
      comBotoes: corte ? `${corte}\n\n${comBotoes}` : comBotoes,
      tituloId: ve ? c.tituloId : null,
      valorCentavos: ve ? c.valorCentavos : null,
      dele: f.dele,
      conta: !ve ? null : {
        id: c.id, versao: c.versao, base: c.base, lojaId: c.lojaId, doFornecedor: !!c.fornecedorId, quemCobraId: c.quemCobraId, comCorte: !!c.corte,
        acoes: acoesDaConta({ base: c.base, temBaixa: c.temBaixa }, p.nivel ?? 'presidente'),
      },
    });
    if (!ve) return resposta(c.base === 'segurada' || c.base === 'conferir' ? c.base : 'ja_nas_contas', `${cabecalho(papel)}\n\n${SO_O_PRESIDENTE_VE}`);
    if (c.base === 'segurada') {
      const o = { jaEstava: f.jaEstava, veValores, telefone: gerente ? null : await telefoneDoCadastro(this.db, p.tenantId, c.fornecedorId) };
      return resposta('segurada', dizSegurada(c, papel, { ...o, para: gerente ? 'gerente' : 'tela' }), dizSegurada(c, papel, { ...o, para: gerente ? 'gerente' : 'botoes' }));
    }
    if (c.base === 'conferir') return resposta('conferir', dizAConferir(c, papel), dizAConferir(c, papel, true));
    return f.lancada ? resposta('lancada', dizLancada(c, papel, f.lancada.juntou)) : resposta('ja_nas_contas', dizJaNasContas(c));
  }

  /** O que a pessoa contou pela conversa sobre uma conta: só fica escrito na história dela. */
  async anotarNaConta(p: PessoaDoMister, id: string, acao: AcaoDaConta, detalhe: Record<string, unknown> = {}): Promise<ContaAgora | null> {
    const vista = await lerConta(this.db, p.tenantId, id);
    if (!vista) return null;
    return this.gravacao.emTransacao(async (tx) => {
      const c = await this.gravacao.travar(tx, p.tenantId, vista);
      const contaId = c.contaId ?? (await this.gravacao.adotar(tx, p.tenantId, c));
      await anotar(tx, contaId, quemE(p), acao, detalhe);
      return { ...c, contaId };
    });
  }

  // ── o pagamento que a pessoa mostrou ──────────────────────────────────────────────────────────────────────────────────────

  /** As contas com este valor (a inteira ou o que falta dela), de uns meses para cá: a mais perto do dia do pagamento vem primeiro. */
  async peloPagamento(p: PessoaDoMister, o: { valorCentavos: number; dia: string | null }): Promise<ContaDoPagamento[]> {
    const dia = o.dia ?? (await hojeNaLoja(this.db, p.tenantId, null));
    const achadas = linhas(
      await this.db.execute(sql`
        select x.id from (
          select coalesce(c.id, t.id)::text as id, coalesce(t.vencimento, (t.created_at at time zone ${FUSO_OPERACAO})::date) as dia
            from titulo_financeiro t
            left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id
           where t.tenant_id = ${p.tenantId}::uuid and t.tipo = 'pagar' and t.status <> 'cancelado'
             and (round(t.valor * 100)::bigint = ${o.valorCentavos}::bigint or (t.status = 'aberto' and round(${SALDO_DO_TITULO} * 100)::bigint = ${o.valorCentavos}::bigint))
          union all
          select c.id::text, coalesce(c.vencimento, (c.mandada_em at time zone ${FUSO_OPERACAO})::date)
            from conta_pagar c
           where c.tenant_id = ${p.tenantId}::uuid and c.situacao in ('segurada', 'conferir') and c.valor_centavos = ${o.valorCentavos}::bigint
        ) x
         where abs(x.dia - ${dia}::date) <= ${DIAS_DO_PAGAMENTO}::int
         order by abs(x.dia - ${dia}::date), x.id limit ${CONTAS_DO_PAGAMENTO}::int`),
    );
    return this.comQuemDevia(p, achadas.map((a) => String(a.id)));
  }

  /** As contas de quem a pessoa disse o nome, das mais novas para as mais antigas. */
  async peloNome(p: PessoaDoMister, dito: string): Promise<ContaDoPagamento[]> {
    const L = linhas(
      await this.db.execute(sql`
        select x.id, x.quem, x.fornecedor, x.descricao from (
          select coalesce(c.id, t.id)::text as id, c.quem, f.nome as fornecedor, t.descricao, coalesce(c.mandada_em, t.created_at) as em
            from titulo_financeiro t
            left join conta_pagar c on c.titulo_id = t.id and c.tenant_id = t.tenant_id
            left join fornecedor f on f.id = coalesce(c.fornecedor_id, t.fornecedor_id) and f.tenant_id = t.tenant_id
           where t.tenant_id = ${p.tenantId}::uuid and t.tipo = 'pagar' and t.status <> 'cancelado'
          union all
          select c.id::text, c.quem, f.nome, c.descricao, c.mandada_em
            from conta_pagar c
            left join fornecedor f on f.id = c.fornecedor_id and f.tenant_id = c.tenant_id
           where c.tenant_id = ${p.tenantId}::uuid and c.situacao in ('segurada', 'conferir')
        ) x
         where x.em >= now() - make_interval(days => ${DIAS_DO_PAGAMENTO}::int)
         order by x.em desc, x.id limit 400`),
    );
    const ids = L.filter((l) => ehDeQuemFalou(dito, [l.quem, l.fornecedor, l.descricao])).slice(0, CONTAS_DO_PAGAMENTO);
    return this.comQuemDevia(p, ids.map((l) => String(l.id)));
  }

  /** Uma conta, com quem devia receber por ela. Nula: ela saiu das contas, ou esta pessoa não a vê. */
  async comQuemRecebe(p: PessoaDoMister, id: string): Promise<ContaDoPagamento | null> {
    return (await this.comQuemDevia(p, [id]))[0] ?? null;
  }

  /** Cada conta que esta pessoa vê, com quem devia receber por ela. A cobrança segurada não prova nada: é dela que se desconfia. */
  private async comQuemDevia(p: PessoaDoMister, ids: readonly string[]): Promise<ContaDoPagamento[]> {
    const quem = quemE(p);
    const loja = p.loja ?? null;
    const lojas = await lojasVisiveis(this.db, quem, loja);
    const contas: ContaAgora[] = [];
    for (const id of ids) {
      const c = await lerConta(this.db, p.tenantId, id);
      if (c && c.base !== 'fora' && veAConta(quem, loja, lojas, c)) contas.push(c);
    }
    const doCadastro = contas.flatMap((c) => (c.fornecedorId ? [c.fornecedorId] : []));
    const cadastro = new Map(
      (doCadastro.length ? linhas(await this.db.execute(sql`select id::text as id, nome, cnpj from fornecedor where tenant_id = ${p.tenantId}::uuid and id = any(${listaPg(doCadastro)}::uuid[])`)) : [])
        .map((f) => [String(f.id), f]),
    );
    return contas.map((conta) => {
      const f = conta.fornecedorId ? cadastro.get(conta.fornecedorId) : null;
      const cnpj = cnpjLimpo(f?.cnpj);
      const cobranca = conta.base === 'segurada' ? null : conta;
      return { conta, devia: { cnpj: cnpjValido(cnpj) ? cnpj : (cobranca?.recebeCnpj ?? null), nome: f?.nome ?? cobranca?.recebeNome ?? null } };
    });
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
    const quem = quemE(p);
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
    const quem = quemE(p);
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
    const quem = quemE(p);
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
    const quem = quemE(p);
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
    const quem = quemE(p);
    const c = await lerConta(this.db, p.tenantId, tituloId);
    if (!c) throw conflito(TEXTOS_DAS_CONTAS.mudou, 'CONTA_MUDOU');
    await this.gravacao.darBaixa(quem, c, {
      chave: `cupom-${o.documentoId}`, pagoEm: o.dia, forma: o.forma, prova: 'cupom', comprovanteRef: o.fotoRef, podeAgora: (a) => exigirAcao(a, quem, 'baixa_com_pin'),
    });
  }

  /** "Desfazer" do cupom lançado como despesa: a baixa se desfaz, e a conta sai. */
  async desfazerOCupom(p: PessoaDoMister, tituloId: string, onde: 'pela_conversa' | 'pela_tela'): Promise<'feito' | 'nao_da'> {
    const quem = quemE(p);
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
/** Onde o erro nasceu, só as linhas do código: a pilha começa com a mensagem, e nela vêm os mesmos valores. */
export const pilhaSemOsDados = (e: any): string | undefined =>
  String(e?.stack ?? '').split('\n').filter((l) => /^\s+at .+:\d+:\d+\)?$/.test(l)).slice(0, 12).join('\n') || undefined;
