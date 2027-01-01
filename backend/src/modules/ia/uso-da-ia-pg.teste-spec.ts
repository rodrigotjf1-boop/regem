import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO, somarDias } from '../../common/data';
import { DolarDoBancoCentralRotina } from './dolar.rotina';
import { IaEmpresaService } from './ia-empresa.service';
import { UsoDaIaNoConsoleService } from './uso-da-ia-no-console.service';
import { UsoDaIaService } from './uso-da-ia.service';
import { mesAteHoje } from './uso-por-resultado';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O USO DA IA POR RESULTADO E O DÓLAR (D-AG-79, mig 672), contra o Postgres real e com o Banco Central de mentira. Roda na `ia-empresa-pg.spec.ts`, que já
// aplica a 415 (ERR-451). O que se prova: a soma por resultado é a do medidor por recurso e modelo; a loja não recebe o modelo nem o detalhe do consumo; as
// contagens são da empresa; sem dólar, a tela recebe em dólar; e a rotina lê uma vez por dia, guarda o último e não volta para trás.
const URL_PG = process.env.TEST_PG_URL;
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
/** As só da nuvem que esta parte lê. Cada uma só se aplica quando a tabela falta (rodada sozinha, com `-t`). */
const CADEIA: [tabela: string, arquivos: string[]][] = [
  ['ia_uso_dia', ['415_ia_por_empresa.sql', '574_mister_cache_e_citacao.sql']],
  ['mister_vinculo', ['417_mister_numero_e_entrada.sql']],
  ['mister_pergunta', ['418_mister_perguntas.sql']],
  ['mister_relatorio', ['420_mister_relatorios.sql']],
];

export function testesDoUsoDaIaComPostgres(): void {
  (URL_PG ? describe : describe.skip)('o uso da IA por resultado e o dólar (Postgres)', () => {
    const pool = new Pool({ connectionString: URL_PG });
    const db = drizzle(pool, { schema }) as any;
    const q = async (s: string, p: any[] = []) => (await pool.query(s, p)).rows;
    const [T, FORA, PESSOA] = [randomUUID(), randomUUID(), randomUUID()];
    const ia = new IaEmpresaService(db);
    const uso = new UsoDaIaService(db, ia);
    const hoje = hojeISO();
    const antes = { chave: process.env.ANTHROPIC_API_KEY, edge: process.env.EDGE_MODE };
    const aplicar = (arq: string) =>
      repetirNaCorridaDeCatalogo(async () => {
        const c = await pool.connect();
        try {
          await c.query('begin');
          const r: any = await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
          await c.query('commit');
          return (Array.isArray(r) ? r[r.length - 1] : r).rows as any[];
        } catch (e) {
          await c.query('rollback').catch(() => {});
          throw e;
        } finally {
          c.release();
        }
      });
    const medir = (tenant: string, dia: string, recurso: string, modelo: string, origem: string, chamadas: number, entrada: number, saida = 0, falhas = 0) =>
      q(
        `insert into ia_uso_dia (tenant_id, dia, recurso, provedor, modelo, origem, chamadas, falhas, tokens_entrada, tokens_saida) values ($1, $2, $3, 'anthropic', $4, $5, $6, $7, $8, $9)`,
        [tenant, dia, recurso, modelo, origem, chamadas, falhas, entrada, saida],
      );
    const guardarDolar = (venda: number | null, dia: string | null) =>
      q(`update bc_dolar set venda = $1, dia = $2, lida_em = case when $1::numeric is null then null else now() end, tentou_em = null, erro = null`, [venda, dia]);

    beforeAll(async () => {
      for (const [tabela, arquivos] of CADEIA) if (!(await q(`select to_regclass($1) as t`, [tabela]))[0].t) for (const a of arquivos) await aplicar(a);
      // Duas vezes: a migration é idempotente, e a conferência dela sai certa nas duas.
      for (let i = 0; i < 2; i++) expect((await aplicar('672_dolar_do_banco_central.sql')).map((l) => l.ok)).toEqual([true, true, true, true]);
      await q(`insert into empresa (id, nome) values ($1, 'teste uso da ia'), ($2, 'teste uso da ia (de fora)')`, [T, FORA]);
      await q(`insert into colaborador (id, tenant_id, nome) values ($1, $2, 'Pessoa de teste')`, [PESSOA, T]);
    }, 120_000);
    beforeEach(async () => {
      process.env.ANTHROPIC_API_KEY = `sk-ant-api03-${'d'.repeat(60)}DDDD`;
      delete process.env.EDGE_MODE; // como NUVEM
      for (const t of ['ia_uso_dia', 'mister_pergunta', 'mister_relatorio']) await q(`delete from ${t} where tenant_id = any($1::uuid[])`, [[T, FORA]]);
      await guardarDolar(5, somarDias(hoje, -1));
    });
    afterAll(async () => {
      const volta = (nome: string, valor: string | undefined) => (valor === undefined ? delete process.env[nome] : (process.env[nome] = valor));
      volta('ANTHROPIC_API_KEY', antes.chave);
      volta('EDGE_MODE', antes.edge);
      await q(`delete from ia_uso_dia where tenant_id = any($1::uuid[])`, [[T, FORA]]).catch(() => {});
      await guardarDolar(null, null).catch(() => {});
      await q(`delete from empresa where id = any($1::uuid[])`, [[T, FORA]]).catch(() => {});
      await pool.end();
    });

    it('a soma por resultado é a do medidor no mesmo período, e a loja não recebe o modelo nem o detalhe do consumo', async () => {
      await medir(T, hoje, 'mister_perguntas', 'claude-sonnet-5-5', 'lojista', 30, 1_234_567, 98_765);
      await medir(T, somarDias(hoje, -1), 'mister_perguntas', 'claude-haiku-5-5', 'lojista', 4, 777_777, 11_111);
      await medir(T, hoje, 'mister_foto', 'claude-sonnet-5-5', 'lojista', 5, 333_333, 4_444, 1);
      await medir(T, hoje, 'mister_foto', 'claude-sonnet-5-5', 'distribuicao', 2, 222_222, 3_333);
      await medir(T, hoje, 'recurso_de_amanha', 'claude-haiku-5-5', 'lojista', 1, 55_555, 66);
      await medir(T, somarDias(hoje, -40), 'mister_foto', 'claude-sonnet-5-5', 'lojista', 99, 99_000_000); // fora do período
      await medir(FORA, hoje, 'mister_foto', 'claude-opus-5-5', 'lojista', 50, 50_000_000); // de outra empresa

      const antesDisto = await ia.uso(T);
      const r = await uso.porResultado(T);
      const centavos = (v: number) => Math.round(v * 100);
      const [conta, regem] = [centavos(antesDisto.custoEstimadoUsd.lojista * 5), centavos(antesDisto.custoEstimadoUsd.distribuicao * 5)];
      expect(conta).toBeGreaterThan(100);
      expect(r.itens.reduce((s, i) => s + centavos(i.valor!.valor), 0)).toBe(conta + regem);
      expect([centavos(r.total.valor.valor), centavos(r.total.porContaDaRegem!.valor)]).toEqual([conta + regem, regem]);
      expect(r.dias.reduce((s, d) => s + centavos(d.valor), 0)).toBe(conta + regem);
      expect([r.de, r.ate, r.dias.length, r.moeda, r.dolar]).toEqual([antesDisto.de, antesDisto.ate, 30, 'BRL', { venda: 5, dia: somarDias(hoje, -1) }]);
      expect(r.itens.map((i) => i.nome).sort()).toEqual(['Fotos lidas', 'Outros usos do Mister', 'Perguntas respondidas']);
      expect(r.itens.find((i) => i.id === 'fotos')).toMatchObject({ quantas: 6, porContaDaRegem: { menosDeUmCentavo: false } });
      expect(JSON.stringify(r)).not.toMatch(/claude|haiku|sonnet|opus|token|modelo|provedor|recurso|anthropic|chamada/i);
    });

    it('as perguntas e os resumos contam os da empresa, do período e que deram certo', async () => {
      await medir(T, hoje, 'mister_perguntas', 'claude-sonnet-5-5', 'lojista', 30, 1_000_000);
      await medir(T, hoje, 'mister_resumo_dia', 'claude-sonnet-5-5', 'lojista', 9, 500_000);
      const pergunta = (situacao: string, chamadas: number, diasAtras = 0) =>
        q(
          `insert into mister_pergunta (tenant_id, colaborador_id, nivel, telefone, chave, situacao, chamadas, criado_em)
           values ($1, $2, 'presidente', '5500000000000', $3, $4, $5, (($6::date - $7::int)::timestamp + interval '12 hours') at time zone 'America/Sao_Paulo')`,
          [T, PESSOA, randomUUID(), situacao, chamadas, hoje, diasAtras],
        );
      for (const [s, c, d] of [['respondida', 3, 0], ['respondida', 1, 6], ['respondida', 0, 0], ['falhou', 2, 0], ['respondida', 2, 7]] as const) await pergunta(s, c, d);
      for (const [situacao, d] of [['enviado', 0], ['enviado', 1], ['nao_enviado', 2], ['enviado', 20]] as const)
        await q(
          `insert into mister_relatorio (tenant_id, tipo, referencia, colaborador_id, situacao, criado_em)
           values ($1, 'resumo_dia', $3::date - $4::int, $2, $5, (($3::date - $4::int)::timestamp + interval '12 hours') at time zone 'America/Sao_Paulo')`,
          [T, PESSOA, hoje, d, situacao],
        );
      const r = await uso.porResultado(T, somarDias(hoje, -6), hoje);
      expect(r.itens.map((i) => [i.nome, i.quantas, i.valor!.valor])).toEqual([
        ['Perguntas respondidas', 2, 10],
        ['Resumos do dia', 2, 5],
      ]);
      // A lista das perguntas vai só até 90 dias: num período maior, sem número.
      expect((await uso.porResultado(T, somarDias(hoje, -120), hoje)).itens[0]).toMatchObject({ nome: 'Perguntas respondidas', quantas: null, detalhe: expect.stringContaining('90 dias') });
      await expect(uso.porResultado(T, '2027-13-01', hoje)).rejects.toThrow('A data inicial não é uma data válida.');
    });

    it('este mês ao lado do mesmo período do mês passado, seja qual for o período escolhido', async () => {
      const { mes, passado } = mesAteHoje(hoje);
      await medir(T, mes.de, 'copiloto', 'claude-sonnet-5-5', 'lojista', 1, 1_000_000); // US$ 2
      await medir(T, passado.de, 'copiloto', 'claude-sonnet-5-5', 'lojista', 1, 1_500_000); // US$ 3
      await medir(T, somarDias(passado.de, -1), 'copiloto', 'claude-sonnet-5-5', 'lojista', 1, 9_000_000); // o mês anterior ao passado
      if (somarDias(passado.ate, 1) < mes.de) await medir(T, somarDias(passado.ate, 1), 'copiloto', 'claude-sonnet-5-5', 'lojista', 1, 9_000_000); // depois do mesmo dia
      const r = await uso.porResultado(T, somarDias(hoje, 0), hoje);
      expect(r.mes).toMatchObject({ ...mes, valor: { valor: 10 }, passado: { ...passado, valor: { valor: 15 } } });
    });

    it('sem nenhum dólar lido, a tela recebe em dólar; sem uso, vazio; e de quem é a IA da empresa', async () => {
      await guardarDolar(null, null);
      await medir(T, hoje, 'copiloto', 'claude-sonnet-5-5', 'lojista', 1, 1_000_000);
      expect(await uso.porResultado(T)).toMatchObject({ moeda: 'USD', dolar: null, origem: 'incluida', total: { valor: { valor: 2 } } });
      delete process.env.ANTHROPIC_API_KEY;
      expect(await uso.porResultado(FORA)).toMatchObject({ origem: null, itens: [], total: { valor: { valor: 0, menosDeUmCentavo: false }, porContaDaRegem: null } });
    });

    it('no console da DMS, o que saiu da tela da loja: o recurso, o modelo, as chamadas, as falhas e os tokens, por empresa e período', async () => {
      const noConsole = new UsoDaIaNoConsoleService(db);
      await medir(T, hoje, 'mister_perguntas', 'claude-sonnet-5-5', 'lojista', 30, 1_000_000, 100_000, 2); // US$ 2 + US$ 1
      await medir(T, somarDias(hoje, -1), 'mister_perguntas', 'claude-sonnet-5-5', 'lojista', 10, 500_000); // US$ 1
      await medir(T, hoje, 'mister_foto', 'modelo-novo', 'distribuicao', 3, 9_000);
      await medir(T, somarDias(hoje, -20), 'mister_foto', 'claude-sonnet-5-5', 'lojista', 7, 7_000_000); // fora do período
      await medir(FORA, hoje, 'copiloto', 'claude-sonnet-5-5', 'distribuicao', 5, 5_000_000); // US$ 10
      const sete = { de: somarDias(hoje, -6), ate: hoje };
      const dela = await noConsole.ler({ ...sete, empresa: T });
      expect(dela.itens).toEqual([
        { recurso: 'mister_perguntas', naTelaDaLoja: 'Perguntas respondidas', provedor: 'anthropic', modelo: 'claude-sonnet-5-5', chave: 'empresa', chamadas: 40, falhas: 2, tokensEntrada: 1_500_000, tokensEntradaDoCache: 0, tokensSaida: 100_000, custoUsd: 4 },
        { recurso: 'mister_foto', naTelaDaLoja: 'Fotos lidas', provedor: 'anthropic', modelo: 'modelo-novo', chave: 'regem', chamadas: 3, falhas: 0, tokensEntrada: 9_000, tokensEntradaDoCache: 0, tokensSaida: 0, custoUsd: null },
      ]);
      // As empresas do período, da que mais gastou para a que menos gastou; o banco do teste é dividido, então só as daqui.
      expect(dela.empresas.filter((e) => e.id === T || e.id === FORA)).toEqual([
        { id: FORA, nome: 'teste uso da ia (de fora)', chamadas: 5, falhas: 0, naChaveDelaUsd: 0, naDaRegemUsd: 10, semPreco: false },
        { id: T, nome: 'teste uso da ia', chamadas: 43, falhas: 2, naChaveDelaUsd: 4, naDaRegemUsd: 0, semPreco: true },
      ]);
      const todas = await noConsole.ler(sete);
      expect(todas.itens.reduce((s, i) => s + i.chamadas, 0)).toBe(todas.total.chamadas);
      expect(todas.itens.reduce((s, i) => s + (i.custoUsd ?? 0), 0)).toBeCloseTo(todas.total.naChaveDelasUsd + todas.total.naDaRegemUsd, 4);
      await expect(noConsole.ler({ empresa: 'x' })).rejects.toThrow('Escolha uma empresa da lista.');
      await expect(noConsole.ler({ de: '2027-13-01' })).rejects.toThrow('A data inicial não é uma data válida.');
    });

    describe('a rotina do dólar', () => {
      const rotina = new DolarDoBancoCentralRotina(db);
      let pedidos = 0;
      const responder = (f: () => Response | null) => {
        pedidos = 0;
        rotina.buscar = async () => {
          pedidos++;
          return f();
        };
      };
      const cotacao = (venda: number, dia: string) => () => new Response(JSON.stringify({ value: [{ cotacaoVenda: venda, dataHoraCotacao: `${dia} 13:03:42.590059` }] }), { status: 200 });
      const as = (dia: string, hora: string) => new Date(`${dia}T${hora}:50-03:00`);
      const guardado = async () => (await q(`select venda::float8 as venda, dia::text as dia, erro from bc_dolar`))[0];

      it('lê uma vez por dia, depois das 14h30; a que falha tenta de novo na hora seguinte e deixa a cotação como estava', async () => {
        await guardarDolar(null, null);
        const [d1, d2] = ['2031-03-10', '2031-03-11'];
        responder(cotacao(5.1234, d1));
        expect([await rotina.volta(as(d1, '15:40')), await rotina.volta(as(d1, '16:40')), await rotina.volta(as(d2, '09:40')), pedidos]).toEqual([{ desfecho: 'leu' }, null, null, 1]);
        expect(await guardado()).toEqual({ venda: 5.1234, dia: d1, erro: null });
        // O dia seguinte: o site fora do ar, a resposta torta, e a que deu certo. Dentro da mesma hora, não insiste.
        responder(() => new Response('fora do ar', { status: 503 }));
        expect([await rotina.volta(as(d2, '14:40')), await rotina.volta(as(d2, '14:55')), pedidos]).toEqual([{ desfecho: 'falhou' }, null, 1]);
        expect(await guardado()).toEqual({ venda: 5.1234, dia: d1, erro: 'o site respondeu 503' });
        responder(() => new Response('<html></html>', { status: 200 }));
        expect([await rotina.volta(as(d2, '15:40')), (await guardado()).erro]).toEqual([{ desfecho: 'falhou' }, 'a resposta não é a cotação do dólar']);
        responder(() => null);
        expect([await rotina.volta(as(d2, '16:40')), (await guardado()).erro]).toEqual([{ desfecho: 'falhou' }, 'o endereço não é público ou mudou de lugar']);
        responder(cotacao(5.2, d2));
        expect([await rotina.volta(as(d2, '17:40')), await guardado()]).toEqual([{ desfecho: 'leu' }, { venda: 5.2, dia: d2, erro: null }]);
        // Uma cotação mais velha não entra por cima.
        responder(cotacao(4.9, d1));
        await rotina.volta(as('2031-03-12', '14:40'));
        expect(await guardado()).toMatchObject({ venda: 5.2, dia: d2 });
      });

      it('dois processos ao mesmo tempo pedem uma vez só; no servidor da loja, ninguém pede', async () => {
        await guardarDolar(null, null);
        responder(cotacao(5.3, '2031-03-10'));
        const outra = new DolarDoBancoCentralRotina(db);
        outra.buscar = rotina.buscar;
        await Promise.all([rotina.volta(as('2031-03-10', '15:40')), outra.volta(as('2031-03-10', '15:40'))]);
        expect(pedidos).toBe(1);
        await guardarDolar(null, null);
        process.env.EDGE_MODE = 'true';
        responder(cotacao(5.3, '2031-03-10'));
        await rotina.rodar();
        expect([pedidos, (await guardado()).venda]).toEqual([0, null]);
      });
    });
  });
}
