import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO, somarDias } from '../../common/data';
import { exigirBooleano } from '../../common/exigir';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService, type AuditEntry } from '../auditoria/auditoria.service';
import { CardapioService } from '../cardapio/cardapio.service';
import { DiasEspeciaisService } from '../cardapio/dias-especiais.service';
import { menuParaOPublico } from '../cardapio/menu-publico';
import { ehPresidente, exigirLojas, linhas, listaPg, lojaEmUso, naoAchei, recusa, semOsDados, sqlInstante, UUID, type Loja } from '../compras-prontas/compras-prontas.comum';
import { lerCorpo } from '../mister/autorizacoes/comum';
import { DIAS_DA_CONTA, ehAssistente, NOME_DO_ASSISTENTE, type Assistente } from './chegada.regras';
import { fatosDaLoja, type FeriadoSemResposta } from './fatos-da-vitrine';
import { emOrdem, noRegem, proximaConferencia, situacaoDoFato, type Fato, type ItemDaVitrine, type SituacaoDoFato } from './vitrine.contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CARTÃO "ASSISTENTES DE IA" (fase VI1, mig 655; `mockups/regem-ia-do-dono.html`): o que os assistentes encontram de cada loja, o que falta
// preencher, quantos chegaram por um deles e a chave que tira o cardápio deles. Só na nuvem; não precisa de variável.
//
// O que eles encontram sai do MESMO cardápio público que a página entrega, lido na hora: nada aqui é guardado nem lido de outra página. O
// Google ainda não entra (é a VI2), e a tela diz.

/** Por onde o gerente pede: o item do cartão, em letras pequenas, como fica gravado. */
export const ITENS: readonly ItemDaVitrine[] = ['horario', 'feriado', 'telefone', 'endereco', 'link', 'descricao', 'alergenos', 'preco'];
const NOME_DO_ITEM: Record<ItemDaVitrine, string> = {
  horario: 'Horário da semana', feriado: 'Próximo feriado', telefone: 'Telefone', endereco: 'Endereço', link: 'Link para pedir', descricao: 'Descrição dos pratos',
  alergenos: 'Alérgenos', preco: 'Preço dos pratos',
};

type Cardapio = { id: string; token: string; unidadeId: string | null; ativo: boolean; leem: boolean };
const auditar = (u: AuthUser, acao: string, detalhe: Record<string, unknown>, id: string, unidadeId: string | null): AuditEntry => ({
  tenantId: u.tenantId, unidadeId, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'cardapio', acao, detalhe, origem: 'web', entidadeTipo: 'assistentes_de_ia', entidadeId: id,
});

@Injectable()
export class AssistentesDeIaService {
  private readonly logger = new Logger(AssistentesDeIaService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cardapio: CardapioService,
    private readonly dias: DiasEspeciaisService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async cartao(u: AuthUser, unidade: string | null) {
    const lojas = await exigirLojas(this.db, u, unidade);
    const hoje = hojeISO();
    const cardapios = await this.cardapios(u.tenantId, lojas);
    const nome = (id: string | null): string => (id ? lojas.find((l) => l.id === id)?.nome : lojas.length === 1 ? lojas[0].nome : 'Todas as lojas') ?? '';

    const lidos = await Promise.all(cardapios.filter((c) => c.ativo).map((c) => this.fatosDe(u.tenantId, c, nome(c.unidadeId))));
    // `noRegem` é o que a tela mostra; o valor cru não vai.
    const fatos = emOrdem(lidos.flatMap((l) => l.fatos)).map((f) => ({ ...f, regem: undefined, situacao: situacaoDoFato(f), noRegem: noRegem(f) }));
    const conta = (s: SituacaoDoFato): number => fatos.filter((f) => f.situacao === s).length;
    const feriado = lidos.map((l) => l.feriado).filter((d): d is string => !!d).sort()[0] ?? null;
    // O presidente vê os pedidos de todas as lojas: o topo da tela sempre tem uma escolhida, e o pedido da outra ficaria sem resposta.
    const dosPedidos = ehPresidente(u) ? await exigirLojas(this.db, u, null) : lojas;
    const [chegou, pedidos] = await Promise.all([this.quemChegou(u.tenantId, lojas, hoje), this.pedidosAbertos(u, dosPedidos)]);
    return {
      presidente: ehPresidente(u),
      hoje,
      cardapios: cardapios.map((c) => ({ id: c.id, unidadeId: c.unidadeId, loja: nome(c.unidadeId), ativo: c.ativo, leem: c.leem })),
      fatos,
      contagem: { todos: fatos.length, diferente: conta('diferente'), branco: conta('branco'), preencher: conta('preencher'), certo: conta('certo') },
      proxima: proximaConferencia(hoje, feriado),
      chegou,
      pedidos,
    };
  }

  /** Os cardápios das lojas à vista. O que vale para a empresa inteira aparece para todos. */
  private async cardapios(tenantId: string, lojas: readonly Loja[]): Promise<Cardapio[]> {
    return linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.token, c.unidade_id::text as "unidadeId", c.ativo, coalesce(v.leem, true) as leem
          from cardapio_config c left join assistente_vitrine v on v.cardapio_id = c.id and v.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.token is not null and (c.unidade_id is null or c.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]))
         order by c.unidade_id nulls first, c.id`),
    ).map((c) => ({ id: c.id, token: c.token, unidadeId: c.unidadeId ?? null, ativo: c.ativo !== false, leem: c.leem !== false }));
  }

  private async fatosDe(tenantId: string, c: Cardapio, loja: string): Promise<{ fatos: Fato[]; feriado: string | null }> {
    const [menu, feriados] = await Promise.all([this.cardapio.menu(c.token).then((m) => menuParaOPublico(m as any)), this.feriadosSemResposta(tenantId, c.unidadeId)]);
    return fatosDaLoja({ unidadeId: c.unidadeId, nome: loja, cardapioId: c.id }, menu, feriados);
  }

  /** O ponto facultativo não pede resposta: a loja abre como sempre. */
  private async feriadosSemResposta(tenantId: string, unidadeId: string | null): Promise<FeriadoSemResposta[]> {
    const { itens } = await this.dias.semResposta(tenantId, unidadeId, 30);
    return (itens as any[]).filter((i) => i.origem !== 'ponto_facultativo').map((i) => ({ data: i.data, nome: i.nome, normal: i.normal ?? null }));
  }

  /** Os últimos 30 dias, por assistente. É tudo o que existe: a tabela não tem pessoa, pedido nem hora. */
  private async quemChegou(tenantId: string, lojas: readonly Loja[], hoje: string) {
    const desde = somarDias(hoje, -(DIAS_DA_CONTA - 1));
    const lidas = linhas(
      await this.db.execute(sql`
        select assistente, sum(visitas)::int as n from assistente_chegada
         where tenant_id = ${tenantId}::uuid and dia between ${desde}::date and ${hoje}::date and (unidade_id is null or unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]))
         group by assistente order by sum(visitas) desc, assistente collate "C"`),
    ).filter((l) => ehAssistente(l.assistente));
    const por = lidas.map((l) => ({ assistente: l.assistente as Assistente, nome: NOME_DO_ASSISTENTE[l.assistente as Assistente], quantos: Number(l.n) }));
    return { dias: DIAS_DA_CONTA, desde, total: por.reduce((s, x) => s + x.quantos, 0), por };
  }

  /** O que os gerentes pediram e ninguém respondeu. O gerente vê só o que ele pediu. */
  private async pedidosAbertos(u: AuthUser, lojas: readonly Loja[]) {
    const meus = ehPresidente(u) ? sql`` : sql`and p.pedido_por = ${u.colaboradorId}::uuid`;
    return linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.alvo, p.unidade_id::text as "unidadeId", c.nome as quem, ${sqlInstante(sql`p.criado_em`)} as em
          from assistente_pedido p left join colaborador c on c.id = p.pedido_por and c.tenant_id = p.tenant_id
         where p.tenant_id = ${u.tenantId}::uuid and p.tipo = 'item' and p.situacao = 'aberto' and p.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) ${meus}
         order by p.criado_em, p.id limit 100`),
    ).map((p) => ({
      id: p.id, item: p.alvo as ItemDaVitrine, nome: NOME_DO_ITEM[p.alvo as ItemDaVitrine] ?? 'Outro item', unidadeId: p.unidadeId,
      loja: lojas.find((l) => l.id === p.unidadeId)?.nome ?? '', quem: p.quem ?? 'Quem já saiu', em: p.em,
    }));
  }

  /** "Deixar os assistentes lerem o cardápio". Só o presidente. */
  async mudar(u: AuthUser, cardapioId: string, dto: any) {
    const leem = exigirBooleano(lerCorpo(dto, ['leem']).leem, 'Deixar os assistentes lerem o cardápio');
    const antes = await this.db.transaction(async (tx) => {
      // A linha do cardápio travada: dois cliques juntos gravam um depois do outro, e a trilha conta a ordem certa.
      const [c] = linhas(
        await tx.execute(sql`
          select c.id::text as id, c.unidade_id::text as "unidadeId", coalesce((select v.leem from assistente_vitrine v where v.cardapio_id = c.id), true) as leem
            from cardapio_config c where c.id = ${cardapioId}::uuid and c.tenant_id = ${u.tenantId}::uuid for update of c`),
      );
      if (!c) throw naoAchei('Cardápio não encontrado.', 'CARDAPIO_NAO_ENCONTRADO');
      if ((c.leem !== false) === leem) return null;
      await tx.execute(sql`
        insert into assistente_vitrine (cardapio_id, tenant_id, leem, mudado_por) values (${c.id}::uuid, ${u.tenantId}::uuid, ${leem}, ${u.colaboradorId}::uuid)
        on conflict (cardapio_id) do update set leem = excluded.leem, mudado_por = excluded.mudado_por, mudado_em = clock_timestamp()`);
      await this.auditoria.registrarNaTransacao(tx, auditar(u, leem ? 'assistentes_ligados' : 'assistentes_desligados', { de: !leem, para: leem }, c.id, c.unidadeId ?? null));
      return c;
    });
    return { id: cardapioId, leem, mudou: !!antes };
  }

  /** O gerente pede que o presidente acerte um item da loja dele. Pedir de novo o que já está aberto não faz outro. */
  async pedir(u: AuthUser, unidade: string | null, dto: any) {
    const item = lerCorpo(dto, ['item']).item as ItemDaVitrine;
    if (!ITENS.includes(item)) throw recusa('Escolha o que pedir.', 'ITEM_INVALIDO');
    const loja = await lojaEmUso(this.db, u, unidade);
    const [novo] = linhas(
      await this.db.execute(sql`
        insert into assistente_pedido (tenant_id, tipo, unidade_id, pedido_por, alvo) values (${u.tenantId}::uuid, 'item', ${loja.id}::uuid, ${u.colaboradorId}::uuid, ${item})
        on conflict (tenant_id, tipo, unidade_id, pedido_por, alvo) where situacao = 'aberto' do nothing returning id::text as id`),
    );
    if (novo) await this.auditoria.registrar(auditar(u, 'assistentes_pedido', { item }, novo.id, loja.id));
    return { pedido: true, repetido: !novo };
  }

  /** O presidente resolve: já acertou, ou agora não. Só o que ainda está aberto. */
  async responder(u: AuthUser, id: string, dto: any) {
    const { situacao } = lerCorpo(dto, ['situacao']);
    if (situacao !== 'feito' && situacao !== 'agora_nao') throw recusa('Escolha a resposta.', 'RESPOSTA_INVALIDA');
    const [p] = UUID.test(id)
      ? linhas(
          await this.db.execute(sql`
            update assistente_pedido set situacao = ${situacao}, respondido_em = clock_timestamp(), respondido_por = ${u.colaboradorId}::uuid
             where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and tipo = 'item' and situacao = 'aberto' returning id::text as id, alvo, unidade_id::text as "unidadeId"`),
        )
      : [];
    if (!p) throw naoAchei('Este pedido já foi respondido.', 'PEDIDO_FECHADO');
    await this.auditoria.registrar(auditar(u, 'assistentes_pedido_respondido', { item: p.alvo, situacao }, p.id, p.unidadeId));
    return { id: p.id, situacao };
  }

  /**
   * Alguém chegou por um assistente. Público: aceita só um nome da lista e soma um no dia da loja. A resposta é sempre a mesma, exista a loja ou
   * não, e a falha não chega a quem está abrindo o cardápio.
   */
  async chegou(token: string, assistente: unknown): Promise<{ ok: true }> {
    if (!ehAssistente(assistente) || !/^[A-Za-z0-9_-]{6,64}$/.test(token)) return { ok: true };
    try {
      await this.db.execute(sql`
        insert into assistente_chegada (tenant_id, unidade_id, dia, assistente)
        select c.tenant_id, c.unidade_id, ${hojeISO()}::date, ${assistente} from cardapio_config c where c.token = ${token} and c.ativo
        on conflict (tenant_id, unidade_id, dia, assistente) do update set visitas = assistente_chegada.visitas + 1`);
    } catch (e) {
      this.logger.warn(`a chegada por um assistente não foi contada (${semOsDados(e)})`);
    }
    return { ok: true };
  }
}
