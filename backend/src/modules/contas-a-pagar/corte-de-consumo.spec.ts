import { datasDoCorte, ehDiaDeBanco, podeComecarOCorte, ultimoDiaSeguro } from './corte-de-consumo';

// O AVISO DE CORTE: desde quando o corte pode acontecer e o último dia seguro para pagar (CB-10).

describe('o dia em que o corte pode começar', () => {
  it.each([
    ['2026-12-21', true, 'segunda comum'],
    ['2026-12-22', true, 'terça comum'],
    ['2026-12-23', true, 'quarta comum'],
    ['2026-12-24', false, 'véspera do Natal'],
    ['2026-12-25', false, 'Natal'],
    ['2026-12-26', false, 'sábado'],
    ['2026-12-27', false, 'domingo'],
    ['2026-12-31', false, 'véspera do 1º de janeiro, de um ano para o outro'],
    ['2027-01-01', false, '1º de janeiro'],
    ['2027-01-08', false, 'sexta comum'],
    ['2027-04-20', false, 'véspera de Tiradentes'],
    ['2027-04-21', false, 'Tiradentes'],
    ['2027-04-22', true, 'quinta depois do feriado'],
  ])('%s: %s (%s)', (dia, pode) => expect(podeComecarOCorte(dia)).toBe(pode));
});

describe('o dia de banco', () => {
  it.each([
    ['2026-12-24', true], ['2026-12-25', false], ['2026-12-26', false], ['2026-12-27', false], ['2026-12-28', true], ['2027-01-01', false],
  ])('%s: %s', (dia, sim) => expect(ehDiaDeBanco(dia)).toBe(sim));
});

describe('as datas do aviso de corte', () => {
  it('o exemplo do protótipo: aviso de 17/12, corte possível em 04/01 e último dia seguro em 30/12', () => {
    expect(datasDoCorte({ categoria: 'luz', avisoEm: '2026-12-17', impressa: null })).toEqual({ aPartirDe: '2027-01-04', ultimoDia: '2026-12-30', de: 'conta' });
  });

  it('a data que cai na sexta passa para a segunda; a folga pula o fim de semana', () => {
    // 07/01 + 15 = 22/01, sexta.
    expect(datasDoCorte({ categoria: 'luz', avisoEm: '2027-01-07', impressa: null })).toEqual({ aPartirDe: '2027-01-25', ultimoDia: '2027-01-21', de: 'conta' });
  });

  it('a véspera de feriado também não vale: passa para depois do feriado', () => {
    // 05/04 + 15 = 20/04/2027, terça, véspera de Tiradentes; 21 é feriado; 22 é quinta.
    expect(datasDoCorte({ categoria: 'luz', avisoEm: '2027-04-05', impressa: null })).toEqual({ aPartirDe: '2027-04-22', ultimoDia: '2027-04-19', de: 'conta' });
  });

  it('a data impressa no aviso vem antes da conta, em qualquer serviço', () => {
    for (const categoria of ['luz', 'agua', 'gas', 'internet'] as const)
      expect(datasDoCorte({ categoria, avisoEm: '2026-12-17', impressa: '2026-12-29' })).toEqual({ aPartirDe: '2026-12-29', ultimoDia: '2026-12-24', de: 'impressa' });
  });

  it('água, gás e internet sem a data impressa: não sabe, e não inventa', () => {
    for (const categoria of ['agua', 'gas', 'internet', 'outra', 'fornecedor'] as const)
      expect(datasDoCorte({ categoria, avisoEm: '2026-12-17', impressa: null })).toEqual({ aPartirDe: null, ultimoDia: null, de: null });
  });

  it('a luz sem a data do aviso também não sabe', () => {
    expect(datasDoCorte({ categoria: 'luz', avisoEm: null, impressa: null })).toEqual({ aPartirDe: null, ultimoDia: null, de: null });
  });

  it('a data que não existe não vale, e o corte antes do próprio aviso é leitura trocada', () => {
    expect(datasDoCorte({ categoria: 'luz', avisoEm: '2026-02-30', impressa: '2026-13-01' })).toEqual({ aPartirDe: null, ultimoDia: null, de: null });
    expect(datasDoCorte({ categoria: 'luz', avisoEm: '2026-12-17', impressa: '2026-12-07' })).toMatchObject({ aPartirDe: '2027-01-04', de: 'conta' });
    expect(datasDoCorte({ categoria: 'agua', avisoEm: '2026-12-17', impressa: '2026-12-07' })).toMatchObject({ aPartirDe: null });
  });

  it('o último dia seguro é sempre um dia de banco, antes do corte', () => {
    for (let i = 0; i < 400; i++) {
      const aviso = new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10);
      const d = datasDoCorte({ categoria: 'luz', avisoEm: aviso, impressa: null });
      expect(podeComecarOCorte(d.aPartirDe!)).toBe(true);
      expect(ehDiaDeBanco(d.ultimoDia!)).toBe(true);
      expect(d.ultimoDia! < d.aPartirDe!).toBe(true);
      expect(ultimoDiaSeguro(d.aPartirDe!)).toBe(d.ultimoDia);
    }
  });
});
