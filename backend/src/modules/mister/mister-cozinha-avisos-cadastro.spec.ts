import { relogioDaLoja } from '../cozinha/cozinha-contas';
import type { PrazoNaTela } from '../etiqueta-validade/prazos-da-etiqueta.service';
import type { RegraDoEstado } from '../seguranca-alimentos/equipe-contas';
import { oQueNaoPodeDizer } from '../seguranca-alimentos/textos-proibidos.teste-spec';
import { textoDoAviso, type Situacao } from './mister-avisos.regras';
import { botoesDoAvisoDaCozinha, DIA_MS } from './mister-avisos-cozinha';
import { DIAS_DA_ETIQUETA, DIAS_SEM_REPETIR, etapaDaRegra, situacoesDaRegra, situacoesDoCadastro, type CadastroNaVolta, type RegraNaVolta } from './mister-cozinha-avisos-cadastro';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { parametrosDoAviso } from './mister-modelos';

// A REGRA NOVA DO ESTADO, A ETIQUETA E O PRATO SEM INFORMAÇÃO NO MISTER: as conversas 4 e 9 do desenho, no HOJE dele (terça, 19/01/2027).

const EMPRESA = '00000000-0000-4000-8000-0000000000e1';
const NORTE = { id: '00000000-0000-4000-8000-0000000000c2', nome: 'Loja Norte' };
const HOJE = '2027-01-19';
const relogio = relogioDaLoja('America/Sao_Paulo');
const as = (hora: string, dia = HOJE): number => relogio.instante(dia, hora);
const daqui = (dias: number, hora = '11:00'): number => as(hora) + dias * DIA_MS;

/** O que ficou aberto numa passada é o visto da seguinte. */
function memoria() {
  let vistos: VistoDaEmpresa[] = [];
  const guarda = (situacoes: Situacao[], agora: number): Situacao[] => {
    const antes = new Map(vistos.filter((a) => a.aberto).map((a) => [a.chave, a]));
    const chaves = new Set(situacoes.map((s) => s.chave));
    vistos = [
      ...vistos.filter((a) => !a.aberto || !chaves.has(a.chave)).map((a) => ({ ...a, aberto: false })),
      ...situacoes.map((s): VistoDaEmpresa => ({
        tenantId: s.tenantId, unidadeId: s.unidadeId, tipo: s.tipo, chave: s.chave, aberto: true, titulo: s.titulo, detalhe: s.detalhe, dados: s.dados as any,
        abertoEm: antes.get(s.chave)?.abertoEm ?? new Date(agora).toISOString(),
      })),
    ];
    return situacoes;
  };
  return { guarda, vistos: () => vistos };
}
const texto = (s: Situacao): string => textoDoAviso({ tipo: s.tipo as any, titulo: s.titulo, detalhe: s.detalhe });
const botoes = (s: Situacao, hoje = HOJE): string[] => botoesDoAvisoDaCozinha({ id: NORTE.id, tipo: s.tipo, dados: s.dados }, null, hoje).map((b) => b.titulo);

describe('a regra nova do estado', () => {
  const FALTA = [{ chave: 'procedimentos', titulo: '4 procedimentos para assinar' }, { chave: 'curso', titulo: 'O curso de 2 pessoas' }, { chave: 'exame', titulo: 'A data do exame de uma pessoa' }] as RegraNaVolta['falta'];
  const regra = (faltam: number, desde = '2027-02-01'): RegraDoEstado => ({ situacao: faltam > 0 ? 'vem' : 'vale', desde, faltam: Math.max(0, faltam) }) as RegraDoEstado;
  const volta = (agora: number, mais: Partial<RegraNaVolta> = {}, vistos: VistoDaEmpresa[] = []) =>
    situacoesDaRegra({ tenantId: EMPRESA, loja: NORTE, relogio, agora, uf: 'SP', regra: regra(13), falta: FALTA, comRascunho: 4, vistos, ...mais });

  it('a conversa 4: às 09:00, quanto falta, o que falta e os rascunhos', () => {
    expect(volta(as('08:59'))).toEqual([]);
    const [s, ...resto] = volta(as('09:00'));
    expect(resto).toEqual([]);
    expect(s).toEqual({
      tenantId: EMPRESA, unidadeId: NORTE.id, tipo: 'cozinha_regra_nova', chave: `cozinha:regra:${NORTE.id}:2027-02-01`,
      titulo: 'A regra nova de São Paulo começa em 01/02',
      detalhe: [
        'Faltam 13 dias, e na Loja Norte faltam 3 coisas:',
        '• 4 procedimentos para assinar',
        '• O curso de 2 pessoas',
        '• A data do exame de uma pessoa',
        'Os rascunhos de 4 procedimentos estão prontos para você ler. Quer começar por aí?',
      ].join('\n'),
      dados: { assunto: 'regra', marco: 'etapa:14', desde: '2027-02-01', rascunhos: 4, lembrarEm: '2027-01-21', curso: true, semResolvido: true },
    });
    expect(botoes(s)).toEqual(['Ver os rascunhos', 'Me lembre na quinta']);
    expect(volta(as('19:59'))).toHaveLength(1);
    expect(volta(as('20:00'))).toEqual([]);
  });

  it('as etapas: 60, 30, 14, 7, 3 e 1 dia antes, e quando ela vale; antes disso é cedo', () => {
    expect([90, 61, 60, 31, 30, 15, 14, 13, 8, 7, 4, 3, 2, 1].map((n) => etapaDaRegra(regra(n)))).toEqual([null, null, 60, 60, 30, 30, 14, 14, 14, 7, 7, 3, 3, 1]);
    expect(etapaDaRegra(regra(0))).toBe(0);
    expect(volta(as('10:00'), { regra: regra(61) })).toEqual([]);
  });

  it('um lembrete por etapa: no meio dela o texto conta os dias sem ser outro aviso', () => {
    const m = memoria();
    const marcos: string[] = [];
    // Os 13 dias de antes, a véspera, o dia em que ela vale e os seguintes.
    for (let n = 0; n <= 20; n++) {
      const agora = daqui(n);
      const [s] = m.guarda(volta(agora, { regra: regra(13 - n) }, m.vistos()), agora);
      marcos.push(String(s.dados!.marco));
    }
    expect(marcos.filter((x, i) => x !== marcos[i - 1])).toEqual(['etapa:14', 'etapa:7', 'etapa:3', 'etapa:1', 'etapa:0']);
    expect(marcos.slice(0, 7)).toEqual([...Array(6).fill('etapa:14'), 'etapa:7']);
    const [meio] = volta(daqui(2), { regra: regra(11) }, [...memoriaDe(volta(as('11:00')), as('11:00'))]);
    expect([meio.dados!.marco, meio.detalhe.split('\n')[0]]).toEqual(['etapa:14', 'Faltam 11 dias, e na Loja Norte faltam 3 coisas:']);
  });
  const memoriaDe = (s: Situacao[], agora: number): VistoDaEmpresa[] => {
    const m = memoria();
    m.guarda(s, agora);
    return m.vistos();
  };

  it('fora da hora, o que está aberto continua, sem virar a etapa', () => {
    const vistos = memoriaDe(volta(as('11:00')), as('11:00'));
    const noite = daqui(6, '23:00');
    expect(volta(noite, { regra: regra(7) }, vistos).map((s) => s.dados!.marco)).toEqual(['etapa:14']);
    const manha = daqui(7, '09:00');
    expect(volta(manha, { regra: regra(6) }, vistos).map((s) => s.dados!.marco)).toEqual(['etapa:7']);
  });

  it('a véspera, o dia e depois dele', () => {
    const dia = (n: number, r: RegraDoEstado) => volta(daqui(n), { regra: r })[0];
    expect([dia(12, regra(1)).titulo, dia(12, regra(1)).detalhe.split('\n')[0]]).toEqual(['A regra nova de São Paulo começa amanhã', 'Falta 1 dia, e na Loja Norte faltam 3 coisas:']);
    expect([dia(13, regra(0)).titulo, dia(13, regra(0)).detalhe.split('\n')[0]]).toEqual(['A regra nova de São Paulo vale a partir de hoje', 'Na Loja Norte faltam 3 coisas:']);
    expect(dia(20, regra(0)).titulo).toBe('A regra de São Paulo já vale');
  });

  it('nada falta: não avisa, e o que estava aberto fecha; o estado sem regra também', () => {
    const vistos = memoriaDe(volta(as('11:00')), as('11:00'));
    expect(volta(daqui(1), { falta: [] }, vistos)).toEqual([]);
    expect(volta(as('10:00'), { regra: null })).toEqual([]);
    expect(volta(as('10:00'), { uf: null })[0].titulo).toBe('A regra nova do seu estado começa em 01/02');
  });

  it('fechou e voltou a faltar: em poucos dias volta calado, na mesma etapa; depois, só na etapa seguinte', () => {
    const m = memoria();
    m.guarda(volta(daqui(-3), { regra: regra(14) }), daqui(-3));
    m.guarda(volta(daqui(-2), { regra: regra(13), falta: [] }, m.vistos()), daqui(-2));
    expect(volta(daqui(-1), { regra: regra(12) }, m.vistos()).map((s) => s.dados!.marco)).toEqual(['etapa:14']);
    expect(volta(daqui(2), { regra: regra(9) }, m.vistos())).toEqual([]);
    expect(volta(daqui(5), { regra: regra(6) }, m.vistos()).map((s) => s.dados!.marco)).toEqual(['etapa:7']);
  });

  it('uma coisa só, sem rascunho pronto: diz onde ver', () => {
    const [s] = volta(as('10:00'), { falta: [FALTA[1]], comRascunho: 0 });
    expect(s.detalhe).toBe('Faltam 13 dias, e na Loja Norte falta uma coisa:\n• O curso de 2 pessoas\nVeja cada coisa em Checklist & registros › Equipe e procedimentos.');
    expect(botoes(s)).toEqual(['Ver o que falta', 'Me lembre na quinta']);
    expect(volta(as('10:00'), { comRascunho: 1 })[0].detalhe).toContain('O rascunho de um procedimento está pronto para você ler.');
  });

  it('o aviso de outra loja não vale para esta', () => {
    const outra = memoriaDe(volta(as('11:00'), { loja: { id: EMPRESA, nome: 'Loja Centro' } }), as('11:00'));
    expect(volta(as('12:00'), {}, outra)).toHaveLength(1);
    expect(volta(as('22:00'), {}, outra)).toEqual([]);
  });
});

describe('a etiqueta com prazo a mais, e o prato sem informação', () => {
  const ARROZ = {
    fonte: 'ficha', id: 'f-arroz', nome: 'Arroz cozido', uso: 'fechado', dias: 5, situacao: 'passou', pedeAtencao: true, tipo: 'pronta', sugestao: null, texto: '', mudarPara: 3, maximo: 3,
    aviso: 'Esta etiqueta sai com 5 dias. O máximo de São Paulo para comida pronta é de 3 dias.', regra: null, doFabricante: false,
  } as unknown as PrazoNaTela;
  const prazo = (id: string, nome: string, mais: Partial<PrazoNaTela> = {}): PrazoNaTela => ({ ...ARROZ, id, nome, ...mais });
  const PRATO = { id: 'p-tropical', nome: 'X-tropical', falta: 'Alérgenos: ninguém informou' };
  const pratos = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, nome: `Prato ${i}`, falta: null }));
  const volta = (agora: number, mais: Partial<CadastroNaVolta> = {}, vistos: VistoDaEmpresa[] = []) =>
    situacoesDoCadastro({ tenantId: EMPRESA, relogio, agora, etiquetas: { loja: NORTE, prazos: [ARROZ] }, variasLojas: false, pratos: [PRATO], vistos, ...mais });

  it('a conversa 9: às 11:00, a etiqueta do arroz cozido', () => {
    expect(volta(as('10:59'))).toEqual([]);
    const [s, ...resto] = volta(as('11:00'));
    expect(resto).toEqual([]);
    expect(s).toEqual({
      tenantId: EMPRESA, unidadeId: NORTE.id, tipo: 'cozinha_cadastro', chave: 'cozinha:etiqueta:ficha:f-arroz:fechado',
      titulo: 'A etiqueta de "Arroz cozido" sai com 5 dias',
      detalhe: ['O máximo de São Paulo para comida pronta é de 3 dias.', 'Isso já vale hoje.', 'Mudo o prazo para 3 dias nas próximas etiquetas? As que já estão coladas não mudam sozinhas.'].join('\n'),
      dados: { assunto: 'etiqueta', marco: 'etiqueta', fonte: 'ficha', id: 'f-arroz', uso: 'fechado', nome: 'Arroz cozido', de: 5, para: 3, outros: 0, semResolvido: true },
    });
    expect(botoes(s)).toEqual(['Mudar para 3 dias']);
    expect(volta(as('20:00'))).toEqual([]);
    // O prazo é do cadastro da empresa: com mais de uma loja, o toque muda em todas, e a mensagem diz.
    expect(volta(as('11:00'), { variasLojas: true })[0].detalhe).toMatch(/\nMudo o prazo para 3 dias nas próximas etiquetas, em todas as lojas\? As que já estão coladas não mudam sozinhas\.$/);
  });

  it('o prazo que só passa com a regra nova não diz que já vale, e as outras etiquetas entram na conta', () => {
    const vai = prazo('f-arroz', 'Arroz cozido', { situacao: 'vai_passar', aviso: 'Esta etiqueta sai com 5 dias. O máximo de São Paulo para comida pronta passa a ser de 3 dias em 01/02/2027.' } as any);
    const [s] = volta(as('11:00'), { etiquetas: { loja: NORTE, prazos: [vai, prazo('f-feijao', 'Feijão'), prazo('f-ok', 'Molho', { pedeAtencao: false })] } });
    expect(s.detalhe).toBe([
      'O máximo de São Paulo para comida pronta passa a ser de 3 dias em 01/02/2027.', 'Outra etiqueta também passa do máximo.',
      'Mudo o prazo para 3 dias nas próximas etiquetas? As que já estão coladas não mudam sozinhas.',
    ].join('\n'));
    expect(botoes(s)).toEqual(['Mudar para 3 dias', 'Ver os outros']);
    const tres = volta(as('11:00'), { etiquetas: { loja: NORTE, prazos: [ARROZ, prazo('b', 'Feijão'), prazo('c', 'Farofa')] } })[0];
    expect(tres.detalhe).toContain('Outras 2 etiquetas também passam do máximo.');
  });

  it('um aviso novo por dia: a etiqueta primeiro, uma por semana, e um prato nos outros dias', () => {
    const m = memoria();
    const dias: string[] = [];
    const prazos = [ARROZ, prazo('f-feijao', 'Feijão')];
    for (let n = 0; n <= 8; n++) {
      for (const hora of ['11:00', '15:00']) {
        const agora = daqui(n, hora);
        const antes = new Set(m.vistos().map((a) => `${a.chave}|${a.abertoEm}`));
        m.guarda(volta(agora, { etiquetas: { loja: NORTE, prazos }, pratos: pratos(20) }, m.vistos()), agora);
        dias.push(...m.vistos().filter((a) => !antes.has(`${a.chave}|${a.abertoEm}`)).map((a) => `${n} ${hora} ${a.chave.replace('cozinha:', '')}`));
      }
    }
    expect(dias).toEqual([
      '0 11:00 etiqueta:ficha:f-arroz:fechado', '1 11:00 prato:p0', '2 11:00 prato:p1', '3 11:00 prato:p2', '4 11:00 prato:p3', '5 11:00 prato:p4', '6 11:00 prato:p5',
      `${DIAS_DA_ETIQUETA} 11:00 etiqueta:ficha:f-feijao:fechado`, '8 11:00 prato:p6',
    ]);
  });

  it('a etiqueta fecha quando o prazo entra na regra, ou depois de uma semana; o prato, quando alguém informa ou no fim do dia', () => {
    const daEtiqueta = memoria();
    daEtiqueta.guarda(volta(as('11:00')), as('11:00'));
    const semPrato = { pratos: [] };
    expect(volta(daqui(1), semPrato, daEtiqueta.vistos())).toHaveLength(1);
    expect(volta(daqui(1), { ...semPrato, etiquetas: { loja: NORTE, prazos: [] } }, daEtiqueta.vistos())).toEqual([]);
    expect(volta(daqui(DIAS_DA_ETIQUETA), semPrato, daEtiqueta.vistos())).toEqual([]);
    // Mudaram o prazo para outro que ainda passa: é o mesmo aviso, com o número de agora.
    const [quatro] = volta(daqui(1), { ...semPrato, etiquetas: { loja: NORTE, prazos: [prazo('f-arroz', 'Arroz cozido', { dias: 4 })] } }, daEtiqueta.vistos());
    expect([quatro.titulo, quatro.dados!.de]).toEqual(['A etiqueta de "Arroz cozido" sai com 4 dias', 4]);

    const doPrato = memoria();
    const semEtiqueta = { etiquetas: null };
    const [s] = doPrato.guarda(volta(as('11:00'), semEtiqueta), as('11:00'));
    expect(s).toEqual({
      tenantId: EMPRESA, unidadeId: null, tipo: 'cozinha_cadastro', chave: 'cozinha:prato:p-tropical', titulo: 'Falta informar o que tem em "X-tropical"',
      detalhe: 'Alérgenos: ninguém informou.\nEle continua à venda, como "não informado".\nQuem conhece a receita informa em Cadastros › Cardápio › Avisos ao cliente.',
      dados: { assunto: 'prato', marco: 'prato', produto: 'p-tropical', nome: 'X-tropical', dia: HOJE, semResolvido: true },
    });
    expect(botoes(s)).toEqual(['Abrir no Regem']);
    expect(volta(as('23:30'), semEtiqueta, doPrato.vistos())).toEqual([s]);
    expect(volta(as('15:00'), { ...semEtiqueta, pratos: [] }, doPrato.vistos())).toEqual([]);
    expect(volta(as('08:00', '2027-01-20'), semEtiqueta, doPrato.vistos())).toEqual([]);
  });

  it(`o mesmo prazo e o mesmo prato não voltam antes de ${DIAS_SEM_REPETIR} dias`, () => {
    const m = memoria();
    m.guarda(volta(as('11:00'), { pratos: [] }), as('11:00'));
    m.guarda(volta(daqui(1), { etiquetas: null }, m.vistos()), daqui(1));
    for (const n of [10, 30, 59]) expect(volta(daqui(n), {}, m.vistos())).toEqual([]);
    expect(volta(daqui(DIAS_SEM_REPETIR), {}, m.vistos()).map((s) => s.dados!.assunto)).toEqual(['etiqueta']);
    expect(volta(daqui(DIAS_SEM_REPETIR + 1), { etiquetas: null }, m.vistos()).map((s) => s.dados!.assunto)).toEqual(['prato']);
  });

  it('o que não deu para ler continua como estava, e nada novo sai dele', () => {
    const m = memoria();
    const [etiqueta] = m.guarda(volta(as('11:00'), { pratos: [] }), as('11:00'));
    expect(volta(daqui(1), { etiquetas: null, pratos: [], naoLeu: { etiquetas: true, pratos: true } }, m.vistos())).toEqual([etiqueta]);
    const p = memoria();
    const [prato] = p.guarda(volta(as('11:00'), { etiquetas: null }), as('11:00'));
    expect(volta(as('12:00'), { etiquetas: null, pratos: [], naoLeu: { pratos: true } }, p.vistos())).toEqual([prato]);
  });

  it('sem nada passando e sem prato esperando, não há aviso; o prazo que não tem para onde mudar também não', () => {
    expect(volta(as('12:00'), { etiquetas: null, pratos: [] })).toEqual([]);
    for (const mais of [{ pedeAtencao: false }, { mudarPara: null }, { dias: null }]) expect(volta(as('12:00'), { etiquetas: { loja: NORTE, prazos: [prazo('x', 'X', mais as any)] }, pratos: [] })).toEqual([]);
  });
});

it('nenhum texto manda usar, estender nem descartar; todos cabem na mensagem, e o modelo da Meta recebe o título inteiro', () => {
  const longo = 'Hambúrguer artesanal da casa com queijo, bacon, cebola caramelizada e molho especial de ervas finas da horta';
  const falta = Array.from({ length: 7 }, (_, i) => ({ chave: 'procedimentos', titulo: `${longo.slice(0, 90)} ${i}` })) as unknown as RegraNaVolta['falta'];
  const regra = situacoesDaRegra({ tenantId: EMPRESA, loja: { id: NORTE.id, nome: longo }, relogio, agora: as('10:00'), uf: 'SP', regra: { situacao: 'vem', desde: '2027-02-01', faltam: 13 } as any, falta, comRascunho: 9, vistos: [] });
  const etiqueta = situacoesDoCadastro({
    tenantId: EMPRESA, relogio, agora: as('12:00'), variasLojas: true, pratos: [], vistos: [],
    etiquetas: { loja: NORTE, prazos: [{ fonte: 'ficha', id: 'f', nome: longo, uso: 'aberto', dias: 30, situacao: 'passou', pedeAtencao: true, mudarPara: 3, aviso: `Esta etiqueta sai com 30 dias. ${longo}.` } as any] },
  });
  const prato = situacoesDoCadastro({ tenantId: EMPRESA, relogio, agora: as('12:00'), variasLojas: true, etiquetas: null, pratos: [{ id: 'p', nome: longo, falta: `${longo}, ${longo}, ${longo}` }], vistos: [] });
  const todas = [...regra, ...etiqueta, ...prato];
  expect(todas.map((s) => s.dados!.assunto)).toEqual(['regra', 'etiqueta', 'prato']);
  for (const s of todas) {
    expect(oQueNaoPodeDizer(texto(s))).toEqual([]);
    expect(texto(s).length).toBeLessThanOrEqual(1024);
    expect(s.titulo).not.toContain(' · ');
    expect(parametrosDoAviso(s.titulo, 'Empresa')[0]).toBe('Empresa');
  }
});
