import { baseDoConsumo } from '../vencimentos/leitor/consumo';
import type { ConsumoDoMes } from '../vencimentos/leitor/contas';
import {
  AVISOS_DO_LEITOR, botoesDoAvisoDoLeitor, chaveDoConsumo, consumoParaAvisar, ehAvisoDoLeitor, guardouAConta, leitorPelaConexao, leitorPodeIrA, prazoDoAvisoDoLeitor, semRespostaDoLeitor, situacaoDoConsumo,
  situacaoDoMandado, type ContaParaComparar, type MandadoParaAvisar,
} from './mister-avisos-leitor';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DOIS AVISOS DO LEITOR DE DOCUMENTOS (LD3 e LD4), só a regra: o papel que espera na caixa do presidente e o consumo fora do normal.

const T = '11111111-1111-4111-8111-111111111111';
const LOJA = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const ANA = '44444444-4444-4444-8444-444444444444';
/** A hora certa na loja (Brasília). */
const as = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);

describe('o papel que espera na caixa do presidente', () => {
  const papel = (mais: Partial<MandadoParaAvisar> = {}): MandadoParaAvisar => ({
    tenantId: T, unidadeId: LOJA, id: ID, loja: 'Loja Centro', fuso: null, mandadoPor: 'Marina Exemplo', chegouEm: as('2026-12-23', '15:10'), versao: 'v1', leu: 'lido', tipo: 'auto_infracao', paginas: 2, aLer: null,
    data: { nome: 'Último dia da defesa', dia: '2027-01-05', diaSeguro: '2026-12-31' }, para: 'advogado', ...mais,
  });
  const marco = (quando: Date, mais: Partial<MandadoParaAvisar> = {}): string => (situacaoDoMandado(papel(mais), quando).dados as any).marco;

  it('diz quem mandou, que papel é, de que loja e o prazo: nada do que está escrito nele', () => {
    expect(situacaoDoMandado(papel(), as('2026-12-23', '15:11'))).toEqual({
      tenantId: T,
      unidadeId: LOJA,
      tipo: 'papel_mandado',
      chave: `mandado:${ID}`,
      titulo: 'Marina mandou um papel da Loja Centro: auto de infração',
      detalhe: 'Último dia da defesa: 05/01/2027. O último dia seguro é 31/12/2026. Ele espera na sua caixa, em Vencimentos.',
      dados: { marco: 'chegou', mandadoId: ID, fase: 'lido', aLer: null, para: 'advogado', versao: 'v1', venceEm: '2027-01-05', diaSeguro: '2026-12-31', soPresidente: true },
    });
  });

  it('lembra no dia seguinte, no último dia seguro e no prazo, sempre depois das 9h da loja', () => {
    expect(marco(as('2026-12-23', '23:59'))).toBe('chegou');
    expect(marco(as('2026-12-24', '08:59'))).toBe('chegou');
    expect(marco(as('2026-12-24', '09:00'))).toBe('lembrete');
    expect(marco(as('2026-12-31', '08:59'))).toBe('lembrete');
    expect(marco(as('2026-12-31', '09:00'))).toBe('dia_seguro');
    expect(marco(as('2027-01-05', '09:00'))).toBe('prazo');
    // O que chegou às 23h não lembra às 9h: é cedo demais.
    expect(marco(as('2026-12-24', '09:30'), { chegouEm: as('2026-12-23', '23:00') })).toBe('chegou');
    expect(marco(as('2026-12-24', '11:30'), { chegouEm: as('2026-12-23', '23:00') })).toBe('lembrete');
    const titulos = [as('2026-12-24', '10:00'), as('2026-12-31', '10:00'), as('2027-01-02', '10:00'), as('2027-01-05', '10:00'), as('2027-01-08', '10:00')].map((q) => situacaoDoMandado(papel(), q).titulo);
    expect(titulos).toEqual([
      'Auto de infração da Loja Centro ainda espera você',
      'Auto de infração da Loja Centro espera você, e hoje é o último dia seguro',
      'Auto de infração da Loja Centro espera você, e o último dia seguro foi 31/12/2026',
      'Auto de infração da Loja Centro espera você, e o prazo é hoje',
      'Auto de infração da Loja Centro espera você, e o prazo passou em 05/01/2027',
    ]);
  });

  it('a hora é a da loja, também em outro fuso', () => {
    // 9h30 de Brasília são 8h30 em Manaus.
    expect(marco(as('2026-12-24', '09:30'), { fuso: 'America/Manaus' })).toBe('chegou');
    expect(marco(as('2026-12-24', '10:00'), { fuso: 'America/Manaus' })).toBe('lembrete');
  });

  it('o que se leu do papel muda o detalhe; o que não deu para mostrar fica sem os botões de guardar', () => {
    const d = (mais: Partial<MandadoParaAvisar>) => situacaoDoMandado(papel(mais), as('2026-12-23', '15:11'));
    const casos: Array<[Partial<MandadoParaAvisar>, string, string | null]> = [
      [{ data: null }, 'Não achei nele a data que decide.', 'lido'],
      [{ leu: 'preco', paginas: 18, aLer: 18, data: null }, 'Ele tem 18 páginas e ainda não foi lido.', 'preco'],
      [{ leu: 'preco', paginas: 130, aLer: 130, data: null }, 'Ele tem 130 páginas: escolha as que importam.', 'preco'],
      [{ leu: 'suspeito', data: null }, 'Ele pede um Pix para uma pessoa. Não pague antes de confirmar com o órgão.', 'suspeito'],
      [{ leu: 'ja_guardado', data: null }, 'O mesmo arquivo já está guardado em Vencimentos.', null],
      [{ leu: 'nao_e_papel', data: null }, 'Ele não parece um papel da loja.', null],
      [{ leu: 'sem_leitura', data: null }, 'Não consegui ler este papel.', null],
    ];
    for (const [mais, frase, fase] of casos) {
      const s = d(mais);
      expect(s.detalhe).toBe(`${frase} Ele espera na sua caixa, em Vencimentos.`);
      expect((s.dados as any).fase).toBe(fase);
    }
    expect(d({ tipo: null, mandadoPor: null, data: null }).titulo).toBe('Chegou um papel da Loja Centro');
    expect(d({ tipo: 'outro', data: null }).titulo).toBe('Marina mandou um papel da Loja Centro');
  });

  it('só o presidente recebe, com os botões da caixa e a versão que ele viu', () => {
    const s = situacaoDoMandado(papel(), as('2026-12-23', '15:11'));
    expect([leitorPodeIrA(s, { nivel: 'presidente' }), leitorPodeIrA(s, { nivel: 'gerente' }), leitorPodeIrA(s, {})]).toEqual([true, false, false]);
    expect(botoesDoAvisoDoLeitor(s, 'presidente').map((b) => [b.titulo, b.id])).toEqual([
      ['Guardar', `papel:cguardar:${ID}:v1`],
      ['Texto p/ advogado', `papel:ctexto:${ID}`],
      ['Descartar', `papel:cdescartar:${ID}`],
    ]);
    expect(botoesDoAvisoDoLeitor(s, 'gerente')).toEqual([]);
    const semLer = situacaoDoMandado(papel({ leu: 'sem_leitura', data: null, para: null }), as('2026-12-23', '15:11'));
    expect(botoesDoAvisoDoLeitor(semLer, 'presidente').map((b) => b.titulo)).toEqual(['Descartar']);
    expect(prazoDoAvisoDoLeitor(s)).toBe('2026-12-31');
    expect(semRespostaDoLeitor(s)).toBe('o prazo de 05/01/2027 corre, e o papel continua na caixa');
    expect([prazoDoAvisoDoLeitor(semLer), semRespostaDoLeitor(semLer)]).toEqual([null, 'o papel continua na caixa']);
  });
});

describe('o consumo fora do normal', () => {
  const mes = (m: string, consumo: number, dias = 30, mais: Partial<ConsumoDoMes> = {}): ConsumoDoMes => ({ tipo: 'luz', mes: `${m}-01`, dias, de: null, ate: null, consumo, medida: 'kwh', valor: 1, ...mais });
  const agora = mes('2026-12', 5180);
  const conta = (mais: Partial<ContaParaComparar> = {}): ContaParaComparar => ({
    tenantId: T, unidadeId: LOJA, loja: 'Loja Centro', fuso: null, agora, antes: baseDoConsumo(agora, [mes('2025-12', 4247.6)]), acimaDe: 15, papelId: ID, soPresidente: false, guardou: ANA, aberto: false, ...mais,
  });
  const deManha = as('2026-12-24', '10:00');

  it('só quando passa do ajuste, com o que comparar, e o novo só entre 9h e 21h da loja', () => {
    expect(consumoParaAvisar(conta(), deManha)).toBe(true); // 22% > 15%
    expect(consumoParaAvisar(conta({ acimaDe: 25 }), deManha)).toBe(false);
    expect(consumoParaAvisar(conta({ acimaDe: 22 }), deManha)).toBe(false); // "mais de" é mais de
    expect(consumoParaAvisar(conta({ acimaDe: null }), deManha)).toBe(false); // "Não avisar"
    expect(consumoParaAvisar(conta({ antes: null }), deManha)).toBe(false);
    expect(consumoParaAvisar(conta({ antes: { ...mes('2025-12', 6000), media: null } }), deManha)).toBe(false);
    expect([as('2026-12-24', '08:59'), as('2026-12-24', '20:59'), as('2026-12-24', '21:00')].map((q) => consumoParaAvisar(conta(), q))).toEqual([false, true, false]);
    // O que já está aberto não fecha de noite para reabrir de manhã.
    expect(consumoParaAvisar(conta({ aberto: true }), as('2026-12-24', '23:00'))).toBe(true);
    // Sem o ano passado, a média de três meses ou mais; com dois, não se diz nada.
    const media = (n: number) => baseDoConsumo(agora, ['2026-09', '2026-10', '2026-11'].slice(-n).map((m) => mes(m, 4200)));
    expect(consumoParaAvisar(conta({ antes: media(3) }), deManha)).toBe(true);
    expect(consumoParaAvisar(conta({ antes: media(2) }), deManha)).toBe(false);
  });

  it('a conta à mostra, dos dois lados por dia, e o que olhar: nenhum aparelho é culpado', () => {
    const s = situacaoDoConsumo(conta(), null)!;
    expect(s).toMatchObject({ tipo: 'consumo_fora_do_normal', chave: `consumo:${LOJA}:luz:2026-12`, titulo: 'Luz · Loja Centro: 22% acima do normal por dia em dezembro' });
    expect(s.detalhe).toBe(
      'Dezembro de 2026: 5.180 kWh em 30 dias, 172,7 kWh por dia.\nDezembro de 2025: 4.247,6 kWh em 30 dias, 141,6 kWh por dia.\n\nVale olhar a porta da câmara fria e o que fica ligado à noite.',
    );
    expect(s.dados).toEqual({ marco: 'subiu', papelId: ID, soPresidente: false, guardou: ANA, venda: null });
    expect(s.detalhe).not.toMatch(/culpa|defeito|estragad|quebrad|por causa/i);
    expect(situacaoDoConsumo(conta({ antes: null }), null)).toBeNull();
  });

  it('a venda dos dois períodos ao lado, só no texto de quem vê valores', () => {
    const s = situacaoDoConsumo(conta(), 4)!;
    expect(s.detalhe).not.toContain('venda');
    expect((s.dados as any).detalheComValor).toContain('\n\nA venda subiu 4% no mesmo período. Vale olhar a porta da câmara fria');
    expect((situacaoDoConsumo(conta(), -3)!.dados as any).detalheComValor).toContain('A venda caiu 3% no mesmo período.');
  });

  it('com a média, diz de quantos meses; a água e o gás levam a sua medida e o que olhar', () => {
    const antes = baseDoConsumo(agora, ['2026-09', '2026-10', '2026-11'].map((m) => mes(m, 4200)));
    expect(situacaoDoConsumo(conta({ antes }), null)!.detalhe).toContain('A média de 3 meses anteriores: 12.600 kWh em 90 dias, 140 kWh por dia.');
    const agua = mes('2026-12', 60, 30, { tipo: 'agua', medida: 'm3' });
    const s = situacaoDoConsumo(conta({ agora: agua, antes: baseDoConsumo(agua, [mes('2025-12', 45, 30, { tipo: 'agua', medida: 'm3' })]) }), null)!;
    expect(s.titulo).toBe('Água · Loja Centro: 33% acima do normal por dia em dezembro');
    expect(s.detalhe).toContain('60 m³ em 30 dias, 2 m³ por dia.');
    expect(s.detalhe).toContain('Vale olhar torneira, descarga e vazamento.');
  });

  it('um aviso por conta, da loja e do mês; quem guardou já viu; o papel reservado, só ao presidente', () => {
    expect(chaveDoConsumo(LOJA, agora)).toBe(`consumo:${LOJA}:luz:2026-12`);
    const s = situacaoDoConsumo(conta(), null)!;
    expect(guardouAConta(s, ANA)).toBe(true);
    expect([leitorPodeIrA(s, { nivel: 'presidente', colaboradorId: ANA }), leitorPodeIrA(s, { nivel: 'gerente', colaboradorId: ID }), leitorPodeIrA(s, { nivel: 'presidente', colaboradorId: ID })]).toEqual([false, true, true]);
    const reservado = situacaoDoConsumo(conta({ soPresidente: true }), null)!;
    expect([leitorPodeIrA(reservado, { nivel: 'gerente', colaboradorId: ID }), leitorPodeIrA(reservado, { nivel: 'presidente', colaboradorId: ID })]).toEqual([false, true]);
    expect(guardouAConta({ tipo: 'boleto_vencendo', dados: { guardou: ANA } }, ANA)).toBe(false);
  });

  it('o botão só abre o papel; pela conexão por QR Code o aviso sai sem ele', () => {
    const s = situacaoDoConsumo(conta(), null)!;
    const botoes = botoesDoAvisoDoLeitor(s, 'gerente');
    expect(botoes).toHaveLength(1);
    expect(botoes[0].titulo.length).toBeLessThanOrEqual(20);
    expect(botoes[0].id).toContain(ID);
    expect(botoesDoAvisoDoLeitor(situacaoDoConsumo(conta({ papelId: null }), null)!, 'gerente')).toEqual([]);
    expect(leitorPelaConexao(s, { texto: 'T', botoes }, true)).toEqual({ texto: 'T', botoes: [] });
    expect(leitorPelaConexao(s, { texto: 'T', botoes }, false)).toEqual({ texto: 'T', botoes });
    expect(leitorPelaConexao({ tipo: 'nota_sem_resposta' }, { texto: 'T', botoes }, true)).toEqual({ texto: 'T', botoes });
    expect([prazoDoAvisoDoLeitor(s), semRespostaDoLeitor(s)]).toEqual([null, 'nada muda: é só para você olhar']);
  });
});

describe('os outros avisos do Mister', () => {
  it('seguem como estavam', () => {
    expect(AVISOS_DO_LEITOR.map(ehAvisoDoLeitor)).toEqual([true, true]);
    const outro = { tipo: 'vencimento_da_lei', dados: { soPresidente: true, venceEm: '2027-01-05' } };
    expect([ehAvisoDoLeitor(outro.tipo), leitorPodeIrA(outro, { nivel: 'gerente' }), botoesDoAvisoDoLeitor(outro, 'presidente'), prazoDoAvisoDoLeitor(outro), semRespostaDoLeitor(outro)]).toEqual([false, true, [], null, null]);
  });
});
