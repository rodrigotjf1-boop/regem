import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { ehGestor } from '../../auth/niveis';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pedidoExterno } from '../../db/schema';
import { linhasDeDesconto, type LinhaDeDesconto } from '../../common/desconto-da-fidelidade';
import { formaDoPedidoPago, normalizarFormaPagamento } from '../../common/formas-pagamento-normaliza';
import { prazoParaOAcompanhar } from '../../common/prazo-do-pedido';
import { soDaGestaoSql } from '../cardapio/assuntos-do-atendente';
import { centavosDevidosNaPorta, nadaAReceberNaPorta, pedidoSemCusto } from '../delivery/valor-na-porta';
import { numeroParaOCliente } from '../whatsapp/pedidos-do-robo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DO CASO (protótipo `mockups/regem-atendimento-limpo.html`, 30/12/2026): o que o painel "Pedido" da tela Atendimento e do app mostram —
// as horas, o endereço, os itens, o total e como o cliente paga. Só leitura, e só o que serve a quem conversa com o cliente: o código de entrega
// dele nunca vem (é o segredo que confirma a entrega — ERR-1544), nem o CPF da nota, nem o pedido cru do canal.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ItemDoPedidoDoCaso = {
  descricao: string;
  quantidade: number;
  /** As escolhas numa linha só, como o canal grava ("Batata média · Coca-Cola"); no nosso cardápio elas vêm no nome. */
  complementos: string | null;
  observacao: string | null;
  /** O valor da linha em reais; null = o canal não mandou. */
  valor: number | null;
  /** Há escolhas no fim do nome, entre parênteses (a tela as põe uma por linha). */
  temOpcoes: boolean;
};

export type PedidoDoCaso = {
  id: string;
  /** O número que o cliente recebeu; sem ele, a senha do dia. */
  numero: string | null;
  canal: string;
  tipo: string;
  situacao: string;
  agendadoPara: string | null;
  recebidoEm: string;
  /** Até quando foi prometido (o tempo da loja ou a hora do app). null = não há promessa que se possa dizer. */
  previstoPara: string | null;
  prontoEm: string | null;
  saiuEm: string | null;
  entregueEm: string | null;
  canceladoEm: string | null;
  motivoCancelamento: string | null;
  cliente: string | null;
  endereco: string | null;
  referencia: string | null;
  observacao: string | null;
  entregador: string | null;
  itens: ItemDoPedidoDoCaso[];
  taxaEntrega: number;
  descontos: LinhaDeDesconto[];
  total: number;
  pagamento: {
    /** "Pix", "Crédito", "Dinheiro"… null = não informado. */
    forma: string | null;
    situacao: 'pago' | 'sem_custo' | 'aguardando' | 'na_entrega';
    /** O que falta receber do cliente, em reais. */
    aReceber: number;
    trocoPara: number | null;
  };
};

const texto = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return s || null;
};
const reais = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
const instante = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Cada canal grava o item num formato: aqui sai um só. O que não veio fica vazio, nunca zero (V20). */
export function itensDoPedidoDoCaso(gravados: unknown): ItemDoPedidoDoCaso[] {
  let lista: unknown = gravados;
  if (typeof lista === 'string') {
    try {
      lista = JSON.parse(lista);
    } catch {
      lista = [];
    }
  }
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((i: any) => i && typeof i === 'object')
    .map((i: any) => {
      const qtd = Number(i.quantidade ?? 1);
      const quantidade = Number.isFinite(qtd) && qtd > 0 ? qtd : 1;
      const daLinha = i.total != null && i.total !== '' ? Number(i.total) : i.precoUnitario != null && i.precoUnitario !== '' ? Number(i.precoUnitario) * quantidade : NaN;
      return {
        descricao: texto(i.descricao ?? i.nome) ?? 'Item sem nome',
        quantidade,
        complementos: typeof i.complementos === 'string' ? texto(i.complementos) : null,
        observacao: texto(i.observacao),
        valor: Number.isFinite(daLinha) ? reais(daLinha) : null,
        temOpcoes: Array.isArray(i.opcaoIds) && i.opcaoIds.length > 0,
      };
    });
}

/** O endereço numa linha: os campos separados quando há a rua; senão, o texto que o canal mandou. */
function enderecoEmLinha(p: { enderecoRua?: unknown; enderecoNumero?: unknown; enderecoBairro?: unknown; endereco?: unknown }): string | null {
  const rua = texto(p.enderecoRua);
  if (!rua) return texto(p.endereco);
  const numero = texto(p.enderecoNumero);
  const bairro = texto(p.enderecoBairro);
  return `${rua}${numero ? `, ${numero}` : ''}${bairro ? ` · ${bairro}` : ''}`;
}

@Injectable()
export class PedidoDoCasoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /**
   * O pedido ligado ao caso; `pedido: null` = o caso não tem pedido. 404 quando o caso não é da empresa ou não é para este perfil — a mesma régua da
   * fila (o recado ao responsável só a gestão vê), e a recusa não diz que ele existe (V130).
   */
  async ler(user: AuthUser, id: string): Promise<{ pedido: PedidoDoCaso | null }> {
    if (!UUID_RE.test(String(id ?? ''))) throw new NotFoundException('Caso não encontrado.');
    const r: any = await this.db.execute(sql`
      select c.pedido_id as "pedidoId"
        from atendimento_chamado c
       where c.tenant_id = ${user.tenantId}::uuid and c.id = ${id}::uuid
             ${ehGestor(user.categoria) ? sql`` : sql`and not ${soDaGestaoSql('c', user.colaboradorId)}`}`);
    const caso = (r?.rows ?? r)?.[0];
    if (!caso) throw new NotFoundException('Caso não encontrado.');
    if (!caso.pedidoId) return { pedido: null };
    const [p] = await this.db
      .select()
      .from(pedidoExterno)
      .where(and(eq(pedidoExterno.id, String(caso.pedidoId)), eq(pedidoExterno.tenantId, user.tenantId)))
      .limit(1);
    if (!p) return { pedido: null };
    const semCusto = pedidoSemCusto(p);
    const nada = nadaAReceberNaPorta(p);
    const aguardando = !nada && p.statusPagamento === 'aguardando';
    const troco = reais(p.trocoPara);
    const prazo = (await prazoParaOAcompanhar(this.db, user.tenantId, [p])).get(p.id);
    return {
      pedido: {
        id: p.id,
        numero: numeroParaOCliente(p),
        canal: p.canal,
        tipo: p.tipo,
        situacao: p.status,
        agendadoPara: instante(p.agendamento),
        recebidoEm: instante(p.criadoEm) as string,
        previstoPara: prazo ? prazo.prometidoAte.toISOString() : null,
        prontoEm: instante(p.prontoEm),
        saiuEm: instante(p.despachadoEm),
        entregueEm: instante(p.entregueEm) ?? instante(p.concluidoEm),
        canceladoEm: instante(p.canceladoEm),
        motivoCancelamento: texto(p.motivoCancelamento),
        cliente: texto(p.clienteNome),
        endereco: p.tipo === 'retirada' ? null : enderecoEmLinha(p),
        referencia: p.tipo === 'retirada' ? null : texto(p.enderecoReferencia),
        observacao: texto(p.observacao),
        entregador: texto(p.entregadorNome),
        itens: itensDoPedidoDoCaso(p.itens),
        taxaEntrega: reais(p.taxaEntrega),
        descontos: linhasDeDesconto(p),
        total: reais(p.total),
        pagamento: {
          // O pago que o canal não detalhou nunca sai "A combinar" (ERR-2019).
          forma: semCusto || !texto(p.formaPagamento) ? null : (formaDoPedidoPago(normalizarFormaPagamento(p.formaPagamento, p.raw).label, nada) ?? null),
          situacao: semCusto ? 'sem_custo' : nada ? 'pago' : aguardando ? 'aguardando' : 'na_entrega',
          aReceber: nada ? 0 : centavosDevidosNaPorta(p.total, p.pagamentos, p) / 100,
          trocoPara: !nada && troco > 0 ? troco : null,
        },
      },
    };
  }
}
