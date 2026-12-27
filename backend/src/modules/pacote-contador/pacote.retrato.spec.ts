import { randomBytes } from 'node:crypto';
import type { MesLido } from './pacote-fontes.service';
import { avisosDaPagina, comporMes } from './pacote.composicao';
import type { LinhaGuardada } from './pacote.correcao';
import { CENTRO, DEZEMBRO, doPresidente, FATOS, SEM_NOTA } from './pacote.exemplo.teste-spec';
import { PARTES, type ParteId } from './pacote.partes';
import { abrir, avisosJuntos, congeladoDe, corrigidas, fechar, mudancasDesde, resumidas, resumir, retratar, type Conteudo, type DeAgora, type Linhas, type Retrato } from './pacote.retrato';

// O RETRATO de cada parte, sem banco: o que se guarda, cifrado, e o que se compara com ele depois.

const chaveDeAntes = process.env.SEGREDOS_CHAVE;
beforeAll(() => { process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64'); });
afterAll(() => {
  if (chaveDeAntes === undefined) delete process.env.SEGREDOS_CHAVE;
  else process.env.SEGREDOS_CHAVE = chaveDeAntes;
});

const CUPOM = { id: 'doc-1', dia: '2026-12-17', emitente: 'Atacarejo Sol', centavos: 12_345, foto: 'privado/x/mister/cupom.jpg', loja: CENTRO };
const lido = {
  recorte: { ...doPresidente, tenantId: 't', loja: null }, fatos: FATOS,
  detalhes: {
    notas: { relacao: [], semNota: [], inutilizados: [], oficiais: { notas: ['n1', 'n2'], eventos: ['e1'], inutilizacoes: ['i1'] } }, compra: { oficiais: ['c1'], cupons: [CUPOM] },
  },
} as unknown as MesLido;
const COMPOSTAS = comporMes(PARTES, FATOS, doPresidente);
const RETRATOS = COMPOSTAS.map((c) => retratar(c, lido, true));
const de = (id: ParteId, L: Retrato[] = RETRATOS): Retrato => L.find((r) => r.id === id)!;

describe('o que se guarda de cada parte', () => {
  it('a gaveta como ela estava, com quantas coisas faltavam', () => {
    for (const c of COMPOSTAS) {
      const r = de(c.id);
      expect([r.ligada, r.vai, r.quantasFaltas]).toEqual([c.ligada, c.vai, c.faltas.length]);
      expect(r.conteudo).toMatchObject({ faltas: c.faltas, secoes: c.secoes, acao: c.acao });
    }
  });
  it('as listas que refazem os arquivos ficam só na parte de cada um', () => {
    expect([de('emitidas').notas, de('emitidas').conteudo.eventos, de('emitidas').conteudo.inutilizacoes, de('emitidas').conteudo.semNota]).toEqual([['n1', 'n2'], ['e1'], ['i1'], SEM_NOTA]);
    expect([de('compra').notas, de('compra').conteudo.cupons]).toEqual([['c1'], [CUPOM]]);
    for (const r of RETRATOS.filter((x) => x.id !== 'emitidas' && x.id !== 'compra'))
      expect([r.id, r.notas, r.conteudo.eventos, r.conteudo.inutilizacoes, r.conteudo.cupons, r.conteudo.semNota]).toEqual([r.id, [], [], [], [], []]);
  });
  it('as linhas só se guardam no mês que vai ao escritório, e nunca na parte que não está ligada', () => {
    expect(COMPOSTAS.map((c) => retratar(c, lido, false).linhas)).toEqual(COMPOSTAS.map(() => null));
    expect(de('ponto').linhas).toEqual({ resumidas: false, linhas: COMPOSTAS.find((c) => c.id === 'ponto')!.linhas });
    const fatos = { ...FATOS, gorjeta: { ligada: false as const, porque: 'A divisão da gorjeta ainda não é feita no Regem', onde: null } };
    const [gorjeta] = comporMes(['gorjeta'], fatos, doPresidente);
    expect(retratar(gorjeta, { ...lido, fatos }, true)).toMatchObject({ ligada: false, linhas: null, quantasFaltas: 0, notas: [] });
  });
  it('se guarda cifrado e volta igual', () => {
    const { conteudo, linhas } = de('ponto');
    const [c, l] = [fechar(conteudo), fechar(linhas!)];
    for (const guardado of [c, l]) {
      expect(guardado).toMatch(/^v\d+:/);
      expect(guardado).not.toMatch(/Helena|entrada|13:58/);
    }
    expect(abrir<Conteudo>(c)).toEqual(conteudo);
    expect(abrir<Linhas>(l)).toEqual(JSON.parse(JSON.stringify(linhas)));
  });
  it('os arquivos se refazem com as listas do dia do envio; sem a parte, ou com ela desligada, não há lista', () => {
    expect(congeladoDe(DEZEMBRO, 'Burger da Praça', RETRATOS)).toEqual({
      mes: DEZEMBRO, empresa: 'Burger da Praça', emitidas: { notas: ['n1', 'n2'], eventos: ['e1'], inutilizacoes: ['i1'] }, compra: { oficiais: ['c1'], cupons: [CUPOM] },
    });
    expect(congeladoDe(DEZEMBRO, 'Burger da Praça', [{ ...de('emitidas'), ligada: false }])).toMatchObject({ emitidas: null, compra: null });
  });
  it('os avisos da página, guardados parte por parte, dão os mesmos da pessoa que cuida delas', () => {
    expect(avisosJuntos(RETRATOS)).toEqual(avisosDaPagina(FATOS, 'tudo', doPresidente));
    expect(avisosJuntos(RETRATOS.filter((r) => ['ponto', 'gorjeta', 'equipe', 'jornada'].includes(r.id)))).toEqual(avisosDaPagina(FATOS, 'folha', doPresidente));
    // Quem só tem o ponto também é lembrado do consignado: o aviso é das duas partes, e aparece uma vez.
    expect(avisosJuntos([de('ponto')])).toEqual(['Empréstimo consignado: confira no portal do governo quem tem.']);
  });
});

const dia = (p: string, d: string, entrada: string, saida: string, n: LinhaGuardada['n'] = {}): LinhaGuardada =>
  ({ c: `${p}|${d}`, p, l: CENTRO.id, o: `dia ${d.slice(8)}`, v: 'Dia trabalhado', n, b: [['entrada', entrada], ['saida', saida]] });
const HELENA = [dia('helena', '2026-12-20', '14:00', '22:00'), dia('helena', '2026-12-21', '13:58', '23:00', { extra: 60, noite: 60 })];
const IGOR = [dia('igor', '2026-12-05', '10:00', '16:00', { falta: 0 }), { c: 'igor|2026-12-06', p: 'igor', l: CENTRO.id, o: 'dia 06', v: 'Falta', n: { falta: 1 }, b: [] } as LinhaGuardada];
const FORAM: Linhas = { resumidas: false, linhas: [...HELENA, ...IGOR] };

describe('o ponto depois do dia 20: só o total de cada pessoa', () => {
  const r = resumidas('ponto', FORAM);
  it('uma linha por pessoa, com os números do mês e sem nenhuma hora de batida', () => {
    expect(r.resumidas).toBe(true);
    expect(r.linhas.map(({ m, ...l }) => l)).toEqual([
      { c: 'helena', p: 'helena', l: 'centro', o: 'o mês inteiro', v: '1 h extras e 1 h da noite', n: { extra: 60, noite: 60, falta: 0, atraso: 0 } },
      { c: 'igor', p: 'igor', l: 'centro', o: 'o mês inteiro', v: '1 falta', n: { extra: 0, noite: 0, falta: 1, atraso: 0 } },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/\d\d:\d\d|2026-12/);
    for (const l of r.linhas) expect(l.m).toMatch(/^[0-9a-f]{16}$/);
  });
  it('resumir de novo não muda nada, e as outras partes ficam como estão', () => {
    expect(resumidas('ponto', r)).toBe(r);
    const vendas: LinhaGuardada[] = [{ c: 'a', o: 'Loja Centro, iFood', v: 'R$ 10,00', n: { centavos: 1000 } }];
    expect(resumidas('vendas', { resumidas: false, linhas: vendas })).toEqual({ resumidas: true, linhas: vendas });
    expect(resumir('ponto', [dia('ana', '2026-12-01', '14:00', '22:00')])[0].v).toBe('Sem horas extras, faltas nem atrasos');
  });
});

/** A leitura de agora. `pelaMetade`: de quem a Secullum ainda não trouxe tudo. */
const lidas = (linhas: readonly LinhaGuardada[], ...pelaMetade: string[]): DeAgora => ({ linhas, pelaMetade: new Set(pelaMetade) });

describe('o que mudou, contra o que foi', () => {
  const agora = lidas([HELENA[0], dia('helena', '2026-12-21', '13:58', '22:00'), ...IGOR]);

  it('com as linhas inteiras, o dia que mudou', () =>
    expect(mudancasDesde('ponto', FORAM, agora)).toEqual([{
      parte: 'ponto', chave: 'helena|2026-12-21', lojaId: 'centro', pessoaId: 'helena', oQue: 'dia 21', antes: 'Saída às 23:00', depois: 'Saída às 22:00', efeito: '1 hora extra a menos, no horário da noite',
    }]));
  it('com o resumo, a pessoa: o total de antes e o de agora', () => {
    const L = mudancasDesde('ponto', resumidas('ponto', FORAM), agora);
    expect(L.map((m) => [m.chave, m.pessoaId, m.oQue, m.antes, m.depois, m.efeito])).toEqual([
      ['helena', 'helena', 'o mês inteiro', '1 h extras e 1 h da noite', 'Sem horas extras, faltas nem atrasos', '1 hora extra a menos, no horário da noite'],
    ]);
  });
  it('com o resumo, a marcação que mudou sem mexer no total também aparece', () => {
    const trocou = lidas([dia('helena', '2026-12-20', '14:30', '22:30'), HELENA[1], ...IGOR]);
    const [m, ...resto] = mudancasDesde('ponto', resumidas('ponto', FORAM), trocou);
    expect(resto).toEqual([]);
    expect([m.pessoaId, m.antes, m.depois, m.efeito]).toEqual(['helena', '1 h extras e 1 h da noite', '1 h extras e 1 h da noite, com outras marcações', 'A conta do mês não muda']);
  });
  it('nada mudou: nenhuma linha, das duas formas', () => {
    expect(mudancasDesde('ponto', FORAM, lidas(FORAM.linhas))).toEqual([]);
    expect(mudancasDesde('ponto', resumidas('ponto', FORAM), lidas(FORAM.linhas))).toEqual([]);
  });
  it('mandada a correção, só a linha dela passa a valer; a outra continua pendente', () => {
    const duas = lidas([...agora.linhas.slice(0, 2), IGOR[0], dia('igor', '2026-12-06', '10:00', '16:00')]);
    for (const [foi, chave, outra] of [[FORAM, 'helena|2026-12-21', 'igor|2026-12-06'], [resumidas('ponto', FORAM), 'helena', 'igor']] as const) {
      expect(mudancasDesde('ponto', foi, duas).map((m) => m.chave)).toEqual([chave, outra]);
      const depois = corrigidas('ponto', foi, duas, [chave]);
      expect(depois.resumidas).toBe(foi.resumidas);
      expect(mudancasDesde('ponto', depois, duas).map((m) => m.chave)).toEqual([outra]);
    }
  });

  describe('a leitura pela metade: não ter lido não é ter mudado', () => {
    const nenhuma: LinhaGuardada = { c: 'igor|mes', p: 'igor', l: CENTRO.id, o: 'dezembro', v: 'Nenhuma batida no mês' };
    const veio = dia('igor', '2026-12-05', '10:00', '18:00', { extra: 120 });

    it('o dia que não veio fica como foi; o que veio diferente aparece', () => {
      expect(mudancasDesde('ponto', FORAM, lidas([...HELENA, nenhuma], 'igor'))).toEqual([]);
      expect(mudancasDesde('ponto', FORAM, lidas([...HELENA, veio], 'igor')).map((m) => [m.chave, m.antes, m.depois])).toEqual([['igor|2026-12-05', 'Saída às 16:00', 'Saída às 18:00']]);
    });
    it('vale só para quem está pela metade: dos outros, o dia que sumiu é mudança', () => {
      expect(mudancasDesde('ponto', FORAM, lidas([...HELENA, nenhuma])).map((m) => m.chave)).toEqual(['igor|mes', 'igor|2026-12-05', 'igor|2026-12-06']);
      expect(mudancasDesde('ponto', FORAM, lidas([HELENA[0]], 'igor')).map((m) => m.chave)).toEqual(['helena|2026-12-21']);
    });
    it('com o resumo, a pessoa inteira espera a leitura', () => {
      const foi = resumidas('ponto', FORAM);
      expect(mudancasDesde('ponto', foi, lidas([...HELENA, veio], 'igor'))).toEqual([]);
      expect(mudancasDesde('ponto', foi, lidas([...HELENA, veio])).map((m) => m.chave)).toEqual(['igor']);
    });
    it('a correção leva o dia que veio, e o resto da pessoa continua como foi', () => {
      const depois = corrigidas('ponto', FORAM, lidas([...HELENA, veio], 'igor'), ['igor|2026-12-05']);
      expect(depois.linhas).toEqual([...HELENA, veio, IGOR[1]]);
    });
  });
});
