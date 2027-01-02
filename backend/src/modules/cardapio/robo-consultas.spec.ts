import { bairroSoEmParte, buscarNoCardapio, nomeDoBairroLimpo, normalizar, reais, regraDaPausa, resumoDaLoja, taxaDoBairro } from './robo-consultas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONSULTAS DO ROBÔ (Fase 2): o resumo do cardápio público que o modelo de linguagem lê. A fonte é a mesma do
// cardápio online — o teste prova o recorte: preço já escrito como o cliente vê, busca sem acento, esgotado, taxa.
const MENU: any = {
  loja: {
    nome: 'Mister Burguer',
    aberto: true,
    tempoEntregaMin: 40,
    tempoRetiradaMin: 15,
    pedidoMinimo: 20,
    freteGratisAcima: null,
    pagamentos: ['Pix', 'Dinheiro'],
    endereco: { texto: 'Rua A, 10, Centro, Rio de Janeiro - RJ', referencia: 'ao lado da praça' },
    instagram: '@mister',
    areaModo: 'bairro',
  },
  abertaAgora: true,
  abertoPorTipo: { entrega: true, retirada: true, local: false },
  horarioLabel: 'Aberta até 23:00',
  proximaAbertura: { entrega: null, retirada: null },
  tipos: { delivery: true, retirada: true, local: false },
  bairros: [
    { nome: 'Centro', taxa: 5 },
    { nome: 'Copacabana', taxa: 8.5 },
    { nome: 'Barra da Tijuca', taxa: 12 },
  ],
  categorias: [
    { id: 'c1', nome: 'Hambúrgueres' },
    { id: 'c2', nome: 'Bebidas' },
  ],
  robo: { saudacao: 'Olá!', ausencia: 'Fechados', prompt: 'Troca em 30 min', mensagens: [{ gatilho: 'pix', resposta: 'Aceitamos' }] },
  produtos: [
    {
      nome: 'X-Bacon',
      descricao: 'Pão, carne 180g, bacon crocante e queijo',
      precoVenda: 32.9,
      precoDe: null,
      categoriaId: 'c1',
      esgotado: false,
      variacoes: [],
      grupos: [{ opcoes: [{ nome: 'Bacon extra', precoDelta: 4 }, { nome: 'Sem cebola', precoDelta: 0 }] }],
    },
    { nome: 'Hambúrguer da Casa', descricao: 'O clássico', precoVenda: 28, precoDe: 30, categoriaId: 'c1', esgotado: true, variacoes: [], grupos: [] },
    { nome: 'Coca-Cola', descricao: 'Lata 350ml', precoVenda: 6, categoriaId: 'c2', esgotado: false, variacoes: [{ nome: '2L', precoVenda: 14 }], grupos: [] },
  ],
};

describe('consultas do robô — cardápio', () => {
  it('preço escrito como o cliente vê (sem "R$ 12,9")', () => {
    expect(reais(32.9)).toBe('R$ 32,90');
    expect(reais(8.5)).toBe('R$ 8,50');
    expect(reais('x')).toBeNull();
    expect(normalizar('  Hambúrguer  da   Casa ')).toBe('hamburguer da casa');
  });

  it('resumo da loja: aberta agora, como atende, pagamento, taxas, link e o que a loja escreveu para o robô', () => {
    const r = resumoDaLoja(MENU, 'https://app.dmsregem.com/c/abc');
    expect(r).toMatchObject({
      nome: 'Mister Burguer',
      abertaAgora: true,
      horario: 'Aberta até 23:00',
      // De quando conta o tempo (A4 da 3ª rodada, 02/12): a mesma conta do prazo do pedido.
      atende: {
        entrega: { abertaAgora: true, tempoMin: 40, contaDe: 'da entrada do pedido (quando é registrado), já com o preparo, até chegar ao cliente' },
        retirada: { abertaAgora: true, tempoMin: 15, contaDe: 'da entrada do pedido (quando é registrado) até ficar pronto para retirar' },
        noLocal: null,
      },
      pedidoMinimo: 'R$ 20,00',
      // A1/B10 da 6ª rodada (03/12): o mínimo é só da entrega.
      pedidoMinimoVale: 'só na entrega — a retirada não tem pedido mínimo',
      pagamentos: ['Pix', 'Dinheiro'],
      linkCardapio: 'https://app.dmsregem.com/c/abc',
      taxaPor: 'bairro',
    });
    expect(r.bairros).toContainEqual({ nome: 'Copacabana', taxa: 'R$ 8,50' });
    expect(r.robo.baseDeConhecimento).toBe('Troca em 30 min');
    expect(r.robo.respostasProntas).toHaveLength(1);
  });

  // O teste do dono (02/12/2026, a loja pausada por falta de energia): "amanhã às 23:00", dentro do horário, foi recusado
  // "porque a loja está pausada". Com o agendado ligado, a pausa barra só o pedido para agora ou para hoje.
  it('a pausa: para agora e hoje, não; o agendado de OUTRO DIA segue (com o agendado ligado)', () => {
    const pausa = { rotulo: 'Sem energia', volta: { texto: 'às 22:30' }, ate: '2026-12-03T01:30:00Z' };
    const comAgendado = resumoDaLoja({ ...MENU, pausa, loja: { ...MENU.loja, agendado: { ativo: true, janelaMin: 15 } } }, 'https://x');
    expect(comAgendado.pausa?.comoResponder).toContain('Pedido para agora ou para HOJE: não monte até reabrirmos');
    expect(comAgendado.pausa?.comoResponder).toContain('Pedido AGENDADO para OUTRO DIA (amanhã ou depois), dentro do horário daquele dia, pode');
    expect(comAgendado.pausa?.comoResponder).toContain('mexer_no_pedido acao = agendar');
    expect(comAgendado.pausa?.comoResponder).not.toContain('Não monte pedido até lá.');
    const semAgendado = resumoDaLoja({ ...MENU, pausa }, 'https://x');
    expect(semAgendado.pausa?.comoResponder).toContain('Não monte pedido até lá.');
    expect(semAgendado.pausa?.comoResponder).not.toContain('AGENDADO');
    // Quem já estava montando quando a loja pausou segue pelas ferramentas: o Regem diz até quando (02/01/2027).
    for (const agendado of [true, false]) expect(regraDaPausa(agendado)).toContain('O pedido que o cliente JÁ estava montando quando pausamos: siga com as ferramentas');
    expect(regraDaPausa(false)).toMatch(/^Não monte pedido até lá\. O pedido que/);
  });

  it('D5: localizacaoNoMapa só com coordenadas que servem', () => {
    const com = (lat: unknown, lng: unknown) => resumoDaLoja({ ...MENU, loja: { ...(MENU as any).loja, lojaLat: lat, lojaLng: lng } }, 'x').localizacaoNoMapa;
    expect(com(-22.84, -43.27)).toBe(true);
    expect(com(null, -43.27)).toBe(false);
    expect(com(0, 0)).toBe(false);
    expect(com(-122, 10)).toBe(false);
  });

  it('busca sem acento, o nome casando primeiro; esgotado e adicionais com preço', () => {
    const r: any = buscarNoCardapio(MENU, 'hamburguer');
    expect(r.itens[0].nome).toBe('Hambúrguer da Casa');
    expect(r.itens[0]).toMatchObject({ preco: 'R$ 28,00', precoAntes: 'R$ 30,00', esgotado: true, categoria: 'Hambúrgueres' });
    const bacon: any = (buscarNoCardapio(MENU, 'bacon') as any).itens[0];
    expect(bacon.nome).toBe('X-Bacon');
    expect(bacon.opcoes).toEqual(['Bacon extra (+R$ 4,00)', 'Sem cebola']);
    const coca: any = (buscarNoCardapio(MENU, 'coca') as any).itens[0];
    expect(coca.variacoes).toEqual([{ nome: '2L', preco: 'R$ 14,00' }]);
    expect(buscarNoCardapio(MENU, 'pizza')).toMatchObject({ total: 0, itens: [] });
  });

  it('sem texto: as categorias com os itens (o "o que tem aí?")', () => {
    const r: any = buscarNoCardapio(MENU, '');
    expect(r.total).toBe(3);
    expect(r.categorias.map((c: any) => c.nome)).toEqual(['Hambúrgueres', 'Bebidas']);
    expect(r.categorias[0].itens[1]).toEqual({ nome: 'Hambúrguer da Casa', preco: 'R$ 28,00', esgotado: true });
  });

  it('taxa: o bairro exato (sem acento/maiúscula), os parecidos ou a lista', () => {
    expect(taxaDoBairro(MENU, 'copacabana')).toEqual({ modo: 'bairro', encontrado: true, bairro: 'Copacabana', taxa: 'R$ 8,50' });
    expect(taxaDoBairro(MENU, 'Barra')).toEqual({
      modo: 'bairro',
      encontrado: false,
      parecidos: [{ nome: 'Barra da Tijuca', taxa: 'R$ 12,00' }],
    });
    expect((taxaDoBairro(MENU, '') as any).bairros).toHaveLength(3);
    expect(taxaDoBairro({ ...MENU, loja: { ...MENU.loja, areaModo: 'raio' } }, 'centro').modo).toBe('distancia');
  });

  // B9 da rodada de 02/01/2027: "para entregar na Barra" na 1ª mensagem, e o "não entregamos lá" só depois do pedido inteiro montado.
  it('taxa: o bairro que não está na lista diz o que fazer antes de continuar o pedido', () => {
    const r: any = taxaDoBairro(MENU, 'Vila Distante');
    expect(r).toMatchObject({ modo: 'bairro', encontrado: false, parecidos: [] });
    expect(r.bairrosAtendidos).toContain('Copacabana');
    expect(r.comoResponder).toContain('Infelizmente nosso delivery não cobre a região');
    expect(r.comoResponder).toContain('pergunte uma vez em que bairro fica');
    expect(taxaDoBairro({ ...MENU, bairros: [] }, 'Vila Distante')).toEqual({ modo: 'bairro', encontrado: false, parecidos: [] });
  });
});

// Teste do robô com a loja piloto (29/10/2026): o Gemini errou o que o Regem não entregava — o X bacon (o cliente
// escreve "x-bacon"), os horários da semana ("abrem amanhã?") e a entrega por distância ("não entregamos em Copacabana").
describe('consultas do robô — o que faltava no teste de 29/10', () => {
  const COM_DADOS: any = {
    ...MENU,
    loja: { ...MENU.loja, areaModo: 'raio', raios: [{ taxa: 6, ateKm: 1.5 }, { taxa: 5, ateKm: 0.5 }, { taxa: 0, ateKm: 1.9 }] },
    horarios: [
      { dia: 5, abre: '19:00', fecha: '05:45', ativo: true },
      { dia: 0, abre: '19:00', fecha: '03:00', ativo: true },
      { dia: 1, abre: '11:00', fecha: '15:00', ativo: false },
    ],
    produtos: [
      ...MENU.produtos,
      { nome: 'TRIO X-BACON', descricao: 'X-bacon, batata e refri', precoVenda: 36, categoriaId: 'c1', esgotado: false, variacoes: [], grupos: [] },
      { nome: 'X bacon', descricao: 'Pão, carne e bacon', precoVenda: 26, categoriaId: 'c1', esgotado: false, variacoes: [], grupos: [] },
    ],
  };

  it('"x-bacon" acha o "X bacon" primeiro (hífen e pontuação viram espaço)', () => {
    expect(normalizar('X-Bacon')).toBe('x bacon');
    expect(normalizar('Cheddar !!!')).toBe('cheddar');
    const r: any = buscarNoCardapio(COM_DADOS, 'x-bacon');
    expect(r.itens.map((i: any) => i.nome).slice(0, 2)).toEqual(['X bacon', 'X-Bacon']);
    expect(r.itens[0].preco).toBe('R$ 26,00');
    expect(r.itens.map((i: any) => i.nome)).toContain('TRIO X-BACON');
  });

  it('o resumo traz o dia de hoje em São Paulo e os horários da semana (madrugada marcada)', () => {
    // 30/10/2026 03:15 UTC = sexta-feira 30/10, 00:15 em São Paulo (o dia vira pelo fuso da loja, não pelo UTC)
    const r: any = resumoDaLoja(COM_DADOS, 'https://app.dmsregem.com/c/abc', new Date('2026-10-30T03:15:00Z'));
    expect(r.agora).toEqual({ diaDaSemana: 'sexta', hora: '00:15' });
    expect((resumoDaLoja(COM_DADOS, 'x', new Date('2026-10-30T02:59:00Z')) as any).agora).toEqual({ diaDaSemana: 'quinta', hora: '23:59' });
    expect(r.horariosDaSemana).toEqual([
      { dia: 'domingo', abre: '19:00', fecha: '03:00', fechaNoDiaSeguinte: true },
      { dia: 'sexta', abre: '19:00', fecha: '05:45', fechaNoDiaSeguinte: true },
    ]);
  });

  it('a retirada com horário próprio vai no resumo também com ela FECHADA (ERR-1245, o teste do dono de 03/12)', () => {
    // A Mister Burger: entrega 19:00–00:30 e retirada 19:00–03:00. Às 04:39 (fechada) o atendente via só o da entrega e disse
    // "pelo nosso cadastro, a retirada também vai até as 00:30, igual à entrega".
    const dia = (d: number, fecha: string) => ({ dia: d, ativo: true, abre: '19:00', fecha });
    const menu = (horariosRetirada: unknown, retirada = true) => ({
      ...COM_DADOS,
      tipos: { delivery: true, retirada },
      abertaAgora: false,
      abertoPorTipo: { entrega: false, retirada: false },
      horarios: [dia(4, '00:30')],
      horariosRetirada,
    });
    const agora = new Date('2026-12-03T07:39:00Z'); // quinta 03/12, 04:39 em São Paulo
    const proprio: any = resumoDaLoja(menu([dia(4, '03:00')]), 'x', agora);
    expect(proprio.horariosDaSemana).toEqual([{ dia: 'quinta', abre: '19:00', fecha: '00:30', fechaNoDiaSeguinte: true }]);
    expect(proprio.horariosDaRetirada).toEqual([{ dia: 'quinta', abre: '19:00', fecha: '03:00', fechaNoDiaSeguinte: true }]);
    expect(proprio.horariosValem).toBe('horariosDaSemana é o horário da ENTREGA; a retirada (e o consumo no local) tem horário próprio: horariosDaRetirada');
    // Horário único (o cardápio manda null): o mesmo para os dois — e a frase diz isso, para o atendente não procurar outro.
    const unico: any = resumoDaLoja(menu(null), 'x', agora);
    expect(unico.horariosDaRetirada).toBeNull();
    expect(unico.horariosValem).toBe('horariosDaSemana vale para a entrega e para a retirada (o mesmo horário)');
    // Cada tipo agora, por escrito (a noite de 26/12/2026 — ERR-2052): às 01h53 a entrega já tinha fechado e a retirada recebia
    // pedido até 02:30; o "abertaAgora: false" e o "Abre às 19:00" são da entrega, e o atendente disse que a retirada estava fechada.
    const soARetirada: any = resumoDaLoja(
      {
        ...menu([dia(6, '02:30')]),
        abertoPorTipo: { entrega: false, retirada: true },
        horarioLabel: 'Abre às 19:00',
        proximaAbertura: { entrega: '19:00', retirada: null },
        fechaAs: { entrega: null, retirada: '02:30' },
      },
      'x',
      new Date('2026-12-27T04:53:00Z'),
    );
    expect(soARetirada.abertaAgora).toBe(false); // a conferência com os aplicativos continua lendo a da entrega
    expect(soARetirada.abertaAgoraPorTipo).toBe(
      'Entrega: fechada agora, abre às 19:00. Retirada: ABERTA agora, recebe pedido até 02:30. O abertaAgora e o horario são só os da entrega.',
    );
    expect(soARetirada.horario).toBe('Abre às 19:00 (entrega)');
    expect(unico.abertaAgoraPorTipo).toBeNull();
    // A loja sem retirada: nada de horário dela.
    const semRetirada: any = resumoDaLoja(menu([dia(4, '03:00')], false), 'x', agora);
    expect(semRetirada.horariosDaRetirada).toBeNull();
    expect(semRetirada.horariosValem).toBe('horariosDaSemana é o horário da entrega');
  });

  it('entrega por distância: as faixas em ordem e como funciona, no resumo e na taxa', () => {
    const faixas = [
      { ateKm: 0.5, taxa: 'R$ 5,00' },
      { ateKm: 1.5, taxa: 'R$ 6,00' },
      { ateKm: 1.9, taxa: 'grátis' },
    ];
    const r: any = resumoDaLoja(COM_DADOS, 'x');
    expect(r.taxaPor).toBe('distancia');
    expect(r.entregaPorDistancia.faixas).toEqual(faixas);
    expect(r.entregaPorDistancia.comoFunciona).toMatch(/cardápio online calcula/);
    expect(taxaDoBairro(COM_DADOS, 'copacabana')).toMatchObject({ modo: 'distancia', encontrado: false, faixas });
    // Por bairro, nada muda.
    expect(resumoDaLoja(MENU, 'x').entregaPorDistancia).toBeNull();
  });

  it('entrega por área desenhada no mapa (mig 425): sem lista de bairros, as taxas das áreas (sem repetir) e como funciona', () => {
    const menu: any = {
      ...MENU,
      loja: { ...(MENU as any).loja, areaModo: 'mapa' },
      areas: [{ taxa: 7, poligono: [] }, { taxa: 5, poligono: [] }, { taxa: 7, poligono: [] }, { taxa: 0, poligono: [] }],
    };
    const r: any = resumoDaLoja(menu, 'x');
    expect(r.taxaPor).toBe('mapa');
    expect(r.bairros).toEqual([]); // os bairros cadastrados não valem no modo mapa
    expect(r.entregaPorArea.taxas).toEqual(['grátis', 'R$ 5,00', 'R$ 7,00']);
    expect(r.entregaPorArea.comoFunciona).toMatch(/áreas desenhadas no mapa/);
    expect(r.entregaPorDistancia).toBeNull();
    expect(taxaDoBairro(menu, 'copacabana')).toMatchObject({ modo: 'mapa', encontrado: false, taxas: ['grátis', 'R$ 5,00', 'R$ 7,00'] });
    expect(resumoDaLoja(MENU, 'x').entregaPorArea).toBeNull();
  });
});

// A NOITE DE NATAL DA LOJA-PILOTO (25/12/2026). A tabela da semana ia ao lado da lista dos dias especiais: 25 conversas ouviram "retirada
// até 02:30" (o horário das outras sextas) numa noite que ia até 00:30. Nomes e bairros fictícios.
describe('o dia especial dentro da semana (semanaComOsDiasEspeciais)', () => {
  const dia = (d: number, fecha: string) => ({ dia: d, ativo: true, abre: '19:00', fecha });
  const natal = (x: any = {}) => ({ data: '2026-12-25', dataFim: null, nome: 'Natal', funcionamento: 'horario', abre: '19:00', fecha: '00:30', conjunto: 'todos', ...x });
  const menu = (diasEspeciais: any, x: any = {}) => ({
    ...MENU,
    horarios: [dia(5, '01:00'), dia(6, '01:00')],
    horariosRetirada: [dia(5, '02:30'), dia(6, '02:30')],
    diasEspeciais,
    ...x,
  });
  const em = (iso: string) => new Date(`${iso}:00-03:00`);
  const resumo = (m: any, iso: string): any => resumoDaLoja(m, 'x', em(iso));

  it('hoje: a sexta é a do Natal, com a data e o horário das outras semanas; o sábado fica como é', () => {
    const r = resumo(menu({ hoje: null, aviso: null, proximos: [natal()] }), '2026-12-25T20:00');
    const sexta = { dia: 'sexta', abre: '19:00', fecha: '00:30', fechaNoDiaSeguinte: true, soNestaData: '25/12 (Natal)' };
    expect(r.horariosDaSemana).toEqual([
      { ...sexta, nasOutrasSemanas: 'das 19:00 às 01:00 do dia seguinte' },
      { dia: 'sábado', abre: '19:00', fecha: '01:00', fechaNoDiaSeguinte: true },
    ]);
    expect(r.horariosDaRetirada).toEqual([
      { ...sexta, nasOutrasSemanas: 'das 19:00 às 02:30 do dia seguinte' },
      { dia: 'sábado', abre: '19:00', fecha: '02:30', fechaNoDiaSeguinte: true },
    ]);
  });

  it('00:50 da madrugada: a noite do Natal ainda é a de ontem; depois do meio-dia, a sexta volta a ser a comum', () => {
    const madrugada = resumo(menu({ hoje: null, aviso: null, proximos: [], ontem: [natal()] }), '2026-12-26T00:50');
    expect(madrugada.horariosDaRetirada[0]).toMatchObject({ dia: 'sexta', fecha: '00:30', soNestaData: '25/12 (Natal)' });
    expect(madrugada.horariosDaRetirada[1]).toEqual({ dia: 'sábado', abre: '19:00', fecha: '02:30', fechaNoDiaSeguinte: true });
    const tarde = resumo(menu({ hoje: null, aviso: null, proximos: [] }), '2026-12-26T15:00');
    expect(tarde.horariosDaRetirada[0]).toEqual({ dia: 'sexta', abre: '19:00', fecha: '02:30', fechaNoDiaSeguinte: true });
  });

  it('fechada, o dia que a semana não tem e o que só vale para um jeito de receber', () => {
    // 31/12/2026 é quinta (a loja não abre às quintas) e 01/01/2027, sexta, fechada.
    const virada = [
      natal({ data: '2026-12-31', nome: 'Réveillon', abre: '18:00', fecha: '22:00' }),
      natal({ data: '2027-01-01', nome: 'Ano-Novo', funcionamento: 'fechada', abre: null, fecha: null }),
    ];
    const r = resumo(menu({ hoje: null, aviso: null, proximos: virada }), '2026-12-30T20:00');
    expect(r.horariosDaSemana[0]).toEqual({ dia: 'quinta', abre: '18:00', fecha: '22:00', fechaNoDiaSeguinte: false, soNestaData: '31/12 (Réveillon)', nasOutrasSemanas: 'fechada' });
    expect(r.horariosDaSemana[1]).toEqual({ dia: 'sexta', fechada: true, soNestaData: '01/01 (Ano-Novo)', nasOutrasSemanas: 'das 19:00 às 01:00 do dia seguinte' });
    // só a retirada: a tabela da entrega não muda; na tabela única, a linha comum leva a atenção
    const soRetirada = { hoje: null, aviso: null, proximos: [natal({ conjunto: 'retirada' })] };
    const dois = resumo(menu(soRetirada), '2026-12-25T20:00');
    expect(dois.horariosDaSemana[0]).toEqual({ dia: 'sexta', abre: '19:00', fecha: '01:00', fechaNoDiaSeguinte: true });
    expect(dois.horariosDaRetirada[0]).toMatchObject({ fecha: '00:30', soNestaData: '25/12 (Natal)' });
    const unica = resumo(menu(soRetirada, { horariosRetirada: null }), '2026-12-25T20:00');
    expect(unica.horariosDaSemana[0]).toMatchObject({ fecha: '01:00', atencao: expect.stringContaining('Natal') });
    // o dia especial da semana que vem não muda a linha desta
    expect(resumo(menu({ hoje: null, aviso: null, proximos: [natal()] }), '2026-12-17T20:00').horariosDaSemana[0]).toEqual({ dia: 'sexta', abre: '19:00', fecha: '01:00', fechaNoDiaSeguinte: true });
  });
});

// O bairro que a loja marca como atendido só em parte ("Vila Exemplo (Parcial Consultar área)", taxa 0): em 25/12/2026 o cliente ouviu
// "R$ 0,00". E a localização numa loja que cobra por bairro: três clientes ouviram "não consegui confirmar".
describe('a taxa por bairro: em parte, e quem manda só a localização', () => {
  const M: any = { ...MENU, bairros: [...MENU.bairros, { nome: 'Vila Exemplo (Parcial Consultar área)', taxa: 0 }, { nome: 'Jardim Teste - parcial', taxa: 14 }] };

  it('o nome sem a marca da loja; o bairro comum fica como está', () => {
    expect(nomeDoBairroLimpo('Vila Exemplo (Parcial Consultar área)')).toBe('Vila Exemplo');
    expect(nomeDoBairroLimpo('Jardim Teste - parcial')).toBe('Jardim Teste');
    expect(nomeDoBairroLimpo('Bairro Modelo Parcial')).toBe('Bairro Modelo');
    expect(nomeDoBairroLimpo('Vila São José (Fundos)')).toBe('Vila São José (Fundos)');
    expect(bairroSoEmParte('Parque das Partes')).toBe(false);
  });

  it('sem a taxa no cadastro: "a equipe confirma", nunca R$ 0,00; com a taxa, as duas coisas', () => {
    const semTaxa: any = taxaDoBairro(M, 'vila exemplo');
    expect(semTaxa).toMatchObject({ encontrado: true, bairro: 'Vila Exemplo', soEmParte: true, taxa: 'a equipe confirma' });
    expect(semTaxa.comoResponder).toContain('chamar_atendente');
    expect(JSON.stringify(semTaxa)).not.toContain('0,00');
    const comTaxa: any = taxaDoBairro(M, 'Jardim Teste');
    expect(comTaxa).toMatchObject({ encontrado: true, bairro: 'Jardim Teste', soEmParte: true, taxa: 'R$ 14,00' });
    expect(comTaxa.comoResponder).toContain('só em parte do bairro Jardim Teste, com a taxa de R$ 14,00');
    // A noite de 30/12/2026: o cliente ouviu "você fica dentro ou fora da área?" — quem sabe disso é a loja.
    for (const r of [semTaxa, comTaxa]) expect(r.comoResponder).toContain('Nunca pergunte ao cliente se ele fica dentro ou fora da área');
    // a lista de bairros do resumo e os parecidos também
    expect((resumoDaLoja(M, 'x') as any).bairros.slice(-2)).toEqual([
      { nome: 'Vila Exemplo', taxa: 'a equipe confirma', soEmParte: true },
      { nome: 'Jardim Teste', taxa: 'R$ 14,00', soEmParte: true },
    ]);
  });

  it('só a localização (ou a rua): pede o bairro — com a lista, e sem dizer que não deu para confirmar', () => {
    const r: any = taxaDoBairro(M, '', { localizacao: true });
    expect(r).toMatchObject({ modo: 'bairro', encontrado: false, precisa: 'bairro' });
    expect(r.comoResponder).toContain('Agradeça a localização e pergunte só em que bairro fica');
    expect(r.bairros).toHaveLength(5);
    expect(taxaDoBairro(M, '', { rua: true })).toMatchObject({ precisa: 'bairro', comoResponder: expect.not.stringContaining('localização e pergunte') });
    expect(taxaDoBairro(M, '')).not.toHaveProperty('precisa');
  });
});
