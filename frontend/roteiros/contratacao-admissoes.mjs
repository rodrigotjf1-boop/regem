// Roteiro de tela da CONTRATAÇÃO, frente 2 — Pessoas › Contratação (Admissões e Ajustes), o "Contratar" com o vínculo na
// ficha do candidato e a marca "Menor de 18" / "Em admissão" na Escala (protótipo `mockups/regem-contratacao-
// intermitente.html`, abas "Admissão", "Contrato e assinatura" e "eSocial"). A API simulada devolve os corpos no formato
// do servidor; os dados são de exemplo (a loja "Burger da Praça"), o CPF só mascarado, nenhum dado real.
//  • Em cada uma das 16 larguras, com o módulo "Contratação" ligado e o envio ao eSocial ligado: a lista de Admissões (as
//    situações com a contagem, o vínculo, a linha com "Menor de 18"), a gaveta da admissão (os 7 itens do que falta, as
//    faixas, o histórico) e, abertos POR CIMA dela, um de cada vez: "Conferir o documento", a gaveta do ASO, "Encerrar a
//    admissão", a gaveta do contrato (e por cima dela "Anexar o papel assinado" e "Cancelar o envelope"), "Enviar o
//    registro ao eSocial" e "Matrícula e data de início" — cada um medido aberto (V45) e o Esc fecha só o de cima
//    (ERR-275); a gaveta do link vencido com "Mandar um link novo" que não saiu e "Mandar pelo meu WhatsApp"; a parte
//    Ajustes com os grupos da assinatura e do eSocial e as duas gavetas do eSocial.
//  • Nas 16 larguras de novo, com o envio ao eSocial DESLIGADO: a gaveta com "Com a contabilidade" (o recibo à mão) e os
//    ajustes com "O que falta para ligar".
//  • O "Contratar" na ficha (16 larguras): a prévia ✓/✕, a hora de noite que se preenche, o corpo que vai e o cartão do
//    link mandado; num bloco, o link que não saiu com "Mandar pelo meu WhatsApp".
//  • A Escala (16 larguras): as marcas na grade da semana e na visão do dia, dentro da célula; a supervisão também vê; a
//    leitura das marcas que falha avisa e "Tentar de novo" as traz.
//  • Os estados: lista vazia, "Nenhum link vencido", erro com "Tentar de novo", filtros que vão ao servidor, módulo com
//    erro, módulo desligado e a supervisão (sem pedir a lista), a admissão pronta.
// Nenhuma resposta 401/429 (V47); nenhum erro de página.
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { candidatos: { ver: true, editar: true }, admissoes: { ver: true, editar: true } } });
// A supervisão sem "Candidatos" nem "Admissões": a Contratação mostra só o cartão; a Escala, as marcas.
const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', perm: { escalas: { ver: true } } });
const FOTOS = [320, 375, 768, 1920];
const agoraMenos = (min) => new Date(Date.now() - min * 60000).toISOString();
const daquiA = (min) => new Date(Date.now() + min * 60000).toISOString();
const diaISO = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const somarDias = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const HOJE = diaISO(new Date());

// ── a lista (`LinhaDaAdmissao`, `lib/api-admissao.ts`) ──────────────────────────────────────────────────────────────
const LINHAS = [
  {
    id: 'a1', nome: 'Fernanda Exemplo', funcao: 'Atendimento (salão)', vinculo: 'intermitente', horaDiaCentavos: 1250, horaNoiteCentavos: 1500,
    salarioMesCentavos: null, menor18: true, situacao: 'em_andamento', prontaEm: null, contratadaEm: agoraMenos(26 * 60), faltam: 6, total: 7,
    proximo: 'Documento com foto', linkVencido: false,
  },
  {
    id: 'a2', nome: 'Joana Exemplo da Silva Albuquerque', funcao: 'Cozinha', vinculo: 'clt_12x36', horaDiaCentavos: null, horaNoiteCentavos: null,
    salarioMesCentavos: 185000, menor18: false, situacao: 'em_andamento', prontaEm: null, contratadaEm: agoraMenos(9 * 24 * 60), faltam: 6, total: 6,
    proximo: 'Dados do eSocial', linkVencido: true,
  },
  {
    id: 'a3', nome: 'Rafael Exemplo', funcao: 'Chapeiro', vinculo: 'clt_5x2', horaDiaCentavos: null, horaNoiteCentavos: null, salarioMesCentavos: 210000,
    menor18: false, situacao: 'pronta', prontaEm: agoraMenos(2 * 24 * 60), contratadaEm: agoraMenos(12 * 24 * 60), faltam: 0, total: 6, proximo: null,
    linkVencido: false,
  },
];
function listaDoServidor(situacao, vinculo) {
  const daSituacao = (l) =>
    situacao === 'faltam' ? l.situacao === 'em_andamento' : situacao === 'prontas' ? l.situacao === 'pronta' : situacao === 'vencido' ? l.linkVencido : true;
  return {
    itens: LINHAS.filter((l) => daSituacao(l) && (!vinculo || l.vinculo === vinculo)),
    contagem: { todas: 3, faltam: 2, prontas: 1, vencido: 1 },
  };
}

// ── as gavetas (`GavetaDaAdmissao`): os itens com os textos do servidor (`admissao/comum/itens-da-admissao.ts`) ─────
const item = (codigo, titulo, estado, detalhe) => ({ codigo, titulo, estado, detalhe });
const T = {
  dados: 'Dados do eSocial',
  documento: 'Documento com foto',
  pix: 'Chave Pix conferida',
  aso: 'Exame admissional (ASO) "apto"',
  contrato: 'Contrato assinado',
  esocial: 'Registro no eSocial, com o recibo',
  vt: 'Declaração do vale-transporte',
};
const GAVETA = {
  a1: {
    id: 'a1', nome: 'Fernanda Exemplo', vinculo: 'intermitente', funcao: 'Atendimento (salão)', horaDiaCentavos: 1250, horaNoiteCentavos: 1500,
    salarioMesCentavos: null, cpfMascarado: '***.456.789-**', contratadaEm: agoraMenos(26 * 60), contratadaPorNome: 'Rafael Exemplo', situacao: 'em_andamento',
    prontaEm: null, menor18: true, vagaPede18: false,
    conta: {
      itens: [
        item('dados', T.dados, 'feito', 'Recebidos pelo link em 17/12, às 19:40.'),
        item('documento', T.documento, 'falta', 'Chegaram 2 fotos. Confira se o rosto e o nome batem.'),
        item('pix', T.pix, 'falta', 'Informada. Confira no app do banco da loja, antes de confirmar qualquer Pix: o nome e os 6 dígitos visíveis do CPF têm de ser os da pessoa.'),
        item('aso', T.aso, 'trava', 'Marque o exame numa clínica; a loja paga. Sem "apto", o 1º turno não sai.'),
        item('contrato', T.contrato, 'trava', 'Impresso. Falta anexar a cópia assinada.'),
        item('esocial', T.esocial, 'espera', 'Falta conferir o documento e a chave. Prazo: até a véspera do 1º turno.'),
        item('vt', T.vt, 'falta', 'Fernanda quer o vale: ônibus. A declaração vai no envelope; o crédito sai no cartão de transporte antes de cada turno, nunca no Pix.'),
      ],
      total: 7, faltam: 6, pronta: false, bloqueio: null, proximo: 'Documento com foto', linkVencido: false,
    },
    pixMascarado: '(21) 9****-1234',
    documentos: [
      { id: 'd1', tipo: 'doc_frente', mime: 'image/jpeg', bytes: 182000, enviadoEm: agoraMenos(25 * 60) },
      { id: 'd2', tipo: 'doc_verso', mime: 'image/jpeg', bytes: 175000, enviadoEm: agoraMenos(25 * 60) },
    ],
    termoImagemPedido: true,
    vt: { quer: true, meios: ['ônibus'] },
    link: { venceEm: daquiA(5 * 24 * 60), enviadoEm: agoraMenos(26 * 60), envio: 'enviado', abertoEm: agoraMenos(25 * 60) },
    eventos: [
      { em: agoraMenos(26 * 60), texto: 'Contratada no intermitente por Rafael Exemplo.' },
      { em: agoraMenos(26 * 60), texto: 'Link seguro mandado ao WhatsApp.' },
      { em: agoraMenos(25 * 60), texto: 'Dados, documento e chave Pix recebidos pelo link.' },
      { em: agoraMenos(20 * 60), texto: 'Envelope do contrato impresso por Rafael Exemplo.' },
    ],
    encerrada: null,
  },
  a2: {
    id: 'a2', nome: 'Joana Exemplo da Silva Albuquerque', vinculo: 'clt_12x36', funcao: 'Cozinha', horaDiaCentavos: null, horaNoiteCentavos: null,
    salarioMesCentavos: 185000, cpfMascarado: null, contratadaEm: agoraMenos(9 * 24 * 60), contratadaPorNome: 'Rafael Exemplo', situacao: 'em_andamento',
    prontaEm: null, menor18: false, vagaPede18: false,
    conta: {
      itens: [
        item('dados', T.dados, 'trava', 'O link venceu em 15/12 sem resposta. Nada anda sem os dados.'),
        item('documento', T.documento, 'espera', 'Vem pelo mesmo link: RG ou CNH (a carteira de motorista), frente e verso.'),
        item('aso', T.aso, 'trava', 'Marque o exame numa clínica; a loja paga. Sem "apto", o 1º turno não sai.'),
        item('contrato', T.contrato, 'espera', 'Sai quando os dados chegarem: ele leva o CPF e o endereço.'),
        item('esocial', T.esocial, 'espera', 'Depois dos dados conferidos. Prazo: até a véspera do 1º turno.'),
        item('vt', T.vt, 'espera', 'Vai no envelope do contrato.'),
      ],
      total: 6, faltam: 6, pronta: false, bloqueio: null, proximo: 'Dados do eSocial', linkVencido: true,
    },
    pixMascarado: null,
    documentos: [],
    termoImagemPedido: null,
    vt: { quer: null, meios: [] },
    link: { venceEm: agoraMenos(3 * 24 * 60), enviadoEm: agoraMenos(9 * 24 * 60), envio: 'enviado', abertoEm: null },
    eventos: [
      { em: agoraMenos(9 * 24 * 60), texto: 'Contratada na CLT 12x36 por Rafael Exemplo.' },
      { em: agoraMenos(3 * 24 * 60), texto: 'O link venceu sem resposta.' },
    ],
    encerrada: null,
  },
  a3: {
    id: 'a3', nome: 'Rafael Exemplo', vinculo: 'clt_5x2', funcao: 'Chapeiro', horaDiaCentavos: null, horaNoiteCentavos: null, salarioMesCentavos: 210000,
    cpfMascarado: '***.111.222-**', contratadaEm: agoraMenos(12 * 24 * 60), contratadaPorNome: 'Marina Exemplo', situacao: 'pronta', prontaEm: agoraMenos(2 * 24 * 60),
    menor18: false, vagaPede18: false,
    conta: {
      itens: [
        item('dados', T.dados, 'feito', 'Recebidos pelo link em 07/12, às 10:15.'),
        item('documento', T.documento, 'feito', 'Conferido em 07/12.'),
        item('aso', T.aso, 'feito', '"Apto" em 09/12.'),
        item('contrato', T.contrato, 'feito', 'Assinado no papel e anexado em 10/12.'),
        item('esocial', T.esocial, 'feito', 'Aceito pelo eSocial em 15/12.'),
        item('vt', T.vt, 'feito', 'Não quis o vale-transporte.'),
      ],
      total: 6, faltam: 0, pronta: true, bloqueio: null, proximo: null, linkVencido: false,
    },
    pixMascarado: null,
    documentos: [{ id: 'd3', tipo: 'doc_frente', mime: 'application/pdf', bytes: 220000, enviadoEm: agoraMenos(11 * 24 * 60) }],
    termoImagemPedido: false,
    vt: { quer: false, meios: [] },
    link: { venceEm: agoraMenos(5 * 24 * 60), enviadoEm: agoraMenos(12 * 24 * 60), envio: 'enviado', abertoEm: agoraMenos(11 * 24 * 60) },
    eventos: [{ em: agoraMenos(2 * 24 * 60), texto: 'Pronto para trabalhar: a lista do que falta está completa.' }],
    encerrada: null,
  },
};

// ── o contrato (`GavetaDoContrato`, `lib/api-contrato.ts`) ───────────────────────────────────────────────────────────
const envelope = (id, situacao, extra = {}) => ({
  id, tipo: 'admissao', modelo: 'intermitente', modo: 'papel', situacao, versaoTexto: '2026-12-01', conteudoSha256: 'e3b0c442'.padEnd(64, '0'),
  criadoEm: agoraMenos(21 * 60),
  resumo: [
    { codigo: 'contrato', titulo: 'Contrato de trabalho intermitente', detalhe: 'Atendimento (salão) · hora de dia R$ 12,50 · hora de noite R$ 15,00 · convocar e responder pelo WhatsApp' },
    { codigo: 'vt', titulo: 'Declaração do vale-transporte', detalhe: 'Quer o vale: ônibus.' },
    { codigo: 'regras', titulo: 'Regulamento interno da loja', detalhe: 'O regulamento da loja Centro, versão de 01/12/2026, com o compromisso de cumprir.' },
    { codigo: 'uniforme', titulo: 'Termo de entrega e responsabilidade do uniforme', detalhe: 'Blusa personalizada, 2; Touca personalizada, 1. Prazo de uso de 6 meses. A ficha de entregas vai junto.' },
  ],
  assinante: { id: 'p1', nome: 'Rafael Exemplo' }, impressoEm: agoraMenos(20 * 60), impressoPorNome: 'Rafael Exemplo', anexadoEm: null, anexadoPorNome: null,
  enviadoEm: null, venceEm: null, lembreteEm: null, assinadoPessoaEm: null, assinadoLojaEm: null, assinadoEm: null, recusadoEm: null, abertoPelaPessoaEm: null,
  envioAoTrabalhador: null, pdfAoTrabalhador: null, souQuemAssina: true, linkLoja: null, temArquivo: false, pdfSha256: null,
  provas: { codigoPorWhatsapp: false, ipEHorarios: false, resumoDoPdf: false }, trilha: [], erro: null,
  ...extra,
});
const contrato = (id, extra) => ({
  admissaoId: id, situacaoDaAdmissao: GAVETA[id].situacao, vinculo: GAVETA[id].vinculo,
  pessoa: { nome: GAVETA[id].cpfMascarado ? GAVETA[id].nome : null, primeiroNome: GAVETA[id].nome.split(' ')[0] },
  assinaturaEletronica: false, ajusteLigado: false, contaDaDms: false, assinante: { id: 'p1', nome: 'Rafael Exemplo', papel: 'presidente' }, assinanteNaoVale: false,
  prazoDias: 7, termoPedido: false, faltaParaMontar: [], faltaParaOTermo: [], regrasDaLoja: { versao: '2026-12-01' }, uniformeDaLoja: true, envelopes: [],
  ...extra,
});
const CONTRATO = {
  a1: contrato('a1', { termoPedido: true, envelopes: [envelope('env1', 'impresso')] }),
  a2: contrato('a2', { faltaParaMontar: ['os dados da pessoa, que chegam pelo link seguro'] }),
  a3: contrato('a3', { envelopes: [envelope('env3', 'anexado', { anexadoEm: agoraMenos(8 * 24 * 60), anexadoPorNome: 'Marina Exemplo', temArquivo: true })] }),
};

// ── o eSocial (`EsocialDaAdmissaoResposta`, `lib/api-esocial.ts`; itens e resumo do `esocial-dados.ts`) ───────────────
const itemEsocial = (codigo, titulo, origem, falta = []) => ({ codigo, titulo, origem, pronto: falta.length === 0, falta });
// A régua do servidor (`esocial-dados.ts`, `faltasDoEvento` e `itensDoRegistro`): o registro preliminar (S-2190) já pede o
// CPF, o nascimento, a matrícula e a data de início; a admissão (S-2200) pede também o resto do link e o documento conferido.
// a1: com a matrícula, falta só o documento conferido (o S-2190 pode ir); a2: o link venceu, faltam os dados e a matrícula.
function esocialDe(id, envioLigado) {
  const g = GAVETA[id];
  const semDados = !g.cpfMascarado;
  const primeiro = g.nome.split(' ')[0];
  const matricula = id === 'a2' ? null : id === 'a1' ? '000123' : '000045';
  const falta2190 = [
    ...(semDados ? ['o CPF (do link seguro)', 'a data de nascimento (do link seguro)'] : []),
    ...(!matricula ? ['a matrícula (a contabilidade informa)'] : []),
    ...(semDados ? ['a data de início (a do contrato)'] : []),
  ];
  const falta2200 = [
    ...falta2190,
    ...(semDados ? [`os outros dados da admissão, como o endereço (${primeiro} ainda não terminou o link seguro)`] : []),
    ...(id === 'a1' ? ['o documento com foto conferido'] : []),
  ];
  const itens = [
    itemEsocial('pessoa', 'Nome, CPF e nascimento', 'da página do link seguro', semDados ? ['o CPF', 'a data de nascimento'] : []),
    itemEsocial(
      'contrato',
      g.vinculo === 'intermitente' ? 'Função, CBO, valor da hora e data de início' : 'Função, CBO, salário e data de início',
      'da vaga, dos dados da contabilidade e do contrato',
      semDados ? ['a data de início (a do contrato)'] : [],
    ),
    itemEsocial('matricula', 'Matrícula', 'a contabilidade informa', matricula ? [] : ['a matrícula']),
    itemEsocial(
      'outros',
      'Os outros dados da admissão, como o endereço',
      semDados ? `${primeiro} ainda não terminou o link seguro. Só a admissão (S-2200) pede; o registro preliminar (S-2190), não.` : 'do link seguro e da conferência do documento',
      falta2200.filter((t) => !/CBO|valor da hora|salário do mês|data de início|nome do cargo|CNPJ|jornada|matrícula|o CPF|data de nascimento|nome civil/.test(t)),
    ),
  ];
  const aceito = id === 'a3'
    ? [{ id: 'e3', evento: 'S-2200', origem: 'contabilidade', ambiente: 'producao', situacao: 'aceito', recibo: '1.1.0000000000000000001', ocorrencias: null,
        temProtocolo: false, consultas: 0, enviadoEm: null, respondidoEm: null, conferidoEm: agoraMenos(3 * 24 * 60), conferidoPorNome: 'Marina Exemplo',
        atualizadoEm: agoraMenos(3 * 24 * 60), erro: null }]
    : [];
  return {
    envioLigado, situacaoDaAdmissao: g.situacao, vinculo: g.vinculo, primeiroNome: g.nome.split(' ')[0], lojaNome: 'Burger da Praça',
    oQueFalta: falta2200, oQueFaltaPorEvento: { 'S-2190': falta2190, 'S-2200': falta2200 }, itens, matricula, dataInicio: semDados ? null : somarDias(HOJE, 4),
    envios: aceito,
    resumo: [
      { rotulo: 'Nome', valor: g.cpfMascarado ? g.nome : null },
      { rotulo: 'CPF', valor: g.cpfMascarado },
      { rotulo: 'Função e CBO', valor: `${g.funcao} · 5134-35` },
      { rotulo: 'Categoria', valor: g.vinculo === 'intermitente' ? '111 · intermitente' : '101 · CLT' },
      { rotulo: 'Jornada', valor: g.vinculo === 'intermitente' ? 'Conforme a convocação' : '44 horas por semana' },
      { rotulo: g.vinculo === 'intermitente' ? 'Valor da hora' : 'Salário do mês', valor: g.vinculo === 'intermitente' ? 'R$ 12,50 de dia · R$ 15,00 de noite' : 'R$ 1.850,00' },
      { rotulo: 'Data de início', valor: semDados ? null : somarDias(HOJE, 4).split('-').reverse().join('/') },
      { rotulo: 'Matrícula', valor: matricula },
    ],
  };
}
function ajustesDoEsocial(envioLigado) {
  return {
    envioLigado, ligadoEm: envioLigado ? agoraMenos(5 * 24 * 60) : null, ligadoPorNome: envioLigado ? 'Rafael Exemplo' : null,
    procuracao: envioLigado
      ? { estado: 'conferida', informadaEm: agoraMenos(9 * 24 * 60), informadaPorNome: 'Rafael Exemplo', conferidaEm: agoraMenos(8 * 24 * 60) }
      : { estado: 'falta', informadaEm: null, informadaPorNome: null, conferidaEm: null },
    dados: {
      pronto: envioLigado, informadosEm: envioLigado ? agoraMenos(8 * 24 * 60) : null, informados: envioLigado ? ['o CNPJ do sindicato', 'o CNPJ da loja', 'o cargo e o CBO de cada função'] : ['o CNPJ da loja'],
      faltam: envioLigado ? [] : ['o CNPJ do sindicato', 'o cargo e o CBO de cada função'], cnpjSindicato: envioLigado ? '11444777000161' : null,
      lojas: [{ unidadeId: 'u1', nome: 'Burger da Praça', cnpj: '11222333000181' }],
      funcoes: [
        { funcaoId: 'f1', nome: 'Atendimento (salão)', cbo: envioLigado ? '513435' : null, nomeCargo: envioLigado ? 'Atendente de lanchonete' : null, emAdmissao: true },
        { funcaoId: 'f2', nome: 'Cozinha', cbo: envioLigado ? '513205' : null, nomeCargo: envioLigado ? 'Cozinheiro geral' : null, emAdmissao: true },
      ],
    },
    teste: envioLigado ? { estado: 'pronto', em: agoraMenos(6 * 24 * 60) } : { estado: 'esperando', em: null },
    podeLigar: envioLigado, oQueFaltaParaLigar: envioLigado ? [] : ['a procuração', 'os dados da contabilidade', 'o teste'], cnpjDaDms: '11222333000181', podeMudar: true,
  };
}

// ── os ajustes da contratação (`AjustesDaContratacao`, `lib/api-contratacao.ts`) ─────────────────────────────────────
const AJUSTES_CONTRATACAO = {
  loja: { id: 'u1', nome: 'Burger da Praça' }, valores: { resumoIa: false, atendenteIa: false }, quemRecebe: 'O presidente, pelo Mister', atualizadoEm: null,
  assinatura: {
    eletronica: false, contaDaDms: false, podeLigar: true, assinanteLojaId: null, assinanteNaoVale: false, assinantePadrao: { id: 'p1', nome: 'Rafael Exemplo' },
    opcoesAssinante: [{ id: 'p1', nome: 'Rafael Exemplo', papel: 'presidente' }, { id: 'g1', nome: 'Marina Exemplo', papel: 'gerente' }],
    prazoDias: 7, regrasTexto: '1. Chegue 10 minutos antes do turno.\n2. Use o uniforme limpo.', regrasVersao: '2026-12-01',
  },
  uniforme: null,
};
const PISOS = {
  pisos: [{ id: 'pi1', funcaoId: 'f1', funcaoNome: 'Atendimento (salão)', unidadeId: null, loja: null, valorMes: 1800, vigenciaInicio: '2026-05-01', fonte: 'convenção de exemplo', criadoPorNome: 'Rafael Exemplo', criadoEm: agoraMenos(30 * 24 * 60), vigente: true }],
  funcoes: [{ id: 'f1', nome: 'Atendimento (salão)' }, { id: 'f2', nome: 'Cozinha' }],
};
const ACORDOS = {
  acordos: [{ id: 'ac1', tipo: 'convencao', permite12x36: true, vigenciaInicio: '2026-05-01', vigenciaFim: '2027-04-30', arquivoNome: 'convencao-de-exemplo.pdf', arquivoBytes: 380000, unidadeId: null, loja: null, enviadoPorNome: 'Rafael Exemplo', enviadoEm: agoraMenos(30 * 24 * 60), vigente: true }],
};

// ── a ficha do candidato (o formato de `lib/api-candidatos.ts`, como no `candidatos-ficha.mjs`) ───────────────────────
const DECISAO = { id: 'd1', decisao: 'intermitente', motivo: null, vagaId: null, vagaFuncao: null, decididoPorNome: 'Rafael Exemplo', decididoEm: agoraMenos(60), retorno: 'enviado', retornoEm: agoraMenos(60), explicacaoPedidaEm: null, expurgoEm: '2028-12-18', link: null };
const LINHA_CANDIDATO = {
  id: 'f1', protocolo: '481215', situacao: 'aprovado', nome: 'Fernanda Exemplo', telefone: '21999990000', contato: null, funcoes: ['atendimento'], setores: [], tipoVaga: 'tanto', escala: null,
  dias: ['sex', 'sab', 'dom'], turno: 'noite', meios: ['publico'], conducoes: 2, valorIda: 4.7, valorVolta: 4.7, experiencia: 'sim', estuda: null, turnoEstudo: null, trabalhando: null,
  comeca: null, origem: 'pre_entrevista', origemNome: null, entrevistaEm: null, recebidoEm: agoraMenos(80), unidadeId: 'u1', loja: 'Burger da Praça', comunicacao: false, noBanco: true,
  preConcluidaEm: agoraMenos(68), preIniciadaEm: agoraMenos(80), pessoaPedida: false, decisao: 'intermitente', vagaId: null, funcaoNome: 'Atendimento (salão)', vagaClt: null, parouNa: null,
  preCompleta: true, pendencias: [], experiencias: 0, temCarteira: false, jaLiderou: false,
};
const fichaCandidato = (situacao) => ({
  id: 'f1', protocolo: '481215', situacao, colaboradorId: situacao === 'contratado' ? 'c1' : null, nome: 'Fernanda Exemplo', contato: null, telefone: '21999990000', email: null,
  unidadeId: 'u1', loja: 'Burger da Praça', funcaoNome: 'Atendimento (salão)', vagaClt: null, horarioDoIntermitente: { inicio: '19:00', fim: '03:00' }, maiorDe18: true, turno: 'noite',
  tempoAteLoja: '30_60', voltaNoite: 'tem', gastoDia: 9.4, ctpsDigital: 'tem', contaBanco: true, adaptacao: null, preRespostas: {}, preConcluidaEm: agoraMenos(68),
  preIniciadaEm: agoraMenos(80), parouNa: null, bairro: 'Penha', pendencias: [], resumo: { ligado: false, texto: null, em: null },
  banco: { aceitoEm: agoraMenos(68), versao: 'v1', canceladoEm: null }, pessoa: { pedidaEm: null, motivo: null, respondidaEm: null, aberta: false },
  decisaoVale: true, decisoes: [DECISAO], vagasAbertas: [], travaDoIntermitente: false, meios: ['publico'], conducoes: 2, uberMotivo: null, uberObs: null, valorIda: 4.7, valorVolta: 4.7,
  funcoes: ['atendimento'], setores: [], tipoVaga: 'tanto', escala: null, dias: ['sex', 'sab', 'dom'], obsHorarios: null, experiencia: 'sim', liderou: null, estuda: null, grauEstudo: null,
  escola: null, turnoEstudo: null, cursosSituacao: null, trabalhando: null, comeca: null, respostas: {}, origem: 'pre_entrevista', origemNome: null, entrevistaEm: null,
  comunicacao: { aceitaEm: null, canceladaEm: null }, recebidoEm: agoraMenos(80), expurgoEm: '2027-12-18', experiencias: [], cursos: [],
  historico: [{ tipo: 'criado', de: null, para: 'pre_entrevista', texto: 'Começou a pré-entrevista no WhatsApp', autorNome: null, criadoEm: agoraMenos(80) }],
});
const reais = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** A prévia do "Contratar" como o servidor monta (`admissao/contratar.ts`, `itensDaPrevia`). */
function previaDoServidor(corpo) {
  const dia = corpo.horaDiaCentavos;
  const noite = corpo.horaNoiteCentavos;
  const minima = dia ? Math.ceil(dia * 1.2) : 0;
  const pisoHora = Math.round(180000 / 220);
  const itens = [];
  if (corpo.vinculo === 'intermitente') {
    itens.push(
      dia == null || noite == null
        ? { codigo: 'hora_noite', ok: false, titulo: 'Falta o valor da hora', detalhe: 'Informe a hora de dia e a de noite: a de noite é pelo menos a de dia com 20% a mais (CLT, art. 73).' }
        : noite >= minima
          ? { codigo: 'hora_noite', ok: true, titulo: 'Hora de noite com 20% a mais', detalhe: `${reais(noite)} a hora de noite; o mínimo é ${reais(minima)}, a de dia com 20% a mais (CLT, art. 73).` }
          : { codigo: 'hora_noite', ok: false, titulo: 'A hora de noite está baixa', detalhe: `A hora de noite precisa ser pelo menos ${reais(minima)}: a de dia com 20% a mais (CLT, art. 73).` },
    );
    itens.push(
      (dia ?? 0) >= pisoHora
        ? { codigo: 'piso', ok: true, titulo: 'Acima do piso da função', detalhe: `${reais(pisoHora)} a hora: o piso convenção de exemplo, R$ 1.800,00 por mês, dividido por 220.` }
        : { codigo: 'piso', ok: false, titulo: 'Abaixo do piso da função', detalhe: `A hora de dia precisa ser pelo menos ${reais(pisoHora)}: o piso convenção de exemplo, R$ 1.800,00 por mês, dividido por 220.` },
    );
    itens.push({ codigo: 'colegas', ok: true, titulo: 'Não fica abaixo dos colegas da mesma função', detalhe: 'Ninguém da mesma função foi admitido pelo Regem nesta loja ainda.' });
  } else {
    itens.push({ codigo: 'vaga', ok: false, titulo: 'Nenhuma vaga CLT aberta', detalhe: 'Nenhuma vaga CLT aberta nesta loja na 5x2 para esta ficha: abra a vaga pela Escala (aba Vaga CLT) e decida a ficha por ela.' });
  }
  return {
    candidato: { nome: 'Fernanda Exemplo', funcao: 'Atendimento (salão)', decisao: 'intermitente' },
    vinculoSugerido: 'intermitente', itens, horaNoiteMinimaCentavos: dia ? minima : null, vaga: null,
  };
}

// ── a Escala (`app/escala/page.tsx`: Aloc, Etiqueta, Colab; `GET /escala/regras-das-pessoas`) ───────────────────────
const ETIQUETAS = [
  { id: 'e1', sigla: 'AT', contador: 1, cor: null, setorId: 's1', setorNome: 'Salão', setorCor: '#E2A340', categoria: 'execucao', funcaoId: 'f1' },
  { id: 'e2', sigla: 'CH', contador: 1, cor: null, setorId: 's2', setorNome: 'Cozinha', setorCor: '#0E7C66', categoria: 'execucao', funcaoId: 'f2' },
];
const COLABS = [
  { id: 'c1', nome: 'Fernanda Exemplo', vinculo: 'intermitente' },
  { id: 'c2', nome: 'Joana Exemplo da Silva Albuquerque', vinculo: 'clt' },
  { id: 'c3', nome: 'Rafael Exemplo' },
  // o MEI prestador não tem escala (frente 5): nunca aparece na escolha do "Gerar escala"
  { id: 'c4', nome: 'Elias Exemplo', vinculo: 'mei' },
];
function semanaDaEscala(inicio) {
  const linhas = [];
  for (let n = 0; n < 7; n++) {
    const data = somarDias(inicio, n);
    linhas.push({ id: `x1-${data}`, data, tipo: 'turno', etiquetaId: 'e1', etiquetaSigla: 'AT', etiquetaContador: 1, categoria: 'execucao', setorNome: 'Salão', setorCor: '#E2A340', turnoNome: 'Tarde', colaboradorId: 'c1', colaboradorNome: 'Fernanda Exemplo' });
    linhas.push({ id: `x2-${data}`, data, tipo: 'turno', etiquetaId: 'e2', etiquetaSigla: 'CH', etiquetaContador: 1, categoria: 'execucao', setorNome: 'Cozinha', setorCor: '#0E7C66', turnoNome: 'Noite', colaboradorId: 'c2', colaboradorNome: 'Joana Exemplo da Silva Albuquerque' });
  }
  return linhas;
}
const REGRAS_DAS_PESSOAS = [
  { colaboradorId: 'c1', domingoQuinzenal: false, menor18: true, admissaoPendente: true },
  { colaboradorId: 'c2', domingoQuinzenal: false, admissaoPendente: true },
  { colaboradorId: 'c3', domingoQuinzenal: false },
];

// O documento com foto que a conferência mostra (uma imagem de exemplo; nenhum documento real).
const svgDoDocumento = (lado) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000"><rect width="1600" height="1000" fill="#EDF0F4"/>` +
  `<rect x="60" y="60" width="1480" height="880" rx="40" fill="#fff" stroke="#0F2230" stroke-width="8"/>` +
  `<text x="120" y="220" font-size="88" font-family="Arial" fill="#0F2230">DOCUMENTO DE EXEMPLO · ${lado}</text>` +
  `<text x="120" y="360" font-size="60" font-family="Arial" fill="#0F2230">Nome: Fernanda Exemplo</text></svg>`;

// ── as medidas (V45) ─────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Nenhuma barra lateral (a página e qualquer peça que rola), nada fora da janela e nenhum texto que vaza da própria caixa
 * (ERR-1748), na `main` e em todo diálogo aberto (também o `alertdialog`). `ignorar` = o seletor de uma peça medida à
 * parte (a grade da semana da Escala, que não é desta frente).
 */
export const medir = (page, ignorar = null) =>
  page.evaluate((ign) => {
    const achados = [];
    const fora = (el) => !!(ign && el.closest(ign));
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (fora(el) || !el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640 && el.offsetHeight === el.clientHeight + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('main *, [role="dialog"] *, [role="alertdialog"] *')) {
      if (fora(el) || (el.closest('.faixa-abas') && window.innerWidth < 640)) continue;
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.right)}>${window.innerWidth}`);
      const cs = getComputedStyle(el);
      if (
        /^(SPAN|P|B|STRONG|DD|DT|TD|LABEL|H1|H2|H3|A|LI|LEGEND|FIGCAPTION|BUTTON)$/.test(el.tagName) &&
        el.children.length === 0 &&
        el.scrollWidth > el.clientWidth + 1 &&
        cs.overflowX === 'visible' &&
        cs.display !== 'inline' &&
        el.clientWidth > 0 &&
        (el.textContent ?? '').trim()
      )
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    return [...new Set(achados)];
  }, ignorar);

/**
 * Texto esmagado: 3 linhas ou mais com até 2 palavras por linha. A régua do `esmagados` do `candidatos-conducao.mjs`, com
 * uma diferença: as linhas de um elemento em linha (`span`) se contam pela ALTURA dos retângulos, não pelo número deles — o
 * Chromium devolve um retângulo por nó de texto de um `span` sem moldura, e "{a} · {b}" (três nós numa linha só) contava
 * como 3 linhas (o "R$ 12,50 · R$ 15,00" da gaveta da admissão, em todas as larguras).
 */
export const esmagados = (page, raiz) =>
  page.evaluate((sel) => {
    const achados = [];
    for (const r of document.querySelectorAll(sel)) {
      for (const el of r.querySelectorAll('span, dt, dd, p, button')) {
        if (el.children.length) continue;
        const palavras = (el.textContent ?? '').trim().split(/\s+/).filter(Boolean);
        const caixas = [...el.getClientRects()].filter((c) => c.width > 0 && c.height > 0);
        if (palavras.length < 3 || !caixas.length) continue;
        const cs = getComputedStyle(el);
        const altura = parseFloat(cs.lineHeight) || 18;
        let linhas;
        if (caixas.length > 1) {
          const topos = caixas.map((c) => c.top).sort((a, b) => a - b);
          linhas = 1;
          for (let i = 1; i < topos.length; i++) if (topos[i] - topos[i - 1] > altura / 2) linhas++;
        } else {
          const moldura = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
          linhas = Math.round((caixas[0].height - moldura) / altura);
        }
        if (linhas >= 3 && palavras.length / linhas <= 2) achados.push(`"${palavras.join(' ').slice(0, 30)}" ${linhas} linhas em ${Math.round(el.getBoundingClientRect().width)} px`);
      }
    }
    return achados;
  }, raiz);

/** Espera os trechos chegarem ao texto da peça (o texto que vem da leitura chega depois — ERR-1799, ERR-1800). */
export async function chega(loc, trechos, prazo = 6000) {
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

/** O `window.open` anotado (o "Mandar pelo meu WhatsApp" não abre o wa.me de verdade). */
const anotarAberturas = () => {
  window.__abertos = [];
  window.open = (u) => {
    window.__abertos.push(String(u));
    return null;
  };
};

export default async function roteiroContratacaoAdmissoes({ nav, base, ok, foto, larguras, escrever }) {
  /**
   * Abre uma tela com a API simulada. `S` guarda o que a tela pediu e o que cada rota devolve agora (o bloco muda no meio:
   * a falha e o "Tentar de novo").
   */
  async function abrir(w, caminho, { token = PRESIDENTE, envioLigado = true, modulos = { vagas: true, contratacao: true }, espera = 'main' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    await ctx.addInitScript(anotarAberturas);
    const page = await ctx.newPage();
    const erros = [];
    const S = {
      pedidos: [], recusas: 0, envioLigado, modulos, moduloFalha: false, listaFalha: false, listaVazia: false, marcasFalha: false,
      linkNovo: 'fora_da_janela', contratarLink: 'enviado', corposContratar: [], corposPrevia: [], contratado: false,
      ajustes: AJUSTES_CONTRATACAO, corposAjustes: [],
    };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('response', (r) => {
      if ([401, 429].includes(r.status())) S.recusas++;
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const u = new URL(route.request().url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = route.request().method();
      S.pedidos.push(`${metodo} ${p}${u.search}`);
      if (p === '/modulos/meus') return S.moduloFalha ? responder(route, { message: 'Falha de exemplo' }, 500) : responder(route, S.modulos);
      // Admissões
      if (p === '/admissoes' && metodo === 'GET') {
        if (S.listaFalha) return responder(route, { message: 'Falha de exemplo' }, 500);
        if (S.listaVazia) return responder(route, { itens: [], contagem: { todas: 0, faltam: 0, prontas: 0, vencido: 0 } });
        return responder(route, listaDoServidor(u.searchParams.get('situacao'), u.searchParams.get('vinculo')));
      }
      if (p === '/admissoes/previa' && metodo === 'POST') {
        const corpo = JSON.parse(route.request().postData() || '{}');
        S.corposPrevia.push(corpo);
        return responder(route, previaDoServidor(corpo));
      }
      let m = p.match(/^\/admissoes\/(a\d)(\/[a-z-]+)?(\/[a-z0-9]+)?$/);
      if (m) {
        const [, id, sub, resto] = m;
        if (!sub && metodo === 'GET') return responder(route, GAVETA[id]);
        if (sub === '/link' && metodo === 'POST')
          return responder(route, { resultado: S.linkNovo, venceEm: daquiA(7 * 24 * 60), waMe: S.linkNovo === 'enviado' ? null : 'https://wa.me/5521999990000?text=Ol%C3%A1%2C%20link%20de%20exemplo' });
        if (sub === '/documentos' && resto) {
          const lado = resto === '/d2' ? 'VERSO' : 'FRENTE';
          return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgDoDocumento(lado) });
        }
        if (sub === '/contrato' && !resto && metodo === 'GET') return responder(route, CONTRATO[id]);
        if (sub === '/esocial' && !resto && metodo === 'GET') return responder(route, esocialDe(id, S.envioLigado));
      }
      if (p === '/contratacao/ajustes' && metodo === 'PUT') {
        // Só o uniforme muda aqui: o corpo inteiro no lugar do antigo, como o servidor grava (mig 607).
        const corpo = JSON.parse(route.request().postData() || '{}');
        S.corposAjustes.push(corpo);
        S.ajustes = { ...S.ajustes, ...('uniforme' in corpo ? { uniforme: corpo.uniforme } : {}) };
        return responder(route, S.ajustes);
      }
      if (p === '/contratacao/ajustes') return responder(route, S.ajustes);
      if (p === '/admissoes/a1/contrato/env1/ficha-do-uniforme') return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF\n' });
      if (p === '/contratacao/pisos') return responder(route, PISOS);
      if (p === '/contratacao/acordos') return responder(route, ACORDOS);
      if (p === '/esocial/ajustes') return responder(route, ajustesDoEsocial(S.envioLigado));
      // Escala
      if (p === '/escala/semana') return responder(route, semanaDaEscala(u.searchParams.get('inicio') ?? HOJE));
      if (p === '/escala/regras-das-pessoas') return S.marcasFalha ? responder(route, { message: 'Falha de exemplo' }, 500) : responder(route, REGRAS_DAS_PESSOAS);
      if (p === '/etiquetas') return responder(route, ETIQUETAS);
      if (p === '/colaboradores') return responder(route, COLABS);
      // Candidatos
      if (p === '/vagas/candidatos') return responder(route, [{ ...LINHA_CANDIDATO, situacao: S.contratado ? 'contratado' : 'aprovado' }]);
      if (p === '/vagas/candidatos/conducao') return responder(route, { pessoas: [], porMes: 0, porDia: 0, somadas: 0, foraDaSoma: 0 });
      if (p === '/vagas/pagina') return responder(route, { pagina: { funcoes: [{ codigo: 'atendimento', nome: 'Atendimento (salão)' }] } });
      m = p.match(/^\/vagas\/candidatos\/(f1)(\/[a-z-]+)?$/);
      if (m && m[2] === '/contratar' && metodo === 'POST') {
        const corpo = JSON.parse(route.request().postData() || '{}');
        S.corposContratar.push(corpo);
        S.contratado = true;
        return responder(route, {
          ok: true, colaboradorId: 'c1', admissaoId: 'a1', vinculo: corpo.vinculo,
          link: { resultado: S.contratarLink, venceEm: daquiA(7 * 24 * 60), waMe: S.contratarLink === 'enviado' ? null : 'https://wa.me/5521999990000?text=Ol%C3%A1%2C%20link%20de%20exemplo' },
        });
      }
      if (m && !m[2] && metodo === 'GET') return responder(route, fichaCandidato(S.contratado ? 'contratado' : 'aprovado'));
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector(espera, { timeout: 20000 });
    await page.waitForTimeout(250);
    return { ctx, page, erros, S };
  }

  const dlg = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
  const alerta = (page, nome) => page.getByRole('alertdialog', { name: nome, exact: true });
  const pediuLista = (S) => S.pedidos.some((x) => x.startsWith('GET /admissoes?'));

  /** Abre uma peça por cima de outra, mede aberta, tira a foto e confere que o Esc fecha só ela (ERR-275). */
  async function porCima(page, w, rotulo, { abrirCom, peca, fundo, trechos = [], nomeDaFoto, extra }) {
    await abrirCom();
    await peca.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    ok(await peca.isVisible(), `${w}: ${rotulo} abre por cima`);
    if (trechos.length) {
      const r = await chega(peca, trechos);
      ok(r.ok, `${w}: ${rotulo} com o texto esperado (falta: ${r.faltam.join(' | ')}) ${r.ok ? '' : umaLinha(r.t)}`);
    }
    if (extra) await extra(peca);
    const m = await medir(page);
    ok(m.length === 0, `${w}: ${rotulo} aberto — nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagados(page, '[role="dialog"], [role="alertdialog"]');
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (FOTOS.includes(w) && nomeDaFoto) await page.screenshot({ path: foto(`${nomeDaFoto}-${w}.png`) });
    await page.keyboard.press('Escape');
    await peca.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await peca.isVisible()) && (await fundo.isVisible()), `${w}: o Esc fecha só ${rotulo}`);
  }

  async function fotosDasSecoes(loc, nome, w) {
    if (!FOTOS.includes(w)) return;
    const secoes = loc.locator('section');
    const n = await secoes.count();
    for (let i = 0; i < n; i++) {
      await secoes.nth(i).scrollIntoViewIfNeeded().catch(() => null);
      await secoes.nth(i).screenshot({ path: foto(`${nome}-${w}-${i + 1}.png`) }).catch(() => null);
    }
  }

  // ══ 1. Contratação › Admissões e Ajustes, com o envio ao eSocial ligado, nas 16 larguras ═════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/contratacao', { espera: '#admissoes-titulo' });
    const main = page.locator('main');
    let r = await chega(main, ['Fernanda Exemplo', 'Joana Exemplo da Silva Albuquerque', 'Rafael Exemplo']);
    ok(r.ok, `${w}: a lista chega com as três pessoas (${umaLinha(r.t)})`);
    r = await chega(main, [
      'Admissões', 'Ajustes', 'Faltam itens', 'Prontas para trabalhar', 'Link vencido', 'Menor de 18', 'Faltam 6 de 7 · próximo: Documento com foto',
      'Atendimento (salão) · Intermitente · R$ 12,50 a hora', 'Cozinha · CLT 12x36 · R$ 1.850,00 por mês', 'Pronta para trabalhar desde', 'Faltam 6',
    ]);
    ok(r.ok, `${w}: a lista com as situações, o vínculo, o valor, o andamento e o "Menor de 18" (falta: ${r.faltam.join(' | ')})`);
    ok(!/\d{3}\.\d{3}\.\d{3}-\d{2}/.test(r.t), `${w}: a lista sem CPF`);
    const contagens = await page.locator('[role="group"][aria-label="Situação"] button').allTextContents();
    ok(contagens.join('|').replace(/\s+/g, ' ').includes('3') && contagens.length === 4, `${w}: as 4 situações com a contagem (${contagens.join(' | ')})`);
    let m = await medir(page);
    ok(m.length === 0, `${w}: lista — nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    let e = await esmagados(page, 'main');
    ok(e.length === 0, `${w}: lista — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (FOTOS.includes(w)) await main.screenshot({ path: foto(`lista-${w}.png`) });

    // a gaveta da admissão
    await page.click('#admissao-abrir-a1');
    const g = dlg(page, 'Fernanda Exemplo · admissão');
    await g.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    ok(await g.isVisible(), `${w}: "Abrir" abre a gaveta da admissão`);
    r = await chega(g, [
      'Faltam 6', 'Menor de 18', 'Ver a marca na Escala', 'Intermitente', 'R$ 12,50 · R$ 15,00', '***.456.789-**', 'O que falta para trabalhar',
      T.dados, T.documento, T.pix, T.aso, T.contrato, T.esocial, T.vt, 'trava o 1º turno', 'espera outro passo',
      'Conferir o documento', 'Informada: (21) 9****-1234', 'Conferi: é de Fernanda', 'Não é de Fernanda', 'Registrar o resultado',
      'Impresso · falta anexar', 'Abrir o contrato', 'Faltam dados', 'Falta o documento com foto conferido.', 'Conferir e enviar o registro preliminar',
      'Fora da lista, porque não trava nada: o termo de imagem e voz', 'Histórico', 'Envelope do contrato impresso por Rafael Exemplo.',
      'Faltam 6 itens para o 1º turno.', 'Encerrar a admissão',
    ], 8000);
    ok(r.ok, `${w}: a gaveta com os 7 itens, as ações, o contrato, o eSocial, o histórico e o rodapé (falta: ${r.faltam.join(' | ')})`);
    ok(!/\d{3}\.\d{3}\.\d{3}-\d{2}/.test(r.t), `${w}: a gaveta só com o CPF mascarado`);
    m = await medir(page);
    ok(m.length === 0, `${w}: com a gaveta aberta, nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    e = await esmagados(page, '[role="dialog"]');
    ok(e.length === 0, `${w}: gaveta — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (FOTOS.includes(w)) await page.screenshot({ path: foto(`gaveta-a1-topo-${w}.png`) });
    await fotosDasSecoes(g, 'gaveta-a1', w);

    // por cima da gaveta, um de cada vez
    await porCima(page, w, 'o diálogo "Conferir o documento"', {
      abrirCom: () => g.getByRole('button', { name: 'Conferir o documento', exact: true }).click(),
      peca: dlg(page, 'Documento com foto · Fernanda Exemplo'),
      fundo: g,
      trechos: ['Confira se o rosto e o nome batem.', 'Frente', 'Verso', 'Não bate', 'Bate'],
      nomeDaFoto: 'documento',
      extra: async (peca) => {
        const imgs = peca.locator('img');
        const fim = Date.now() + 5000;
        let carregadas = 0;
        while (Date.now() < fim) {
          carregadas = await imgs.evaluateAll((xs) => xs.filter((x) => x.complete && x.naturalWidth > 0).length).catch(() => 0);
          if (carregadas === 2) break;
          await page.waitForTimeout(120);
        }
        ok(carregadas === 2, `${w}: as duas fotos do documento abrem (${carregadas} de 2)`);
      },
    });
    await porCima(page, w, 'a gaveta do ASO', {
      abrirCom: () => g.getByRole('button', { name: 'Registrar o resultado', exact: true }).click(),
      peca: dlg(page, 'Exame admissional · Fernanda Exemplo'),
      fundo: g,
      trechos: ['Tirar foto', 'Escolher o PDF'],
      nomeDaFoto: 'aso',
      extra: async (peca) => {
        ok((await peca.locator('#aso-data').getAttribute('type')) === 'date', `${w}: a data do ASO pelo seletor nativo`);
        ok((await peca.locator('#aso-resultado-apto').count()) === 1 && (await peca.locator('#aso-resultado-inapto').count()) === 1, `${w}: o ASO com "apto" e "inapto"`);
      },
    });
    await porCima(page, w, 'o diálogo "Encerrar a admissão"', {
      abrirCom: () => g.getByRole('button', { name: 'Encerrar a admissão', exact: true }).click(),
      peca: alerta(page, 'Encerrar a admissão de Fernanda?'),
      fundo: g,
      nomeDaFoto: 'encerrar',
      extra: async (peca) => {
        await peca.locator('#encerrar-motivo-outro').check().catch(() => null);
        await peca.locator('#encerrar-detalhe').waitFor({ state: 'visible', timeout: 3000 }).catch(() => null);
        ok(await peca.locator('#encerrar-detalhe').isVisible(), `${w}: "Outro motivo" pede o detalhe`);
      },
    });

    // a gaveta do contrato, e por cima dela o anexar e o cancelar
    await g.getByRole('button', { name: 'Abrir o contrato', exact: true }).click();
    const gc = dlg(page, 'Contrato e documentos · Fernanda Exemplo');
    await gc.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    ok(await gc.isVisible(), `${w}: "Abrir o contrato" abre a gaveta do contrato por cima`);
    r = await chega(gc, [
      'Impresso · falta anexar', 'No envelope (assina tudo de uma vez)', 'Contrato de trabalho intermitente', 'Declaração do vale-transporte',
      'Regulamento interno da loja', 'Termo de entrega e responsabilidade do uniforme', 'Imprimir a ficha de entregas', 'À parte, opcional', 'Termo de uso de imagem e voz', 'Fernanda pediu o termo no link.', 'Montar o termo',
      'Quem assina', 'Rafael Exemplo, presidente', 'Assinar no papel', 'A assinatura pela internet está desligada', 'R$ 69,90 por mês · 20 documentos se ligada',
      'Anexar o papel assinado', 'Imprimir de novo', 'Cancelar o envelope', 'Voltar à admissão',
    ]);
    ok(r.ok, `${w}: a gaveta do contrato com o envelope impresso, o termo à parte, quem assina e o papel (falta: ${r.faltam.join(' | ')})`);
    m = await medir(page);
    ok(m.length === 0, `${w}: com a gaveta do contrato aberta, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    e = await esmagados(page, '[role="dialog"]');
    ok(e.length === 0, `${w}: gaveta do contrato — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    await fotosDasSecoes(gc, 'contrato', w);
    await gc.getByRole('button', { name: 'Imprimir a ficha de entregas', exact: true }).click();
    r = await chega(page.locator('body'), ['A ficha foi baixada: abra para imprimir.']);
    ok(r.ok && S.pedidos.includes('GET /admissoes/a1/contrato/env1/ficha-do-uniforme'), `${w}: "Imprimir a ficha de entregas" pede só a ficha do uniforme`);
    await page.evaluate(() => (window.__abertos = [])); // a aba do PDF não conta na conferência do wa.me, mais abaixo
    await porCima(page, w, 'o diálogo "Anexar o papel assinado"', {
      abrirCom: () => gc.getByRole('button', { name: 'Anexar o papel assinado', exact: true }).click(),
      peca: dlg(page, 'Anexar o papel assinado'),
      fundo: gc,
      trechos: ['A cópia assinada', 'Tirar foto', 'Escolher o arquivo', 'Anexar a cópia'],
      nomeDaFoto: 'anexar',
    });
    await porCima(page, w, 'o diálogo "Cancelar o envelope"', {
      abrirCom: () => gc.getByRole('button', { name: 'Cancelar o envelope', exact: true }).click(),
      peca: alerta(page, 'Cancelar o envelope de Fernanda?'),
      fundo: gc,
      nomeDaFoto: 'cancelar-envelope',
    });
    await page.keyboard.press('Escape');
    await gc.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await gc.isVisible()) && (await g.isVisible()), `${w}: o Esc fecha a gaveta do contrato e a da admissão fica`);

    // o eSocial: o registro preliminar e a matrícula
    await porCima(page, w, 'o diálogo "Enviar o registro ao eSocial"', {
      abrirCom: () => g.getByRole('button', { name: 'Conferir e enviar o registro preliminar', exact: true }).click(),
      peca: alerta(page, 'Enviar o registro de Fernanda ao eSocial?'),
      fundo: g,
      trechos: ['Vai o registro preliminar (S-2190)', '***.456.789-**', '111 · intermitente', '000123', 'Conferi os dados com o documento de Fernanda e com o contrato', 'Enviar ao eSocial'],
      nomeDaFoto: 'esocial-enviar',
      extra: async (peca) => ok(await peca.getByRole('button', { name: 'Enviar ao eSocial', exact: true }).isDisabled(), `${w}: sem a caixa "Conferi", o envio trava`),
    });
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await g.isVisible()), `${w}: o Esc fecha a gaveta da admissão`);

    // a gaveta do link vencido: "Mandar um link novo" que não saiu
    await page.click('#admissao-abrir-a2');
    const g2 = dlg(page, 'Joana Exemplo da Silva Albuquerque · admissão');
    await g2.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    r = await chega(g2, [
      'Link vencido', 'CLT 12x36', 'Salário do mês', 'R$ 1.850,00', 'chega pelo link', 'O link venceu em 15/12 sem resposta. Nada anda sem os dados.',
      'Mandar um link novo', 'Sem os dados, a admissão parou.', 'Envelope não montado',
    ], 8000);
    ok(r.ok, `${w}: a gaveta do link vencido (falta: ${r.faltam.join(' | ')})`);
    await g2.getByRole('button', { name: 'Mandar um link novo', exact: true }).first().click();
    r = await chega(g2, ['O link não saiu pelo WhatsApp do atendimento: já passou de 24 horas da última mensagem de Joana', 'Mandar pelo meu WhatsApp']);
    ok(r.ok, `${w}: o link que não saiu diz o porquê e oferece o WhatsApp da pessoa (falta: ${r.faltam.join(' | ')})`);
    m = await medir(page);
    ok(m.length === 0, `${w}: gaveta do link vencido, com o motivo — nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    e = await esmagados(page, '[role="dialog"]');
    ok(e.length === 0, `${w}: gaveta do link vencido — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (FOTOS.includes(w)) await page.screenshot({ path: foto(`link-vencido-${w}.png`) });
    await g2.getByRole('button', { name: 'Mandar pelo meu WhatsApp', exact: true }).click();
    const abertos = await page.evaluate(() => window.__abertos);
    ok(abertos.length === 1 && abertos[0].startsWith('https://wa.me/'), `${w}: "Mandar pelo meu WhatsApp" abre o texto pronto (${abertos.join(' | ')})`);
    // o eSocial sem os dados: o que falta, de onde vem, e a matrícula que a loja informa aqui
    r = await chega(g2, ['Faltam dados', 'Falta o CPF, a data de nascimento.', 'Joana ainda não terminou o link seguro.', 'Falta a matrícula.', 'Informar a matrícula', 'Informar a data de início']);
    ok(r.ok, `${w}: o eSocial do link vencido diz o que falta e de onde vem (falta: ${r.faltam.join(' | ')})`);
    await porCima(page, w, 'o diálogo "Matrícula e data de início"', {
      abrirCom: () => g2.getByRole('button', { name: 'Informar a matrícula', exact: true }).click(),
      peca: dlg(page, 'Matrícula e data de início'),
      fundo: g2,
      nomeDaFoto: 'esocial-matricula',
    });
    await page.keyboard.press('Escape');
    await g2.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

    // a parte Ajustes: os grupos da contratação e o eSocial, com as duas gavetas
    await page.locator('.faixa-abas button', { hasText: 'Ajustes' }).click();
    await page.waitForSelector('#esocial-ajustes-titulo', { timeout: 8000 }).catch(() => null);
    r = await chega(main, [
      'Pré-entrevista no WhatsApp', 'Piso da função', 'Convenção ou acordo coletivo', 'Assinatura eletrônica', 'Assinar pela internet',
      'R$ 69,90 por mês · 20 documentos', 'Quem assina pela loja', 'Prazo para assinar', 'Regulamento interno', 'Texto do regulamento', 'Envio da admissão ligado',
      'Enviar a admissão ao eSocial pelo Regem', 'Os 3 itens do envio', 'A procuração no e-CAC para a DMS', 'Os dados que só a contabilidade tem',
      'O teste na produção restrita', 'Conferir antes de enviar', 'Sempre · não dá para desligar',
    ], 8000);
    ok(r.ok, `${w}: Ajustes com os grupos da assinatura e do eSocial (falta: ${r.faltam.join(' | ')})`);
    m = await medir(page);
    ok(m.length === 0, `${w}: Ajustes — nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    e = await esmagados(page, 'main');
    ok(e.length === 0, `${w}: Ajustes — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    // o uniforme: vazio, o modelo do botão, o que falta, o salvar de uma vez e a peça já salva (mig 607)
    r = await chega(main, ['Uniforme', 'Peças da loja', 'Nenhuma peça cadastrada: o envelope da admissão sai sem o termo do uniforme.', 'Prazo de uso', 'Roupa da própria pessoa', 'Escreva as peças da loja primeiro.']);
    ok(r.ok, `${w}: o uniforme vazio diz o que acontece sem ele (falta: ${r.faltam.join(' | ')})`);
    await page.getByRole('button', { name: 'Começar com 2 blusas e 1 touca', exact: true }).click();
    const campo = (id) => page.locator(`#${id}`);
    await campo('uniforme-nome-1').waitFor({ state: 'visible', timeout: 4000 }).catch(() => null);
    ok(
      (await campo('uniforme-nome-0').inputValue()) === 'Blusa personalizada' && (await campo('uniforme-qtd-0').inputValue()) === '2' &&
        (await campo('uniforme-nome-1').inputValue()) === 'Touca personalizada' && (await campo('uniforme-qtd-1').inputValue()) === '1',
      `${w}: o modelo traz as 2 blusas e a touca`,
    );
    const salvarAjustes = page.getByRole('button', { name: 'Salvar alterações', exact: true });
    r = await chega(main, ['Blusa personalizada: informe quanto a loja paga por uma peça nova.']);
    ok(r.ok && (await salvarAjustes.isDisabled()), `${w}: sem o valor da peça, a tela diz o que falta e não salva`);
    await campo('uniforme-valor-0').fill('4500');
    await campo('uniforme-valor-1').fill('2000');
    ok((await campo('uniforme-valor-0').inputValue()) === '45,00', `${w}: o valor em reais (${await campo('uniforme-valor-0').inputValue()})`);
    await salvarAjustes.click();
    r = await chega(page.locator('body'), ['Salvo. Os próximos envelopes levam o termo do uniforme, com a ficha de entregas.']);
    ok(r.ok, `${w}: o salvar diz o que muda`);
    const mandado = JSON.stringify(S.corposAjustes);
    ok(
      mandado ===
        JSON.stringify([
          {
            uniforme: {
              pecas: [{ nome: 'Blusa personalizada', quantidade: 2, valorCentavos: 4500 }, { nome: 'Touca personalizada', quantidade: 1, valorCentavos: 2000 }],
              prazoMeses: 6, descartaveis: 'touca descartável', roupaPropria: 'calça comprida, de preferência preta, e tênis fechado',
            },
          },
        ]),
      `${w}: vai um pedido só, com o uniforme inteiro e mais nada (${mandado})`,
    );
    await salvarAjustes.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await salvarAjustes.isVisible()), `${w}: salvo, nada fica pendente`);
    m = await medir(page);
    ok(m.length === 0, `${w}: Ajustes com o uniforme salvo — nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    e = await esmagados(page, 'main');
    ok(e.length === 0, `${w}: Ajustes com o uniforme salvo — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (FOTOS.includes(w)) {
      // o cartão do grupo "Uniforme" já salvo (o ancestral mais perto com o título do grupo)
      const cartao = campo('uniforme-nome-0').locator('xpath=ancestor::div[.//h3][1]');
      await cartao.scrollIntoViewIfNeeded().catch(() => null);
      const tirada = await cartao.screenshot({ path: foto(`ajustes-uniforme-${w}.png`) }).then(() => true, () => false);
      ok(tirada, `${w}: a foto do uniforme salvo sai`);
    }
    if (w === larguras[0]) {
      // Tirar as peças: o servidor recebe nulo, e a loja volta a ficar sem o termo.
      for (const nome of ['Touca personalizada', 'Blusa personalizada']) await page.getByRole('button', { name: `Retirar ${nome} do uniforme`, exact: true }).click();
      await salvarAjustes.click();
      r = await chega(page.locator('body'), ['Salvo. Sem peças, os próximos envelopes saem sem o termo do uniforme.']);
      ok(r.ok && JSON.stringify(S.corposAjustes.at(-1)) === '{"uniforme":null}', `${w}: sem peças, o uniforme vai nulo (${JSON.stringify(S.corposAjustes.at(-1))})`);
    }
    if (FOTOS.includes(w)) {
      const card = page.locator('section[aria-labelledby="esocial-ajustes-titulo"]');
      await card.scrollIntoViewIfNeeded().catch(() => null);
      await card.screenshot({ path: foto(`ajustes-esocial-${w}.png`) }).catch(() => null);
      const grupo = page.locator('section[aria-labelledby="contratacao-ajustes-titulo"]');
      await grupo.scrollIntoViewIfNeeded().catch(() => null);
      const tirada = await grupo.screenshot({ path: foto(`ajustes-contratacao-${w}.png`) }).then(() => true, () => false);
      ok(tirada, `${w}: a foto dos Ajustes da contratação sai`);
    }
    await porCima(page, w, 'a gaveta "A procuração no e-CAC para a DMS"', {
      abrirCom: () => page.getByRole('button', { name: 'Ver o passo a passo', exact: true }).click(),
      peca: dlg(page, 'A procuração no e-CAC para a DMS'),
      fundo: main,
      nomeDaFoto: 'procuracao',
    });
    await porCima(page, w, 'a gaveta "Os dados que só a contabilidade tem"', {
      abrirCom: () => page.getByRole('button', { name: 'Mudar os dados', exact: true }).click(),
      peca: dlg(page, 'Os dados que só a contabilidade tem'),
      fundo: main,
      trechos: ['Burger da Praça', 'Atendimento (salão)', 'Cozinha'],
      nomeDaFoto: 'dados-contabilidade',
    });
    ok(S.recusas === 0, `${w}: nenhuma resposta 401/429 (${S.recusas})`);
    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 2. O envio ao eSocial desligado (o padrão): o recibo à mão na gaveta e o que falta para ligar, nas 16 larguras ═══
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/contratacao', { espera: '#admissoes-titulo', envioLigado: false });
    await page.click('#admissao-abrir-a1');
    const g = dlg(page, 'Fernanda Exemplo · admissão');
    await g.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    let r = await chega(g, ['Com a contabilidade', 'O envio pelo Regem está desligado: a contabilidade envia a admissão de Fernanda.', 'Número do recibo do eSocial', 'Lançar o recibo', 'Baixar os dados para a contabilidade'], 8000);
    ok(r.ok, `${w}: desligado — a gaveta com o recibo à mão (falta: ${r.faltam.join(' | ')})`);
    let m = await medir(page);
    ok(m.length === 0, `${w}: desligado — gaveta sem barra e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    let e = await esmagados(page, '[role="dialog"]');
    ok(e.length === 0, `${w}: desligado — nenhum texto esmagado na gaveta ${e.slice(0, 3).join(' | ')}`);
    if (FOTOS.includes(w)) {
      const li = g.locator('li', { hasText: T.esocial }).first();
      await li.scrollIntoViewIfNeeded().catch(() => null);
      await li.screenshot({ path: foto(`esocial-contabilidade-${w}.png`) }).catch(() => null);
    }
    await page.keyboard.press('Escape');
    await g.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    await page.locator('.faixa-abas button', { hasText: 'Ajustes' }).click();
    await page.waitForSelector('#esocial-ajustes-titulo', { timeout: 8000 }).catch(() => null);
    r = await chega(page.locator('main'), ['Enquanto estiver desligado, a contabilidade envia a admissão', 'O que falta para ligar', 'Liga quando os 3 itens abaixo estiverem prontos', 'Informar os dados', 'Esperando']);
    ok(r.ok, `${w}: desligado — os ajustes dizem o que falta para ligar (falta: ${r.faltam.join(' | ')})`);
    m = await medir(page);
    ok(m.length === 0, `${w}: desligado — Ajustes sem barra e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    e = await esmagados(page, 'main');
    ok(e.length === 0, `${w}: desligado — Ajustes sem texto esmagado ${e.slice(0, 3).join(' | ')}`);
    ok(S.recusas === 0 && erros.length === 0, `${w}: desligado — sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3. O "Contratar" com o vínculo na ficha do candidato, nas 16 larguras ═════════════════════════════════════════
  const fichaDe = (page) => dlg(page, 'Fernanda Exemplo');
  async function abrirFicha(page) {
    const lido = page.waitForResponse((x) => x.url().includes('/modulos/meus'), { timeout: 8000 }).catch(() => null);
    await page.click('button[aria-label="Abrir ficha: Fernanda Exemplo"]');
    await fichaDe(page).waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    await lido;
    await page.waitForTimeout(150);
  }
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/candidatos', { espera: '#candidatos-titulo' });
    await abrirFicha(page);
    const ficha = fichaDe(page);
    const c = dlg(page, 'Contratar Fernanda Exemplo?');
    await porCima(page, w, 'o "Contratar" com a prévia', {
      abrirCom: () => ficha.getByRole('button', { name: 'Contratar', exact: true }).click(),
      peca: c,
      fundo: ficha,
      trechos: ['A decisão da pré-entrevista foi Intermitente', 'Intermitente', 'CLT 12x36', 'CLT 5x2', 'Hora de dia', 'Hora de noite (22h às 5h)', 'Falta o valor da hora', 'Contratar e mandar o link'],
      nomeDaFoto: 'contratar-previa',
      extra: async (peca) => {
        ok(await peca.locator('#contratar-vinculo-intermitente').isChecked(), `${w}: o vínculo vem marcado pela decisão`);
        ok(await peca.getByRole('button', { name: 'Contratar e mandar o link', exact: true }).isDisabled(), `${w}: sem as horas, "Contratar" trava`);
      },
    });
    await ficha.getByRole('button', { name: 'Contratar', exact: true }).click();
    await c.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    await c.locator('#contratar-hora-dia').fill('1250');
    const fim = Date.now() + 6000;
    while (Date.now() < fim && (await c.locator('#contratar-hora-noite').inputValue().catch(() => '')) !== '15,00') await page.waitForTimeout(120);
    ok((await c.locator('#contratar-hora-noite').inputValue()) === '15,00', `${w}: a hora de noite se preenche com a de dia mais 20% (R$ 15,00)`);
    let r = await chega(c, ['Hora de noite com 20% a mais', 'Acima do piso da função', 'Não fica abaixo dos colegas da mesma função']);
    ok(r.ok, `${w}: a prévia com os três ✓ (falta: ${r.faltam.join(' | ')})`);
    const botao = c.getByRole('button', { name: 'Contratar e mandar o link', exact: true });
    await botao.waitFor({ state: 'visible', timeout: 3000 }).catch(() => null);
    const fimB = Date.now() + 4000;
    while (Date.now() < fimB && (await botao.isDisabled().catch(() => true))) await page.waitForTimeout(120);
    ok(await botao.isEnabled(), `${w}: com tudo ✓, "Contratar e mandar o link" liga`);
    let m = await medir(page);
    ok(m.length === 0, `${w}: o "Contratar" com tudo ✓ — nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    await botao.click();
    r = await chega(c, ['Fernanda Exemplo entrou em Admissões', 'O link seguro foi ao WhatsApp de Fernanda às', 'Ver a lista de admissões', 'Fechar']);
    ok(r.ok, `${w}: o cartão do resultado com o link mandado (falta: ${r.faltam.join(' | ')})`);
    ok(
      JSON.stringify(S.corposContratar) === JSON.stringify([{ vinculo: 'intermitente', horaDiaCentavos: 1250, horaNoiteCentavos: 1500 }]),
      `${w}: o corpo do "Contratar" é { vinculo, horaDiaCentavos, horaNoiteCentavos } (${JSON.stringify(S.corposContratar)})`,
    );
    ok((await c.getByRole('link', { name: 'Ver a lista de admissões', exact: true }).getAttribute('href')) === '/contratacao', `${w}: "Ver a lista de admissões" leva a Pessoas › Contratação`);
    m = await medir(page);
    ok(m.length === 0, `${w}: o cartão do resultado — nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagados(page, '[role="dialog"], [role="alertdialog"]');
    ok(e.length === 0, `${w}: o cartão do resultado — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (FOTOS.includes(w)) await page.screenshot({ path: foto(`contratar-feito-${w}.png`) });
    ok(S.recusas === 0 && erros.length === 0, `${w}: contratar — sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }
  // o link que não saiu: o motivo e "Mandar pelo meu WhatsApp"
  for (const w of [320, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, '/candidatos', { espera: '#candidatos-titulo' });
    S.contratarLink = 'fora_da_janela';
    await abrirFicha(page);
    await fichaDe(page).getByRole('button', { name: 'Contratar', exact: true }).click();
    const c = dlg(page, 'Contratar Fernanda Exemplo?');
    await c.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    await c.locator('#contratar-hora-dia').fill('1250');
    const botao = c.getByRole('button', { name: 'Contratar e mandar o link', exact: true });
    const fim = Date.now() + 6000;
    while (Date.now() < fim && (await botao.isDisabled().catch(() => true))) await page.waitForTimeout(120);
    await botao.click();
    const r = await chega(c, ['Fernanda Exemplo entrou em Admissões', 'O link seguro vale até', 'O link não saiu pelo WhatsApp do atendimento: já passou de 24 horas da última mensagem de Fernanda', 'Mandar pelo meu WhatsApp']);
    ok(r.ok, `link que não saiu ${w}: o cartão diz o porquê (falta: ${r.faltam.join(' | ')})`);
    const m = await medir(page);
    ok(m.length === 0, `link que não saiu ${w}: nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    await c.getByRole('button', { name: 'Mandar pelo meu WhatsApp', exact: true }).click();
    const abertos = await page.evaluate(() => window.__abertos);
    ok(abertos.length === 1 && abertos[0].startsWith('https://wa.me/'), `link que não saiu ${w}: abre o texto pronto (${abertos.join(' | ')})`);
    if (w === 320) await page.screenshot({ path: foto(`contratar-link-nao-saiu-${w}.png`) });
    ok(erros.length === 0, `link que não saiu ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 4. A Escala: a marca "Menor de 18" / "Em admissão" na grade da semana e no dia, nas 16 larguras ═════════════════
  async function marcasNaEscala(page) {
    return page.evaluate(() => {
      const res = { menor: 0, admissao: 0, fora: [] };
      for (const el of document.querySelectorAll('main span')) {
        const t = (el.textContent ?? '').trim();
        if (el.children.length || (t !== 'Menor de 18' && t !== 'Em admissão')) continue;
        if (!el.getClientRects().length) continue;
        if (t === 'Menor de 18') res.menor++;
        else res.admissao++;
        const caixa = el.closest('td') ?? el.closest('[style*="border-left"]');
        const c = el.getBoundingClientRect();
        const k = caixa?.getBoundingClientRect();
        if (!k || c.left < k.left - 1 || c.right > k.right + 1) res.fora.push(`"${t}" ${Math.round(c.left)}–${Math.round(c.right)} fora de ${k ? `${Math.round(k.left)}–${Math.round(k.right)}` : 'nenhuma caixa'}`);
        if (el.scrollWidth > el.clientWidth + 1) res.fora.push(`"${t}" vaza ${el.scrollWidth}>${el.clientWidth}`);
      }
      return res;
    });
  }
  const marcarGrade = (page) =>
    page.evaluate(() => {
      const t = document.querySelector('main table');
      if (!t?.parentElement) return null;
      t.parentElement.setAttribute('data-roteiro-grade', '');
      const c = t.parentElement;
      return c.getClientRects().length ? { rola: c.scrollWidth > c.clientWidth + 1, scroll: c.scrollWidth, client: c.clientWidth } : null;
    });
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/escala', { espera: 'main' });
    const fimE = Date.now() + 8000;
    let marcas = { menor: 0, admissao: 0, fora: [] };
    const esperadas = w >= 700 ? { menor: 7, admissao: 14 } : { menor: 1, admissao: 2 };
    while (Date.now() < fimE) {
      marcas = await marcasNaEscala(page);
      if (marcas.menor >= esperadas.menor && marcas.admissao >= esperadas.admissao) break;
      await page.waitForTimeout(150);
    }
    ok(
      marcas.menor === esperadas.menor && marcas.admissao === esperadas.admissao,
      `${w}: as marcas ao lado dos nomes na ${w >= 700 ? 'grade da semana' : 'visão do dia'} (Menor de 18: ${marcas.menor}/${esperadas.menor}; Em admissão: ${marcas.admissao}/${esperadas.admissao})`,
    );
    ok(marcas.fora.length === 0, `${w}: cada marca dentro da célula, sem texto vazando ${marcas.fora.slice(0, 3).join(' | ')}`);
    const grade = await marcarGrade(page);
    const m = await medir(page, '[data-roteiro-grade]');
    ok(m.length === 0, `${w}: Escala — nenhuma barra lateral fora da grade e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    // A grade da semana rola para o lado dentro do próprio cartão (`overflow-x-auto`, de antes desta frente; `app/escala/page.tsx` não é desta frente).
    if (grade?.rola) {
      // Quanto da largura vem das marcas: a mesma grade com as marcas escondidas (e de volta logo depois).
      const semMarcas = await page.evaluate(() => {
        const marcas = [...document.querySelectorAll('main table span')].filter((s) => !s.children.length && ['Menor de 18', 'Em admissão'].includes((s.textContent ?? '').trim()));
        marcas.forEach((s) => (s.style.display = 'none'));
        const c = document.querySelector('[data-roteiro-grade]');
        const largura = c ? c.scrollWidth : null;
        marcas.forEach((s) => (s.style.display = ''));
        return largura;
      });
      escrever(`AVISO [contratacao-admissoes] ${w}: a grade da semana da Escala rola para o lado dentro do cartão (${grade.scroll}>${grade.client}; sem as marcas, ${semMarcas}) — a grade é anterior à frente 2, só relatado`, true);
    }
    if (FOTOS.includes(w)) await page.locator('main').screenshot({ path: foto(`escala-${w}.png`) });
    ok(S.recusas === 0 && erros.length === 0, `${w}: Escala — sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }
  // a supervisão também vê a marca (sem a data de nascimento)
  for (const w of [375, 1280]) {
    const { ctx, page, erros } = await abrir(w, '/escala', { token: SUPERVISAO, espera: 'main' });
    const fim = Date.now() + 8000;
    let marcas = { menor: 0, admissao: 0, fora: [] };
    while (Date.now() < fim) {
      marcas = await marcasNaEscala(page);
      if (marcas.menor > 0) break;
      await page.waitForTimeout(150);
    }
    ok(marcas.menor > 0 && marcas.admissao > 0, `supervisão ${w}: vê as marcas na Escala (${marcas.menor}, ${marcas.admissao})`);
    ok(erros.length === 0, `supervisão ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  // a leitura das marcas que falha: a Escala avisa, e "Tentar de novo" traz as marcas
  {
    const { ctx, page, erros, S } = await abrir(375, '/escala', { espera: 'main' });
    await ctx.close();
    const a = await abrir(375, '/escala', { espera: 'main' });
    a.S.marcasFalha = true;
    await a.page.reload();
    await a.page.waitForSelector('main', { timeout: 20000 });
    let r = await chega(a.page.locator('main'), ['Não deu para ler as marcas "Menor de 18" e "Em admissão"; elas podem faltar ao lado dos nomes.', 'Tentar de novo']);
    ok(r.ok, `marcas falham: a Escala avisa (falta: ${r.faltam.join(' | ')})`);
    a.S.marcasFalha = false;
    await a.page.locator('main').getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(a.page.locator('main'), ['Menor de 18', 'Em admissão']);
    ok(r.ok && !r.t.includes('Não deu para ler as marcas'), 'marcas falham: "Tentar de novo" traz as marcas');
    ok(a.erros.length === 0 && erros.length === 0 && S.recusas === 0, `marcas falham: sem erro (${a.erros.join(' | ')})`);
    await a.ctx.close();
  }
  // o "Gerar escala" não oferece o MEI prestador; quem tem escala continua na lista (com e sem o vínculo informado)
  {
    const { ctx, page, erros } = await abrir(1280, '/escala', { espera: 'main' });
    await page.locator('button:has-text("Gerar escala") >> visible=true').first().click();
    const opcoes = page.locator('#gerar-escala-colaborador-id option');
    await opcoes.filter({ hasText: 'Rafael Exemplo' }).first().waitFor({ state: 'attached', timeout: 8000 });
    const nomes = (await opcoes.allTextContents()).map((t) => umaLinha(t));
    const tem = (nome) => nomes.some((n) => n.startsWith(nome));
    ok(tem('Fernanda Exemplo') && tem('Joana Exemplo') && tem('Rafael Exemplo'), `gerar escala: quem tem escala está na lista (${nomes.join(' | ')})`);
    ok(!tem('Elias Exemplo'), 'gerar escala: o MEI prestador não está na lista');
    ok(erros.length === 0, `gerar escala: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 5. Os estados da lista e da página ═════════════════════════════════════════════════════════════════════════
  // os filtros vão ao servidor; a busca fica nas linhas
  {
    const { ctx, page, erros, S } = await abrir(375, '/contratacao', { espera: '#admissoes-titulo' });
    await chega(page.locator('main'), ['Fernanda Exemplo']);
    await page.locator('[role="group"][aria-label="Situação"] button', { hasText: 'Link vencido' }).click();
    // A Joana já está na lista de antes do clique: quem espera só por ela confere a lista velha. Espera a Fernanda sair.
    await page.locator('main').getByText('Fernanda Exemplo').first().waitFor({ state: 'detached', timeout: 6000 }).catch(() => null);
    let r = await chega(page.locator('main'), ['Joana Exemplo da Silva Albuquerque']);
    ok(r.ok && !r.t.includes('Fernanda Exemplo') && S.pedidos.some((x) => x.includes('situacao=vencido')), `filtros: "Link vencido" pede ao servidor e mostra só a Joana (${S.pedidos.filter((x) => x.includes('/admissoes?')).join(' | ')})`);
    await page.locator('[role="group"][aria-label="Situação"] button', { hasText: 'Todas' }).click();
    await page.selectOption('#admissao-filtro-vinculo', 'clt_12x36');
    r = await chega(page.locator('main'), ['Joana Exemplo']);
    // A Joana já estava na lista do "Link vencido": a espera por ela passa antes de o filtro sair (ERR-1843). Espera o pedido.
    const pediuOVinculo = () => S.pedidos.some((x) => x.includes('situacao=todas&vinculo=clt_12x36'));
    for (const fim = Date.now() + 6000; !pediuOVinculo() && Date.now() < fim; ) await page.waitForTimeout(100);
    ok(pediuOVinculo(), 'filtros: o vínculo vai ao servidor');
    await page.selectOption('#admissao-filtro-vinculo', '');
    await page.fill('#admissao-busca', 'rafael');
    r = await chega(page.locator('main'), ['Rafael Exemplo']);
    await page.waitForTimeout(300);
    const t = ((await page.locator('main ul').first().textContent()) ?? '').replace(/\s+/g, ' ');
    ok(t.includes('Rafael Exemplo') && !t.includes('Fernanda Exemplo'), `filtros: a busca acha pelo nome sem acento e sem maiúscula (${umaLinha(t)})`);
    ok(erros.length === 0, `filtros: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  // a lista vazia e o "Nenhum link vencido"
  {
    const { ctx, page, erros, S } = await abrir(320, '/contratacao', { espera: '#admissoes-titulo' });
    S.listaVazia = true;
    await page.reload();
    await page.waitForSelector('#admissoes-titulo', { timeout: 20000 });
    let r = await chega(page.locator('main'), ['Ninguém em admissão', 'Quando você contratar alguém em Pessoas › Candidatos']);
    ok(r.ok, `vazio: "Ninguém em admissão" (falta: ${r.faltam.join(' | ')})`);
    let m = await medir(page);
    ok(m.length === 0, `vazio 320: nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    await page.locator('[role="group"][aria-label="Situação"] button', { hasText: 'Link vencido' }).click();
    r = await chega(page.locator('main'), ['Nenhum link vencido', 'Mandar um link novo']);
    ok(r.ok, `vazio: "Nenhum link vencido" (falta: ${r.faltam.join(' | ')})`);
    ok(erros.length === 0, `vazio: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  // a leitura que falha não vira "ninguém em admissão" (V37); "Tentar de novo" lê de novo
  {
    const { ctx, page, erros, S } = await abrir(375, '/contratacao', { espera: '#admissoes-titulo' });
    S.listaFalha = true;
    await page.reload();
    await page.waitForSelector('#admissoes-titulo', { timeout: 20000 });
    let r = await chega(page.locator('main'), ['Não deu para ler as admissões. Confira a internet e tente de novo.', 'Tentar de novo']);
    ok(r.ok && !r.t.includes('Ninguém em admissão'), `erro: a falha diz que não leu, nunca "ninguém" (${umaLinha(r.t)})`);
    const m = await medir(page);
    ok(m.length === 0, `erro 375: nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    S.listaFalha = false;
    await page.locator('main').getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(page.locator('main'), ['Fernanda Exemplo', 'Rafael Exemplo']);
    ok(r.ok, 'erro: "Tentar de novo" traz a lista');
    ok(erros.length === 0, `erro: sem erro de página (${erros.join(' | ')})`);
    await ctx.close();
  }
  // o módulo que não deu para ler; o módulo desligado; a supervisão — os dois últimos sem pedir a lista
  {
    const { ctx, page, erros, S } = await abrir(375, '/contratacao', { espera: 'main' });
    S.moduloFalha = true;
    S.pedidos.length = 0;
    await page.reload();
    await page.waitForSelector('main', { timeout: 20000 });
    let r = await chega(page.locator('main'), ['Não deu para ler as admissões. Confira a internet e tente de novo.', 'Tentar de novo']);
    ok(r.ok && !pediuLista(S), `módulo com erro: avisa e não pede a lista (${umaLinha(r.t)})`);
    S.moduloFalha = false;
    await page.locator('main').getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(page.locator('main'), ['Fernanda Exemplo']);
    ok(r.ok, 'módulo com erro: "Tentar de novo" lê o módulo e traz a lista');
    ok(erros.length === 0, `módulo com erro: sem erro de página (${erros.join(' | ')})`);
    await ctx.close();
  }
  for (const w of [320, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, '/contratacao', { espera: 'main', modulos: { vagas: true, contratacao: false } });
    const r = await chega(page.locator('main'), ['A admissão pelo Regem está desligada nesta empresa.', 'Visão C&O › Módulos do produto']);
    ok(r.ok, `módulo desligado ${w}: o aviso com o caminho (falta: ${r.faltam.join(' | ')})`);
    ok((await page.locator('main a', { hasText: 'Visão C&O › Módulos do produto' }).getAttribute('href')) === '/diretoria', `módulo desligado ${w}: o link leva à Visão C&O`);
    ok(!pediuLista(S), `módulo desligado ${w}: não pede a lista de admissões`);
    const m = await medir(page);
    ok(m.length === 0, `módulo desligado ${w}: nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `módulo desligado ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  for (const w of [320, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, '/contratacao', { token: SUPERVISAO, espera: 'main' });
    const r = await chega(page.locator('main'), ['Esta área é só do presidente e do gerente', 'A supervisão e a execução não veem o dossiê']);
    ok(r.ok, `supervisão ${w}: o cartão de só presidente e gerente (falta: ${r.faltam.join(' | ')})`);
    ok(!pediuLista(S) && !S.pedidos.some((x) => x.startsWith('GET /contratacao/ajustes')), `supervisão ${w}: não pede a lista nem os ajustes`);
    ok((await page.locator('.faixa-abas button', { hasText: 'Ajustes' }).count()) === 0, `supervisão ${w}: sem a parte Ajustes`);
    const m = await medir(page);
    ok(m.length === 0, `supervisão ${w}: nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    if (w === 320) await page.locator('main').screenshot({ path: foto(`supervisao-${w}.png`) });
    ok(erros.length === 0, `supervisão ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  // a admissão pronta: o selo, a faixa e o rodapé; o contrato anexado e o eSocial aceito
  for (const w of [320, 1280]) {
    const { ctx, page, erros } = await abrir(w, '/contratacao', { espera: '#admissoes-titulo' });
    await page.click('#admissao-abrir-a3');
    const g = dlg(page, 'Rafael Exemplo · admissão');
    await g.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    const r = await chega(g, ['Pronta para trabalhar', 'Pronta desde', 'A lista do que falta está completa: Rafael já pode ir para a Escala.', 'Assinado no papel', 'Aceito', 'Pronta para trabalhar desde'], 8000);
    ok(r.ok, `pronta ${w}: o selo, a faixa, o contrato anexado e o eSocial aceito (falta: ${r.faltam.join(' | ')})`);
    const m = await medir(page);
    ok(m.length === 0, `pronta ${w}: nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagados(page, '[role="dialog"]');
    ok(e.length === 0, `pronta ${w}: nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (w === 320) await fotosDasSecoes(g, 'gaveta-pronta', 320);
    ok(erros.length === 0, `pronta ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
