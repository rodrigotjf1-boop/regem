import { randomUUID } from 'node:crypto';
import { somarDias } from '../../../common/data';
import { letras, type Bancada, type CasaDeTeste } from './bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do quadro (não roda sozinho): uma loja com algo em quase todas as áreas. `vezes` muda as quantidades de uma loja para a
// outra, e é o que mostra quando o número de uma vaza para a outra. Tudo conta a partir de "hoje": a prova passa em qualquer dia.

const HORA = 3_600_000;

export async function semearALoja(b: Bancada, casa: CasaDeTeste, loja: string, vezes: number, hoje: string, agora = new Date()): Promise<void> {
  const t = casa.tenantId;
  const [dia, ha] = [(n: number) => somarDias(hoje, n), (horas: number) => new Date(agora.getTime() - horas * HORA)];
  const cada = async (n: number, fazer: (i: number) => Promise<unknown>) => {
    for (let i = 0; i < n; i++) await fazer(i);
  };
  const daLoja = { tenant_id: t, unidade_id: loja };

  // Estoque e Segurança dos alimentos: abaixo do mínimo, um lote vencido e um que vence em 5 dias.
  await cada(vezes + 1, async (i) => {
    const item = await b.inserir('item_estoque', { ...daLoja, nome: `Insumo ${letras(8)}`, unidade_medida: 'kg', estoque_minimo: 10 });
    await b.inserir('lote', { ...daLoja, item_id: item.id, quantidade: 2, validade: dia(i ? -i : 5), entrada: dia(-20), esgotado: false });
  });
  // Compras: um pedido que passou da data e um que chega amanhã.
  await cada(vezes, () => b.inserir('compra_lista', { ...daLoja, nome: `Pedido ${letras(6)}`, data_recebimento: dia(-2) }));
  await b.inserir('compra_lista', { ...daLoja, nome: `Pedido ${letras(6)}`, data_recebimento: dia(1) });
  // Financeiro: vencidas, uma para amanhã e uma para depois da semana.
  const conta = (vencimento: string, valor: number) => b.inserir('titulo_financeiro', { ...daLoja, tipo: 'pagar', status: 'aberto', descricao: `Conta ${letras(8)}`, valor, vencimento });
  await cada(vezes, (i) => conta(dia(-3 - i), 80));
  await conta(dia(1), 210.5);
  await conta(dia(20), 999);
  // Vendas: as de ontem e o caixa que ninguém fechou.
  const ontem = new Date(`${dia(-1)}T18:00:00Z`);
  await cada(vezes * 2, async () => {
    const c = await b.inserir('comanda', { ...daLoja, status: 'fechada', total: 45, forma: 'Dinheiro', aberta_em: ontem, fechada_em: ontem, created_at: ontem });
    await b.inserir('comanda_pagamento', { tenant_id: t, comanda_id: c.id, forma: 'Dinheiro', valor: 45, created_at: ontem });
  });
  await b.inserir('caixa_sessao', { ...daLoja, status: 'aberta', valor_abertura: 100, aberta_em: ha(40 + vezes) });
  // Delivery: pedidos parados. Reputação: notas e a nota baixa que virou caso.
  await cada(vezes, async (i) => {
    const p = await b.inserir('pedido_externo', { ...daLoja, canal: 'ifood', external_id: randomUUID(), display_id: letras(4), tipo: 'entrega', status: 'novo', total: 60, itens: '[]', criado_em: ha(3) });
    await b.inserir('pedido_avaliacao', { ...daLoja, pedido_id: p.id, nota: i ? 5 : 4, origem: 'pagina', criado_em: ha(30) });
    await b.inserir('atendimento_chamado', { ...daLoja, tipo: 'avaliacao', status: 'aberto', cliente: 'Cliente de teste', mensagem: 'nota 2', criado_em: ha(4) });
  });
  // Pessoas: turnos sem gente nos próximos dias.
  const turno = await b.inserir('turno', { ...daLoja, nome: 'Noite', hora_inicio: '18:00', hora_fim: '23:00' });
  const setor = await b.inserir('setor', { ...daLoja, nome: `Setor ${letras(6)}` });
  const funcao = await b.inserir('funcao', { tenant_id: t, nome: `Função ${letras(8)}`, categoria: 'execucao', setor_id: setor.id });
  await cada(vezes, async (i) => {
    const vaga = await b.inserir('etiqueta', { ...daLoja, setor_id: setor.id, funcao_id: funcao.id, sigla: letras(5) });
    await b.inserir('escala_alocacao', { ...daLoja, data: dia(1 + i), turno_id: turno.id, etiqueta_id: vaga.id });
  });
  // Fiscal e Contabilidade: a loja emite, o certificado vence em 10 dias, e há notas do dia.
  await b.inserir('fiscal_config', { ...daLoja, ativo: true, regime: 'simples', crt: 1, uf: 'RJ', municipio: 'Rio de Janeiro', codigo_municipio: 3304557, cnpj: '' });
  await b.inserir('fiscal_credencial', { ...daLoja, cert_valido_ate: new Date(agora.getTime() + 10 * 24 * HORA + HORA) });
  await cada(vezes, (i) => b.inserir('nota_fiscal', { ...daLoja, serie: 1, numero: i + 1, status: 'autorizada', emitida_em: agora, simulada: false, valor_total: 45 }));
  // Licenças: papéis vencidos e um em dia.
  const papel = (tipo: string, vence: string) => b.inserir('vencimento_papel', { ...daLoja, tipo, categoria: 'licenca', nome: `Papel ${letras(8)}`, vence_em: vence, folga_dias: 30, quem_abre: 'loja', situacao: 'guardado' });
  await cada(vezes, () => papel('alvara', dia(-4)));
  await papel('bombeiros', dia(300));
  // Cozinha e Manutenção: os aparelhos (um parado) e os pedidos de conserto.
  await b.inserir('cozinha_config', { id: randomUUID(), ...daLoja, ligada: true });
  await cada(vezes, async (i) => {
    const a = await b.inserir('aparelho', { id: randomUUID(), ...daLoja, nome: `Freezer ${letras(5)}`, tipo: 'frio', em_uso: true });
    if (!i) await b.inserir('aparelho_parada', { id: randomUUID(), ...daLoja, aparelho_id: a.id, tipo: 'parou', dia: hoje, em: agora });
    await b.inserir('pedido_manutencao', { ...daLoja, titulo: `Conserto ${letras(5)}`, status: 'aberto' });
  });
  // Salão: a loja contou o que faz, tem show amanhã e cobrou o couvert em noites sem show.
  const couvert = await b.inserir('produto', { ...daLoja, nome: `Couvert ${letras(5)}`, preco_venda: 12 });
  await b.inserir('salao_config', {
    ...daLoja, bebida: true, musica: true, varanda: true, quilo: false, ingresso: false, lotacao: 100, itens: JSON.stringify([{ id: couvert.id, tipo: 'couvert' }]),
  });
  await b.inserir('salao_noite', { id: randomUUID(), ...daLoja, dia: dia(1), toca_de: '20:00', toca_ate: '23:00', abre: '18:00', fecha: '01:00', couvert_centavos: 1200 });
  await cada(vezes, async (i) => {
    const noite = new Date(`${dia(-3 - i)}T23:30:00Z`);
    const c = await b.inserir('comanda', { ...daLoja, status: 'fechada', total: 24, mesa: '4', forma: 'Dinheiro', aberta_em: noite, fechada_em: noite, created_at: noite });
    await b.inserir('comanda_item', { tenant_id: t, comanda_id: c.id, produto_id: couvert.id, descricao: 'Couvert', quantidade: 2, preco_unitario: 12 });
  });
  // Tecnologia: impressoras paradas.
  await cada(vezes, () => b.inserir('vigia_incidente', { ...daLoja, regra: 'impressora_parada', chave: randomUUID(), gravidade: 'atencao', publico: 'ambos', situacao: 'aberto' }));
}

/** O que é da empresa inteira: a agenda de impostos já aberta pelo presidente, e o iFood ligado, sem responder há 5 horas. */
export async function semearAEmpresa(b: Bancada, casa: CasaDeTeste, hoje: string): Promise<void> {
  await b.inserir('obrigacao_ajuste', { tenant_id: casa.tenantId, comecou_em: somarDias(hoje, -45) });
  await b.inserir('integracao', {
    tenant_id: casa.tenantId, canal: 'ifood', ativo: true, merchant_id: randomUUID(), config: JSON.stringify({ semRespostaDesde: new Date(Date.now() - 5 * HORA).toISOString() }),
  });
}
