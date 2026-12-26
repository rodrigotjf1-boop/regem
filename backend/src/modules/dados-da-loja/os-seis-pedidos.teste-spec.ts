import { randomUUID } from 'node:crypto';
import { chaveTelefone } from '../../common/telefone-chave';
import { LojaDeTeste, PIN, celular, em, insere, novo } from './a-loja-de-teste.teste-spec';

// SÓ PARA AS SPECS: os seis pedidos do protótipo (`mockups/regem-dados-da-loja.html`), cada um pela porta de verdade, no dia e na hora do desenho,
// com o que a loja tem de cada pessoa. Servem à lista, à gaveta, à cópia, ao aviso do Mister e às respostas que o roteiro de tela usa.

export interface OsSeis {
  /** Os pedidos; o do João é o SAIR dele. */
  ids: Record<'renato' | 'caio' | 'bruna' | 'fabi' | 'talita' | 'joao', string>;
  /** Os cadastros a que se ligam. */
  pessoas: Record<'renato' | 'caio' | 'bruna' | 'talita' | 'joao', string>;
  fones: Record<'renato' | 'caio' | 'bruna' | 'talita' | 'joao', string>;
}

/** `quantos` pedidos já entregues do cliente, os `comNota` primeiros com a conta fechada e a nota autorizada. */
async function pedidosEntregues(l: LojaDeTeste, p: { clienteId: string; nome: string; fone: string; lojaId: string; quantos: number; comNota: number }): Promise<void> {
  await l.semTravas(async (c) => {
    for (let n = 1; n <= p.quantos; n++) {
      const quando = em(`2027-03-${String(n).padStart(2, '0')}`, '20:15');
      const comanda = n <= p.comNota ? randomUUID() : null;
      if (comanda) {
        await insere(c, 'comanda', { id: comanda, tenant_id: l.T, unidade_id: p.lojaId, status: 'fechada', total: 42.5, cliente: p.nome });
        await insere(c, 'nota_fiscal', {
          tenant_id: l.T, unidade_id: p.lojaId, comanda_id: comanda, serie: 1, numero: n, chave: `35270300000000000000650010000000${String(n).padStart(2, '0')}1000000000`, status: 'autorizada',
          valor_total: 42.5, emitida_em: quando, simulada: false,
        });
      }
      await insere(c, 'pedido_externo', {
        tenant_id: l.T, unidade_id: p.lojaId, canal: 'cardapio', status: 'concluido', numero: 700 + n, cliente_id: p.clienteId, cliente_nome: p.nome, cliente_telefone: p.fone,
        endereco: 'Rua Inventada 1, 10', itens: JSON.stringify([{ nome: 'Lanche da casa', quantidade: 2, preco: 20, observacao: 'sem cebola' }]), total: 42.5, taxa_entrega: 2.5,
        forma_pagamento: 'dinheiro', comanda_id: comanda, criado_em: quando, concluido_em: quando,
      });
    }
  });
}
const enderecos = (l: LojaDeTeste, clienteId: string, quantos: number): Promise<void> =>
  l.semTravas(async (c) => {
    for (let n = 1; n <= quantos; n++) {
      await insere(c, 'cliente_endereco', { tenant_id: l.T, cliente_id: clienteId, apelido: n === 1 ? 'Casa' : 'Trabalho', logradouro: `Rua Inventada ${n}`, numero: '10', bairro: 'Centro', cidade: 'São Paulo', cep: '01000000' });
    }
  });

/** Nove meses de casa: o contrato no papel, o ponto com as fotos dos últimos meses, os recibos e a escala. E quem faz a contabilidade. */
export async function quemTrabalhou(l: LojaDeTeste, colaboradorId: string): Promise<void> {
  const dela = { tenant_id: l.T, unidade_id: l.CENTRO, colaborador_id: colaboradorId };
  await l.semTravas(async (c) => {
    await insere(c, 'contrato_envelope', {
      ...dela, admissao_id: randomUUID(), tipo: 'admissao', modelo: 'clt_5x2', versao_texto: '3', conteudo: '{}', conteudo_sha256: 'a'.repeat(64), modo: 'papel', situacao: 'anexado',
      documento_id: randomUUID(), anexado_em: em('2026-08-02', '10:00'),
    });
    let nsr = 0;
    for (const mes of ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04']) {
      const dia = `${mes}-10`;
      for (const [tipo, hora] of [['entrada', '09:00'], ['saida', '17:20']]) {
        await insere(c, 'ponto_marcacao', { ...dela, nsr: ++nsr, tipo, marcado_em: em(dia, hora), origem: 'terminal', foto_ref: mes >= '2027-03' ? `foto-${nsr}` : null, consentimento_lgpd: mes >= '2027-03' });
      }
      await insere(c, 'conta_do_dia', {
        ...dela, convocacao_id: randomUUID(), tipo: 'turno', data: dia, situacao: 'paga', bruto_centavos: 12_000, inss_centavos: 900, liquido_centavos: 11_100, competencia_inss: `${mes}-01`,
        conferida_em: em(dia, '18:00'), paga_em: em(dia, '19:00'),
      });
    }
    await insere(c, 'escala_alocacao', { ...dela, data: '2027-04-10', turno_id: randomUUID(), etiqueta_id: randomUUID() });
    await insere(c, 'contador', { tenant_id: l.T, nome: 'Rita Moraes', whatsapp: '5511960000000' });
  });
}

/** O código mandado e digitado certo, no dia e na hora de `agora`. */
export async function conferirPeloCodigo(l: LojaDeTeste, pedidoId: string, agora: Date): Promise<void> {
  const { versao } = await l.pedido(pedidoId);
  await l.quemE.mandar(l.paulo, null, pedidoId, versao, agora);
  await l.naHora(pedidoId, new Date(agora.getTime() - 2 * 60_000));
  await l.quemE.conferir(l.paulo, null, pedidoId, l.mandadas[l.mandadas.length - 1].codigo, agora);
  await l.naHora(pedidoId, agora);
}

const sorteados = (): OsSeis['fones'] => ({ renato: celular(), caio: celular(), bruna: celular(), talita: celular(), joao: celular() });

export async function semearOsSeis(l: LojaDeTeste, fones: OsSeis['fones'] = sorteados()): Promise<OsSeis> {
  await l.ligarWhatsapp('cloud');
  /** Marina anota o pedido no balcão. */
  const noBalcao = async (d: Parameters<typeof novo>[0], agora: Date): Promise<string> => {
    const { id } = await l.pedidos.criar(l.marina, l.CENTRO, novo({ porOnde: 'loja', ...d }), agora);
    await l.naHora(id, agora);
    return id;
  };
  /** A própria pessoa, pela conversa com o atendente. */
  const pelaConversa = async (d: Parameters<typeof novo>[0], lojaId: string, hora: string): Promise<string> => {
    const r = await l.pedidos.registrar({ tenantId: l.T, colaboradorId: null, categoria: null }, novo({ porOnde: 'whatsapp', ...d }), { lojaId, hora });
    if (r.tipo !== 'guardado') throw new Error('o pedido do desenho já estava aberto');
    await l.naHora(r.pedido.id, em(d!.dia!, hora));
    return r.pedido.id;
  };

  // Renato, em abril, na Loja Norte: a cópia foi num link, ele a abriu, e o prazo dela já passou.
  const renato = await l.cliente('Renato Dias', fones.renato);
  await enderecos(l, renato, 1);
  await pedidosEntregues(l, { clienteId: renato, nome: 'Renato Dias', fone: fones.renato, lojaId: l.NORTE, quantos: 7, comNota: 1 });
  const doRenato = await pelaConversa({ nome: 'Renato Dias', quer: 'copia', dia: '2027-04-13', telefone: fones.renato }, l.NORTE, '11:20');
  await conferirPeloCodigo(l, doRenato, em('2027-04-13', '11:24'));
  const { numero, versao } = await l.pedido(doRenato);
  const { link } = await l.copia.entregar(l.paulo, null, doRenato, { como: 'link', escrito: `entregar ${numero}`, pin: PIN, versao }, em('2027-04-22', '15:00'));
  await l.naHora(doRenato, em('2027-04-22', '15:00'));
  await l.copiaPublica.abrir(link!.url.split('/d/')[1], { codigo: link!.codigo });
  await l.naHora(doRenato, em('2027-04-22', '15:32'));
  await l.q(`update dados_arquivo set vence_em = now() where pedido_id = $1`, [doRenato]);
  await l.volta.tirarAsVencidas(l.T);
  await l.naHora(doRenato, em('2027-04-29', '15:00'));
  await l.q(`update dados_arquivo set vence_em = saiu_em where pedido_id = $1`, [doRenato]);

  // Caio trabalhou na Loja Centro; Marina anotou, e falta ver o documento.
  const caio = await l.equipe('Caio Moura', l.CENTRO, { funcao: 'Chapeiro', telefone: fones.caio, saiu: true });
  await quemTrabalhou(l, caio);
  const doCaio = await noBalcao({ nome: 'Caio Moura', quem: 'equipe', quer: 'copia', dia: '2027-05-06', telefone: fones.caio }, em('2027-05-06', '16:10'));

  // Bruna, cliente da Loja Centro: tudo pronto para apagar.
  const bruna = await l.cliente('Bruna Teles', fones.bruna);
  await enderecos(l, bruna, 2);
  await pedidosEntregues(l, { clienteId: bruna, nome: 'Bruna Teles', fone: fones.bruna, lojaId: l.CENTRO, quantos: 12, comNota: 2 });
  await insere(l.pool, 'cashback_saldo', { tenant_id: l.T, telefone: fones.bruna, cliente_id: bruna, tipo: 'valor', saldo: 8.4 });
  await l.escreveu(fones.bruna);
  const daBruna = await pelaConversa({ nome: 'Bruna Teles', dia: '2027-05-12', telefone: fones.bruna }, l.CENTRO, '19:40');
  await conferirPeloCodigo(l, daBruna, em('2027-05-18', '20:10'));

  // Fabiana comeu no salão e quer a gravação; não tem cadastro.
  const daFabi = await noBalcao(
    { nome: 'Fabiana Luz', quer: 'gravacao', dia: '2027-05-16', gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:00', gravadoOnde: 'salão', guardaDias: 30 }, em('2027-05-16', '12:30'),
  );

  // Talita mandou a ficha da vaga da Loja Norte: pronta para apagar.
  const talita = await l.candidato('Talita Souza', fones.talita, l.NORTE);
  await insere(l.pool, 'pre_entrevista', { tenant_id: l.T, unidade_id: l.NORTE, telefone: fones.talita, candidato_id: talita, passo: 'fim', canal: 'cloud', situacao: 'concluida', expurgo_em: '2027-08-01' });
  const daTalita = await pelaConversa({ nome: 'Talita Souza', quem: 'candidato', dia: '2027-05-17', telefone: fones.talita }, l.NORTE, '10:15');
  await conferirPeloCodigo(l, daTalita, em('2027-05-17', '10:17'));

  // João escreveu SAIR.
  const joao = await l.cliente('João Prado', fones.joao);
  const doJoao = (await insere(l.pool, 'marketing_consentimento', {
    tenant_id: l.T, cliente_id: joao, telefone: fones.joao, telefone_chave: chaveTelefone(fones.joao), acao: 'saida', origem: 'whatsapp', em: em('2027-05-18', '20:02'),
  })).id;

  return { ids: { renato: doRenato, caio: doCaio, bruna: daBruna, fabi: daFabi, talita: daTalita, joao: doJoao }, pessoas: { renato, caio, bruna, talita, joao }, fones };
}
