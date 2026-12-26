import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { uuidDeChave } from '../../common/id-deterministico';
import type { Depois } from '../../common/transacao-com-depois';
import type { DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { lerConta } from './conta-agora';
import { conflito, linhas, type Executor, type QuemFaz } from './contas.comum';
import { CATEGORIA_NO_TITULO, identidadeDaCobranca } from './contas.regras';
import { GravacaoDasContas } from './gravacao-das-contas.service';
import { textoDoMotivo, type TipoDaCobranca } from './quem-recebe';
import { QuemRecebeService, type Cobranca, type Lugar } from './quem-recebe.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A GUIA DA AGENDA DE OBRIGAÇÕES EM CONTAS A PAGAR — a porta única por onde ela entra. A agenda já conferiu a guia com a obrigação (o mês,
// a empresa, o vencimento e o valor), e o presidente já digitou o PIN: aqui a guia vira conta a pagar, na transação da agenda.
//
//  • Com a conferência de quem recebe ligada, passa por ela como qualquer cobrança: o que não confere fica SEGURADO em Contas a pagar,
//    e é de lá que se libera. A mesma cobrança que já está nas contas (a foto que o Mister lançou) só é ligada, nunca lançada de novo.
//  • Com ela desligada, a conta nasce pelo Financeiro de sempre.
//  • Nada aqui paga. A baixa é de Contas a pagar.

/** A guia que a agenda conferiu e o presidente aprovou com o PIN. */
export interface GuiaAprovada {
  /** O id da guia: a conta dela tem sempre o mesmo id. */
  id: string;
  /** Sempre uma loja: a guia da empresa toda entra pela matriz, porque a lista das contas é de uma loja por vez. */
  lojaId: string;
  categoria: 'imposto' | 'taxa';
  descricao: string;
  valorCentavos: number;
  vencimento: string;
  quemRecebe: string | null;
  codigoDeBarras: string | null;
  linhaDigitavel: string | null;
  /** O segmento do código de arrecadação (o do governo começa com 85). */
  segmento: number | null;
  pix: Cobranca['pix'];
  origem: 'digitada' | 'foto' | 'email';
  fotoRef: string | null;
}

export type GuiaNaConta =
  | { situacao: 'lancada'; contaId: string | null; tituloId: string; /** Esta cobrança já estava nas contas: só foi ligada. */ jaEstava: boolean }
  | { situacao: 'segurada'; contaId: string; motivos: string[] };

/** Que cobrança é: o código que começa com 8 é de arrecadação (as guias do governo); o outro é boleto de banco. */
function tipoDaCobranca(g: Pick<GuiaAprovada, 'codigoDeBarras' | 'pix'>): TipoDaCobranca {
  if (g.codigoDeBarras) return g.codigoDeBarras.startsWith('8') ? 'arrecadacao' : 'boleto';
  return g.pix ? 'pix' : 'sem_codigo';
}

@Injectable()
export class GuiaNasContasService {
  constructor(
    private readonly quemRecebe: QuemRecebeService,
    private readonly gravacao: GravacaoDasContas,
    private readonly financeiro: FinanceiroService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A cidade da loja, para a conferência de quem recebe. Ler ANTES de abrir a transação. */
  async lugarDaLoja(tenantId: string, lojaId: string | null): Promise<Lugar | null> {
    return contasConferidasLigada() ? this.quemRecebe.lugarDaLoja(tenantId, lojaId) : null;
  }

  /**
   * Põe a guia nas contas. Quem chama travou a linha da guia: dois toques juntos não chegam aqui duas vezes. `depois` roda com a
   * transação confirmada (a auditoria tem conexão própria).
   */
  async porAGuia(tx: DrizzleDB, depois: Depois, quem: QuemFaz, g: GuiaAprovada, lugar: Lugar | null): Promise<GuiaNaConta> {
    return contasConferidasLigada() ? this.comAConferencia(tx, depois, quem, g, lugar) : this.semAConferencia(tx, depois, quem, g);
  }

  private async comAConferencia(tx: DrizzleDB, depois: Depois, quem: QuemFaz, g: GuiaAprovada, lugar: Lugar | null): Promise<GuiaNaConta> {
    const { tenantId } = quem;
    const cobranca: Cobranca = {
      origem: g.origem,
      lojaId: g.lojaId,
      tipo: tipoDaCobranca(g),
      codigoDeBarras: g.codigoDeBarras,
      linhaDigitavel: g.linhaDigitavel,
      segmento: g.segmento,
      nome: g.quemRecebe,
      // O CNPJ escrito na guia é o de quem PAGA (a própria empresa), não o de quem recebe.
      documento: null,
      pix: g.pix,
      valorCentavos: g.valorCentavos,
      vencimento: g.vencimento,
      descricao: g.descricao,
      categoria: g.categoria,
      fornecedorId: null,
    };
    const guardada = await this.gravacao.guardar(tx, quem, cobranca, lugar, { id: uuidDeChave('guia-na-conta', tenantId, g.id), fotoRef: g.fotoRef }, depois);
    if (guardada.situacao === 'conferir') {
      const conta = await this.gravacao.travar(tx, tenantId, { id: guardada.id, contaId: guardada.id, tituloId: null });
      const { tituloId } = await this.gravacao.porNasContas(
        tx, quem, conta, { como: 'pin', categoria: g.categoria, fornecedorId: guardada.conferida.fornecedor?.id ?? null }, depois,
      );
      return { situacao: 'lancada', contaId: guardada.id, tituloId, jaEstava: false };
    }
    const conta = await lerConta(tx, tenantId, guardada.id);
    if (guardada.situacao === 'segurada') return { situacao: 'segurada', contaId: guardada.id, motivos: (conta?.motivos ?? []).map((m) => textoDoMotivo(m, true)) };
    if (!conta?.tituloId) throw conflito('Não foi possível achar a conta desta guia em Contas a pagar. Tente de novo.', 'CONTA_NAO_ENCONTRADA');
    return { situacao: 'lancada', contaId: guardada.id, tituloId: conta.tituloId, jaEstava: true };
  }

  private async semAConferencia(tx: DrizzleDB, depois: Depois, quem: QuemFaz, g: GuiaAprovada): Promise<GuiaNaConta> {
    const { tenantId } = quem;
    const ja = await this.jaNasContas(tx, tenantId, g);
    if (ja) return { situacao: 'lancada', ...ja, jaEstava: true };
    const t: any = await this.financeiro.criar(
      tenantId, quem.colaboradorId, quem.categoria,
      {
        tipo: 'pagar', descricao: g.descricao, valor: g.valorCentavos / 100, vencimento: g.vencimento, categoria: CATEGORIA_NO_TITULO[g.categoria] ?? undefined,
        recorrencia: 'nenhuma', fotoRef: g.fotoRef ?? undefined,
      } as any,
      g.lojaId,
      { tx, origem: 'manual' },
    );
    depois(() => this.auditoria.registrar({
      tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao: 'criou_titulo', entidadeTipo: 'titulo_financeiro', entidadeId: t.id,
      detalhe: { descricao: g.descricao, valor: g.valorCentavos / 100, tipo: 'pagar' },
    } as any));
    return { situacao: 'lancada', contaId: null, tituloId: String(t.id), jaEstava: false };
  }

  /** O mesmo código que já virou conta: pelo Mister, que leu o boleto na foto, ou pela conferência, quando ela estava ligada. */
  private async jaNasContas(tx: Executor, tenantId: string, g: GuiaAprovada): Promise<{ contaId: string | null; tituloId: string } | null> {
    const identidade = identidadeDaCobranca({ codigoDeBarras: g.codigoDeBarras, pix: g.pix });
    if (!identidade) return null;
    const [l] = linhas(
      await tx.execute(sql`
        select c.id::text as conta, t.id::text as titulo
          from conta_pagar c join titulo_financeiro t on t.id = c.titulo_id and t.tenant_id = c.tenant_id and t.status <> 'cancelado'
         where c.tenant_id = ${tenantId}::uuid and c.identidade = ${identidade} and c.situacao = 'lancada'
        union all
        select null, t.id::text
          from mister_documento d join titulo_financeiro t on t.id = d.titulo_id and t.tenant_id = d.tenant_id and t.tipo = 'pagar' and t.status <> 'cancelado'
         where d.tenant_id = ${tenantId}::uuid and d.codigo_barras = ${g.codigoDeBarras}::text and d.situacao = 'lancado'
         limit 1`),
    );
    return l ? { contaId: l.conta ?? null, tituloId: String(l.titulo) } : null;
  }
}
