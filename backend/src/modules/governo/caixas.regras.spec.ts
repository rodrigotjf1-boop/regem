import { CAIXAS, contaDaCaixa, faixaDaCaixa, fichaDaCaixa, quemMaisAbre, resultadosDe, type Caixa, type EstadoDaCaixa } from './caixas.regras';

// O pior caso de cada caixa, com os dias do protótipo: hoje é quarta, 23/12/2026.
const HOJE = '2026-12-23';
const olhada = (dia: string | null, mais: Partial<EstadoDaCaixa> = {}): EstadoDaCaixa => ({
  ultima: dia ? { dia, resultado: 'nada' } : null, limpaAntes: null, bcMeses: 3, procuracao: false, ...mais,
});
const conta = (caixa: Caixa, dia: string | null, mais: Partial<EstadoDaCaixa> = {}, hoje = HOJE) => contaDaCaixa(caixa, olhada(dia, mais), hoje);

describe('o pior caso, contado da última olhada (CG-6)', () => {
  it('Justiça: 3 dias úteis, e o último dia seguro é o dia útil antes', () => {
    // Olhada na segunda 21/12: 22, 23 e 24 de dezembro.
    expect(conta('justica', '2026-12-21')).toEqual({ situacao: 'pede', piorCaso: '2026-12-24', diaSeguro: '2026-12-23', diaSeguroChegou: true, lembrete: '2026-12-23' });
    // Olhada na quarta 23/12: 24, 28 e 29 (Natal e o fim de semana não contam).
    expect(conta('justica', '2026-12-23')).toEqual({ situacao: 'em_dia', piorCaso: '2026-12-29', diaSeguro: '2026-12-28', diaSeguroChegou: false, lembrete: '2026-12-28' });
    // Olhada na sexta: o sábado e o domingo não contam.
    expect(conta('justica', '2026-12-04', {}, '2026-12-06')).toMatchObject({ piorCaso: '2026-12-09', diaSeguro: '2026-12-08', lembrete: '2026-12-08', situacao: 'em_dia' });
  });

  it('Trabalho: 15 dias corridos, e toda segunda lembra', () => {
    expect(conta('trabalho', '2026-12-14')).toEqual({ situacao: 'pede', piorCaso: '2026-12-29', diaSeguro: '2026-12-28', diaSeguroChegou: false, lembrete: '2026-12-21' });
    expect(conta('trabalho', '2026-12-22')).toMatchObject({ situacao: 'em_dia', piorCaso: '2027-01-06', diaSeguro: '2027-01-05', lembrete: '2026-12-28' });
  });

  it('Receita: 15 dias, lembra a cada 10; sem a procuração, "em dia" é "falta a procuração"', () => {
    expect(conta('receita', '2026-12-18')).toEqual({ situacao: 'falta_procuracao', piorCaso: '2027-01-02', diaSeguro: '2026-12-31', diaSeguroChegou: false, lembrete: '2026-12-28' });
    expect(conta('receita', '2026-12-13').situacao).toBe('pede');
    expect(conta('receita', '2026-12-18', { procuracao: true }).situacao).toBe('em_dia');
  });

  it('Simples: 45 dias, lembra todo mês', () => {
    expect(conta('simples', '2026-12-10')).toEqual({ situacao: 'em_dia', piorCaso: '2027-01-24', diaSeguro: '2027-01-22', diaSeguroChegou: false, lembrete: '2027-01-10' });
    // 31 de janeiro + 1 mês não pula fevereiro.
    expect(conta('simples', '2027-01-31', {}, '2027-02-01').lembrete).toBe('2027-02-28');
  });

  it('o relatório do Banco Central é uma consulta: não tem pior caso, só o lembrete de 3 ou 6 meses (CG-11)', () => {
    expect(conta('banco_central', '2026-10-02')).toEqual({ situacao: 'em_dia', piorCaso: null, diaSeguro: null, diaSeguroChegou: false, lembrete: '2027-01-02' });
    expect(conta('banco_central', '2026-10-02', { bcMeses: 6 }).lembrete).toBe('2027-04-02');
    expect(conta('banco_central', '2026-09-23').situacao).toBe('pede');
  });

  it('ninguém olhou ainda: pede olhar, e não inventa um prazo', () => {
    for (const c of CAIXAS) expect(conta(c, null)).toEqual({ situacao: 'pede', piorCaso: null, diaSeguro: null, diaSeguroChegou: false, lembrete: null });
  });

  it('a mensagem que o outro vai abrir chegou depois da última olhada LIMPA: o prazo conta de lá', () => {
    const espera = { ultima: { dia: HOJE, resultado: 'outro_abre' as const }, limpaAntes: '2026-12-14' };
    expect(conta('trabalho', null, espera)).toEqual({ situacao: 'chegou', piorCaso: '2026-12-29', diaSeguro: '2026-12-28', diaSeguroChegou: false, lembrete: null });
    expect(conta('trabalho', null, { ...espera, limpaAntes: null })).toMatchObject({ situacao: 'chegou', piorCaso: null, diaSeguro: null });
    // Aberta por quem olhou, nada fica esperando: conta do dia em que abriu.
    expect(conta('trabalho', null, { ultima: { dia: HOJE, resultado: 'abri' } })).toMatchObject({ situacao: 'em_dia', piorCaso: '2027-01-07' });
  });
});

describe('as frases e as fichas', () => {
  it('"Em dia" nunca quer dizer que não há mensagem', () => {
    const c = conta('justica', '2026-12-23');
    expect(faixaDaCaixa('justica', c, '2026-12-23', 'o advogado', HOJE).texto).toBe('Alguém olhou dentro do tempo combinado. Não quer dizer que não há mensagem.');
    expect(faixaDaCaixa('trabalho', conta('trabalho', '2026-12-14'), '2026-12-14', 'o contador', HOJE).texto).toBe('Faz 9 dias que ninguém marca que olhou.');
    expect(faixaDaCaixa('trabalho', conta('trabalho', null), null, 'o contador', HOJE).texto).toBe('Ninguém marcou ainda que olhou esta caixa. Sem isso, não dá para contar o prazo.');
  });

  it('com a mensagem por abrir, a frase diz quem abre e até quando', () => {
    const c = conta('trabalho', null, { ultima: { dia: HOJE, resultado: 'outro_abre' }, limpaAntes: '2026-12-14' });
    expect(faixaDaCaixa('trabalho', c, HOJE, 'o contador', HOJE)).toEqual({
      titulo: 'Chegou mensagem',
      texto: 'Falta o contador abrir. Contando da última vez em que não havia nada, ela pode valer como lida terça, 29/12.',
    });
  });

  it('o que dá para responder em cada uma, e quem abre no lugar do presidente', () => {
    expect(resultadosDe('justica')).toEqual(['nada', 'abri', 'outro_abre']);
    expect(resultadosDe('banco_central')).toEqual(['nada', 'estranho']);
    expect(CAIXAS.map(quemMaisAbre)).toEqual(['contador', 'contador', 'advogado', 'contador', 'contador']);
  });

  it('todo caminho é um site do governo, aberto pela pessoa; e nenhum texto tem travessão', () => {
    for (const c of CAIXAS)
      for (const quem of ['presidente', 'contador', 'advogado'] as const) {
        const f = fichaDaCaixa(c, quem);
        expect(new URL(f.endereco!).hostname).toMatch(/\.(gov|jus)\.br$/);
        expect(f.passos.length).toBeGreaterThanOrEqual(2);
        expect(JSON.stringify(f)).not.toMatch(/[—–]/);
      }
    expect(fichaDaCaixa('justica', 'presidente').recesso).toMatch(/sem descontar o recesso/);
    expect(fichaDaCaixa('trabalho', 'presidente').recesso).toBeNull();
  });
});
