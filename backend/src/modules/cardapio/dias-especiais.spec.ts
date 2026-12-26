import type { DiaEspecialDoHorario } from '../../common/horario-da-data';
import { conferirDiaEspecial, juntarOsPares, linhaDoAtendente, linhasDoDia, situacaoDosDiasEspeciais, textoDoAviso } from './dias-especiais';
import { situacaoAgoraParaAsInstrucoes } from './situacao-agora';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Os dias especiais (H1, mig 512; protótipo `mockups/regem-dias-especiais.html`, aprovado em 27/11/2026).
const HOJE = '2026-12-20';
const esp = (e: Partial<DiaEspecialDoHorario>): DiaEspecialDoHorario => ({
  data: '2026-12-25', dataFim: null, nome: 'Natal', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos', avisoAntes: true, ...e,
});
const em = (dia: string, hhmm: string) => new Date(`${dia}T${hhmm}:00-03:00`);

describe('conferir o dia especial (o que a tela manda)', () => {
  it('fechada: o padrão liga o aviso e a pausa; o nome é aparado', () => {
    const r: any = conferirDiaEspecial({ data: '2026-12-25', nome: '  Natal  ', funcionamento: 'fechada' }, HOJE);
    expect(r).toEqual({
      ok: true,
      v: { data: '2026-12-25', dataFim: null, nome: 'Natal', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos', avisoAntes: true, pausarCanais: true, feriadoChave: null },
    });
  });

  it('outro horário: exige as duas horas e o aviso nasce desligado (decisão 6); horário normal não avisa nem pausa', () => {
    expect(conferirDiaEspecial({ data: '2026-12-24', nome: 'Véspera', funcionamento: 'horario' }, HOJE)).toEqual({ ok: false, erro: 'Escolha a hora em que abre e a hora em que fecha.' });
    expect(conferirDiaEspecial({ data: '2026-12-24', nome: 'Véspera', funcionamento: 'horario', abre: '18:00', fecha: '18:00' }, HOJE)).toMatchObject({ ok: false });
    const r: any = conferirDiaEspecial({ data: '2026-12-24', nome: 'Véspera', funcionamento: 'horario', abre: '18:00', fecha: '21:00' }, HOJE);
    expect(r.v).toMatchObject({ abre: '18:00', fecha: '21:00', avisoAntes: false, pausarCanais: true });
    const n: any = conferirDiaEspecial({ data: '2026-12-31', nome: 'Réveillon', funcionamento: 'normal', avisoAntes: true }, HOJE);
    expect(n.v).toMatchObject({ funcionamento: 'normal', avisoAntes: false, pausarCanais: false, abre: null });
  });

  // 26/12/2026, o dono: "não dá para cadastrar uma hora para delivery e uma para retirada pela caixa".
  it('uma hora para o delivery e outra para a retirada: um dia só na tela, uma linha para cada no banco', () => {
    const base = { data: '2026-12-31', nome: 'Véspera', funcionamento: 'horario', abre: '19:00', fecha: '22:00' };
    const v = (dto: any) => (conferirDiaEspecial({ ...base, ...dto }, HOJE) as any).v;
    const dois = v({ abreRetirada: '19:00', fechaRetirada: '00:30' });
    expect(dois).toMatchObject({ conjunto: 'todos', abre: '19:00', fecha: '22:00', retirada: { abre: '19:00', fecha: '00:30' } });
    expect(linhasDoDia(dois).map((l) => [l.conjunto, l.abre, l.fecha, l.nome])).toEqual([['entrega', '19:00', '22:00', 'Véspera'], ['retirada', '19:00', '00:30', 'Véspera']]);
    // Só "a retirada fecha às 00:30": ela abre com o delivery.
    expect(v({ fechaRetirada: '00:30' }).retirada).toEqual({ abre: '19:00', fecha: '00:30' });
    // Iguais, vazias, só para um dos dois ou fora do "outro horário": um horário só.
    for (const dto of [
      { abreRetirada: '19:00', fechaRetirada: '22:00' },
      { abreRetirada: null, fechaRetirada: null },
      { abreRetirada: '', fechaRetirada: '' },
      { conjunto: 'entrega', abreRetirada: '19:00', fechaRetirada: '00:30' },
      { funcionamento: 'fechada', abreRetirada: '19:00', fechaRetirada: '00:30' },
      { funcionamento: 'normal', abreRetirada: '19:00', fechaRetirada: '00:30' },
    ]) {
      expect(v(dto).retirada).toBeUndefined();
      expect(linhasDoDia(v(dto))).toHaveLength(1);
    }
    expect(conferirDiaEspecial({ ...base, abreRetirada: '19h', fechaRetirada: '00:30' }, HOJE)).toEqual({ ok: false, erro: 'Escolha a hora em que a retirada abre e a hora em que ela fecha.' });
    expect(conferirDiaEspecial({ ...base, abreRetirada: '20:00', fechaRetirada: '20:00' }, HOJE)).toEqual({ ok: false, erro: 'A hora de abrir e a de fechar da retirada são iguais.' });
  });

  it('a lista junta o par da mesma data e do mesmo nome; o que não é par fica como está', () => {
    const horario = { funcionamento: 'horario' as const, abre: '19:00', fecha: '22:00' };
    const e = esp({ ...horario, id: 'e', conjunto: 'entrega' });
    const r = esp({ ...horario, id: 'r', conjunto: 'retirada', fecha: '00:30' });
    for (const lista of [[e, r], [r, e]])
      expect(juntarOsPares(lista)).toEqual([{ ...e, conjunto: 'todos', retirada: { abre: '19:00', fecha: '00:30' } }]);
    for (const outro of [{ data: '2026-12-26' }, { dataFim: '2026-12-26' }, { nome: 'Obra' }, { funcionamento: 'fechada' as const }, { conjunto: 'entrega' as const }])
      expect(juntarOsPares([e, { ...r, ...outro }])).toEqual([e, { ...r, ...outro }]);
    // O par em dobro (a loja e a nuvem criaram o mesmo, ERR-640): um para cada, nenhum some.
    expect(juntarOsPares([e, r, { ...e, id: 'e2' }, { ...r, id: 'r2' }])).toHaveLength(2);
  });

  it('as recusas: passado, data inválida, "até" antes do dia, período longo, nome vazio ou longo, liga/desliga fora de true/false', () => {
    const base = { nome: 'Natal', funcionamento: 'fechada' };
    expect(conferirDiaEspecial({ ...base, data: '2026-12-19' }, HOJE)).toEqual({ ok: false, erro: 'Escolha hoje ou um dia à frente.' });
    expect(conferirDiaEspecial({ ...base, data: '2026-02-30' }, HOJE)).toEqual({ ok: false, erro: 'Escolha o dia.' });
    expect(conferirDiaEspecial({ ...base, data: '2026-12-25', dataFim: '2026-12-24' }, HOJE)).toMatchObject({ ok: false });
    expect(conferirDiaEspecial({ ...base, data: '2026-12-25', dataFim: '2027-03-01' }, HOJE)).toEqual({ ok: false, erro: 'O período pode ter até 60 dias.' });
    expect(conferirDiaEspecial({ ...base, data: '2026-12-25', nome: '   ' }, HOJE)).toMatchObject({ ok: false });
    expect(conferirDiaEspecial({ ...base, data: '2026-12-25', nome: 'x'.repeat(41) }, HOJE)).toMatchObject({ ok: false });
    expect(conferirDiaEspecial({ ...base, data: '2026-12-25', funcionamento: 'aberta' }, HOJE)).toMatchObject({ ok: false });
    expect(conferirDiaEspecial({ ...base, data: '2026-12-25', avisoAntes: 'sim' }, HOJE)).toMatchObject({ ok: false });
    expect(conferirDiaEspecial({ ...base, data: '2026-12-25', conjunto: 'mesa' }, HOJE)).toMatchObject({ ok: false });
    // o "até" igual ao dia vira um dia só; hoje vale
    expect((conferirDiaEspecial({ ...base, data: HOJE, dataFim: HOJE }, HOJE) as any).v.dataFim).toBeNull();
  });
});

describe('o que o cliente e o atendente leem', () => {
  it('o aviso: o dia, o período e o outro horário (com a madrugada)', () => {
    expect(textoDoAviso(esp({}))).toBe('Sexta, 25/12, estaremos fechados (Natal).');
    expect(textoDoAviso(esp({ data: '2027-01-12', dataFim: '2027-01-14', nome: 'Reforma da cozinha' }))).toBe('De 12/01 a 14/01, estaremos fechados (Reforma da cozinha).');
    expect(textoDoAviso(esp({ data: '2026-12-24', nome: 'Véspera de Natal', funcionamento: 'horario', abre: '18:00', fecha: '21:00' }))).toBe(
      'Quinta, 24/12, abriremos das 18:00 às 21:00 (Véspera de Natal).',
    );
    expect(textoDoAviso(esp({ funcionamento: 'horario', abre: '20:00', fecha: '02:00' }))).toContain('das 20:00 às 02:00 do dia seguinte');
  });

  // A madrugada de 26/12/2026: à meia-noite o Natal saía de tudo e o atendente respondia pelo horário das sextas comuns.
  it('o dia especial de ontem vale até o meio-dia (a loja que fecha de madrugada); sem um, o campo nem vem', () => {
    const natal = esp({ funcionamento: 'horario', abre: '19:00', fecha: '00:30' });
    const s = situacaoDosDiasEspeciais([natal], em('2026-12-26', '00:50'));
    expect(s.hoje).toBeNull();
    expect(s.proximos).toEqual([]);
    expect(s.ontem).toEqual([{ data: '2026-12-25', dataFim: null, nome: 'Natal', funcionamento: 'horario', abre: '19:00', fecha: '00:30', conjunto: 'todos' }]);
    expect(situacaoDosDiasEspeciais([natal], em('2026-12-26', '12:00'))).not.toHaveProperty('ontem');
    expect(situacaoDosDiasEspeciais([natal], em('2026-12-25', '10:00'))).not.toHaveProperty('ontem');
    // o período que ainda vale hoje não é "de ontem"
    expect(situacaoDosDiasEspeciais([esp({ dataFim: '2026-12-27' })], em('2026-12-26', '00:50'))).not.toHaveProperty('ontem');
    // nas instruções: a noite que passou, e não a lista dos próximos
    const t = situacaoAgoraParaAsInstrucoes(
      { tipos: { delivery: true, retirada: true }, abertoPorTipo: { entrega: false, retirada: false }, proximaAbertura: { entrega: 'hoje 19:00', retirada: 'hoje 19:00' }, loja: { pagamentos: [] }, diasEspeciais: s } as any,
      null,
      em('2026-12-26', '00:50'),
    );
    expect(t).toContain('- A noite que passou teve horário especial:');
    expect(t).toContain('00:30');
  });

  it('a situação: hoje, o aviso só nos 3 dias antes (e só com o aviso ligado), e o "horário normal" fora da lista', () => {
    const lista = [
      esp({}),
      esp({ data: '2026-12-24', nome: 'Véspera de Natal', funcionamento: 'horario', abre: '18:00', fecha: '21:00', avisoAntes: false }),
      esp({ data: '2026-12-31', nome: 'Réveillon', funcionamento: 'normal' }),
    ];
    const s20 = situacaoDosDiasEspeciais(lista, em('2026-12-20', '19:00'));
    expect(s20.hoje).toBeNull();
    expect(s20.aviso).toBeNull(); // 25/12 está a 5 dias; a véspera não avisa
    expect(s20.proximos.map((p) => p.nome)).toEqual(['Natal', 'Véspera de Natal']);
    const s22 = situacaoDosDiasEspeciais(lista, em('2026-12-22', '19:00'));
    expect(s22.aviso).toEqual({ data: '2026-12-25', nome: 'Natal', texto: 'Sexta, 25/12, estaremos fechados (Natal).' });
    const s25 = situacaoDosDiasEspeciais(lista, em('2026-12-25', '19:00'));
    expect(s25.hoje).toEqual({ nome: 'Natal', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos' });
    expect(s25.aviso).toBeNull();
  });

  // ERR-1981: o dia especial só da entrega (ou só da retirada) saía ao cliente e ao atendente como se fosse a loja toda.
  describe('o dia especial de um horário só (o delivery ou a retirada)', () => {
    const entrega = esp({ conjunto: 'entrega' });
    const retirada = esp({ conjunto: 'retirada' });
    const as = (e: Partial<DiaEspecialDoHorario>, abre: string, fecha: string) => esp({ ...e, funcionamento: 'horario', abre, fecha });
    const natal = em('2026-12-25', '15:00');
    const vespera = em('2026-12-24', '15:00');

    it('o aviso de 3 dias antes diz qual dos dois muda', () => {
      expect(textoDoAviso(entrega)).toBe('Sexta, 25/12, não teremos entrega (Natal).');
      expect(textoDoAviso(retirada)).toBe('Sexta, 25/12, não teremos retirada na loja (Natal).');
      expect(textoDoAviso(as({ conjunto: 'entrega' }, '18:00', '21:00'))).toBe('Sexta, 25/12, entregaremos das 18:00 às 21:00 (Natal).');
      expect(textoDoAviso(as({ conjunto: 'retirada' }, '18:00', '02:00'))).toBe('Sexta, 25/12, a retirada na loja será das 18:00 às 02:00 do dia seguinte (Natal).');
    });

    it('a situação de hoje leva a que horário vale', () => {
      expect(situacaoDosDiasEspeciais([entrega], natal).hoje).toEqual({ nome: 'Natal', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'entrega' });
      expect(situacaoDosDiasEspeciais([retirada], natal).hoje).toMatchObject({ conjunto: 'retirada' });
    });

    it('um para cada na mesma data: os dois juntos (no dia e no aviso), em qualquer ordem da lista; iguais, a loja toda', () => {
      const daRetirada = as({ conjunto: 'retirada' }, '18:00', '21:00');
      for (const lista of [[entrega, daRetirada], [daRetirada, entrega]]) {
        expect(situacaoDosDiasEspeciais(lista, natal).hoje).toEqual({
          nome: 'Natal', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'entrega',
          retirada: { nome: 'Natal', funcionamento: 'horario', abre: '18:00', fecha: '21:00' },
        });
        expect(situacaoDosDiasEspeciais(lista, vespera).aviso?.texto).toBe('Sexta, 25/12, não teremos entrega e a retirada na loja será das 18:00 às 21:00 (Natal).');
      }
      // O da retirada sem o aviso ligado não entra na faixa: só se anuncia o que a loja pediu.
      expect(situacaoDosDiasEspeciais([entrega, { ...daRetirada, avisoAntes: false }], vespera).aviso?.texto).toBe('Sexta, 25/12, não teremos entrega (Natal).');
      expect(situacaoDosDiasEspeciais([entrega, retirada], natal).hoje).toEqual({ nome: 'Natal', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos' });
      expect(situacaoDosDiasEspeciais([entrega, retirada], vespera).aviso?.texto).toBe('Sexta, 25/12, estaremos fechados (Natal).');
    });

    it('a loja de um jeito só: o da entrega vale para a loja toda, e o do jeito que ela não oferece não aparece', () => {
      const soEntrega = { entrega: true, retirada: false };
      expect(situacaoDosDiasEspeciais([entrega], natal, soEntrega).hoje).toMatchObject({ conjunto: 'todos' });
      expect(situacaoDosDiasEspeciais([entrega], vespera, soEntrega).aviso?.texto).toBe('Sexta, 25/12, estaremos fechados (Natal).');
      expect(situacaoDosDiasEspeciais([retirada], natal, soEntrega)).toEqual({ hoje: null, aviso: null, proximos: [] });
      expect(situacaoDosDiasEspeciais([retirada], natal, { entrega: false, retirada: true }).hoje).toMatchObject({ conjunto: 'todos' });
    });

    it('o atendente: não diz que a loja não abre quando só a entrega fecha', () => {
      const dizer = (lista: DiaEspecialDoHorario[]) =>
        situacaoAgoraParaAsInstrucoes(
          { tipos: { delivery: true, retirada: true }, abertoPorTipo: {}, proximaAbertura: {}, loja: { pagamentos: ['entrega'] }, diasEspeciais: situacaoDosDiasEspeciais(lista, natal) },
          null,
          natal,
        );
      const so = dizer([entrega]);
      expect(so).toContain('- Hoje é dia especial (Natal): hoje não há entrega; a retirada segue o horário dela. Diga o motivo e quando volta.');
      expect(so).not.toContain('a loja não abre hoje');
      expect(dizer([as({ conjunto: 'retirada' }, '18:00', '21:00')])).toContain('(Natal): a retirada hoje é das 18:00 às 21:00; a entrega segue o horário dela.');
      expect(dizer([entrega, as({ conjunto: 'retirada' }, '18:00', '21:00')])).toContain('(Natal): hoje não há entrega; a retirada hoje é das 18:00 às 21:00.');
      expect(dizer([as({}, '18:00', '21:00')])).toContain('(Natal): a loja abre das 18:00 às 21:00.');
    });
  });

  it('o atendente: a linha de cada dia e, nas instruções, a regra do feriado sem resposta (decisão 3)', () => {
    expect(linhaDoAtendente({ data: '2026-12-25', dataFim: null, nome: 'Natal', funcionamento: 'fechada', abre: null, fecha: null, conjunto: 'todos' })).toBe('Sexta, 25/12 (Natal) — fechada');
    expect(linhaDoAtendente({ data: '2026-12-24', dataFim: null, nome: 'Véspera', funcionamento: 'horario', abre: '18:00', fecha: '21:00', conjunto: 'entrega' })).toBe(
      'Quinta, 24/12 (Véspera) — das 18:00 às 21:00 (só a entrega)',
    );
    const menu: any = {
      tipos: { delivery: true },
      abertoPorTipo: { entrega: false },
      proximaAbertura: { entrega: 'sáb 18:00' },
      loja: { pagamentos: ['entrega'] },
      diasEspeciais: situacaoDosDiasEspeciais([esp({})], em('2026-12-25', '19:00')),
    };
    const t = situacaoAgoraParaAsInstrucoes(menu, null, em('2026-12-25', '19:00'));
    expect(t).toContain('- Hoje é dia especial (Natal): a loja não abre hoje.');
    expect(t).toContain('- Dias especiais (nestas datas vale este horário, não o da semana): Sexta, 25/12 (Natal) — fechada.');
    expect(t).toContain('Feriado ou data que não está aqui: vale o horário daquele dia da semana.');
    const sem = situacaoAgoraParaAsInstrucoes({ ...menu, diasEspeciais: undefined }, null, em('2026-12-25', '19:00'));
    expect(sem).toContain('Nenhum dia especial nos próximos 30 dias');
  });
});
