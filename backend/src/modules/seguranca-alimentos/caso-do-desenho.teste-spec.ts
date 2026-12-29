import { randomUUID } from 'node:crypto';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import type { BancoDosAlimentos, LojaDoTeste } from './banco-dos-alimentos.teste-spec';

// O CASO DO DESENHO no banco de verdade: o pedido 4821 da véspera, a carne que entrou nele, as medidas daquele turno e quem estava na
// cozinha. A prova do caso e as respostas do roteiro de tela partem dele. Nenhum telefone, fornecedor ou pessoa daqui existe.

export const ONTEM = '2027-01-18';
/** 20:14 da véspera. */
export const NA_VESPERA = '2027-01-18T23:14:00Z';
/** 10:12 do dia do desenho: o cliente escreveu. */
export const ESCREVEU = '2027-01-19T13:12:00Z';
export const FONE = '5521900000037';
const relogio = relogioDaLoja('America/Sao_Paulo');

export interface OPedido {
  itens?: [produto: string, descricao: string, quantidade: number][];
  em?: string;
  loja?: LojaDoTeste | null;
  canal?: string;
  numero?: number;
  display?: string;
  telefone?: string | null;
  status?: string;
  t?: string;
  mais?: Record<string, unknown>;
}
/** Os dois lanches do desenho, a carne e a entrega dela. */
export interface OsPratos {
  bacon: string;
  batata: string;
  blend: string;
  entrega: string;
}

export function cenarioDoCaso(banco: BancoDosAlimentos) {
  const { q, T } = banco;
  let pratos: OsPratos;

  /** A cada prova: os dois pratos, a carne recebida e as medidas da cozinha ligadas no Centro. */
  const preparar = async (): Promise<OsPratos> => {
    const ficha = await banco.novo('ficha_tecnica', { tenant_id: T, nome: 'X-bacon especial' });
    const bacon = await banco.produto('X-bacon especial', { ficha });
    const batata = await banco.produto('Batata com queijo');
    const blend = await banco.insumo('Blend de carne', { unidade: 'KG' });
    const entrega = (await banco.compra(blend, '2027-01-15', { quantidade: 20, fornecedor: 'Frigorífico Serra Azul', sobra: 6, codigo: 'SA-77' })).lote as string;
    await banco.novo('cozinha_config', { id: randomUUID(), tenant_id: T, unidade_id: banco.centro.id, ligada: true });
    return (pratos = { bacon, batata, blend, entrega });
  };
  /** Um pedido com a venda dele. */
  const pedido = async (o: OPedido = {}): Promise<{ id: string; comanda: string }> => {
    const t = o.t ?? T;
    const loja = o.loja === undefined ? banco.centro.id : (o.loja?.id ?? null);
    const em = o.em ?? NA_VESPERA;
    const comanda = await banco.novo('comanda', { tenant_id: t, unidade_id: loja, status: 'fechada', aberta_em: em, fechada_em: em });
    for (const [produto, descricao, quantidade] of o.itens ?? [[pratos.bacon, 'X-bacon especial', 1]])
      await banco.novo('comanda_item', { tenant_id: t, comanda_id: comanda, produto_id: produto, descricao, quantidade, preco_unitario: 30 });
    const id = await banco.novo('pedido_externo', {
      tenant_id: t, unidade_id: loja, canal: o.canal ?? 'cardapio', numero: o.numero ?? 4821, display_id: o.display ?? null, cliente_telefone: o.telefone === undefined ? FONE : o.telefone,
      status: o.status ?? 'concluido', comanda_id: comanda, itens: '[]', criado_em: em, ...o.mais,
    });
    return { id, comanda };
  };
  /** O que a venda tirou do estoque, do lote quando se sabe. */
  const tirou = async (comanda: string, item: string, lote: string | null): Promise<void> => {
    const m = await banco.novo('movimento_estoque', {
      tenant_id: T, unidade_id: banco.centro.id, item_id: item, tipo: 'saida', motivo: 'venda', quantidade: 1, data: ONTEM, ref_tipo: 'venda', ref_id: comanda,
    });
    if (lote) await banco.novo('movimento_lote', { tenant_id: T, movimento_id: m, lote_id: lote, quantidade: 1 });
  };
  const equipamento = async (nome: string, medidas: [hora: string, valor: number, fora?: boolean][]): Promise<void> => {
    const dele = { tenant_id: T, unidade_id: banco.centro.id };
    const id = await banco.novo('aparelho', { id: randomUUID(), ...dele, nome, tipo: 'frio' });
    await banco.novo('cozinha_rotina', { id: randomUUID(), ...dele, aparelho_id: id, desde: '2027-01-01T08:00:00Z', horas: JSON.stringify(['17:00']), limite: 5 });
    for (const [hora, valor, fora] of medidas)
      await banco.novo('cozinha_medida', {
        id: randomUUID(), ...dele, aparelho_id: id, valor, limite: 5, fora: fora ?? false, medido_em: new Date(relogio.instante(ONTEM, hora)).toISOString(), origem: 'digitado',
      });
  };
  /** Alguém escalado das 18:00 às 23:00. `mexe`: a resposta da loja sobre a função; ausente, ninguém respondeu. */
  const naEscala = async (nome: string, funcao: string, o: { mexe?: boolean; dia?: string; presenca?: string; loja?: LojaDoTeste } = {}): Promise<string> => {
    const loja = o.loja ?? banco.centro;
    const pessoa = await banco.pessoa(T, nome, loja, { funcao });
    const f = await banco.funcao(T, funcao);
    if (o.mexe !== undefined) await q(`insert into alimentos_funcao (tenant_id, funcao_id, mexe) values ($1, $2, $3) on conflict do nothing`, [T, f, o.mexe]);
    const regra = await banco.escala(pessoa, loja, []);
    await q(
      `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id, presenca) select tenant_id, unidade_id, $2, turno_id, etiqueta_id, colaborador_id, $3 from escala_regra where id = $1`,
      [regra, o.dia ?? ONTEM, o.presenca ?? 'prevista'],
    );
    return pessoa;
  };
  const caso = (o: Parameters<BancoDosAlimentos['caso']>[0] = {}): Promise<string> =>
    banco.caso({ telefone: FONE, em: ESCREVEU, mensagem: 'Comi o lanche de vocês ontem e passei a noite passando mal.', ...o });
  /** O caso do desenho: o pedido 4821, das 20:14 da véspera, com os dois lanches. */
  const doDesenho = async (): Promise<string> => {
    const meu = await pedido({ itens: [[pratos.bacon, 'X-bacon especial', 1], [pratos.batata, 'Batata com queijo', 1]] });
    await tirou(meu.comanda, pratos.blend, pratos.entrega);
    return caso({ pedidoId: meu.id });
  };
  return { preparar, pedido, tirou, equipamento, naEscala, caso, doDesenho };
}
