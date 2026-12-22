// O montador contra a FORÇA BRUTA: em casos pequenos e sorteados (sempre os mesmos — sorteio com semente), testa todas as escalas
// possíveis pela régua das telas e compara. O montador não pode achar escala onde não existe, dizer "não cabe" onde cabe, nem
// deixar mais turnos sem gente que o mínimo possível: é a prova de que o modelo diz o mesmo que `conferirDias` e
// `conferirRegrasDaLoja` (V74).
import { diasDaMontagem, montarEscala, type EntradaDoMontador, type PessoaDaMontagem, type TurnoAtual, type TurnoDoMontador } from './montador-da-escala';
import { conferirDias, type DiaDeTrabalho } from './regras-escala';
import { conferirRegrasDaLoja, diasDe, type DiaNaConferencia, type RegraNaConferencia } from './regras-da-loja';
import { somarDias } from './data';

jest.setTimeout(120_000);

/** mulberry32: o mesmo sorteio em toda máquina. */
function sorteio(semente: number) {
  let a = semente;
  const f = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => f() < p, um: <T>(l: T[]): T => l[Math.floor(f() * l.length)], ate: (n: number) => Math.floor(f() * n) };
}

const TURNOS = new Map<string, TurnoDoMontador>([
  ['noite', { horaInicio: '19:00', horaFim: '03:40', pausaInicio: '22:00', pausaFim: '23:00' }],
  ['dia', { horaInicio: '09:00', horaFim: '17:20', pausaInicio: '12:00', pausaFim: '13:00' }],
  ['curto', { horaInicio: '18:00', horaFim: '22:00', pausaInicio: null, pausaFim: null }],
]);

function cenario(semente: number): EntradaDoMontador {
  const s = sorteio(semente);
  const de = somarDias('2026-12-21', 7 * s.ate(8) + s.ate(3));
  const ate = somarDias(de, 6);
  const pessoas: PessoaDaMontagem[] = ['A', 'B'].map((id, i) => ({
    id,
    nome: id,
    jornadaTipo: s.um(['5x2', '5x2', '4x3', null]),
    etiquetaId: `posto-${id}`,
    funcaoId: i && s.chance(0.5) ? 'f2' : 'f1',
    turnoId: s.um(['noite', 'noite', 'dia', 'curto']),
    domingoQuinzenal: s.chance(0.5),
    menor18: false,
    admissaoPendente: false,
  }));
  const fixos: DiaNaConferencia[] = [];
  for (const p of pessoas) {
    const turno = s.um(['noite', 'dia']);
    for (let i = 14; i >= 1; i--) if (s.chance(0.6)) fixos.push({ colaboradorId: p.id, data: somarDias(de, -i), daLoja: true, funcaoId: p.funcaoId, turnoId: turno, ...(TURNOS.get(turno) as TurnoDoMontador) });
    if (s.chance(0.3)) fixos.push({ colaboradorId: p.id, data: somarDias(ate, 1 + s.ate(3)), daLoja: true, funcaoId: p.funcaoId, turnoId: turno, ...(TURNOS.get(turno) as TurnoDoMontador) });
    if (s.chance(0.25)) fixos.push({ colaboradorId: p.id, data: somarDias(de, s.ate(6)), daLoja: false, funcaoId: 'f9', turnoId: 'dia', ...(TURNOS.get('dia') as TurnoDoMontador) });
    // Um turno bem antes e outro bem depois: a pessoa está na escala o período inteiro. Sem isso, a conferência (que conta a folga
    // do primeiro ao último turno) aceitaria "resolver" uma regra tirando a pessoa da escala, e o montador não faz isso.
    for (const d of [somarDias(de, -35), somarDias(ate, 18)]) fixos.push({ colaboradorId: p.id, data: d, daLoja: true, funcaoId: p.funcaoId, turnoId: 'curto', ...(TURNOS.get('curto') as TurnoDoMontador) });
    // Histórico limpo: com um aviso de antes, "aviso novo" deixa de ter resposta única (o caso sujo tem teste próprio na outra spec).
    const sinais = { jornadaTipo: p.jornadaTipo, de, ate, domingoQuinzenal: p.domingoQuinzenal, novos: [] };
    for (;;) {
      const meus = fixos.filter((f) => f.colaboradorId === p.id && f.turnoId !== 'curto');
      if (!conferirDias({ ...sinais, outras: meus.map(lei) }).length) break;
      fixos.splice(fixos.indexOf(s.um(meus)), 1);
    }
  }
  // As pessoas citadas uma a uma: em "todas", a conferência só olha quem tem turno na loja no período (zerar a pessoa tiraria a regra).
  let n = 0;
  const regra = (tipo: string, params: unknown): RegraNaConferencia => ({ id: `r${++n}`, tipo: tipo as never, params: params as never, forca: 'obrigatoria', valeDe: null, valeAte: null, situacao: 'valendo' });
  const regras: RegraNaConferencia[] = [regra('minimo_do_dia', { funcaoIds: s.um([['f1'], ['f1', 'f2']]), quantidade: 1 + s.ate(2), dias: [0, 1, 2, 3, 4, 5, 6], nome: null })];
  if (s.chance(0.4)) regras.push(regra('folga_dias_proibidos', { pessoas: ['A', 'B'], dias: [s.ate(7)] }));
  if (s.chance(0.4)) regras.push(regra('folga_domingo_emenda', { pessoas: ['A', 'B'] }));
  if (s.chance(0.4)) regras.push(regra('nunca_juntas', { pessoas: ['A', 'B'], quando: s.um(['folga', 'folga', 'trabalho']) }));
  if (s.chance(0.3)) regras.push(regra('domingo_rodizio', { pessoas: ['A', 'B'], aCadaSemanas: 2 + s.ate(2), desde: null }));
  if (s.chance(0.25)) regras.push(regra('dia_fechado', { de: somarDias(de, s.ate(7)), ate: null }));
  if (s.chance(0.25)) regras.push(regra('fato', { colaboradorId: 'A', de: somarDias(de, s.ate(6)), ate: null, oQue: s.um(['folgou', 'trabalhou', 'ferias']) }));
  if (s.chance(0.3)) regras.push(regra('quem_cobre', { cobre: 'f2', coberta: 'f1', aPartirDe: 1 }));
  if (s.chance(0.3)) regras.push(regra('pausas', { funcaoIds: ['f1', 'f2'], maximo: 1 }));
  return {
    de,
    ate,
    janelaDe: somarDias(de, -42),
    janelaAte: somarDias(ate, 21),
    pessoas,
    turnos: TURNOS,
    fixos,
    regras,
    nomes: { pessoas: new Map([['A', 'A'], ['B', 'B']]), funcoes: new Map([['f1', 'f1'], ['f2', 'f2']]), turnos: new Map() },
    fechados: new Set(),
    prazoMs: 20_000,
  };
}

const lei = (d: DiaNaConferencia): DiaDeTrabalho => ({ data: d.data, turno: d });

const DE_UMA_PESSOA = ['folga_dias_proibidos', 'folga_domingo_emenda', 'domingo_rodizio', 'fato', 'dia_fechado'];

/** Todas as escalas possíveis: o menor número de faltas entre as que a lei e as obrigatórias aceitam (null = nenhuma aceita). */
function forcaBruta(e: EntradaDoMontador): { faltas: number } | null {
  const dias = diasDe(e.de, e.ate);
  const fechados = new Set(e.regras.filter((r) => r.tipo === 'dia_fechado').map((r) => (r.params as { de: string }).de));
  const ferias = new Set(e.regras.filter((r) => r.tipo === 'fato' && (r.params as { oQue: string }).oQue === 'ferias').map((r) => `${(r.params as { colaboradorId: string }).colaboradorId}|${(r.params as { de: string }).de}`));
  const opcoes = e.pessoas.map((p) => {
    const pode = dias.filter((d) => !fechados.has(d) && !ferias.has(`${p.id}|${d}`) && !e.fixos.some((f) => f.colaboradorId === p.id && f.data === d));
    const outras = e.fixos.filter((f) => f.colaboradorId === p.id).map(lei);
    const sinais = { jornadaTipo: p.jornadaTipo, de: e.de, ate: e.ate, domingoQuinzenal: p.domingoQuinzenal };
    const out: DiaNaConferencia[][] = [];
    for (let m = 0; m < 1 << pode.length; m++) {
      const meus = pode
        .filter((_, i) => m & (1 << i))
        .map((data): DiaNaConferencia => ({ colaboradorId: p.id, data, daLoja: true, funcaoId: p.funcaoId, turnoId: p.turnoId, ...(TURNOS.get(p.turnoId) as TurnoDoMontador) }));
      if (conferirDias({ ...sinais, novos: meus.map(lei), outras }).length) continue;
      // A 4x3 pede 3 folgas na semana (o tipo, não a lei): o montador respeita, a régua do período não avisa.
      if (p.jornadaTipo === '4x3') {
        const semanas = new Map<number, number>();
        for (const d of [...meus.map((x) => x.data), ...outras.map((x) => x.data)]) {
          const k = Math.floor((Date.parse(`${d}T00:00:00Z`) / 86400000 + 3) / 7);
          semanas.set(k, (semanas.get(k) ?? 0) + 1);
        }
        const antes = new Map<number, number>();
        for (const d of outras) {
          const k = Math.floor((Date.parse(`${d.data}T00:00:00Z`) / 86400000 + 3) / 7);
          antes.set(k, (antes.get(k) ?? 0) + 1);
        }
        if ([...semanas].some(([k, v]) => v > Math.max(4, antes.get(k) ?? 0))) continue;
      }
      // As regras que olham uma pessoa só já cortam aqui: sobra menos para cruzar. (De um dia antes: a folga do domingo que passou segura a segunda.)
      const dela = { ...e, dias: [...e.fixos.filter((f) => f.colaboradorId === p.id), ...meus] };
      const emenda = (r: RegraNaConferencia) => r.tipo === 'folga_domingo_emenda';
      const soDela = [
        ...conferirRegrasDaLoja({ ...dela, regras: e.regras.filter((r) => DE_UMA_PESSOA.includes(r.tipo) && !emenda(r)) }),
        ...conferirRegrasDaLoja({ ...dela, de: somarDias(e.de, -1), regras: e.regras.filter((r) => emenda(r) || r.tipo === 'dia_fechado' || r.tipo === 'fato') }).filter((x) => x.tipo === 'folga_domingo_emenda'),
      ];
      if (soDela.some((x) => x.ocorrencias.some((o) => !o.pessoas.length || o.pessoas.includes(p.id)))) continue;
      out.push(meus);
    }
    return out;
  });
  let melhor: number | null = null;
  // As pausas o montador reveza: aqui, a regra delas fica de fora e é conferida à parte.
  const regras = e.regras.filter((r) => r.tipo !== 'pausas' && !DE_UMA_PESSOA.slice(0, 4).includes(r.tipo));
  for (const a of opcoes[0])
    for (const b of opcoes[1]) {
      const r = conferirRegrasDaLoja({ ...e, regras, dias: [...e.fixos, ...a, ...b] });
      if (r.some((x) => x.tipo !== 'minimo_do_dia' && !x.cumprida)) continue;
      const faltas = r
        .filter((x) => x.tipo === 'minimo_do_dia')
        .flatMap((x) => x.ocorrencias)
        .reduce((s, o) => {
          const [, tem, pede] = /: (\d+) de (\d+) em/.exec(o.msg) as RegExpExecArray;
          return s + Number(pede) - Number(tem);
        }, 0);
      if (melhor === null || faltas < melhor) melhor = faltas;
      if (melhor === 0) return { faltas: 0 };
    }
  return melhor === null ? null : { faltas: melhor };
}

/** Uma escala qualquer já lançada no período (às vezes errada): pesa na escolha, nunca no que cabe. */
function comEscala(e: EntradaDoMontador, semente: number): EntradaDoMontador {
  const s = sorteio(semente * 7919);
  const atual: TurnoAtual[] = [];
  for (const p of e.pessoas)
    for (const data of diasDe(e.de, e.ate))
      if (s.chance(0.6) && !e.fixos.some((f) => f.colaboradorId === p.id && f.data === data))
        atual.push({ colaboradorId: p.id, data, etiquetaId: p.etiquetaId, funcaoId: p.funcaoId, turnoId: p.turnoId, ...(TURNOS.get(p.turnoId) as TurnoDoMontador) });
  return { ...e, atual, modo: s.um(['menor_mudanca', 'menor_mudanca', 'preferencias']), perto: somarDias(e.de, s.ate(8) - 1) };
}

describe.each([
  ['montando do zero', 40, 1],
  ['por cima da escala que já existe', 40, 0],
] as const)('o montador diz o mesmo que a força bruta, %s', (_nome, quantas, doZero) => {
  const sementes = Array.from({ length: quantas }, (_, i) => i + 1);
  const contas = { pronta: 0, nao_cabe: 0, comFaltas: 0 };
  it.each(sementes)('sorteio %i', async (semente) => {
    const e = doZero ? cenario(semente) : comEscala(cenario(semente), semente);
    const r = await montarEscala(e);
    const fb = forcaBruta(e);
    if (r.situacao === 'nao_cabe') {
      contas.nao_cabe++;
      const trava = r.conflito.map((c) => e.regras.find((x) => x.id === c.regraId)).map((x) => `${x?.tipo} ${JSON.stringify(x?.params)}`);
      expect({ semente, fb, trava, lei: r.lei }).toEqual({ semente, fb: null, trava, lei: r.lei });
      expect(r.conflito.length).toBeGreaterThan(0);
      return;
    }
    if (r.situacao !== 'pronta') throw new Error(`semente ${semente}: ${JSON.stringify(r)}`);
    contas.pronta++;
    const faltas = r.semGente.reduce((s, f) => s + f.pede - f.tem, 0);
    if (faltas) contas.comFaltas++;
    const regras = conferirRegrasDaLoja({ ...e, dias: [...e.fixos, ...diasDaMontagem(r.turnos, e.turnos)] });
    const quebradas = regras.filter((x) => x.tipo !== 'minimo_do_dia' && !x.cumprida).map((x) => `${x.tipo}: ${x.ocorrencias[0]?.msg}`);
    // Uma obrigatória só fica sem cumprir quando nenhuma escala possível a cumpre (o que já estava fixo a quebrou).
    if (quebradas.length) expect({ semente, fb, quebradas }).toEqual({ semente, fb: null, quebradas });
    else expect({ semente, faltas }).toEqual({ semente, faltas: fb?.faltas });
  });
  it('o sorteio cobriu os três finais: cabe, cabe com turno sem gente e não cabe', () => {
    expect(contas.pronta).toBeGreaterThan(20);
    expect(contas.comFaltas).toBeGreaterThan(5);
    expect(contas.nao_cabe).toBeGreaterThan(2);
  });
});
