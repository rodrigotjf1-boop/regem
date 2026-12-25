// O servidor das contas a pagar, simulado para os roteiros de tela (`contas-a-pagar.mjs`). Os corpos têm a forma e os textos do
// que `backend/src/modules/contas-a-pagar/` devolve — `contas-leitura.service.ts` (a lista, "O que paga primeiro", as que não
// chegaram e a gaveta), `contas-a-pagar.service.ts` (as ações), `fornecedor-recebe.service.ts`, `quem-cobra.service.ts` e
// `contas-de-todo-mes.service.ts` —, e as ações mudam o estado como lá: a tela só mostra o que chega (ERR-1919).
// Nada aqui é de verdade: loja, pessoa, telefone, CNPJ, banco e conta são de exemplo.
import { responder, tokenFalso } from './comum.mjs';
import { png } from './foto-na-conversa.mjs';

export const HOJE = '2026-12-22';
export const AGORA = new Date('2026-12-22T15:00:00-03:00');
export const PIN = '730951';
export const FRASE = 'maré alta de sábado';

const id = (letra, n) => `${letra}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const CONTA = (n) => id('c', n);
export const FORNECEDOR = (n) => id('f', n);
export const CENTRO = id('a', 1);
export const AVENIDA = id('a', 2);
export const LOJAS = [
  { id: CENTRO, nome: 'Loja Centro' },
  { id: AVENIDA, nome: 'Loja Avenida Principal' },
];
const nomeDaLoja = (l) => LOJAS.find((x) => x.id === l)?.nome ?? null;

export const PRESIDENTE = tokenFalso({
  cat: 'presidente', perfil: 'presidente', nome: 'Paula Exemplo',
  perm: { financeiro: { ver: true, criar: true, editar: true }, ver_financeiro: true, cadastros: { ver: true, criar: true, editar: true, excluir: true } },
});
const gerente = (perm) => tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Gil Exemplo', uni: CENTRO, perm: { financeiro: { ver: true, criar: true, editar: true }, cadastros: { ver: true, criar: true, editar: true }, ...perm } });
export const GERENTE = gerente({ ver_financeiro: true });
export const GERENTE_SEM_VALORES = gerente({});

// ── as datas e o dinheiro, como o servidor escreve ───────────────────────────────────────────────────────────────────
const meioDia = (iso) => Date.parse(`${iso}T12:00:00Z`);
const somarDias = (iso, n) => new Date(meioDia(iso) + n * 86_400_000).toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((meioDia(b) - meioDia(a)) / 86_400_000);
const br = (iso) => iso.split('-').reverse().join('/');
const curto = (iso) => br(iso).slice(0, 5);
export const reais = (centavos) => (centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const quandoVence = (dia) => {
  const n = diasEntre(HOJE, dia);
  if (!n) return 'hoje';
  return `${n > 0 ? 'em' : 'há'} ${Math.abs(n)} ${Math.abs(n) === 1 ? 'dia' : 'dias'}`;
};

// ── os nomes ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const ROTULO = { segurada: 'Segurada por suspeita', conferir: 'A conferir', vencida: 'Vencida', vencelogo: 'Vence logo', comprovante: 'Esperando o comprovante', lancada: 'Lançada', paga: 'Paga' };
const ORDEM = ['segurada', 'conferir', 'vencida', 'vencelogo', 'comprovante', 'lancada', 'paga'];
const FILTROS = [
  ['todas', 'Todas'], ['segurada', 'Seguradas por suspeita'], ['conferir', 'A conferir'], ['vencida', 'Vencidas'], ['vencelogo', 'Vencem logo'], ['lancada', 'Lançadas'],
  ['comprovante', 'Esperando o comprovante'], ['paga', 'Pagas no mês'],
];
const CATEGORIAS = [
  ['fornecedor', 'Fornecedor'], ['luz', 'Luz'], ['agua', 'Água'], ['gas', 'Gás'], ['internet', 'Internet'], ['taxa', 'Taxa'], ['aluguel', 'Aluguel'], ['seguro', 'Seguro'], ['outra', 'Outra'],
];
const nomeDaCategoria = (c) => CATEGORIAS.find((x) => x[0] === c)?.[1] ?? 'Outra';
const SO_DO_PRESIDENTE = ['aluguel', 'seguro'];
const GRUPO = { consumo: ['luz', 'agua', 'gas', 'internet'], aluguel_e_seguro: ['aluguel', 'seguro'] };
const ORIGEM = { foto: 'Foto na conversa', mensagem: 'Mensagem encaminhada', recebimento: 'Recebimento', digitada: 'Lançada à mão' };

// ── as contas de exemplo ─────────────────────────────────────────────────────────────────────────────────────────────
const DICA = 'Código de barras certo não prova quem recebe: o boleto falso também confere. Por isso o Regem compara com o cadastro.';
const linhaDe = (oQue, naCobranca, comoDeveSer, confere, rotulo, grave = false) => ({ oQue, naCobranca, comoDeveSer, confere, rotulo, grave });
const evento = (texto, quem, quando, em) => ({ texto, quem, quando, em: `${em}-03:00` });
const LINHA_DIGITAVEL = '34190.00009 00000.000000 00000.000000 1 13520000048790';
const boletoLido = (valor) => ({ titulo: 'Linha digitável', valor, linha: true, texto: 'Os dígitos conferem, e o valor e o vencimento saíram do código.' });

export const outraConta = (n, campos) => conta(n, campos);
const conta = (n, campos) => ({
  id: CONTA(n), versao: `1.${n}`, base: 'conferir', saiu: null, quem: '', descricao: '', lojaId: CENTRO, valorCentavos: null, vencimento: null, pagaEm: null, categoria: 'fornecedor', origem: 'foto',
  recorrencia: 'nenhuma', corta: false, corte: null, novo: false, achado: null, semProva: false, suspeitas: [], porQueSegurei: [], quemRecebe: null, faixa: null, telefone: null, fornecedor: null, ehDeOrgao: false,
  codigo: { titulo: 'Código', valor: 'Nenhum', linha: false, texto: 'Entrou sem o código de barras.' }, jaPagueiEm: null, baixas: [],
  deOndeVeio: 'Foto na conversa, mandada por você hoje às 09:14.', foto: 'Ver a foto',
  historia: [evento('Chegou pela foto na conversa, mandada por você.', 'Você', 'hoje às 09:14', '2026-12-22T09:14:00')],
  ...campos,
});

export const contasDeExemplo = () => [
  conta(1, {
    base: 'segurada', quem: 'Distribuidora Exemplo', descricao: 'Nota 4471', valorCentavos: 318450, vencimento: '2026-12-28', fornecedor: { id: FORNECEDOR(1), nome: 'Distribuidora Exemplo' }, telefone: '(11) 3333-0001',
    suspeitas: ['Outro CNPJ recebe', 'Banco nunca usado'],
    porQueSegurei: [
      'Quem recebe é outro CNPJ: 98.765.432/0001-98, de "Cobrança Exemplo Ltda", e não o de Distribuidora Exemplo.',
      'O banco 208 nunca apareceu nos 14 boletos pagos de Distribuidora Exemplo, que vieram do 341.',
    ],
    quemRecebe: {
      coluna: 'Cadastro do fornecedor',
      linhas: [
        linhaDe('Quem recebe', 'Cobrança Exemplo Ltda', 'Distribuidora Exemplo', 'outro', 'Outro', true),
        linhaDe('CNPJ', '98.765.432/0001-98', '12.345.678/0001-95', 'diferente', 'Diferente', true),
        linhaDe('Banco', '208', '341', 'nunca_usado', 'Nunca usado', true),
      ],
      dica: DICA,
    },
    codigo: boletoLido('20890.00006 00000.000000 00000.000000 7 13500000318450'),
    historia: [
      evento('Chegou pela foto na conversa, mandada por você.', 'Você', 'hoje às 09:14', '2026-12-22T09:14:00'),
      evento('Segurada pelo Regem na hora: 2 motivos.', 'Regem', 'hoje às 09:14', '2026-12-22T09:14:01'),
    ],
  }),
  conta(2, {
    base: 'segurada', quem: 'Vigilância Sanitária', descricao: 'Taxa de licenciamento', lojaId: AVENIDA, valorCentavos: 125000, vencimento: '2026-12-22', categoria: 'taxa', origem: 'mensagem', ehDeOrgao: true,
    suspeitas: ['Caminho errado', 'Pix para pessoa física'],
    porQueSegurei: ['Vigilância Sanitária avisa que não cobra por mensagem, telefone nem e-mail. Esta chegou por mensagem.', 'Não é boleto: pede um Pix para uma pessoa física.'],
    quemRecebe: {
      coluna: 'Quem cobra de verdade',
      linhas: [
        linhaDe('Forma de cobrar', 'Pix', 'Guia emitida no site da prefeitura, paga no banco', 'diferente', 'Diferente', true),
        linhaDe('Por onde chegou', 'Mensagem', 'Nunca por mensagem, telefone nem e-mail', 'diferente', 'Diferente', true),
      ],
      dica: null,
    },
    codigo: { titulo: 'Código', valor: 'Nenhum', linha: false, texto: 'Não é boleto: é um pedido de Pix.' },
    deOndeVeio: 'Mensagem encaminhada por Gil Exemplo, gerente, ontem às 16:40.', foto: 'Ver a mensagem',
    historia: [
      evento('Mensagem encaminhada por Gil Exemplo, gerente.', 'Gil Exemplo, gerente', 'ontem às 16:40', '2026-12-21T16:40:00'),
      evento('Segurada pelo Regem na hora: 2 motivos.', 'Regem', 'ontem às 16:40', '2026-12-21T16:40:01'),
    ],
  }),
  conta(3, {
    quem: 'Ecad', descricao: 'Direitos de música', valorCentavos: 25111, vencimento: '2026-12-28', categoria: 'taxa',
    faixa: { tom: 'ok', titulo: 'Bate com o jeito certo de cobrar', texto: 'Ecad não é fornecedor do cadastro, por isso o Regem pergunta antes de lançar.' },
    quemRecebe: { coluna: 'Quem cobra de verdade', linhas: [linhaDe('Quem recebe', 'Ecad', 'Ecad', 'confere', 'Confere'), linhaDe('Banco', '237', '237', 'confere', 'Confere')], dica: null },
    codigo: boletoLido('23790.00009 00000.000000 00000.000000 3 13500000025111'),
  }),
  conta(4, {
    quem: 'Hortifruti Modelo', descricao: 'Pedido de verduras', valorCentavos: 48790, vencimento: '2026-12-30', novo: true,
    faixa: { tom: 'ouro', titulo: 'Fornecedor novo', texto: 'Não está no cadastro. Lançar cadastra o nome e o CNPJ; como ele recebe fica para você preencher em Cadastros › Fornecedores.' },
    quemRecebe: {
      coluna: 'Cadastro do fornecedor',
      linhas: [linhaDe('Quem recebe', 'Hortifruti Modelo', 'Não está no cadastro', 'novo', 'Fornecedor novo'), linhaDe('CNPJ', '98.765.432/0001-98', '—', 'novo', 'Fornecedor novo')],
      dica: DICA,
    },
    codigo: boletoLido(LINHA_DIGITAVEL),
  }),
  conta(5, {
    base: 'aberta', quem: 'Energia Alfa', descricao: 'Conta de novembro', lojaId: AVENIDA, valorCentavos: 118437, vencimento: '2026-12-07', categoria: 'luz', corta: true,
    corte: { avisoEm: '2026-12-17', recebidoEm: '2026-12-18', aPartirDe: '2027-01-04', ultimoDia: '2026-12-30' },
    quemRecebe: { coluna: 'Contas de todo mês', linhas: [linhaDe('Empresa no código', 'Energia Alfa', 'Energia Alfa', 'confere', 'Confere')], dica: DICA },
    codigo: { titulo: 'Código da conta', valor: '83600000011 8 84370000000 0 00000000000 0 00000000000 0', linha: true, texto: 'Conta de consumo: os dígitos conferem.' },
    deOndeVeio: 'Foto na conversa, mandada por Gil Exemplo, gerente, em 18/12.',
  }),
  conta(6, { base: 'aberta', quem: 'Internet Beta', descricao: 'Internet de dezembro', valorCentavos: 19990, vencimento: '2026-12-24', categoria: 'internet', corta: true, origem: 'digitada', foto: null, deOndeVeio: 'Lançada à mão por Gil Exemplo, gerente, em 15/12.' }),
  conta(7, {
    base: 'esperando', quem: 'Bebidas Modelo', descricao: 'Nota 880', valorCentavos: 96540, vencimento: '2026-12-21', jaPagueiEm: 'hoje às 10:02', fornecedor: { id: FORNECEDOR(3), nome: 'Bebidas Modelo' },
    achado: { linhaId: id('e', 1), descricao: 'PAG BOLETO BEBIDAS MODELO', dia: '2026-12-21', valorCentavos: 96540 }, codigo: boletoLido('00190.00009 00000.000000 00000.000000 1 13430000096540'),
  }),
  conta(8, { base: 'aberta', quem: 'Imobiliária Exemplo', descricao: 'Aluguel de janeiro', valorCentavos: 650000, vencimento: '2027-01-05', categoria: 'aluguel', recorrencia: 'mensal', origem: 'digitada', foto: null, deOndeVeio: 'Lançada à mão por você em 02/11, repete todo mês.' }),
  conta(9, {
    base: 'paga', quem: 'Gelo Exemplo', descricao: 'Gelo da semana', valorCentavos: 24000, vencimento: '2026-12-14', pagaEm: '2026-12-14', origem: 'recebimento', foto: null, deOndeVeio: 'Recebimento conferido em 10/12.',
    baixas: [{ dia: '2026-12-14', valorCentavos: 24000, texto: 'Com o seu PIN de aprovação, em 14/12, com a foto do comprovante.', comFoto: true }],
  }),
  conta(10, {
    base: 'paga', quem: 'Gráfica Exemplo', descricao: 'Cardápios impressos', lojaId: AVENIDA, valorCentavos: 38000, vencimento: '2026-12-10', pagaEm: '2026-12-10', categoria: 'outra', origem: 'digitada', foto: null, semProva: true,
    deOndeVeio: 'Lançada à mão por você em 01/12.', baixas: [{ dia: '2026-12-10', valorCentavos: 38000, texto: 'Em 10/12, sem o comprovante.', comFoto: false }],
  }),
];

const FALTAM = () => [
  { id: id('d', 1), lojaId: CENTRO, titulo: 'Luz · Loja Centro', texto: 'Energia Alfa · costuma chegar até o dia 12 · já são 10 dias', dias: 10, nome: 'Energia Alfa', categoria: 'luz' },
  { id: id('d', 2), lojaId: AVENIDA, titulo: 'Água · Loja Avenida Principal', texto: 'costuma chegar até o dia 15 · já são 7 dias', dias: 7, nome: 'Água', categoria: 'agua' },
];
const DE_TODO_MES = () => [
  { id: id('d', 1), nome: 'Luz', empresa: 'Energia Alfa', lojaId: CENTRO, loja: 'Loja Centro', dia: 12, quando: 'Dia 12', corta: true, deFabrica: true },
  { id: id('d', 2), nome: 'Água', empresa: null, lojaId: AVENIDA, loja: 'Loja Avenida Principal', dia: null, quando: 'Dia 15', corta: true, deFabrica: true },
  { id: id('d', 3), nome: 'Gás', empresa: null, lojaId: CENTRO, loja: 'Loja Centro', dia: null, quando: 'Ainda não sei: aprendo com as contas que chegarem', corta: true, deFabrica: true },
  { id: id('d', 4), nome: 'Contador', empresa: null, lojaId: CENTRO, loja: 'Loja Centro', dia: null, quando: 'Lançada à mão, repete todo mês', corta: false, deFabrica: false },
];
const QUEM_COBRA = () => [
  {
    id: id('b', 1), nome: 'Ecad', daDms: true, comoCobra: 'Boleto do Bradesco, que começa com 237, tirado no site do Ecad.', seguraSeVierPor: ['Pix', 'mensagem'],
    fontes: [{ codigo: 'F1', texto: 'Ecad, como pagar', url: 'https://papel.exemplo.test/ecad' }], deOnde: 'Conferida em 14/12/2026', versao: null, formulario: null,
  },
  {
    id: id('b', 2), nome: 'Vigilância Sanitária', daDms: true, comoCobra: 'Guia emitida no site da prefeitura, paga no banco.', seguraSeVierPor: ['mensagem', 'telefone', 'e-mail'],
    fontes: [{ codigo: 'F2', texto: 'Prefeitura, aviso de cobrança falsa', url: 'https://papel.exemplo.test/vigilancia' }], deOnde: 'Conferida em 14/12/2026', versao: null, formulario: null,
  },
  {
    id: id('b', 3), nome: 'Condomínio Exemplo', daDms: false, comoCobra: 'Boleto em papel do banco 341. Nunca por Pix', seguraSeVierPor: ['Pix'], fontes: [], deOnde: 'Por você, em 10/12/2026: "Contrato do aluguel"', versao: '1.1',
    formulario: { nome: 'Condomínio Exemplo', banco: '341', canal: 'boleto_papel', nunca: 'Nunca por Pix', comoSabe: 'Contrato do aluguel' },
  },
];
const RECEBE = () => ({
  [FORNECEDOR(1)]: {
    nome: 'Distribuidora Exemplo', versao: '5.1', sobre: 'Fornecedor desde 03/2025 · 14 boletos pagos',
    contato: { quemAtende: 'Dona Lia', telefone: '(11) 3333-0001', email: 'vendas@exemplo.test' },
    recebe: { cnpj: '12.345.678/0001-95', conta: 'Banco 341, agência 0001, conta •••21-0', contaDeAntes: null, pix: 'CNPJ: •••0001-95', bancosDosBoletos: '341', bancosVistos: 'Visto nos 14 boletos pagos desde 03/2025' },
    mudouSemPin: [], oQueMudou: [{ quando: 'em 10/03/2025', quem: 'Paula Exemplo', texto: 'Cadastro criado com o CNPJ 12.345.678/0001-95.' }], segurada: CONTA(1),
    formulario: { cnpj: '12.345.678/0001-95', banco: '341', agencia: '0001', conta: '•••21-0', pixTipo: 'cnpj', pix: '•••0001-95', marca: 'Liguei para o fornecedor no (11) 3333-0001, o número do cadastro' },
  },
  [FORNECEDOR(2)]: {
    nome: 'Papelaria Sem Dados', versao: '7.1', sobre: 'Fornecedor desde 11/2026 · nenhum boleto pago', contato: { quemAtende: null, telefone: null, email: null },
    recebe: { cnpj: null, conta: null, contaDeAntes: null, pix: null, bancosDosBoletos: null, bancosVistos: null }, mudouSemPin: [], oQueMudou: [], segurada: null,
    formulario: { cnpj: '', banco: '', agencia: '', conta: null, pixTipo: '', pix: null, marca: 'Falei com o fornecedor por um contato que eu já tinha' },
  },
});

/** Um servidor novo, com as contas de exemplo. `campos` muda o que o caso pede (o gerente, sem valores, vazio, desligada…). */
export function servidor(campos = {}) {
  return {
    nivel: 'presidente', veValores: true, cadastra: true, pin: 'aprovacao', ligada: true, vazia: false, lojas: LOJAS, extrato: { ate: '2026-12-21', semExtrato: [] }, porPagina: 50, documentosModo: 'sozinho', documentosLigado: true,
    contas: contasDeExemplo(), faltam: FALTAM(), todoMes: DE_TODO_MES(), quemCobra: QUEM_COBRA(), recebe: RECEBE(), passo: 10, novas: 0,
    falhas: [], atrasos: {}, pedidos: [], envios: [], porChave: {},
    // "Avisar o presidente" (o gerente): ele recebe os avisos pelo Mister, e de quais contas e fornecedores já pediram.
    presidenteRecebe: true, pediram: new Set(),
    // A tela de sempre (com a conferência desligada, ou no servidor da loja): a lista do Financeiro.
    titulos: [
      { id: 't-1', tipo: 'pagar', descricao: 'Conta de luz', categoria: 'Luz', valor: '1184.37', vencimento: '2026-12-07', recorrencia: 'nenhuma', status: 'aberto' },
      { id: CONTA(9), tipo: 'pagar', descricao: 'Gelo da semana', categoria: 'Fornecedor', valor: '240.00', vencimento: '2026-12-14', recorrencia: 'nenhuma', status: 'pago' },
      { id: 't-3', tipo: 'receber', descricao: 'Evento de janeiro', categoria: null, valor: '480.00', vencimento: '2026-12-29', recorrencia: 'nenhuma', status: 'aberto' },
    ],
    ...campos,
  };
}
export const doGerente = (campos = {}) => servidor({ nivel: 'gerente', cadastra: false, extrato: null, ...campos });

// ── as regras da lista (as de `contas.regras.ts`) ────────────────────────────────────────────────────────────────────
const situacaoDe = (c) => {
  if (c.base === 'segurada' || c.base === 'conferir' || c.base === 'paga') return c.base;
  if (c.base === 'esperando') return 'comprovante';
  if (c.vencimento && c.vencimento < HOJE) return 'vencida';
  return c.vencimento && c.vencimento <= somarDias(HOJE, 7) ? 'vencelogo' : 'lancada';
};
const quandoDe = (c, s) => (s === 'paga' ? `paga em ${br(c.pagaEm)}` : c.vencimento ? quandoVence(c.vencimento) : null);
function chipsDe(c, s) {
  const L = [];
  if (c.corte && s !== 'paga') L.push({ tipo: 'corte', nome: 'Aviso de corte' });
  else if (c.corta && s !== 'paga' && s !== 'segurada') L.push({ tipo: 'corta', nome: 'Corta a loja' });
  if (c.novo && (s === 'conferir' || s === 'segurada')) L.push({ tipo: 'fornecedor_novo', nome: 'Fornecedor novo' });
  if (c.achado && s === 'comprovante') L.push({ tipo: 'extrato', nome: 'Achado no extrato' });
  if (c.semProva && s === 'paga') L.push({ tipo: 'sem_comprovante', nome: 'Sem o comprovante' });
  return L;
}
const doPresidente = (S) => S.nivel === 'presidente';
const lojasDe = (S) => (doPresidente(S) ? S.lojas : [LOJAS[0]]);
const visiveis = (S) => (S.vazia ? [] : S.contas.filter((c) => c.base !== 'fora' && (doPresidente(S) || (c.lojaId === CENTRO && !SO_DO_PRESIDENTE.includes(c.categoria)))));

function naLista(S, c) {
  const s = situacaoDe(c);
  return {
    id: c.id, situacao: s, rotulo: ROTULO[s], quem: c.quem, descricao: c.descricao, lojaId: c.lojaId, loja: nomeDaLoja(c.lojaId), valorCentavos: S.veValores ? c.valorCentavos : null, vencimento: c.vencimento,
    pagaEm: c.pagaEm, quando: quandoDe(c, s), categoria: c.categoria, categoriaNome: nomeDaCategoria(c.categoria), origem: c.origem, origemNome: ORIGEM[c.origem], chips: chipsDe(c, s), suspeitas: s === 'segurada' ? c.suspeitas : [],
  };
}
const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function listar(S, q) {
  if (!S.ligada) return { ligada: false };
  const categoria = q.get('categoria');
  const loja = q.get('unidadeId');
  const busca = semAcento(q.get('busca') ?? '');
  let base = visiveis(S);
  if (categoria) base = base.filter((c) => (GRUPO[categoria] ?? [categoria]).includes(c.categoria));
  if (loja) base = base.filter((c) => c.lojaId === loja);
  if (busca) base = base.filter((c) => [c.quem, c.descricao, nomeDaLoja(c.lojaId), S.veValores && c.valorCentavos ? reais(c.valorCentavos) : ''].some((x) => semAcento(x).includes(busca)));
  const n = Object.fromEntries(FILTROS.map(([s]) => [s, s === 'todas' ? base.length : base.filter((c) => situacaoDe(c) === s).length]));
  const situacao = q.get('situacao');
  const itens = (situacao ? base.filter((c) => situacaoDe(c) === situacao) : base).sort(
    (a, b) => ORDEM.indexOf(situacaoDe(a)) - ORDEM.indexOf(situacaoDe(b)) || (a.vencimento ?? '9999').localeCompare(b.vencimento ?? '9999') || a.id.localeCompare(b.id),
  );
  const pagina = Math.min(Number(q.get('pagina') ?? 1), Math.max(1, Math.ceil(itens.length / S.porPagina)));
  return {
    ligada: true, hoje: HOJE, veValores: S.veValores, lojas: lojasDe(S), categorias: CATEGORIAS.filter(([c]) => doPresidente(S) || !SO_DO_PRESIDENTE.includes(c)).map(([c, nome]) => ({ id: c, nome })),
    extrato: doPresidente(S) ? S.extrato : null, filtros: FILTROS.map(([s, nome]) => ({ situacao: s, nome, n: n[s] })), total: itens.length, pagina, porPagina: S.porPagina,
    itens: itens.slice((pagina - 1) * S.porPagina, pagina * S.porPagina).map((c) => naLista(S, c)),
  };
}

function primeiro(S) {
  const ate = somarDias(HOJE, 7);
  const vez = (c) => (c.corte ? 0 : c.corta ? 1 : 2);
  const contas = visiveis(S)
    .filter((c) => ['vencida', 'vencelogo', 'conferir'].includes(situacaoDe(c)) && c.vencimento && c.vencimento <= ate)
    .sort((a, b) => vez(a) - vez(b) || a.vencimento.localeCompare(b.vencimento) || a.id.localeCompare(b.id));
  const soma = contas.reduce((s, c) => s + (c.valorCentavos ?? 0), 0);
  const porque = (c) => {
    const vence = `${c.vencimento < HOJE ? 'venceu' : 'vence'} ${quandoVence(c.vencimento)}`;
    if (c.corte) return `Aviso de corte: corte possível a partir de ${br(c.corte.aPartirDe)}`;
    if (c.corta) return `Corta a loja · ${vence}`;
    return situacaoDe(c) === 'conferir' ? `A conferir · ${vence}` : `${vence[0].toUpperCase()}${vence.slice(1)}`;
  };
  const n = contas.length;
  return {
    ate,
    frase: n
      ? `Até ${br(ate)}, ${n} ${n === 1 ? 'conta' : 'contas'} ${S.veValores ? `${n === 1 ? 'soma' : 'somam'} R$ ${reais(soma)}` : `${n === 1 ? 'pede' : 'pedem'} pagamento`}. Se não der para todas, primeiro o que corta a loja.`
      : 'Nada vence nos próximos 7 dias.',
    total: n,
    contas: contas.map((c) => ({
      id: c.id, nome: GRUPO.consumo.includes(c.categoria) ? `${nomeDaCategoria(c.categoria)} · ${c.quem}` : c.quem, valorCentavos: S.veValores ? c.valorCentavos : null, loja: nomeDaLoja(c.lojaId), vencimento: c.vencimento,
      situacao: situacaoDe(c), porque: porque(c),
    })),
  };
}

// ── a gaveta (a de `contas-leitura.service.ts` › `ver`) ──────────────────────────────────────────────────────────────
function acoesDe(S, c) {
  if (!doPresidente(S)) return c.base === 'conferir' ? ['lancar'] : c.base === 'segurada' ? ['avisar_presidente'] : [];
  if (c.base === 'segurada') return ['descartar', 'liberar'];
  if (c.base === 'conferir') return ['descartar', 'lancar'];
  const fecha = ['baixa_com_pin', ...(c.achado ? ['baixa_pelo_extrato'] : [])];
  if (c.base === 'aberta') return ['desfazer_lancamento', 'ja_paguei', ...fecha];
  if (c.base === 'esperando') return ['desfazer_ja_paguei', ...fecha];
  return ['desfazer_baixa'];
}
function faixaDe(S, c, s) {
  if (s === 'segurada')
    return {
      tom: 'crit', titulo: 'Segurada por suspeita: ainda não é conta',
      texto: doPresidente(S)
        ? 'Antes de liberar, ligue para quem cobra no número que já está no cadastro, nunca no número do boleto ou da mensagem.'
        : 'Só o presidente libera, com o PIN e o motivo. Avise-o se você conhece esta cobrança.',
    };
  if (s === 'conferir') return c.faixa;
  if (s === 'vencida') return { tom: 'crit', titulo: `Venceu em ${br(c.vencimento)} e não tem baixa`, texto: c.corte ? 'Tem aviso de corte. Está no alto do "O que paga primeiro".' : 'Se já foi paga, dê baixa.' };
  if (s === 'comprovante')
    return c.achado && doPresidente(S)
      ? { tom: 'ok', titulo: 'Achei o pagamento no extrato', texto: 'Um toque em "Dar baixa pelo extrato" fecha a conta.' }
      : { tom: 'info', titulo: 'Esperando o comprovante', texto: `Alguém tocou "Já paguei" ${c.jaPagueiEm}. A conta parou de avisar. Falta a prova: o pagamento no extrato ou o PIN.` };
  if (s === 'paga')
    return c.semProva
      ? { tom: 'ouro', titulo: `Paga em ${br(c.pagaEm)}, sem o comprovante`, texto: 'A baixa entrou sem o extrato e sem o PIN de aprovação. Se a conta não foi paga, desfaça a baixa.' }
      : { tom: 'ok', titulo: `Paga em ${br(c.pagaEm)}`, texto: c.baixas[0]?.texto ?? '' };
  return null;
}
function esperaDe(S, c) {
  if (c.base !== 'esperando' || (c.achado && doPresidente(S))) return null;
  if (!doPresidente(S)) return 'Quem confere o pagamento é o presidente.';
  return S.extrato?.ate ? `Ainda não achei no extrato, que foi importado até ${curto(S.extrato.ate)}. Procuro de novo quando o próximo entrar.` : 'Não há extrato importado em Banco e repasses. A baixa fica com o PIN.';
}
function verConta(S, c) {
  const s = situacaoDe(c);
  const acoes = acoesDe(S, c);
  const aberta = c.base === 'aberta' || c.base === 'esperando';
  return {
    id: c.id, versao: c.versao, situacao: s, rotulo: ROTULO[s], chips: chipsDe(c, s), quem: c.quem, descricao: c.descricao, lojaId: c.lojaId, loja: nomeDaLoja(c.lojaId), veValores: S.veValores,
    valorCentavos: S.veValores ? c.valorCentavos : null, faltaCentavos: null, vencimento: c.vencimento, quando: quandoDe(c, s), categoria: c.categoria, categoriaNome: nomeDaCategoria(c.categoria), recorrencia: c.recorrencia,
    corta: c.corta, fornecedor: c.fornecedor, faixa: faixaDe(S, c, s), porQueSegurei: c.base === 'segurada' ? c.porQueSegurei : [], quemRecebe: c.quemRecebe,
    codigo: S.veValores || !c.codigo.linha ? c.codigo : { titulo: c.codigo.titulo, valor: 'Conferido', linha: false, texto: `${c.codigo.texto} O número mostra o valor, e o seu perfil não vê valores.` },
    corte: c.corte,
    pagamento: {
      jaPaguei: c.base === 'esperando' ? `"Já paguei" ${c.jaPagueiEm}.` : null, achado: aberta && doPresidente(S) ? c.achado : null, extratoAte: aberta && doPresidente(S) ? (S.extrato?.ate ?? null) : null, espera: esperaDe(S, c),
      baixas: c.base === 'paga' ? c.baixas.map((b) => ({ ...b, valorCentavos: S.veValores ? b.valorCentavos : null, comFoto: b.comFoto && S.veValores })) : [],
    },
    deOndeVeio: { texto: c.deOndeVeio, foto: S.veValores ? c.foto : null },
    oQueAconteceu: c.historia, acoes,
    lancar: acoes.includes('lancar') ? { cadastra: c.novo && S.cadastra, semValor: !c.valorCentavos } : null,
    liberar: acoes.includes('liberar')
      ? {
          telefone: c.telefone, temCadastro: !!c.fornecedor, semValor: !c.valorCentavos,
          marca: c.telefone ? `Liguei para o fornecedor no ${c.telefone}, o número do cadastro, e ele confirmou este boleto` : 'Conferi esta cobrança pelo caminho oficial de quem cobra, e ela é de verdade',
        }
      : null,
    ehDeOrgao: c.ehDeOrgao,
  };
}

// ── as escritas ──────────────────────────────────────────────────────────────────────────────────────────────────────
class Recusa extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.corpo = { statusCode: status, message, code, ...(details ? { details } : {}) };
  }
}
const MUDOU = 'Esta conta mudou enquanto você olhava. Veja como ela está agora e tente de novo.';
const conferirPin = (S, corpo) => {
  if (S.pin === 'criar') throw new Recusa(403, 'SEM_PIN', 'Crie antes o seu PIN de aprovação.');
  if (corpo.pin !== PIN) throw new Recusa(403, 'PIN_ERRADO', 'PIN errado. Você ainda tem 4 tentativas.');
};
const mudou = (S, c, texto) => {
  c.versao = `${++S.passo}.1`;
  c.historia = [...c.historia, evento(texto, 'Você', 'hoje às 15:00', '2026-12-22T15:00:00')];
};
const saida = (c, mais = {}) => ({ ok: true, id: c.id, situacao: c.base === 'fora' ? c.saiu : situacaoDe(c), tituloId: ['aberta', 'esperando', 'paga'].includes(c.base) ? c.id.replace(/^c/, '9') : null, ...mais });

const ACOES = {
  lancar(S, c, corpo) {
    conferirPin(S, corpo);
    Object.assign(c, { base: 'aberta', categoria: corpo.categoria, novo: c.novo && !corpo.cadastrarFornecedor });
    mudou(S, c, 'Lançada com o PIN de aprovação. Avisos de vencimento ligados.');
  },
  liberar(S, c, corpo) {
    conferirPin(S, corpo);
    c.base = 'aberta';
    mudou(S, c, `Liberada com o PIN de aprovação. Motivo: "${corpo.motivo}". O cadastro não mudou.`);
  },
  descartar(S, c) {
    Object.assign(c, { base: 'fora', saiu: 'descartada' });
    mudou(S, c, 'Descartada.');
  },
  'desfazer-lancamento'(S, c) {
    Object.assign(c, { base: 'fora', saiu: 'desfeita' });
    mudou(S, c, 'Lançamento desfeito: a conta saiu da lista.');
  },
  'ja-paguei'(S, c) {
    Object.assign(c, { base: 'esperando', jaPagueiEm: 'hoje às 15:00' });
    mudou(S, c, '"Já paguei". A conta parou de avisar.');
  },
  'desfazer-ja-paguei'(S, c) {
    Object.assign(c, { base: 'aberta', jaPagueiEm: null });
    mudou(S, c, 'Desfez o "já paguei": a conta voltou a avisar.');
  },
  'baixa-pelo-extrato'(S, c, corpo) {
    if (corpo.linhaId !== c.achado?.linhaId) throw new Recusa(409, 'LINHA_NAO_SERVE', 'Esta linha do extrato não serve para esta conta.');
    Object.assign(c, { base: 'paga', pagaEm: c.achado.dia, baixas: [{ dia: c.achado.dia, valorCentavos: c.valorCentavos, texto: `Pelo extrato: ${c.achado.descricao}, R$ ${reais(c.achado.valorCentavos)}, em ${curto(c.achado.dia)}. Você confirmou com um toque.`, comFoto: false }] });
    mudou(S, c, `Baixa em ${curto(c.pagaEm)}, pelo extrato.`);
  },
  'baixa-com-pin'(S, c, corpo) {
    conferirPin(S, corpo);
    Object.assign(c, { base: 'paga', pagaEm: corpo.pagoEm, semProva: false, baixas: [{ dia: corpo.pagoEm, valorCentavos: c.valorCentavos, texto: `Com o seu PIN de aprovação, em ${curto(corpo.pagoEm)}${corpo.comprovanteRef ? ', com a foto do comprovante' : ''}.`, comFoto: !!corpo.comprovanteRef }] });
    mudou(S, c, `Baixa em ${curto(c.pagaEm)}, com o PIN de aprovação.`);
  },
  'desfazer-baixa'(S, c) {
    Object.assign(c, { base: 'aberta', pagaEm: null, semProva: false, baixas: [], jaPagueiEm: null });
    mudou(S, c, 'Baixa desfeita: a conta voltou para a lista.');
  },
};

/** Estes números dizem o que acontece com o boleto digitado: o primeiro fica segurado; o segundo já tinha chegado. */
export const LINHA_SEGURADA = '20890000060000000000000000000000713500000318450';
export const LINHA_QUE_JA_CHEGOU = '34190000090000000000000000000000113520000048790';
export const LINHA_BOA = '00190000090000000000000000000000113600000015000';

function lancarAMao(S, corpo) {
  const antes = S.porChave[corpo.chave];
  if (antes) return { ...antes, repetido: true };
  if (corpo.linhaDigitavel === LINHA_QUE_JA_CHEGOU) throw new Recusa(409, 'CONTA_JA_CHEGOU', 'Esta cobrança já chegou: é a de Hortifruti Modelo, que está em "A conferir".', { id: CONTA(4) });
  conferirPin(S, corpo);
  const segura = corpo.linhaDigitavel === LINHA_SEGURADA;
  const nova = conta(100 + ++S.novas, {
    base: segura ? 'segurada' : 'aberta', quem: corpo.descricao, descricao: corpo.descricao, lojaId: corpo.lojaId ?? CENTRO, valorCentavos: Math.round(Number(corpo.valor) * 100), vencimento: corpo.vencimento ?? null, categoria: corpo.categoria,
    recorrencia: corpo.recorrencia ?? 'nenhuma', origem: 'digitada', foto: null, deOndeVeio: 'Lançada à mão por você hoje às 15:00.',
    ...(segura ? { suspeitas: ['Banco nunca usado'], porQueSegurei: ['O banco 208 nunca apareceu nos 14 boletos pagos de Distribuidora Exemplo, que vieram do 341.'], telefone: '(11) 3333-0001', fornecedor: { id: FORNECEDOR(1), nome: 'Distribuidora Exemplo' } } : {}),
    historia: [evento('Lançada à mão por você.', 'Você', 'hoje às 15:00', '2026-12-22T15:00:00')],
  });
  S.contas.push(nova);
  return (S.porChave[corpo.chave] = saida(nova, segura ? { motivos: ['banco_nunca_usado'] } : {}));
}

/** "Avisar o presidente", com as frases de `aviso-ao-presidente.service.ts`. `anotar`: o que fica gravado na primeira vez. */
function pedirAoPresidente(S, alvo, frase, anotar = () => {}) {
  if (!S.presidenteRecebe) return { avisado: false, frase: 'O presidente não recebe este aviso pelo Mister. Conte a ele você mesmo.' };
  if (S.pediram.has(alvo)) return { avisado: true, frase: 'O presidente já foi avisado.' };
  S.pediram.add(alvo);
  anotar();
  return { avisado: true, frase };
}

function verFornecedor(S, chave) {
  const f = S.recebe[chave];
  if (!f) throw new Recusa(404, 'FORNECEDOR_NAO_ENCONTRADO', 'Fornecedor não encontrado.');
  const p = doPresidente(S);
  return {
    id: chave, ...f, recebe: p ? f.recebe : { ...f.recebe, conta: f.recebe.conta && 'Cadastrada', contaDeAntes: null, pix: f.recebe.pix && 'Cadastrada' }, oQueMudou: p ? f.oQueMudou : [], segurada: p ? f.segurada : null,
    acoes: p ? ['mudar', 'contato'] : ['contato', 'avisar_presidente'], formulario: p ? f.formulario : null,
  };
}

const JA = { criadoEm: '2026-12-22T18:00:00.000Z' };
const paginaDoPin = (S) => (S.pin === 'criar' ? { tipo: 'criar', frase: null } : { tipo: 'aprovacao', frase: FRASE });

/** Uma resposta da API: o corpo, ou `Recusa`. `undefined` = a rota não é desta simulação. */
function rotear(S, metodo, p, q, corpo) {
  const chave = `${metodo} ${p}`;
  const dasContas = p.startsWith('/contas-a-pagar') || p === '/fornecedores/recebe/pin' || /^\/fornecedores\/[^/]+\/(recebe|contato|avisar-presidente)$/.test(p);
  if (dasContas && !S.ligada && chave !== 'GET /contas-a-pagar') throw new Recusa(409, 'CONTAS_DESLIGADAS', 'A conferência das contas está desligada.');
  switch (chave) {
    case 'GET /modulos/meus': return {};
    case 'GET /contas-a-pagar': return listar(S, q);
    case 'GET /contas-a-pagar/primeiro': return primeiro(S);
    case 'GET /contas-a-pagar/nao-chegaram': return { contas: S.vazia ? [] : S.faltam.filter((c) => doPresidente(S) || c.lojaId === CENTRO) };
    case 'GET /contas-a-pagar/pin': return paginaDoPin(S);
    case 'GET /fornecedores/recebe/pin': return paginaDoPin(S);
    case 'GET /contas-a-pagar/quem-cobra': return { linhas: S.quemCobra };
    case 'GET /contas-a-pagar/de-todo-mes': return { lojas: S.lojas, contas: S.todoMes };
    case 'POST /contas-a-pagar/lancar-a-mao': return lancarAMao(S, corpo);
    case 'POST /contas-a-pagar/quem-cobra': {
      conferirPin(S, corpo);
      const nova = {
        id: id('b', 10 + ++S.novas), nome: corpo.nome, daDms: false, comoCobra: corpo.banco ? `Boleto do banco ${corpo.banco}` : 'Boleto', seguraSeVierPor: corpo.nunca ? ['Pix'] : [], fontes: [],
        deOnde: `Por você, em ${br(HOJE)}${corpo.comoSabe ? `: "${corpo.comoSabe}"` : ''}`, versao: `${++S.passo}.0`, formulario: { nome: corpo.nome, banco: corpo.banco ?? '', canal: corpo.canal, nunca: corpo.nunca ?? '', comoSabe: corpo.comoSabe ?? '' },
      };
      S.quemCobra.push(nova);
      return { ok: true, id: nova.id };
    }
    case 'POST /contas-a-pagar/de-todo-mes': {
      const loja = corpo.lojaId ?? CENTRO;
      const ja = S.todoMes.find((m) => m.lojaId === loja && semAcento(m.nome) === semAcento(corpo.nome));
      const quando = corpo.dia ? `Dia ${corpo.dia}` : 'Ainda não sei: aprendo com as contas que chegarem';
      if (ja) {
        Object.assign(ja, { dia: corpo.dia ?? null, corta: corpo.corta, quando });
        return { ok: true, id: ja.id, jaEstava: true };
      }
      const nova = { id: id('d', 10 + ++S.novas), nome: corpo.nome, empresa: null, lojaId: loja, loja: nomeDaLoja(loja), dia: corpo.dia ?? null, quando, corta: corpo.corta, deFabrica: false };
      S.todoMes.push(nova);
      return { ok: true, id: nova.id };
    }
    case 'GET /mister/conversa':
    case 'PATCH /mister/conversa':
      if (metodo === 'PATCH') S.documentosModo = corpo.documentosModo ?? S.documentosModo;
      return { conversa: { documentosLigado: S.documentosLigado, documentosModo: S.documentosModo }, disponivel: { documentos: true, notas: true, resumoEmArquivo: true, imagem: true } };
    case 'PATCH /mister/pin-de-aprovacao':
      S.pin = 'aprovacao';
      return { disponivel: true, criadoEm: JA.criadoEm, trocadoEm: JA.criadoEm };
    case 'POST /midia/upload': return { url: 'https://papel.exemplo.test/enviada.png' };
    case 'GET /fornecedores': return Object.entries(S.recebe).map(([f, x]) => ({ id: f, nome: x.nome, cnpj: x.formulario.cnpj || null, contato: x.contato.quemAtende, telefone: x.contato.telefone, email: x.contato.email, obs: null }));
    case 'GET /financeiro/resumo': return { aPagar: 2350.9, aReceber: 480, saldoCaixa: 5120.4 };
    case 'GET /financeiro/fluxo': return { horizonteDias: 30, saldoFinal: 0, projecao: [] };
    case 'GET /financeiro/dre': return null;
    case 'GET /empresas': return { mirrorDias: 60, snapshotHora: '06:00' };
    case 'GET /financeiro/formas-pagamento': return [{ id: 'fp-1', nome: 'Pix', tipo: 'pix', ativo: true }];
    case 'GET /financeiro/titulos': return S.titulos.filter((t) => (!q.get('tipo') || t.tipo === q.get('tipo')) && (!q.get('status') || t.status === q.get('status')));
    case 'GET /unidades': return LOJAS.map((l) => ({ ...l, cidade: null, endereco: null }));
    default:
  }
  let m = p.match(/^\/contas-a-pagar\/quem-cobra\/([^/]+)$/);
  if (m && metodo === 'PUT') {
    const l = S.quemCobra.find((x) => x.id === m[1]);
    if (!l || corpo.versao !== l.versao) throw new Recusa(409, 'LINHA_MUDOU', 'Esta linha mudou enquanto você olhava. Veja como ela está agora.');
    conferirPin(S, corpo);
    Object.assign(l, { nome: corpo.nome, versao: `${++S.passo}.0`, comoCobra: corpo.banco ? `Boleto do banco ${corpo.banco}` : 'Boleto', formulario: { nome: corpo.nome, banco: corpo.banco ?? '', canal: corpo.canal, nunca: corpo.nunca ?? '', comoSabe: corpo.comoSabe ?? '' } });
    return { ok: true, id: l.id };
  }
  m = p.match(/^\/contas-a-pagar\/de-todo-mes\/([^/]+)\/nao-vem-mais$/);
  if (m && metodo === 'POST') {
    S.faltam = S.faltam.filter((x) => x.id !== m[1]);
    S.todoMes = S.todoMes.filter((x) => x.id !== m[1]);
    return { ok: true, id: m[1] };
  }
  m = p.match(/^\/contas-a-pagar\/([^/]+)(?:\/([a-z-]+))?$/);
  if (m) {
    const c = S.contas.find((x) => x.id === m[1]);
    const daPessoa = c && (c.base === 'fora' ? doPresidente(S) : visiveis(S).includes(c));
    if (!daPessoa) throw new Recusa(404, 'CONTA_NAO_ENCONTRADA', 'Esta conta não está na sua lista.');
    if (!m[2]) {
      if (c.base === 'fora') throw new Recusa(404, 'CONTA_FORA', c.saiu === 'descartada' ? 'Esta cobrança foi descartada em 22/12/2026.' : 'O lançamento desta conta foi desfeito em 22/12/2026.');
      return verConta(S, c);
    }
    if (m[2] === 'abrir-foto') return { url: 'https://papel.exemplo.test/conta.png' };
    if (corpo.versao !== c.versao) throw new Recusa(409, 'CONTA_MUDOU', MUDOU);
    // O pedido não muda a conta: ela fica na mesma versão, com mais uma linha em "O que aconteceu".
    if (m[2] === 'avisar-presidente')
      return pedirAoPresidente(S, c.id, 'Combinado: aviso o presidente agora, com o motivo. Só ele libera.', () => {
        c.historia = [...c.historia, evento('Pediu ao presidente que olhe esta conta.', 'Você', 'hoje às 15:00', '2026-12-22T15:00:00')];
      });
    ACOES[m[2]](S, c, corpo);
    return saida(c);
  }
  m = p.match(/^\/fornecedores\/([^/]+)\/(recebe|contato|avisar-presidente)$/);
  if (m) {
    const f = S.recebe[m[1]];
    if (m[2] === 'avisar-presidente') return pedirAoPresidente(S, m[1], `Combinado: aviso o presidente agora. Ele liga para ${f.nome} no número do cadastro antes de mudar qualquer coisa.`);
    if (metodo === 'GET') return verFornecedor(S, m[1]);
    if (corpo.versao !== f?.versao) throw new Recusa(409, 'FORNECEDOR_MUDOU', 'O cadastro deste fornecedor mudou enquanto você olhava. Veja como ele está agora.');
    conferirPin(S, corpo);
    f.versao = `${++S.passo}.0`;
    if (m[2] === 'contato') {
      f.contato = { ...f.contato, telefone: corpo.telefone || null, email: corpo.email || null };
      return verFornecedor(S, m[1]);
    }
    f.recebe = { ...f.recebe, cnpj: corpo.cnpj, conta: `Banco ${corpo.banco}, agência ${corpo.agencia}, conta •••${String(corpo.conta ?? '21-0').slice(-4)}`, contaDeAntes: f.recebe.conta, pix: corpo.pixTipo === 'nao_tem' ? 'Não recebe por Pix' : f.recebe.pix };
    f.oQueMudou = [{ quando: 'hoje às 15:00', quem: 'Você', texto: `Mudou a conta de •••21-0 para •••${String(corpo.conta ?? '21-0').slice(-4)}. Falou com ${corpo.falouCom}.` }, ...f.oQueMudou];
    return { ...verFornecedor(S, m[1]), voltaram: 1 };
  }
  return undefined;
}

/** Liga a simulação à página: a API, o papel guardado e o tempo real (que não existe aqui). */
export async function ligarServidor(page, S) {
  await page.route('**/socket.io/**', (r) => r.abort());
  await page.route('https://papel.exemplo.test/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png(640, 900) }));
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname.replace(/^.*\/api\/v1/, '');
    const chave = `${req.method()} ${p}`;
    let corpo = {};
    try {
      corpo = req.postDataJSON() ?? {};
    } catch {
      /* a foto vai em partes (multipart): não é JSON */
    }
    S.pedidos.push(`${chave}${decodeURIComponent(u.search)}`);
    if (req.method() !== 'GET') S.envios.push({ rota: chave, corpo });
    const espera = S.atrasos[chave];
    if (espera) {
      delete S.atrasos[chave];
      await new Promise((r) => setTimeout(r, espera));
    }
    const i = S.falhas.findIndex((f) => f.rota === chave);
    const falha = i < 0 ? null : S.falhas.splice(i, 1)[0];
    try {
      // `aplica`: gravou, e a resposta se perdeu no caminho.
      if (falha?.aplica) rotear(S, req.method(), p, u.searchParams, corpo);
      if (falha) return await responder(route, falha.corpo ?? { statusCode: falha.status, message: 'Falha de exemplo' }, falha.status);
      const r = rotear(S, req.method(), p, u.searchParams, corpo);
      return await responder(route, r === undefined ? (req.method() === 'GET' ? [] : {}) : r, req.method() === 'POST' ? 201 : 200);
    } catch (e) {
      if (e instanceof Recusa) return await responder(route, e.corpo, e.status).catch(() => {});
      // A página fechou no meio da resposta: não é falha da tela.
      if (/closed|Target|has been/i.test(String(e?.message))) return undefined;
      throw e;
    }
  });
}
