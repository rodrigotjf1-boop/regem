import { balcaoAgora, balcaoNoResumo, linhaDoBalcao } from './balcao';
import { situacaoAgoraParaAsInstrucoes } from './situacao-agora';
import { instrucoesDoRobo, VERSAO_INSTRUCOES } from './robo-instrucoes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O BALCÃO DEPOIS DOS PEDIDOS (o "sim" do dono, 28/12/2026): até 05:30 nas noites de sexta e de sábado, até 03:00 nas outras. Dezembro
// de 2026: 25 é sexta, 26 sábado, 27 domingo; São Paulo = UTC-3.
const HORARIOS = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, ativo: dia !== 1, abre: '19:00', fecha: dia === 5 || dia === 6 ? '05:30' : '03:00' }));
const em = (iso: string) => new Date(`${iso}-03:00`);
const balcao = (quando: string, o: { caixaAberto?: boolean | null; especiais?: any[]; horarios?: any } = {}) =>
  balcaoAgora({ horarios: o.horarios ?? HORARIOS, especiais: o.especiais, caixaAberto: o.caixaAberto === undefined ? true : o.caixaAberto }, em(quando));
const especial = (o: any) => ({ data: '2026-12-26', dataFim: null, conjunto: 'todos', nome: 'Festa', abre: null, fecha: null, ...o });

describe('o balcão agora', () => {
  it('as noites do dono: na madrugada de sábado e de domingo vende até 05:30; nas outras, até 03:00', () => {
    expect(balcao('2026-12-26T04:40:00')).toMatchObject({ estado: 'vendendo', ate: '05:30' }); // a noite de sexta
    expect(balcao('2026-12-27T04:40:00')).toMatchObject({ estado: 'vendendo', ate: '05:30' }); // a noite de sábado
    expect(balcao('2026-12-28T02:40:00')).toMatchObject({ estado: 'vendendo', ate: '03:00' }); // a noite de domingo
    expect(balcao('2026-12-28T04:40:00')).toMatchObject({ estado: 'fechado', ate: null });
  });

  it('dentro do horário sem o caixa aberto, ou sem saber dele: não se confirma — nunca "vendendo" só pelo horário', () => {
    for (const caixaAberto of [false, null]) expect(balcao('2026-12-26T04:40:00', { caixaAberto })?.estado).toBe('sem_confirmar');
    expect(balcao('2026-12-28T04:40:00', { caixaAberto: true })?.estado).toBe('fechado'); // o caixa esquecido aberto não abre a loja
  });

  it('sem horário cadastrado (ou com todos os dias desligados): null, e o atendente não fala do balcão', () => {
    for (const horarios of [[], null, HORARIOS.map((h) => ({ ...h, ativo: false }))]) expect(balcaoAgora({ horarios, caixaAberto: true }, em('2026-12-26T04:40:00'))).toBeNull();
    expect(linhaDoBalcao(null)).toBeNull();
  });

  it('o dia especial da loja: fechada, o balcão também fecha; com outro horário, não se diz até que horas; só da entrega, não muda', () => {
    const fechada = balcao('2026-12-26T21:00:00', { especiais: [especial({ funcionamento: 'fechada' })] });
    expect(fechada?.estado).toBe('fechado');
    expect(fechada?.horarios.find((l) => l.dia === 'sábado')).toMatchObject({ fechada: true, soNestaData: '26/12 (Festa)' });
    const outro = [especial({ funcionamento: 'horario', abre: '19:00', fecha: '00:30' })];
    // A madrugada ainda é da noite especial; na noite seguinte, a hora volta.
    expect(balcao('2026-12-27T01:00:00', { especiais: outro })).toMatchObject({ estado: 'vendendo', ate: null });
    expect(balcao('2026-12-28T01:00:00', { especiais: outro })).toMatchObject({ estado: 'vendendo', ate: '03:00' });
    expect(balcao('2026-12-26T21:00:00', { especiais: outro })?.outroHorarioEm).toEqual(['26/12 (Festa)']);
    expect(balcao('2026-12-27T04:40:00', { especiais: [especial({ funcionamento: 'fechada', conjunto: 'entrega' })] })).toMatchObject({ estado: 'vendendo', ate: '05:30' });
  });

  it('o que o atendente lê: a linha de cada estado e o `balcao` do consultar_loja', () => {
    expect(linhaDoBalcao(balcao('2026-12-26T04:40:00'))).toBe('- Balcão (comprar pessoalmente na loja): VENDENDO agora, até 05:30.');
    expect(linhaDoBalcao(balcao('2026-12-26T04:40:00', { caixaAberto: null }))).toContain('não deu para confirmar se está vendendo agora');
    expect(linhaDoBalcao(balcao('2026-12-27T15:00:00'))).toBe('- Balcão (comprar pessoalmente na loja): fechado agora (abre às 19:00).');
    expect(linhaDoBalcao(balcao('2026-12-28T15:00:00'))).toBe('- Balcão (comprar pessoalmente na loja): fechado agora (abre ter 19:00).'); // segunda não abre
    const r = balcaoNoResumo(balcao('2026-12-26T04:40:00')!);
    expect(r.agora).toBe('Balcão (comprar pessoalmente na loja): VENDENDO agora, até 05:30.');
    expect(r.horariosDoBalcao.find((l) => l.dia === 'sexta')).toMatchObject({ abre: '19:00', fecha: '05:30', fechaNoDiaSeguinte: true });
    expect(r).not.toHaveProperty('atencao');
  });

  it('a linha entra na situação de agora só com o horário cadastrado, e a regra 3 diz como usar', () => {
    const menu: any = { tipos: { delivery: true }, abertoPorTipo: {}, fechaAs: {}, proximaAbertura: {}, loja: {} };
    const agora = em('2026-12-26T04:40:00');
    const com = situacaoAgoraParaAsInstrucoes(menu, null, agora, balcao('2026-12-26T04:40:00'));
    expect(com).toContain('- Balcão (comprar pessoalmente na loja): VENDENDO agora, até 05:30.');
    expect(situacaoAgoraParaAsInstrucoes(menu, null, agora)).not.toContain('Balcão');
    for (const fluxo of ['1', '2']) {
      const t = instrucoesDoRobo({ loja: 'Loja', agora: com }, fluxo).texto;
      expect(t).toContain('Só quando ela diz VENDENDO, com os pedidos daqui fechados');
      expect(t).toContain('Comprar no balcão NÃO é a retirada');
    }
    expect(VERSAO_INSTRUCOES >= '2026-12-28.f98').toBe(true);
  });
});
