import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { diasEntre } from '../../common/regras-escala';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { cortar, documentoDaEmpresa, exigirPresidente, quemFaz, recusar } from '../contas-a-pagar/contas.comum';
import { PinDasContasService } from '../contas-a-pagar/pin-das-contas.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { anotarNaAgenda, exigirAgenda, nomeDeQuem } from './agenda.comum';
import { BaseDaAgenda } from './base-da-agenda.service';
import { acabouDeMandar, exigirContatoDeAntes, lerContador, linkParaPerguntar, paraQuemVai, type ParaQuemVai } from './contador-e-mes';
import { diaEscrito } from './datas-das-obrigacoes';
import { BaixaDto, FolhaDto, PerguntarDto, ReciboDto, VersaoDto } from './dto/agenda-obrigacoes.dto';
import { exigirAcao, exigirVersao, GravacaoDaAgenda, travar, type SaidaDaAgenda } from './gravacao-da-agenda.service';
import type { Obrigacao } from './obrigacao-da-agenda';

/** O dia de um pagamento ou de um recibo: até hoje, e não de outro ano. */
const LONGE_DO_VENCIMENTO = 120;
function exigirDiaQueJaPassou(dia: string, o: Obrigacao): void {
  if (dia > o.hoje) recusar(`O dia ${diaEscrito(dia)} ainda não chegou.`, 'DIA_INVALIDO');
  if (diasEntre(dia, o.vence) > LONGE_DO_VENCIMENTO) recusar(`O dia ${diaEscrito(dia)} de ${dia.slice(0, 4)} está longe do vencimento. Confira o dia e o ano.`, 'DIA_INVALIDO');
}

/** A baixa sem o valor: o da folha, ou o da guia que bate com a agenda. O estimado e o da guia segurada nunca viram "o que foi pago". */
const valorSabido = (o: Obrigacao): number | null => (o.valorDe === 'folha' || (o.valorDe === 'guia' && o.parada === 'para_lancar') ? o.valorCentavos : null);

/**
 * O que o presidente grava numa obrigação: o total da folha que o contador mandou, a baixa do que não passa por Contas a pagar, o recibo
 * da declaração e a pergunta ao contador. A guia tem o serviço dela. Nada aqui paga, transmite ou manda mensagem: a pergunta sai do
 * WhatsApp da pessoa, com o texto que ela leu.
 */
@Injectable()
export class AgendaObrigacoesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
    private readonly gravacao: GravacaoDaAgenda,
    private readonly pin: PinDasContasService,
  ) {}

  /** Que PIN o presidente digita aqui, com a frase secreta dele: a prova de que a tela é do Regem. */
  paginaDoPin(user: AuthUser) {
    exigirAgenda();
    exigirPresidente(user);
    return this.pin.pagina(user);
  }

  /** O total da folha: o que a loja paga (o líquido) e a folha bruta, de onde saem o FGTS e o 13º. Ausente fica como está; nulo tira. */
  async informarFolha(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<SaidaDaAgenda> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(FolhaDto, corpo);
    if (d.liquidaCentavos === undefined && d.brutaCentavos === undefined) recusar('Informe o total da folha.', 'CORPO_INVALIDO');
    const quem = quemFaz(user);
    const antes = (o: Obrigacao) => ({ liquida: o.linha?.valorCentavos ?? null, bruta: o.linha?.brutaCentavos ?? null });
    const depoisDela = (o: Obrigacao) => {
      const a = antes(o);
      return { liquida: d.liquidaCentavos === undefined ? a.liquida : d.liquidaCentavos, bruta: d.brutaCentavos === undefined ? a.bruta : d.brutaCentavos };
    };
    return this.gravacao.mexer(user, unidade, id, {
      jaEsta: (o) => antes(o).liquida === depoisDela(o).liquida && antes(o).bruta === depoisDela(o).bruta,
      pode: (o) => {
        exigirAcao(o, 'informar_folha');
        exigirVersao(o, d.versao);
        const { liquida, bruta } = depoisDela(o);
        if (o.tipo !== 'salario' && bruta !== null) recusar('No 13º, informe só o total a pagar.', 'SO_O_TOTAL');
        if (liquida !== null && bruta !== null && liquida > bruta) recusar('O que a loja paga não pode passar da folha bruta. Confira os dois valores.', 'FOLHA_NAO_FECHA');
      },
      gravar: async (tx, o, depois) => {
        const { liquida, bruta } = depoisDela(o);
        const tem = liquida !== null || bruta !== null;
        await tx.execute(sql`
          update obrigacao set valor_centavos = ${liquida}::bigint, bruta_centavos = ${bruta}::bigint, valor_em = case when ${tem}::boolean then clock_timestamp() end,
                 valor_por = case when ${tem}::boolean then ${quem.colaboradorId}::uuid end, valor_por_nome = case when ${tem}::boolean then ${nomeDeQuem(quem)} end,
                 updated_at = clock_timestamp()
           where id = ${o.linha.id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
        await anotarNaAgenda(tx, quem, 'folha', { obrigacaoId: o.linha.id, detalhe: { liquidaCentavos: liquida, brutaCentavos: bruta } });
        depois(() => this.gravacao.auditar(quem, 'folha', { obrigacao: o }));
      },
    });
  }

  /** "Dar baixa com o PIN" (AO-6): o presidente declara que pagou. Só do que não está em Contas a pagar: a guia lançada tem a baixa lá. */
  async darBaixa(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<SaidaDaAgenda> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(BaixaDto, corpo);
    const quem = quemFaz(user);
    const foto = documentoDaEmpresa(d.comprovanteRef, quem.tenantId);
    return this.gravacao.mexer(user, unidade, id, {
      jaEsta: ({ linha }) =>
        linha?.pagaEm === d.pagoEm && (d.valorCentavos === undefined || linha.pagaCentavos === d.valorCentavos) && (foto === null || linha.comprovanteRef === foto),
      pode: (o) => {
        exigirAcao(o, 'dar_baixa');
        exigirVersao(o, d.versao);
        exigirDiaQueJaPassou(d.pagoEm, o);
      },
      antes: (o) => this.pin.conferir(user, `obrigacao:${o.id}`, d.pin, ['presidente'], o.lojaId),
      gravar: async (tx, o, depois) => {
        const valor = d.valorCentavos ?? valorSabido(o);
        await tx.execute(sql`
          update obrigacao set paga_em = ${d.pagoEm}::date, paga_centavos = ${valor}::bigint, comprovante_ref = ${foto}, baixa_em = clock_timestamp(),
                 baixa_por = ${quem.colaboradorId}::uuid, baixa_por_nome = ${nomeDeQuem(quem)}, updated_at = clock_timestamp()
           where id = ${o.linha.id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
        await anotarNaAgenda(tx, quem, 'baixa', { obrigacaoId: o.linha.id, detalhe: { pagoEm: d.pagoEm, valorCentavos: valor } });
        depois(() => this.gravacao.auditar(quem, 'baixa_com_pin', { obrigacao: o, detalhe: { pagoEm: d.pagoEm } }));
      },
    });
  }

  /** Sem PIN: nada sai da empresa, e a obrigação volta a cobrar. */
  async desfazerBaixa(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<SaidaDaAgenda> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(VersaoDto, corpo);
    const quem = quemFaz(user);
    return this.gravacao.mexer(user, unidade, id, {
      jaEsta: (o) => !o.linha?.pagaEm && o.situacao !== 'paga',
      pode: (o) => {
        exigirAcao(o, 'desfazer_baixa');
        exigirVersao(o, d.versao);
      },
      gravar: async (tx, o, depois) => {
        await tx.execute(sql`
          update obrigacao set paga_em = null, paga_centavos = null, comprovante_ref = null, baixa_em = null, baixa_por = null, baixa_por_nome = null, updated_at = clock_timestamp()
           where id = ${o.linha.id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
        await anotarNaAgenda(tx, quem, 'baixa_desfeita', { obrigacaoId: o.linha.id });
        depois(() => this.gravacao.auditar(quem, 'baixa_desfeita', { obrigacao: o, detalhe: { pagoEm: o.linha.pagaEm } }));
      },
    });
  }

  /** "Juntar o recibo": o contador entregou a declaração, e a prova é o número ou a foto do recibo dela. O Regem anota; nunca transmite. */
  async juntarRecibo(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<SaidaDaAgenda> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(ReciboDto, corpo);
    const quem = quemFaz(user);
    const foto = documentoDaEmpresa(d.reciboRef, quem.tenantId);
    const recibo = cortar(d.recibo, 60) || null;
    if (!recibo && !foto) recusar('Falta o recibo: escreva o número dele ou junte a foto.', 'FALTA_O_RECIBO');
    return this.gravacao.mexer(user, unidade, id, {
      jaEsta: ({ linha }) => linha?.entregueEm === d.entregueEm && (recibo === null || linha.recibo === recibo) && (foto === null || linha.reciboRef === foto),
      pode: (o) => {
        exigirAcao(o, 'juntar_recibo');
        exigirVersao(o, d.versao);
        exigirDiaQueJaPassou(d.entregueEm, o);
      },
      gravar: async (tx, o, depois) => {
        await tx.execute(sql`
          update obrigacao set entregue_em = ${d.entregueEm}::date, recibo = ${recibo}, recibo_ref = ${foto}, recibo_em = clock_timestamp(),
                 recibo_por = ${quem.colaboradorId}::uuid, recibo_por_nome = ${nomeDeQuem(quem)}, updated_at = clock_timestamp()
           where id = ${o.linha.id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
        await anotarNaAgenda(tx, quem, 'recibo', { obrigacaoId: o.linha.id, detalhe: { entregueEm: d.entregueEm } });
        depois(() => this.gravacao.auditar(quem, 'recibo', { obrigacao: o, detalhe: { entregueEm: d.entregueEm } }));
      },
    });
  }

  async desfazerRecibo(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<SaidaDaAgenda> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(VersaoDto, corpo);
    const quem = quemFaz(user);
    return this.gravacao.mexer(user, unidade, id, {
      jaEsta: (o) => !o.linha?.entregueEm,
      pode: (o) => {
        exigirAcao(o, 'desfazer_recibo');
        exigirVersao(o, d.versao);
      },
      gravar: async (tx, o, depois) => {
        await tx.execute(sql`
          update obrigacao set entregue_em = null, recibo = null, recibo_ref = null, recibo_em = null, recibo_por = null, recibo_por_nome = null, updated_at = clock_timestamp()
           where id = ${o.linha.id}::uuid and tenant_id = ${quem.tenantId}::uuid`);
        await anotarNaAgenda(tx, quem, 'recibo_desfeito', { obrigacaoId: o.linha.id });
        depois(() => this.gravacao.auditar(quem, 'recibo_desfeito', { obrigacao: o, detalhe: { entregueEm: o.linha.entregueEm } }));
      },
    });
  }

  /**
   * "Perguntar ao contador" (AO-4): devolve o WhatsApp aberto com o texto que a pessoa leu e mudou; quem manda é ela. O contato que mudou
   * fora daqui depois de confirmado não recebe nada até o presidente confirmar de novo.
   */
  async perguntar(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<SaidaDaAgenda & ParaQuemVai & { link: string }> {
    exigirAgenda();
    exigirPresidente(user);
    const d = lerPelaPorta(PerguntarDto, corpo);
    const texto = d.texto.trim();
    if (!texto) recusar('Escreva a pergunta.', 'CORPO_INVALIDO');
    const quem = quemFaz(user);
    const { v, o } = await this.base.achar(user, unidade, id);
    exigirAcao(o, 'perguntar');
    const contador = await lerContador(this.db, quem.tenantId);
    const vai = paraQuemVai(contador, v.ajuste.contador);
    exigirContatoDeAntes(vai.contato);
    const repetido = await this.gravacao.naVez(quem.tenantId, async (tx) => {
      const { linha } = await travar(tx, quem.tenantId, o);
      if (await acabouDeMandar(tx, quem, { obrigacaoId: linha.id })) return true;
      await anotarNaAgenda(tx, quem, 'perguntou', { obrigacaoId: linha.id });
      return false;
    });
    return { ...(await this.gravacao.saida(user, unidade, id, repetido)), ...vai, link: linkParaPerguntar(contador, texto) };
  }
}
