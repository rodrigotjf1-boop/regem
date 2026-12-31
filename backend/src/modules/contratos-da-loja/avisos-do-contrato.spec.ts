import { avisosDoContrato, TIPOS_DE_AVISO_DO_CONTRATO, type AvisoDoContrato } from './avisos-do-contrato';
import { seguroContraALoja } from './contas-do-contrato';
import type { AjusteDosContratos } from './contratos.comum';
import type { DeFora } from './contratos.textos';
import { montarContrato, type Contrato, type LinhaDoContrato } from './data-que-vale';

// O que cada contrato tem a avisar, com os contratos do desenho (`mockups/regem-caixa-e-contratos.html`). Nenhum relógio do computador entra na conta.
const LOJA: Record<string, string> = { n: 'Loja Norte', c: 'Loja Centro' };
const contrato = (hoje: string, o: Partial<LinhaDoContrato>): Contrato =>
  montarContrato(
    {
      id: 'k', lojaId: 'n', tipo: 'servico', ramo: null, nome: 'Contrato', comQuem: null, papelId: null, fornecedorId: null, valorCentavos: 123_456, diaDoMes: null, comecaEm: null, acabaEm: null,
      conferidoEm: o.acabaEm ? '2027-01-02T12:00:00Z' : null, conferidoPorNome: 'Sérgio', papelFim: null, certificadoAte: null, dados: {}, versao: 1, encerradoEm: null, ...o,
    },
    null, { loja: LOJA[o.lojaId === undefined ? 'n' : (o.lojaId ?? '')] ?? 'Todas as lojas', hoje },
  );
const AJUSTE: AjusteDosContratos = { primeiroAviso: 30, conferirReajuste: true };
/** O espaço que não quebra dentro do valor vira espaço comum, só para a conta do teste ser legível. */
const de = (hoje: string, o: Partial<LinhaDoContrato>, d: DeFora = {}, ajuste = AJUSTE): AvisoDoContrato[] => JSON.parse(JSON.stringify(avisosDoContrato(contrato(hoje, o), d, ajuste)).replace(/\u00a0/g, ' '));
const marcos = (...a: Parameters<typeof de>): string[] => de(...a).map((x) => x.marco);
/** Os dias de um intervalo em que há aviso, com o marco de cada um. */
const noTempo = (ini: string, dias: number, o: Partial<LinhaDoContrato>): Record<string, string> => {
  const fora: Record<string, string> = {};
  for (let i = 0; i < dias; i++) {
    const hoje = new Date(Date.parse(`${ini}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
    for (const m of marcos(hoje, o)) fora[m] ??= hoje;
  }
  return fora;
};

const ALUGUEL = { tipo: 'aluguel', nome: 'Aluguel da Loja Centro', lojaId: 'c', acabaEm: '2028-06-30' } as const;
const SEGURO = { tipo: 'seguro', nome: 'Seguro da Loja Centro', lojaId: 'c', acabaEm: '2027-02-15', dados: { incendioCentavos: 8_000_000, equipamentosCentavos: 9_600_000 } } as const;
const INTERNET = { ramo: 'internet', nome: 'Internet da Loja Norte', acabaEm: '2027-03-06' } as const;
const PORTA = { ramo: 'seguranca', nome: 'Segurança da porta', lojaId: 'c' } as const;

describe('o aluguel', () => {
  it('fala com 18, 13 e 12 meses, toda semana no último mês do prazo e quando vence; cada marco começa num dia só', () => {
    expect(noTempo('2026-12-01', 620, ALUGUEL)).toEqual({
      'aluguel:2028-06-30:18-meses': '2026-12-30',
      'aluguel:2028-06-30:13-meses': '2027-05-30',
      'aluguel:2028-06-30:12-meses': '2027-06-30',
      'aluguel:2028-06-30:semana-1': '2027-11-30',
      'aluguel:2028-06-30:semana-2': '2027-12-07',
      'aluguel:2028-06-30:semana-3': '2027-12-14',
      'aluguel:2028-06-30:semana-4': '2027-12-21',
      'aluguel:2028-06-30:semana-5': '2027-12-28',
      'aluguel:2028-06-30:venceu': '2028-07-01',
    });
  });

  it('antes, durante e depois: diz os dias da lei, que o direito PODE ter passado, e que quem responde é o advogado', () => {
    const [longe] = de('2027-01-02', ALUGUEL);
    expect(longe).toEqual({
      contratoId: 'k', lojaId: 'c', tipo: 'aluguel_prazo', marco: 'aluguel:2028-06-30:18-meses', prazo: '2027-06-30', soPresidente: true,
      titulo: 'Aluguel da Loja Centro: o prazo da renovação abre na quarta, 30/06',
      detalhe:
        'O contrato acaba em 30/06/2028. Para pedir a renovação na Justiça, a lei só dá seis meses: de 30/06/2027 a 30/12/2027. Depois, o direito de renovar pode ter passado.\n\n' +
        'Se a loja tem esse direito, quem diz é o advogado, com o contrato na mão. A pasta para ele está em Vencimentos › Contratos, com "Montar a pasta".',
      semResposta: 'eu lembro de novo antes de 30/12/2027, quando o prazo da renovação fecha',
    });
    const [aberto] = de('2027-12-07', ALUGUEL);
    expect(aberto.detalhe).toContain('está aberto e fecha em 30/12/2027');
    expect(aberto.detalhe).toContain('Fale com o advogado agora.');
    const [vencido] = de('2028-07-03', ALUGUEL);
    expect(vencido).toMatchObject({ tipo: 'aluguel_prazo', prazo: null });
    expect(vencido.detalhe).toContain('O aluguel continua, mas o dono do imóvel pode pedir a saída em 30 dias.');
    for (const a of [longe, aberto, vencido]) expect(a.detalhe).not.toMatch(/tem direito de renovar|perdeu o direito|já passou o direito|R\$/);
  });

  it('o vencido continua pedindo, com o mesmo marco; o papel em que ninguém mexeu aqui fala só na primeira semana', () => {
    expect(marcos('2028-07-03', ALUGUEL)).toEqual(['aluguel:2028-06-30:venceu']);
    expect(marcos('2028-12-03', ALUGUEL)).toEqual(['aluguel:2028-06-30:venceu']);
    expect(marcos('2028-12-03', { ...ALUGUEL, versao: 0 })).toEqual([]);
  });

  it('sem a data conferida, nada; encerrado, nada', () => {
    expect(marcos('2027-01-02', { ...ALUGUEL, conferidoEm: null })).toEqual([]);
    expect(marcos('2027-01-02', { ...ALUGUEL, encerradoEm: '2027-01-01T12:00:00Z' })).toEqual([]);
  });

  it('no mês do reajuste, pede para conferir o boleto, sem valor; o contrato vencido fala à parte', () => {
    const L = de('2027-01-29', { ...ALUGUEL, dados: { indice: 'IGP-M', mesDoReajuste: 1 } }, { conferirBoleto: true });
    expect(L.map((a) => [a.tipo, a.marco, a.titulo, a.prazo, a.soPresidente])).toEqual([['contrato_data', 'reajuste:2027-01', 'Aluguel da Loja Centro: confira o boleto de janeiro', null, true]]);
    expect(L[0].detalhe).toBe('É o mês do reajuste pelo IGP-M. Com o boleto na mão, escreva em Vencimentos › Contratos quanto veio e o índice de 12 meses, e eu digo se a conta bate com o contrato.');
    // Sem o índice no contrato, não inventa um.
    expect(de('2027-01-29', ALUGUEL, { conferirBoleto: true })[0].detalhe).toMatch(/^É o mês do reajuste\. /);
  });
});

describe('o seguro', () => {
  const s = seguroContraALoja({ estoqueCentavos: 1_850_000, equipamentosCentavos: 9_600_000, cobreCentavos: 8_000_000 });

  it('diz até onde vai e o que a loja tem, o que não achou escrito, e que quem responde é o corretor', () => {
    const [a] = de('2027-01-29', SEGURO, { seguro: s });
    expect(a).toMatchObject({ tipo: 'contrato_data', marco: 'seguro:2027-02-15:primeiro', titulo: 'Seguro da Loja Centro: acaba na segunda, 15/02', prazo: '2027-02-15', soPresidente: true, semResposta: 'o seguro acaba em 15/02/2027' });
    expect(a.detalhe.split('\n\n')).toEqual([
      'Ele vai até R$ 80.000,00 no incêndio, e a loja tem R$ 114.500,00 em equipamentos e estoque.',
      'Quem diz o que está coberto é o corretor. Já escrevi as perguntas ao corretor: peça aqui, e eu mostro.',
      'O contrato está em Vencimentos › Contratos.',
    ]);
  });

  it('com o papel lido, diz o que não achou; sem leitura, não diz que não achou', () => {
    const c = contrato('2027-01-29', SEGURO);
    const lido = { ...c, doPapel: { ...c.doPapel, coberturas: [{ chave: 'incendio', limiteCentavos: 8_000_000 }] } } as unknown as Contrato;
    expect(avisosDoContrato(lido, {}, AJUSTE)[0].detalhe.split('\n\n')[0]).toBe('Não achei nada escrito sobre o cliente que se machuca ou passa mal. Não achar não quer dizer que não esteja coberto.');
    expect(avisosDoContrato(c, {}, AJUSTE)[0].detalhe).not.toContain('Não achei');
  });

  it('sem o valor dos equipamentos, não compara; vencido, continua pedindo', () => {
    const [a] = de('2027-02-10', { ...SEGURO, dados: {} }, { seguro: null });
    expect([a.marco, a.detalhe.includes('R$')]).toEqual(['seguro:2027-02-15:perto', false]);
    const [b] = de('2027-04-10', SEGURO);
    expect(b).toMatchObject({ marco: 'seguro:2027-02-15:venceu', prazo: null, semResposta: 'a loja continua sem seguro' });
    expect(b.detalhe).toMatch(/^O seguro venceu há \d+ dias\. O seguro contra incêndio dos bens da empresa é obrigatório\./);
  });

  it('o primeiro aviso é o do ajuste da loja', () => {
    expect(marcos('2027-01-10', SEGURO, {}, { ...AJUSTE, primeiroAviso: 30 })).toEqual([]);
    expect(marcos('2027-01-29', INTERNET, {}, { ...AJUSTE, primeiroAviso: 60 })).toEqual(['servico:2027-03-06:primeiro']);
  });
});

describe('os outros contratos', () => {
  it('o que o gerente recebe não leva valor, nem no texto; o que não é dele fica com o presidente', () => {
    const L = [
      ...de('2027-02-20', INTERNET), ...de('2027-01-29', { tipo: 'emprestado', nome: 'Freezer emprestado', acabaEm: '2027-02-10' }), ...de('2027-01-29', { ramo: 'pragas', nome: 'Controle de pragas', acabaEm: '2027-02-10' }),
      ...de('2027-01-29', { ...PORTA, certificadoAte: '2027-02-10' }), ...de('2027-06-01', { tipo: 'marca', lojaId: null, nome: 'Marca Burger da Praça', acabaEm: '2027-06-22' }),
      ...de('2027-02-02', { tipo: 'proposta', lojaId: null, nome: 'Exclusividade com um aplicativo', acabaEm: '2027-02-05' }),
    ];
    expect(L.map((a) => [a.titulo.split(':')[0], a.lojaId, a.soPresidente])).toEqual([
      ['Internet da Loja Norte', 'n', false],
      ['Freezer emprestado', 'n', false],
      ['Controle de pragas', 'n', false],
      ['Segurança da porta', 'c', true],
      ['Marca Burger da Praça', null, true],
      ['Exclusividade com um aplicativo', null, true],
    ]);
    for (const a of L) expect([a.titulo, /R\$/.test(a.titulo + a.detalhe + a.semResposta)]).toEqual([a.titulo, false]);
  });

  it('a internet que ficou sem fidelidade não vira cobrança; a marca vencida diz até quando dá com a taxa a mais', () => {
    expect(marcos('2027-03-08', INTERNET)).toEqual([]);
    const marca = { tipo: 'marca', lojaId: null, nome: 'Marca', acabaEm: '2027-06-22' } as const;
    expect(de('2027-06-25', marca)[0].detalhe).toContain('Ainda dá para renovar até 22/12/2027, com uma taxa a mais.');
  });

  it('a proposta diz quando a conta guardada não fecha, e não manda assinar', () => {
    const conta = { ondeFica: 'App A', vendeOndeFicaCentavos: 6_200_000, ondeSai: 'App B', vendeOndeSaiCentavos: 1_140_000, sobraCentesimos: 2200, em: '2027-01-28' };
    const p = { tipo: 'proposta', lojaId: null, nome: 'Exclusividade', acabaEm: '2027-02-05' } as const;
    const [a] = de('2027-02-02', { ...p, dados: { menosComissaoCentesimos: 300, conta } });
    expect(a.detalhe).toMatch(/^Leia antes de assinar\. Quem responde é você\. A conta que você guardou não fecha a seu favor\./);
    expect(de('2027-02-02', { ...p, dados: { menosComissaoCentesimos: 5000, conta } })[0].detalhe).not.toContain('não fecha');
  });

  it('o certificado que falta e o que venceu pedem uma vez cada; o que vale chega como data', () => {
    expect(de('2027-01-29', PORTA).map((a) => [a.marco, a.titulo, a.prazo])).toEqual([['certificado:nunca', 'Segurança da porta: falta o certificado', null]]);
    expect(de('2027-01-29', { ...PORTA, certificadoAte: '2027-01-10' }).map((a) => a.marco)).toContain('certificado:2027-01-10');
  });

  it('o dia que a pessoa pediu para lembrar da marca fala por uma semana, e não junto com o aviso da data', () => {
    const marca = { tipo: 'marca', lojaId: null, nome: 'Marca', acabaEm: '2027-06-22', dados: { lembrarEm: '2027-03-01' } } as const;
    expect([marcos('2027-02-28', marca), marcos('2027-03-01', marca), marcos('2027-03-07', marca), marcos('2027-03-08', marca)]).toEqual([[], ['lembrete:2027-03-01'], ['lembrete:2027-03-01'], []]);
    expect(de('2027-03-01', marca)[0].detalhe).toMatch(/^Você pediu para lembrar\.\n\n/);
    expect(marcos('2027-06-01', { ...marca, dados: { lembrarEm: '2027-06-01' } })).toEqual(['marca:2027-06-22:primeiro']);
  });

  it('o recado sem resposta volta no dia prometido, e cala com a resposta ou depois de um mês; o do presidente não vai ao gerente', () => {
    const mandado = (qual: string, respondeu: string | null = null): DeFora => ({ mandados: [{ qual, sobre: 'x', dia: '2027-01-20', respondeu, porMensagem: false }] });
    const quedas = de('2027-01-29', INTERNET, mandado('quedas')).filter((a) => a.marco.startsWith('cobrar'));
    expect(quedas.map((a) => [a.marco, a.soPresidente, a.titulo])).toEqual([['cobrar:quedas:2027-01-20', false, 'Internet da Loja Norte: ainda não responderam']]);
    expect(quedas[0].detalhe).toMatch(/foi na quarta, 20\/01, e não chegou resposta\. Ligue, ou escreva você mesmo\.\n\nSe já responderam por outro lado, marque "Responderam" em Vencimentos › Contratos\.$/);
    expect(de('2027-01-29', INTERNET, mandado('cancelar')).filter((a) => a.marco.startsWith('cobrar')).map((a) => a.soPresidente)).toEqual([true]);
    const quando = (hoje: string, r: string | null = null) => marcos(hoje, INTERNET, mandado('quedas', r)).filter((m) => m.startsWith('cobrar')).length;
    expect([quando('2027-01-21'), quando('2027-01-29'), quando('2027-02-19'), quando('2027-02-20'), quando('2027-01-29', '2027-01-22')]).toEqual([0, 1, 1, 0, 0]);
  });

  it('todo aviso é de um dos dois tipos, e nenhum tem o traço no lugar do que falta', () => {
    for (const a of [...de('2027-01-02', ALUGUEL), ...de('2027-02-10', SEGURO), ...de('2027-02-20', INTERNET), ...de('2027-01-29', PORTA)]) {
      expect(TIPOS_DE_AVISO_DO_CONTRATO).toContain(a.tipo);
      expect(a.titulo + a.detalhe + a.semResposta).not.toMatch(/[—–]|undefined|null|NaN/);
    }
  });
});
