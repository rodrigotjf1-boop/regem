// Roteiro das telas do ENTREGADOR INTERMITENTE E DO MEI PRESTADOR (frente 5 da contratação, fase 11, migs 594 e 596; o protótipo
// aprovado em `mockups/regem-contratacao-intermitente.html`, aba "Entregadores"), com a API simulada nos textos da loja do
// protótipo ("Burger da Praça · Centro"; Diego é o intermitente, Elias é o MEI). Confere, em cada largura e com cada peça ABERTA
// (V45 e V145; ERR-432, ERR-1822):
//  • /delivery/entregadores: a lista (o vínculo, o último turno com o km, os selos da pasta e da NFS-e), "Dias com entrega" do
//    mês, a gaveta do intermitente (a pasta, as saídas com o km, o caminho da conta do dia) e a do MEI (os 6 cuidados, o
//    substituto, a NFS-e), o documento da pasta, o cadastro, a NFS-e, o substituto e o aviso antes de pagar o intermitente.
//  • /delivery/relatorios › Por entregador: "Dias com entrega", as datas de cada um e nenhum ranking.
//  • /delivery (Painel): o "Quem leva?" com o vínculo e a oferta ao MEI; "Oferecido a Elias" no pedido.
//  • /kds (despacho), nos dois temas: o MEI desligado, com onde oferecer.
//  • /cadastros › Colaboradores: o vínculo "MEI" e o diálogo de quem era empregado.
//  • /contratacao: a linha da periculosidade na conta do dia e no recibo; a pasta do motofrete nas conferências da convocação.
//  • Com a Contratação desligada na loja: a lista e a gaveta dizem que o km não é medido, sem o último turno de antes de desligar.
//  • Os blocos: carregando, erro, vazio e a releitura que falha (guarda a lista); as situações, a busca e o vínculo; a supervisão
//    sem "Abrir"; a pasta (conferir, a validade que falta, trocar, tirar; vencida, só avisando e travando); o cadastro (só o que
//    mudou); o substituto; a NFS-e (o que falta, o valor que mudou, anexar, tirar, pagar, ver a guardada); o ajuste dos
//    documentos (só vai quando mudou; a falha dele não esconde o resto); a oferta esperando, aceita, recusada, vencida e desistida,
//    a leitura que falha, a aba escondida e o servidor da loja sem a nuvem; vários pedidos; o intermitente; `MEI_FOI_EMPREGADO` (cancela
//    e confirma) e `MEI_COM_ESCALA` (sem saída).
// Uma parte só, ou algumas: `ROTEIRO_SO=painel,kds npm run roteiros -- entregadores-vinculos`.
// Nenhuma tela conta recusa do MEI; nenhuma resposta 401/429 (V47); nenhum erro de página.
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { chega, medir } from './contratacao-admissoes.mjs';
import { esmagadosPeloTexto } from './contratacao-trabalhador.mjs';

const PERM = {
  admissoes: { ver: true, editar: true }, candidatos: { ver: true, editar: true }, delivery: { ver: true, editar: true }, pedidos: { ver: true, editar: true },
  cadastros: { ver: true, editar: true }, colaboradores: { ver: true, editar: true }, producao_kds: { ver: true, editar: true }, ver_financeiro: true,
};
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: PERM });
const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', perm: { delivery: { ver: true, editar: true }, pedidos: { ver: true } } });
const FOTOS = [320, 375, 768, 1440];
const PDF = { name: 'nota-37.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 exemplo') };
const FOTO_DA_INSPECAO = { name: 'inspecao.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('foto de exemplo') };
const DIEGO = 'e1111111-1111-4111-8111-111111111111';
const ELIAS = 'e2222222-2222-4222-8222-222222222222';
const CAIO = 'e3333333-3333-4333-8333-333333333333';
const HOJE = '2027-01-25';

// ── a pasta do motofrete ────────────────────────────────────────────────────────────────────────────────────────────
const NOMES = { idade: '21 anos ou mais', cnh: 'CNH da moto', curso: 'Curso especializado', colete: 'Colete', moto: 'Itens da moto', inspecao: 'Inspeção da moto' };
const doc = (item, situacao = 'em_dia', venceEm = null, temArquivo = false) => ({
  item, nome: NOMES[item], situacao, venceEm, conferidoEm: situacao === 'falta' ? null : '2027-01-18T13:00:00.000Z', conferidoPorNome: situacao === 'falta' ? null : 'Paula Nunes', temArquivo: situacao !== 'falta' && temArquivo,
});
const ORDEM = ['falta', 'vencido', 'vencendo', 'em_dia'];
const pasta = (itens) => ({ situacao: ORDEM.find((s) => itens.some((i) => i.situacao === s)) ?? 'em_dia', itens });
const INSPECAO = {
  em_dia: () => doc('inspecao', 'em_dia', '2027-06-10', true),
  vencendo: () => doc('inspecao', 'vencendo', '2027-02-01', true),
  vencido: () => doc('inspecao', 'vencido', '2027-01-24', true),
  falta: () => doc('inspecao', 'falta'),
};
const pastaDoDiego = (S) => pasta([doc('idade'), doc('cnh', 'em_dia', '2030-03-14', true), doc('curso'), doc('colete'), doc('moto'), INSPECAO[S.inspecao]()]);
const PASTA_DO_ELIAS = () => pasta([doc('idade'), doc('cnh', 'em_dia', '2028-09-22'), doc('curso'), doc('colete'), doc('moto'), doc('inspecao', 'em_dia', '2027-05-05')]);
const naLista = (p) => ({ situacao: p.situacao, itens: p.itens.map(({ item, situacao, venceEm }) => ({ item, situacao, venceEm })) });

// ── a lista e as gavetas ────────────────────────────────────────────────────────────────────────────────────────────
const lista = (S) => ({
  hoje: HOJE, documentosTravam: S.travam, podeEditar: S.podeEditar, verFinanceiro: S.podeEditar,
  entregadores: S.vazia
    ? []
    : [
        ...(S.comOutros
          ? [{ colaboradorId: CAIO, nome: 'Caio Prado', vinculo: 'clt', veiculo: 'bicicleta', veiculoInformado: true, horaDiaCentavos: null, periculosidadePct: 0, pasta: { situacao: 'nao_se_aplica', itens: [] }, ultimoTurno: null, nfse: 'nao_se_aplica' }]
          : []),
        {
          colaboradorId: DIEGO, nome: 'Diego Alves', vinculo: 'intermitente', veiculo: 'moto', veiculoInformado: true, horaDiaCentavos: S.podeEditar ? 5000 : null, periculosidadePct: 30, pasta: naLista(pastaDoDiego(S)),
          kmMedido: !S.kmDesligado, ultimoTurno: S.kmDesligado ? null : { data: '2027-01-23', inicio: '18:00', fim: '23:00', saidas: 4, metros: 24500, pendentes: 0 }, nfse: 'nao_se_aplica',
        },
        {
          colaboradorId: ELIAS, nome: 'Elias Costa', vinculo: 'mei', veiculo: 'moto', veiculoInformado: true, horaDiaCentavos: null, periculosidadePct: 0, pasta: naLista(PASTA_DO_ELIAS()), ultimoTurno: null,
          nfse: S.nfse === 'paga' ? 'nada_a_pagar' : S.nfse,
        },
      ],
});
const saida = (id, saiu, voltou, paradas, metros, motivo = null) => ({ id, saiuEm: `2027-01-${saiu}:00.000Z`, voltouEm: `2027-01-${voltou}:00.000Z`, paradas, metros, motivo });
const diegoAberto = (S) => ({
  kmMedido: !S.kmDesligado,
  colaboradorId: DIEGO, nome: 'Diego Alves', sexo: 'M', funcao: 'Entregador', vinculo: 'intermitente', veiculo: 'moto', veiculoInformado: true, periculosidadePct: 30, hoje: HOJE, documentosTravam: S.travam,
  horaDiaCentavos: 5000, kmCentavos: S.kmCentavos, cnpjMascarado: null, modeloDePagamento: 'so_taxas', pasta: pastaDoDiego(S), substituto: null, diasComEntrega: { mes: '2027-01', dias: ['2027-01-09', '2027-01-16', '2027-01-23'] },
  dias: S.semDias ? [] : [
    {
      data: '2027-01-23', metros: 24500, pendentes: 0, ressarcirCentavos: 2450, contaId: 'cd1',
      saidas: [saida('s1', '23T21:32', '23T21:58', 2, 6400), saida('s2', '23T22:41', '23T23:17', 3, 9100), saida('s3', '24T00:05', '24T00:24', 1, 3800), saida('s4', '24T01:20', '24T01:46', 2, 5200)],
    },
    { data: '2027-01-16', metros: 4200, pendentes: 1, ressarcirCentavos: 420, contaId: null, saidas: [saida('s5', '16T22:10', '16T22:40', 1, 4200), saida('s6', '17T00:10', '17T00:50', 2, null, 'O mapa não achou o endereço de 1 parada.')] },
  ],
  nfse: null,
});
const NOTA = { id: 'nf1', numero: '37', emitidaEm: '2027-01-25', cnpjMascarado: '**.345.678/0001-**', valorCentavos: 25000, anexadaEm: '2027-01-25T13:00:00.000Z', anexadaPorNome: 'Paula Nunes' };
/** Para quem não tem "Ver valores em R$", o servidor manda o valor nulo. */
const semValor = (S, centavos) => (S.semValores ? null : centavos);
const eliasAberto = (S) => ({
  colaboradorId: ELIAS, nome: 'Elias Costa', sexo: 'M', funcao: 'Entregador', vinculo: 'mei', veiculo: 'moto', veiculoInformado: true, periculosidadePct: 0, hoje: HOJE, documentosTravam: S.travam,
  horaDiaCentavos: null, kmCentavos: null, cnpjMascarado: S.semCnpj ? null : '**.345.678/0001-**', modeloDePagamento: 'so_taxas', pasta: PASTA_DO_ELIAS(), substituto: S.substituto,
  diasComEntrega: { mes: '2027-01', dias: ['2027-01-09', '2027-01-16', '2027-01-23'] }, dias: [],
  nfse: {
    situacao: S.nfse === 'paga' ? 'nada_a_pagar' : S.nfse, periodo: { inicio: '2027-01-23', fim: '2027-01-23' }, entregas: S.nfse === 'paga' ? 0 : 10, aPagarCentavos: semValor(S, S.nfse === 'paga' ? 0 : S.aPagar),
    nota: S.nfse === 'anexada' ? { ...NOTA, valorCentavos: semValor(S, NOTA.valorCentavos) } : null, depois: S.nfse === 'anexada' && S.depois ? { ...S.depois, centavos: semValor(S, S.depois.centavos) } : null,
    ultimaPaga:
      S.nfse === 'paga'
        ? { id: 'nf1', pagoEm: '2027-01-25T14:00:00.000Z', numero: '37', valorCentavos: semValor(S, 25000) }
        : { id: 'nf0', pagoEm: '2027-01-18T14:00:00.000Z', numero: '36', valorCentavos: semValor(S, 21000) },
  },
});
const substitutoDe = (nome) => ({
  id: 'sb1', nome, indicadoEm: '2027-01-25T13:00:00.000Z', indicadoPor: 'loja', pasta: pasta(Object.keys(NOMES).map((i) => doc(i, 'falta'))),
});

// ── o pagamento, o relatório e o ajuste ─────────────────────────────────────────────────────────────────────────────
const EM_ABERTO = { comandas: 0, apresentar: 0, formas: [], incompleto: false };
const fechamento = (S) => [
  { colaboradorId: DIEGO, nome: 'Diego Alves', vinculo: 'intermitente', nfse: 'nao_se_aplica', modelo: 'so_taxas', entregas: 8, diaria: 0, taxas: 4000, total: 4000, turnoAberto: true, pagoNoTurno: false, pagoCentavos: 0, emAberto: EM_ABERTO, depoisDeReceber: null },
  {
    colaboradorId: ELIAS, nome: 'Elias Costa', vinculo: 'mei', nfse: S.nfse === 'paga' ? 'nada_a_pagar' : S.nfse, modelo: 'so_taxas', entregas: S.nfse === 'paga' ? 0 : 10, diaria: 0, taxas: S.nfse === 'paga' ? 0 : S.aPagar,
    total: S.nfse === 'paga' ? 0 : S.aPagar, turnoAberto: true, pagoNoTurno: S.nfse === 'paga', pagoCentavos: 25000, emAberto: EM_ABERTO, depoisDeReceber: null,
  },
];
const CONFIG = { modelo: 'so_taxas', diariaCentavos: 0, taxaEntregaCentavos: 500, taxaFixaCentavos: 0, raioChegadaM: 70, baseTaxa: 'real', periodicidade: 'dia', maxPedidosEntregador: 1, avisoPortariaMin: 0 };
const PERFIS = {
  entregadores: [
    { colaboradorId: DIEGO, nome: 'Diego Alves', vinculo: 'intermitente', proprio: false, modelo: 'so_taxas', diariaCentavos: 0, taxaEntregaCentavos: 500, taxaFixaCentavos: 0 },
    { colaboradorId: ELIAS, nome: 'Elias Costa', vinculo: 'mei', proprio: true, modelo: 'so_taxas', diariaCentavos: 0, taxaEntregaCentavos: 500, taxaFixaCentavos: 0 },
  ],
};
const RELATORIO = {
  periodo: { inicio: '2027-01-01', fim: HOJE }, totais: { entregas: 46, entregadores: 2, tempoMedioSeg: 1380, ganhosCentavos: 61000 }, verFinanceiro: true,
  entregadores: [
    { colaboradorId: DIEGO, nome: 'Diego Alves', vinculo: 'intermitente', entregas: 24, dias: 3, datas: ['2027-01-09', '2027-01-16', '2027-01-23'], tempoMedioSeg: 1320, ganhosCentavos: 0, bairros: [{ bairro: 'Centro', n: 14 }, { bairro: 'Penha', n: 10 }] },
    { colaboradorId: ELIAS, nome: 'Elias Costa', vinculo: 'mei', entregas: 22, dias: 2, datas: ['2027-01-16', '2027-01-23'], tempoMedioSeg: 1440, ganhosCentavos: 61000, bairros: [{ bairro: 'Centro', n: 22 }] },
  ],
};
const PEDIDOS_DO_DIA = {
  periodo: { tipo: 'hoje', dia: HOJE, inicio: null, fim: null, turno: null }, turnos: [], entregadores: [], contagem: { todos: 0, na_loja: 0, em_rota: 0, entregue: 0, finalizado: 0, cancelado: 0 },
  soma: { formas: [], total: { pedidos: 0, valor: 0 } }, total: 0, pedidos: [], emAberto: null, verFinanceiro: true,
};

// ── o Painel e a oferta ─────────────────────────────────────────────────────────────────────────────────────────────
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
const pedido = (numero, clienteNome, status) => ({
  id: `p${numero}`, numero, displayId: null, canal: 'cardapio', tipo: 'delivery', status, criadoEm: ha(16), clienteNome, clientePedidosCount: 3, endereco: 'Rua das Laranjeiras, 77 — Laranjeiras', enderecoBairro: 'Laranjeiras', pago: true,
});
const paraDespacho = (S) => [
  { id: DIEGO, nome: 'Diego Alves', emRota: 0, saiuEm: null, vinculo: 'intermitente', disponivel: null, pasta: 'em_dia' },
  { id: ELIAS, nome: 'Elias Costa', emRota: 0, saiuEm: null, vinculo: 'mei', disponivel: S.disponivel, pasta: 'em_dia' },
  { id: CAIO, nome: 'Caio Prado', emRota: 2, saiuEm: ha(20), vinculo: 'clt', disponivel: null, pasta: 'nao_se_aplica' },
];
/** 20h41 (a oferta), 20h43 (a resposta) e 20h46 (o fim do prazo) no relógio da loja: a hora é sempre a do servidor. */
const ofertaDe = (situacao, extra = {}) => ({
  id: 'of1', pedidoId: 'p318', colaboradorId: ELIAS, nome: 'Elias Costa', situacao, oferecidaEm: '2027-01-24T23:41:00.000Z', venceEm: '2027-01-24T23:46:00.000Z',
  respondidaEm: ['aceita', 'recusada'].includes(situacao) ? '2027-01-24T23:43:00.000Z' : null, substituto: null, motivo: null, ...extra,
});
const PEDIDO_DO_DESPACHO = () => ({
  comandaId: 'c318', numero: 318, origem: 'delivery', plataforma: 'Cardápio Regem', criadoEm: ha(14), situacao: 'pronto', revisao: 'r1',
  estacoes: [{ kds: 'k1', nome: 'Chapa', estado: 'feito' }], itens: [{ quantidade: 2, descricao: 'X-Burger' }], entrega: { status: 'pronto', pedeQuemLeva: true, aReceber: 55, troco: 45, formas: ['Dinheiro'] },
});

// ── os Cadastros ────────────────────────────────────────────────────────────────────────────────────────────────────
const FUNCAO = { id: 'f1111111-1111-4111-8111-111111111111', nome: 'Entregador', categoria: 'execucao', setorIds: [] };
const COLABORADOR = {
  id: ELIAS, nome: 'Elias Costa', usuario: 'elias.entrega', email: null, telefone: null, fotoRef: null, vinculo: 'clt', jornadaTipo: 'outro', funcaoIds: [FUNCAO.id], funcoes: [FUNCAO], funcaoId: FUNCAO.id, ativo: true,
};
const FOI_EMPREGADO =
  'O Regem achou Elias Costa como empregado desta empresa. Para ser MEI, a pessoa não pode ter trabalhado aqui com carteira assinada nos últimos 18 meses (Lei 6.019, art. 5º-C). Confirme que não é o caso.';
const COM_ESCALA = 'Elias Costa está em 2 turnos da Escala de hoje em diante. Tire os turnos antes de passar a MEI: o prestador fica fora da Escala e do ponto.';

// ── a conta do dia com a periculosidade e a convocação com a pasta conferida ────────────────────────────────────────
const parcela = (codigo, rotulo, conta, valorCentavos, sinal = '+') => ({ codigo, rotulo, conta, valorCentavos, sinal });
const PARCELAS = [
  parcela('horas', 'Horas', '(4 h de dia + 1 h 8 min 34 s pagos pelas 1 h de relógio da noite) × R$ 50,00', 25714),
  parcela('periculosidade', 'Periculosidade (30%)', '30% de R$ 257,14, pelo trabalho em moto', 7714),
  parcela('adicional', 'Adicional noturno', '20% de R$ 74,29 (as horas pagas da noite, com a periculosidade)', 1486),
  parcela('dsr', 'DSR', '1/6 de R$ 349,14 (horas + adicionais)', 5819),
  parcela('ferias', 'Férias', '1/12 de R$ 407,33 (horas + adicionais + DSR)', 3394),
  parcela('terco', '1/3 de férias', '1/3 de R$ 33,94', 1131),
  parcela('decimo', '13º', '1/12 de R$ 407,33', 3394),
  parcela('bruto', 'Bruto', 'a soma das parcelas', 48652),
  parcela('inss', 'INSS', 'pelo acumulado do mês (abaixo)', 3649, '-'),
  parcela('liquido', 'Líquido', 'o que vai no Pix', 45003),
  parcela('fgts', 'FGTS', '8% do bruto, pago pela loja na guia do mês; fora do Pix', 3892),
];
const CONTA = {
  tipo: 'turno', convocacaoId: 'cd1', situacao: 'para_conferir', rotulo: 'Para conferir', versao: 'a'.repeat(64), fonte: 'regem', fuso: 'America/Sao_Paulo', pessoa: { nome: 'Diego Alves', sexo: 'M', primeiroNome: 'Diego' },
  faltaNaLista: null, falta: null, avisos: [], horaNoturna: null, conferida: null, formulario: null, pagamento: null, confirmacao: null, duvidas: [], mudouDepoisDePaga: null, multa: null, notaDoHistorico: null, historico: [],
  turno: { dia: 'sáb., 23/01/2027', funcao: 'Entregador · intermitente', convocacao: '18h às 23h · aceita em qua., 20/01' },
  marcacoes: [{ hora: '18h00', rotulo: 'entrada', dia: null }, { hora: '23h00', rotulo: 'saída', dia: null }], resumoDasHoras: '5 h de relógio: 4 h de dia (18h às 22h) e 1 h de noite (22h às 23h).',
  parcelas: PARCELAS, notaDasParcelas: 'O adicional entra na base antes do DSR, das férias e do 13º, pelo método da contabilidade da loja.',
  inss: {
    linhas: [{ rotulo: 'Bruto de janeiro: a 1ª convocação do mês', valorCentavos: 48652 }, { rotulo: 'INSS desta conta', valorCentavos: 3649 }], nota: 'Cada conta retém o INSS do mês menos o que já foi retido.',
    porQue: { texto: 'A tabela do INSS é progressiva e fecha no mês (CLT, art. 452-A §8º).', tabela: [], frase: 'Pelo acumulado, o último Pix do mês já sai certo.' }, ir: { aConfirmar: false, texto: 'O imposto de renda na fonte é zero até R$ 5.000,00 no mês.' }, abaixoDoMinimo: null,
  },
  vale: null, custo: { brutoMaisFgts: 'R$ 525,44', rotuloPorHora: 'Por hora de relógio (5 h)', porHora: 'R$ 105,09, 2,1 vezes a hora de R$ 50,00' },
  recibo: {
    previa: true,
    linhas: {
      titulo: 'Recibo da conta do dia', previa: 'Prévia: o recibo sai quando o pagamento for lançado.',
      campos: [{ rotulo: 'Empregador', valor: 'Burger da Praça · Centro' }, { rotulo: 'Empregado', valor: 'Diego Alves · CPF ***.527.093-**' }],
      parcelas: [['Horas (5 h 8 min 34 s pagos × R$ 50,00)', '257,14'], ['Periculosidade (30%)', '77,14'], ['Adicional noturno (20%)', '14,86'], ['DSR', '58,19'], ['Férias', '33,94'], ['1/3 de férias', '11,31'], ['13º', '33,94'], ['Bruto', '486,52'], ['INSS', '−36,49'], ['Líquido, no Pix', '450,03']],
      fgts: 'FGTS de R$ 38,92 (8% do bruto), pago pela loja na guia do mês: só informação.', pago: null, confirmado: null, rodape: 'O recibo discrimina cada parcela (CLT, art. 452-A §7º).',
    },
  },
  rodape: { dica: 'Conferir não paga: libera o lançamento.', botoes: [{ id: 'conferir', rotulo: 'Conferir a conta' }] },
};
const LISTA_DE_CONTAS = { periodo: { de: '2027-01-01', ate: '2027-01-31' }, situacoes: [], contagens: {}, total: 0, linhas: [], vazio: { titulo: 'Nenhuma conta neste período', texto: 'A conta nasce de cada convocação aceita.' }, limite: 200 };
const MOTOFRETE = {
  aviso: {
    codigo: 'motofrete', ok: 'aviso', titulo: 'Pasta do motofrete vencida',
    detalhe: 'No dia do turno estará com a inspeção da moto vencida. Confira a pasta em Delivery › Entregadores. Aceitar moto fora da regra é infração (Lei 12.009, art. 7º).', frase: null,
  },
  em_dia: { codigo: 'motofrete', ok: true, titulo: 'Pasta do motofrete em dia', detalhe: 'No dia do turno, todos os documentos conferidos pela loja estarão valendo (Lei 12.009, art. 2º).', frase: null },
  trava: { codigo: 'motofrete', ok: false, titulo: 'Pasta do motofrete incompleta', detalhe: 'Falta conferir o curso especializado. Confira a pasta em Delivery › Entregadores. Aceitar moto fora da regra é infração (Lei 12.009, art. 7º).', frase: 'Falta conferir o curso especializado. Confira a pasta em Delivery › Entregadores.' },
};
const CONVOCACAO = {
  id: 'cv1', alocacaoId: 'a1', unidadeId: 'u1', colaboradorId: DIEGO, nome: 'Diego Alves', data: '2027-01-30', inicio: '18:00', fim: '23:00', titulo: 'Diego Alves · sáb., 30/01/2027 · 18h às 23h',
  detalhe: 'Entregador · convocado seg., 25/01, 10h40 · responder até o fim de ter., 26/01', rotulo: 'Esperando resposta', situacao: 'esperando', envio: 'enviado', motivoDoEnvio: null, podeDesmarcar: false, motivoRepeticao: null, pedeMotivo: false,
};
const CONVOCACAO_VISTA = (S) => ({
  ...CONVOCACAO, sexo: 'M', pausaInicio: null, pausaFim: null, funcao: 'Entregador', convocadaPorNome: 'Paula Nunes', prazoRespostaEm: '2027-01-27T03:00:00.000Z', diaUtil: '2027-01-26', respondidaPor: null,
  conferencias: [{ codigo: 'idade', ok: true, titulo: '18 anos ou mais', detalhe: 'Menor de 18 não pega turno que passa das 22h.', frase: null }, MOTOFRETE[S.motofrete]],
  repeticaoSemanas: null, desmarcarMotivo: null, desmarcarTexto: null, justoMotivo: null, multaBaseCentavos: null, multaCentavos: null, historico: [], desmarcar: null,
});

export default async function roteiroEntregadoresVinculos({ nav, base, ok, foto, larguras }) {
  let errosDaVez = [];
  async function abrir(w, caminho, { token = PRESIDENTE, espera = 'main', inicio = {}, kds = null } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, acceptDownloads: true });
    await ctx.addInitScript(
      ([jwt, tema]) => {
        localStorage.setItem('regen_token', jwt);
        if (tema) {
          localStorage.setItem('kds-equip', 'kd');
          localStorage.setItem('kds-canal', 'todos');
          localStorage.setItem('kds-tema', tema);
          localStorage.setItem('kds-ver', 'pedido');
          localStorage.setItem('kds-view', JSON.stringify({ escala: 1, agregar: false, uso: 'toque' }));
        }
        // Cada FormData que a tela manda, campo a campo e na ordem (o corpo interceptado não traz o arquivo inteiro).
        window.__formularios = [];
        const original = window.fetch;
        window.fetch = (url, opcoes) => {
          if (opcoes?.body instanceof FormData)
            window.__formularios.push({ url: String(url), campos: [...opcoes.body.entries()].map(([k, v]) => [k, v instanceof File ? `arquivo:${v.name}:${v.type}` : v]) });
          return original(url, opcoes);
        };
      },
      [token, kds],
    );
    if (token === PRESIDENTE) await comALojaEscolhida(ctx);
    const page = await ctx.newPage();
    const erros = [];
    const S = {
      pedidos: [], recusas: 0, podeEditar: true, travam: false, inspecao: 'em_dia', nfse: 'falta', aPagar: 25000, kmCentavos: 100, substituto: null, semCnpj: false, depois: null, semValores: false, comOutros: false, vazia: false, listaFalha: false, segura: null,
      gavetaFalha: false, ajusteFalha: false, aoGravar: null, nfseResponde: [], disponivel: true, oferta: null, ofertaFalha: false, semConexao: false, despachado: false, motofrete: 'aviso', recusaDoVinculo: null, colaborador: COLABORADOR,
      corpos: [], ...inicio,
    };
    errosDaVez = erros;
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('response', (r) => {
      if ([401, 429].includes(r.status())) S.recusas++;
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      const formulario = (req.headers()['content-type'] ?? '').startsWith('multipart/');
      const corpo = () => JSON.parse(req.postData() || '{}');
      S.pedidos.push(`${metodo} ${p}${u.search}`);
      if (metodo !== 'GET') S.corpos.push({ rota: `${metodo} ${p}${u.search}`, corpo: formulario ? 'formulário' : corpo() });
      const falha = () => responder(route, { message: 'Falha de exemplo' }, 500);
      const pdf = (nome) => route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'Content-Disposition': `attachment; filename="${nome}"` }, body: '%PDF-1.4 exemplo' });

      // ── o motofrete ──
      if (p === '/entregador/motofrete') {
        if (S.segura) await S.segura;
        if (S.foraDoFormato) return responder(route, []);
        return S.listaFalha ? falha() : responder(route, lista(S));
      }
      if (p === '/entregador/motofrete/ajustes' && metodo === 'PUT') {
        if (S.ajusteFalha) return falha();
        S.travam = corpo().documentosTravam;
        return responder(route, { documentosTravam: S.travam });
      }
      const m = p.match(/^\/entregador\/motofrete\/([^/]+)(\/.+)?$/);
      if (m) {
        const [, id, resto = ''] = m;
        if (!resto && metodo === 'GET') return S.gavetaFalha ? falha() : responder(route, id === ELIAS ? eliasAberto(S) : diegoAberto(S));
        if (resto === '/nfse' && metodo === 'POST') {
          const vez = S.nfseResponde.shift();
          if (vez) return responder(route, vez, 400);
          S.nfse = 'anexada';
          return responder(route, { ok: true });
        }
        if (/^\/nfse\/nf\d\/arquivo$/.test(resto)) return pdf('nfse-37.pdf');
        if (resto === '/nfse/nf1' && metodo === 'DELETE') S.nfse = 'falta';
        if (/\/documentos\/\w+\/arquivo$/.test(resto)) return pdf('inspecao.pdf');
        if (resto === '/substituto' && metodo === 'PUT') S.substituto = substitutoDe(corpo().nome);
        if (resto === '/substituto/sb1' && metodo === 'DELETE') S.substituto = null;
        S.aoGravar?.(`${metodo} ${resto}`);
        return responder(route, { ok: true });
      }
      if (p === '/entregador/pagamento/fechamento') return responder(route, fechamento(S));
      if (p === '/entregador/pagamento/config') return responder(route, CONFIG);
      if (p === '/entregador/pagamento/perfis') return responder(route, PERFIS);
      if (p === '/entregador/pagamento/fechar') {
        if (corpo().colaboradorId === ELIAS) S.nfse = 'paga';
        return responder(route, { total: corpo().colaboradorId === ELIAS ? 25000 : 4000 });
      }
      if (p === '/entregador/relatorio') return responder(route, RELATORIO);
      if (p === '/delivery/relatorio/pedidos') return responder(route, PEDIDOS_DO_DIA);

      // ── o Painel, o "Quem leva?" e a oferta ──
      if (p === '/delivery/pedidos') return responder(route, [pedido(318, 'Marta Dias', S.despachado ? 'despachado' : 'confirmado'), pedido(319, 'Rui Melo', 'confirmado')]);
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/financeiro/caixa') return responder(route, null);
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/delivery/entregadores') return responder(route, paraDespacho(S).map(({ id, nome }) => ({ id, nome })));
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: [] });
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p.startsWith('/delivery/entregadores-ao-vivo')) return responder(route, { habilitado: false });
      if (p === '/delivery/pausas') return responder(route, { canais: [] });
      if (p === '/cardapio/config') return responder(route, { ativo: true, roboAtivo: false });
      if (p === '/delivery/entregadores-para-despacho') return responder(route, paraDespacho(S));
      if (p === '/delivery/despacho/a-receber')
        return responder(route, { pedidos: u.searchParams.get('pedidos').split(',').map((id) => ({ pedidoId: id, numero: Number(id.slice(1)), displayId: null, status: 'confirmado', pago: true, pedeQuemLeva: false, aReceber: 0, troco: 0, partes: [] })) });
      if (p === '/delivery/despachar-varios') {
        S.despachado = true;
        return responder(route, { despachados: corpo().pedidos.length, resultados: corpo().pedidos.map((x) => ({ id: x.id, ok: true })) });
      }
      if (p === '/delivery/ofertas' && metodo === 'GET') {
        if (S.ofertaFalha) return falha();
        if (S.foraDoFormato) return responder(route, []);
        if (S.semConexao) return responder(route, { ofertas: [], semConexao: true });
        return responder(route, { ofertas: S.oferta ? [S.oferta] : [] });
      }
      if (p === '/delivery/ofertas' && metodo === 'POST') {
        S.oferta = ofertaDe('aberta');
        return responder(route, { oferta: S.oferta });
      }
      if (p === '/delivery/ofertas/of1/cancelar') {
        S.oferta = ofertaDe('cancelada', { motivo: 'A loja desistiu da oferta.' });
        return responder(route, { oferta: S.oferta });
      }

      // ── o KDS de despacho ──
      if (p === '/producao/kds/telas') return responder(route, [{ id: 'kd', nome: 'Despacho', escopo: 'despacho', proximoKdsId: null }]);
      if (p === '/producao/kds/kd/despacho') return responder(route, metodo === 'POST' ? { ok: true, situacao: 'entregue', cartoes: 1, despacho: { ok: true, entregadorNome: 'Diego Alves' } } : { cores: { verdeAteMin: 5, amareloAteMin: 10, usaPreparo: true, usaEntregue: true }, pedidos: [PEDIDO_DO_DESPACHO()] });
      if (p === '/producao/kds/kd/despacho/entregadores') return responder(route, { entregadores: paraDespacho(S) });
      if (p === '/delivery/pausas/kds') return responder(route, { canais: [], avisoMinutos: 5 });
      if (p === '/kds/avisos/historico') return responder(route, { horas: 24, avisos: [] });

      // ── os Cadastros ──
      if (p === '/unidades') return responder(route, [{ id: 'u1', nome: 'Burger da Praça · Centro' }]);
      if (p === '/funcoes') return responder(route, [FUNCAO]);
      if (p === '/colaboradores' && metodo === 'GET') return responder(route, [S.colaborador]);
      if (p === `/colaboradores/${ELIAS}` && metodo === 'PATCH') {
        if (S.recusaDoVinculo === 'escala') return responder(route, { code: 'MEI_COM_ESCALA', message: COM_ESCALA, turnos: 2 }, 409);
        if (S.recusaDoVinculo === 'empregado' && !corpo().confirmaMei) return responder(route, { code: 'MEI_FOI_EMPREGADO', message: FOI_EMPREGADO }, 409);
        S.colaborador = { ...S.colaborador, vinculo: corpo().vinculo };
        return responder(route, S.colaborador);
      }

      // ── a Contratação ──
      if (p === '/modulos/meus') return responder(route, { contratacao: true });
      if (p === '/contas-do-dia') return responder(route, LISTA_DE_CONTAS);
      if (p === '/contas-do-dia/vales') return responder(route, { aCreditar: [], creditados: [] });
      if (p === '/contas-do-dia/cd1') return responder(route, CONTA);
      if (p === '/convocacoes')
        return responder(route, { periodo: { de: HOJE, ate: '2027-02-07' }, situacoes: [], contagens: { esperando: 1, aceita: 0, nao_aceita: 0, sem_resposta: 0, desmarcada: 0, trabalhada: 0 }, total: 1, linhas: [CONVOCACAO], vazio: { titulo: '', texto: '' }, limite: 200 });
      if (p === '/convocacoes/repeticoes') return responder(route, { linhas: [] });
      if (p === '/convocacoes/cv1') return responder(route, CONVOCACAO_VISTA(S));
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector(espera, { timeout: 20000 });
    // O HTML já vem pronto do servidor: o clique antes de a página ligar os botões se perde. A 1ª leitura da API prova que ligou.
    await esperar(() => S.pedidos.length > 0, 20000);
    return { ctx, page, erros, S };
  }

  const dlg = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
  const alerta = (page, nome) => page.getByRole('alertdialog', { name: nome, exact: true });
  const botao = (loc, nome) => loc.getByRole('button', { name: nome, exact: true });
  const formularios = (page) => page.evaluate(() => window.__formularios);
  const corposDe = (S, rota) => S.corpos.filter((c) => c.rota === rota).map((c) => c.corpo);
  const pedidosDe = (S, trecho) => S.pedidos.filter((x) => x.startsWith(trecho));
  const main = (page) => page.locator('main');
  async function esperar(cond, prazo = 6000) {
    const fim = Date.now() + prazo;
    while (Date.now() < fim) {
      if (await cond()) return true;
      await new Promise((r) => setTimeout(r, 80));
    }
    return false;
  }
  const temTexto = async (loc, trechos, rotulo, prazo = 8000) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo} ${r.ok ? '' : `(falta: ${r.faltam.join(' | ')}) ${umaLinha(r.t, 400)}`}`);
    return r.t;
  };
  const fim = async (ctx, S, erros, rotulo) => {
    ok(S.recusas === 0 && erros.length === 0, `${rotulo}: sem 401/429 e sem erro de página (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  };

  async function medirAberto(page, w, rotulo, raiz, nomeDaFoto, peca = null) {
    const m = await medir(page);
    ok(m.length === 0, `${w}: ${rotulo} — nenhuma barra lateral, nada fora da janela, nenhum texto vazando ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagadosPeloTexto(page, raiz);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (nomeDaFoto && FOTOS.includes(w)) await fotoInteira(page, peca ?? main(page), nomeDaFoto, w);
  }
  /** A gaveta e o Shell rolam por dentro: a foto estica a janela até o conteúdo caber, fotografa e volta. */
  async function fotoInteira(page, peca, nome, w) {
    const alta = await peca.evaluate((el) => {
      const rola = (x) => x.scrollHeight > x.clientHeight + 1 && getComputedStyle(x).overflowY === 'auto';
      const dentro = [...el.children].find(rola);
      let fora = el;
      while (fora && !rola(fora)) fora = fora.parentElement;
      const meio = dentro ?? fora;
      return meio ? window.innerHeight + meio.scrollHeight - meio.clientHeight : 0;
    });
    const antes = page.viewportSize();
    if (alta) await page.setViewportSize({ width: w, height: Math.ceil(alta) + 40 });
    await peca.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (alta) await page.setViewportSize(antes);
  }
  async function confere(page, w, peca, rotulo, trechos, nomeDaFoto) {
    await peca.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    ok(await peca.isVisible(), `${w}: ${rotulo} — a peça está aberta`);
    const t = await temTexto(peca, trechos, `${w}: ${rotulo} com o texto esperado`);
    await medirAberto(page, w, rotulo, '[role="dialog"], [role="alertdialog"]', nomeDaFoto, peca);
    return t;
  }
  async function escFecha(page, w, peca, fundo, rotulo) {
    await page.keyboard.press('Escape');
    await peca.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await peca.isVisible()) && (await fundo.isVisible()), `${w}: o Esc fecha só ${rotulo}`);
  }
  const abrirEntregador = async (page, nome) => {
    await botao(main(page), `Abrir ${nome}`).click();
    const g = dlg(page, nome);
    await g.waitFor({ state: 'visible', timeout: 8000 });
    return g;
  };
  const ENTREGADORES = { espera: '#entregador-busca' };
  /** Cada parte por si: a que para diz onde e não esconde as outras. `ROTEIRO_SO=painel,kds` roda só algumas. */
  async function parte(nome, fazer) {
    const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
    if (so.length && !so.includes(nome)) return;
    await fazer().catch((e) => ok(false, `a parte "${nome}" parou: ${String(e?.stack ?? e).split('\n').slice(0, 6).join(' · ')} (erros da página: ${errosDaVez.join(' | ') || 'nenhum'})`));
    for (const c of nav.contexts()) await c.close();
  }

  // ══ 1. /delivery/entregadores nas 16 larguras: a lista, as duas gavetas e cada diálogo ABERTO ═══════════════════════
  await parte('entregadores', async () => {
    for (const w of larguras) {
      const { ctx, page, erros, S } = await abrir(w, '/delivery/entregadores', { ...ENTREGADORES, inicio: { inspecao: 'vencendo' } });
      await temTexto(
        main(page),
        [
          'Intermitente · moto · hora de R$ 50,00 e periculosidade de 30%', 'Último turno: sáb., 23/01/2027, 18h às 23h · 4 saídas, 24,5 km', 'Inspeção vence em 01/02', 'MEI prestador · reforço · somente taxa por entrega',
          'Fora da Escala e do ponto · aceita ou recusa cada pedido oferecido', 'Falta a NFS-e', 'Dias com entrega · janeiro de 2027', '09/01, 16/01 e 23/01', 'Só a contagem, em ordem alfabética: sem ranking.', 'Documento vencido ou faltando',
          'Fechamento e pagamento',
        ],
        `${w}: a lista dos entregadores, os dias com entrega e o ajuste`,
      );
      await page.locator('[data-falta-nfse]').first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
      ok(await page.locator('[data-falta-nfse]').getByRole('button', { name: 'Finalizar e pagar' }).isDisabled(), `${w}: no fechamento, o "Finalizar e pagar" do MEI sem a nota está travado`);
      await medirAberto(page, w, 'lista', 'main', 'lista');

      // A gaveta do intermitente, o documento da pasta e o cadastro.
      const diego = await abrirEntregador(page, 'Diego Alves');
      await confere(
        page, w, diego, 'gaveta do intermitente',
        [
          'Intermitente, com carteira assinada', 'R$ 50,00', '30%, pelo trabalho em moto', 'Ressarcimento por km, em contrato à parte', 'A loja convoca e escolhe quem leva', 'A inspeção da moto vence em 01/02/2027', 'Peça ao Diego a inspeção nova antes da data.',
          'válida até 14/03/2030', 'Conferido em 18/01/2027 por Paula Nunes · com o arquivo', 'Saídas de sáb., 23/01 e o km', '18h32–18h58', '2 paradas · 6,4 km', '21h05–21h24', '1 parada · 3,8 km', 'Total do dia: 24,5 km', 'Ressarcimento da moto: R$ 24,50',
          'sáb., 16/01 · 2 saídas, 4,2 km', 'A conta de sáb., 23/01', 'A conta do dia e o recibo ficam em Pessoas › Contratação › Contas do dia.',
        ],
        'gaveta-intermitente',
      );
      await diego.locator('[data-item-da-pasta="cnh"] button').click();
      const cnh = dlg(page, 'A CNH');
      await confere(page, w, cnh, 'diálogo do documento', ['da moto há 2 anos ou mais · do Diego', 'Vale até', 'Trocar o arquivo (PDF ou foto, opcional)', 'Ver o arquivo guardado', 'Tirar a conferência'], 'documento');
      await escFecha(page, w, cnh, diego, 'o diálogo do documento');
      await botao(diego, 'Editar o cadastro').click();
      const cadastro = dlg(page, 'Cadastro de Diego Alves');
      await confere(page, w, cadastro, 'cadastro do entregador', ['Entrega de', 'Ressarcimento da moto, por km', 'O nome, a função e o vínculo ficam em Cadastros › Colaboradores.'], 'cadastro');
      await escFecha(page, w, cadastro, diego, 'o cadastro');
      await escFecha(page, w, diego, main(page), 'a gaveta');

      // A gaveta do MEI, a NFS-e e o substituto.
      const elias = await abrirEntregador(page, 'Elias Costa');
      await confere(
        page, w, elias, 'gaveta do MEI',
        [
          'Prestador de serviço, não empregado', '**.345.678/0001-**', 'Somente taxa por entrega', 'Fora dos dois', '3 em janeiro: 09/01, 16/01 e 23/01', 'Os 6 cuidados da contabilidade', 'Autonomia', 'Equipamento dele', 'Nenhum substituto indicado.',
          'Pagamento de sáb., 23/01', 'Taxas por entrega de sáb., 23/01 · 10 entregas', 'A pagar contra a NFS-e', 'R$ 250,00', 'Falta a NFS-e', 'O pagamento só sai com a NFS-e do CNPJ do Elias anexada.', 'Sem a NFS-e, o "Finalizar e pagar" fica travado.',
        ],
        'gaveta-mei',
      );
      ok(await botao(elias, 'Finalizar e pagar').isDisabled(), `${w}: na gaveta, o "Finalizar e pagar" espera a nota`);
      await botao(elias, 'Anexar a NFS-e').click();
      const nfse = dlg(page, 'Anexar a NFS-e');
      await confere(page, w, nfse, 'diálogo da NFS-e', ['Copie da nota do Elias. As entregas em aberto de sáb., 23/01 somam R$ 250,00.', 'A nota paga as entregas em aberto, da mais antiga em diante, até o valor dela. As de depois ficam para a próxima.', 'Arquivo da NFS-e (PDF ou foto)', 'Número da nota', 'Emitida em', 'CNPJ de quem emitiu', 'Valor da nota'], 'nfse');
      await escFecha(page, w, nfse, elias, 'o diálogo da NFS-e');
      await botao(elias, 'Indicar um substituto').click();
      const subst = dlg(page, 'Indicar um substituto');
      await confere(page, w, subst, 'diálogo do substituto', ['Quem escolhe o substituto é o Elias. Indique aqui só quem ele disse à loja.', 'Nome completo do substituto'], null);
      await escFecha(page, w, subst, elias, 'o diálogo do substituto');
      await escFecha(page, w, elias, main(page), 'a gaveta do MEI');

      // O "Finalizar e pagar" do intermitente avisa da conta do dia antes de pagar.
      await botao(main(page), 'Finalizar e pagar').first().click();
      const aviso = alerta(page, 'Pagar Diego Alves por aqui?');
      await confere(page, w, aviso, 'aviso antes de pagar o intermitente', ['A hora de Diego sai em Pessoas › Contratação › Contas do dia. Pague aqui só o que não está lá.', 'R$ 40,00', 'Abrir Contas do dia', 'Pagar aqui'], 'aviso-intermitente');
      await escFecha(page, w, aviso, main(page), 'o aviso');
      ok(corposDe(S, 'POST /entregador/pagamento/fechar').length === 0, `${w}: fechar o aviso não paga ninguém`);
      ok(S.corpos.length === 0, `${w}: abrir e fechar cada peça não grava nada (${S.corpos.map((c) => c.rota).join(' | ')})`);
      await fim(ctx, S, erros, `${w}: entregadores`);
    }
  });

  // ══ 1b. Com a Contratação desligada na loja, o km não é medido: a tela diz, e o dia já gravado continua na gaveta ══════
  await parte('km-desligado', async () => {
    for (const w of [320, 375, 768, 1440]) {
      const { ctx, page, erros, S } = await abrir(w, '/delivery/entregadores', { ...ENTREGADORES, inicio: { kmDesligado: true } });
      const t = await temTexto(main(page), ['Diego Alves', 'O km das saídas não é medido: Contratação desligada', 'Fora da Escala e do ponto · aceita ou recusa cada pedido oferecido'], `km desligado ${w}: a lista diz`);
      ok(!t.includes('Último turno') && !t.includes('Nenhuma saída medida ainda'), `km desligado ${w}: a lista não traz o último turno de antes nem promete a medida`);
      await medirAberto(page, w, 'lista com o km desligado', 'main', 'km-desligado-lista');
      const NAO_MEDE = 'O km das saídas não é medido agora: a Contratação está desligada nesta loja. Quem liga é o presidente, em Visão C&O › Módulos do produto; vale para as saídas dali em diante.';
      const g = await abrirEntregador(page, 'Diego Alves');
      await confere(page, w, g, 'gaveta com o km desligado', ['Saídas de sáb., 23/01 e o km', NAO_MEDE, 'Total do dia: 24,5 km'], 'km-desligado-gaveta');
      await escFecha(page, w, g, main(page), 'a gaveta');
      S.semDias = true;
      const semDias = await abrirEntregador(page, 'Diego Alves');
      const s = await temTexto(semDias, ['Saídas e o km', NAO_MEDE], `km desligado ${w}: sem dia gravado, a gaveta diz o mesmo`);
      ok(!s.includes('Nenhuma saída medida ainda'), `km desligado ${w}: e não promete a medida`);
      await fim(ctx, S, erros, `${w}: km desligado`);
    }
  });

  // ══ 2. A lista: carregando, erro, vazio, a releitura que falha, as situações, a busca e a supervisão ════════════════
  await parte('lista', async () => {
    for (const w of [375, 1440]) {
      let solta;
      const segura = new Promise((r) => (solta = r));
      const { ctx, page, erros, S } = await abrir(w, '/delivery/entregadores', { espera: '#entregadores-titulo', inicio: { segura, listaFalha: true } });
      await temTexto(main(page), ['Lendo os entregadores…'], `lista ${w}: enquanto lê, a tela diz que está lendo`);
      solta();
      let t = await temTexto(main(page), ['Não deu para ler os entregadores agora. Nada foi mexido.', 'Falha de exemplo', 'Tentar de novo', 'Não deu para ler agora'], `lista ${w}: a falha diz que não leu, na lista e no ajuste`);
      ok(!t.includes('Nenhum entregador cadastrado Cadastre') && !t.includes('0 entregadores'), `lista ${w}: a falha nunca vira "nenhum entregador"`);
      ok(await page.locator('#documentos-travam').isDisabled(), `lista ${w}: sem a leitura, o ajuste não deixa gravar por cima`);
      await medirAberto(page, w, 'lista com erro', 'main', 'lista-erro');
      // A resposta fora do formato é "não li", e o resto da página continua de pé (ERR-1828).
      Object.assign(S, { segura: null, listaFalha: false, foraDoFormato: true });
      await botao(page.getByRole('region', { name: 'Entregadores' }), 'Tentar de novo').click();
      await temTexto(main(page), ['Não deu para ler os entregadores agora. Nada foi mexido.', 'A resposta do servidor veio fora do formato esperado.', 'Fechamento e pagamento'], `lista ${w}: a resposta fora do formato avisa e não derruba a página`);
      Object.assign(S, { foraDoFormato: false, comOutros: true });
      await botao(page.getByRole('region', { name: 'Entregadores' }), 'Tentar de novo').click();
      await page.waitForSelector('#entregador-busca', { timeout: 8000 });
      await temTexto(main(page), ['Caio Prado', 'Diego Alves', 'Elias Costa', 'CLT · bicicleta', 'Nenhuma saída medida ainda', 'Pasta em dia'], `lista ${w}: "Tentar de novo" traz a lista`);

      const situacoes = page.getByRole('group', { name: 'Situação' });
      ok(/Todos 3.*Intermitente 1.*MEI prestador 1.*Outros vínculos 1/.test(umaLinha((await situacoes.innerText()).replace(/\n/g, ' '))), `lista ${w}: as situações com a quantidade (${umaLinha(await situacoes.innerText())})`);
      const linhas = page.getByRole('region', { name: 'Entregadores' }).getByRole('listitem');
      await situacoes.getByRole('button', { name: /^MEI prestador/ }).click();
      ok((await linhas.count()) === 1 && (await linhas.first().innerText()).includes('Elias Costa'), `lista ${w}: "MEI prestador" filtra`);
      await situacoes.getByRole('button', { name: /^Todos/ }).click();
      await page.fill('#entregador-busca', 'diego');
      ok((await linhas.count()) === 1 && (await linhas.first().innerText()).includes('Diego Alves'), `lista ${w}: a busca acha pelo nome`);
      await page.fill('#entregador-busca', 'ninguém');
      await temTexto(main(page), ['Nada com esses filtros.'], `lista ${w}: sem resultado, a tela diz que são os filtros`);
      await botao(main(page), 'Limpar filtros').click();
      ok((await linhas.count()) === 3, `lista ${w}: "Limpar filtros" volta à lista inteira`);

      // A gravação dá certo e a releitura falha: a lista de antes fica, com o aviso.
      const g = await abrirEntregador(page, 'Diego Alves');
      await g.locator('[data-item-da-pasta="colete"] button').click();
      S.listaFalha = true;
      S.gavetaFalha = true;
      await botao(dlg(page, 'O colete'), 'Salvar').click();
      await temTexto(g, ['Não deu para reler: o que está na tela pode ter mudado.', 'Falha de exemplo', 'Intermitente, com carteira assinada'], `lista ${w}: a gaveta que não relê guarda o que tinha e avisa`);
      ok(await botao(g, 'Editar o cadastro').isDisabled(), `lista ${w}: sem a leitura de agora, as ações da gaveta esperam`);
      S.gavetaFalha = false;
      await botao(g, 'Tentar de novo').click();
      ok(await esperar(async () => botao(g, 'Editar o cadastro').isEnabled()), `lista ${w}: "Tentar de novo" relê a gaveta e as ações voltam`);
      await page.keyboard.press('Escape');
      await temTexto(main(page), ['Não deu para reler os entregadores agora. A lista abaixo é a da última leitura.', 'Diego Alves', 'Elias Costa'], `lista ${w}: a lista que não relê guarda a última e avisa`);

      // Vazio: só com a leitura do servidor.
      Object.assign(S, { listaFalha: false, vazia: true });
      await botao(page.getByRole('region', { name: 'Entregadores' }), 'Tentar de novo').first().click();
      await temTexto(main(page), ['Nenhum entregador cadastrado', 'Cadastre um colaborador com função "entregador" e escolha o vínculo: intermitente ou MEI prestador.'], `lista ${w}: vazia, com o que fazer`);
      await medirAberto(page, w, 'lista vazia', 'main', 'lista-vazia');
      await fim(ctx, S, erros, `lista ${w}`);
    }
    {
      const { ctx, page, erros, S } = await abrir(375, '/delivery/entregadores', { ...ENTREGADORES, token: SUPERVISAO, inicio: { podeEditar: false } });
      const t = await temTexto(main(page), ['Intermitente · moto · periculosidade de 30%', 'Elias Costa'], 'supervisão: a lista, sem o valor da hora');
      ok(!t.includes('hora de R$'), 'supervisão: nenhum valor da hora na tela');
      ok((await main(page).getByRole('button', { name: /^Abrir / }).count()) === 0 && (await page.locator('#documentos-travam').count()) === 0, 'supervisão: sem "Abrir" e sem o ajuste');
      await fim(ctx, S, erros, 'supervisão');
    }
  });

  // ══ 3. A pasta do motofrete: conferir, a validade que falta, trocar, tirar; vencida e travando ══════════════════════
  await parte('pasta', async () => {
    {
      const { ctx, page, erros, S } = await abrir(768, '/delivery/entregadores', { ...ENTREGADORES, inicio: { inspecao: 'falta' } });
      const g = await abrirEntregador(page, 'Diego Alves');
      await temTexto(g, ['Falta a inspeção da moto', 'Código de Trânsito, art. 139-A', 'O Regem só avisa na convocação: quem decide é a loja.'], 'pasta: o que falta, com a lei e o que o Regem faz (só avisar)');
      const item = g.locator('[data-item-da-pasta="inspecao"]');
      await item.getByRole('button', { name: 'Conferir: Inspeção da moto' }).click();
      const d = dlg(page, 'A inspeção da moto');
      ok((await botao(d, 'Tirar a conferência').count()) === 0 && (await botao(d, 'Ver o arquivo guardado').count()) === 0, 'pasta: o que nunca foi conferido não tem o que tirar nem arquivo');
      await botao(d, 'Salvar').click();
      await temTexto(d.getByRole('alert'), ['Informe até quando a inspeção vale.'], 'pasta: sem a validade da inspeção, não salva');
      ok(pedidosDe(S, 'PUT /entregador/motofrete').length === 0, 'pasta: a recusa da tela não chama o servidor');
      await d.locator('#documento-arquivo').setInputFiles({ name: 'planilha.xlsx', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('x') });
      await temTexto(d, ['O arquivo precisa ser PDF ou foto (JPG, PNG ou WebP).'], 'pasta: o arquivo de outro tipo é recusado na tela');
      await d.locator('#documento-vence').fill('2027-06-10');
      await d.locator('#documento-arquivo').setInputFiles(FOTO_DA_INSPECAO);
      await temTexto(d, ['✓ inspecao.jpg'], 'pasta: o nome do arquivo escolhido aparece');
      S.aoGravar = () => (S.inspecao = 'em_dia');
      await botao(d, 'Salvar').click();
      await temTexto(item, ['em dia até 10/06/2027', 'com o arquivo'], 'pasta: a gaveta relê e o item fica em dia');
      const enviado = (await formularios(page)).at(-1);
      ok(
        enviado.url.endsWith(`/entregador/motofrete/${DIEGO}/documentos/inspecao`) && JSON.stringify(enviado.campos) === JSON.stringify([['arquivo', 'arquivo:inspecao.jpg:image/jpeg'], ['venceEm', '2027-06-10']]),
        `pasta: o servidor recebe só o arquivo e a validade (${JSON.stringify(enviado)})`,
      );
      ok(pedidosDe(S, 'GET /entregador/motofrete').filter((x) => x === 'GET /entregador/motofrete').length >= 2, 'pasta: a lista também se relê');
      // Trocar só a validade: o arquivo guardado é do documento antigo e sai.
      await item.getByRole('button', { name: 'Mudar: Inspeção da moto' }).click();
      ok(!(await d.innerText()).includes('Com outra validade'), 'pasta: com a mesma validade, nenhum aviso do arquivo');
      await d.locator('#documento-vence').fill('2027-12-10');
      await temTexto(d, ['Com outra validade, o arquivo guardado sai: ele é do documento antigo. Anexe o novo, se quiser guardar.'], 'pasta: com outra validade, a tela avisa que o arquivo sai');
      await d.locator('#documento-arquivo').setInputFiles(FOTO_DA_INSPECAO);
      ok(await esperar(async () => !(await d.innerText()).includes('Com outra validade')), 'pasta: com o arquivo novo, o aviso some');
      const desce = page.waitForEvent('download');
      await botao(d, 'Ver o arquivo guardado').click();
      ok((await desce).suggestedFilename().startsWith('inspecao'), 'pasta: o arquivo guardado desce com a sessão');
      // Tirar a conferência pede a confirmação ali mesmo.
      await botao(d, 'Tirar a conferência').click();
      await temTexto(d, ['O item volta a faltar na pasta, e o arquivo guardado é apagado.'], 'pasta: tirar a conferência diz o que acontece antes');
      await botao(d, 'Voltar').click();
      await botao(d, 'Tirar a conferência').click();
      S.aoGravar = () => (S.inspecao = 'falta');
      await botao(d, 'Tirar a conferência').click();
      await temTexto(item, ['falta', 'Conferir'], 'pasta: o item volta a faltar');
      ok(S.pedidos.filter((x) => x === `DELETE /entregador/motofrete/${DIEGO}/documentos/inspecao`).length === 1, 'pasta: uma exclusão só, do item certo');
      await fim(ctx, S, erros, 'pasta');
    }
    for (const [travam, frase] of [[false, 'O Regem só avisa na convocação: quem decide é a loja.'], [true, 'O Regem trava a convocação até a inspeção nova.']]) {
      const { ctx, page, erros, S } = await abrir(375, '/delivery/entregadores', { ...ENTREGADORES, inicio: { inspecao: 'vencido', travam } });
      await temTexto(main(page), ['Inspeção vencida'], `pasta vencida (${travam ? 'trava' : 'avisa'}): o selo na lista`);
      const g = await abrirEntregador(page, 'Diego Alves');
      await temTexto(g, ['A inspeção da moto venceu em 24/01/2027', 'A moto está fora da regra (Código de Trânsito, art. 139-A). Aceitar moto fora da regra é infração (Lei 12.009, art. 7º).', frase, 'venceu em 24/01/2027'], `pasta vencida (${travam ? 'trava' : 'avisa'}): a faixa segue o ajuste da loja`);
      if (travam) await medirAberto(page, 375, 'gaveta com a inspeção vencida', '[role="dialog"]', 'pasta-vencida', g);
      await fim(ctx, S, erros, `pasta vencida (${travam ? 'trava' : 'avisa'})`);
    }
  });

  // ══ 4. O cadastro (só o que mudou) e o substituto ═══════════════════════════════════════════════════════════════════
  await parte('cadastro', async () => {
    {
      const { ctx, page, erros, S } = await abrir(1024, '/delivery/entregadores', { ...ENTREGADORES, inicio: { semCnpj: true } });
      let g = await abrirEntregador(page, 'Diego Alves');
      await botao(g, 'Editar o cadastro').click();
      let d = dlg(page, 'Cadastro de Diego Alves');
      await botao(d, 'Salvar').click();
      await d.waitFor({ state: 'hidden', timeout: 4000 });
      ok(S.corpos.length === 0, 'cadastro: sem mudança, nada vai ao servidor');
      await botao(g, 'Editar o cadastro').click();
      await d.locator('#cadastro-km').fill('1,20');
      await botao(d, 'Salvar').click();
      await d.waitFor({ state: 'hidden', timeout: 4000 });
      ok(JSON.stringify(corposDe(S, `PUT /entregador/motofrete/${DIEGO}`)) === JSON.stringify([{ kmCentavos: 120 }]), `cadastro: só o km vai, em centavos (${JSON.stringify(S.corpos)})`);
      await page.keyboard.press('Escape');

      g = await abrirEntregador(page, 'Elias Costa');
      await temTexto(g, ['falta no cadastro', 'Falta o CNPJ do MEI no cadastro'], 'cadastro do MEI: sem o CNPJ, a gaveta diz');
      ok(await botao(g, 'Anexar a NFS-e').isDisabled(), 'cadastro do MEI: sem o CNPJ, a nota não se anexa');
      await botao(g, 'Editar o cadastro').click();
      d = dlg(page, 'Cadastro de Elias Costa');
      ok((await d.locator('#cadastro-km').count()) === 0, 'cadastro do MEI: o ressarcimento por km é do empregado');
      await d.locator('#cadastro-cnpj').fill('12345678000199');
      await botao(d, 'Salvar').click();
      await temTexto(d.getByRole('alert'), ['Confira o CNPJ: ele não fecha.'], 'cadastro do MEI: o CNPJ com o dígito errado não vai');
      await d.locator('#cadastro-cnpj').fill('12345678000195');
      ok((await d.locator('#cadastro-cnpj').inputValue()) === '12.345.678/0001-95', 'cadastro do MEI: a máscara do CNPJ');
      S.semCnpj = false;
      await botao(d, 'Salvar').click();
      await temTexto(g, ['**.345.678/0001-**'], 'cadastro do MEI: a gaveta mostra o CNPJ só mascarado');
      ok(JSON.stringify(corposDe(S, `PUT /entregador/motofrete/${ELIAS}`)) === JSON.stringify([{ cnpj: '12345678000195' }]), 'cadastro do MEI: só o CNPJ vai, sem a pontuação');
      ok(!(await g.innerText()).includes('12.345.678'), 'cadastro do MEI: o CNPJ inteiro não fica na tela');

      // O substituto: indicar, a pasta dele e retirar.
      await botao(g, 'Indicar um substituto').click();
      d = dlg(page, 'Indicar um substituto');
      await d.locator('#substituto-nome').fill('Jo');
      await botao(d, 'Indicar').click();
      await temTexto(d.getByRole('alert'), ['Escreva o nome completo de quem vai no lugar.'], 'substituto: o nome curto não vai');
      await d.locator('#substituto-nome').fill('  Jonas   Prado ');
      await botao(d, 'Indicar').click();
      await temTexto(g, ['Jonas Prado, indicado pela loja em 25/01/2027.', 'Faltam 6 itens na pasta', 'O Regem só avisa: a entrega pelo substituto continua liberada.', 'Retirar o substituto'], 'substituto: o nome e a pasta dele a conferir');
      ok(JSON.stringify(corposDe(S, `PUT /entregador/motofrete/${ELIAS}/substituto`)) === JSON.stringify([{ nome: 'Jonas Prado' }]), 'substituto: o nome vai limpo');
      await g.locator('[data-item-da-pasta="curso"] button').last().click();
      d = dlg(page, 'O curso especializado');
      await temTexto(d, ['Curso especializado · Jonas Prado, o substituto', 'Vale até (se tiver validade)'], 'substituto: o documento é do substituto, com a validade opcional');
      await botao(d, 'Salvar').click();
      await d.waitFor({ state: 'hidden', timeout: 4000 });
      ok(JSON.stringify((await formularios(page)).at(-1)?.campos) === JSON.stringify([['substitutoId', 'sb1']]), 'substituto: a conferência vai com o id dele');
      await botao(g, 'Retirar o substituto').click();
      const a = alerta(page, 'Retirar Jonas Prado?');
      await confere(page, 1024, a, 'retirar o substituto', ['Jonas Prado deixa de poder levar pedidos no lugar do Elias.'], null);
      await botao(a, 'Retirar').click();
      await temTexto(g, ['Nenhum substituto indicado. O Elias pode indicar um pelo app do entregador'], 'substituto: retirado, a gaveta volta ao convite');
      ok(S.pedidos.includes(`DELETE /entregador/motofrete/${ELIAS}/substituto/sb1`), 'substituto: a retirada leva o id dele');
      await fim(ctx, S, erros, 'cadastro e substituto');
    }
  });

  // ══ 5. A NFS-e: o que falta, o valor que mudou, anexar, tirar, pagar e ver a guardada ═══════════════════════════════
  await parte('nfse', async () => {
    {
      const { ctx, page, erros, S } = await abrir(414, '/delivery/entregadores', ENTREGADORES);
      await page.locator('[data-falta-nfse]').getByRole('button', { name: 'Anexar a NFS-e de Elias Costa' }).click();
      const g = dlg(page, 'Elias Costa');
      await g.waitFor({ state: 'visible', timeout: 8000 });
      await botao(g, 'Anexar a NFS-e').click();
      const d = dlg(page, 'Anexar a NFS-e');
      const recusa = d.locator('form [role="alert"]').last();
      for (const campo of ['#nfse-numero', '#nfse-emitida', '#nfse-cnpj', '#nfse-valor']) ok((await d.locator(campo).inputValue()) === '', `NFS-e: ${campo} nasce vazio (quem anexa copia da nota)`);
      const passo = async (frase, preencher) => {
        await botao(d, 'Anexar').click();
        await temTexto(recusa, [frase], `NFS-e: "${frase}"`, 3000);
        await preencher();
      };
      await passo('Escolha o arquivo da NFS-e (PDF ou foto).', () => d.locator('#nfse-arquivo').setInputFiles(PDF));
      await passo('Informe o número da nota.', () => d.locator('#nfse-numero').fill(' 37 '));
      await passo('Informe o dia em que a nota foi emitida.', () => d.locator('#nfse-emitida').fill('2027-01-25'));
      await passo('Confira o CNPJ escrito na nota.', () => d.locator('#nfse-cnpj').fill('12345678000195'));
      await passo('Informe o valor da nota.', () => d.locator('#nfse-valor').fill('250,00'));
      ok(pedidosDe(S, 'POST /entregador/motofrete').length === 0, 'NFS-e: as recusas da tela não chamam o servidor');
      // O valor não fecha com nenhum corte das entregas: a frase é a do servidor, e o total em aberto passa a ser o de agora.
      const frase = 'O valor da nota não fecha com as entregas em aberto. Confira as entregas e o valor.';
      S.nfseResponde = [{ code: 'NFSE_VALOR', message: frase, aPagarCentavos: 27500 }];
      await botao(d, 'Anexar').click();
      await temTexto(d, [frase, 'As entregas em aberto de sáb., 23/01 somam R$ 275,00.'], 'NFS-e: a frase do servidor e o total em aberto de agora aparecem no diálogo');
      ok((await d.locator('#nfse-numero').inputValue()) === ' 37 ', 'NFS-e: a recusa não apaga o que foi digitado');
      S.aPagar = 25000;
      await botao(d, 'Anexar').click();
      await temTexto(g, ['nº 37, emitida em 25/01/2027', 'CNPJ **.345.678/0001-**', 'Com a NFS-e anexada, o pagamento pode sair.'], 'NFS-e: anexada, a gaveta mostra a nota');
      const enviado = (await formularios(page)).at(-1);
      ok(
        enviado.url.endsWith(`/entregador/motofrete/${ELIAS}/nfse`) && JSON.stringify(enviado.campos) === JSON.stringify([['arquivo', 'arquivo:nota-37.pdf:application/pdf'], ['numero', '37'], ['emitidaEm', '2027-01-25'], ['cnpj', '12345678000195'], ['valorCentavos', '25000']]),
        `NFS-e: só os campos da porta, o CNPJ sem pontuação e o valor em centavos (${JSON.stringify(enviado)})`,
      );
      await medirAberto(page, 414, 'gaveta com a NFS-e anexada', '[role="dialog"]', null, g);
      // Tirar e anexar de novo.
      await botao(g, 'Tirar a NFS-e').click();
      const a = alerta(page, 'Tirar a NFS-e nº 37?');
      await confere(page, 414, a, 'tirar a NFS-e', ['O "Finalizar e pagar" volta a ficar travado até outra nota ser anexada.'], null);
      await botao(a, 'Tirar a NFS-e').click();
      await temTexto(g, ['Sem a NFS-e, o "Finalizar e pagar" fica travado.'], 'NFS-e: tirada, o pagamento volta a esperar a nota');
      ok(await botao(g, 'Finalizar e pagar').isDisabled(), 'NFS-e: sem a nota, o botão da gaveta fica travado');
      ok(!(await g.innerText()).includes('próxima NFS-e'), 'NFS-e: sem entrega de depois, nenhuma linha da próxima nota');
      // Uma entrega que a nota cobre mudou: a gaveta diz.
      Object.assign(S, { nfse: 'anexada', aPagar: 27500 });
      await page.keyboard.press('Escape');
      await page.reload();
      await page.waitForSelector('#entregador-busca', { timeout: 20000 });
      await abrirEntregador(page, 'Elias Costa');
      await temTexto(g, ['O valor da nota não é mais o do pagamento', 'Uma entrega que esta nota cobre mudou: a nota é de R$ 250,00 e as entregas dela agora somam R$ 275,00. Tire esta nota e anexe a do valor de agora.'], 'NFS-e: a nota que ficou com outro valor é avisada');
      S.aPagar = 25000;
      // Pagar pela gaveta: o mesmo "Finalizar e pagar" da página.
      await botao(g, 'Finalizar e pagar').click();
      await temTexto(g, ['Nada a pagar agora: nenhuma entrega recebida espera pagamento.', 'Pago em 25/01/2027', 'com a NFS-e nº 37, de R$ 250,00, guardada junto do pagamento.', 'Pago com a nota guardada.'], 'NFS-e: pago, a gaveta relê e mostra a nota guardada');
      ok(JSON.stringify(corposDe(S, 'POST /entregador/pagamento/fechar')) === JSON.stringify([{ colaboradorId: ELIAS }]), 'NFS-e: um pagamento só, do Elias');
      const desce = page.waitForEvent('download');
      await botao(g, 'Ver a NFS-e').click();
      ok((await desce).suggestedFilename().startsWith('nfse-37'), 'NFS-e: a nota do último pagamento desce com a sessão');
      await medirAberto(page, 414, 'gaveta do MEI pago', '[role="dialog"]', null, g);
      await fim(ctx, S, erros, 'NFS-e');
    }
    // A nota do sábado chega no domingo, e ele já fez outras entregas: a nota paga as que ela cobre; as de depois ficam.
    for (const [caso, w, inicio, frase] of [
      ['2 entregas de depois', 375, { depois: { entregas: 2, centavos: 1600 } }, 'Mais 2 entregas depois desta nota, R$ 16,00: ficam para a próxima NFS-e.'],
      ['1 entrega de depois', 1440, { depois: { entregas: 1, centavos: 800 } }, 'Mais 1 entrega depois desta nota, R$ 8,00: fica para a próxima NFS-e.'],
      ['sem "Ver valores em R$"', 375, { depois: { entregas: 2, centavos: 1600 }, semValores: true }, 'Mais 2 entregas depois desta nota: ficam para a próxima NFS-e.'],
    ]) {
      const { ctx, page, erros, S } = await abrir(w, '/delivery/entregadores', { ...ENTREGADORES, inicio: { nfse: 'anexada', ...inicio } });
      const g = await abrirEntregador(page, 'Elias Costa');
      const t = await confere(page, w, g, `gaveta com a nota e ${caso}`, ['Taxas por entrega de sáb., 23/01 · 10 entregas', frase, 'nº 37, emitida em 25/01/2027', 'Com a NFS-e anexada, o pagamento pode sair.'], inicio.semValores ? 'nfse-sem-valores' : 'nfse-depois');
      ok(!t.includes('O valor da nota não é mais o do pagamento'), `NFS-e, ${caso}: entrega de depois não é "o valor mudou"`);
      ok(await botao(g, 'Finalizar e pagar').isEnabled(), `NFS-e, ${caso}: o pagamento do que a nota cobre pode sair`);
      if (inicio.semValores) {
        ok(!t.includes('R$'), 'NFS-e, sem "Ver valores em R$": nenhum valor na gaveta');
        ok((await botao(g, 'Ver a NFS-e').count()) === 0 && (await botao(g, 'Tirar a NFS-e').count()) === 1, 'NFS-e, sem "Ver valores em R$": o arquivo, que traz o valor, não se oferece');
      }
      await fim(ctx, S, erros, `NFS-e, ${caso}`);
    }
    {
      const { ctx, page, erros, S } = await abrir(375, '/delivery/entregadores', { ...ENTREGADORES, inicio: { semValores: true } });
      const g = await abrirEntregador(page, 'Elias Costa');
      await botao(g, 'Anexar a NFS-e').click();
      const t = await confere(page, 375, dlg(page, 'Anexar a NFS-e'), 'diálogo da NFS-e sem os valores', ['Copie da nota do Elias.', 'A nota paga as entregas em aberto, da mais antiga em diante, até o valor dela.'], null);
      ok(!t.includes('somam'), 'NFS-e, sem "Ver valores em R$": o diálogo não fala do total em aberto');
      await fim(ctx, S, erros, 'NFS-e sem os valores');
    }
  });

  // ══ 6. O ajuste dos documentos e o "Pagar aqui" do intermitente ═════════════════════════════════════════════════════
  await parte('ajuste', async () => {
    {
      const { ctx, page, erros, S } = await abrir(1280, '/delivery/entregadores', ENTREGADORES);
      const ajuste = page.locator('#documentos-travam');
      ok(await esperar(async () => (await ajuste.inputValue()) === 'avisar'), 'ajuste: nasce em "Só avisar"');
      await botao(main(page), 'Salvar configurações').click();
      await page.getByText('Modelo de pagamento salvo.').first().waitFor({ timeout: 8000 });
      ok(corposDe(S, 'PUT /entregador/motofrete/ajustes').length === 0, 'ajuste: sem mudança, ele não é regravado');
      await ajuste.selectOption('travar');
      S.ajusteFalha = true;
      await botao(main(page), 'Salvar configurações').click();
      await page.getByText(/O modelo de pagamento foi salvo\. "Documento vencido ou faltando", não/).first().waitFor({ timeout: 8000 }).catch(() => null);
      ok(await page.getByText(/O modelo de pagamento foi salvo\. "Documento vencido ou faltando", não/).first().isVisible(), 'ajuste: a falha dele diz o que foi salvo e o que não foi');
      ok((await ajuste.inputValue()) === 'travar', 'ajuste: a escolha não se perde na falha');
      S.ajusteFalha = false;
      await botao(main(page), 'Salvar configurações').click();
      ok(await esperar(() => corposDe(S, 'PUT /entregador/motofrete/ajustes').length === 2), 'ajuste: salvar de novo manda a mudança');
      ok(JSON.stringify(corposDe(S, 'PUT /entregador/motofrete/ajustes').at(-1)) === JSON.stringify({ documentosTravam: true }), 'ajuste: o corpo tem só o ajuste');
      ok(await esperar(async () => (await ajuste.inputValue()) === 'travar' && S.travam), 'ajuste: relido, fica em "Travar"');

      await botao(main(page), 'Finalizar e pagar').first().click();
      const a = alerta(page, 'Pagar Diego Alves por aqui?');
      await a.waitFor({ state: 'visible', timeout: 8000 });
      ok((await a.getByRole('link', { name: 'Abrir Contas do dia' }).getAttribute('href')) === '/contratacao?parte=contas', 'intermitente: o aviso leva às Contas do dia');
      await botao(a, 'Pagar aqui').click();
      ok(await esperar(() => corposDe(S, 'POST /entregador/pagamento/fechar').length === 1), 'intermitente: "Pagar aqui" paga pela porta de sempre');
      await fim(ctx, S, erros, 'ajuste e pagamento');
    }
  });

  // ══ 7. Relatórios de entrega › Por entregador, nas 16 larguras ══════════════════════════════════════════════════════
  await parte('relatorio', async () => {
    for (const w of larguras) {
      const { ctx, page, erros, S } = await abrir(w, '/delivery/relatorios', { espera: '[aria-label="Partes do relatório"]' });
      await page.locator('[aria-label="Partes do relatório"] button:has-text("Por entregador")').click();
      const t = await temTexto(main(page), ['Em ordem alfabética: sem ranking.', 'Dias com entrega', '09/01, 16/01 e 23/01', '16/01 e 23/01', 'Intermitente', 'MEI prestador'], `relatório ${w}: os dias com entrega e as datas de cada um`);
      ok(t.indexOf('Diego Alves') < t.indexOf('Elias Costa') && !/recus/i.test(t), `relatório ${w}: em ordem alfabética, sem contar recusa`);
      await medirAberto(page, w, 'relatório por entregador', 'main', 'relatorio');
      await fim(ctx, S, erros, `relatório ${w}`);
    }
  });

  const TITULO = 'Despachar #318 · quem leva?';
  const selecionar = async (page, nome) => {
    const cartao = page.locator('[data-pedido-cartao]', { hasText: nome }).first();
    if (await cartao.count()) {
      const c = await cartao.boundingBox();
      await cartao.click({ position: { x: Math.min(200, Math.max(40, (c?.width ?? 240) - 30)), y: 12 } });
    } else await page.locator('main table tbody tr', { hasText: nome }).first().click();
  };
  const avancar = (page) => page.locator('main button:has-text("AVANÇAR") >> visible=true').first().click();
  async function abrirQuemLeva(w, inicio = {}) {
    const x = await abrir(w, '/delivery', { espera: 'h2:has-text("Pedidos pendentes")', inicio });
    await x.page.locator('main').getByText('Marta Dias').first().waitFor({ timeout: 8000 });
    await selecionar(x.page, 'Marta Dias');
    await avancar(x.page);
    const d = dlg(x.page, TITULO);
    await d.waitFor({ state: 'visible', timeout: 8000 });
    return { ...x, d };
  }
  const radio = (d, nome) => d.getByRole('radio', { name: new RegExp(nome) });
  // As leituras da oferta pelo DIÁLOGO (só o pedido dele). O Painel pergunta pelos dois pedidos, junto com o quadro, a cada 15 s.
  const doDialogo = (S) => S.pedidos.filter((x) => x === 'GET /delivery/ofertas?pedidos=p318').length;
  const faixa = (d, situacao) => d.locator(`[data-oferta="${situacao}"]`);

  // ══ 8. O Painel: o "Quem leva?" e a oferta ao MEI, nas 16 larguras ══════════════════════════════════════════════════
  await parte('painel', async () => {
    for (const w of larguras) {
      const { ctx, page, erros, S, d } = await abrirQuemLeva(w);
      await confere(
        page, w, d, '"Quem leva?" com os vínculos',
        ['Diego Alves', 'intermitente · na loja · a loja escolhe quem leva', 'Elias Costa · MEI prestador', 'disponível · o pedido é oferecido; ele aceita ou recusa', 'CLT · em rota com 2 pedidos', 'Escolha quem leva'],
        'quem-leva',
      );
      ok((await d.locator('input[type="radio"]:checked').count()) === 0, `${w}: ninguém vem marcado`);
      await radio(d, 'Elias Costa').check();
      ok(await botao(d, 'Oferecer a Elias').isEnabled(), `${w}: com o MEI escolhido, o botão oferece em vez de despachar`);
      await botao(d, 'Oferecer a Elias').click();
      await faixa(d, 'aberta').waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
      await confere(
        page, w, d, 'oferta esperando a resposta',
        ['Oferecido a Elias às 20h41', 'Esperando a resposta no app. O aceite fica gravado no pedido.', 'Vale até 20h46', 'Desistir da oferta', 'Esperando Elias', 'oferecido às 20h41 · esperando a resposta'],
        'oferta-esperando',
      );
      ok(JSON.stringify(corposDe(S, 'POST /delivery/ofertas')) === JSON.stringify([{ pedidoId: 'p318', colaboradorId: ELIAS }]), `${w}: a oferta leva o pedido e quem recebe`);
      ok(await botao(d, 'Esperando Elias').isDisabled() && corposDe(S, 'POST /delivery/despachar-varios').length === 0, `${w}: oferecer não despacha`);
      await botao(d, 'Fechar').last().click();
      const noPedido = page.locator('[data-oferta-no-pedido="aberta"] >> visible=true').first();
      await noPedido.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
      await temTexto(noPedido, ['Oferecido a Elias às 20h41 · vale até 20h46'], `${w}: o pedido do Painel mostra a oferta`);
      await medirAberto(page, w, 'Painel com o pedido oferecido', '[data-oferta-no-pedido]', 'painel-oferecido');
      await fim(ctx, S, erros, `Painel ${w}`);
    }
  });

  // ══ 9. As respostas da oferta, a leitura que falha, a aba escondida, vários pedidos e o intermitente ════════════════
  await parte('oferta', async () => {
    for (const [situacao, w, textos, botaoDoFim] of [
      ['aceita', 375, ['Elias aceitou às 20h43', 'O #318 saiu com Elias. O aceite fica gravado no pedido.'], 'Fechar'],
      ['recusada', 1440, ['Elias recusou às 20h43', 'Recusar não tem efeito nenhum para o MEI. Escolha quem leva.', 'recusou este pedido às 20h43'], 'Escolha quem leva'],
      ['vencida', 375, ['Elias não respondeu até 20h46', 'A oferta acabou. Ofereça de novo ou escolha outra pessoa.'], 'Escolha quem leva'],
    ]) {
      const { ctx, page, erros, S, d } = await abrirQuemLeva(w, { oferta: ofertaDe('aberta') });
      await faixa(d, 'aberta').waitFor({ state: 'visible', timeout: 8000 });
      S.oferta = ofertaDe(situacao);
      if (situacao === 'aceita') S.despachado = true;
      await faixa(d, situacao).waitFor({ state: 'visible', timeout: 9000 }).catch(() => null);
      await temTexto(d, textos, `oferta ${situacao}: a resposta chega sozinha, com a hora do servidor`);
      ok(await botao(d, botaoDoFim).last().isVisible(), `oferta ${situacao}: o botão "${botaoDoFim}"`);
      ok((await radio(d, 'Diego').count()) === (situacao === 'aceita' ? 0 : 1), `oferta ${situacao}: ${situacao === 'aceita' ? 'já saiu, e a tela não pergunta mais quem leva' : 'dá para escolher outra pessoa'}`);
      if (situacao === 'recusada') ok(await radio(d, 'Elias').isDisabled(), 'oferta recusada: o MEI que recusou este pedido não recebe a mesma oferta');
      if (situacao === 'vencida') ok(await radio(d, 'Elias').isEnabled(), 'oferta vencida: dá para oferecer de novo');
      await medirAberto(page, w, `oferta ${situacao}`, '[role="dialog"]', `oferta-${situacao}`, d);
      const leituras = doDialogo(S);
      await page.waitForTimeout(4600);
      ok(doDialogo(S) === leituras, `oferta ${situacao}: respondida, a tela para de perguntar`);
      await page.keyboard.press('Escape');
      if (situacao !== 'aceita') await temTexto(page.locator(`[data-oferta-no-pedido="${situacao}"] >> visible=true`).first(), [situacao === 'recusada' ? 'Elias recusou às 20h43 · escolha quem leva' : 'Elias não respondeu até 20h46 · escolha quem leva'], `oferta ${situacao}: o pedido do Painel pede outra pessoa`);
      await fim(ctx, S, erros, `oferta ${situacao}`);
    }
    {
      const { ctx, page, erros, S, d } = await abrirQuemLeva(1280, { oferta: ofertaDe('aberta') });
      await faixa(d, 'aberta').waitFor({ state: 'visible', timeout: 8000 });
      // A leitura que falha guarda a faixa e avisa; a volta tira o aviso.
      S.ofertaFalha = true;
      await temTexto(d, ['Não deu para ler a resposta agora. O Regem tenta de novo sozinho.', 'Oferecido a Elias às 20h41'], 'oferta: a leitura que falha guarda a última e avisa', 9000);
      S.ofertaFalha = false;
      S.semConexao = true;
      await page.waitForTimeout(4300);
      ok((await faixa(d, 'aberta').isVisible()) && (await d.innerText()).includes('Não deu para ler a resposta agora'), 'oferta: o servidor da loja sem a nuvem não vira "sem oferta"');
      S.semConexao = false;
      S.foraDoFormato = true;
      await page.waitForTimeout(4300);
      ok((await faixa(d, 'aberta').isVisible()) && (await d.innerText()).includes('Não deu para ler a resposta agora'), 'oferta: a resposta fora do formato guarda a última e não derruba o Painel');
      S.foraDoFormato = false;
      ok(await esperar(async () => !(await d.innerText()).includes('Não deu para ler a resposta agora'), 9000), 'oferta: a leitura que volta tira o aviso');
      // A aba escondida não pergunta; ao voltar, pergunta já.
      await page.evaluate(() => {
        window.__oculta = true;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__oculta });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__oculta ? 'hidden' : 'visible') });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(300);
      const antes = doDialogo(S);
      await page.waitForTimeout(8500);
      ok(doDialogo(S) === antes, 'oferta: com a aba escondida, o diálogo não pergunta');
      await page.evaluate(() => {
        window.__oculta = false;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      ok(await esperar(() => doDialogo(S) > antes, 2000), 'oferta: a aba volta e a tela relê na hora');
      // Desistir.
      await botao(d, 'Desistir da oferta').click();
      await temTexto(d, ['A oferta a Elias acabou', 'A loja desistiu da oferta.', 'Escolha quem leva'], 'oferta: desistir acaba com ela e volta à escolha');
      ok(S.pedidos.filter((x) => x === 'POST /delivery/ofertas/of1/cancelar').length === 1, 'oferta: uma desistência só');
      // O intermitente sai pelo despacho de sempre.
      await radio(d, 'Diego').check();
      await temTexto(d, ['Diego tem contrato intermitente: a loja escolhe quem leva. O km desta saída fica gravado para o ressarcimento da moto.'], 'intermitente: a loja escolhe, e o km fica gravado');
      await botao(d, 'Despachar com Diego Alves').click();
      await d.waitFor({ state: 'hidden', timeout: 8000 });
      const corpo = corposDe(S, 'POST /delivery/despachar-varios');
      ok(corpo.length === 1 && corpo[0].entregadorId === DIEGO && corpo[0].pedidos.length === 1 && corpo[0].pedidos[0].id === 'p318', `intermitente: o despacho de sempre, com a etapa vista (${JSON.stringify(corpo)})`);
      await fim(ctx, S, erros, 'oferta: falha, aba e desistir');
    }
    {
      // A leitura da oferta que nunca chegou: o MEI não se oferece às cegas; com os outros, o despacho segue.
      const { ctx, page, erros, S, d } = await abrirQuemLeva(375, { ofertaFalha: true });
      await temTexto(d, ['Não deu para ler se este pedido já foi oferecido a um MEI. Com os outros, o despacho segue como sempre.', 'não deu para ler se está disponível'], 'oferta não lida: a tela diz e não oferece');
      ok((await radio(d, 'Elias').isDisabled()) && (await radio(d, 'Diego').isEnabled()), 'oferta não lida: só o MEI fica desligado');
      await medirAberto(page, 375, 'oferta não lida', '[role="dialog"]', null, d);
      S.ofertaFalha = false;
      await botao(d, 'Tentar de novo').click();
      ok(await esperar(async () => radio(d, 'Elias').isEnabled()), 'oferta não lida: "Tentar de novo" lê e libera');
      await fim(ctx, S, erros, 'oferta não lida');
    }
    {
      const { ctx, page, erros, S, d } = await abrirQuemLeva(1280, { disponivel: false });
      await temTexto(d, ['indisponível agora · quem liga e desliga isso é o próprio MEI, no app'], 'MEI indisponível: a tela diz que a escolha é dele');
      ok(await radio(d, 'Elias').isDisabled(), 'MEI indisponível: não dá para oferecer');
      await page.keyboard.press('Escape');
      // Vários pedidos: a oferta é de um por vez.
      S.disponivel = true;
      for (const n of [318, 319]) await page.getByRole('checkbox', { name: `Selecionar pedido ${n}` }).first().check();
      await avancar(page);
      const v = dlg(page, 'Despachar 2 pedidos · quem leva?');
      await confere(page, 1280, v, 'vários pedidos', ['ofereça um pedido por vez'], null);
      ok((await radio(v, 'Elias').isDisabled()) && (await radio(v, 'Diego').isEnabled()), 'vários pedidos: o MEI fica desligado; os outros levam');
      await fim(ctx, S, erros, 'MEI indisponível e vários pedidos');
    }
  });

  // ══ 10. O KDS de despacho, nos dois temas ═══════════════════════════════════════════════════════════════════════════
  await parte('kds', async () => {
    for (const w of larguras) {
      for (const tema of ['claro', 'escuro']) {
        const { ctx, page, erros, S } = await abrir(w, '/kds', { espera: '.k-card', kds: tema });
        await page.locator('.k-card button:has-text("Entregue ao entregador")').first().click();
        const d = page.locator('[data-kds-quem-leva]');
        await temTexto(d, ['Quem leva o #318?', 'Diego Alves', 'Elias Costa', 'MEI prestador · ofereça pelo Painel'], `KDS ${tema} ${w}: o MEI diz onde oferecer`);
        const mei = d.getByRole('button', { name: /^Elias Costa/ });
        ok((await mei.isDisabled()) && (await d.getByRole('button', { name: /^Diego Alves/ }).isEnabled()), `KDS ${tema} ${w}: só o MEI fica desligado`);
        const contraste = await mei.evaluate((el) => {
          const cor = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
          const luz = (c) => {
            const [r, g, b] = cor(c).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const fundo = luz(getComputedStyle(el).backgroundColor);
          const opaco = Number(getComputedStyle(el).opacity);
          const razao = (x) => (Math.max(luz(getComputedStyle(x).color), fundo) + 0.05) / (Math.min(luz(getComputedStyle(x).color), fundo) + 0.05);
          return { opaco, razoes: [...el.children].map((x) => Math.round(razao(x) * 10) / 10) };
        });
        ok(contraste.opaco === 1 && contraste.razoes.every((r) => r >= 4.5), `KDS ${tema} ${w}: o nome e o motivo do desligado se leem (${JSON.stringify(contraste)})`);
        const m = await medir(page);
        ok(m.length === 0, `KDS ${tema} ${w}: nada fora da janela ${m.slice(0, 3).join(' | ')}`);
        if ([375, 1440].includes(w)) await page.screenshot({ path: foto(`kds-${tema}-${w}.png`) });
        await fim(ctx, S, erros, `KDS ${tema} ${w}`);
      }
    }
  });

  // ══ 11. Cadastros › Colaboradores: o vínculo MEI ════════════════════════════════════════════════════════════════════
  await parte('vinculo', async () => {
    async function abrirVinculo(w, recusaDoVinculo) {
      const x = await abrir(w, '/cadastros', { espera: 'main', inicio: { recusaDoVinculo } });
      await x.page.locator('main').getByText('Colaboradores', { exact: true }).first().click();
      await botao(x.page.locator('main'), 'Editar').first().click();
      const campo = x.page.locator('main select:has(option[value="mei"])').last();
      await campo.selectOption('mei');
      await botao(x.page.locator('main'), 'Salvar alterações').click();
      return { ...x, campo };
    }
    const ROTA_DO_VINCULO = `PATCH /colaboradores/${ELIAS}`;
    for (const w of larguras) {
      const { ctx, page, erros, S } = await abrirVinculo(w, 'empregado');
      const a = alerta(page, 'Passar um empregado a MEI');
      await confere(page, w, a, 'quem era empregado', [FOI_EMPREGADO, 'A confirmação fica registrada na auditoria, com quem confirmou.', 'Cancelar', 'Confirmo que não é o caso'], 'mei-foi-empregado');
      ok(corposDe(S, ROTA_DO_VINCULO).length === 1 && !('confirmaMei' in corposDe(S, ROTA_DO_VINCULO)[0]), `${w}: a primeira gravação vai sem a confirmação`);
      await fim(ctx, S, erros, `vínculo ${w}`);
    }
    {
      const { ctx, page, erros, S } = await abrirVinculo(1280, 'empregado');
      const a = alerta(page, 'Passar um empregado a MEI');
      await botao(a, 'Cancelar').click();
      await temTexto(main(page), ['Nada foi salvo: o vínculo continua como estava.'], 'vínculo: cancelar diz que nada foi salvo');
      ok(corposDe(S, ROTA_DO_VINCULO).length === 1, 'vínculo: cancelar não grava de novo');
      await botao(main(page), 'Salvar alterações').click();
      await botao(a, 'Confirmo que não é o caso').click();
      ok(await esperar(() => corposDe(S, ROTA_DO_VINCULO).length === 3), 'vínculo: confirmar grava de novo');
      const ultimo = corposDe(S, ROTA_DO_VINCULO).at(-1);
      ok(ultimo.confirmaMei === true && ultimo.vinculo === 'mei', `vínculo: a confirmação vai com o vínculo (${JSON.stringify(ultimo)})`);
      await page.getByText('Alterações salvas.').first().waitFor({ timeout: 8000 });
      await fim(ctx, S, erros, 'vínculo confirmado');
    }
    for (const w of [375, 1280]) {
      const { ctx, page, erros, S } = await abrirVinculo(w, 'escala');
      await temTexto(main(page), [COM_ESCALA], `vínculo ${w}: com turno na Escala, a frase do servidor no formulário`);
      ok((await page.getByRole('alertdialog').count()) === 0 && corposDe(S, ROTA_DO_VINCULO).length === 1, `vínculo ${w}: com turno na Escala, nenhum "confirmar mesmo assim"`);
      await medirAberto(page, w, 'formulário com a recusa da Escala', 'main', null);
      await fim(ctx, S, erros, `vínculo com Escala ${w}`);
    }
  });

  // ══ 12. A conta do dia com a periculosidade e a pasta nas conferências da convocação ════════════════════════════════
  await parte('contratacao', async () => {
    for (const w of larguras) {
      const { ctx, page, erros, S } = await abrir(w, '/contratacao?parte=contas&conta=cd1', { espera: '#contas-titulo' });
      const g = dlg(page, 'Diego Alves · sáb., 23/01/2027');
      const t = await confere(
        page, w, g, 'conta do dia com a periculosidade',
        ['Periculosidade (30%)', '30% de R$ 257,14, pelo trabalho em moto', 'R$ 77,14', '20% de R$ 74,29 (as horas pagas da noite, com a periculosidade)', 'R$ 486,52', 'R$ 450,03', 'Recibo da conta do dia'],
        'conta-periculosidade',
      );
      ok(t.split('Periculosidade (30%)').length === 3, `${w}: a periculosidade está na conta e no recibo, uma vez em cada`);
      ok(t.indexOf('Periculosidade (30%)') < t.indexOf('Adicional noturno'), `${w}: a periculosidade vem antes do adicional noturno`);
      await fim(ctx, S, erros, `conta ${w}`);
    }
    for (const w of larguras) {
      const motofrete = ['aviso', 'em_dia', 'trava'][larguras.indexOf(w) % 3];
      const { ctx, page, erros, S } = await abrir(w, '/contratacao?parte=convocacoes', { espera: '#convocacoes-titulo', inicio: { motofrete } });
      await botao(main(page), `Ver ${CONVOCACAO.titulo}`).click();
      const g = dlg(page, CONVOCACAO.titulo);
      await confere(page, w, g, `convocação com a pasta (${motofrete})`, ['O que o Regem conferiu ao mandar', MOTOFRETE[motofrete].titulo, MOTOFRETE[motofrete].detalhe], 'convocacao-motofrete');
      await fim(ctx, S, erros, `convocação ${w}`);
    }
  });
}
