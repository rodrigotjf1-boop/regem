import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO, somarDias } from '../../common/data';
import { ehDia } from '../../common/regras-escala';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ehPdf, LIMITE_DO_ACORDO, nomeDoArquivo, sha256 } from '../contratacao/arquivo-do-acordo';
import { ConciliacaoPinService } from './conciliacao-pin.service';
import { conflito, ehPresidente, escopoDe, exigirDisponivel, exigirPresidente, naoAchei, noRetrato, quemFaz, recusa, veValores } from './conciliacao.comum';
import { lerFontes, lerLojas, lerTaxasCombinadas, linhasDe, type Executor } from './conciliacao.fontes';
import { abrirMes, mesPedido, nomeDoMes } from './conciliacao.mes';
import { FORMAS_COMBINADAS, mesDe, primeiroDiaDoMes, SITUACOES_DA_TAXA, type FormaCombinada, type TaxaCombinada } from './conciliacao.regras';
import { diaDasTaxas, faixaDaTaxa, NOME_DA_FORMA, proximoCombinado, semOsValores, taxasDoMes, versaoDoCombinado } from './conciliacao.taxas';
import { dm, mesEscrito, ROTULO_DA_TAXA } from './conciliacao.textos';
import type { SalvarTaxaDto, TaxasDoMesDto } from './dto/conciliacao.dto';

/** O PDF que o multer entrega: só os bytes e o nome interessam, e nenhum dos dois é confiável (V127). */
export interface ArquivoEnviado {
  buffer?: Buffer;
  originalname?: string;
}

/** Nenhum contrato de antes disto entra em conta nenhuma; e o combinado que começa daqui a mais de um ano é erro de digitação. */
const PRIMEIRO_DIA = '2020-01-01';
const DIAS_PARA_A_FRENTE = 366;

/**
 * AS "TAXAS DO MÊS" E O COMBINADO (CN-4 e CN-13), em Formas de pagamento. O gerente vê as da loja dele, com a taxa e os reais só se tiver
 * "Ver valores em R$"; quem informa e muda o combinado é o presidente, com o PIN. A taxa que a loja cobra DO CLIENTE é outra coisa e
 * continua onde está (`forma_pagamento.taxa_extra`); a do iFood e a da 99 mudam em Taxas e margem.
 */
@Injectable()
export class ConciliacaoTaxasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pins: ConciliacaoPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async doMes(user: AuthUser, unidade: string | null, q: TaxasDoMesDto) {
    exigirDisponivel();
    const hoje = hojeISO();
    const mes = mesPedido(q.mes, hoje);
    const presidente = ehPresidente(user);
    const valores = veValores(user);
    return noRetrato(this.db, async (ex) => {
      const m = await abrirMes(ex, user.tenantId, mes, hoje);
      const { lojas, taxas } = m.calc.dados;
      const escopo = escopoDe(user, lojas, unidade, q.loja ?? null);
      const minhas = (m.fechamento ? m.fechamento.taxas : taxasDoMes(m.calc, mes, hoje)).filter((t) => escopo.serve(t.unidadeId));
      const fontes = await lerFontes(ex, user.tenantId, lojas);
      return {
        mes,
        nome: nomeDoMes(mes),
        hoje,
        situacao: m.fechamento ? ('fechado' as const) : ('aberto' as const),
        lojas: (presidente ? lojas.filter((l) => l.ativa) : escopo.lojas).map((l) => ({ id: l.id, nome: l.nome })),
        loja: escopo.escolhida,
        /** Falso: as linhas vêm sem a taxa, o prazo e os reais (CN-13). */
        veValores: valores,
        podeMudar: presidente,
        resumo: {
          aMaisCentavos: valores ? minhas.reduce((s, t) => s + t.aMaisCentavos, 0) : null,
          contagem: SITUACOES_DA_TAXA.map((s) => ({ situacao: s, rotulo: ROTULO_DA_TAXA[s], n: minhas.filter((t) => t.situacao === s).length })),
        },
        itens: valores
          ? minhas.map((t) => ({
              ...t,
              situacaoRotulo: ROTULO_DA_TAXA[t.situacao],
              faixa: faixaDaTaxa(t),
              /** O combinado que já foi salvo e só começa depois destas contas. */
              proximo: proximoCombinado(taxas, t, diaDasTaxas(mes, hoje)),
              // No mês fechado a linha é a cópia; quem muda o combinado leva a versão de agora.
              versao: versaoDoCombinado(taxas, t.unidadeId, t.forma),
              // O contrato e o recebível são da conciliação: só do presidente.
              combinado: t.combinado && { ...t.combinado, contratoId: presidente ? t.combinado.contratoId : null },
              recebivel: presidente ? t.recebivel : null,
            }))
          : minhas.map((t) => ({ ...semOsValores(t), situacaoRotulo: ROTULO_DA_TAXA[t.situacao] })),
        /** As formas que têm o combinado aqui, para informar a que ainda não aparece na lista: o "Salvar" leva a versão da loja escolhida. */
        formas: presidente
          ? FORMAS_COMBINADAS.map((forma) => ({
              forma,
              nome: NOME_DA_FORMA[forma],
              porLoja: escopo.lojas
                .filter((l) => l.ativa)
                .map((l) => ({ unidadeId: l.id, versao: versaoDoCombinado(taxas, l.id, forma), proximo: proximoCombinado(taxas, { unidadeId: l.id, forma }, diaDasTaxas(mes, hoje)) })),
            }))
          : [],
        /** Até onde cada fonte foi lida. O número da conta e o que há nela não vêm: o extrato é só do presidente. */
        leitura: {
          extratoAte: escopo.lojas.map((l) => ({ unidadeId: l.id, loja: l.nome, ate: fontes.contas.filter((c) => c.unidadeId === l.id && c.ate).map((c) => c.ate!).sort().pop() ?? null })),
          '99': fontes['99'],
          informados: fontes.informados.filter((i) => escopo.serve(i.unidadeId)),
        },
      };
    });
  }

  /**
   * Informar ou mudar o combinado de uma forma numa loja, com o PIN. Vale do dia dito para a frente: a taxa de antes continua valendo para
   * trás, e o mês fechado não muda. No mesmo dia da que já existe, é a correção dela.
   */
  async salvar(user: AuthUser, c: SalvarTaxaDto, arquivo?: ArquivoEnviado): Promise<{ unidadeId: string; forma: FormaCombinada; feito: string }> {
    exigirDisponivel();
    exigirPresidente(user);
    const { tenantId } = user;
    const hoje = hojeISO();
    if (!ehDia(c.valeDesde)) throw recusa('valeDesde: este dia não existe.', 'DIA_INVALIDO');
    if (c.valeDesde < PRIMEIRO_DIA || c.valeDesde > somarDias(hoje, DIAS_PARA_A_FRENTE)) throw recusa('valeDesde: de 2020 até daqui a um ano.', 'DIA_FORA');
    const pdf = lerContrato(arquivo);
    const { forma } = c;
    const unidadeId = c.unidadeId.toLowerCase();

    await noRetrato(this.db, (ex) => this.conferir(ex, tenantId, unidadeId, c));
    await this.pins.conferir(user, 'taxa', c.pin);

    const { id: quem, nome } = quemFaz(user);
    const { loja, antes } = await this.db.transaction(async (tx) => {
      // Dois "Salvar" do mesmo combinado entram um depois do outro, e o segundo vê o que o primeiro gravou.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`taxa-combinada:${tenantId}`}), hashtext(${`${unidadeId}:${forma}`}))`);
      const conferido = await this.conferir(tx, tenantId, unidadeId, c);
      const corrige = conferido.antes?.valeDesde === c.valeDesde ? conferido.antes.id : null;
      if (corrige) await tx.execute(sql`update taxa_combinada set substituida_em = clock_timestamp() where id = ${corrige}::uuid and tenant_id = ${tenantId}`);
      // Corrigir a taxa do mesmo dia sem mandar o PDF de novo não perde o contrato que ela tinha (V16).
      const contrato = pdf
        ? sql`${pdf.bytes}::bytea, ${pdf.nome}::text, ${pdf.bytes.length}::integer, ${pdf.hash}::text`
        : sql`a.contrato, a.contrato_nome, a.contrato_bytes, a.contrato_sha256`;
      await tx.execute(sql`
        insert into taxa_combinada (tenant_id, unidade_id, forma, quem_cobra, taxa_centesimos, prazo_dias, vale_desde,
                                    contrato, contrato_nome, contrato_bytes, contrato_sha256, criado_por, criado_por_nome)
        select ${tenantId}::uuid, ${unidadeId}::uuid, ${forma}, ${c.quemCobra}, ${Number(c.taxaCentesimos)}, ${Number(c.prazoDias)}, ${c.valeDesde}::date,
               ${contrato}, ${quem}::uuid, ${nome}
          from (select 1) um
          left join taxa_combinada a on a.id = ${corrige}::uuid and a.tenant_id = ${tenantId}`);
      return conferido;
    });

    await this.auditoria.registrar({
      tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'financeiro',
      acao: 'conciliacao_taxa',
      unidadeId,
      entidadeTipo: 'conciliacao',
      detalhe: {
        forma,
        de: antes && { taxaCentesimos: antes.centesimos, prazoDias: antes.prazoDias, quemCobra: antes.quemCobra, valeDesde: antes.valeDesde },
        para: { taxaCentesimos: Number(c.taxaCentesimos), prazoDias: Number(c.prazoDias), quemCobra: c.quemCobra, valeDesde: c.valeDesde },
        contrato: pdf ? { nome: pdf.nome, bytes: pdf.bytes.length, sha256: pdf.hash } : null,
        loja: loja.nome,
      },
    });
    return { unidadeId, forma, feito: ['Combinado salvo com o PIN.', ...(await this.oQueNaoMuda(tenantId, c.valeDesde, hoje))].join(' ') };
  }

  /** O contrato em PDF, só para o presidente. */
  async contrato(user: AuthUser, id: string): Promise<{ nome: string; bytes: Buffer }> {
    exigirDisponivel();
    exigirPresidente(user);
    const r = linhasDe(await this.db.execute(sql`select contrato, contrato_nome from taxa_combinada where id = ${id}::uuid and tenant_id = ${user.tenantId} and contrato is not null`))[0];
    if (!r) throw naoAchei('Não achei este contrato. Atualize a tela.', 'CONTRATO_NAO_ENCONTRADO');
    return { nome: r.contrato_nome, bytes: r.contrato };
  }

  /** A loja é da empresa e está aberta, e o combinado é o que a tela mostrou (V130, V141). Devolve o que vale nesse dia. */
  private async conferir(ex: Executor, tenantId: string, unidadeId: string, c: SalvarTaxaDto): Promise<{ loja: { id: string; nome: string }; antes: TaxaCombinada | null }> {
    const loja = (await lerLojas(ex, tenantId)).find((l) => l.id === unidadeId && l.ativa);
    if (!loja) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const taxas = await lerTaxasCombinadas(ex, tenantId);
    if (versaoDoCombinado(taxas, loja.id, c.forma) !== c.versao) throw conflito('O combinado mudou desde que você abriu. Confira de novo antes de salvar.', 'MUDOU');
    const antes = taxas.filter((t) => t.unidadeId === loja.id && t.forma === c.forma && t.valeDesde <= c.valeDesde).pop() ?? null;
    return { loja, antes };
  }

  /** O que a pessoa precisa saber da data que escolheu: o que ainda não começou e o mês fechado que ela alcança. */
  private async oQueNaoMuda(tenantId: string, valeDesde: string, hoje: string): Promise<string[]> {
    if (valeDesde > hoje) return [`Vale a partir de ${dm(valeDesde)}.`];
    const fechados = linhasDe(
      await this.db.execute(sql`
        select to_char(mes, 'YYYY-MM') as mes from conciliacao_fechamento
         where tenant_id = ${tenantId} and reaberto_em is null and mes >= ${primeiroDiaDoMes(mesDe(valeDesde))}::date
         order by mes`),
    ).map((f) => mesEscrito(f.mes));
    if (!fechados.length) return [];
    const nomes = fechados.length === 1 ? fechados[0] : `${fechados.slice(0, -1).join(', ')} e ${fechados[fechados.length - 1]}`;
    return [`O que já foi fechado não muda: ${nomes}.`];
  }
}

/** O contrato, quando vem: PDF pelos bytes, até 5 MB. Sem arquivo, não há contrato novo. */
function lerContrato(arquivo?: ArquivoEnviado): { bytes: Buffer; nome: string; hash: string } | null {
  if (!arquivo) return null;
  const bytes = arquivo.buffer;
  if (!bytes || !ehPdf(bytes)) throw recusa('O contrato precisa ser um PDF.', 'CONTRATO_NAO_E_PDF');
  if (bytes.length > LIMITE_DO_ACORDO) throw recusa('O contrato passa de 5 MB. Mande o PDF com até 5 MB.', 'CONTRATO_GRANDE');
  return { bytes, nome: nomeDoArquivo(arquivo.originalname || 'contrato'), hash: sha256(bytes) };
}
