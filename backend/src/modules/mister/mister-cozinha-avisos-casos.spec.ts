import { relogioDaLoja } from '../cozinha/cozinha-contas';
import type { PedidoDoCaso, Relato } from '../seguranca-alimentos/caso-contas';
import type { TudoDoCaso } from '../seguranca-alimentos/caso-tela';
import type { RecolhidoNaLoja } from '../seguranca-alimentos/recolhidos-contas';
import { oQueNaoPodeDizer } from '../seguranca-alimentos/textos-proibidos.teste-spec';
import { textoDoAviso, type Situacao } from './mister-avisos.regras';
import { botoesDoAvisoDaCozinha } from './mister-avisos-cozinha';
import { RECOLHIDOS_POR_DIA, situacoesDosCasos, situacoesDosRecolhidos, type CasoNaVolta, type RecolhidosNaVolta } from './mister-cozinha-avisos-casos';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { parametrosDoAviso } from './mister-modelos';

// O RECOLHIDO E O "PASSEI MAL" NO MISTER: as conversas 5 e 6 do desenho, no HOJE dele (terça, 19/01/2027). Pedido, telefone, marca e gente
// daqui não existem.

const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const CENTRO = { id: '00000000-0000-4000-8000-0000000000c1', nome: 'Loja Centro' };
const [MARINA, PAULO] = ['00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a3'];
const [HOJE, ONTEM] = ['2027-01-19', '2027-01-18'];
const relogio = relogioDaLoja('America/Sao_Paulo');
const as = (hora: string, dia = HOJE): number => relogio.instante(dia, hora);

/** O que ficou aberto numa passada é o visto da seguinte. */
function memoria() {
  let vistos: VistoDaEmpresa[] = [];
  const guarda = (situacoes: Situacao[], agora: number): Situacao[] => {
    const antes = new Map(vistos.map((a) => [a.chave, a]));
    const chaves = new Set(situacoes.map((s) => s.chave));
    vistos = [
      ...vistos.filter((a) => !chaves.has(a.chave)).map((a) => ({ ...a, aberto: false, dados: { ...a.dados, fechou: 'resolvido' } })),
      ...situacoes.map((s): VistoDaEmpresa => ({
        tenantId: s.tenantId, unidadeId: s.unidadeId, tipo: s.tipo, chave: s.chave, aberto: true, titulo: s.titulo, detalhe: s.detalhe, dados: s.dados as any,
        abertoEm: antes.get(s.chave)?.abertoEm ?? new Date(agora).toISOString(),
      })),
    ];
    return situacoes;
  };
  return { guarda, vistos: () => vistos };
}
const texto = (s: Situacao): string => textoDoAviso({ tipo: s.tipo as any, titulo: s.titulo, detalhe: s.detalhe });

describe('o recolhido', () => {
  type Um = RecolhidosNaVolta['recolhidos'][number];
  const PIMENTA: RecolhidoNaLoja = {
    nome: 'Pimenta-do-reino moída', marca: 'Sabor da Serra', unidade: 'potes', situacao: 'confira', sobra: { quanto: 3, ate: null }, conferencia: null, outraVez: null,
  };
  const compra = (dia: string) => ({ dia, quantidade: 6, marca: 'Sabor da Serra', fornecedor: null, lotes: null });
  const recolhido = (id: string, naLoja: Partial<RecolhidoNaLoja> = {}, mais: Partial<Um> = {}): Um => ({
    id, medida: 'Recolhimento', publicadoEm: ONTEM, compras: [compra('2026-11-10'), compra('2026-12-08')], naLoja: { ...PIMENTA, ...naLoja }, ...mais,
  });
  const volta = (recolhidos: Um[], hora: string, vistos: VistoDaEmpresa[] = [], mais: Partial<RecolhidosNaVolta> = {}, dia = HOJE) =>
    situacoesDosRecolhidos({ tenantId: EMPRESA, loja: CENTRO, variasLojas: true, relogio, agora: as(hora, dia), recolhidos, quemConfere: { id: MARINA, nome: 'Marina Alves' }, vistos, ...mais });

  it('a conversa 5: às 07:30, o produto, as compras, o que sobra e quem confere', () => {
    expect(volta([recolhido('r1')], '07:29')).toEqual([]);
    const [s] = volta([recolhido('r1')], '07:30');
    expect(s).toEqual({
      tenantId: EMPRESA, unidadeId: CENTRO.id, tipo: 'cozinha_recolhido', chave: 'cozinha:recolhido:r1:2027-01-18:2026-12-08',
      titulo: 'A Anvisa mandou recolher: pimenta-do-reino moída Sabor da Serra',
      detalhe: [
        'Comprado em 10/11 e 08/12, na Loja Centro. O sistema diz que sobram 3 potes.',
        'A lista da Anvisa não traz o lote. Separe o que sobrou, leia a embalagem e responda em Estoque › Validades › Recolhidos.',
      ].join('\n'),
      dados: { assunto: 'recolhido', marco: 'novo', recolhido: 'r1', produto: 'pimenta-do-reino moída Sabor da Serra', quemConfere: { id: MARINA, nome: 'Marina Alves' }, semResolvido: true },
    });
    expect(botoesDoAvisoDaCozinha({ id: MARINA, tipo: s.tipo, dados: s.dados }).map((b) => b.titulo)).toEqual(['Pedir para Marina', 'Ver os pratos']);
  });

  it('só o que pede a conferência; conferido, fecha; publicado de novo ou com mais mercadoria, é outro aviso', () => {
    for (const situacao of ['separado', 'outro', 'acabou'] as const) expect(volta([recolhido('r1', { situacao })], '09:00')).toEqual([]);
    const m = memoria();
    const [um] = m.guarda(volta([recolhido('r1')], '09:00'), as('09:00'));
    m.guarda(volta([recolhido('r1', { situacao: 'separado' })], '10:00', m.vistos()), as('10:00'));
    const [publicou] = volta([recolhido('r1', { outraVez: 'publicou' }, { publicadoEm: HOJE })], '11:00', m.vistos());
    expect(publicou.titulo).toBe('A Anvisa publicou de novo: pimenta-do-reino moída Sabor da Serra');
    expect(publicou.detalhe).toContain('A última conferência foi antes desta publicação: o lote se confere outra vez.');
    const [chegou] = volta([recolhido('r1', { outraVez: 'chegou' }, { compras: [compra('2026-12-08'), compra('2027-01-19')] })], '11:00', m.vistos());
    expect(chegou.titulo).toBe('Chegou mais de um produto recolhido: pimenta-do-reino moída Sabor da Serra');
    expect(new Set([um.chave, publicou.chave, chegou.chave]).size).toBe(3);
  });

  it(`até ${RECOLHIDOS_POR_DIA} por dia, o mais novo primeiro; os que já estavam abertos não contam nem esperam a hora`, () => {
    const m = memoria();
    const cinco = ['a', 'b', 'c', 'd', 'e'].map((id, i) => recolhido(id, {}, { publicadoEm: `2027-01-1${i}` }));
    expect(m.guarda(volta(cinco, '08:00'), as('08:00')).map((s) => s.dados!.recolhido)).toEqual(['e', 'd', 'c']);
    expect(m.guarda(volta(cinco, '20:00', m.vistos()), as('20:00'))).toHaveLength(3);
    expect(m.guarda(volta(cinco, '22:00', m.vistos()), as('22:00'))).toHaveLength(3);
    expect(m.guarda(volta(cinco, '08:00', m.vistos(), {}, '2027-01-20'), as('08:00', '2027-01-20'))).toHaveLength(5);
  });

  it('o que o sistema não sabe sai dito assim, e o que não cabe sai resumido', () => {
    const [semLote] = volta([recolhido('r1', { sobra: { quanto: null, ate: 12 } })], '09:00', [], { variasLojas: false });
    expect(semLote.detalhe).toContain('Comprado em 10/11 e 08/12. O estoque tem até 12 potes, e o sistema não separa por lote.');
    const [semCompra] = volta([recolhido('r1', {}, { compras: [] })], '09:00');
    expect(semCompra).toMatchObject({ chave: 'cozinha:recolhido:r1:2027-01-18:sem' });
    expect(semCompra.detalhe).toContain('A compra não está mais no sistema, na Loja Centro.');
    const [muitas] = volta([recolhido('r1', {}, { compras: ['05', '12', '19', '26', '30'].map((d) => compra(`2026-12-${d}`)) })], '09:00');
    expect(muitas.detalhe).toContain('Comprado 5 vezes, a última em 30/12, na Loja Centro.');
    const [voluntario] = volta([recolhido('r1', {}, { medida: 'Recolhimento Voluntário' })], '09:00');
    expect(voluntario.titulo).toMatch(/^Recolhimento voluntário na lista da Anvisa: /);
  });

  it('a mesma loja, o mesmo produto: o aviso de outra loja não vale para esta', () => {
    const daOutra = [{ tenantId: EMPRESA, unidadeId: PAULO, tipo: 'cozinha_recolhido', chave: 'cozinha:recolhido:r1:2027-01-18:2026-12-08', aberto: true, titulo: 't', detalhe: 'd', dados: { assunto: 'recolhido' }, abertoEm: new Date(as('08:00')).toISOString() }] as any;
    expect(volta([recolhido('r1')], '07:00', daOutra)).toEqual([]);
  });
});

describe('o cliente que passou mal', () => {
  const X_BACON = { nome: 'X-bacon especial', quantidade: 1, produtos: ['p-xbacon', 'p-burger'] };
  const BATATA = { nome: 'Batata com queijo', quantidade: 1, produtos: ['p-batata'] };
  const pedido = (id: string, itens: PedidoDoCaso['itens'], mais: Partial<PedidoDoCaso> = {}): PedidoDoCaso => ({ id: `ped-${id}`, numero: `Pedido ${id} · Regem`, canal: 'cardapio', dia: ONTEM, hora: '20:14', itens, ...mais });
  const relato = (chamadoId: string, telefone: string, em: number, p: PedidoDoCaso | null): Relato => ({ chamadoId, telefone, em, dia: relogio.dia(em), hora: relogio.hora(em), pedido: p });
  const A = relato('c1', '11 90000-0037', as('10:12'), pedido('4821', [X_BACON, BATATA]));
  const B = relato('c2', '11 90000-0082', as('10:31'), pedido('4830', [{ nome: 'X-salada', quantidade: 1, produtos: ['p-xsalada', 'p-burger'] }]));
  const C = relato('c3', '11 90000-0099', as('11:05'), pedido('4834', [{ nome: 'Salada da casa', quantidade: 1, produtos: ['p-salada'] }, { nome: 'X-salada', quantidade: 1, produtos: ['p-xsalada'] }]));

  function caso(este: Relato, todos: Relato[], agora: number, mais: Partial<TudoDoCaso> = {}, jaSabe: string[] = []): CasoNaVolta {
    const t: TudoDoCaso = {
      caso: { id: este.chamadoId, loja: CENTRO.id, aberto: true, canal: 'whatsapp', cliente: null, telefone: este.telefone, pedidoId: null, pedidoNumero: null, mensagem: null, em: este.em } as any,
      loja: CENTRO, uf: 'SP', agora, relogio, relatos: [este, ...todos.filter((r) => r !== este)],
      fatos: { pedido: este.pedido, semLoja: false, outros: { itens: [{ nome: 'X-bacon especial', pedidos: 14 }, { nome: 'Batata com queijo', pedidos: 0 }], total: 14 }, juntos: [], entregas: [], semEntrega: [], semFicha: [], medidas: null, naCozinha: ['Ana Prado', 'Téo Lima'], amostra: { guarda: false, daquele: [] } },
      separar: [], pratos: [{ id: 'p-xbacon', nome: 'X-bacon especial' }, { id: 'p-batata', nome: 'Batata com queijo' }], foraDeVenda: [], marcas: [], chamados: { nomes: ['Marina Alves'], hora: '10:12' },
      vigilancia: { cidade: 'Campinas', telefone: '(19) 5555-0100', fonte: 'https://exemplo.gov.br' }, ...mais,
    };
    return { t, jaSabe };
  }
  const volta = (casos: CasoNaVolta[], agora: number, vistos: VistoDaEmpresa[] = [], variasLojas = false) => situacoesDosCasos({ tenantId: EMPRESA, variasLojas, casos, agora, vistos });

  it('na empresa com mais de uma loja, o aviso começa pelo nome dela; no caso sem loja, não', () => {
    const agora = as('10:14');
    const de = (mais: Partial<TudoDoCaso>) => volta([caso(A, [A], agora, mais)], agora, [], true)[0].titulo;
    expect(de({})).toBe('Loja Centro · Um cliente escreveu que passou mal depois do pedido 4821 (Regem), de ontem');
    expect(de({ loja: null })).toBe('Um cliente escreveu que passou mal depois do pedido 4821 (Regem), de ontem');
  });

  it('a conversa 6: às 10:14, dois minutos depois; quem o Atendimento já chamou não recebe outra vez', () => {
    expect(volta([caso(A, [A], as('10:13'))], as('10:13'))).toEqual([]);
    const agora = as('10:14');
    const [s, ...resto] = volta([caso(A, [A], agora, {}, [MARINA])], agora);
    expect(resto).toEqual([]);
    expect(s).toEqual({
      tenantId: EMPRESA, unidadeId: CENTRO.id, tipo: 'cozinha_passou_mal', chave: 'cozinha:caso:c1',
      titulo: 'Um cliente escreveu que passou mal depois do pedido 4821 (Regem), de ontem',
      detalhe: [
        'O robô saiu da conversa às 10:12. O aviso foi para Marina Alves na mesma hora.',
        'Mais 14 pedidos daquele dia levaram X-bacon especial. Ninguém mais reclamou.',
        'O texto para responder está pronto: me peça, ou abra o caso em Atendimento.',
      ].join('\n'),
      dados: { assunto: 'caso', marco: 'caso', caso: 'c1', tirar: true, jaSabe: [MARINA], semResolvido: true },
    });
    // O nome de quem estava na cozinha nunca vai na mensagem.
    expect(texto(s)).not.toMatch(/Ana|Téo/);
  });

  it('enquanto o caso está aberto é o mesmo aviso, com o texto de agora; fecha com o caso', () => {
    const m = memoria();
    const [um] = m.guarda(volta([caso(A, [A], as('10:14'))], as('10:14')), as('10:14'));
    const depois = as('09:00', '2027-01-20');
    const [outroDia] = volta([caso(A, [A], depois, { foraDeVenda: ['X-bacon especial', 'Batata com queijo'] })], depois, m.vistos());
    expect(outroDia).toMatchObject({ chave: um.chave, titulo: 'Um cliente escreveu que passou mal depois do pedido 4821 (Regem), de 18/01', dados: { marco: 'caso', tirar: false } });
    const fechado = caso(A, [A], depois);
    (fechado.t.caso as any).aberto = false;
    expect(m.guarda(volta([fechado], depois, m.vistos()), depois)).toEqual([]);
    // Reaberto no dia seguinte, é o mesmo aviso; dez dias depois, não volta.
    const [voltou] = volta([caso(A, [A], depois)], depois, m.vistos());
    expect([voltou.chave, voltou.dados!.marco]).toEqual([um.chave, um.dados!.marco]);
    const longe = as('09:00', '2027-01-29');
    expect(volta([caso(A, [A], longe)], longe, m.vistos())).toEqual([]);
  });

  it('o caso de mais de um dia atrás não vira novidade', () => {
    const agora = as('10:13', '2027-01-20');
    expect(volta([caso(A, [A], agora)], agora)).toEqual([]);
  });

  it('o pedido que é só uma suposição, o que ninguém sabe qual é e o caso sem loja', () => {
    const agora = as('10:20');
    const suposto = { ...A, pedido: { ...A.pedido!, dia: HOJE, duvida: 'É o último pedido deste telefone. Confira com o cliente.' } };
    const [s] = volta([caso(suposto, [suposto], agora)], agora);
    expect(s.titulo).toBe('Um cliente escreveu que passou mal, e pode ser o pedido 4821 (Regem), de hoje');
    expect(s.detalhe).toContain('É o último pedido deste telefone. Confira com o cliente.');
    const sem = { ...A, pedido: null };
    const [x] = volta([caso(sem, [sem], agora, { loja: null, pratos: [], chamados: null })], agora);
    expect(x).toMatchObject({ unidadeId: null, titulo: 'Um cliente escreveu que passou mal', dados: { tirar: false } });
    expect(x.detalhe).toContain('O aviso ainda não foi para ninguém');
    expect(x.detalhe).toContain('Eu não sei qual foi o pedido: pergunte o dia, a hora e o que ele comeu.');
    const semNumero = { ...A, pedido: { ...A.pedido!, numero: 'Pedido', dia: '2027-01-10' } };
    expect(volta([caso(semNumero, [semNumero], agora)], agora)[0].titulo).toBe('Um cliente escreveu que passou mal depois do pedido de 10/01');
  });

  it('com tudo do pedido já fora de venda, não oferece tirar', () => {
    const agora = as('10:14');
    expect(volta([caso(A, [A], agora, { foraDeVenda: ['X-bacon especial', 'Batata com queijo'] })], agora)[0].dados!.tirar).toBe(false);
  });

  it('a segunda pessoa: um aviso de surto no lugar dos dois, com o telefone da Vigilância', () => {
    const m = memoria();
    m.guarda(volta([caso(A, [A], as('10:14'))], as('10:14')), as('10:14'));
    // Os dois minutos do segundo caso: o aviso do primeiro continua, e o do surto ainda não saiu.
    expect(m.guarda(volta([caso(A, [A, B], as('10:32')), caso(B, [A, B], as('10:32'))], as('10:32'), m.vistos()), as('10:32')).map((s) => s.chave)).toEqual(['cozinha:caso:c1']);
    const agora = as('10:33');
    const [s, ...resto] = m.guarda(volta([caso(A, [A, B], agora), caso(B, [A, B], agora)], agora, m.vistos()), agora);
    expect(resto).toEqual([]);
    expect(s).toEqual({
      tenantId: EMPRESA, unidadeId: CENTRO.id, tipo: 'cozinha_passou_mal', chave: 'cozinha:surto:c1', titulo: 'Duas pessoas passaram mal: trate como surto',
      detalhe: [
        'Pare o prato, separe o que sobrou e avise a Vigilância agora. Em São Paulo, avisar passa a ser obrigação da loja em 01/02.',
        'Os pedidos têm em comum: X-salada.',
        'O telefone da Vigilância (Campinas) é (19) 5555-0100. Quem liga é você.',
      ].join('\n'),
      dados: { assunto: 'surto', marco: 'surto:2', caso: 'c2', tirar: true, semResolvido: true },
    });
    // A terceira pessoa é outro passo do mesmo aviso; menos gente depois não anda para trás.
    const tres = as('11:08');
    const todos = [A, B, C];
    const [t] = m.guarda(volta(todos.map((r) => caso(r, todos, tres)), tres, m.vistos()), tres);
    expect(t).toMatchObject({ chave: 'cozinha:surto:c1', titulo: 'Três pessoas passaram mal: trate como surto', dados: { marco: 'surto:3', caso: 'c3' } });
    expect(volta([caso(A, [A, B], as('11:30')), caso(B, [A, B], as('11:30'))], as('11:30'), m.vistos()).map((x) => x.dados!.marco)).toEqual(['surto:3']);
  });

  it('A come o mesmo que B, e B o mesmo que C: um surto só', () => {
    const agora = as('11:30');
    const todos = [A, B, C];
    // A não tem nada em comum com C: quem junta os três é B.
    expect(volta(todos.map((r) => caso(r, todos, agora)), agora).map((s) => [s.chave, s.titulo])).toEqual([['cozinha:surto:c1', 'Três pessoas passaram mal: trate como surto']]);
  });

  it('a conversa que fala de mais de uma pessoa é surto sem outro caso; sem o telefone da cidade, diz que não tem', () => {
    const agora = as('10:50');
    const marcas = [{ id: 'm1', passo: 'mais_de_uma', em: as('10:45'), quem: 'Marina Alves' }] as any;
    const [s] = volta([caso(A, [A], agora, { marcas, vigilancia: { cidade: null, telefone: null, fonte: null } })], agora);
    expect(s).toMatchObject({ chave: 'cozinha:surto:c1', dados: { marco: 'surto:2' } });
    expect(s.detalhe).toContain('Quem leu a conversa anotou que mais de uma pessoa passou mal.');
    expect(s.detalhe).toContain('Eu ainda não tenho o telefone da Vigilância da sua cidade: procure no site da prefeitura.');
  });

  it('volte a falar: meia hora antes da hora que o texto pronto deu, com o caso aberto', () => {
    const marcas = [{ id: 'm9', passo: 'responder', em: as('10:45'), quem: 'Marina Alves' }] as any;
    const de = (hora: string, aberto = true) => {
      const c = caso(A, [A], as(hora), { marcas });
      (c.t.caso as any).aberto = aberto;
      return volta([c], as(hora)).filter((s) => s.dados!.assunto === 'voltar');
    };
    expect([de('12:29').length, de('12:30', false).length]).toEqual([0, 0]);
    expect(de('12:30')).toEqual([
      {
        tenantId: EMPRESA, unidadeId: CENTRO.id, tipo: 'cozinha_passou_mal', chave: 'cozinha:voltar:m9', titulo: 'Volte a falar com o cliente do pedido 4821 (Regem) até as 13:00',
        detalhe: 'Marina falou com ele às 10:45, e o texto pronto diz que a loja volta a falar até as 13:00.\nSe já falaram de novo, não precisa fazer nada aqui.',
        dados: { assunto: 'voltar', marco: 'voltar', caso: 'c1', semResolvido: true },
      },
    ]);
    expect(de('13:20')[0].titulo).toBe('Volte a falar com o cliente do pedido 4821 (Regem): era até as 13:00');
    expect(de('16:01')).toEqual([]);
  });

  it('quem falou tarde da noite volta a falar no dia seguinte, às 10:00', () => {
    const marcas = [{ id: 'm9', passo: 'responder', em: as('21:30'), quem: null }] as any;
    const em = (hora: string, dia: string) => volta([caso(A, [A], as(hora, dia), { marcas })], as(hora, dia)).filter((s) => s.dados!.assunto === 'voltar');
    expect(em('23:30', HOJE)).toEqual([]);
    const [s] = em('09:30', '2027-01-20');
    expect(s.titulo).toBe('Volte a falar com o cliente do pedido 4821 (Regem) até as 10:00');
    expect(s.detalhe).toMatch(/^Alguém da loja falou com ele ontem, às 21:30, e o texto pronto diz/);
  });

  it('nenhum texto diz de quem foi a culpa nem promete ligar; todos cabem na mensagem, e o modelo da Meta recebe o título inteiro', () => {
    const agora = as('12:40');
    const longo = 'Hambúrguer artesanal da casa com queijo, bacon, cebola caramelizada e molho especial de ervas';
    const itens = [1, 2, 3, 4].map((n) => ({ nome: `${longo} ${n}`, quantidade: 1, produtos: [`p${n}`] }));
    const [um, dois] = [relato('c1', '11 90000-0037', as('10:12'), pedido('4821', itens)), relato('c2', '11 90000-0082', as('10:31'), pedido('4830', itens))];
    const outros = { itens: itens.map((i) => ({ nome: i.nome, pedidos: 9 })), total: 21 };
    const marcas = [{ id: 'm9', passo: 'responder', em: as('10:45'), quem: 'Marina Alves' }] as any;
    const sozinho = caso(um, [um], agora, { marcas });
    (sozinho.t.fatos as any).outros = outros;
    const todas = [...volta([sozinho], agora), ...volta([caso(um, [um, dois], agora), caso(dois, [um, dois], agora)], agora)];
    expect(todas.map((s) => s.dados!.assunto)).toEqual(['caso', 'voltar', 'surto']);
    for (const s of todas) {
      expect(oQueNaoPodeDizer(texto(s))).toEqual([]);
      expect(texto(s).length).toBeLessThanOrEqual(1024);
      expect(parametrosDoAviso(s.titulo, 'Empresa')[0]).toBe('Empresa');
    }
  });
});
