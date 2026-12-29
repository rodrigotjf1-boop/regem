import { avisosDaPagina, comporMes, faixaAntesDeMandar, paraAGerencia, partesNaFrase, porque, quantasFaltam, type Fatos } from './pacote.composicao';
import type { Composta, Secao } from './pacote.fatos';
import { PARTE, partesDe, partesDoMes, PARTES, O_QUE_VAI_DE_FABRICA, type ParteId } from './pacote.partes';
import { CENTRO, DEZEMBRO, doGerente, doPresidente, FATOS, FATOS_DO_CENTRO, NORTE } from './pacote.exemplo.teste-spec';

const TODAS = comporMes(PARTES, FATOS, doPresidente);
const parte = (id: ParteId, L: Composta[] = TODAS): Composta => L.find((p) => p.id === id)!;
const linhasDe = (s: Secao | undefined): unknown[] => (s?.linhas ?? []).map((l) => [l.rotulo, l.valor ?? l.centavos ?? l.marca?.texto ?? null, l.detalhe]);
const secaoDe = (id: ParteId, titulo: string): Secao | undefined => parte(id).secoes.find((s) => s.titulo === titulo);

describe('o dezembro do protótipo', () => {
  it('as duas linhas de "O que vai", parte por parte', () =>
    expect(TODAS.map((p) => [p.id, ...p.vai])).toEqual([
      ['emitidas', '8.403 autorizadas', '38 canceladas'],
      ['compra', '64 notas, R$ 71.204,88', '5 cupons de atacarejo, por foto'],
      ['vendas', 'R$ 343.681,70', 'Por loja, canal e forma de pagamento'],
      ['bebida', '14 produtos, R$ 21.480,30', 'Com o código fiscal de cada um'],
      ['estoque', '399 itens, R$ 33.074,45', 'As duas lojas'],
      ['areceber', 'R$ 42.851,70', 'O que não tinha caído até 31/12'],
      ['extrato', '2 contas, no formato do banco', 'Com o que já foi conferido'],
      ['ponto', '14 pessoas', 'Horas extras, noturnas, faltas e atrasos'],
      ['gorjeta', 'R$ 9.318,20', 'A parte de cada pessoa'],
      ['equipe', '5 mudanças', 'Quem entrou, saiu e se afastou'],
      ['jornada', '13 pessoas', 'Horas por semana e as duas folgas'],
    ]));

  it('faltam as quatro coisas do desenho, com o caminho de quem resolve', () => {
    expect(TODAS.filter((p) => p.faltas.length).map((p) => [p.id, porque(p.faltas), p.faltas[0].onde?.texto])).toEqual([
      ['extrato', 'Loja Norte: faltam 30 e 31/12', 'Financeiro › Banco e repasses'],
      ['ponto', 'Helena: sem a saída em 14 e 21/12', 'Pessoas › Gerenciamento de ponto'],
      ['gorjeta', 'Loja Centro: dezembro ainda não foi fechado', 'Pessoas › Prazos e sindicato'],
      ['equipe', 'Carla: o dia da volta', 'Cadastros › Colaboradores'],
    ]);
    expect(quantasFaltam(TODAS)).toBe(4);
  });

  it('a gaveta das notas emitidas e a das vendas', () => {
    expect(linhasDe(secaoDe('emitidas', 'A conta'))).toEqual([
      ['Vendas no Regem', '8.416', null], ['Com nota autorizada', '8.403', null], ['Sem nota', '13 vendas, R$ 547,80', null], ['Notas canceladas', '38', null],
      ['Loja Centro', '4.736 autorizadas', null], ['Loja Norte', '3.667 autorizadas', null],
    ]);
    expect(linhasDe(secaoDe('vendas', 'Por loja'))).toEqual([['Loja Centro', 19446710, '4.745 vendas'], ['Loja Norte', 14921460, '3.671 vendas'], ['Total', 34368170, null]]);
    expect(linhasDe(secaoDe('vendas', 'Por forma de pagamento'))).toEqual([
      ['Dinheiro', 2418460, null], ['Pix', 6830225, null], ['Cartão de crédito', 7394480, null], ['Cartão de débito', 3915245, null], ['Vale', 1380900, null],
      ['Pago no iFood', 10221350, null], ['Pago na 99', 2207510, null], ['Total', 34368170, null],
    ]);
    expect(linhasDe(secaoDe('vendas', 'Fora do total'))).toEqual([
      ['Cancelamentos', '41 vendas, R$ 1.932,40', null], ['Descontos dados', 641890, null], ['Taxa de serviço', 931820, 'Até dezembro, ela entra na conta do Simples'],
    ]);
  });

  it('a da bebida, a da contagem e a do que não caiu', () => {
    expect(linhasDe(secaoDe('bebida', 'Os maiores'))).toEqual([
      ['Refrigerante em lata', 984020, '2202.10.00'], ['Cerveja long neck', 691560, '2203.00.00'], ['Chá e energético', 231040, '2202.99.00'], ['Refrigerante de 600 ml', 162410, '2202.10.00'],
      ['Outros 10 produtos', 79000, 'Todos na planilha'], ['Total', 2148030, '14 produtos'],
    ]);
    expect(linhasDe(secaoDe('estoque', 'A contagem'))).toEqual([
      ['Loja Centro', 1820435, 'Contada em sábado, 02/01, 212 itens'], ['Loja Norte', 1487010, 'Contada em domingo, 03/01, 187 itens'], ['Total', 3307445, '399 itens, pelo custo médio'],
    ]);
    expect(linhasDe(secaoDe('areceber', 'O que faltava cair')).slice(-2)).toEqual([['Vale', 330610, 'As operadoras pagam em janeiro'], ['Total', 4285170, null]]);
  });

  it('a do extrato, a do ponto e a da equipe', () => {
    expect(linhasDe(secaoDe('extrato', 'As contas'))).toEqual([['Loja Centro', 'Completo', 'Até 31/12, 342 movimentos'], ['Loja Norte', 'Faltam 2 dias', 'Até 29/12, 287 movimentos']]);
    expect(secaoDe('extrato', 'O que não vai')?.texto).toBe('O que você marcou como "não é da loja" fica de fora. O pacote diz quantos movimentos saíram: 6.');
    expect(linhasDe(secaoDe('ponto', 'O que falta'))).toEqual([['Helena Castro', 'Sem saída', 'Segunda, 14/12. Entrou às 14:02'], ['Helena Castro', 'Sem saída', 'Segunda, 21/12. Entrou às 13:58']]);
    expect(linhasDe(secaoDe('ponto', 'O mês'))).toEqual([['Horas extras', '31 h 20 min', null], ['Horas da noite', '96 h 10 min', null], ['Faltas', '2', null], ['Atrasos', '9', null]]);
    expect(linhasDe(secaoDe('equipe', 'Em dezembro'))).toEqual([
      ['Paula Ferraz, Loja Norte', 'Entrou em 07/12/2026', 'Atendente, CLT, em experiência'], ['Igor Martins, Loja Centro', 'Saiu em 22/12/2026', 'Cozinheiro. A rescisão foi paga em 30/12/2026'],
      ['Ana Souza, Loja Centro', 'Experiência renovada', 'Vai até 14/02/2027'], ['Fábio Lima, Loja Norte', 'Afastado por 4 dias', 'De 15/12 a 18/12'], ['Carla Dias, Loja Centro', 'Afastada desde 29/12', 'Falta o dia da volta'],
    ]);
    expect(linhasDe(secaoDe('jornada', 'O que vai'))[2]).toEqual(['Até quando', 'sexta, 15/01', 'O prazo do eSocial']);
  });

  it('os 17 arquivos, 11 do fiscal e 6 da folha, com o nome de cada loja', () => {
    const doLado = (lado: 'fiscal' | 'folha'): string[] => TODAS.filter((p) => PARTE[p.id].lado === lado).flatMap((p) => p.arquivos.map((a) => a.nome));
    // A gorjeta de dezembro ainda não foi dividida: o arquivo dela só existe com as pessoas.
    const comGorjeta = { ...FATOS, gorjeta: { ligada: true, fatos: { taxaDeServico: 931820, fechada: true, onde: null, pessoas: [{ id: 'a', nome: 'Ana', loja: CENTRO, centavos: 1 }], porLoja: [], abertas: [], semLoja: 0 } } } as Fatos;
    expect(doLado('fiscal')).toEqual([
      'notas-emitidas-centro.zip', 'notas-emitidas-norte.zip', 'relacao-das-notas.xlsx', 'notas-de-compra.zip', 'cupons-do-atacarejo.pdf', 'vendas-de-dezembro.xlsx',
      'bebida-de-revenda.xlsx', 'contagem-31-12.xlsx', 'a-receber-em-31-12.xlsx', 'extrato-centro.ofx', 'extrato-norte.ofx',
    ]);
    expect([...doLado('folha'), ...parte('gorjeta', comporMes(['gorjeta'], comGorjeta, doPresidente)).arquivos.map((a) => a.nome)].sort()).toEqual([
      'gorjeta-por-pessoa.xlsx', 'horas-e-faltas.xlsx', 'jornada-nova.xlsx', 'mudancas-da-equipe.xlsx', 'ponto-centro.pdf', 'ponto-norte.pdf',
    ]);
    expect(parte('emitidas').arquivos[0].detalhe).toBe('4.758 arquivos oficiais, Loja Centro');
  });

  it('cada linha que se compara tem uma chave só, e nenhuma traz o nome da pessoa', () => {
    for (const p of TODAS) expect(new Set(p.linhas.map((l) => l.c)).size).toBe(p.linhas.length);
    const daFolha = JSON.stringify(TODAS.filter((p) => PARTE[p.id].lado === 'folha').map((p) => p.linhas));
    expect(daFolha).not.toMatch(/Helena|Igor|Carla|Paula|Ferraz|Castro/);
  });
});

describe('o que o gerente vê', () => {
  const dele = comporMes(PARTES.filter((p) => PARTE[p].gerente), FATOS_DO_CENTRO, doGerente);
  it('as quatro partes da loja dele, sem valor nenhum', () => {
    expect(dele.map((p) => [p.id, ...p.vai])).toEqual([
      ['estoque', '212 itens contados', 'Contada em sábado, 02/01'],
      ['ponto', '8 pessoas', 'Horas extras, noturnas, faltas e atrasos'],
      ['equipe', '3 mudanças', 'Quem entrou, saiu e se afastou'],
      ['jornada', '7 pessoas', 'Horas por semana e as duas folgas'],
    ]);
    const tela = JSON.stringify(dele.map(({ linhas: _fora, ...p }) => p));
    expect(tela).not.toMatch(/R\$|Loja Norte|"centavos":\d/);
    expect(linhasDe(parte('ponto', dele).secoes[1])).toEqual([['Horas extras', '18 h 40 min', null], ['Horas da noite', '58 h 15 min', null], ['Faltas', '1', null], ['Atrasos', '5', null]]);
  });
  it('a faixa dele e a do presidente', () => {
    expect(faixaAntesDeMandar(dele, doGerente, true)).toMatchObject({ tom: 'ouro', titulo: 'Faltam 2 coisas da Loja Centro' });
    const semFalta = dele.map((p) => ({ ...p, faltas: [] }));
    expect(faixaAntesDeMandar(semFalta, doGerente, true)).toEqual({ tom: 'ok', titulo: 'A Loja Centro está em dia', texto: 'O envio é do presidente.', lista: [] });
    expect(faixaAntesDeMandar(TODAS, doPresidente, false)).toMatchObject({
      titulo: 'Faltam 4 coisas para dezembro fechar',
      lista: [{ parte: 'extrato', nome: 'Extrato do banco', texto: 'Loja Norte: faltam 30 e 31/12' }, { parte: 'ponto' }, { parte: 'gorjeta' }, { parte: 'equipe' }],
    });
    const completo = TODAS.map((p) => ({ ...p, faltas: [] }));
    expect(faixaAntesDeMandar(completo, doPresidente, false)).toMatchObject({ titulo: 'Dezembro está completo', texto: 'Confira a soma e mande com o PIN. A folha fecha no governo em sexta, 15/01.' });
    // Passada a data, não se fala mais dela.
    expect(faixaAntesDeMandar(completo, { ...doPresidente, hoje: '2027-01-16' }, false).texto).toBe('Confira a soma e mande com o PIN.');
  });
  it('à gerência vai só o que é dela: o extrato e a gorjeta ficam com o presidente', () => {
    expect(paraAGerencia(TODAS, CENTRO.id).map((f) => f.texto)).toEqual(['Helena: sem a saída em 14 e 21/12', 'Carla: o dia da volta']);
    expect(paraAGerencia(TODAS, NORTE.id)).toEqual([]);
  });
});

describe('o que falta em cada parte', () => {
  const com = <P extends ParteId>(id: P, fatos: Partial<Extract<Fatos[P], { ligada: true }>['fatos']>): Composta =>
    comporMes([id], { [id]: { ligada: true, fatos: { ...(FATOS[id] as Extract<Fatos[P], { ligada: true }>).fatos, ...fatos } } } as Partial<Fatos>, doPresidente)[0];
  const textos = (p: Composta): string[] => p.faltas.map((f) => f.texto);

  it('notas sem a resposta da SEFAZ; a venda sem nota não é falta, vai como está', () => {
    const [centro, norte] = FATOS.emitidas.ligada ? FATOS.emitidas.fatos.porLoja : [];
    expect(textos(com('emitidas', { porLoja: [{ ...centro, esperando: 3 }, norte] }))).toEqual(['Loja Centro: 3 notas sem a resposta da SEFAZ']);
    expect(parte('emitidas').faltas).toEqual([]);
  });
  it('compra só com o resumo e busca parada', () => {
    const [centro, norte] = FATOS.compra.ligada ? FATOS.compra.fatos.porLoja : [];
    expect(textos(com('compra', { porLoja: [{ ...centro, soResumo: 1 }, { ...norte, parada: 'a busca na SEFAZ não respondeu desde 28/12' }] }))).toEqual([
      'Loja Centro: 1 nota só com o resumo, sem o arquivo inteiro', 'Loja Norte: a busca na SEFAZ não respondeu desde 28/12',
    ]);
  });
  it('conta aberta do mês', () => {
    const [centro, norte] = FATOS.vendas.ligada ? FATOS.vendas.fatos.porLoja : [];
    expect(textos(com('vendas', { porLoja: [{ ...centro, abertas: 2 }, { ...norte, abertas: 1 }] }))).toEqual(['Loja Centro: 2 contas de dezembro ainda abertas', 'Loja Norte: 1 conta de dezembro ainda aberta']);
  });
  it('contagem não feita (antes e depois de 05/01), item sem contar e item abaixo de zero', () => {
    const [centro, norte] = FATOS.estoque.ligada ? FATOS.estoque.fatos.porLoja : [];
    const semContagem = { porLoja: [centro, { ...norte, itens: [] }] };
    expect(textos(com('estoque', semContagem))).toEqual(['Loja Norte: a contagem ainda não foi feita. Ela vale até 05/01']);
    const depois = comporMes(['estoque'], { estoque: { ligada: true, fatos: { ultimoDia: '2026-12-31', contaAte: '2027-01-05', ...semContagem } } }, { ...doPresidente, hoje: '2027-01-06' })[0];
    expect(textos(depois)).toEqual(['Loja Norte: ninguém contou até 05/01']);
    const negativo = { ...centro.itens[0], quantidade: -1, centavos: null };
    expect(textos(com('estoque', { porLoja: [{ ...centro, itens: [negativo], semContar: 12 }, norte] }))).toEqual([
      'Loja Centro: 12 itens com saldo ficaram sem contar', 'Loja Centro: 1 item deu menos que zero na virada',
    ]);
    // Nenhuma loja contou: não há planilha, e o "O que vai" diz.
    const nada = com('estoque', { porLoja: [{ ...centro, itens: [] }, { ...norte, itens: [] }] });
    expect([nada.vai, nada.arquivos, nada.faltas.length]).toEqual([['Ainda não contada', 'A contagem vale até 05/01'], [], 2]);
  });
  it('extrato nunca importado, um dia só faltando e o mês da conciliação', () => {
    const [centro, norte] = FATOS.extrato.ligada ? FATOS.extrato.fatos.contas : [];
    const p = com('extrato', { contas: [{ ...centro, ate: null, faltam: ['2026-12-01'], movimentos: 0 }, { ...norte, faltam: ['2026-12-31'] }], conciliacao: { fechada: false } });
    expect(textos(p)).toEqual(['Loja Centro: o extrato de dezembro não foi importado', 'Loja Norte: falta 31/12']);
    expect(p.arquivos.map((a) => a.nome)).toEqual(['extrato-norte.ofx']);
    expect(p.secoes.find((s) => s.titulo === 'A conciliação')).toMatchObject({ linhas: [{ rotulo: 'Dezembro', marca: { texto: 'Ainda não fechada' } }] });
    // Duas contas na mesma loja: os últimos números separam os arquivos.
    expect(com('extrato', { contas: [centro, { ...norte, lojaId: 'centro' }, { ...norte, id: 'c3', final: null, lojaId: null }] }).arquivos.map((a) => a.nome)).toEqual(['extrato-centro-1010.ofx', 'extrato-centro-2020.ofx', 'extrato-empresa.ofx']);
  });
  it('ponto: os dias do mesmo problema juntos, e cada problema dito', () => {
    const [helena] = FATOS.ponto.ligada ? FATOS.ponto.fatos.pessoas : [];
    const p = com('ponto', { pessoas: [{ ...helena, incompletos: [...helena.incompletos, { dia: '2026-12-03', falta: 'intervalo', detalhe: null }] }] });
    expect(textos(p)).toEqual(['Helena: sem a saída em 14 e 21/12 e com o intervalo pela metade em 03/12']);
  });
  it('jornada: poucas pessoas pelo nome, muitas pela loja', () => {
    const L = FATOS.jornada.ligada ? FATOS.jornada.fatos.pessoas : [];
    const sem = (n: number) => com('jornada', { pessoas: L.map((x, i) => (i < n ? { ...x, horasPorSemana: null, falta: 'jornada' as const } : x)) });
    expect(textos(sem(1))).toEqual(['Helena: a jornada não está no cadastro']);
    expect(textos(sem(9))).toEqual(['Loja Centro: 7 pessoas sem a jornada no cadastro', 'Loja Norte: 2 pessoas sem a jornada no cadastro']);
  });
  describe('gorjeta', () => {
    const FECHOU = { loja: CENTRO, regra: 'Horas × pontos da função, da convenção', total: 600000, fica: 60000, dividido: 540000, pessoas: 2, dia: '2027-01-04', por: 'Paula Presidente' };
    const PESSOAS = [{ id: 'ana', nome: 'Ana Souza', loja: CENTRO, centavos: 300000 }, { id: 'igor', nome: 'Igor Martins', loja: CENTRO, centavos: 240000 }];
    const daSecao = (p: Composta, titulo: string): Secao | undefined => p.secoes.find((s) => s.titulo === titulo);
    /** Numa empresa que só tem a Loja Centro. */
    const deUmaLoja = (fatos: object): Composta =>
      comporMes(['gorjeta'], { gorjeta: { ligada: true, fatos: { ...(FATOS.gorjeta as { fatos: object }).fatos, ...fatos } } } as Partial<Fatos>, { ...doPresidente, lojas: [CENTRO] })[0];

    it('o que falta sai loja por loja, com o caminho e o que fazer', () => {
      const onde = { texto: 'Pessoas › Prazos e sindicato', rota: '/pessoas/prazos' };
      const p = com('gorjeta', { abertas: [{ loja: CENTRO, falta: 'regra' }, { loja: NORTE, falta: 'fechar' }] });
      expect(p.faltas).toEqual([
        { chave: 'gorjeta|regra|centro', lojaId: 'centro', onde, texto: 'Loja Centro: falta dizer como a gorjeta se divide' },
        { chave: 'gorjeta|fechar|norte', lojaId: 'norte', onde, texto: 'Loja Norte: dezembro ainda não foi fechado' },
      ]);
      expect([p.acao, p.arquivos]).toEqual([{ texto: 'Fechar a gorjeta', onde }, []]);
      expect(com('gorjeta', { abertas: [{ loja: CENTRO, falta: 'regra' }] }).acao).toEqual({ texto: 'Dizer a regra da gorjeta', onde });
      expect(textos(deUmaLoja({}))).toEqual(['Dezembro ainda não foi fechado']);
    });

    it('uma loja fechada e a outra não: a conta de uma, o que falta na outra, e a parte de quem já tem', () => {
      const p = com('gorjeta', { porLoja: [FECHOU], pessoas: PESSOAS, abertas: [{ loja: NORTE, falta: 'fechar' }] });
      expect(linhasDe(daSecao(p, 'A conta'))).toEqual([['Taxa de serviço de dezembro', 931820, null], ['Fica na loja, para os encargos', 60000, null], ['A divisão', 'Ainda não fechada', null]]);
      expect(linhasDe(daSecao(p, 'Para a equipe de cada loja'))).toEqual([
        ['Loja Centro', 540000, 'Horas × pontos da função, da convenção. Fechada em 04/01/2027, por Paula Presidente'], ['Loja Norte', 'Ainda não fechada', null],
      ]);
      expect([p.arquivos.map((a) => a.nome), p.linhas.map((l) => [l.c, l.n?.centavos])]).toEqual([['gorjeta-por-pessoa.xlsx'], [['taxa', 931820], ['ana', 300000], ['igor', 240000]]]);
    });

    it('fechada: nada falta, e na empresa de uma loja só o nome dela não aparece', () => {
      const p = deUmaLoja({ taxaDeServico: 600000, fechada: true, porLoja: [FECHOU], pessoas: PESSOAS, abertas: [] });
      expect([p.vai, p.faltas, p.acao, p.secoes.map((s) => s.titulo)]).toEqual([['R$ 6.000,00', 'A parte de cada pessoa'], [], null, ['A conta', 'O que vai']]);
      expect(linhasDe(daSecao(p, 'A conta')).at(-1)).toEqual(['A divisão', 'Fechada', 'Horas × pontos da função, da convenção. Fechada em 04/01/2027, por Paula Presidente']);
    });

    it('a taxa das contas sem loja se diz, e o mês sem taxa também: nenhuma das duas é coisa a fazer', () => {
      const p = com('gorjeta', { fechada: true, abertas: [], porLoja: [FECHOU], pessoas: PESSOAS, semLoja: 1000 });
      expect([p.faltas, daSecao(p, 'O que vai')?.texto]).toEqual([[], [
        'A parte de cada pessoa e a regra usada. A contabilidade põe no contracheque.', 'R$ 10,00 entraram em contas sem a loja gravada, e não estão na parte de ninguém.',
      ].join(' ')]);
      const nada = com('gorjeta', { taxaDeServico: 0, fechada: true, abertas: [] });
      expect([nada.vai, nada.faltas, nada.arquivos, nada.acao]).toEqual([['Sem taxa de serviço', 'Nenhuma conta de dezembro teve'], [], [], null]);
      expect(linhasDe(daSecao(nada, 'A conta'))).toEqual([['Taxa de serviço de dezembro', 0, null]]);
    });
  });
  it('a parte que ainda não está ligada não é falta: vai dita, sem arquivo', () => {
    const [p] = comporMes(['gorjeta'], { gorjeta: { ligada: false, porque: 'A divisão da gorjeta ainda não está no Regem', onde: null } }, doPresidente);
    expect(p).toMatchObject({ ligada: false, vai: ['Ainda não ligada', 'A divisão da gorjeta ainda não está no Regem'], faltas: [], arquivos: [], linhas: [], acao: null });
  });
});

describe('a página de cada pessoa do escritório', () => {
  it('as partes dela numa frase', () => {
    const doMes = partesDoMes(DEZEMBRO, O_QUE_VAI_DE_FABRICA);
    expect(partesNaFrase(partesDe('folha', doMes))).toBe('ponto do mês, gorjeta, mudanças da equipe e jornada nova');
    expect(partesNaFrase(partesDe('fiscal', doMes))).toBe('notas emitidas, notas de compra, vendas do mês, bebida de revenda, contagem de 31/12, vendido e não recebido e extrato do banco');
  });
  it('os avisos são só do lado dela, e do afastamento só as datas', () => {
    const fiscal = avisosDaPagina(FATOS, 'fiscal', doPresidente);
    expect(fiscal).toEqual([
      '13 vendas ficaram sem nota, R$ 547,80. Estão na relação das notas.', '5 compras do atacarejo são cupom, por foto.',
      'A contagem foi feita de 02/01 a 03/01, e já desconta o que entrou e saiu depois da virada.', 'O que não caiu até 31/12 só interessa no regime de caixa.',
    ]);
    const folha = avisosDaPagina(FATOS, 'folha', doPresidente);
    expect(folha).toEqual([
      'Igor: saiu em 22/12/2026. Cozinheiro. A rescisão foi paga em 30/12/2026.', 'Fábio: afastado por 4 dias. De 15/12 a 18/12. O motivo não passa por aqui.',
      'Carla: afastada desde 29/12. O motivo não passa por aqui.', 'Empréstimo consignado: confira no portal do governo quem tem.',
    ]);
    expect(fiscal.join(' ')).not.toMatch(/Igor|Carla|Fábio/);
    expect(avisosDaPagina(FATOS, 'tudo', doPresidente)).toEqual([...fiscal, ...folha]);
  });
});
