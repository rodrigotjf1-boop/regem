import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { marcaDoMandado } from '../mister/mister-avisos-fiscal';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { FiscalConferenciaContadorService } from './fiscal-conferencia-contador.service';
import { FiscalConferenciaDentroForaService } from './fiscal-conferencia-dentro-fora.service';
import {
  conflito, empresaEContador, exigirDisponivel, exigirPresidente, naoAchei, naVezDaEmpresa, type Contador,
} from './fiscal-conferencia.comum';
import { anotar, emOrdemDeId, loteDaChave, type Visto } from './fiscal-conferencia.gravacao';
import { lerConferencia, type ProdutoConferido } from './fiscal-conferencia.leitura';
import { planilhaDoContador, type Anexo } from './fiscal-conferencia.planilha';
import { lerPropostaAutorizada } from './fiscal-conferencia.proposta';
import { FiscalConferenciaService } from './fiscal-conferencia.service';
import {
  aPerguntar, comoChamar, envioDaBebida, envioDaConta, envioDaLista, envioDoLembrete, listasEsperando, nadaAPerguntar, type AssuntoAoContador,
  type MensagemPronta, type ParaQuem,
} from './fiscal-conferencia.telas';
import { CADASTRO_DO_CONTADOR, comMaiuscula, deFora } from './fiscal-conferencia.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que mandar. `ids`: só estes produtos (sem eles, todos os que têm o que perguntar). `listaId`: a lista do lembrete (sem ela, a mais antiga). */
export type PedidoDeEnvio = { assunto: AssuntoAoContador; unidade?: string | null; ids?: string[] | null; listaId?: string | null };

/** A mensagem pronta, com tudo o que a proposta guarda e a pessoa vê antes de mandar. */
export type EnvioPronto = {
  assunto: AssuntoAoContador;
  contador: { nome: string; chamado: string; final: string };
  texto: string;
  unidade: string | null;
  /** Os produtos da lista, ou os que faltam no lembrete, cada um como está agora. */
  itens: Visto[];
  listaId: string | null;
  /** "a planilha com 9 produtos: …": o que vai junto, em palavras. */
  vaiJunto: string;
};

const vistos = (l: ProdutoConferido[]): Visto[] => emOrdemDeId(l.map(({ id, versao }) => ({ id, versao })));
const mesmos = (a: readonly Visto[], b: readonly Visto[]): boolean => JSON.stringify(emOrdemDeId(a)) === JSON.stringify(emOrdemDeId(b));
const finalDo = (whatsapp: string): string => whatsapp.slice(-4);

/**
 * O ENVIO AO CONTADOR PELO MISTER (fase FR4, FR-5). A mensagem é montada e mostrada antes; só sai depois do toque do presidente, pelo
 * WhatsApp da loja, no mesmo caminho do fechamento do ponto (`enviarDocumento`), para o contador que a pergunta mostrou. Pela tela é outro
 * caminho: lá quem manda é a própria pessoa (`FiscalConferenciaContadorService`).
 */
@Injectable()
export class FiscalConferenciaEnvioService {
  private readonly logger = new Logger('FiscalConferencia');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly contador: FiscalConferenciaContadorService,
    private readonly telas: FiscalConferenciaService,
    private readonly conta: FiscalConferenciaDentroForaService,
    private readonly whatsapp: WhatsappService,
  ) {}

  // ─── A mensagem, antes de mandar ───────────────────────────────────────────────────────────────────────────────────────

  /** Monta a mensagem e diz para quem vai. Não manda e não grava. */
  async preparar(u: AuthUser, pedido: PedidoDeEnvio, agora = new Date()): Promise<EnvioPronto> {
    exigirDisponivel();
    exigirPresidente(u);
    const { empresa, contador } = await empresaEContador(this.db, u.tenantId);
    if (!contador) throw conflito(`Não há contador cadastrado. Cadastre em ${CADASTRO_DO_CONTADOR.texto}.`, 'SEM_CONTADOR');
    const chamado = comoChamar(contador.nome) ?? contador.nome;
    if (!contador.whatsapp)
      throw conflito(`Falta o WhatsApp de ${deFora(chamado)} no cadastro do contador, em ${CADASTRO_DO_CONTADOR.texto}.`, 'SEM_WHATSAPP');
    const para: ParaQuem = { empresa: deFora(empresa), contador: { nome: deFora(contador.nome) } };
    const pronto = await this.montar(u, pedido, para, agora);
    return {
      assunto: pedido.assunto, contador: { nome: contador.nome, chamado, final: finalDo(contador.whatsapp) },
      unidade: pedido.unidade ?? null, itens: [], listaId: null, ...pronto,
    };
  }

  private async montar(
    u: AuthUser, pedido: PedidoDeEnvio, para: ParaQuem, agora: Date,
  ): Promise<MensagemPronta & Partial<Pick<EnvioPronto, 'itens' | 'listaId'>>> {
    const unidade = pedido.unidade ?? null;
    switch (pedido.assunto) {
      case 'lista': {
        const produtos = await this.aPerguntar(u.tenantId, pedido.ids ?? null, agora);
        return { ...envioDaLista(para, produtos.map((p) => deFora(p.nome))), itens: vistos(produtos) };
      }
      case 'lembrete': {
        const { hoje, lista } = await this.listaDoLembrete(u.tenantId, pedido.listaId ?? null, agora);
        const pronta = envioDoLembrete(para, { dia: lista.dia, faltam: lista.faltam.map((p) => deFora(p.nome)) }, hoje);
        return { ...pronta, itens: vistos(lista.faltam), listaId: lista.id };
      }
      case 'bebida': {
        const b = await this.telas.bebidas(u, unidade, agora);
        if (!b.aplica) throw conflito(b.motivo, 'NAO_SE_APLICA');
        if (!b.itens.length) throw naoAchei('Nenhuma bebida vendida no período.', 'SEM_BEBIDA_VENDIDA');
        return envioDaBebida(para, b);
      }
      case 'conta': {
        const c = await this.conta.ler(u, unidade, agora);
        if (c.situacao !== 'pronta') throw conflito(`${c.titulo}. ${c.texto}`, 'SEM_CONTA');
        return envioDaConta(c);
      }
    }
  }

  /** Os produtos da lista, como estão agora. */
  private async aPerguntar(tenantId: string, ids: string[] | null, agora: Date): Promise<ProdutoConferido[]> {
    const { produtos } = await lerConferencia(this.db, tenantId, agora, ids ? { ids } : {});
    const vao = aPerguntar(produtos, !!ids);
    if (!vao.length) throw conflito(nadaAPerguntar(!!ids), 'NADA_A_PERGUNTAR');
    return vao;
  }

  private async listaDoLembrete(tenantId: string, id: string | null, agora: Date) {
    const lida = await lerConferencia(this.db, tenantId, agora);
    const listas = listasEsperando(lida.produtos);
    const lista = id ? listas.find((l) => l.id === id) : listas[0];
    if (!lista)
      throw conflito(id ? 'Esta lista já foi respondida, ou os produtos dela mudaram.' : 'Nenhuma lista espera a resposta do contador.', 'LISTA_RESPONDIDA');
    return { hoje: lida.hoje, lista };
  }

  // ─── O toque em "Mandar" ───────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Manda o que a proposta mostrou, e só isso: o texto palavra por palavra, os produtos como estavam, o contador com aquele número (V125,
   * V130). A mensagem sai fora de qualquer transação (V167) e só depois a conferência anota.
   */
  async mandarPelaProposta(u: AuthUser, propostaId: string, agora = new Date()): Promise<{ ok: true; repetido: boolean; mensagem: string }> {
    exigirDisponivel();
    exigirPresidente(u);
    const { id, parametros } = await lerPropostaAutorizada(this.db, u, propostaId, ['mandar_ao_contador']);
    const p = parametros as EnvioPronto;
    const pedido = { por: 'whatsapp', itens: emOrdemDeId(p.itens) };
    if (p.assunto === 'lista' && (await loteDaChave(this.db, u.tenantId, 'contador', id, pedido)))
      return { ok: true, repetido: true, mensagem: 'Esta mensagem já tinha ido.' };

    const { contador } = await empresaEContador(this.db, u.tenantId);
    if (!contador?.whatsapp || contador.nome !== p.contador.nome || finalDo(contador.whatsapp) !== p.contador.final)
      throw conflito('O contador do cadastro mudou depois da pergunta. Nada foi mandado: me peça de novo e eu mostro para quem vai.', 'CONTADOR_MUDOU');
    const { anexo, produtos } = await this.anexo(u, p, agora);
    await this.entregar(u.tenantId, { ...contador, whatsapp: contador.whatsapp }, anexo, p.texto);

    const chamado = deFora(p.contador.chamado);
    try {
      await this.registrar(u, id, p, pedido, contador.nome, produtos, agora);
    } catch (e: any) {
      this.logger.error(`a mensagem da proposta ${id} foi ao contador e a conferência não anotou — ${e?.message ?? e}`, e?.stack);
      return {
        ok: true, repetido: false,
        mensagem: `Mandei para ${chamado}, mas não consegui anotar na conferência. Não mande de novo: a mensagem já foi.`,
      };
    }
    return {
      ok: true, repetido: false,
      mensagem:
        p.assunto === 'lista'
          ? `Mandei para ${chamado}. Quando a resposta chegar, marque em Financeiro › Notas fiscais › Conferência.`
          : `Mandei para ${chamado}.`,
    };
  }

  /** O que vai junto, refeito agora. Na lista e no lembrete, só se os produtos são os que a pessoa viu. */
  private async anexo(u: AuthUser, p: EnvioPronto, agora: Date): Promise<{ anexo: Anexo; produtos: ProdutoConferido[] }> {
    switch (p.assunto) {
      case 'lista': {
        const { lida, produtos } = await this.contador.lerParaMandar(this.db, u.tenantId, p.itens, agora);
        return { anexo: await planilhaDoContador(produtos.map((x) => ({ ...x, proposta: x.achados })), lida.hoje), produtos };
      }
      case 'lembrete': {
        const { lista } = await this.listaDoLembrete(u.tenantId, p.listaId, agora);
        if (!mesmos(vistos(lista.faltam), p.itens))
          throw conflito('O contador já respondeu uma parte desta lista. Nada foi mandado: me peça de novo e eu mostro o que falta.', 'LISTA_RESPONDIDA');
        return { anexo: await this.contador.planilhaDaLista(u, lista.id), produtos: [] };
      }
      case 'bebida':
        return { anexo: await this.telas.planilhaDasBebidas(u, p.unidade, agora), produtos: [] };
      case 'conta':
        return { anexo: await this.conta.planilha(u, p.unidade, agora), produtos: [] };
    }
  }

  /** Um envio só. O que a pessoa lê diz se a mensagem não foi, ou se não dá para saber (V142); o detalhe técnico fica no log, sem o número. */
  private async entregar(tenantId: string, contador: Contador & { whatsapp: string }, anexo: Anexo, texto: string): Promise<void> {
    try {
      await this.whatsapp.enviarDocumento(tenantId, contador.whatsapp, anexo.bytes.toString('base64'), anexo.arquivo, texto, anexo.mime);
    } catch (e: any) {
      const motivo = String(e?.response?.message ?? e?.message ?? e);
      this.logger.warn(`a mensagem ao contador não foi — ${motivo.replace(/\d{8,}/g, '(número)').slice(0, 240)}`);
      if (e instanceof NotFoundException)
        throw conflito('O WhatsApp da loja não está ligado ao Regem. Nada foi mandado: ligue em Delivery › WhatsApp e me peça de novo.', 'LOJA_SEM_WHATSAPP');
      if (/número inválido|"exists"\s*:\s*false/i.test(motivo))
        throw conflito(
          `O número do contador, com final ${finalDo(contador.whatsapp)}, não existe no WhatsApp. Nada foi mandado: confira em ${CADASTRO_DO_CONTADOR.texto}.`,
          'NUMERO_DO_CONTADOR',
        );
      if (/\((sem resposta|408|499|502|503|504)\)/.test(motivo))
        throw conflito('O WhatsApp da loja não respondeu, e não sei se a mensagem foi. Confira na conversa com o contador antes de mandar de novo.', 'ENVIO_INCERTO');
      throw conflito(
        'O WhatsApp da loja recusou a mensagem. Nada foi mandado: confira em Delivery › WhatsApp se ele está ligado, ou mande por Financeiro › Notas fiscais › Conferência.',
        'ENVIO_FALHOU',
      );
    }
  }

  /** A mensagem foi: a lista fica com o contador; a pergunta, a conta e o lembrete deixam a marca que cala o aviso deles. */
  private async registrar(
    u: AuthUser, id: string, p: EnvioPronto, pedido: unknown, contador: string, mandados: ProdutoConferido[], agora: Date,
  ): Promise<void> {
    await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      if (p.assunto === 'lista') {
        // O que mudou enquanto a mensagem saía não fica "com o contador": volta à lista como está agora.
        const eram = new Map(mandados.map((x) => [x.id, x]));
        const { produtos } = await lerConferencia(tx, u.tenantId, agora, { ids: [...eram.keys()] });
        const iguais = produtos.filter((x) => eram.get(x.id)?.versao === x.versao && eram.get(x.id)?.ordem === x.ordem);
        if (iguais.length) {
          await this.contador.registrarOEnvio(tx, u, { chave: id, pedido, por: 'whatsapp', mensagem: p.texto, contador, produtos: iguais, proposta: id });
          return;
        }
      } else {
        const marca = marcaDoMandado(p.assunto, p.listaId);
        await tx.execute(sql`
          insert into mister_aviso (tenant_id, tipo, chave, situacao, titulo, dados, resolvido_em)
          values (${u.tenantId}::uuid, ${marca.tipo}, ${marca.chave}, 'resolvido', ${comMaiuscula(`${p.assunto} mandado ao contador`)},
                  ${JSON.stringify({ mandado: true, proposta: id, por: u.colaboradorId })}::jsonb, clock_timestamp())`);
      }
      await anotar(this.auditoria, tx, u, 'mandou_ao_contador', { por: 'whatsapp', assunto: p.assunto, contador, proposta: id });
    });
  }
}
