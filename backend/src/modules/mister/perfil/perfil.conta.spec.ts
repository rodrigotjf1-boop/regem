import { assuntoPorAssunto, melhorHora, respostasDe, type EscolhaLida, type SinalLido } from './perfil.conta';

// Horas de Brasília. 04/01/2026 é um domingo.
const em = (dia: string, hora: string) => new Date(`${dia}T${hora}:00-03:00`);
const sinal = (x: Partial<SinalLido> & { em: Date }): SinalLido => ({ area: 'Marketing', sinal: 'aceitou', ref: null, ...x });
const linhaDe = (l: ReturnType<typeof assuntoPorAssunto>, area: string) => l.find((x) => x.area === area)!;

describe('assunto por assunto', () => {
  it('dois toques no mesmo aviso são uma resposta, e "voltou a querer" não é resposta', () => {
    const r = respostasDe([
      sinal({ ref: 'a', sinal: 'tocou', em: em('2026-01-04', '21:00') }),
      sinal({ ref: 'a', sinal: 'aceitou', em: em('2026-01-04', '21:01') }),
      sinal({ ref: 'a', sinal: 'aceitou', em: em('2026-01-04', '21:01') }),
      sinal({ ref: 'b', sinal: 'recusou', em: em('2026-01-05', '10:00') }),
      sinal({ ref: 'c', sinal: 'voltou_a_querer', em: em('2026-01-05', '10:00') }),
      sinal({ em: em('2026-01-06', '10:00') }),
      sinal({ em: em('2026-01-06', '11:00') }),
    ]);
    expect(r).toHaveLength(4);
    expect(r[0]).toMatchObject({ sinais: ['tocou', 'aceitou'], minutos: 21 * 60, diaDaSemana: 0 });
  });

  it('a melhor hora pede 5 respostas e metade na mesma faixa de duas horas', () => {
    const as = (horas: string[], dia = (i: number) => `2026-01-0${i + 1}`) => melhorHora(respostasDe(horas.map((h, i) => sinal({ em: em(dia(i), h) }))));
    expect(as(['08:20', '08:30', '08:40', '09:00'])).toBeNull();
    expect(as(['08:20', '08:30', '08:40', '15:00', '22:00'])).toBe('8h30');
    expect(as(['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'])).toBeNull();
    // Passa da meia-noite.
    expect(as(['23:30', '23:50', '00:10', '00:20', '12:00'])).toBe('0h');
    // Quase todas no domingo.
    expect(as(['21:00', '21:10', '21:00', '20:50', '21:05'], (i) => ['2026-01-04', '2026-01-11', '2026-01-18', '2026-01-25', '2026-01-28'][i])).toBe('domingo, 21h');
    // O adiado mostra a hora ruim, não a boa.
    expect(melhorHora(respostasDe(['08:20', '08:30', '08:40', '08:50', '09:00'].map((h, i) => sinal({ em: em(`2026-01-0${i + 1}`, h), sinal: 'adiou' }))))).toBeNull();
  });

  it('conhecido: 3 respostas e 4 acertos nas últimas 5 escolhas da IA', () => {
    const respostas = respostasDe([1, 2, 3].map((d) => sinal({ ref: `r${d}`, em: em(`2026-01-0${d}`, '10:00'), sinal: d === 3 ? 'recusou' : 'aceitou' })));
    const escolha = (dia: number, sinais: string[], destino: EscolhaLida['destino'] = 'agora'): EscolhaLida => ({ area: 'Marketing', destino, sinais, em: em(`2026-01-${String(dia).padStart(2, '0')}`, '10:00') });
    const quatro = [escolha(10, ['aceitou']), escolha(11, ['aceitou']), escolha(12, ['recusou'], 'tela'), escolha(13, ['aceitou'])];
    const marketing = (escolhas: EscolhaLida[] | null) => linhaDe(assuntoPorAssunto('presidente', respostas, escolhas), 'Marketing');
    expect(marketing([...quatro, escolha(14, [])])).toMatchObject({ conhecido: true, progresso: 100, frase: '3 respostas · 2 aceitas', acertos: { certas: 4, de: 4 } });
    // As que ela não respondeu não contam contra nem a favor; e só as 5 mais novas valem.
    expect(marketing([...quatro.slice(0, 3), escolha(14, [])])).toMatchObject({ conhecido: false, progresso: 66, frase: '3 respostas · faltam acertos' });
    expect(marketing([...quatro, escolha(20, ['recusou']), escolha(21, ['recusou'])])).toMatchObject({ conhecido: false, acertos: { certas: 3, de: 5 } });
    // Com a escolha pela IA desligada não há previsão para comparar.
    expect(marketing(null)).toMatchObject({ conhecido: false, acertos: null, frase: '3 respostas · faltam acertos' });
  });

  it('cada pessoa tem só as áreas dela, a mais respondida primeiro', () => {
    const r = respostasDe([sinal({ area: 'Estoque', em: em('2026-01-04', '10:00') })]);
    const l = assuntoPorAssunto('gerente', r, null);
    expect(l).toHaveLength(11);
    expect(l[0]).toMatchObject({ area: 'Estoque', progresso: 33, frase: '1 de 3 respostas', melhorHora: null });
    expect(l[1]).toMatchObject({ respostas: 0, progresso: 0, frase: 'nenhuma resposta ainda' });
    expect(assuntoPorAssunto('presidente', [], null)).toHaveLength(17);
  });
});
