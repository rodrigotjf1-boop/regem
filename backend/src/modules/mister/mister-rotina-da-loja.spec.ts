import { conferirRegras, DESTINOS_DA_ROTINA, destinosAceitos, regraQueVale, TIPOS_DE_AVISO } from './mister-avisos.regras';
import {
  aindaVale,
  diaDaVenda,
  ehDiaDiferente,
  ehHoraDaVenda,
  ehHoraDoCaixa,
  Fechamento,
  janelasDaVenda,
  lerFechamento,
  normalDaVenda,
  oQueSeRepeteNoCaixa,
  situacaoDaVendaAbaixo,
  situacaoDoCaixaQueRepete,
  vendaSaiuDoNormal,
} from './mister-rotina-da-loja';

const em = (s: string) => new Date(`${s}:00-03:00`);

describe('a venda bem abaixo de um dia igual', () => {
  it('lê nos primeiros minutos de cada meia hora, das 8h à meia-noite', () => {
    expect(ehHoraDaVenda(em('2026-12-10T20:00'))).toBe(true);
    expect(ehHoraDaVenda(em('2026-12-10T20:34'))).toBe(true);
    expect(ehHoraDaVenda(em('2026-12-10T20:05'))).toBe(false);
    expect(ehHoraDaVenda(em('2026-12-10T07:30'))).toBe(false);
    expect(ehHoraDaVenda(em('2026-12-10T00:00'))).toBe(false);
  });

  it('o dia vira às 6h, e cada janela vai até a mesma hora', () => {
    expect(diaDaVenda(em('2026-12-11T02:00'))).toBe('2026-12-10');
    expect(diaDaVenda(em('2026-12-11T06:00'))).toBe('2026-12-11');
    const j = janelasDaVenda(em('2026-12-10T20:02'));
    expect(j).toHaveLength(7);
    expect(j[0]).toEqual({ semana: 0, de: '2026-12-10 06:00', ate: '2026-12-10 20:02' });
    expect(j[6]).toEqual({ semana: 6, de: '2026-10-29 06:00', ate: '2026-10-29 20:02' });
  });

  it('não compara em feriado nacional nem na véspera do Natal e do Ano-Novo', () => {
    for (const d of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']) expect(ehDiaDiferente(d)).toBe(true);
    expect(ehDiaDiferente('2026-12-19')).toBe(false);
  });

  it('o normal é o meio das semanas com venda, e pede 4 delas', () => {
    expect(normalDaVenda([20, 30, 10, 40, 0, 0])).toBe(25);
    expect(normalDaVenda([20, 30, 10, 0, 0, 0])).toBeNull();
    // Uma semana fora da curva não muda o normal.
    expect(normalDaVenda([30, 31, 29, 30, 200])).toBe(30);
  });

  it('avisa na metade ou menos, e só com 15 vendas ou mais no normal', () => {
    expect(vendaSaiuDoNormal(9, [18, 18, 18, 18, 18, 18])).toEqual({ normal: 18 });
    expect(vendaSaiuDoNormal(10, [18, 18, 18, 18, 18, 18])).toBeNull();
    expect(vendaSaiuDoNormal(0, [14, 14, 14, 14, 14, 14])).toBeNull();
    expect(vendaSaiuDoNormal(0, [18, 18, 18])).toBeNull();
  });

  it('o texto diz quantas vendas, a hora e a causa conhecida — nunca valor em reais', () => {
    const base = { tenantId: 't', unidadeId: 'u', loja: null, dia: '2026-12-19', hora: '22:00', hoje: 0, normal: 70.5 };
    const semCausa = situacaoDaVendaAbaixo(base);
    expect(semCausa).toMatchObject({ tipo: 'venda_abaixo', chave: 'venda:u:2026-12-19', titulo: 'Venda bem abaixo do normal, nenhuma venda até 22:00' });
    expect(semCausa.detalhe).toMatch(/^Num sábado, até essa hora, o normal são 71 .*confira se os aplicativos/);
    const comCausa = situacaoDaVendaAbaixo({ ...base, loja: 'Centro', hoje: 1, semSinal: { de: '17:26', ate: '21:15' } });
    expect(comCausa.titulo).toBe('Centro: venda bem abaixo do normal, 1 venda até 22:00');
    expect(comCausa.detalhe).toContain('sem sinal das 17:26 às 21:15');
    expect(comCausa.detalhe).not.toContain('confira');
    expect(`${semCausa.detalhe}${comCausa.detalhe}`).not.toContain('R$');
  });
});

describe('o fechamento de caixa que se repete', () => {
  const semContar: Fechamento = { informado: { dinheiro: 0, pix: 0 }, esperado: { dinheiro: 100, pix: 50 } };
  const certo: Fechamento = { informado: { dinheiro: 100 }, esperado: { dinheiro: 100 } };
  const falta: Fechamento = { informado: { dinheiro: 80 }, esperado: { dinheiro: 100 } };
  const sobra: Fechamento = { informado: { dinheiro: 120 }, esperado: { dinheiro: 100 } };

  it('abre das 10h às 20h', () => {
    expect(ehHoraDoCaixa(em('2026-12-10T10:00'))).toBe(true);
    expect(ehHoraDoCaixa(em('2026-12-10T09:30'))).toBe(false);
    expect(ehHoraDoCaixa(em('2026-12-10T20:00'))).toBe(false);
  });

  it('lê cada fechamento: sem contar, falta, sobra, certo e nada a conferir', () => {
    expect(lerFechamento(semContar, 5)).toBe('sem_contar');
    expect(lerFechamento({ informado: {}, esperado: { dinheiro: 100 } }, 5)).toBe('sem_contar');
    expect(lerFechamento({ informado: null, esperado: null }, 5)).toBeNull();
    expect(lerFechamento({ informado: {}, esperado: { dinheiro: 3 } }, 5)).toBeNull();
    expect(lerFechamento(falta, 5)).toBe('falta');
    expect(lerFechamento(sobra, 5)).toBe('sobra');
    expect(lerFechamento(sobra, 30)).toBe('certo');
    expect(lerFechamento({ informado: { dinheiro: 95 }, esperado: { dinheiro: 100 } }, 5)).toBe('certo');
    // Contou só o dinheiro: o Pix sem contar não vira falta.
    expect(lerFechamento({ informado: { dinheiro: 100, pix: 0 }, esperado: { dinheiro: 100, pix: 900 } }, 5)).toBe('certo');
  });

  it('sem contar: 3 dos últimos 5; com 2, ou com os antigos de fora, não', () => {
    expect(oQueSeRepeteNoCaixa([semContar, certo, semContar, certo, semContar], 5)).toEqual({ motivo: 'sem_contar', vezes: 3, de: 5 });
    expect(oQueSeRepeteNoCaixa([semContar, semContar], 5)).toBeNull();
    expect(oQueSeRepeteNoCaixa([certo, certo, certo, semContar, semContar, semContar, semContar], 5)).toBeNull();
  });

  it('com diferença: 4 dos contados; sem contar vem primeiro', () => {
    expect(oQueSeRepeteNoCaixa([falta, certo, sobra, certo, falta, falta], 5)).toEqual({ motivo: 'diferenca', vezes: 4, de: 6, faltas: 3, sobras: 1 });
    expect(oQueSeRepeteNoCaixa([falta, certo, sobra, certo, falta], 5)).toBeNull();
    expect(oQueSeRepeteNoCaixa([semContar, semContar, semContar, falta, falta, falta, falta], 5)).toMatchObject({ motivo: 'sem_contar' });
  });

  it('o texto não leva valor em reais nem quem fechou; o terminal só quando a loja tem mais de um', () => {
    const base = { tenantId: 't', unidadeId: 'u', loja: null, terminalId: null, terminal: null, desde: '2026-12-10' };
    const a = situacaoDoCaixaQueRepete({ ...base, origem: 'delivery', achado: { motivo: 'sem_contar', vezes: 5, de: 5 } });
    expect(a).toMatchObject({ tipo: 'caixa_repete', chave: 'caixa:sem_contar:u:delivery:-', titulo: 'O caixa de entregas está fechando sem contagem' });
    const b = situacaoDoCaixaQueRepete({
      ...base,
      loja: 'Centro',
      origem: 'pdv',
      terminalId: 'p1',
      terminal: 'Balcão 1',
      achado: { motivo: 'diferenca', vezes: 4, de: 6, faltas: 3, sobras: 1 },
    });
    expect(b.titulo).toBe('Centro: o caixa do PDV (Balcão 1) fecha com diferença muitas vezes');
    expect(b.detalhe).toContain('4 tiveram diferença acima do limite da loja: 3 com falta e 1 com sobra. Veja cada turno em Relatórios › Turnos.');
    expect(`${a.detalhe}${b.detalhe}`).not.toContain('R$');
  });
});

describe('o prazo e os destinos dos dois avisos', () => {
  it('a venda vale até o dia virar; o caixa, por 30 dias', () => {
    const venda = { tipo: 'venda_abaixo', dados: { dia: '2026-12-10' } };
    expect(aindaVale(venda, em('2026-12-11T05:59'))).toBe(true);
    expect(aindaVale(venda, em('2026-12-11T06:00'))).toBe(false);
    const caixa = { tipo: 'caixa_repete', dados: { desde: '2026-12-10' } };
    expect(aindaVale(caixa, em('2027-01-08T12:00'))).toBe(true);
    expect(aindaVale(caixa, em('2027-01-09T12:00'))).toBe(false);
  });

  it('nascem desligados e só vão ao presidente e ao gerente: a tela, o KDS e o Atendimento são recusados', () => {
    for (const tipo of ['venda_abaixo', 'caixa_repete'] as const) {
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === tipo)!.padrao).toMatchObject({ ligado: false, destinos: ['presidente'] });
      expect(destinosAceitos(tipo)).toEqual(DESTINOS_DA_ROTINA);
      const r = (destinos: string[]) => conferirRegras({ regras: [{ tipo, ligado: true, destinos, escalaMin: null, escalaPara: [] }] });
      expect(Array.isArray(r(['presidente', 'gerente']))).toBe(true);
      for (const d of ['tela', 'kds', 'atendimento', 'dms']) expect(r(['presidente', d])).toEqual({ erro: expect.stringContaining('só pelo WhatsApp do presidente ou do gerente') });
      // Uma regra salva de outro jeito no banco perde o destino que não cabe.
      expect(regraQueVale(tipo, { ligado: true, destinos: ['presidente', 'tela'] as any }).destinos).toEqual(['presidente']);
    }
    expect(destinosAceitos('turno_sem_gente')).toEqual(['presidente', 'gerente']);
    expect(destinosAceitos('impressora')).toContain('tela');
  });
});
