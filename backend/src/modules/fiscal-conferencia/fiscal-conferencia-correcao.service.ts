import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { mesmosCodigos, type CampoFiscal, type Codigos } from '../../common/codigos-fiscais';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ProdutoService } from '../produto/produto.service';
import { CorrigirDto, CorrigirVariosDto, lerCodigosNovos, lerCodigosVistos, lerConfirmacao, lerVistos } from './dto/fiscal-conferencia.dto';
import {
  conflito, exigirDisponivel, exigirPresidente, linhas, listaPg, naoAchei, pegarAVez, quemFaz, recusa, UUID, type Executor,
} from './fiscal-conferencia.comum';
import { anotar, emOrdemDeId, gravarEventos, gravarLote, loteDaChave } from './fiscal-conferencia.gravacao';
import { lerConferencia, type ProdutoConferido } from './fiscal-conferencia.leitura';
import { exigirNcmDaTabela, ncmsNovos } from './fiscal-conferencia.ncm';
import { FiscalConferenciaPinService, type AlvoDoPin } from './fiscal-conferencia-pin.service';
import { avaliar, mudancasEntre, type Contexto } from './fiscal-conferencia.regras';
import { confirmadosParaCorrigir, mudancasDaCorrecao, type MudancaNaTela } from './fiscal-conferencia.telas';
import { plural } from './fiscal-conferencia.textos';

/** Um produto e só os códigos que mudam nele. */
type Alvo = { p: ProdutoConferido; de: Partial<Codigos>; para: Partial<Record<CampoFiscal, string>> };

export type ProdutoCorrigido = {
  id: string;
  nome: string;
  mudancas: MudancaNaTela[];
  /** Corrigido, e a regra ainda aponta alguma coisa: ele segue na lista, em "Não combina". */
  aindaNaoConfere: boolean;
};
type Resultado = { corrigidos: ProdutoCorrigido[] };

/** O que muda de verdade: o código que já é o do cadastro não entra na correção nem no histórico. */
function alvo(p: ProdutoConferido, novos: Partial<Codigos>): Alvo {
  const mudam = mudancasEntre(p.codigos, { ...p.codigos, ...novos });
  return { p, de: Object.fromEntries(mudam.map((m) => [m.campo, m.de])), para: Object.fromEntries(mudam.map((m) => [m.campo, m.para])) };
}

/** Os códigos com que o produto fica. */
const depoisDe = (a: Alvo): Codigos => ({ ...a.p.codigos, ...a.para });

/**
 * CORRIGIR O CÓDIGO NO CADASTRO (FR-3 e FR-4) — só o presidente, com o PIN de aprovação: um produto por vez, ou de uma vez só os que o
 * contador confirmou, com `enviar N`. Vale para as próximas notas; a que já saiu não muda (FR-13).
 *
 * A ordem é sempre esta: a chave da tentativa (a repetição devolve o que a primeira fez) → tudo o que recusa → o PIN → a gravação. Quem
 * grava é o serviço do cadastro (`ProdutoService.corrigirCodigosFiscais`), que confere o "de" com os produtos travados; o histórico, a
 * tentativa e a auditoria entram na mesma transação.
 */
@Injectable()
export class FiscalConferenciaCorrecaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly produtos: ProdutoService,
    private readonly pin: FiscalConferenciaPinService,
  ) {}

  // ─── Um produto ────────────────────────────────────────────────────────────────────────────────────────────────────────

  async corrigir(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    if (!UUID.test(id)) throw naoAchei('Produto não encontrado.', 'PRODUTO_NAO_ENCONTRADO');
    const dto = lerPelaPorta(CorrigirDto, corpo);
    const produtoId = id.toLowerCase();
    const de = lerCodigosVistos(dto.de);
    const novos = lerCodigosNovos(dto.para, 'para');
    const pedido = { alvo: 'um', id: produtoId, de, para: novos };
    const feito = await loteDaChave(this.db, u.tenantId, 'correcao', dto.chave, pedido);
    if (feito) return this.resposta(feito.resultado, true);

    const lida = await lerConferencia(this.db, u.tenantId, agora, { ids: [produtoId] });
    const [p] = lida.produtos;
    if (!p) throw naoAchei('Produto não encontrado.', 'PRODUTO_NAO_ENCONTRADO');
    if (!mesmosCodigos(p.codigos, de)) throw this.mudou([p]);
    if (p.situacao === 'naplica') throw conflito('Este produto ficou como está. Volte a conferir antes de corrigir.', 'NAO_SE_APLICA');
    if (p.situacao === 'certo' || p.situacao === 'corrigido') throw conflito('Este produto não tem nada a corrigir.', 'NADA_A_CORRIGIR');
    const a = alvo(p, novos);
    if (!Object.keys(a.para).length) throw recusa('Estes já são os códigos do produto.', 'NADA_MUDA');
    await this.exigirQueSaia([a], lida.contextos, agora);
    return this.gravar(u, { chave: dto.chave, pedido, alvos: [a], pin: dto.pin, onde: `produto:${produtoId}`, agora });
  }

  // ─── Vários: só os que o contador confirmou ────────────────────────────────────────────────────────────────────────────

  /**
   * "Corrigir os N que o contador confirmou". N é a contagem de AGORA, e a lista tem de ser exatamente a que a pessoa viu: confirmou mais
   * um, ou um deles mudou, a tela atualiza e ela digita de novo.
   */
  async corrigirVarios(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const dto = lerPelaPorta(CorrigirVariosDto, corpo);
    const digitado = lerConfirmacao(dto.confirmacao);
    const vistos = emOrdemDeId(lerVistos(dto.itens));
    const pedido = { alvo: 'varios', quantos: digitado, itens: vistos };
    const feito = await loteDaChave(this.db, u.tenantId, 'correcao', dto.chave, pedido);
    if (feito) return this.resposta(feito.resultado, true);

    const lida = await lerConferencia(this.db, u.tenantId, agora);
    const confirmados = emOrdemDeId(confirmadosParaCorrigir(lida.produtos));
    const total = confirmados.length;
    if (!total) throw conflito('Nenhum produto confirmado pelo contador agora.', 'SEM_CONFIRMADOS');
    if (digitado !== total)
      throw conflito(`São ${plural(total, 'produto confirmado', 'produtos confirmados')} agora. Para corrigir, digite "enviar ${total}".`, 'NUMERO_DIFERENTE', { total });
    if (vistos.length !== total || vistos.some((v, i) => v.id !== confirmados[i].id || v.versao !== confirmados[i].versao))
      throw conflito('A lista dos confirmados mudou depois que você abriu. Confira de novo.', 'LISTA_MUDOU', {
        total, itens: confirmados.map((p) => ({ id: p.id, nome: p.nome, versao: p.versao })),
      });
    const alvos = confirmados.map((p) => alvo(p, p.ultimo!.confirmado!));
    await this.exigirQueSaia(alvos, lida.contextos, agora);
    return this.gravar(u, { chave: dto.chave, pedido, alvos, pin: dto.pin, onde: 'varios', agora });
  }

  // ─── De dentro ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A correção não pode deixar a nota recusada, e o NCM novo tem de existir na tabela em vigor. */
  private async exigirQueSaia(alvos: Alvo[], contextos: Contexto[], agora: Date): Promise<void> {
    const travariam = alvos.filter((a) => avaliar({ ...a.p.cadastro, ...depoisDe(a) }, contextos).trava);
    if (travariam.length)
      throw recusa(
        travariam.length === 1
          ? `Com estes códigos, a nota com ${travariam[0].p.nome} ainda não sai. Confira os quatro.`
          : `Com estes códigos, a nota ainda não sai com ${travariam.length} produtos. Confira um a um.`,
        'AINDA_TRAVA', { produtos: travariam.map((a) => ({ id: a.p.id, nome: a.p.nome })) },
      );
    await exigirNcmDaTabela(this.db, contextos, ncmsNovos(alvos), agora);
  }

  private mudou(produtos: ProdutoConferido[]) {
    return conflito('O produto mudou depois que você abriu. Nada foi corrigido: confira de novo.', 'PRODUTO_MUDOU', {
      produtos: produtos.map((p) => ({ id: p.id, nome: p.nome, versao: p.versao, codigos: p.codigos })),
    });
  }

  private async gravar(
    u: AuthUser, g: { chave: string; pedido: unknown; alvos: Alvo[]; pin: string; onde: AlvoDoPin; agora: Date },
  ) {
    await this.pin.conferir(u, g.onde, g.pin);

    const { alvos } = g;
    const ids = alvos.map((a) => a.p.id);
    const quem = quemFaz(u);
    const { feito, repetido } = await this.produtos.corrigirCodigosFiscais<Resultado>(
      u.tenantId,
      alvos.map((a) => ({ id: a.p.id, de: a.p.codigos, para: a.para })),
      {
        antes: async (tx: Executor) => {
          await pegarAVez(tx, u.tenantId);
          const lote = await loteDaChave(tx, u.tenantId, 'correcao', g.chave, g.pedido);
          if (lote) return lote.resultado as Resultado;
          await this.exigirSemNovidade(tx, u.tenantId, alvos);
          return null;
        },
        depois: async (tx: Executor) => {
          const agoraEm = new Map((await lerConferencia(tx, u.tenantId, g.agora, { ids })).produtos.map((p) => [p.id, p]));
          const corrigidos = alvos.map((a) => {
            const novo = agoraEm.get(a.p.id)!;
            // Corrigido com os códigos que o contador deu: se a regra ainda aponta algo, vale ele.
            const doContador = a.p.andamento === 'confirmou' && a.p.ultimo?.confirmado && mesmosCodigos(a.p.ultimo.confirmado, novo.codigos);
            return { a, novo, confirmado: doContador ? a.p.ultimo!.confirmado : null };
          });
          const resultado: Resultado = {
            corrigidos: corrigidos.map(({ a, novo, confirmado }) => ({
              id: a.p.id, nome: a.p.nome, mudancas: mudancasDaCorrecao(a), aindaNaoConfere: novo.achados.length > 0 && !confirmado,
            })),
          };
          const { id: loteId } = await gravarLote(tx, {
            tenantId: u.tenantId, tipo: 'correcao', chave: g.chave, pedido: g.pedido, resultado, quantos: alvos.length, quem,
          });
          await gravarEventos(
            tx, { tenantId: u.tenantId, acao: 'corrigido', quem, loteId },
            corrigidos.map(({ a, novo, confirmado }) => ({ produto: novo, proposta: a.p.achados, confirmado, de: a.de, para: a.para })),
          );
          await anotar(
            this.auditoria, tx, u, 'corrigiu',
            { quantos: alvos.length, produtos: corrigidos.map(({ a, confirmado }) => ({ id: a.p.id, nome: a.p.nome, de: a.de, para: a.para, contadorConfirmou: !!confirmado })) },
            alvos.length === 1 ? ids[0] : undefined,
          );
          return resultado;
        },
      },
    );
    return this.resposta(feito, repetido);
  }

  /** Alguém mandou, marcou ou corrigiu um deles depois da leitura? Os códigos podem até ser os mesmos; a decisão, não. */
  private async exigirSemNovidade(tx: Executor, tenantId: string, alvos: Alvo[]): Promise<void> {
    const ultimas = new Map(
      linhas(await tx.execute(sql`
        select produto_id::text as id, max(ordem)::text as ordem from fiscal_conferencia_evento
         where tenant_id = ${tenantId}::uuid and produto_id = any(${listaPg(alvos.map((a) => a.p.id))}::uuid[]) group by produto_id`)).map(
        (l): [string, string] => [l.id, l.ordem],
      ),
    );
    const mudaram = alvos.map((a) => a.p).filter((p) => (ultimas.get(p.id) ?? '0') !== p.ordem);
    if (mudaram.length) throw this.mudou(mudaram);
  }

  private resposta(r: Resultado, repetido: boolean) {
    const n = r.corrigidos.length;
    return {
      ok: true as const,
      repetido,
      corrigidos: r.corrigidos,
      mensagem: n === 1 ? 'Corrigido com o PIN. Vale para as próximas notas.' : `${n} produtos corrigidos com o PIN. Vale para as próximas notas.`,
    };
  }
}
