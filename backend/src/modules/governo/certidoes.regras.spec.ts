import { conferirValidade, contaDaCertidao, faixaDaCertidao, fichaDaCertidao, fraseDoPedido, ordemDaCertidao, pedeAPessoa, situacaoDoQueDepende, type EstadoDaCertidao, type ParaAFrase } from './certidoes.regras';
import { expedienteAntes, expedienteAte, proximaSegunda, somarExpedientes, temExpediente } from './governo.dias';

// As contas das certidões, com os dias do protótipo (`mockups/regem-certidoes-e-caixas.html`): hoje é quarta, 23/12/2026.
const HOJE = '2026-12-23';
const FOLGAS = { longa: 30, curta: 5 };
const base: EstadoDaCertidao = { documento: null, pendencia: false, modo: 'sempre', dependeAte: null, andamentoAte: null };
const conta = (c: Partial<EstadoDaCertidao>, hoje = HOJE, folgas = FOLGAS) => contaDaCertidao({ ...base, ...c }, folgas, hoje);

describe('os dias em que o órgão abre', () => {
  it('sábado, domingo e feriado nacional ficam de fora; 24 e 31 de dezembro contam', () => {
    expect(['2026-12-24', '2026-12-31', '2026-12-28'].map(temExpediente)).toEqual([true, true, true]);
    expect(['2026-12-25', '2026-12-26', '2026-12-27', '2027-01-01', '2026-11-20'].map(temExpediente)).toEqual([false, false, false, false, false]);
  });

  it('anda para trás e para a frente pulando o que não abre', () => {
    expect(expedienteAte('2027-01-17')).toBe('2027-01-15'); // domingo → sexta
    expect(expedienteAte('2027-01-15')).toBe('2027-01-15');
    expect(expedienteAntes('2026-12-28')).toBe('2026-12-24'); // segunda → passa pelo Natal
    expect(somarExpedientes('2026-12-23', 3)).toBe('2026-12-29'); // 24, 28 e 29
    expect(proximaSegunda('2026-12-14')).toBe('2026-12-21'); // de segunda a segunda
    expect(proximaSegunda('2026-12-27')).toBe('2026-12-28');
  });
});

describe('até quando vale', () => {
  it('a federal e a trabalhista valem 180 dias; a do FGTS, 30; sem a data escrita, a conta', () => {
    expect(conferirValidade('federal', '2026-07-10', null, HOJE)).toEqual({ ok: true, valeAte: '2027-01-06' });
    expect(conferirValidade('trabalhista', '2026-08-20', null, HOJE)).toEqual({ ok: true, valeAte: '2027-02-16' });
    expect(conferirValidade('fgts', '2026-11-12', null, HOJE)).toEqual({ ok: true, valeAte: '2026-12-12' });
  });

  it('vale a data ESCRITA: o órgão pode contar o dia da emissão ou não', () => {
    expect(conferirValidade('fgts', '2026-11-12', '2026-12-11', HOJE)).toEqual({ ok: true, valeAte: '2026-12-11' });
    expect(conferirValidade('estado', '2026-06-22', '2026-12-20', HOJE)).toEqual({ ok: true, valeAte: '2026-12-20' });
  });

  it('a data que não bate é recusada, com a conta na frase', () => {
    const r = conferirValidade('federal', '2026-07-10', '2027-07-10', HOJE);
    expect(r).toEqual({
      ok: false,
      code: 'VALIDADE_NAO_BATE',
      message: 'Esta certidão vale 180 dias. Tirada em 10/07/2026, iria até 06/01/2027, e a data informada é 10/07/2027. Confira as duas no PDF.',
    });
    expect(conferirValidade('fgts', '2026-11-12', '2026-12-15', HOJE)).toMatchObject({ ok: false, code: 'VALIDADE_NAO_BATE' });
    expect(conferirValidade('estado', '2026-06-22', '2026-06-21', HOJE)).toMatchObject({ ok: false, code: 'VALIDADE_NAO_BATE' });
    expect(conferirValidade('cidade', '2026-06-22', '2037-06-22', HOJE)).toMatchObject({ ok: false, code: 'VALIDADE_NAO_BATE' });
  });

  it('a do estado e a da cidade não têm prazo nacional: sem a data escrita, pede; e ninguém emite no futuro', () => {
    expect(conferirValidade('estado', '2026-06-22', null, HOJE)).toMatchObject({ ok: false, code: 'FALTA_A_VALIDADE' });
    expect(conferirValidade('cidade', '2026-06-22', null, HOJE)).toMatchObject({ ok: false, code: 'FALTA_A_VALIDADE' });
    expect(conferirValidade('federal', '2026-12-24', null, HOJE)).toMatchObject({ ok: false, code: 'EMISSAO_FUTURA' });
  });
});

describe('o último dia seguro e a situação', () => {
  const federal = { emitidaEm: '2026-07-10', valeAte: '2027-01-06' };
  const trabalhista = { emitidaEm: '2026-08-20', valeAte: '2027-02-16' };
  const fgts = { emitidaEm: '2026-11-12', valeAte: '2026-12-12' };

  it('os casos do protótipo', () => {
    expect(conta({ documento: federal })).toEqual({ situacao: 'passou', modo: 'sempre', folgaDias: 30, diaSeguro: '2026-12-07', recuou: false });
    expect(conta({ documento: trabalhista })).toEqual({ situacao: 'chegando', modo: 'sempre', folgaDias: 30, diaSeguro: '2027-01-15', recuou: true });
    expect(conta({ documento: fgts, pendencia: true })).toMatchObject({ situacao: 'pendencia', folgaDias: 5, diaSeguro: '2026-12-07' });
    expect(conta({ documento: { emitidaEm: '2026-06-22', valeAte: '2026-12-20' }, andamentoAte: '2026-12-28' }).situacao).toBe('andamento');
    expect(conta({ documento: { emitidaEm: '2026-04-03', valeAte: '2026-09-30' }, modo: 'pedir' }).situacao).toBe('pedir');
    expect(conta({ documento: { emitidaEm: '2026-11-02', valeAte: '2027-05-01' } })).toMatchObject({ situacao: 'em_dia', diaSeguro: '2027-04-01' });
    expect(conta({}).situacao).toBe('faltando');
  });

  it('a vencida: no próprio dia da validade ela ainda vale', () => {
    expect(conta({ documento: federal }, '2027-01-06').situacao).toBe('passou');
    expect(conta({ documento: federal }, '2027-01-07').situacao).toBe('vencido');
  });

  it('a que vale só 30 dias chega uma semana antes; a longa, um mês', () => {
    // Emitida em 01/12, vale até 31/12: o dia seguro é 24/12 (26 é sábado e 25, Natal).
    const curta = { emitidaEm: '2026-12-01', valeAte: '2026-12-31' };
    expect(conta({ documento: curta }, '2026-12-16')).toMatchObject({ situacao: 'em_dia', diaSeguro: '2026-12-24', recuou: true });
    expect(conta({ documento: curta }, '2026-12-17').situacao).toBe('chegando');
    expect(conta({ documento: trabalhista }, '2026-12-15').situacao).toBe('em_dia');
    expect(conta({ documento: trabalhista }, '2026-12-16').situacao).toBe('chegando');
  });

  it('a folga dos ajustes muda o dia seguro de cada uma', () => {
    expect(conta({ documento: federal }, HOJE, { longa: 15, curta: 5 })).toMatchObject({ diaSeguro: '2026-12-22', folgaDias: 15 });
    expect(conta({ documento: fgts }, HOJE, { longa: 30, curta: 3 })).toMatchObject({ diaSeguro: '2026-12-09', folgaDias: 3 });
  });

  it('enquanto alguém depende dela, fica sempre em dia, mesmo a de "só quando pedirem" (CG-13)', () => {
    const c = { documento: fgts, modo: 'pedir' as const };
    expect(conta(c)).toMatchObject({ situacao: 'pedir', modo: 'pedir' });
    expect(conta({ ...c, dependeAte: '2027-01-15' })).toMatchObject({ situacao: 'vencido', modo: 'sempre' });
  });

  it('"estou tirando" só segura até o dia que a pessoa disse', () => {
    expect(conta({ documento: federal, andamentoAte: HOJE }).situacao).toBe('andamento');
    expect(conta({ documento: federal, andamentoAte: '2026-12-22' }).situacao).toBe('passou');
    expect(conta({ andamentoAte: '2026-12-28' }).situacao).toBe('andamento');
  });

  it('a pendência vence tudo; "quando pedirem" vem antes de "faltando"', () => {
    expect(conta({ pendencia: true, andamentoAte: '2026-12-28', modo: 'pedir' }).situacao).toBe('pendencia');
    expect(conta({ modo: 'pedir' }).situacao).toBe('pedir');
  });

  it('a ordem da lista põe primeiro o que pede a pessoa, e o dia seguro mais perto antes', () => {
    const l = [
      { situacao: 'em_dia' as const, diaSeguro: '2027-04-01' },
      { situacao: 'faltando' as const, diaSeguro: null },
      { situacao: 'chegando' as const, diaSeguro: '2027-01-15' },
      { situacao: 'chegando' as const, diaSeguro: '2026-12-29' },
      { situacao: 'pendencia' as const, diaSeguro: '2026-12-07' },
      { situacao: 'pedir' as const, diaSeguro: '2026-08-31' },
    ].sort(ordemDaCertidao);
    expect(l.map((x) => [x.situacao, x.diaSeguro])).toEqual([
      ['pendencia', '2026-12-07'], ['chegando', '2026-12-29'], ['chegando', '2027-01-15'], ['faltando', null], ['pedir', '2026-08-31'], ['em_dia', '2027-04-01'],
    ]);
    expect((['pendencia', 'vencido', 'passou', 'chegando', 'faltando', 'andamento', 'pedir', 'em_dia'] as const).map(pedeAPessoa)).toEqual([
      true, true, true, true, true, false, false, false,
    ]);
  });
});

describe('as frases', () => {
  const frase = (c: Partial<EstadoDaCertidao>, mais: Partial<ParaAFrase> = {}): ParaAFrase => ({
    conta: conta(c), documento: c.documento ?? null, pendencia: null, andamento: null, ...mais,
  });
  const federal = frase({ documento: { emitidaEm: '2026-07-10', valeAte: '2027-01-06' } });
  const fgts = frase(
    { documento: { emitidaEm: '2026-11-12', valeAte: '2026-12-12' }, pendencia: true },
    { pendencia: { dia: '2026-12-21', motivo: 'É o FGTS de outubro da Loja Norte. Acerta até 28/12.' } },
  );
  const estado = frase(
    { documento: { emitidaEm: '2026-06-22', valeAte: '2026-12-20' }, andamentoAte: '2026-12-28' },
    { andamento: { desde: '2026-12-22', ate: '2026-12-28' } },
  );

  it('"O que pede você" diz o porquê de cada uma', () => {
    expect(fraseDoPedido(federal, HOJE)).toBe('O último dia seguro foi segunda, 07/12; vence quarta, 06/01/2027.');
    expect(fraseDoPedido(fgts, HOJE)).toBe('Não saiu em 21/12/2026. É o FGTS de outubro da Loja Norte. Acerta até 28/12.');
    expect(fraseDoPedido(frase({ documento: { emitidaEm: '2026-08-20', valeAte: '2027-02-16' } }), HOJE)).toBe('O último dia seguro é sexta, 15/01/2027, em 23 dias.');
    expect(fraseDoPedido(frase({ documento: { emitidaEm: '2026-11-12', valeAte: '2026-12-12' } }), HOJE)).toBe('Venceu sábado, 12/12.');
    expect(fraseDoPedido(frase({}), HOJE)).toBe('Ninguém guardou ainda.');
  });

  it('a faixa da gaveta nunca diz que a empresa está regular, e sem o motivo não inventa um', () => {
    expect(faixaDaCertidao(federal, HOJE)).toEqual({
      titulo: 'Passou do último dia seguro',
      texto: 'Ainda vale até quarta, 06/01/2027, mas a folga de 30 dias acabou segunda, 07/12.',
    });
    expect(faixaDaCertidao(estado, HOJE).texto).toBe('Desde terça, 22/12, até segunda, 28/12. Continua contando até o PDF chegar.');
    expect(faixaDaCertidao({ ...fgts, pendencia: { dia: '2026-12-21', motivo: null } }, HOJE).texto).toBe(
      'Em segunda, 21/12, o órgão não emitiu. A causa é deles: o Regem não adivinha.',
    );
    expect(faixaDaCertidao(frase({ documento: { emitidaEm: '2026-11-02', valeAte: '2027-05-01' } }), HOJE).texto).toBe(
      'Vale até sábado, 01/05/2027. Não quer dizer "a empresa está regular": quem diz é a certidão.',
    );
  });

  it('"Quem depende": o banco pede em 15/01/2027', () => {
    const BANCO = '2027-01-15';
    expect(situacaoDoQueDepende(federal, BANCO, HOJE)).toEqual({ situacao: 'vence_antes', frase: 'Vence quarta, 06/01/2027: precisa de uma nova.' });
    expect(situacaoDoQueDepende(frase({ documento: { emitidaEm: '2026-08-20', valeAte: '2027-02-16' } }), BANCO, HOJE)).toEqual({ situacao: 'vale', frase: 'Vale até 16/02/2027.' });
    expect(situacaoDoQueDepende(fgts, BANCO, HOJE).situacao).toBe('nao_saiu');
    expect(situacaoDoQueDepende(estado, BANCO, HOJE)).toEqual({ situacao: 'andamento', frase: 'Você disse que tira até segunda, 28/12.' });
    expect(situacaoDoQueDepende(frase({}), BANCO, HOJE).situacao).toBe('falta');
    // A que já vale até o dia serve, mesmo com a próxima sem sair.
    expect(situacaoDoQueDepende({ ...fgts, documento: { valeAte: BANCO } }, BANCO, HOJE).situacao).toBe('vale');
  });
});

describe('a ficha de cada uma', () => {
  it('o caminho é da pessoa, com o CNPJ dela; sem o cadastro, diz de quem é o CNPJ', () => {
    const l = { cnpj: '12.345.678/0001-95', estado: 'São Paulo', cidade: 'Campinas' };
    expect(fichaDaCertidao('federal', l).passos[1].texto).toBe('Informe o CNPJ 12.345.678/0001-95 e marque o "não sou robô"');
    expect(fichaDaCertidao('estado', l)).toMatchObject({ orgao: 'São Paulo · ICMS e dívida ativa', endereco: null });
    expect(fichaDaCertidao('cidade', l).passos[0].texto).toBe('Abra o site da prefeitura (Campinas)');
    const nada = { cnpj: null, estado: null, cidade: null };
    expect(fichaDaCertidao('cidade', nada)).toMatchObject({ orgao: 'ISS e taxas' });
    expect(fichaDaCertidao('estado', nada).passos.map((p) => p.texto)).toEqual([
      'Abra o site da Fazenda ou da Procuradoria do seu estado', 'Informe o CNPJ da loja', 'Baixe o PDF e use "Enviar a certidão"',
    ]);
    expect(fichaDaCertidao('trabalhista', nada).passos[1].texto).toBe('Informe o CNPJ da empresa e digite os caracteres da imagem');
  });

  it('nenhuma ficha promete tirar sozinha, e nenhum texto tem travessão', () => {
    for (const t of ['federal', 'trabalhista', 'fgts', 'estado', 'cidade'] as const) {
      const f = fichaDaCertidao(t, { cnpj: null, estado: null, cidade: null });
      expect(f.quemTira).toMatch(/^Você, no site/);
      expect(JSON.stringify(f)).not.toMatch(/[—–]/);
    }
  });
});
