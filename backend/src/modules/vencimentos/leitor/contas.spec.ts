import { consumoDaConta, dataQueVale, datasDoPapel, mudancaPorDia, proximaDoPapel, somarDiasUteis, type DataDoPapel } from './contas';
import { campoPronto, type CampoLido, type Partes } from './ficha';
import { informacoesDoComprovante, paginasFaladas, paraConferir, type OQueALojaTem } from './para-conferir';
import { ALUGUEL, AUTO, CONVENCAO, HOJE_DO_PROTOTIPO as HOJE, LUZ, PRAGAS, SEGURO, fichaDe, type PapelDeTeste } from './papeis.teste-spec';

// As contas do papel (LD-3, LD-4 e LD-6) e o que conferir: cada data do protótipo com a conta ao lado, as viradas de mês, de ano e
// de ano bissexto, e as linhas de "Para conferir" por regra fixa. Os papéis são os do protótipo, inventados.

/** Um campo escrito na página 2, com estas partes (as que faltam são vazias). */
const campo = (tipo: string, chave: string, partes: Partes, mais: Partial<CampoLido> = {}): CampoLido =>
  campoPronto(tipo, chave, partes, { pagina: 2, clausula: null, trecho: null, duasVezes: true, origem: 'papel', noArquivo: null, ...mais })!;
const naLista = (d: readonly DataDoPapel[]): string[] => d.map((x) => `${x.dia} ${x.nome} (${x.conta})${x.diaSeguro ? ` seguro ${x.diaSeguro}` : ''}${x.decide ? ' [decide]' : ''}`);
const contas = (tipo: string, campos: CampoLido[], mais: Record<string, unknown> = {}): string[] => naLista(datasDoPapel({ tipo, campos, hoje: HOJE, ...mais }));

describe('as datas de cada papel do protótipo', () => {
  it('auto de infração: a defesa em dias corridos, o desconto e o último dia seguro', () => {
    expect(contas('auto_infracao', fichaDe(AUTO))).toEqual([
      '2027-01-05 Último dia da defesa (15 dias corridos depois de 21/12/2026) seguro 2026-12-31 [decide]',
      '2027-01-10 Fim do desconto (Pagar com ele é desistir da defesa)',
    ]);
  });

  it('aluguel: a janela da renovação pelo calendário, e a folga é a da janela', () => {
    expect(contas('aluguel', fichaDe(ALUGUEL))).toEqual([
      '2027-06-30 A janela da renovação abre (12 meses antes do fim)',
      '2027-12-30 A janela da renovação fecha (6 meses antes do fim. Depois, o direito acaba) seguro 2027-11-30 [decide]',
      '2028-06-30 Fim do contrato (Escrito na página 2) seguro 2028-04-01',
    ]);
  });

  it('seguro: cotação, última parcela, o aviso da seguradora e o fim', () => {
    expect(contas('seguro', fichaDe(SEGURO))).toEqual([
      '2026-12-17 Pedir cotação (60 dias antes do fim)',
      '2027-01-15 Última parcela (Não pode atrasar)',
      '2027-01-16 A seguradora avisa até aqui se não vai renovar (30 dias antes do fim)',
      '2027-02-15 Fim do seguro (Escrito na página 1) seguro 2027-01-16 [decide]',
    ]);
  });

  it('conta de luz, controle de pragas e convenção coletiva', () => {
    expect(contas('conta_luz', fichaDe(LUZ))).toEqual(['2027-01-05 Vencimento (Escrito na conta) seguro 2027-01-02 [decide]']);
    expect(contas('pragas', fichaDe(PRAGAS))).toEqual(['2027-03-10 Próxima visita (90 dias depois do serviço) seguro 2027-02-23 [decide]']);
    expect(contas('convencao', fichaDe(CONVENCAO))).toEqual([
      '2027-01-30 Procurar os valores novos (30 dias antes da data-base)',
      '2027-03-01 Data-base (É quando o piso costuma mudar)',
      '2027-12-31 Procurar a convenção nova (60 dias antes do fim)',
      '2028-02-29 Fim da vigência (Escrito na cláusula 1ª) seguro 2027-12-31 [decide]',
    ]);
  });

  it('a folga da pessoa vale na data que decide; a da cidade, no lugar da tabela', () => {
    const pragas = fichaDe(PRAGAS);
    expect(datasDoPapel({ tipo: 'pragas', campos: pragas, hoje: HOJE, folgaSugerida: 20 })[0]).toMatchObject({ folgaDias: 20, diaSeguro: '2027-02-18' });
    expect(datasDoPapel({ tipo: 'pragas', campos: pragas, hoje: HOJE, folgaSugerida: 20, folgaDita: 7 })[0]).toMatchObject({ folgaDias: 7, diaSeguro: '2027-03-03' });
    // No aluguel, a data que decide é a janela: a folga da pessoa não mexe no fim do contrato.
    const aluguel = datasDoPapel({ tipo: 'aluguel', campos: fichaDe(ALUGUEL), hoje: HOJE, folgaDita: 45 });
    expect(aluguel.map((d) => d.folgaDias)).toEqual([null, 45, 90]);
  });

  it('sem o campo de que depende, não há data', () => {
    const auto = fichaDe(AUTO);
    expect(contas('auto_infracao', auto.filter((c) => c.chave !== 'ciencia'))).toEqual([]);
    expect(contas('auto_infracao', auto.filter((c) => c.chave !== 'prazo'))).toEqual(['2027-01-10 Fim do desconto (Pagar com ele é desistir da defesa)']);
    expect(contas('pragas', fichaDe(PRAGAS).filter((c) => c.chave !== 'gar'))).toEqual([]);
    expect(contas('seguro', [])).toEqual([]);
    expect(contas('alvara', [])).toEqual([]);
  });
});

describe('o prazo do auto', () => {
  const auto = (prazo: Partes, ciencia = '2026-12-18'): CampoLido[] => [campo('auto_infracao', 'ciencia', { dia: ciencia }), campo('auto_infracao', 'prazo', { ate: null, ...prazo })];

  it('10 dias úteis atravessando o Natal e o Ano-Novo', () => {
    expect(somarDiasUteis('2026-12-18', 10)).toBe('2027-01-05');
    expect(contas('auto_infracao', auto({ quantos: 10, unidade: 'dias_uteis' }))).toEqual(['2027-01-05 Último dia da defesa (10 dias úteis depois de 18/12/2026) seguro 2026-12-31 [decide]']);
  });

  it('o feriado que a loja marcou também não conta; o que cai no fim de semana não muda nada', () => {
    expect(somarDiasUteis('2026-12-18', 10, ['2026-12-28'])).toBe('2027-01-06');
    expect(somarDiasUteis('2026-12-18', 10, ['2026-12-26', '2026-12-27'])).toBe('2027-01-05');
    expect(contas('auto_infracao', auto({ quantos: 10, unidade: 'dias_uteis' }), { feriadosDaLoja: ['2026-12-28'] })[0]).toContain('2027-01-06');
  });

  it('a Sexta-feira da Paixão é feriado; o Carnaval, que é ponto facultativo, conta (a data sai antes)', () => {
    expect(somarDiasUteis('2027-03-25', 1)).toBe('2027-03-29');
    expect(somarDiasUteis('2027-02-05', 1)).toBe('2027-02-08');
  });

  it('corridos não pulam feriado nem fim de semana, e a data que cai neles não é empurrada', () => {
    expect(contas('auto_infracao', auto({ quantos: 7, unidade: 'dias_corridos' }))[0]).toContain('2026-12-25 Último dia da defesa (7 dias corridos depois de 18/12/2026)');
    expect(contas('auto_infracao', auto({ quantos: 1, unidade: 'dias' }))[0]).toContain('2026-12-19 Último dia da defesa (1 dia corrido depois de 18/12/2026)');
  });

  it('o último dia escrito no papel vale mais que a conta', () => {
    expect(contas('auto_infracao', auto({ quantos: 15, unidade: 'dias', ate: '2027-01-08' }))).toEqual(['2027-01-08 Último dia da defesa (Escrito na página 2) seguro 2027-01-03 [decide]']);
  });

  it('a conta diz quando a data foi preenchida à mão', () => {
    expect(contas('auto_infracao', [campo('auto_infracao', 'prazo', { quantos: null, unidade: null, ate: '2027-01-08' }, { origem: 'pessoa', pagina: null })])[0]).toContain('(Preenchido à mão)');
  });
});

describe('as viradas de mês, de ano e de ano bissexto', () => {
  const aluguel = (prazo: Partes, hoje = HOJE): string[] => naLista(datasDoPapel({ tipo: 'aluguel', campos: [campo('aluguel', 'prazo', { meses: null, inicio: null, fim: null, ...prazo })], hoje }));

  it('o fim sai do começo mais os meses, um dia antes, quando o contrato não escreve a data', () => {
    expect(aluguel({ meses: 60, inicio: '2023-07-01' }).at(-1)).toBe('2028-06-30 Fim do contrato (60 meses a partir de 01/07/2023) seguro 2028-04-01');
    expect(aluguel({ meses: 12, inicio: '2027-03-01' }).at(-1)).toContain('2028-02-29 Fim do contrato');
    expect(aluguel({ meses: 12, inicio: '2026-03-01' }).at(-1)).toContain('2027-02-28 Fim do contrato');
  });

  it('6 meses antes de 31 de agosto é o último dia de fevereiro, 28 ou 29', () => {
    expect(aluguel({ fim: '2028-08-31' })[1]).toContain('2028-02-29 A janela da renovação fecha');
    expect(aluguel({ fim: '2029-08-31' })[1]).toContain('2029-02-28 A janela da renovação fecha');
  });

  it('com a janela da renovação já fechada, quem decide é o fim do contrato', () => {
    expect(aluguel({ fim: '2028-06-30' }, '2027-12-30')).toEqual([
      '2027-06-30 A janela da renovação abre (12 meses antes do fim)',
      '2027-12-30 A janela da renovação fecha (6 meses antes do fim. Depois, o direito acaba) seguro 2027-11-30 [decide]',
      '2028-06-30 Fim do contrato (Escrito na página 2) seguro 2028-04-01',
    ]);
    expect(aluguel({ fim: '2028-06-30' }, '2027-12-31')).toEqual([
      '2027-06-30 A janela da renovação abre (12 meses antes do fim)',
      '2027-12-30 A janela da renovação fecha (6 meses antes do fim. Depois, o direito acaba)',
      '2028-06-30 Fim do contrato (Escrito na página 2) seguro 2028-04-01 [decide]',
    ]);
  });

  it('a garantia em meses ou em anos anda pelo calendário', () => {
    const servico = (tipo: string, dia: string, quantos: number, unidade: string) => contas(tipo, [campo(tipo, 'dia', { dia }), campo(tipo, 'gar', { quantos, unidade })])[0];
    expect(servico('caixa_dagua', '2026-08-31', 6, 'meses')).toBe('2027-02-28 Próxima limpeza (6 meses depois do serviço) seguro 2027-02-13 [decide]');
    expect(servico('extintores', '2028-02-29', 1, 'anos')).toBe('2029-02-28 Próxima recarga (1 ano depois do serviço) seguro 2029-01-29 [decide]');
    expect(servico('coifa', '2027-12-15', 30, 'dias')).toBe('2028-01-14 Próxima limpeza (30 dias depois do serviço) seguro 2027-12-15 [decide]');
  });

  it('a próxima data escrita no papel vale mais que a garantia', () => {
    expect(contas('pragas', [campo('pragas', 'dia', { dia: '2026-12-10' }), campo('pragas', 'gar', { quantos: 90, unidade: 'dias' }), campo('pragas', 'prox', { dia: '2027-02-20' })])).toEqual([
      '2027-02-20 Próxima visita (Escrito na página 2) seguro 2027-02-05 [decide]',
    ]);
  });

  it('a data-base: a próxima dentro da vigência, nunca a do começo', () => {
    const convencao = (hoje: string, vig: Partes = {}) =>
      datasDoPapel({ tipo: 'convencao', campos: [campo('convencao', 'vig', { inicio: '2026-03-01', fim: '2028-02-29', dataBaseDia: 1, dataBaseMes: 3, ...vig })], hoje }).find((d) => d.chave === 'data_base')?.dia ?? null;
    expect(convencao('2026-03-01')).toBe('2027-03-01');
    expect(convencao('2027-03-01')).toBe('2027-03-01');
    expect(convencao('2027-03-02')).toBeNull();
    expect(convencao('2027-01-10', { dataBaseDia: 29, dataBaseMes: 2 })).toBe('2027-02-28');
    expect(convencao('2026-12-23', { dataBaseDia: null })).toBeNull();
  });
});

describe('qual das datas vale hoje', () => {
  const aluguel = datasDoPapel({ tipo: 'aluguel', campos: fichaDe(ALUGUEL), hoje: HOJE });
  const seguro = datasDoPapel({ tipo: 'seguro', campos: fichaDe(SEGURO), hoje: HOJE });

  it('a que decide, até passar; depois, a próxima que tem folga; no fim, a última', () => {
    expect(dataQueVale(aluguel, '2027-07-01')?.chave).toBe('fecha');
    expect(dataQueVale(aluguel, '2027-12-30')?.chave).toBe('fecha');
    expect(dataQueVale(aluguel, '2027-12-31')?.chave).toBe('fim');
    expect(dataQueVale(aluguel, '2028-07-01')?.chave).toBe('fim');
    expect(dataQueVale([], HOJE)).toBeNull();
  });

  it('a próxima data mostra também as que só informam', () => {
    expect(proximaDoPapel(seguro, HOJE)).toMatchObject({ chave: 'parcela', dia: '2027-01-15' });
    expect(proximaDoPapel(aluguel, HOJE)).toMatchObject({ chave: 'abre', dia: '2027-06-30' });
    expect(proximaDoPapel(seguro, '2027-02-16')).toBeNull();
  });
});

describe('o consumo por mês', () => {
  it('sai da conta com o mês, os dias, a quantidade e o valor', () => {
    expect(consumoDaConta('conta_luz', fichaDe(LUZ))).toEqual({ tipo: 'luz', mes: '2026-12-01', dias: 30, de: '2026-11-18', ate: '2026-12-18', consumo: 5180, medida: 'kwh', valor: 5284.3 });
  });

  it('sem os dias escritos, conta entre as duas leituras; sem nada disso, não entra no histórico', () => {
    const luz = fichaDe(LUZ);
    const comDias = (partes: Partes | null) => consumoDaConta('conta_luz', [...luz.filter((c) => c.chave !== 'dias'), ...(partes ? [campo('conta_luz', 'dias', partes)] : [])]);
    expect(comDias({ quantos: null, de: '2026-11-18', ate: '2026-12-18' })?.dias).toBe(30);
    expect(comDias(null)).toBeNull();
    expect(consumoDaConta('conta_luz', luz.filter((c) => c.chave !== 'uso'))).toBeNull();
    expect(consumoDaConta('alvara', luz)).toBeNull();
  });

  it('compara por dia, e só com a mesma medida', () => {
    const agora = { consumo: 5180, dias: 30, medida: 'kwh' };
    expect(mudancaPorDia(agora, { consumo: 4480, dias: 31, medida: 'kwh' })).toBe(19);
    expect(mudancaPorDia(agora, { consumo: 5180, dias: 31, medida: 'kwh' })).toBe(3);
    expect(mudancaPorDia(agora, { consumo: 6000, dias: 30, medida: 'kwh' })).toBe(-14);
    expect(mudancaPorDia(agora, { consumo: 0, dias: 30, medida: 'kwh' })).toBeNull();
    expect(mudancaPorDia(agora, { consumo: 4480, dias: 31, medida: 'm3' })).toBeNull();
    expect(mudancaPorDia(agora, null)).toBeNull();
  });
});

describe('para conferir, por regra fixa', () => {
  const conferir = (tipo: string, campos: CampoLido[], loja: OQueALojaTem = {}, hoje = HOJE, perguntas: string[] = []): string[] =>
    paraConferir({ tipo, campos, perguntas, datas: datasDoPapel({ tipo, campos, hoje }), hoje, loja }).map((c) => `${c.titulo} / ${c.texto}${c.advogado ? ' [advogado]' : ''}`);

  it('auto: o prazo sem "úteis", o desconto que é desistir e a tabela das cidades', () => {
    expect(conferir('auto_infracao', fichaDe(AUTO))).toEqual([
      'O papel não diz se os dias são úteis / Contei corridos, que acabam antes. O advogado confirma.',
      'Com o desconto, a multa fica em R$ 3.360,00 / Mas a loja desiste de se defender.',
      'A tabela das cidades ainda não tem este prazo / Vale o que está escrito no papel.',
    ]);
    expect(conferir('auto_infracao', fichaDe(AUTO), { regraDaCidade: 'dez dias' })).toContain('A tabela das cidades diz: dez dias / Vale o que está escrito no papel.');
  });

  it('auto: com "úteis" escrito não há o que avisar; o desconto que não fala da defesa é dito assim', () => {
    const campos = [
      campo('auto_infracao', 'ciencia', { dia: '2026-12-21' }),
      campo('auto_infracao', 'prazo', { quantos: 10, unidade: 'dias_uteis', ate: null }),
      campo('auto_infracao', 'multa', { valor: 333.33 }),
      campo('auto_infracao', 'desc', { porcento: 12.5, quantos: 20, unidade: 'dias', ate: null, desiste: null }),
    ];
    expect(conferir('auto_infracao', campos).slice(0, 1)).toEqual(['Com o desconto, a multa fica em R$ 291,66 / O papel não diz se pagar com ele é desistir da defesa.']);
  });

  it('aluguel: as garantias, a renovação, os 3 anos e a conta de todo mês', () => {
    expect(conferir('aluguel', fichaDe(ALUGUEL), { contaDoAluguel: 9740 })).toEqual([
      'Duas garantias no mesmo contrato / Fiança e caução, na página 5. A lei só aceita uma. Para o advogado ver. [advogado]',
      'A cláusula que abre mão da renovação / Página 9. A lei diz que cláusula assim não vale. Para o advogado ver. [advogado]',
      'O contrato fez 3 anos em 01/07/2026 / Desde então, qualquer lado pode pedir na Justiça a revisão do valor.',
      'A conta de todo mês está em R$ 9.740,00 / O contrato começou em R$ 8.500,00 e já passaram 3 datas de reajuste.',
    ]);
    expect(conferir('aluguel', fichaDe(ALUGUEL), { contaDoAluguel: 8500 }).join()).not.toContain('conta de todo mês');
    expect(conferir('aluguel', fichaDe(ALUGUEL)).join()).not.toContain('conta de todo mês');
  });

  it('aluguel: o valor que veio de um aditivo não é o do começo do contrato', () => {
    const campos = fichaDe(ALUGUEL).map((c) => (c.chave === 'valor' ? campo('aluguel', 'valor', { valor: 9200, diaDoMes: 10 }) : c));
    const linha = paraConferir({ tipo: 'aluguel', campos, doAditivo: ['valor'], datas: [], hoje: HOJE, loja: { contaDoAluguel: 9740 } }).find((c) => c.chave === 'valor');
    expect(linha).toEqual({ chave: 'valor', titulo: 'A conta de todo mês está em R$ 9.740,00', texto: 'O aditivo diz R$ 9.200,00.', advogado: false });
  });

  it('aluguel: três garantias, o contrato de menos de 5 anos e o prazo que não bate com as datas', () => {
    const campos = [campo('aluguel', 'prazo', { meses: 36, inicio: '2026-02-01', fim: '2028-06-30' }), campo('aluguel', 'garant', { fianca: true, caucao: true, caucaoAlugueis: null, seguroFianca: true, cessao: null })];
    expect(conferir('aluguel', campos)).toEqual([
      'Três garantias no mesmo contrato / Fiança, caução e seguro-fiança, na página 2. A lei só aceita uma. Para o advogado ver. [advogado]',
      'O prazo e as datas não batem / Com 36 meses, o contrato acabaria em 31/01/2029. Vale o fim escrito: 30/06/2028.',
      'O contrato tem menos de 5 anos / A renovação na Justiça pede 5 anos somados com os contratos anteriores. O advogado confirma.',
    ]);
    const umaSo = [campo('aluguel', 'garant', { fianca: null, caucao: true, caucaoAlugueis: 3, seguroFianca: null, cessao: null })];
    expect(conferir('aluguel', umaSo)).toEqual([]);
  });

  it('aluguel: os 3 anos só enquanto o contrato vale', () => {
    const linha = 'O contrato fez 3 anos';
    expect(conferir('aluguel', fichaDe(ALUGUEL), {}, '2026-06-30').join()).not.toContain(linha);
    expect(conferir('aluguel', fichaDe(ALUGUEL), {}, '2026-07-01').join()).toContain(linha);
    expect(conferir('aluguel', fichaDe(ALUGUEL), {}, '2028-07-01').join()).not.toContain(linha);
  });

  it('seguro: o dia da cotação que passou, o valor contra o estoque e o que mudou na loja', () => {
    expect(conferir('seguro', fichaDe(SEGURO), { valorDoEstoque: 41300 })).toEqual([
      'O dia de pedir cotação já passou / Era quinta, 17/12. Peça ao corretor esta semana.',
      'O valor cobre o que está na loja? / O estoque de hoje vale R$ 41.300,00. O valor dos equipamentos o Regem não sabe: compare com os R$ 300.000,00 do incêndio.',
      'Mudou alguma coisa na loja? / Forno novo, mais botijão ou entrega própria: a seguradora precisa saber.',
    ]);
    // Quem não vê valores não recebe a linha do estoque; na virada do ano, a data vem com o ano.
    expect(conferir('seguro', fichaDe(SEGURO), {}, '2027-01-04')[0]).toBe('O dia de pedir cotação já passou / Era quinta, 17/12/2026. Peça ao corretor esta semana.');
    expect(conferir('seguro', fichaDe(SEGURO), {}, '2027-02-16')).toEqual([]);
  });

  it('conta de luz: só quando o consumo por dia passou do ajuste', () => {
    const agora = consumoDaConta('conta_luz', fichaDe(LUZ))!;
    const antes = { ...agora, mes: '2025-12-01', dias: 31, consumo: 4480 };
    const luz = (mais: Partial<NonNullable<OQueALojaTem['consumo']>>) => conferir('conta_luz', fichaDe(LUZ), { consumo: { agora, antes, venda: 4, acimaDe: 15, ...mais } });
    expect(luz({})).toEqual(['Por dia, 19% a mais que em dezembro de 2025 / A venda subiu 4% no mesmo período. Vale olhar a porta da câmara fria e o que fica ligado à noite.']);
    expect(luz({ venda: null })[0]).toContain('/ Vale olhar a porta da câmara fria');
    expect(luz({ venda: -3 })[0]).toContain('A venda caiu 3%');
    expect(luz({ acimaDe: 25 })).toEqual([]);
    expect(luz({ acimaDe: null })).toEqual([]);
    expect(luz({ antes: null })).toEqual([]);
  });

  it('pragas: as 11 informações da regra e o que falta', () => {
    const pragas = fichaDe(PRAGAS);
    expect(conferir('pragas', pragas)).toEqual(['10 das 11 informações da regra estão no papel / Falta a validade da licença ambiental da empresa. Peça a via completa antes da próxima fiscalização.']);
    // Tudo no papel: não há linha.
    const completo = [...pragas.filter((c) => c.chave !== 'lic'), campo('pragas', 'lic', { sanitaria: true, sanitariaAte: '2027-09-30', ambiental: true, ambientalAte: '2027-05-10' })];
    expect(informacoesDoComprovante(completo)).toMatchObject({ tem: 11, total: 11, faltam: [] });
    expect(conferir('pragas', completo)).toEqual([]);
    // O que não deu para ler não é "o que falta no papel".
    expect(conferir('pragas', pragas.filter((c) => c.chave !== 'resp'), {}, HOJE, ['resp'])).toEqual([
      'Achei 9 das 11 informações da regra no papel / Falta a validade da licença ambiental da empresa. Peça a via completa antes da próxima fiscalização.',
    ]);
    expect(conferir('pragas', completo.filter((c) => c.chave !== 'resp'), {}, HOJE, ['resp'])).toEqual([]);
  });

  it('convenção: uma loja pode seguir mais de uma', () => {
    expect(conferir('convencao', fichaDe(CONVENCAO))).toEqual(['Uma loja pode seguir mais de uma / Em São Paulo, restaurante, fast-food e motoboy têm cada um a sua. A contabilidade diz qual vale.']);
  });

  it('o papel com ordem escrita e a leitura de só algumas páginas dizem isso, em qualquer tipo', () => {
    expect(conferir('conta_luz', fichaDe(LUZ), { mandaFazer: true, soEstasPaginas: [1, 2, 7] })).toEqual([
      'O papel traz uma frase que manda fazer alguma coisa / Tratei como texto, não como ordem. Nada foi pago nem lançado.',
      'Li só as páginas 1, 2 e 7 / O que está nas outras não entrou na ficha.',
    ]);
  });

  it('as páginas seguidas viram uma faixa', () => {
    const um = Array.from({ length: 9 }, (_, i) => i + 1);
    expect([um, [1, 2, 3, 7], [2, 4, 5, 6, 9, 10], [1, 2], [8], [7, 1, 2, 7]].map(paginasFaladas)).toEqual(['1 a 9', '1 a 3 e 7', '2, 4 a 6, 9 e 10', '1 e 2', '8', '1, 2 e 7']);
    expect(conferir('conta_luz', fichaDe(LUZ), { soEstasPaginas: um })[0]).toBe('Li só as páginas 1 a 9 / O que está nas outras não entrou na ficha.');
    expect(conferir('conta_luz', fichaDe(LUZ), { soEstasPaginas: [8] })[0]).toBe('Li só a página 8 / O que está nas outras não entrou na ficha.');
  });
});
