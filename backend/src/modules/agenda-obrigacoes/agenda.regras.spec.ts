import {
  acoesDaObrigacao, casaComABusca, chipsDaObrigacao, contarObrigacoes, filtrarObrigacoes, idDaObrigacao, oQuePedeVoce, ordenarObrigacoes, pedeVoce, periodosDaAgenda, quandoDaObrigacao,
  regimeDaEmpresa, situacaoDaObrigacao, SITUACOES, type Fatos, type LinhaDaAgenda,
} from './agenda.regras';
import { eventoNaTela, faixaDaObrigacao, mensagemDoMes, paraQuemLe, perguntaAoContador, saudacao } from './agenda.textos';
import { quemFazAObrigacao } from './obrigacoes';

const HOJE = '2026-12-23';
const LOJA = '0a1b2c3d-0000-4000-8000-000000000001';
const fatos = (mais: Partial<Fatos>): Fatos => ({ vence: '2027-01-20', guiaAte: null, guiaChegou: false, lancada: false, paga: false, entregue: false, confirmada: false, ...mais });
const linha = (mais: Partial<LinhaDaAgenda>): LinhaDaAgenda => {
  const tipo = mais.tipo ?? 'das';
  const l = {
    tipo, competencia: '2026-12', lugar: 'empresa', lojaId: null, nome: 'DAS de dezembro', sub: 'A guia única do Simples', escopo: 'Empresa toda', situacao: 'prevista' as const, parada: null,
    naConta: false, guiaVence: null, abre: null, vence: '2027-01-20', ultimoDiaSeguro: '2027-01-19', pagaEm: null, entregueEm: null, quemFaz: quemFazAObrigacao(tipo), valorCentavos: 2_130_000, estimado: true,
    podeVirMaior: false, ...mais,
  };
  return { ...l, id: idDaObrigacao(l) };
};

describe('agenda de impostos e obrigações: a lista', () => {
  it('o id diz qual é a obrigação: o que é, o mês (ou o ano) e de quem ela é', () => {
    expect(idDaObrigacao({ tipo: 'das', competencia: '2026-11', lugar: 'empresa' })).toBe('das.2026-11.empresa');
    expect(idDaObrigacao({ tipo: 'salario', competencia: '2026-12', lugar: LOJA })).toBe(`salario.2026-12.${LOJA}`);
    expect(idDaObrigacao({ tipo: 'defis', competencia: '2026', lugar: '12345678' })).toBe('defis.2026.12345678');
  });

  it('a situação de cada obrigação, a mesma em todo lugar', () => {
    const de = (tipo: LinhaDaAgenda['tipo'], f: Partial<Fatos>) => situacaoDaObrigacao(tipo, fatos(f), HOJE);
    // O que se paga.
    expect(de('das', {})).toBe('prevista');
    expect(de('das', { vence: '2026-12-30' })).toBe('vencelogo');
    expect(de('das', { vence: '2026-12-31' })).toBe('prevista');
    expect(de('das', { vence: '2026-12-22' })).toBe('atrasada');
    expect(de('fgts', { guiaAte: '2026-12-23' })).toBe('semguia');
    expect(de('fgts', { guiaAte: '2026-12-24' })).toBe('prevista');
    expect(de('fgts', { guiaAte: '2026-12-23', guiaChegou: true })).toBe('prevista');
    expect(de('fgts', { guiaAte: '2026-12-23', guiaChegou: true, lancada: true })).toBe('lancada');
    // Lançada e vencida é atrasada: lançar não paga.
    expect(de('fgts', { vence: '2026-12-22', guiaChegou: true, lancada: true })).toBe('atrasada');
    expect(de('fgts', { vence: '2026-12-22', paga: true })).toBe('paga');
    expect(de('das', { paga: true, confirmada: true })).toBe('confirmada');
    // A declaração fecha com o recibo; a janela nunca atrasa.
    expect(de('dctfweb', { vence: '2026-12-22' })).toBe('atrasada');
    expect(de('dctfweb', { vence: '2026-12-22', entregue: true })).toBe('entregue');
    expect(de('janela_ibs_cbs', { vence: '2027-03-31' })).toBe('prevista');
  });

  it('a janela que fechou sai da lista de sempre e das contagens: só aparece no mês dela, dizendo quando fechou', () => {
    const [ultimoDia, depois] = ['2027-03-31', '2027-04-03'];
    const situacao = (hoje: string) => situacaoDaObrigacao('janela_ibs_cbs', fatos({ vence: '2027-03-31' }), hoje);
    expect([situacao(ultimoDia), situacao('2027-04-01'), situacao(depois)]).toEqual(['prevista', 'fechada', 'fechada']);
    const janela = linha({ tipo: 'janela_ibs_cbs', competencia: '2027', nome: 'IBS e CBS dentro ou fora do Simples', abre: '2027-03-01', vence: '2027-03-31', valorCentavos: null, situacao: situacao(depois) });
    const L = [janela, linha({ competencia: '2027-03', nome: 'DAS de março', vence: '2027-04-20' })];
    const ids = (periodo?: string) => filtrarObrigacoes(L, { periodo }, depois).map((l) => l.tipo);
    expect([ids(), ids('2027-04'), ids('2027-03')]).toEqual([['das'], ['das'], ['janela_ibs_cbs']]);
    expect(contarObrigacoes(filtrarObrigacoes(L, {}, depois))).toMatchObject({ todas: 1, prevista: 1, fechada: 0 });
    expect(quandoDaObrigacao(janela, depois)).toBe('fechou em 31/03');
    expect(faixaDaObrigacao(janela, true).titulo).toBe('A janela fechou em 31/03/2027');
    expect([chipsDaObrigacao(janela), oQuePedeVoce([janela]).itens]).toEqual([[], []]);
    expect(perguntaAoContador(janela, 'Olá!')).toBe('Olá! Sobre: IBS e CBS dentro ou fora do Simples. A janela fechou em 31/03/2027. O que ficou escolhido para a empresa?');
  });

  it('o que pede você: a declaração que vence logo é com o contador, e a guia parada pede sempre', () => {
    expect([pedeVoce('das', 'vencelogo', null), pedeVoce('dctfweb', 'vencelogo', null), pedeVoce('dctfweb', 'atrasada', null)]).toEqual([true, false, true]);
    expect([pedeVoce('das', 'prevista', null), pedeVoce('das', 'prevista', 'para_lancar'), pedeVoce('das', 'paga', 'segurada')]).toEqual([false, true, false]);
    const L = [
      linha({ tipo: 'dctfweb', competencia: '2026-11', nome: 'DCTFWeb de novembro', vence: '2026-12-30', situacao: 'vencelogo', valorCentavos: null }),
      linha({ tipo: 'fgts', nome: 'FGTS de dezembro e do 13º', situacao: 'semguia', guiaAte: undefined } as Partial<LinhaDaAgenda>),
      linha({ tipo: 'parcelamento', nome: 'Parcelamento do Simples', vence: '2026-12-30', situacao: 'lancada', valorCentavos: 128_640, estimado: false }),
      linha({}),
    ];
    const p = oQuePedeVoce(L);
    expect(p.frase).toBe('2 coisas pedem você. E 1 do contador vence logo: peça o recibo a ele.');
    expect(p.itens.map((i) => i.porque)).toEqual(['A guia não chegou · vence quarta, 20/01 · último dia seguro terça, 19/01', 'Lançada · vence quarta, 30/12']);
    expect(oQuePedeVoce([linha({})]).frase).toBe('Nada pede você agora.');
  });

  it('a guia que Contas a pagar segurou: pede você, aponta o lugar, e a baixa não se dá aqui', () => {
    const l = linha({ tipo: 'fgts', nome: 'FGTS de novembro', parada: 'nas_contas' });
    expect(oQuePedeVoce([l]).itens[0].porque).toBe('A guia ficou segurada em Contas a pagar · vence quarta, 20/01');
    expect(faixaDaObrigacao(l, true)).toMatchObject({ tom: 'atencao', titulo: 'A guia ficou segurada em Contas a pagar' });
    expect(chipsDaObrigacao(l).map((c) => c.nome)).toEqual(['Guia segurada']);
    expect(acoesDaObrigacao(l, true)).toEqual(['ver_em_contas', 'perguntar']);
    const venceu = { ...l, situacao: 'atrasada' as const, vence: '2026-12-21' };
    expect([oQuePedeVoce([venceu]).itens[0].porque, faixaDaObrigacao(venceu, true).texto]).toEqual([
      'Venceu segunda, 21/12 · a guia ficou segurada em Contas a pagar', 'A guia está segurada em Contas a pagar. Veja lá quem recebe antes de pagar.',
    ]);
  });

  it('a que venceu e já tem a guia: a daquele dia não se lança mais, a atualizada diz até quando vale, e a que não bate se vê com o contador', () => {
    const de = (mais: Partial<LinhaDaAgenda>, presidente = true) => {
      const l = linha({ tipo: 'fgts', nome: 'FGTS de novembro', situacao: 'atrasada', vence: '2026-12-18', ...mais });
      return [oQuePedeVoce([l], presidente).itens[0].porque, faixaDaObrigacao(l, presidente).texto];
    };
    expect(de({})).toEqual(['Venceu sexta, 18/12 · pergunte ao contador', 'Se já foi paga, dê baixa com o PIN. Se não, peça a guia atualizada ao contador.']);
    expect(de({ parada: 'para_lancar' })).toEqual([
      'Venceu sexta, 18/12 · a guia chegou, mas o dia dela passou',
      'A guia chegou, mas o dia dela passou. Se já foi paga, dê baixa com o PIN. Se não, peça a guia atualizada ao contador.',
    ]);
    expect(de({ parada: 'para_lancar', guiaVence: '2026-12-21' })).toEqual([
      'Venceu sexta, 18/12 · a guia chegou, e vence segunda, 21/12: falta lançar com o PIN', 'A guia chegou, e vence segunda, 21/12: lance com o PIN. Se já foi paga, dê baixa com o PIN.',
    ]);
    expect(de({ parada: 'segurada' })).toEqual([
      'Venceu sexta, 18/12 · a guia chegou e ficou segurada', 'A guia que chegou não bate com a agenda: veja o que é e pergunte ao contador. Se já foi paga, dê baixa com o PIN.',
    ]);
    // A guia atualizada tem outro dia: a frase diz qual, para a pessoa não achar que perdeu o prazo dela.
    expect(de({ naConta: true, guiaVence: '2026-12-28' })).toEqual([
      'Venceu sexta, 18/12 · a guia está em Contas a pagar, e vence segunda, 28/12', 'A guia está em Contas a pagar, e vence segunda, 28/12. Se já foi paga, a baixa se dá lá.',
    ]);
    expect(de({ naConta: true })).toEqual([
      'Venceu sexta, 18/12 · a guia está em Contas a pagar', 'A guia está em Contas a pagar. Se já foi paga, a baixa se dá lá. Se não, peça a guia atualizada ao contador.',
    ]);
    // O salário não tem guia, e a da taxa não vem do contador. O gerente lê a da loja dele.
    expect(de({ tipo: 'salario' })).toEqual(['Venceu sexta, 18/12 · se já pagou, dê baixa', 'Se já foi paga, dê baixa com o PIN.']);
    const taxa = { tipo: 'taxa_prefeitura' as const, competencia: '2026' };
    expect(de(taxa)).toEqual(['Venceu sexta, 18/12 · se já pagou, dê baixa', 'Se já foi paga, dê baixa com o PIN. Se não, emita a guia atualizada no site da prefeitura.']);
    expect(de({ ...taxa, parada: 'para_lancar' }, false)).toEqual([
      'Venceu sexta, 18/12 · a guia chegou, mas o dia dela passou',
      'A guia chegou, mas o dia dela passou. Se já foi paga, o presidente dá baixa com o PIN. Se não, o presidente emite a guia atualizada no site da prefeitura.',
    ]);
  });

  it('o que dá para fazer em cada situação; o gerente só olha e, do que ainda vem, avisa o presidente', () => {
    const de = (mais: Partial<LinhaDaAgenda>) => acoesDaObrigacao(linha(mais), true);
    expect(de({})).toEqual(['enviar_guia', 'dar_baixa', 'perguntar']);
    expect(de({ tipo: 'salario' })).toEqual(['informar_folha', 'dar_baixa', 'perguntar']);
    expect([de({ situacao: 'lancada', naConta: true }), de({ situacao: 'paga', naConta: true })]).toEqual([['ver_em_contas', 'perguntar'], ['ver_em_contas']]);
    expect([de({ situacao: 'paga', pagaEm: '2027-01-19' }), de({ situacao: 'confirmada', pagaEm: '2027-01-19' })]).toEqual([['desfazer_baixa'], []]);
    expect([de({ tipo: 'dctfweb' }), de({ tipo: 'dctfweb', situacao: 'entregue', entregueEm: '2026-12-20' })]).toEqual([['juntar_recibo', 'perguntar'], ['desfazer_recibo']]);
    expect([de({ tipo: 'janela_ibs_cbs' }), de({ tipo: 'janela_ibs_cbs', situacao: 'fechada' })]).toEqual([['perguntar'], ['perguntar']]);
    const doGerente = SITUACOES.map((situacao) => [situacao, acoesDaObrigacao(linha({ tipo: 'salario', situacao }), false)] as const).filter(([, acoes]) => acoes.length);
    expect(doGerente).toEqual([['vencelogo', ['avisar_presidente']], ['prevista', ['avisar_presidente']]]);
    expect(SITUACOES.flatMap((situacao) => de({ tipo: 'salario', situacao }))).not.toContain('avisar_presidente');
    // Para o gerente, a frase diz com quem está.
    const L = [linha({ tipo: 'salario', situacao: 'atrasada', vence: '2026-12-07' }), linha({ tipo: 'taxa_prefeitura', competencia: '2027', parada: 'para_lancar' })];
    expect(oQuePedeVoce(L, false).itens.map((i) => i.porque)).toEqual(['Venceu segunda, 07/12 · fale com o presidente', 'A guia chegou: falta o presidente lançar · vence quarta, 20/01']);
    expect(oQuePedeVoce(L).itens.map((i) => i.porque)).toEqual(['Venceu segunda, 07/12 · se já pagou, dê baixa', 'A guia chegou: falta lançar com o PIN · vence quarta, 20/01']);
  });

  it('os filtros, as contagens e a ordem', () => {
    const L = [
      linha({ tipo: 'das', competencia: '2026-11', nome: 'DAS de novembro', vence: '2026-12-21', situacao: 'paga', pagaEm: '2026-12-18', valorCentavos: 1_486_235 }),
      linha({ tipo: 'salario', lugar: LOJA, lojaId: LOJA, escopo: 'Loja Centro', nome: 'Salários de dezembro', vence: '2027-01-07', valorCentavos: 3_184_000 }),
      linha({ tipo: 'dctfweb', competencia: '2026-10', nome: 'DCTFWeb de outubro', vence: '2026-11-30', situacao: 'atrasada', valorCentavos: null }),
      linha({ tipo: 'janela_ibs_cbs', competencia: '2027', nome: 'IBS e CBS dentro ou fora do Simples', abre: '2027-03-01', vence: '2027-03-31', valorCentavos: null }),
      linha({}),
    ];
    const ids = (f: Parameters<typeof filtrarObrigacoes>[1]) => filtrarObrigacoes(L, f, HOJE).map((l) => l.tipo);
    // Sem período: o mês atual, os próximos, e o que ficou aberto de antes.
    expect(ids({})).toHaveLength(5);
    expect(ids({ periodo: '2026-12' })).toEqual(['das']);
    expect(ids({ periodo: 'depois' })).toEqual(['janela_ibs_cbs']);
    expect(ids({ loja: LOJA })).toEqual(['salario']);
    expect(ids({ loja: 'empresa' })).not.toContain('salario');
    expect(ids({ quem: 'contador' })).toEqual(['dctfweb']);
    expect([ids({ busca: 'salarios' }), ids({ busca: '31.840' }), ids({ busca: '07/01' }), ids({ busca: 'centro' }), ids({ busca: '14.862,35' })]).toEqual([['salario'], ['salario'], ['salario'], ['salario'], ['das']]);
    // Quem não vê valores não descobre um valor pela busca.
    expect(casaComABusca(linha({ valorCentavos: null }), '21300')).toBe(false);
    expect(contarObrigacoes(L)).toMatchObject({ todas: 5, atrasada: 1, prevista: 3, paga: 1, semguia: 0 });
    expect(ordenarObrigacoes(L).map((l) => l.situacao)).toEqual(['atrasada', 'prevista', 'prevista', 'prevista', 'paga']);
    expect(L.map((l) => quandoDaObrigacao(l, HOJE))).toEqual(['paga em 18/12', 'em 15 dias', expect.stringContaining('23 dias'), expect.stringMatching(/^abre /), 'em 28 dias']);
  });

  it('os períodos que a tela oferece começam quando a agenda começou', () => {
    expect(periodosDaAgenda('2026-11-10', HOJE)).toEqual([
      { valor: '', nome: 'Dezembro e próximos' }, { valor: '2026-12', nome: 'Dezembro de 2026' }, { valor: '2027-01', nome: 'Janeiro de 2027' },
      { valor: 'depois', nome: 'Depois de janeiro' }, { valor: '2026-11', nome: 'Novembro de 2026' },
    ]);
  });

  it('só o Simples tem as datas: outro regime, ou nenhum, diz o motivo', () => {
    expect([regimeDaEmpresa([1, 1]).cobre, regimeDaEmpresa([1, null]).codigo, regimeDaEmpresa([1, 2]).codigo]).toEqual([true, 'simples', 'simples_sem_icms']);
    expect([[3], [4], [1, 3], [null], []].map((c) => regimeDaEmpresa(c))).toEqual([
      expect.objectContaining({ codigo: 'normal', cobre: false }), expect.objectContaining({ codigo: 'mei', cobre: false }), expect.objectContaining({ codigo: 'misturado', cobre: false }),
      expect.objectContaining({ codigo: 'falta', cobre: false }), expect.objectContaining({ codigo: 'falta', cobre: false }),
    ]);
    for (const c of [[2], [3], [4], [1, 3], []]) expect(regimeDaEmpresa(c).pede).toBeTruthy();
  });
});

describe('agenda de impostos e obrigações: as frases', () => {
  it('a faixa diz a mesma coisa que a situação', () => {
    expect(faixaDaObrigacao(linha({ situacao: 'semguia' }), true)).toMatchObject({ tom: 'atencao', titulo: 'A guia não chegou', texto: expect.stringContaining('último dia seguro é terça, 19/01') });
    const venceu = linha({ situacao: 'atrasada', vence: '2026-12-21' });
    expect(faixaDaObrigacao(venceu, true)).toMatchObject({ tom: 'critico', titulo: 'Venceu segunda, 21/12, e não foi paga' });
    expect(oQuePedeVoce([venceu, { ...venceu, naConta: true }]).itens.map((i) => i.porque)).toEqual(['Venceu segunda, 21/12 · pergunte ao contador', 'Venceu segunda, 21/12 · a guia está em Contas a pagar']);
    expect(faixaDaObrigacao(linha({ tipo: 'dctfweb', situacao: 'atrasada', vence: '2026-12-21' }), true).titulo).toBe('Venceu segunda, 21/12, e falta o recibo');
    expect(faixaDaObrigacao(linha({ parada: 'segurada' }), true).titulo).toBe('A guia chegou e ficou segurada');
    expect(faixaDaObrigacao(linha({ tipo: 'salario', situacao: 'vencelogo' }), false).texto).toBe('O presidente paga, no banco.');
    expect(paraQuemLe('O contador gera o DARF; você paga.', false)).toBe('O contador gera o DARF; o presidente paga.');
    expect(chipsDaObrigacao(linha({ podeVirMaior: true, parada: 'segurada' })).map((c) => c.nome)).toEqual(['Pode vir maior', 'Guia segurada']);
  });

  it('a mensagem ao contador nunca leva um valor da loja', () => {
    const inicio = saudacao('Alex', 'Lanchonete Modelo');
    expect(perguntaAoContador(linha({}), inicio)).toBe('Olá, Alex! Aqui é da Lanchonete Modelo. Sobre: DAS de dezembro, que vence quarta, 20/01. Já saiu a guia?');
    expect(perguntaAoContador(linha({ tipo: 'dctfweb', situacao: 'atrasada', nome: 'DCTFWeb de outubro', vence: '2026-11-30' }), inicio)).toContain('que venceu segunda, 30/11. Já foi entregue?');
    expect([perguntaAoContador(linha({ tipo: 'salario' }), inicio), perguntaAoContador(linha({ tipo: 'decimo_2' }), inicio)]).toEqual([
      expect.stringMatching(/ Qual é o total da folha\?$/), expect.stringMatching(/ Qual é o total a pagar\?$/),
    ]);
    expect(perguntaAoContador(linha({ tipo: 'salario', nome: 'Salários de dezembro' }), 'Olá!')).toContain('Sobre: Salários de dezembro, que vencem quarta, 20/01.');
    expect(perguntaAoContador(linha({ tipo: 'inss_ir', nome: 'INSS e IR descontados de novembro', situacao: 'atrasada' }), 'Olá!')).toContain('de novembro, que venceram quarta, 20/01.');
    // O que já está com a loja não se pede de novo.
    const pede = (mais: Partial<LinhaDaAgenda>) => perguntaAoContador(linha(mais), '').replace(/^.*?\d\d\/\d\d\. /, '');
    expect([pede({ parada: 'para_lancar' }), pede({ situacao: 'lancada', naConta: true }), pede({ parada: 'nas_contas' })]).toEqual([
      'A guia já está com a gente. Falta mais alguma coisa?', 'A guia já está com a gente. Falta mais alguma coisa?',
      'A guia que chegou ficou segurada na nossa conferência de quem recebe. Pode conferir?',
    ]);
    expect([pede({ situacao: 'atrasada', naConta: true }), pede({ situacao: 'atrasada', naConta: true, guiaVence: '2027-01-28' })]).toEqual([
      'Já consta o pagamento? Se não, pode mandar a guia atualizada?', 'A guia que está com a gente vence quinta, 28/01. Falta mais alguma coisa?',
    ]);
    expect(pede({ tipo: 'salario', valorCentavos: 4_000_000, estimado: false })).toBe('O total já está com a gente. Falta mais alguma coisa?');
    expect(perguntaAoContador(linha({ tipo: 'janela_ibs_cbs', nome: 'IBS e CBS', abre: '2027-03-01', vence: '2027-03-31' }), inicio).split('\n')).toHaveLength(5);
    const mes = mensagemDoMes('2027-01', [linha({}), linha({ tipo: 'salario', nome: 'Salários de dezembro', escopo: 'Loja Centro', vence: '2027-01-07' })], ['A empresa entrega a DeSTDA?'], inicio);
    expect(mes).toBe([
      'Olá, Alex! Aqui é da Lanchonete Modelo. Esta é a nossa agenda de janeiro de 2027. Confere data por data?',
      '1. DAS de dezembro (Empresa toda): quarta, 20/01', '2. Salários de dezembro (Loja Centro): quinta, 07/01', 'E me confirma, por favor:', '- A empresa entrega a DeSTDA?',
    ].join('\n'));
    expect(mes).not.toContain('R$');
    // A guia que ficou longe do esperado: vai o quanto, nunca o valor que a loja esperava.
    const motivos = [{ motivo: 'valor_longe' as const, texto: 'O valor está 40,0% acima do esperado, que é perto de R$ 1.000,00.', aoContador: 'O valor está 40,0% acima do esperado.' }, { motivo: 'sem_empresa' as const, texto: 'Falta o CNPJ da empresa.', aoContador: '' }];
    expect(perguntaAoContador(linha({}), inicio, motivos)).toBe('Olá, Alex! Aqui é da Lanchonete Modelo. Sobre: DAS de dezembro, que vence quarta, 20/01. A guia que chegou não bate com a agenda. O valor está 40,0% acima do esperado. Pode conferir?');
  });

  it('o que aconteceu: quem não vê valores lê o fato sem o valor', () => {
    const e = { acao: 'baixa' as const, quemId: 'eu', quemNome: 'Alex', detalhe: { pagoEm: '2026-12-18', valorCentavos: 1_512_000 }, em: '2026-12-18T15:00:00.000Z', dia: '2026-12-18' };
    expect(eventoNaTela(e, { eu: 'eu', veValores: true }).texto).toBe('18/12/2026: paga em 18/12/2026, R$ 15.120,00, declarado com o PIN (você).');
    expect(eventoNaTela(e, { eu: 'outra', veValores: false }).texto).toBe('18/12/2026: paga em 18/12/2026, declarado com o PIN (Alex).');
    expect(eventoNaTela({ ...e, acao: 'avisou_o_presidente', detalhe: {} }, { eu: 'outra', veValores: true }).texto).toBe('18/12/2026: o gerente pediu que o presidente olhe (Alex).');
  });
});
