import { instanteDeSaoPaulo } from '../../common/pedido-agendado';
import { seriePorHora } from './insumo-vendido';
import { blocoDaConversa } from './mister-agente.regras';
import {
  comoContaODia,
  expedientesPossiveis,
  hojeDaLoja,
  horarioAmanhece,
  horarioAtravessa,
  marcadoPara,
  naOrdemDaNoite,
  recorteDosDias,
  resumoDoExpedienteSaiAgora,
  trabalhaDeMadrugada,
} from './mister-expediente';
import { perguntaDoRelatorio } from './mister-relatorios.regras';

// O dia de quem fecha de madrugada (pedido do dono, 01/01/2027; ERR-2177): o resumo contava da meia-noite à meia-noite e partia a noite em duas.

const dia = (abre: string, fecha: string, ativo = true) => ({ dia: 5, abre, fecha, ativo });
const em = (relogio: string) => instanteDeSaoPaulo(relogio)!;

describe('quem fecha de madrugada', () => {
  it('o horário da semana que passa da meia-noite; fechar 00:00 em ponto é o fim do mesmo dia', () => {
    expect(horarioAtravessa([dia('19:00', '02:30')])).toBe(true);
    expect(horarioAtravessa([dia('18:00', '00:00')])).toBe(false);
    expect(horarioAtravessa([dia('11:00', '23:00')])).toBe(false);
    // A madrugada cadastrada à parte, no dia seguinte.
    expect(horarioAtravessa([dia('19:00', '23:59'), dia('00:00', '02:00')])).toBe(true);
    // O dia desligado e o texto torto não provam nada.
    expect(horarioAtravessa([dia('19:00', '02:30', false)])).toBe(false);
    for (const torto of [null, undefined, {}, [{ abre: '9h', fecha: 2 }], [null]]) expect(horarioAtravessa(torto)).toBe(false);
  });

  it('a padaria que abre às 5h fica no calendário, mesmo fechando o caixa depois da meia-noite', () => {
    expect(horarioAmanhece([dia('05:00', '22:00')])).toBe(true);
    expect(horarioAmanhece([dia('06:00', '22:00')])).toBe(false);
    expect(trabalhaDeMadrugada({ horarios: [[dia('05:00', '22:00')]], noites: 9 })).toBe(false);
  });

  it('sem horário cadastrado, valem as noites em que o caixa virou a meia-noite', () => {
    expect(trabalhaDeMadrugada({ horarios: [[], []], noites: 1 })).toBe(false);
    expect(trabalhaDeMadrugada({ horarios: [[], []], noites: 2 })).toBe(true);
  });
});

describe('o dia do expediente', () => {
  it('antes das 6h, hoje ainda é a noite de ontem; na loja do calendário, não', () => {
    expect(hojeDaLoja(em('2027-01-01T01:30'), true)).toBe('2026-12-31');
    expect(hojeDaLoja(em('2027-01-01T06:00'), true)).toBe('2027-01-01');
    expect(hojeDaLoja(em('2027-01-01T01:30'), false)).toBe('2027-01-01');
  });

  it('as pontas: das 6h às 6h, ou o dia inteiro do calendário como sempre foi', () => {
    expect(recorteDosDias({ de: '2026-12-30', ate: '2026-12-31' }, true)).toEqual({ de: '2026-12-30 06:00:00', ate: '2027-01-01 05:59:59', fimExclusivo: '2027-01-01 06:00:00', viradaH: 6 });
    expect(recorteDosDias({ de: '2026-12-30', ate: '2026-12-31' }, false)).toEqual({ de: '2026-12-30', ate: '2026-12-31', fimExclusivo: '2027-01-01 00:00:00', viradaH: 0 });
  });

  it('as horas na ordem da noite', () => {
    const horas = [0, 2, 19, 23].map((hora) => ({ hora }));
    expect(naOrdemDaNoite(horas, true).map((h) => h.hora)).toEqual([19, 23, 0, 2]);
    expect(naOrdemDaNoite(horas, false).map((h) => h.hora)).toEqual([0, 2, 19, 23]);
    expect(seriePorHora([{ hora: 1, quantidade: 3 }, { hora: 22, quantidade: 5 }], true).map((p) => p.rotulo)).toEqual(['22h', '23h', '0h', '1h']);
  });

  it('a explicação que a IA recebe diz as horas e o porquê de o Painel mostrar outro número', () => {
    const t = comoContaODia({ de: '2026-12-31', ate: '2026-12-31' });
    expect(t).toContain('das 6h de 31/12 às 6h de 01/01');
    expect(t).toContain('O Painel e os Relatórios do Regem contam da meia-noite à meia-noite');
  });
});

describe('quando o resumo do expediente sai', () => {
  const D = '2026-12-30';
  const sai = (agora: string, o: { abertos?: number; ultimo?: string | null; hora?: string; quieto?: { das: string; as: string } | null } = {}) =>
    resumoDoExpedienteSaiAgora({
      dia: D,
      hora: o.hora ?? '00:00',
      agora: em(agora),
      caixas: { turnos: 1, abertos: o.abertos ?? 0, ultimoFechamento: o.ultimo === null ? null : em(o.ultimo ?? '2026-12-31T03:30') },
      quieto: o.quieto ?? null,
      atrasoMaximoMin: 180,
      instante: em,
    });

  it('a hora marcada até o meio-dia é a da manhã seguinte; depois disso, a da própria noite', () => {
    expect(marcadoPara(D, '00:00', em)).toEqual(em('2026-12-31T00:00'));
    expect(marcadoPara(D, '08:00', em)).toEqual(em('2026-12-31T08:00'));
    expect(marcadoPara(D, '23:30', em)).toEqual(em('2026-12-30T23:30'));
    expect(expedientesPossiveis(em('2026-12-31T00:05'), '00:00', em)).toEqual(['2026-12-30', '2026-12-29']);
    expect(expedientesPossiveis(em('2026-12-30T20:00'), '00:00', em)).toEqual(['2026-12-29']);
  });

  it('espera o último caixa fechar, com a folga da troca de turno, e vale por três horas', () => {
    expect(sai('2026-12-31T00:05', { abertos: 1, ultimo: '2026-12-30T23:17' })).toBe(false);
    expect(sai('2026-12-31T03:45')).toBe(false);
    expect(sai('2026-12-31T03:50')).toBe(true);
    expect(sai('2026-12-31T06:50')).toBe(true);
    expect(sai('2026-12-31T06:51')).toBe(false);
  });

  it('a loja já fechada espera a hora marcada', () => {
    expect(sai('2026-12-31T07:55', { hora: '08:00' })).toBe(false);
    expect(sai('2026-12-31T08:00', { hora: '08:00' })).toBe(true);
  });

  it('o caixa esquecido aberto segura só até as 9h; sem caixa nenhum, o expediente acaba às 6h', () => {
    expect(sai('2026-12-31T08:59', { abertos: 1 })).toBe(false);
    expect(sai('2026-12-31T09:00', { abertos: 1 })).toBe(true);
    expect(sai('2026-12-31T05:59', { ultimo: null })).toBe(false);
    expect(sai('2026-12-31T06:00', { ultimo: null })).toBe(true);
  });

  it('o horário de ficar quieto segura a entrega até o fim dele', () => {
    const quieto = { das: '22:00', as: '07:00' };
    expect(sai('2026-12-31T03:55', { quieto })).toBe(false);
    expect(sai('2026-12-31T07:00', { quieto })).toBe(true);
    expect(sai('2026-12-31T10:01', { quieto })).toBe(false);
  });
});

describe('o que a IA lê', () => {
  const d = { referencia: '2026-12-30', ate: '2026-12-30' };
  it('o pedido do resumo fala do expediente inteiro e dos turnos', () => {
    const noite = perguntaDoRelatorio('resumo_dia', d, { expediente: true });
    expect(noite).toContain('Escreva o meu resumo do expediente de 30/12 (2026-12-30): o movimento inteiro');
    expect(noite).toContain('dê primeiro o total e depois cada turno em uma linha');
    const doCalendario = perguntaDoRelatorio('resumo_dia', d);
    expect(doCalendario).toContain('Escreva o meu resumo do dia 30/12 (2026-12-30), como no fim do expediente.');
    expect(doCalendario).toContain('cada turno em uma linha');
  });

  it('a conversa diz que dia é hoje e ontem, no lugar de mandar juntar dois dias', () => {
    const base = { empresa: 'X', nome: 'Ana', nivel: 'presidente', lojas: ['X'], presaAUmaLoja: false, semLoja: false, verValores: true, agora: 'sexta-feira, 01/01/2027, 01:30', noiteDe: '31/12' } as any;
    const bloco = blocoDaConversa({ ...base, expediente: { hoje: '31/12', ontem: '30/12' } });
    expect(bloco).toContain('"Hoje" e "a noite" são o que começou em 31/12; "ontem", o que começou em 30/12');
    expect(bloco).not.toContain('consulte ontem e hoje');
    expect(blocoDaConversa(base)).toContain('consulte ontem e hoje');
  });
});
