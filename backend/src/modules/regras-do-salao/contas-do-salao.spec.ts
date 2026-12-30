import { centavosDoServico } from '../../common/total-da-venda';
import { somarDias } from '../../common/data';
import { type Regra } from '../vencimento-regras/vencimento-regras';
import {
  type ContaFechada, type Decidida, type NoTurno, type ParaConferir, type TipoDeCobranca,
  cobrancasDaLoja, contasParaConferir, cursoValeNoDia, faixaDasHoras, fraseDaFaixa, fraseDaFoto, oQueONomeParece, PLACAS, placaPorId, quantas,
  semNinguemComOCurso, situacaoDaPlaca, situacaoDoCurso, TIPOS_DE_COBRANCA, totalAMais, trocados, trocaQueResolve, valeParaALoja, venceOCurso,
} from './contas-do-salao';
import { doPrototipoDoSalao } from './prototipo-do-salao.teste-spec';
import { arteDaRegra, regraDaqui } from './regra-daqui';

// AS CONTAS DO SALÃO contra o SCRIPT DO DESENHO: as placas, o curso, a noite e as cobranças que a página mostra saem daqui com os mesmos
// números. Depois, o que o desenho não tem: o turno que passa da meia-noite, a decisão que não esconde conta nova, a noite com show.

const P = doPrototipoDoSalao();
const HOJE = P.hoje;

describe('as placas do desenho', () => {
  const daqui = (x: (typeof P.placas)[number]) => ({
    certa: true,
    foto: x.foto || null,
    velha: x.velha || (x.mudou && x.mudou > x.foto && x.foto) ? (x.por ?? '') : null,
    reformaEm: null,
    meses: 3,
  });

  it('cada placa das duas lojas sai com a situação que a página mostra', () => {
    expect(P.placas).toHaveLength(19);
    expect(P.placas.map((x) => [x.id, situacaoDaPlaca(daqui(x), HOJE)])).toEqual(P.contas.placas);
  });

  it('a frase da foto é a do desenho, na em dia, na que passou de 3 meses e na que ficou velha', () => {
    for (const x of P.placas.filter((y) => y.foto)) expect([x.id, ...fraseDaFoto(daqui(x), HOJE)]).toEqual([x.id, ...P.fotoP(x.id)]);
    expect(fraseDaFoto(daqui(P.placas.find((x) => x.id === 'mulher-c')!), HOJE)).toEqual(['Nenhuma foto ainda', '']);
  });

  it('o nome e o lugar de cada placa são os do desenho', () => {
    for (const [id, t] of Object.entries(P.textos)) expect({ id, nome: placaPorId(id)!.nome, onde: placaPorId(id)!.onde }).toEqual({ id, nome: t.nome, onde: t.onde });
  });

  it('no dia em que completa 3 meses ainda vale; no seguinte pede a foto nova. Com 6 meses, espera mais', () => {
    const p = { certa: true, foto: '2027-01-14', velha: null, reformaEm: null, meses: 3 };
    expect(situacaoDaPlaca(p, '2027-04-14')).toBe('ok');
    expect(situacaoDaPlaca(p, '2027-04-15')).toBe('foto');
    expect(situacaoDaPlaca({ ...p, meses: 6 }, '2027-04-15')).toBe('ok');
  });

  it('a reforma depois da foto pede outra; a de antes, não. Sem a conferência da DMS, a placa nunca conta como falta', () => {
    const p = { certa: true, foto: '2027-02-10', velha: null, reformaEm: '2027-02-20', meses: 3 };
    expect(situacaoDaPlaca(p, HOJE)).toBe('trocar');
    expect(fraseDaFoto(p, HOJE)).toEqual(['A loja passou por reforma em 20/02', 'Foto de 10/02']);
    expect(situacaoDaPlaca({ ...p, reformaEm: '2027-02-09' }, HOJE)).toBe('ok');
    expect(situacaoDaPlaca({ ...p, certa: false, foto: null }, HOJE)).toBe('conferindo');
    expect(situacaoDaPlaca({ ...p, certa: false }, HOJE)).toBe('conferindo');
  });

  it('cinco placas dependem do que a loja faz; as outras valem para todas', () => {
    const nada = { bebida: false, musica: false, varanda: false, quilo: false, ingresso: false };
    expect(PLACAS.filter((p) => !valeParaALoja(p, nada)).map((p) => p.id)).toEqual(['couvert', 'alcool', 'menor', 'peso', 'meia']);
    expect(PLACAS.filter((p) => !valeParaALoja(p, { ...nada, bebida: true, musica: true })).map((p) => p.id)).toEqual(['peso', 'meia']);
  });
});

describe('a regra no lugar da loja', () => {
  const regra = (x: Partial<Regra>): Regra => ({
    id: 'r', tipo: 'placa_mulher', abrangencia: 'estado', uf: 'SP', codigoMunicipio: null, municipio: null, prazoTipo: 'texto', prazoMeses: null, prazoDia: null, prazoMes: null,
    prazoTexto: 'A frase da regra', folgaDias: null, norma: 'Lei de teste', normaUrl: null, observacao: null, conferidaEm: '2027-01-10', ativa: true, ...x,
  });
  const sp = { uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' };
  const rio = { uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' };

  it('a de outra cidade não aparece, e a do estado não vai para outro', () => {
    const da = regra({ abrangencia: 'cidade', codigoMunicipio: 3550308, municipio: 'São Paulo' });
    expect(regraDaqui([da], 'placa_mulher', sp, HOJE)?.estado).toBe('certa');
    expect(regraDaqui([da], 'placa_mulher', rio, HOJE)).toBeNull();
    expect(regraDaqui([regra({})], 'placa_mulher', rio, HOJE)).toBeNull();
    expect(regraDaqui([regra({})], 'placa_mulher', null, HOJE)).toBeNull();
  });

  it('certa até o dia 180; no 181 já é "a DMS está conferindo", e a nunca conferida também', () => {
    const dia180 = somarDias(HOJE, -180);
    expect(regraDaqui([regra({ conferidaEm: dia180 })], 'placa_mulher', sp, HOJE)).toMatchObject({ estado: 'certa', valeAte: HOJE, lei: 'A frase da regra' });
    expect(regraDaqui([regra({ conferidaEm: somarDias(dia180, -1) })], 'placa_mulher', sp, HOJE)).toEqual({ estado: 'conferindo' });
    expect(regraDaqui([regra({ conferidaEm: somarDias(HOJE, -400) })], 'placa_mulher', sp, HOJE)).toEqual({ estado: 'conferindo' });
    expect(regraDaqui([regra({ conferidaEm: null })], 'placa_mulher', sp, HOJE)).toEqual({ estado: 'conferindo' });
  });

  it('a arte troca os lugares marcados, diz o que falta e separa a dica', () => {
    const couvert = 'Arte: Couvert artístico: {couvert} por pessoa | Só com música ao vivo, das {de} às {ate}';
    expect(arteDaRegra(couvert, { couvert: 'R$ 12,00', de: '20:00', ate: '23:00' })).toEqual({
      linhas: ['Couvert artístico: R$ 12,00 por pessoa', 'Só com música ao vivo, das 20:00 às 23:00'], falta: null, dica: null,
    });
    expect(arteDaRegra(couvert, {})).toEqual({ linhas: null, falta: 'show', dica: null });
    expect(arteDaRegra('Arte: Lotação máxima: {lotacao} pessoas Dica: O alvará fica ao lado.', { lotacao: 80 })).toEqual({
      linhas: ['Lotação máxima: 80 pessoas'], falta: null, dica: 'O alvará fica ao lado.',
    });
    expect(arteDaRegra('Arte: Lotação máxima: {lotacao} pessoas', { lotacao: null }).falta).toBe('lotacao');
    expect(arteDaRegra('Dica: Use o modelo do governo.', {})).toEqual({ linhas: null, falta: null, dica: 'Use o modelo do governo.' });
    expect(arteDaRegra(null, {})).toEqual({ linhas: null, falta: null, dica: null });
  });
});

describe('a noite de show do desenho', () => {
  const pessoa = new Map(P.gente.map((g) => [g.id, g]));
  const turnos: NoTurno[] = P.noite.turnos.flatMap((t) =>
    t.quem.map((id) => ({ pessoaId: id, nome: pessoa.get(id)!.nome, funcao: pessoa.get(id)!.faz, de: t.de * 60, ate: t.ate * 60 })),
  );
  const aberto = { de: P.noite.abre * 60, ate: P.noite.fecha * 60 };
  const vale = (id: string) => cursoValeNoDia(pessoa.get(id)!.feito, P.noite.dia);
  const emHoras = (f: { de: number; ate: number }[]) => f.flatMap((x) => Array.from({ length: (x.ate - x.de) / 60 }, (_, i) => x.de / 60 + i));

  it('o curso de cada pessoa: a situação e o dia em que vence', () => {
    expect(P.gente.map((g) => [g.id, situacaoDoCurso(g.feito, HOJE), g.feito ? venceOCurso(g.feito) : ''])).toEqual(P.contas.curso);
  });

  it('as horas sem ninguém com o curso, e a frase delas', () => {
    const b = semNinguemComOCurso(turnos, vale, aberto);
    expect(emHoras(b)).toEqual(P.contas.buraco);
    expect(b.map(fraseDaFaixa)).toEqual([P.faixaH]);
  });

  it('a troca que resolve é a do desenho, e depois dela não sobra hora nenhuma', () => {
    const t = trocaQueResolve(turnos, vale, aberto)!;
    expect(t.map((x) => x.pessoaId)).toEqual(P.contas.troca);
    expect(emHoras(semNinguemComOCurso(trocados(turnos, t[0], t[1]), vale, aberto))).toEqual(P.contas.depois);
  });
});

describe('a noite que o desenho não tem', () => {
  const t = (pessoaId: string, funcao: string, de: string, ate: string): NoTurno => ({ pessoaId, nome: pessoaId, funcao, ...faixaDasHoras(de, ate) });
  const com = (...ids: string[]) => (id: string) => ids.includes(id);

  it('o turno das 19:00 à 01:00 cobre a madrugada; a meia hora sem ninguém aparece como ela é', () => {
    const aberto = faixaDasHoras('17:00', '01:00');
    expect(aberto).toEqual({ de: 1020, ate: 1500 });
    expect(semNinguemComOCurso([t('ana', 'Salão', '17:00', '22:00'), t('leo', 'Salão', '19:00', '01:00')], com('leo', 'ana'), aberto)).toEqual([]);
    expect(semNinguemComOCurso([t('ana', 'Salão', '17:00', '22:00'), t('leo', 'Salão', '22:30', '01:00')], com('leo', 'ana'), aberto).map(fraseDaFaixa)).toEqual(['das 22:00 às 22:30']);
    expect(semNinguemComOCurso([], com(), aberto).map(fraseDaFaixa)).toEqual(['das 17:00 à 01:00']);
    // O turno que começa antes de abrir e acaba depois de fechar não inventa hora.
    expect(semNinguemComOCurso([t('ana', 'Salão', '14:00', '04:00')], com('ana'), aberto)).toEqual([]);
  });

  it('não troca gente de função diferente, nem de quem as duas têm o curso, nem quem ficaria em dois turnos ao mesmo tempo', () => {
    const aberto = faixaDasHoras('17:00', '01:00');
    const cedo = (id: string, f: string) => t(id, f, '16:00', '22:00');
    const tarde = (id: string, f: string) => t(id, f, '19:00', '01:00');
    const gerente = cedo('gerente', 'Gerente');
    expect(trocaQueResolve([gerente, cedo('ana', 'Salão'), tarde('leo', 'Caixa')], com('gerente', 'ana'), aberto)).toBeNull();
    expect(trocaQueResolve([gerente, cedo('ana', 'Salão'), tarde('leo', 'Salão')], com('gerente', 'ana'), aberto)!.map((x) => x.pessoaId)).toEqual(['ana', 'leo']);
    // Sem outra pessoa com o curso no começo, a troca só muda o buraco de lugar.
    expect(trocaQueResolve([cedo('ana', 'Salão'), tarde('leo', 'Salão')], com('ana'), aberto)).toBeNull();
    // Leo já está na casa mais cedo: ficaria em dois lugares.
    expect(trocaQueResolve([gerente, cedo('ana', 'Salão'), t('leo', 'Caixa', '15:00', '18:00'), tarde('leo', 'Salão')], com('gerente', 'ana'), aberto)).toBeNull();
  });

  it('o curso vale no próprio dia em que vence, e não vale antes de ter sido feito', () => {
    expect(cursoValeNoDia('2026-03-06', '2027-03-06')).toBe(true);
    expect(cursoValeNoDia('2026-03-05', '2027-03-06')).toBe(false);
    expect(cursoValeNoDia('2027-03-07', '2027-03-06')).toBe(false);
    expect(situacaoDoCurso(somarDias(HOJE, -365 + 30), HOJE)).toBe('perto');
    expect(situacaoDoCurso(somarDias(HOJE, -365 + 31), HOJE)).toBe('ok');
  });
});

// ───────────────────────────── as cobranças ─────────────────────────────

const TODAS = new Set<TipoDeCobranca>(TIPOS_DE_COBRANCA);
let serie = 0;
const conta = (noite: string, x: Partial<ContaFechada> = {}): ContaFechada => {
  serie += 1;
  const id = x.id ?? `conta-${serie}`;
  return { id, noite, dia: noite, hora: '21:00', fechadaEm: `${noite}T23:00:${String(serie % 60).padStart(2, '0')}.${String(serie).padStart(3, '0')}Z`, mesa: '1', balcao: false, servico: 0, linhas: [], motivos: [], ...x };
};
const linha = (produtoId: string, descricao: string, quantidade: number, centavos: number, escolhas = 0) => ({
  produtoId, variacaoId: null, descricao, quantidade, precoUnitario: (centavos / 100).toFixed(2), escolhas: (escolhas / 100).toFixed(2),
});
const base = (x: Partial<ParaConferir>): ParaConferir => ({
  contas: [], itens: [], noitesComShow: new Set(), noitesSemShow: new Set(), precoNaPorta: () => null, comRegra: TODAS, decididas: [], hoje: HOJE, ...x,
});

describe('as cobranças do desenho, da loja Centro e da Norte', () => {
  const doDesenho = (id: string) => P.cobrancas.find((c) => c.id === id)!;
  const COUVERT = { id: 'couvert', marca: 'couvert' as const, nome: 'Couvert artístico', aVenda: true };

  const centro = base({
    itens: [COUVERT, { id: 'multa', marca: 'multa', nome: 'Multa comanda', aVenda: true }, { id: 'consumacao', marca: 'minima', nome: 'Consumação show', aVenda: true }],
    noitesComShow: new Set(['2027-02-20']),
    noitesSemShow: new Set(['2027-02-26']),
    contas: [
      ...P.semShow.map((pessoas) => conta('2027-02-26', { mesa: null, linhas: [linha('couvert', 'Couvert artístico', pessoas, P.noite.couvert)] })),
      // A noite com show: o couvert dela não é erro, a hora que for.
      ...[2, 3].map((pessoas) => conta('2027-02-20', { hora: '23:20', linhas: [linha('couvert', 'Couvert artístico', pessoas, P.noite.couvert)] })),
      conta('2027-02-27', { hora: '23:40', mesa: '7', linhas: [linha('multa', 'Multa comanda', 1, 5000)] }),
      ...Array.from({ length: 34 }, (_, i) => conta('2027-02-25', { mesa: String(i + 1), linhas: [linha(i < 31 ? 'pao' : 'batata', i < 31 ? 'Pão de alho' : 'Batata', 1, 1800)] })),
    ],
  });
  const norte = base({
    contas: [
      ...P.balcao.map((c, i) => conta(somarDias('2027-02-20', i), { mesa: null, balcao: true, servico: centavosDoServico(c, 10), linhas: [linha('lanche', 'Praça Duplo', 1, c)] })),
      ...Array.from({ length: P.lata.n }, (_, i) => conta(somarDias('2027-02-22', i % 11), { mesa: '1', linhas: [linha('lata', 'Lata', 1, P.lata.conta)] })),
    ],
    precoNaPorta: (chave) => (chave === 'p:lata' ? P.lata.porta : null),
  });

  it('os números de cada cobrança são os da página', () => {
    const c = cobrancasDaLoja(centro);
    const n = cobrancasDaLoja(norte);
    const num = (l: typeof c, tipo: string) => l.filter((x) => x.tipo === tipo).map((x) => [x.contas.length, x.aMais]);
    expect(num(c, 'minima')).toEqual([[doDesenho('minima').n, doDesenho('minima').v]]);
    expect(num(c, 'couvert')).toEqual([[doDesenho('semshow').n, doDesenho('semshow').v]]);
    expect(num(c, 'multa')).toEqual([[doDesenho('multa').n, doDesenho('multa').v]]);
    expect(num(c, 'sem_pedir')).toEqual([[doDesenho('entrada').n, 0]]);
    expect(num(n, 'balcao')).toEqual([[doDesenho('balcao').n, doDesenho('balcao').v]]);
    expect(num(n, 'precos')).toEqual([[doDesenho('lata').n, doDesenho('lata').v]]);
    expect(totalAMais([...c, ...n])).toBe(P.contas.aMais);
    expect(contasParaConferir([...c, ...n])).toBe(P.contas.contas);
    expect(c.map((x) => [x.tipo, x.situacao])).toEqual([['minima', 'conferir'], ['multa', 'conferir'], ['couvert', 'conferir'], ['sem_pedir', 'perguntar']]);
  });

  it('as frases contam o que aconteceu, com o número certo', () => {
    const de = (tipo: string) => [...cobrancasDaLoja(centro), ...cobrancasDaLoja(norte)].find((x) => x.tipo === tipo)!;
    expect(de('minima')).toMatchObject({ nome: doDesenho('minima').nome, oque: 'O item "Consumação show" está no cardápio. Ainda não foi cobrado de ninguém.' });
    expect(de('couvert')).toMatchObject({ nome: doDesenho('semshow').nome, oque: 'O show não aconteceu, e 9 contas saíram com o couvert, de 28 pessoas.', dia: '2027-02-26' });
    expect(de('balcao')).toMatchObject({ nome: doDesenho('balcao').nome, oque: 'Desde 20/02, 14 vendas de balcão saíram com a taxa. Ela vem desmarcada: alguém ligou.' });
    expect(de('multa')).toMatchObject({ nome: doDesenho('multa').nome, oque: 'Às 23:40 de 27/02, a mesa 7 pagou um item chamado "Multa comanda".' });
    // À 00:10, a noite ainda é a de sábado, e a conta se acha no domingo.
    const tarde = cobrancasDaLoja(base({ itens: [{ id: 'multa', marca: 'multa', nome: 'Multa comanda', aVenda: true }], contas: [conta('2027-02-27', { dia: '2027-02-28', hora: '00:10', mesa: '7', linhas: [linha('multa', 'Multa comanda', 1, 5000)] })] }));
    expect(tarde.map((x) => [x.dia, x.oque])).toEqual([['2027-02-27', 'Às 00:10 de 28/02, a mesa 7 pagou um item chamado "Multa comanda".']]);
    expect(de('precos')).toMatchObject({ nome: 'Dois preços para Lata', precos: { porta: P.lata.porta, conta: P.lata.conta } });
    expect(de('sem_pedir').nome).toBe(doDesenho('entrada').nome);
    expect(quantas(de('sem_pedir'))).toBe('31 de 34 mesas');
    expect(quantas(de('minima'))).toBe('Nenhuma conta');
    expect(quantas(de('multa'))).toBe('1 conta');
    expect(quantas(de('balcao'))).toBe('14 contas');
  });
});

describe('as cobranças que o desenho não tem', () => {
  const COUVERT = { id: 'couvert', marca: 'couvert' as const, nome: 'Couvert', aVenda: true };
  const comCouvert = (noite: string, x: Partial<ContaFechada> = {}) => conta(noite, { linhas: [linha('couvert', 'Couvert', 2, 1200)], ...x });
  const decidida = (x: Partial<Decidida>): Decidida => ({ id: 'd1', tipo: 'couvert', chave: '2027-02-26', situacao: 'naoera', motivo: 'Teve show', nome: 'Couvert em noite sem show', ate: '2027-02-27T03:00:00.000Z', em: '2027-02-28', porNome: 'Ana', ...x });

  it('na noite com show, o couvert não é erro; a mesma conta mandada duas vezes entra uma vez só', () => {
    const a = comCouvert('2027-02-26', { id: 'a' });
    expect(cobrancasDaLoja(base({ itens: [COUVERT], contas: [a], noitesComShow: new Set(['2027-02-26']) }))).toEqual([]);
    const [x] = cobrancasDaLoja(base({ itens: [COUVERT], contas: [a, { ...a }, comCouvert('2027-02-26', { id: 'b' })] }));
    expect([x.contas, x.aMais, x.oque]).toEqual([['a', 'b'], 4800, 'Não havia show marcado, e 2 contas saíram com o couvert, de 4 pessoas.']);
  });

  it('quem lançou disse que tinha show: com todas dizendo, vira pergunta e não soma; com algumas, a frase conta quantas', () => {
    const disse = [{ cobranca: 'couvert', motivo: 'Tem show hoje' }];
    const [p] = cobrancasDaLoja(base({ itens: [COUVERT], contas: [comCouvert('2027-02-26', { motivos: disse })] }));
    expect([p.situacao, p.aMais, p.oque]).toEqual(['perguntar', 0, 'Não havia show marcado, e uma conta saiu com o couvert, de 2 pessoas. Quem lançou disse que tinha show.']);
    const [q] = cobrancasDaLoja(base({ itens: [COUVERT], contas: [comCouvert('2027-02-26', { motivos: disse }), comCouvert('2027-02-26')] }));
    expect([q.situacao, q.aMais]).toEqual(['conferir', 4800]);
    expect(q.oque).toMatch(/Em uma delas, quem lançou disse que tinha show\.$/);
  });

  it('o que a loja decidiu vale para as contas que ela viu; a conta nova abre outro caso, só com ela', () => {
    const vista = comCouvert('2027-02-26', { id: 'vista', fechadaEm: '2027-02-27T02:00:00.000Z' });
    const nova = comCouvert('2027-02-26', { id: 'nova', fechadaEm: '2027-02-27T04:00:00.000Z' });
    const l = cobrancasDaLoja(base({ itens: [COUVERT], contas: [vista, nova], decididas: [decidida({})] }));
    expect(l.map((x) => [x.situacao, x.contas, x.id])).toEqual([['conferir', ['nova'], 'couvert:2027-02-26'], ['naoera', ['vista'], 'd1']]);
    expect(totalAMais(l)).toBe(2400);
    expect(cobrancasDaLoja(base({ itens: [COUVERT], contas: [vista], decididas: [decidida({})] })).map((x) => x.situacao)).toEqual(['naoera']);
  });

  it('a decisão dos últimos 30 dias fica na lista mesmo sem conta; a mais velha sai', () => {
    const l = cobrancasDaLoja(base({ decididas: [decidida({ situacao: 'resolvida' }), decidida({ id: 'velha', chave: 'x', em: somarDias(HOJE, -31) })] }));
    expect(l.map((x) => [x.id, x.situacao, quantas(x), x.aMais])).toEqual([['d1', 'resolvida', 'Nenhuma conta', 0]]);
  });

  it('sem a regra certa no lugar, a cobrança não aparece, nem como pergunta', () => {
    const contas = [comCouvert('2027-02-26'), conta('2027-02-26', { balcao: true, mesa: null, servico: 300, linhas: [linha('x', 'X', 1, 3000)] })];
    expect(cobrancasDaLoja(base({ itens: [COUVERT], contas, comRegra: new Set(['balcao']) })).map((x) => x.tipo)).toEqual(['balcao']);
    expect(cobrancasDaLoja(base({ itens: [COUVERT], contas, comRegra: new Set() }))).toEqual([]);
  });

  it('a mesa com os 10% não é balcão; o balcão sem a taxa também não aparece', () => {
    expect(cobrancasDaLoja(base({ contas: [conta('2027-02-26', { servico: 500 }), conta('2027-02-26', { balcao: true, mesa: null })] }))).toEqual([]);
  });

  it('a promoção e a escolha paga não são preço diferente; só o que a conta cobra a MAIS que a porta', () => {
    const porta = (chave: string) => (chave === 'p:lata' ? 700 : null);
    const so = (l: ReturnType<typeof linha>) => cobrancasDaLoja(base({ contas: [conta('2027-02-26', { linhas: [l] })], precoNaPorta: porta }));
    expect(so(linha('lata', 'Lata', 1, 600))).toEqual([]);
    expect(so(linha('lata', 'Lata', 1, 700))).toEqual([]);
    expect(so(linha('lata', 'Lata com limão', 1, 850, 150))).toEqual([]);
    expect(so(linha('outra', 'Outra', 1, 900))).toEqual([]);
    expect(so(linha('lata', 'Lata', 3, 750)).map((x) => x.aMais)).toEqual([150]);
  });

  it('com menos de 20 mesas não pergunta; o item que a loja marcou também não entra na pergunta', () => {
    const mesas = (n: number) => Array.from({ length: n }, (_, i) => conta('2027-02-26', { mesa: String(i), linhas: [linha('pao', 'Pão', 1, 1000)] }));
    expect(cobrancasDaLoja(base({ contas: mesas(19) }))).toEqual([]);
    expect(cobrancasDaLoja(base({ contas: mesas(20) })).map((x) => quantas(x))).toEqual(['20 de 20 mesas']);
    expect(cobrancasDaLoja(base({ contas: mesas(20), itens: [{ id: 'pao', marca: 'nada', nome: 'Pão', aVenda: true }] }))).toEqual([]);
    // Respondida, a pergunta não volta na noite seguinte.
    const respondida = decidida({ tipo: 'sem_pedir', chave: 'pao', ate: '2027-02-01T00:00:00.000Z' });
    expect(cobrancasDaLoja(base({ contas: mesas(20), decididas: [respondida] })).map((x) => x.situacao)).toEqual(['naoera']);
  });

  it('o item tirado do cardápio só continua se alguém pagou', () => {
    const multa = { id: 'multa', marca: 'multa' as const, nome: 'Perda de comanda', aVenda: false };
    expect(cobrancasDaLoja(base({ itens: [multa] }))).toEqual([]);
    const [x] = cobrancasDaLoja(base({ itens: [multa], contas: [conta('2027-02-26', { linhas: [linha('multa', 'Perda de comanda', 1, 3000)] })] }));
    expect([x.aMais, x.faz]).toEqual([3000, 'O item já saiu do cardápio. Decida se vai devolver.']);
  });

  it('o nome só levanta a pergunta', () => {
    expect(['Couvert artístico', 'Cover banda', 'Consumação mínima', 'Multa comanda', 'Perda da comanda', 'Multigrãos', 'Batata coberta', 'Praça Duplo'].map(oQueONomeParece)).toEqual([
      'couvert', 'couvert', 'minima', 'multa', 'multa', null, null, null,
    ]);
  });
});
