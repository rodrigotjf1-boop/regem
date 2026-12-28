import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CanActivate, ExecutionContext, ForbiddenException, INestApplication, Injectable, Module, ValidationPipe } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { RolesGuard } from '../../auth/roles.guard';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { BancoRepassesController } from './banco-repasses.controller';
import { BancoRepassesService, MSG_EXTRATO_TELA_ANTIGA, vinculoDaPrevia } from './banco-repasses.service';
import { ClassificarLancamentoDto } from './dto/classificar-lancamento.dto';
import { Food99RepassesService } from '../integracoes/food99/food99-repasses.service';
import { linhasDaFatura } from '../integracoes/food99/food99-repasses.regras';
import { hojeISO, somarDias } from '../../common/data';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// BANCO E REPASSES (R1, mig 499) contra o Postgres real: importar SGML e XML, repetir, sobrepor, dois envios ao mesmo tempo,
// os casos do protótipo, classificar, lembrar, o gerente recusado e a outra empresa que não vê. As tabelas sobem num schema SÓ
// DESTE TESTE (LIC-088, ERR-451). Dados inventados.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('banco-repasses-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MIG = join(__dirname, '../../../../database/migrations/499_banco_e_repasses.sql');
const MIG_IDENTIDADE = join(__dirname, '../../../../database/migrations/520_banco_conta_identidade.sql');
const MIG_RETIFICACAO = join(__dirname, '../../../../database/migrations/526_banco_retificacao.sql');
const MIG_RODADA5 = join(__dirname, '../../../../database/migrations/528_banco_saldo_instante_e_correcao.sql');
const MIG_RODADA7 = join(__dirname, '../../../../database/migrations/532_banco_lancamento_instante.sql');
const MIG_REPASSES_99 = join(__dirname, '../../../../database/migrations/549_99_repasses_pela_api.sql');

/** O JSON sem UUID e sem resumo: hexa aleatório pode conter "800" ou "98765" e reprovar o teste por sorte. */
const semHexa = (v: unknown) => JSON.stringify(v).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[0-9a-f]{32,}\b/gi, '');

const NOME_CRU = 'FULANO DE TAL';
const CPF_CRU = '123.456.789-00';
const CONTA_CRUA = '98765-4';

// `h` = a hora do DTPOSTED (HHMMSS); vazio = só o dia (FIN-R6-04, rodada 7). Sem `h`, meio-dia, como sempre.
type L = { d: string; v: string; f?: string; m: string; h?: string; z?: string }; // `z` = o fuso do DTPOSTED (rodada 8: UTC e BRT no mesmo arquivo)
const sgml = (linhas: L[], o: { conta?: string; banco?: string; de?: string; ate?: string; saldo?: string; asof?: string; agencia?: string } = {}) =>
  Buffer.from(
    `OFXHEADER:100
DATA:OFXSGML
VERSION:102
ENCODING:USASCII
CHARSET:1252

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL
<BANKACCTFROM><BANKID>${o.banco ?? '0341'}${o.agencia === "" ? "" : `<BRANCHID>${o.agencia ?? "1234"}`}<ACCTID>${o.conta ?? CONTA_CRUA}<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>${o.de ?? '20261101'}[-3:BRT]<DTEND>${o.ate ?? '20261110'}235959[-3:BRT]
${linhas.map((l) => `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${l.d}${l.h ?? '120000'}${l.z ?? '[-3:BRT]'}<TRNAMT>${l.v}<FITID>${l.f ?? ''}<MEMO>${l.m}</STMTTRN>`).join('\n')}
</BANKTRANLIST><LEDGERBAL><BALAMT>${o.saldo ?? '1000,00'}<DTASOF>${o.asof ?? o.ate ?? '20261110'}</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
    'latin1',
  );
const xml = (linhas: L[], conta = CONTA_CRUA) =>
  Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><?OFX OFXHEADER="200" VERSION="211"?>
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL</CURDEF>
<BANKACCTFROM><BANKID>341</BANKID><ACCTID>${conta}</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261101</DTSTART><DTEND>20261110</DTEND>
${linhas.map((l) => `<STMTTRN><TRNTYPE>OTHER</TRNTYPE><DTPOSTED>${l.d}</DTPOSTED><TRNAMT>${l.v}</TRNAMT><FITID>${l.f ?? ''}</FITID><MEMO>${l.m}</MEMO></STMTTRN>`).join('\n')}
</BANKTRANLIST><LEDGERBAL><BALAMT>1000.00</BALAMT><DTASOF>20261110</DTASOF></LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
    'utf8',
  );

const BASE: L[] = [
  { d: '20261101', v: '1.500,00', f: 'A1', m: `PIX RECEBIDO - ${NOME_CRU} ${CPF_CRU}` },
  { d: '20261102', v: '-250.75', f: 'A2', m: 'TARIFA PACOTE DE SERVICOS' },
  { d: '20261103', v: '800,10', f: 'A3', m: 'TED RECEBIDA IFOOD' },
  { d: '20261105', v: '-99,90', f: 'A4', m: 'DAS SIMPLES NACIONAL' },
  { d: '20261108', v: '20,00', f: 'A5', m: 'CRED STONE' },
  { d: '20261110', v: 'ilegivel', f: 'A6', m: 'LINHA RUIM' },
];

descrever('Banco e repasses (Postgres)', () => {
  const SCHEMA = `teste_banco_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new Pool({ connectionString: URL_PG });
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public`, max: 8 });
  const db = drizzle(pool, { schema }) as any;
  const auditados: any[] = [];
  const auditoria = { registrar: jest.fn(async (e: any) => void auditados.push(e)) } as any;
  const svc = new BancoRepassesService(db, auditoria);
  const q = async (t: string, p: any[] = []) => (await pool.query(t, p)).rows;
  const empresas: string[] = [];

  const novaEmpresa = async (lojas = 1) => {
    const t = randomUUID();
    await admin.query(`insert into empresa (id, nome) values ($1, $2)`, [t, `Teste banco ${t.slice(0, 6)}`]);
    empresas.push(t);
    const ids: string[] = [];
    for (let i = 0; i < lojas; i++) {
      const u = randomUUID();
      await admin.query(`insert into unidade (id, tenant_id, nome) values ($1, $2, $3)`, [u, t, `Loja ${i + 1}`]);
      ids.push(u);
    }
    return { t, lojas: ids, user: { colaboradorId: randomUUID(), tenantId: t, categoria: 'presidente' } as any };
  };
  const linhas = (t: string) => q(`select * from banco_lancamento where tenant_id = $1 order by data, valor_centavos`, [t]);
  // A GRAVAÇÃO COMO A TELA ATUAL FAZ (FIN-R9-01, rodada 10: o vínculo da prévia é obrigatório): a loja e o vínculo de uma prévia
  // DESTE arquivo feita agora — o mesmo resumo que a conferência devolve; a loja pela mesma regra do serviço (a do cabeçalho).
  const previaDe = async (u: any, atual: string | null, buf: Buffer) => {
    const loja: string = await (svc as any).lojaDoExtrato(u.tenantId, atual);
    const conta = ((await q(`select id from banco_conta where tenant_id = $1 and unidade_id = $2`, [u.tenantId, loja]))[0]?.id ?? null) as string | null;
    return { loja, vinculo: vinculoDaPrevia(u.tenantId, loja, conta, buf) };
  };
  const importarConferido = async (u: any, atual: string | null, buf: Buffer) => svc.importar(u, atual, buf, await previaDe(u, atual, buf));

  beforeAll(async () => {
    delete process.env.EDGE_MODE;
    await admin.query(`create schema ${SCHEMA}`);
    await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(readFileSync(MIG, 'utf8')));
        // A identidade da conta (mig 520): o mesmo banco e o mesmo final não bastam para ser a mesma conta.
        await c.query(readFileSync(MIG_IDENTIDADE, 'utf8'));
        // A retificação do banco (mig 526): o FITID guardado e a ligação da correção ao lançamento original (FIN-R3-08).
        await c.query(readFileSync(MIG_RETIFICACAO, 'utf8'));
        // O instante do saldo e a referência da correção que chega antes do original (mig 528, rodada 5).
        await c.query(readFileSync(MIG_RODADA5, 'utf8'));
        // O instante do lançamento (mig 532, rodada 7).
        await c.query(readFileSync(MIG_RODADA7, 'utf8'));
        // Os repasses da 99 pela Financial API (mig 549, R4a): a fatura por pedido, as semanas e a leitura.
        await c.query(readFileSync(MIG_REPASSES_99, 'utf8'));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  });

  afterAll(async () => {
    await admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    if (empresas.length) {
      await admin.query(`delete from comanda where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await admin.query(`delete from unidade where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await admin.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => {});
    }
    await pool.end();
    await admin.end();
  });

  it('a migration: reaplicar não quebra, RLS ligada e sem política', async () => {
    const r: any = await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const res = await c.query(comTravaDaEmpresa(readFileSync(MIG, 'utf8')));
        await c.query('commit');
        return res;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
    const conf = (Array.isArray(r) ? r[r.length - 1] : r).rows;
    expect(conf).toHaveLength(5);
    for (const x of conf) {
      expect(x.rls).toBe(true);
      expect(Number(x.politicas)).toBe(0);
    }
    const texto = readFileSync(MIG, 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/on delete cascade/gi, '');
    expect(texto).not.toMatch(/\b(drop|truncate|delete)\b/i);
    expect(readFileSync(MIG, 'utf8').startsWith('-- @cloud-only')).toBe(true);
  });

  it('SGML de ponta a ponta: conferir não grava; importar grava mascarado, sem o cru', async () => {
    const { t, lojas, user } = await novaEmpresa();
    const arq = sgml(BASE);

    const p: any = await svc.conferir(t, null, arq);
    expect(p).toMatchObject({ caso: 'ok', conta: { banco: '341', final: '7654' }, total: 5, jaEstavam: 0, novos: 5, recusados: 1, saldoFinal: 100000 });
    expect(p.entradasNovas).toBe(232010);
    expect(p.saidasNovas).toBe(35065);
    expect(await q(`select 1 from banco_conta where tenant_id = $1`, [t])).toHaveLength(0);
    expect(await q(`select 1 from banco_empresa where tenant_id = $1`, [t])).toHaveLength(0);
    expect(await linhas(t)).toHaveLength(0);

    const r: any = await importarConferido(user, null, arq);
    expect(r).toMatchObject({ novos: 5, repetidos: 0, recusados: 1 });

    const gravadas = await linhas(t);
    expect(gravadas).toHaveLength(5);
    expect(gravadas.every((x) => x.unidade_id === lojas[0])).toBe(true);
    const pix = gravadas.find((x) => Number(x.valor_centavos) === 150000);
    expect(pix.descricao).toBe('PIX RECEBIDO · F*** T*** · CPF ***.456.***-**');
    expect(pix.situacao).toBe('so_no_banco');
    expect(gravadas.find((x) => Number(x.valor_centavos) === 80010)).toMatchObject({ fonte: 'ifood', situacao: 'a_conferir' });
    expect(gravadas.find((x) => Number(x.valor_centavos) === 2000)).toMatchObject({ fonte: 'maquininha', situacao: 'a_conferir' });
    expect(gravadas.find((x) => Number(x.valor_centavos) === -25075)).toMatchObject({ fonte: 'banco', situacao: 'so_no_banco', descricao: 'TARIFA PACOTE DE SERVICOS' });

    // Nem o nome, nem o documento, nem a conta inteira em NENHUMA coluna das tabelas novas.
    const tudo = semHexa([
      gravadas,
      await q(`select * from banco_conta where tenant_id = $1`, [t]),
      await q(`select * from banco_importacao where tenant_id = $1`, [t]),
    ]);
    for (const proibido of ['FULANO', CPF_CRU, '12345678900', '98765', CONTA_CRUA]) expect(tudo).not.toContain(proibido);
    expect((await q(`select final, banco from banco_conta where tenant_id = $1`, [t]))[0]).toEqual({ final: '7654', banco: '341' });

    // A auditoria: só contagens e período.
    const aud = auditados.find((a) => a.tenantId === t && a.acao === 'banco_importou_extrato');
    expect(aud.detalhe).toEqual({ novos: 5, repetidos: 0, recusados: 1, de: '2026-11-01', ate: '2026-11-10', incompleto: false });
    expect(semHexa(aud)).not.toMatch(/FULANO|123\.456|98765|1500/);
  });

  it('XML de ponta a ponta', async () => {
    const { t, user } = await novaEmpresa();
    const arq = xml([
      { d: '20261102', v: '-1234.56', f: 'X1', m: 'BOLETO DIST ALIMENTOS NORTE LTDA' },
      { d: '20261104', v: '10.50', f: 'X2', m: `PIX RECEBIDO ${NOME_CRU}` },
    ]);
    expect(await svc.conferir(t, null, arq)).toMatchObject({ caso: 'ok', novos: 2, total: 2 });
    await importarConferido(user, null, arq);
    const g = await linhas(t);
    expect(g.map((x) => [String(x.data).slice(0, 10), Number(x.valor_centavos)])).toEqual([['2026-11-02', -123456], ['2026-11-04', 1050]]);
    expect(g[0].descricao).toBe('BOLETO · DIST *** LTDA');
    expect(g[1].descricao).toBe('PIX RECEBIDO · F*** T***');
  });

  it('reimportar o mesmo arquivo não cria nada, nem o registro da importação', async () => {
    const { t, user } = await novaEmpresa();
    const arq = sgml(BASE);
    await importarConferido(user, null, arq);
    const antes = await q(`select count(*)::int n from banco_importacao where tenant_id = $1`, [t]);

    const p: any = await svc.conferir(t, null, arq);
    expect(p).toMatchObject({ caso: 'repetido', novos: 0, jaEstavam: 5 });
    expect(p.jaEntrouEm).toBeTruthy();

    expect(await importarConferido(user, null, arq)).toMatchObject({ novos: 0, repetidos: 5 });
    expect(await linhas(t)).toHaveLength(5);
    expect(await q(`select count(*)::int n from banco_importacao where tenant_id = $1`, [t])).toEqual(antes);
  });

  it('período que se sobrepõe: entra só o que é novo, e a conta do saldo fecha', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml(BASE.slice(0, 5), { saldo: '1970,45', ate: '20261108' }));
    const seguinte = sgml(
      [...BASE.slice(3, 5), { d: '20261112', v: '100,00', f: 'A7', m: 'PIX RECEBIDO CARDAPIO DIGITAL' }, { d: '20261113', v: '-30,45', f: 'A8', m: 'TARIFA AVULSA' }],
      { de: '20261105', ate: '20261113', saldo: '2040,00' },
    );
    const p: any = await svc.conferir(t, null, seguinte);
    expect(p).toMatchObject({ caso: 'ok', total: 4, jaEstavam: 2, novos: 2, saldoAnterior: 197045, saldoFinal: 204000, fecha: true });
    expect(await importarConferido(user, null, seguinte)).toMatchObject({ novos: 2, repetidos: 2 });
    expect(await linhas(t)).toHaveLength(7);
  });

  it('o saldo que não fecha é dito, e nada impede importar', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml(BASE.slice(0, 2), { saldo: '100,00', ate: '20261102' }));
    const p: any = await svc.conferir(t, null, sgml([{ d: '20261105', v: '10,00', f: 'Z1', m: 'PIX RECEBIDO' }], { de: '20261103', ate: '20261105', saldo: '999,00' }));
    expect(p.fecha).toBe(false);
  });

  it('banco que repete o FITID ou manda vazio: reimportar não duplica e os dois Pix iguais continuam dois', async () => {
    const { t, user } = await novaEmpresa();
    const arq = sgml([
      { d: '20261101', v: '10,00', f: 'REPETE', m: 'PIX RECEBIDO A' },
      { d: '20261101', v: '10,00', f: 'REPETE', m: 'PIX RECEBIDO B' },
      { d: '20261102', v: '5,00', m: 'PIX RECEBIDO C' },
      { d: '20261102', v: '5,00', m: 'PIX RECEBIDO C' },
    ]);
    expect(await importarConferido(user, null, arq)).toMatchObject({ novos: 4 });
    expect(await importarConferido(user, null, arq)).toMatchObject({ novos: 0, repetidos: 4 });
    expect(await linhas(t)).toHaveLength(4);
  });

  // FIN-R2-34 (auditoria do Financeiro, 29/11/2026): o banco repete o FITID em duas linhas de R$ 8,00 do mesmo dia. O arquivo curto
  // traz só o crédito da maquininha; o longo traz o do iFood ANTES dele. Pela posição, o iFood virava "já estava" (a posição 0, que
  // era da maquininha) e a maquininha entrava de novo: duas maquininhas e nenhum iFood, com o total de R$ 16,00 "fechando".
  it.each([
    ['curto → longo → curto', ['curto', 'longo', 'curto'], [1, 1, 0]],
    ['longo → curto → longo', ['longo', 'curto', 'longo'], [2, 0, 0]],
  ])('FIN-R2-34: FITID repetido pelo banco, %s — uma linha de cada origem, nada em dobro', async (_n, ordem, novosEsperados) => {
    const { t, user } = await novaEmpresa();
    const ifood = { d: '20261108', v: '8,00', f: 'DOC-REPETIDO', m: 'TED RECEBIDA IFOOD' };
    const stone = { d: '20261108', v: '8,00', f: 'DOC-REPETIDO', m: 'CRED STONE' };
    const arquivos: Record<string, Buffer> = { curto: sgml([stone]), longo: sgml([ifood, stone]) };
    for (let i = 0; i < ordem.length; i++) {
      // a conferência diz o mesmo que a importação (V74)
      expect(await svc.conferir(t, null, arquivos[ordem[i]])).toMatchObject({ novos: novosEsperados[i] });
      expect(await importarConferido(user, null, arquivos[ordem[i]])).toMatchObject({ novos: novosEsperados[i] });
    }
    expect((await linhas(t)).map((l: any) => l.descricao).sort()).toEqual(['CRED STONE', 'TED RECEBIDA IFOOD']);
  });

  it('FIN-R2-34: dois créditos IDÊNTICOS com o FITID repetido continuam dois — e o arquivo de um só não cria o terceiro', async () => {
    const { t, user } = await novaEmpresa();
    const pix = { d: '20261109', v: '15,00', f: 'DOC-IGUAL', m: 'PIX RECEBIDO MESA 4' };
    expect(await importarConferido(user, null, sgml([pix, pix]))).toMatchObject({ novos: 2 });
    expect(await importarConferido(user, null, sgml([pix]))).toMatchObject({ novos: 0 });
    expect(await importarConferido(user, null, sgml([pix, pix]))).toMatchObject({ novos: 0 });
    expect(await linhas(t)).toHaveLength(2);
  });

  // FIN-R2-34 (rodada 3 do Financeiro, 29/11/2026): o grupo de FITID repetido maior que a folga. A conta já tem 23 (ou 45) linhas
  // do mesmo FITID, dia e valor; o arquivo traz só a linha NOVA. A procura parava na posição 21 e a nova ganhava a 22 — que já
  // existia: a prévia dizia "1 novo" e a gravação, "repetida". Agora a procura anda de página em página até o fim do grupo.
  it.each([[23], [45]])('FIN-R2-34: com %i linhas do mesmo FITID na conta, a nova entra — a prévia e a gravação dizem o mesmo', async (n) => {
    const { t, user } = await novaEmpresa();
    // A descrição de cada linha difere em LETRAS (o resumo da regra ignora os algarismos): AA, AB, … — 23 e 45 conteúdos distintos.
    const letras = (i: number) => `${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`;
    const doGrupo = (i: number) => ({ d: '20261108', v: '8,00', f: 'DOC-GRANDE', m: `CRED STONE LOTE ${letras(i)}` });
    expect(await importarConferido(user, null, sgml(Array.from({ length: n }, (_x, i) => doGrupo(i))))).toMatchObject({ novos: n });
    const soANova = sgml([doGrupo(n)]);
    expect(await svc.conferir(t, null, soANova)).toMatchObject({ novos: 1 });
    expect(await importarConferido(user, null, soANova)).toMatchObject({ novos: 1, repetidos: 0 });
    expect(await linhas(t)).toHaveLength(n + 1);
    // e o mesmo arquivo de novo não cria nada; o grupo inteiro de novo também não
    expect(await svc.conferir(t, null, soANova)).toMatchObject({ novos: 0 });
    expect(await importarConferido(user, null, soANova)).toMatchObject({ novos: 0 });
    expect(await importarConferido(user, null, sgml(Array.from({ length: n + 1 }, (_x, i) => doGrupo(i))))).toMatchObject({ novos: 0 });
    expect(await linhas(t)).toHaveLength(n + 1);
  });

  // FIN-R3-08 (rodada 3): o arquivo com a retificação do banco (um lançamento que SUBSTITUI outro) somava o original e o
  // substituto. Enquanto o Regem não aplica a correção, o arquivo é recusado na prévia e na gravação, sem gravar nada.
  // FIN-R3-08 (rodada 4, a correção de verdade — mig 526): a retificação do banco TROCA ou EXCLUI o lançamento original, uma vez, com
  // o histórico (a linha fica, marcada, ligada à que a substituiu), e a linha trocada sai da lista, dos totais e das leituras.
  /** O arquivo com a correção: a linha `f` (valor `v`) com `<CORRECTFITID>de<CORRECTACTION>acao`. */
  const comCorrecao = (linhasDoArquivo: L[], f: string, de: string, acao: string) =>
    Buffer.from(sgml(linhasDoArquivo).toString('latin1').replace(`<FITID>${f}<`, `<FITID>${f}<CORRECTFITID>${de}<CORRECTACTION>${acao}<`), 'latin1');
  const doMes = async (t: string) => (await svc.listar(t, null, { de: '2026-11-01', ate: '2026-11-30' })) as any;

  it('FIN-R3-08: R$ 100 importados e a retificação de R$ 80 — a conta fica com R$ 80, uma vez só, com o histórico', async () => {
    const { t, user } = await novaEmpresa();
    const original = [{ d: '20261105', v: '100,00', f: 'RT-1', m: 'PIX RECEBIDO' }];
    expect(await importarConferido(user, null, sgml(original))).toMatchObject({ novos: 1 });
    const retificacao = comCorrecao([{ d: '20261105', v: '80,00', f: 'RT-2', m: 'PIX RECEBIDO' }], 'RT-2', 'RT-1', 'REPLACE');
    // a prévia diz o mesmo que a gravação (V74)
    expect(await svc.conferir(t, null, retificacao)).toMatchObject({ caso: 'ok', novos: 1, corrigidos: 1 });
    expect(await importarConferido(user, null, retificacao)).toMatchObject({ novos: 1, corrigidos: 1 });
    const lista = await doMes(t);
    expect(lista.totais).toMatchObject({ entrou: 8000 });
    expect(lista.lista.map((l: any) => l.valor)).toEqual([8000]);
    expect(lista.base).toBe(1);
    // o histórico: a linha de R$ 100 fica, trocada pela de R$ 80
    const todas = await q(`select id, valor_centavos, retificado_em, retificacao, retificado_por from banco_lancamento where tenant_id = $1 order by valor_centavos`, [t]);
    expect(todas).toHaveLength(2);
    const [nova, antiga] = todas;
    expect(antiga).toMatchObject({ valor_centavos: '10000', retificacao: 'REPLACE', retificado_por: nova.id });
    expect(antiga.retificado_em).not.toBeNull();
    expect(nova.retificado_em).toBeNull();
    // uma vez só: a mesma retificação de novo, e o extrato antigo de novo, não mudam nada
    expect(await importarConferido(user, null, retificacao)).toMatchObject({ novos: 0 });
    expect(await importarConferido(user, null, sgml(original))).toMatchObject({ novos: 0 });
    expect((await doMes(t)).totais).toMatchObject({ entrou: 8000 });
    const trilha = auditados.filter((a) => a.tenantId === t && a.detalhe?.retificados);
    expect(trilha).toHaveLength(1);
    expect(trilha[0].detalhe.retificados).toEqual([{ original: antiga.id, acao: 'REPLACE', novo: nova.id }]);
    // a linha trocada não se classifica mais
    await expect(svc.classificar(user, null, antiga.id, { tipo: 'fornecedor' })).rejects.toThrow('Lançamento não encontrado.');
  });

  it('FIN-R3-08: DELETE tira o lançamento da conta; a correção que vem no MESMO arquivo vale pela original', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261106', v: '100,00', f: 'DL-1', m: 'PIX A' }, { d: '20261107', v: '50,00', f: 'DL-2', m: 'PIX B' }]));
    const apaga = comCorrecao([{ d: '20261106', v: '100,00', f: 'DL-3', m: 'PIX A' }], 'DL-3', 'DL-1', 'DELETE');
    expect(await svc.conferir(t, null, apaga)).toMatchObject({ caso: 'ok', novos: 0, corrigidos: 1 });
    expect(await importarConferido(user, null, apaga)).toMatchObject({ novos: 0, corrigidos: 1 });
    expect((await doMes(t)).totais).toMatchObject({ entrou: 5000 });
    // o banco que manda a original E a correção juntas: só a substituta entra
    const b = await novaEmpresa();
    const juntas = comCorrecao([{ d: '20261105', v: '10,00', f: 'MS-1', m: 'PIX' }, { d: '20261105', v: '12,00', f: 'MS-2', m: 'PIX' }], 'MS-2', 'MS-1', 'REPLACE');
    expect(await importarConferido(b.user, null, juntas)).toMatchObject({ novos: 1 });
    expect((await doMes(b.t)).totais).toMatchObject({ entrou: 1200 });
  });

  it('FIN-R3-08: a correção que não dá para aplicar com certeza (linha de antes da 526, ou duas com a mesma identificação) continua recusada', async () => {
    const frase =
      'Ele traz uma correção do banco (um lançamento que substitui ou apaga outro) que o Regem não consegue aplicar sozinho: o lançamento corrigido não dá para achar com certeza. Não importe o extrato corrigido por cima: antes, confira em Financeiro › Banco e repasses o lançamento antigo que o banco corrigiu e peça ao suporte do Regem para excluí-lo — senão o antigo e o corrigido somam.';
    // A linha importada antes da mig 526 (sem o FITID guardado).
    const a = await novaEmpresa();
    await importarConferido(a.user, null, sgml([{ d: '20261105', v: '100,00', f: 'AN-1', m: 'PIX' }]));
    await q(`update banco_lancamento set fitid_resumo = null where tenant_id = $1`, [a.t]);
    const corrige = comCorrecao([{ d: '20261105', v: '80,00', f: 'AN-2', m: 'PIX' }], 'AN-2', 'AN-1', 'REPLACE');
    expect(await svc.conferir(a.t, null, corrige)).toEqual({ caso: 'nao_abre', motivo: frase });
    await expect(importarConferido(a.user, null, corrige)).rejects.toThrow(`Não consegui abrir esse arquivo. ${frase} Nada foi gravado.`);
    expect((await doMes(a.t)).totais).toMatchObject({ entrou: 10000 });
    // Duas linhas com a MESMA identificação (o banco que repete o FITID): não se sabe qual trocar.
    const b = await novaEmpresa();
    await importarConferido(b.user, null, sgml([{ d: '20261105', v: '30,00', f: 'RP-1', m: 'PIX A' }, { d: '20261106', v: '40,00', f: 'RP-1', m: 'PIX B' }]));
    await expect(importarConferido(b.user, null, comCorrecao([{ d: '20261106', v: '45,00', f: 'RP-2', m: 'PIX B' }], 'RP-2', 'RP-1', 'REPLACE'))).rejects.toThrow(frase);
    expect((await doMes(b.t)).totais).toMatchObject({ entrou: 7000 });
  });

  // ── rodada 5 da auditoria do Financeiro (30/11/2026) ──────────────────────────────────────────────────────────────────

  it('FIN-R3-08 (rodada 5): a correção que chega ANTES do original — o original carregado depois entra já fora da conta (REPLACE e DELETE)', async () => {
    // REPLACE primeiro: a substituta de R$ 80, depois o extrato antigo com a original de R$ 100.
    const a = await novaEmpresa();
    expect(await importarConferido(a.user, null, comCorrecao([{ d: '20261105', v: '80,00', f: 'AN-2', m: 'PIX' }], 'AN-2', 'AN-1', 'REPLACE'))).toMatchObject({ novos: 1 });
    const antigo = sgml([{ d: '20261105', v: '100,00', f: 'AN-1', m: 'PIX' }]);
    expect(await svc.conferir(a.t, null, antigo)).toMatchObject({ novos: 0, chegamCorrigidos: 1 });
    await importarConferido(a.user, null, antigo);
    expect((await doMes(a.t)).totais).toMatchObject({ entrou: 8000 });
    const [orig] = await q(`select retificacao, retificado_em, retificado_por from banco_lancamento where tenant_id = $1 and valor_centavos = 10000`, [a.t]);
    const [subst] = await q(`select id from banco_lancamento where tenant_id = $1 and valor_centavos = 8000`, [a.t]);
    expect(orig).toMatchObject({ retificacao: 'REPLACE', retificado_por: subst.id });
    expect(orig.retificado_em).not.toBeNull();
    // idempotente: o antigo de novo não muda nada
    expect(await importarConferido(a.user, null, antigo)).toMatchObject({ novos: 0 });
    expect((await doMes(a.t)).totais).toMatchObject({ entrou: 8000 });
    // DELETE primeiro (a marca fica na conta, sem contar), depois o original de R$ 100: a conta fica em zero.
    const b = await novaEmpresa();
    await importarConferido(b.user, null, sgml([{ d: '20261106', v: '30,00', f: 'BX-0', m: 'PIX OUTRO' }]));
    expect(await importarConferido(b.user, null, comCorrecao([{ d: '20261106', v: '100,00', f: 'BX-2', m: 'PIX' }], 'BX-2', 'BX-1', 'DELETE'))).toMatchObject({ novos: 0 });
    await importarConferido(b.user, null, sgml([{ d: '20261106', v: '100,00', f: 'BX-1', m: 'PIX' }]));
    expect((await doMes(b.t)).totais).toMatchObject({ entrou: 3000 });
    // ambígua: duas correções diferentes para o mesmo FITID, e o original depois — recusado
    const c = await novaEmpresa();
    await importarConferido(c.user, null, comCorrecao([{ d: '20261107', v: '70,00', f: 'CX-2', m: 'PIX' }], 'CX-2', 'CX-1', 'REPLACE'));
    await importarConferido(c.user, null, comCorrecao([{ d: '20261107', v: '60,00', f: 'CX-3', m: 'PIX' }], 'CX-3', 'CX-1', 'REPLACE'));
    await expect(importarConferido(c.user, null, sgml([{ d: '20261107', v: '100,00', f: 'CX-1', m: 'PIX' }]))).rejects.toThrow('não consegue aplicar sozinho');
  });

  it('FIN-R4-07 (rodada 5): dois arquivos do mesmo dia — o saldo anterior é o do instante mais recente, não o da última importação', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261110', v: '80,00', f: 'TD-1', m: 'PIX TARDE' }], { saldo: '200,00', asof: '20261110180000[-3:BRT]' }));
    await importarConferido(user, null, sgml([{ d: '20261110', v: '10,00', f: 'MN-1', m: 'PIX MANHA' }], { saldo: '120,00', asof: '20261110080000[-3:BRT]' }));
    const proximo = sgml([{ d: '20261111', v: '5,00', f: 'PX-1', m: 'PIX DEPOIS' }], { de: '20261111', ate: '20261111', saldo: '205,00', asof: '20261111' });
    expect(await svc.conferir(t, null, proximo)).toMatchObject({ saldoAnterior: 20000, fecha: true });
    // o saldo SEM hora (o de antes da 528) vale o FIM do dia: passa à frente do das 18h
    await q(`update banco_importacao set saldo_instante = null where tenant_id = $1 and saldo_centavos = 12000`, [t]);
    expect(await svc.conferir(t, null, proximo)).toMatchObject({ saldoAnterior: 12000 });
  });

  it('FIN-R5-06: a conta usa só os movimentos ATÉ o saldo do arquivo; com a hora no meio do dia e movimento nele, os dados não bastam', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261110', v: '1,00', f: 'BS-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
    const linhasDoArquivo: L[] = [{ d: '20261111', v: '5,00', f: 'BS-1', m: 'PIX A' }, { d: '20261112', v: '10,00', f: 'BS-2', m: 'PIX B' }];
    const comSaldo = (saldo: string, asof: string) => sgml(linhasDoArquivo, { de: '20261111', ate: '20261112', saldo, asof });
    expect(await svc.conferir(t, null, comSaldo('105,00', '20261111'))).toMatchObject({ fecha: true, contaDoSaldo: { anterior: 10000, entradas: 500, saidas: 0, retificacao: 0, final: 10500 } });
    expect(await svc.conferir(t, null, comSaldo('115,00', '20261111'))).toMatchObject({ fecha: false });
    expect(await svc.conferir(t, null, comSaldo('115,00', '20261112'))).toMatchObject({ fecha: true });
    expect(await svc.conferir(t, null, comSaldo('105,00', '20261111120000[-3:BRT]'))).toMatchObject({ fecha: null });
  });

  it('FIN-R5-07: a prévia traz o efeito da retificação na conta — a troca de um crédito e a de um débito', async () => {
    const credito = await novaEmpresa();
    await importarConferido(credito.user, null, sgml([{ d: '20261110', v: '100,00', f: 'EC-1', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
    const trocaCredito = Buffer.from(
      sgml([{ d: '20261111', v: '80,00', f: 'EC-2', m: 'PIX' }], { de: '20261111', ate: '20261111', saldo: '80,00', asof: '20261111' })
        .toString('latin1')
        .replace('<FITID>EC-2<', '<FITID>EC-2<CORRECTFITID>EC-1<CORRECTACTION>REPLACE<'),
      'latin1',
    );
    expect(await svc.conferir(credito.t, null, trocaCredito)).toMatchObject({
      fecha: true,
      retificacao: -10000,
      contaDoSaldo: { anterior: 10000, entradas: 8000, saidas: 0, retificacao: -10000, final: 8000 },
    });
    const debito = await novaEmpresa();
    await importarConferido(debito.user, null, sgml([{ d: '20261110', v: '-100,00', f: 'ED-1', m: 'TARIFA' }], { de: '20261110', ate: '20261110', saldo: '500,00', asof: '20261110' }));
    const trocaDebito = Buffer.from(
      sgml([{ d: '20261111', v: '-80,00', f: 'ED-2', m: 'TARIFA' }], { de: '20261111', ate: '20261111', saldo: '520,00', asof: '20261111' })
        .toString('latin1')
        .replace('<FITID>ED-2<', '<FITID>ED-2<CORRECTFITID>ED-1<CORRECTACTION>REPLACE<'),
      'latin1',
    );
    expect(await svc.conferir(debito.t, null, trocaDebito)).toMatchObject({
      fecha: true,
      retificacao: 10000,
      contaDoSaldo: { anterior: 50000, entradas: 0, saidas: 8000, retificacao: 10000, final: 52000 },
    });
  });

  // ── rodada 6 da auditoria do Financeiro (30/11/2026) ──────────────────────────────────────────────────────────────────
  /** O arquivo SEM o saldo (sem LEDGERBAL): o extrato que só traz os lançamentos. */
  const semSaldo = (b: Buffer) => Buffer.from(b.toString('latin1').replace(/<LEDGERBAL>[\s\S]*?<\/LEDGERBAL>/, ''), 'latin1');

  it('FIN-R6-04: o lançamento que entrou num extrato SEM saldo conta UMA vez entre os dois saldos — no arquivo cumulativo e no reenvio', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261110', v: '1,00', f: 'CU-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
    // Dia 11: o extrato sem saldo traz +5.
    const doDia11 = semSaldo(sgml([{ d: '20261111', v: '5,00', f: 'CU-1', m: 'PIX A' }], { de: '20261111', ate: '20261111' }));
    expect(await svc.conferir(t, null, doDia11)).toMatchObject({ saldoFinal: null, fecha: null });
    await importarConferido(user, null, doDia11);
    // Dia 12: o arquivo cumulativo traz os mesmos +5 e os +10, com o saldo de R$ 115.
    const linhas12: L[] = [{ d: '20261111', v: '5,00', f: 'CU-1', m: 'PIX A' }, { d: '20261112', v: '10,00', f: 'CU-2', m: 'PIX B' }];
    const doDia12 = (saldo: string) => sgml(linhas12, { de: '20261111', ate: '20261112', saldo, asof: '20261112' });
    expect(await svc.conferir(t, null, doDia12('115,00'))).toMatchObject({
      novos: 1, // as linhas a gravar, contadas à parte
      jaEstavam: 1,
      saldoAnterior: 10000,
      fecha: true,
      contaDoSaldo: { anterior: 10000, entradas: 1500, saidas: 0, retificacao: 0, final: 11500 },
    });
    expect(await svc.conferir(t, null, doDia12('110,00'))).toMatchObject({ fecha: false, contaDoSaldo: { entradas: 1500, final: 11000 } });
    // O reenvio do mesmo arquivo depois de importado: o anterior é o de ANTES dele (não ele mesmo) e a conta continua fechando.
    await importarConferido(user, null, doDia12('115,00'));
    expect(await svc.conferir(t, null, doDia12('115,00'))).toMatchObject({ caso: 'repetido', novos: 0, saldoAnterior: 10000, fecha: true });
  });

  it('FIN-R5-06 (rodada 6): a correção do banco vale pelo DIA dela — a substituta do dia 12 não tira o original da conta do saldo do dia 11', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261110', v: '100,00', f: 'EF-1', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
    // O arquivo: +5 no dia 11 e a SUBSTITUTA de R$ 80 (troca os R$ 100) no dia 12.
    const linhasDoArquivo: L[] = [{ d: '20261111', v: '5,00', f: 'EF-X', m: 'PIX A' }, { d: '20261112', v: '80,00', f: 'EF-2', m: 'PIX' }];
    const comSaldo = (saldo: string, asof: string) =>
      Buffer.from(
        sgml(linhasDoArquivo, { de: '20261111', ate: '20261112', saldo, asof }).toString('latin1').replace('<FITID>EF-2<', '<FITID>EF-2<CORRECTFITID>EF-1<CORRECTACTION>REPLACE<'),
        'latin1',
      );
    // O saldo do dia 11: os R$ 100 ainda valem, os R$ 80 ainda não — R$ 105 fecha; R$ 5 (a conta de antes) não.
    expect(await svc.conferir(t, null, comSaldo('105,00', '20261111'))).toMatchObject({
      fecha: true,
      contaDoSaldo: { anterior: 10000, entradas: 500, saidas: 0, retificacao: 0, final: 10500 },
    });
    expect(await svc.conferir(t, null, comSaldo('5,00', '20261111'))).toMatchObject({ fecha: false });
    // O saldo do dia 12: a troca já valeu — 100 + 5 + 80 − 100 = R$ 85.
    expect(await svc.conferir(t, null, comSaldo('85,00', '20261112'))).toMatchObject({
      fecha: true,
      contaDoSaldo: { anterior: 10000, entradas: 8500, saidas: 0, retificacao: -10000, final: 8500 },
    });
    // O saldo do dia 12 ao MEIO-DIA, com a correção nesse dia: a ordem não se sabe.
    expect(await svc.conferir(t, null, comSaldo('85,00', '20261112120000[-3:BRT]'))).toMatchObject({ fecha: null });
    // A correção cujo original não está na conta (nem no arquivo): o efeito até o saldo não se sabe.
    const semOriginal = Buffer.from(
      sgml([{ d: '20261112', v: '80,00', f: 'EF-4', m: 'PIX' }], { de: '20261112', ate: '20261112', saldo: '180,00', asof: '20261112' })
        .toString('latin1')
        .replace('<FITID>EF-4<', '<FITID>EF-4<CORRECTFITID>EF-NUNCA<CORRECTACTION>REPLACE<'),
      'latin1',
    );
    expect(await svc.conferir(t, null, semOriginal)).toMatchObject({ fecha: null });
  });

  it('FIN-R3-08 (rodada 6): a cadeia 100 → 80 → 60 dá R$ 60 em QUALQUER ordem dos arquivos (antes, de trás para a frente, R$ 140)', async () => {
    const original = () => sgml([{ d: '20261105', v: '100,00', f: 'CD-1', m: 'PIX' }]);
    const primeira = () => comCorrecao([{ d: '20261106', v: '80,00', f: 'CD-2', m: 'PIX' }], 'CD-2', 'CD-1', 'REPLACE');
    const segunda = () => comCorrecao([{ d: '20261107', v: '60,00', f: 'CD-3', m: 'PIX' }], 'CD-3', 'CD-2', 'REPLACE');
    const ordens: [string, (() => Buffer)[]][] = [
      ['de trás para a frente', [segunda, primeira, original]],
      ['a original, a última, a do meio', [original, segunda, primeira]],
      ['na ordem', [original, primeira, segunda]],
    ];
    for (const [nome, arquivos] of ordens) {
      const { t, user } = await novaEmpresa();
      for (const a of arquivos) await importarConferido(user, null, a());
      const lista = await doMes(t);
      expect([nome, lista.totais.entrou]).toEqual([nome, 6000]);
      expect([nome, lista.lista.map((l: any) => l.valor)]).toEqual([nome, [6000]]);
      // e reenviar tudo de novo não muda nada
      for (const a of arquivos) await importarConferido(user, null, a());
      expect([nome, (await doMes(t)).totais.entrou]).toEqual([nome, 6000]);
    }
  });

  it('FIN-R3-08 (rodada 6): a EXCLUSÃO sem o original na conta não é "repetida" — a prévia a mostra, importa, e o R$ 100 que chega depois fica fora', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261106', v: '30,00', f: 'EX-0', m: 'PIX OUTRO' }]));
    const exclusao = comCorrecao([{ d: '20261106', v: '100,00', f: 'EX-2', m: 'PIX' }], 'EX-2', 'EX-1', 'DELETE');
    // A primeira prévia: a marca ainda não está na conta — o arquivo é para importar (antes: "repetido", só "Fechar").
    expect(await svc.conferir(t, null, exclusao)).toMatchObject({ caso: 'ok', novos: 0, exclusoesARegistrar: 1 });
    expect(await importarConferido(user, null, exclusao)).toMatchObject({ novos: 0, exclusoes: 1 });
    // Agora sim, repetido (a marca já está na conta).
    expect(await svc.conferir(t, null, exclusao)).toMatchObject({ caso: 'repetido', exclusoesARegistrar: 0 });
    // O original de R$ 100 que chega depois entra já fora da conta.
    await importarConferido(user, null, sgml([{ d: '20261106', v: '100,00', f: 'EX-1', m: 'PIX' }]));
    expect((await doMes(t)).totais).toMatchObject({ entrou: 3000 });
  });

  // ── rodada 7 da auditoria do Financeiro (30/11/2026) ──────────────────────────────────────────────────────────────────
  const posicoesDoSaldo = (t: string) =>
    q(`select saldo_centavos::int as s from banco_importacao where tenant_id = $1 and saldo_centavos is not null order by criado_em`, [t]);

  it('FIN-R7-01: o SALDO novo de um arquivo com o crédito já importado não é "repetido" — fica gravado uma vez, o próximo fecha nele, e o conflito é explícito', async () => {
    const { t, user } = await novaEmpresa();
    const credito: L = { d: '20261111', v: '5,00', f: 'SN-1', m: 'PIX' };
    await importarConferido(user, null, semSaldo(sgml([credito], { de: '20261111', ate: '20261111' })));
    const comSaldo = (saldo = '105,00', mais: L[] = []) => sgml([credito, ...mais], { de: '20261111', ate: '20261111', saldo, asof: '20261111' });
    // O parser lê os R$ 105 — e a prévia oferece importar (antes: "repetido", só "Fechar").
    expect(await svc.conferir(t, null, comSaldo())).toMatchObject({ caso: 'ok', novos: 0, jaEstavam: 1, saldoFinal: 10500, saldoARegistrar: true, saldoConflito: null });
    expect(await importarConferido(user, null, comSaldo())).toMatchObject({ novos: 0, saldo: true, saldoConflito: null });
    expect(await posicoesDoSaldo(t)).toEqual([{ s: 10500 }]);
    // O reenvio: um crédito e uma posição.
    expect(await svc.conferir(t, null, comSaldo())).toMatchObject({ caso: 'repetido', saldoARegistrar: false });
    expect(await importarConferido(user, null, comSaldo())).toMatchObject({ novos: 0, saldo: false });
    expect(await posicoesDoSaldo(t)).toHaveLength(1);
    expect(await linhas(t)).toHaveLength(1);
    // O arquivo seguinte com +R$ 10: compara com os R$ 105 e fecha em R$ 115.
    const proximo = sgml([{ d: '20261112', v: '10,00', f: 'SN-2', m: 'PIX B' }], { de: '20261112', ate: '20261112', saldo: '115,00', asof: '20261112' });
    expect(await svc.conferir(t, null, proximo)).toMatchObject({ saldoAnterior: 10500, fecha: true });
    // A MESMA posição com OUTRO saldo: conflito explícito — o primeiro continua valendo; o lançamento novo do arquivo entra.
    expect(await svc.conferir(t, null, comSaldo('110,00'))).toMatchObject({ caso: 'repetido', saldoARegistrar: false, saldoConflito: { gravado: 10500, arquivo: 11000 } });
    const comNovo = comSaldo('110,00', [{ d: '20261111', v: '7,00', f: 'SN-3', m: 'PIX C' }]);
    expect(await importarConferido(user, null, comNovo)).toMatchObject({ novos: 1, saldo: false, saldoConflito: { gravado: 10500, arquivo: 11000 } });
    expect(await posicoesDoSaldo(t)).toEqual([{ s: 10500 }]);
  });

  it('FIN-R7-01: DOIS envios do mesmo saldo ao mesmo tempo gravam UM crédito e UMA posição', async () => {
    const { t, user } = await novaEmpresa();
    const credito: L = { d: '20261111', v: '5,00', f: 'SC-1', m: 'PIX' };
    await importarConferido(user, null, semSaldo(sgml([credito], { de: '20261111', ate: '20261111' })));
    const arq = sgml([credito], { de: '20261111', ate: '20261111', saldo: '105,00', asof: '20261111' });
    const r = await Promise.all([importarConferido(user, null, arq), importarConferido(user, null, arq)]);
    expect(r.map((x: any) => x.saldo).sort()).toEqual([false, true]);
    expect(await posicoesDoSaldo(t)).toEqual([{ s: 10500 }]);
    expect(await linhas(t)).toHaveLength(1);
  });

  it('FIN-R3-08 (rodada 7): no MESMO arquivo o original e os dois ajustes (100 → 80 → 60) — R$ 60 já no 1º envio; o reenvio e o cumulativo não mudam', async () => {
    const tres: L[] = [
      { d: '20261105', v: '100,00', f: 'MF-1', m: 'PIX' },
      { d: '20261106', v: '80,00', f: 'MF-2', m: 'PIX' },
      { d: '20261107', v: '60,00', f: 'MF-3', m: 'PIX' },
    ];
    const comAjustes = (ls: L[]) =>
      Buffer.from(
        sgml(ls)
          .toString('latin1')
          .replace('<FITID>MF-2<', '<FITID>MF-2<CORRECTFITID>MF-1<CORRECTACTION>REPLACE<')
          .replace('<FITID>MF-3<', '<FITID>MF-3<CORRECTFITID>MF-2<CORRECTACTION>REPLACE<'),
        'latin1',
      );
    const { t, user } = await novaEmpresa();
    // A prévia diz o mesmo que a gravação (V74): um novo valendo, dois que chegam já corrigidos.
    expect(await svc.conferir(t, null, comAjustes(tres))).toMatchObject({ caso: 'ok', novos: 1, chegamCorrigidos: 2 });
    expect(await importarConferido(user, null, comAjustes(tres))).toMatchObject({ novos: 1 });
    expect((await doMes(t)).totais).toMatchObject({ entrou: 6000 });
    expect((await doMes(t)).lista.map((l: any) => l.valor)).toEqual([6000]);
    // O histórico: o de R$ 100 trocado pelo de R$ 80, o de R$ 80 pelo de R$ 60.
    const [l60, l80, l100] = await q(`select id, retificado_em, retificacao, retificado_por from banco_lancamento where tenant_id = $1 order by valor_centavos`, [t]);
    expect(l100).toMatchObject({ retificacao: 'REPLACE', retificado_por: l80.id });
    expect(l80).toMatchObject({ retificacao: 'REPLACE', retificado_por: l60.id });
    expect(l60.retificado_em).toBeNull();
    // O reenvio não muda nada.
    expect(await importarConferido(user, null, comAjustes(tres))).toMatchObject({ novos: 0 });
    expect((await doMes(t)).totais).toMatchObject({ entrou: 6000 });
    // O cumulativo: o original já importado sozinho, depois o arquivo com os três.
    const b = await novaEmpresa();
    await importarConferido(b.user, null, sgml([tres[0]]));
    await importarConferido(b.user, null, comAjustes(tres));
    expect((await doMes(b.t)).totais).toMatchObject({ entrou: 6000 });
    // Os ajustes primeiro (no mesmo arquivo), o original depois.
    const c = await novaEmpresa();
    await importarConferido(c.user, null, comAjustes(tres.slice(1)));
    await importarConferido(c.user, null, sgml([tres[0]]));
    expect((await doMes(c.t)).totais).toMatchObject({ entrou: 6000 });
  });

  it('FIN-R3-08 (rodada 7): o envio do original que começa ENQUANTO a correção grava espera a trava da conta e relê — entra já corrigido', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261101', v: '30,00', f: 'BR-0', m: 'PIX OUTRO' }]));
    // A gravação da correção (a substituta de R$ 80,01) demora: um gatilho só deste teste a segura 1,5 s dentro da transação.
    await q(`create or replace function teste_segura_correcao() returns trigger language plpgsql as $f$
               begin if new.corrige_acao = 'REPLACE' and new.valor_centavos = 8001 then perform pg_sleep(1.5); end if; return new; end $f$`);
    await q(`create trigger teste_segura_correcao before insert on banco_lancamento for each row execute function teste_segura_correcao()`);
    try {
      const correcao = importarConferido(user, null, comCorrecao([{ d: '20261106', v: '80,01', f: 'BR-2', m: 'PIX' }], 'BR-2', 'BR-1', 'REPLACE'));
      // Espera a correção chegar no gatilho (V72: pela sessão que está no sono, não por "qualquer espera do banco").
      for (let i = 0; i < 100; i++) {
        const [{ n }] = await q(`select count(*)::int as n from pg_stat_activity where wait_event = 'PgSleep' and datname = current_database()`);
        if (n > 0) break;
        await new Promise((r) => setTimeout(r, 30));
      }
      const original = importarConferido(user, null, sgml([{ d: '20261105', v: '100,00', f: 'BR-1', m: 'PIX' }]));
      await Promise.all([correcao, original]);
    } finally {
      await q(`drop trigger if exists teste_segura_correcao on banco_lancamento`);
      await q(`drop function if exists teste_segura_correcao()`);
    }
    // O original leu DEPOIS da correção (a trava): ficou fora da conta — R$ 30 + R$ 80,01, não + R$ 100.
    expect((await doMes(t)).totais).toMatchObject({ entrou: 11001 });
    const [orig] = await q(`select retificacao, retificado_em from banco_lancamento where tenant_id = $1 and valor_centavos = 10000`, [t]);
    expect(orig.retificacao).toBe('REPLACE');
  });

  it('FIN-R6-04 (rodada 7): o lançamento das 12h no dia de um saldo das 08h conta pelo INSTANTE; sem a hora, os dados não bastam; o saldo de fim de dia já o tem', async () => {
    const doDia11 = (saldo: string) => sgml([{ d: '20261111', v: '10,00', f: 'IN-2', m: 'PIX B' }], { de: '20261111', ate: '20261111', saldo, asof: '20261111' });
    // O saldo de R$ 100 às 08h de 10/11; um extrato SEM saldo grava +R$ 5 às 12h do mesmo dia.
    const a = await novaEmpresa();
    await importarConferido(a.user, null, sgml([{ d: '20261110', h: '070000', v: '1,00', f: 'IN-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110080000[-3:BRT]' }));
    await importarConferido(a.user, null, semSaldo(sgml([{ d: '20261110', h: '120000', v: '5,00', f: 'IN-1', m: 'PIX A' }], { de: '20261110', ate: '20261110' })));
    expect(await svc.conferir(a.t, null, doDia11('115,00'))).toMatchObject({
      saldoAnterior: 10000,
      fecha: true,
      contaDoSaldo: { anterior: 10000, entradas: 1500, saidas: 0, retificacao: 0, final: 11500 },
    });
    expect(await svc.conferir(a.t, null, doDia11('110,00'))).toMatchObject({ fecha: false });
    // O banco que só dá o DIA (sem hora, ou meia-noite em ponto): no dia de um saldo com hora, a ordem não se sabe.
    const b = await novaEmpresa();
    await importarConferido(b.user, null, sgml([{ d: '20261110', h: '070000', v: '1,00', f: 'IS-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110080000[-3:BRT]' }));
    await importarConferido(b.user, null, semSaldo(sgml([{ d: '20261110', h: '000000', v: '5,00', f: 'IS-1', m: 'PIX A' }], { de: '20261110', ate: '20261110' })));
    expect(await svc.conferir(b.t, null, doDia11('115,00'))).toMatchObject({ fecha: null });
    // O lançamento de antes da 532 (sem o instante gravado): o mesmo.
    await q(`update banco_lancamento set instante = null where tenant_id = $1`, [a.t]);
    expect(await svc.conferir(a.t, null, doDia11('115,00'))).toMatchObject({ fecha: null });
    // O saldo de FIM de dia (sem hora): o lançamento das 12h já estava nele — R$ 110 fecha.
    const c = await novaEmpresa();
    await importarConferido(c.user, null, sgml([{ d: '20261110', h: '070000', v: '1,00', f: 'IF-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
    await importarConferido(c.user, null, semSaldo(sgml([{ d: '20261110', h: '120000', v: '5,00', f: 'IF-1', m: 'PIX A' }], { de: '20261110', ate: '20261110' })));
    expect(await svc.conferir(c.t, null, doDia11('110,00'))).toMatchObject({ fecha: true });
  });

  it('FIN-R6-04 (rodada 7): a correção do banco no dia de um saldo com hora vale pelo instante; no mesmo instante do saldo, não se sabe', async () => {
    const doDia11 = (saldo: string) => sgml([{ d: '20261111', v: '10,00', f: 'RL-9', m: 'PIX B' }], { de: '20261111', ate: '20261111', saldo, asof: '20261111' });
    const montar = async (horaDaTroca: string) => {
      const e = await novaEmpresa();
      // O original de R$ 100 às 07h e o saldo de R$ 100 às 08h; a troca por R$ 80 num extrato sem saldo, na hora dada.
      await importarConferido(e.user, null, sgml([{ d: '20261110', h: '070000', v: '100,00', f: 'RL-1', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110080000[-3:BRT]' }));
      await importarConferido(e.user, null, semSaldo(comCorrecao([{ d: '20261110', h: horaDaTroca, v: '80,00', f: 'RL-2', m: 'PIX' }], 'RL-2', 'RL-1', 'REPLACE')));
      return e;
    };
    // A troca às 12h (depois do saldo das 08h): 100 − 100 + 80 + 10 = R$ 90.
    const meioDia = await montar('120000');
    expect(await svc.conferir(meioDia.t, null, doDia11('90,00'))).toMatchObject({
      fecha: true,
      contaDoSaldo: { anterior: 10000, entradas: 9000, saidas: 0, retificacao: -10000, final: 9000 },
    });
    // A troca às 08h em ponto, o instante do saldo: não se sabe se veio antes ou depois.
    const noLimite = await montar('080000');
    expect(await svc.conferir(noLimite.t, null, doDia11('90,00'))).toMatchObject({ fecha: null });
  });

  // ── rodada 8 da auditoria do Financeiro (01/12/2026) ──────────────────────────────────────────────────────────────────
  it('FIN-R8-01: a prévia lê a conta num RETRATO só — a importação que entra no meio dela não conta o +R$ 5 duas vezes', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261110', v: '1,00', f: 'RT-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
    const cinco: L = { d: '20261111', v: '5,00', f: 'RT-5', m: 'PIX A' };
    const arq = sgml([cinco, { d: '20261111', v: '10,00', f: 'RT-10', m: 'PIX B' }], { de: '20261111', ate: '20261111', saldo: '115,00', asof: '20261111' });
    // Entre "o que já está na conta" e "os movimentos entre os saldos" da prévia, OUTRO envio grava o +R$ 5 (e confirma).
    const original = { query: pool.query.bind(pool), connect: pool.connect.bind(pool) };
    let ativo = true;
    let intercalou = false;
    const intercalar = async (texto: string) => {
      if (ativo && !intercalou && texto.includes('fim_instante_ms')) {
        intercalou = true;
        await importarConferido(user, null, semSaldo(sgml([cinco], { de: '20261111', ate: '20261111' })));
      }
    };
    const textoDe = (x: any) => (typeof x === 'string' ? x : String(x?.text ?? ''));
    (pool as any).query = async (...a: any[]) => {
      if (typeof a[a.length - 1] !== 'function') await intercalar(textoDe(a[0]));
      return (original.query as any)(...a);
    };
    (pool as any).connect = async (...a: any[]) => {
      if (typeof a[0] === 'function') return (original.connect as any)(...a);
      const c: any = await (original.connect as any)();
      if (!c.__intercala) {
        c.__intercala = true;
        const q0 = c.query.bind(c);
        c.query = async (...b: any[]) => {
          if (typeof b[b.length - 1] !== 'function') await intercalar(textoDe(b[0]));
          return q0(...b);
        };
      }
      return c;
    };
    let previa: any;
    try {
      previa = await svc.conferir(t, null, arq);
    } finally {
      ativo = false;
      (pool as any).query = original.query;
      (pool as any).connect = original.connect;
    }
    expect(intercalou).toBe(true);
    // O retrato de ANTES da outra gravação: as duas linhas novas, R$ 15, e a conta fecha nos R$ 115 (antes: R$ 20 e "não fecha").
    expect(previa).toMatchObject({ novos: 2, entradasNovas: 1500, fecha: true, contaDoSaldo: { anterior: 10000, entradas: 1500, saidas: 0, final: 11500 } });
    // E a gravação, agora: só o +R$ 10 é novo, e cada lançamento uma vez.
    expect(await importarConferido(user, null, arq)).toMatchObject({ novos: 1 });
    expect((await linhas(t)).map((l: any) => Number(l.valor_centavos))).toEqual([100, 500, 1000]);
  });

  it('FIN-R6-04 (rodada 8): UTC e BRT no MESMO arquivo — a faixa e a ordem pelo INSTANTE, inclusive a data de uma correção', async () => {
    const arquivo2 = (saldo: string) =>
      Buffer.from(
        sgml(
          [
            { d: '20261111', h: '010000', z: '[0:GMT]', v: '5,00', f: 'TZ-5', m: 'PIX A' }, // 01h UTC de 11/11 = 22h de 10/11 em Brasília
            { d: '20261110', h: '224500', v: '10,00', f: 'TZ-10', m: 'PIX B' }, // 22h45 de Brasília
            { d: '20261111', h: '005000', z: '[0:GMT]', v: '6,00', f: 'TZ-6', m: 'PIX' }, // a troca dos R$ 7 às 00h50 UTC (21h50 de Brasília)
          ],
          { de: '20261110', ate: '20261111', saldo, asof: '20261110232000[-3:BRT]' }, // o saldo às 23h20 de Brasília (02h20 UTC)
        )
          .toString('latin1')
          .replace('<FITID>TZ-6<', '<FITID>TZ-6<CORRECTFITID>TZ-O<CORRECTACTION>REPLACE<'),
        'latin1',
      );
    // A abertura às 21h30 de Brasília (escrita em Brasília e em UTC): R$ 107, com o original de R$ 7 das 20h.
    for (const asof of ['20261110213000[-3:BRT]', '20261111003000[0:GMT]']) {
      const { t, user } = await novaEmpresa();
      await importarConferido(user, null, sgml([{ d: '20261110', h: '200000', v: '7,00', f: 'TZ-O', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '107,00', asof }));
      // 107 − 7 + 6 + 5 + 10 = R$ 121 (antes: os R$ 5 e a troca de "11/11" ficavam fora — R$ 117 "fechava").
      expect([asof, await svc.conferir(t, null, arquivo2('121,00'))]).toMatchObject([
        asof,
        { saldoAnterior: 10700, fecha: true, contaDoSaldo: { anterior: 10700, entradas: 2100, saidas: 0, retificacao: -700, final: 12100 } },
      ]);
      expect([asof, ((await svc.conferir(t, null, arquivo2('117,00'))) as any).fecha]).toEqual([asof, false]);
    }
    // Os R$ 5 das 01h UTC JÁ gravados (num extrato sem saldo): a busca pela faixa de instantes os acha (o dia escrito é 11/11).
    const g = await novaEmpresa();
    await importarConferido(g.user, null, sgml([{ d: '20261110', h: '200000', v: '1,00', f: 'TG-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110213000[-3:BRT]' }));
    await importarConferido(g.user, null, semSaldo(sgml([{ d: '20261111', h: '010000', z: '[0:GMT]', v: '5,00', f: 'TG-5', m: 'PIX A' }], { de: '20261111', ate: '20261111' })));
    const fechamento = sgml([{ d: '20261110', h: '224500', v: '10,00', f: 'TG-10', m: 'PIX B' }], { de: '20261110', ate: '20261110', saldo: '115,00', asof: '20261110232000[-3:BRT]' });
    expect(await svc.conferir(g.t, null, fechamento)).toMatchObject({ fecha: true, contaDoSaldo: { anterior: 10000, entradas: 1500, final: 11500 } });
  });

  it('FIN-R7-01 (rodada 8): o OFX só com o SALDO (o dia sem movimento) passa — a posição nova grava, o reenvio é um registro, o conflito é dito', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261110', v: '1,00', f: 'VZ-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
    const soSaldo = (saldo: string) => sgml([], { de: '20261111', ate: '20261111', saldo, asof: '20261111' });
    // Antes: "Ele não traz nenhum lançamento" (e importar = 400).
    expect(await svc.conferir(t, null, soSaldo('100,00'))).toMatchObject({ caso: 'ok', total: 0, novos: 0, saldoFinal: 10000, saldoARegistrar: true });
    expect(await importarConferido(user, null, soSaldo('100,00'))).toMatchObject({ novos: 0, saldo: true });
    expect(await posicoesDoSaldo(t)).toEqual([{ s: 10000 }, { s: 10000 }]);
    // O reenvio da mesma posição e valor: um registro.
    expect(await svc.conferir(t, null, soSaldo('100,00'))).toMatchObject({ caso: 'repetido', saldoARegistrar: false });
    expect(await importarConferido(user, null, soSaldo('100,00'))).toMatchObject({ saldo: false });
    expect(await posicoesDoSaldo(t)).toHaveLength(2);
    // Outro valor na mesma posição: conflito explícito, nada gravado.
    expect(await svc.conferir(t, null, soSaldo('90,00'))).toMatchObject({ caso: 'repetido', saldoConflito: { gravado: 10000, arquivo: 9000 } });
    expect(await importarConferido(user, null, soSaldo('90,00'))).toMatchObject({ saldo: false, saldoConflito: { gravado: 10000, arquivo: 9000 } });
    expect(await posicoesDoSaldo(t)).toHaveLength(2);
    // Sem saldo, sem movimento e sem correção: continua recusado.
    expect((await svc.conferir(t, null, semSaldo(soSaldo('100,00')))).caso).toBe('nao_abre');
  });

  // ── rodada 4 da auditoria do Financeiro (29/11/2026) ──────────────────────────────────────────────────────────────────

  it('FIN-R3-09 (rodada 4): a mesma instituição e o mesmo número com OUTRA agência é outra conta; a conta de antes (sem agência) é fixada na dela', async () => {
    const pix = (f: string) => [{ d: '20261105', v: '10,00', f, m: 'PIX RECEBIDO' }];
    // Conta nova, com a agência 1234: o extrato da agência 5678 é recusado.
    const a = await novaEmpresa();
    expect(await importarConferido(a.user, null, sgml(pix('AG-1'), { agencia: '1234' }))).toMatchObject({ novos: 1 });
    expect(await svc.conferir(a.t, null, sgml(pix('AG-2'), { agencia: '5678' }))).toMatchObject({ caso: 'outra_conta', mesmoFinal: true });
    await expect(importarConferido(a.user, null, sgml(pix('AG-2'), { agencia: '5678' }))).rejects.toThrow('outra conta do mesmo banco');
    expect(await importarConferido(a.user, null, sgml(pix('AG-3'), { agencia: '01234' }))).toMatchObject({ novos: 1 }); // a mesma, com zero à esquerda
    expect(await linhas(a.t)).toHaveLength(2);
    // A conta de antes (cadastrada por um extrato sem agência): o próximo com agência entra e a fixa; outra agência, daí, não.
    const b = await novaEmpresa();
    expect(await importarConferido(b.user, null, sgml(pix('SEM-1'), { agencia: '' }))).toMatchObject({ novos: 1 });
    expect(await importarConferido(b.user, null, sgml(pix('COM-1'), { agencia: '1234' }))).toMatchObject({ novos: 1 });
    await expect(importarConferido(b.user, null, sgml(pix('COM-2'), { agencia: '5678' }))).rejects.toThrow('outra conta do mesmo banco');
    expect(await linhas(b.t)).toHaveLength(2);
  });

  it('FIN-R4-07: duas posições de saldo no mesmo dia — vale a das 18h, em qualquer ordem do arquivo, e a próxima conferência fecha', async () => {
    for (const ordem of ['tarde-primeiro', 'manha-primeiro']) {
      const { t, user } = await novaEmpresa();
      const manha = sgml([{ d: '20261110', v: '10,00', f: `M-${ordem}`, m: 'PIX MANHA' }], { saldo: '120,00', asof: '20261110080000[-3:BRT]' }).toString('latin1');
      const tarde = sgml([{ d: '20261110', v: '80,00', f: `T-${ordem}`, m: 'PIX TARDE' }], { saldo: '200,00', asof: '20261110180000[-3:BRT]' }).toString('latin1');
      const resp = (s: string) => s.slice(s.indexOf('<STMTTRNRS>'), s.indexOf('</STMTTRNRS>') + '</STMTTRNRS>'.length);
      const [primeira, segunda] = ordem === 'tarde-primeiro' ? [tarde, manha] : [manha, tarde];
      const arq = Buffer.from(primeira.replace(resp(primeira), `${resp(primeira)}\n${resp(segunda)}`), 'latin1');
      expect(await svc.conferir(t, null, arq)).toMatchObject({ saldoFinal: 20000 });
      await importarConferido(user, null, arq);
      const proximo = sgml([{ d: '20261111', v: '5,00', f: `P-${ordem}`, m: 'PIX DEPOIS' }], { de: '20261111', ate: '20261111', saldo: '205,00', asof: '20261111180000[-3:BRT]' });
      expect(await svc.conferir(t, null, proximo)).toMatchObject({ saldoAnterior: 20000, saldoFinal: 20500 });
    }
  });

  it('FIN-R3-14 (rodada 4): a resposta de dezembro SEM início e fim, junto da de novembro — o período vai até o lançamento de dezembro', async () => {
    const { t, user } = await novaEmpresa();
    const nov = sgml([{ d: '20261110', v: '10,00', f: 'NV1', m: 'PIX NOVEMBRO' }], { de: '20261101', ate: '20261130' }).toString('latin1');
    const dez = sgml([{ d: '20261215', v: '20,00', f: 'DZ1', m: 'PIX DEZEMBRO' }], { de: '', ate: '' })
      .toString('latin1')
      .replace(/<DTSTART>[^<]*<DTEND>[^\n<]*/, '');
    const resp = (s: string) => s.slice(s.indexOf('<STMTTRNRS>'), s.indexOf('</STMTTRNRS>') + '</STMTTRNRS>'.length);
    for (const [a, b] of [[nov, dez], [dez, nov]]) {
      const arq = Buffer.from(a.replace(resp(a), `${resp(a)}\n${resp(b)}`), 'latin1');
      expect(await svc.conferir(t, null, arq)).toMatchObject({ periodo: { de: '2026-11-01', ate: '2026-12-15' } });
    }
    const arq = Buffer.from(nov.replace(resp(nov), `${resp(nov)}\n${resp(dez)}`), 'latin1');
    await importarConferido(user, null, arq);
    expect(((await svc.listar(t, null, { periodo: 'ultimo' })) as any).periodo).toEqual({ de: '2026-12-01', ate: '2026-12-31' });
  });

  it('FIN-R4-08: a lista lê o resumo e as linhas num estado só — a importação que entra no meio da leitura não aparece pela metade', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml([{ d: '20261103', v: '10,00', f: 'SN1', m: 'PIX RECEBIDO A' }]));
    // O executor com gancho: a 2ª leitura da lista só sai depois de a 1ª acabar e de OUTRA importação ser confirmada.
    let primeira: Promise<unknown> | null = null;
    let leituras = 0;
    const noMeio = () => importarConferido(user, null, sgml([{ d: '20261104', v: '20,00', f: 'SN2', m: 'PIX RECEBIDO B' }]));
    const comGancho = (ex: any): any =>
      new Proxy(ex, {
        get: (o: any, k: string | symbol) => {
          if (k === 'execute')
            return async (...args: any[]) => {
              leituras++;
              if (leituras === 1) return (primeira = o.execute(...args));
              if (leituras === 2) {
                await primeira;
                await noMeio();
              }
              return o.execute(...args);
            };
          if (k === 'transaction') return (fn: any, cfg: any) => o.transaction((tx: any) => fn(comGancho(tx)), cfg);
          const v = o[k];
          return typeof v === 'function' ? v.bind(o) : v;
        },
      });
    const lista: any = await new BancoRepassesService(comGancho(db), auditoria).listar(t, null, { de: '2026-11-01', ate: '2026-11-30' });
    const soma = lista.lista.reduce((s: number, l: any) => s + (l.valor > 0 ? l.valor : 0), 0);
    expect(lista.base).toBe(lista.lista.length);
    expect(lista.totais.entrou).toBe(soma);
    expect(await linhas(t)).toHaveLength(2); // a 2ª importação entrou de verdade
  });

  it('FIN-R1-09 (rodada 4): a última meia hora do dia em MANAUS conta no dia da loja — e São Paulo continua como antes', async () => {
    const arq = sgml(
      [
        { d: '20261109', v: '10,00', f: 'MN1', m: 'PIX RECEBIDO' },
        { d: '20261115', v: '11,00', f: 'MN2', m: 'PIX RECEBIDO' }, // 10 a 14: 5 dias sem lançamento
        { d: '20261116', v: '12,00', f: 'MN3', m: 'PIX RECEBIDO' },
      ],
      { de: '20261109', ate: '20261116' },
    );
    // 23h30 de 14/11 em Manaus (UTC-4) = 03h30 de 15/11 em UTC = 00h30 de 15/11 em Brasília.
    const venda = '2026-11-15T03:30:00Z';
    const manaus = await novaEmpresa();
    await admin.query(`update unidade set timezone = 'America/Manaus' where id = $1`, [manaus.lojas[0]]);
    await admin.query(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 50, $3)`, [manaus.t, manaus.lojas[0], venda]);
    expect(await svc.conferir(manaus.t, null, arq)).toMatchObject({ caso: 'buraco', buraco: { de: '2026-11-10', ate: '2026-11-14' } });
    // O controle: a mesma venda numa loja de São Paulo já é do dia 15 — fora do trecho, sem aviso.
    const sp = await novaEmpresa();
    await admin.query(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 50, $3)`, [sp.t, sp.lojas[0], venda]);
    expect(await svc.conferir(sp.t, null, arq)).toMatchObject({ caso: 'ok', buraco: null });
  });

  it('FIN-R9-02: o OFX só com o SALDO e o período de movimentos DITO — o período inteiro vazio com venda avisa (Manaus perto da meia-noite); curto ou sem venda, não', async () => {
    const soSaldo = (de: string, ate: string) => sgml([], { de, ate, saldo: '100,00', asof: ate });
    const lojaDeManaus = async () => {
      const e = await novaEmpresa();
      await admin.query(`update unidade set timezone = 'America/Manaus' where id = $1`, [e.lojas[0]]);
      return e;
    };
    const vendeu = (e: { t: string; lojas: string[] }, quando: string) =>
      admin.query(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 50, $3)`, [e.t, e.lojas[0], quando]);
    // A venda das 22h de 14/11 em Manaus (02h UTC de 15/11): o arquivo de 09/11 a 17/11 sem NENHUM movimento avisa o período inteiro.
    const m = await lojaDeManaus();
    await vendeu(m, '2026-11-15T02:00:00Z');
    expect(await svc.conferir(m.t, null, soSaldo('20261109', '20261117'))).toMatchObject({ caso: 'buraco', saldoFinal: 10000, buraco: { de: '2026-11-09', ate: '2026-11-17' } });
    // Com 1 linha em 09/11, como antes: avisa 10/11 a 17/11.
    const umaLinha = sgml([{ d: '20261109', v: '1,00', f: 'R9-1', m: 'PIX' }], { de: '20261109', ate: '20261117', saldo: '100,00', asof: '20261117' });
    expect(await svc.conferir(m.t, null, umaLinha)).toMatchObject({ caso: 'buraco', buraco: { de: '2026-11-10', ate: '2026-11-17' } });
    // O saldo isolado (o período curto, de um dia): nada a avisar.
    expect(await svc.conferir(m.t, null, soSaldo('20261114', '20261114'))).toMatchObject({ caso: 'ok', buraco: null });
    // O período longo SEM venda: nada a avisar.
    const semVenda = await lojaDeManaus();
    expect(await svc.conferir(semVenda.t, null, soSaldo('20261109', '20261117'))).toMatchObject({ caso: 'ok', buraco: null });
    // Perto da meia-noite de Manaus: 00h30 de 18/11 (04h30 UTC) já é depois do período; 23h30 de 17/11 (03h30 UTC de 18/11), dentro.
    const meiaNoite = await lojaDeManaus();
    await vendeu(meiaNoite, '2026-11-18T04:30:00Z');
    expect(await svc.conferir(meiaNoite.t, null, soSaldo('20261109', '20261117'))).toMatchObject({ caso: 'ok', buraco: null });
    await vendeu(meiaNoite, '2026-11-18T03:30:00Z');
    expect(await svc.conferir(meiaNoite.t, null, soSaldo('20261109', '20261117'))).toMatchObject({ caso: 'buraco', buraco: { de: '2026-11-09', ate: '2026-11-17' } });
    // Importar o do aviso: o saldo fica e o trecho fica marcado.
    expect(await importarConferido(meiaNoite.user, null, soSaldo('20261109', '20261117'))).toMatchObject({ novos: 0, saldo: true, buraco: { de: '2026-11-09', ate: '2026-11-17' } });
    expect(await q(`select buraco_de::text as de, buraco_ate::text as ate from banco_importacao where tenant_id = $1`, [meiaNoite.t])).toEqual([{ de: '2026-11-09', ate: '2026-11-17' }]);
  });

  // FIN-R3-14 (rodada 3): o arquivo com dois meses da mesma conta. "Último extrato" abria o mês ANTERIOR (o período e o saldo eram
  // os da 1ª resposta do arquivo).
  it('FIN-R3-14: arquivo com outubro e novembro da mesma conta — a tela abre em novembro e o saldo gravado é o de novembro', async () => {
    const { t, user } = await novaEmpresa();
    const out = sgml([{ d: '20261015', v: '10,00', f: 'O1', m: 'PIX OUTUBRO' }], { de: '20261001', ate: '20261031', saldo: '100,00' }).toString('latin1');
    const nov = sgml([{ d: '20261115', v: '20,00', f: 'N1', m: 'PIX NOVEMBRO' }], { de: '20261101', ate: '20261130', saldo: '250,00' }).toString('latin1');
    const resp = (s: string) => s.slice(s.indexOf('<STMTTRNRS>'), s.indexOf('</STMTTRNRS>') + '</STMTTRNRS>'.length);
    const doisMeses = Buffer.from(out.replace(resp(out), `${resp(out)}\n${resp(nov)}`), 'latin1');
    expect(await svc.conferir(t, null, doisMeses)).toMatchObject({ periodo: { de: '2026-10-01', ate: '2026-11-30' }, saldoFinal: 25000, novos: 2 });
    expect(await importarConferido(user, null, doisMeses)).toMatchObject({ novos: 2 });
    expect(((await svc.listar(t, null, { periodo: 'ultimo' })) as any).periodo).toEqual({ de: '2026-11-01', ate: '2026-11-30' });
    const [imp] = await q(`select periodo_de::text as de, periodo_ate::text as ate, saldo_centavos, saldo_em::text as em from banco_importacao where tenant_id = $1`, [t]);
    expect(imp).toEqual({ de: '2026-10-01', ate: '2026-11-30', saldo_centavos: '25000', em: '2026-11-30' });
  });

  // Decisão do dono na auditoria do Financeiro (rodada 2): a conta pela IDENTIDADE (o resumo do banco + número inteiro), não só
  // pelo final. Duas contas do mesmo banco que terminam em 7654 eram a mesma: o extrato da outra entrava e somava.
  it('a outra conta do mesmo banco com o mesmo final é recusada na conferência e na importação; a da loja segue entrando', async () => {
    const { t, user } = await novaEmpresa();
    const pix = [{ d: '20261105', v: '20,00', f: 'ID-CONTA-1', m: 'PIX RECEBIDO' }];
    expect(await importarConferido(user, null, sgml(pix))).toMatchObject({ novos: 1 }); // a conta da loja: 98765-4 (final 7654)
    const outra = sgml([{ d: '20261106', v: '15,00', f: 'ID-CONTA-2', m: 'PIX RECEBIDO' }], { conta: '17654' });
    expect(await svc.conferir(t, null, outra)).toMatchObject({ caso: 'outra_conta', mesmoFinal: true, conta: { final: '7654' }, contaDaLoja: { final: '7654' } });
    await expect(importarConferido(user, null, outra)).rejects.toThrow('Esse arquivo é de outra conta do mesmo banco, que também termina em 7654. Nada foi gravado.');
    expect(await linhas(t)).toHaveLength(1);
    // a da loja, de novo com outro período: entra
    expect(await importarConferido(user, null, sgml([{ d: '20261107', v: '9,00', f: 'ID-CONTA-3', m: 'PIX RECEBIDO' }]))).toMatchObject({ novos: 1 });
    const [conta] = await q(`select final, identidade from banco_conta where tenant_id = $1`, [t]);
    expect(conta.final).toBe('7654');
    expect(conta.identidade).toMatch(/^[0-9a-f]{64}(:[0-9a-f]{64})?$/); // o resumo, nunca o número
    expect(semHexa(conta)).not.toContain('98765'); // sem o resumo: ele é sorteado, e um dia trouxe "98765" (ERR-590)
  });

  it('a conta de antes (sem identidade) ganha a dela no próximo extrato que casa; depois, a outra de mesmo final é recusada', async () => {
    const { t, user } = await novaEmpresa();
    expect(await importarConferido(user, null, sgml([{ d: '20261105', v: '20,00', f: 'ANT-1', m: 'PIX RECEBIDO' }]))).toMatchObject({ novos: 1 });
    await q(`update banco_conta set identidade = null where tenant_id = $1`, [t]); // o cadastro de antes da mig 520
    const outra = sgml([{ d: '20261106', v: '15,00', f: 'ANT-2', m: 'PIX RECEBIDO' }], { conta: '17654' });
    // Sem identidade gravada, a conferência ainda não distingue (só o banco e o final) — a da loja grava a identidade:
    expect(await importarConferido(user, null, sgml([{ d: '20261107', v: '9,00', f: 'ANT-3', m: 'PIX RECEBIDO' }]))).toMatchObject({ novos: 1 });
    expect((await q(`select identidade from banco_conta where tenant_id = $1`, [t]))[0].identidade).toMatch(/^[0-9a-f]{64}(:[0-9a-f]{64})?$/);
    expect(await svc.conferir(t, null, outra)).toMatchObject({ caso: 'outra_conta', mesmoFinal: true });
    await expect(importarConferido(user, null, outra)).rejects.toMatchObject({ status: 409 });
    expect(await linhas(t)).toHaveLength(2);
  });

  it('FIN-R2-12: extrato em dólar (CURDEF=USD) não abre e não grava; o mesmo arquivo em real entra', async () => {
    const { t, user } = await novaEmpresa();
    const linhasDoArquivo = [{ d: '20261105', v: '24,99', f: 'USD1', m: 'PIX RECEBIDO' }];
    const emDolar = Buffer.from(sgml(linhasDoArquivo).toString('latin1').replace('<CURDEF>BRL', '<CURDEF>USD'), 'latin1');
    const frase = 'Ele é de uma conta em outra moeda, e o Regem lê o extrato em real.';
    expect(await svc.conferir(t, null, emDolar)).toEqual({ caso: 'nao_abre', motivo: frase });
    await expect(importarConferido(user, null, emDolar)).rejects.toThrow(`Não consegui abrir esse arquivo. ${frase} Nada foi gravado.`);
    expect(await linhas(t)).toHaveLength(0);
    expect(await importarConferido(user, null, sgml(linhasDoArquivo))).toMatchObject({ novos: 1 });
  });

  it('DOIS ENVIOS AO MESMO TEMPO: a conta travada põe um atrás do outro, o de trás relê, e nada duplica (V98; FIN-R3-08 rodada 7)', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml(BASE.slice(0, 1)));
    const arq = sgml(BASE);
    // Segura o PRIMEIRO dentro da transação (já com a conta travada, antes dos lançamentos) até o segundo estar preso atrás dele.
    const original = pool.connect.bind(pool);
    let segurou = false;
    let pidDoPrimeiro: number | null = null;
    let soltar!: () => void;
    const solta = new Promise<void>((r) => (soltar = r));
    (pool as any).connect = async (...a: any[]) => {
      // O `pool.query` interno usa a forma com callback: essa passa direto.
      if (typeof a[0] === 'function') return (original as any)(...a);
      const c: any = await (original as any)();
      if (c.__embrulhado) return c;
      c.__embrulhado = true;
      const q0 = c.query.bind(c);
      c.query = async (...b: any[]) => {
        const texto = typeof b[0] === 'string' ? b[0] : String(b[0]?.text ?? '');
        if (!segurou && /^\s*insert into banco_lancamento/i.test(texto) && (b[0]?.values ?? b[1] ?? []).includes(t)) {
          segurou = true;
          pidDoPrimeiro = Number((await q0('select pg_backend_pid() as pid')).rows[0].pid);
          await solta;
        }
        return q0(...b);
      };
      return c;
    };
    let rs: any[];
    let esperou = false;
    try {
      const juntas = Promise.all([importarConferido(user, null, arq), importarConferido(user, null, arq)]);
      // V72: a sessão presa ATRÁS da conexão do primeiro (pelo pid dela), não "qualquer espera do banco".
      for (let i = 0; i < 300 && !esperou; i++) {
        if (pidDoPrimeiro != null) {
          const [{ n }] = await q(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pidDoPrimeiro]);
          esperou = n > 0;
        }
        if (!esperou) await new Promise((r) => setTimeout(r, 25));
      }
      soltar();
      rs = await juntas;
    } finally {
      soltar();
      (pool as any).connect = original;
    }
    expect(esperou).toBe(true); // o segundo ficou ATRÁS do primeiro (a trava da conta), e releu depois
    expect(rs.map((r) => r.novos).sort()).toEqual([0, 4]);
    expect(await linhas(t)).toHaveLength(5);
    expect(await q(`select 1 from banco_importacao where tenant_id = $1`, [t])).toHaveLength(2); // a primeira e a que trouxe novos
  });

  it('dois primeiros envios ao mesmo tempo: uma conta, um sal, sem duplicar', async () => {
    const { t, user } = await novaEmpresa();
    const arq = sgml(BASE);
    // As três prévias foram feitas sem a conta. Com o vínculo obrigatório (rodada 10), o envio que chega DEPOIS de outro criar a
    // conta volta 409 pedindo nova conferência — também um desfecho certo; os que passam pela conferência juntos se encontram na
    // transação (o sal e a conta com `on conflict`) e não duplicam.
    const rs = await Promise.allSettled([importarConferido(user, null, arq), importarConferido(user, null, arq), importarConferido(user, null, arq)]);
    const gravou = rs.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled').map((r) => r.value.novos);
    const recusou = rs.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => String(r.reason?.message));
    expect(gravou.reduce((a, b) => a + b, 0)).toBe(5);
    expect(gravou.filter((n) => n > 0)).toEqual([5]);
    for (const m of recusou) expect(m).toContain('mudou depois da conferência');
    expect(await linhas(t)).toHaveLength(5);
    expect(await q(`select 1 from banco_importacao where tenant_id = $1`, [t])).toHaveLength(1);
    expect(await q(`select 1 from banco_conta where tenant_id = $1`, [t])).toHaveLength(1);
    expect(await q(`select 1 from banco_empresa where tenant_id = $1`, [t])).toHaveLength(1);
  });

  it('arquivo de outra conta: diz o final das duas e não grava', async () => {
    const { t, user } = await novaEmpresa();
    await importarConferido(user, null, sgml(BASE));
    const outro = sgml(BASE, { conta: '55555-7306' });
    expect(await svc.conferir(t, null, outro)).toMatchObject({ caso: 'outra_conta', conta: { final: '7306' }, contaDaLoja: { final: '7654' } });
    await expect(importarConferido(user, null, outro)).rejects.toThrow('Esse arquivo é da conta final 7306, e a loja usa a conta final 7654. Nada foi gravado.');
    expect(await linhas(t)).toHaveLength(5);
    // Mesmo final, outro banco: também é outra conta.
    expect(await svc.conferir(t, null, sgml(BASE, { banco: '237' }))).toMatchObject({ caso: 'outra_conta' });
  });

  it('arquivo que não abre: a frase do protótipo, e não grava', async () => {
    const { t, user } = await novaEmpresa();
    expect(await svc.conferir(t, null, Buffer.from('%PDF-1.7'))).toEqual({ caso: 'nao_abre', motivo: 'Ele veio em PDF, e o Regem lê o extrato em OFX.' });
    await expect(importarConferido(user, null, Buffer.from('%PDF-1.7'))).rejects.toThrow('Não consegui abrir esse arquivo. Ele veio em PDF, e o Regem lê o extrato em OFX. Nada foi gravado.');
    expect(await q(`select 1 from banco_conta where tenant_id = $1`, [t])).toHaveLength(0);
  });

  it('arquivo sem nenhum lançamento aproveitável e SEM saldo: não diz "repetido" e não grava', async () => {
    const { t, user } = await novaEmpresa();
    // SEM o saldo do banco (rodada 8: o arquivo com o saldo válido passa — FIN-R7-01).
    const soSaldo = semSaldo(sgml([{ d: '20261101', v: '500,00', f: 'S1', m: 'SALDO DO DIA' }]));
    expect(await svc.conferir(t, null, soSaldo)).toEqual({ caso: 'nao_abre', motivo: 'Ele não traz nenhum lançamento.' });
    const ilegivel = semSaldo(sgml([{ d: '20261101', v: 'abc', f: 'S2', m: 'PIX' }, { d: '20261102', v: 'xyz', f: 'S3', m: 'PIX' }]));
    expect(await svc.conferir(t, null, ilegivel)).toEqual({ caso: 'nao_abre', motivo: 'As 2 linhas dele têm valor ou data que não dá para ler.' });
    await expect(importarConferido(user, null, soSaldo)).rejects.toThrow('Nada foi gravado');
    expect(await q(`select 1 from banco_conta where tenant_id = $1`, [t])).toHaveLength(0);
  });

  it('período com buraco: só avisa se a loja vendeu nesses dias, e marca o período', async () => {
    const { t, lojas, user } = await novaEmpresa();
    const arq = sgml(
      [
        { d: '20261101', v: '10,00', f: 'B1', m: 'PIX RECEBIDO' },
        { d: '20261108', v: '11,00', f: 'B2', m: 'PIX RECEBIDO' },
        { d: '20261116', v: '12,00', f: 'B3', m: 'PIX RECEBIDO' },
        { d: '20261120', v: '13,00', f: 'B4', m: 'PIX RECEBIDO' },
      ],
      { ate: '20261120' },
    );
    // Sem venda no trecho: a loja estava fechada, não é buraco.
    expect(await svc.conferir(t, null, arq)).toMatchObject({ caso: 'ok', buraco: null });
    // A venda às 22h de Brasília do dia 12 cai no dia 13 em UTC: continua dentro do trecho.
    await admin.query(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 50, '2026-11-13T01:00:00Z')`, [t, lojas[0]]);
    expect(await svc.conferir(t, null, arq)).toMatchObject({ caso: 'buraco', buraco: { de: '2026-11-09', ate: '2026-11-15' } });
    await importarConferido(user, null, arq);
    const imp = (await q(`select buraco_de::text d, buraco_ate::text a from banco_importacao where tenant_id = $1`, [t]))[0];
    expect(imp).toEqual({ d: '2026-11-09', a: '2026-11-15' });
  });

  // FIN-R1-09 (auditoria do Financeiro, 28/11/2026): só o MAIOR trecho sem lançamento era conferido — 7 dias com a loja fechada
  // escondiam 5 dias com venda noutro trecho, e o arquivo cortado pelo banco passava sem aviso.
  it('FIN-R1-09: dois trechos sem lançamento — o maior sem venda, o menor com venda: avisa o menor', async () => {
    const { t, lojas } = await novaEmpresa();
    const arq = sgml(
      [
        { d: '20261101', v: '10,00', f: 'E1', m: 'PIX RECEBIDO' },
        { d: '20261109', v: '11,00', f: 'E2', m: 'PIX RECEBIDO' }, // 02 a 08: 7 dias, loja fechada
        { d: '20261115', v: '12,00', f: 'E3', m: 'PIX RECEBIDO' }, // 10 a 14: 5 dias, com venda no dia 12
        { d: '20261116', v: '13,00', f: 'E4', m: 'PIX RECEBIDO' },
      ],
      { ate: '20261116' },
    );
    await admin.query(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 50, '2026-11-12T15:00:00Z')`, [t, lojas[0]]);
    expect(await svc.conferir(t, null, arq)).toMatchObject({ caso: 'buraco', buraco: { de: '2026-11-10', ate: '2026-11-14' } });
  });

  it('venda de outra loja não conta para o buraco desta', async () => {
    const { t, lojas, user } = await novaEmpresa(2);
    await admin.query(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', 50, '2026-11-12T15:00:00Z')`, [t, lojas[1]]);
    const arq = sgml(
      [{ d: '20261101', v: '10,00', f: 'C1', m: 'PIX' }, { d: '20261120', v: '10,00', f: 'C2', m: 'PIX' }],
      { ate: '20261120' },
    );
    expect(await svc.conferir(t, lojas[0], arq)).toMatchObject({ caso: 'ok', buraco: null });
    await importarConferido(user, lojas[0], arq);
    // Cada loja tem a própria conta: a outra loja importa outra conta sem conflito, e o filtro separa.
    await importarConferido(user, lojas[1], sgml([{ d: '20261103', v: '7,00', f: 'D1', m: 'PIX' }], { conta: '11111-2222' }));
    expect((await svc.listar(t, lojas[0], {})).total).toBe(2);
    expect((await svc.listar(t, lojas[1], {})).total).toBe(1);
    expect((await svc.listar(t, null, {})).total).toBe(3);
  });

  it('empresa com várias lojas e "todas as lojas": pede para escolher; loja de outra empresa é recusada', async () => {
    const a = await novaEmpresa(2);
    const b = await novaEmpresa();
    await expect(svc.conferir(a.t, null, sgml(BASE))).rejects.toThrow('Escolha a loja');
    await expect(importarConferido(a.user, null, sgml(BASE))).rejects.toThrow('Escolha a loja');
    await expect(importarConferido(a.user, b.lojas[0], sgml(BASE))).rejects.toThrow('não é da sua empresa');
    expect(await linhas(a.t)).toHaveLength(0);
  });

  describe('classificar e lembrar', () => {
    it('classifica, marca "Não é da loja" e volta; ausente mantém; audita sem texto nem valor', async () => {
      const { t, user } = await novaEmpresa();
      await importarConferido(user, null, sgml(BASE));
      const ifood = (await linhas(t)).find((x) => Number(x.valor_centavos) === 80010);

      expect(await svc.classificar(user, null, ifood.id, { tipo: 'venda_ifood' })).toMatchObject({ tipo: 'venda_ifood', situacao: 'a_conferir', lembrado: false });
      expect(await svc.classificar(user, null, ifood.id, { tipo: 'nao_e_da_loja' })).toMatchObject({ situacao: 'nao_e_da_loja' });
      expect(await svc.classificar(user, null, ifood.id, {})).toMatchObject({ tipo: 'nao_e_da_loja', situacao: 'nao_e_da_loja' }); // ausente mantém (V16)
      expect(await svc.classificar(user, null, ifood.id, { tipo: 'outra_entrada' })).toMatchObject({ situacao: 'a_conferir' }); // volta ao que a fonte indica
      expect(await svc.classificar(user, null, ifood.id, { tipo: null })).toMatchObject({ tipo: null, situacao: 'a_conferir' });

      const aud = auditados.filter((a) => a.tenantId === t && a.acao === 'banco_classificou_lancamento');
      expect(aud).toHaveLength(5);
      expect(aud[0].detalhe).toEqual({ de: null, para: 'venda_ifood', lembrar: false });
      expect(semHexa(aud)).not.toMatch(/IFOOD|800/);
    });

    it('"Lembrar para os próximos": o próximo arquivo entra com o tipo; o sentido e o lote contam certo; não guarda texto', async () => {
      const { t, user } = await novaEmpresa();
      await importarConferido(user, null, sgml([{ d: '20261101', v: '-50,00', f: 'L1', m: `PIX ENVIADO ${NOME_CRU} LOTE 1103` }, { d: '20261102', v: '70,00', f: 'L2', m: 'PIX RECEBIDO MARIA' }]));
      const [saida, entrada] = await linhas(t);
      await svc.classificar(user, null, saida.id, { tipo: 'nao_e_da_loja', lembrar: true });
      await svc.classificar(user, null, entrada.id, { tipo: 'pix_cliente', lembrar: true });

      const regras = await q(`select * from banco_regra where tenant_id = $1`, [t]);
      expect(regras).toHaveLength(2);
      expect(JSON.stringify(regras)).not.toMatch(/FULANO|MARIA|PIX/);

      await importarConferido(user, null, sgml([
        { d: '20261105', v: '-80,00', f: 'L3', m: `PIX ENVIADO ${NOME_CRU} LOTE 1106` },
        { d: '20261106', v: '80,00', f: 'L4', m: `PIX ENVIADO ${NOME_CRU} LOTE 1106` }, // o outro sentido não casa
        { d: '20261107', v: '90,00', f: 'L5', m: 'PIX RECEBIDO MARIA' },
        { d: '20261108', v: '5,00', f: 'L6', m: 'PIX RECEBIDO OUTRA PESSOA' },
      ]));
      const g = await linhas(t);
      expect(g.find((x) => Number(x.valor_centavos) === -8000)).toMatchObject({ tipo: 'nao_e_da_loja', situacao: 'nao_e_da_loja' });
      expect(g.find((x) => Number(x.valor_centavos) === 8000)).toMatchObject({ tipo: null, situacao: 'so_no_banco' });
      expect(g.find((x) => Number(x.valor_centavos) === 9000)).toMatchObject({ tipo: 'pix_cliente', situacao: 'so_no_banco' });
      expect(g.find((x) => Number(x.valor_centavos) === 500)).toMatchObject({ tipo: null });
    });

    it('lembrar sem tipo é recusado; o lançamento não muda', async () => {
      const { t, user } = await novaEmpresa();
      await importarConferido(user, null, sgml(BASE.slice(0, 1)));
      const [l] = await linhas(t);
      await expect(svc.classificar(user, null, l.id, { tipo: null, lembrar: true })).rejects.toThrow('Escolha o tipo');
      expect(await q(`select 1 from banco_regra where tenant_id = $1`, [t])).toHaveLength(0);
    });

    it('o DTO: tipo fora da lista e lembrar que não é booleano são recusados; campo estranho é descartado pela API', () => {
      const erros = (o: any) => validateSync(plainToInstance(ClassificarLancamentoDto, o), { whitelist: true });
      expect(erros({ tipo: 'fornecedor', lembrar: true })).toHaveLength(0);
      expect(erros({ tipo: null })).toHaveLength(0);
      expect(erros({})).toHaveLength(0);
      expect(erros({ tipo: 'inventado' })).toHaveLength(1);
      expect(erros({ lembrar: 'sim' })).toHaveLength(1);
    });
  });

  describe('a lista', () => {
    it('os totais, as situações (Casado e Esperado em 0), filtros, busca sem acento e paginação', async () => {
      const { t, user } = await novaEmpresa();
      await importarConferido(user, null, sgml(BASE));
      const r: any = await svc.listar(t, null, {});
      expect(r.total).toBe(5);
      expect(r.contagem).toEqual({ casado: 0, a_conferir: 2, so_no_banco: 3, esperado: 0, nao_e_da_loja: 0 });
      expect(r.totais).toEqual({ entrou: 232010, saiu: 35065, diferenca: 196945, esperado: 0 });
      expect(r.lista[0].data).toBe('2026-11-08'); // mais recente primeiro
      expect(r.fontes.comDado.sort()).toEqual(['banco', 'ifood', 'maquininha']);
      expect(r.fontes.banco.lidoAte).toBe('2026-11-10');
      expect(r.contas).toEqual([expect.objectContaining({ banco: '341', final: '7654' })]);

      const conferir: any = await svc.listar(t, null, { situacao: 'a_conferir' });
      expect(conferir.filtrados).toBe(2);
      expect(conferir.base).toBe(5); // as situações contam sobre os outros filtros
      expect(conferir.totais.entrou).toBe(82010);
      expect((await svc.listar(t, null, { fonte: 'ifood' })).lista).toHaveLength(1);
      expect((await svc.listar(t, null, { de: '2026-11-03', ate: '2026-11-05' })).filtrados).toBe(2);
      expect((await svc.listar(t, null, { busca: 'tarífa' })).filtrados).toBe(1);
      // O filtro está no `where`: a contagem não depende da página (V39).
      const p: any = await svc.listar(t, null, { limite: 2 });
      expect(p.lista).toHaveLength(2);
      expect(p.filtrados).toBe(5);
      expect((await svc.listar(t, null, { limite: 2, deslocamento: 4 })).lista).toHaveLength(1);
      // A busca não aceita curinga como curinga.
      expect((await svc.listar(t, null, { busca: '%' })).filtrados).toBe(0);
    });

    it('a tela abre no mês do último extrato (fevereiro e virada de ano inclusive)', async () => {
      const { t, user } = await novaEmpresa();
      await importarConferido(user, null, sgml([{ d: '20280110', v: '1,00', f: 'P1', m: 'PIX' }, { d: '20280215', v: '2,00', f: 'P2', m: 'PIX' }], { de: '20280110', ate: '20280215' }));
      const r: any = await svc.listar(t, null, { periodo: 'ultimo' });
      expect(r.periodo).toEqual({ de: '2028-02-01', ate: '2028-02-29' });
      expect(r.filtrados).toBe(1);
      expect(r.total).toBe(2);
      const a = await novaEmpresa();
      await importarConferido(a.user, null, sgml([{ d: '20261231', v: '1,00', f: 'P3', m: 'PIX' }], { de: '20261231', ate: '20261231' }));
      expect(((await svc.listar(a.t, null, { periodo: 'ultimo' })) as any).periodo).toEqual({ de: '2026-12-01', ate: '2026-12-31' });
    });

    it('a busca pelo nome do tipo', async () => {
      const { t, user } = await novaEmpresa();
      await importarConferido(user, null, sgml(BASE));
      const l = (await linhas(t)).find((x) => Number(x.valor_centavos) === -9990);
      await svc.classificar(user, null, l.id, { tipo: 'imposto' });
      expect((await svc.listar(t, null, { busca: 'imposto' })).lista.map((x: any) => x.id)).toEqual([l.id]);
    });

    it('filtro inválido é recusado', async () => {
      const { t } = await novaEmpresa();
      for (const f of [{ de: '2026-02-31' }, { ate: 'ontem' }, { situacao: 'x' }, { fonte: 'x' }, { de: '2026-11-10', ate: '2026-11-01' }]) await expect(svc.listar(t, null, f)).rejects.toThrow();
    });

    it('sem extrato: vazio, e o Banco "nunca"', async () => {
      const { t } = await novaEmpresa();
      expect(await svc.listar(t, null, {})).toMatchObject({ total: 0, contas: [], fontes: { banco: { situacao: 'nunca', lidoAte: null }, comDado: [] } });
    });
  });

  // OS REPASSES DA 99 PELA FINANCIAL API (R4a, mig 549): gravar a fatura e as semanas, casar com o crédito do extrato, a lista
  // com o "Esperado", o detalhe com as partes, a situação da fonte e a leitura com a vez reservada (a 99 simulada). Dados inventados.
  describe('os repasses da 99 (R4a)', () => {
    const svc99 = () => new Food99RepassesService(db);
    const TED_99 = 'TED RECEBIDA 99 TECNOLOGIA';
    const semana = (id: string, saque: string, valor: number, dias: string[] = [], de = somarDias(saque, -9), ate = somarDias(saque, -3)) => ({
      weekPaymentId: id,
      saqueEm: saque,
      valor,
      valorCnpj: valor,
      cerc: 0,
      periodoDe: de,
      periodoAte: ate,
      moeda: 'BRL',
      responsavel: '99',
      dias: dias.map((d) => ({ id: d, valor: null })),
    });
    const daEmpresa = (e: { t: string; lojas: string[] }) => ({ tenantId: e.t, unidadeId: e.lojas[0], integracaoId: randomUUID() });
    const semanaId = async (t: string, w: string) => (await q(`select id::text as id from repasse_99_semana where tenant_id = $1 and week_payment_id = $2`, [t, w]))[0].id as string;
    const integracao99 = async (t: string, loja: string | null, shop = `shop-${t.slice(0, 6)}`) =>
      (
        await admin.query(
          `insert into integracao (tenant_id, unidade_id, canal, ativo, merchant_id, client_id, client_secret) values ($1, $2, '99food', true, $3, 'app-teste', 'segredo-teste') returning id::text as id`,
          [t, loja, shop],
        )
      ).rows[0].id as string;

    it('a migration 549: reaplicar não quebra, RLS ligada e sem política', async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const res: any = await c.query(comTravaDaEmpresa(readFileSync(MIG_REPASSES_99, 'utf8')));
        await c.query('commit');
        const conferencia = (Array.isArray(res) ? res[res.length - 1] : res).rows;
        expect(conferencia.map((x: any) => [x.tabela, x.rls, Number(x.politicas)])).toEqual([
          ['repasse_99_leitura', true, 0],
          ['repasse_99_pedido', true, 0],
          ['repasse_99_semana', true, 0],
        ]);
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });

    it('grava a fatura e as semanas; relidas não duplicam; o valor mudado atualiza', async () => {
      const e = await novaEmpresa();
      const s = svc99();
      const alvo = daEmpresa(e);
      const venda = { orderId: 'P1', orderType: 1, businessTs: 1793000000, mealOriginalAmount: 10000, commissionAmount: -2300, settlementAmount: 7700, dayPaymentId: 'D1' };
      const { linhas: l1 } = linhasDaFatura([venda, { ...venda, orderId: 'P2' }]);
      await s.gravarFaturas(alvo, l1);
      await s.gravarFaturas(alvo, linhasDaFatura([venda, { ...venda, orderId: 'P2' }]).linhas);
      expect(await q(`select count(*)::int as n from repasse_99_pedido where tenant_id = $1`, [e.t])).toEqual([{ n: 2 }]);
      // O mesmo pedido com outra comissão é outra linha? Não: a chave é pedido + tipo + instante + repasse — o repasse mudou,
      // então é outra linha (como a 99 manda o ajuste). O mesmo repasse com outro campo atualiza a linha.
      await s.gravarFaturas(alvo, linhasDaFatura([{ ...venda, mealOriginalAmount: 10001, commissionAmount: -2301 }]).linhas);
      expect(await q(`select refeicao_centavos::int as r, comissao_centavos::int as c from repasse_99_pedido where tenant_id = $1 and pedido_99 = 'P1'`, [e.t])).toEqual([{ r: 10001, c: -2301 }]);

      await s.gravarSemanas(alvo, [semana('W1', '2026-11-04', 21489, ['D1'])]);
      await s.gravarSemanas(alvo, [semana('W1', '2026-11-04', 21490, ['D1'])]);
      expect(await q(`select valor_centavos::int as v, dias from repasse_99_semana where tenant_id = $1`, [e.t])).toEqual([{ v: 21490, dias: [{ id: 'D1', valor: null }] }]);
    });

    it('casa com o crédito: mesmo valor, de 2 dias antes a 5 depois; o que a pessoa marcou como outra coisa e o de outra empresa não casam', async () => {
      const a = await novaEmpresa();
      const b = await novaEmpresa();
      await importarConferido(
        a.user,
        null,
        sgml(
          [
            { d: '20261104', v: '214,89', f: 'C1', m: TED_99 },
            { d: '20261112', v: '214,89', f: 'C2', m: TED_99 },
            { d: '20261120', v: '500,00', f: 'C3', m: 'PIX RECEBIDO' },
            { d: '20261125', v: '100,00', f: 'C4', m: 'PIX RECEBIDO' },
            { d: '20261128', v: '30,00', f: 'C6', m: TED_99 },
          ],
          { de: '20261101', ate: '20261130' },
        ),
      );
      await importarConferido(b.user, null, sgml([{ d: '20261118', v: '100,00', f: 'B4', m: TED_99 }], { de: '20261101', ate: '20261130' }));
      const ls = await linhas(a.t);
      const c = (v: number, d: string) => ls.find((x) => Number(x.valor_centavos) === v && String(x.data instanceof Date ? x.data.toISOString().slice(0, 10) : x.data).startsWith(d));
      await svc.classificar(a.user, null, c(50000, '2026-11-20').id, { tipo: 'transferencia_contas' });

      const s = svc99();
      await s.gravarSemanas(daEmpresa(a), [
        semana('W1', '2026-11-04', 21489),
        semana('W2', '2026-11-11', 21489),
        semana('W3', '2026-11-19', 50000), // o crédito foi marcado como transferência: não casa
        semana('W4', '2026-11-18', 10000), // o crédito é de 25/11 (7 dias depois) e o de 18/11 é da outra empresa
        semana('W5', '2026-11-18', 0), // nada a depositar: nem casa nem aparece
        semana('W6', '2026-11-27', 3000),
        semana('W7', '2026-11-29', 3000), // empata com o W6 no crédito de 28/11: os dois se escolhem só com o W6
      ]);
      expect(await s.casarPendentes(a.t)).toBe(3);
      expect(await s.casarPendentes(a.t)).toBe(0); // de novo, nada muda
      const par = async (w: string) =>
        (await q(`select l.data::text as data, l.situacao, l.fonte, l.tipo from repasse_99_semana s left join banco_lancamento l on l.id = s.lancamento_id where s.tenant_id = $1 and s.week_payment_id = $2`, [a.t, w]))[0];
      expect(await par('W1')).toEqual({ data: '2026-11-04', situacao: 'casado', fonte: '99', tipo: 'venda_99' });
      expect(await par('W2')).toEqual({ data: '2026-11-12', situacao: 'casado', fonte: '99', tipo: 'venda_99' });
      expect(await par('W6')).toEqual({ data: '2026-11-28', situacao: 'casado', fonte: '99', tipo: 'venda_99' });
      for (const w of ['W3', 'W4', 'W5', 'W7']) expect((await par(w)).data).toBeNull();
      expect((await linhas(b.t))[0].situacao).not.toBe('casado');
      expect((await q(`select situacao, tipo from banco_lancamento where id = $1`, [c(50000, '2026-11-20').id]))[0]).toMatchObject({ tipo: 'transferencia_contas' });
      expect((await q(`select situacao from banco_lancamento where id = $1`, [c(50000, '2026-11-20').id]))[0].situacao).not.toBe('casado');

      // A lista: o repasse sem par é "Esperado" (fora do que entrou), o casado some e o crédito traz o par.
      const r: any = await svc.listar(a.t, null, { limite: 50 });
      expect(r.contagem).toMatchObject({ casado: 3, esperado: 3 });
      expect(r.total).toBe(8);
      expect(r.totais).toMatchObject({ entrou: 21489 * 2 + 50000 + 10000 + 3000, esperado: 50000 + 10000 + 3000 });
      const w4 = r.lista.find((x: any) => x.situacao === 'esperado' && x.valor === 10000);
      expect(w4).toMatchObject({ data: '2026-11-18', fonte: '99', tipo: 'venda_99', descricao: 'Repasse da 99 · vendas de 09/11 a 15/11' });
      expect(w4.repasse99).toEqual({ id: await semanaId(a.t, 'W4'), saqueEm: '2026-11-18', periodoDe: '2026-11-09', periodoAte: '2026-11-15' });
      const c1 = r.lista.find((x: any) => x.data === '2026-11-04');
      expect(c1).toMatchObject({ situacao: 'casado', fonte: '99', repasse99: { id: await semanaId(a.t, 'W1'), saqueEm: '2026-11-04' } });
      expect(r.lista.find((x: any) => x.data === '2026-11-25').repasse99).toBeNull();
      expect((await svc.listar(a.t, null, { situacao: 'esperado' })).filtrados).toBe(3);
      expect((await svc.listar(a.t, null, { fonte: '99', limite: 50 })).filtrados).toBe(6);
      expect((await svc.listar(a.t, null, { busca: 'repasse da 99', limite: 50 })).filtrados).toBe(3);
      expect(r.fontes.comDado).toContain('99');
      // A outra empresa não vê os repasses desta.
      expect((await svc.listar(b.t, null, {})).contagem.esperado).toBe(0);

      // O crédito trocado por uma retificação do banco sai: o repasse volta a "Esperado".
      await q(`update banco_lancamento set retificado_em = clock_timestamp() where id = $1`, [c(21489, '2026-11-04').id]);
      expect((await svc.listar(a.t, null, { situacao: 'esperado' })).filtrados).toBe(4);
    });

    it('o repasse sem loja casa em qualquer loja da empresa; com loja, só na dela (V4)', async () => {
      const e = await novaEmpresa(2);
      const [l1, l2] = e.lojas;
      await importarConferido(e.user, l2, sgml([{ d: '20261104', v: '77,00', f: 'L2', m: TED_99 }], { de: '20261101', ate: '20261130' }));
      const s = svc99();
      await s.gravarSemanas({ tenantId: e.t, unidadeId: l1, integracaoId: randomUUID() }, [semana('C1', '2026-11-04', 7700)]);
      expect(await s.casarPendentes(e.t)).toBe(0);
      expect((await svc.listar(e.t, l1, {})).contagem.esperado).toBe(1);
      expect((await svc.listar(e.t, l2, {})).contagem.esperado).toBe(0);
      await s.gravarSemanas({ tenantId: e.t, unidadeId: null, integracaoId: randomUUID() }, [semana('C2', '2026-11-04', 7700)]);
      expect(await s.casarPendentes(e.t)).toBe(1);
      expect((await q(`select lancamento_id is not null as casou from repasse_99_semana where tenant_id = $1 and week_payment_id = 'C2'`, [e.t]))[0].casou).toBe(true);
    });

    it('duas voltas ao mesmo tempo casam o crédito uma vez só', async () => {
      const e = await novaEmpresa();
      await importarConferido(e.user, null, sgml([{ d: '20261104', v: '55,00', f: 'X1', m: TED_99 }], { de: '20261101', ate: '20261130' }));
      await svc99().gravarSemanas(daEmpresa(e), [semana('X1', '2026-11-04', 5500)]);
      const [n1, n2] = await Promise.all([svc99().casarPendentes(e.t), svc99().casarPendentes(e.t)]);
      expect(n1 + n2).toBe(1);
      expect(await q(`select count(*)::int as n from repasse_99_semana where tenant_id = $1 and lancamento_id is not null`, [e.t])).toEqual([{ n: 1 }]);
      expect(await q(`select situacao from banco_lancamento where tenant_id = $1`, [e.t])).toEqual([{ situacao: 'casado' }]);
    });

    it('o detalhe: as partes dos dias do repasse, "Outros ajustes" fecha a conta; sem linhas, sem partes; outra empresa e outra loja não veem', async () => {
      const a = await novaEmpresa();
      const b = await novaEmpresa();
      const s = svc99();
      const alvo = daEmpresa(a);
      await s.gravarFaturas(
        alvo,
        linhasDaFatura([
          { orderId: 'P1', orderType: 1, businessTs: 1793000000, mealOriginalAmount: 10000, commissionAmount: -2300, freeDeliveryOutcome: -500, freeDeliverySubsidy: 400, settlementAmount: 7600, dayPaymentId: 'D1' },
          { orderId: 'P2', orderType: 1, businessTs: 1793000100, mealOriginalAmount: 8000, commissionAmount: -1840, b2pDeliveryAmount: -700, settlementAmount: 5460, dayPaymentId: 'D1' },
          { orderId: 'P2', orderType: 2, businessTs: 1793000200, mealOriginalAmount: -2000, commissionAmount: 460, settlementAmount: -1540, dayPaymentId: 'D2' },
          { orderId: 'P9', orderType: 1, businessTs: 1793000300, mealOriginalAmount: 99999, settlementAmount: 99999, dayPaymentId: 'D9' }, // outra semana
        ]).linhas,
      );
      await s.gravarFaturas(daEmpresa(b), linhasDaFatura([{ orderId: 'B1', orderType: 1, businessTs: 1793000000, mealOriginalAmount: 5000, settlementAmount: 5000, dayPaymentId: 'D1' }]).linhas);
      await s.gravarSemanas(alvo, [semana('W8', '2026-11-04', 11489, ['D1', 'D2']), semana('W9', '2026-11-11', 4000)]);

      const d: any = await svc.repasseDa99(a.t, null, await semanaId(a.t, 'W8'));
      expect(d).toMatchObject({ valor: 11489, saqueEm: '2026-11-04', situacao: 'esperado', credito: null, pedidos: 2, estornos: 1 });
      expect(d.partes.map((p: any) => [p.chave, p.valor])).toEqual([
        ['vendas', 16000],
        ['entrega_gratis_loja', -500],
        ['entrega_gratis_99', 400],
        ['comissao', -3680],
        ['logistica', -700],
        ['outros', 11489 - (16000 - 500 + 400 - 3680 - 700)],
      ]);
      expect(d.partes.reduce((x: number, p: any) => x + p.valor, 0)).toBe(11489);
      expect((await svc.repasseDa99(a.t, null, await semanaId(a.t, 'W9'))).partes).toEqual([]);
      await expect(svc.repasseDa99(b.t, null, await semanaId(a.t, 'W8'))).rejects.toThrow('não encontrado');
      await expect(svc.repasseDa99(a.t, randomUUID(), await semanaId(a.t, 'W8'))).rejects.toThrow('não encontrado');
    });

    it('a fonte da 99: sem integração, nunca lida, em dia, antiga e com erro', async () => {
      const e = await novaEmpresa();
      const situacao = async (atual: string | null = null) => ((await svc.listar(e.t, atual, {})) as any).fontes['99'];
      expect(await situacao()).toEqual({ situacao: 'sem_integracao', lidoEm: null });
      const ig = await integracao99(e.t, e.lojas[0]);
      expect((await situacao()).situacao).toBe('nunca');
      await svc99().garantirLeituras(e.t);
      await q(`update repasse_99_leitura set lido_em = clock_timestamp() where integracao_id = $1`, [ig]);
      expect((await situacao()).situacao).toBe('em_dia');
      expect((await situacao(randomUUID())).situacao).toBe('sem_integracao'); // a integração é de outra loja
      await q(`update repasse_99_leitura set lido_em = clock_timestamp() - interval '2 days' where integracao_id = $1`, [ig]);
      expect((await situacao()).situacao).toBe('antigo');
      await q(`update repasse_99_leitura set erro_em = clock_timestamp(), erro_codigo = '10001' where integracao_id = $1`, [ig]);
      const comErro = await situacao();
      expect(comErro.situacao).toBe('erro');
      expect(semSorteio(comErro)).not.toContain('10001'); // o motivo é da distribuição
    });

    describe('a leitura (a 99 simulada)', () => {
      const appAntes = process.env.FOOD99_APP_ID;
      const segredoAntes = process.env.FOOD99_APP_SECRET;
      beforeEach(() => {
        delete process.env.FOOD99_APP_ID;
        delete process.env.FOOD99_APP_SECRET;
      });
      afterEach(() => {
        jest.restoreAllMocks();
        if (appAntes !== undefined) process.env.FOOD99_APP_ID = appAntes;
        if (segredoAntes !== undefined) process.env.FOOD99_APP_SECRET = segredoAntes;
      });
      const a99 = (falhaNaFatura?: number) => {
        const chamadas: any[] = [];
        jest.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
          const u = new URL(String(url));
          const corpo = JSON.parse(init.body);
          chamadas.push({ caminho: u.pathname, corpo });
          const responder = (j: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(j) }) as any;
          if (u.pathname === '/v3/auth/authtoken/signIn') return responder({ accessToken: 'tok', expiresIn: 7200 });
          const primeira = !chamadas.some((c, i) => i < chamadas.length - 1 && c.caminho === u.pathname);
          if (u.pathname === '/v3/finance/finance/getShopBillDetail') {
            if (falhaNaFatura) return responder({ errno: falhaNaFatura, errmsg: 'recusado' });
            const lista = primeira
              ? [
                  { orderId: 'R1', orderType: 1, businessTs: 1793000000, mealOriginalAmount: 5000, settlementAmount: 3800, dayPaymentId: 'DR' },
                  { orderId: 'R2', orderType: 1, businessTs: 1793000500, mealOriginalAmount: 3000, settlementAmount: 2300, dayPaymentId: 'DR' },
                ]
              : [];
            return responder({ errno: 0, data: { data: lista, total_num: lista.length, total_page: 1, page_size: 200, page_no: 1 } });
          }
          const semanas = primeira ? [{ weekPaymentId: 'WR', withdrawDate: '2026-11-04', withdrawAmount: 6100, settleStartDate: '20261026', settleEndDate: '20261101', dayPaymentIDList: ['DR'], dayPaymentAmountList: [6100] }] : [];
          return responder({ errno: 0, data: { data: semanas, total_num: semanas.length, total_page: 1, page_size: 200, page_no: 1 } });
        });
        return chamadas;
      };
      const leitura = async (ig: string) =>
        (await q(`select lido_em is not null as lido, faturas_ate::text as faturas_ate, falhas, erro_codigo, rodando_por, proxima_em > clock_timestamp() + interval '4 minutes' as espera from repasse_99_leitura where integracao_id = $1`, [ig]))[0];

      it('a vez é reservada: a segunda volta não pega; a reserva vencida volta; a leitura grava e fecha', async () => {
        const e = await novaEmpresa();
        const ig = await integracao99(e.t, e.lojas[0]);
        const s = svc99();
        await s.garantirLeituras(e.t);
        const [r1] = await s.reservar('m1', 5, e.t);
        expect(r1).toMatchObject({ integracaoId: ig, tenantId: e.t, unidadeId: e.lojas[0], appId: 'app-teste', appSecret: 'segredo-teste', faturasAte: null });
        expect(await s.reservar('m2', 5, e.t)).toEqual([]);
        await q(`update repasse_99_leitura set rodando_desde = clock_timestamp() - interval '20 minutes' where integracao_id = $1`, [ig]);
        const [r3] = await s.reservar('m3', 5, e.t);
        expect(r3.integracaoId).toBe(ig);

        // A tentativa que perdeu a vez (m1) grava os dados, mas não fecha a reserva da m3.
        a99();
        await s.lerUma(r1, 'm1');
        expect((await leitura(ig)).rodando_por).toBe('m3');
        jest.restoreAllMocks();

        const chamadas = a99();
        await s.lerUma(r3, 'm3');
        expect(await leitura(ig)).toEqual({ lido: true, faturas_ate: hojeISO(), falhas: 0, erro_codigo: null, rodando_por: null, espera: true });
        // 89 dias = 3 consultas da fatura (31 dias cada) + 2 das semanas (62 dias); o corpo é o da doc.
        const fatura = chamadas.filter((c) => c.caminho === '/v3/finance/finance/getShopBillDetail');
        expect(fatura).toHaveLength(3);
        expect(fatura[0].corpo).toMatchObject({ acceptor_code: `shop-${e.t.slice(0, 6)}`, page_no: 1, page_size: 200, start_date: somarDias(hojeISO(), -89).replace(/-/g, '') });
        expect(chamadas.filter((c) => c.caminho === '/v3/finance/finance/getShopBillWeek')).toHaveLength(2);
        expect(await q(`select count(*)::int as n from repasse_99_pedido where tenant_id = $1`, [e.t])).toEqual([{ n: 2 }]);
        const d: any = await svc.repasseDa99(e.t, null, await semanaId(e.t, 'WR'));
        expect(d).toMatchObject({ valor: 6100, pedidos: 2, partes: [{ chave: 'vendas', valor: 8000 }, { chave: 'outros', valor: -1900 }] });
        // Já lida: a próxima volta não pega antes das 6 h.
        expect(await s.reservar('m4', 5, e.t)).toEqual([]);
      });

      it('a recusa da 99 grava o código, conta a falha e espera; nada fica reservado', async () => {
        const e = await novaEmpresa();
        const ig = await integracao99(e.t, e.lojas[0]);
        const s = svc99();
        await s.garantirLeituras(e.t);
        const [r] = await s.reservar('m1', 5, e.t);
        a99(110004);
        await s.lerUma(r, 'm1');
        expect(await leitura(ig)).toEqual({ lido: false, faturas_ate: null, falhas: 1, erro_codigo: '110004', rodando_por: null, espera: true });
        expect(await s.reservar('m2', 5, e.t)).toEqual([]);
      });
    });
  });

  // A rota de verdade: o envio do arquivo (multipart), o guarda de papel e o mesmo ValidationPipe da API (V100). Só o login é
  // simulado: o usuário vem de um cabeçalho do teste.
  describe('pela API (HTTP)', () => {
    let app: INestApplication;
    let url = '';
    const como = (u: any) => ({ 'x-teste': JSON.stringify(u) });
    const enviar = (rota: string, arq: Buffer, u: any) => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(arq)]), 'extrato.ofx');
      return fetch(`${url}/banco-repasses/${rota}`, { method: 'POST', headers: como(u), body: form });
    };
    // Como a tela atual grava (rodada 10): confere o arquivo e manda a loja e o vínculo dessa prévia junto com ele.
    const enviarConferido = async (arq: Buffer, u: any) => {
      const previa: any = await (await enviar('importar/conferir', arq, u)).json();
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(arq)]), 'extrato.ofx');
      form.append('loja', previa.loja.id);
      form.append('vinculo', previa.vinculo);
      return fetch(`${url}/banco-repasses/importar`, { method: 'POST', headers: como(u), body: form });
    };
    const patch = (id: string, corpo: any, u: any) =>
      fetch(`${url}/banco-repasses/lancamentos/${id}`, { method: 'PATCH', headers: { ...como(u), 'content-type': 'application/json' }, body: JSON.stringify(corpo) });

    const guardasDeVerdade = Reflect.getMetadata(GUARDS_METADATA, BancoRepassesController);

    beforeAll(async () => {
      @Injectable()
      class LoginDeTeste implements CanActivate {
        canActivate(ctx: ExecutionContext) {
          const r = ctx.switchToHttp().getRequest();
          r.user = JSON.parse(r.headers['x-teste'] ?? '{}');
          return true;
        }
      }
      @Module({ controllers: [BancoRepassesController], providers: [{ provide: BancoRepassesService, useValue: svc }] })
      class ModuloDeTeste {}
      // Troca só o login; o guarda de papel continua o de verdade.
      expect(guardasDeVerdade).toEqual([JwtAuthGuard, RolesGuard]);
      Reflect.defineMetadata(GUARDS_METADATA, [LoginDeTeste, RolesGuard], BancoRepassesController);
      app = await NestFactory.create(ModuloDeTeste, { logger: false });
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
      await app.listen(0, '127.0.0.1');
      url = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    });
    afterAll(async () => {
      Reflect.defineMetadata(GUARDS_METADATA, guardasDeVerdade, BancoRepassesController);
      await app?.close();
    });

    it('SGML e XML de ponta a ponta: conferir, importar, listar e classificar', async () => {
      const { t, user } = await novaEmpresa();
      const r1 = await enviar('importar/conferir', sgml(BASE), user);
      expect(r1.status).toBe(201);
      expect(await r1.json()).toMatchObject({ caso: 'ok', novos: 5, recusados: 1 });
      expect(await linhas(t)).toHaveLength(0);

      const r2 = await enviarConferido(sgml(BASE), user);
      expect(await r2.json()).toMatchObject({ novos: 5, repetidos: 0 });
      const r3 = await enviarConferido(xml([{ d: '20261109', v: '-10.00', f: 'X9', m: `PIX ENVIADO ${NOME_CRU}` }]), user);
      expect(await r3.json()).toMatchObject({ novos: 1 });

      const lista: any = await (await fetch(`${url}/banco-repasses?limite=50`, { headers: como(user) })).json();
      expect(lista.total).toBe(6);
      expect(semHexa(lista)).not.toMatch(/FULANO|123\.456\.789|98765/);

      const alvo = lista.lista.find((x: any) => x.valor === -1000);
      expect(alvo.descricao).toBe('PIX ENVIADO · F*** T***');
      const ok = await patch(alvo.id, { tipo: 'retirada_dono', lembrar: true, campoEstranho: 'x' }, user);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ tipo: 'retirada_dono', lembrado: true });
      expect((await patch(alvo.id, { tipo: 'inventado' }, user)).status).toBe(400);
      expect((await patch(alvo.id, { lembrar: 'sim' }, user)).status).toBe(400);
      expect((await patch('nao-e-uuid', { tipo: 'folha' }, user)).status).toBe(400);
    });

    it('sem arquivo e arquivo que não é OFX: recusa clara', async () => {
      const { user } = await novaEmpresa();
      const vazio = await fetch(`${url}/banco-repasses/importar`, { method: 'POST', headers: como(user), body: new FormData() });
      expect(vazio.status).toBe(400);
      expect((await vazio.json()).message).toBe('Escolha o arquivo do extrato.');
      const pdf = await enviar('importar', Buffer.from('%PDF-1.7'), user);
      expect(pdf.status).toBe(400);
      expect((await pdf.json()).message).toContain('Ele veio em PDF');
      const conf = await enviar('importar/conferir', Buffer.from('%PDF-1.7'), user);
      expect(await conf.json()).toMatchObject({ caso: 'nao_abre' });
    });

    // FIN-R9-01 (rodada 9): o seletor de loja é UM para todas as abas — a aba que conferiu na loja A grava depois de outra aba
    // trocar para B. O envio leva a loja e o vínculo da prévia; o cabeçalho (o seletor de agora) não manda mais na gravação.
    const enviarCom = (rota: string, arq: Buffer, u: any, loja: string, campos: Record<string, string> = {}) => {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(arq)]), 'extrato.ofx');
      for (const [k, v] of Object.entries(campos)) form.append(k, v);
      return fetch(`${url}/banco-repasses/${rota}`, { method: 'POST', headers: { ...como(u), 'x-unidade-id': loja }, body: form });
    };

    it('FIN-R9-01: duas abas — a confirmação da prévia da loja A grava em A com o seletor em B; outra loja ou conta = 409; nada em B', async () => {
      const { t, user, lojas } = await novaEmpresa(3);
      const [A, B, C] = lojas;
      const contaDe = (loja: string) => q(`select id from banco_conta where tenant_id = $1 and unidade_id = $2`, [t, loja]);
      // A e C já têm a conta (C com outra, final 7306); B não tem.
      await importarConferido(user, A, sgml([{ d: '20261110', v: '1,00', f: 'AB-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
      await importarConferido(user, C, sgml([{ d: '20261110', v: '2,00', f: 'CB-0', m: 'PIX' }], { conta: '55555-7306' }));
      const arq = sgml([{ d: '20261111', v: '5,00', f: 'AB-5', m: 'PIX A' }], { de: '20261111', ate: '20261111', saldo: '105,00', asof: '20261111' });
      // Aba 1: a prévia na loja A — devolve a loja e o vínculo.
      const previa: any = await (await enviarCom('importar/conferir', arq, user, A)).json();
      expect(previa).toMatchObject({ caso: 'ok', novos: 1, loja: { id: A, nome: 'Loja 1' } });
      expect(previa.vinculo).toMatch(/^[0-9a-f]{64}$/);
      // A aba 2 trocou o seletor para B; a aba 1 confirma: grava em A (antes: em B, criando a conta de B).
      const r = await enviarCom('importar', arq, user, B, { loja: A, vinculo: previa.vinculo });
      expect(r.status).toBe(201);
      expect(await r.json()).toMatchObject({ novos: 1, saldo: true });
      expect((await q(`select l.valor_centavos::int as v from banco_lancamento l join banco_conta c on c.id = l.conta_id where c.unidade_id = $1 order by 1`, [A])).map((x) => x.v)).toEqual([100, 500]);
      expect(await contaDe(B)).toHaveLength(0);
      // O vínculo de A levado a outra loja (C, com outra conta; B, sem conta): 409 pedindo nova conferência — nada gravado.
      for (const outra of [C, B]) {
        const r409 = await enviarCom('importar', arq, user, outra, { loja: outra, vinculo: previa.vinculo });
        expect(r409.status).toBe(409);
        expect((await r409.json()).message).toContain('Confira o arquivo de novo');
      }
      expect(await contaDe(B)).toHaveLength(0);
      expect(await q(`select 1 from banco_lancamento l join banco_conta c on c.id = l.conta_id where c.unidade_id = $1`, [C])).toHaveLength(1);
      // Outro arquivo com o vínculo desta prévia: 409. O vínculo fora do formato: 400.
      const outroArq = sgml([{ d: '20261111', v: '6,00', f: 'AB-6', m: 'PIX' }], { de: '20261111', ate: '20261111' });
      expect((await enviarCom('importar', outroArq, user, A, { loja: A, vinculo: previa.vinculo })).status).toBe(409);
      expect((await enviarCom('importar', arq, user, A, { loja: A, vinculo: 'x' })).status).toBe(400);
    });

    // FIN-R9-01 (rodada 10, instalação mista): a aba com a TELA ANTERIOR à rodada 9 ainda aberta e o servidor novo. Ela não manda a
    // loja nem o vínculo; antes a gravação voltava à loja do cabeçalho — A ficava em R$ 100 e B ganhava o crédito de R$ 5, o saldo de
    // R$ 105 e a conta. Agora o vínculo é obrigatório: 409 `EXTRATO_TELA_ANTIGA` pedindo recarregar, nada gravado em loja nenhuma.
    it('FIN-R9-01 (rodada 10): a tela ANTERIOR (sem a loja e o vínculo da prévia) recebe 409 EXTRATO_TELA_ANTIGA — B intacta, A igual', async () => {
      const { t, user, lojas } = await novaEmpresa(2);
      const [A, B] = lojas;
      await importarConferido(user, A, sgml([{ d: '20261110', v: '1,00', f: 'TA-0', m: 'PIX' }], { de: '20261110', ate: '20261110', saldo: '100,00', asof: '20261110' }));
      const arq = sgml([{ d: '20261111', v: '5,00', f: 'TA-5', m: 'PIX A' }], { de: '20261111', ate: '20261111', saldo: '105,00', asof: '20261111' });
      // A aba antiga conferiu em A (a prévia de hoje ainda devolve o vínculo, a tela antiga é que não o guarda).
      expect(await (await enviarCom('importar/conferir', arq, user, A)).json()).toMatchObject({ caso: 'ok', novos: 1 });
      const lancamentosDe = (loja: string) =>
        q(`select l.valor_centavos::int as v from banco_lancamento l join banco_conta c on c.id = l.conta_id where c.unidade_id = $1 order by 1`, [loja]);
      const saldosDe = (loja: string) =>
        q(`select saldo_centavos::int as s from banco_importacao where unidade_id = $1 and saldo_centavos is not null order by 1`, [loja]);
      const importacoes = async () => (await q(`select 1 from banco_importacao where tenant_id = $1`, [t])).length;
      const antes = { lancamentos: await lancamentosDe(A), saldos: await saldosDe(A), importacoes: await importacoes() };
      // A outra aba trocou o seletor para B; a aba antiga grava SEM a loja e o vínculo (e também com o seletor ainda em A).
      for (const cabecalho of [B, A]) {
        const r = await enviarCom('importar', arq, user, cabecalho);
        expect(r.status).toBe(409);
        expect(await r.json()).toMatchObject({ code: 'EXTRATO_TELA_ANTIGA', message: MSG_EXTRATO_TELA_ANTIGA });
      }
      // Só a loja, sem o vínculo: a mesma recusa.
      expect(await (await enviarCom('importar', arq, user, B, { loja: A })).json()).toMatchObject({ code: 'EXTRATO_TELA_ANTIGA' });
      expect(await q(`select 1 from banco_conta where tenant_id = $1 and unidade_id = $2`, [t, B])).toHaveLength(0);
      expect(await lancamentosDe(B)).toEqual([]);
      expect({ lancamentos: await lancamentosDe(A), saldos: await saldosDe(A), importacoes: await importacoes() }).toEqual(antes);
      expect(antes).toEqual({ lancamentos: [{ v: 100 }], saldos: [{ s: 10000 }], importacoes: 1 }); // A segue em R$ 100
      // O arquivo que não abre segue com a recusa dele (400), antes da falta do vínculo.
      expect((await enviarCom('importar', Buffer.from('%PDF-1.7'), user, A)).status).toBe(400);
    });

    it('arquivo de outra conta na gravação: 409 com a frase', async () => {
      const { user, lojas } = await novaEmpresa();
      await importarConferido(user, null, sgml(BASE));
      // A conferência de hoje já diz "outra conta" e não oferece gravar; a gravação confere de novo (defesa) com um vínculo certo.
      const outra = sgml(BASE, { conta: '55555-7306' });
      const r = await enviarCom('importar', outra, user, lojas[0], await previaDe(user, null, outra));
      expect(r.status).toBe(409);
      expect((await r.json()).message).toContain('conta final 7306');
    });

    it.each(['gerente', 'suporte', 'supervisao', 'execucao'])('%s: 403 em TODA rota, sem nenhum dado na resposta', async (categoria) => {
      const dono = await novaEmpresa();
      await importarConferido(dono.user, null, sgml(BASE));
      const [l] = await linhas(dono.t);
      const outro = { colaboradorId: randomUUID(), tenantId: dono.t, categoria };
      const respostas = [
        await fetch(`${url}/banco-repasses`, { headers: como(outro) }),
        await enviar('importar/conferir', sgml(BASE), outro),
        await enviar('importar', sgml(BASE), outro),
        await patch(l.id, { tipo: 'folha' }, outro),
      ];
      for (const r of respostas) {
        expect(r.status).toBe(403);
        const corpo = await r.text();
        expect(corpo).not.toMatch(/total|contagem|lista|valor|final/);
      }
      expect((await linhas(dono.t)).every((x) => x.tipo === null)).toBe(true);
    });
  });

  describe('quem pode', () => {
    it('OUTRA EMPRESA não lê, não classifica nem enxerga pela loja', async () => {
      const a = await novaEmpresa();
      const b = await novaEmpresa();
      await importarConferido(a.user, null, sgml(BASE));
      const [l] = await linhas(a.t);
      expect(await svc.listar(b.t, null, {})).toMatchObject({ total: 0, lista: [], contas: [] });
      expect(await svc.listar(b.t, a.lojas[0], {})).toMatchObject({ total: 0, lista: [] });
      await expect(svc.classificar(b.user, null, l.id, { tipo: 'folha' })).rejects.toThrow('não encontrado');
      expect((await q(`select tipo from banco_lancamento where id = $1`, [l.id]))[0].tipo).toBeNull();
    });

    it('a outra empresa com o mesmo arquivo tem chaves próprias (o sal é da empresa)', async () => {
      const a = await novaEmpresa();
      const b = await novaEmpresa();
      await importarConferido(a.user, null, sgml(BASE));
      await importarConferido(b.user, null, sgml(BASE));
      const ca = (await linhas(a.t)).map((x) => x.chave).sort();
      const cb = (await linhas(b.t)).map((x) => x.chave).sort();
      expect(ca).toHaveLength(5);
      expect(cb).toHaveLength(5);
      expect(ca.filter((x) => cb.includes(x))).toHaveLength(0);
    });

    const contexto = (categoria: string, handler: any): ExecutionContext =>
      ({ getHandler: () => handler, getClass: () => BancoRepassesController, switchToHttp: () => ({ getRequest: () => ({ user: { categoria, tenantId: 'x' } }) }) }) as any;

    it.each(['listar', 'conferir', 'importar', 'classificar', 'repasseDa99'])('rota "%s": só o presidente passa; gerente, suporte e os demais são recusados', (nome) => {
      const guard = new RolesGuard(new Reflector());
      const h = (BancoRepassesController.prototype as any)[nome];
      expect(guard.canActivate(contexto('presidente', h))).toBe(true);
      for (const c of ['gerente', 'suporte', 'supervisao', 'execucao']) expect(() => guard.canActivate(contexto(c, h))).toThrow(ForbiddenException);
    });

    it('a classe inteira exige presidente, com os guardas, e é só da nuvem', () => {
      expect(Reflect.getMetadata(ROLES_KEY, BancoRepassesController)).toEqual(['presidente']);
      expect(Reflect.getMetadata(CLOUD_ONLY, BancoRepassesController)).toBe(true);
      expect(Reflect.getMetadata(GUARDS_METADATA, BancoRepassesController)).toEqual(expect.arrayContaining([RolesGuard]));
      expect(CLOUD_ONLY_MODULES as readonly string[]).toContain('BancoRepassesModule');
    });
  });
});
