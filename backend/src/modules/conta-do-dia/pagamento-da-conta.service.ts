import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { cifrar, decifrarBytes } from '../../common/cifra-segredo';
import { dataNoFusoDaLoja } from '../../common/data';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linkWaMe } from '../admissao/comum/mensagem-ao-trabalhador';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { criarLinksDoTrabalhador } from '../convocacao/link-do-trabalhador';
import { ModuloService } from '../modulo/modulo.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { contaDaLeitura, exigirCorpoVazio, exigirQuemPaga, NAO_ACHOU_A_CONTA } from './acesso-da-conta';
import { extensaoDo, lerComprovante, SEM_COMPROVANTE, type ArquivoRecebido } from './arquivo-do-comprovante';
import { lerChavePix } from './chave-pix';
import { CONTA_MUDOU, lerEmpregador } from './conta-do-dia.service';
import { estaPaga, gravarEvento, lancamentoQueVale, linhas, RESERVA_DO_RECIBO_MIN, travarConta, type ContaLida } from './conta-lida';
import { CorrigirLancamentoDto, LancarPagamentoDto } from './dto/conta-do-dia.dto';
import { mandarRecibo, mensagemComRecibo, type ReciboMandado } from './envio-do-recibo';
import { linhasDoRecibo, nomeDoRecibo } from './linhas-do-recibo';
import { competenciaDoDia, previaDoPagamento, previaPublica } from './previa-do-pagamento';
import { conferirQuandoPagou } from './quando-pagou';
import { gerarReciboPdf } from './recibo-pdf';
import { correcaoDeOutroMes, eventoCorrecao, eventoPagamento, inssMudou, motivoDoRecibo, quandoPagou } from './textos-da-conta';
import { oValeExplicaADiferenca } from './vale-da-conta';
import { contaDoRecibo } from './vista-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAGAMENTO DA CONTA DO DIA (frente 3 da contratação, fase 8; protótipo, aba "Conta do dia", C:157–209; CLT, art. 452-A §6º e
// §7º). O Pix pelo Regem nasce desligado (frente 4): a loja paga no app do banco e LANÇA aqui o que pagou, com o comprovante. O
// lançamento libera o recibo em PDF, que fica guardado como saiu. Lançamento errado se corrige com outro; nada se apaga.
//
// O lançamento (uma transação — V118): a linha da conta travada, a chave da tentativa (V149: a repetição devolve a 1ª; outros
// dados, 409), a versão e o líquido que a tela viu (V141), a chave Pix da admissão, e a TRAVA DO MÊS DA PESSOA antes de somar o
// INSS (V111): duas contas da mesma pessoa pagas juntas entram em fila, e a 2ª vê a 1ª. Toda recusa vem antes da 1ª gravação
// (V86). A estação final "paga" só sai daqui, por gravação condicional (V169). O WhatsApp é sempre depois do commit (V167).
// A auditoria leva os valores, nunca a chave Pix nem o CPF.

const OUTROS_DADOS = { message: 'Este pagamento já foi lançado com outros dados.', code: 'CONTA_OUTROS_DADOS' };
const JA_LANCADO = { message: 'O pagamento desta conta já foi lançado.', code: 'CONTA_JA_PAGA' };
const VALE_MUDOU = 'O vale-transporte deste turno mudou agora há pouco, e o desconto também. Confira o líquido de novo.';
const SEM_PAGAMENTO = { message: 'O recibo sai quando o pagamento for lançado.', code: 'CONTA_SEM_PAGAMENTO' };

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

export interface PagamentoLancado {
  situacao: 'paga' | 'recibo_confirmado';
  pagoEm: string;
  valorCentavos: number;
  repetido: boolean;
  recibo: ReciboMandado;
}

@Injectable()
export class PagamentoDaContaService {
  private readonly log = new Logger('ContaDoDiaPagamento');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
    @Optional() private readonly cloud?: WhatsappCloudService,
  ) {}

  // ── As conferências ────────────────────────────────────────────────────────────────────────────────────────────────

  /** O lançamento da chave (a repetição do mesmo botão — V149). */
  private async pelaChave(exec: any, tenantId: string, chave: string) {
    const [l] = linhas(
      await exec.execute(sql`
        select l.id::text as id, l.conta_id::text as conta_id, l.tipo, l.motivo, l.corrige_id::text as corrige_id,
               extract(epoch from l.pago_em) * 1000 as pago_ms, l.comprovante_sha256,
               extract(epoch from a.pago_em) * 1000 as corrigido_ms, a.comprovante_sha256 as corrigido_sha256
          from conta_do_dia_lancamento l
          left join conta_do_dia_lancamento a on a.id = l.corrige_id and a.tenant_id = l.tenant_id
         where l.tenant_id = ${tenantId}::uuid and l.chave = ${chave}::uuid`),
    );
    return l ?? null;
  }

  /** O 23505 da chave usada noutra conta ao mesmo tempo (a linha desta conta estava travada; a da outra, não): 409. */
  private async semDuplicar<T>(gravar: () => Promise<T>): Promise<T> {
    try {
      return await repetirNoImpasse(gravar);
    } catch (e: any) {
      if ((e?.code ?? e?.cause?.code) !== '23505') throw e;
      throw new ConflictException(/uq_conta_lancamento_pagamento/.test(String(e?.constraint ?? e?.cause?.constraint ?? e?.message)) ? JA_LANCADO : OUTROS_DADOS);
    }
  }

  // ── Lançar ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** POST /contas-do-dia/:id/pagamento — "Lançar e mandar o recibo". */
  async lancar(user: AuthUser, unidade: string | null, id: string, corpo: unknown, arquivo?: ArquivoRecebido): Promise<PagamentoLancado> {
    exigirQuemPaga(user);
    const d = lerPelaPorta(LancarPagamentoDto, corpo);
    const chave = d.chave.toLowerCase();
    const c0 = await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    const comprovante = lerComprovante(arquivo);
    if (!comprovante) throw new BadRequestException({ message: SEM_COMPROVANTE, code: 'CONTA_SEM_COMPROVANTE' });
    const pagoEm = await conferirQuandoPagou(this.db, c0, d.pagoEm);
    // A cifra (até 5 MB) fora da transação: a linha da conta não espera por ela.
    const comprovanteCifrado = cifrar(comprovante.bytes);

    const g = await this.semDuplicar(() =>
      this.db.transaction(async (tx: any) => {
        await travarConta(tx, user.tenantId, id);
        const c = await contaDaLeitura(tx, this.modulos, user, unidade, id);
        const ja = await this.pelaChave(tx, user.tenantId, chave);
        if (ja) {
          if (ja.conta_id !== c.id || ja.tipo !== 'pagamento' || Number(ja.pago_ms) !== pagoEm.getTime() || ja.comprovante_sha256 !== comprovante.sha256)
            throw new ConflictException(OUTROS_DADOS);
          return { c, repetido: true as const };
        }
        if (estaPaga(c.situacao)) throw new ConflictException(JA_LANCADO);
        if (c.situacao !== 'conferida')
          throw new ConflictException({ message: 'Confira a conta antes de lançar o pagamento.', code: 'CONTA_SEM_CONFERIR' });
        if (d.versaoVista !== c.versao || d.versaoVista !== c.conferidaVersao) throw new ConflictException(CONTA_MUDOU);
        const pix = await lerChavePix(tx, c);
        if (pix.recusa || !pix.mascara) throw new ConflictException({ message: pix.recusa, code: 'CONTA_SEM_CHAVE_PIX' });

        // A trava do mês da pessoa vem ANTES de somar o que já foi retido (V111): a transação ao mesmo tempo espera aqui e relê.
        const competencia = competenciaDoDia(dataNoFusoDaLoja(pagoEm, c.fuso));
        await tx.execute(sql`
          select pg_advisory_xact_lock(hashtextextended(${`conta-inss:${user.tenantId}:${c.colaboradorId}:${competencia}`}, 0))`);
        const previa = await previaDoPagamento(tx, c, competencia);
        // O mesmo mês e outro líquido que um desconto de vale explica: foi o vale do turno, marcado (ou o percentual mudado)
        // depois que a tela leu. Outro líquido que nenhum vale explica segue como antes da mig 600 (o 409 do INSS).
        const liquidoVisto = Number(d.liquidoVistoCentavos);
        if (previa.marcaDoMes === d.marcaDoMesVista && oValeExplicaADiferenca(previa, liquidoVisto))
          throw new ConflictException({ message: VALE_MUDOU, code: 'CONTA_VALE_MUDOU', previa: previaPublica(previa) });
        if (previa.marcaDoMes !== d.marcaDoMesVista || previa.liquidoCentavos !== liquidoVisto)
          throw new ConflictException({ message: inssMudou(c.nome, c.sexo, competencia), code: 'CONTA_INSS_MUDOU', previa: previaPublica(previa) });

        const recibo = await this.montarRecibo(tx, c, { inss: previa.inssCentavos, liquido: previa.liquidoCentavos }, pagoEm, pix.mascara);
        const nome = String(user.nome ?? '').trim() || null;
        const [l] = linhas(
          await tx.execute(sql`
            insert into conta_do_dia_lancamento (
              tenant_id, conta_id, tipo, chave, valor_centavos, pago_em, chave_pix_mascarada, comprovante_mime, comprovante_bytes,
              comprovante_sha256, comprovante_cifrado, recibo_arquivo, recibo_bytes, recibo_sha256, recibo_cifrado, recibo_envio,
              recibo_reservado_em, lancado_por, lancado_por_nome)
            values (
              ${user.tenantId}::uuid, ${c.id}::uuid, 'pagamento', ${chave}::uuid, ${previa.liquidoCentavos}::int,
              ${pagoEm.toISOString()}::timestamptz, ${pix.mascara}, ${comprovante.mime}, ${comprovante.bytes.length}::int,
              ${comprovante.sha256}, ${comprovanteCifrado}, ${recibo.arquivo}, ${recibo.bytes}::int, ${recibo.sha256},
              ${recibo.cifrado}, 'reservado', clock_timestamp(), ${user.colaboradorId ?? null}::uuid, ${nome})
            returning id::text as id, extract(epoch from lancado_em) * 1000 as lancado_ms`),
        );
        const [p] = linhas(
          await tx.execute(sql`
            update conta_do_dia
               set situacao = 'paga', paga_em = clock_timestamp(), competencia_inss = ${competencia}::date,
                   tabela_inss = ${String(previa.tabela.ano)}, bruto_mes_centavos = ${previa.brutoDoMesCentavos}::int,
                   inss_mes_centavos = ${previa.inssDoMesCentavos}::int, inss_retido_antes_centavos = ${previa.retidoAntesCentavos}::int,
                   inss_centavos = ${previa.inssCentavos}::int, liquido_centavos = ${previa.liquidoCentavos}::int,
                   ir_a_confirmar = ${previa.ir.aConfirmar}::boolean,
                   vale_centavos = ${previa.vale.valeCentavos}::int, vale_desconto_pct = ${previa.vale.percentual}::smallint,
                   vale_desconto_centavos = ${previa.vale.descontoCentavos}::int,
                   proxima_leitura_em = case when tipo = 'turno' then now() + interval '60 minutes' end
             where id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'conferida' and versao = ${d.versaoVista}
            returning id`),
        );
        if (!p) throw new ConflictException(CONTA_MUDOU);
        const lancadoEm = new Date(Number(l.lancado_ms));
        const evento = (tipo: string, detalhe: string) =>
          gravarEvento(tx, { tenantId: user.tenantId, contaId: c.id, tipo, quem: user.colaboradorId ?? null, quemNome: nome, detalhe });
        await evento('pagamento', eventoPagamento(previa.liquidoCentavos, quandoPagou(pagoEm, lancadoEm, c.fuso)));
        if (previa.ir.aConfirmar) await evento('ir_a_confirmar', previa.ir.texto);
        await this.auditar(tx, user, c, 'conta_do_dia.pagar', {
          convocacaoId: c.convocacaoId,
          valorCentavos: previa.liquidoCentavos,
          competencia,
          inssCentavos: previa.inssCentavos,
          valeDescontoCentavos: previa.vale.descontoCentavos,
        });
        return { c, repetido: false as const, lancamentoId: String(l.id), valor: previa.liquidoCentavos, codigo: await this.codigoNovo(tx, c) };
      }),
    );
    if (g.repetido) return this.repetida(g.c);
    const recibo = await mandarRecibo({ db: this.db, cloud: this.cloud, log: this.log }, g.c, g.lancamentoId, g.codigo);
    return { situacao: 'paga', pagoEm: pagoEm.toISOString(), valorCentavos: g.valor, repetido: false, recibo };
  }

  /** O recibo em PDF da conta com os valores do pagamento: gerado uma vez e guardado cifrado, como saiu. */
  private async montarRecibo(tx: any, c: ContaLida, v: { inss: number; liquido: number }, pagoEm: Date, chavePixMascarada: string) {
    const { loja, cnpj } = await lerEmpregador(tx, c.tenantId, c.unidadeId);
    const doc = contaDoRecibo(c, { loja, cnpj, inssCentavos: v.inss, liquidoCentavos: v.liquido });
    const pdf = await gerarReciboPdf(linhasDoRecibo(doc, { pagoEm, chavePixMascarada }, null));
    return { arquivo: nomeDoRecibo(c.data), bytes: pdf.length, sha256: sha256(pdf), cifrado: cifrar(pdf) };
  }

  /** Um código novo da página da pessoa (o recibo leva o link para confirmar). */
  private async codigoNovo(tx: any, c: ContaLida): Promise<string> {
    const codigos = await criarLinksDoTrabalhador(tx, { tenantId: c.tenantId, unidadeId: c.unidadeId, colaboradorIds: [c.colaboradorId] });
    return codigos.get(c.colaboradorId)!;
  }

  private async auditar(tx: any, user: AuthUser, c: ContaLida, acao: string, detalhe: Record<string, unknown>): Promise<void> {
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId: user.tenantId,
      unidadeId: c.unidadeId,
      atorId: user.colaboradorId ?? null,
      atorPerfil: user.categoria,
      tipo: 'pessoas',
      acao,
      entidadeTipo: 'conta_do_dia',
      entidadeId: c.id,
      detalhe,
      origem: 'web',
    });
  }

  /**
   * A resposta da repetição (V149): o que a 1ª gravou, sem mandar de novo (a entrega incerta nunca se repete sozinha — V142). Com
   * o recibo que não saiu, um link novo da página e o `wa.me` outra vez (o código não fica guardado).
   */
  private async repetida(c: ContaLida & { id: string }): Promise<PagamentoLancado> {
    const l = await lancamentoQueVale(this.db, c.tenantId, c.id);
    if (!l) throw new NotFoundException(NAO_ACHOU_A_CONTA);
    const saiu = l.reciboEnvio === 'enviado' || l.reciboEnvio === 'reservado';
    const envio = l.reciboEnvio === 'incerto' ? 'reservado' : l.reciboEnvio;
    let waMe: string | null = null;
    if (!saiu && envio !== 'reservado') {
      try {
        const { loja } = await lerEmpregador(this.db, c.tenantId, c.unidadeId);
        const m = mensagemComRecibo({
          telefone: c.telefone,
          codigo: await this.codigoNovo(this.db, c),
          texto: { loja, tipo: c.tipo, data: c.data, liquidoCentavos: l.valorCentavos, pagoEm: l.pagoEm, lancadoEm: l.lancadoEm, fuso: c.fuso },
          pdf: Buffer.alloc(0),
          arquivo: l.reciboArquivo,
        });
        waMe = linkWaMe(c.telefone, m.partes);
      } catch (e: any) {
        this.log.warn(`o wa.me do recibo repetido não foi montado: ${String(e?.code ?? e?.message ?? e).slice(0, 200)}`);
      }
    }
    return {
      situacao: c.situacao === 'recibo_confirmado' ? 'recibo_confirmado' : 'paga',
      pagoEm: l.pagoEm.toISOString(),
      valorCentavos: l.valorCentavos,
      repetido: true,
      recibo: { envio, motivo: motivoDoRecibo(envio, c.nome), waMe, enviadoEm: l.reciboEnviadoEm ? l.reciboEnviadoEm.toISOString() : null },
    };
  }

  // ── Corrigir ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * POST /contas-do-dia/:id/correcao (C:207): a hora do pagamento e/ou o comprovante, por OUTRO lançamento; o errado fica no
   * histórico. O valor não muda (é o líquido) nem o mês (o INSS dele já foi retido). O recibo sai de novo.
   */
  async corrigir(user: AuthUser, unidade: string | null, id: string, corpo: unknown, arquivo?: ArquivoRecebido): Promise<PagamentoLancado> {
    exigirQuemPaga(user);
    const d = lerPelaPorta(CorrigirLancamentoDto, corpo);
    const chave = d.chave.toLowerCase();
    const motivo = d.motivo.trim();
    if (motivo.length < 3) throw new BadRequestException({ message: 'motivo: escreva o motivo da correção (3 a 300 letras).', code: 'CORPO_INVALIDO' });
    const c0 = await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    const comprovante = lerComprovante(arquivo);
    const pedidoEm = d.pagoEm === undefined ? null : await conferirQuandoPagou(this.db, c0, d.pagoEm);
    const nadaMuda = () =>
      new BadRequestException({ message: 'Diga o que corrigir: a hora do pagamento ou o comprovante.', code: 'CONTA_NADA_A_CORRIGIR' });
    if (!pedidoEm && !comprovante) throw nadaMuda();
    const cifrado = comprovante ? cifrar(comprovante.bytes) : null;

    const g = await this.semDuplicar(() =>
      this.db.transaction(async (tx: any) => {
        await travarConta(tx, user.tenantId, id);
        const c = await contaDaLeitura(tx, this.modulos, user, unidade, id);
        const ja = await this.pelaChave(tx, user.tenantId, chave);
        if (ja) {
          // A mesma intenção: o lançamento corrigido, o motivo e cada coisa pedida (a que não veio tem de ser a que não mudou).
          const mesma =
            ja.conta_id === c.id &&
            ja.tipo === 'correcao' &&
            ja.corrige_id === d.lancamentoVistoId.toLowerCase() &&
            ja.motivo === motivo &&
            Number(ja.pago_ms) === (pedidoEm ? pedidoEm.getTime() : Number(ja.corrigido_ms)) &&
            ja.comprovante_sha256 === (comprovante ? comprovante.sha256 : ja.corrigido_sha256);
          if (!mesma) throw new ConflictException(OUTROS_DADOS);
          return { c, repetido: true as const };
        }
        const atual = estaPaga(c.situacao) ? await lancamentoQueVale(tx, user.tenantId, c.id) : null;
        if (!atual) throw new ConflictException({ message: 'Esta conta ainda não tem pagamento lançado.', code: 'CONTA_SEM_PAGAMENTO' });
        if (atual.id !== d.lancamentoVistoId.toLowerCase())
          throw new ConflictException({ message: 'O lançamento mudou: abra de novo.', code: 'CONTA_LANCAMENTO_MUDOU' });
        const pagoEm = pedidoEm ?? atual.pagoEm;
        const mudouHora = pagoEm.getTime() !== atual.pagoEm.getTime();
        const mudouArquivo = comprovante !== null && comprovante.sha256 !== atual.comprovante.sha256;
        if (!mudouHora && !mudouArquivo) throw nadaMuda();
        if (competenciaDoDia(dataNoFusoDaLoja(pagoEm, c.fuso)) !== c.competencia)
          throw new BadRequestException({ message: correcaoDeOutroMes(c.competencia!), code: 'CONTA_OUTRO_MES' });

        const recibo = await this.montarRecibo(tx, c, { inss: c.inssCentavos ?? 0, liquido: atual.valorCentavos }, pagoEm, atual.chavePixMascarada);
        const nome = String(user.nome ?? '').trim() || null;
        // O comprovante que não mudou é copiado do lançamento corrigido, no próprio banco.
        const [l] = linhas(
          await tx.execute(sql`
            insert into conta_do_dia_lancamento (
              tenant_id, conta_id, tipo, chave, corrige_id, valor_centavos, pago_em, forma, chave_pix_mascarada, comprovante_mime,
              comprovante_bytes, comprovante_sha256, comprovante_cifrado, motivo, recibo_arquivo, recibo_bytes, recibo_sha256,
              recibo_cifrado, recibo_envio, recibo_reservado_em, lancado_por, lancado_por_nome)
            select a.tenant_id, a.conta_id, 'correcao', ${chave}::uuid, a.id, a.valor_centavos, ${pagoEm.toISOString()}::timestamptz, a.forma,
                   a.chave_pix_mascarada, coalesce(${comprovante?.mime ?? null}, a.comprovante_mime),
                   coalesce(${comprovante?.bytes.length ?? null}::int, a.comprovante_bytes),
                   coalesce(${comprovante?.sha256 ?? null}, a.comprovante_sha256), coalesce(${cifrado}, a.comprovante_cifrado),
                   ${motivo}, ${recibo.arquivo}, ${recibo.bytes}::int, ${recibo.sha256}, ${recibo.cifrado}, 'reservado',
                   clock_timestamp(), ${user.colaboradorId ?? null}::uuid, ${nome}
              from conta_do_dia_lancamento a
             where a.id = ${atual.id}::uuid and a.tenant_id = ${user.tenantId}::uuid
            returning id::text as id`),
        );
        await gravarEvento(tx, {
          tenantId: user.tenantId,
          contaId: c.id,
          tipo: 'correcao',
          quem: user.colaboradorId ?? null,
          quemNome: nome,
          detalhe: eventoCorrecao({
            porNome: user.nome,
            de: mudouHora ? atual.pagoEm : null,
            para: mudouHora ? pagoEm : null,
            comprovante: mudouArquivo,
            motivo,
            fuso: c.fuso,
          }),
        });
        await this.auditar(tx, user, c, 'conta_do_dia.corrigir', {
          convocacaoId: c.convocacaoId,
          mudou: [...(mudouHora ? ['pagoEm'] : []), ...(mudouArquivo ? ['comprovante'] : [])],
        });
        return { c, repetido: false as const, lancamentoId: String(l.id), valor: atual.valorCentavos, pagoEm, codigo: await this.codigoNovo(tx, c) };
      }),
    );
    if (g.repetido) return this.repetida(g.c);
    const recibo = await mandarRecibo({ db: this.db, cloud: this.cloud, log: this.log }, g.c, g.lancamentoId, g.codigo);
    return {
      situacao: g.c.situacao === 'recibo_confirmado' ? 'recibo_confirmado' : 'paga',
      pagoEm: g.pagoEm.toISOString(),
      valorCentavos: g.valor,
      repetido: false,
      recibo,
    };
  }

  // ── O recibo e o comprovante ───────────────────────────────────────────────────────────────────────────────────────

  /** POST /contas-do-dia/:id/recibo/reenviar — "Mandar de novo": reserva a vez (V151) e manda o MESMO PDF, com um link novo. */
  async reenviar(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<{ recibo: ReciboMandado }> {
    exigirQuemPaga(user);
    exigirCorpoVazio(corpo);
    const c0 = await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    if (!estaPaga(c0.situacao)) throw new ConflictException(SEM_PAGAMENTO);
    const g = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await travarConta(tx, user.tenantId, id);
        const c = await contaDaLeitura(tx, this.modulos, user, unidade, id);
        const atual = await lancamentoQueVale(tx, user.tenantId, c.id);
        if (!atual) throw new ConflictException(SEM_PAGAMENTO);
        const [r] = linhas(
          await tx.execute(sql`
            update conta_do_dia_lancamento set recibo_envio = 'reservado', recibo_reservado_em = clock_timestamp()
             where id = ${atual.id}::uuid and tenant_id = ${user.tenantId}::uuid
               and (recibo_envio <> 'reservado' or recibo_reservado_em is null
                    or recibo_reservado_em < now() - make_interval(mins => ${RESERVA_DO_RECIBO_MIN}::int))
            returning id`),
        );
        if (!r) throw new ConflictException({ message: 'O recibo já está saindo. Espere um instante.', code: 'CONTA_RECIBO_SAINDO' });
        await this.auditar(tx, user, c, 'conta_do_dia.recibo_reenviar', { convocacaoId: c.convocacaoId });
        return { c, lancamentoId: atual.id, codigo: await this.codigoNovo(tx, c) };
      }),
    );
    return { recibo: await mandarRecibo({ db: this.db, cloud: this.cloud, log: this.log }, g.c, g.lancamentoId, g.codigo) };
  }

  /** GET /contas-do-dia/:id/recibo — os bytes guardados do recibo que vale. */
  async recibo(user: AuthUser, unidade: string | null, id: string): Promise<{ arquivo: string; mime: string; bytes: Buffer }> {
    exigirQuemPaga(user);
    const c = await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    const r = await reciboGuardado(this.db, c);
    if (!r) throw new NotFoundException('O recibo ainda não saiu.');
    return r;
  }

  /** GET /contas-do-dia/:id/comprovante — o comprovante do Pix do lançamento que vale. */
  async comprovante(user: AuthUser, unidade: string | null, id: string): Promise<{ arquivo: string; mime: string; bytes: Buffer }> {
    exigirQuemPaga(user);
    const c = await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    const [l] = estaPaga(c.situacao)
      ? linhas(
          await this.db.execute(sql`
            select comprovante_mime as mime, comprovante_cifrado as cifrado from conta_do_dia_lancamento
             where conta_id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid
             order by lancado_em desc, id desc limit 1`),
        )
      : [];
    if (!l) throw new NotFoundException('Esta conta ainda não tem comprovante.');
    const mime = String(l.mime);
    return { arquivo: nomeDoRecibo(c.data).replace(/^recibo/, 'comprovante').replace(/pdf$/, extensaoDo(mime)), mime, bytes: abrir(String(l.cifrado)) };
  }
}

function abrir(cifrado: string): Buffer {
  try {
    return decifrarBytes(cifrado);
  } catch {
    throw new ConflictException({ message: 'Não deu para abrir o arquivo guardado. Avise o suporte da DMS.', code: 'CONTA_ARQUIVO_NAO_ABRE' });
  }
}

/** O recibo guardado do lançamento que vale (a gaveta e a página da pessoa baixam o MESMO arquivo); nulo = ainda não pago. */
export async function reciboGuardado(exec: any, c: ContaLida): Promise<{ arquivo: string; mime: string; bytes: Buffer } | null> {
  if (!c.id || !estaPaga(c.situacao)) return null;
  const [l] = linhas(
    await exec.execute(sql`
      select recibo_arquivo as arquivo, recibo_cifrado as cifrado from conta_do_dia_lancamento
       where conta_id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid
       order by lancado_em desc, id desc limit 1`),
  );
  return l ? { arquivo: String(l.arquivo), mime: 'application/pdf', bytes: abrir(String(l.cifrado)) } : null;
}
