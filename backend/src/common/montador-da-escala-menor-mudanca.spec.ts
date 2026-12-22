// A menor mudança (E3, EC-7): a escala que já existe fica como está e só muda o que a lei, uma regra obrigatória ou um turno sem
// gente pede; os próximos 7 dias, só pelo turno sem gente ou pela lei; a preferência muda a escala só quando a loja pede.
import { diasDaMontagem, horarioDoTurno, montarEscala, type EntradaDoMontador, type ModoDaMontagem, type TurnoAtual } from './montador-da-escala';
import { avisosDaLei, entrada, F, fixo, pessoa, pronta, regra, REGRAS, trabalha, type Pronta } from './montador-da-escala.teste-spec';
import { comOsFatos, conferirRegrasDaLoja, diaDaSemana, diasDe, type RegraNaConferencia } from './regras-da-loja';
import { somarDias } from './data';

jest.setTimeout(60_000);

const DE = '2027-02-01';
const ATE = '2027-02-28';

const atualDe = (r: Pronta, e: EntradaDoMontador): TurnoAtual[] =>
  r.turnos.map((t) => ({ colaboradorId: t.colaboradorId, data: t.data, etiquetaId: t.etiquetaId, funcaoId: t.funcaoId, turnoId: t.turnoId, ...horarioDoTurno(t, e.turnos) }));
const dias = (l: { colaboradorId: string; data: string }[]) => new Set(l.map((t) => `${t.colaboradorId} ${t.data}`));
/** Os dias que mudaram: "+ pessoa dia" entrou, "- pessoa dia" saiu. */
function mudou(antes: TurnoAtual[], r: Pronta): string[] {
  const a = dias(antes);
  const b = dias(r.turnos);
  return [...[...a].filter((x) => !b.has(x)).map((x) => `- ${x}`), ...[...b].filter((x) => !a.has(x)).map((x) => `+ ${x}`)].sort();
}

describe('a escala que já existe', () => {
  let regras: RegraNaConferencia[];
  let atual: TurnoAtual[];
  const de = (modo: ModoDaMontagem, extra: Partial<EntradaDoMontador> = {}) => entrada(DE, ATE, { regras, atual, modo, perto: somarDias(DE, -1), ...extra });

  beforeAll(async () => {
    regras = REGRAS();
    const e = entrada(DE, ATE, { regras });
    atual = atualDe(pronta(await montarEscala(e)), e);
  });

  it('sem nada para resolver, nada muda', async () => {
    const r = pronta(await montarEscala(de('menor_mudanca')));
    expect(mudou(atual, r)).toEqual([]);
    expect(r.provada).toBe(true);
  });

  it('a troca feita à mão, dentro da lei, sobrevive; do zero, não é olhada', async () => {
    // A Dora e a Edna trocam a folga entre si num dia em que uma trabalha e a outra não (as duas são da cozinha).
    const tem = dias(atual);
    const semana = diasDe('2027-02-08', '2027-02-14');
    const troca = semana.flatMap((x) => semana.map((y) => [x, y])).find(([x, y]) => {
      const nova = atual.filter((t) => !(t.colaboradorId === 'Dora' && t.data === x) && !(t.colaboradorId === 'Edna' && t.data === y));
      if (!(tem.has(`Dora ${x}`) && !tem.has(`Dora ${y}`) && tem.has(`Edna ${y}`) && !tem.has(`Edna ${x}`))) return false;
      const e = de('menor_mudanca');
      const doDia = (t: { colaboradorId: string; data: string }, d: string) => ({ ...(atual.find((z) => z.colaboradorId === t.colaboradorId) as TurnoAtual), data: d });
      const mao = [...nova, doDia({ colaboradorId: 'Dora', data: y }, y), doDia({ colaboradorId: 'Edna', data: x }, x)];
      const linhas = mao.map((t) => ({ ...t, daLoja: true }));
      return conferirRegrasDaLoja({ ...e, dias: linhas }).every((z) => z.cumprida) && !avisosDaLei(e, { turnos: mao.map((t) => ({ ...t, pausaInicio: null, pausaFim: null })) } as unknown as Pronta).length;
    });
    if (!troca) throw new Error('nenhuma troca possível na semana: a escala de base mudou, escolher outra semana');
    const [x, y] = troca;
    const base = (p: string) => atual.find((z) => z.colaboradorId === p) as TurnoAtual;
    const mao = [
      ...atual.filter((t) => !(t.colaboradorId === 'Dora' && t.data === x) && !(t.colaboradorId === 'Edna' && t.data === y)),
      { ...base('Dora'), data: y },
      { ...base('Edna'), data: x },
    ];
    const r = pronta(await montarEscala(de('menor_mudanca', { atual: mao })));
    expect(mudou(mao, r)).toEqual([]);
    const doZero = pronta(await montarEscala(de('do_zero', { atual: mao })));
    expect(mudou(mao, doZero)).not.toEqual([]);
  });

  it('a folga a mais que a loja deu na semana não volta a ser trabalho', async () => {
    const dia = atual.find((t) => t.colaboradorId === 'Clara' && t.data >= '2027-02-15' && ![5, 6, 0].includes(diaDaSemana(t.data))) as TurnoAtual;
    // Sem a regra "todas 5x2" (com ela, a semana de 4 dias seria uma regra quebrada).
    const semTipo = regras.filter((x) => x.tipo !== 'tipo_escala');
    const mao = atual.filter((t) => t !== dia);
    const r = pronta(await montarEscala(de('menor_mudanca', { atual: mao, regras: semTipo })));
    expect(mudou(mao, r)).toEqual([]);
  });

  it('férias no meio do mês: saem os turnos da pessoa, e as outras só mudam para cobrir', async () => {
    const ferias = regra('fato', { colaboradorId: 'Edna', de: '2027-02-15', ate: '2027-02-28', oQue: 'ferias' });
    const e = de('menor_mudanca', { regras: [...regras, ferias] });
    const r = pronta(await montarEscala(e));
    expect(avisosDaLei(e, r)).toEqual([]);
    const m = mudou(atual, r);
    const dela = m.filter((x) => x.includes('Edna'));
    expect(dela).toEqual(atual.filter((t) => t.colaboradorId === 'Edna' && t.data >= '2027-02-15').map((t) => `- Edna ${t.data}`).sort());
    const doZero = pronta(await montarEscala({ ...e, modo: 'do_zero' }));
    expect(r.semGente.length).toBe(doZero.semGente.length);
    // Do zero, a mesma cobertura mexe em mais que o dobro de dias.
    expect(2 * (m.length - dela.length)).toBeLessThan(mudou(atual, doZero).filter((x) => !x.includes('Edna')).length);
    expect(m.every((x) => x.slice(-10) >= '2027-02-08')).toBe(true);
  });

  it('a preferência não cumprida não mexe em ninguém; quando a loja pede, cumpre mudando o menos que dá', async () => {
    // A Bia prefere folgar no dia em que trabalha em todas as semanas da escala.
    const ocupado = [1, 2, 3, 4].map((n) => ({ n, folgas: diasDe(DE, ATE).filter((d) => diaDaSemana(d) === n && !dias(atual).has(`Bia ${d}`)).length })).sort((a, b) => a.folgas - b.folgas)[0];
    const quer = regra('preferencia', { colaboradorId: 'Bia', oQue: 'folgar_em', dias: [ocupado.n] });
    const antes = conferirRegrasDaLoja({ ...de('menor_mudanca'), regras: [quer], dias: atual.map((t) => ({ ...t, daLoja: true })) })[0].total;
    expect(antes).toBeGreaterThan(0);

    const fica = pronta(await montarEscala(de('menor_mudanca', { regras: [...regras, quer] })));
    expect(mudou(atual, fica)).toEqual([]);
    expect(fica.regras.find((x) => x.regraId === quer.id)).toMatchObject({ cumprida: false, total: antes });

    const e = de('preferencias', { regras: [...regras, quer] });
    const cumpre = pronta(await montarEscala(e));
    expect(avisosDaLei(e, cumpre)).toEqual([]);
    expect(cumpre.regras.filter((x) => !x.cumprida)).toEqual([]);
    const m = mudou(atual, cumpre);
    expect(m.length).toBeGreaterThan(0);
    // Só as semanas em que ela não folgava mudam, e cada uma por poucos dias.
    expect(m.length).toBeLessThanOrEqual(antes * 6);
    const doZero = pronta(await montarEscala({ ...e, modo: 'do_zero' }));
    expect(m.length).toBeLessThan(mudou(atual, doZero).length);
  });

  it('em cima da hora: a preferência não muda os próximos 7 dias, o turno sem gente muda', async () => {
    const perto = somarDias(DE, 6);
    const naSemana = atual.filter((t) => t.colaboradorId === 'Bia' && t.data <= perto && ![5, 6].includes(diaDaSemana(t.data)));
    const quer = regra('nunca_juntas', { pessoas: ['Bia', 'Clara'], quando: 'trabalho' }, { forca: 'preferencia', valeAte: perto });
    const e = de('menor_mudanca', { regras: [...regras, quer], perto });
    expect(mudou(atual, pronta(await montarEscala(e)))).toEqual([]);

    // A Clara, a Dora e a Edna de férias a partir de amanhã: a cozinha precisa da Rosa e da Bia todos os dias que a lei deixa.
    const ferias = ['Clara', 'Dora', 'Edna'].map((p) => regra('fato', { colaboradorId: p, de: DE, ate: perto, oQue: 'ferias' }));
    const cobre = pronta(await montarEscala(de('menor_mudanca', { regras: [...regras, ...ferias], perto })));
    const doZero = pronta(await montarEscala(de('do_zero', { regras: [...regras, ...ferias], perto })));
    expect(cobre.semGente.filter((s) => s.data <= perto).reduce((s, f) => s + f.pede - f.tem, 0)).toBe(doZero.semGente.filter((s) => s.data <= perto).reduce((s, f) => s + f.pede - f.tem, 0));
    expect(naSemana.length).toBeGreaterThan(0);
  });

  it('a escala termina no meio do período: a parte montada fica, e o resto é montado', async () => {
    const meia = atual.filter((t) => t.data <= '2027-02-14');
    const e = de('menor_mudanca', { atual: meia });
    const r = pronta(await montarEscala(e));
    expect(mudou(meia, r).filter((x) => x.slice(-10) <= '2027-02-14')).toEqual([]);
    expect(r.semGente).toEqual([]);
    expect(r.regras.filter((x) => !x.cumprida)).toEqual([]);
    for (const p of e.pessoas) for (const seg of ['2027-02-15', '2027-02-22']) expect(diasDe(seg, somarDias(seg, 6)).filter((d) => trabalha(r, p.id, d))).toHaveLength(5);
  });

  it('quem chega agora é escalado, e quem já estava não perde o posto', async () => {
    const nova = pessoa('Nina', F.atendente, { etiquetaId: 'posto-Lia' });
    const e = de('menor_mudanca', { pessoas: [...entrada(DE, ATE).pessoas, nova] });
    e.postos = { daFuncao: new Map([...e.pessoas.filter((p) => p.id !== 'Nina').map((p) => p.funcaoId)].map((f) => [f, [...new Set([...e.pessoas.filter((p) => p.funcaoId === f).map((p) => p.etiquetaId), `reserva-${f}`])]])), ocupados: new Set() };
    const r = pronta(await montarEscala(e));
    expect(mudou(atual, r).filter((x) => !x.includes('Nina'))).toEqual([]);
    expect(r.turnos.filter((t) => t.colaboradorId === 'Nina')).toHaveLength(20);
    expect(r.turnos.filter((t) => t.colaboradorId === 'Lia').every((t) => t.etiquetaId === 'posto-Lia')).toBe(true);
    expect(r.turnos.some((t) => t.colaboradorId === 'Nina' && t.etiquetaId === `reserva-${F.atendente}`)).toBe(true);
  });
});

describe('o que o dia tem de próprio', () => {
  it('a função, o posto, o horário e a pausa trocados à mão num dia ficam; a regra de horário da função passa na frente', async () => {
    const pessoas = [pessoa('Bia', F.chapeira, { etiquetaId: 'CH1' }), pessoa('Edna', F.auxiliar, { etiquetaId: 'AU1' })];
    const DIA = { horaInicio: '19:00', horaFim: '03:40', pausaInicio: '22:00', pausaFim: '23:00' };
    const doPeriodo = (p: string, f: string, posto: string, ds: string[]): TurnoAtual[] => ds.map((data) => ({ colaboradorId: p, data, etiquetaId: posto, funcaoId: f, turnoId: 't-noite', ...DIA }));
    const semana = ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05'];
    const atual = [...doPeriodo('Bia', F.chapeira, 'CH1', semana), ...doPeriodo('Edna', F.auxiliar, 'AU1', semana)];
    // Na quarta, a Bia fica de auxiliar, entra às 20:00 e pausa às 23:30.
    atual[2] = { ...atual[2], etiquetaId: 'AU2', funcaoId: F.auxiliar, horaInicio: '20:00', pausaInicio: '23:30', pausaFim: '00:30' };
    const e = entrada('2027-02-01', '2027-02-07', { pessoas, regras: [], atual, modo: 'menor_mudanca', perto: '2027-01-31' });
    e.postos = { daFuncao: new Map([[F.chapeira, ['CH1']], [F.auxiliar, ['AU1', 'AU2']]]), ocupados: new Set() };
    const r = pronta(await montarEscala(e));
    expect(mudou(atual, r)).toEqual([]);
    expect(r.turnos.find((t) => t.colaboradorId === 'Bia' && t.data === '2027-02-03')).toEqual({
      colaboradorId: 'Bia',
      data: '2027-02-03',
      etiquetaId: 'AU2',
      funcaoId: F.auxiliar,
      turnoId: 't-noite',
      horaInicio: '20:00',
      horaFim: '03:40',
      pausaInicio: '23:30',
      pausaFim: '00:30',
    });
    expect(diasDaMontagem(r.turnos, e.turnos).find((d) => d.colaboradorId === 'Bia' && d.data === '2027-02-03')).toMatchObject({ funcaoId: F.auxiliar, horaInicio: '20:00', pausaInicio: '23:30' });

    const comHorario = pronta(await montarEscala({ ...e, regras: [regra('horario', { funcaoIds: [F.auxiliar], turnoId: 't-noite' })] }));
    expect(comHorario.turnos.find((t) => t.colaboradorId === 'Bia' && t.data === '2027-02-03')).toMatchObject({ etiquetaId: 'AU2', pausaInicio: null });
    expect(comHorario.turnos.find((t) => t.colaboradorId === 'Bia' && t.data === '2027-02-03')?.horaInicio ?? null).toBeNull();
  });
});

describe('o que já aconteceu', () => {
  const HOJE = '2027-02-07';
  const semana = (p: string, f: string, ds: number[]) => ds.map((n) => fixo(p, `2027-02-0${n}`, f));

  it('"folgou" tira o turno do dia que passou, "trabalhou" põe o turno que a pessoa mais faz; o combinado para depois não muda a conta', () => {
    const escala = [...semana('Rosa', F.supervisora, [3, 4, 5, 6, 7]), ...semana('Marta', F.gerente, [2, 3, 4, 5, 6])];
    const regras = [
      regra('fato', { colaboradorId: 'Rosa', de: '2027-02-06', ate: '2027-02-09', oQue: 'folgou' }),
      regra('fato', { colaboradorId: 'Marta', de: HOJE, ate: null, oQue: 'trabalhou' }),
      regra('fato', { colaboradorId: 'Lia', de: HOJE, ate: null, oQue: 'trabalhou' }), // nunca esteve na escala: não há o que pôr
      regra('fato', { colaboradorId: 'Marta', de: '2027-02-05', ate: null, oQue: 'folgou' }, { situacao: 'pausada' }),
    ];
    const real = comOsFatos(escala, regras, HOJE);
    expect(real.filter((d) => d.colaboradorId === 'Rosa').map((d) => d.data)).toEqual(['2027-02-03', '2027-02-04', '2027-02-05']);
    expect(real.filter((d) => d.colaboradorId === 'Marta').map((d) => d.data).sort()).toEqual(['2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06', HOJE]);
    expect(real.find((d) => d.data === HOJE)).toMatchObject({ colaboradorId: 'Marta', funcaoId: F.gerente, horaInicio: '19:00' });
    expect(real.some((d) => d.colaboradorId === 'Lia')).toBe(false);
    expect(comOsFatos(escala, [], HOJE)).toBe(escala);
  });

  it('a conferência não acusa o que já aconteceu, e continua acusando o combinado de amanhã', () => {
    const regras = [
      regra('fato', { colaboradorId: 'Rosa', de: '2027-02-06', ate: null, oQue: 'folgou' }),
      regra('fato', { colaboradorId: 'Rosa', de: '2027-02-08', ate: null, oQue: 'folgou' }),
    ];
    const e = entrada('2027-02-01', '2027-02-14', { regras });
    const escala = [...semana('Rosa', F.supervisora, [3, 4, 5, 6]), fixo('Rosa', '2027-02-08', F.supervisora)];
    const r = conferirRegrasDaLoja({ ...e, hoje: HOJE, dias: comOsFatos(escala, regras, HOJE) });
    expect(r.map((x) => x.cumprida)).toEqual([true, false]);
  });

  it('o caso de 21/12: a folga de domingo que ela não ia ter muda o domingo seguinte só quando a loja pede', async () => {
    // Sem "quem folga no domingo folga na segunda": com ela, a segunda 08 já teria de mudar (o teste de baixo).
    const regras = REGRAS().filter((x) => x.tipo !== 'folga_domingo_emenda');
    const base = entrada('2027-02-01', '2027-02-28', { regras });
    const mes = atualDe(pronta(await montarEscala(base)), base);
    // Quem trabalha no domingo 07 e folga no 14: folgou no 07 também.
    const quem = ['Bia', 'Clara', 'Dora', 'Edna'].find((p) => dias(mes).has(`${p} 2027-02-07`) && !dias(mes).has(`${p} 2027-02-14`));
    if (!quem) throw new Error('ninguém trabalha no 07 e folga no 14: a escala de base mudou');
    const fato = regra('fato', { colaboradorId: quem, de: '2027-02-07', ate: null, oQue: 'folgou' });
    const evitar = regra('preferencia', { colaboradorId: quem, oQue: 'evitar_domingos_de_folga_seguidos', dias: [] });
    const todas = [...regras, fato, evitar];
    const passado = mes.filter((t) => t.data <= HOJE).map((t) => ({ colaboradorId: t.colaboradorId, data: t.data, daLoja: true, funcaoId: t.funcaoId, turnoId: t.turnoId, horaInicio: t.horaInicio, horaFim: t.horaFim, pausaInicio: t.pausaInicio, pausaFim: t.pausaFim }));
    const daqui = entrada('2027-02-08', '2027-02-28', {
      regras: todas,
      fixos: comOsFatos(passado, todas, HOJE),
      atual: mes.filter((t) => t.data > HOJE),
      perto: '2027-02-14',
    });
    const fica = pronta(await montarEscala({ ...daqui, modo: 'menor_mudanca' }));
    expect(mudou(daqui.atual as TurnoAtual[], fica)).toEqual([]);
    expect(fica.regras.find((x) => x.regraId === evitar.id)?.cumprida).toBe(false);

    const troca = pronta(await montarEscala({ ...daqui, modo: 'preferencias' }));
    expect(avisosDaLei(daqui, troca)).toEqual([]);
    expect(trabalha(troca, quem, '2027-02-14')).toBe(true);
    expect(troca.regras.find((x) => x.regraId === evitar.id)?.cumprida).toBe(true);
    expect(troca.regras.filter((x) => x.forca === 'obrigatoria' && !x.cumprida)).toEqual([]);
  });

  it('a folga que já aconteceu no domingo segura a segunda (regra obrigatória), mesmo em cima da hora', async () => {
    const regras = [...REGRAS(), regra('fato', { colaboradorId: 'Dora', de: HOJE, ate: null, oQue: 'folgou' })];
    const semDomingo = semana('Dora', F.chapeira, [2, 3, 4, 5, 6, 7]);
    const atual = ['2027-02-08', '2027-02-09', '2027-02-10', '2027-02-12', '2027-02-13'].map((data) => ({ ...fixo('Dora', data, F.chapeira), etiquetaId: 'posto-Dora', turnoId: 't-noite' }));
    const e = entrada('2027-02-08', '2027-02-14', { regras, fixos: comOsFatos(semDomingo, regras, HOJE), atual, modo: 'menor_mudanca', perto: '2027-02-14' });
    const r = pronta(await montarEscala(e));
    expect(trabalha(r, 'Dora', '2027-02-08')).toBe(false);
  });
});

describe('o tamanho', () => {
  it('30 pessoas × 31 dias com a escala pronta e alguém de férias: dentro do prazo, e muda pouca gente', async () => {
    const funcoes = [F.gerente, F.atendente, F.supervisora, F.chapeira, F.auxiliar];
    const pessoas = Array.from({ length: 30 }, (_, i) => pessoa(`P${String(i).padStart(2, '0')}`, funcoes[i % 5], { domingoQuinzenal: i % 3 !== 0 }));
    const regras = [
      regra('tipo_escala', { pessoas: 'todas', tipo: '5x2' }),
      regra('folga_dias_proibidos', { pessoas: 'todas', dias: [6] }),
      regra('folga_domingo_emenda', { pessoas: 'todas' }),
      ...funcoes.map((f) => regra('minimo_do_dia', { funcaoIds: [f], quantidade: 3, dias: [0, 1, 2, 3, 4, 5, 6], nome: null })),
    ];
    const base = entrada('2027-03-01', '2027-03-31', { pessoas, regras });
    const atual = atualDe(pronta(await montarEscala(base)), base);
    const ferias = regra('fato', { colaboradorId: 'P07', de: '2027-03-10', ate: '2027-03-31', oQue: 'ferias' });
    const e = { ...base, regras: [...regras, ferias], atual, modo: 'menor_mudanca' as const, perto: '2027-03-07' };
    const comeco = Date.now();
    const r = pronta(await montarEscala(e));
    expect(Date.now() - comeco).toBeLessThan(25_000);
    expect(avisosDaLei(e, r)).toEqual([]);
    const mexeu = new Set(mudou(atual, r).map((x) => x.split(' ')[1]));
    expect(mexeu.has('P07')).toBe(true);
    // Só quem é da função dela pode cobrir.
    expect([...mexeu].filter((p) => pessoas.find((q) => q.id === p)?.funcaoId !== F.supervisora)).toEqual([]);
  });
});
