import { PgDialect } from 'drizzle-orm/pg-core';
import { MisterVencimentosService } from './mister-vencimentos.service';
import type { PapelDaFoto } from './mister-acoes-vencimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Vencimentos pela conversa (fase V2): a conferência do "Guardar" antes de gravar a pergunta. A foto lida é a proposta mais
// recente desta pessoa (72 horas); a data e a folga só mudam pelo que a PESSOA escreveu (V132); a loja da conversa troca a
// loja (e o papel que ela já tem); o mesmo papel não repete. Nada é gravado aqui.

const LOJA_A = '11111111-1111-4111-8111-111111111111';
const LOJA_B = '22222222-2222-4222-8222-222222222222';
const PAPEL_A = '33333333-3333-4333-8333-333333333333';
const LIDA: PapelDaFoto = {
  midiaId: 'm1',
  hash: 'a'.repeat(64),
  tipo: 'avcb',
  numero: 'AVCB 1',
  orgao: 'Bombeiros',
  venceEm: '2027-04-18',
  dataEscrita: '18/04/2027',
  ondeLeu: 'embaixo',
  lojaId: LOJA_A,
  loja: 'Loja A',
  folgaDias: 90,
  papelId: null,
  papelNome: null,
  papelVenceEm: null,
  papelFolga: null,
};
const E = { tenantId: 't1', colaboradorId: 'c1', nivel: 'presidente', presa: null, nome: 'Ana' } as any;
const SEM_LOJA = { atual: null, nome: 'a empresa toda' };

function montar(o: { lida?: { parametros: any; situacao: string } | null; lista?: any[]; existente?: any; lojaFora?: boolean } = {}) {
  const consultas: any[] = [];
  const db = {
    execute: async (q: any) => {
      consultas.push(q);
      return { rows: o.lida === null ? [] : [o.lida ?? { parametros: { acao: 'guardar_papel', colaboradorId: 'c1', ...LIDA, resumoDaAcao: 'x' }, situacao: 'proposta' }] };
    },
  };
  const vencimentos = {
    lojaEFolga: jest.fn(async (_u: any, _un: any, lojaId: string) => {
      if (o.lojaFora) throw Object.assign(new Error('Loja não encontrada.'), { response: { code: 'VENCIMENTO_LOJA' } });
      return { lojaId, loja: lojaId === LOJA_B ? 'Loja B' : 'Loja A', folgaDias: 75 };
    }),
    guardadoDoTipo: jest.fn(async () => o.existente ?? null),
    listar: jest.fn(async () => ({ itens: o.lista ?? [] })),
  };
  const s = new MisterVencimentosService(db as any, {} as any, {} as any, {} as any, vencimentos as any);
  return { s, vencimentos, consultas };
}
const guardar = (c: Partial<{ venceEm: string | null; folgaDias: number | null; semData: boolean }> = {}) => ({
  acao: 'guardar_papel' as const,
  venceEm: null,
  folgaDias: null,
  semData: false,
  ...c,
});

describe('o "Guardar" do papel pela conversa — a conferência', () => {
  it('sem foto lida nas últimas 72 horas, já guardada ou em curso: não propõe', async () => {
    expect(await montar({ lida: null }).s.preparar(E, guardar(), SEM_LOJA, [])).toEqual({ erro: expect.stringContaining('Não tenho papel lido') });
    expect(await montar({ lida: { parametros: LIDA, situacao: 'feita' } }).s.preparar(E, guardar(), SEM_LOJA, [])).toEqual({ erro: expect.stringContaining('já foi guardado') });
    expect(await montar({ lida: { parametros: LIDA, situacao: 'executando' } }).s.preparar(E, guardar(), SEM_LOJA, [])).toEqual({ erro: expect.stringContaining('sendo guardado') });
  });

  it('a foto como foi lida: o resumo do Regem, só os campos do papel, o alvo da foto', async () => {
    const r: any = await montar().s.preparar(E, guardar(), SEM_LOJA, []);
    expect(r.alvo).toBe('foto:m1');
    expect(r.unidadeId).toBeNull();
    expect(r.parametros).toEqual(LIDA);
    expect(r.resumo).toContain('Guardar em Vencimentos, na Loja A: Licença dos bombeiros (AVCB)');
  });

  it('a data corrigida só vale se a PESSOA a escreveu (V132) — e então a data escrita e onde leu saem', async () => {
    expect(await montar().s.preparar(E, guardar({ venceEm: '2027-04-19' }), SEM_LOJA, ['tá certo'])).toEqual({ erro: expect.stringContaining('a que a pessoa escreveu') });
    const r: any = await montar().s.preparar(E, guardar({ venceEm: '2027-04-19' }), SEM_LOJA, ['na verdade é 19/04/2027']);
    expect(r.parametros).toMatchObject({ venceEm: '2027-04-19', dataEscrita: null, ondeLeu: null });
    // A IA repetindo a data lida não é correção.
    expect(((await montar().s.preparar(E, guardar({ venceEm: '2027-04-18' }), SEM_LOJA, [])) as any).parametros.venceEm).toBe('2027-04-18');
  });

  it('a folga só com o número que a pessoa disse; na baixa de um papel da loja, a folga é a dele', async () => {
    expect(await montar().s.preparar(E, guardar({ folgaDias: 60 }), SEM_LOJA, ['pode guardar'])).toEqual({ erro: expect.stringContaining('A folga nova tem de ser a que a pessoa disse') });
    expect(((await montar().s.preparar(E, guardar({ folgaDias: 60 }), SEM_LOJA, ['quero 60 dias antes'])) as any).parametros.folgaDias).toBe(60);
    const comPapel = { parametros: { ...LIDA, venceEm: '2032-04-18', papelId: PAPEL_A, papelVenceEm: '2027-04-18', papelFolga: 90 }, situacao: 'proposta' };
    expect(await montar({ lida: comPapel }).s.preparar(E, guardar({ folgaDias: 60 }), SEM_LOJA, ['60 dias'])).toEqual({ erro: expect.stringContaining('a folga é a dele') });
  });

  it('"sem validade": guarda sem data; mas a baixa de um papel da loja precisa da data nova', async () => {
    expect(((await montar().s.preparar(E, guardar({ semData: true }), SEM_LOJA, [])) as any).parametros.venceEm).toBeNull();
    const comPapel = { parametros: { ...LIDA, venceEm: '2032-04-18', papelId: PAPEL_A, papelVenceEm: '2027-04-18', papelFolga: 90 }, situacao: 'proposta' };
    expect(await montar({ lida: comPapel }).s.preparar(E, guardar({ semData: true }), SEM_LOJA, [])).toEqual({ erro: expect.stringContaining('falta a data do papel novo') });
  });

  it('a loja dita na conversa troca a loja e acha o papel que ELA já tem; a loja que a pessoa não vê, não', async () => {
    const existente = { id: PAPEL_A, nome: 'AVCB da B', venceEm: '2026-12-30', folgaDias: 45 };
    const m = montar({ existente });
    const r: any = await m.s.preparar(E, guardar(), { atual: LOJA_B, nome: 'Loja B' }, []);
    expect(m.vencimentos.lojaEFolga).toHaveBeenCalledWith(expect.anything(), null, LOJA_B, 'avcb');
    expect(r.parametros).toMatchObject({ lojaId: LOJA_B, loja: 'Loja B', papelId: PAPEL_A, papelFolga: 45, folgaDias: 45 });
    expect(r.resumo).toContain('Dar baixa em "AVCB da B" da Loja B');
    expect(await montar({ lojaFora: true }).s.preparar(E, guardar(), { atual: LOJA_B, nome: 'Loja B' }, [])).toEqual({ erro: 'Esta pessoa não guarda papel nessa loja.' });
  });

  it('sem a loja (a empresa com várias): pergunta antes; o mesmo papel já guardado: nada a dar baixa', async () => {
    const semLoja = { parametros: { ...LIDA, lojaId: null, loja: null }, situacao: 'proposta' };
    expect(await montar({ lida: semLoja }).s.preparar(E, guardar(), SEM_LOJA, [])).toEqual({ erro: expect.stringContaining('pergunte de qual loja') });
    const igual = { parametros: { ...LIDA, papelId: PAPEL_A, papelVenceEm: '2027-04-18', papelFolga: 90 }, situacao: 'proposta' };
    expect(await montar({ lida: igual }).s.preparar(E, guardar(), SEM_LOJA, [])).toEqual({ erro: expect.stringContaining('não há baixa a dar') });
  });

  it('a proposta lida é a desta pessoa, das últimas 72 horas, sem as substituídas', async () => {
    const m = montar();
    await m.s.preparar(E, guardar(), SEM_LOJA, []);
    const { sql: texto, params } = new PgDialect().sqlToQuery(m.consultas[0]);
    expect(texto).toContain("procedimento = 'guardar_papel'");
    expect(texto).toContain("parametros ->> 'colaboradorId' = $2");
    expect(texto).toContain("resultado is distinct from 'substituída por um pedido novo'");
    expect(params.slice(0, 3)).toEqual(['t1', 'c1', 72 * 60]);
  });
});

describe('"Estou resolvendo" pela conversa — a conferência', () => {
  const item = (o: any = {}) => ({ id: PAPEL_A, unidadeId: LOJA_A, loja: 'Loja A', nome: 'Extintores', situacao: 'chegando', venceEm: '2027-01-10', emAndamento: false, ...o });

  it('acha o papel pelo nome entre os que a pessoa vê, na loja da conversa', async () => {
    const m = montar({ lista: [item()] });
    const r: any = await m.s.preparar(E, { acao: 'papel_resolvendo', papel: 'extintores' }, { atual: LOJA_A, nome: 'Loja A' }, []);
    expect(m.vencimentos.listar).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 't1', categoria: 'presidente' }), null, { busca: 'extintores', limite: 20, unidadeId: LOJA_A });
    expect(r).toEqual({
      unidadeId: LOJA_A,
      parametros: { papelId: PAPEL_A, nome: 'Extintores', loja: 'Loja A' },
      resumo: 'Marcar "Extintores" da Loja A como em andamento ("Estou resolvendo"). Vence em 10/01/2027.',
      alvo: `papel:${PAPEL_A}`,
    });
  });

  it('nenhum, mais de um, o faltando e o já em andamento: não propõe', async () => {
    expect(await montar({ lista: [] }).s.preparar(E, { acao: 'papel_resolvendo', papel: 'alvará' }, SEM_LOJA, [])).toEqual({ erro: expect.stringContaining('Não achei') });
    expect(await montar({ lista: [item({ situacao: 'faltando', venceEm: null })] }).s.preparar(E, { acao: 'papel_resolvendo', papel: 'extintores' }, SEM_LOJA, [])).toEqual({
      erro: expect.stringContaining('Não achei'),
    });
    expect(await montar({ lista: [item(), item({ id: 'x', loja: 'Loja B' })] }).s.preparar(E, { acao: 'papel_resolvendo', papel: 'extintores' }, SEM_LOJA, [])).toEqual({
      erro: expect.stringContaining('Pergunte qual'),
    });
    expect(await montar({ lista: [item({ emAndamento: true })] }).s.preparar(E, { acao: 'papel_resolvendo', papel: 'extintores' }, SEM_LOJA, [])).toEqual({
      erro: 'Extintores (Loja A) já está em andamento. Nada a marcar.',
    });
  });
});
