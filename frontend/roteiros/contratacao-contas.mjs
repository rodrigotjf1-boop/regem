// Roteiro de tela da CONTA DO DIA, frente 3 (fase 8) — Pessoas › Contratação › Contas do dia (protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia"). A API simulada devolve os corpos no formato do servidor
// (`backend/src/modules/conta-do-dia`); os dados são os do protótipo (a "Burger da Praça · Centro"), nenhum dado real.
//  • Em cada uma das 16 larguras: a faixa do vale nos dois estados (com a estimativa e sem ela, com o valor pedido na tela), a
//    lista com as 7 fichas de situação e cada linha; e a gaveta ABERTA em cada situação — marcação faltando, a noite com o
//    recibo confirmado (e "Por que o INSS vai pelo acumulado do mês" aberto), para conferir, conferida, o formulário, o
//    diálogo de lançar, paga, a dúvida com o diálogo de responder, o recibo que não saiu, a multa e o diálogo de corrigir.
//    Cada uma medida (V45): nenhuma barra para o lado, nada fora da janela, nenhum texto vazando ou esmagado (o `Range`,
//    ERR-1822), e o Esc fechando só o de cima (ERR-275).
//  • Os corpos EXATOS: o `{ versaoVista }` do conferir, os 6 campos da FormData do pagamento, os 4 da correção (só o que
//    mudou), o vale e a resposta da dúvida.
//  • Os blocos: o 409 que relê (a conta mudou); o INSS que mudou no meio (o líquido novo no diálogo, com a MESMA chave da
//    tentativa); a resposta que não chega (a mesma chave no reenvio; outro arquivo, outra chave); a releitura que falha (guarda
//    a conta e desliga as ações); carregando, erro e vazio da lista (a falha nunca vira "nenhuma conta" nem conta zero); o
//    vale que não se leu; o PDF e o comprovante que descem com a sessão; o endereço que abre a conta; "Ver a convocação"; a
//    linha "Trabalhada" e o "Ver em Contas do dia" do desmarcar; o módulo desligado; a gerente sem "Admissões".
// Nenhuma resposta 401/429 (V47); nenhum erro de página.
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { chega, medir } from './contratacao-admissoes.mjs';
import { esmagadosPeloTexto } from './contratacao-trabalhador.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { admissoes: { ver: true, editar: true }, candidatos: { ver: true, editar: true } } });
const GERENTE_SEM = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { candidatos: { ver: true } } });
const FOTOS = [320, 375, 768, 1280];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const V1 = 'a'.repeat(64);
const V2 = 'b'.repeat(64);
const MARCA = '0123456789abcdef';
const MARCA_NOVA = 'fedcba9876543210';
const L_ANA = 'a1111111-1111-4111-8111-111111111111';
const D_ANA = 'd1111111-1111-4111-8111-111111111111';
const PDF = { name: 'comprovante-do-pix.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 exemplo') };
const FOTO = { name: 'comprovante.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a', 'hex') };

// ── a conta aberta (`ContaVista`) ───────────────────────────────────────────────────────────────────────────────────
const PARCELAS_DO_DIA = [
  { codigo: 'horas', rotulo: 'Horas', conta: '8 h × R$ 50,00', valorCentavos: 40000, sinal: '+' },
  { codigo: 'adicional', rotulo: 'Adicional noturno', conta: 'nenhuma hora entre 22h e 5h', valorCentavos: null, sinal: '+' },
  { codigo: 'dsr', rotulo: 'DSR', conta: '1/6 de R$ 400,00 (horas + adicional)', valorCentavos: 6667, sinal: '+' },
  { codigo: 'ferias', rotulo: 'Férias', conta: '1/12 de R$ 466,67 (horas + adicional + DSR)', valorCentavos: 3889, sinal: '+' },
  { codigo: 'terco', rotulo: '1/3 de férias', conta: '1/3 de R$ 38,89', valorCentavos: 1296, sinal: '+' },
  { codigo: 'decimo', rotulo: '13º', conta: '1/12 de R$ 466,67', valorCentavos: 3889, sinal: '+' },
  { codigo: 'bruto', rotulo: 'Bruto', conta: 'a soma das parcelas', valorCentavos: 55741, sinal: '+' },
  { codigo: 'inss', rotulo: 'INSS', conta: 'pelo acumulado do mês (abaixo)', valorCentavos: 4181, sinal: '-' },
  { codigo: 'liquido', rotulo: 'Líquido', conta: 'o que vai no Pix', valorCentavos: 51560, sinal: '+' },
  { codigo: 'fgts', rotulo: 'FGTS', conta: '8% do bruto, pago pela loja na guia do mês; fora do Pix', valorCentavos: 4459, sinal: '+' },
];
const PARCELAS_DA_NOITE = [
  { codigo: 'horas', rotulo: 'Horas', conta: '(2 h de dia + 5 h 42 min 51 s pagos pelas 5 h de relógio da noite) × R$ 50,00', valorCentavos: 38571, sinal: '+' },
  { codigo: 'adicional', rotulo: 'Adicional noturno', conta: '20% de R$ 285,71 (as horas pagas da noite)', valorCentavos: 5714, sinal: '+' },
  { codigo: 'dsr', rotulo: 'DSR', conta: '1/6 de R$ 442,85 (horas + adicional)', valorCentavos: 7381, sinal: '+' },
  { codigo: 'ferias', rotulo: 'Férias', conta: '1/12 de R$ 516,66 (horas + adicional + DSR)', valorCentavos: 4306, sinal: '+' },
  { codigo: 'terco', rotulo: '1/3 de férias', conta: '1/3 de R$ 43,06', valorCentavos: 1435, sinal: '+' },
  { codigo: 'decimo', rotulo: '13º', conta: '1/12 de R$ 516,66', valorCentavos: 4306, sinal: '+' },
  { codigo: 'bruto', rotulo: 'Bruto', conta: 'a soma das parcelas', valorCentavos: 61713, sinal: '+' },
  { codigo: 'inss', rotulo: 'INSS', conta: 'pelo acumulado do mês (abaixo)', valorCentavos: 4628, sinal: '-' },
  { codigo: 'liquido', rotulo: 'Líquido', conta: 'o que vai no Pix', valorCentavos: 57085, sinal: '+' },
  { codigo: 'fgts', rotulo: 'FGTS', conta: '8% do bruto, pago pela loja na guia do mês; fora do Pix', valorCentavos: 4937, sinal: '+' },
];
const POR_QUE = {
  texto: 'A tabela do INSS é progressiva e fecha no mês (CLT, art. 452-A §8º). A de 2026: 7,5% até R$ 1.621,00; 9% até R$ 2.902,84; 12% até R$ 4.354,27; 14% até R$ 8.475,55. Com 7,5% em cada dia, o mês sai errado a partir da 3ª convocação. O exemplo usa o turno de dia (R$ 557,41):',
  tabela: [
    { n: 2, brutoDoMes: 111482, inssDoMes: 8361, somaDosDias: 8362, acerto: -1 },
    { n: 3, brutoDoMes: 167223, inssDoMes: 12619, somaDosDias: 12543, acerto: 76 },
    { n: 4, brutoDoMes: 222964, inssDoMes: 17635, somaDosDias: 16724, acerto: 911 },
  ],
  frase: 'Pelo acumulado (CI-3), o 3º turno do mês desconta R$ 126,19 − R$ 83,61 = R$ 42,58, e o último Pix do mês já sai certo.',
};
const NOTA_DO_INSS = 'Cada conta retém o INSS do mês menos o que já foi retido (CI-3): o último Pix do mês já sai certo. O imposto de renda na fonte é zero até R$ 5.000,00 no mês. A tabela é a de 2026; a de 2027 fica a confirmar. Se o INSS do 13º, das férias e do 1/3 entra na conta do mês fica a confirmar com a contabilidade.';
const IR_NORMAL = { aConfirmar: false, texto: 'O imposto de renda na fonte é zero até R$ 5.000,00 no mês.' };
const IR_A_CONFIRMAR = { aConfirmar: true, texto: 'Imposto de renda: a contabilidade confirma. O bruto de janeiro, contando o 13º, as férias e o 1/3, passa de R$ 5.000,00 (R$ 5.016,69).' };
const inss = (linhas, extra = {}) => ({
  linhas, nota: NOTA_DO_INSS, porQue: POR_QUE, ir: IR_NORMAL,
  abaixoDoMinimo: 'Com 2 convocações, o mês fica abaixo de R$ 1.621,00 e só conta como tempo de contribuição se a Ana complementar (Emenda Constitucional 103/2019, art. 29); a guia e a alíquota ficam a confirmar.',
  ...extra,
});
const INSS_DO_DIA = [
  { rotulo: 'Bruto de janeiro: 16/01 + 19/01 (R$ 617,13 + R$ 557,41)', valorCentavos: 117454 },
  { rotulo: 'INSS do mês pela tabela (7,5% até R$ 1.621,00)', valorCentavos: 8809 },
  { rotulo: 'Já retido em 16/01', valorCentavos: -4628 },
  { rotulo: 'INSS desta conta', valorCentavos: 4181 },
];
const INSS_DA_NOITE = [
  { rotulo: 'Bruto de janeiro: a 1ª convocação do mês', valorCentavos: 61713 },
  { rotulo: 'INSS do mês pela tabela (7,5% até R$ 1.621,00)', valorCentavos: 4628 },
  { rotulo: 'Já retido no mês', valorCentavos: 0 },
  { rotulo: 'INSS desta conta', valorCentavos: 4628 },
];
const NOTA_DO_VALE = 'Nunca no Pix: o decreto do vale proíbe trocá-lo por dinheiro, e o vale pago em dinheiro entra no FGTS (STJ, Tema 1.334). O desconto de até 6% fica fora desta conta até a contabilidade dizer se vale por turno ou pelo mês. Com a hora de R$ 50,00, os 6% passam do vale do dia, que sairia inteiro do salário.';
const RODAPE_DO_RECIBO = 'O recibo discrimina cada parcela (CLT, art. 452-A §7º). No mês, a Ana recebe o comprovante do INSS e do FGTS recolhidos (§8º).';
const reciboDoDia = (pago, confirmado = null) => ({
  titulo: 'Recibo da conta do dia',
  previa: pago ? null : 'Prévia: o recibo sai quando o pagamento for lançado.',
  campos: [
    { rotulo: 'Empregador', valor: 'Burger da Praça · Centro' }, { rotulo: 'Empregada', valor: 'Ana Lima · CPF ***.527.093-**' },
    { rotulo: 'Função', valor: 'Atendente de salão · contrato intermitente' }, { rotulo: 'Turno', valor: 'ter., 19/01/2027, 10h às 19h, intervalo das 14h às 15h' },
  ],
  parcelas: [['Horas (8 h × R$ 50,00)', '400,00'], ['Adicional noturno', '—'], ['DSR', '66,67'], ['Férias', '38,89'], ['1/3 de férias', '12,96'], ['13º', '38,89'], ['Bruto', '557,41'], ['INSS', '−41,81'], ['Vale-transporte (até 6%)', 'a confirmar'], ['Líquido, no Pix', '515,60']],
  fgts: 'FGTS de R$ 44,59 (8% do bruto), pago pela loja na guia do mês: só informação.',
  pago: pago ? 'Pago por Pix em qua., 20/01/2027, às 10h30, à chave ana***@***.com.' : null,
  confirmado,
  rodape: RODAPE_DO_RECIBO,
});
const RECIBO_DA_NOITE = {
  ...reciboDoDia(true),
  campos: [...reciboDoDia(true).campos.slice(0, 3), { rotulo: 'Turno', valor: 'sáb., 16/01/2027, 19h às 3h, intervalo das 21h às 22h' }],
  parcelas: [['Horas (7 h 42 min 51 s pagos × R$ 50,00)', '385,71'], ['Adicional noturno (20%)', '57,14'], ['DSR', '73,81'], ['Férias', '43,06'], ['1/3 de férias', '14,35'], ['13º', '43,06'], ['Bruto', '617,13'], ['INSS', '−46,28'], ['Vale-transporte (até 6%)', 'a confirmar'], ['Líquido, no Pix', '570,85']],
  fgts: 'FGTS de R$ 49,37 (8% do bruto), pago pela loja na guia do mês: só informação.',
  pago: 'Pago por Pix em dom., 17/01/2027, às 10h05, à chave ana***@***.com.',
  confirmado: '✓ Confirmado pela Ana em 17/01, 11h20',
};

const BASE = {
  tipo: 'turno', versao: V1, fuso: 'America/Sao_Paulo', pessoa: { nome: 'Ana Lima', sexo: 'F', primeiroNome: 'Ana' },
  faltaNaLista: null, falta: null, avisos: [], horaNoturna: null, conferida: null, formulario: null, pagamento: null, confirmacao: null,
  duvidas: [], mudouDepoisDePaga: null, multa: null, notaDoHistorico: null,
};
const DIA = {
  ...BASE,
  turno: { dia: 'ter., 19/01/2027', funcao: 'Atendente de salão · intermitente', convocacao: '10h às 19h, intervalo das 14h às 15h · aceita em qui., 14/01' },
  marcacoes: [{ hora: '10h00', rotulo: 'entrada', dia: null }, { hora: '14h00', rotulo: 'saída para o intervalo', dia: null }, { hora: '15h00', rotulo: 'volta do intervalo', dia: null }, { hora: '19h00', rotulo: 'saída', dia: null }],
  resumoDasHoras: '8 h trabalhadas: das 10h às 14h e das 15h às 19h.',
  parcelas: PARCELAS_DO_DIA,
  notaDasParcelas: 'O adicional entra na base antes do DSR, das férias e do 13º, pelo método da contabilidade da loja (orientação escrita de 15/12/2026).',
  inss: inss(INSS_DO_DIA),
  vale: { texto: 'R$ 10,00 no cartão de transporte da Ana (ida e volta de ônibus), creditado em seg., 18/01, antes do turno.', nota: NOTA_DO_VALE },
  custo: { brutoMaisFgts: 'R$ 602,00', rotuloPorHora: 'Por hora contratada', porHora: 'R$ 75,25, 1,5 vez a hora de R$ 50,00' },
};
const SEM_CHAVE = 'A Ana não tem chave Pix na admissão. Peça a chave pelo link da admissão antes de lançar.';
const H_CONFERIDA = { em: '20/01 10h15', texto: 'Conta conferida por Paula Nunes (gerente)' };
const H_PAGA = [{ em: '20/01 10h31', texto: 'Pagamento lançado: R$ 515,60 no Pix, pago às 10h30, com o comprovante' }, { em: '20/01 10h31', texto: 'Recibo em PDF mandado no WhatsApp da Ana' }];
const BOTOES_DO_RECIBO = [{ id: 'baixar', rotulo: 'Baixar o recibo (PDF)' }, { id: 'corrigir', rotulo: 'Corrigir o lançamento' }];
const PAGA = {
  ...DIA, situacao: 'paga', rotulo: 'Paga',
  pagamento: { titulo: 'Pagamento lançado e recibo mandado', texto: 'R$ 515,60 no Pix, pago às 10h30. O recibo foi ao WhatsApp da Ana às 10h31, com o link para ela confirmar.', lancamentoId: L_ANA, pagoEm: '2027-01-20T10:30', comprovante: { mime: 'application/pdf', bytes: 16 } },
  recibo: { previa: false, linhas: reciboDoDia(true) },
  historico: [H_CONFERIDA, ...H_PAGA],
  rodape: { dica: 'O recibo de ter., 19/01, em PDF.', botoes: [{ id: 'reenviar', rotulo: 'Mandar de novo' }, ...BOTOES_DO_RECIBO] },
};

const PAGAMENTO_SEM_RECIBO = { ...PAGA.pagamento, titulo: 'Pagamento lançado', texto: 'R$ 515,60 no Pix, pago às 10h30. O recibo não saiu pelo WhatsApp da loja: o modelo da mensagem ainda espera a aprovação da Meta, e Ana não falou com a loja nas últimas 24 horas.' };

/** A conta como o servidor devolve agora: a `ct1` anda com as ações; as outras são fixas. */
function contaDeExemplo(id, S = {}) {
  if (id === 'ct1') {
    const etapa = S.etapa ?? 'para_conferir';
    const versao = S.versao ?? V1;
    const irAgora = S.ir ? { inss: inss(INSS_DO_DIA, { ir: IR_A_CONFIRMAR }) } : {};
    if (etapa === 'para_conferir') return { ...DIA, ...irAgora, convocacaoId: id, situacao: etapa, rotulo: 'Para conferir', versao, fonte: S.fonte, recibo: { previa: true, linhas: reciboDoDia(false) }, historico: [], rodape: { dica: 'Conferir não paga: libera o lançamento.', botoes: [{ id: 'conferir', rotulo: 'Conferir a conta' }] } };
    if (etapa === 'conferida')
      return {
        ...DIA, ...irAgora, convocacaoId: id, situacao: etapa, rotulo: 'Conferida', versao, ...(S.fuso ? { fuso: S.fuso } : {}), recibo: { previa: true, linhas: reciboDoDia(false) }, historico: [H_CONFERIDA],
        conferida: { titulo: 'Conta conferida', texto: 'Por Paula Nunes, em qua., 20/01, 10h15. Falta pagar o líquido de R$ 515,60.' },
        formulario: { para: 'Ana Lima', chavePix: S.semChave ? null : 'ana***@***.com, a chave da própria Ana, da admissão', chaveAviso: S.semChave ? SEM_CHAVE : S.ir ? 'A chave ainda não foi conferida na admissão.' : null, valorCentavos: 51560, valorTexto: 'R$ 515,60, o líquido' },
        rodape: { dica: 'Falta lançar o pagamento.', botoes: [{ id: 'lancar', rotulo: 'Lançar o pagamento' }] },
      };
    return { ...PAGA, convocacaoId: id, versao, ...(S.recibo?.waMe ? { pagamento: PAGAMENTO_SEM_RECIBO } : {}) };
  }
  if (id === 'ct2')
    return {
      ...BASE, convocacaoId: id, situacao: 'recibo_confirmado', rotulo: 'Recibo confirmado',
      turno: { dia: 'sáb., 16/01/2027', funcao: 'Atendente de salão · intermitente', convocacao: '19h às 3h, intervalo das 21h às 22h · aceita em qua., 13/01' },
      marcacoes: [{ hora: '19h00', rotulo: 'entrada', dia: null }, { hora: '21h00', rotulo: 'saída para o intervalo', dia: null }, { hora: '22h00', rotulo: 'volta do intervalo', dia: null }, { hora: '3h00', rotulo: 'saída', dia: 'dom., 17/01' }],
      resumoDasHoras: '7 h de relógio: 2 h de dia (19h às 21h) e 5 h de noite (22h às 3h). O intervalo das 21h às 22h fica a confirmar com a contabilidade.',
      avisos: [{ codigo: 'noturnas_nao_batem', texto: 'As horas da noite da Secullum (4 h) não batem com as batidas (5 h de relógio, 5 h 42 min 51 s pagas). Confira o cartão na Secullum.' }],
      horaNoturna: { titulo: 'A hora da noite tem 52 min 30 s', texto: 'Das 22h às 5h, com pelo menos 20% a mais (CLT, art. 73). Cada hora de relógio vale 1,1429 hora paga; com os 20%, custa 1,37 vez a hora do dia. O ponto de hoje não aplica a hora reduzida e pagaria R$ 557,41 de bruto neste turno: R$ 59,72 a menos.' },
      parcelas: PARCELAS_DA_NOITE, notaDasParcelas: DIA.notaDasParcelas, inss: inss(INSS_DA_NOITE),
      vale: { texto: 'R$ 5,00 no cartão de transporte da Ana (a ida de ônibus), creditado em sex., 15/01. A volta às 3h, onde não há ônibus: a van da loja dispensa o vale, e o aplicativo reembolsado não tem regra própria. Fica a confirmar com a contabilidade.', nota: NOTA_DO_VALE },
      custo: { brutoMaisFgts: 'R$ 666,50', rotuloPorHora: 'Por hora de relógio (7 h)', porHora: 'R$ 95,21, 1,9 vez a hora de R$ 50,00' },
      pagamento: { titulo: 'Pagamento lançado e recibo mandado', texto: 'R$ 570,85 no Pix, pago às 10h05. O recibo foi ao WhatsApp da Ana às 10h06, com o link para ela confirmar.', lancamentoId: L_ANA, pagoEm: '2027-01-17T10:05', comprovante: { mime: 'image/png', bytes: 8 } },
      confirmacao: { titulo: 'A Ana confirmou o recibo', texto: 'Em dom., 17/01, 11h20, pelo link. A conta está fechada.' },
      mudouDepoisDePaga: 'As marcações mudaram depois do pagamento: a diferença entra no fechamento do mês.',
      recibo: { previa: false, linhas: RECIBO_DA_NOITE },
      historico: [{ em: '17/01 9h50', texto: 'Conta conferida por Paula Nunes (gerente)' }, { em: '17/01 10h06', texto: 'Pagamento lançado: R$ 570,85 no Pix, pago às 10h05, com o comprovante' }, { em: '17/01 10h06', texto: 'Recibo em PDF mandado no WhatsApp da Ana' }, { em: '17/01 11h20', texto: 'A Ana confirmou o recibo, pelo link' }],
      notaDoHistorico: 'Pago num domingo: a lei manda pagar em dia útil, salvo por depósito em conta (CLT, art. 465). Se o Pix conta como esse depósito fica a confirmar com a contabilidade.',
      rodape: { dica: 'Paga e confirmada em dom., 17/01.', botoes: BOTOES_DO_RECIBO },
    };
  if (id === 'ct3')
    return {
      ...BASE, convocacaoId: id, situacao: 'marcacao_faltando', rotulo: 'Marcação faltando', pessoa: { nome: 'Igor Campos', sexo: 'M', primeiroNome: 'Igor' },
      turno: { dia: 'sáb., 16/01/2027', funcao: 'Auxiliar de cozinha · intermitente', convocacao: '19h às 3h, intervalo das 21h às 22h · aceita em seg., 11/01' },
      marcacoes: [{ hora: '19h02', rotulo: 'entrada', dia: null }, { hora: '21h00', rotulo: 'saída para o intervalo', dia: null }, { hora: '22h01', rotulo: 'volta do intervalo', dia: null }],
      faltaNaLista: { rotulo: 'saída' }, resumoDasHoras: null,
      falta: {
        titulo: 'Falta a saída de dom., 17/01',
        texto: 'Sem ela, o Regem não faz a conta. Inclua a saída em Pessoas › Gerenciamento de ponto › "Incluir marcação", com a justificativa.',
        depois: 'Com a marcação, a conta volta para "Para conferir". O pagamento espera até lá; quantas horas cabem no "imediato" fica a confirmar com a contabilidade.',
        avisoDoMister: 'O aviso "Ponto esquecido" do Mister já foi ao gerente.', ondeIncluir: 'regem', podeAbrirPonto: true,
      },
      parcelas: [], notaDasParcelas: null, inss: null, vale: null, custo: null, recibo: null, historico: [], rodape: { dica: 'A conta espera a saída de dom., 17/01.', botoes: [{ id: 'abrir_ponto', rotulo: 'Abrir o Gerenciamento de ponto' }] },
    };
  if (id === 'ct5' || id === 'cv2')
    return {
      ...BASE, convocacaoId: id, tipo: 'multa', situacao: 'conferida', rotulo: 'Conferida', pessoa: { nome: 'Priscila Prado', sexo: null, primeiroNome: 'Priscila' },
      turno: { dia: 'sáb., 23/01/2027', funcao: 'Atendente de salão · intermitente', convocacao: '19h às 3h, intervalo das 21h às 22h · aceita em qua., 20/01' },
      marcacoes: [], resumoDasHoras: null, notaDasParcelas: null, inss: null, vale: null, custo: null,
      parcelas: [
        { codigo: 'multa', rotulo: 'Multa de 50%', conta: '50% de R$ 617,13, a conta do turno (CLT, art. 452-A §4º)', valorCentavos: 30857, sinal: '+' },
        { codigo: 'liquido', rotulo: 'Líquido', conta: 'o que vai no Pix', valorCentavos: 30857, sinal: '+' },
      ],
      multa: { texto: 'Turno desmarcado sem justo motivo: a multa de 50% (CLT, art. 452-A §4º) é de R$ 308,57, a pagar até sex., 19/02.' },
      conferida: { titulo: 'Conta conferida', texto: 'Por Paula Nunes, em qua., 20/01, 11h40. Falta pagar o líquido de R$ 308,57.' },
      formulario: { para: 'Priscila Prado', chavePix: '(21) 9****-1234, a chave da admissão', chaveAviso: null, valorCentavos: 30857, valorTexto: 'R$ 308,57, o líquido' },
      recibo: {
        previa: true,
        linhas: {
          titulo: 'Recibo da multa do turno desmarcado', previa: 'Prévia: o recibo sai quando o pagamento for lançado.',
          campos: [{ rotulo: 'Empregador', valor: 'Burger da Praça · Centro' }, { rotulo: 'Empregado', valor: 'Priscila Prado · CPF ***.208.551-**' }],
          parcelas: [['Multa de 50% (CLT, art. 452-A §4º)', '308,57'], ['Líquido, no Pix', '308,57']], fgts: null, pago: null, confirmado: null, rodape: 'O recibo discrimina cada parcela (CLT, art. 452-A §7º).',
        },
      },
      historico: [{ em: '20/01 11h40', texto: 'Multa de 50% registrada por Paula Nunes ao desmarcar o turno: R$ 308,57, a pagar até sex., 19/02.' }],
      rodape: { dica: 'Falta lançar o pagamento.', botoes: [{ id: 'lancar', rotulo: 'Lançar o pagamento' }] },
    };
  if (id === 'ct6')
    return {
      ...PAGA, convocacaoId: id, rotulo: S.respondida ? 'Paga' : 'Dúvida da Ana',
      duvidas: [{ id: D_ANA, texto: 'Por que o INSS de hoje é diferente do de sábado?', em: 'qua., 20/01, 10h52', resposta: S.respondida ? { texto: 'O INSS soma o mês inteiro.', por: 'Paula Nunes', em: 'qua., 20/01, 11h10' } : null }],
      historico: [...PAGA.historico, { em: '20/01 10h52', texto: 'A Ana mandou uma dúvida, pelo link' }],
      notaDoHistorico: S.respondida ? null : 'A resposta vai pelo WhatsApp da loja e fica no histórico da conta. O recibo continua pago.',
    };
  if (id === 'ct7')
    return {
      ...PAGA, convocacaoId: id, rotulo: 'Paga',
      pagamento: PAGAMENTO_SEM_RECIBO,
      historico: [H_CONFERIDA, H_PAGA[0], { em: '20/01 10h31', texto: 'O recibo não saiu pelo WhatsApp da loja: o modelo do recibo ainda espera a aprovação da Meta' }],
    };
  return null;
}

// ── a lista e os vales ──────────────────────────────────────────────────────────────────────────────────────────────
const linha = (convocacaoId, situacao, rotulo, titulo, detalhe, extra = {}) => ({ convocacaoId, tipo: 'turno', situacao, rotulo, titulo, detalhe, duvidaAberta: false, abrir: true, verConvocacao: false, ...extra });
const ROTULO_DA_CT1 = { para_conferir: 'Para conferir', conferida: 'Conferida · falta pagar', paga: 'Paga · recibo mandado' };
const linhas = (S) => [
  linha('ct3', 'marcacao_faltando', 'Marcação faltando', 'Igor Campos · sáb., 16/01/2027 · 19h às 3h', 'Auxiliar de cozinha · falta a saída de dom., 17/01: a conta espera a marcação'),
  linha('ct1', S.etapa, ROTULO_DA_CT1[S.etapa], 'Ana Lima · ter., 19/01/2027 · 10h às 19h', 'Atendente de salão · dia de 8 h · bruto R$ 557,41 · líquido R$ 515,60'),
  linha('ct5', 'conferida', 'Conferida · falta pagar', 'Priscila Prado · sáb., 23/01/2027 · 19h às 3h', 'Atendente de salão · turno desmarcado sem justo motivo · multa de R$ 308,57 · pagar até sex., 19/02', { tipo: 'multa' }),
  linha('ct6', 'paga', S.respondida ? 'Paga · recibo mandado' : 'Paga · a Ana tem uma dúvida', 'Ana Lima · seg., 18/01/2027 · 10h às 19h', 'Atendente de salão · dia de 8 h · bruto R$ 557,41 · líquido R$ 515,60 · paga qua., 20/01', { duvidaAberta: !S.respondida }),
  linha('ct7', 'paga', 'Paga · recibo não saiu', 'Ana Lima · dom., 17/01/2027 · 10h às 19h', 'Atendente de salão · dia de 8 h · bruto R$ 557,41 · líquido R$ 515,60 · paga qua., 20/01'),
  linha('ct2', 'recibo_confirmado', 'Recibo confirmado', 'Ana Lima · sáb., 16/01/2027 · 19h às 3h', 'Atendente de salão · noite · bruto R$ 617,13 · líquido R$ 570,85 · paga dom., 17/01'),
  linha('ct4', 'esperando_ponto', 'Esperando o ponto', 'Igor Campos · dom., 24/01/2027 · 11h às 19h', 'Auxiliar de cozinha · convocação aceita em ter., 19/01 · a conta sai das marcações do ponto', { abrir: false, verConvocacao: true }),
];
const IDS = ['esperando_ponto', 'marcacao_faltando', 'para_conferir', 'conferida', 'paga', 'recibo_confirmado'];
const ROTULOS = ['Esperando o ponto', 'Marcação faltando', 'Para conferir', 'Conferida', 'Paga', 'Recibo confirmado'];
function listaDeExemplo(q, S) {
  const todas = S.listaVazia ? [] : linhas(S);
  const busca = (q.get('busca') ?? '').toLowerCase();
  const daBusca = todas.filter((l) => !busca || l.titulo.toLowerCase().includes(busca));
  const sit = q.get('situacao');
  return {
    periodo: { de: '2027-01-01', ate: '2027-01-31' },
    situacoes: IDS.map((id, i) => ({ id, rotulo: ROTULOS[i] })),
    contagens: Object.fromEntries(IDS.map((id) => [id, daBusca.filter((l) => l.situacao === id).length])),
    total: daBusca.length,
    linhas: daBusca.filter((l) => !sit || l.situacao === sit),
    vazio: { titulo: 'Nenhuma conta neste período', texto: 'A conta nasce de cada convocação aceita e sai das marcações do ponto.' },
    limite: 200,
  };
}
const VALE_IGOR = { convocacaoId: 'ct4', nome: 'Igor Campos', sexo: 'M', dia: 'dom., 24/01', horario: '11h às 19h', valorCentavos: 1000, descricao: 'ida e volta de ônibus', ate: 'sáb., 23/01', texto: 'Igor Campos · dom., 24/01, 11h às 19h · R$ 10,00 estimado (ida e volta de ônibus, pela declaração de vale da admissão). Crédito no cartão de transporte até sáb., 23/01, nunca no Pix.' };
const VALE_ANA = { convocacaoId: 'ct8', nome: 'Ana Lima', sexo: 'F', dia: 'seg., 25/01', horario: '10h às 19h', valorCentavos: null, descricao: null, ate: 'dom., 24/01', texto: 'Ana Lima · seg., 25/01, 10h às 19h · sem o valor da condução na ficha. Crédito no cartão de transporte até dom., 24/01, nunca no Pix.' };
const CREDITADO = {
  ct4: { convocacaoId: 'ct4', creditadoPorNome: 'Paula Nunes', creditadoEm: '2027-01-20T13:50:00.000Z', texto: 'Igor Campos · dom., 24/01 · R$ 10,00 no cartão de transporte, marcado por Paula Nunes em qua., 20/01, 10h50.' },
  ct8: { convocacaoId: 'ct8', creditadoPorNome: 'Paula Nunes', creditadoEm: '2027-01-20T13:51:00.000Z', texto: 'Ana Lima · seg., 25/01 · R$ 12,50 no cartão de transporte, marcado por Paula Nunes em qua., 20/01, 10h51.' },
};
const PREVIA = {
  competencia: '2027-01-01', mes: 'janeiro', contasAntes: [{ dia: '16/01', brutoCentavos: 61713, inssCentavos: 4628 }], brutoDoMesCentavos: 117454, inssDoMesCentavos: 8809,
  faixas: '7,5% até R$ 1.621,00', retidoAntesCentavos: 4628, inssCentavos: 4181, liquidoCentavos: 51560, fgtsCentavos: 4459, marcaDoMes: MARCA, ir: IR_NORMAL,
  tabela: { ano: 2026, daCompetencia: false }, abaixoDoMinimo: true,
};
const PREVIA_NOVA = { ...PREVIA, brutoDoMesCentavos: 173195, inssDoMesCentavos: 13156, retidoAntesCentavos: 8809, inssCentavos: 4347, liquidoCentavos: 51394, marcaDoMes: MARCA_NOVA };
const FRASE_DO_INSS = 'Outra conta da Ana em janeiro foi lançada agora há pouco, e o INSS desta mudou. Confira o líquido de novo.';
const FRASE_MUDOU = 'A conta mudou: as marcações foram refeitas. Abra de novo.';
const WAME = 'https://wa.me/5521999990001?text=Recibo%20de%20exemplo';
const ENVIADO = { envio: 'enviado', motivo: null, waMe: null, enviadoEm: '2027-01-20T13:31:00.000Z' };
const NAO_SAIU = { envio: 'fora_da_janela', motivo: 'O recibo não saiu pelo WhatsApp da loja: o modelo da mensagem ainda espera a aprovação da Meta, e Ana não falou com a loja nas últimas 24 horas. Mande pelo seu WhatsApp.', waMe: WAME, enviadoEm: null };

// ── as convocações (a linha "Trabalhada" e o desmarcar com a multa) ─────────────────────────────────────────────────
const convocacao = (id, nome, situacao, rotulo, extra = {}) => ({
  id, alocacaoId: `a-${id}`, unidadeId: 'u1', colaboradorId: `p-${id}`, nome, data: '2027-01-23', inicio: '19:00', fim: '03:00', titulo: `${nome} · sáb., 23/01/2027 · 19h às 3h`,
  detalhe: 'Atendente de salão · convocada qua., 20/01, 10h40 · aceitou qua., 20/01, 11h03', rotulo, situacao, envio: 'enviado', motivoDoEnvio: null, podeDesmarcar: false, motivoRepeticao: null, pedeMotivo: false, ...extra,
});
const CONVOCACOES = [
  convocacao('cv2', 'Priscila Prado', 'aceita', 'Aceita em 20/01, 11h03', { podeDesmarcar: true }),
  convocacao('ct1', 'Ana Lima', 'trabalhada', 'Trabalhada', { data: '2027-01-19', titulo: 'Ana Lima · ter., 19/01/2027 · 10h às 19h', detalhe: 'Atendente de salão · convocada qui., 14/01 · trabalhou; a conta está em Contas do dia', verConta: true }),
];
const VISTA = {
  sexo: 'F', pausaInicio: '21:00', pausaFim: '22:00', funcao: 'Atendente de salão', convocadaPorNome: 'Paula Nunes', prazoRespostaEm: null, diaUtil: null, respondidaPor: 'whatsapp', conferencias: [], repeticaoSemanas: null,
  desmarcarMotivo: null, desmarcarTexto: null, justoMotivo: null, multaBaseCentavos: null, multaCentavos: null, historico: [], desmarcar: null,
};
const DESMARCAR = {
  texto: 'Priscila Prado aceitou o turno de sáb., 23/01/2027, das 19h às 3h. Desmarcar avisa Priscila no WhatsApp e não volta atrás.', contaCentavos: 61713, baseCentavos: 61713, multaCentavos: 30857,
  baseAlternativa: { centavos: 44285, multaCentavos: 22143 }, motivos: [{ id: 'movimento_menor', rotulo: 'Movimento menor que o previsto' }],
};

export default async function roteiroContratacaoContas({ nav, base, ok, foto, larguras }) {
  async function abrir(w, caminho = '/contratacao?parte=contas', { token = PRESIDENTE, modulos = { contratacao: true }, espera = '#contas-titulo', inicio = {} } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, acceptDownloads: true });
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      // Cada FormData que a tela manda, campo a campo e na ordem (o corpo interceptado não traz o arquivo inteiro).
      window.__formularios = [];
      const original = window.fetch;
      window.fetch = (url, opcoes) => {
        if (opcoes?.body instanceof FormData)
          window.__formularios.push({ url: String(url), campos: [...opcoes.body.entries()].map(([k, v]) => [k, v instanceof File ? `arquivo:${v.name}:${v.type}` : v]) });
        return original(url, opcoes);
      };
    }, token);
    const page = await ctx.newPage();
    const erros = [];
    const S = {
      pedidos: [], recusas: 0, modulos, etapa: 'para_conferir', versao: V1, respondida: false, creditados: [], vales: true, valesFalham: false, listaFalha: false, listaLenta: false, listaVazia: false,
      contaFalha: false, conferirMudou: false, semChave: false, fonte: 'regem', pagarResponde: null, recibo: ENVIADO, ir: false, previa: PREVIA, previaRecusa: null,
      corposVale: [], corposConferir: [], corposResponder: [], corposReenviar: [], ...inicio,
    };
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
      const corpo = () => JSON.parse(req.postData() || '{}');
      S.pedidos.push(`${metodo} ${p}${u.search}`);
      if (p === '/modulos/meus') return responder(route, S.modulos);
      if (p === '/contas-do-dia' && metodo === 'GET') {
        if (S.listaLenta) await new Promise((r) => setTimeout(r, 1500));
        if (S.listaFalha) return responder(route, { message: 'Falha de exemplo' }, 500);
        return responder(route, listaDeExemplo(u.searchParams, S));
      }
      if (p === '/contas-do-dia/vales' && metodo === 'GET') {
        if (S.valesFalham) return responder(route, { message: 'Falha de exemplo' }, 500);
        if (!S.vales) return responder(route, { aCreditar: [], creditados: [] });
        return responder(route, { aCreditar: [VALE_IGOR, VALE_ANA].filter((v) => !S.creditados.includes(v.convocacaoId)), creditados: S.creditados.map((id) => CREDITADO[id]) });
      }
      const vale = p.match(/^\/contas-do-dia\/vales\/(\w+)$/);
      if (vale && metodo === 'POST') {
        S.corposVale.push({ id: vale[1], corpo: req.postData() });
        S.creditados.push(vale[1]);
        return responder(route, { creditadoEm: '2027-01-20T13:50:00.000Z', creditadoPorNome: 'Paula Nunes', valorCentavos: corpo().valorCentavos, descricao: null, estimado: true, repetido: false });
      }
      const m = p.match(/^\/contas-do-dia\/(\w+)(\/.+)?$/);
      if (m) {
        const [, id, acao] = m;
        if (!acao) {
          if (S.contaFalha) return responder(route, { message: 'Falha de exemplo' }, 500);
          const c = contaDeExemplo(id, S);
          return c ? responder(route, c) : responder(route, { message: 'Conta não encontrada.' }, 404);
        }
        if (acao === '/conferir') {
          S.corposConferir.push(req.postData());
          if (S.conferirMudou) {
            S.conferirMudou = false;
            S.versao = V2;
            return responder(route, { message: FRASE_MUDOU, code: 'CONTA_MUDOU' }, 409);
          }
          S.etapa = 'conferida';
          return responder(route, { situacao: 'conferida', conferidaEm: '2027-01-20T13:15:00.000Z', conferidaPorNome: 'Paula Nunes' });
        }
        if (acao === '/previa-do-pagamento') return S.previaRecusa ? responder(route, { message: S.previaRecusa }, 400) : responder(route, S.previa);
        if (acao === '/pagamento' || acao === '/correcao') {
          const vez = S.pagarResponde?.shift();
          if (vez === 'caiu') return route.abort();
          if (vez === 'inss') return responder(route, { message: FRASE_DO_INSS, code: 'CONTA_INSS_MUDOU', previa: PREVIA_NOVA }, 409);
          if (vez === 'grande') return responder(route, { message: 'O arquivo passa de 5 MB. Mande o comprovante em PDF ou uma foto menor.', code: 'CONTA_ARQUIVO_GRANDE' }, 413);
          if (vez === 'mudou') return responder(route, { message: FRASE_MUDOU, code: 'CONTA_MUDOU' }, 409);
          if (id === 'ct1') S.etapa = 'paga';
          return responder(route, { situacao: 'paga', pagoEm: '2027-01-20T13:30:00.000Z', valorCentavos: 51560, repetido: false, recibo: S.recibo });
        }
        if (acao === '/recibo/reenviar') {
          S.corposReenviar.push(req.postData());
          return responder(route, { recibo: S.recibo });
        }
        // A API fica em outra origem e não expõe o Content-Disposition: a tela dá o nome pelo dia do turno (o mesmo do servidor).
        if (acao === '/recibo') return route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'Content-Disposition': 'attachment; filename="recibo-16-01-2027.pdf"' }, body: '%PDF-1.4 recibo' });
        if (acao === '/comprovante') return route.fulfill({ status: 200, contentType: 'image/png', body: 'imagem' });
        if (acao === '/duvida/responder') {
          S.corposResponder.push(req.postData());
          S.respondida = true;
          return responder(route, { envio: S.recibo.envio, motivo: S.recibo.motivo, waMe: S.recibo.waMe });
        }
      }
      if (p === '/convocacoes' && metodo === 'GET')
        return responder(route, {
          periodo: { de: '2027-01-18', ate: '2027-01-31' }, situacoes: [], contagens: { esperando: 0, aceita: 1, nao_aceita: 0, sem_resposta: 0, desmarcada: 0, trabalhada: 1 }, total: 2, linhas: CONVOCACOES, vazio: { titulo: '', texto: '' }, limite: 200,
        });
      if (p === '/convocacoes/repeticoes') return responder(route, { linhas: [] });
      if (p === '/convocacoes/cv2') return responder(route, { ...CONVOCACOES[0], ...VISTA, desmarcar: DESMARCAR });
      if (p === '/convocacoes/ct4') return responder(route, { ...convocacao('ct4', 'Igor Campos', 'aceita', 'Aceita em 19/01, 9h40'), ...VISTA });
      if (p === '/convocacoes/cv2/desmarcar') return responder(route, { situacao: 'desmarcada', multaCentavos: 30857, multaBaseCentavos: 61713, aviso: 'Priscila recebeu o aviso no WhatsApp', envio: 'enviado', motivo: null, waMe: null, contaDaMulta: true });
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector(espera, { timeout: 20000 });
    return { ctx, page, erros, S };
  }

  const dlg = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
  const alerta = (page, nome) => page.getByRole('alertdialog', { name: nome, exact: true });
  const formularios = (page) => page.evaluate(() => window.__formularios);
  const conta = (campos, nome) => campos.find(([k]) => k === nome)?.[1];
  const pedidosDe = (S, trecho) => S.pedidos.filter((x) => x.includes(trecho));
  const DIA_DA_ANA = 'Ana Lima · ter., 19/01/2027';
  const abrirLinha = (page, titulo) => page.getByRole('button', { name: `Abrir ${titulo}`, exact: true }).click();

  async function medirAberto(page, w, rotulo, raiz, nomeDaFoto, peca = null) {
    const m = await medir(page);
    ok(m.length === 0, `${w}: ${rotulo} — nenhuma barra lateral, nada fora da janela, nenhum texto vazando ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagadosPeloTexto(page, raiz);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (!nomeDaFoto || !FOTOS.includes(w)) return;
    await fotoInteira(page, peca ?? page.locator('main'), nomeDaFoto, w);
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
    const r = await chega(peca, trechos, 8000);
    ok(r.ok, `${w}: ${rotulo} com o texto esperado (falta: ${r.faltam.join(' | ')}) ${r.ok ? '' : umaLinha(r.t)}`);
    await medirAberto(page, w, rotulo, '[role="dialog"], [role="alertdialog"]', nomeDaFoto, peca);
  }
  async function escFecha(page, w, peca, fundo, rotulo) {
    await page.keyboard.press('Escape');
    await peca.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await peca.isVisible()) && (await fundo.isVisible()), `${w}: o Esc fecha só ${rotulo}`);
  }
  /** A peça está dentro da parte da janela que a pessoa vê. */
  async function naJanela(loc) {
    const c = await loc.first().boundingBox().catch(() => null);
    return !!c && c.y >= 0 && c.y + c.height <= loc.page().viewportSize().height;
  }
  async function esperar(cond, prazo = 5000) {
    const fim = Date.now() + prazo;
    while (Date.now() < fim) {
      if (await cond()) return true;
      await new Promise((r) => setTimeout(r, 80));
    }
    return false;
  }
  /** Abre a conta conferida e põe o formulário na tela, já preenchido. `semPreencher`: como ele nasce. */
  async function abrirFormulario(page, arquivo = PDF, semPreencher = false) {
    await abrirLinha(page, `${DIA_DA_ANA} · 10h às 19h`);
    const g = dlg(page, DIA_DA_ANA);
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    if (semPreencher) return g;
    await g.locator('#conta-pago-em').fill('2027-01-20T10:30');
    if (arquivo) await g.locator('#conta-comprovante').setInputFiles(arquivo);
    return g;
  }

  // ══ 1. A lista, o vale e a conta em cada situação, nas 16 larguras ══════════════════════════════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w);
    const main = page.locator('main');
    const titulo = page.locator('#contas-titulo');
    let r = await chega(main, [
      'Admissões', 'Convocações', 'Contas do dia', 'Ajustes', '7 contas no período', 'Creditar o vale-transporte antes do turno',
      'Igor Campos · dom., 24/01, 11h às 19h · R$ 10,00 estimado (ida e volta de ônibus, pela declaração de vale da admissão).', 'sem o valor da condução na ficha', 'Marcar como creditado',
      'Ana Lima · ter., 19/01/2027 · 10h às 19h', 'Atendente de salão · dia de 8 h · bruto R$ 557,41 · líquido R$ 515,60', 'Para conferir', 'Conferida · falta pagar', 'turno desmarcado sem justo motivo · multa de R$ 308,57',
      'Paga · a Ana tem uma dúvida', 'Paga · recibo não saiu', 'Recibo confirmado', 'Marcação faltando', 'Auxiliar de cozinha · falta a saída de dom., 17/01: a conta espera a marcação', 'Esperando o ponto', 'Ver a convocação',
      'Nada sai por estimativa: sem marcação, não há conta.',
    ], 8000);
    ok(r.ok, `${w}: a lista com o vale, as situações e cada linha (falta: ${r.faltam.join(' | ')})`);
    const fichas = await page.locator('[role="group"][aria-label="Situação"] button').allTextContents();
    ok(fichas.join('|') === 'Todas 7|Esperando o ponto 1|Marcação faltando 1|Para conferir 1|Conferida 1|Paga 2|Recibo confirmado 1', `${w}: "Todas" e as 6 situações com a contagem do servidor (${fichas.join(' | ')})`);
    ok(S.pedidos.includes('GET /contas-do-dia?periodo=este_mes'), `${w}: a lista pede "este mês" (${pedidosDe(S, '/contas-do-dia').join(' | ')})`);
    ok((await page.locator('#conta-busca').getAttribute('placeholder')) === 'Buscar pessoa', `${w}: a busca diz "Buscar pessoa"`);
    await medirAberto(page, w, 'a lista com o vale a creditar', 'main', 'lista');

    // o vale: com a estimativa vai o valor que a faixa mostra; sem ela, a tela pede o valor
    await page.getByRole('button', { name: 'Marcar como creditado: Igor Campos, dom., 24/01', exact: true }).click();
    r = await chega(main, ['Vale-transporte creditado', 'R$ 10,00 no cartão de transporte, marcado por Paula Nunes em qua., 20/01, 10h50.'], 6000);
    ok(r.ok && S.corposVale[0]?.id === 'ct4' && S.corposVale[0]?.corpo === '{"valorCentavos":1000}', `${w}: "Marcar como creditado" grava o valor mostrado (${JSON.stringify(S.corposVale)})`);
    const marcarAna = page.getByRole('button', { name: 'Marcar como creditado: Ana Lima, seg., 25/01', exact: true });
    await marcarAna.click();
    ok((await page.getByLabel('Valor creditado (R$)').count()) === 1 && S.corposVale.length === 1, `${w}: sem a estimativa, o botão abre o campo do valor e não grava`);
    await page.getByLabel('Valor creditado (R$)').fill('250');
    await marcarAna.click();
    r = await chega(main, ['Informe o valor creditado, de R$ 0,01 a R$ 200,00.'], 3000);
    ok(r.ok && S.corposVale.length === 1, `${w}: o valor fora da faixa não vai ao servidor`);
    await medirAberto(page, w, 'o vale pedindo o valor, com o erro', 'main', 'vale-valor');
    await page.getByLabel('Valor creditado (R$)').fill('12,50');
    await marcarAna.click();
    r = await chega(main, ['R$ 12,50 no cartão de transporte'], 6000);
    ok(r.ok && S.corposVale[1]?.corpo === '{"valorCentavos":1250}' && !r.t.includes('Creditar o vale-transporte'), `${w}: o valor digitado vai em centavos (${JSON.stringify(S.corposVale[1])})`);
    await medirAberto(page, w, 'a lista com os vales creditados', 'main', 'lista-creditado');

    // a marcação que falta (o Igor)
    await abrirLinha(page, 'Igor Campos · sáb., 16/01/2027 · 19h às 3h');
    let g = dlg(page, 'Igor Campos · sáb., 16/01/2027');
    await confere(page, w, g, 'marcação faltando', [
      'Marcação faltando', 'O turno e as marcações do ponto', 'Auxiliar de cozinha · intermitente', '19h02', 'volta do intervalo', 'saída: falta', 'Falta a saída de dom., 17/01', 'Incluir marcação',
      'O aviso "Ponto esquecido" do Mister já foi ao gerente.', 'fica a confirmar com a contabilidade.', 'Sem recibo por enquanto', 'A conta espera a saída de dom., 17/01.',
    ], 'gaveta-falta');
    ok((await g.getByRole('link', { name: 'Abrir o Gerenciamento de ponto' }).getAttribute('href')) === '/pessoas', `${w}: "Abrir o Gerenciamento de ponto" leva a /pessoas`);
    await escFecha(page, w, g, titulo, 'a gaveta da marcação faltando');

    // a noite, com o recibo confirmado: "Por que o INSS…" aberto e a correção por cima
    await abrirLinha(page, 'Ana Lima · sáb., 16/01/2027 · 19h às 3h');
    g = dlg(page, 'Ana Lima · sáb., 16/01/2027');
    await chega(g, ['Recibo confirmado']);
    const porQue = g.locator('summary');
    ok((await porQue.getAttribute('aria-expanded')) === 'false', `${w}: "Por que o INSS…" nasce fechado (aria-expanded)`);
    await porQue.click();
    ok(await esperar(async () => (await porQue.getAttribute('aria-expanded')) === 'true'), `${w}: "Por que o INSS…" aberto diz aria-expanded`);
    await confere(page, w, g, 'a noite com o recibo confirmado', [
      '3h00', 'saída · dom., 17/01', '7 h de relógio: 2 h de dia (19h às 21h) e 5 h de noite (22h às 3h).', 'atenção:', 'As horas da noite da Secullum (4 h) não batem', 'A hora da noite tem 52 min 30 s', '20% de R$ 285,71 (as horas pagas da noite)', 'R$ 617,13', '−R$ 46,28', 'R$ 570,85',
      'Já retido no mês', 'R$ 0,00', 'devolve 0,01', 'desconta 9,11', 'R$ 42,58', 'se a Ana complementar', 'R$ 5,00 no cartão de transporte da Ana', 'Por hora de relógio (7 h)', 'R$ 95,21, 1,9 vez a hora de R$ 50,00', 'Simples Nacional',
      'As marcações mudaram depois do pagamento', 'A Ana confirmou o recibo', 'A conta está fechada.', 'Recibo da conta do dia', 'Ana Lima · CPF ***.527.093-**', 'a confirmar', '✓ Confirmado pela Ana em 17/01, 11h20', 'Pago num domingo', 'Paga e confirmada em dom., 17/01.',
    ], 'gaveta-noite');
    ok((await g.getByRole('button', { name: 'Mandar de novo', exact: true }).count()) === 0, `${w}: com o recibo confirmado não há "Mandar de novo"`);
    await g.getByRole('button', { name: 'Corrigir o lançamento', exact: true }).click();
    const dc = dlg(page, 'Corrigir o lançamento');
    await confere(page, w, dc, 'o diálogo de corrigir', ['O lançamento de dom., 17/01, 10h05 fica no histórico; a correção vale daqui em diante e o recibo sai de novo.', 'Quando a loja pagou', 'Comprovante do Pix (PDF ou foto)', 'Motivo da correção', 'Voltar', 'Corrigir e mandar o recibo'], 'dialogo-corrigir');
    ok((await dc.locator('#conta-corrigir-pago-em').inputValue()) === '2027-01-17T10:05', `${w}: a correção parte da hora lançada`);
    await escFecha(page, w, dc, g, 'o diálogo de corrigir');
    await escFecha(page, w, g, titulo, 'a gaveta da noite');

    // a conta do dia: conferir → lançar → paga
    await abrirLinha(page, `${DIA_DA_ANA} · 10h às 19h`);
    g = dlg(page, DIA_DA_ANA);
    await confere(page, w, g, 'para conferir', [
      'Para conferir', '10h às 19h, intervalo das 14h às 15h · aceita em qui., 14/01', '10h00', '8 h trabalhadas: das 10h às 14h e das 15h às 19h.', '8 h × R$ 50,00', 'nenhuma hora entre 22h e 5h', 'R$ 557,41', '−R$ 41,81', 'R$ 515,60', 'R$ 44,59',
      'Bruto de janeiro: 16/01 + 19/01 (R$ 617,13 + R$ 557,41)', 'R$ 1.174,54', 'Já retido em 16/01', 'O custo para a loja', 'Confira as marcações e as parcelas. Marcação errada se corrige em Pessoas › Gerenciamento de ponto, e a conta se refaz.', 'Prévia: o recibo sai quando o pagamento for lançado.', 'Conferir não paga: libera o lançamento.',
    ], 'gaveta-conferir');
    await g.getByRole('button', { name: 'Conferir a conta', exact: true }).click();
    await confere(page, w, g, 'conferida', ['Conta conferida', 'Por Paula Nunes, em qua., 20/01, 10h15. Falta pagar o líquido de R$ 515,60.', 'Falta lançar o pagamento.'], null);
    ok(S.corposConferir.length === 1 && S.corposConferir[0] === JSON.stringify({ versaoVista: V1 }), `${w}: o conferir manda só a versão vista (${S.corposConferir.join(' | ')})`);
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    ok(await esperar(() => page.evaluate(() => document.activeElement?.id === 'conta-pago-em')), `${w}: o formulário abre com o foco em "Quando a loja pagou"`);
    const agora = await g.locator('#conta-pago-em').inputValue();
    ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(agora) && Math.abs(Date.parse(`${agora}:00-03:00`) - Date.now()) < 180_000, `${w}: o campo nasce com o agora da loja (${agora})`);
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    r = await chega(g, ['Anexe o comprovante do Pix (PDF ou foto).'], 3000);
    ok(r.ok && pedidosDe(S, 'previa-do-pagamento').length === 0, `${w}: sem o comprovante, nada vai ao servidor`);
    await g.locator('#conta-pago-em').fill('2027-01-20T10:30');
    await g.locator('#conta-comprovante').setInputFiles({ name: 'planilha.csv', mimeType: 'text/csv', buffer: Buffer.from('a;b') });
    r = await chega(g, ['O comprovante precisa ser PDF ou foto (JPG, PNG ou WebP).'], 3000);
    ok(r.ok, `${w}: o arquivo de outro tipo é recusado na escolha`);
    await g.locator('#conta-comprovante').setInputFiles(PDF);
    await confere(page, w, g, 'o formulário do pagamento', [
      'O Pix pelo Regem nasce desligado.', 'Para', 'Chave Pix', 'ana***@***.com, a chave da própria Ana, da admissão', 'R$ 515,60, o líquido', 'Quando a loja pagou', 'Comprovante do Pix (PDF ou foto)', '✓ comprovante-do-pix.pdf', 'O Regem guarda os dois juntos.', 'O recibo sai quando o pagamento for lançado.', 'Voltar',
    ], 'gaveta-formulario');
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    const dl = alerta(page, 'Lançar o pagamento de R$ 515,60?');
    await confere(page, w, dl, 'o diálogo de lançar', [
      'Pago à Ana Lima no Pix, à chave ana***@***.com, em qua., 20/01, às 10h30, com o comprovante. O recibo vai agora ao WhatsApp dela, com o link para confirmar, e não volta atrás.', 'Lançamento errado se corrige com outro lançamento, que fica no histórico; nada se apaga.', 'Voltar', 'Lançar e mandar o recibo',
    ], 'dialogo-lancar');
    ok(pedidosDe(S, 'previa-do-pagamento').join() === 'GET /contas-do-dia/ct1/previa-do-pagamento?pagoEm=2027-01-20T10%3A30', `${w}: a prévia leva a hora digitada (${pedidosDe(S, 'previa').join(' | ')})`);
    await escFecha(page, w, dl, g, 'o diálogo de lançar');
    ok((await formularios(page)).length === 0, `${w}: fechar o diálogo não lança nada`);
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    await dl.getByRole('button', { name: 'Lançar e mandar o recibo', exact: true }).click();
    await dl.waitFor({ state: 'hidden', timeout: 6000 }).catch(() => null);
    await confere(page, w, g, 'paga', ['Pagamento lançado e recibo mandado', 'R$ 515,60 no Pix, pago às 10h30.', 'Pago por Pix em qua., 20/01/2027, às 10h30', 'Recibo em PDF mandado no WhatsApp da Ana', 'O recibo de ter., 19/01, em PDF.', 'Mandar de novo', 'Baixar o recibo (PDF)', 'Corrigir o lançamento'], 'gaveta-paga');
    const [f] = await formularios(page);
    ok(f?.campos.map(([k]) => k).join() === 'arquivo,chave,pagoEm,liquidoVistoCentavos,versaoVista,marcaDoMesVista' && UUID.test(conta(f.campos, 'chave')) && conta(f.campos, 'arquivo') === 'arquivo:comprovante-do-pix.pdf:application/pdf' && conta(f.campos, 'pagoEm') === '2027-01-20T10:30' && conta(f.campos, 'liquidoVistoCentavos') === '51560' && conta(f.campos, 'versaoVista') === V1 && conta(f.campos, 'marcaDoMesVista') === MARCA,
      `${w}: o lançamento leva exatamente os 6 campos (${JSON.stringify(f?.campos)})`);
    await escFecha(page, w, g, titulo, 'a gaveta da conta paga');

    // a dúvida da pessoa e a resposta
    await abrirLinha(page, 'Ana Lima · seg., 18/01/2027 · 10h às 19h');
    g = dlg(page, DIA_DA_ANA);
    await confere(page, w, g, 'a dúvida', ['Dúvida da Ana', 'A Ana tem uma dúvida', '"Por que o INSS de hoje é diferente do de sábado?" · qua., 20/01, 10h52, pelo link.', 'A resposta vai pelo WhatsApp da loja e fica no histórico da conta. O recibo continua pago.'], 'gaveta-duvida');
    await g.getByRole('button', { name: 'Responder no WhatsApp', exact: true }).click();
    const dr = dlg(page, 'Responder à Ana no WhatsApp');
    await confere(page, w, dr, 'o diálogo de responder', ['"Por que o INSS de hoje é diferente do de sábado?"', 'Resposta', 'Voltar', 'Mandar a resposta'], 'dialogo-responder');
    ok(await dr.getByRole('button', { name: 'Mandar a resposta', exact: true }).isDisabled(), `${w}: sem a resposta escrita, o botão fica desligado`);
    await dr.locator('#conta-resposta').fill('O INSS soma o mês inteiro.');
    await dr.getByRole('button', { name: 'Mandar a resposta', exact: true }).click();
    await confere(page, w, dr, 'a resposta mandada', ['Resposta mandada no WhatsApp da Ana', 'Ela ficou no histórico da conta.'], null);
    ok(S.corposResponder[0] === JSON.stringify({ duvidaVistaId: D_ANA, texto: 'O INSS soma o mês inteiro.' }), `${w}: a resposta leva a dúvida vista e o texto (${S.corposResponder.join(' | ')})`);
    await escFecha(page, w, dr, g, 'o diálogo da resposta');
    r = await chega(g, ['A Ana teve uma dúvida', 'Resposta de Paula Nunes, qua., 20/01, 11h10: O INSS soma o mês inteiro.'], 6000);
    ok(r.ok && (await g.getByRole('button', { name: 'Responder no WhatsApp', exact: true }).count()) === 0, `${w}: respondida, a conta relida mostra a resposta (falta: ${r.faltam.join(' | ')})`);
    await escFecha(page, w, g, titulo, 'a gaveta da dúvida');

    // a multa do turno desmarcado
    await abrirLinha(page, 'Priscila Prado · sáb., 23/01/2027 · 19h às 3h');
    g = dlg(page, 'Priscila Prado · sáb., 23/01/2027');
    await confere(page, w, g, 'a multa', ['A multa do turno desmarcado', 'R$ 308,57, a pagar até sex., 19/02.', '50% de R$ 617,13, a conta do turno', 'Recibo da multa do turno desmarcado', 'Lançar o pagamento'], 'gaveta-multa');
    ok(!/O INSS pelo acumulado|Vale-transporte|O custo para a loja/.test((await g.textContent()) ?? ''), `${w}: a multa não mostra o INSS, o vale nem o custo`);
    await escFecha(page, w, g, titulo, 'a gaveta da multa');

    ok(S.recusas === 0 && erros.length === 0, `${w}: sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 2. O dinheiro: o que muda no meio e a chave da tentativa ════════════════════════════════════════════════════════
  for (const w of [320, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, undefined, { inicio: { conferirMudou: true } });
    await abrirLinha(page, `${DIA_DA_ANA} · 10h às 19h`);
    let g = dlg(page, DIA_DA_ANA);
    await g.getByRole('button', { name: 'Conferir a conta', exact: true }).click();
    let r = await chega(g, [FRASE_MUDOU], 6000);
    const leituras = () => pedidosDe(S, 'GET /contas-do-dia/ct1').length;
    ok(r.ok && (await esperar(() => leituras() === 2)), `conta mudou ${w}: a frase fica na gaveta e a conta se relê (${leituras()} leituras)`);
    await medirAberto(page, w, 'a conta que mudou', '[role="dialog"]', 'conta-mudou', g);
    await g.getByRole('button', { name: 'Conferir a conta', exact: true }).click();
    ok(await esperar(() => S.corposConferir.length === 2) && S.corposConferir[1] === JSON.stringify({ versaoVista: V2 }), `conta mudou ${w}: o 2º conferir leva a versão relida (${S.corposConferir.length})`);
    await chega(g, ['Conta conferida']);
    await page.keyboard.press('Escape');

    // a chave: a resposta que não chega reenvia a mesma; o INSS que mudou não a troca; outro arquivo, sim
    S.ir = true;
    S.previa = { ...PREVIA, ir: IR_A_CONFIRMAR };
    S.pagarResponde = ['caiu', 'inss', 'grande'];
    g = await abrirFormulario(page);
    r = await chega(g, ['Confira a chave Pix', 'A chave ainda não foi conferida na admissão.', 'O bruto de janeiro, contando o 13º, as férias e o 1/3, passa de R$ 5.000,00'], 4000);
    ok(r.ok, `pagamento ${w}: o formulário avisa da chave não conferida e do imposto de renda (falta: ${r.faltam.join(' | ')})`);
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    let dl = alerta(page, 'Lançar o pagamento de R$ 515,60?');
    r = await chega(dl, ['Imposto de renda: a contabilidade confirma', 'O líquido sai sem a retenção; se houver imposto, ela acerta no fechamento do mês.'], 5000);
    ok(r.ok, `pagamento ${w}: o diálogo avisa do imposto de renda`);
    await dl.getByRole('button', { name: 'Lançar e mandar o recibo', exact: true }).click();
    r = await chega(dl, ['Sem conexão com o servidor.'], 5000);
    ok(r.ok, `pagamento ${w}: a resposta que não chega fica dita no diálogo`);
    await dl.getByRole('button', { name: 'Lançar e mandar o recibo', exact: true }).click();
    dl = alerta(page, 'Lançar o pagamento de R$ 513,94?');
    await dl.waitFor({ state: 'visible', timeout: 5000 }).catch(() => null);
    r = await chega(dl, [FRASE_DO_INSS], 5000);
    ok(r.ok, `pagamento ${w}: o INSS que mudou troca o líquido do diálogo e diz por quê`);
    await medirAberto(page, w, 'o diálogo com o líquido novo', '[role="alertdialog"]', 'dialogo-inss-mudou', dl);
    await dl.getByRole('button', { name: 'Lançar e mandar o recibo', exact: true }).click();
    r = await chega(dl, ['O arquivo passa de 5 MB. Mande o comprovante em PDF ou uma foto menor.'], 5000);
    ok(r.ok, `pagamento ${w}: o 413 mostra a frase do servidor`);
    await dl.getByRole('button', { name: 'Voltar', exact: true }).click();
    await g.locator('#conta-comprovante').setInputFiles(FOTO);
    S.recibo = NAO_SAIU;
    S.previa = PREVIA_NOVA;
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    dl = alerta(page, 'Lançar o pagamento de R$ 513,94?');
    r = await chega(dl, ['O líquido é R$ 513,94, e não R$ 515,60', 'O INSS segue o mês do pagamento (janeiro): R$ 43,47 nesta conta.'], 5000);
    ok(r.ok, `pagamento ${w}: o líquido que não é o da conta é dito antes de confirmar (falta: ${r.faltam.join(' | ')})`);
    await dl.getByRole('button', { name: 'Lançar e mandar o recibo', exact: true }).click();
    r = await chega(g, ['Pagamento lançado', 'O recibo não saiu pelo WhatsApp da loja: o modelo da mensagem ainda espera a aprovação da Meta', 'Mande pelo seu WhatsApp.', 'Mandar pelo meu WhatsApp'], 6000);
    ok(r.ok && !r.t.includes('recibo mandado') && (await g.getByRole('link', { name: 'Mandar pelo meu WhatsApp' }).getAttribute('href')) === WAME, `pagamento ${w}: o recibo que não saiu traz o motivo e o link do WhatsApp`);
    await medirAberto(page, w, 'paga, com o recibo que não saiu', '[role="dialog"]', 'gaveta-recibo-nao-saiu', g);
    const fs = await formularios(page);
    const chaves = fs.map((x) => conta(x.campos, 'chave'));
    ok(fs.length === 4 && chaves[0] === chaves[1] && chaves[1] === chaves[2] && chaves[3] !== chaves[2], `pagamento ${w}: a mesma chave até um campo mudar; com outro arquivo, outra chave (${chaves.map((x) => x?.slice(0, 8)).join(' · ')})`);
    ok(conta(fs[1].campos, 'marcaDoMesVista') === MARCA && conta(fs[2].campos, 'marcaDoMesVista') === MARCA_NOVA && conta(fs[2].campos, 'liquidoVistoCentavos') === '51394', `pagamento ${w}: depois do INSS novo, vão o líquido e a marca do mês novos`);
    S.recibo = ENVIADO;
    await g.getByRole('button', { name: 'Mandar de novo', exact: true }).click();
    ok(await esperar(() => S.corposReenviar.length === 1) && S.corposReenviar[0] === '{}', `pagamento ${w}: "Mandar de novo" manda {} (${S.corposReenviar.join(' | ')})`);
    ok(await esperar(async () => (await g.getByRole('link', { name: 'Mandar pelo meu WhatsApp' }).count()) === 0), `pagamento ${w}: mandado, o link do WhatsApp sai`);

    // a correção leva só o que mudou
    await g.getByRole('button', { name: 'Corrigir o lançamento', exact: true }).click();
    const dc = dlg(page, 'Corrigir o lançamento');
    const corrigir = dc.getByRole('button', { name: 'Corrigir e mandar o recibo', exact: true });
    await dc.locator('#conta-corrigir-motivo').fill('Hora errada no lançamento');
    ok(await corrigir.isDisabled(), `correção ${w}: só com o motivo, nada a corrigir`);
    await dc.locator('#conta-corrigir-pago-em').fill('2027-01-20T10:40');
    await corrigir.click();
    await dc.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => null);
    const fc = (await formularios(page))[4];
    ok(fc?.url.endsWith('/contas-do-dia/ct1/correcao') && fc.campos.map(([k]) => k).join() === 'chave,lancamentoVistoId,motivo,pagoEm' && conta(fc.campos, 'lancamentoVistoId') === L_ANA && conta(fc.campos, 'pagoEm') === '2027-01-20T10:40', `correção ${w}: só os campos que mudaram, com o lançamento visto (${JSON.stringify(fc?.campos)})`);
    ok(S.recusas === 0 && erros.length === 0, `pagamento ${w}: sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3. A conta que mudou com o diálogo aberto, a prévia que recusa, os arquivos e a releitura que falha ═════════════
  {
    const w = 375;
    const { ctx, page, erros, S } = await abrir(w, undefined, { inicio: { etapa: 'conferida', previaRecusa: 'A hora do pagamento está no futuro.' } });
    const g = await abrirFormulario(page);
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    let r = await chega(g, ['A hora do pagamento está no futuro.'], 5000);
    ok(r.ok && (await page.getByRole('alertdialog').count()) === 0, 'prévia recusada: a frase fica no formulário e o diálogo não abre');
    await medirAberto(page, w, 'o formulário com a recusa', '[role="dialog"]', 'formulario-recusa', g);
    S.previaRecusa = null;
    S.pagarResponde = ['mudou'];
    await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).click();
    S.etapa = 'para_conferir';
    await page.getByRole('alertdialog').getByRole('button', { name: 'Lançar e mandar o recibo', exact: true }).click();
    r = await chega(g, [FRASE_MUDOU, 'Conferir a conta'], 6000);
    ok(r.ok && (await page.getByRole('alertdialog').count()) === 0, 'conta mudou no lançamento: o diálogo fecha e a conta relida volta a "Para conferir"');
    ok(await esperar(() => naJanela(g.getByText(FRASE_MUDOU))), 'conta mudou no lançamento: a gaveta rola até a frase (quem lançava estava lá embaixo)');

    S.fonte = 'secullum';
    await page.keyboard.press('Escape');
    await abrirLinha(page, `${DIA_DA_ANA} · 10h às 19h`);
    r = await chega(g, ['Marcação errada se corrige na Secullum, e a conta se refaz.'], 5000);
    ok(r.ok && !r.t.includes('se corrige em Pessoas'), 'loja da Secullum: a marcação errada se corrige na Secullum, e não no Gerenciamento de ponto');

    // a releitura que falha guarda a conta e desliga as ações
    await g.locator('#conta-historico, #conta-recibo').last().scrollIntoViewIfNeeded();
    S.contaFalha = true;
    await g.getByRole('button', { name: 'Conferir a conta', exact: true }).click();
    r = await chega(g, ['Não deu para reler a conta: o que está na tela pode ter mudado.', 'R$ 557,41'], 6000);
    ok(r.ok && (await g.getByRole('button', { name: 'Conferir a conta', exact: true }).isDisabled()), 'releitura falha: a conta de antes fica na tela, com o aviso e as ações desligadas');
    ok(await esperar(() => naJanela(g.getByText('Não deu para reler a conta'))), 'releitura falha: a gaveta rola até o aviso');
    await medirAberto(page, w, 'a releitura que falhou', '[role="dialog"]', 'releitura-falha', g);
    S.contaFalha = false;
    await g.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(g, ['Conta conferida'], 6000);
    ok(r.ok && (await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).isEnabled()), 'releitura: "Tentar de novo" traz a conta de agora e religa as ações');
    await page.keyboard.press('Escape');

    // sem a chave Pix na admissão, o servidor recusa: o formulário diz por quê, e o botão nem liga
    S.semChave = true;
    await abrirFormulario(page);
    r = await chega(g, ['sem chave Pix na admissão', SEM_CHAVE], 5000);
    ok(r.ok && (await g.getByRole('button', { name: 'Lançar o pagamento', exact: true }).isDisabled()), `sem chave Pix: a frase do servidor e o lançamento desligado (falta: ${r.faltam.join(' | ')})`);
    await medirAberto(page, w, 'o formulário sem a chave Pix', '[role="dialog"]', null);
    S.semChave = false;
    await page.keyboard.press('Escape');

    // o campo "quando a loja pagou" nasce na hora da LOJA, que é a que o servidor confere: a de Manaus está uma hora atrás
    for (const [fuso, nome, deslocamento] of [[null, 'São Paulo', '-03:00'], ['America/Manaus', 'Manaus', '-04:00']]) {
      S.fuso = fuso;
      await abrirFormulario(page, null, true);
      const nasceu = await g.locator('#conta-pago-em').inputValue();
      ok(Math.abs(Date.parse(`${nasceu}:00${deslocamento}`) - Date.now()) < 180_000, `loja de ${nome}: o campo nasce com a hora de lá (${nasceu})`);
      await page.keyboard.press('Escape');
    }
    S.fuso = null;

    // o recibo e o comprovante descem com a sessão, com o nome pelo dia do turno
    await abrirLinha(page, 'Ana Lima · sáb., 16/01/2027 · 19h às 3h');
    const gn = dlg(page, 'Ana Lima · sáb., 16/01/2027');
    let desce = page.waitForEvent('download', { timeout: 6000 });
    await gn.getByRole('button', { name: 'Baixar o recibo (PDF)', exact: true }).click();
    const doRecibo = (await desce.catch(() => null))?.suggestedFilename();
    ok(doRecibo === 'recibo-16-01-2027.pdf', `recibo: o PDF desce com o nome do dia do turno (${doRecibo})`);
    desce = page.waitForEvent('download', { timeout: 6000 });
    await gn.getByRole('button', { name: 'Baixar o comprovante', exact: true }).click();
    const nome = (await desce.catch(() => null))?.suggestedFilename();
    ok(nome === 'comprovante-16-01-2027.png', `comprovante: o nome sai do dia do turno e do tipo do arquivo (${nome})`);
    ok(S.recusas === 0 && erros.length === 0, `blocos: sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 4. A lista: carregando, erro, vazio, os filtros e o vale que não se leu ═════════════════════════════════════════
  for (const w of [320, 768, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, undefined, { inicio: { listaFalha: true, listaLenta: true, valesFalham: true } });
    const main = page.locator('main');
    const esqueleto = await page.locator('main .animate-pulse').count();
    ok(esqueleto > 0 && !(await main.textContent()).includes('Nenhuma conta'), `lista ${w}: carregando mostra o esqueleto, nunca "nenhuma conta" (${esqueleto})`);
    S.listaLenta = false;
    let r = await chega(main, ['Não deu para ler as contas do dia.', 'Tentar de novo', 'Não deu para ler os vales-transporte dos turnos.'], 8000);
    ok(r.ok && (await page.locator('[role="group"][aria-label="Situação"]').count()) === 0 && !r.t.includes('Nenhuma conta'), `lista ${w}: a 1ª leitura que falha não mostra conta zero nem "nenhuma conta" (${umaLinha(r.t)})`);
    await medirAberto(page, w, 'a lista e o vale com erro', 'main', 'lista-erro');
    S.listaFalha = false;
    S.valesFalham = false;
    S.vales = false;
    await page.locator('[data-faixa-do-vale]').getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    await page.locator('section[aria-labelledby="contas-titulo"]').getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(main, ['7 contas no período', 'Para conferir'], 6000);
    ok(r.ok && (await page.locator('[data-faixa-do-vale]').count()) === 0, `lista ${w}: "Tentar de novo" lê as contas, e sem vale a creditar a faixa não aparece`);

    // a falha de passagem no MESMO filtro guarda a lista; noutro período, não
    S.listaFalha = true;
    const situacoes = page.locator('[role="group"][aria-label="Situação"]');
    await situacoes.getByRole('button', { name: /^Paga\b/ }).click();
    r = await chega(main, ['Não deu para ler as contas do dia.'], 6000);
    ok(r.ok && !r.t.includes('Igor Campos') && (await situacoes.count()) === 1, `lista ${w}: com outra situação, as linhas da anterior não ficam sob o filtro novo; a contagem do mesmo período fica`);
    await page.locator('#conta-periodo').selectOption('mes_passado');
    ok(await esperar(async () => (await situacoes.count()) === 0), `lista ${w}: com outro período, nem a contagem antiga fica`);
    S.listaFalha = false;
    await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(main, ['2 de 7 contas no período', 'Paga · recibo não saiu'], 6000);
    ok(r.ok && pedidosDe(S, 'periodo=mes_passado&situacao=paga').length >= 1, `lista ${w}: a situação e o período vão ao servidor (${umaLinha(r.t, 90)})`);
    await situacoes.getByRole('button', { name: /^Todas\b/ }).click();
    await page.fill('#conta-busca', 'igor');
    r = await chega(main, ['2 contas no período'], 6000);
    ok(r.ok && pedidosDe(S, 'busca=igor').length === 1, `lista ${w}: a busca vai ao servidor uma vez, depois da pausa (${pedidosDe(S, 'busca').join(' | ')})`);
    S.listaFalha = true;
    await page.fill('#conta-busca', '');
    await chega(main, ['Não deu para ler as contas do dia.'], 6000);
    S.listaFalha = false;
    S.listaVazia = true;
    await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(main, ['Nenhuma conta neste período', 'A conta nasce de cada convocação aceita e sai das marcações do ponto.'], 6000);
    ok(r.ok, `lista ${w}: vazia, com o texto do servidor (${umaLinha(r.t)})`);
    await medirAberto(page, w, 'a lista vazia', 'main', 'lista-vazia');
    ok(S.recusas === 0 && erros.length === 0, `lista ${w}: sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 5. As Convocações que levam à conta, "Ver a convocação", o endereço, o módulo e a permissão ═════════════════════
  for (const w of [320, 1280]) {
    const { ctx, page, erros } = await abrir(w, '/contratacao?parte=convocacoes', { espera: '#convocacoes-titulo' });
    let r = await chega(page.locator('main'), ['Trabalhadas', 'Trabalhada', 'trabalhou; a conta está em Contas do dia', 'Ver a conta do dia'], 8000);
    ok(r.ok, `convocações ${w}: a linha "Trabalhada" com "Ver a conta do dia" (falta: ${r.faltam.join(' | ')})`);
    await page.getByRole('button', { name: `Ver a conta do dia de ${DIA_DA_ANA} · 10h às 19h`, exact: true }).click();
    const g = dlg(page, DIA_DA_ANA);
    r = await chega(g, ['O turno e as marcações do ponto'], 8000);
    ok(r.ok && (await page.getByRole('button', { name: 'Contas do dia', exact: true }).getAttribute('aria-pressed')) === 'true', `convocações ${w}: "Ver a conta do dia" muda a parte com a conta aberta`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Convocações', exact: true }).click();
    await page.getByRole('button', { name: 'Contas do dia', exact: true }).click();
    await chega(page.locator('main'), ['7 contas no período']);
    ok((await page.getByRole('dialog').count()) === 0, `convocações ${w}: voltar à parte não reabre a conta`);
    await page.getByRole('button', { name: 'Convocações', exact: true }).click();
    await page.getByRole('button', { name: /^Desmarcar Priscila Prado/ }).click();
    const dd = alerta(page, 'Desmarcar o turno aceito?');
    await dd.locator('#desmarcar-motivo').selectOption('movimento_menor');
    await dd.getByRole('button', { name: /^Não tem justo motivo/ }).click();
    await dd.getByRole('button', { name: 'Desmarcar e registrar a multa', exact: true }).click();
    const feito = dlg(page, 'Turno desmarcado');
    await confere(page, w, feito, 'o turno desmarcado com a conta da multa', ['A multa entra na conta da Priscila para pagar em até 30 dias', 'R$ 308,57', 'Ver em Contas do dia', 'Fechar'], 'desmarcado-com-conta');
    await feito.getByRole('button', { name: 'Ver em Contas do dia', exact: true }).click();
    r = await chega(dlg(page, 'Priscila Prado · sáb., 23/01/2027'), ['A multa do turno desmarcado'], 8000);
    ok(r.ok, `convocações ${w}: "Ver em Contas do dia" abre a conta da multa`);
    ok(erros.length === 0, `convocações ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(1280, '/contratacao?parte=contas&conta=ct2');
    const g = dlg(page, 'Ana Lima · sáb., 16/01/2027');
    ok((await chega(g, ['A hora da noite tem 52 min 30 s'], 8000)).ok, 'endereço: `?parte=contas&conta=` abre a conta');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Ver a convocação de Igor Campos/ }).click();
    ok((await chega(dlg(page, 'Igor Campos · sáb., 23/01/2027 · 19h às 3h'), ['O turno', 'Paula Nunes'], 8000)).ok, '"Ver a convocação" abre a gaveta da convocação por cima da lista');
    ok(erros.length === 0, `endereço: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(375, '/contratacao?parte=contas&conta=sumiu');
    const r = await chega(page.getByRole('dialog'), ['Esta conta não abre aqui', 'Conta não encontrada.'], 8000);
    ok(r.ok, `conta que não existe: a gaveta diz, sem "Tentar de novo" (${umaLinha(r.t)})`);
    ok(erros.length === 0, `conta que não existe: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(375, undefined, { modulos: { contratacao: false }, espera: 'main' });
    const r = await chega(page.locator('main'), ['A conta do dia pelo Regem está desligada nesta empresa.'], 8000);
    ok(r.ok && pedidosDe(S, '/contas-do-dia').length === 0, `módulo desligado: a parte diz que está desligada e não pede a lista (${umaLinha(r.t)})`);
    ok(erros.length === 0, `módulo desligado: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(1280, undefined, { token: GERENTE_SEM, espera: 'main' });
    const r = await chega(page.locator('main'), ['Esta área é só do presidente e do gerente'], 8000);
    ok(r.ok && pedidosDe(S, '/contas-do-dia').length === 0, `gerente sem "Admissões": o cartão, sem pedir as contas (${umaLinha(r.t)})`);
    ok(erros.length === 0, `gerente sem "Admissões": sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
