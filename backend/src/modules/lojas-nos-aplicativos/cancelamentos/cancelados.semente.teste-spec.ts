// SÓ PARA AS SPECS dos cancelamentos para contestar (o jest só roda `.spec.ts`): os dez cancelamentos do protótipo no Postgres, como os canais e a
// loja os gravam. O relógio é o do protótipo, 11/01/2027 às 11:10, passado a cada chamada: a prova vale em qualquer dia do ano. Tudo inventado.
import { randomUUID } from 'node:crypto';
import { inserir } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import type { Bancada, Casa } from '../aplicativos.semente.teste-spec';
import { ENTREGUE_COM_CODIGO } from '../../../common/contestar-no-aplicativo';

export const AGORA = new Date('2027-01-11T11:10:00-03:00');
/** O dia e a hora no relógio da loja: `em('05', '18:32')`. */
export const em = (dia: string, hora: string): string => new Date(`2027-01-${dia}T${hora}:00-03:00`).toISOString();

export type NovoCancelado = {
  numero: string;
  loja?: string | null;
  canal?: string;
  total?: number;
  dia?: string;
  entrou?: string;
  cancelou?: string;
  /** Falso: a loja não confirmou o pedido. */
  aceito?: boolean;
  pronto?: string;
  saiu?: string;
  entregue?: string;
  /** Quem levou: 'IFOOD' é o entregador do aplicativo. */
  porQuem?: 'MERCHANT' | 'IFOOD';
  motivo?: string | null;
  mais?: Record<string, unknown>;
};

export async function cancelado(b: Pick<Bancada, 'q'>, casa: Pick<Casa, 't' | 'lojas'>, o: NovoCancelado): Promise<string> {
  const { numero, canal = 'ifood', dia = '10', entrou = '19:00', cancelou = '19:30', total = 50, aceito = true } = o;
  const na = (h?: string) => (h ? em(dia, h) : null);
  return inserir(b.q, 'pedido_externo', {
    tenant_id: casa.t, unidade_id: o.loja === undefined ? casa.lojas[0] : o.loja, canal, external_id: randomUUID(), display_id: numero, numero: 7, tipo: 'entrega', status: 'cancelado', total: total.toFixed(2),
    cliente_nome: 'Cliente Inventado', cliente_telefone: '0800 000 0000', endereco: 'Rua Inventada, 10', raw: canal === '99food' ? { delivery_type: 2 } : { delivery: { deliveredBy: o.porQuem ?? 'MERCHANT' } },
    criado_em: na(entrou), confirmado_em: aceito ? na(entrou) : null, pronto_em: na(o.pronto), despachado_em: na(o.saiu), entregue_em: na(o.entregue), cancelado_em: na(cancelou),
    motivo_cancelamento: o.motivo === undefined ? `Cancelado pelo ${canal}` : o.motivo, ...o.mais,
  });
}
/** O caso da disputa (ou o pedido de cancelamento da 99), como a Central o guarda. */
export const caso = (b: Pick<Bancada, 'q'>, casa: Pick<Casa, 't' | 'lojas'>, pedido: string, dia: string, pediu: string, decisao: string | null, detalhe: Record<string, unknown> = {}, tipo = 'disputa'): Promise<string> =>
  inserir(b.q, 'atendimento_chamado', {
    tenant_id: casa.t, unidade_id: casa.lojas[0], tipo, canal: tipo === 'disputa' ? 'ifood' : '99food', pedido_id: pedido, status: 'resolvido', decisao, criado_em: em(dia, pediu),
    detalhe: { ...(tipo === 'disputa' ? { disputa: { criadaEm: em(dia, pediu) } } : {}), ...detalhe },
  });
export const mensagem = (b: Pick<Bancada, 'q'>, casa: Pick<Casa, 't' | 'lojas'>, pedido: string, quando: string, autor: 'cliente' | 'loja' | 'robo' | 'equipe' | 'aviso', mais: Record<string, unknown> = {}): Promise<string> => {
  const entrada = autor === 'cliente' || autor === 'loja';
  return inserir(b.q, 'chat_plataforma_msg', {
    tenant_id: casa.t, unidade_id: casa.lojas[0], canal: 'ifood', pedido_id: pedido, direcao: entrada ? 'entrada' : 'saida', autor, texto: 'mensagem inventada', estado: entrada ? 'recebida' : 'enviada', criado_em: quando,
    enviado_em: entrada ? null : quando, ...mais,
  });
};
export const dito = (b: Pick<Bancada, 'q'>, casa: Pick<Casa, 't'>, pedido: string, loja: string, marca: Record<string, unknown>) =>
  b.q(
    `insert into aplicativo_contestacao (pedido_id, tenant_id, unidade_id, ${Object.keys(marca).join(', ')}) values ($1, $2, $3, ${Object.keys(marca).map((_, i) => `$${i + 4}`).join(', ')})`,
    [pedido, casa.t, loja, ...Object.values(marca)],
  );

/** Os dez do protótipo, nas duas lojas dele. Devolve o id de cada um pelo número. */
export async function osDezDoDesenho(b: Pick<Bancada, 'q'>, casa: Pick<Casa, 't' | 'lojas'>): Promise<Record<string, string>> {
  const [norte, centro] = casa.lojas;
  const id: Record<string, string> = {};
  const novo = async (o: NovoCancelado) => (id[o.numero] = await cancelado(b, casa, o));

  await novo({ numero: '4755', loja: norte, dia: '05', entrou: '18:32', pronto: '18:58', saiu: '19:06', cancelou: '19:20', total: 118.9 });
  await caso(b, casa, id['4755'], '05', '19:12', 'recusado', { resposta: { acao: 'recusar', em: em('05', '19:16') } });

  await novo({ numero: '2207', loja: centro, canal: '99food', dia: '09', entrou: '12:20', pronto: '12:41', saiu: '12:47', entregue: '12:58', cancelou: '13:10', total: 58 });
  await inserir(b.q, 'audit_log', { tenant_id: casa.t, tipo: 'delivery', acao: ENTREGUE_COM_CODIGO, entidade_tipo: 'pedido_externo', entidade_id: id['2207'], detalhe: {}, created_at: em('09', '12:58') });

  await novo({ numero: '4790', loja: centro, dia: '07', entrou: '12:10', pronto: '12:29', saiu: '12:29', cancelou: '12:55', total: 64.8, motivo: 'Cliente não atende (autorizado por Fulano de Tal)' });
  await mensagem(b, casa, id['4790'], em('07', '12:38'), 'aviso', { motivo: 'chegando' });
  await mensagem(b, casa, id['4790'], em('07', '12:39'), 'robo');
  await mensagem(b, casa, id['4790'], em('07', '12:44'), 'loja');
  await mensagem(b, casa, id['4790'], em('07', '12:50'), 'equipe');

  await novo({ numero: '4821', loja: norte, dia: '08', entrou: '19:58', pronto: '20:31', cancelou: '20:42', total: 86.4 });
  await dito(b, casa, id['4821'], norte, { motivo_dito: 'logistica' });
  for (let i = 0; i < 14; i++) await inserir(b.q, 'comanda', { tenant_id: casa.t, unidade_id: norte, status: i % 2 ? 'fechada' : 'aberta', total: '30.00', aberta_em: em('08', `20:${String(i * 4).padStart(2, '0')}`) });

  const dobrado = await inserir(b.q, 'pedido_externo', {
    tenant_id: casa.t, unidade_id: centro, canal: 'ifood', external_id: randomUUID(), display_id: '4832', tipo: 'entrega', status: 'concluido', total: '47.30', criado_em: em('09', '20:51'), pronto_em: em('09', '21:02'), entregue_em: em('09', '21:20'),
  });
  await novo({ numero: '4833', loja: centro, dia: '09', entrou: '20:52', pronto: '21:01', cancelou: '21:05', total: 47.3, motivo: 'Pedido repetido', mais: { repetido_de: dobrado } });

  await novo({ numero: '4801', loja: centro, dia: '08', entrou: '11:40', cancelou: '12:20', total: 71.9, motivo: 'cliente não respondeu' });
  await dito(b, casa, id['4801'], centro, { contestado_em: '2027-01-09', valor_centavos: 7190 });
  await novo({ numero: '4702', loja: norte, dia: '02', entrou: '19:30', cancelou: '20:15', total: 94.2 });
  await caso(b, casa, id['4702'], '02', '20:05', 'recusado', { resposta: { acao: 'recusar', em: em('02', '20:09') } });
  await dito(b, casa, id['4702'], norte, { contestado_em: '2027-01-04', valor_centavos: 9420, resposta: 'aceitou', respondido_em: em('06', '10:00'), voltou_em: '2027-01-08' });

  await novo({ numero: '4840', loja: centro, dia: '10', entrou: '19:30', cancelou: '20:10', total: 39.9 });
  await dito(b, casa, id['4840'], centro, { motivo_dito: 'automatico' });
  await novo({ numero: '4812', loja: norte, dia: '08', entrou: '12:50', cancelou: '13:30', total: 52 });
  await caso(b, casa, id['4812'], '08', '13:20', 'aceito', { resposta: { acao: 'aceitar', em: em('08', '13:25') } });
  await novo({ numero: '4770', loja: centro, dia: '06', entrou: '18:54', cancelou: '19:02', total: 71.5, aceito: false });
  return id;
}
