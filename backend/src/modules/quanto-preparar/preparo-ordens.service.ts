import { HttpException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { unidadeOuPadrao } from '../estoque/unidades';
import { idOrdemDaChave, OrdemProducaoService } from '../ordem-producao/ordem-producao.service';
import type { ContaDoItem } from './conta-do-preparo';
import type { LojaDeAgora } from './conta-do-preparo.service';
import { AbrirOrdensDto, AbrirUmaDto, type LinhaDto } from './dto/preparo.dto';
import { linhaDoPreparo, naoAbreHoje, seguraALinha, type LinhaDoPreparo } from './lista-do-preparo';
import { anotarDia } from './preparo.banco';
import { conflito, exigirLigado, exigirLojas, linhas, naAuditoria, naoAchei, naVezDoPreparo, recusa, semOsDados } from './preparo.comum';
import { PreparoService } from './preparo.service';
import { comecarAs, quantidadeDaPessoa } from './quanto-fazer';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Linha = { de: LojaDeAgora; item: ContaDoItem; linha: LinhaDoPreparo };
type ParaAbrir = Linha & { quantidade: number; obs: string | null };
export type OrdemAberta = { loja: string; item: string; nome: string; quantidade: number; unidade: string };
type Aberta = OrdemAberta & { deOutro: boolean };

/**
 * ABRIR AS ORDENS, pela porta de sempre (`OrdemProducaoService.criar`): é uma ordem de produção como outra, com a baixa e a entrada de sempre
 * quando a cozinha a conclui. Quem abre é uma pessoa; nada aqui roda sozinho.
 *
 * A lista é relida na hora: a que mudou volta com a de agora, e nada é aberto. Dois toques, ou duas pessoas ao mesmo tempo, dão uma ordem
 * só: a chave da ordem é a loja, o item, o dia e quantas daquele item já se encerraram sem segurar a linha.
 */
@Injectable()
export class PreparoOrdensService {
  private readonly log = new Logger('QuantoPreparar');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly tela: PreparoService,
    private readonly ordens: OrdemProducaoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** As da lista. Toda recusa vem antes da primeira ordem; depois dela, a que falha não impede as outras e volta com o motivo. */
  async abrir(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    const { itens } = lerPelaPorta(AbrirOrdensDto, corpo);
    const daLista = await this.asLinhas(u, unidade, itens, agora);
    const paraAbrir: ParaAbrir[] = [];
    const jaEstavam: OrdemAberta[] = [];
    let mudou = false;
    for (const p of itens) {
      const l = daLista(p);
      if (l?.linha.ordem) jaEstavam.push(naResposta(l, l.linha.ordem.quantidade, l.linha.ordem.unidade));
      else if (l && l.linha.conta !== 'oferece')
        throw conflito(`${l.item.nome}: neste item a lista só mostra a conta. Se quiser fazer, abra a ordem com a quantidade que você decidir.`, 'SO_MOSTRA', { loja: p.loja, item: p.item });
      else if (!l || l.linha.situacao !== 'abrir' || l.linha.fazer !== p.fazer) mudou = true;
      else paraAbrir.push({ ...l, quantidade: this.quantidade(p.quantidade, l), obs: null });
    }
    if (mudou) throw conflito('A lista mudou desde que você a abriu. Confira e abra de novo.', 'LISTA_MUDOU', { lista: await this.tela.lista(u, unidade, agora) });

    const chaves = await this.chaves(u.tenantId, paraAbrir);
    const abertas: OrdemAberta[] = [];
    const naoAbriu: { loja: string; item: string; nome: string; motivo: string }[] = [];
    for (const p of paraAbrir) {
      try {
        const { deOutro, ...ordem } = await this.umaOrdem(u, p, chaves.get(p)!);
        (deOutro ? jaEstavam : abertas).push(ordem);
      } catch (e) {
        naoAbriu.push({ loja: p.de.loja.id, item: p.item.id, nome: p.item.nome, motivo: this.motivo(e, p) });
      }
    }
    for (const loja of new Set(abertas.map((a) => a.loja)))
      await this.auditoria.registrar(
        naAuditoria(u, 'abriu_as_ordens_do_preparo', {
          ordens: abertas.filter((a) => a.loja === loja).map(({ item, nome, quantidade, unidade: em }) => ({ item, nome, quantidade, unidade: em, daConta: itens.find((p) => p.loja === loja && p.item === item)!.fazer })),
        }, loja),
      );
    return { abertas, jaEstavam, naoAbriu };
  }

  /** Uma ordem com a quantidade que a pessoa decidiu, também no item em que a lista só mostra a conta. */
  async abrirUma(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()) {
    exigirLigado();
    const pedido = lerPelaPorta(AbrirUmaDto, corpo);
    const l = (await this.asLinhas(u, unidade, [pedido], agora))(pedido);
    if (!l) throw naoAchei('Este item não está na lista de hoje desta loja.', 'ITEM_FORA_DA_LISTA');
    if (l.item.passo === null)
      throw recusa(`A receita de ${l.item.nome} rende em ${l.item.rendeEm}, e o estoque dele é em ${l.item.unidade}. Abra esta ordem em "Nova ordem".`, 'RECEITA_NOUTRA_UNIDADE');
    const p: ParaAbrir = { ...l, quantidade: this.quantidade(pedido.quantidade, l), obs: pedido.motivo };
    const chave = (await this.chaves(u.tenantId, [p])).get(p)!;
    const ordem = await this.soEsta(u, unidade, p, chave, !l.linha.ordem, agora);

    // A ordem já existe: se o dia não se anotar, a resposta diz, e a ordem não se perde.
    let anotado: boolean | null = null;
    if (pedido.soHoje) {
      const { loja, conta } = l.de;
      anotado = await naVezDoPreparo(this.db, loja.id, (tx) =>
        anotarDia(tx, u, { loja: loja.id, dia: conta.hoje, tipo: 'fora', item: l.item.id, motivo: pedido.motivo, hora: null, sabidoEm: conta.hoje }),
      ).then(() => true, (e) => {
        this.log.error(`o dia da ordem à mão não foi anotado: ${semOsDados(e)}`);
        return false;
      });
    }
    await this.auditoria.registrar(
      naAuditoria(u, 'abriu_uma_ordem_do_preparo', { nome: ordem.nome, quantidade: ordem.quantidade, unidade: ordem.unidade, daConta: l.linha.fazer, motivo: pedido.motivo, soHoje: pedido.soHoje }, ordem.loja, ordem.item),
    );
    return { aberta: ordem, anotado };
  }

  /**
   * Mais do mesmo item, no dia em que ele vai acabar antes de fechar (QP4): a ordem da manhã já entregou, e falta para o fim da noite. `vistas`:
   * quantas ordens já entregues a mensagem viu, ao menos uma. Com outra aberta de lá para cá, ou uma que ainda vai entregar, nada se abre.
   */
  async abrirMais(u: AuthUser, unidade: string | null, pedido: LinhaDto & { quantidade: number; vistas: number }, agora = new Date()): Promise<OrdemAberta> {
    exigirLigado();
    const l = (await this.asLinhas(u, unidade, [pedido], agora))(pedido);
    if (!l) throw naoAchei('Este item não está na lista de hoje desta loja.', 'ITEM_FORA_DA_LISTA');
    if (l.item.passo === null) throw recusa(`A receita de ${l.item.nome} rende em ${l.item.rendeEm}, e o estoque dele é em ${l.item.unidade}. Abra esta ordem em "Nova ordem".`, 'RECEITA_NOUTRA_UNIDADE');
    const p: ParaAbrir = { ...l, quantidade: this.quantidade(pedido.quantidade, l), obs: 'Está saindo mais do que o previsto' };
    const base = (await this.chaves(u.tenantId, [p])).get(p)!;
    // A porta das ordens só aceita chave de até 100 letras: a mais comprida ficaria sem chave, e dois toques dariam duas ordens.
    const { ordem: antes } = l.linha;
    const ordem = await this.soEsta(u, unidade, p, base.replace(/^preparo-/, `mais${pedido.vistas}-`), !!antes?.pronta && antes.quantas === pedido.vistas, agora);
    await this.auditoria.registrar(
      naAuditoria(u, 'abriu_uma_ordem_do_preparo', { nome: ordem.nome, quantidade: ordem.quantidade, unidade: ordem.unidade, daConta: l.linha.fazer, motivo: p.obs, soHoje: false }, ordem.loja, ordem.item),
    );
    return ordem;
  }

  // ─── As peças ──────────────────────────────────────────────────────────────

  /** Uma ordem à mão. O mesmo toque que chega de novo, sem a resposta do primeiro, encontra a ordem dele; a de outra pessoa, não. */
  private async soEsta(u: AuthUser, unidade: string | null, p: ParaAbrir, chave: string, livre: boolean, agora: Date): Promise<OrdemAberta> {
    const jaAberta = async () => conflito(`${p.item.nome}: a ordem de hoje já está aberta.`, 'JA_ABERTA', { lista: await this.tela.lista(u, unidade, agora) });
    if (!livre && !(await this.existe(u.tenantId, chave))) throw await jaAberta();
    let aberta: Aberta;
    try {
      aberta = await this.umaOrdem(u, p, chave);
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.log.error(`a ordem à mão do preparo falhou: ${semOsDados(e)}`);
      throw new ServiceUnavailableException({ message: 'Não consegui abrir a ordem agora. Tente de novo.', code: 'NAO_ABRIU' });
    }
    if (aberta.deOutro) throw await jaAberta();
    const { deOutro: _deOutro, ...ordem } = aberta;
    return ordem;
  }

  /** As linhas de agora das lojas pedidas. A loja que não respondeu para tudo: sem a conta dela, nada se confere. */
  private async asLinhas(u: AuthUser, unidade: string | null, pedidas: readonly LinhaDto[], agora: Date): Promise<(p: LinhaDto) => Linha | null> {
    const ids = new Set(pedidas.map((p) => p.loja));
    const lojas = (await exigirLojas(this.db, u, unidade)).filter((l) => ids.has(l.id));
    if (lojas.length !== ids.size) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
    const { lidas, falharam } = await this.tela.deCadaLoja(u.tenantId, lojas, agora);
    if (falharam.length) throw new ServiceUnavailableException({ message: 'Não consegui refazer a conta agora, e nenhuma ordem foi aberta. Tente de novo.', code: 'SEM_CONTA' });
    const porLoja = new Map(lidas.map((l) => [l.loja.id, l]));
    return ({ loja, item }) => {
      const de = porLoja.get(loja);
      const i = de && !naoAbreHoje(de.conta, de.vivo) ? de.conta.itens.find((x) => x.id === item) : undefined;
      return i ? { de: de!, item: i, linha: linhaDoPreparo(i, de!.vivo) } : null;
    };
  }

  private quantidade(pedida: number, l: Linha): number {
    const q = quantidadeDaPessoa(pedida, l.item.unidade);
    if (q === null) throw recusa(`${l.item.nome}: diga quanto fazer, em ${l.item.unidade}.`, 'QUANTIDADE_INVALIDA');
    return q;
  }

  /**
   * A chave de cada ordem. As que se encerraram sem segurar a linha (canceladas, não feitas, pela metade) contam, também as apagadas: a
   * ordem seguinte do mesmo item, no mesmo dia, é outra.
   */
  private async chaves(tenantId: string, para: readonly ParaAbrir[]): Promise<Map<ParaAbrir, string>> {
    if (!para.length) return new Map();
    const pedidas = para.map((p, k) => ({ k, loja: p.de.loja.id, ficha: p.item.fichaId, dia: p.de.conta.hoje }));
    const lidas = linhas(
      await this.db.execute(sql`
        select p.k, o.status, o.deleted_at is not null as apagada, count(*)::int as n
          from jsonb_to_recordset(${JSON.stringify(pedidas)}::jsonb) as p(k int, loja uuid, ficha uuid, dia date)
          join ordem_producao o on o.tenant_id = ${tenantId}::uuid and o.unidade_id = p.loja and o.ficha_id = p.ficha and o.data_producao = p.dia
         group by 1, 2, 3`),
    );
    return new Map(
      para.map((p, k) => {
        const encerradas = lidas.filter((l) => Number(l.k) === k && (l.apagada || !seguraALinha({ status: l.status }))).reduce((s, l) => s + Number(l.n), 0);
        return [p, `preparo-${p.de.loja.id}-${p.item.id}-${p.de.conta.hoje}-${encerradas}`];
      }),
    );
  }
  private async existe(tenantId: string, chave: string): Promise<boolean> {
    return linhas(await this.db.execute(sql`select 1 from ordem_producao where id = ${idOrdemDaChave(tenantId, chave)}::uuid and tenant_id = ${tenantId}::uuid`)).length > 0;
  }

  /** O setor da ficha vai junto, para a linha do tempo achar quem está na escala; o de outra loja, não. */
  private async setor(tenantId: string, fichaId: string, lojaId: string): Promise<string | null> {
    const [s] = linhas(
      await this.db.execute(sql`
        select s.id::text as id from ficha_tecnica f join setor s on s.id = f.setor_id and s.tenant_id = f.tenant_id and s.deleted_at is null and s.unidade_id = ${lojaId}::uuid
         where f.id = ${fichaId}::uuid and f.tenant_id = ${tenantId}::uuid`),
    );
    return s?.id ?? null;
  }

  private async umaOrdem(u: AuthUser, p: ParaAbrir, chave: string): Promise<Aberta> {
    const { de, item, linha, quantidade } = p;
    const loja = de.loja.id;
    try {
      const ordem: any = await this.ordens.criar(
        u.tenantId, u.colaboradorId,
        {
          fichaId: item.fichaId, itemSaidaId: item.id, quantidadePlanejada: quantidade, unidade: unidadeOuPadrao(item.rendeEm, 'Unidade da ordem'), dataProducao: de.conta.hoje,
          horaInicio: comecarAs(linha.prontoAte, item.tempo, quantidade), horaFim: linha.prontoAte, setorId: await this.setor(u.tenantId, item.fichaId, loja), liberar: true, canais: ['linha_tempo'],
          origem: 'preparo', obs: p.obs, chave,
        },
        loja,
      );
      return { ...naResposta(p, Number(ordem.quantidadePlanejada), ordem.unidade), deOutro: (ordem.criadoPorId ?? null) !== (u.colaboradorId ?? null) };
    } catch (e) {
      // Outra pessoa abriu a mesma, com outra quantidade, entre a conferência e agora: vale a que ela abriu.
      const r: any = e instanceof HttpException ? e.getResponse() : null;
      if (r?.code !== 'ORDEM_JA_CRIADA') throw e;
      return { ...naResposta(p, Number(r.ordem.quantidadePlanejada), r.ordem.unidade), deOutro: true };
    }
  }

  /** O motivo que a pessoa lê: a recusa da porta das ordens, com as palavras dela; o defeito vai para o log. */
  private motivo(e: unknown, p: ParaAbrir): string {
    if (e instanceof HttpException) {
      const r: any = e.getResponse();
      return typeof r === 'string' ? r : Array.isArray(r?.message) ? r.message.join(' ') : String(r?.message ?? e.message);
    }
    this.log.error(`a ordem do preparo não abriu (loja ${p.de.loja.id}, item ${p.item.id}): ${semOsDados(e)}`);
    return 'Não consegui abrir agora. Tente de novo.';
  }
}

const naResposta = (l: Linha, quantidade: number, unidade: string): OrdemAberta => ({ loja: l.de.loja.id, item: l.item.id, nome: l.item.nome, quantidade, unidade });
