// Roteiro das IMAGENS DO "COMO FAÇO" do Mister (M3d) para as telas que não têm roteiro próprio. A API simulada com dados
// de exemplo (nunca dado de loja): a resposta padrão é a lista vazia nas leituras e `{}` no resto; cada tela pode trazer
// as suas respostas. Em cada tela: abrir, dar o passo (uma aba), marcar os lugares e conferir que cada marca está na tela,
// inteira e na frente (`fotoDoComoFaco`), que não houve erro de script e que a tela não caiu no "Algo deu errado" (a
// fronteira de erro do React segura a queda sem `pageerror`). Só grava a imagem com GERAR_COMO_FACO=1; sem a variável,
// só confere. O assunto do guia (`mister-guia-de-uso.ts`) diz em `imagem` o que cada número marca. Mudou uma tela só?
// ROTEIRO_SO=<assunto>[,<assunto>] abre só ela, e as outras imagens ficam como estão.
//
// Fora daqui por enquanto: "Relatórios de vendas" (cai com a resposta genérica — as 11 abas leem formatos próprios).
import { comALojaEscolhida, fotoDoComoFaco, responder, tokenFalso, umaLinha } from './comum.mjs';
import { relatorioPedidos } from './acerto-entregador.mjs';

const TUDO = { ver: true, criar: true, editar: true, excluir: true };
// O azulejo do mapa simulado (1×1 transparente), o mesmo do roteiro da área de entrega.
const PNG_VAZIO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
// `financeiro`: a tela das contas a pagar lê a permissão do token (`podePerm`); sem ela, mostra só as formas de pagamento.
// `direcionamento_impressao`: o Direcionamento do catálogo também (sem ela, a lista não tem a caixa de marcar nem as ações).
const PERMISSOES = ['cadastros', 'escalas', 'impressoras', 'acessos', 'relatorios_vendas', 'cancelamentos', 'auditoria', 'turnos', 'fiscal_config', 'cupons', 'delivery', 'pedidos', 'fiscal', 'producao_kds', 'loja', 'financeiro', 'direcionamento_impressao'];
// `ver_financeiro`: o presidente vê os valores em R$ (sem ela, os relatórios mostram só as quantidades e um aviso)
const TOKEN = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { ...Object.fromEntries(PERMISSOES.map((p) => [p, TUDO])), ver_financeiro: true } });

const menu = (page, href) => page.locator(`aside a[href="${href}"] >> visible=true`).first();
const em = (page, seletor) => page.locator('main').locator(seletor).first();
const botao = (page, texto) => em(page, `button:text-is("${texto}")`);
const cartao = (page, titulo) => em(page, `button:has(:text-is("${titulo}"))`);
const rotulado = (page, rotulo) => page.locator('main').getByLabel(rotulo, { exact: true }).first();

// Os números do WhatsApp da loja (a aba do robô lê `principal.provedor`: a API sempre manda os dois papéis).
const numero = (papel, ligado) => ({
  papel, provedor: 'evolution', numero: ligado ? '5521900000000' : null, instancia: ligado ? 'loja-exemplo' : null,
  phoneId: null, wabaId: null, status: ligado ? 'conectado' : 'desconectado', verificado: ligado, vinculado: ligado,
});
const NUMEROS_DO_WHATSAPP = { principal: numero('principal', true), marketing: numero('marketing', false), termo: { versao: '1', evolution: '', cloud: '' } };
// Os ajustes do robô no formato de `whatsapp-provedor.service.ts › roboConfig` (a pausa, os avisos e o "Pedir avaliação").
const CONFIG_DO_ROBO = {
  pausaMinutos: 30, opcoesPausa: [15, 30, 60, 120, 240, 0],
  avisoAtraso: false, avisoAtrasoToleranciaMin: 10, lembreteCarrinho: false, conferirEntrega: false, cliente99Whatsapp: false,
  opcoesToleranciaAtraso: [0, 5, 10, 15, 20, 30],
  avaliacao: {
    ativa: false, link: null, texto: 'Oi, {nome}! Gostou do pedido? Conta pra gente: {link}', depoisMin: 40, soSemProblema: true, aPartirDo: 1, deNovoDias: 60,
    doMes: { enviados: 0, tocaram: 0 },
    opcoes: { depoisMin: [20, 40, 60, 120], aPartirDo: [1, 2, 3, 4, 5], deNovoDias: [30, 60, 90, 180] },
    textoPadrao: 'Oi, {nome}! Gostou do pedido? Conta pra gente: {link}',
  },
};
// Os tipos de sangria da empresa (mig 640), como `GET financeiro/sangrias/tipos` manda, e um período sem nenhuma retirada.
const tipoDeSangria = (id, nome, grupo, pedeDescricao, usos) => ({ id, nome, contaComoGasto: !!grupo, grupo, pedeDescricao, ativo: true, versao: 1, usos });
const TIPOS_DE_SANGRIA = {
  tipos: [
    tipoDeSangria('t1', 'Diária de entregador', 'Entregadores', false, 12),
    tipoDeSangria('t2', 'Feira', 'Compras', false, 8),
    tipoDeSangria('t3', 'Compra de item ou utensílio', 'Compras', true, 5),
    tipoDeSangria('t4', 'Retirada para o cofre', '', false, 3),
  ],
  grupos: ['Entregadores', 'Equipe', 'Compras', 'Serviços', 'Outros'], sugeridos: 9, maximo: 20,
};
const nada = { centavos: 0, n: 0 };
const SEM_SANGRIA = { periodo: { inicio: '2026-12-01', fim: '2026-12-27' }, verValores: true, gastos: nada, guardado: nada, semTipo: nada, grupos: [], linhas: [] };
// A caixa de conversas do WhatsApp: o número conectado, duas conversas de exemplo e as mensagens da primeira (o horário
// das mensagens em segundos, como a API manda).
const agoraS = () => Math.floor(Date.now() / 1000);
const CONVERSAS_DO_WHATSAPP = [
  { jids: ['5521988880001@s.whatsapp.net'], telefone: '5521988880001', nome: 'Ana Exemplo', ultimaMensagem: 'Vocês entregam no Centro?', naoLidas: 1, chamado: null },
  { jids: ['5521988880002@s.whatsapp.net'], telefone: '5521988880002', nome: 'Bruno Exemplo', ultimaMensagem: 'Obrigado, chegou certinho!', naoLidas: 0, chamado: null },
];
const mensagensDaConversa = () => [
  { id: 'm1', fromMe: false, texto: 'Oi! Vocês entregam no Centro?', timestamp: agoraS() - 300 },
  { id: 'm2', fromMe: true, texto: 'Entregamos sim! A taxa para o Centro é R$ 5,00. Quer o cardápio?', timestamp: agoraS() - 240 },
];

// A gestão do catálogo com o iFood (pelo Orzuni) e a 99 ligados e a conferência com os apps: as fotos da conferência
// vêm `null` (sem leitura — a lista vazia quebrava `fotos.canais`), os produtos com o preço e a situação em cada canal.
// A conferência com o iFood (`RespostaDaConferencia`, `lib/conferencia-apps.ts`): lida agora, uma linha igual, uma com o
// preço diferente e uma que só existe no app.
const linhaConferida = (chave, nome, pdv, precoApp, regem, situacao, motivo) => ({
  chave, tipo: 'item', nome, pdv, grupos: ['Lanches'], precos: [precoApp], promoDe: null, pausado: false, imagem: null,
  regem, ligaPeloId: false, situacao, motivo, outros: [],
});
const conferenciaDoIfood = () => ({
  loja: { id: 'l1', nome: 'Loja Exemplo' }, canal: 'ifood',
  canais: { ifood: { ligado: true, motivo: null, pendentes: 2 }, '99food': { ligado: true, motivo: null, pendentes: 0 } },
  estado: 'ok', motivo: null, lendoAgora: false, lidoEm: new Date().toISOString(), erro: null, erroEm: null,
  itens: [
    linhaConferida('101', 'X-Burger', '101', 33.9, { id: 'p1', nome: 'X-Burger', preco: 33.9, ativo: true }, 'igual', null),
    linhaConferida('102', 'X-Salada', '102', 36.9, { id: 'p2', nome: 'X-Salada', preco: 35.9, ativo: true }, 'preco', 'precoDiferente'),
    linhaConferida('app-1', 'Combo Família', null, 59.9, null, 'soApp', 'semCodigo'),
  ],
  opcoes: [],
});
const CATALOGO_COM_CANAIS = {
  '/catalogo/conferencia/fotos': null,
  '/produtos/ifood-pelo-orzuni': { ligado: true },
  '/produtos/precos-na-99': { ligado: true },
  '/catalogo/conferencia/ligada': { ligada: true },
  // O totem e a TV (TT-1) desligados: a foto do "como faço" segue com as colunas de antes.
  '/integracoes/publicar/canais': { totem: false, tv: false, semConexao: false },
  '/produtos': [
    { id: 'p1', nome: 'X-Burger', codigo: '101', precoVenda: 29.9, categoriaId: 'c1', ativo: true, noIfood: true, precoIfood: 33.9, na99: true, preco99: 32.9 },
    { id: 'p2', nome: 'X-Salada', codigo: '102', precoVenda: 31.9, categoriaId: 'c1', ativo: true, noIfood: true, precoIfood: 35.9, na99: true, preco99: 34.9 },
    { id: 'p3', nome: 'Coca-Cola lata', codigo: '201', precoVenda: 7, categoriaId: 'c2', ativo: true, noIfood: true, precoIfood: 8.5, na99: true, preco99: 8 },
  ],
  '/produtos/categorias': [{ id: 'c1', nome: 'Lanches' }, { id: 'c2', nome: 'Bebidas' }],
};

// ── M6k, lote 1: as telas do dia a dia (Dashboard, Tarefas, Mural, Clientes, Marketing, Contas a pagar, Loja, Equipamentos)
// Data e hora relativas a agora (`haMin` na hora da chamada: dentro de uma função, vale a hora da resposta).
const haMin = (min) => new Date(Date.now() - min * 60000).toISOString();
const diaDaqui = (dias) => new Date(Date.now() + dias * 86400000).toISOString().slice(0, 10);
// As tarefas de hoje (`/tarefas-instancias`): o Dashboard mostra as pendentes e as não feitas; Tarefas, todas.
const TAREFAS_DO_DIA = [
  { id: 't1', titulo: 'Conferir a validade da câmara fria', setorNome: 'Cozinha', colaboradorNome: 'Ana Exemplo', estado: 'pendente', horario: '18:00', horarioFim: '18:30', prioridade: 'alta', criadoEm: haMin(240), criadoPorNivel: 'gerente' },
  { id: 't2', titulo: 'Limpar a coifa', setorNome: 'Cozinha', colaboradorNome: null, estado: 'nao_feita', horario: '16:00', horarioFim: '16:30', prioridade: 'media', criadoEm: haMin(300), criadoPorNivel: 'gerente' },
  { id: 't3', titulo: 'Abrir o salão', setorNome: 'Salão', colaboradorNome: 'Bruno Exemplo', estado: 'feita', horario: '17:30', horarioFim: null, prioridade: null, criadoEm: haMin(360), criadoPorNivel: 'presidente' },
];
const POLITICA_DE_FOTO = { conclusao: false, parcial: false };
// O resumo do Dashboard no formato de `dashboard.service.ts › resumo` (com a lista vazia, `d.tarefas.pctConclusao` caía);
// `comercial` = o bloco dos valores em reais, que o servidor manda a quem vê valores.
const RESUMO_DO_DIA = {
  tarefas: { total: 12, feitas: 9, pendentes: 3, naoFeitas: 1, emMassa: 0, pctConclusao: 75 },
  escala: { vagas: 7, preenchidas: 6 },
  desperdicio: { total: 1, quantidade: 3 },
  vistorias: 0,
  estoqueAbaixoMinimo: 2,
  vendas: { total: 86 },
  producaoHoje: { producoes: 5, unidades: 140 },
  deliveryPendentes: 4,
  comercial: { faturado: 3420.5, balcaoFaturado: 1840.5, deliveryFaturado: 1580, gorjeta: 0, ticketMedio: 39.77, producaoCusto: 610.2 },
};
// A linha do tempo (`/dashboard/timeline`): quem está escalado por setor, as tarefas com horário e o pico (horas em número).
const LINHA_DO_TEMPO = {
  setores: [
    { setor: 'Cozinha', alocacoes: [{ colaborador: 'Ana Exemplo', funcao: 'Cozinheira', etiqueta: null, turno: 'Noite', inicio: 16, fim: 23 }], tarefas: [{ titulo: 'Conferir validades', horario: 18, estado: 'pendente' }] },
    { setor: 'Salão', alocacoes: [{ colaborador: 'Bruno Exemplo', funcao: 'Atendente', etiqueta: null, turno: 'Noite', inicio: 17.5, fim: 23.5 }], tarefas: [{ titulo: 'Abrir o salão', horario: 17.5, estado: 'feita' }] },
  ],
  picos: [{ nome: 'Jantar', inicio: 19.5, fim: 22 }],
  agora: 20,
};
const PONTO_DE_HOJE = [
  { colaboradorId: 'c1', nome: 'Ana Exemplo', status: 'trabalhando', ultimaMarcacao: { tipo: 'entrada', hora: haMin(240) }, trabalhadoMin: 240 },
  { colaboradorId: 'c2', nome: 'Bruno Exemplo', status: 'trabalhando', ultimaMarcacao: { tipo: 'entrada', hora: haMin(150) }, trabalhadoMin: 150 },
];
// O mural (`/mural`: `{ comunicados, total }`) com um comunicado fixado e um lido por poucos; a pesquisa de clima fechada.
const MURAL = {
  total: 8,
  comunicados: [
    { id: 'm1', titulo: 'Inventário geral no sábado', corpo: 'Chegar 1 hora antes.', fixado: true, audiencia: 'loja', autorNome: 'Gerência', createdAt: haMin(1440), leram: 5, alvo: 8, euLi: true },
    { id: 'm2', titulo: 'Sobremesas novas no cardápio', corpo: null, fixado: false, audiencia: 'setor', autorNome: 'Gerência', createdAt: haMin(300), leram: 2, alvo: 3, euLi: false },
  ],
};
// Os clientes no formato de `/clientes/crm` (as colunas do banco, em snake_case) e o resumo dos grupos.
const CLIENTES = [
  { id: 'c1', nome: 'Ana Exemplo', telefone: '5521988880001', total_pedidos: 14, total_gasto: 532.6, ultimo_pedido_em: haMin(2 * 1440), pedidos_30d: 4, canais: ['cardapio', 'ifood'], opt_out_marketing: false },
  { id: 'c2', nome: 'Bruno Exemplo', telefone: '5521988880002', total_pedidos: 6, total_gasto: 221.4, ultimo_pedido_em: haMin(9 * 1440), pedidos_30d: 1, canais: ['99food'], opt_out_marketing: false },
  { id: 'c3', nome: 'Carla Exemplo', telefone: '5521988880003', total_pedidos: 3, total_gasto: 98.7, ultimo_pedido_em: haMin(41 * 1440), pedidos_30d: 0, canais: ['cardapio'], opt_out_marketing: true },
];
// As campanhas de marketing (`/campanhas`): uma enviando e uma concluída.
const CAMPANHAS = [
  { id: 'k1', tipo: 'cupom', mensagem: 'Presente pra você 🎁 PROMO10 de desconto na Loja Exemplo. Peça: [link]', enviados: 120, total: 180, falhas: 0, estado: 'ativa' },
  { id: 'k2', tipo: 'recuperacao', mensagem: 'Sentimos sua falta 😊 Que tal um pedido hoje? Veja as novidades: [link]', enviados: 64, total: 64, falhas: 0, estado: 'concluida' },
];
// As contas a pagar (`/financeiro/titulos`) e o resto que a tela lê junto; sem o fluxo e o resultado do mês (com a lista
// vazia apareciam blocos zerados), o formulário "Nova conta" sobe na tela.
const CONTAS = {
  '/financeiro/resumo': { aPagar: 2350.9, aReceber: 480, saldoCaixa: 5120.4 },
  '/financeiro/titulos': [
    { id: 'f1', tipo: 'pagar', descricao: 'Aluguel', categoria: 'aluguel', valor: 1800, vencimento: diaDaqui(12), recorrencia: 'mensal', status: 'aberto' },
    { id: 'f2', tipo: 'pagar', descricao: 'Boleto do fornecedor', categoria: 'fornecedor', valor: 550.9, vencimento: diaDaqui(5), recorrencia: 'nenhuma', status: 'aberto', fornecedorNome: 'Fornecedor Exemplo', origem: 'recebimento' },
  ],
  '/financeiro/fluxo': { horizonteDias: 30, saldoFinal: 0, projecao: [] },
  '/financeiro/dre': null,
  '/empresas': { mirrorDias: 60, snapshotHora: '06:00' },
  '/fornecedores': [{ id: 'fo1', nome: 'Fornecedor Exemplo' }],
  '/financeiro/formas-pagamento': [
    { id: 'fp1', nome: 'Dinheiro', tipo: 'dinheiro', ativo: true },
    { id: 'fp2', nome: 'Pix', tipo: 'pix', ativo: true },
    { id: 'fp3', nome: 'Crédito', tipo: 'credito', ativo: true },
  ],
};
// Os dados da loja (`/cardapio/config`, só os campos que a tela de Loja edita).
const DADOS_DA_LOJA = {
  id: 'loja-exemplo', nomePublico: 'Loja Exemplo', contatoLoja: '(21) 3000-0000', documento: '00.000.000/0001-00', whatsapp: '+55 21 90000-0000',
  instagram: '@lojaexemplo', subtitulo: 'Hambúrguer artesanal.', endCep: '20000-000', endCidade: 'Cidade Exemplo', endRua: 'Rua Exemplo', endNumero: '100',
  endBairro: 'Centro', endEstado: 'RJ', pedidoMinimo: '30,00',
};
// Os equipamentos (`/equipamento`) montados na hora da resposta: a "conectado agora" do caixa vale por 3 min (CONECTADO_MIN).
// Um caixa conectado, um KDS, a impressora do caixa, uma estação de impressão sem sinal há 2 h e o terminal de ponto.
const equipamentosDaLoja = () => [
  { id: 'e1', nome: 'Caixa 1', tipo: 'pdv', ativo: true, unidadeId: 'u1', impressoraPadraoId: 'e3', presenca: { vistoEm: haMin(0.5), ip: '192.168.0.21', endereco: 'regem.local' } },
  { id: 'e2', nome: 'KDS da chapa', tipo: 'kds', ativo: true, unidadeId: 'u1', escopo: 'producao', ultimoPing: haMin(1) },
  { id: 'e3', nome: 'Impressora do caixa', tipo: 'impressora', ativo: true, unidadeId: 'u1', conexao: 'rede', host: '192.168.0.50', porta: 9100, largura: 80, fazCupom: true },
  { id: 'e4', nome: 'Estação do balcão', tipo: 'estacao_impressao', ativo: true, unidadeId: 'u1', pareado: true, estacao: { vistoEm: haMin(120), maquina: 'PC-BALCAO', versao: '1.30.14' } },
  { id: 'e5', nome: 'Ponto da entrada', tipo: 'terminal_ponto', ativo: true, unidadeId: 'u1', padrao: true, ultimoPing: haMin(5) },
];

// ── M6k, lote 2: Retirada, Mesas, Avaliações, Encomendas, Meu ponto, Checklist, Formas de pagamento e Unidades
// A retirada (`/delivery/retirada`, formato de `delivery.service.ts › listarRetirada`): um pedido novo do cardápio, uma
// encomenda pronta a pagar e um do iFood já pago; com o turno do caixa aberto (com a lista vazia, o painel do caixa achava
// um turno sem número).
const RETIRADA = {
  '/delivery/retirada': {
    pedidos: [
      { id: 'r1', numero: 1041, canal: 'cardapio', grupoCanal: 'regem', retiradaTipo: 'retirada', clienteNome: 'Ana Exemplo', clienteTelefone: '(21) 98888-0001', status: 'novo', pago: false, total: 42.8, formaPagamentoLabel: 'Pix', criadoEm: haMin(3), itens: [{ quantidade: 1, nome: 'X-Burger' }, { quantidade: 1, nome: 'Batata média' }] },
      { id: 'r2', numero: 1042, canal: 'cardapio', grupoCanal: 'regem', retiradaTipo: 'encomenda', clienteNome: 'Bruno Exemplo', clienteTelefone: '(21) 98888-0002', status: 'pronto', pago: false, total: 96, formaPagamentoLabel: 'Dinheiro', agendamento: haMin(-20), criadoEm: haMin(1440), itens: [{ quantidade: 1, nome: 'Bolo de chocolate (1 kg)' }] },
      { id: 'r3', numero: 1043, canal: 'ifood', grupoCanal: 'marketplace', retiradaTipo: 'retirada', clienteNome: 'Carla Exemplo', status: 'confirmado', pago: true, total: 35.9, criadoEm: haMin(12), itens: [{ quantidade: 1, nome: 'X-Salada' }] },
    ],
    origensEmUso: { regem: true, marketplace: true },
    totemAposPagamento: true, totemConcluiAoFicarPronto: false, totemAlertaMinutos: 8, cheguei: { ativo: true, deNovoMin: 5 },
  },
  '/financeiro/caixa': { id: 'cx1', turnoNumero: 3, operadorNome: 'Ana Exemplo', abertaEm: haMin(180), horasAberto: 3, passouDoLimite: false },
};
// As mesas abertas (`/vendas/mesas`), o cardápio digital ligado (o cartão do QR por mesa pede o `token`) e o módulo ligado.
const MESAS = {
  '/vendas/mesas': [
    { id: 'ms1', numero: '12', comandas: 1, total: 86.5 },
    { id: 'ms2', numero: '7', comandas: 3, total: 152.3 },
    { id: 'ms3', numero: 'Varanda 2', comandas: 1, total: 41.9 },
  ],
  '/cardapio/config': { token: 'loja-exemplo', cardapioBaseUrl: '' },
  '/modulos/meus': { mesas: true },
};
// As avaliações (`/delivery/avaliacoes`, formato de `components/delivery/avaliacoes/tipos.ts`): com a lista vazia, a tela
// caía em `dados.ajustes`. Duas notas 5 e uma nota 2 com caso aberto (média 4,0).
const avaliacao = (id, nota, numero, cliente, origem, min, pesou, comentario, caso = null) => ({
  id, nota, pesou, comentario, origem, em: haMin(min), caso,
  pedido: { id: `d${id}`, numero, cliente, itens: '1× X-Burger, 1× Coca-Cola lata', total: 40.9, minutos: 35 },
});
const AVALIACOES = {
  periodo: '7', ajustes: { ativa: true, casoAte: 2, prazoDias: 7 },
  kpis: { avaliacoes: 3, media: 4, entregues: 12, notas: { 1: 0, 2: 1, 3: 0, 4: 0, 5: 2 } },
  lista: [
    avaliacao('a1', 5, '1042', 'Ana Exemplo', 'whatsapp', 90, ['Sabor', 'Entrega rápida'], 'Chegou quentinho!'),
    avaliacao('a2', 2, '1038', 'Bruno Exemplo', 'pagina', 300, ['Demora'], 'Atrasou bastante.', { id: 'k1', status: 'aberto' }),
    avaliacao('a3', 5, '1031', 'Carla Exemplo', 'pagina', 1500, [], null),
  ],
  mais: false,
};
// As encomendas por dia (`/delivery/encomendas`): amanhã e daqui a 3 dias (a hora no fuso da loja).
const encomenda = (id, numero, cliente, dia, hora, tipo, status, total) => ({
  id, numero, cliente, agendamento: `${dia}T${hora}:00-03:00`, tipo, clienteTelefone: '(21) 98888-0000', status, total,
});
const encomendasDaAgenda = () => [
  { data: diaDaqui(1), total: 2, pedidos: [encomenda('n1', 1050, 'Ana Exemplo', diaDaqui(1), '14:00', 'retirada', 'confirmado', 120), encomenda('n2', 1051, 'Bruno Exemplo', diaDaqui(1), '18:30', 'entrega', 'novo', 89.9)] },
  { data: diaDaqui(3), total: 1, pedidos: [encomenda('n3', 1052, 'Carla Exemplo', diaDaqui(3), '11:00', 'retirada', 'novo', 210)] },
];
// As marcações de hoje (`/ponto/dia`): entrada, saída e volta do intervalo.
const marcacoesDeHoje = () => [
  { id: 'pm1', nsr: 1201, marcadoEm: haMin(240), tipo: 'entrada' },
  { id: 'pm2', nsr: 1202, marcadoEm: haMin(75), tipo: 'intervalo_inicio' },
  { id: 'pm3', nsr: 1203, marcadoEm: haMin(15), tipo: 'intervalo_fim' },
];
// O checklist em rascunho (com o botão de publicar, para quem é gestor) e a unidade do formulário.
const CHECKLISTS = {
  '/unidades': [{ id: 'u1', nome: 'Loja Exemplo' }],
  '/checklists': [{ id: 'cl1', nome: 'Abertura da cozinha', estado: 'rascunho', itens: [{ id: 'ci1', descricao: 'Higienizar as bancadas', procedimento: 'Álcool 70% em toda a superfície.' }] }],
};
// As formas de pagamento (`/financeiro/formas-pagamento`): três ligadas e o vale desligado.
const forma = (id, nome, tipo, ativo, cardapio, bandeiras = []) => ({
  id, nome, tipo, ativo, cardapio, tiposPedido: ['delivery', 'retirada', 'balcao'], taxaExtra: null, obs: null, bandeiras,
});
const FORMAS_DE_PAGAMENTO = [
  forma('fp1', 'Dinheiro', 'dinheiro', true, true),
  forma('fp2', 'Pix', 'pix', true, true),
  forma('fp3', 'Cartão de crédito', 'credito', true, true, ['Visa', 'Mastercard', 'Elo']),
  forma('fp4', 'Vale refeição', 'vr', false, false),
];
// As unidades da rede (`/unidades`): a matriz com endereço e uma filial sem.
const UNIDADES = [
  { id: 'u1', nome: 'Loja Exemplo Centro', tipo: 'matriz', endereco: 'Rua Exemplo, 100 — Centro' },
  { id: 'u2', nome: 'Loja Exemplo Norte', tipo: 'filial', endereco: null },
];

// ── M6k, lote 3: Mapa ao vivo, Pedidos · produção, Pedidos de produção e de manutenção, Ponto de baixa, TEF, Gerenciamento de
// ponto e Candidatos
// O mapa ao vivo (`/delivery/entregadores-ao-vivo`): a loja e dois entregadores em rota, na posição de agora; as telas de KDS
// da loja sem o mapa (o botão do alto diz "Mostrar num KDS"; com uma tela no mapa, ele vira "Escolher os KDS").
const entregadoresAoVivo = () => ({
  centro: { lat: -22.9068, lng: -43.1729 },
  entregadores: [
    { colaborador_id: 'en1', nome: 'Carlos Exemplo', lat: -22.9012, lng: -43.1795, criado_em: haMin(0.5), em_rota: 2, pedidos: ['1061', '1063'] },
    { colaborador_id: 'en2', nome: 'Diego Exemplo', lat: -22.9131, lng: -43.1662, criado_em: haMin(3), em_rota: 1, pedidos: ['1062'] },
  ],
});
const TELAS_KDS_DO_MAPA = {
  ligado: true,
  telas: [
    { id: 'k1', nome: 'Expedição', escopo: 'despacho', setor: null, mapa: false },
    { id: 'k2', nome: 'Chapa', escopo: 'producao', setor: 'Cozinha', mapa: false },
  ],
};
// O painel de produção (`/producao/pedidos`), montado na hora: um pedido na chapa passou do tempo de preparo (22 de 15 min),
// um acabou de chegar, um do iFood está pronto e um já foi entregue (vai para "Recentes").
const pedidosNaProducao = () => [
  { id: 'pp1', senha: '27', status: 'preparo', setorNome: 'Chapa', criadoEm: haMin(22), tempoPreparoMin: 15, comanda: { cliente: 'Ana Exemplo', total: 67.8 }, itens: [{ id: 'i1', quantidade: 2, descricao: 'X-Burger', complementosTexto: 'sem cebola' }] },
  { id: 'pp2', mesa: '12', status: 'recebido', setorNome: 'Chapa', criadoEm: haMin(4), tempoPreparoMin: 15, itens: [{ id: 'i2', quantidade: 1, descricao: 'X-Salada' }] },
  { id: 'pp3', plataforma: 'iFood', senhaPlataforma: '4821', status: 'pronto', setorNome: 'Fritadeira', criadoEm: haMin(12), tempoPreparoMin: 10, itens: [{ id: 'i3', quantidade: 2, descricao: 'Batata média' }] },
  { id: 'pp4', senha: '25', status: 'entregue', setorNome: 'Chapa', criadoEm: haMin(45), tempoPreparoMin: 15, itens: [{ id: 'i4', quantidade: 1, descricao: 'X-Bacon' }] },
];
// As ordens de produção: a tela lê `/ordens-producao` DUAS vezes (`situacao=abertas` e `situacao=encerradas`) e junta as
// duas listas — a mesma resposta nas duas repetia cada ordem. Abertas: uma em produção, uma liberada e uma esperando o
// lançamento (vira "Pendências"); encerrada: uma concluída ontem.
const ordem = (id, fichaNome, status, quantidadePlanejada, unidade, dias, horaInicio, setorNome, colaboradorNome) => ({
  id, fichaNome, status, quantidadePlanejada, quantidadeProduzida: status === 'concluida_total' ? quantidadePlanejada : null, unidade,
  dataProducao: diaDaqui(dias), horaInicio, setorNome, colaboradorNome, motivo: null,
});
const ordensDaProducao = (u) =>
  u.searchParams.get('situacao') === 'encerradas'
    ? [ordem('o4', 'Maionese verde', 'concluida_total', 3, 'kg', -1, '10:00:00', 'Cozinha', 'Ana Exemplo')]
    : [
        ordem('o1', 'Pão de hambúrguer', 'em_producao', 40, 'un', 0, '09:00:00', 'Padaria', 'Bruno Exemplo'),
        ordem('o2', 'Molho da casa', 'liberada', 5, 'L', 0, '14:00:00', 'Cozinha', 'Ana Exemplo'),
        ordem('o3', 'Batata pré-frita', 'aguardando_lancamento', 10, 'kg', -1, '16:00:00', 'Cozinha', 'Carla Exemplo'),
      ];
// Os pedidos de manutenção (`/manutencao`): um aberto de prioridade alta, um delegado que passou dos 15 dias e um concluído;
// e as pessoas do "Delegar ao gerente…".
const MANUTENCAO = {
  '/manutencao': [
    { id: 'mn1', titulo: 'Geladeira 2 não está gelando', equipamentoRef: 'Geladeira 2 — cozinha', descricao: 'A temperatura passou de 8 °C.', prioridade: 'alta', status: 'aberto', fotos: [], prazo15d: haMin(-12 * 1440) },
    { id: 'mn2', titulo: 'Lâmpada do salão queimada', equipamentoRef: 'Salão', descricao: null, prioridade: 'normal', status: 'em_andamento', responsavelId: 'c1', responsavelNome: 'Gerente Exemplo', fotos: [], prazo15d: haMin(2 * 1440) },
    { id: 'mn3', titulo: 'Torneira pingando', equipamentoRef: 'Banheiro', descricao: null, prioridade: 'baixa', status: 'concluido', fotos: [], prazo15d: null },
  ],
  '/colaboradores': [{ id: 'c1', nome: 'Gerente Exemplo' }, { id: 'c2', nome: 'Ana Exemplo' }],
};
// A etiqueta que o passo lê no ponto de baixa (`POST /etiquetas-validade/buscar`): fechada, então o modo "Perguntar" mostra
// "Baixar (usei)" e "Abrir (em uso)".
const ETIQUETA_LIDA = { id: 'et1', codigo: 'ETQ-1042', descricao: 'Molho da casa', validade: diaDaqui(2), status: 'fechado', unidadeMedida: 'pote 500 g' };
// O TEF ligado e as cobranças (`/tef/pagamentos`): uma pendente (com "Simular aprovado"), duas aprovadas e uma negada — todas com a
// venda gravada, como o PDV de agora cria (rodada 12 do Financeiro: a apta SEM venda abre o bloco "sem venda ligada" no topo).
const TEF = {
  '/tef/config': { ativo: true, provedor: 'mock' },
  '/tef/pagamentos': [
    // A pendente da maquininha de TESTE (`provedor: 'mock'`): só ela mostra "Simular aprovado" (rodada 13).
    { id: 'tf1', valor: 42.8, forma: 'credito', status: 'pendente', provedor: 'mock', chaveVenda: 'venda-1043', parcela: 0, comandaId: null, criadoEm: haMin(1) },
    { id: 'tf2', valor: 89.9, forma: 'debito', status: 'aprovado', nsu: '000122', bandeira: 'Mastercard', chaveVenda: 'venda-1042', parcela: 0, comandaId: 'c-1042', criadoEm: haMin(25) },
    { id: 'tf3', valor: 35.9, forma: 'pix', status: 'aprovado', nsu: '000121', chaveVenda: 'venda-1041', parcela: 0, comandaId: 'c-1041', criadoEm: haMin(40) },
    { id: 'tf4', valor: 27.5, forma: 'credito', status: 'negado', chaveVenda: 'venda-1040', parcela: 0, comandaId: null, criadoEm: haMin(70) },
  ],
};
// O gerenciamento de ponto: quem bateu hoje (o `PONTO_DE_HOJE` do lote 1), o fechamento do mês passado já encaminhado (uma
// linha só no alto) e o espelho que o passo abre — três dias com as quatro marcações e o saldo de cada um.
const competenciaPassada = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const diaDoEspelho = (dias, efetivoMin, saldoMin, horas) => {
  const data = diaDaqui(dias);
  const tipos = ['entrada', 'intervalo_inicio', 'intervalo_fim', 'saida'];
  return {
    data, efetivoMin, esperadoMin: 480, saldoMin, ajustes: [],
    marcacoes: horas.map((h, i) => ({ id: `${data}-${i}`, nsr: 1200 + i, tipo: tipos[i], origem: 'terminal', desconsiderada: false, hora: `${data}T${h}:00-03:00` })),
  };
};
const espelhoDoPonto = () => ({
  totalTrabalhadoMin: 1455, totalEsperadoMin: 1440, saldoMin: 15,
  dias: [
    diaDoEspelho(-3, 480, 0, ['11:00', '15:00', '16:00', '20:00']),
    diaDoEspelho(-2, 510, 30, ['11:00', '15:00', '16:00', '20:30']),
    diaDoEspelho(-1, 465, -15, ['11:15', '15:00', '16:00', '20:00']),
  ],
});
const PONTO_DA_EQUIPE = {
  '/ponto/pessoas': PONTO_DE_HOJE,
  // O cartão "Afastamentos", no alto da página (mig 617): ninguém fora.
  '/ponto/afastamentos': { de: diaDaqui(-60), ate: null, quantos: 0, itens: [] },
  // O cartão "Ponto oficial" no alto da página (#1800): a loja de exemplo sem a Secullum ligada.
  '/ponto-oficial/situacao': {
    estado: 'nao_ligado', frase: 'A Secullum não está ligada. O presidente liga em "Ligar a Secullum".', banco: null, usuario: null,
    ligadoEm: null, ligadoPor: null, lojas: [], ultimaLeitura: { em: null, emDia: false }, naoGravadas: 0,
  },
  '/colaboradores': [{ id: 'c1', nome: 'Ana Exemplo' }, { id: 'c2', nome: 'Bruno Exemplo' }, { id: 'c3', nome: 'Carla Exemplo' }],
};
// Os candidatos (`/vagas/candidatos`, o formato de `components/vagas/loja/lista-candidatos.tsx`): uma ficha nova, uma com
// entrevista amanhã e uma aprovada; e a condução dos aprovados (com a lista vazia, o indicador lia o valor de uma lista).
// Frente 1 da contratação (CI-14): o formato de `CandidatoNaLista` (`lib/api-candidatos.ts`) — sem idade, sexo, endereço
// nem distância; a 1ª ficha veio da pré-entrevista no WhatsApp.
const candidato = (id, nome, situacao, extra = {}) => ({
  id, protocolo: `48${id.slice(-1)}215`, situacao, nome, telefone: '21988880000', contato: null,
  funcoes: ['chapeiro'], setores: ['cozinha'], tipoVaga: 'fixa', escala: '5x2', dias: [], turno: null, meios: ['publico'], conducoes: 1, valorIda: 5.5, valorVolta: 5.5,
  experiencia: 'sim', estuda: false, turnoEstudo: null, trabalhando: false, comeca: 'imediato', origem: 'qr_loja', origemNome: 'QR do balcão',
  entrevistaEm: null, recebidoEm: haMin(300), unidadeId: 'u1', loja: 'Loja Exemplo', comunicacao: true, noBanco: false, preConcluidaEm: null,
  preIniciadaEm: null, pessoaPedida: false, decisao: null, vagaId: null, funcaoNome: null, vagaClt: null, parouNa: null, preCompleta: false,
  pendencias: [], experiencias: 2, temCarteira: true, jaLiderou: false, ...extra,
});
const CANDIDATOS = {
  '/vagas/candidatos': [
    candidato('ca1', 'Ana Exemplo', 'novo', { origem: 'pre_entrevista', origemNome: null, tipoVaga: 'horista', escala: null, dias: ['sex', 'sab', 'dom'], turno: 'noite', preIniciadaEm: haMin(330), preConcluidaEm: haMin(300), preCompleta: true }),
    candidato('ca2', 'Bruno Exemplo', 'entrevista', { funcoes: ['atendimento'], experiencias: 4, entrevistaEm: haMin(-1440), conducoes: 2, valorIda: 9.1, valorVolta: 9.1 }),
    candidato('ca3', 'Carla Exemplo', 'aprovado', { funcoes: ['auxiliar'], tipoVaga: 'horista', escala: null, dias: ['sex', 'sab', 'dom'], experiencia: 'primeiro', experiencias: 0, temCarteira: false, decisao: 'intermitente' }),
  ],
  // a aprovada é horista de sexta a domingo: 13 dias no mês, de ida e volta
  '/vagas/candidatos/conducao': {
    porMes: 143, porDia: 11, somadas: 1, foraDaSoma: 0,
    pessoas: [{
      id: 'ca3', nome: 'Carla Exemplo', situacao: 'aprovado', loja: 'Loja Exemplo', funcoes: ['auxiliar'], tipoVaga: 'horista', dias: ['sex', 'sab', 'dom'], meios: ['publico'],
      conducoes: 1, uberMotivo: null, valorIda: 5.5, valorVolta: 5.5, contratadoEm: null, porDia: 11, diasNoMes: 13, porMes: 143, escala: null, motivo: null,
    }],
  },
};

// ── M6k, lote 4: Alertas do KDS, Direcionamento do catálogo, Config. por ramo, Planos & assinatura, Servidor local,
// Números do atendimento e Visão C&O
// Os alertas do rodapé do KDS (`/kds/alertas`, o formato de `app/kds/alertas/alertas-tela.tsx`): um agendado, um condicional
// até o "Ciente" e um desligado; os KDS da loja (`/producao/kds/telas`).
const alertaDoKds = (id, titulo, detalhe, prioridade, tipo, extra = {}) => ({
  id, titulo, detalhe, prioridade, tipo, horarios: [], diasSemana: [0, 1, 2, 3, 4, 5, 6], condicao: null, duracaoSeg: 60,
  unidadeId: null, kdsIds: null, ateCiente: false, ativo: true, ...extra,
});
const ALERTAS_DO_KDS = {
  '/kds/alertas': [
    alertaDoKds('al1', 'Horário de lavar as mãos', 'Lave as mãos antes de voltar à bancada.', 'alta', 'agendado', { horarios: ['11:00', '15:00', '19:00'] }),
    alertaDoKds('al2', 'Muitos pedidos de delivery', 'Chame reforço na montagem.', 'danger', 'condicional', { condicao: { fonte: 'pedidos_delivery', operador: '>=', limiar: 8 }, ateCiente: true }),
    alertaDoKds('al3', 'Conferir a temperatura da câmara fria', null, 'info', 'agendado', { horarios: ['16:00'], diasSemana: [1, 2, 3, 4, 5], kdsIds: ['k1'], ativo: false }),
  ],
  '/producao/kds/telas': [{ id: 'k1', nome: 'Chapa', unidadeId: null }, { id: 'k2', nome: 'Expedição', unidadeId: null }],
  '/unidades': [{ id: 'u1', nome: 'Loja Exemplo' }],
};
// O direcionamento (`/produtos/direcionamento`): um produto com destino próprio, um herdando o setor, um com dois destinos e
// uma bebida sem setor; os KDS e as impressoras em uso (`/equipamento`) — a do caixa imprime o cupom do cliente.
const DIRECIONAMENTO = {
  '/produtos/direcionamento': [
    { id: 'p1', nome: 'X-Burger', categoriaNome: 'Lanches', setorNome: 'Chapa', preparado: true, destinos: ['e1'] },
    { id: 'p2', nome: 'X-Salada', categoriaNome: 'Lanches', setorNome: 'Chapa', preparado: true, destinos: [] },
    { id: 'p3', nome: 'Batata média', categoriaNome: 'Porções', setorNome: 'Fritadeira', preparado: true, destinos: ['e2', 'e3'] },
    { id: 'p4', nome: 'Coca-Cola lata', categoriaNome: 'Bebidas', setorNome: null, preparado: false, destinos: [] },
  ],
  '/equipamento': [
    { id: 'e1', nome: 'KDS da chapa', tipo: 'kds', ativo: true },
    { id: 'e2', nome: 'KDS da fritadeira', tipo: 'kds', ativo: true },
    { id: 'e3', nome: 'Impressora da cozinha', tipo: 'impressora', ativo: true, conexao: 'rede', host: '192.168.0.50', fazCupom: false },
    { id: 'e4', nome: 'Impressora do caixa', tipo: 'impressora', ativo: true, conexao: 'rede', host: '192.168.0.51', fazCupom: true },
  ],
};
// O assistente por ramo: os cartões do passo 1 (`/onboarding/ramos-detalhes`, os rótulos dos modelos de
// `onboarding/templates.ts`), o cadastro abaixo dos 35% (acima, a tela trava) e as sugestões do ramo (`/onboarding/blueprint`).
const CONFIG_POR_RAMO = {
  '/onboarding/ramos-detalhes': [
    { ramo: 'food_service', label: 'Restaurante / Food Service', emoji: '🍽️' },
    { ramo: 'varejo', label: 'Varejo', emoji: '🛍️' },
    { ramo: 'industria_leve', label: 'Indústria leve', emoji: '🏭' },
    { ramo: 'servicos', label: 'Serviços', emoji: '🧰' },
  ],
  '/unidades': [{ id: 'u1', nome: 'Loja Exemplo' }],
  '/onboarding/progresso': { pct: 14, feitos: 1, total: 7, milestones: [] },
  '/onboarding/blueprint': {
    ramo: 'food_service', label: 'Restaurante / Food Service', emoji: '🍽️',
    setores: [
      { nome: 'Cozinha', funcoes: [{ nome: 'Cozinheiro' }, { nome: 'Auxiliar de cozinha' }] },
      { nome: 'Salão', funcoes: [{ nome: 'Garçom' }, { nome: 'Recepcionista' }] },
      { nome: 'Caixa', funcoes: [{ nome: 'Operador de caixa' }] },
    ],
    escalas: ['6x1', '5x2', '12x36'], itens: [{ nome: 'Óleo' }, { nome: 'Sal' }], tipos: [],
  },
};
// Os planos (`/planos`): nomes e preços DE EXEMPLO (não são os do catálogo — a imagem não pode passar por tabela de preço) e
// a conta em teste grátis (`/licenca/status`; o Shell mostra a faixa do teste no alto).
const PLANOS_DE_EXEMPLO = {
  '/planos': [
    { chave: 'ex1', nome: 'Plano Exemplo 1', desc: 'Para começar pelo balcão', modulos: ['Pedidos', 'Estoque', 'Fichas técnicas'], mensal: 99, semestral: 89, anual: 79 },
    { chave: 'ex2', nome: 'Plano Exemplo 2', desc: 'Cozinha e equipe', modulos: ['Tudo do Exemplo 1', 'KDS', 'Ponto'], mensal: 149, semestral: 134, anual: 119, destaque: true },
    { chave: 'ex3', nome: 'Plano Exemplo 3', desc: 'Delivery e marketing', modulos: ['Tudo do Exemplo 2', 'Integrações', 'Robô do WhatsApp'], mensal: 199, semestral: 179, anual: 159 },
  ],
  '/licenca/status': { tipo: 'trial', dias: 9 },
};
// O servidor da loja instalado e em dia (`/minha-loja/servidor`, lido pela saúde, pelo endereço na rede, pelo app
// autenticador e pelo resumo do alto): backup de hoje, espaço sobrando, o endereço na rede (MAC da faixa de documentação).
const SERVIDOR_DA_LOJA = {
  '/minha-loja/servidor': {
    instalado: true, online: true, versao: '1.30.14', travaAtiva: false, temTotp: false, metodo: null,
    backup: { ok: true, em: haMin(180), horas: 3, mb: 420 }, discoLivreMb: 61440, bancoMb: 380, precisaManutencao: false, pcsConectados: 3,
    rede: {
      nome: 'regem.local', ip: '192.168.0.10', gateway: '192.168.0.1', maquina: 'PC-SERVIDOR', mac: '00-00-5E-00-53-01',
      portas: { app: 3001, api: 3000 }, outros: [], desde: null, anterior: null, medidoEm: haMin(2),
    },
  },
};
// Os números do atendimento (`/atendimento/numeros`, o formato de `atendimento/numeros.ts › montarNumeros`): três linhas do
// placar, três motivos e dois produtos.
const NUMEROS_DO_ATENDIMENTO = {
  canais: [
    { k: 'chat-ifood', canal: 'ifood', nome: 'Chat do iFood', o: 'mensagens do cliente', chegaram: 42, respondidas: 40, segMedio: 95, semResposta: 2 },
    { k: 'casos', canal: 'whatsapp', nome: 'WhatsApp', o: 'casos que o robô passou à equipe · tempo até alguém pegar', chegaram: 18, respondidas: 17, segMedio: 240, semResposta: 1 },
    { k: 'disputa', canal: 'ifood', nome: 'Disputas do iFood', o: 'disputas · sem resposta, o iFood decide sozinho', chegaram: 3, respondidas: 3, segMedio: 900, semResposta: 0 },
  ],
  motivos: [
    { k: 'atraso', nome: 'Atraso', casos: 6, centavos: 18990, estimado: false, daPlataforma: 2 },
    { k: 'faltou', nome: 'Faltou item', casos: 3, centavos: 4570, estimado: false, daPlataforma: 1 },
    { k: 'frio', nome: 'Chegou frio', casos: 2, centavos: 0, estimado: false, daPlataforma: 0 },
  ],
  produtos: [
    { nome: 'Batata média', casos: 3, centavos: 3270, motivos: [{ k: 'frio', nome: 'Chegou frio', casos: 2 }, { k: 'faltou', nome: 'Faltou item', casos: 1 }] },
    { nome: 'X-Burger', casos: 2, centavos: 1300, motivos: [{ k: 'faltou', nome: 'Faltou item', casos: 2 }] },
  ],
  custou: { centavos: 23560, casos: 7, estimado: false, semValor: 0 },
  reclamacoes: 11,
  parcial: false,
};
// A Visão C&O (`/diretoria/multiunidade` e `/modulos`): duas lojas de exemplo e quatro módulos (o Mister desligado, como nasce).
const VISAO_CO = {
  '/diretoria/multiunidade': {
    rede: { faturamento: 48250.9, gorjeta: 0, vendas: 1320, desperdicios: 14, conclusaoMedia: 82, estoqueCritico: 5, lojas: 2 },
    unidades: [
      { id: 'u1', nome: 'Loja Exemplo Centro', faturamento: 30120.5, vendas: 820, tarefas: { pct: 88 }, escala: { preenchidas: 7, vagas: 7 }, desperdicio: { total: 6 }, estoqueAbaixoMinimo: 1 },
      { id: 'u2', nome: 'Loja Exemplo Norte', faturamento: 18130.4, vendas: 500, tarefas: { pct: 74 }, escala: { preenchidas: 5, vagas: 6 }, desperdicio: { total: 8 }, estoqueAbaixoMinimo: 4 },
    ],
  },
  '/modulos': {
    modulos: [
      { chave: 'app_colaborador', label: 'App do Colaborador', emoji: '📱' },
      { chave: 'kds', label: 'KDS de Alertas', emoji: '🖥️' },
      { chave: 'terminal_ponto', label: 'Terminal de Ponto', emoji: '🕐' },
      { chave: 'mister', label: 'Mister', emoji: '✨' },
    ],
    rede: { app_colaborador: true, kds: true, terminal_ponto: true, mister: false },
    porUnidade: {},
    unidades: [{ id: 'u1', nome: 'Loja Exemplo Centro' }, { id: 'u2', nome: 'Loja Exemplo Norte' }],
  },
};

// Cada tela: o assunto do guia, o endereço, o passo (opcional) e as marcas, na ordem dos números.
const TELAS = [
  { id: 'cadastrar-colaborador', caminho: '/cadastros', marcas: (p) => [menu(p, '/cadastros'), cartao(p, 'Colaboradores')] },
  { id: 'cadastrar-entregador', caminho: '/cadastros', marcas: (p) => [menu(p, '/cadastros'), cartao(p, 'Funções'), cartao(p, 'Colaboradores')] },
  { id: 'produto-do-cardapio', caminho: '/cadastros', marcas: (p) => [menu(p, '/cadastros'), cartao(p, 'Cardápio')] },
  // "Gerar escala" fica no topo da página (fora do <main>)
  { id: 'escala', caminho: '/escala', marcas: (p) => [menu(p, '/escala'), p.locator('button:has-text("Gerar escala") >> visible=true').first()] },
  // A presença do servidor da loja respondida (nenhum): o "＋ Impressora" só aparece com ela lida (lateral F-L1 do EDGE-R3-12).
  {
    id: 'adicionar-impressora', caminho: '/impressao', respostas: { '/equipamento/edge-ativo': { ativo: false, unidades: [], semUnidade: false } },
    marcas: (p) => [menu(p, '/impressao'), em(p, 'button:has-text("Impressoras")'), em(p, 'button:has-text("Impressora"):not(:has-text("Impressoras"))')],
  },
  {
    id: 'onde-cada-documento-sai', caminho: '/impressao',
    passo: async (p) => { await em(p, 'button:has-text("Onde cada documento sai")').click(); await p.waitForTimeout(600); },
    marcas: (p) => [menu(p, '/impressao'), em(p, 'button:has-text("Onde cada documento sai")')],
  },
  { id: 'permissoes-do-perfil', caminho: '/config/acessos', marcas: (p) => [menu(p, '/config/acessos'), em(p, 'button:has-text("Perfis")'), em(p, 'button:has-text("Novo perfil")')] },
  {
    id: 'acesso-da-pessoa', caminho: '/config/acessos',
    passo: async (p) => { await em(p, 'button:has-text("Pessoas")').click(); await p.waitForTimeout(600); },
    marcas: (p) => [menu(p, '/config/acessos'), em(p, 'button:has-text("Pessoas")')],
  },
  { id: 'cancelamentos-de-itens', caminho: '/vendas/remocoes', marcas: (p) => [menu(p, '/vendas/remocoes'), rotulado(p, 'Período'), botao(p, 'Atualizar'), em(p, 'button:has-text("Sem justificativa")')] },
  { id: 'auditoria', caminho: '/auditoria', marcas: (p) => [menu(p, '/auditoria'), rotulado(p, 'Buscar'), rotulado(p, 'De'), em(p, 'button:has-text("Tudo")')] },
  { id: 'ver-turno', caminho: '/caixa/fechamentos', marcas: (p) => [menu(p, '/caixa/fechamentos'), rotulado(p, 'Período'), em(p, 'button:has-text("Bateu")')] },
  // A configuração fiscal: os campos achados PELO RÓTULO (o rótulo ficava solto — ERR-510). "Salvar configuração" fica
  // no fim da página (rolar até ele tiraria o "Ambiente" da tela): os passos do guia dizem onde.
  {
    id: 'configurar-nota', caminho: '/fiscal-config',
    respostas: { '/fiscal/config': { ambiente: '2', regime: 'simples', serie: '1', serieNuvem: '2' }, '/financeiro/caixa/config': { caixaLivre: false } },
    marcas: (p) => [menu(p, '/fiscal-config'), rotulado(p, 'Ambiente'), rotulado(p, 'Regime tributário')],
    // a faixa velha dizia "a emissão ainda não está disponível" com a NFC-e saindo de verdade (ERR-511)
    confere: async (p, ok) => {
      ok((await p.locator('main').getByText('ainda não está disponível').count()) === 0, 'fiscal: a tela não diz que a emissão não existe (ERR-511)');
      const pelosRotulos = await Promise.all(['CNPJ', 'Razão social', 'Série do balcão (servidor local)', 'Pedido de entrega sem CPF do cliente'].map((n) => rotulado(p, n).count()));
      ok(pelosRotulos.every((n) => n === 1), `fiscal: os campos achados pelo rótulo (${pelosRotulos.join(', ')})`);
    },
  },
  // M3d parte 6. Fora por enquanto (pedem as respostas simuladas de cada tela): as conversas do WhatsApp e as
  // integrações (aparecem "não conectado"/vazias com a resposta padrão) e a gestão do catálogo (cai, como os relatórios).
  { id: 'aplicativos-conectados', caminho: '/integracoes', marcas: (p) => [menu(p, '/integracoes'), em(p, 'h2:has-text("Aplicativos conectados")')] },
  { id: 'atendimento', caminho: '/atendimento', marcas: (p) => [menu(p, '/atendimento'), em(p, '[data-aba="abertos"]'), em(p, '#titulo-fila')] },
  { id: 'cores-do-kds', caminho: '/producao-config', marcas: (p) => [menu(p, '/producao-config'), rotulado(p, 'Verde até'), rotulado(p, 'Amarelo até')] },
  { id: 'nota-fiscal', caminho: '/notas', marcas: (p) => [menu(p, '/notas'), em(p, ':text("Últimas notas")')] },
  {
    // a configuração de verdade (com a lista vazia, a diária e a taxa apareciam "NaN")
    id: 'pagamento-entregador', caminho: '/delivery/entregadores',
    respostas: {
      '/entregador/pagamento/config': { modelo: 'diaria_taxas', diariaCentavos: 5000, taxaEntregaCentavos: 500, taxaFixaCentavos: 0, raioChegadaM: 70, baseTaxa: 'real', periodicidade: 'dia', maxPedidosEntregador: 1 },
      '/entregador/pagamento/perfis': { entregadores: [] },
      // a lista por vínculo (frente 5 da contratação), que fica acima do cartão
      '/entregador/motofrete': { hoje: '2026-12-20', documentosTravam: false, podeEditar: true, verFinanceiro: true, entregadores: [] },
    },
    // a página rola até o cartão (a lista de entregadores fica em cima): o seletor e o "Salvar configurações" cabem juntos
    passo: async (p) => {
      await em(p, 'h2:has-text("Modelo de pagamento")').waitFor({ timeout: 8000 }).catch(() => {});
      await em(p, 'h2:has-text("Modelo de pagamento")').evaluate((el) => el.parentElement.scrollIntoView({ block: 'start' }));
      await p.waitForTimeout(300);
    },
    // o <label> envolve o texto e o seletor (o nome inclui as opções): a busca pelo rótulo não é exata
    marcas: (p) => [menu(p, '/delivery/entregadores'), p.locator('main').getByLabel('Como o entregador é pago').first(), botao(p, 'Salvar configurações')],
  },
  { id: 'reimprimir-cancelar-venda', caminho: '/cupons', marcas: (p) => [menu(p, '/cupons'), rotulado(p, 'Buscar por senha/nº'), em(p, ':text("Últimas vendas")')] },
  {
    id: 'cupons-do-delivery', caminho: '/delivery/cupons',
    respostas: { '/delivery/relatorio/pedidos': relatorioPedidos({ periodo: 'turno' }) },
    // na tabela a ação é só o ícone, com o nome no título do botão
    passo: (p) => em(p, 'button[title="Abrir"]').waitFor({ timeout: 8000 }).catch(() => {}),
    marcas: (p) => [menu(p, '/delivery/cupons'), botao(p, 'Hoje'), em(p, 'button[title="Abrir"]')],
  },
  // A aba "Integrações": um cartão por plataforma (a lista vem do servidor; vazia, a aba não mostra nenhum)
  {
    id: 'ligar-ifood-99', caminho: '/delivery/configuracoes?aba=integracoes',
    respostas: {
      '/delivery/integracoes': ['ifood', '99food', 'anotaai', 'keeta'].map((canal) => ({ canal, ativo: false })),
      // Sem cardápio digital, o cartão "Assistentes de IA" não aparece: a imagem é a das plataformas.
      '/assistentes-de-ia': { cardapios: [], fatos: [], pedidos: [], chegou: { por: [] } },
    },
    marcas: (p) => [
      menu(p, '/delivery/configuracoes'),
      em(p, 'button:text-is("Integrações")'),
      em(p, 'button:has-text("iFood"), button[aria-label*="iFood"], button:has(img[alt*="iFood"])'),
    ],
  },
  // A aba "Conferir com os apps", com a conferência do iFood simulada (com a lista vazia, a aba caía)
  {
    id: 'conferir-apps', caminho: '/catalogo', respostas: CATALOGO_COM_CANAIS, respostasDinamicas: { '/catalogo/conferencia': conferenciaDoIfood },
    passo: async (p) => {
      await em(p, '[role="tab"]:has-text("Conferir com os apps")').click();
      await p.locator('main').getByText('Preço diferente').first().waitFor({ timeout: 8000 }).catch(() => {});
    },
    marcas: (p) => [
      menu(p, '/catalogo'),
      em(p, '[role="tab"]:has-text("Conferir com os apps")'),
      em(p, 'button:has-text("iFood"):has-text("a resolver")'),
      em(p, 'button:has-text("Preço diferente")'),
    ],
  },
  // A gestão do catálogo com o iFood e a 99 ligados: o preço e a pausa de cada canal na linha do produto.
  {
    id: 'preco-no-canal', caminho: '/catalogo', respostas: CATALOGO_COM_CANAIS,
    marcas: (p) => [menu(p, '/catalogo'), rotulado(p, 'Buscar'), em(p, 'button[aria-label^="Mudar o preço"][aria-label*="iFood de X-Burger"]')],
  },
  {
    id: 'pausar-produto', caminho: '/catalogo', respostas: CATALOGO_COM_CANAIS,
    marcas: (p) => [menu(p, '/catalogo'), em(p, 'button[aria-label="Pausado no iFood: X-Burger"]')],
  },
  // Os relatórios de vendas: a aba "Vendas" lê o resumo do período (com a lista vazia, `resumo.vendas` caía)
  {
    id: 'relatorios-de-vendas', caminho: '/relatorios',
    respostas: {
      '/relatorios/vendas': {
        resumo: { faturado: 4820.5, vendas: 132, ticketMedio: 36.52, gorjeta: 0, canceladas: 2, recebido: 4820.5 },
        porForma: [{ forma: 'Pix', qtd: 58, total: 2110.3 }, { forma: 'Crédito', qtd: 44, total: 1702.2 }, { forma: 'Dinheiro', qtd: 30, total: 1008 }],
        // os canais como o servidor manda (`relatorios.service.ts`: mesa, delivery/app e balcão; a tela põe a maiúscula)
        porCanal: [{ canal: 'delivery/app', qtd: 62, total: 2420.5 }, { canal: 'balcão', qtd: 58, total: 1980 }, { canal: 'mesa', qtd: 12, total: 420 }],
      },
      '/relatorios/produtos': {
        itens: [
          { descricao: 'X-Burger', qtd: 60, bruto: 1794, desconto: 0, faturamento: 1794, custo: 720, lucro: 1074, margemPct: 59.9, pct: 37.2, classe: 'A' },
          { descricao: 'X-Salada', qtd: 41, bruto: 1307.9, desconto: 0, faturamento: 1307.9, custo: 540, lucro: 767.9, margemPct: 58.7, pct: 27.1, classe: 'A' },
          { descricao: 'Coca-Cola lata', qtd: 95, bruto: 665, desconto: 0, faturamento: 665, custo: 285, lucro: 380, margemPct: 57.1, pct: 13.8, classe: 'B' },
        ],
      },
      '/relatorios/atendentes': {
        atendentes: [
          { nome: 'Caixa 1', vendas: 70, total: 2400, gorjeta: 0, ticketMedio: 34.29 },
          { nome: 'Delivery', vendas: 62, total: 2420.5, gorjeta: 0, ticketMedio: 39.04 },
        ],
      },
    },
    // o "Período" marca só o seletor (pelo rótulo, a marca pegava o cartão inteiro do período)
    marcas: (p) => [menu(p, '/relatorios'), em(p, ':is(button,[role="tab"]):text-is("Vendas")'), em(p, 'select'), botao(p, 'Atualizar')],
  },
  // A caixa de conversas: sem o status conectado, a tela mostra "WhatsApp não conectado"
  {
    id: 'conversas-whatsapp', caminho: '/whatsapp',
    respostas: { '/whatsapp/status': { conectado: true }, '/whatsapp/conversas': CONVERSAS_DO_WHATSAPP, '/whatsapp/robo-config': CONFIG_DO_ROBO },
    respostasDinamicas: { '/whatsapp/mensagens': mensagensDaConversa },
    passo: async (p) => {
      await em(p, 'button:has-text("Ana Exemplo")').click();
      await p.locator('main').getByText('A taxa para o Centro', { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => {});
    },
    marcas: (p) => [menu(p, '/whatsapp'), em(p, 'button:has-text("Ana Exemplo")'), em(p, 'button:has-text("Pausar robô")'), em(p, 'button:has-text("Enviar cardápio")')],
  },
  // A aba "Robô de atendimento" (com os números do WhatsApp e os ajustes do robô simulados; com a lista vazia, caía)
  {
    id: 'robo', caminho: '/delivery/configuracoes?aba=robo', respostas: { '/whatsapp/numeros': NUMEROS_DO_WHATSAPP, '/whatsapp/robo-config': CONFIG_DO_ROBO },
    marcas: (p) => [menu(p, '/delivery/configuracoes'), em(p, 'button:text-is("Robô de atendimento")'), em(p, 'label:has-text("Robô ativo")')],
  },
  {
    id: 'whatsapp-da-loja', caminho: '/delivery/configuracoes?aba=robo', respostas: { '/whatsapp/numeros': NUMEROS_DO_WHATSAPP, '/whatsapp/robo-config': CONFIG_DO_ROBO },
    marcas: (p) => [menu(p, '/delivery/configuracoes'), em(p, 'button:text-is("Robô de atendimento")'), em(p, ':text("Número Principal")')],
  },
  {
    // o grupo "Pausa dos pedidos" só aparece com o cardápio digital da loja (`pausa.temCardapio`)
    id: 'ajustes-da-pausa', caminho: '/delivery/configuracoes?aba=atendimento',
    respostas: {
      '/atendimento/ajustes': {
        conectado99: false, ajuste99: null, fila: { avisarGerenteMin: 0, dizerPosicao: false },
        pausa: { temCardapio: true, minutos: 5, som: 'bipe', mensagem: null, mensagemPadrao: 'Estamos com os pedidos pausados agora. Voltamos já!', mensagemMax: 700, opcoes: { minutos: [0, 1, 3, 5, 10] } },
      },
    },
    marcas: (p) => [menu(p, '/delivery/configuracoes'), em(p, 'button:text-is("Atendimento")'), em(p, 'h3:text-is("Pausa dos pedidos")')],
  },
  // ── M6k, lote 1 ──
  {
    id: 'painel-do-dia', caminho: '/painel',
    respostas: { '/dashboard': RESUMO_DO_DIA, '/dashboard/timeline': LINHA_DO_TEMPO, '/tarefas-instancias': TAREFAS_DO_DIA, '/tarefas-instancias/politica-foto': POLITICA_DE_FOTO, '/ponto/pessoas': PONTO_DE_HOJE },
    // o cartão inteiro do "Faturamento hoje" (o pai do rótulo, que é um <p> filho direto do cartão); "Nova tarefa" é o botão de mais
    marcas: (p) => [menu(p, '/painel'), em(p, 'p:text-is("Faturamento hoje")').locator('..'), em(p, 'p:text-is("Linha do tempo operacional")'), em(p, 'button[aria-label="Nova tarefa"]')],
  },
  {
    id: 'criar-tarefa', caminho: '/meu-dia',
    respostas: { '/tarefas-instancias': TAREFAS_DO_DIA, '/tarefas-instancias/politica-foto': POLITICA_DE_FOTO },
    // "Nova tarefa" fica no topo da página (fora do <main>), como o "Gerar escala"
    marcas: (p) => [menu(p, '/meu-dia'), p.locator('button:has-text("Nova tarefa") >> visible=true').first(), em(p, 'tr:has-text("Conferir a validade da câmara fria")')],
  },
  {
    id: 'mural', caminho: '/mural',
    respostas: { '/mural': MURAL, '/mural/clima': { pesquisa: null } },
    // com o título preenchido o "Publicar" liga (desligado, sai apagado na imagem)
    passo: async (p) => { await rotulado(p, 'Título').fill('Reunião da equipe na segunda'); await p.waitForTimeout(300); },
    marcas: (p) => [menu(p, '/mural'), rotulado(p, 'Título'), rotulado(p, 'Público'), botao(p, 'Publicar')],
  },
  {
    id: 'clientes', caminho: '/clientes',
    respostas: {
      '/clientes/crm/resumo': { total: 248, mes: 96, d30: 112, sem30: 64, sem60: 41, campeoes: 18 },
      '/clientes/crm': CLIENTES,
      '/clientes/funil': { visitas: 1240, carrinho: 410, checkout: 260, pedidos: 198 },
      '/clientes/crm/bairros': ['Centro', 'Jardim Exemplo'],
    },
    // a lista vira cartões quando a tabela não cabe (`useModoDaLista`): a linha OU o cartão do cliente
    marcas: (p) => [menu(p, '/clientes'), em(p, 'button:has-text("+30d sem pedir")'), rotulado(p, 'Buscar cliente'), em(p, ':is(tr, li):has-text("Ana Exemplo")')],
  },
  {
    // "＋ Nova campanha" só liga com um número de WhatsApp conectado (`numeros.principal.vinculado`)
    id: 'campanha-whatsapp', caminho: '/marketing',
    respostas: { '/whatsapp/numeros': NUMEROS_DO_WHATSAPP, '/campanhas': CAMPANHAS },
    marcas: (p) => [menu(p, '/marketing'), botao(p, 'Campanhas'), em(p, 'button:has-text("Nova campanha")'), botao(p, 'métricas')],
  },
  {
    id: 'conta-a-pagar', caminho: '/financeiro', respostas: CONTAS,
    // "Cadastrar conta" fica no fim do formulário "Nova conta": a página rola até ele ficar no pé da tela, com a "Descrição"
    // e o valor ainda à vista (rolar só até ele, centralizado, tiraria os campos de cima da imagem)
    passo: async (p) => {
      await botao(p, 'Cadastrar conta').evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await p.waitForTimeout(300);
    },
    marcas: (p) => [menu(p, '/financeiro'), rotulado(p, 'Descrição'), rotulado(p, 'Valor (R$)'), botao(p, 'Cadastrar conta')],
  },
  {
    id: 'tipos-de-sangria', caminho: '/financeiro/sangrias', respostas: { '/financeiro/sangrias': SEM_SANGRIA, '/financeiro/sangrias/tipos': TIPOS_DE_SANGRIA },
    passo: async (p) => {
      await em(p, 'button:has-text("Tipos de sangria")').click();
      await botao(p, '＋ Novo tipo').waitFor({ timeout: 8000 }).catch(() => {});
    },
    marcas: (p) => [menu(p, '/financeiro/sangrias'), botao(p, 'Gastos'), em(p, 'button:has-text("Tipos de sangria")'), botao(p, '＋ Novo tipo'), em(p, 'button[aria-label^="Parar de usar"]')],
  },
  {
    id: 'dados-da-loja', caminho: '/loja', respostas: { '/cardapio/config': DADOS_DA_LOJA },
    // uma mudança no nome faz aparecer a barra de baixo, com o "Salvar alterações"
    passo: async (p) => { await rotulado(p, 'Nome do estabelecimento').fill('Loja Exemplo Centro'); await p.waitForTimeout(300); },
    marcas: (p) => [menu(p, '/loja'), rotulado(p, 'Nome do estabelecimento'), botao(p, 'Salvar alterações')],
  },
  {
    id: 'equipamentos', caminho: '/equipamentos',
    // a presença do servidor da loja no formato da rota (EDGE-R3-12: o `[]` de sempre é resposta fora do formato — a tela avisaria
    // "Não foi possível saber quais lojas têm servidor local" na imagem do "como faço")
    respostas: { '/unidades': [{ id: 'u1', nome: 'Loja Exemplo' }], '/equipamento/edge-ativo': { ativo: false, unidades: [], semUnidade: false } },
    respostasDinamicas: { '/equipamento': equipamentosDaLoja },
    // as ações da linha têm o nome do equipamento no rótulo ("Gerar código: Caixa 1"); a estação sem sinal conta em "Sem responder"
    marcas: (p) => [
      menu(p, '/equipamentos'),
      em(p, 'button:has-text("Novo equipamento")'),
      em(p, 'button[aria-label="Gerar código: Caixa 1"]'),
      em(p, 'button[aria-pressed]:has-text("Sem responder")'),
    ],
  },
  // ── M6k, lote 2 ──
  {
    id: 'retirada-no-balcao', caminho: '/pdv/retirada', respostas: RETIRADA,
    // dois pedidos têm "Avisar pronto": a marca é a do pedido pronto (#1042), o mesmo do "Cobrar e entregar"
    marcas: (p) => [
      menu(p, '/pdv/retirada'),
      botao(p, 'Aceitar'),
      em(p, '[role="button"]:has-text("#1042") button:text-is("Avisar pronto")'),
      botao(p, 'Cobrar e entregar'),
    ],
  },
  {
    id: 'mesa-e-comanda', caminho: '/mesas', respostas: MESAS,
    marcas: (p) => [menu(p, '/mesas'), rotulado(p, 'Número / nome'), botao(p, 'Abrir'), em(p, 'button:has-text("Mesa 12")')],
  },
  {
    id: 'avaliacoes', caminho: '/delivery/avaliacoes', respostas: { '/delivery/avaliacoes': AVALIACOES },
    // a ação da linha tem o pedido no rótulo ("Ver: pedido 1042"); na tabela larga ela mostra só o ícone
    marcas: (p) => [
      menu(p, '/delivery/avaliacoes'),
      em(p, 'button[aria-pressed]:text-is("7 dias")'),
      em(p, 'button[aria-pressed]:has-text("Nota 1 ou 2")'),
      em(p, 'button[aria-label="Ver: pedido 1042"]'),
    ],
  },
  {
    id: 'encomendas-agenda', caminho: '/encomendas', respostasDinamicas: { '/delivery/encomendas': encomendasDaAgenda },
    // o <label> envolve o texto e o campo de data; o dia é o título da seção (como "sáb, 21/11")
    marcas: (p) => [menu(p, '/encomendas'), rotulado(p, 'Filtrar por data'), em(p, 'h2.capitalize'), botao(p, 'Ver / atender')],
  },
  {
    id: 'meu-ponto', caminho: '/meu-ponto', respostasDinamicas: { '/ponto/dia': marcacoesDeHoje },
    // os quatro botões juntos (a grade que tem o "Saída p/ intervalo" — o texto do botão fica num span ao lado do ícone, e o
    // `text-is` do botão não o achava) e o bloco das marcações (o pai do rótulo); nada é clicado: o comprovante da marcação
    // simulada sairia vazio
    marcas: (p) => [menu(p, '/meu-ponto'), em(p, 'div:has(> button:has-text("Saída p/ intervalo"))'), em(p, 'p:text-is("Marcações de hoje")').locator('..')],
  },
  {
    id: 'checklist-pop', caminho: '/docs', respostas: CHECKLISTS,
    // "Publicar (gera POP)" fica no pé do cartão do checklist: a página rola até ele ficar no pé da tela, com o "Nome" do
    // formulário de cima ainda à vista
    passo: async (p) => {
      await botao(p, 'Publicar (gera POP)').evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await p.waitForTimeout(300);
    },
    marcas: (p) => [menu(p, '/docs'), rotulado(p, 'Nome'), botao(p, 'Criar checklist'), botao(p, 'Publicar (gera POP)')],
  },
  {
    id: 'formas-de-pagamento', caminho: '/formas-pagamento', respostas: { '/financeiro/formas-pagamento': FORMAS_DE_PAGAMENTO },
    // o liga/desliga tem o nome da forma no rótulo ("ativar Pix"); a lista vira cartões quando a tabela não cabe
    marcas: (p) => [
      menu(p, '/formas-pagamento'),
      botao(p, '＋ Nova forma'),
      em(p, 'button[role="switch"][aria-label="ativar Pix"]'),
      em(p, ':is(tr, li):has(button[aria-label="ativar Pix"]) button:text-is("Editar")'),
    ],
  },
  {
    id: 'unidades', caminho: '/unidades', respostas: { '/unidades': UNIDADES },
    marcas: (p) => [
      menu(p, '/unidades'),
      em(p, 'button:has-text("Nova unidade")'),
      em(p, 'button[aria-pressed]:has-text("Sem endereço")'),
      em(p, 'button[aria-label="Editar: Loja Exemplo Norte"]'),
    ],
  },
  // ── M6k, lote 3 ──
  {
    // as marcas ficam fora do mapa (o Leaflet tem camadas com z-index próprio — ERR-277)
    id: 'mapa-ao-vivo', caminho: '/delivery/mapa',
    respostas: { '/delivery/entregadores-ao-vivo/telas-kds': TELAS_KDS_DO_MAPA },
    respostasDinamicas: { '/delivery/entregadores-ao-vivo': entregadoresAoVivo },
    marcas: (p) => [menu(p, '/delivery/mapa'), em(p, 'li:has-text("Carlos Exemplo")'), em(p, '#mostrar-num-kds')],
  },
  {
    // o selo "ATRASADO" é procurado pela letra maiúscula (o `has-text` não diferencia e pegaria o contador "Atrasados")
    id: 'pedidos-producao', caminho: '/pedidos', respostasDinamicas: { '/producao/pedidos': pedidosNaProducao },
    marcas: (p) => [
      menu(p, '/pedidos'),
      em(p, 'p:text-is("Atrasados")').locator('..'),
      em(p, 'span:text-matches("ATRASADO")'),
      em(p, 'div:has(> div > span:text-matches("ATRASADO")) > button:has-text("Cancelar pedido")'),
    ],
  },
  {
    // a ação da linha tem a ficha e a data no rótulo ("Concluir: Pão de hambúrguer (20/11/2026, 09:00)")
    id: 'ordem-de-producao', caminho: '/ordens-producao', respostasDinamicas: { '/ordens-producao': ordensDaProducao },
    marcas: (p) => [
      menu(p, '/ordens-producao'),
      em(p, 'button:has-text("Nova ordem")'),
      em(p, 'button[aria-pressed]:has-text("Pendências")'),
      em(p, 'button[aria-label^="Concluir: Pão de hambúrguer"]'),
    ],
  },
  {
    // "Novo pedido" fica no topo da página (fora do <main>); o "Concluir" e o "Delegar ao gerente…" são os do 1º pedido
    id: 'pedido-de-manutencao', caminho: '/manutencao', respostas: MANUTENCAO,
    marcas: (p) => [
      menu(p, '/manutencao'),
      p.locator('button:has-text("Novo pedido") >> visible=true').first(),
      botao(p, 'Concluir'),
      em(p, 'select:has(option:text-is("Delegar ao gerente…"))'),
    ],
  },
  {
    // o passo lê uma etiqueta fechada no modo "Perguntar": aparecem "Baixar (usei)" e "Abrir (em uso)"
    id: 'ponto-de-baixa', caminho: '/ponto-baixa', respostas: { '/etiquetas-validade/buscar': ETIQUETA_LIDA },
    passo: async (p) => {
      await em(p, '#ponto-baixa-codigo').fill('ETQ-1042');
      await em(p, '#ponto-baixa-codigo').press('Enter');
      await em(p, 'button:has-text("Baixar (usei)")').waitFor({ timeout: 8000 }).catch(() => {});
    },
    marcas: (p) => [
      menu(p, '/ponto-baixa'),
      em(p, 'div:has(> button:text-is("Baixar direto"))'),
      em(p, '#ponto-baixa-codigo'),
      em(p, 'div:has(> button:has-text("Baixar (usei)"))'),
    ],
  },
  {
    // a linha da cobrança aprovada achada pelo NSU (o selo da linha é um <span> filho direto)
    id: 'tef-maquininha', caminho: '/tef', respostas: TEF,
    marcas: (p) => [menu(p, '/tef'), em(p, 'label:has-text("TEF ativo")'), botao(p, 'Simular aprovado'), em(p, 'div:has(> span:text-is("NSU 000122"))')],
  },
  {
    // o passo abre o espelho da Ana (o botão dela em "Ponto de hoje"); o fechamento do mês passado já foi encaminhado (uma
    // linha só no alto, sem outro "Gerar PDF")
    id: 'espelho-de-ponto', caminho: '/pessoas',
    respostas: { ...PONTO_DA_EQUIPE, '/ponto/fechamentos': [{ id: 'pf1', competencia: competenciaPassada(), status: 'enviado', totalPendencias: 0, totalColaboradores: 6, pendencias: [] }] },
    respostasDinamicas: { '/ponto/espelho': espelhoDoPonto },
    passo: async (p) => {
      await em(p, 'button:has-text("Ana Exemplo")').click();
      await p.locator('main').getByText('Trabalhado', { exact: true }).first().waitFor({ timeout: 8000 }).catch(() => {});
    },
    marcas: (p) => [menu(p, '/pessoas'), em(p, 'button:has-text("Ana Exemplo")'), em(p, 'button:text-is("Este mês")'), em(p, 'button:has-text("Gerar PDF")')],
  },
  {
    // a página rola até o título "Fichas recebidas" (os indicadores ficam em cima): as situações, os filtros e a 1ª linha
    // cabem juntos; a ação da linha tem o nome no rótulo ("Abrir ficha: Ana Exemplo")
    id: 'candidatos', caminho: '/candidatos', respostas: CANDIDATOS,
    passo: async (p) => {
      await em(p, '#candidatos-titulo').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await p.waitForTimeout(300);
    },
    marcas: (p) => [
      menu(p, '/candidatos'),
      // "Entrevista" e não "Em pré-entrevista" (o `has-text` acha o pedaço em qualquer lugar do texto)
      p.locator('main [role="group"][aria-label="Situação"] button').filter({ hasText: /^\s*Entrevista/ }).first(),
      rotulado(p, 'Vaga'),
      em(p, 'button[aria-label="Abrir ficha: Ana Exemplo"]'),
    ],
  },
  // ── M6k, lote 4 ──
  {
    // a chave e as ações da linha têm o título do alerta no rótulo ("Alerta Horário de lavar as mãos ativo", "Testar: …")
    id: 'alertas-do-kds', caminho: '/kds/alertas', respostas: ALERTAS_DO_KDS,
    marcas: (p) => [
      menu(p, '/kds/alertas'),
      em(p, 'button:has-text("Novo alerta")'),
      em(p, 'button[role="switch"][aria-label="Alerta Horário de lavar as mãos ativo"]'),
      em(p, 'button[aria-label="Testar: Horário de lavar as mãos"]'),
    ],
  },
  {
    // o passo marca o X-Burger: o "Direcionar marcados" liga (desligado, sairia apagado na imagem)
    id: 'direcionamento-do-catalogo', caminho: '/direcionamento', respostas: DIRECIONAMENTO,
    passo: async (p) => {
      await em(p, 'input[aria-label="Marcar X-Burger"]').check();
      await em(p, 'button:has-text("Direcionar marcados"):not([disabled])').waitFor({ timeout: 8000 }).catch(() => {});
    },
    marcas: (p) => [
      menu(p, '/direcionamento'),
      em(p, 'label:has(> input[aria-label="Marcar X-Burger"])'),
      em(p, 'button:has-text("Direcionar marcados")'),
      em(p, 'button[aria-label="Destinos: X-Salada"]'),
    ],
  },
  {
    // o passo escolhe o restaurante: as sugestões chegam e o "Avançar ▸" liga
    id: 'config-por-ramo', caminho: '/wizard', respostas: CONFIG_POR_RAMO,
    passo: async (p) => {
      await em(p, 'button:has-text("Restaurante / Food Service")').click();
      await em(p, 'button:has-text("Avançar"):not([disabled])').waitFor({ timeout: 8000 }).catch(() => {});
    },
    marcas: (p) => [
      menu(p, '/wizard'),
      em(p, 'button[aria-pressed="true"]:has-text("Restaurante")'),
      em(p, 'ol:has(> li:has-text("Setores"))'),
      em(p, 'button:has-text("Avançar")'),
    ],
  },
  {
    // o aviso da conta é o <p> dentro do <main> (a faixa do teste, do Shell, fica fora dele)
    id: 'planos-e-assinatura', caminho: '/planos', respostas: PLANOS_DE_EXEMPLO,
    // A imagem vai a clientes de verdade: o preço e os módulos de exemplo saem BORRADOS (um preço inventado na imagem
    // engana; o de verdade está na tela e muda com o tempo).
    passo: async (p) => {
      // só o preço e a lista de módulos de DENTRO de cada cartão (a grade dos planos também é uma lista)
      await p.addStyleTag({ content: 'main span.font-mono.text-3xl, main li ul { filter: blur(8px); }' });
      await p.waitForTimeout(200);
    },
    marcas: (p) => [
      menu(p, '/planos'),
      em(p, 'p:has-text("Seu teste grátis termina")'),
      em(p, '[role="group"][aria-labelledby="planos-ciclo"]'),
      em(p, 'button:has-text("Assinar Plano Exemplo 2")'),
    ],
  },
  {
    // os rótulos do backup e do espaço são <dt> em maiúsculas pelo CSS: achados pelo `has-text` (não diferencia)
    id: 'servidor-local', caminho: '/servidor', respostas: SERVIDOR_DA_LOJA,
    marcas: (p) => [
      menu(p, '/servidor'),
      em(p, 'button[aria-pressed]:has-text("Pede atenção")'),
      em(p, 'div:has(> dt:has-text("Último backup"))'),
      em(p, 'div:has(> dt:has-text("Espaço livre no computador"))'),
    ],
  },
  {
    // a página rola até o período (o conteúdo rola dentro do <main>, o cabeçalho do Shell fica fora): o período, os números
    // do alto, o placar e o 1º motivo cabem juntos
    id: 'numeros-do-atendimento', caminho: '/atendimento/numeros', respostas: { '/atendimento/numeros': NUMEROS_DO_ATENDIMENTO },
    passo: async (p) => {
      await em(p, 'section[aria-labelledby="t-motivos"]').waitFor({ timeout: 8000 }).catch(() => {});
      await em(p, '[role="group"][aria-label="Período"]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await p.waitForTimeout(300);
    },
    marcas: (p) => [
      menu(p, '/atendimento/numeros'),
      em(p, 'button[aria-pressed]:text-is("Últimos 30 dias")'),
      em(p, 'p:text-is("1ª resposta no chat do iFood")').locator('..'),
      em(p, 'section[aria-labelledby="t-motivos"] button:has-text("Atraso")'),
    ],
  },
  {
    // o rótulo do número é um <p> em maiúsculas pelo CSS (o pai é o cartão); a 1ª linha com a loja é a do comparativo (as
    // exceções por loja ficam abaixo); a chave do módulo tem o nome no rótulo ("KDS de Alertas na rede")
    id: 'visao-co', caminho: '/diretoria', respostas: VISAO_CO,
    marcas: (p) => [
      menu(p, '/diretoria'),
      em(p, 'p:has-text("Faturamento rede (mês)")').locator('..'),
      em(p, 'tr:has-text("Loja Exemplo Centro")'),
      em(p, 'button[role="switch"][aria-label="KDS de Alertas na rede"]'),
    ],
  },
  // Só conferência, sem foto: as telas que leem a categoria do token não podem quebrar a hidratação (V35; os
  // entregadores davam React #418 — o aviso de cima só existia no navegador)
  { id: 'hidratacao-fichas', caminho: '/fichas', semFoto: true },
  { id: 'hidratacao-meu-dia', caminho: '/meu-dia', semFoto: true },
  // Só conferência, sem foto (`semFoto`): o cadastro do produto do cardápio acha cada campo PELO RÓTULO (ERR-510) —
  // a identificação, o preço, a produção e o fiscal.
  {
    id: 'rotulos-do-produto', caminho: '/produtos', semFoto: true,
    passo: async (p, ok) => {
      const novo = p.locator('button:has-text("Novo produto") >> visible=true').first();
      await novo.waitFor({ timeout: 10000 }).catch(() => {});
      if (!(await novo.count())) return ok(false, `produto: o botão "Novo produto" não apareceu — ${umaLinha(await p.locator('body').innerText(), 300)}`);
      await novo.click();
      await p.waitForTimeout(600);
      // a seção dobrável "Fiscal (NCM, CFOP, PIS/COFINS…)" e, dentro dela, o <details> dos campos fiscais
      await p.locator(':is(button, summary):has-text("Fiscal (NCM, CFOP") >> visible=true').first().click();
      const fiscal = p.locator('summary:has-text("Fiscal (NFC-e)") >> visible=true').first();
      await fiscal.waitFor({ timeout: 5000 });
      await fiscal.click();
    },
    confere: async (p, ok) => {
      const nomes = ['Nome', 'Categoria *', 'Código / SKU (PDV)', 'Descrição', 'Tipo', 'Unidade', 'Setor de produção (KDS)', 'NCM', 'CFOP', 'Alíq. COFINS %'];
      const achados = await Promise.all(nomes.map((n) => p.getByLabel(n, { exact: true }).count()));
      ok(achados.every((n) => n === 1), `produto: cada campo achado pelo rótulo (${nomes.map((n, i) => `${n}=${achados[i]}`).join(', ')})`);
      ok((await p.getByRole('group', { name: 'Foto do produto', exact: true }).count()) === 1, 'produto: a foto é um grupo com o nome do rótulo');
    },
  },
];

export default async function roteiroComoFaco({ nav, base, ok, foto }) {
  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  for (const t of TELAS.filter((x) => !so.length || so.includes(x.id))) {
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    await comALojaEscolhida(ctx);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    // a fronteira de erro do React segura a queda sem `pageerror`, mas o React registra o erro no console: guardado
    // para dizer POR QUE a tela caiu
    const doConsole = [];
    page.on('console', (m) => { if (m.type() === 'error') doConsole.push(m.text()); });
    await page.route('**/socket.io/**', (r) => r.abort());
    // Os azulejos do mapa (o mapa ao vivo) não vêm da rede: uma imagem vazia, como no roteiro da área de entrega — o
    // roteiro não depende do OpenStreetMap, e as marcas ficam fora do mapa (ERR-277).
    await page.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG_VAZIO }));
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      if (t.respostas && p in t.respostas) return responder(route, t.respostas[p]);
      // resposta montada na hora (o horário das mensagens relativo a agora); recebe o endereço, para a tela que lê a mesma
      // rota com consultas diferentes (as ordens abertas e as encerradas)
      if (t.respostasDinamicas && p in t.respostasDinamicas) return responder(route, t.respostasDinamicas[p](new URL(req.url())));
      return responder(route, req.method() === 'GET' ? [] : {});
    });
    await page.goto(base + t.caminho);
    await page.waitForSelector('main', { timeout: 20000 });
    await page.waitForTimeout(800);
    if (t.passo) await t.passo(page, ok);
    const caiu = await page.locator('text=Algo deu errado').count();
    ok(caiu === 0, `como faço (${t.id}): a tela abriu (sem "Algo deu errado")${caiu ? ` — ${umaLinha(doConsole.filter((x) => !/Failed to load resource/.test(x)).slice(0, 2).join(' | '), 400)}` : ''}`);
    if (t.confere) await t.confere(page, ok);
    if (!t.semFoto) {
      const r = await fotoDoComoFaco(page, t.id, t.marcas(page));
      ok(r.achou.every(Boolean), `como faço (${t.id}): as marcas estão na tela (${r.achou.join(', ')})${r.gerou ? ' — imagem gerada' : ''}${(r.motivos ?? []).filter(Boolean).length ? ` — ${r.motivos.join(' | ')}` : ''}`);
    }
    ok(erros.length === 0, `como faço (${t.id}): sem erro de script (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }
  ok(TELAS.length > 0 && new Set(TELAS.map((t) => t.id)).size === TELAS.length, 'como faço: cada assunto uma vez só');
  void foto;
}
