import { randomUUID } from 'node:crypto';
import { LojaDoFiscal, em, insere, umPapel } from './a-loja-do-fiscal.teste-spec';
import { DOS } from './pasta-do-desenho.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS: os registros das duas lojas do protótipo, cada um na tabela da peça que o guarda, com os números do desenho. A pasta tem de sair igual lendo do
// banco. Os horários são todos escritos: a prova não depende do dia em que roda.

const DIA = 24 * 60 * 60_000;
/** Os dias de uma ponta à outra, as duas inteiras. */
export function osDias(de: string, ate: string): string[] {
  const l: string[] = [];
  for (let t = Date.parse(`${de}T12:00:00Z`); t <= Date.parse(`${ate}T12:00:00Z`); t += DIA) l.push(new Date(t).toISOString().slice(0, 10));
  return l;
}
const semana = (dia: string): number => new Date(`${dia}T12:00:00Z`).getUTCDay();

/** O PIN dos procedimentos não entra aqui: a assinatura vai direto na tabela dela, com o texto que se assinou. */
const OITO = ['higiene', 'limpeza', 'agua', 'pragas', 'treino', 'chegada', 'lixo', 'transporte'];
export const DA_NORTE = ['Sofia Lopes', 'Luana Reis', 'Diego Paz', 'Igor Nunes', 'Bruna Melo', 'Caíque Dias', 'Rosa Pires'] as const;
export const DO_CENTRO = ['Nilo Costa', 'Ana Vaz', 'Bia Torres', 'Téo Moura', 'Lia Campos', 'Davi Souto', 'Edu Braga', 'Rafa Lins'] as const;

export interface OsRegistros {
  camara: string;
  pessoas: Record<string, string>;
  bebidas: string[];
  /** Os três produtos que levam bebida, na ordem delas. */
  produtos: string[];
  picanha: string;
  /** A compra que ninguém achou a nota. */
  semNota: string;
  por: (tabela: string, linha: Record<string, unknown>) => Promise<any>;
  /** Uma venda do balcão com a bebida que cada produto levou, como o caixa a guarda. */
  vender: (loja: string, dia: string, itens: [bebida: number, doses: number][], mudar?: Record<string, unknown>) => Promise<string>;
  /** Uma compra que chegou: o recebimento, os itens e a entrada no estoque. */
  comprar: (loja: string, dia: string, numero: string | null, fornecedor: string | null, itens: [item: string, quantidade: number][], quem: string) => Promise<string>;
}

export async function semearOsRegistros(l: LojaDoFiscal): Promise<OsRegistros> {
  const por = (tabela: string, linha: Record<string, unknown>) => insere(l.pool, tabela, { tenant_id: l.T, ...linha });
  const pessoas: Record<string, string> = {};
  const funcao = async (nome: string): Promise<string> => (await por('funcao', { nome, categoria: 'execucao' })).id;
  const cozinheiro = await funcao('Cozinheiro');
  const atendente = await funcao('Atendente');
  const antes = em('2026-02-02');
  await l.q(`update colaborador set created_at = $2 where tenant_id = $1`, [l.T, antes]);
  for (const [nomes, loja, f] of [[DA_NORTE, l.NORTE, cozinheiro], [DO_CENTRO, l.CENTRO, atendente]] as const)
    for (const nome of nomes) pessoas[nome] = (await por('colaborador', { nome, unidade_id: loja, funcao_id: f, vinculo: 'clt', status: 'ativo', created_at: antes, jornada_tipo: '5x2' })).id;

  // ── a cozinha da Loja Norte: três medidas por dia na câmara fria, com os brancos e as duas vezes fora da faixa do desenho ──
  const [camara, freezer] = [randomUUID(), randomUUID()];
  const HORAS = ['14:00', '17:00', '23:00'];
  await por('cozinha_config', { id: randomUUID(), unidade_id: l.NORTE, ligada: true });
  for (const [id, nome, tipo, limite] of [[camara, 'Câmara fria', 'frio', 5], [freezer, 'Freezer da cozinha', 'gelo', -12]] as const) {
    await por('aparelho', { id, unidade_id: l.NORTE, nome, tipo });
    await por('cozinha_rotina', { id: randomUUID(), unidade_id: l.NORTE, aparelho_id: id, desde: em('2027-02-01', '00:00'), horas: JSON.stringify(HORAS), limite });
  }
  const mediu = ['Sofia Lopes', 'Luana Reis', 'Diego Paz'];
  const medida = (aparelho: string, dia: string, hora: string, valor: number, limite: number, quem: string) =>
    [randomUUID(), aparelho, valor, limite, valor > limite, em(dia, hora).toISOString(), pessoas[quem], quem] as const;
  const fora = new Map(DOS.temp.fora.map((f) => [`${f[0]} ${f[1].slice(0, 2)}`, f]));
  const medidas = osDias(DOS.temp.de, DOS.temp.a).flatMap((dia, d) =>
    HORAS.flatMap((hora, h) => {
      const quem = mediu[(d + h) % 3];
      const saiu = fora.get(`${dia} ${hora.slice(0, 2)}`);
      const doFreezer = medida(freezer, dia, hora, -18, -12, quem);
      if (saiu) return [medida(camara, dia, saiu[1], saiu[2], 5, quem), medida(camara, dia, saiu[3], saiu[4], 5, quem), doFreezer];
      return hora === '23:00' && DOS.temp.brancos.includes(dia) ? [doFreezer] : [medida(camara, dia, hora, 3 + ((d + h) % 3) / 2, 5, quem), doFreezer];
    }));
  await l.q(
    `insert into cozinha_medida (id, tenant_id, unidade_id, aparelho_id, valor, limite, fora, medido_em, por, por_nome)
     select x.id, $1, $2, x.aparelho, x.valor, x.limite, x.fora, x.em, x.por, x.nome
       from unnest($3::uuid[], $4::uuid[], $5::numeric[], $6::numeric[], $7::boolean[], $8::timestamptz[], $9::uuid[], $10::text[]) as x(id, aparelho, valor, limite, fora, em, por, nome)`,
    [l.T, l.NORTE, ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => medidas.map((m) => m[i]))],
  );
  for (const [dia, hora, , , , nota] of DOS.temp.fora) {
    const m = medidas.find((x) => x[1] === camara && x[5] === em(dia, hora).toISOString())!;
    await por('cozinha_decisao', { id: randomUUID(), unidade_id: l.NORTE, aparelho_id: camara, medida_id: m[0], nota, por: m[6], por_nome: m[7], em: em(dia, hora) });
  }

  // ── o curso, os procedimentos e as etiquetas ──
  await por('alimentos_funcao', { funcao_id: cozinheiro, mexe: true });
  await por('alimentos_funcao', { funcao_id: atendente, mexe: false });
  for (const u of [l.paulo, l.marina]) await l.q(`insert into alimentos_funcao (funcao_id, tenant_id, mexe) select funcao_id, tenant_id, false from colaborador where id = $1`, [u.colaboradorId]);
  for (const nome of DA_NORTE) await por('sst_curso', { colaborador_id: pessoas[nome], dia: '2026-09-10', horas: 8, certificado: true, pedido: randomUUID(), anotado_por_nome: 'Sérgio Lima' });
  for (const peca of OITO)
    await por('alimentos_assinatura', {
      unidade_id: l.NORTE, peca, versao: 1, regra: 'sp', texto: JSON.stringify([{ titulo: 'Para que serve', itens: [`O texto de ${peca}, como a loja assinou.`] }]), vale_desde: '2027-02-01', documento_id: randomUUID(),
      pedido: randomUUID(), assinado_por: l.sergio.colaboradorId, assinado_por_nome: 'Sérgio Lima', assinado_em: em('2027-02-01', '09:00'),
    });
  const item = async (nome: string, unidade: string, mudar: Record<string, unknown> = {}): Promise<string> => (await por('item_estoque', { nome, unidade_medida: unidade, ...mudar })).id;
  const [picanha, alcatra, farinha] = [await item('Picanha', 'kg'), await item('Alcatra', 'kg'), await item('Farinha de trigo', 'kg')];
  for (const [descricao, item_id, minuto] of [['Picanha', picanha, '55'], ['Alcatra', alcatra, '56']])
    await por('etiqueta_validade', { unidade_id: l.NORTE, descricao, item_id, tipo: 'manipulado', status: 'ativa', fabricacao: '2027-04-06', validade: '2027-04-09', codigo: `ET-${minuto}`, impressa_em: em('2027-04-06', `14:${minuto}`) });

  // ── as compras das duas lojas ──
  const fornecedores = new Map<string, string>();
  const comprar: OsRegistros['comprar'] = async (loja, dia, numero, fornecedor, itens, quem) => {
    if (fornecedor && !fornecedores.has(fornecedor)) fornecedores.set(fornecedor, (await por('fornecedor', { nome: fornecedor, cnpj: `1122233300018${fornecedores.size + 1}` })).id);
    const r = await por('recebimento', { unidade_id: loja, data: dia, nota_ref: numero, fornecedor_id: fornecedor ? fornecedores.get(fornecedor) : null, status: 'conferido', conferido_por_id: quem, conferido_em: em(dia) });
    for (const [item_id, q] of itens) {
      const ri = await por('recebimento_item', { recebimento_id: r.id, item_id, qtd_esperada: q, qtd_recebida: q, divergencia: 'ok' });
      await por('movimento_estoque', { unidade_id: loja, item_id, tipo: 'entrada', quantidade: q, motivo: 'recebimento', data: dia, ref_tipo: 'recebimento_item', ref_id: ri.id, created_at: em(dia) });
    }
    return r.id;
  };
  const [marina, paulo] = [l.marina.colaboradorId, l.paulo.colaboradorId];
  await comprar(l.NORTE, '2027-04-05', '8812', 'Frigorífico Boa Carne', [[picanha, 7], [alcatra, 5]], paulo);
  await comprar(l.NORTE, '2027-04-02', '7001', 'Atacado Modelo', [[farinha, 25]], paulo);

  // ── os destilados da Loja Centro, em garrafas, com a venda em doses do desenho ──
  const bebidas: string[] = [];
  const produtos: string[] = [];
  const dose = DOS.beb.map((b) => DOS.dose / b.ml);
  const refrigerante = (await por('produto', { nome: 'Refrigerante lata', tipo: 'produto', preco_venda: 8 })).id;
  for (const [i, b] of DOS.beb.entries()) {
    bebidas.push(await item(b.n, 'garrafa', { destilado: 'sim' }));
    produtos.push((await por('produto', { nome: `Dose de ${b.n.toLowerCase()}`, tipo: 'produto', preco_venda: 15 })).id);
    await por('movimento_estoque', { unidade_id: l.CENTRO, item_id: bebidas[i], tipo: 'entrada', quantidade: b.ini * dose[i], motivo: 'Saldo inicial', data: '2026-12-01', created_at: em('2026-12-01') });
  }
  for (const [dia, numero, fornecedor, q] of DOS.notas) await comprar(l.CENTRO, dia, numero, fornecedor, q.flatMap((n, i): [string, number][] => (n ? [[bebidas[i], n]] : [])), marina);
  const semNota = await comprar(l.CENTRO, DOS.semNota.dia, null, null, [[bebidas[DOS.semNota.b], DOS.semNota.g]], marina);

  const vender: OsRegistros['vender'] = async (loja, dia, itens, mudar = {}) => {
    const c = await por('comanda', { unidade_id: loja, status: 'fechada', total: 100, forma: 'dinheiro', aberta_em: em(dia, '20:00'), fechada_em: em(dia, '21:00'), ...mudar });
    await por('comanda_item', { comanda_id: c.id, produto_id: refrigerante, descricao: 'Refrigerante lata', quantidade: 2, preco_unitario: 8, consumo_registrado: '{}' });
    for (const [b, doses] of itens)
      await por('comanda_item', { comanda_id: c.id, produto_id: produtos[b], descricao: `Dose de ${DOS.beb[b].n.toLowerCase()}`, quantidade: doses, preco_unitario: 15, consumo_registrado: JSON.stringify({ [bebidas[b]]: Number((doses * dose[b]).toPrecision(12)) }) });
    return c.id;
  };
  for (const m of [0, 1, 2]) {
    for (const [n, d] of ['06', '13', '20', '27'].entries()) {
      const dia = `2027-0${m + 1}-${d}`;
      const quarto = (v: number): number => (n < 3 ? Math.floor(v / 4) : v - 3 * Math.floor(v / 4));
      const c = await vender(l.CENTRO, dia, DOS.beb.map((b, i) => [i, quarto(b.v[m])]));
      // Uma por mês saiu na entrega: conta igual, pela hora em que o pedido chegou.
      if (n === 1) await por('pedido_externo', { unidade_id: l.CENTRO, canal: 'cardapio', external_id: randomUUID(), numero: 100 + m, status: 'concluido', total: 100, comanda_id: c, criado_em: em(dia, '19:50'), cliente_nome: 'Cliente Secreto', cliente_telefone: '5511970000001' });
    }
  }
  // Não são venda da loja: a cancelada, a que o aplicativo cancelou depois de fechada, e a da outra loja.
  await vender(l.CENTRO, '2027-02-10', [[0, 50]], { status: 'cancelada', cancelada_em: em('2027-02-10', '21:10') });
  const doCanal = await vender(l.CENTRO, '2027-02-11', [[1, 40]]);
  await por('pedido_externo', { unidade_id: l.CENTRO, canal: 'ifood', external_id: randomUUID(), status: 'cancelado', total: 100, comanda_id: doCanal, criado_em: em('2027-02-11', '20:50'), cancelado_em: em('2027-02-11', '21:30') });
  await vender(l.NORTE, '2027-02-12', [[2, 30]]);
  const lista = await por('contagem_lista', { nome: 'Bebidas', unidade_id: l.CENTRO });
  const contagem = await por('contagem_execucao', { lista_id: lista.id, data: '2027-03-31', status: 'concluida', concluida_em: em('2027-03-31', '23:40') });
  for (const [i, b] of DOS.beb.entries()) await por('contagem_item', { execucao_id: contagem.id, item_id: bebidas[i], saldo_sistema: 0, contado: b.cont * dose[i], contado_em: em('2027-03-31', '23:30') });

  // ── a equipe da Loja Centro em março: vinte turnos de cada um, e Nilo sem a saída de um dia ──
  const setor = (await por('setor', { unidade_id: l.CENTRO, nome: 'Salão' })).id;
  const turno = (await por('turno', { unidade_id: l.CENTRO, nome: 'Noite', hora_inicio: '17:00', hora_fim: '23:00' })).id;
  const dias = osDias('2027-03-01', '2027-03-31').filter((d) => semana(d) > 1).slice(0, 20);
  let nsr = 1000;
  for (const [n, nome] of DO_CENTRO.entries()) {
    const etiqueta = (await por('etiqueta', { unidade_id: l.CENTRO, setor_id: setor, funcao_id: atendente, sigla: 'AT', contador: n + 1 })).id;
    await l.q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) select $1, $2, d, $3, $4, $5 from unnest($6::date[]) d`, [l.T, l.CENTRO, turno, etiqueta, pessoas[nome], dias]);
    const batidas = dias.flatMap((d) => [['entrada', em(d, '17:00')], ...(nome === 'Nilo Costa' && d === '2027-03-17' ? [] : [['saida', em(d, '23:00')]])] as [string, Date][]);
    await l.q(
      `insert into ponto_marcacao (tenant_id, unidade_id, colaborador_id, nsr, tipo, marcado_em, origem) select $1, $2, $3, x.nsr, x.tipo, x.em, 'terminal' from unnest($4::bigint[], $5::text[], $6::timestamptz[]) as x(nsr, tipo, em)`,
      [l.T, l.CENTRO, pessoas[nome], batidas.map(() => ++nsr), batidas.map((b) => b[0]), batidas.map((b) => b[1].toISOString())],
    );
    await por('sst_exame', { colaborador_id: pessoas[nome], dia: '2026-10-05', tipo: 'rotina', pode: true, pedido: randomUUID(), anotado_por_nome: 'Sérgio Lima' });
    await por('sst_entrega', { colaborador_id: pessoas[nome], peca: 'Luva térmica', peca_chave: 'luva termica', protecao: true, ca: '12345', dia: '2026-11-03', pedido: randomUUID(), confirmado_em: em('2026-11-03', '18:00'), confirmado_como: 'celular' });
  }

  // ── a manutenção e Vencimentos ──
  const extintor = await por('manutencao_servico', { id: randomUUID(), unidade_id: l.NORTE, chave: 'extintores', nome: 'Extintores', que: 'Recarga dos três', empresa: true, empresa_nome: 'Fogo Zero' });
  await por('manutencao_registro', { id: randomUUID(), unidade_id: l.NORTE, servico_id: extintor.id, tipo: 'feito', dia: '2027-02-15', quem_fez: 'Fogo Zero', valor_centavos: 38_777, nota: 'Selos trocados', em: em('2027-02-15', '11:00') });
  for (const [tipo, nome, venceEm] of [['licenca_sanitaria', 'Licença sanitária', '2027-09-30'], ['pragas', 'Dedetização', '2027-03-20']])
    await l.noDia(em('2027-01-05'), () => l.vencimentos.guardar(l.sergio, null, { unidadeId: l.NORTE, tipo, nome, venceEm, folgaDias: 30 } as any, umPapel()));

  return { camara, pessoas, bebidas, produtos, picanha, semNota, por, vender, comprar };
}
