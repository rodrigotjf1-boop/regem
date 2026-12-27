import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { sqlUnidade } from '../../common/filtro-unidade';
import type { AuthUser } from '../../auth/auth-user';
import {
  grupoDaSituacao,
  ondeFoi,
  RESPOSTAS_DO_DONO,
  situacaoDoPixTransferido,
  type GrupoDaLista,
  type RespostaDoDono,
  type SituacaoDoPixTransferido,
} from './pix-transferido.lista';

/* eslint-disable @typescript-eslint/no-explicit-any */

const DIAS_DA_LISTA = 30;
const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PixTransferidoNaLista {
  id: string;
  em: string;
  valorCentavos: number;
  onde: string;
  loja: string | null;
  /** O nome da venda: o do pedido, ou o de quem pagou, se foi dito. */
  cliente: string | null;
  recebidoPor: string | null;
  donoConfirmouNaHora: boolean;
  situacao: SituacaoDoPixTransferido;
  grupo: GrupoDaLista;
  /** A hora em que o presidente respondeu; `null` = só o que quem recebeu disse. */
  respondidoEm: string | null;
  /** A linha da resposta como a tela viu: volta na próxima resposta (0 = nenhuma ainda). */
  versao: number;
}

@Injectable()
export class PixTransferidoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** Os recebimentos dos últimos 30 dias e, de antes, só os que ainda esperam o dono: o que ele não respondeu não some da lista. */
  async listar(tenantId: string, unidade: string | null) {
    const linhas = (await this.ler(tenantId, sqlUnidade('l.unidade_id', unidade))).filter((x) => x.recente || x.linha.grupo === 'esperando').map((x) => x.linha);
    const contagem: Record<GrupoDaLista | 'todos', number> = { esperando: 0, confirmado: 0, nao_caiu: 0, todos: linhas.length };
    for (const l of linhas) contagem[l.grupo]++;
    return {
      dias: DIAS_DA_LISTA,
      contagem,
      // O que foi para a conta do dono: sem o que não caiu e sem o que já voltou ao cliente.
      totalCentavos: linhas.filter((l) => l.situacao !== 'nao_caiu' && l.situacao !== 'devolvido').reduce((s, l) => s + l.valorCentavos, 0),
      linhas,
    };
  }

  /**
   * A resposta do dono. Só grava sobre a versão que a tela mostrou: a outra tela que respondeu no meio vence, e esta recebe 409 com a linha de
   * agora (V141). "Não caiu" não cancela a venda (o dono decide com a equipe); "Já devolvi" só na venda cancelada.
   */
  async responder(user: AuthUser, id: string, dto: any): Promise<PixTransferidoNaLista> {
    const resposta = dto?.resposta as RespostaDoDono;
    if (!RESPOSTAS_DO_DONO.includes(resposta)) throw new BadRequestException('Diga se o Pix caiu na conta, se não caiu ou se já foi devolvido.');
    const versao = dto?.versao;
    if (!Number.isInteger(versao) || versao < 0) throw new BadRequestException('Atualize a página para ver como está este pagamento.');
    const antes = await this.uma(user.tenantId, id);
    if (!antes) throw new NotFoundException('Pagamento não encontrado.');
    if (resposta === 'devolvido' && antes.situacao !== 'devolver')
      throw this.mudou('Este pagamento não tem nada a devolver agora. Veja como ele está.', antes);
    const caiu = resposta !== 'nao_caiu';
    const devolve = resposta === 'devolvido';
    const r: any = versao === 0
      ? await this.db.execute(sql`
          insert into pix_transferido_resposta (lancamento_id, tenant_id, caiu, respondido_por, devolvido_por, devolvido_em)
          values (${id}::uuid, ${user.tenantId}::uuid, ${caiu}, ${this.pessoa(user)}::uuid,
                  ${devolve ? this.pessoa(user) : null}::uuid, case when ${devolve} then clock_timestamp() end)
          on conflict (lancamento_id) do nothing
          returning versao`)
      : await this.db.execute(sql`
          update pix_transferido_resposta
             set caiu = ${caiu}, versao = versao + 1,
                 respondido_por = case when ${devolve} then respondido_por else ${this.pessoa(user)}::uuid end,
                 respondido_em = case when ${devolve} then respondido_em else clock_timestamp() end,
                 devolvido_por = case when ${devolve} then ${this.pessoa(user)}::uuid end,
                 devolvido_em = case when ${devolve} then clock_timestamp() end
           where lancamento_id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid and versao = ${versao}
          returning versao`);
    const agora = (await this.uma(user.tenantId, id)) ?? antes;
    if (!(r.rows ?? r).length) throw this.mudou('Este pagamento foi respondido em outra tela. Veja como ele ficou.', agora);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'financeiro',
      acao: `pix_transferido_${resposta}`,
      detalhe: { antes: antes.situacao, depois: agora.situacao, valorCentavos: agora.valorCentavos, onde: agora.onde },
      entidadeTipo: 'lancamento_caixa',
      entidadeId: id,
    });
    return agora;
  }

  private mudou(message: string, linha: PixTransferidoNaLista): ConflictException {
    return new ConflictException({ message, code: 'PIX_TRANSFERIDO_MUDOU', details: { linha } });
  }

  /** A sessão de suporte não é uma pessoa da empresa: a resposta fica sem o id, e a auditoria guarda quem foi. */
  private pessoa(user: AuthUser): string | null {
    return EH_UUID.test(String(user.colaboradorId ?? '')) ? user.colaboradorId : null;
  }

  private async uma(tenantId: string, id: string): Promise<PixTransferidoNaLista | null> {
    if (!EH_UUID.test(String(id ?? ''))) return null;
    return (await this.ler(tenantId, sql`and l.id = ${id}::uuid`))[0]?.linha ?? null;
  }

  private async ler(tenantId: string, onde: ReturnType<typeof sql>): Promise<{ recente: boolean; linha: PixTransferidoNaLista }[]> {
    const r: any = await this.db.execute(sql`
      select l.id, l.valor, l.created_at as em, l.created_at >= now() - make_interval(days => ${DIAS_DA_LISTA}) as recente,
             l.conferencia ->> 'donoConfirmou' = 'true' as dono_confirmou,
             u.nome as loja, quem.nome as recebido_por,
             coalesce(nullif(btrim(p.cliente_nome), ''), nullif(btrim(c.cliente), '')) as cliente,
             p.numero as pedido_numero, p.tipo as pedido_tipo, c.mesa, c.senha,
             exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.comanda_id = l.comanda_id and e.estorno_de = l.id) as estornado,
             d.caiu, d.devolvido_em, d.respondido_em, coalesce(d.versao, 0) as versao
        from lancamento_caixa l
        left join comanda c on c.id = l.comanda_id and c.tenant_id = l.tenant_id
        left join lateral (
          select pe.numero, pe.tipo, pe.cliente_nome from pedido_externo pe
           where pe.tenant_id = l.tenant_id and pe.comanda_id = l.comanda_id order by pe.criado_em, pe.id limit 1) p on true
        left join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id
        left join colaborador quem on quem.id = l.criado_por_id and quem.tenant_id = l.tenant_id
        left join pix_transferido_resposta d on d.lancamento_id = l.id and d.tenant_id = l.tenant_id
       where l.tenant_id = ${tenantId}::uuid and l.conferencia is not null and l.tipo = 'entrada' and l.estorno_de is null
         and l.forma ~* '^pix[ _]transferido$' ${onde}
       order by l.created_at desc, l.id`);
    return (r.rows ?? r).map((x: any) => {
      const situacao = situacaoDoPixTransferido({
        donoConfirmou: x.dono_confirmou === true,
        estornado: x.estornado === true,
        resposta: x.caiu == null ? null : { caiu: x.caiu === true, devolvido: x.devolvido_em != null },
      });
      return {
        recente: x.recente === true,
        linha: {
          id: x.id,
          em: new Date(x.em).toISOString(),
          valorCentavos: Math.round(Number(x.valor) * 100),
          onde: ondeFoi({ pedidoNumero: x.pedido_numero, pedidoTipo: x.pedido_tipo, mesa: x.mesa, senha: x.senha }),
          loja: x.loja ?? null,
          cliente: x.cliente ?? null,
          recebidoPor: x.recebido_por ?? null,
          donoConfirmouNaHora: x.dono_confirmou === true,
          situacao,
          grupo: grupoDaSituacao(situacao),
          respondidoEm: x.respondido_em ? new Date(x.respondido_em).toISOString() : null,
          versao: Number(x.versao),
        },
      };
    });
  }
}
