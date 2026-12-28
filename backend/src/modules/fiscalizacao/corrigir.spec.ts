import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { Caso } from './caso';
import type { CasoDoBanco } from './casos.leitura';
import { type CamposNoCorpo, colunasDoPrazo, conferirOPrazo, emColunas, oQueMuda, prazoDoCorpo } from './corrigir';
import { doDesenho } from './prototipo.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE MUDA NUM CASO quando a pessoa confere ou corrige (QF1; V16, V74 e V158). Conta pura: cada campo que não veio fica como estava, o que veio vazio volta ao
// que o papel diz, e o que não cabe é recusado com o motivo, antes de qualquer gravação. Hoje, no desenho, é 08/04/2027, às 10:20.

const caso = (id: string, mudar: Partial<CasoDoBanco> & Partial<Caso> = {}): CasoDoBanco => ({
  ...doDesenho(id, mudar), temLinha: true, prazoDito: false, recebidoNoPapel: null, passos: 0, encerrado: false, encerradoEm: null, veioDaCaixa: false, venceEm: null, folgaDias: null,
  temArquivo: true, entrouEm: new Date(0), entrouPorId: null, entrouPor: null, ...mudar,
});
/** A linha do caso no banco, sem nada dito por uma pessoa. */
const VAZIA = { assunto: null, recebido_dia: null, recebido_hora: null, multa_centavos: null, prazo_unidade: null };
const codigo = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e: any) {
    return `${e.getStatus()} ${e.getResponse().code}`;
  }
  return 'passou';
};
const muda = (c: CasoDoBanco, d: CamposNoCorpo, cru: Record<string, unknown> = VAZIA) => {
  const { campos, colunas, numero } = oQueMuda(c, cru, d);
  return { campos, colunas, numero };
};
const recusa = (c: CasoDoBanco, d: CamposNoCorpo): string => codigo(() => oQueMuda(c, VAZIA, d));

describe('o prazo como a pessoa escreveu', () => {
  it.each([
    [{}, undefined],
    [{ prazoComo: null }, null],
    [{ prazoComo: 'sem' }, 'sem'],
    [{ prazoComo: 'data', prazoAte: '2027-04-20' }, { ate: '2027-04-20' }],
    [{ prazoComo: 'dias', prazoQuantos: 15 }, { quantos: 15, unidade: 'dias' }],
    [{ prazoComo: 'dias_uteis', prazoQuantos: 10 }, { quantos: 10, unidade: 'dias_uteis' }],
    [{ prazoComo: 'horas', prazoQuantos: 48, prazoAte: null }, { quantos: 48, unidade: 'horas' }],
    [{ prazoComo: 'dias', prazoQuantos: 365 }, { quantos: 365, unidade: 'dias' }],
    [{ prazoComo: 'horas', prazoQuantos: 720 }, { quantos: 720, unidade: 'horas' }],
  ] as const)('%j', (d, fica) => {
    expect(prazoDoCorpo(d)).toEqual(fica);
  });

  it.each([
    [{ prazoQuantos: 15 }, 'PRAZO_INCOMPLETO'], [{ prazoAte: '2027-04-20' }, 'PRAZO_INCOMPLETO'], [{ prazoComo: null, prazoQuantos: 15 }, 'PRAZO_INCOMPLETO'],
    [{ prazoComo: 'sem', prazoQuantos: 15 }, 'PRAZO_INCOMPLETO'], [{ prazoComo: 'sem', prazoAte: '2027-04-20' }, 'PRAZO_INCOMPLETO'],
    [{ prazoComo: 'data' }, 'PRAZO_INCOMPLETO'], [{ prazoComo: 'data', prazoAte: '2027-04-20', prazoQuantos: 3 }, 'PRAZO_INCOMPLETO'],
    [{ prazoComo: 'dias' }, 'PRAZO_INCOMPLETO'], [{ prazoComo: 'dias', prazoQuantos: 15, prazoAte: '2027-04-20' }, 'PRAZO_INCOMPLETO'],
    [{ prazoComo: 'dias', prazoQuantos: 366 }, 'PRAZO_GRANDE'], [{ prazoComo: 'dias_uteis', prazoQuantos: 251 }, 'PRAZO_GRANDE'], [{ prazoComo: 'horas', prazoQuantos: 721 }, 'PRAZO_GRANDE'],
  ] as const)('%j não diz um prazo: %s', (d, code) => {
    expect(codigo(() => prazoDoCorpo(d))).toBe(`400 ${code}`);
  });

  it('vira três colunas, e só uma delas diz quantos ou até quando', () => {
    expect(colunasDoPrazo(null)).toEqual({ prazo_unidade: null, prazo_quantos: null, prazo_ate: null });
    expect(colunasDoPrazo('sem')).toEqual({ prazo_unidade: 'sem', prazo_quantos: null, prazo_ate: null });
    expect(colunasDoPrazo({ ate: '2027-04-20' })).toEqual({ prazo_unidade: 'data', prazo_quantos: null, prazo_ate: '2027-04-20' });
    expect(colunasDoPrazo({ quantos: 48, unidade: 'horas' })).toEqual({ prazo_unidade: 'horas', prazo_quantos: 48, prazo_ate: null });
  });
});

describe('o que muda', () => {
  const vigi = caso('vigi', { numero: '0112/2027', multa: 520000 });

  it('nada dito, nada muda; e dizer o que já estava não vira passo na história', () => {
    expect(muda(vigi, {})).toEqual({ campos: [], colunas: {}, numero: undefined });
    const prazo = vigi.prazo as { quantos: number; unidade: 'dias' };
    expect(muda(vigi, {
      orgao: vigi.orgao, tipo: vigi.tipo, responde: vigi.responde, assunto: vigi.assunto, numero: vigi.numero, recebidoDia: vigi.recebidoDia, recebidoHora: vigi.recebidoHora,
      multa: vigi.multa, prazoComo: prazo.unidade, prazoQuantos: prazo.quantos,
    })).toEqual({ campos: [], colunas: {}, numero: undefined });
  });

  it('cada campo vira a sua coluna, e o número vai ao papel', () => {
    expect(muda(vigi, { tipo: 'orientacao', responde: 'contadora' })).toEqual({ campos: ['tipo', 'responde'], colunas: { tipo: 'orientacao', responde: 'contadora' }, numero: undefined });
    expect(muda(vigi, { assunto: '  Etiqueta   sem data  ' })).toEqual({ campos: ['assunto'], colunas: { assunto: 'Etiqueta sem data' }, numero: undefined });
    expect(muda(vigi, { numero: ' 0113/2027 ' })).toEqual({ campos: ['numero'], colunas: {}, numero: '0113/2027' });
    expect(muda(vigi, { numero: null })).toEqual({ campos: ['numero'], colunas: {}, numero: null });
    expect(muda(vigi, { multa: 0 })).toEqual({ campos: ['multa'], colunas: { multa_centavos: 0 }, numero: undefined });
    expect(muda(vigi, { prazoComo: 'dias_uteis', prazoQuantos: 10 })).toEqual({
      campos: ['prazo'], colunas: { prazo_unidade: 'dias_uteis', prazo_quantos: 10, prazo_ate: null }, numero: undefined,
    });
    expect(oQueMuda(vigi, VAZIA, { prazoComo: 'sem' }).novo.prazo).toBe('sem');
  });

  it('o vazio volta ao que o papel diz: só muda quando alguém tinha dito outra coisa', () => {
    const vazio = { assunto: null, multa: null, prazoComo: null, recebidoDia: null } as const;
    expect(muda(caso('vigi', { recebidoNoPapel: vigi.recebidoDia }), vazio).campos).toEqual([]);
    const dito = { assunto: 'Etiqueta', multa_centavos: '0', prazo_unidade: 'dias', recebido_dia: '2027-04-02' };
    expect(muda(caso('vigi', { recebidoNoPapel: '2027-04-01', recebidoHora: null }), vazio, dito)).toEqual({
      campos: ['assunto', 'recebido', 'multa', 'prazo'],
      colunas: { assunto: null, recebido_dia: null, recebido_hora: null, multa_centavos: null, prazo_unidade: null, prazo_quantos: null, prazo_ate: null },
      numero: undefined,
    });
  });

  it('o órgão fora da lista pede o nome; o da lista não leva nome', () => {
    expect(muda(vigi, { orgao: 'outro', orgaoNome: ' Agência de Águas ' })).toEqual({ campos: ['orgao'], colunas: { orgao: 'outro', orgao_nome: 'Agência de Águas' }, numero: undefined });
    expect(recusa(vigi, { orgao: 'outro' })).toBe('400 DIGA_O_ORGAO');
    expect(recusa(vigi, { orgaoNome: 'Agência de Águas' })).toBe('400 DIGA_O_ORGAO');
    const outro = caso('vigi', { orgao: 'outro', orgaoNome: 'Agência de Águas' });
    expect(recusa(outro, { orgaoNome: null })).toBe('400 DIGA_O_ORGAO');
    expect(muda(outro, { orgao: 'procon' }).colunas).toEqual({ orgao: 'procon', orgao_nome: null });
    expect(muda(outro, { orgaoNome: 'Agência do Clima' }).colunas).toEqual({ orgao: 'outro', orgao_nome: 'Agência do Clima' });
  });

  it('quando chegou: a hora anda com o dia, e nada fica depois de agora', () => {
    const doPapel = caso('vigi', { recebidoDia: '2027-04-01', recebidoNoPapel: '2027-04-01', recebidoHora: null });
    // Só a hora: o dia que vinha do papel é gravado junto, porque a hora sozinha não diz nada.
    expect(muda(doPapel, { recebidoHora: '09:30' }).colunas).toEqual({ recebido_dia: '2027-04-01', recebido_hora: '09:30' });
    expect(muda(doPapel, { recebidoDia: '2027-04-02', recebidoHora: '10:00' }).colunas).toEqual({ recebido_dia: '2027-04-02', recebido_hora: '10:00' });
    expect(muda(caso('vigi', { recebidoDia: '2027-04-02', recebidoHora: '10:00' }), { recebidoHora: null }, { ...VAZIA, recebido_dia: '2027-04-02', recebido_hora: '10:00' }).colunas).toEqual({ recebido_dia: '2027-04-02', recebido_hora: null });
    expect(recusa(caso('vigi', { recebidoDia: null, recebidoNoPapel: null, prazo: 'sem' }), { recebidoHora: '09:30' })).toBe('400 DIGA_O_DIA');
    expect(recusa(vigi, { recebidoDia: '2027-04-09' })).toBe('400 DIA_A_FRENTE');
    expect(recusa(vigi, { recebidoDia: '2027-04-08', recebidoHora: '10:21' })).toBe('400 HORA_A_FRENTE');
    expect(muda(vigi, { recebidoDia: '2027-04-08', recebidoHora: '10:20' }).campos).toEqual(['recebido']);
  });

  it('a caixa eletrônica é só do Ministério do Trabalho, e o aviso entra antes de a loja abrir', () => {
    const trab = caso('trab');
    expect(recusa(vigi, { caixaDia: '2027-04-01' })).toBe('400 CAIXA_SO_DO_TRABALHO');
    expect(recusa(trab, { caixaDia: '2027-04-09' })).toBe('400 DIA_A_FRENTE');
    expect(recusa(trab, { caixaDia: '2027-04-08', recebidoDia: '2027-04-07' })).toBe('400 CAIXA_DEPOIS');
    // Trocou de órgão: o dia da caixa sai junto.
    expect(muda(trab, { orgao: 'procon' })).toEqual({ campos: ['orgao', 'caixa'], colunas: { orgao: 'procon', orgao_nome: null, caixa_dia: null }, numero: undefined });
  });

  it('só o auto traz multa, e o prazo contado precisa do dia em que chegou', () => {
    expect(recusa(caso('procon'), { multa: 1000 })).toBe('400 MULTA_SO_NO_AUTO');
    expect(recusa(vigi, { tipo: 'informacao', multa: 1000 })).toBe('400 MULTA_SO_NO_AUTO');
    expect(muda(caso('procon'), { tipo: 'auto', multa: 1000 }).campos).toEqual(['tipo', 'multa']);
    const semDia = caso('vigi', { recebidoDia: null, recebidoHora: null, prazo: null });
    expect(recusa(semDia, { prazoComo: 'dias', prazoQuantos: 15 })).toBe('400 DIGA_O_DIA');
    expect(muda(semDia, { prazoComo: 'data', prazoAte: '2027-04-20' }).campos).toEqual(['prazo']);
    expect(recusa(vigi, { prazoComo: 'data', prazoAte: '2027-03-31', recebidoDia: '2027-04-01' })).toBe('400 PRAZO_ANTES');
    expect(muda(vigi, { prazoComo: 'data', prazoAte: '2027-04-01', recebidoDia: '2027-04-01' }).campos).toContain('prazo');
  });

  it('a visita sem papel não tem prazo, número, multa nem quem responda', () => {
    const bal = caso('bal'); // no desenho, o fiscal da balança só orientou
    for (const d of [{ tipo: 'auto' }, { responde: 'advogado' }, { numero: '1' }, { caixaDia: '2027-04-01' }, { prazoComo: 'sem' }, { prazoQuantos: 1 }, { prazoAte: '2027-04-20' }, { multa: 0 }] as CamposNoCorpo[]) {
      expect([d, recusa(bal, d)]).toEqual([d, '400 SEM_PAPEL']);
    }
    expect(muda(bal, { assunto: 'Etiqueta sem data', numero: null, prazoComo: null }).campos).toEqual(['assunto']);
  });

  it('a conferência do prazo sozinha é a mesma', () => {
    expect(codigo(() => conferirOPrazo({ prazo: { quantos: 5, unidade: 'dias' }, recebidoDia: null, caixaDia: null }))).toBe('400 DIGA_O_DIA');
    expect(codigo(() => conferirOPrazo({ prazo: { quantos: 5, unidade: 'dias' }, recebidoDia: null, caixaDia: '2027-03-20' }))).toBe('passou');
    expect(codigo(() => conferirOPrazo({ prazo: 'sem', recebidoDia: null, caixaDia: null }))).toBe('passou');
    expect(codigo(() => conferirOPrazo({ prazo: null, recebidoDia: null, caixaDia: null }))).toBe('passou');
  });
});

it('no SQL, o nome da coluna é daqui e o valor vai sempre à parte, com o tipo certo', () => {
  const q = new PgDialect().sqlToQuery(sql`set ${sql.join(emColunas({ assunto: "x'; drop table a", multa_centavos: 10, prazo_ate: null, recebido_hora: '09:30' }), sql`, `)}`);
  expect(q.sql).toBe('set assunto = $1::text, multa_centavos = $2::bigint, prazo_ate = $3::date, recebido_hora = $4::time');
  expect(q.params).toEqual(["x'; drop table a", 10, null, '09:30']);
});
