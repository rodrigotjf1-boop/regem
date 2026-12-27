import { ORGAOS } from './fiscalizacao.regras';
import { visitaNoDesenho } from './prototipo.teste-spec';
import { ESPERA_DO_AVISO_MS, EntregaDoAviso, VisitaDita, comoVaiOAviso, faixasDaVisita, oQueCostumaPedir, quemVeio, recadoAoAdvogado, visitaNoAlto } from './visita.frases';

// AS FRASES DE "O FISCAL ESTÁ AQUI" (QF2). As faixas de quem está na loja são as do protótipo, lidas do script dele. A do aviso só diz que o presidente sabe quando a
// mensagem saiu para ele.

const HOJE = '2027-04-08';
const visita = (mudar: Partial<VisitaDita> = {}): VisitaDita => ({
  orgao: 'vigilancia', loja: 'Loja Norte', comecou: { dia: HOJE, hora: '14:05' }, quem: 'Paulo', saiu: null, hoje: HOJE, ...mudar,
});
const AVISADO = { presidente: false, aviso: 'avisado', avisado: { dia: HOJE, hora: '14:05' } } as const;

describe('as faixas da visita', () => {
  it('quem está na loja lê as três do desenho', () => {
    const f = faixasDaVisita(visita({ saiu: { dia: HOJE, hora: '14:42' } }), AVISADO);
    expect([f.chegou, f.olhando, f.foi]).toEqual((['chegou', 'olha', 'foi'] as const).map((m) => visitaNoDesenho('vigi', m).faixa));
  });

  it('enquanto o aviso não sai, a loja sabe que não saiu, e o que fazer', () => {
    const chegou = (aviso: 'avisando' | 'nao_saiu') => faixasDaVisita(visita(), { presidente: false, aviso, avisado: null }).chegou;
    expect(chegou('avisando')).toEqual({ tom: 'info', titulo: 'Estou avisando o presidente', texto: 'Fique com o fiscal. Esta faixa muda quando o aviso sair.' });
    expect(chegou('nao_saiu')).toEqual({ tom: 'crit', titulo: 'O aviso ao presidente não saiu', texto: 'Ligue para ele agora e diga quem veio.' });
  });

  it('o presidente é o avisado: para ele, a faixa diz quem veio e quem avisou', () => {
    const chegou = (quem: string) => faixasDaVisita(visita({ quem }), { presidente: true, aviso: 'nao_saiu', avisado: null }).chegou;
    expect(chegou('Paulo')).toEqual({ tom: 'info', titulo: 'Paulo avisou às 14:05', texto: 'Vigilância Sanitária, Loja Norte.' });
    expect(chegou('Você')).toMatchObject({ titulo: 'Você abriu esta visita às 14:05' });
  });

  it('antes de alguém dizer que ele saiu, a tela pergunta; a visita de outro dia pede que digam como terminou', () => {
    expect(faixasDaVisita(visita(), AVISADO).foi).toEqual({ tom: 'info', titulo: 'Ele já foi embora?', texto: 'Toque em "Ele saiu agora", e a hora fica anotada.' });
    const deOntem = faixasDaVisita(visita({ comecou: { dia: '2027-04-07', hora: '17:50' } }), { ...AVISADO, avisado: { dia: '2027-04-07', hora: '17:51' } });
    expect([deOntem.chegou.titulo, deOntem.olhando.titulo, deOntem.foi]).toEqual([
      'Avisei o presidente em 07/04, às 17:51', 'A visita começou em 07/04, às 17:50',
      { tom: 'warn', titulo: 'Esta visita ficou aberta', texto: 'Ela começou em 07/04, às 17:50. Diga como terminou.' },
    ]);
  });
});

describe('o que se sabe do aviso ao presidente', () => {
  const comecouEm = new Date('2027-04-08T17:05:00Z');
  const depois = (min: number): Date => new Date(comecouEm.getTime() + min * 60_000);
  const como = (min: number, entregas: EntregaDoAviso[] | null = null, temMister = true) => comoVaiOAviso({ comecouEm, agora: depois(min), temMister, entregas }).estado;
  const saiu = { destino: 'presidente', ok: true, em: '2027-04-08T17:05:40.000Z' };

  it('com o Mister, ele tem 3 minutos; sem entrega nenhuma depois disso, o aviso não saiu', () => {
    expect([como(0), como(2.9), como(3), como(60)]).toEqual(['avisando', 'avisando', 'nao_saiu', 'nao_saiu']);
    expect(ESPERA_DO_AVISO_MS).toBe(180_000);
  });

  it('sem o Mister na loja, a tela diz na hora que ninguém foi avisado', () => {
    expect(como(0, null, false)).toBe('nao_saiu');
  });

  it('só conta o que saiu para o presidente: a faixa na tela, a DMS e o gerente não contam', () => {
    const outros = [{ destino: 'tela', ok: true, em: saiu.em }, { destino: 'dms', ok: true, em: saiu.em }, { destino: 'gerente', ok: true, em: saiu.em }];
    expect([como(1, outros), como(5, outros)]).toEqual(['avisando', 'nao_saiu']);
    expect(comoVaiOAviso({ comecouEm, agora: depois(5), temMister: true, entregas: [...outros, saiu] })).toEqual({ estado: 'avisado', em: new Date(saiu.em) });
  });

  it('a entrega que falhou diz na hora que não saiu; se a seguinte chegar, ele foi avisado', () => {
    const falhou = { destino: 'presidente', ok: false, em: saiu.em };
    expect([como(0.5, [falhou]), como(10, [falhou, saiu]), como(10, [saiu], false)]).toEqual(['nao_saiu', 'avisado', 'avisado']);
    // Sem a hora, não se afirma nada.
    expect(como(10, [{ destino: 'presidente', ok: true }])).toBe('nao_saiu');
  });
});

describe('a visita no alto das listas, e o que cada órgão costuma pedir', () => {
  it('diz quem veio, onde e quem avisou; depois que ele sai, falta dizer se ficou papel', () => {
    expect(visitaNoAlto(visita())).toEqual({ titulo: 'O fiscal da Vigilância está na loja', texto: 'Loja Norte. Paulo avisou às 14:05.' });
    expect(visitaNoAlto(visita({ quem: 'Você', orgao: 'bombeiros' }))).toEqual({ titulo: 'O bombeiro está na loja', texto: 'Loja Norte. Você abriu a visita às 14:05.' });
    expect(visitaNoAlto(visita({ saiu: { dia: HOJE, hora: '14:42' } }))).toEqual({ titulo: 'O fiscal da Vigilância já foi embora', texto: 'Loja Norte. Falta dizer se ele deixou papel.' });
    expect(visitaNoAlto(visita({ comecou: { dia: '2027-04-07', hora: '17:50' } }))).toEqual({
      titulo: 'Uma visita ficou aberta: Vigilância Sanitária', texto: 'Loja Norte, desde 07/04. Falta dizer como ela terminou.',
    });
  });

  it('o começo da lista é o do desenho; os órgãos sem um costume que se possa citar não ganham um inventado', () => {
    expect((['vigilancia', 'procon', 'trabalho', 'bombeiros'] as const).map(oQueCostumaPedir)).toEqual((['vigi', 'procon', 'trab', 'bomb'] as const).map((q) => visitaNoDesenho(q).costuma));
    expect((['prefeitura', 'balanca', 'outro'] as const).map(oQueCostumaPedir)).toEqual(Array(3).fill('Tenha à mão:'));
  });

  it('o recado ao advogado só diz que o fiscal está na loja', () => {
    expect(recadoAoAdvogado(visita())).toBe('O fiscal da Vigilância está na loja agora (Loja Norte). Ainda não há papel nenhum; se ele deixar um, eu mando.');
    for (const o of ORGAOS) expect(`${quemVeio(o)} ${recadoAoAdvogado(visita({ orgao: o }))}`).not.toMatch(/undefined|—|–|"/);
  });
});
