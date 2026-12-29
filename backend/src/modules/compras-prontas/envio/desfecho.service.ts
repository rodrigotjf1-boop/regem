import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { feriadosDaLoja } from '../../../common/dia-util';
import { falhaQueChegouAntes } from '../../../common/resposta-do-fornecedor';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { ComprasService } from '../../compras/compras.service';
import { feriadosNacionais, somarDias } from '../../perfil-cliente/calendario-regra';
import { lerAjuste } from '../compras-ajustes.service';
import { agoraNaLoja, instanteNaLoja, naVezDaLoja, semOsDados, type Executor, type Loja } from '../compras-prontas.comum';
import { cobrancaSaiu } from '../entregas/diferencas.banco';
import { marcasDoPedido, oQueVai, virarPedido } from '../pedido-que-vai';
import { fecharRascunhos, lerRascunhos } from '../rascunhos.banco';
import { responderAte, type ResponderEm, type SituacaoGravada } from './envio';
import { concluir, lerEnvio, terminar, type EnvioLido } from './envio.banco';
import { FOI_SEM_PEDIDO, SAIU_SEM_ANOTAR } from './envio.textos';
import type { Entregue } from './entrega.service';

/** Até quando esperar a resposta do fornecedor, no relógio da loja e fora dos feriados do país e dos que ela marcou. */
async function esperarAte(ex: Executor, tenantId: string, loja: Loja, em: ResponderEm, agora: Date): Promise<Date> {
  const mandou = agoraNaLoja(loja.fuso, agora);
  const ano = Number(mandou.dia.slice(0, 4));
  const feriados = new Set([
    ...[...feriadosNacionais(ano), ...feriadosNacionais(ano + 1)].map((f) => f.dia),
    ...(await feriadosDaLoja(ex, tenantId, loja.id, mandou.dia, somarDias(mandou.dia, 40))),
  ]);
  const ate = responderAte(mandou, em, feriados);
  return instanteNaLoja(ate.dia, ate.hora, loja.fuso);
}

/**
 * NO QUE DEU CADA ENVIO, e o que vem com isso: a mensagem que foi fecha o rascunho, e o pedido nasce em Estoque › Pedidos, já como enviado.
 * O mesmo caminho para quem acabou de mandar, para quem conferiu depois com o fornecedor e para a rotina que completa o que ficou no meio.
 */
@Injectable()
export class DesfechoService {
  private readonly log = new Logger('EnvioAoFornecedor');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly compras: ComprasService,
  ) {}

  /** Só anda o envio que ainda está `de` (uma destas situações): o primeiro desfecho vale. `inteiro` falso: só no que deu, sem o pedido. */
  async gravar(
    tenantId: string, loja: Loja, id: string, d: Entregue, de: readonly SituacaoGravada[], agora: Date, inteiro = true,
  ): Promise<{ andou: boolean; avisos: string[] }> {
    const r = await naVezDaLoja(this.db, loja.id, (tx) => this.gravarNaVez(tx, tenantId, loja, id, d, de, agora, inteiro));
    if (r.andou && d.situacao === 'mandado') await this.depois(tenantId, id);
    return r;
  }

  /**
   * Para quem acabou de mandar. Nunca lança: a mensagem já foi, ou não, e é isso que a pessoa precisa saber. Se o desfecho inteiro não entra
   * no banco, entra só no que deu, e a rotina completa o pedido.
   */
  async aoMandar(tenantId: string, loja: Loja, id: string, d: Entregue, agora: Date): Promise<string[]> {
    for (const inteiro of [true, false]) {
      try {
        return (await this.gravar(tenantId, loja, id, d, ['mandando'], agora, inteiro)).avisos;
      } catch (erro) {
        this.log.error(`o desfecho da mensagem ${id} não entrou${inteiro ? ' inteiro' : ''}: ${semOsDados(erro)}`);
      }
    }
    return d.situacao === 'mandado' ? [SAIU_SEM_ANOTAR] : [];
  }

  /** A rotina: a mensagem foi, e o pedido não chegou a nascer, ou nasceu e não ficou como enviado. */
  async completar(tenantId: string, loja: Loja, id: string, agora: Date): Promise<void> {
    await naVezDaLoja(this.db, loja.id, async (tx) => {
      const e = await lerEnvio(tx, tenantId, id, true);
      if (e?.situacao === 'mandado' && e.porFechar) await this.fechar(tx, tenantId, loja, e, agora);
    });
    await this.marcar(tenantId, id);
  }

  private async gravarNaVez(
    tx: Executor, tenantId: string, loja: Loja, id: string, d: Entregue, de: readonly SituacaoGravada[], agora: Date, inteiro: boolean,
  ): Promise<{ andou: boolean; avisos: string[] }> {
    if (d.situacao !== 'mandado') return { andou: await terminar(tx, tenantId, id, d, de, agora), avisos: [] };
    const { responderEm } = await lerAjuste(tx, tenantId);
    const ate = await esperarAte(tx, tenantId, loja, responderEm, agora);
    if (!(await terminar(tx, tenantId, id, { ...d, responderAte: ate }, de, agora))) return { andou: false, avisos: [] };
    const e = inteiro ? await lerEnvio(tx, tenantId, id) : null;
    return { andou: true, avisos: e?.porFechar && !(await this.fechar(tx, tenantId, loja, e, agora)) ? [FOI_SEM_PEDIDO] : [] };
  }

  /** O rascunho se fecha, e o pedido nasce dele. Falso: um produto saiu do cadastro depois de a mensagem ir, e não há pedido a criar. */
  private async fechar(tx: Executor, tenantId: string, loja: Loja, e: EnvioLido, agora: Date): Promise<boolean> {
    const [r] = e.tipo === 'pedido' ? await lerRascunhos(tx, tenantId, [loja], e.rascunhoId, true) : [];
    if (r) {
      try {
        await virarPedido(tx, this.compras, tenantId, loja, r, marcasDoPedido(oQueVai(r), []).marcas, 'enviado', agora, e.quem);
        return true;
      } catch (erro) {
        if (!(erro instanceof BadRequestException)) throw erro;
        this.log.warn(`o pedido da mensagem ${e.id} não nasceu: ${String(erro.message).slice(0, 160)}`);
      }
    }
    await fecharRascunhos(tx, tenantId, [{ id: e.rascunhoId, situacao: 'enviado' }], agora, e.quem);
    if (e.tipo === 'cobranca') await cobrancaSaiu(tx, tenantId, e.rascunhoId, agora);
    return e.tipo !== 'pedido';
  }

  /** Depois do commit: Estoque › Pedidos mostra o pedido como enviado. Não deu agora, a rotina repete. */
  private async depois(tenantId: string, id: string): Promise<void> {
    try {
      await this.marcar(tenantId, id);
      await falhaQueChegouAntes(this.db, tenantId, id);
    } catch (erro) {
      this.log.warn(`o pedido da mensagem ${id} ainda não ficou como enviado: ${semOsDados(erro)}`);
    }
  }

  /** Pelo mesmo caminho do "marquei como enviado" de sempre. Com isso, não falta mais nada a este envio. */
  private async marcar(tenantId: string, id: string): Promise<void> {
    const e = await lerEnvio(this.db, tenantId, id);
    if (e?.situacao !== 'mandado' || e.porFechar) return;
    if (e.listaId) {
      try {
        await this.compras.marcarEnviado(tenantId, e.listaId, e.canal, null, e.quem.id);
      } catch (erro) {
        // O pedido já foi recebido, ou alguém o excluiu: não há mais o que marcar.
        if (!(erro instanceof NotFoundException || erro instanceof BadRequestException)) throw erro;
      }
    }
    await concluir(this.db, tenantId, id);
  }
}
