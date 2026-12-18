import {
  horasEntre,
  pausaHoras,
  horasTrabalhadas,
  formatarHoras,
  intervaloMinimoHoras,
  regraDaSemana,
  tipoValeNaData,
  folgasMinimasNoMes,
  validarAlocacao,
  validarDia,
  bloqueios,
  gerarDiasTrabalho,
  avisosDaGeracao,
  avisosDaPessoa,
  pausaSugerida,
  precisaPerguntarFolga,
  jornadaMaximaHoras,
  limiteDaSemana,
  limiteDoMes,
  ehDia,
  divisorDaHora,
  horaPeloDivisor,
  DATA_INICIO_40H,
  type DiaDeTrabalho,
  type TurnoInfo,
} from './regras-escala';

// Turnos de exemplo. 8h de trabalho = 08:00–17:00 com 1h de almoço.
const T8: TurnoInfo = { horaInicio: '08:00', horaFim: '17:00', pausaInicio: '12:00', pausaFim: '13:00' };
const T9: TurnoInfo = { horaInicio: '08:00', horaFim: '18:00', pausaInicio: '12:00', pausaFim: '13:00' };
const dias = (datas: string[], turno: TurnoInfo): DiaDeTrabalho[] => datas.map((data) => ({ data, turno }));
// 2026-12-21 é uma segunda-feira (a 1ª semana inteira da jornada de 42 horas).
const SEMANA_42 = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'];
// 2026-12-07 é uma segunda-feira (ainda 44 horas e 1 folga).
const SEMANA_44 = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
const regras = (vs: { regra: string }[]) => vs.map((x) => x.regra);

describe('regras-escala (CLT e a jornada de 42 horas)', () => {
  describe('horas', () => {
    it('horasEntre: turno normal, que cruza a meia-noite e com segundos', () => {
      expect(horasEntre('08:00', '16:00')).toBe(8);
      expect(horasEntre('22:00', '06:00')).toBe(8);
      expect(horasEntre('08:00:00', '12:30:00')).toBe(4.5);
    });
    it('pausaHoras: sem pausa = 0; 1h de pausa', () => {
      expect(pausaHoras(null, null)).toBe(0);
      expect(pausaHoras('12:00', null)).toBe(0);
      expect(pausaHoras('12:00', '13:00')).toBe(1);
    });
    it('horasTrabalhadas: o turno menos a pausa (o intervalo não conta, art. 71, § 2º)', () => {
      expect(horasTrabalhadas(T8)).toBe(8);
      expect(horasTrabalhadas({ horaInicio: '18:00', horaFim: '02:00', pausaInicio: '22:00', pausaFim: '23:00' })).toBe(7);
      expect(horasTrabalhadas({ horaInicio: '08:00', horaFim: '12:00' })).toBe(4);
    });
    it('formatarHoras: 8h24, 42h, 7h20, 8h48', () => {
      expect(formatarHoras(8.4)).toBe('8h24');
      expect(formatarHoras(42)).toBe('42h');
      expect(formatarHoras(44 / 6)).toBe('7h20');
      expect(formatarHoras(8.8)).toBe('8h48');
    });
    it('intervaloMinimoHoras (art. 71): > 6h → 1h; 4h–6h → 15min; ≤ 4h → 0', () => {
      expect(intervaloMinimoHoras(8)).toBe(1);
      expect(intervaloMinimoHoras(6.5)).toBe(1);
      expect(intervaloMinimoHoras(6)).toBe(0.25);
      expect(intervaloMinimoHoras(4.5)).toBe(0.25);
      expect(intervaloMinimoHoras(4)).toBe(0);
    });
  });

  describe('a regra da semana pela data (EC 141/2026; Portaria MTE 2.041/2026, art. 16)', () => {
    it('até 15/12/2026: 44 horas e 1 folga', () => {
      expect(regraDaSemana('2026-12-15')).toEqual({ horasSemana: 44, folgasSemana: 1, desde: null });
    });
    it('de 16/12/2026 a 15/12/2027: 42 horas e 2 folgas', () => {
      expect(regraDaSemana('2026-12-16')).toEqual({ horasSemana: 42, folgasSemana: 2, desde: '2026-12-16' });
      expect(regraDaSemana('2027-12-15').horasSemana).toBe(42);
    });
    it('a partir de 16/12/2027: 40 horas e 2 folgas', () => {
      expect(regraDaSemana('2027-12-16')).toEqual({ horasSemana: 40, folgasSemana: 2, desde: '2027-12-16' });
    });
    it('6x1 e 5x1 valem só até 15/12/2026; os outros tipos, sempre', () => {
      expect(tipoValeNaData('6x1', '2026-12-15')).toBe(true);
      expect(tipoValeNaData('6x1', '2026-12-16')).toBe(false);
      expect(tipoValeNaData('5x1', '2026-12-16')).toBe(false);
      expect(tipoValeNaData('5x2', '2027-12-16')).toBe(true);
      expect(tipoValeNaData('12x36', '2026-12-16')).toBe(true);
      expect(tipoValeNaData('horista', '2026-12-16')).toBe(true);
    });
    it('folgas mínimas do mês compensado (art. 4º, § 4º): o dobro dos dias ÷ 7, para cima', () => {
      expect(folgasMinimasNoMes(28)).toBe(8);
      expect(folgasMinimasNoMes(29)).toBe(9);
      expect(folgasMinimasNoMes(30)).toBe(9);
      expect(folgasMinimasNoMes(31)).toBe(9);
    });
  });

  describe('o teto do dia', () => {
    it('5x2: 8h48 (44 h), 8h24 (42 h), 8h (40 h)', () => {
      expect(jornadaMaximaHoras('5x2', '2026-12-15')).toBeCloseTo(8.8, 9);
      expect(jornadaMaximaHoras('5x2', '2026-12-16')).toBeCloseTo(8.4, 9);
      expect(jornadaMaximaHoras('5x2', '2027-12-16')).toBeCloseTo(8, 9);
    });
    it('6x1 e 5x1: as horas da semana ÷ 6 (7h20 com 44 h); 4x3: 10h; 12x36: 12h; horista: sem teto', () => {
      expect(jornadaMaximaHoras('6x1', '2026-12-15')).toBeCloseTo(44 / 6, 9);
      expect(jornadaMaximaHoras('5x1', '2026-12-15')).toBeCloseTo(44 / 6, 9);
      expect(jornadaMaximaHoras('4x3', '2026-12-15')).toBe(10);
      expect(jornadaMaximaHoras('4x3', '2026-12-21')).toBe(10);
      expect(jornadaMaximaHoras('12x36', '2026-12-21')).toBe(12);
      expect(jornadaMaximaHoras('horista', '2026-12-21')).toBeNull();
      expect(jornadaMaximaHoras('outro', '2026-12-21')).toBeNull();
    });
    it('conta as horas TRABALHADAS: 08:00–17:00 com 1h de almoço (8h) não passa do teto da 5x2', () => {
      // Antes, o teto era comparado com o horário inteiro (9h) e dava "fora da lei" numa jornada de 8 horas.
      expect(regras(validarDia('5x2', '2026-12-10', T8))).not.toContain('carga_horaria');
      expect(regras(validarDia('5x2', '2026-12-21', T8))).not.toContain('carga_horaria');
    });
    it('9h trabalhadas na 5x2 passam de 8h24 a partir de 16/12/2026', () => {
      const v = validarDia('5x2', '2026-12-21', T9);
      const carga = v.find((x) => x.regra === 'carga_horaria');
      expect(carga?.nivel).toBe('aviso');
      expect(carga?.msg).toContain('8h24');
      expect(carga?.msg).toContain('42 horas');
    });
    it('na 12x36 o teto é o turno inteiro: 09:00–21:00 cabe; 08:00–21:00 passa', () => {
      const t12 = { horaInicio: '09:00', horaFim: '21:00', pausaInicio: '14:30', pausaFim: '15:30' };
      const t13 = { horaInicio: '08:00', horaFim: '21:00', pausaInicio: '14:30', pausaFim: '15:30' };
      expect(regras(validarDia('12x36', '2026-12-21', t12))).not.toContain('carga_horaria');
      expect(regras(validarDia('12x36', '2026-12-21', t13))).toContain('carga_horaria');
    });
  });

  describe('validarAlocacao (uma alocação, com as outras da pessoa)', () => {
    it('8h com 1h de pausa e sem vizinhos = sem violação', () => {
      expect(validarAlocacao({ jornadaTipo: '5x2', data: '2026-07-08', turno: T8, outras: [] })).toHaveLength(0);
    });
    it('jornada > 6h SEM intervalo = BLOQUEIO', () => {
      const v = validarAlocacao({ data: '2026-07-08', turno: { horaInicio: '08:00', horaFim: '16:00' }, outras: [] });
      expect(bloqueios(v)).toHaveLength(1);
      expect(v[0].regra).toBe('intrajornada');
    });
    it('intervalo de 30min numa jornada de 8h = AVISO', () => {
      const t = { horaInicio: '08:00', horaFim: '16:00', pausaInicio: '12:00', pausaFim: '12:30' };
      const v = validarAlocacao({ data: '2026-07-08', turno: t, outras: [] });
      expect(bloqueios(v)).toHaveLength(0);
      expect(v.find((x) => x.regra === 'intrajornada')?.nivel).toBe('aviso');
    });
    it('menos de 11h entre um dia e o outro = BLOQUEIO; 11h ou mais = ok', () => {
      const fechaTarde = { horaInicio: '14:00', horaFim: '23:00', pausaInicio: '18:00', pausaFim: '19:00' };
      const abreCedo: DiaDeTrabalho = { data: '2026-07-09', turno: { horaInicio: '06:00', horaFim: '14:00', pausaInicio: '10:00', pausaFim: '11:00' } };
      expect(bloqueios(validarAlocacao({ data: '2026-07-08', turno: fechaTarde, outras: [abreCedo] })).map((x) => x.regra)).toContain('interjornada');
      const amanha: DiaDeTrabalho = { data: '2026-07-09', turno: T8 };
      expect(bloqueios(validarAlocacao({ data: '2026-07-08', turno: T8, outras: [amanha] }))).toHaveLength(0);
    });
    it('5x2 com 6 dias antes de 16/12/2026 = aviso do padrão da 5x2 (a lei pedia 1 folga)', () => {
      const outras = dias(['2026-07-07', '2026-07-08', '2026-07-09', '2026-07-10', '2026-07-11'], T8);
      const v = validarAlocacao({ jornadaTipo: '5x2', data: '2026-07-06', turno: T8, outras });
      const folgas = v.filter((x) => x.regra === 'folgas');
      expect(folgas).toHaveLength(1);
      expect(folgas[0].msg).toContain('5x2 exige 2 folgas');
    });
    it('a partir de 16/12/2026, 6 dias na semana = aviso da lei (2 folgas), uma vez só', () => {
      const outras = dias(SEMANA_42.slice(1, 6), T8);
      const v = validarAlocacao({ jornadaTipo: '5x2', data: SEMANA_42[0], turno: T8, outras });
      const folgas = v.filter((x) => x.regra === 'folgas');
      expect(folgas).toHaveLength(1);
      expect(folgas[0].msg).toContain('Semana de 21/12: 1 folga');
      expect(folgas[0].msg).toContain('Desde 16/12/2026 são 2 folgas por semana');
    });
    it('horista com 6 dias: aviso a partir de 16/12/2026; antes, não', () => {
      const depois = validarAlocacao({ jornadaTipo: 'horista', data: SEMANA_42[0], turno: T8, outras: dias(SEMANA_42.slice(1, 6), T8) });
      expect(regras(depois)).toContain('folgas');
      const antes = validarAlocacao({ jornadaTipo: 'horista', data: SEMANA_44[0], turno: T8, outras: dias(SEMANA_44.slice(1, 6), T8) });
      expect(regras(antes)).not.toContain('folgas');
    });
    it('a semana em que começa a jornada nova (14 a 20/12/2026) já pede 2 folgas', () => {
      const semana = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'];
      const v = validarAlocacao({ jornadaTipo: 'horista', data: semana[0], turno: T8, outras: dias(semana.slice(1), T8) });
      expect(regras(v)).toContain('folgas');
    });
    it('passa de 42 horas na semana: 5 dias de 9h = 45h (aviso); antes de 16/12, o limite era 44h', () => {
      const depois = validarAlocacao({ jornadaTipo: 'horista', data: SEMANA_42[0], turno: T9, outras: dias(SEMANA_42.slice(1, 5), T9) });
      const horas = depois.find((x) => x.regra === 'horas_semana');
      expect(horas?.msg).toContain('Semana de 21/12: 45h de trabalho');
      expect(horas?.msg).toContain('O limite é 42 horas por semana desde 16/12/2026');
      const antes = validarAlocacao({ jornadaTipo: 'horista', data: SEMANA_44[0], turno: T9, outras: dias(SEMANA_44.slice(1, 5), T9) });
      expect(antes.find((x) => x.regra === 'horas_semana')?.msg).toContain('O limite é 44 horas por semana;');
      // 5 dias de 8h = 40h: cabe nas duas regras.
      const cabe = validarAlocacao({ jornadaTipo: 'horista', data: SEMANA_42[0], turno: T8, outras: dias(SEMANA_42.slice(1, 5), T8) });
      expect(regras(cabe)).not.toContain('horas_semana');
    });
    it('7 dias seguidos, passando de uma semana para a outra = aviso', () => {
      const seguidos = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'];
      const v = validarAlocacao({ jornadaTipo: 'horista', data: '2026-12-20', turno: T8, outras: dias(seguidos.filter((d) => d !== '2026-12-20'), T8) });
      expect(v.find((x) => x.regra === 'dias_seguidos')?.msg).toContain('7 dias seguidos sem folga (de 17/12 a 23/12)');
    });
    it('o 3º domingo seguido sem folga = aviso; 2 domingos, não', () => {
      const tres = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: dias(['2026-12-06', '2026-12-13'], T8) });
      expect(tres.find((x) => x.regra === 'domingo')?.msg).toContain('3 domingos seguidos sem folga (06/12, 13/12 e 20/12)');
      const dois = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: dias(['2026-12-13'], T8) });
      expect(regras(dois)).not.toContain('domingo');
    });
    it('alocar um dia que não é domingo não repete o aviso dos domingos que já estavam lá', () => {
      const v = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-22', turno: T8, outras: dias(['2026-12-06', '2026-12-13', '2026-12-20'], T8) });
      expect(regras(v)).not.toContain('domingo');
    });
  });

  // As empregadas: a folga num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386; Portaria MTE 2.041/2026, art. 5º,
  // § 3º). O sinal `domingoQuinzenal` vem do cadastro (o sexo informado); sem ele, tudo como antes (3 domingos).
  describe('o domingo a cada 2 semanas (domingoQuinzenal, CLT art. 386)', () => {
    const LEI_2 =
      'Para as empregadas, a folga cai num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386; Portaria 2.041/2026, art. 5º, § 3º).';
    const domingo = (vs: { regra: string; msg: string }[]) => vs.filter((x) => x.regra === 'domingo');

    it('o 2º domingo seguido sem folga já avisa, com o texto da lei', () => {
      const v = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: dias(['2026-12-13'], T8), domingoQuinzenal: true });
      expect(domingo(v).map((x) => x.msg)).toEqual([`2 domingos seguidos sem folga (13/12 e 20/12). ${LEI_2}`]);
    });
    it('sem a opção (ou com ela falsa), 2 domingos não avisam: a regra do comércio, como antes', () => {
      for (const domingoQuinzenal of [undefined, false]) {
        const v = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: dias(['2026-12-13'], T8), domingoQuinzenal });
        expect(regras(v)).not.toContain('domingo');
      }
      const tres = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: dias(['2026-12-06', '2026-12-13'], T8), domingoQuinzenal: false });
      expect(domingo(tres)[0].msg).toBe(
        '3 domingos seguidos sem folga (06/12, 13/12 e 20/12). No comércio, a folga cai num domingo pelo menos 1 vez a cada 3 semanas (para as mulheres, a cada 2).',
      );
    });
    it('3 domingos seguidos com o sinal: a mesma frase das empregadas, com os 3 dias', () => {
      const v = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: dias(['2026-12-06', '2026-12-13'], T8), domingoQuinzenal: true });
      expect(domingo(v).map((x) => x.msg)).toEqual([`3 domingos seguidos sem folga (06/12, 13/12 e 20/12). ${LEI_2}`]);
    });
    it('1 domingo de folga no meio quebra a sequência: domingo, folga, domingo não avisa', () => {
      const v = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-20', turno: T8, outras: dias(['2026-12-06'], T8), domingoQuinzenal: true });
      expect(regras(v)).not.toContain('domingo');
    });
    it('duas sequências de 2 no período: UM aviso, com "E mais 1 vez no período."', () => {
      const v = avisosDaPessoa({
        jornadaTipo: '5x2',
        dias: dias(['2026-12-06', '2026-12-13', '2026-12-27', '2027-01-03'], T8),
        de: '2026-12-06',
        ate: '2027-01-03',
        domingoQuinzenal: true,
      });
      expect(domingo(v).map((x) => x.msg)).toEqual([`2 domingos seguidos sem folga (06/12 e 13/12). ${LEI_2} E mais 1 vez no período.`]);
      // Sem o sinal, nenhuma das duas chega a 3.
      expect(regras(avisosDaPessoa({ jornadaTipo: '5x2', dias: dias(['2026-12-06', '2026-12-13', '2026-12-27', '2027-01-03'], T8), de: '2026-12-06', ate: '2027-01-03' }))).not.toContain('domingo');
    });
    it('alocar um dia que não é domingo não repete o aviso dos 2 domingos que já estavam lá', () => {
      const v = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-22', turno: T8, outras: dias(['2026-12-13', '2026-12-20'], T8), domingoQuinzenal: true });
      expect(regras(v)).not.toContain('domingo');
    });
    it('na geração (5x2 com folga na segunda e na terça), a sequência inteira vira UM aviso pela regra das empregadas', () => {
      const de = '2026-12-21';
      const ate = '2027-02-28';
      const geradas = gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: de, dataFim: ate, folgasSemana: [1, 2] });
      const v = avisosDaGeracao({ jornadaTipo: '5x2', turno: T8, dias: geradas, outras: [], de, ate, domingoQuinzenal: true });
      expect(domingo(v).map((x) => x.msg)).toEqual([`10 domingos seguidos sem folga (de 27/12 a 28/02). ${LEI_2}`]);
      // Com a folga fixa no domingo (sábado e domingo), nada a avisar.
      const comDomingo = gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: de, dataFim: ate, folgasSemana: [0, 6] });
      expect(regras(avisosDaGeracao({ jornadaTipo: '5x2', turno: T8, dias: comDomingo, outras: [], de, ate, domingoQuinzenal: true }))).not.toContain('domingo');
    });
    it('na geração, o que a pessoa JÁ tem conta: 1 domingo gerado depois de 1 domingo que ela já trabalha avisa', () => {
      const v = avisosDaGeracao({
        jornadaTipo: 'horista',
        turno: T8,
        dias: ['2026-12-20'],
        outras: dias(['2026-12-13'], T8),
        de: '2026-12-20',
        ate: '2026-12-20',
        domingoQuinzenal: true,
      });
      expect(domingo(v).map((x) => x.msg)).toEqual([`2 domingos seguidos sem folga (13/12 e 20/12). ${LEI_2}`]);
    });
  });

  describe('avisosDaPessoa: dia fora do que se leu conta como folga (nunca inventa aviso)', () => {
    it('sem dias, nenhum aviso', () => {
      expect(avisosDaPessoa({ jornadaTipo: '5x2', dias: [], de: '2026-12-21', ate: '2026-12-27' })).toEqual([]);
    });
  });

  describe('avisosDaGeracao (a escala recorrente)', () => {
    const gerar = (p: { tipo: string; turno: TurnoInfo; de: string; ate: string; folgas?: number[]; outras?: DiaDeTrabalho[] }) =>
      avisosDaGeracao({
        jornadaTipo: p.tipo,
        turno: p.turno,
        dias: gerarDiasTrabalho({ jornadaTipo: p.tipo, dataInicio: p.de, dataFim: p.ate, folgasSemana: p.folgas }),
        outras: p.outras ?? [],
        de: p.de,
        ate: p.ate,
      });

    it('5x2 de segunda a sexta, 8h por dia, folga no sábado e no domingo: nenhum aviso', () => {
      expect(gerar({ tipo: '5x2', turno: T8, de: '2026-12-21', ate: '2027-03-31', folgas: [0, 6] })).toEqual([]);
    });
    it('5x2 com folga na segunda e na terça: todo domingo trabalhado = UM aviso, pela sequência inteira', () => {
      const v = gerar({ tipo: '5x2', turno: T8, de: '2026-12-21', ate: '2027-02-28', folgas: [1, 2] });
      const dom = v.filter((x) => x.regra === 'domingo');
      expect(dom).toHaveLength(1);
      expect(dom[0].msg).toContain('domingos seguidos sem folga (de 27/12 a 28/02)');
    });
    it('horista com 1 folga por semana por 3 meses: UM aviso de folgas, com a contagem das semanas', () => {
      const v = gerar({ tipo: 'horista', turno: T8, de: '2026-12-21', ate: '2027-03-21', folgas: [1] });
      const folgas = v.filter((x) => x.regra === 'folgas');
      expect(folgas).toHaveLength(1);
      expect(folgas[0].msg).toContain('13 semanas com menos de 2 folgas (a primeira, a de 21/12, com 1 folga)');
    });
    it('12x36 em dezembro de 2026: 16 plantões de 11h cabem (176h); de 12h sem pausa, passam (192h > 190h17)', () => {
      const comPausa = { horaInicio: '07:00', horaFim: '19:00', pausaInicio: '12:00', pausaFim: '13:00' };
      expect(regras(gerar({ tipo: '12x36', turno: comPausa, de: '2026-12-01', ate: '2026-12-31' }))).not.toContain('media_do_mes');
      const semPausa = { horaInicio: '07:00', horaFim: '19:00' };
      const v = gerar({ tipo: '12x36', turno: semPausa, de: '2026-12-01', ate: '2026-12-31' });
      expect(v.find((x) => x.regra === 'media_do_mes')?.msg).toContain('Dezembro de 2026: 192h de trabalho na 12x36');
      // O limite do mês dia a dia: 15 dias com 44 h e 16 com 42 h (art. 13, § 5º) = 190h17.
      expect(v.find((x) => x.regra === 'media_do_mes')?.msg).toContain('(190h17, a média das horas da semana de cada dia)');
      // Na geração nada barra: o turno sem intervalo volta como aviso.
      expect(v.every((x) => x.nivel === 'aviso')).toBe(true);
      expect(regras(v)).toContain('intrajornada');
    });
    it('conta o que a pessoa JÁ tem: os sábados de outra escala fazem 6 dias e 45h na semana', () => {
      const sabados = dias(['2026-12-26', '2027-01-02'], T9);
      const v = gerar({ tipo: '5x2', turno: T9, de: '2026-12-21', ate: '2027-01-03', folgas: [0, 6], outras: sabados });
      expect(regras(v)).toEqual(expect.arrayContaining(['carga_horaria', 'horas_semana', 'folgas']));
      expect(v.find((x) => x.regra === 'horas_semana')?.msg).toContain('54h');
    });
    it('descanso menor que 11h com um turno que a pessoa já tem = aviso com o dia', () => {
      const noite = dias(['2026-12-21'], { horaInicio: '18:00', horaFim: '02:00', pausaInicio: '22:00', pausaFim: '23:00' });
      const v = gerar({ tipo: '5x2', turno: T8, de: '2026-12-22', ate: '2026-12-22', folgas: [], outras: noite });
      // A frase cita o dia do turno que a pessoa JÁ tinha e conflita (o da noite de 21/12).
      expect(v.find((x) => x.regra === 'interjornada')?.msg).toContain('Descanso de 6h entre turnos (dia 21/12)');
    });
    it('o período que passa por 16/12/2026 avisa o teto de cada regra', () => {
      const v = gerar({ tipo: '5x2', turno: T9, de: '2026-12-07', ate: '2026-12-31', folgas: [0, 6] });
      const cargas = v.filter((x) => x.regra === 'carga_horaria').map((x) => x.msg);
      expect(cargas.some((m) => m.includes('8h48'))).toBe(true);
      expect(cargas.some((m) => m.includes('8h24'))).toBe(true);
    });
    it('as semanas acima do limite em regras diferentes viram um aviso para cada regra (nunca o texto da primeira para todas)', () => {
      const v = gerar({ tipo: '5x2', turno: T9, de: '2026-12-07', ate: '2026-12-31', folgas: [0, 6] });
      const horas = v.filter((x) => x.regra === 'horas_semana').map((x) => x.msg);
      expect(horas).toHaveLength(3);
      expect(horas.some((m) => m.startsWith('Semana de 07/12: 45h de trabalho. O limite é 44 horas por semana;'))).toBe(true);
      expect(horas.some((m) => m.startsWith('Semana de 14/12: 45h de trabalho. Na semana da mudança, o limite é 42h34'))).toBe(true);
      expect(horas.some((m) => m.startsWith('Semana de 21/12: 45h de trabalho. O limite é 42 horas por semana desde 16/12/2026'))).toBe(true);
      expect(horas.every((m) => m.includes('a não ser que um acordo de compensação feche a média no mesmo mês'))).toBe(true);
    });
    it('a troca de dezembro de 2027: 12x36 de 12h a partir de 02/12/2027 (180h) cabe no limite do mês dia a dia (181h26)', () => {
      const v = gerar({ tipo: '12x36', turno: { horaInicio: '07:00', horaFim: '19:00' }, de: '2027-12-02', ate: '2027-12-31' });
      expect(regras(v)).not.toContain('media_do_mes');
    });
    it('não conta o dia que não foi gravado: só os dias da geração e os que a pessoa já tem', () => {
      // A geração passa só os dias gravados; com nenhum gravado, nada a avisar da semana.
      const v = avisosDaGeracao({ jornadaTipo: '5x2', turno: T9, dias: [], outras: [], de: '2027-01-04', ate: '2027-01-10' });
      expect(regras(v)).not.toContain('horas_semana');
    });
  });

  describe('a semana da mudança e o mês, dia a dia (art. 13, § 5º)', () => {
    it('14 a 20/12/2026: 42h34 e 2 folgas; 13 a 19/12/2027: 40h51; as outras semanas, o limite da regra', () => {
      expect(formatarHoras(limiteDaSemana('2026-12-14').horas)).toBe('42h34');
      expect(limiteDaSemana('2026-12-14').folgas).toBe(2);
      expect(limiteDaSemana('2026-12-14').texto).toBe(
        'Na semana da mudança, o limite é 42h34 (44 horas por semana até 15/12/2026 e 42 desde 16/12/2026, dia a dia)',
      );
      expect(formatarHoras(limiteDaSemana('2027-12-13').horas)).toBe('40h51');
      expect(limiteDaSemana('2026-12-07')).toEqual({ horas: 44, folgas: 1, texto: 'O limite é 44 horas por semana' });
      expect(limiteDaSemana('2026-12-21')).toEqual({ horas: 42, folgas: 2, texto: 'O limite é 42 horas por semana desde 16/12/2026' });
    });
    it('a 5x2 antiga (8h48) até 15/12 e a nova (8h24) depois: 42h48 na semana da mudança, contra 42h34', () => {
      const antiga = { horaInicio: '08:00', horaFim: '17:48', pausaInicio: '12:00', pausaFim: '13:00' };
      const nova = { horaInicio: '08:00', horaFim: '17:24', pausaInicio: '12:00', pausaFim: '13:00' };
      const v = avisosDaPessoa({
        jornadaTipo: '5x2',
        dias: [...dias(['2026-12-14', '2026-12-15'], antiga), ...dias(['2026-12-16', '2026-12-17', '2026-12-18'], nova)],
        de: '2026-12-14',
        ate: '2026-12-20',
      });
      expect(v.find((x) => x.regra === 'horas_semana')?.msg).toContain('Semana de 14/12: 42h48 de trabalho. Na semana da mudança, o limite é 42h34');
    });
    it('o limite do mês: dezembro de 2026 = 190h17; janeiro de 2027 = 186h', () => {
      expect(formatarHoras(limiteDoMes('2026-12'))).toBe('190h17');
      expect(formatarHoras(limiteDoMes('2027-01'))).toBe('186h');
    });
  });

  describe('o repouso de verdade: 24 horas seguidas por repouso da semana, além das 11 entre os turnos (art. 4º)', () => {
    const fecha = { horaInicio: '15:00', horaFim: '00:00', pausaInicio: '19:00', pausaFim: '20:00' };
    const abre = { horaInicio: '07:00', horaFim: '16:00', pausaInicio: '11:00', pausaFim: '12:00' };
    it('2 folgas entre fechar à meia-noite e abrir às 7h: 55h de descanso, o mínimo é 59h', () => {
      const v = avisosDaPessoa({ jornadaTipo: '5x2', dias: [{ data: '2027-01-10', turno: fecha }, { data: '2027-01-13', turno: abre }], de: '2027-01-10', ate: '2027-01-13' });
      expect(v.find((x) => x.regra === 'folga_curta')?.msg).toBe(
        'Folga de 11/01 a 12/01 com 55h de descanso entre os turnos — o mínimo é 59h. Cada repouso semanal é de 24 horas seguidas, além das 11 horas entre os turnos.',
      );
    });
    it('dia sem turno além dos repousos não pede 24 horas: a 4x3 (3 folgas, 78h) e a volta de férias não avisam', () => {
      const quatroPorTres = avisosDaPessoa({ jornadaTipo: '4x3', dias: [{ data: '2027-01-14', turno: { horaInicio: '14:00', horaFim: '01:00', pausaInicio: '18:00', pausaFim: '19:00' } }, { data: '2027-01-18', turno: abre }], de: '2027-01-14', ate: '2027-01-18' });
      expect(regras(quatroPorTres)).not.toContain('folga_curta');
      const ferias = avisosDaPessoa({ jornadaTipo: '5x2', dias: [{ data: '2027-01-31', turno: fecha }, { data: '2027-02-15', turno: abre }], de: '2027-01-31', ate: '2027-02-15' });
      expect(regras(ferias)).not.toContain('folga_curta');
    });
    it('na regra de 44 horas (1 repouso), sábado e domingo com 55h bastam (o mínimo é 35h)', () => {
      const v = avisosDaPessoa({ jornadaTipo: '5x2', dias: [{ data: '2026-12-11', turno: fecha }, { data: '2026-12-14', turno: abre }], de: '2026-12-11', ate: '2026-12-14' });
      expect(regras(v)).not.toContain('folga_curta');
    });
    it('1 folga: 31h de descanso, o mínimo é 35h; com o mesmo turno de 8h todos os dias, nada', () => {
      const v = avisosDaPessoa({ jornadaTipo: '5x2', dias: [{ data: '2027-01-10', turno: fecha }, { data: '2027-01-12', turno: abre }], de: '2027-01-10', ate: '2027-01-12' });
      expect(v.find((x) => x.regra === 'folga_curta')?.msg).toContain('Folga de 11/01 com 31h de descanso entre os turnos — o mínimo é 35h.');
      const igual = avisosDaPessoa({ jornadaTipo: '5x2', dias: dias(['2027-01-08', '2027-01-11'], T8), de: '2027-01-08', ate: '2027-01-11' });
      expect(regras(igual)).not.toContain('folga_curta');
    });
    it('na 12x36 de 12h, o descanso de 36h cabe (35h)', () => {
      const t = { horaInicio: '07:00', horaFim: '19:00', pausaInicio: '12:00', pausaFim: '13:00' };
      const v = avisosDaPessoa({ jornadaTipo: '12x36', dias: dias(['2027-01-04', '2027-01-06', '2027-01-08'], t), de: '2027-01-04', ate: '2027-01-08' });
      expect(regras(v)).not.toContain('folga_curta');
    });
  });

  describe('dois turnos no mesmo dia (almoço e jantar) são uma jornada, não duas', () => {
    const almoco = { horaInicio: '11:00', horaFim: '15:00' };
    const jantar = { horaInicio: '18:00', horaFim: '23:00', pausaInicio: '20:00', pausaFim: '20:15' };
    it('não barra pelas 11 horas; avisa o intervalo de 3h (acima de 2h só com acordo) e as horas do dia somadas', () => {
      const v = validarAlocacao({ jornadaTipo: '5x2', data: '2026-12-21', turno: jantar, outras: dias(['2026-12-21'], almoco) });
      expect(bloqueios(v)).toHaveLength(0);
      expect(v.find((x) => x.regra === 'intervalo_longo')?.msg).toContain('Intervalo de 3h entre os turnos do dia 21/12');
      expect(v.find((x) => x.regra === 'carga_horaria')?.msg).toContain('Dia 21/12: 8h45 de trabalho somando os turnos');
    });
    it('turnos que se cruzam no mesmo dia barram', () => {
      const v = validarAlocacao({ data: '2026-12-21', turno: { horaInicio: '15:00', horaFim: '20:00', pausaInicio: '17:00', pausaFim: '17:15' }, outras: dias(['2026-12-21'], T8) });
      expect(bloqueios(v).map((x) => x.regra)).toContain('sobreposicao');
    });
    it('turnos colados sem intervalo nenhum somando mais de 6h BARRAM, como o turno único sem pausa', () => {
      const v = validarAlocacao({ data: '2026-12-21', turno: { horaInicio: '12:00', horaFim: '16:00' }, outras: dias(['2026-12-21'], { horaInicio: '08:00', horaFim: '12:00' }) });
      expect(bloqueios(v).find((x) => x.regra === 'intrajornada')?.msg).toBe(
        'Os turnos do dia 21/12 somam 8h de trabalho sem intervalo — a CLT exige no mínimo 1h.',
      );
    });
    it('com um intervalo curto entre eles (30 min), só avisam', () => {
      const v = validarAlocacao({ data: '2026-12-21', turno: { horaInicio: '12:30', horaFim: '16:30' }, outras: dias(['2026-12-21'], { horaInicio: '08:00', horaFim: '12:00' }) });
      expect(bloqueios(v)).toHaveLength(0);
      expect(v.find((x) => x.regra === 'intrajornada')?.msg).toContain('sem o intervalo mínimo de 60min');
    });
    it('três turnos colados: uma jornada de 12h sem intervalo (barra), sem inventar "intervalo de 4h"', () => {
      const v = validarAlocacao({
        data: '2026-12-21',
        turno: { horaInicio: '16:00', horaFim: '20:00' },
        outras: [...dias(['2026-12-21'], { horaInicio: '08:00', horaFim: '12:00' }), ...dias(['2026-12-21'], { horaInicio: '12:00', horaFim: '16:00' })],
      });
      expect(bloqueios(v).find((x) => x.regra === 'intrajornada')?.msg).toContain('somam 12h de trabalho sem intervalo');
      expect(regras(v)).not.toContain('intervalo_longo');
    });
    it('com 11 horas ou mais entre os turnos do mesmo dia, são duas jornadas: nem intervalo longo nem soma no teto', () => {
      const v = validarAlocacao({
        jornadaTipo: '5x2',
        data: '2027-01-11',
        turno: { horaInicio: '17:00', horaFim: '22:00', pausaInicio: '19:00', pausaFim: '19:15' },
        outras: dias(['2027-01-11'], { horaInicio: '00:00', horaFim: '05:00', pausaInicio: '02:00', pausaFim: '02:15' }),
      });
      expect(regras(v)).not.toContain('intervalo_longo');
      expect(regras(v)).not.toContain('carga_horaria');
    });
    it('na geração, o jantar de quem já tem o almoço gerado não vira "descanso menor que 11h"', () => {
      const v = avisosDaGeracao({ jornadaTipo: 'horista', turno: jantar, dias: ['2026-12-21', '2026-12-22'], outras: dias(['2026-12-21', '2026-12-22'], almoco), de: '2026-12-21', ate: '2026-12-22' });
      expect(regras(v)).not.toContain('interjornada');
      expect(v.find((x) => x.regra === 'intervalo_longo')?.msg).toContain('E mais 1 vez no período.');
    });
  });

  describe('o intervalo pelas horas de trabalho e a 6x1 depois de 15/12/2026', () => {
    it('18:00–00:15 com 15 min de pausa: 6h de trabalho, 15 min bastam', () => {
      const v = validarDia(null, '2026-12-21', { horaInicio: '18:00', horaFim: '00:15', pausaInicio: '21:00', pausaFim: '21:15' });
      expect(regras(v)).not.toContain('intrajornada');
    });
    it('a 6x1 do cadastro numa alocação a partir de 16/12/2026: aviso do tipo, sem teto de 7h', () => {
      const v = validarDia('6x1', '2026-12-21', { horaInicio: '08:00', horaFim: '16:20', pausaInicio: '12:00', pausaFim: '13:00' });
      expect(v.find((x) => x.regra === 'tipo_de_escala')?.msg).toContain('A escala 6x1 não vale a partir de 16/12/2026');
      expect(regras(v)).not.toContain('carga_horaria');
      // Até 15/12/2026 o teto da 6x1 (7h20) ainda vale.
      expect(regras(validarDia('6x1', '2026-12-14', { horaInicio: '08:00', horaFim: '17:00', pausaInicio: '12:00', pausaFim: '13:00' }))).toContain('carga_horaria');
    });
  });

  describe('datas que não servem nunca travam nem quebram (a tela com o campo apagado, uma data perto do ano 9999)', () => {
    it('ehDia: só AAAA-MM-DD de um dia que existe', () => {
      expect(ehDia('2026-12-21')).toBe(true);
      expect(ehDia('')).toBe(false);
      expect(ehDia('20261-12-14')).toBe(false);
      expect(ehDia('2026-12-21T10:00:00Z')).toBe(false);
    });
    it('ehDia: o dia que não existe no calendário não passa (o Date.parse rolava 30/02 para 02/03)', () => {
      expect(ehDia('2027-02-30')).toBe(false);
      expect(ehDia('2027-02-29')).toBe(false);
      expect(ehDia('2028-02-29')).toBe(true);
      expect(ehDia('2026-04-31')).toBe(false);
      expect(ehDia('2026-13-01')).toBe(false);
      expect(ehDia('2026-12-00')).toBe(false);
      expect(ehDia('9999-12-31')).toBe(true);
    });
    it('data vazia ou com 5 dígitos no ano: nada a avisar, nada gerado', () => {
      expect(avisosDaPessoa({ jornadaTipo: '5x2', dias: [], de: '', ate: '' })).toEqual([]);
      expect(avisosDaGeracao({ jornadaTipo: '5x2', turno: T8, dias: [], outras: [], de: '', ate: '' })).toEqual([]);
      expect(gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '20261-12-14', dataFim: '20261-12-14' })).toEqual([]);
    });
    it('31/12/9999 volta na hora (antes, a conta das semanas girava sem fim e travava o processo)', () => {
      const inicio = Date.now();
      validarAlocacao({ jornadaTipo: '12x36', data: '9999-12-31', turno: T8, outras: [] });
      avisosDaGeracao({ jornadaTipo: '12x36', turno: T8, dias: ['9999-12-29', '9999-12-31'], outras: [], de: '9999-12-28', ate: '9999-12-31' });
      expect(gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '9999-12-28', dataFim: '9999-12-31', folgasSemana: [] })).toHaveLength(4);
      expect(Date.now() - inicio).toBeLessThan(2000);
    });
  });

  describe('gerarDiasTrabalho', () => {
    // 2026-07-13 é uma SEGUNDA-feira.
    it('12x36: alterna dia sim / dia não a partir da data-base', () => {
      expect(gerarDiasTrabalho({ jornadaTipo: '12x36', dataInicio: '2026-07-13', dataFim: '2026-07-19' })).toEqual([
        '2026-07-13', '2026-07-15', '2026-07-17', '2026-07-19',
      ]);
    });
    it('5x2: folga sáb/dom → trabalha seg a sex', () => {
      const d = gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '2026-07-13', dataFim: '2026-07-19', folgasSemana: [0, 6] });
      expect(d).toEqual(['2026-07-13', '2026-07-14', '2026-07-15', '2026-07-16', '2026-07-17']);
    });
    it('5x2: folgas em dias arbitrários (qua/dom)', () => {
      const d = gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '2026-07-13', dataFim: '2026-07-19', folgasSemana: [3, 0] });
      expect(d).toEqual(['2026-07-13', '2026-07-14', '2026-07-16', '2026-07-17', '2026-07-18']);
    });
    it('6x1 (até 15/12/2026): por dia da semana, 1 folga escolhida', () => {
      const d = gerarDiasTrabalho({ jornadaTipo: '6x1', dataInicio: '2026-07-13', dataFim: '2026-07-19', folgasSemana: [0] });
      expect(d).toEqual(['2026-07-13', '2026-07-14', '2026-07-15', '2026-07-16', '2026-07-17', '2026-07-18']);
    });
    it('4x3: por dia da semana (3 folgas escolhidas)', () => {
      const d = gerarDiasTrabalho({ jornadaTipo: '4x3', dataInicio: '2026-07-13', dataFim: '2026-07-19', folgasSemana: [0, 6, 5] });
      expect(d).toEqual(['2026-07-13', '2026-07-14', '2026-07-15', '2026-07-16']);
    });
    it('5x1 (até 15/12/2026): ciclo 5 dias / 1 folga', () => {
      expect(gerarDiasTrabalho({ jornadaTipo: '5x1', dataInicio: '2026-07-13', dataFim: '2026-07-19' })).toEqual([
        '2026-07-13', '2026-07-14', '2026-07-15', '2026-07-16', '2026-07-17', '2026-07-19',
      ]);
    });
    it('feriado é pulado quando informado (fechar nos feriados)', () => {
      const d = gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '2026-07-13', dataFim: '2026-07-17', folgasSemana: [0, 6], feriados: ['2026-07-15'] });
      expect(d).toEqual(['2026-07-13', '2026-07-14', '2026-07-16', '2026-07-17']);
    });
    it('range invertido devolve vazio; ~1 ano de 12x36 sem estourar', () => {
      expect(gerarDiasTrabalho({ jornadaTipo: '5x2', dataInicio: '2026-07-19', dataFim: '2026-07-13' })).toEqual([]);
      const ano = gerarDiasTrabalho({ jornadaTipo: '12x36', dataInicio: '2026-01-01', dataFim: '2026-12-31' });
      expect(ano.length).toBeGreaterThan(180);
      expect(ano.length).toBeLessThan(184);
    });
  });

  describe('precisaPerguntarFolga (soma 7 = por dia da semana)', () => {
    it('12x36 e 5x1 NÃO perguntam (ciclo); 5x2, 6x1 e 4x3 perguntam', () => {
      expect(precisaPerguntarFolga('12x36')).toBe(false);
      expect(precisaPerguntarFolga('5x1')).toBe(false);
      expect(precisaPerguntarFolga('5x2')).toBe(true);
      expect(precisaPerguntarFolga('6x1')).toBe(true);
      expect(precisaPerguntarFolga('4x3')).toBe(true);
    });
  });

  describe('pausaSugerida (art. 71)', () => {
    it('12x36 09:00–21:00 → 1h centralizada; 8h → 1h; 5h → 15min; 4h → sem pausa', () => {
      expect(pausaSugerida('09:00', '21:00')).toEqual({ pausaInicio: '14:30', pausaFim: '15:30' });
      expect(pausaSugerida('08:00', '16:00')).toEqual({ pausaInicio: '11:30', pausaFim: '12:30' });
      const p = pausaSugerida('08:00', '13:00');
      expect(pausaHoras(p.pausaInicio, p.pausaFim)).toBeCloseTo(0.25, 5);
      expect(pausaSugerida('08:00', '12:00')).toEqual({ pausaInicio: null, pausaFim: null });
    });
  });

  describe('a hora pelo divisor da data (CI-4 da contratação)', () => {
    it('divisorDaHora: 220 até 15/12/2026, 210 desde 16/12/2026 e 200 desde 16/12/2027', () => {
      expect(divisorDaHora('2026-12-15')).toBe(220);
      expect(divisorDaHora('2026-12-16')).toBe(210);
      expect(divisorDaHora('2027-12-15')).toBe(210);
      expect(divisorDaHora('2027-12-16')).toBe(200);
    });
    it('horaPeloDivisor: arredonda a centavo uma vez (os números do protótipo)', () => {
      expect(horaPeloDivisor(2100, '2027-01-04')).toBe(10);
      expect(horaPeloDivisor(1637.21, '2027-01-04')).toBe(7.8);
      expect(horaPeloDivisor(1630, '2027-01-04')).toBe(7.76);
      expect(horaPeloDivisor(2400, '2027-01-04')).toBe(11.43);
      expect(horaPeloDivisor(2200, '2026-12-01')).toBe(10);
      expect(horaPeloDivisor(2000, '2027-12-16')).toBe(10);
    });
    it('horaPeloDivisor: salário ou data que não servem → null', () => {
      expect(horaPeloDivisor(0, '2027-01-04')).toBeNull();
      expect(horaPeloDivisor(-10, '2027-01-04')).toBeNull();
      expect(horaPeloDivisor(Number.NaN, '2027-01-04')).toBeNull();
      expect(horaPeloDivisor(2100, '')).toBeNull();
      expect(DATA_INICIO_40H).toBe('16/12/2027');
    });
  });
});
