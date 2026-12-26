import {
  anteciparAoBanco,
  diaDeBancoAntes,
  diaValido,
  eventosDaRegra,
  feriadosNacionais,
  lerEventoDaLoja,
  ocorrencias,
  parcelaDoDecimoTerceiro,
  pascoa,
  passarAoBanco,
  quintoDiaUtil,
  semBanco,
  ultimoDiaDeBanco,
} from './calendario-regra';

// A regra fixa do calendário da loja (F2 do plano do perfil do cliente): datas conferidas à mão contra o calendário.
describe('calendário da loja — a regra fixa', () => {
  it('Páscoa (Meeus/Jones/Butcher)', () => {
    expect(pascoa(2024)).toBe('2024-03-31');
    expect(pascoa(2025)).toBe('2025-04-20');
    expect(pascoa(2026)).toBe('2026-04-05');
    expect(pascoa(2027)).toBe('2027-03-28');
  });

  it('feriados por lei, a Paixão e os pontos facultativos (Carnaval e Corpus Christi NÃO são feriado)', () => {
    const f = feriadosNacionais(2026);
    expect(f.map((x) => x.dia)).toEqual([
      '2026-01-01', '2026-04-03', '2026-04-21', '2026-05-01', '2026-09-07', '2026-10-12', '2026-11-02', '2026-11-15', '2026-11-20', '2026-12-25',
    ]);
    expect(f.find((x) => x.dia === '2026-11-20')).toMatchObject({ fonte: 'Lei 14.759/2023', tipo: 'feriado' });
    const ano = eventosDaRegra('2026-01-01', '2026-12-31');
    const ponto = ano.filter((e) => e.tipo === 'ponto_facultativo').map((e) => e.dia);
    expect(ponto).toEqual(['2026-02-16', '2026-02-17', '2026-02-18', '2026-06-04']);
    expect(ano.filter((e) => e.grupo === 'feriado' && e.tipo === 'feriado').map((e) => e.dia)).not.toContain('2026-02-16');
  });

  it('comemorativas de regra fixa', () => {
    const c = Object.fromEntries(eventosDaRegra('2026-01-01', '2026-12-31').filter((e) => e.tipo === 'comemorativa').map((e) => [e.nome, e.dia]));
    expect(c['Dia das Mães']).toBe('2026-05-10');
    expect(c['Dia dos Pais']).toBe('2026-08-09');
    expect(c['Black Friday']).toBe('2026-11-27');
    expect(eventosDaRegra('2025-11-01', '2025-11-30').find((e) => e.nome === 'Black Friday')?.dia).toBe('2025-11-28');
    // Sem lei, a fonte diz que é costume.
    expect(eventosDaRegra('2026-08-01', '2026-08-31').find((e) => e.nome === 'Dia dos Pais')).toMatchObject({ confianca: 'costume' });
  });

  it('5º dia útil: o sábado conta; domingo, feriado e a Paixão não', () => {
    expect(quintoDiaUtil(2026, 11)).toBe('2026-11-07'); // 02/11 (Finados) não conta; 07 é sábado
    expect(quintoDiaUtil(2026, 12)).toBe('2026-12-05');
    expect(quintoDiaUtil(2027, 1)).toBe('2027-01-07'); // 01/01 não conta
    expect(quintoDiaUtil(2026, 4)).toBe('2026-04-07'); // 03/04 (Paixão) não conta
    expect(quintoDiaUtil(2026, 9)).toBe('2026-09-05');
    // O feriado da cidade adia um dia; o que cai num domingo não muda nada.
    expect(quintoDiaUtil(2027, 1, ['2027-01-06'])).toBe('2027-01-08');
    expect(quintoDiaUtil(2027, 1, ['2027-01-03'])).toBe('2027-01-07');
    // O Carnaval não é feriado: conta para o salário, embora o banco não abra.
    expect(quintoDiaUtil(2027, 2)).toBe('2027-02-05');
  });

  it('o dia sem banco: fim de semana, feriado nacional, Carnaval, Corpus Christi e o último dia útil do ano', () => {
    expect(['2026-12-19', '2026-12-20', '2026-12-25', '2026-12-31', '2027-02-08', '2027-02-09', '2027-05-27'].map(semBanco)).toEqual(Array(7).fill(true));
    // A Quarta-feira de Cinzas e o dia 24/12 abrem em horário menor: são dias com banco. O feriado da cidade não entra na régua do país.
    expect(['2026-12-18', '2026-12-24', '2026-12-30', '2027-01-20', '2027-02-10'].map(semBanco)).toEqual(Array(5).fill(false));
    // 31/12/2028 é domingo: o último dia útil do ano, sem atendimento, é a sexta, 29.
    expect([semBanco('2028-12-29'), semBanco('2028-12-28')]).toEqual([true, false]);
  });

  it('o que antecipa, o que passa e o último dia com banco', () => {
    // Domingo: 20/12/2026 e 20/06/2027.
    expect([anteciparAoBanco('2026-12-20'), passarAoBanco('2026-12-20')]).toEqual(['2026-12-18', '2026-12-21']);
    expect([anteciparAoBanco('2027-06-20'), passarAoBanco('2027-06-20')]).toEqual(['2027-06-18', '2027-06-21']);
    // Segunda de Carnaval: quem passa usa a Quarta de Cinzas, quem antecipa não conta com ela.
    expect([anteciparAoBanco('2023-02-20'), passarAoBanco('2023-02-20'), anteciparAoBanco('2023-02-22')]).toEqual(['2023-02-17', '2023-02-22', '2023-02-17']);
    // Corpus Christi numa quinta, dia 20.
    expect([anteciparAoBanco('2030-06-20'), passarAoBanco('2030-06-20')]).toEqual(['2030-06-19', '2030-06-21']);
    // O dia com banco fica onde está; o dia seguro é sempre antes dele.
    expect([anteciparAoBanco('2027-01-20'), passarAoBanco('2027-01-20'), diaDeBancoAntes('2027-01-20')]).toEqual(['2027-01-20', '2027-01-20', '2027-01-19']);
    expect(diaDeBancoAntes('2026-12-28')).toBe('2026-12-24');
    expect(diaDeBancoAntes('2027-01-20', ['2027-01-19'])).toBe('2027-01-18');
    expect([ultimoDiaDeBanco(2026, 12), ultimoDiaDeBanco(2028, 12), ultimoDiaDeBanco(2027, 1), ultimoDiaDeBanco(2028, 2)]).toEqual([
      '2026-12-30', '2028-12-28', '2027-01-29', '2028-02-25',
    ]);
  });

  it('as parcelas do 13º: até o último dia com banco antes de 30/11 e de 20/12, também no calendário', () => {
    expect([parcelaDoDecimoTerceiro(2026, 1), parcelaDoDecimoTerceiro(2024, 1)]).toEqual(['2026-11-30', '2024-11-29']);
    expect([parcelaDoDecimoTerceiro(2026, 2), parcelaDoDecimoTerceiro(2026, 2, ['2026-12-18'])]).toEqual(['2026-12-18', '2026-12-17']);
    const dinheiro = (feriados?: string[]) => eventosDaRegra('2026-12-01', '2027-01-15', feriados).filter((e) => e.tipo === 'dinheiro').map((e) => `${e.dia} ${e.nome}`);
    expect(dinheiro()).toEqual([
      '2026-12-05 Salário: 5º dia útil', '2026-12-18 13º salário — prazo da 2ª parcela', '2026-12-20 Vale (adiantamento) do dia 20', '2027-01-07 Salário: 5º dia útil',
    ]);
    // Com o feriado da cidade, o salário e o 13º mudam; o vale é costume e fica no dia 20.
    expect(dinheiro(['2026-12-04', '2026-12-18', '2027-01-06'])).toEqual([
      '2026-12-07 Salário: 5º dia útil', '2026-12-17 13º salário — prazo da 2ª parcela', '2026-12-20 Vale (adiantamento) do dia 20', '2027-01-08 Salário: 5º dia útil',
    ]);
  });

  it('o 13º, o vale do dia 20 (costume) e a ordem por dia', () => {
    const nov = eventosDaRegra('2026-11-15', '2026-11-30');
    expect(nov.map((e) => `${e.dia} ${e.tipo}`)).toEqual([
      '2026-11-15 feriado',
      '2026-11-20 feriado',
      '2026-11-20 dinheiro',
      '2026-11-27 comemorativa',
      '2026-11-30 dinheiro',
    ]);
    expect(nov.find((e) => e.nome.startsWith('Vale'))).toMatchObject({ confianca: 'costume' });
    // 20/12/2026 é domingo: o 13º é pago pelo banco até a sexta; o vale fica no dia do costume.
    expect(eventosDaRegra('2026-12-20', '2026-12-20').map((e) => e.nome)).toEqual(['Vale (adiantamento) do dia 20']);
    expect(eventosDaRegra('2026-12-18', '2026-12-18').map((e) => e.nome)).toEqual(['13º salário — prazo da 2ª parcela']);
    // A chave é estável: o mesmo evento no mesmo ano dá sempre a mesma.
    expect(eventosDaRegra('2026-11-20', '2026-11-20')[0].chave).toBe('regra:feriado:consciencia-negra:2026');
  });

  it('as ocorrências do evento da loja: uma vez, toda semana desde o dia, todo ano (29/02 só no bissexto)', () => {
    expect(ocorrencias('2026-11-28', 'nao', '2026-11-20', '2026-12-31')).toEqual(['2026-11-28']);
    expect(ocorrencias('2026-10-01', 'nao', '2026-11-20', '2026-12-31')).toEqual([]);
    expect(ocorrencias('2026-11-26', 'semana', '2026-11-20', '2026-12-10')).toEqual(['2026-11-26', '2026-12-03', '2026-12-10']);
    expect(ocorrencias('2026-10-01', 'semana', '2026-11-20', '2026-12-04')).toEqual(['2026-11-26', '2026-12-03']); // quinta
    expect(ocorrencias('2026-12-10', 'semana', '2026-11-20', '2026-12-04')).toEqual([]);
    expect(ocorrencias('2020-01-20', 'ano', '2026-01-01', '2027-12-31')).toEqual(['2026-01-20', '2027-01-20']);
    expect(ocorrencias('2024-02-29', 'ano', '2025-01-01', '2028-12-31')).toEqual(['2028-02-29']);
    expect(ocorrencias('2027-01-20', 'ano', '2026-01-01', '2027-12-31')).toEqual(['2027-01-20']);
  });

  it('confere o evento da loja e recusa o que não serve', () => {
    expect(lerEventoDaLoja({ nome: '  Show  no estádio ', tipo: 'show', dia: '2026-12-05', hora: '21:30', repete: 'nao' })).toEqual({
      nome: 'Show no estádio', tipo: 'show', dia: '2026-12-05', hora: '21:30', repete: 'nao',
    });
    expect(lerEventoDaLoja({ nome: 'São Sebastião', tipo: 'feriado_municipal', dia: '2027-01-20', repete: 'ano' }).hora).toBeNull();
    expect(() => lerEventoDaLoja({ nome: 'x', tipo: 'show', dia: '2026-12-05' })).toThrow(/nome/);
    expect(() => lerEventoDaLoja({ nome: 'Show', tipo: 'jogo', dia: '2026-12-05' })).toThrow(/tipo/);
    expect(() => lerEventoDaLoja({ nome: 'Show', tipo: 'show', dia: '2026-02-30' })).toThrow(/dia/);
    expect(() => lerEventoDaLoja({ nome: 'Show', tipo: 'show', dia: '2026-12-05', hora: '25:00' })).toThrow(/Hora/);
    expect(() => lerEventoDaLoja({ nome: 'Show', tipo: 'show', dia: '2026-12-05', repete: 'mes' })).toThrow(/repete/);
    expect(diaValido('2028-02-29')).toBe(true);
    expect(diaValido('2027-02-29')).toBe(false);
  });
});
