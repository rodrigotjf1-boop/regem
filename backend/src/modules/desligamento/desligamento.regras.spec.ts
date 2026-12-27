import { encerraNoRegistro, lerDesligamento, mudaOContato, ultimoDiaEncerrado, type ContatoDoContador } from './desligamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const HOJE = '2026-12-28';
const recusado = (corpo: any): any => {
  try {
    lerDesligamento(corpo, HOJE);
  } catch (e: any) {
    return e.getResponse();
  }
  throw new Error('era para recusar');
};
const AVISO = { tipo: 'sem_justa_causa', avisoInicio: '2026-12-29', avisoOpcao: '7dias', avisoDias: 36 };

describe('o contato do contador', () => {
  it('muda com outro número, outro e-mail ou o cadastro antigo de volta; não com o mesmo número escrito de outro jeito', () => {
    const era: ContatoDoContador = { whatsapp: '(11) 90000-0000', email: 'fiscal@horizonte.exemplo', ativo: true };
    const muda = (depois: Partial<ContatoDoContador>, antes = era) => mudaOContato(antes, { ...antes, ...depois });
    for (const igual of [{}, { whatsapp: '+55 11 90000-0000' }, { whatsapp: '5511900000000' }, { email: ' Fiscal@Horizonte.exemplo ' }, { ativo: false }])
      expect([igual, muda(igual)]).toEqual([igual, false]);
    for (const outro of [{ whatsapp: '(11) 90000-0001' }, { whatsapp: 'a conferir' }, { email: 'novo@horizonte.exemplo' }, { email: null }])
      expect([outro, muda(outro)]).toEqual([outro, true]);
    expect(muda({ ativo: true }, { ...era, ativo: false })).toBe(true);
    expect(muda({ email: '' }, { ...era, email: null })).toBe(false);
  });
});

describe('lerDesligamento: o que a tela manda', () => {
  it('o aviso trabalhado: o primeiro dia é o 1º da conta, e o último dia é o fim do aviso', () => {
    const p = lerDesligamento({ ...AVISO, motivo: '  corte de custo ', enviarPonto: false }, HOJE);
    expect(p).toMatchObject({
      tipo: 'sem_justa_causa',
      motivo: 'corte de custo',
      aviso: { inicio: '2026-12-29', fim: '2027-02-02', opcao: '7dias' },
      ultimoDia: '2027-02-02',
      enviarPonto: false,
      contadorId: null,
      pontoInicio: '2026-09-29',
      pontoFim: HOJE,
    });
    // Conversa no dia 28, aviso do dia 29 ao dia 27 do mês seguinte: 30 dias, sem contar o da conversa (TST, Súmula 380).
    expect(lerDesligamento({ ...AVISO, avisoDias: undefined }, HOJE).ultimoDia).toBe('2027-01-27');
  });

  it('sem aviso: a data informada, ou hoje', () => {
    expect(lerDesligamento({ tipo: 'pedido_demissao', desligamentoData: '2027-01-15' }, HOJE)).toMatchObject({ aviso: null, ultimoDia: '2027-01-15', motivo: null });
    expect(lerDesligamento({ tipo: 'justa_causa' }, HOJE).ultimoDia).toBe(HOJE);
    // O registro atrasado de quem saiu há anos é aceito.
    expect(lerDesligamento({ tipo: 'acordo', desligamentoData: '2019-03-01' }, HOJE).ultimoDia).toBe('2019-03-01');
  });

  it('o que não serve é recusado com o motivo, e nada é consertado calado', () => {
    expect(recusado({}).code).toBe('DESLIGAMENTO_TIPO');
    expect(recusado(null).code).toBe('DESLIGAMENTO_TIPO');
    expect(recusado({ tipo: 'demitir' }).code).toBe('DESLIGAMENTO_TIPO');
    // Aviso pela metade não vira saída imediata.
    expect(recusado({ tipo: 'sem_justa_causa', avisoInicio: '2026-12-29' }).code).toBe('DESLIGAMENTO_AVISO');
    expect(recusado({ tipo: 'sem_justa_causa', avisoOpcao: '2h' }).code).toBe('DESLIGAMENTO_AVISO');
    expect(recusado({ ...AVISO, avisoOpcao: '3h' }).code).toBe('DESLIGAMENTO_AVISO');
    // 15 dias não viram 30, nem 120 viram 90.
    for (const avisoDias of [15, 29, 91, 120, 30.5, 'trinta', -30]) expect(recusado({ ...AVISO, avisoDias }).code).toBe('DESLIGAMENTO_AVISO');
    // Aviso trabalhado é só da dispensa sem justa causa.
    expect(recusado({ ...AVISO, tipo: 'justa_causa' }).code).toBe('DESLIGAMENTO_AVISO');
    // Dia que não existe e ano trocado.
    expect(recusado({ ...AVISO, avisoInicio: '2027-02-30' }).code).toBe('DESLIGAMENTO_DATA');
    expect(recusado({ ...AVISO, avisoInicio: '2062-12-29' }).code).toBe('DESLIGAMENTO_DATA');
    expect(recusado({ tipo: 'acordo', desligamentoData: '2072-01-15' }).code).toBe('DESLIGAMENTO_DATA');
    expect(recusado({ tipo: 'acordo', desligamentoData: '15/01/2027' }).code).toBe('DESLIGAMENTO_DATA');
    expect(recusado({ tipo: 'acordo', motivo: 'x'.repeat(501) }).code).toBe('DESLIGAMENTO_MOTIVO');
    expect(recusado({ tipo: 'acordo', motivo: { a: 1 } }).code).toBe('DESLIGAMENTO_MOTIVO');
    expect(recusado({ tipo: 'acordo', status: 'ativo' }).code).toBe('DESLIGAMENTO_CAMPO');
    expect(recusado({ tipo: 'acordo', enviarPonto: true }).message).toContain('contador');
    expect(recusado({ tipo: 'acordo', enviarPonto: 'talvez' }).message).toContain('enviarPonto');
    expect(recusado({ tipo: 'acordo', pontoInicio: '2026-12-20', pontoFim: '2026-12-01' }).code).toBe('DESLIGAMENTO_DATA');
  });
});

describe('até quando vale o acesso', () => {
  const p = (tipo: any, ultimoDia: string, comAviso = false) => ({ tipo, ultimoDia, aviso: comAviso ? { inicio: '2026-12-01', fim: ultimoDia, opcao: '2h' as const } : null });

  it('a justa causa encerra no registro; quem ainda vai trabalhar fica até o último dia', () => {
    expect(encerraNoRegistro(p('justa_causa', '2027-01-10'), HOJE)).toBe(true);
    expect(encerraNoRegistro(p('pedido_demissao', '2027-01-10'), HOJE)).toBe(false);
    expect(encerraNoRegistro(p('experiencia', '2026-12-29'), HOJE)).toBe(false);
    // Saída de hoje ou de antes: na hora, como sempre foi.
    expect(encerraNoRegistro(p('pedido_demissao', HOJE), HOJE)).toBe(true);
    expect(encerraNoRegistro(p('acordo', '2026-12-01'), HOJE)).toBe(true);
    // No aviso, o último dia ainda é de trabalho.
    expect(encerraNoRegistro(p('sem_justa_causa', HOJE, true), HOJE)).toBe(false);
    expect(encerraNoRegistro(p('sem_justa_causa', '2026-12-27', true), HOJE)).toBe(true);
  });

  it('a rotina encerra ao meio-dia seguinte: quem fecha de madrugada ainda registra a saída', () => {
    const em = (hora: string, folga = 0) => ultimoDiaEncerrado(new Date(`2027-01-11T${hora}:00-03:00`), folga);
    expect(em('00:30')).toBe('2027-01-09'); // o turno da noite do dia 10 ainda está aberto
    expect(em('11:59')).toBe('2027-01-09');
    expect(em('12:00')).toBe('2027-01-10');
    expect(em('23:59')).toBe('2027-01-10');
    // A nuvem espera meia hora a mais, para o corte da loja chegar primeiro.
    expect(em('12:11', 30)).toBe('2027-01-09');
    expect(em('12:41', 30)).toBe('2027-01-10');
    // A virada do ano e do mês.
    expect(ultimoDiaEncerrado(new Date('2027-01-01T15:00:00-03:00'))).toBe('2026-12-31');
    expect(ultimoDiaEncerrado(new Date('2027-03-01T08:00:00-03:00'))).toBe('2027-02-27');
  });
});
