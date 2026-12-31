import type { Reajuste } from './contratos.banco';
import { semOQueEDoPresidente } from './contratos.banco';
import { gavetaDoContrato, type Gaveta, type ParaAGaveta } from './contratos.gavetas';
import { historiaEscrita } from './contratos.historia';
import { gerenteVeOContrato, naOrdem, proximaData } from './contratos.regras';
import { contarSituacoes, falta, faixaDosContratos, lembrarEm, oQuePede, quando, type RecadoQueFoi } from './contratos.textos';
import { dataQueVale, montarContrato, SEM_PAPEL, type Contrato, type DadosDoContrato, type FimNoPapel, type LinhaDoContrato } from './data-que-vale';
import { conferirTextoDoRecado, porQueNaoManda, recadoDaCompra, recadoDaDevolucao, recadoDaSaida, recadoDasPerguntas, recadoDasQuedas, recadoDoBoleto, recadoDoCertificado, textoDaResposta } from './recados.textos';
import { seguroContraALoja } from './contas-do-contrato';

// As palavras do desenho (`mockups/regem-caixa-e-contratos.html`), no HOJE dele: sexta, 29/01/2027.
const HOJE = '2027-01-29';
const linha = (id: string, o: Partial<LinhaDoContrato>): LinhaDoContrato => ({
  id, lojaId: 'n', tipo: 'servico', ramo: null, nome: id, comQuem: null, papelId: null, fornecedorId: null, valorCentavos: null, diaDoMes: null, comecaEm: null, acabaEm: null, conferidoEm: null,
  conferidoPorNome: null, papelFim: null, certificadoAte: null, dados: {}, versao: 1, encerradoEm: null, ...o,
});
const LOJA: Record<string, string> = { n: 'Loja Norte', c: 'Loja Centro' };
const contrato = (id: string, o: Partial<LinhaDoContrato>, hoje = HOJE): Contrato =>
  montarContrato(linha(id, { ...(o.acabaEm ? { conferidoEm: '2027-01-02T12:00:00Z', conferidoPorNome: 'Sérgio' } : {}), ...o }), null, { loja: LOJA[o.lojaId === undefined ? 'n' : (o.lojaId ?? '')] ?? 'Todas as lojas', hoje });

const EXCL: DadosDoContrato = {
  meses: 24, menosComissaoCentesimos: 300, seSairAntes: 'Devolve o desconto recebido',
  conta: { ondeFica: 'iFood', vendeOndeFicaCentavos: 6_200_000, ondeSai: '99', vendeOndeSaiCentavos: 1_140_000, sobraCentesimos: 2200, em: '2027-01-28' },
};
const K: Contrato[] = [
  contrato('Aluguel da Loja Norte', { tipo: 'aluguel', comQuem: 'Imobiliária Vila Nova', valorCentavos: 1_180_000, comecaEm: '2021-11-01', acabaEm: '2026-10-31', dados: { indice: 'IGP-M', mesDoReajuste: 1, garantias: ['fianca'] } }),
  contrato('Seguro da Loja Centro', { tipo: 'seguro', lojaId: 'c', comQuem: 'Seguradora Exemplo', valorCentavos: 21_400, acabaEm: '2027-02-15', dados: { incendioCentavos: 8_000_000, equipamentosCentavos: 9_600_000 } }),
  contrato('Exclusividade com o iFood', { tipo: 'proposta', lojaId: null, acabaEm: '2027-02-05', dados: EXCL }),
  contrato('Segurança da porta', { ramo: 'seguranca', lojaId: 'c', comQuem: 'Vigia Exemplo', valorCentavos: 52_000, dados: { sobre: 'Aos sábados, à noite' } }),
  contrato('Internet da Loja Norte', { ramo: 'internet', comQuem: 'Provedor Exemplo', valorCentavos: 18_990, acabaEm: '2027-03-06', dados: { sobre: '500 mega, com fidelidade de 12 meses' } }),
  contrato('Marca Burger da Praça', { tipo: 'marca', lojaId: null, comQuem: 'Registro no INPI', comecaEm: '2017-06-22', acabaEm: '2027-06-22' }),
  contrato('Aluguel da Loja Centro', { tipo: 'aluguel', lojaId: 'c', comQuem: 'Monte Azul Imóveis', valorCentavos: 974_000, diaDoMes: 10, comecaEm: '2023-07-01', acabaEm: '2028-06-30', dados: { indice: 'IGP-M', mesDoReajuste: 7, garantias: ['fianca', 'caucao'], naMatricula: false } }),
  contrato('Controle de pragas', { ramo: 'pragas', comQuem: 'Dedetizadora Exemplo', valorCentavos: 16_000, acabaEm: '2027-09-30', dados: { sobre: 'Uma visita por mês' } }),
  contrato('Freezer emprestado', { tipo: 'emprestado', comQuem: 'Sorvetes Exemplo', dados: { sobre: 'Só os sorvetes da marca', onde: 'no salão' } }),
];
const de = (parte: string): Contrato => K.find((c) => c.nome.includes(parte))!;
const REAJUSTE: Reajuste = {
  id: 'r', mes: '2027-01-01', baseCentavos: 1_100_000, veioCentavos: 1_240_000, certoCentavos: 1_168_860, indice: 'IGP-M', indiceCentesimos: 626, indiceMes: '2026-11-01', fonte: 'Site da FGV',
};
const QUEDAS = { mes: '2027-01-01', lista: [['2027-01-07', '19:10', '20:05'], ['2027-01-16', '12:20', '12:50'], ['2027-01-23', '20:30', '22:00']].map(([dia, das, ate], i) => ({ id: `q${i}`, dia, das, ate })) };
const SEGURO = { ...seguroContraALoja({ estoqueCentavos: 1_850_000, equipamentosCentavos: 9_600_000, cobreCentavos: 8_000_000 }), estoqueCentavos: 1_850_000 };
const x = (o: Partial<ParaAGaveta> = {}): ParaAGaveta => ({ presidente: true, reajuste: null, seguro: null, quedas: null, ultimaVisita: null, ...o });
/** O espaço que não quebra dentro do valor vira espaço comum, só para a conta do teste ser legível. */
const limpo = <T>(v: T): T => JSON.parse(JSON.stringify(v).replace(/\u00a0/g, ' ')) as T;
const parte = (g: Gaveta, titulo: string) => limpo(g).partes.find((p) => p.titulo === titulo);
const nomes = (g: Gaveta) => g.acoes.map((a) => a.nome);

describe('a lista e o que pede a pessoa, com as palavras do desenho', () => {
  it('a próxima data de cada um', () => {
    expect(K.map((c) => quando(proximaData(c, HOJE), HOJE))).toEqual([
      'Venceu em 31/10/2026', 'Acaba na segunda, 15/02', 'Responder até sexta, 05/02', 'Falta o certificado', 'A fidelidade acaba no sábado, 06/03', 'Renovar até terça, 22/06',
      'O prazo da renovação abre na quarta, 30/06', 'Acaba na quinta, 30/09', 'Sem data para acabar',
    ]);
    expect([falta('2026-10-31', HOJE), falta(HOJE, HOJE), falta('2027-01-30', HOJE), falta('2027-02-15', HOJE)]).toEqual(['há 90 dias', 'hoje', 'amanhã', 'em 17 dias']);
    expect(contarSituacoes(K)).toEqual({ agora: 2, ler: 1, papel: 1, perto: 3, dia: 2 });
  });

  it('o presidente vê o que decide dinheiro; o gerente, só o que é da loja dele', () => {
    const L = naOrdem(K, HOJE);
    const doPresidente = L.flatMap((c) => oQuePede(c, true, { seguro: c.tipo === 'seguro' ? SEGURO : null }) ?? []).map((p) => [p.titulo, p.detalhe]);
    expect(doPresidente).toEqual([
      ['Pedir o contrato novo da Loja Norte', 'Venceu em 31/10/2026'],
      ['Falar com o corretor: Seguro da Loja Centro', 'Acaba na segunda, 15/02. A loja tem mais do que ele cobre'],
      ['Responder à proposta: Exclusividade com o iFood', 'Até sexta, 05/02. A conta não fecha a seu favor'],
      ['Pedir o certificado da segurança', 'Só empresa autorizada pode ficar na porta'],
    ]);
    const doGerente = L.filter(gerenteVeOContrato).map(semOQueEDoPresidente);
    expect(doGerente.map((c) => c.nome)).toEqual(['Internet da Loja Norte', 'Controle de pragas', 'Freezer emprestado']);
    expect(doGerente.flatMap((c) => oQuePede(c, false, { quedas: c.ramo === 'internet' ? { quantas: 3, mes: '2027-01-01' } : null }) ?? []).map((p) => p.titulo)).toEqual([
      'Pedir o desconto das quedas da internet', 'Cuidar do que é emprestado: Freezer emprestado',
    ]);
    // Nenhum valor chega ao gerente, em lugar nenhum do que ele recebe.
    for (const c of doGerente) expect(JSON.stringify([c, gavetaDoContrato(c, x({ presidente: false, quedas: QUEDAS }))])).not.toMatch(/R\$|18990|16000/);
  });

  it('a faixa do alto diz o que mais aperta', () => {
    const L = naOrdem(K, HOJE);
    expect(faixaDosContratos(L, true)).toEqual({
      tom: 'crit', frase: 'O aluguel da Loja Norte está sem contrato há 90 dias', detalhe: 'O dono do imóvel pode pedir a saída em 30 dias. Você combina o contrato novo; eu monto a pasta.',
    });
    expect(faixaDosContratos(L.filter(gerenteVeOContrato), false)).toEqual({ tom: 'info', frase: 'Internet da Loja Norte: a fidelidade acaba em 36 dias', detalhe: 'Depois disso, trocar não tem multa.' });
    expect(faixaDosContratos([de('pragas')], true)).toMatchObject({ tom: 'ok', frase: 'Nenhum contrato pede nada agora' });
    expect(faixaDosContratos([], true)).toBeNull();
  });

  it('o boleto do mês do reajuste, a carta do que veio a mais e o que veio certo', () => {
    const c = de('Aluguel da Loja Centro');
    expect(oQuePede(c, true, { conferirBoleto: true })).toMatchObject({ titulo: 'Conferir o boleto de janeiro: Aluguel da Loja Centro', detalhe: 'É o mês do reajuste pelo IGP-M' });
    expect(limpo(oQuePede(c, true, { reajuste: REAJUSTE }))).toMatchObject({ titulo: 'Escrever sobre o boleto do aluguel da Loja Centro', detalhe: 'Veio R$ 711,40 a mais por mês' });
    expect(oQuePede(c, true, { reajuste: { ...REAJUSTE, veioCentavos: REAJUSTE.certoCentavos } })).toBeNull();
    // O de meses atrás já não se cobra pela lista.
    expect(oQuePede(c, true, { reajuste: { ...REAJUSTE, mes: '2026-10-01' } })).toBeNull();
  });

  it('o lembrete da marca aparece no dia escolhido', () => {
    const c = contrato('Marca Burger da Praça', { tipo: 'marca', lojaId: null, acabaEm: '2027-06-22', dados: { lembrarEm: HOJE } });
    expect(oQuePede(c, true, {})).toMatchObject({ titulo: 'Renovar: Marca Burger da Praça', detalhe: 'Renovar até terça, 22/06. Você pediu para lembrar' });
    expect(oQuePede({ ...c, dados: { lembrarEm: '2027-01-30' } }, true, {})).toBeNull();
  });
});

describe('a gaveta de cada contrato', () => {
  it('o aluguel vencido: nunca diz que o direito passou, só que PODE ter passado, e manda ao advogado', () => {
    const g = gavetaDoContrato(de('Aluguel da Loja Norte'), x({ reajuste: REAJUSTE }));
    expect(g.topo).toEqual({ tom: 'crit', frase: 'Venceu há 90 dias', detalhe: 'O dono do imóvel pode pedir a saída em 30 dias.' });
    expect(parte(g, 'O boleto de janeiro')!.linhas).toEqual([
      { rotulo: 'Era', valor: 'R$ 11.000,00' },
      { rotulo: 'Pelo contrato', valor: 'R$ 11.688,60', nota: 'IGP-M de 6,26% em 12 meses, até novembro de 2026. De onde veio: Site da FGV' },
      { rotulo: 'Veio', valor: 'R$ 12.400,00', forte: true },
      { rotulo: 'A mais, por mês', valor: 'R$ 711,40', forte: true },
    ]);
    expect(parte(g, 'O contrato')!.linhas).toContainEqual({ rotulo: 'Reajuste', valor: 'Uma vez por ano, em janeiro, pelo IGP-M' });
    expect(parte(g, 'O que a lei diz')!.itens![1]).toBe('O pedido de renovação na Justiça tinha de ser feito até 30/04/2026. Esse direito pode ter passado: pergunte ao advogado.');
    expect(nomes(g)).toEqual(['Montar a pasta', 'Escrever sobre o boleto', 'Conferir outro boleto', 'Tirar a conta de janeiro', 'Corrigir uma data', 'Mudar os dados', 'Acabou para a loja']);
    expect(JSON.stringify(g)).not.toMatch(/direito passou|tem direito|não tem direito/i);
  });

  it('o aluguel longe do fim: a janela da lei, as duas garantias, a matrícula e os avisos', () => {
    const g = gavetaDoContrato(de('Aluguel da Loja Centro'), x());
    expect(g.topo).toEqual({ tom: 'info', frase: 'O prazo para garantir a renovação abre em 30/06/2027', detalhe: 'Fecha em 30/12/2027. Depois, o direito de pedir a renovação pode se perder.' });
    expect(parte(g, 'O que pede atenção')!.itens).toEqual([
      'O contrato tem duas garantias. A lei só aceita uma. Pergunte ao advogado.',
      'O contrato não está anotado na matrícula do imóvel. Se ele for vendido, o novo dono pode pedir a saída em 90 dias.',
    ]);
    expect(parte(g, 'Os meus avisos')!.linhas).toEqual([
      { rotulo: 'Primeiro', valor: '30/12/2026, já passou' }, { rotulo: 'Próximo', valor: 'Domingo, 30/05' }, { rotulo: 'No dia em que abre', valor: 'Quarta, 30/06' }, { rotulo: 'No último mês', valor: 'Toda semana' },
    ]);
  });

  it('dentro da janela e depois dela, o aluguel manda perguntar ao advogado', () => {
    const aberta = gavetaDoContrato(contrato('Aluguel', { tipo: 'aluguel', acabaEm: '2027-10-31' }), x());
    expect(aberta.topo.frase).toBe('O prazo da renovação fecha em 91 dias');
    expect(parte(aberta, 'O que a lei diz')!.itens![1]).toBe('Se dá para renovar, quem diz é o advogado.');
    const fechada = gavetaDoContrato(contrato('Aluguel', { tipo: 'aluguel', acabaEm: '2027-05-31' }), x());
    expect(fechada.topo.detalhe).toBe('O direito de renovar pode ter passado. Pergunte ao advogado, com o contrato na mão.');
    expect(parte(fechada, 'O que a lei diz')!.itens![1]).toBe('O prazo já fechou, e esse direito pode ter passado. Quem diz é o advogado.');
  });

  it('o seguro: o que a loja tem contra o que ele cobre, e o que falta para a conta', () => {
    const c = de('Seguro');
    const g = gavetaDoContrato(c, x({ seguro: SEGURO }));
    expect(g.topo).toEqual({ tom: 'crit', frase: 'Acaba em 17 dias', detalhe: 'Na segunda, 15/02. O seguro contra incêndio dos bens da empresa é obrigatório.' });
    expect(parte(g, 'O que a loja tem hoje')!.linhas).toEqual([
      { rotulo: 'Equipamentos', valor: 'R$ 96.000,00' }, { rotulo: 'Estoque', valor: 'R$ 18.500,00' }, { rotulo: 'Somados', valor: 'R$ 114.500,00', forte: true }, { rotulo: 'Acima do seguro', valor: 'R$ 34.500,00' },
    ]);
    // Sem o papel lido, "não achei escrito" não aparece: não ler e não achar são coisas diferentes.
    expect(parte(g, 'O que não achei escrito')).toBeUndefined();
    const lido: Contrato = { ...c, doPapel: { ...SEM_PAPEL, lido: true, coberturas: [{ chave: 'incendio', nome: 'Incêndio', texto: 'Até R$ 80.000,00', limiteCentavos: 8_000_000 }, { chave: 'entrega', nome: 'Entrega', texto: 'Coberta', limiteCentavos: 0 }] } };
    expect(parte(gavetaDoContrato(lido, x({ seguro: SEGURO })), 'O que não achei escrito')!.itens).toEqual(['O cliente que se machuca ou passa mal.', 'A comida perdida e a loja parada quando falta luz.']);
    const semEstoque = gavetaDoContrato(c, x({ seguro: { ...seguroContraALoja({ estoqueCentavos: null, equipamentosCentavos: 9_600_000, cobreCentavos: null }), estoqueCentavos: null } }));
    expect(parte(semEstoque, 'O que a loja tem hoje')).toEqual({ titulo: 'O que a loja tem hoje', linhas: [{ rotulo: 'Equipamentos', valor: 'R$ 96.000,00' }], nota: 'Para a conta inteira, falta saber quanto vale o estoque de hoje, e até quanto o seguro cobre no incêndio.' });
  });

  it('a proposta com a conta de um mês, e sem ela', () => {
    const g = gavetaDoContrato(de('Exclusividade'), x());
    expect(g.topo).toEqual({ tom: 'ouro', frase: 'Responda até sexta, 05/02', detalhe: 'Pela conta de hoje, você perde mais do que ganha.' });
    expect(parte(g, 'A conta de um mês')!.linhas!.map((l) => [l.rotulo, l.valor])).toEqual([
      ['Vende: iFood', 'R$ 62.000,00'], ['Economiza', 'R$ 1.860,00'], ['Vende: 99', 'R$ 11.400,00'], ['Sobra dessas vendas', 'R$ 2.508,00'], ['Diferença', '-R$ 648,00 por mês'],
    ]);
    expect(nomes(g).slice(0, 3)).toEqual(['Responder', 'Refazer a conta', 'Mandar ao advogado']);
    const sem = gavetaDoContrato({ ...de('Exclusividade'), dados: { meses: 24, menosComissaoCentesimos: 300 } }, x());
    expect(sem.topo.detalhe).toBe('Faça a conta de um mês antes de responder.');
    expect(nomes(sem)[0]).toBe('Fazer a conta de um mês');
  });

  it('a segurança, a internet, a marca, as pragas e o emprestado', () => {
    expect(gavetaDoContrato(de('Segurança'), x()).topo).toMatchObject({ tom: 'warn', frase: 'Falta o certificado' });
    const net = gavetaDoContrato(de('Internet'), x({ quedas: QUEDAS }));
    expect(net.topo).toEqual({ tom: 'info', frase: 'A fidelidade acaba no sábado, 06/03', detalhe: 'Ela não pode renovar sozinha.' });
    expect(parte(net, 'As quedas de janeiro')).toMatchObject({
      tabela: { linhas: [['Quinta, 07/01', '19:10', '20:05'], ['Sábado, 16/01', '12:20', '12:50'], ['Sábado, 23/01', '20:30', '22:00']] }, nota: '2 h 55 min sem internet. A operadora tem de descontar o tempo parado.',
    });
    expect(parte(net, 'As quedas de janeiro')).not.toHaveProperty('texto');
    expect(parte(gavetaDoContrato(de('Internet'), x({ quedas: { mes: '2027-01-01', lista: [] }, vistas: 1 })), 'As quedas')).toEqual({
      titulo: 'As quedas', texto: 'Nenhuma anotada. O Regem viu a loja sem internet 1 vez. Em "Anotar uma queda", ela já vem com a hora. A operadora tem de descontar o tempo parado.',
    });
    expect(nomes(net).slice(0, 3)).toEqual(['Pedir o desconto', 'Anotar uma queda', 'Escrever a carta de saída']);
    expect(nomes(gavetaDoContrato(semOQueEDoPresidente(de('Internet')), x({ presidente: false, quedas: QUEDAS })))).toEqual(['Pedir o desconto', 'Anotar uma queda']);
    expect(gavetaDoContrato(de('Marca'), x()).topo).toEqual({ tom: 'info', frase: 'Renove até terça, 22/06', detalhe: 'O pedido já pode ser feito. Está no último ano do registro.' });
    const pragas = gavetaDoContrato(de('pragas'), x({ ultimaVisita: '2027-01-12' }));
    expect(pragas.topo).toEqual({ tom: 'ok', frase: 'Em dia', detalhe: 'Vale até quinta, 30/09.' });
    expect(parte(pragas, 'O papel de cada visita')!.texto).toBe('Fica em Vencimentos. O último foi guardado em 12/01/2027.');
    const f = gavetaDoContrato(de('Freezer'), x());
    expect(f.topo.frase).toBe('Sem data para devolver');
    expect(parte(f, 'O que foi combinado')!.linhas).toContainEqual({ rotulo: 'Está em', valor: 'Loja Norte, no salão' });
    expect(nomes(gavetaDoContrato(semOQueEDoPresidente(de('Freezer')), x({ presidente: false })))).toEqual(['Devolver']);
  });

  it('sem data: diz que falta, e nunca "Em dia"; o que já acabou só oferece voltar', () => {
    const sem = gavetaDoContrato(contrato('Aluguel', { tipo: 'aluguel' }), x());
    expect(sem.topo).toMatchObject({ tom: 'warn', frase: 'Falta a data' });
    expect(nomes(sem)[0]).toBe('Pôr a data');
    const acabou = gavetaDoContrato({ ...de('pragas'), encerradoEm: '2027-01-20T12:00:00Z' }, x());
    expect([acabou.topo.frase, nomes(acabou)]).toEqual(['Acabou para a loja', ['Voltou a valer']]);
  });
});

describe('a data que vale', () => {
  const papel = (o: Partial<FimNoPapel> = {}): FimNoPapel => ({ dia: '2028-06-30', outroDia: null, onde: 'Página 1', trecho: 'até 30 de junho de 2028', conferida: false, ...o });
  it('a que a leitura trouxe não vale antes de alguém conferir; conferida, vale enquanto o papel disser a mesma', () => {
    expect(dataQueVale(null, papel())).toEqual({ dia: '2028-06-30', conferido: false, deOnde: 'papel' });
    const minha = { acabaEm: '2028-06-30', conferidoEm: '2027-01-02T12:00:00Z', papelFim: '2028-06-30' };
    expect(dataQueVale(minha, papel())).toEqual({ dia: '2028-06-30', conferido: true, deOnde: 'pessoa' });
    // A pessoa corrigiu, e o papel continua dizendo a de antes: vale a dela.
    expect(dataQueVale({ ...minha, acabaEm: '2028-07-31' }, papel())).toEqual({ dia: '2028-07-31', conferido: true, deOnde: 'pessoa' });
    // Chegou o aditivo com outra: vale a dele, e a pessoa confere de novo.
    expect(dataQueVale(minha, papel({ dia: '2033-06-30' }))).toEqual({ dia: '2033-06-30', conferido: false, deOnde: 'papel' });
    // Apagado o papel, o contrato fica com o que a pessoa conferiu.
    expect(dataQueVale(minha, null)).toEqual({ dia: '2028-06-30', conferido: true, deOnde: 'pessoa' });
  });
});

describe('os recados e as respostas', () => {
  it('os textos do desenho, com os números da loja', () => {
    expect(limpo(recadoDoBoleto(de('Aluguel da Loja Norte'), REAJUSTE)).texto).toBe(
      'Bom dia. O aluguel de janeiro da Loja Norte veio em R$ 12.400,00. Pelo contrato, o reajuste é o IGP-M de 12 meses, que foi de 6,26%: daria R$ 11.688,60. Podem conferir e mandar o boleto certo?',
    );
    expect(limpo(recadoDasPerguntas(de('Seguro'), 11_450_000)).texto.split('\n')).toEqual([
      'Bom dia. O seguro da Loja Centro acaba em 15/02. Antes de renovar, preciso saber:',
      '1. Hoje a loja tem R$ 114.500,00 em equipamentos e estoque. O valor do incêndio ainda serve?',
      '2. Se um cliente se machucar ou passar mal, está coberto?',
      '3. E a entrega feita pela loja?',
      '4. E a comida perdida quando falta luz?',
      '5. Quando a loja troca um equipamento grande, preciso avisar?',
    ]);
    expect(recadoDoCertificado(de('Segurança')).texto).toContain('Pode mandar até sexta, 05/02?');
    expect(recadoDasQuedas(de('Internet'), QUEDAS.mes, QUEDAS.lista).texto).toBe(
      'Bom dia. Em janeiro, a internet da Loja Norte caiu 3 vezes: dia 07, das 19:10 às 20:05; dia 16, das 12:20 às 12:50; dia 23, das 20:30 às 22:00. Peço o desconto do tempo parado na próxima conta.',
    );
    expect(recadoDaSaida(de('Internet')).texto).toBe(
      'Peço o cancelamento da internet da Loja Norte a partir de 08/03/2027, depois do fim da fidelidade. Confirmem por escrito o número do pedido e a data da retirada do aparelho.',
    );
    expect(recadoDaDevolucao(de('Freezer')).texto).toContain('Peço a retirada: freezer emprestado. Está na Loja Norte, no salão.');
    expect(recadoDaDevolucao({ ...de('Freezer'), lojaId: null, loja: 'Todas as lojas', dados: {} }).texto).toContain('Peço a retirada: freezer emprestado. Podem dizer o dia');
    expect(recadoDaCompra({ chave: 'pedido:1', para: '2027-02-09', texto: 'Bom dia. Dá para entregar na terça?' })).toEqual({ sobre: 'pedido:1:2027-02-09', assunto: 'Outra data', texto: 'Bom dia. Dá para entregar na terça?' });
  });

  it('o recado que já foi: três dias úteis quieto, depois cobra; o certificado e o corretor voltam a pedir enquanto faltarem', () => {
    // Depois de sexta, 05/02, vem o Carnaval: contam a quarta, a quinta e a sexta.
    expect([lembrarEm('2027-01-29'), lembrarEm('2027-02-05')]).toEqual(['2027-02-03', '2027-02-12']);
    const seguro = de('Seguro');
    const pede = (hoje: string, m: Partial<RecadoQueFoi> | null) =>
      oQuePede({ ...seguro, hoje }, true, { mandados: m ? [{ qual: 'perguntas', sobre: seguro.acabaEm!, dia: '2027-01-29', respondeu: null, porMensagem: false, ...m }] : [] })?.detalhe ?? null;
    const normal = pede('2027-02-03', null);
    expect(normal).toContain('Acaba na segunda, 15/02');
    expect(pede('2027-02-02', {})).toBeNull();
    expect(pede('2027-02-03', {})).toBe('Mandado na sexta, 29/01, sem resposta. Cobre');
    expect(pede('2027-02-03', { respondeu: '2027-02-02', porMensagem: true })).toBe('Responderam na terça, 02/02. Veja o que disseram');
    expect(pede('2027-02-03', { respondeu: '2027-02-02' })).toBeNull();
    // A resposta não renova o seguro: passados três dias úteis, o prazo volta a aparecer. O recado de outro fim não conta.
    expect(pede('2027-02-05', { respondeu: '2027-02-02' })).toContain('Acaba na segunda, 15/02');
    expect(pede('2027-02-03', { sobre: '2026-02-15' })).toBe(normal);
  });

  it('por que o Regem não manda, e o texto que não serve', () => {
    expect([porQueNaoManda({ ligado: true, temCadastro: true, presidente: false }), conferirTextoDoRecado('Bom dia. Podem conferir?')]).toEqual([null, null]);
    expect(porQueNaoManda({ ligado: false, temCadastro: false, presidente: true })).toContain('ainda não está ligado');
    expect(conferirTextoDoRecado('   Oi   ')).toContain('curto demais');
    expect(conferirTextoDoRecado('x'.repeat(4001))).toBe('O texto passou de 4.000 letras. Encurte.');
  });

  it('o recado não conta ao fornecedor o que ele não precisa saber', () => {
    // A segurança e a internet não levam valor; o CPF, o PIN e o nome de ninguém entram em recado nenhum.
    for (const r of [recadoDoCertificado(de('Segurança')), recadoDasQuedas(de('Internet'), QUEDAS.mes, QUEDAS.lista), recadoDaSaida(de('Internet')), recadoDaDevolucao(de('Freezer'))]) expect(r.texto).not.toMatch(/R\$|Sérgio/);
  });

  it('a resposta pede até o fim do mês, ou do outro quando este já está acabando', () => {
    expect(textoDaResposta('mais_prazo', de('Exclusividade'))).toContain('até domingo, 28/02');
    expect(textoDaResposta('mais_prazo', { ...de('Exclusividade'), hoje: '2027-01-05' })).toContain('até domingo, 31/01');
    expect(textoDaResposta('nao_aceito', de('Exclusividade'))).not.toMatch(/R\$/);
  });
});

it('a história em frase, no relógio da loja, sem valor nenhum', () => {
  const em = new Date('2027-01-28T13:05:00Z');
  const L = historiaEscrita(
    [
      { acao: 'corrigiu_data', detalhe: { qual: 'mes_reajuste', mes: 7 }, quem: 'Sérgio', em }, { acao: 'anotou_boleto', detalhe: { mes: '2027-01-01' }, quem: 'Sérgio', em },
      { acao: 'mandou_recado', detalhe: { qual: 'quedas' }, quem: 'Marina', em }, { acao: 'baixou_pasta', detalhe: { papeis: 1 }, quem: 'Sérgio', em }, { acao: 'lembrete', detalhe: { dia: null }, quem: 'Sérgio', em },
    ],
    'America/Sao_Paulo', HOJE,
  );
  expect(L.map((l) => l.frase)).toEqual(['Corrigiu o mês do reajuste para julho', 'Conferiu o boleto de janeiro', 'Mandou: o pedido de desconto das quedas', 'Baixou a pasta, com 1 papel', 'Tirou o lembrete']);
  expect(L[0]).toMatchObject({ quem: 'Sérgio', quando: expect.stringContaining('10:05') });
});
