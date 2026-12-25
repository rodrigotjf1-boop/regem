import { isDeepStrictEqual } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { mesmosCodigos, type Codigos } from '../../common/codigos-fiscais';
import { dataNoFuso, FUSO_OPERACAO } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import {
  lerDiaDaResposta, lerRespostas, lerVistos, MandarDto, NaoSeAplicaDto, PlanilhaDto, RespostaDoContadorDto, VoltarDto,
  type PortaDeEnvio, type RespostaDoProduto,
} from './dto/fiscal-conferencia.dto';
import {
  conflito, empresaEContador, exigirDisponivel, exigirPresidente, linhas, linkParaOContador, listaPg, naoAchei, naVezDaEmpresa, quemFaz,
  recusa, UUID, type Executor,
} from './fiscal-conferencia.comum';
import {
  anotar, emOrdemDeId, exigirOsVistos, gravarEventos, gravarLote, loteDaChave, nomesNaTrilha, type EventoNovo, type Visto,
} from './fiscal-conferencia.gravacao';
import { lerConferencia, type ConferenciaLida, type ProdutoConferido, type UltimoEvento } from './fiscal-conferencia.leitura';
import { exigirNcmDaTabela, ncmsNovos } from './fiscal-conferencia.ncm';
import { planilhaDoContador, type Anexo } from './fiscal-conferencia.planilha';
import { avaliar, comAsPropostas, podeIrAoContador, type Achado } from './fiscal-conferencia.regras';
import { mensagemAoContador } from './fiscal-conferencia.telas';
import { diaBr, plural } from './fiscal-conferencia.textos';

/** O que se guarda de uma resposta — e o que se compara para não gravar a mesma duas vezes. */
type RespostaGuardada = Pick<UltimoEvento, 'resposta' | 'confirmado' | 'motivo' | 'contador' | 'respondidoEm'>;

const AINDA_TRAVA = 'Assim a nota com este produto não sai';

/**
 * A CONVERSA COM O CONTADOR (FR-5): mandar a lista, marcar o que ele respondeu e dizer que um produto fica como está. Só o presidente.
 *
 * Pela tela, o Regem não manda a mensagem: monta a planilha e o texto, e o WhatsApp abre no aparelho de quem clica (pela conversa do
 * Mister, quem manda é `FiscalConferenciaEnvioService`). O que se guarda é a decisão — com a versão do que a pessoa viu: mudou o produto
 * ou a proposta depois, ela deixa de valer sozinha. Nenhum código do cadastro muda aqui; quem corrige é
 * `FiscalConferenciaCorrecaoService`.
 */
@Injectable()
export class FiscalConferenciaContadorService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── Mandar ────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** "Baixar a planilha", antes de mandar. Não registra nada. */
  async planilha(u: AuthUser, corpo: unknown, agora = new Date()): Promise<Anexo> {
    exigirDisponivel();
    exigirPresidente(u);
    const vistos = lerVistos(lerPelaPorta(PlanilhaDto, corpo).itens);
    const lida = await lerConferencia(this.db, u.tenantId, agora, { ids: vistos.map((v) => v.id) });
    const produtos = exigirOsVistos(lida, vistos).filter((p) => p.achados.length);
    if (!produtos.length) throw conflito('Nenhum destes produtos tem código a conferir.', 'NADA_A_PERGUNTAR');
    return planilhaDoContador(produtos.map((p) => ({ ...p, proposta: p.achados })), lida.hoje);
  }

  /**
   * "Mandar ao contador": registra que a lista foi, e devolve a mensagem e o link. O produto que já está com ele pode ir de novo; o que
   * não tem nada a perguntar recusa a lista inteira.
   */
  async mandar(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const dto = lerPelaPorta(MandarDto, corpo);
    const vistos = lerVistos(dto.itens);
    const pedido = { por: dto.por, itens: emOrdemDeId(vistos) };
    const para = await empresaEContador(this.db, u.tenantId);

    const r = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const feito = await loteDaChave(tx, u.tenantId, 'contador', dto.chave, pedido);
      if (feito) return { repetido: true, id: feito.id, em: feito.em, dia: feito.dia, quantos: feito.quantos, mensagem: String(feito.resultado.mensagem) };

      const { lida, produtos } = await this.lerParaMandar(tx, u.tenantId, vistos, agora);
      const contador = para.contador?.nome ?? null;
      const mensagem = mensagemAoContador(para, produtos.map((p) => p.nome));
      const { id, em } = await this.registrarOEnvio(tx, u, { chave: dto.chave, pedido, por: dto.por as PortaDeEnvio, mensagem, contador, produtos });
      return { repetido: false, id, em, dia: lida.hoje, quantos: produtos.length, mensagem };
    });

    return {
      ok: true as const,
      repetido: r.repetido,
      lista: { id: r.id, em: r.em, dia: r.dia, quantos: r.quantos, por: dto.por as PortaDeEnvio },
      mensagem: r.mensagem,
      whatsapp: linkParaOContador(para.contador, r.mensagem),
    };
  }

  /** Os produtos de uma lista ao contador, ainda como a pessoa viu e com o que perguntar. O que já está com ele pode ir de novo. */
  async lerParaMandar(ex: Executor, tenantId: string, vistos: Visto[], agora: Date): Promise<{ lida: ConferenciaLida; produtos: ProdutoConferido[] }> {
    const lida = await lerConferencia(ex, tenantId, agora, { ids: vistos.map((v) => v.id) });
    const produtos = exigirOsVistos(lida, vistos);
    const semPergunta = produtos.filter((p) => !podeIrAoContador(p) && p.andamento !== 'contador');
    if (semPergunta.length)
      throw conflito(
        semPergunta.length === 1
          ? `${semPergunta[0].nome} não tem o que perguntar ao contador agora. Atualize a lista.`
          : `${semPergunta.length} produtos não têm o que perguntar ao contador agora. Atualize a lista.`,
        'NADA_A_PERGUNTAR', { produtos: semPergunta.map((p) => ({ id: p.id, nome: p.nome, situacao: p.situacao })) },
      );
    return { lida, produtos };
  }

  /** A lista foi: a tentativa, o histórico de cada produto e a auditoria. Na transação de quem chama, já na vez da empresa. */
  async registrarOEnvio(
    tx: Executor, u: AuthUser,
    e: { chave: string; pedido: unknown; por: PortaDeEnvio; mensagem: string; contador: string | null; produtos: ProdutoConferido[]; proposta?: string },
  ): Promise<{ id: string; em: string }> {
    const quem = quemFaz(u);
    const { produtos, contador } = e;
    const { id, em } = await gravarLote(tx, {
      tenantId: u.tenantId, tipo: 'contador', chave: e.chave, pedido: e.pedido, resultado: { mensagem: e.mensagem }, quantos: produtos.length, contador, quem,
    });
    await gravarEventos(
      tx, { tenantId: u.tenantId, acao: 'enviado', quem, loteId: id, contador }, produtos.map((produto) => ({ produto, proposta: produto.achados })),
    );
    await anotar(
      this.auditoria, tx, u, 'mandou_ao_contador', { por: e.por, contador, ...(e.proposta ? { proposta: e.proposta } : {}), ...nomesNaTrilha(produtos) },
      produtos.length === 1 ? produtos[0].id : undefined,
    );
    return { id, em };
  }

  /** A planilha de uma lista já mandada: os códigos e as propostas daquele dia, não os de agora. */
  async planilhaDaLista(u: AuthUser, id: string): Promise<Anexo> {
    exigirDisponivel();
    exigirPresidente(u);
    const itens = !UUID.test(id) ? [] : linhas(await this.db.execute(sql`
      select e.produto_id::text as id, e.produto_nome as nome, e.codigos, e.proposta, p.codigo, c.nome as categoria,
             to_char(l.criado_em at time zone ${FUSO_OPERACAO}, 'YYYY-MM-DD') as dia
        from fiscal_conferencia_lote l
        join fiscal_conferencia_evento e on e.lote_id = l.id and e.tenant_id = l.tenant_id and e.acao = 'enviado'
        join produto p on p.id = e.produto_id and p.tenant_id = l.tenant_id
        left join categoria_produto c on c.id = p.categoria_id and c.tenant_id = l.tenant_id
       where l.id = ${id}::uuid and l.tenant_id = ${u.tenantId}::uuid and l.tipo = 'contador'`));
    if (!itens.length) throw naoAchei('Lista não encontrada.', 'LISTA_NAO_ENCONTRADA');
    return planilhaDoContador(
      itens.map((i) => ({
        id: i.id, nome: i.nome, codigo: i.codigo ?? null, categoria: i.categoria ?? null, codigos: i.codigos as Codigos, proposta: i.proposta as Achado[],
      })),
      itens[0].dia,
    );
  }

  // ─── A resposta ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * "Ele respondeu", produto por produto: está certo corrigir, o código é outro, ou fica como está. Guarda os códigos EXATOS que ele
   * confirmou. Dá para mudar uma resposta já marcada; a mesma de novo não grava nada.
   */
  async responder(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const dto = lerPelaPorta(RespostaDoContadorDto, corpo);
    const respostas = lerRespostas(dto.respostas);
    const dia = lerDiaDaResposta(dto.respondidoEm, dataNoFuso(agora));
    const contador = dto.contador?.trim() || (await empresaEContador(this.db, u.tenantId)).contador?.nome;
    if (!contador) throw recusa('Diga o nome de quem respondeu.', 'FALTA_O_NOME');

    const gravados = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const ids = respostas.map((r) => r.id);
      const lida = await lerConferencia(tx, u.tenantId, agora, { ids });
      const produtos = exigirOsVistos(lida, respostas);
      await this.exigirQueForam(tx, u.tenantId, produtos, dia);

      const eventos = produtos.flatMap((p, i): EventoNovo[] => {
        const guardar = { ...this.oQueEleConfirmou(p, respostas[i], lida), contador, respondidoEm: dia };
        return this.jaGuardada(p.ultimo, guardar) ? [] : [{ produto: p, proposta: p.achados, ...guardar, resposta: respostas[i].resposta }];
      });
      if (!eventos.length) return 0;
      await exigirNcmDaTabela(tx, lida.contextos, ncmsNovos(produtos.map((p, i) => ({ p, para: respostas[i].codigos }))), agora);
      await gravarEventos(tx, { tenantId: u.tenantId, acao: 'respondeu', quem: quemFaz(u), contador, respondidoEm: dia }, eventos);
      await anotar(
        this.auditoria, tx, u, 'contador_respondeu',
        { contador, respondidoEm: dia, ...this.contar(respostas), ...nomesNaTrilha(eventos.map((e) => e.produto)) },
        eventos.length === 1 ? eventos[0].produto.id : undefined,
      );
      return eventos.length;
    });

    const { certo, outro, fica } = this.contar(respostas);
    const prontos = certo + outro;
    return {
      ok: true as const,
      /** Tudo o que veio já estava guardado igual. */
      repetido: !gravados,
      respondidos: respostas.length,
      prontos,
      ficam: fica,
      mensagem:
        respostas.length === 1
          ? prontos ? 'Resposta guardada. Agora dá para corrigir.' : 'Resposta guardada. O produto fica como está.'
          : `${respostas.length} respostas guardadas${prontos ? `: ${plural(prontos, 'produto pronto', 'produtos prontos')} para corrigir` : ''}.`,
    };
  }

  private contar(respostas: RespostaDoProduto[]) {
    const n = (r: RespostaDoProduto['resposta']) => respostas.filter((x) => x.resposta === r).length;
    return { certo: n('certo'), outro: n('outro'), fica: n('fica') };
  }

  /** Só responde quem foi perguntado: o produto está numa lista mandada, ainda como estava, e o dia não é antes do envio. */
  private async exigirQueForam(tx: Executor, tenantId: string, produtos: ProdutoConferido[], dia: string): Promise<void> {
    const naoFoi = produtos.find((p) => p.ultimo?.acao !== 'enviado' && p.ultimo?.acao !== 'respondeu');
    if (naoFoi)
      throw conflito(
        `${naoFoi.nome} não está com o contador, ou mudou depois que a lista foi. Mande de novo antes de marcar a resposta.`,
        'NAO_FOI_AO_CONTADOR', { produtoId: naoFoi.id },
      );
    const enviados = linhas(await tx.execute(sql`
      select produto_id::text as id, to_char(max(criado_em) at time zone ${FUSO_OPERACAO}, 'YYYY-MM-DD') as dia
        from fiscal_conferencia_evento
       where tenant_id = ${tenantId}::uuid and produto_id = any(${listaPg(produtos.map((p) => p.id))}::uuid[]) and acao = 'enviado'
       group by produto_id`));
    const foiEm = enviados.map((e) => String(e.dia)).sort().at(-1);
    if (foiEm && dia < foiEm) throw recusa(`A lista foi ao contador em ${diaBr(foiEm)}: a resposta não pode ser de antes.`, 'DIA_ANTES_DA_LISTA', { enviadaEm: foiEm });
  }

  private jaGuardada(ultimo: UltimoEvento | null, nova: RespostaGuardada): boolean {
    if (ultimo?.acao !== 'respondeu') return false;
    const so = (r: RespostaGuardada): RespostaGuardada => ({
      resposta: r.resposta, confirmado: r.confirmado, motivo: r.motivo, contador: r.contador, respondidoEm: r.respondidoEm,
    });
    return isDeepStrictEqual(so(ultimo), so(nova));
  }

  /** Os quatro códigos que o produto vai ter pela resposta dele. Uma resposta que deixaria a nota recusada não é guardada. */
  private oQueEleConfirmou(
    p: ProdutoConferido, r: RespostaDoProduto, lida: ConferenciaLida,
  ): Pick<RespostaGuardada, 'resposta' | 'confirmado' | 'motivo'> {
    const guardar = (confirmado: Codigos | null) => ({ resposta: r.resposta, confirmado, motivo: r.observacao });
    if (r.resposta === 'fica') {
      if (p.trava) throw recusa(`${AINDA_TRAVA}: ${p.nome} não pode ficar como está. Marque o código que ele deu.`, 'AINDA_TRAVA', { produtoId: p.id });
      return guardar(null);
    }
    if (r.resposta === 'certo' && p.achados.some((a) => !a.para))
      throw recusa(`Falta o código de ${p.nome}: marque "o código é outro" e escreva o que ele deu.`, 'FALTA_O_CODIGO', { produtoId: p.id });
    // Em "outro", o que ele não citou fica como está hoje no cadastro — não como o Regem propôs.
    const confirmado = r.resposta === 'certo' ? comAsPropostas(p.codigos, p.achados) : { ...p.codigos, ...r.codigos };
    if (mesmosCodigos(confirmado, p.codigos))
      throw recusa(`Estes já são os códigos de ${p.nome}. Se é para deixar assim, marque "fica como está".`, 'CODIGO_IGUAL', { produtoId: p.id });
    if (avaliar({ ...p.cadastro, ...confirmado }, lida.contextos).trava)
      throw recusa(`${AINDA_TRAVA}: ${p.nome} continuaria com um código que a nota não aceita. Confira com o contador.`, 'AINDA_TRAVA', { produtoId: p.id });
    return guardar(confirmado);
  }

  // ─── Fica como está ────────────────────────────────────────────────────────────────────────────────────────────────────

  /** "Não se aplica", com o motivo. O que faz a nota ser recusada não pode ficar como está. */
  async naoSeAplica(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const visto = this.vistoNaRota(id);
    const dto = lerPelaPorta(NaoSeAplicaDto, corpo);
    const motivo = dto.motivo.replace(/\s+/g, ' ').trim();
    if (motivo.length < 3) throw recusa('Diga por que o produto fica como está.', 'FALTA_O_MOTIVO');
    return this.decidir(u, { ...visto, versao: dto.versao }, 'nao_se_aplica', motivo, agora, (p) => {
      if (p.trava) throw recusa(`${AINDA_TRAVA}: ele não pode ficar como está.`, 'AINDA_TRAVA');
      if (p.ultimo?.acao === 'nao_se_aplica' && p.ultimo.motivo === motivo) return 'repetido';
      if (!p.achados.length || p.situacao === 'corrigido') throw conflito('Este produto não tem nada a conferir.', 'NADA_A_CONFERIR');
      return 'gravar';
    });
  }

  /** "Voltar a conferir": o produto volta à lista, com o que não combina. */
  async voltar(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const visto = this.vistoNaRota(id);
    const dto = lerPelaPorta(VoltarDto, corpo);
    return this.decidir(u, { ...visto, versao: dto.versao }, 'voltou', null, agora, (p) => {
      if (p.ultimo?.acao === 'voltou') return 'repetido';
      if (p.situacao !== 'naplica') throw conflito('Este produto já está na lista.', 'JA_NA_LISTA');
      return 'gravar';
    });
  }

  private vistoNaRota(id: string): Pick<Visto, 'id'> {
    if (!UUID.test(id)) throw naoAchei('Produto não encontrado.', 'PRODUTO_NAO_ENCONTRADO');
    return { id: id.toLowerCase() };
  }

  private async decidir(
    u: AuthUser, visto: Visto, acao: 'nao_se_aplica' | 'voltou', motivo: string | null, agora: Date,
    conferir: (p: ProdutoConferido) => 'gravar' | 'repetido',
  ) {
    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [p] = exigirOsVistos(await lerConferencia(tx, u.tenantId, agora, { ids: [visto.id] }), [visto]);
      if (conferir(p) === 'repetido') return true;
      await gravarEventos(tx, { tenantId: u.tenantId, acao, quem: quemFaz(u) }, [{ produto: p, proposta: p.achados, motivo }]);
      await anotar(this.auditoria, tx, u, acao, { produto: p.nome, codigos: p.codigos, ...(motivo ? { motivo } : {}) }, p.id);
      return false;
    });
    return { ok: true as const, repetido, mensagem: acao === 'voltou' ? 'Voltou à lista.' : 'Guardado com o motivo.' };
  }
}
