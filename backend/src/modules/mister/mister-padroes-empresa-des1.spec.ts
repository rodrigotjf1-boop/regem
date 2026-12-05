import { PgDialect } from 'drizzle-orm/pg-core';
import { somarDias } from '../../common/data';
import { MisterPadroesService } from './mister-padroes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-19 (auditoria de Desempenho, rodada 1, 04/12/2026): a volta dos padrões do Mister juntava os grupos (os padrões de
// cada loja) de TODAS as empresas e, para cada destinatário, percorria todos eles conferindo a empresa — 100 empresas com
// oito pessoas e seis grupos cada = 480.000 visitas. Agora os grupos ficam indexados por empresa uma vez e cada pessoa olha só
// os da empresa dela, na mesma ordem. A prova roda a volta de verdade com o banco de mentira (as consultas roteadas pelo
// texto) e conta a visita do laço antigo — cada uma separava a chave do grupo (`k.split('|')`); a equivalência confere, pessoa
// a pessoa e na ordem, os padrões que cada uma recebe (presidente, gerente com loja, gerente sem loja, grupo sem loja, duas
// empresas que nunca se misturam).

const dialeto = new PgDialect();
const AGORA = new Date('2026-12-05T14:00:00Z'); // 11h em São Paulo
const HOJE = '2026-12-05';
/** Um uuid de teste: o bloco diz o tipo (1 empresa, 2 loja, 3 pessoa) e o número o distingue. */
const id = (bloco: string, n: number) => `00000000-0000-4000-8${bloco.padStart(3, '0')}-${String(n).padStart(12, '0')}`;

interface Grupo {
  tenant: string;
  loja: string | null;
  hora: number;
}
interface PessoaDeTeste {
  tenantId: string;
  colaboradorId: string;
  telefone: string;
  nivel: 'presidente' | 'gerente';
  unidadeId: string | null;
}

/** O banco de mentira: cada consulta da volta respondida pelo texto; os atrasos fazem um padrão por grupo (3 dias na hora). */
function bancoDeMentira(pessoas: PessoaDeTeste[], grupos: Grupo[]) {
  const atrasos = grupos.flatMap((g) => [1, 2, 3].map((k) => ({ tenantId: g.tenant, unidadeId: g.loja, dia: somarDias(HOJE, -k), hora: g.hora, n: 2 })));
  return {
    execute: async (q: any) => {
      const texto = dialeto.sqlToQuery(q).sql;
      if (/from mister_vinculo g/.test(texto) && /join colaborador c/.test(texto)) return { rows: pessoas.map((p) => ({ ...p })) };
      if (/from pedido_externo pe/.test(texto)) return { rows: atrasos };
      if (/insert into mister_padrao/.test(texto)) throw new Error('a prova não grava sugestão');
      return { rows: [] }; // o tempo do pedido parado, as impressoras, o descarte (sem a mig 491), os avisos, as decisões e as regras
    },
  };
}

/** A volta com o banco de mentira: devolve o resultado e, por pessoa e na ordem, as faixas dos padrões que ela recebeu. */
async function volta(pessoas: PessoaDeTeste[], grupos: Grupo[]) {
  const recebidos = new Map<string, string[]>();
  const ferramentas: any = { escopo: async (t: string, c: string) => ({ tenantId: t, colaboradorId: c, nivel: 'presidente', permissoes: {} }) };
  const regras: any = {
    cabe: (e: any, regra: any) => {
      const k = `${e.tenantId}|${e.colaboradorId}`;
      recebidos.set(k, [...(recebidos.get(k) ?? []), String(regra?.quando?.de)]);
      return false; // ninguém "pode aceitar": a volta passa por todos os padrões livres da pessoa, na ordem, e não grava nada
    },
  };
  const numero: any = { semJanela: async () => false, enviar: async () => undefined };
  const svc = new MisterPadroesService(bancoDeMentira(pessoas, grupos) as any, ferramentas, regras, numero);
  const res = await svc.volta(undefined, AGORA);
  return { res, recebidos };
}

const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

describe('DES-R1-19 — a volta dos padrões olha só os grupos da empresa de cada pessoa', () => {
  afterEach(() => jest.restoreAllMocks());

  // O cenário do auditor: 100 empresas, oito pessoas e seis grupos por empresa (um deles sem loja). Antes, cada pessoa
  // visitava os 600 grupos: 800 × 600 = 480.000 visitas (cada uma, um `split` da chave do grupo). Agora nenhuma chave é
  // separada e cada pessoa visita só os 6 da empresa dela (800 × 6 = 4.800).
  it('contagem: 100 empresas × 8 pessoas × 6 grupos — 480.000 visitas do laço antigo → 0; os mesmos padrões', async () => {
    const pessoas: PessoaDeTeste[] = [];
    const grupos: Grupo[] = [];
    for (let e = 1; e <= 100; e++) {
      const t = id('1', e);
      const lojas = [1, 2, 3, 4, 5].map((j) => id('2', e * 10 + j));
      lojas.forEach((loja, j) => grupos.push({ tenant: t, loja, hora: 10 + j }));
      grupos.push({ tenant: t, loja: null, hora: 16 }); // o grupo sem loja vale para todos da empresa
      pessoas.push({ tenantId: t, colaboradorId: id('3', e * 10), telefone: `55219000${e}0`, nivel: 'presidente', unidadeId: null });
      for (let j = 0; j < 6; j++)
        pessoas.push({ tenantId: t, colaboradorId: id('3', e * 10 + j + 1), telefone: `55219000${e}${j + 1}`, nivel: 'gerente', unidadeId: lojas[j % 5] });
      pessoas.push({ tenantId: t, colaboradorId: id('3', e * 10 + 7), telefone: `55219000${e}7`, nivel: 'gerente', unidadeId: null });
    }
    const separar = String.prototype.split;
    let visitas = 0;
    jest.spyOn(String.prototype, 'split').mockImplementation(function (this: string, ...args: any[]) {
      if (args[0] === '|' && /^[0-9a-f-]{36}\|/.test(String(this))) visitas++;
      return (separar as any).apply(this, args);
    });
    const { res, recebidos } = await volta(pessoas, grupos);
    jest.restoreAllMocks();

    expect(visitas).toBe(0); // antes: 480.000
    expect(res.pessoas).toBe(800);
    // Presidente e gerente sem loja: os 6; gerente de loja: a dele e o sem loja.
    expect(res.achados).toBe(100 * (6 + 6 + 6 * 2));
    const t1 = id('1', 1);
    expect(recebidos.get(`${t1}|${id('3', 10)}`)).toEqual([10, 11, 12, 13, 14, 16].map(hh));
    expect(recebidos.get(`${t1}|${id('3', 12)}`)).toEqual([hh(11), hh(16)]);
    expect(recebidos.get(`${t1}|${id('3', 17)}`)).toEqual([10, 11, 12, 13, 14, 16].map(hh));
  });

  // Equivalência (passa no antigo e no novo): duas empresas com os grupos INTERCALADOS na leitura; cada pessoa recebe os da
  // empresa dela, na ordem em que nasceram, e nunca um da outra (as faixas de cada empresa não se repetem).
  it('equivalência: duas empresas intercaladas — presidente, gerente com loja, gerente sem loja e grupo sem loja, na ordem', async () => {
    const A = id('1', 901);
    const B = id('1', 902);
    const [a1, a2, a3, b1, b2] = [1, 2, 3, 4, 5].map((n) => id('2', 9000 + n));
    const grupos: Grupo[] = [
      { tenant: A, loja: a2, hora: 12 },
      { tenant: B, loja: b1, hora: 18 },
      { tenant: A, loja: null, hora: 9 },
      { tenant: A, loja: a1, hora: 11 },
      { tenant: B, loja: b2, hora: 19 },
      { tenant: A, loja: a3, hora: 13 },
    ];
    const p = (t: string, n: number, nivel: 'presidente' | 'gerente', loja: string | null): PessoaDeTeste => ({ tenantId: t, colaboradorId: id('3', n), telefone: `5521900090${n}`, nivel, unidadeId: loja });
    const pessoas = [p(B, 1, 'gerente', b1), p(A, 2, 'presidente', null), p(A, 3, 'gerente', a2), p(A, 4, 'gerente', null), p(B, 5, 'presidente', null), p(B, 6, 'gerente', b2), p(A, 7, 'gerente', a3)];
    const { res, recebidos } = await volta(pessoas, grupos);
    const de = (t: string, n: number) => recebidos.get(`${t}|${id('3', n)}`);
    expect(de(A, 2)).toEqual([hh(12), hh(9), hh(11), hh(13)]); // presidente: os 4 da A, na ordem da leitura
    expect(de(A, 3)).toEqual([hh(12), hh(9)]); // gerente da a2: a dele e o sem loja
    expect(de(A, 4)).toEqual([hh(12), hh(9), hh(11), hh(13)]); // gerente sem loja: todos da A
    expect(de(A, 7)).toEqual([hh(9), hh(13)]); // gerente da a3: o sem loja (nasceu antes) e a dele
    expect(de(B, 1)).toEqual([hh(18)]); // a B não tem grupo sem loja
    expect(de(B, 5)).toEqual([hh(18), hh(19)]);
    expect(de(B, 6)).toEqual([hh(19)]);
    expect(res).toEqual({ pessoas: 7, achados: 4 + 2 + 4 + 2 + 1 + 2 + 1, enviados: 0 });
  });

  it('empresa sem grupo nenhum: a pessoa não recebe nada (e não pega os da outra)', async () => {
    const A = id('1', 801);
    const B = id('1', 802);
    const { res, recebidos } = await volta(
      [
        { tenantId: B, colaboradorId: id('3', 1), telefone: '5521900080', nivel: 'presidente', unidadeId: null },
        { tenantId: A, colaboradorId: id('3', 2), telefone: '5521900081', nivel: 'presidente', unidadeId: null },
      ],
      [{ tenant: A, loja: null, hora: 10 }],
    );
    expect(recebidos.get(`${B}|${id('3', 1)}`)).toBeUndefined();
    expect(recebidos.get(`${A}|${id('3', 2)}`)).toEqual([hh(10)]);
    expect(res.achados).toBe(1);
  });
});
