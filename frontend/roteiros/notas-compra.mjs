// ROTEIRO — Estoque › Notas de compra (fase N2 das notas de compra pela SEFAZ; protótipo `mockups/regem-notas-de-compra-sefaz.html`,
// abas "Notas de compra" e "Ligar e autorizar", NS-1 a NS-13). A API é simulada: nada de SEFAZ, certificado, banco ou loja real; os
// nomes são de exemplo e os CNPJs são da raiz de exemplo 12.345.678 (ERR-1902). As datas saem do dia de HOJE na loja, para o prazo
// ("em 80 dias", "há 2 dias") bater com o relógio do navegador. Confere:
//  • a lista: a linha da busca na SEFAZ, o título com a contagem, as situações com o número que o SERVIDOR contou, cada nota com os
//    selos, o valor, a autorização e o último dia seguro; a situação, a busca (uma leitura, não uma por letra), o período e a loja
//    indo ao servidor; o vazio filtrado com "Limpar os filtros";
//  • a gaveta da nota: as faixas, o prazo com as duas datas, os itens nota × pedido × o que chegou, o fornecedor, o recado do
//    fornecedor como só leitura e "O que aconteceu"; os botões pelo estado (pronta, com diferença, desconhecido, só o resumo,
//    respondida);
//  • as respostas em diálogo com o PIN de aprovação: o PIN errado com o motivo e o campo vazio, o corpo que sai (só os campos da
//    porta — V100, V158), o motivo do "Não conheço" e a justificativa da "Não aconteceu", a Ciência desta nota, o PIN ainda não
//    criado;
//  • "Confirmar as que bateram" (NS-4): a lista do servidor parada no diálogo, as de fora com o motivo, um PIN, o resultado de cada;
//  • "Buscar pela chave" (NS-10): a loja, a conferência das 44 posições e do modelo 55, quantas ainda cabem na hora, a nota não
//    achada, o limite da SEFAZ com a frase do servidor, a nota achada abrindo a gaveta;
//  • "Conferir o que chegou" (NS-11): o MESMO recebimento do pedido com as quantidades e os valores da nota, nada marcado, e o envio
//    pelo caminho de sempre (`/compras/listas/:id/receber`);
//  • "Ligar e autorizar": os 4 passos (o contador primeiro, o certificado, as lojas — a que não deu com o motivo —, a Ciência com o
//    PIN), o certificado que falta, e os ajustes (a busca de cada loja, a Ciência sozinha, o contador);
//  • os estados: carregando, erro da lista e da situação com "Tentar de novo", sem acesso, a primeira busca, desligada, certificado
//    vencido ou que falta, a SEFAZ que pediu pausa; o link `?nota=` e a nota que sumiu;
//  • o gerente: a loja dele, sem valores, sem responder (nem lê o PIN), "Conferir o que chegou", "Avisar o presidente" (avisado ou o
//    presidente que não recebe) e, na nota que cobra a mais, "Não chegou" e "Chegou, contei errado" com a versão que a tela mostrou (a
//    nota que mudou no meio relê); o presidente lendo a anotação antes do que a nota é;
//  • a nota em dobro: o item "Já cobrado em outra nota" (com o número da nota já confirmada) e o "Cobra menos do que chegou", com a
//    célula destacada; a respondida fora do Regem (a faixa sem o PIN, decidida pelo dado) e, no "O que aconteceu", o evento que veio
//    de fora junto com a nossa resposta recusada; o título da lista com o período da lista LIDA, não o do seletor (V64);
//  • a conta sem a busca (`/notas-compra/disponivel` falso): a aba não aparece na faixa do Estoque; o endereço mostra o estado vazio,
//    sem botão; uma leitura só por sessão da tela, mesmo trocando de aba; a leitura que falha esconde a aba;
//  • as 16 larguras: a lista, uma situação ligada, as gavetas, cada diálogo por cima delas (o Esc fecha só o de cima — ERR-275), a
//    gaveta Ligar em cada passo, os ajustes com o diálogo de desligar, os estados, o gerente, a nota em dobro, a respondida fora do
//    Regem e a conta sem a busca — cada peça ABERTA na hora da medida (ERR-347), sem barra para o lado, nada fora da janela, nenhum
//    texto vazando ou esmagado (V45, ERR-1748, ERR-1822); e a troca de largura com o diálogo aberto.
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { ate, dormir, focoEm } from './medidas.mjs';

const PERM_PRESIDENTE = { estoque: { ver: true, criar: true, editar: true, excluir: true }, cadastros: { ver: true }, ver_financeiro: true };
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Marcos Exemplo', perm: PERM_PRESIDENTE });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Elaine Exemplo', uni: 'u1', perm: { estoque: { ver: true, criar: true, editar: true } } });
const FOTOS = [375, 1280];

// ── as datas, a partir do dia de hoje na loja ────────────────────────────────────────────────────────────────────────────────
const FUSO = 'America/Sao_Paulo';
const HOJE = new Date().toLocaleDateString('en-CA', { timeZone: FUSO });
const dia = (n) => new Date(Date.parse(`${HOJE}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const br = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
/** O instante de `hora` (HH:MM) no dia `n` da loja (São Paulo, UTC−3). */
const instante = (n, hora) => {
  const [h, m] = hora.split(':').map(Number);
  return new Date(Date.parse(`${dia(n)}T00:00:00Z`) + (h + 3) * 3_600_000 + m * 60_000).toISOString();
};

// ── as lojas e a situação da busca ───────────────────────────────────────────────────────────────────────────────────────────
const U1 = { id: 'u1', nome: 'Loja Centro', cnpj: '12345678000195' };
const U2 = { id: 'u2', nome: 'Loja Avenida Principal', cnpj: '12345678000276' };
const CERT_OK = { validoAte: dia(200), vencido: false, daMesmaEmpresa: true };
const lojaLigada = (u, p = {}) => ({
  unidadeId: u.id, loja: u.nome, cnpj: u.cnpj, certificado: CERT_OK, ligada: true, ligadaPorNome: 'Marcos Exemplo', ligadaEm: instante(-30, '14:00'),
  ultimaBuscaEm: instante(0, '10:05'), proximaBuscaEm: instante(0, '11:05'), bloqueadaAte: null, desfecho: 'nada_novo', frase: null, consultasPelaChaveRestam: 18, ...p,
});
const DESLIGADA = { ligada: false, ligadaPorNome: null, ligadaEm: null, ultimaBuscaEm: null, proximaBuscaEm: null, desfecho: null };
const CIENCIA_LIGADA = { ligada: true, autorizadaPorNome: 'Marcos Exemplo', autorizadaEm: instante(-30, '14:02'), desligadaPorNome: null, desligadaEm: null };
const CIENCIA_DESLIGADA = { ligada: false, autorizadaPorNome: null, autorizadaEm: null, desligadaPorNome: null, desligadaEm: null };
function lojasDo(estado) {
  const as = (p) => [lojaLigada(U1, p), lojaLigada(U2, p)];
  switch (estado) {
    case 'desligada':
      return as(DESLIGADA);
    case 'desligadaSemCert':
      return as({ ...DESLIGADA, certificado: null });
    case 'umaSemCnpj':
      return [lojaLigada(U1, DESLIGADA), lojaLigada(U2, { ...DESLIGADA, cnpj: null })];
    case 'primeira':
      return as({ ultimaBuscaEm: null, desfecho: null });
    case 'vencido':
      return as({ certificado: { validoAte: dia(-3), vencido: true, daMesmaEmpresa: true } });
    case 'semCert':
      return as({ certificado: null });
    case 'pausa':
      return as({ bloqueadaAte: instante(0, '11:40'), desfecho: 'consumo_indevido' });
    default:
      return as({});
  }
}

// ── as notas ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const ID = {
  n1: 'a1b2c3d4-0000-4000-8000-000000000001',
  n2: 'a1b2c3d4-0000-4000-8000-000000000002',
  n3: 'a1b2c3d4-0000-4000-8000-000000000003',
  n4: 'a1b2c3d4-0000-4000-8000-000000000004',
  n5: 'a1b2c3d4-0000-4000-8000-000000000005',
  n6: 'a1b2c3d4-0000-4000-8000-000000000006',
  n7: 'a1b2c3d4-0000-4000-8000-000000000007',
  n8: 'a1b2c3d4-0000-4000-8000-000000000008',
  n9: 'a1b2c3d4-0000-4000-8000-000000000009',
  n10: 'a1b2c3d4-0000-4000-8000-00000000000a',
};
const ID_QUE_SUMIU = 'a1b2c3d4-0000-4000-8000-0000000000ff';
/** A chave de 44 posições: UF, AAMM, o CNPJ do emitente, o modelo 55, a série, o número, a forma, o código e o dígito. */
const chaveDe = (cnpj, numero) => `352612${cnpj}55001${numero.padStart(9, '0')}1${numero.padStart(8, '0').slice(-8)}5`;
const CHAVE_N8 = chaveDe('12345678000861', '51002');
const emGrupos = (c) => c.replace(/(.{4})(?=.)/g, '$1 ');

const item = (p) => ({
  numero: 1, descricao: '', unidadeNaNota: null, quantidadeNaNota: null, linhaId: null, produtoId: null, produto: null, unidade: null, fator: null,
  naNota: null, noPedido: null, chegou: null, jaCobrado: null, precoNaNota: null, precoNoPedido: null, situacao: 'bate', duvida: null, ...p,
});
/** A nota como o detalhe do servidor devolve; a lista sai dela (`naLista`). `k` = há quantos dias foi autorizada. */
function nota(p) {
  const k = p.k ?? 5;
  const { k: _k, ...resto } = p;
  return {
    unidadeId: U1.id, loja: U1.nome, numero: '1', versao: 'v1', emitente: { documento: null, nome: null, ie: null }, valor: 100,
    emitidaEm: instante(-k, '08:40'), autorizadaEm: instante(-k, '09:12'), prazo: dia(90 - k), ultimoDiaSeguro: dia(85 - k), passouDoDiaSeguro: false,
    prazoChegando: false, aberta: true, forma: 'completa', soResumo: false, cienciaEm: instante(-k, '09:30'), resposta: null, situacaoSefaz: 'autorizada',
    conferencia: 'ok', somosDestinatario: true, emAndamento: false, casamento: null, anotacao: null,
    protocolo: '135260000000123', conferenciaMotivo: null, cienciaRecusada: null, ciencia: { cabe: false, cabeAte: null }, respondidaPorNome: null, recado: null,
    itens: [], fornecedor: { cadastrado: true, nome: null, desde: '2025-03-10', comprasEm90Dias: 3, notasConfirmadas: 2 }, respostas: [], eventos: [],
    ...resto,
    chave: chaveDe(resto.emitente?.documento ?? '12345678000195', resto.numero ?? '1'),
  };
}
const casamento = (p) => ({ situacao: 'casou', pedido: null, recebido: false, pelo: 'itens', pronta: false, itens: [], diferenca: null, diferencas: 0, cobraAMais: false, conferirOQueChegou: null, ...p });
const pedido = (nome, recebidoEm) => ({ id: `p-${nome.length}`, nome, criadoEm: instante(-8, '10:00'), recebido: !!recebidoEm, recebidoEm: recebidoEm ?? null });
const cienciaAutomatica = (k) => ({
  tipo: 'ciencia', nome: 'Ciência da operação', origem: 'automatica', situacao: 'registrada', pedidaPorNome: null, cStat: '135', motivo: null, justificativa: null,
  protocolo: '135260000000200', registradaEm: instante(-k, '09:30'), criadoEm: instante(-k, '09:29'),
});

function notasDeExemplo() {
  return [
    nota({
      id: ID.n1, k: 5, numero: '48213', valor: 1234.56, emitente: { documento: '12345678000357', nome: 'Atacado Exemplo de Alimentos Ltda', ie: '110.042.490.114' },
      casamento: casamento({
        situacao: 'casou', pedido: pedido('Pedido semanal de secos', instante(-4, '15:00')), recebido: true, pronta: true,
        itens: [
          item({ numero: 1, descricao: 'ARROZ AGULHINHA T1 5KG FD C/6', unidadeNaNota: 'FD', quantidadeNaNota: 1, produto: 'Arroz agulhinha tipo 1', unidade: 'kg', fator: 30, naNota: 30, noPedido: 30, chegou: 30, precoNaNota: 5.9, precoNoPedido: 5.9 }),
          item({ numero: 2, descricao: 'FEIJAO CARIOCA T1 1KG', unidadeNaNota: 'UN', quantidadeNaNota: 20, produto: 'Feijão carioca', unidade: 'kg', fator: 1, naNota: 20, noPedido: 20, chegou: 20, precoNaNota: 7.49, precoNoPedido: 7.49 }),
        ],
      }),
      fornecedor: { cadastrado: true, nome: 'Atacado Exemplo', desde: '2025-03-10', comprasEm90Dias: 6, notasConfirmadas: 11 },
      recado: 'Pedido 4471 · entrega pela manhã. Pagamento no boleto em 28 dias.',
      respostas: [cienciaAutomatica(5)],
      eventos: [{ tipoEvento: '210210', seq: 1, descricao: 'Ciencia da Operacao', quando: instante(-5, '09:30'), protocolo: '135260000000200' }],
    }),
    nota({
      id: ID.n2, k: 82, numero: '7731', valor: 2890.4, prazoChegando: true,
      emitente: { documento: '12345678000438', nome: 'Distribuidora de Bebidas Exemplo do Sul de Minas e Região Ltda', ie: null },
      casamento: casamento({
        situacao: 'diferenca', pedido: pedido('Bebidas da semana', instante(-81, '16:20')), recebido: true, diferencas: 3, cobraAMais: true,
        diferenca: 'A nota cobra 24 latas a mais do que chegou e o suco de uva mais caro.',
        itens: [
          item({ numero: 1, descricao: 'REFRIG COLA LT 350ML CX C/12', unidadeNaNota: 'CX', quantidadeNaNota: 10, produto: 'Refrigerante de cola lata 350 ml', unidade: 'lata', fator: 12, naNota: 120, noPedido: 96, chegou: 96, precoNaNota: 3.2, precoNoPedido: 3.2, situacao: 'a_mais' }),
          item({ numero: 2, descricao: 'AGUA MIN S/GAS 500ML FD C/12', unidadeNaNota: 'FD', quantidadeNaNota: 4, produto: 'Água mineral sem gás 500 ml', unidade: 'garrafa', fator: 12, naNota: 48, noPedido: 48, chegou: 48, precoNaNota: 1.35, precoNoPedido: 1.35 }),
          item({ numero: 3, descricao: 'SUCO UVA INTEGRAL 1L', unidadeNaNota: 'UN', quantidadeNaNota: 12, produto: 'Suco de uva integral 1 litro', unidade: 'unidade', fator: 1, naNota: 12, noPedido: 12, chegou: 12, precoNaNota: 14.9, precoNoPedido: 12.5, situacao: 'preco' }),
          item({ numero: 4, descricao: 'CERVEJA PILSEN LN 330ML', unidadeNaNota: 'CX', quantidadeNaNota: 2, produto: null, situacao: 'duvida', duvida: 'A nota diz CX; o cadastro tem lata e fardo. Confira a unidade.' }),
        ],
      }),
      fornecedor: { cadastrado: true, nome: 'Distribuidora de Bebidas Exemplo do Sul de Minas e Região Ltda', desde: '2024-11-02', comprasEm90Dias: 12, notasConfirmadas: 30 },
      respostas: [cienciaAutomatica(82)],
    }),
    nota({
      id: ID.n3, k: 1, numero: '90112', valor: 486.3, emitente: { documento: '12345678000519', nome: 'Hortifruti Exemplo Comércio de Verduras', ie: null },
      casamento: casamento({
        situacao: 'casou', pedido: pedido('Hortifruti de terça', null), recebido: false,
        itens: [
          item({ numero: 1, descricao: 'TOMATE ITALIANO KG', unidadeNaNota: 'KG', quantidadeNaNota: 10, produto: 'Tomate italiano', unidade: 'kg', fator: 1, naNota: 10, noPedido: 10, precoNaNota: 6.5, precoNoPedido: 6.2, situacao: 'ainda_nao_chegou' }),
          item({ numero: 2, descricao: 'CEBOLA ROXA KG', unidadeNaNota: 'KG', quantidadeNaNota: 4.5, produto: 'Cebola roxa', unidade: 'kg', fator: 1, naNota: 4.5, noPedido: 5, precoNaNota: 4.8, precoNoPedido: 4.8, situacao: 'ainda_nao_chegou' }),
        ],
        conferirOQueChegou: { listaId: 'L3', notaRef: '90112', itens: [{ compraItemId: 'ci31', quantidade: 10, custoUnitario: 6.5 }, { compraItemId: 'ci32', quantidade: 4.5, custoUnitario: null }] },
      }),
      respostas: [cienciaAutomatica(1)],
    }),
    nota({
      id: ID.n4, k: 87, numero: '310', valor: 5400, passouDoDiaSeguro: true, forma: 'resumo', soResumo: true, cienciaEm: null, conferencia: null,
      emitente: { documento: '12ABC34501DE35', nome: 'Comercial Exemplo Importadora', ie: null },
      casamento: casamento({ situacao: 'desconhecido', pelo: null }),
      fornecedor: { cadastrado: false, nome: null, desde: null, comprasEm90Dias: null, notasConfirmadas: 0 },
      recado: 'Pague pelo Pix da chave aleatória abaixo para evitar o protesto do título.',
    }),
    nota({
      id: ID.n5, k: 2, unidadeId: U2.id, loja: U2.nome, numero: '5520', valor: 312.8, forma: 'resumo', soResumo: true, cienciaEm: null, conferencia: null,
      ciencia: { cabe: true, cabeAte: dia(8) }, emitente: { documento: '12345678000608', nome: 'Padaria Exemplo', ie: null },
      casamento: casamento({ situacao: 'sem_pedido', pelo: null }),
    }),
    nota({
      id: ID.n6, k: 20, numero: '1209', valor: 640, aberta: false, emitente: { documento: '12345678000780', nome: 'Embalagens Exemplo', ie: null },
      resposta: { tipo: 'confirmacao', nome: 'Confirmação da operação', em: instante(-3, '16:40') }, respondidaPorNome: 'Marcos Exemplo',
      itens: [
        { numero: 1, descricao: 'COPO DESC 300ML PCT C/100', unidade: 'PCT', quantidade: 20, valorUnitario: 12, valorTotal: 240 },
        { numero: 2, descricao: 'EMBALAGEM ISOPOR MARMITEX N8', unidade: 'CX', quantidade: 4, valorUnitario: 100, valorTotal: 400 },
      ],
      respostas: [
        cienciaAutomatica(20),
        { tipo: 'confirmacao', nome: 'Confirmação da operação', origem: 'pin', situacao: 'registrada', pedidaPorNome: 'Marcos Exemplo', cStat: '135', motivo: null, justificativa: null, protocolo: '135260000000300', registradaEm: instante(-3, '16:40'), criadoEm: instante(-3, '16:39') },
      ],
    }),
    nota({
      id: ID.n7, k: 10, unidadeId: U2.id, loja: U2.nome, numero: '22071', valor: 980, emitente: { documento: '12345678000942', nome: 'Laticínios Exemplo', ie: null },
      casamento: casamento({
        situacao: 'casou', pedido: pedido('Laticínios da quinzena', instante(-9, '11:00')), recebido: true, pronta: true,
        itens: [item({ numero: 1, descricao: 'QUEIJO MUSSARELA KG', unidadeNaNota: 'KG', quantidadeNaNota: 20, produto: 'Queijo muçarela', unidade: 'kg', fator: 1, naNota: 20, noPedido: 20, chegou: 20, precoNaNota: 49, precoNoPedido: 49 })],
      }),
      respostas: [cienciaAutomatica(10)],
    }),
  ];
}
const NOTA_N8 = () =>
  nota({
    id: ID.n8, k: 0, numero: '51002', valor: 1760, forma: 'resumo', soResumo: true, cienciaEm: null, conferencia: null, ciencia: { cabe: true, cabeAte: dia(10) },
    emitente: { documento: '12345678000861', nome: 'Frigorífico Exemplo', ie: null }, casamento: casamento({ situacao: 'sem_pedido', pelo: null }),
  });
// A nota em dobro: a muçarela que a nota 22.071, já confirmada, cobrou inteira (a mesma compra cobrada de novo), e o requeijão que
// esta nota cobra a menos do que o recebimento conferiu — "Com diferença", fora do lote.
const NOTA_EM_DOBRO = () =>
  nota({
    id: ID.n9, k: 3, numero: '22188', valor: 1172, emitente: { documento: '12345678000942', nome: 'Laticínios Exemplo', ie: null },
    casamento: casamento({
      situacao: 'diferenca', pedido: pedido('Laticínios da quinzena', instante(-9, '11:00')), recebido: true, diferencas: 2,
      diferenca:
        'A nota 22.071, já confirmada, cobrou 20 kg de Queijo muçarela; esta cobra mais 20, e chegaram 20. Confira se não é a mesma compra cobrada de novo. E mais 1 diferença nos itens abaixo.',
      itens: [
        item({
          numero: 1, descricao: 'QUEIJO MUSSARELA KG', unidadeNaNota: 'KG', quantidadeNaNota: 20, produto: 'Queijo muçarela', unidade: 'kg', fator: 1,
          naNota: 20, noPedido: 20, chegou: 20, precoNaNota: 49, precoNoPedido: 49, situacao: 'ja_cobrado', jaCobrado: { quantidade: 20, notas: ['22071'] },
        }),
        item({
          numero: 2, descricao: 'REQUEIJAO CREMOSO 1,5KG', unidadeNaNota: 'UN', quantidadeNaNota: 6, produto: 'Requeijão cremoso 1,5 kg', unidade: 'unidade', fator: 1,
          naNota: 6, noPedido: 10, chegou: 10, precoNaNota: 32, precoNoPedido: 32, situacao: 'a_menos',
        }),
      ],
    }),
    respostas: [cienciaAutomatica(3)],
  });
// Confirmada FORA do Regem (o evento veio pela SEFAZ) depois de a nossa confirmação ter sido recusada: a faixa não fala de PIN, e o
// "O que aconteceu" mostra a nossa recusada E o evento que veio de fora.
const NOTA_FORA_DO_REGEM = () =>
  nota({
    id: ID.n10, k: 6, numero: '3307', valor: 410, aberta: false, emitente: { documento: '12345678001086', nome: 'Distribuidora Exemplo de Limpeza', ie: null },
    resposta: { tipo: 'confirmacao', nome: 'Confirmação da operação', em: instante(-2, '10:12') }, respondidaPorNome: 'Fora do Regem',
    respostas: [
      cienciaAutomatica(6),
      {
        tipo: 'confirmacao', nome: 'Confirmação da operação', origem: 'pin', situacao: 'rejeitada', pedidaPorNome: 'Marcos Exemplo', cStat: '596',
        motivo: 'Rejeicao: Evento apresentado apos o prazo', justificativa: null, protocolo: null, registradaEm: null, criadoEm: instante(-3, '09:05'),
      },
    ],
    eventos: [
      { tipoEvento: '210210', seq: 1, descricao: 'Ciencia da Operacao', quando: instante(-6, '09:30'), protocolo: '135260000000200' },
      { tipoEvento: '210200', seq: 1, descricao: 'Confirmacao da Operacao', quando: instante(-2, '10:12'), protocolo: '135260000000410' },
    ],
  });

// As de fora do lote que não estão na lista (para passar de 8 e mostrar "E mais").
const FORA_A_MAIS = Array.from({ length: 6 }, (_, i) => ({
  id: `fora-${i + 1}`, versao: 'v1', fornecedor: `Fornecedor de exemplo ${i + 1}`, numero: String(1000 + i), loja: U1.nome, valor: 50 + i, motivo: 'A mercadoria ainda não foi conferida.',
}));
const MOTIVO_DE_FORA = {
  diferenca: 'Tem diferença com o pedido ou com o que chegou.',
  sem_pedido: 'O Regem não achou o pedido desta nota.',
  desconhecido: 'O Regem não achou o pedido desta nota.',
};

/** A nota como a LISTA devolve (o pedido só pelo nome; o valor só para quem vê valores). */
function naLista(S, n) {
  const c = n.casamento;
  return {
    id: n.id, unidadeId: n.unidadeId, loja: n.loja, chave: n.chave, numero: n.numero, versao: n.versao, emitente: n.emitente, valor: S.nivel === 'presidente' ? n.valor : null,
    emitidaEm: n.emitidaEm, autorizadaEm: n.autorizadaEm, prazo: n.prazo, ultimoDiaSeguro: n.ultimoDiaSeguro, passouDoDiaSeguro: n.passouDoDiaSeguro,
    prazoChegando: n.prazoChegando, aberta: n.aberta, forma: n.forma, soResumo: n.soResumo, cienciaEm: n.cienciaEm, resposta: n.resposta, situacaoSefaz: n.situacaoSefaz,
    conferencia: n.conferencia, somosDestinatario: n.somosDestinatario, emAndamento: n.emAndamento,
    casamento: c ? { situacao: c.situacao, pedido: c.pedido?.nome ?? null, recebido: !!c.pedido?.recebido, pelo: c.pelo, pronta: c.pronta } : null,
  };
}
const noDetalhe = (S, n) => ({ ...n, valor: S.nivel === 'presidente' ? n.valor : null, casamento: n.casamento ? { ...n.casamento, recebido: !!n.casamento.pedido?.recebido } : null });
const doLote = (n) => ({ id: n.id, versao: n.versao, fornecedor: n.emitente.nome, numero: n.numero, loja: n.loja, valor: n.valor });

function servidor(nivel = 'presidente', inicial = {}) {
  const S = {
    nivel, estado: 'ok', notas: notasDeExemplo(), pedidos: [], envios: [], pin: { tipo: 'aprovacao', frase: 'o gato azul da padaria' }, ciencia: { ...CIENCIA_LIGADA },
    presidenteRecebe: true, mudouNoMeio: false, atrasoLista: 0, falharLista: 0, falharSituacao: 0, lista403: false, limiteChave: false, loteMudou: true, recusarLigar: {}, disponivel: true, falharDisponivel: 0,
    ...inicial,
  };
  S.lojas = lojasDo(S.estado);
  if (['desligada', 'desligadaSemCert', 'umaSemCnpj', 'primeira'].includes(S.estado) && !inicial.notas) S.notas = [];
  if (['desligada', 'desligadaSemCert', 'umaSemCnpj'].includes(S.estado) && !inicial.ciencia) S.ciencia = { ...CIENCIA_DESLIGADA };
  return S;
}
const veALoja = (S, u) => S.nivel === 'presidente' || u === U1.id;
const SITUACOES = {
  casou: (n) => n.casamento?.situacao === 'casou' && !n.resposta,
  diferenca: (n) => n.casamento?.situacao === 'diferenca' && !n.resposta,
  sem_pedido: (n) => n.casamento?.situacao === 'sem_pedido' && !n.resposta,
  desconhecido: (n) => n.casamento?.situacao === 'desconhecido' && !n.resposta,
  prazo_chegando: (n) => n.aberta && !n.resposta && (n.prazoChegando || n.passouDoDiaSeguro),
  respondidas: (n) => !!n.resposta,
};
function listaDoServidor(S, q) {
  let base = S.notas.filter((n) => veALoja(S, n.unidadeId));
  const loja = q.get('unidadeId');
  const busca = (q.get('busca') ?? '').toLowerCase();
  const periodo = q.get('periodo') ?? '90';
  if (loja) base = base.filter((n) => n.unidadeId === loja);
  if (busca) base = base.filter((n) => [n.emitente.nome, n.emitente.documento, n.numero, n.chave].some((x) => String(x ?? '').toLowerCase().includes(busca)));
  if (periodo === '30') base = base.filter((n) => n.autorizadaEm >= instante(-30, '00:00'));
  if (periodo === 'mes') base = base.filter((n) => n.autorizadaEm.slice(0, 7) === HOJE.slice(0, 7));
  const contagens = { todas: base.length };
  for (const [s, f] of Object.entries(SITUACOES)) contagens[s] = base.filter(f).length;
  const sit = q.get('situacao');
  const itens = (sit && SITUACOES[sit] ? base.filter(SITUACOES[sit]) : base)
    .sort((a, b) => Number(!!a.resposta) - Number(!!b.resposta) || a.ultimoDiaSeguro.localeCompare(b.ultimoDiaSeguro) || a.id.localeCompare(b.id))
    .map((n) => naLista(S, n));
  let lote = null;
  if (S.nivel === 'presidente') {
    const abertas = S.notas.filter((n) => n.aberta && !n.resposta && (!loja || n.unidadeId === loja));
    const prontas = abertas.filter((n) => n.casamento?.situacao === 'casou' && n.casamento.pronta);
    const fora = abertas
      .filter((n) => !prontas.includes(n) && n.casamento)
      .map((n) => ({ ...doLote(n), motivo: n.casamento.situacao === 'casou' ? 'A mercadoria ainda não foi conferida.' : MOTIVO_DE_FORA[n.casamento.situacao] }));
    lote = { prontas: prontas.map(doLote), fora: [...fora, ...FORA_A_MAIS], alemDoLote: 0 };
  }
  return { total: itens.length, pagina: 1, porPagina: 50, contagens, itens, lote };
}
const situacaoDoServidor = (S) => ({ disponivel: S.disponivel, ciencia: S.ciencia, lojas: S.lojas.filter((l) => veALoja(S, l.unidadeId)) });

/** O que o servidor diz a quem anotou ou pediu para avisar (os textos de `anotacao-da-nota.ts`). */
const FRASE_DA_ANOTACAO = {
  chegou: 'Anotado: chegou tudo e a contagem do recebimento ficou errada. Corrija o recebimento em Estoque › Recebimento para a nota bater com o que chegou.',
  faltou: 'Anotado: parte da nota não chegou. Aviso o presidente para falar com o fornecedor antes de responder à SEFAZ.',
};
const NOTA_N1 = 'nota 48213 da Atacado Exemplo de Alimentos Ltda · Loja Centro';

/** A resposta registrada (o servidor de verdade fala com a SEFAZ; aqui ela aceita). */
const NOME_DA_RESPOSTA = { ciencia: 'Ciência da operação', confirmacao: 'Confirmação da operação', desconhecimento: 'Desconhecimento da operação', nao_realizada: 'Operação não realizada' };
function registrar(n, tipo, justificativa = null) {
  const agora = new Date().toISOString();
  n.respostas = [...n.respostas, { tipo, nome: NOME_DA_RESPOSTA[tipo], origem: 'pin', situacao: 'registrada', pedidaPorNome: 'Marcos Exemplo', cStat: '135', motivo: null, justificativa, protocolo: '135260000000999', registradaEm: agora, criadoEm: agora }];
  if (tipo === 'ciencia') {
    n.cienciaEm = agora;
    n.ciencia = { cabe: false, cabeAte: null };
  } else {
    n.resposta = { tipo, nome: NOME_DA_RESPOSTA[tipo], em: agora };
    n.aberta = false;
    n.respondidaPorNome = 'Marcos Exemplo';
  }
  n.versao = `v${n.respostas.length}`;
}

// O pedido do hortifruti, como `/compras/listas/:id` devolve.
const LISTA_L3 = {
  id: 'L3', nome: 'Hortifruti de terça', fornecedorId: 'f3', fornecedorNome: 'Hortifruti Exemplo Comércio de Verduras', vencimento: null,
  itens: [
    { id: 'ci31', nome: 'Tomate italiano', unidadeMedida: 'kg', quantidade: 10, custoUnitario: 6.2, temCustoNoPedido: true },
    { id: 'ci32', nome: 'Cebola roxa', unidadeMedida: 'kg', quantidade: 5, custoUnitario: 4.8, temCustoNoPedido: true },
  ],
};

// ── as medidas (V45) — as mesmas do `vencimentos.mjs` ────────────────────────────────────────────────────────────────────────
/** Nenhuma barra lateral, nada fora da janela, nenhum texto vazando da própria caixa (ERR-1748), na `main` e nos painéis. */
const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('main *, [role="dialog"] *, [role="alertdialog"] *')) {
      if (!el.getClientRects().length || el.closest('.faixa-abas')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.right)}>${window.innerWidth}`);
      const cs = getComputedStyle(el);
      if (
        /^(SPAN|P|B|STRONG|DD|DT|TD|TH|LABEL|H1|H2|H3|A|LI|LEGEND|BUTTON|BLOCKQUOTE)$/.test(el.tagName) &&
        el.children.length === 0 &&
        el.scrollWidth > el.clientWidth + 1 &&
        cs.overflowX === 'visible' &&
        cs.display !== 'inline' &&
        el.clientWidth > 0 &&
        (el.textContent ?? '').trim()
      )
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const d of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
      const r = d.getBoundingClientRect();
      if (r.left < -1 || r.right > window.innerWidth + 1) achados.push(`painel fora da tela ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return [...new Set(achados)];
  });

/** Texto esmagado (ERR-1822, LIC-958): a palavra partida em duas linhas, ou 3 linhas ou mais com até 2 palavras por linha. */
const esmagados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    for (const raiz of document.querySelectorAll(s)) {
      const porElemento = new Map();
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        const el = t.parentElement;
        if (!el || !t.textContent.trim() || !el.getClientRects().length || el.closest('.sr-only') || el.closest('option, select')) continue;
        if (!porElemento.has(el)) porElemento.set(el, []);
        porElemento.get(el).push(t);
      }
      for (const [el, nos] of porElemento) {
        const topos = [];
        let palavras = 0;
        for (const t of nos) {
          const r = document.createRange();
          r.selectNodeContents(t);
          for (const c of r.getClientRects()) if (c.width > 0 && c.height > 0) topos.push(c.top);
          for (const m of t.textContent.matchAll(/\S+/g)) {
            palavras++;
            const limpo = m[0].replace(/^[("“'«]+|[)"”'».,;:!?]+$/g, '');
            if (!/^[A-Za-zÀ-ÿ-]{4,}$/.test(limpo)) continue;
            const ini = m.index + m[0].indexOf(limpo);
            const rr = document.createRange();
            rr.setStart(t, ini);
            rr.setEnd(t, ini + limpo.length);
            const tops = [...rr.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top));
            if (new Set(tops).size > 1) achados.push(`palavra partida "${limpo}"`);
          }
        }
        const altura = parseFloat(getComputedStyle(el).lineHeight) || 18;
        topos.sort((a, b) => a - b);
        let linhas = topos.length ? 1 : 0;
        for (let i = 1; i < topos.length; i++) if (topos[i] - topos[i - 1] > altura / 2) linhas++;
        if (linhas >= 3 && palavras / linhas <= 2) achados.push(`esmagado "${(el.textContent ?? '').trim().slice(0, 30)}" ${linhas} linhas em ${Math.round(el.getBoundingClientRect().width)} px`);
      }
    }
    return [...new Set(achados)];
  }, sel);

/** O texto (uma linha) até ter todos os trechos, ou o prazo. */
async function chega(loc, trechos, prazo = 8000) {
  const fim = Date.now() + prazo;
  let t = '';
  for (;;) {
    t = ((await loc.textContent({ timeout: 1000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ');
    const faltam = trechos.filter((x) => !t.includes(x));
    if (!faltam.length) return { ok: true, t, faltam };
    if (Date.now() > fim) return { ok: false, t, faltam };
    await new Promise((r) => setTimeout(r, 120));
  }
}
/** Espera uma condição sobre o servidor simulado (o pedido que a tela tem de fazer). */
async function chegaNoServidor(cond, prazo = 6000) {
  const fim = Date.now() + prazo;
  while (Date.now() < fim) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 80));
  }
  return cond();
}

export default async function roteiroNotasCompra({ nav, base, ok, foto, larguras }) {
  /** Abre `/operacao?aba=notas` com a API simulada. `S` guarda o que a tela pediu e manda o que cada rota devolve agora. */
  async function abrir(w, { S = servidor(), token = PRESIDENTE, caminho = '/operacao?aba=notas', espera = '#notas-compra-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: FUSO, hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      const corpo = () => JSON.parse(req.postData() || '{}');
      S.pedidos.push(`${metodo} ${p}${u.search}`);
      if (p === '/modulos/meus') return responder(route, {});
      if (p === '/cardapio/auto-pausa') return responder(route, { ativo: false });
      // A leitura leve da faixa de abas (antes do `/notas-compra/:id`, que a engoliria como uma nota).
      if (p === '/notas-compra/disponivel') {
        if (S.falharDisponivel > 0) {
          S.falharDisponivel--;
          return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
        }
        return responder(route, { disponivel: S.disponivel });
      }
      if (p === '/notas-compra/situacao') {
        if (S.falharSituacao > 0) {
          S.falharSituacao--;
          return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
        }
        return responder(route, situacaoDoServidor(S));
      }
      if (p === '/notas-compra/pin') {
        if (S.nivel !== 'presidente') return responder(route, { statusCode: 403, message: 'Sem permissão.' }, 403);
        await S.antesDoPin;
        return responder(route, S.pin);
      }
      if (p === '/notas-compra' && metodo === 'GET') {
        if (S.atrasoLista > 0) {
          const ms = S.atrasoLista;
          S.atrasoLista = 0;
          await new Promise((r) => setTimeout(r, ms));
        }
        if (S.lista403) return responder(route, { statusCode: 403, code: 'AUTH_FORBIDDEN', message: 'Sem permissão.' }, 403);
        if (S.falharLista > 0) {
          S.falharLista--;
          return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
        }
        return responder(route, listaDoServidor(S, u.searchParams));
      }
      if (p === '/notas-compra/confirmar-lote' && metodo === 'POST') {
        const c = corpo();
        S.envios.push({ rota: 'POST /notas-compra/confirmar-lote', c });
        if (c.pin === '111111') return responder(route, { statusCode: 403, code: 'PIN_ERRADO', message: 'PIN errado. Restam 4 tentativas.', details: { restam: 4 } }, 403);
        const resultados = c.notas.map(({ id }) => {
          const n = S.notas.find((x) => x.id === id);
          if (!n) return { id, situacao: 'nao_encontrada', frase: 'Não achei esta nota.', cStat: null };
          if (S.loteMudou && id === ID.n7) return { id, situacao: 'mudou', frase: 'A nota mudou depois que a lista foi lida. Abra a nota e confira.', cStat: null };
          registrar(n, 'confirmacao');
          return { id, situacao: 'registrada', frase: 'Confirmada na SEFAZ.', cStat: '135' };
        });
        return responder(route, { confirmadas: resultados.filter((r) => r.situacao === 'registrada').length, resultados }, 201);
      }
      if (p === '/notas-compra/buscar-pela-chave' && metodo === 'POST') {
        const c = corpo();
        S.envios.push({ rota: 'POST /notas-compra/buscar-pela-chave', c });
        if (S.limiteChave)
          return responder(route, { statusCode: 429, code: 'LIMITE_DA_CHAVE', message: 'A SEFAZ deixa buscar até 20 notas por hora pela chave nesta loja. Libera às 21:00.' }, 429);
        const l = S.lojas.find((x) => x.unidadeId === c.unidadeId);
        if (l) l.consultasPelaChaveRestam--;
        if (c.chave === CHAVE_N8) {
          if (!S.notas.some((n) => n.id === ID.n8)) S.notas.push(NOTA_N8());
          return responder(route, { achou: true, frase: 'Nota encontrada.', nota: noDetalhe(S, S.notas.find((n) => n.id === ID.n8)) }, 201);
        }
        return responder(route, { achou: false, frase: 'A SEFAZ não achou esta nota para o CNPJ da loja.', nota: null }, 201);
      }
      let m = p.match(/^\/notas-compra\/lojas\/([^/]+)\/(ligar|desligar)$/);
      if (m && metodo === 'POST') {
        S.envios.push({ rota: `POST ${p}`, c: corpo() });
        const recusa = m[2] === 'ligar' ? S.recusarLigar[m[1]] : null;
        if (recusa) return responder(route, recusa, recusa.statusCode);
        const l = S.lojas.find((x) => x.unidadeId === m[1]);
        Object.assign(l, m[2] === 'ligar' ? { ligada: true, ligadaPorNome: 'Marcos Exemplo', ligadaEm: new Date().toISOString(), proximaBuscaEm: instante(0, '11:05') } : { ligada: false });
        return responder(route, l, 201);
      }
      m = p.match(/^\/notas-compra\/ciencia\/(autorizar|desligar)$/);
      if (m && metodo === 'POST') {
        const c = corpo();
        S.envios.push({ rota: `POST ${p}`, c });
        if (c.pin === '111111') return responder(route, { statusCode: 403, code: 'PIN_ERRADO', message: 'PIN errado. Restam 4 tentativas.', details: { restam: 4 } }, 403);
        S.ciencia =
          m[1] === 'autorizar'
            ? { ...S.ciencia, ligada: true, autorizadaPorNome: 'Marcos Exemplo', autorizadaEm: new Date().toISOString() }
            : { ...S.ciencia, ligada: false, desligadaPorNome: 'Marcos Exemplo', desligadaEm: new Date().toISOString() };
        return responder(route, S.ciencia, 201);
      }
      m = p.match(/^\/notas-compra\/([^/]+)(?:\/(responder|anotar|avisar-presidente))?$/);
      if (m) {
        const n = S.notas.find((x) => x.id === m[1]);
        if (!n || !veALoja(S, n.unidadeId)) return responder(route, { statusCode: 404, code: 'NOTA_NAO_ENCONTRADA', message: 'Nota não encontrada.' }, 404);
        if (!m[2] && metodo === 'GET') return responder(route, noDetalhe(S, n));
        if (m[2] === 'anotar' && metodo === 'POST') {
          const c = corpo();
          S.envios.push({ rota: `POST /notas-compra/${m[1]}/anotar`, c });
          if (S.mudouNoMeio) {
            Object.assign(n, { versao: 'mudou-no-meio', recado: 'Boleto com vencimento no dia 10.' });
            S.mudouNoMeio = false;
          }
          if (c.versao !== n.versao)
            return responder(route, { statusCode: 409, code: 'NOTA_MUDOU', message: 'A nota mudou depois que a tela mostrou. Confira de novo antes de anotar.' }, 409);
          n.anotacao = { resposta: c.anotacao, porNome: 'Elaine Exemplo', em: new Date().toISOString() };
          n.versao = `anotada-${S.envios.length}`;
          return responder(route, { anotacao: n.anotacao, versao: n.versao, frase: FRASE_DA_ANOTACAO[c.anotacao] });
        }
        if (m[2] === 'avisar-presidente' && metodo === 'POST') {
          S.envios.push({ rota: `POST /notas-compra/${m[1]}/avisar-presidente`, c: corpo() });
          return responder(
            route,
            S.presidenteRecebe
              ? { avisado: true, frase: `Combinado: aviso o presidente que a ${NOTA_N1} está pronta para responder.` }
              : { avisado: false, frase: `O presidente não recebe esse aviso pelo Mister. Conte a ele que a ${NOTA_N1} espera a resposta dele.` },
          );
        }
        if (m[2] === 'responder' && metodo === 'POST') {
          const c = corpo();
          S.envios.push({ rota: `POST /notas-compra/${m[1]}/responder`, c });
          if (c.pin === '111111') return responder(route, { statusCode: 403, code: 'PIN_ERRADO', message: 'PIN errado. Restam 4 tentativas.', details: { restam: 4 } }, 403);
          registrar(n, c.resposta, c.justificativa ?? null);
          return responder(route, { situacao: 'registrada', resposta: c.resposta, nome: NOME_DA_RESPOSTA[c.resposta], cStat: '135', motivo: 'Evento registrado e vinculado a NF-e', protocolo: '135260000000999', frase: 'Registrada na SEFAZ.' }, 201);
        }
      }
      if (p === '/compras/listas/L3' && metodo === 'GET') return responder(route, LISTA_L3);
      if (p === '/compras/listas/L3/receber' && metodo === 'POST') {
        S.envios.push({ rota: 'POST /compras/listas/L3/receber', c: corpo() });
        const n = S.notas.find((x) => x.id === ID.n3);
        n.casamento.pedido.recebido = true;
        n.casamento.pedido.recebidoEm = new Date().toISOString();
        n.casamento.conferirOQueChegou = null;
        return responder(route, { ok: true, itensComFalta: 1, contasAPagar: 1 }, 201);
      }
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector(espera, { timeout: 20000 });
    return { ctx, page, erros, S };
  }

  const main = (page) => page.locator('main');
  const gavetaDe = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
  const alerta = (page, nome) => page.getByRole('alertdialog', { name: nome, exact: true });
  const botao = (loc, nome) => loc.getByRole('button', { name: nome, exact: true });
  const situacoes = (page) => page.locator('main [role="group"][aria-label="Situação"]');
  const consultas = (S) => S.pedidos.filter((x) => x.startsWith('GET /notas-compra?') || x === 'GET /notas-compra');
  const envio = (S, rota) => S.envios.filter((e) => e.rota === rota).at(-1)?.c;
  const resumo = async (page) => ((await page.locator('#notas-compra-titulo + p').textContent({ timeout: 1000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
  const resumoChega = async (page, txt, prazo = 6000) => {
    const fim = Date.now() + prazo;
    while (Date.now() < fim) {
      if ((await resumo(page)) === txt) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return (await resumo(page)) === txt;
  };
  const listaPronta = (page, nome = 'Atacado Exemplo de Alimentos Ltda') => chega(main(page), [nome, 'Notas de compra']);
  /** "Abrir" da nota (vale na tabela e nos cartões). */
  const abrirNota = async (page, rotulo, titulo) => {
    await page.getByRole('button', { name: `Abrir: ${rotulo}`, exact: true }).click();
    const g = gavetaDe(page, titulo);
    await g.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    return g;
  };
  const ABRIR = {
    n1: ['nota 48.213 de Atacado Exemplo de Alimentos Ltda', 'Atacado Exemplo de Alimentos Ltda'],
    n2: ['nota 7.731 de Distribuidora de Bebidas Exemplo do Sul de Minas e Região Ltda', 'Distribuidora de Bebidas Exemplo do Sul de Minas e Região Ltda'],
    n3: ['nota 90.112 de Hortifruti Exemplo Comércio de Verduras', 'Hortifruti Exemplo Comércio de Verduras'],
    n4: ['nota 310 de Comercial Exemplo Importadora', 'Comercial Exemplo Importadora'],
    n5: ['nota 5.520 de Padaria Exemplo', 'Padaria Exemplo'],
    n6: ['nota 1.209 de Embalagens Exemplo', 'Embalagens Exemplo'],
    n9: ['nota 22.188 de Laticínios Exemplo', 'Laticínios Exemplo'],
    n10: ['nota 3.307 de Distribuidora Exemplo de Limpeza', 'Distribuidora Exemplo de Limpeza'],
  };
  /** O que a conta sem a busca mostra pelo endereço (o mesmo texto de `NOTAS_INDISPONIVEIS`). */
  const SEM_A_BUSCA = 'A busca das notas de compra ainda não está ligada nesta conta';
  const faixaDoEstoque = (page) => page.getByRole('group', { name: 'Seções do estoque', exact: true });
  const abaDasNotas = (page) => faixaDoEstoque(page).getByRole('button', { name: 'Notas de compra', exact: true });
  const leiturasDoDisponivel = (S) => S.pedidos.filter((x) => x === 'GET /notas-compra/disponivel').length;
  /** O aviso da tela (o que aparece no canto depois de uma ação) com este trecho; visto, fecha — ele fica em cima do rodapé da gaveta. */
  const avisoNaTela = async (page, trecho) => {
    const aviso = page.locator('[role="status"]').filter({ hasText: trecho }).first();
    const veio = await aviso.waitFor({ state: 'visible', timeout: 6000 }).then(
      () => true,
      () => false,
    );
    if (veio) await aviso.locator('button[aria-label="Fechar aviso"]').click().catch(() => null);
    return veio;
  };
  /** Fecha a peça de cima pelo Esc e confere que só ela fechou (ERR-275). */
  const escSo = async (page, w, rotulo, peca, debaixo) => {
    await page.keyboard.press('Escape');
    await peca.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok((await peca.isHidden()) && (!debaixo || (await debaixo.isVisible())), `${w}: o Esc fecha só ${rotulo} (ERR-275)`);
  };

  /** Mede o que está aberto: nenhuma barra, nada fora, nenhum texto esmagado, e a peça visível na hora (ERR-347). */
  async function medirAberto(page, w, rotulo, peca, selEsmagado) {
    const visivel = await peca.isVisible().catch(() => false);
    const m = await medir(page);
    ok(visivel && m.length === 0, `${w}: ${rotulo} aberto — nenhuma barra lateral e nada fora da janela (visível: ${visivel}) ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagados(page, selEsmagado);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
  }
  /** Foto de cada parte de uma peça (depois de rolar até ela — a página inteira não rola o Shell). */
  async function fotosDasPartes(loc, sel, nome, w) {
    if (!FOTOS.includes(w)) return;
    const partes = loc.locator(sel);
    const n = await partes.count();
    for (let i = 0; i < n; i++) {
      await partes.nth(i).scrollIntoViewIfNeeded().catch(() => null);
      await partes.nth(i).screenshot({ path: foto(`notas-${nome}-${w}-${i + 1}.png`) }).catch(() => null);
    }
  }

  // ══ 1. a lista, as situações e os filtros (presidente, duas lojas) ═══════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    let r = await listaPronta(page);
    ok(r.ok, `a lista chega (${umaLinha(r.t)})`);
    ok(consultas(S)[0] === 'GET /notas-compra?periodo=90', `a primeira leitura: os últimos 90 dias, sem filtro (${consultas(S)[0]})`);
    ok(await resumoChega(page, '7 notas · últimos 90 dias'), `o título com a contagem e o período (${await resumo(page)})`);
    r = await chega(main(page), ['Última busca na SEFAZ hoje às 10:05: nada novo. A próxima é hoje às 11:05, porque a SEFAZ pede 1 hora de espera depois de "nada novo".']);
    ok(r.ok, `a linha da busca na SEFAZ (${umaLinha(r.t, 300)})`);
    const fichas = umaLinha(await situacoes(page).innerText(), 400);
    ok(
      /Todas[\s/]*7.*Casou com o pedido[\s/]*3.*Com diferença[\s/]*1.*Sem pedido[\s/]*1.*Fornecedor desconhecido[\s/]*1.*Prazo chegando[\s/]*2.*Respondidas[\s/]*1/.test(fichas),
      `as situações com o número que o servidor contou (${fichas})`,
    );
    r = await chega(main(page), [
      'Comercial Exemplo Importadora', 'Nota 310 · Loja Centro', 'Fornecedor desconhecido', 'Só o resumo', 'Passou do dia seguro', 'R$ 5.400,00', br(dia(-87)), br(dia(-2)), `há 2 dias · prazo ${br(dia(3))}`,
      'Distribuidora de Bebidas Exemplo do Sul de Minas e Região Ltda', 'Com diferença', 'Prazo chegando', `em 3 dias · prazo ${br(dia(8))}`,
      'Atacado Exemplo de Alimentos Ltda', 'Nota 48.213 · Loja Centro', 'Casou com o pedido', 'R$ 1.234,56', `em 80 dias · prazo ${br(dia(85))}`,
      'Hortifruti Exemplo Comércio de Verduras', 'Esperando chegar',
      'Padaria Exemplo', 'Nota 5.520 · Loja Avenida Principal', 'Sem pedido',
      'Embalagens Exemplo', 'Confirmada', `Respondida em ${br(dia(-3))}`,
      'A nota da SEFAZ sozinha não entra no estoque nem vira conta a pagar: isso continua saindo do recebimento conferido.',
    ]);
    ok(r.ok, `cada nota com os selos, o valor, a autorização e o último dia seguro (falta: ${r.faltam.join(' | ')})`);
    ok(!/Responder à SEFAZ é do presidente/.test(r.t), 'o presidente não lê a dica do gerente');
    const nomes = await page.locator('main button[aria-label^="Abrir: "]').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label').slice(7)));
    ok(nomes.length === 7 && /Comercial Exemplo/.test(nomes[0]) && /Embalagens Exemplo/.test(nomes.at(-1)), `a ordem do servidor: o último dia seguro primeiro, a respondida no fim (${nomes.join(' | ')})`);
    ok(await botao(main(page), 'Confirmar as 2 que bateram').isEnabled(), '"Confirmar as 2 que bateram" com as do servidor');
    await page.screenshot({ path: foto('notas-lista-1280.png') });

    // A situação vai ao servidor; o título conta "1 de 7".
    await botao(situacoes(page), 'Com diferença 1').click();
    ok(await chegaNoServidor(() => consultas(S).includes('GET /notas-compra?situacao=diferenca&periodo=90')), `"Com diferença" vai ao servidor (${consultas(S).at(-1)})`);
    ok(await resumoChega(page, '1 de 7 notas · últimos 90 dias'), `"Com diferença": o título com "1 de 7" (${await resumo(page)})`);
    r = await chega(main(page), ['Distribuidora de Bebidas Exemplo']);
    ok(r.ok && !r.t.includes('Atacado Exemplo'), '"Com diferença" mostra só a da diferença');
    const ligadas = (await situacoes(page).locator('button[aria-pressed="true"]').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
    ok(ligadas.join() === 'Com diferença 1', `a ficha ligada sozinha (${ligadas.join(' | ')})`);
    await botao(situacoes(page), 'Com diferença 1').click();
    await resumoChega(page, '7 notas · últimos 90 dias');

    // A busca espera parar de digitar e vai ao servidor uma vez.
    await page.locator('#notas-busca').pressSequentially('hortifruti', { delay: 40 });
    ok(await chegaNoServidor(() => consultas(S).includes('GET /notas-compra?busca=hortifruti&periodo=90')), `a busca vai ao servidor (${consultas(S).at(-1)})`);
    ok(await resumoChega(page, '1 de 7 notas · últimos 90 dias') || (await resumoChega(page, '1 nota · últimos 90 dias')), `a busca: o título (${await resumo(page)})`);
    const pelaBusca = consultas(S).filter((c) => c.includes('busca='));
    ok(pelaBusca.length === 1, `uma leitura pela busca, não uma por letra (${pelaBusca.join(' | ')})`);
    await page.fill('#notas-busca', '');
    await resumoChega(page, '7 notas · últimos 90 dias');

    // O período e a loja. Enquanto a lista do período novo não chega, o título continua o da lista na tela — a contagem e o período
    // que valem para ela (o período guardado com a lista lida, V64), nunca a contagem velha com o período novo.
    S.atrasoLista = 2500;
    await page.selectOption('#notas-periodo', '30');
    ok(await chegaNoServidor(() => consultas(S).includes('GET /notas-compra?periodo=30')), `o período vai ao servidor (${consultas(S).at(-1)})`);
    ok((await resumo(page)) === '7 notas · últimos 90 dias', `enquanto a lista dos 30 dias não chega, o título é o da lista na tela (${await resumo(page)})`);
    ok(await resumoChega(page, '5 notas · últimos 30 dias'), `o período no título (${await resumo(page)})`);
    const lojasNaTela = await page.locator('#notas-loja option').allInnerTexts();
    ok(lojasNaTela.join('|') === 'Todas as lojas|Loja Centro|Loja Avenida Principal', `o filtro de loja com as lojas da situação (${lojasNaTela.join(' | ')})`);
    await page.selectOption('#notas-loja', 'u2');
    ok(await chegaNoServidor(() => consultas(S).includes('GET /notas-compra?unidadeId=u2&periodo=30')), `a loja vai ao servidor junto com o período (${consultas(S).at(-1)})`);
    await botao(situacoes(page), 'Fornecedor desconhecido 0').click();
    r = await chega(main(page), ['Nenhuma nota nesta situação', 'Mude a situação, a busca ou o período.', 'Limpar os filtros']);
    ok(r.ok, `o vazio filtrado com "Limpar os filtros" (falta: ${r.faltam.join(' | ')})`);
    const antes = consultas(S).length;
    await botao(main(page), 'Limpar os filtros').click();
    ok(await chegaNoServidor(() => consultas(S).length > antes && consultas(S).at(-1) === 'GET /notas-compra?periodo=90'), `"Limpar os filtros" lê de novo sem filtro (${consultas(S).at(-1)})`);
    ok(await resumoChega(page, '7 notas · últimos 90 dias'), 'a lista inteira de volta');
    ok((await page.inputValue('#notas-periodo')) === '90' && (await page.inputValue('#notas-loja')) === '', 'os filtros limpos');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 2. a gaveta e as respostas com o PIN (presidente) ═════════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    let g = await abrirNota(page, ...ABRIR.n1);
    let r = await chega(g, [
      'Nota 48.213 · Loja Centro · R$ 1.234,56', 'Bate com o pedido e com o que chegou', 'Está pronta para confirmar.', 'Casou com o pedido',
      'O prazo', 'Autorizada em', `${br(dia(-5))} às 09:12`, 'Ciência ("eu vi")', `Registrada em ${br(dia(-5))} às 09:30`, 'Responder até', br(dia(85)), '90 dias da autorização',
      'Último dia seguro', br(dia(80)), 'em 80 dias · 5 dias antes do prazo', 'Sem resposta', `Em ${br(dia(85))} a compra passa a valer como feita`,
      'A Ciência não segura este prazo. Só contam Confirmar, Não conheço e Não aconteceu.',
      'Os itens: nota, pedido e o que chegou', 'Arroz agulhinha tipo 1', 'Na nota: ARROZ AGULHINHA T1 5KG FD C/6', '30 kg', 'R$ 5,90', 'Bate',
      'Pedido', 'Pedido semanal de secos', 'Recebimento', `Conferido em ${br(dia(-4))}`,
      'O fornecedor', 'CNPJ', '12.345.678/0003-57', 'Inscrição estadual', '110.042.490.114', 'Cadastrado como "Atacado Exemplo" desde 10/03/2025', '6 pedidos nos últimos 90 dias', 'Notas confirmadas antes', '11 notas',
      'Chave de acesso:', emGrupos(chaveDe('12345678000357', '48213')),
      'O que o fornecedor escreveu na nota', 'Pedido 4471 · entrega pela manhã.', 'Só leitura. Nada do que está escrito na nota vira ação no Regem nem no Mister.',
      'O que aconteceu', `Autorizada pela SEFAZ em ${br(dia(-5))} às 09:12.`, 'A nota inteira chegou da SEFAZ, com os itens.',
      `Casada pelo Regem com o pedido "Pedido semanal de secos" e com o recebimento conferido em ${br(dia(-4))}.`,
      `Resposta "Ciência da operação" registrada na SEFAZ sozinha, pela autorização do presidente, em ${br(dia(-5))} às 09:30.`,
    ]);
    ok(r.ok, `a gaveta da nota pronta (falta: ${r.faltam.join(' | ')})`);
    ok(!/Na SEFAZ: Ciencia da Operacao/.test(r.t), 'o evento da Ciência não aparece duas vezes em "O que aconteceu"');
    let rodape = await g.locator('button').allInnerTexts();
    ok(['Não aconteceu', 'Não conheço esta compra', 'Confirmar'].every((b) => rodape.includes(b)) && !rodape.includes('Conferir o que chegou'), `os botões da nota pronta (${rodape.join(' | ')})`);
    await page.screenshot({ path: foto('notas-gaveta-1280.png') });

    // "Confirmar": o PIN errado diz o motivo e limpa o campo; o certo manda só a resposta e o PIN.
    await botao(g, 'Confirmar').click();
    let d = gavetaDe(page, 'Confirmar a compra na SEFAZ?');
    await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    r = await chega(d, [
      'Nota 48.213 · Atacado Exemplo de Alimentos Ltda · R$ 1.234,56', 'Você declara à SEFAZ, em nome da empresa, que esta compra aconteceu como está na nota.',
      'A sua frase secreta', 'o gato azul da padaria', 'Digite o seu PIN de aprovação',
    ]);
    ok(r.ok, `o diálogo de confirmar com a frase secreta (falta: ${r.faltam.join(' | ')})`);
    ok(await botao(d, 'Confirmar na SEFAZ').isDisabled(), '"Confirmar na SEFAZ" travado sem o PIN');
    const pin = d.locator('#nota-pin-confirmacao');
    ok((await pin.getAttribute('type')) !== 'password' && (await pin.getAttribute('autocomplete')) !== 'current-password', 'o PIN sem guardar no navegador (V54)');
    await pin.fill('111111');
    await botao(d, 'Confirmar na SEFAZ').click();
    r = await chega(d, ['PIN errado. Restam 4 tentativas.']);
    ok(r.ok && (await pin.inputValue()) === '', 'o PIN errado: o motivo no diálogo e o campo vazio');
    await pin.fill('135790');
    await pin.press('Enter');
    ok(await chegaNoServidor(() => (S.envios.filter((e) => e.rota === `POST /notas-compra/${ID.n1}/responder`).length === 2)), 'a confirmação vai ao servidor');
    ok(JSON.stringify(envio(S, `POST /notas-compra/${ID.n1}/responder`)) === JSON.stringify({ resposta: 'confirmacao', pin: '135790' }), `o corpo: só a resposta e o PIN (${JSON.stringify(envio(S, `POST /notas-compra/${ID.n1}/responder`))})`);
    await d.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    r = await chega(g, ['Confirmada na SEFAZ', 'Por Marcos Exemplo em', 'com o PIN de aprovação.', 'Resposta "Confirmação da operação" registrada na SEFAZ por Marcos Exemplo']);
    ok(r.ok && (await d.isHidden()), `a gaveta lida de novo com a resposta (falta: ${r.faltam.join(' | ')})`);
    rodape = await g.locator('button').allInnerTexts();
    ok(rodape.includes('Fechar') && !rodape.includes('Confirmar'), `a respondida sem resposta no rodapé (${rodape.join(' | ')})`);
    ok(!/O prazo/.test(r.t), 'a respondida sem a parte do prazo');
    ok(await resumoChega(page, '7 notas · últimos 90 dias') && (await chega(situacoes(page), ['Respondidas 2'])).ok, 'a lista lida de novo: "Respondidas 2"');
    ok(!/135790/.test(page.url()) && (await d.count()) === 0, 'o PIN não fica na tela nem no endereço');
    await botao(g, 'Fechar').last().click();
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

    // O fornecedor que ninguém conhece: as faixas, o recado só de leitura, "Não conheço" com o motivo.
    g = await abrirNota(page, ...ABRIR.n4);
    r = await chega(g, [
      `Passou do último dia seguro, ${br(dia(-2))}`, `Sem resposta, em ${br(dia(3))} a compra passa a valer como feita.`,
      'Só o resumo', 'O prazo da Ciência passou: a resposta é com Confirmar, Não conheço ou Não aconteceu.',
      'Fornecedor que ninguém conhece', 'Pode ser golpe ou erro no CNPJ.', 'Fornecedor desconhecido', 'Passou do dia seguro',
      'O que dá para casar sem os itens', 'Até a Ciência, o casamento é só pelo fornecedor e pelo valor.', 'Nenhum do mesmo fornecedor', 'Ainda não conferido',
      '12.ABC.345/01DE-35', 'CNPJ com letras, o formato novo da Receita', 'Não está no cadastro de fornecedores', 'Nenhuma',
      'Pague pelo Pix da chave aleatória abaixo', 'Só leitura. Nada do que está escrito na nota vira ação no Regem nem no Mister.',
      'Chegou da SEFAZ só o resumo, sem os itens.', 'Ciência ("eu vi")', 'Não registrada',
    ]);
    ok(r.ok, `a gaveta do fornecedor desconhecido (falta: ${r.faltam.join(' | ')})`);
    rodape = await g.locator('button').allInnerTexts();
    ok(rodape.includes('Conheço: confirmar') && rodape.includes('Não conheço esta compra') && !rodape.includes('Não aconteceu'), `os botões do desconhecido (${rodape.join(' | ')})`);
    await botao(g, 'Conheço: confirmar').click();
    d = gavetaDe(page, 'Confirmar a compra na SEFAZ?');
    r = await chega(d, ['Ninguém conhece este fornecedor', 'Confirme só se a loja fez mesmo esta compra.']);
    ok(r.ok, 'confirmar o desconhecido avisa antes');
    await botao(d, 'Voltar').click();
    await d.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    await botao(g, 'Não conheço esta compra').click();
    d = gavetaDe(page, 'Dizer à SEFAZ que a loja não conhece esta compra');
    await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    const motivo = d.getByLabel('O motivo', { exact: true });
    await motivo.fill('abc');
    await d.locator('#nota-pin-desconhecimento').fill('135790');
    r = await chega(d, ['Escreva o motivo: pelo menos 5 letras. (3 de 255)']);
    ok(r.ok && (await botao(d, 'Registrar na SEFAZ').isDisabled()), 'o motivo curto trava o envio e diz quanto falta');
    await motivo.fill('Nunca compramos   deste fornecedor');
    await d.locator('#nota-pin-desconhecimento').fill('135790');
    await botao(d, 'Registrar na SEFAZ').click();
    ok(await chegaNoServidor(() => !!envio(S, `POST /notas-compra/${ID.n4}/responder`)), '"Não conheço" vai ao servidor');
    ok(
      JSON.stringify(envio(S, `POST /notas-compra/${ID.n4}/responder`)) === JSON.stringify({ resposta: 'desconhecimento', pin: '135790', motivo: 'Nunca compramos deste fornecedor' }),
      `o corpo do "Não conheço": o motivo com os espaços juntados (${JSON.stringify(envio(S, `POST /notas-compra/${ID.n4}/responder`))})`,
    );
    r = await chega(g, ['Registrado na SEFAZ: a loja não conhece esta compra']);
    ok(r.ok, 'a gaveta com a resposta registrada');
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

    // A da diferença: o aviso no "Confirmar" e a justificativa da "Não aconteceu" numa linha.
    g = await abrirNota(page, ...ABRIR.n2);
    r = await chega(g, [
      'A nota não bate com o pedido ou com o que chegou', 'A nota cobra 24 latas a mais do que chegou e o suco de uva mais caro.',
      'Depois de confirmada, o fornecedor não consegue mais cancelar a nota: resolva com ele antes.',
      'Refrigerante de cola lata 350 ml', '120 lata (diferente)', '96 lata', '24 lata a mais na nota', 'R$ 14,90', 'pedido R$ 12,50', 'Preço diferente',
      'CERVEJA PILSEN LN 330ML', 'A nota diz CX; o cadastro tem lata e fardo. Confira a unidade.', 'Conferir a unidade',
    ]);
    ok(r.ok, `a gaveta da diferença com a célula destacada (falta: ${r.faltam.join(' | ')})`);
    await botao(g, 'Confirmar').click();
    d = gavetaDe(page, 'Confirmar a compra na SEFAZ?');
    r = await chega(d, ['Esta nota tem diferença', 'A nota cobra 24 latas a mais']);
    ok(r.ok, 'confirmar a da diferença avisa antes');
    await escSo(page, 1280, 'o diálogo de confirmar', d, g);
    // A autorização chega com a pessoa já escrevendo: o cursor começa no motivo e fica nele quando o campo do PIN aparece (ERR-2028).
    let soltarOPin;
    S.antesDoPin = new Promise((r) => (soltarOPin = r));
    await botao(g, 'Não aconteceu').click();
    d = gavetaDe(page, 'A compra não aconteceu');
    await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    const porque = d.getByLabel('O que aconteceu', { exact: true });
    ok(await focoEm(page, 'nota-resposta-nao_realizada'), 'o cursor começa em "O que aconteceu"');
    await page.keyboard.type('A mercadoria voltou');
    soltarOPin();
    S.antesDoPin = null;
    await d.locator('#nota-pin-nao_realizada').waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    await dormir(150);
    await page.keyboard.type(' inteira');
    ok(await ate(async () => (await porque.inputValue()) === 'A mercadoria voltou inteira'), `e o PIN que chega depois não o puxa (ficou: "${await porque.inputValue()}")`);
    await porque.fill('A mercadoria voltou\ninteira no caminhão');
    await d.locator('#nota-pin-nao_realizada').fill('135790');
    await botao(d, 'Registrar na SEFAZ').click();
    ok(await chegaNoServidor(() => !!envio(S, `POST /notas-compra/${ID.n2}/responder`)), '"Não aconteceu" vai ao servidor');
    ok(
      JSON.stringify(envio(S, `POST /notas-compra/${ID.n2}/responder`)) === JSON.stringify({ resposta: 'nao_realizada', pin: '135790', justificativa: 'A mercadoria voltou inteira no caminhão' }),
      `o corpo da "Não aconteceu": a justificativa numa linha (${JSON.stringify(envio(S, `POST /notas-compra/${ID.n2}/responder`))})`,
    );
    r = await chega(g, ['Registrado na SEFAZ: a compra não aconteceu', 'Motivo: "A mercadoria voltou inteira no caminhão".']);
    ok(r.ok, `a gaveta com a justificativa (falta: ${r.faltam.join(' | ')})`);
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

    // Só o resumo, com a Ciência ainda cabendo: "Registrar a Ciência desta nota".
    g = await abrirNota(page, ...ABRIR.n5);
    r = await chega(g, ['Só o resumo', `A Ciência desta nota ainda cabe até ${br(dia(8))}.`, 'Não há pedido desta compra', 'Falta só a sua resposta.', `Ainda não · cabe até ${br(dia(8))}`]);
    ok(r.ok, `a nota só com o resumo (falta: ${r.faltam.join(' | ')})`);
    await botao(g, 'Registrar a Ciência desta nota').click();
    d = gavetaDe(page, 'Registrar a Ciência desta nota');
    r = await chega(d, ['Ciência quer dizer só "eu vi". Ela não confirma a compra.', 'Com ela, a SEFAZ manda a nota inteira, com os itens.']);
    ok(r.ok, 'o diálogo da Ciência explica o que ela é');
    await d.locator('#nota-pin-ciencia').fill('135790');
    await botao(d, 'Registrar a Ciência').click();
    ok(await chegaNoServidor(() => JSON.stringify(envio(S, `POST /notas-compra/${ID.n5}/responder`)) === JSON.stringify({ resposta: 'ciencia', pin: '135790' })), 'a Ciência desta nota vai com a resposta e o PIN');
    r = await chega(g, ['Registrada em']);
    ok(r.ok, 'a gaveta com a Ciência registrada');
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

    // A respondida antes: a faixa e "Os itens da nota".
    g = await abrirNota(page, ...ABRIR.n6);
    r = await chega(g, ['Confirmada na SEFAZ', `Por Marcos Exemplo em ${br(dia(-3))} às 16:40, com o PIN de aprovação.`, 'Os itens da nota', 'COPO DESC 300ML PCT C/100', '20 PCT', 'R$ 240,00', 'Esta nota não foi casada com pedido.']);
    ok(r.ok, `a respondida com os itens da nota (falta: ${r.faltam.join(' | ')})`);
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3. "Conferir o que chegou" (NS-11) e o PIN ainda não criado ═════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    const g = await abrirNota(page, ...ABRIR.n3);
    let r = await chega(g, ['Bate com o pedido; a mercadoria ainda não foi conferida', 'Ainda não chegou', 'Conferir o que chegou']);
    ok(r.ok, `a nota que espera a mercadoria (falta: ${r.faltam.join(' | ')})`);
    const rodape = await g.locator('button').allInnerTexts();
    ok(rodape.join('|').includes('Conferir o que chegou') && rodape.includes('Não aconteceu') && rodape.includes('Confirmar'), `os botões com "Conferir o que chegou" (${rodape.join(' | ')})`);
    await botao(g, 'Conferir o que chegou').click();
    const d = gavetaDe(page, 'Conferir e receber: Hortifruti de terça');
    await d.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    r = await chega(d, ['As quantidades e os valores vêm da nota 90.112', '2 itens vieram preenchidos com o que a nota cobra.', 'Tomate italiano', 'Cebola roxa']);
    ok(r.ok, `o recebimento do pedido com a nota (falta: ${r.faltam.join(' | ')})`);
    const marcados = await d.locator('input[type="checkbox"]:checked').count();
    ok(marcados === 0, `nada vem marcado: quem confere marca o que chegou (${marcados})`);
    ok(S.pedidos.includes('GET /compras/listas/L3'), 'o pedido lido pela rota de sempre');
    // Os campos da mercadoria só aparecem no item marcado (o recebimento de sempre): marca e lê o que veio da nota.
    await botao(d, 'Marcar todos').click();
    const valores = await d.locator('input:not([type="checkbox"])').evaluateAll((is) => is.map((i) => i.value));
    ok(valores.includes('10') && valores.includes('4.5') && valores.includes('6.5') && valores.includes('90112'), `as quantidades, o valor e o número da nota preenchidos (${valores.join(' | ')})`);
    await botao(d, 'Confirmar recebimento').click();
    ok(await chegaNoServidor(() => !!envio(S, 'POST /compras/listas/L3/receber')), 'o recebimento vai pelo caminho de sempre');
    const rec = envio(S, 'POST /compras/listas/L3/receber') ?? {};
    ok(
      rec.notaRef === '90112' && rec.itens?.[0]?.compraItemId === 'ci31' && rec.itens[0].qtdRecebida === 10 && rec.itens[0].custoUnitario === 6.5 && rec.itens?.[1]?.qtdRecebida === 4.5,
      `o corpo do recebimento com o que a nota cobra (${JSON.stringify(rec)})`,
    );
    r = await chega(g, [`Conferido em ${br(HOJE)}`]);
    ok(r.ok && (await d.isHidden()), `a gaveta lida de novo com o recebimento (falta: ${r.faltam.join(' | ')})`);
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, { S: servidor('presidente', { pin: { tipo: 'criar', frase: null } }) });
    await listaPronta(page);
    const g = await abrirNota(page, ...ABRIR.n1);
    await chega(g, ['Confirmar']);
    await botao(g, 'Confirmar').click();
    const d = gavetaDe(page, 'Confirmar a compra na SEFAZ?');
    const r = await chega(d, ['Responder à SEFAZ pede o seu PIN de aprovação, e você ainda não criou.', 'Criar o PIN de aprovação']);
    ok(r.ok && (await d.locator('#nota-pin-confirmacao').count()) === 0, 'sem o PIN de aprovação: o convite no lugar do campo');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 4. "Confirmar as que bateram" (NS-4) ═════════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    await botao(main(page), 'Confirmar as 2 que bateram').click();
    const d = gavetaDe(page, 'Confirmar as 2 notas que bateram na SEFAZ');
    await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    let r = await chega(d, [
      'Só entram as que batem com o pedido e com o recebimento conferido:',
      'Atacado Exemplo de Alimentos Ltda · Nota 48.213 · Loja Centro · R$ 1.234,56', 'Laticínios Exemplo · Nota 22.071 · Loja Avenida Principal · R$ 980,00',
      'Ficam de fora:', 'Hortifruti Exemplo Comércio de Verduras (nota 90.112): a mercadoria ainda não foi conferida.',
      'Distribuidora de Bebidas Exemplo do Sul de Minas e Região Ltda (nota 7.731): tem diferença com o pedido ou com o que chegou.',
      'E mais 2: cada uma mostra o motivo na gaveta.', 'Depois disso, os fornecedores não conseguem mais cancelá-las.', 'o gato azul da padaria',
    ]);
    ok(r.ok, `o diálogo do lote com as de fora e o motivo (falta: ${r.faltam.join(' | ')})`);
    ok(await botao(d, 'Confirmar as 2').isDisabled(), '"Confirmar as 2" travado sem o PIN');
    await d.locator('#notas-lote-pin').fill('246802');
    await botao(d, 'Confirmar as 2').click();
    ok(await chegaNoServidor(() => !!envio(S, 'POST /notas-compra/confirmar-lote')), 'o lote vai ao servidor');
    ok(
      JSON.stringify(envio(S, 'POST /notas-compra/confirmar-lote')) === JSON.stringify({ notas: [{ id: ID.n1, versao: 'v1' }, { id: ID.n7, versao: 'v1' }], pin: '246802' }),
      `o corpo: cada nota com a versão que a tela mostrou, e um PIN (${JSON.stringify(envio(S, 'POST /notas-compra/confirmar-lote'))})`,
    );
    const res = gavetaDe(page, 'O que a SEFAZ registrou');
    await res.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    r = await chega(res, ['1 nota confirmada na SEFAZ, 1 não saiu.', 'Atacado Exemplo de Alimentos Ltda · Nota 48.213 · Loja Centro', 'Confirmada', 'Laticínios Exemplo', 'A nota mudou', 'A nota mudou depois que a lista foi lida. Abra a nota e confira.']);
    ok(r.ok, `o resultado de cada nota (falta: ${r.faltam.join(' | ')})`);
    ok(await resumoChega(page, '7 notas · últimos 90 dias') && (await chega(main(page), ['Confirmar a que bateu'])).ok, 'a lista lida de novo por trás, sem mexer no resultado');
    await botao(res, 'Fechar').last().click();
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 5. "Buscar pela chave" (NS-10), o link `?nota=` e a nota que sumiu ═════════════════════════════════════════════
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    await botao(main(page), 'Buscar pela chave').click();
    const d = gavetaDe(page, 'Buscar uma nota pela chave');
    await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    let r = await chega(d, ['A chave está no DANFE, o papel que vem com a mercadoria: são 44 números, embaixo do código de barras.', 'Escolha a loja que recebeu', 'A SEFAZ deixa buscar até 20 notas por hora assim.']);
    ok(r.ok, `o diálogo da chave com a loja a escolher (falta: ${r.faltam.join(' | ')})`);
    const campo = d.locator('#notas-chave');
    await campo.fill(emGrupos(CHAVE_N8));
    ok(await botao(d, 'Buscar').isDisabled(), '"Buscar" travado sem a loja');
    await d.locator('#notas-chave-loja').selectOption('u1');
    r = await chega(d, ['Nesta hora, ainda cabem 18.']);
    ok(r.ok && (await botao(d, 'Buscar').isEnabled()), 'com a loja: quantas ainda cabem e "Buscar" liberado');
    await campo.fill(CHAVE_N8.slice(0, 20) + '65' + CHAVE_N8.slice(22));
    r = await chega(d, ['A busca pela chave é só para a nota fiscal (modelo 55). O cupom fiscal não chega pela SEFAZ.']);
    ok(r.ok && (await botao(d, 'Buscar').isDisabled()), 'o cupom (modelo 65) recusado antes de gastar uma consulta');
    await campo.fill(CHAVE_N8.slice(0, 30));
    ok((await d.locator('[role="alert"]').count()) === 0 && (await botao(d, 'Buscar').isDisabled()), 'a chave pela metade não grita, só trava');
    await campo.fill(CHAVE_N8 + '1');
    r = await chega(d, ['A chave de acesso tem 44 posições: sobrou número.']);
    ok(r.ok, 'a chave com número a mais');
    const outra = chaveDe('12345678000861', '51003');
    await campo.fill(outra);
    await campo.press('Enter');
    ok(await chegaNoServidor(() => JSON.stringify(envio(S, 'POST /notas-compra/buscar-pela-chave')) === JSON.stringify({ chave: outra, unidadeId: 'u1' })), 'o Enter busca, com a chave limpa e a loja');
    r = await chega(d, ['A SEFAZ não achou esta nota para o CNPJ da loja.', 'Nesta hora, ainda cabem 17.']);
    ok(r.ok, `a nota não achada, e a consulta gasta (falta: ${r.faltam.join(' | ')})`);
    S.limiteChave = true;
    await botao(d, 'Buscar').click();
    r = await chega(d, ['A SEFAZ deixa buscar até 20 notas por hora pela chave nesta loja. Libera às 21:00.']);
    ok(r.ok, 'o limite da SEFAZ com a frase do servidor (não a geral)');
    S.limiteChave = false;
    await campo.fill(emGrupos(CHAVE_N8));
    await botao(d, 'Buscar').click();
    const g = gavetaDe(page, 'Frigorífico Exemplo');
    await g.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    r = await chega(g, ['Nota 51.002 · Loja Centro', 'Só o resumo', 'Registrar a Ciência desta nota']);
    ok(r.ok && (await d.isHidden()), `a nota achada abre na gaveta (falta: ${r.faltam.join(' | ')})`);
    ok(await resumoChega(page, '8 notas · últimos 90 dias'), `a lista lida de novo com a nota achada (${await resumo(page)})`);
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, { caminho: `/operacao?aba=notas&nota=${ID.n3}` });
    const g = gavetaDe(page, 'Hortifruti Exemplo Comércio de Verduras');
    await g.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    ok(await g.isVisible(), 'o link `?nota=` abre a gaveta da nota');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, { caminho: `/operacao?aba=notas&nota=${ID_QUE_SUMIU}` });
    const g = gavetaDe(page, 'Nota de compra');
    const r = await chega(g, ['Esta nota não está mais na lista desta loja.']);
    ok(r.ok && (await botao(g, 'Tentar de novo').count()) === 0, 'a nota que sumiu: o motivo, sem "Tentar de novo"');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 6. o gerente ══════════════════════════════════════════════════════════════════════════════════════════════════════
  {
    const S = servidor('gerente');
    const { ctx, page, erros } = await abrir(1280, { S, token: GERENTE });
    let r = await listaPronta(page);
    r = await chega(main(page), ['Loja: Loja Centro', 'Responder à SEFAZ é do presidente. Você vê as notas da Loja Centro e confere o que chegou pelo recebimento.', 'Buscar pela chave']);
    ok(r.ok, `o gerente com a loja dele e a dica (falta: ${r.faltam.join(' | ')})`);
    ok(!/R\$/.test(r.t) && !r.t.includes('Padaria Exemplo') && !r.t.includes('Laticínios'), 'o gerente sem valores e sem as notas da outra loja');
    ok((await botao(main(page), 'Ajustes').count()) === 0 && (await main(page).getByRole('button', { name: /^Confirmar a/ }).count()) === 0, 'o gerente sem "Confirmar" e sem "Ajustes"');
    ok((await page.locator('#notas-loja').count()) === 0, 'o gerente sem o filtro de loja');
    let g = await abrirNota(page, ...ABRIR.n3);
    r = await chega(g, ['Está pronta para o presidente', 'Conferir o que chegou', 'Responder à SEFAZ é do presidente.'].slice(1));
    const SO_DO_PRESIDENTE = /Confirmar|Não aconteceu|Não conheço|Ciência/;
    const O_QUE_CHEGOU = /^(Não chegou|Chegou, contei errado)$/;
    let rodape = await g.locator('button').allInnerTexts();
    ok(
      r.ok && !rodape.some((b) => SO_DO_PRESIDENTE.test(b) || O_QUE_CHEGOU.test(b)) && rodape.includes('Conferir o que chegou') && rodape.includes('Avisar o presidente'),
      `o gerente confere o que chegou e avisa o presidente, sem responder (${rodape.join(' | ')})`,
    );
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    g = await abrirNota(page, ...ABRIR.n1);
    r = await chega(g, ['Está pronta para o presidente confirmar.', 'Responder à SEFAZ é do presidente.']);
    rodape = await g.locator('button').allInnerTexts();
    ok(r.ok && rodape.includes('Avisar o presidente') && !rodape.some((b) => SO_DO_PRESIDENTE.test(b) || O_QUE_CHEGOU.test(b)), `a nota pronta para o gerente: ler e avisar o presidente (${rodape.join(' | ')})`);
    await botao(g, 'Avisar o presidente').click();
    ok(await avisoNaTela(page, `Combinado: aviso o presidente que a ${NOTA_N1} está pronta para responder.`), '"Avisar o presidente": a tela diz o que o servidor fez');
    ok(JSON.stringify(envio(S, `POST /notas-compra/${ID.n1}/avisar-presidente`)) === '{}', 'o recado vai sem nada no corpo');
    // O presidente que não recebe esse aviso: a tela conta, nunca "avisei".
    S.presidenteRecebe = false;
    await botao(g, 'Avisar o presidente').click();
    ok(await avisoNaTela(page, 'O presidente não recebe esse aviso pelo Mister. Conte a ele'), 'o presidente que não recebe o aviso: a tela conta');
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

    // A nota que cobra mais do que chegou (NS-5): "Não chegou" e "Chegou, contei errado", com a versão que a tela mostrou.
    const rotaDaN2 = `POST /notas-compra/${ID.n2}/anotar`;
    g = await abrirNota(page, ...ABRIR.n2);
    r = await chega(g, ['A nota não bate com o pedido ou com o que chegou', 'Responder à SEFAZ é do presidente.']);
    rodape = await g.locator('button').allInnerTexts();
    ok(
      r.ok && !/R\$/.test(r.t) && ['Chegou, contei errado', 'Não chegou', 'Avisar o presidente'].every((b) => rodape.includes(b)) && !rodape.some((b) => SO_DO_PRESIDENTE.test(b)),
      `a nota que cobra a mais: o gerente diz o que chegou, sem valores e sem responder (${rodape.join(' | ')})`,
    );
    await botao(g, 'Não chegou').click();
    ok(await avisoNaTela(page, FRASE_DA_ANOTACAO.faltou), '"Não chegou": a tela diz o que foi anotado');
    ok(JSON.stringify(envio(S, rotaDaN2)) === JSON.stringify({ anotacao: 'faltou', versao: 'v1' }), `o corpo: o que a loja disse e a versão que a tela mostrou (${JSON.stringify(envio(S, rotaDaN2))})`);
    r = await chega(g, [
      'A loja anotou que parte da nota não chegou', `Elaine Exemplo, em ${br(HOJE)} às`, 'Fale com o fornecedor antes de responder à SEFAZ.',
      `Elaine Exemplo anotou em ${br(HOJE)} às`, ': parte da nota não chegou.',
    ]);
    rodape = await g.locator('button').allInnerTexts();
    ok(r.ok && !rodape.includes('Não chegou') && rodape.includes('Chegou, contei errado'), `a anotação na gaveta, e o que ele já disse sai do rodapé (${rodape.join(' | ')}; falta: ${r.faltam.join(' | ')})`);
    // O toque errado se corrige, com a versão que a gaveta leu de novo.
    await botao(g, 'Chegou, contei errado').click();
    r = await chega(g, ['A loja anotou que chegou tudo', 'A contagem do recebimento ficou errada e ainda não foi corrigida.']);
    ok(r.ok && envio(S, rotaDaN2)?.anotacao === 'chegou' && envio(S, rotaDaN2).versao === 'anotada-3', `"Chegou, contei errado" com a versão nova (${JSON.stringify(envio(S, rotaDaN2))}; falta: ${r.faltam.join(' | ')})`);
    // A nota mudou no meio: a recusa com o motivo, e a gaveta lida de novo.
    S.mudouNoMeio = true;
    await botao(g, 'Não chegou').click();
    ok(await avisoNaTela(page, 'A nota mudou depois que a tela mostrou. Confira de novo antes de anotar.'), 'a nota que mudou no meio: o motivo na tela');
    ok((await chega(g, ['Boleto com vencimento no dia 10.', 'A loja anotou que chegou tudo'])).ok, 'e a gaveta lê a nota de novo, sem gravar a anotação recusada');
    await botao(g, 'Não chegou').click();
    r = await chega(g, ['A loja anotou que parte da nota não chegou']);
    ok(r.ok && envio(S, rotaDaN2).versao === 'mudou-no-meio', `lida de novo, a anotação vale (${JSON.stringify(envio(S, rotaDaN2))})`);
    ok(!S.pedidos.some((x) => x.startsWith('GET /notas-compra/pin')), 'o gerente nem lê o PIN de aprovação');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // O presidente lê o que a loja anotou ANTES do que a nota é, e responde como sempre.
    const S = servidor();
    S.notas.find((x) => x.id === ID.n2).anotacao = { resposta: 'faltou', porNome: 'Elaine Exemplo', em: instante(-1, '10:12') };
    const { ctx, page, erros } = await abrir(1280, { S });
    await listaPronta(page);
    const g = await abrirNota(page, ...ABRIR.n2);
    const r = await chega(g, [
      'A loja anotou que parte da nota não chegou', `Elaine Exemplo, em ${br(dia(-1))} às 10:12. Fale com o fornecedor antes de responder à SEFAZ.`,
      `Elaine Exemplo anotou em ${br(dia(-1))} às 10:12: parte da nota não chegou.`,
    ]);
    const rodape = await g.locator('button').allInnerTexts();
    ok(
      r.ok && r.t.indexOf('A loja anotou que') < r.t.indexOf('A nota não bate com o pedido') && rodape.includes('Confirmar') && !rodape.includes('Avisar o presidente') && !rodape.includes('Não chegou'),
      `o presidente lê a anotação antes de responder (${rodape.join(' | ')}; falta: ${r.faltam.join(' | ')})`,
    );
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 7. os estados ═════════════════════════════════════════════════════════════════════════════════════════════════════
  {
    // carregando, e o erro da lista e da situação com "Tentar de novo"
    const S = servidor('presidente', { atrasoLista: 2500, falharLista: 1, falharSituacao: 1 });
    const { ctx, page, erros } = await abrir(1280, { S });
    ok(await page.locator('main [aria-busy="true"]').isVisible(), 'carregando: o esqueleto');
    ok((await resumo(page)) === '—', `carregando: o título sem contagem, nunca "0" (${await resumo(page)})`);
    let r = await chega(main(page), ['Não consegui ler a situação da busca na SEFAZ.', 'Não consegui abrir as notas de compra agora. A busca na SEFAZ e os prazos continuam.']);
    ok(r.ok && !r.t.includes('Ocorreu um erro interno.'), `o erro da situação e da lista, sem a frase crua do servidor (falta: ${r.faltam.join(' | ')})`);
    await page.locator('main [role="alert"]', { hasText: 'Não consegui abrir as notas' }).getByRole('button', { name: 'Tentar de novo' }).click();
    r = await chega(main(page), ['Atacado Exemplo de Alimentos Ltda', 'Última busca na SEFAZ hoje às 10:05']);
    ok(r.ok, `"Tentar de novo" lê a lista e a situação de uma vez (falta: ${r.faltam.join(' | ')})`);
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // só a situação falhou: a lista chega, e o "Tentar de novo" dela lê a situação
    const { ctx, page, erros } = await abrir(1280, { S: servidor('presidente', { falharSituacao: 1 }) });
    let r = await chega(main(page), ['Não consegui ler a situação da busca na SEFAZ.', 'Atacado Exemplo de Alimentos Ltda']);
    ok(r.ok, `a lista chega mesmo sem a situação (falta: ${r.faltam.join(' | ')})`);
    await page.locator('main [role="alert"]', { hasText: 'Não consegui ler a situação' }).getByRole('button', { name: 'Tentar de novo' }).click();
    r = await chega(main(page), ['Última busca na SEFAZ hoje às 10:05']);
    ok(r.ok, '"Tentar de novo" lê a situação');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  for (const [estado, trechos, rotulo, extra] of [
    ['primeira', ['A primeira busca na SEFAZ sai hoje às 11:05.', 'Nenhuma nota ainda', 'Na primeira vez, a SEFAZ responde "nada novo" e pede 1 hora.', 'Buscar uma nota pela chave'], 'a primeira busca', null],
    ['desligada', ['A busca na SEFAZ ainda não está ligada', 'Ligar leva 4 passos.', 'Ligar a busca', 'As notas chegam quando a busca na SEFAZ estiver ligada.'], 'a busca desligada', null],
    ['vencido', [`O certificado digital venceu em ${br(dia(-3))}, e a busca parou`, 'Sem o certificado novo, também não dá para responder à SEFAZ.', 'Abrir Certificado digital e CSC'], 'o certificado vencido', '/fiscal-config'],
    ['semCert', ['A busca está parada: a empresa não tem certificado digital no Regem', 'Serve o mesmo certificado do cupom fiscal.'], 'sem o certificado', '/fiscal-config'],
    ['pausa', ['A SEFAZ pediu para esperar até 11:40', 'O seu contador também busca essas notas? Combinem um só.', 'Ver como combinar'], 'a SEFAZ pediu pausa', null],
  ]) {
    const { ctx, page, erros } = await abrir(1280, { S: servidor('presidente', { estado }) });
    const r = await chega(main(page), trechos);
    ok(r.ok, `${rotulo} (falta: ${r.faltam.join(' | ')})`);
    if (extra) ok((await main(page).getByRole('link', { name: 'Abrir Certificado digital e CSC' }).getAttribute('href')) === extra, `${rotulo}: o atalho para o certificado`);
    if (estado === 'desligada') {
      ok(await botao(main(page), 'Buscar pela chave').isDisabled(), 'desligada: "Buscar pela chave" travado');
      ok(await botao(main(page), 'Confirmar as que bateram').isDisabled(), 'desligada: "Confirmar as que bateram" travado, sem "0"');
    }
    ok(erros.length === 0, `${rotulo}: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, { S: servidor('presidente', { lista403: true }) });
    const r = await chega(main(page), ['As notas de compra são do presidente e do gerente da loja.']);
    ok(r.ok && (await page.locator('main [role="alert"]', { hasText: 'As notas de compra são' }).getByRole('button', { name: 'Tentar de novo' }).count()) === 0, 'sem acesso: a frase, sem "Tentar de novo"');
    ok(erros.length === 0, `sem acesso: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 8. "Ligar e autorizar": os 4 passos, a loja que não deu e os ajustes ═══════════════════════════════════════════════
  {
    const S = servidor('presidente', { estado: 'desligada', recusarLigar: { u2: { statusCode: 409, code: 'CERTIFICADO', message: 'O certificado digital não serve para esta loja.' } } });
    const { ctx, page, erros } = await abrir(1280, { S });
    await chega(main(page), ['Ligar a busca']);
    await botao(main(page), 'Ligar a busca').click();
    const g = gavetaDe(page, 'Notas de compra pela SEFAZ');
    await g.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    let r = await chega(g, ['1 de 4 · O seu contador', 'O seu contador já busca na SEFAZ as notas de compra deste CNPJ?', 'Não busca', 'Busca', 'Não sei', 'a SEFAZ bloqueia a busca por 1 hora']);
    ok(r.ok, `o passo 1: o contador primeiro (falta: ${r.faltam.join(' | ')})`);
    await g.getByRole('button', { name: /^Busca/ }).click();
    r = await chega(g, ['1 de 4 · Combinar com o contador', 'Só um programa pode buscar', 'Olá! O Regem vai passar a buscar na SEFAZ', 'Copiar a mensagem', 'Ele continua: não ligar', 'Ele vai parar: continuar']);
    ok(r.ok, `"Busca": combinar com ele, com a mensagem pronta (falta: ${r.faltam.join(' | ')})`);
    await botao(g, 'Ele vai parar: continuar').click();
    r = await chega(g, ['2 de 4 · O certificado', 'Vale até', br(dia(200)), 'faltam 200 dias', 'Financeiro › Configuração › Certificado digital e CSC', 'O mesmo do cupom fiscal.']);
    ok(r.ok, `o passo 2: o certificado (falta: ${r.faltam.join(' | ')})`);
    await botao(g, 'Continuar').click();
    r = await chega(g, ['3 de 4 · As lojas', 'Loja Centro', 'CNPJ 12.345.678/0001-95 · matriz', 'Loja Avenida Principal', 'CNPJ 12.345.678/0002-76 · filial', 'Ligar a busca nas 2 lojas']);
    ok(r.ok, `o passo 3: as lojas, todas marcadas (falta: ${r.faltam.join(' | ')})`);
    await g.getByLabel(/Loja Avenida Principal/).uncheck();
    ok((await chega(g, ['Ligar a busca na loja'])).ok, 'desmarcar uma: "Ligar a busca na loja"');
    await g.getByLabel(/Loja Avenida Principal/).check();
    await botao(g, 'Ligar a busca nas 2 lojas').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /notas-compra/lojas/u2/ligar')), 'liga uma loja de cada vez');
    ok(JSON.stringify(envio(S, 'POST /notas-compra/lojas/u1/ligar')) === JSON.stringify({ soORegemBusca: true }), `o corpo do ligar: só o "só o Regem busca" (${JSON.stringify(envio(S, 'POST /notas-compra/lojas/u1/ligar'))})`);
    r = await chega(g, ['O certificado digital não serve para esta loja.', '3 de 4 · As lojas']);
    ok(r.ok, 'a loja que não deu fica com o motivo, no mesmo passo');
    ok((await chega(page.locator('body'), ['Ligada em Loja Centro. Confira o que não deu nas outras.'])).ok, 'o aviso diz qual ligou');
    S.recusarLigar = {};
    await botao(g, 'Ligar a busca na loja').click();
    r = await chega(g, ['4 de 4 · A Ciência sozinha (opcional)', 'Ciência quer dizer só "eu vi". Ela não confirma a compra.', 'A Ciência precisa sair em até 10 dias da nota.', 'o gato azul da padaria']);
    ok(r.ok, `o passo 4: a Ciência sozinha com o PIN (falta: ${r.faltam.join(' | ')})`);
    await g.locator('#notas-ciencia-pin-passo').fill('135790');
    await botao(g, 'Autorizar com o PIN').click();
    ok(await chegaNoServidor(() => JSON.stringify(envio(S, 'POST /notas-compra/ciencia/autorizar')) === JSON.stringify({ pin: '135790' })), 'a Ciência sozinha vai só com o PIN');
    r = await chega(g, ['Busca ligada na Loja Avenida Principal', 'A Ciência sozinha ficou autorizada por você agora.', 'Ver as notas de compra']);
    ok(r.ok || (await chega(g, ['Busca ligada nas 2 lojas'])).ok, `pronto: a busca ligada e a Ciência autorizada (${umaLinha(r.t, 300)})`);
    await botao(g, 'Ver as notas de compra').click();
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    r = await chega(main(page), ['A primeira busca na SEFAZ sai hoje às 11:05.']);
    ok(r.ok, 'de volta à lista: a primeira busca marcada');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, { S: servidor('presidente', { estado: 'desligadaSemCert' }) });
    await botao(main(page), 'Ligar a busca').click();
    const g = gavetaDe(page, 'Notas de compra pela SEFAZ');
    await g.getByRole('button', { name: /^Não busca/ }).click();
    const r = await chega(g, ['2 de 4 · O certificado', 'A empresa ainda não tem o certificado digital no Regem', 'Abrir Certificado digital e CSC']);
    ok(r.ok && (await botao(g, 'Continuar').isDisabled()), `"Não busca" vai ao certificado; sem ele, não continua (falta: ${r.faltam.join(' | ')})`);
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, { S: servidor('presidente', { estado: 'umaSemCnpj' }) });
    await botao(main(page), 'Ligar a busca').click();
    const g = gavetaDe(page, 'Notas de compra pela SEFAZ');
    await g.getByRole('button', { name: /^Não busca/ }).click();
    await botao(g, 'Continuar').click();
    const r = await chega(g, ['A loja não tem CNPJ no cadastro fiscal.', 'Ligar a busca na loja']);
    ok(r.ok && (await g.getByLabel(/Loja Avenida Principal/).isDisabled()), 'a loja sem CNPJ: o motivo e a caixa travada');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(1280);
    await listaPronta(page);
    await botao(main(page), 'Ajustes').click();
    const g = gavetaDe(page, 'Notas de compra pela SEFAZ');
    let r = await chega(g, [
      'A busca na SEFAZ', `Ligada por Marcos Exemplo em ${br(dia(-30))} às 14:00. Certificado vale até ${br(dia(200))}.`,
      'A Ciência sozinha', 'Autorizada', `Por Marcos Exemplo em ${br(dia(-30))} às 14:02, com o PIN de aprovação.`, 'O contador', 'Copiar a mensagem',
    ]);
    ok(r.ok, `os ajustes (falta: ${r.faltam.join(' | ')})`);
    const chaveU1 = g.getByRole('switch', { name: 'Buscar as notas de compra da Loja Centro' });
    ok((await chaveU1.getAttribute('aria-checked')) === 'true', 'a chave da loja ligada');
    await chaveU1.click();
    let a = alerta(page, 'Desligar a busca da Loja Centro?');
    await a.waitFor({ state: 'visible', timeout: 4000 }).catch(() => null);
    ok((await chega(a, ['As que já chegaram ficam aqui, e os prazos de cada uma continuam contando.'])).ok, 'desligar a loja pergunta antes');
    await botao(a, 'Desligar a busca').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /notas-compra/lojas/u1/desligar')), 'desligar vai ao servidor');
    await a.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(await chegaNoServidor(() => false, 600).then(async () => (await chaveU1.getAttribute('aria-checked')) === 'false'), 'a chave desligada pela situação lida de novo');
    await chaveU1.click();
    const dl = gavetaDe(page, 'Ligar a busca da Loja Centro?');
    ok((await chega(dl, ['Se o contador também busca, os dois se atrapalham'])).ok, 'ligar de novo pergunta pelo contador');
    await botao(dl, 'Ligar a busca').click();
    ok(await chegaNoServidor(() => S.envios.filter((e) => e.rota === 'POST /notas-compra/lojas/u1/ligar').length === 1), 'ligar vai ao servidor');
    await botao(g, 'Desligar').click();
    a = alerta(page, 'Desligar a Ciência sozinha?');
    await a.waitFor({ state: 'visible', timeout: 4000 }).catch(() => null);
    await escSo(page, 1280, 'o diálogo de desligar a Ciência', a, g);
    await botao(g, 'Desligar').click();
    await botao(a, 'Desligar').click();
    ok(await chegaNoServidor(() => S.envios.some((e) => e.rota === 'POST /notas-compra/ciencia/desligar')), 'desligar a Ciência vai ao servidor');
    r = await chega(g, ['Desligada por Marcos Exemplo em', 'A Ciência é com você, nota a nota.', 'Autorizar com o PIN']);
    ok(r.ok, `a Ciência desligada, com quem e quando (falta: ${r.faltam.join(' | ')})`);
    await botao(g, 'Autorizar com o PIN').click();
    const da = gavetaDe(page, 'Autorizar a Ciência sozinha');
    await da.locator('#notas-ciencia-pin-dialogo').fill('111111');
    await botao(da, 'Autorizar com o PIN').click();
    r = await chega(da, ['PIN errado. Restam 4 tentativas.']);
    ok(r.ok, 'autorizar com o PIN errado: o motivo no diálogo');
    await da.locator('#notas-ciencia-pin-dialogo').fill('135790');
    await botao(da, 'Autorizar com o PIN').click();
    r = await chega(g, ['Autorizada', 'Por Marcos Exemplo em']);
    ok(r.ok && (await da.isHidden()), 'a Ciência autorizada de novo');
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 9. a nota em dobro, a que cobra menos e a respondida fora do Regem ══════════════════════════════════════════════════
  {
    const S = servidor('presidente', { notas: [NOTA_EM_DOBRO(), NOTA_FORA_DO_REGEM()] });
    const { ctx, page, erros } = await abrir(1280, { S });
    let r = await listaPronta(page, 'Laticínios Exemplo');
    r = await chega(main(page), ['Laticínios Exemplo', 'Nota 22.188 · Loja Centro', 'Com diferença', 'Distribuidora Exemplo de Limpeza', 'Confirmada']);
    ok(r.ok, `a nota em dobro e a respondida na lista (falta: ${r.faltam.join(' | ')})`);
    ok(await botao(main(page), 'Confirmar as que bateram').isDisabled(), 'a nota em dobro não entra no lote: "Confirmar as que bateram" travado');
    let g = await abrirNota(page, ...ABRIR.n9);
    r = await chega(g, [
      'A nota não bate com o pedido ou com o que chegou',
      'A nota 22.071, já confirmada, cobrou 20 kg de Queijo muçarela; esta cobra mais 20, e chegaram 20. Confira se não é a mesma compra cobrada de novo.',
      'Queijo muçarela', 'Na nota: QUEIJO MUSSARELA KG · Já cobrado: 20 kg, na nota 22.071', 'Já cobrado em outra nota', '20 kg (diferente)',
      'Requeijão cremoso 1,5 kg', 'Na nota: REQUEIJAO CREMOSO 1,5KG', 'Cobra menos do que chegou', '10 unidade (diferente)',
    ]);
    ok(r.ok, `a gaveta da nota em dobro: os dois selos novos e a célula "Chegou" destacada (falta: ${r.faltam.join(' | ')})`);
    // Confirmar continua possível na mão (o presidente decide), mas avisa antes.
    await botao(g, 'Confirmar').click();
    let d = gavetaDe(page, 'Confirmar a compra na SEFAZ?');
    r = await chega(d, ['Esta nota tem diferença', 'A nota 22.071, já confirmada, cobrou 20 kg de Queijo muçarela']);
    ok(r.ok, `confirmar a nota em dobro avisa antes (falta: ${r.faltam.join(' | ')})`);
    await escSo(page, 1280, 'o diálogo de confirmar', d, g);
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

    g = await abrirNota(page, ...ABRIR.n10);
    r = await chega(g, [
      'Confirmada na SEFAZ', `Respondida fora do Regem (pelo contador ou por outro programa) em ${br(dia(-2))} às 10:12.`,
      `Resposta "Confirmação da operação" por Marcos Exemplo: a SEFAZ não aceitou (Rejeicao: Evento apresentado apos o prazo), em ${br(dia(-3))} às 09:05.`,
      `Na SEFAZ: Confirmacao da Operacao, em ${br(dia(-2))} às 10:12.`,
    ]);
    ok(r.ok, `a respondida fora do Regem: a faixa e o evento de fora no histórico (falta: ${r.faltam.join(' | ')})`);
    ok(!/com o PIN de aprovação/.test(r.t) && !/Por Fora do Regem/.test(r.t), 'a respondida fora do Regem não fala de PIN nem de "Por Fora do Regem"');
    ok(!/Na SEFAZ: Ciencia da Operacao/.test(r.t), 'o evento da nossa Ciência registrada não aparece duas vezes');
    if (FOTOS.includes(1280)) await page.screenshot({ path: foto('notas-fora-do-regem-1280.png') });
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 10. a conta sem a busca (`/notas-compra/disponivel`): a aba some, o endereço mostra o vazio ═══════════════════════════
  {
    // Sem a busca: a faixa lê uma vez e a aba não aparece; pelo endereço, o estado vazio sem botão.
    const S = servidor('presidente', { disponivel: false });
    const { ctx, page, erros } = await abrir(1280, { S, espera: `text=${SEM_A_BUSCA}` });
    let r = await chega(main(page), [SEM_A_BUSCA, 'Quando ela for ligada, as notas emitidas contra o CNPJ de cada loja aparecem aqui, com o prazo de cada uma.']);
    ok(r.ok, `pelo endereço, o estado vazio (falta: ${r.faltam.join(' | ')})`);
    ok(await chegaNoServidor(() => leiturasDoDisponivel(S) === 1), `a faixa do Estoque leu se a busca existe (${leiturasDoDisponivel(S)})`);
    await page.waitForTimeout(300);
    ok((await faixaDoEstoque(page).getByRole('button', { name: 'Recebimento', exact: true }).count()) === 1 && (await abaDasNotas(page).count()) === 0, 'sem a busca, a aba "Notas de compra" não aparece na faixa');
    const doVazio = await page.evaluate(() => [...document.querySelectorAll('main button')].filter((b) => !b.closest('.faixa-abas')).map((b) => (b.textContent ?? '').trim()));
    ok(!doVazio.some((t) => /Ligar|Buscar pela chave|Ajustes|Confirmar|Tentar de novo/.test(t)), `o estado vazio sem botão (${doVazio.join(' | ')})`);
    ok(erros.length === 0, `sem a busca: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // Com a busca: a aba aparece; trocar de aba não lê de novo (uma leitura por sessão da tela).
    const S = servidor();
    const { ctx, page, erros } = await abrir(1280, { S });
    await listaPronta(page);
    await abaDasNotas(page).waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    ok(await abaDasNotas(page).isVisible(), 'com a busca, a aba "Notas de compra" aparece');
    await faixaDoEstoque(page).getByRole('button', { name: 'Recebimento', exact: true }).click();
    await page.waitForTimeout(500);
    await abaDasNotas(page).click();
    const r = await listaPronta(page);
    ok(r.ok && leiturasDoDisponivel(S) === 1, `trocar de aba e voltar: a lista de novo e uma leitura só do "disponível" (${leiturasDoDisponivel(S)})`);
    ok(erros.length === 0, `com a busca: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // A leitura que falha: a aba não aparece (nunca a aba de uma busca que talvez não exista).
    const S = servidor('presidente', { falharDisponivel: 1 });
    const { ctx, page, erros } = await abrir(1280, { S });
    await listaPronta(page);
    ok(await chegaNoServidor(() => leiturasDoDisponivel(S) === 1), 'a faixa tentou ler se a busca existe');
    await page.waitForTimeout(300);
    ok((await abaDasNotas(page).count()) === 0, 'a leitura que falhou esconde a aba');
    ok(erros.length === 0, `a leitura que falha: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    // O gerente também vê a aba (a porta deixa o gerente ler).
    const S = servidor('gerente');
    const { ctx, page, erros } = await abrir(1280, { S, token: GERENTE });
    await listaPronta(page);
    await abaDasNotas(page).waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    ok(await abaDasNotas(page).isVisible(), 'o gerente vê a aba "Notas de compra"');
    ok(erros.length === 0, `o gerente com a aba: sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 11. trocar a largura com o diálogo aberto (ERR-347) ═════════════════════════════════════════════════════════════
  {
    const { ctx, page, erros } = await abrir(1440);
    await listaPronta(page);
    const g = await abrirNota(page, ...ABRIR.n2);
    await chega(g, ['Não aconteceu']);
    await botao(g, 'Não aconteceu').click();
    const d = gavetaDe(page, 'A compra não aconteceu');
    await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    for (const w of [375, 1440, 320]) {
      await page.setViewportSize({ width: w, height: w < 700 ? 820 : 900 });
      await page.waitForTimeout(250);
      if (!(await d.isVisible())) {
        ok(false, `${w}: o diálogo "Não aconteceu" fechou ao trocar a largura`);
        if (!(await g.isVisible())) await page.getByRole('button', { name: `Abrir: ${ABRIR.n2[0]}`, exact: true }).click();
        await botao(g, 'Não aconteceu').click();
        await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      }
      await medirAberto(page, `${w} (trocando a largura)`, 'o diálogo "Não aconteceu" por cima da gaveta', d, '[role="dialog"]');
    }
    ok(erros.length === 0, `sem erro de script (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 12. as 16 larguras ════════════════════════════════════════════════════════════════════════════════════════════════
  for (const w of larguras) {
    // ── o presidente: a lista, as gavetas e o que abre por cima delas ──
    {
      const { ctx, page, erros } = await abrir(w);
      let r = await listaPronta(page);
      ok(r.ok, `${w}: a lista chega`);
      await chega(main(page), ['Última busca na SEFAZ']);
      await medirAberto(page, w, 'a lista com a busca, as situações e os filtros', main(page), 'main');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-lista-${w}.png`) });
      if (w === 375) await fotosDasPartes(main(page), 'ul[aria-label="Notas de compra"] > li', 'cartao', w);
      await botao(situacoes(page), 'Prazo chegando 2').click();
      ok(await resumoChega(page, '2 de 7 notas · últimos 90 dias'), `${w}: a situação ligada filtra (${await resumo(page)})`);
      await medirAberto(page, w, 'a lista com uma situação ligada', main(page), 'main');
      await botao(situacoes(page), 'Prazo chegando 2').click();
      await resumoChega(page, '7 notas · últimos 90 dias');

      // a nota com diferença (a de nome comprido e os itens) e o "Não aconteceu" por cima
      let g = await abrirNota(page, ...ABRIR.n2);
      r = await chega(g, ['Os itens: nota, pedido e o que chegou', 'O que aconteceu', 'Não aconteceu']);
      ok(r.ok, `${w}: a gaveta da nota com diferença abre inteira`);
      await medirAberto(page, w, 'a gaveta da nota com diferença', g, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-gaveta-${w}.png`) });
      await fotosDasPartes(g, 'section', 'gaveta', w);
      await botao(g, 'Não aconteceu').click();
      let d = gavetaDe(page, 'A compra não aconteceu');
      await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      await d.getByLabel('O que aconteceu', { exact: true }).fill('A mercadoria voltou inteira no caminhão');
      await chega(d, ['o gato azul da padaria']);
      await medirAberto(page, w, 'o diálogo "Não aconteceu" com o PIN', d, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-resposta-${w}.png`) });
      await escSo(page, w, 'o diálogo "Não aconteceu"', d, g);
      await page.keyboard.press('Escape');
      await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

      // o fornecedor desconhecido (faixas, CNPJ com letras e o recado)
      g = await abrirNota(page, ...ABRIR.n4);
      await chega(g, ['Fornecedor que ninguém conhece', 'O que o fornecedor escreveu na nota']);
      await medirAberto(page, w, 'a gaveta do fornecedor desconhecido', g, '[role="dialog"]');
      await page.keyboard.press('Escape');
      await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

      // "Conferir o que chegou" por cima da gaveta
      g = await abrirNota(page, ...ABRIR.n3);
      await chega(g, ['Conferir o que chegou']);
      await botao(g, 'Conferir o que chegou').click();
      d = gavetaDe(page, 'Conferir e receber: Hortifruti de terça');
      await d.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
      await chega(d, ['As quantidades e os valores vêm da nota 90.112']);
      await medirAberto(page, w, '"Conferir o que chegou" com a nota', d, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-conferir-${w}.png`) });
      await escSo(page, w, '"Conferir o que chegou"', d, g);
      await page.keyboard.press('Escape');
      await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

      // o lote
      await botao(main(page), 'Confirmar as 2 que bateram').click();
      d = gavetaDe(page, 'Confirmar as 2 notas que bateram na SEFAZ');
      await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      await chega(d, ['E mais 2', 'o gato azul da padaria']);
      await medirAberto(page, w, 'o diálogo do lote', d, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-lote-${w}.png`) });
      await page.keyboard.press('Escape');
      await d.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

      // a chave, com a loja, o problema e o recado
      await botao(main(page), 'Buscar pela chave').click();
      d = gavetaDe(page, 'Buscar uma nota pela chave');
      await d.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      await d.locator('#notas-chave-loja').selectOption('u2');
      await d.locator('#notas-chave').fill(CHAVE_N8.slice(0, 20) + '65' + CHAVE_N8.slice(22));
      await chega(d, ['modelo 55', 'ainda cabem 18']);
      await medirAberto(page, w, 'o diálogo da chave', d, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-chave-${w}.png`) });
      await page.keyboard.press('Escape');
      await d.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

      // os ajustes e o diálogo de desligar a loja por cima
      await botao(main(page), 'Ajustes').click();
      g = gavetaDe(page, 'Notas de compra pela SEFAZ');
      await chega(g, ['A Ciência sozinha', 'Copiar a mensagem']);
      await medirAberto(page, w, 'os ajustes da busca', g, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-ajustes-${w}.png`) });
      await g.getByRole('switch', { name: 'Buscar as notas de compra da Loja Avenida Principal' }).click();
      const a = alerta(page, 'Desligar a busca da Loja Avenida Principal?');
      await a.waitFor({ state: 'visible', timeout: 4000 }).catch(() => null);
      await medirAberto(page, w, 'o diálogo de desligar a loja', a, '[role="dialog"], [role="alertdialog"]');
      await escSo(page, w, 'o diálogo de desligar a loja', a, g);
      ok(erros.length === 0, `${w}: sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }

    // ── ligar: cada passo ──
    {
      const { ctx, page, erros } = await abrir(w, { S: servidor('presidente', { estado: 'desligada' }) });
      await chega(main(page), ['Ligar a busca', 'Nenhuma nota ainda']);
      await medirAberto(page, w, 'a busca desligada e o vazio', main(page), 'main');
      await botao(main(page), 'Ligar a busca').click();
      const g = gavetaDe(page, 'Notas de compra pela SEFAZ');
      await g.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
      await chega(g, ['1 de 4 · O seu contador']);
      await medirAberto(page, w, 'ligar: o contador', g, '[role="dialog"]');
      await g.getByRole('button', { name: /^Não sei/ }).click();
      await chega(g, ['Só um programa pode buscar']);
      await medirAberto(page, w, 'ligar: combinar com o contador', g, '[role="dialog"]');
      await botao(g, 'Ele vai parar: continuar').click();
      await chega(g, ['2 de 4 · O certificado']);
      await medirAberto(page, w, 'ligar: o certificado', g, '[role="dialog"]');
      await botao(g, 'Continuar').click();
      await chega(g, ['3 de 4 · As lojas']);
      await medirAberto(page, w, 'ligar: as lojas', g, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-ligar-lojas-${w}.png`) });
      await botao(g, 'Ligar a busca nas 2 lojas').click();
      await chega(g, ['4 de 4 · A Ciência sozinha (opcional)', 'o gato azul da padaria']);
      await medirAberto(page, w, 'ligar: a Ciência com o PIN', g, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-ligar-ciencia-${w}.png`) });
      await botao(g, 'Agora não').click();
      await chega(g, ['Busca ligada nas 2 lojas']);
      await medirAberto(page, w, 'ligar: pronto', g, '[role="dialog"]');
      ok(erros.length === 0, `${w}: ligar sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }

    // ── os estados: o certificado vencido com o erro da lista, depois a lista ──
    {
      const { ctx, page, erros } = await abrir(w, { S: servidor('presidente', { estado: 'vencido', falharLista: 1 }) });
      const alertaLista = page.locator('main [role="alert"]', { hasText: 'Não consegui abrir as notas de compra agora.' });
      await alertaLista.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
      await chega(main(page), ['e a busca parou']);
      await medirAberto(page, w, 'o certificado vencido e o erro da lista', alertaLista, 'main');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-erro-${w}.png`) });
      await alertaLista.getByRole('button', { name: 'Tentar de novo' }).click();
      await chega(main(page), ['Atacado Exemplo de Alimentos Ltda']);
      await medirAberto(page, w, 'o certificado vencido com a lista', main(page), 'main');
      ok(erros.length === 0, `${w}: estados sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }

    // ── o gerente ──
    {
      const { ctx, page, erros } = await abrir(w, { S: servidor('gerente'), token: GERENTE });
      await chega(main(page), ['Loja: Loja Centro', 'Atacado Exemplo de Alimentos Ltda']);
      await medirAberto(page, w, 'a lista do gerente', main(page), 'main');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-gerente-${w}.png`) });
      const g = await abrirNota(page, ...ABRIR.n3);
      await chega(g, ['Conferir o que chegou', 'Responder à SEFAZ é do presidente.']);
      await medirAberto(page, w, 'a gaveta do gerente', g, '[role="dialog"]');
      await page.keyboard.press('Escape');
      await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
      // A nota que cobra a mais: os três botões dele e, depois do toque, a faixa com o que a loja anotou.
      const g2 = await abrirNota(page, ...ABRIR.n2);
      await chega(g2, ['Chegou, contei errado', 'Não chegou', 'Avisar o presidente']);
      await medirAberto(page, w, 'a gaveta do gerente na nota que cobra a mais', g2, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-gerente-diferenca-${w}.png`) });
      await botao(g2, 'Não chegou').click();
      const anotada = await chega(g2, ['A loja anotou que parte da nota não chegou']);
      ok(anotada.ok, `${w}: o que a loja anotou na gaveta`);
      await medirAberto(page, w, 'a gaveta com o que a loja anotou', g2, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-gerente-anotada-${w}.png`) });
      ok(erros.length === 0, `${w}: gerente sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }

    // ── a nota em dobro (os selos novos) e a respondida fora do Regem ──
    {
      const { ctx, page, erros } = await abrir(w, { S: servidor('presidente', { notas: [NOTA_EM_DOBRO(), NOTA_FORA_DO_REGEM()] }) });
      await listaPronta(page, 'Laticínios Exemplo');
      let g = await abrirNota(page, ...ABRIR.n9);
      await chega(g, ['Já cobrado em outra nota', 'Cobra menos do que chegou', 'Já cobrado: 20 kg, na nota 22.071']);
      await medirAberto(page, w, 'a gaveta da nota em dobro', g, '[role="dialog"]');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-dobro-${w}.png`) });
      await fotosDasPartes(g, 'section', 'dobro', w);
      await page.keyboard.press('Escape');
      await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
      g = await abrirNota(page, ...ABRIR.n10);
      await chega(g, ['Respondida fora do Regem', 'Na SEFAZ: Confirmacao da Operacao']);
      await medirAberto(page, w, 'a gaveta da respondida fora do Regem', g, '[role="dialog"]');
      ok(erros.length === 0, `${w}: a nota em dobro sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }

    // ── a conta sem a busca: o estado vazio ──
    {
      const { ctx, page, erros } = await abrir(w, { S: servidor('presidente', { disponivel: false }), espera: `text=${SEM_A_BUSCA}` });
      await medirAberto(page, w, 'a conta sem a busca (o estado vazio)', main(page), 'main');
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`notas-sem-busca-${w}.png`) });
      ok(erros.length === 0, `${w}: sem a busca, sem erro de script (${erros.join(' | ')})`);
      await ctx.close();
    }
  }
}
