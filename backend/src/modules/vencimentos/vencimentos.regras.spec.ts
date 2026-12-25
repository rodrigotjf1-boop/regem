import {
  CATEGORIAS,
  CATEGORIAS_DA_LEI,
  CATEGORIAS_RESERVADAS,
  TIPOS_DE_PAPEL,
  TIPOS_QUE_A_LOJA_PRECISA,
  diaSeguro,
  ehReservada,
  fraseDaTrilha,
  fraseDoEncerramento,
  gerenteVe,
  situacaoDoPapel,
} from './vencimentos.regras';
import { diaDoAvisoDaLoja, situacaoDoVencimento, vencimentoPodeIrA, type PapelPertoDoPrazo } from '../mister/mister-avisos-vencimentos';

// Vencimentos, fase V1 (protótipo `mockups/regem-vencimentos.html`, VD-1 a VD-9): as regras puras da situação, das duas
// datas, do que o gerente vê e do aviso do último dia seguro.

describe('vencimentos — as regras', () => {
  it('cada tipo do catálogo tem categoria conhecida, folga de 0 a 365 e nome único', () => {
    const nomes = new Set<string>();
    for (const t of TIPOS_DE_PAPEL) {
      expect(CATEGORIAS).toContain(t.categoria);
      expect(t.folga).toBeGreaterThanOrEqual(0);
      expect(t.folga).toBeLessThanOrEqual(365);
      expect(nomes.has(t.tipo)).toBe(false);
      nomes.add(t.tipo);
    }
    // "O que esta loja precisa ter" não traz papel reservado nem de saúde.
    for (const t of TIPOS_QUE_A_LOJA_PRECISA) {
      expect(ehReservada(t.categoria)).toBe(false);
      expect(t.categoria).not.toBe('saude');
    }
  });

  it('o último dia seguro é o vencimento menos a folga; sem data, nada', () => {
    expect(diaSeguro('2027-04-18', 90)).toBe('2027-01-18');
    expect(diaSeguro('2027-03-01', 1)).toBe('2027-02-28');
    expect(diaSeguro('2027-03-01', 0)).toBe('2027-03-01');
    expect(diaSeguro(null, 30)).toBeNull();
    // A folga fora da faixa fica dentro dela (a conta nunca vai para trás de um ano).
    expect(diaSeguro('2027-04-18', 9999)).toBe('2026-04-18');
    expect(diaSeguro('2027-04-18', -5)).toBe('2027-04-18');
  });

  describe('a situação do papel (a mesma regra do SQL da lista)', () => {
    const hoje = '2026-12-20';
    const p = (venceEm: string | null, folgaDias = 30, extra: Partial<{ situacao: string; emAndamento: boolean }> = {}) => ({
      situacao: 'guardado',
      venceEm,
      folgaDias,
      emAndamento: false,
      ...extra,
    });
    it('faltando vem antes de tudo', () => expect(situacaoDoPapel(p('2020-01-01', 30, { situacao: 'faltando' }), hoje)).toBe('faltando'));
    it('sem data é "em dia" (papel sem validade)', () => expect(situacaoDoPapel(p(null), hoje)).toBe('em_dia'));
    it('em andamento vence o vencido (continua contando, mas alguém está resolvendo)', () =>
      expect(situacaoDoPapel(p('2026-12-01', 30, { emAndamento: true }), hoje)).toBe('andamento'));
    it('a data do papel passou: vencido', () => expect(situacaoDoPapel(p('2026-12-19'), hoje)).toBe('vencido'));
    it('no dia do vencimento ainda não está vencido', () => expect(situacaoDoPapel(p('2026-12-20'), hoje)).toBe('passou'));
    it('o último dia seguro passou: "passou do dia seguro"', () => expect(situacaoDoPapel(p('2027-01-10', 30), hoje)).toBe('passou'));
    it('NO último dia seguro ainda é "chegando" (o aviso sai nesse dia)', () => expect(situacaoDoPapel(p('2027-01-19', 30), hoje)).toBe('chegando'));
    it('faltam 30 dias ou menos para o dia seguro: chegando', () => expect(situacaoDoPapel(p('2027-02-18', 30), hoje)).toBe('chegando'));
    it('faltam 31 dias para o dia seguro: em dia', () => expect(situacaoDoPapel(p('2027-02-19', 30), hoje)).toBe('em_dia'));
  });

  it('VD-2: o gerente nunca vê contrato, seguro, auto de infração, papel de sócio nem o papel "Só presidente e C&O"', () => {
    for (const c of CATEGORIAS_RESERVADAS) expect(gerenteVe({ categoria: c, quemAbre: 'presidente' })).toBe(false);
    for (const c of CATEGORIAS_RESERVADAS) expect(gerenteVe({ categoria: c, quemAbre: 'loja' })).toBe(false);
    expect(gerenteVe({ categoria: 'licenca', quemAbre: 'presidente' })).toBe(false);
    expect(gerenteVe({ categoria: 'licenca', quemAbre: 'loja' })).toBe(true);
    expect(gerenteVe({ categoria: 'higiene', quemAbre: 'loja' })).toBe(true);
  });

  it('a trilha tem frase para cada ação', () => {
    expect(fraseDaTrilha('guardou', { comArquivo: true })).toBe('Guardou o papel com o arquivo.');
    expect(fraseDaTrilha('guardou', {})).toBe('Anotou a data, sem o arquivo.');
    expect(fraseDaTrilha('renovou', { venceEm: '2027-04-18' })).toBe('Deu baixa com o comprovante. Vence agora em 18/04/2027.');
    expect(fraseDaTrilha('editou', { campos: ['a data', 'o número'] })).toBe('Mudou: a data, o número.');
    expect(fraseDaTrilha('encerrou', { como: 'defesa', dia: '2027-01-04', protocolo: '123/2027' })).toBe('Defesa entregue em 04/01/2027, protocolo 123/2027.');
    expect(fraseDaTrilha('encerrou', { como: 'defesa', dia: '2027-01-04' })).toBe('Defesa entregue em 04/01/2027, sem o número do protocolo.');
    expect(fraseDaTrilha('encerrou', { como: 'multa', dia: '2027-01-04' })).toBe('Multa paga em 04/01/2027.');
    expect(fraseDaTrilha('reabriu', {})).toBe('Desfez: o auto voltou a pedir atenção.');
    expect(fraseDaTrilha('conferiu', { linha: 'as garantias do contrato' })).toBe('Conferiu as garantias do contrato.');
    expect(fraseDaTrilha('desconferiu', { linha: 'as garantias do contrato' })).toBe('Voltou a deixar para conferir: as garantias do contrato.');
    expect(fraseDaTrilha('abriu_arquivo', null)).toBe('Abriu o arquivo.');
  });
});

describe('vencimentos — o auto de infração encerrado (LD2)', () => {
  it('a frase da gaveta: o ano só aparece quando não é o de hoje, e o protocolo quando tem', () => {
    expect(fraseDoEncerramento({ como: 'defesa', dia: '2027-01-14', protocolo: '123' }, '2027-01-20')).toBe('Defesa entregue em 14/01, protocolo 123');
    expect(fraseDoEncerramento({ como: 'defesa', dia: '2026-12-30', protocolo: null }, '2027-01-20')).toBe('Defesa entregue em 30/12/2026');
    expect(fraseDoEncerramento({ como: 'multa', dia: '2027-01-14', protocolo: null }, '2027-01-20')).toBe('Multa paga em 14/01');
    expect(fraseDoEncerramento({ como: 'multa', dia: '2027-01-14', protocolo: null })).toBe('Multa paga em 14/01/2027');
  });
});

describe('vencimentos — o aviso do último dia seguro (Mister)', () => {
  const base: PapelPertoDoPrazo = {
    tenantId: '11111111-1111-4111-8111-111111111111',
    unidadeId: '22222222-2222-4222-8222-222222222222',
    papelId: '33333333-3333-4333-8333-333333333333',
    nome: 'Licença dos bombeiros (AVCB)',
    categoria: 'licenca',
    quemAbre: 'loja',
    venceEm: '2027-04-18',
    folgaDias: 90,
    loja: 'Loja A',
    fuso: 'America/Sao_Paulo',
  };
  // 18/01/2027 em São Paulo (UTC−3): 08:59 e 09:00 da loja.
  const antesDas9 = new Date('2027-01-18T11:59:00Z');
  const as9 = new Date('2027-01-18T12:00:00Z');

  it('o dia do aviso vira às 9h da loja', () => {
    expect(diaDoAvisoDaLoja(antesDas9, 'America/Sao_Paulo')).toBe('2027-01-17');
    expect(diaDoAvisoDaLoja(as9, 'America/Sao_Paulo')).toBe('2027-01-18');
    // Manaus (UTC−4): às 12:00 UTC ainda são 08:00 lá.
    expect(diaDoAvisoDaLoja(as9, 'America/Manaus')).toBe('2027-01-17');
  });

  it('antes do último dia seguro (ou antes das 9h dele), nada', () => {
    expect(situacaoDoVencimento(base, antesDas9)).toBeNull();
  });

  it('no último dia seguro, às 9h: o aviso obrigatório da licença', () => {
    const s = situacaoDoVencimento(base, as9)!;
    expect(s.tipo).toBe('vencimento_da_lei');
    expect(s.titulo).toBe('Licença dos bombeiros (AVCB) · Loja A: hoje é o último dia seguro');
    expect(s.chave).toBe(`papel:${base.papelId}:2027-04-18`);
    expect(s.dados).toMatchObject({ marco: 'dia_seguro', diaSeguro: '2027-01-18', soPresidente: false });
  });

  it('licença, taxa e segurança são "da lei" (obrigatório); os outros, o que se pode calar', () => {
    for (const c of CATEGORIAS) {
      const s = situacaoDoVencimento({ ...base, categoria: c }, as9)!;
      expect(s.tipo).toBe((CATEGORIAS_DA_LEI as readonly string[]).includes(c) ? 'vencimento_da_lei' : 'vencimento_dia_seguro');
    }
  });

  it('a data do papel passou: o marco muda para "vencido" (vira lembrete)', () => {
    const s = situacaoDoVencimento(base, new Date('2027-04-19T12:00:00Z'))!;
    expect(s.titulo).toBe('Licença dos bombeiros (AVCB) · Loja A: venceu em 18/04/2027');
    expect((s.dados as any).marco).toBe('vencido');
  });

  it('VD-9: o aviso do papel de saúde não diz o exame', () => {
    const s = situacaoDoVencimento({ ...base, categoria: 'saude', nome: 'Atestado de saúde ocupacional' }, as9)!;
    expect(s.titulo.startsWith('Papel de saúde · Loja A')).toBe(true);
    expect(JSON.stringify(s)).not.toContain('Atestado');
  });

  it('VD-2: o aviso do papel reservado vai só ao presidente', () => {
    const contrato = situacaoDoVencimento({ ...base, categoria: 'contrato_seguro', nome: 'Seguro da loja' }, as9)!;
    expect((contrato.dados as any).soPresidente).toBe(true);
    expect(vencimentoPodeIrA(contrato, 'presidente')).toBe(true);
    expect(vencimentoPodeIrA(contrato, 'gerente')).toBe(false);
    expect(vencimentoPodeIrA(contrato, 'supervisao')).toBe(false);
    const marcado = situacaoDoVencimento({ ...base, quemAbre: 'presidente' }, as9)!;
    expect(vencimentoPodeIrA(marcado, 'gerente')).toBe(false);
    const comum = situacaoDoVencimento(base, as9)!;
    expect(vencimentoPodeIrA(comum, 'gerente')).toBe(true);
    // Os outros tipos de aviso não passam por esta régua.
    expect(vencimentoPodeIrA({ tipo: 'boleto_vencendo', dados: { soPresidente: true } }, 'gerente')).toBe(true);
  });
});
