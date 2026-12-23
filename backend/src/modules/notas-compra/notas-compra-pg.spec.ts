import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { SefazInalcancavel } from '../fiscal/sefaz/soap';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { NotasCompraController } from './notas-compra.controller';
import { NotasCompraRotina } from './notas-compra.rotina';
import { NotasCompraService } from './notas-compra.service';
import {
  certificadoDeTeste,
  chaveDeTeste,
  CNPJ_DA_LOJA,
  CNPJ_DO_FORNECEDOR,
  notaAutorizada,
  resumoDaNota,
  resumoDoEvento,
  retornoDaDistribuicao,
  retornoDoEvento,
} from './notas-compra.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As notas de compra pela SEFAZ (fase N1; mig 612, só nuvem) contra Postgres de verdade. A SEFAZ é SEMPRE falsa (as respostas
// montadas pelos leiautes das NT) e o certificado é de teste (nasce na hora, autoassinado por uma "AC DE TESTE"): nenhum
// certificado real, nenhuma SEFAZ real. Cobre: ligar a loja (só o presidente; o CNPJ em uma fila só), a fila (as páginas, a
// posição na mesma transação, a espera de 1 hora, o bloqueio, a vez de uma busca por fila, a vez perdida no meio), a nota inteira
// conferida × recusada, a busca pela chave (o teto de 20 por hora reservado no banco), o que o gerente vê, o PIN de aprovação (o
// errado, o teto da nota, sem PIN), a resposta registrada, a incerta reenviada IGUAL, a Ciência automática (só autorizada, no
// prazo, a recusada não volta), as respostas feitas fora do Regem, o certificado que não serve e o aviso do certificado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('notas-compra-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const PIN = '730951';
const PIN_ERRADO = '111111';
const nsu = (n: number) => String(n).padStart(15, '0');
const codigo = (code: string) => ({ response: expect.objectContaining({ code }) });
const minutosAte = (t: unknown) => (new Date(t as string).getTime() - Date.now()) / 60_000;

describe('rotas e rotina das notas de compra', () => {
  it('só na nuvem; o presidente e o gerente leem; só o presidente liga, autoriza e responde', () => {
    expect(Reflect.getMetadata(CLOUD_ONLY, NotasCompraController)).toBe(true);
    expect(Reflect.getMetadata(ROLES_KEY, NotasCompraController)).toEqual(['presidente', 'gerente']);
    for (const m of ['ligar', 'desligar', 'autorizarCiencia', 'desligarCiencia', 'responder', 'pin'] as const)
      expect([m, Reflect.getMetadata(ROLES_KEY, (NotasCompraController.prototype as any)[m])]).toEqual([m, ['presidente']]);
    for (const m of ['listar', 'situacao', 'detalhe', 'buscarPelaChave'] as const)
      expect([m, Reflect.getMetadata(ROLES_KEY, (NotasCompraController.prototype as any)[m])]).toEqual([m, undefined]);
  });

  it('a rotina é desligada de fábrica: só com NOTAS_SEFAZ=1 e nunca no servidor da loja', async () => {
    const antes = { n: process.env.NOTAS_SEFAZ, e: process.env.EDGE_MODE };
    const notas = { volta: jest.fn().mockResolvedValue({ filas: 0, paginas: 0, notas: 0, ciencias: 0, reenvios: 0 }) };
    const rotina = new NotasCompraRotina(notas as any);
    try {
      delete process.env.EDGE_MODE;
      delete process.env.NOTAS_SEFAZ;
      await rotina.rodar();
      expect(notas.volta).not.toHaveBeenCalled();
      process.env.NOTAS_SEFAZ = '1';
      process.env.EDGE_MODE = 'true';
      await rotina.rodar();
      expect(notas.volta).not.toHaveBeenCalled();
      delete process.env.EDGE_MODE;
      await rotina.rodar();
      expect(notas.volta).toHaveBeenCalledTimes(1);
      // O banco sem a 612 não derruba a rotina.
      notas.volta.mockRejectedValueOnce(Object.assign(new Error('relation "nota_compra_fila" does not exist'), { code: '42P01' }));
      await expect(rotina.rodar()).resolves.toBeUndefined();
    } finally {
      for (const [k, v] of [['NOTAS_SEFAZ', antes.n], ['EDGE_MODE', antes.e]] as const)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  });
});

type Resposta = string | Error | ((p: any) => string | Promise<string>);
async function responderComo(r: Resposta | null | undefined, p: any): Promise<string> {
  if (r == null) throw new Error('o teste não preparou a resposta da SEFAZ');
  if (r instanceof Error) throw r;
  if (typeof r === 'function') return r(p);
  return r;
}

descrever('notas de compra pela SEFAZ · Postgres', () => {
  let pool: Pool;
  let db: any;
  let svc: NotasCompraService;
  const auditoria: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  let centro = '';
  let praia = '';
  let fora = '';
  let credT = '';
  let filaId = '';
  const gente: Record<string, string> = {};
  const antes = { edge: process.env.EDGE_MODE, amb: process.env.NOTAS_SEFAZ_AMBIENTE };
  const certDaLoja = certificadoDeTeste(CNPJ_DA_LOJA);
  const certDoFornecedor = certificadoDeTeste(CNPJ_DO_FORNECEDOR, { razao: 'FORNECEDOR DE TESTE LTDA' });
  let certAtual = certDaLoja;
  const ch = (n: number) => chaveDeTeste(n);

  // A SEFAZ falsa: cada chamada anotada; a resposta da fila preparada, senão a padrão.
  const sefaz = {
    dist: [] as any[],
    evt: [] as any[],
    proximasDist: [] as Resposta[],
    proximosEvt: [] as Resposta[],
    padraoDist: null as Resposta | null,
    padraoEvt: null as Resposta | null,
    async distribuir(p: any) {
      this.dist.push(p);
      return responderComo(this.proximasDist.shift() ?? this.padraoDist, p);
    },
    async enviarEvento(p: any) {
      this.evt.push(p);
      return responderComo(this.proximosEvt.shift() ?? this.padraoEvt, p);
    },
  };
  const abrir = async () => ({ credencialId: credT, cert: certAtual });

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const aplicar = (arq: string, forcar = false) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (forcar || !(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const registrar = {
    // O PIN errado conta pela auditoria (o teto do dia): grava a linha de verdade.
    registrar: async (e: any) => {
      auditoria.push(e);
      await q(`insert into audit_log (tenant_id, actor_id, tipo, acao, detalhe) values ($1, $2, $3, $4, $5)`, [e.tenantId, e.atorId, e.tipo, e.acao, JSON.stringify(e.detalhe ?? {})]);
    },
  } as any;
  const paulo = () => ({ tenantId: T, colaboradorId: gente.paulo, categoria: 'presidente', nome: 'Paulo' }) as any;
  const pedro = () => ({ tenantId: T, colaboradorId: gente.pedro, categoria: 'presidente', nome: 'Pedro' }) as any;
  const pia = () => ({ tenantId: T, colaboradorId: gente.pia, categoria: 'presidente', nome: 'Pia' }) as any;
  const gerson = () => ({ tenantId: T, colaboradorId: gente.gerson, categoria: 'gerente', nome: 'Gerson', permissoes: {} }) as any;
  const tadeu = () => ({ tenantId: T2, colaboradorId: gente.tadeu, categoria: 'presidente', nome: 'Tadeu' }) as any;

  const fila = async () => (await q(`select * from nota_compra_fila where id = $1`, [filaId]))[0];
  const nota = async (chave: string) => (await q(`select * from nota_compra where tenant_id = $1 and chave = $2`, [T, chave]))[0];
  const devida = () => q(`update nota_compra_fila set proxima_busca_em = now() - interval '1 second', em_busca_marca = null, em_busca_ate = null where id = $1`, [filaId]);
  const usos = (para: string) => q(`select * from fiscal_certificado_uso where tenant_id = $1 and para = $2 order by em`, [T, para]);
  const esperarAte = async (cond: () => boolean) => {
    for (let i = 0; i < 250; i++) {
      if (cond()) return;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    throw new Error('a condição não chegou');
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como nuvem (V44)
    delete process.env.NOTAS_SEFAZ_AMBIENTE; // produção (o padrão)
    pool = new Pool({ connectionString: URL_PG, application_name: `notas-compra-pg-${process.pid}` });
    db = drizzle(pool, { schema });
    await aplicar('598_mister_pin_de_aprovacao.sql');
    await aplicar('612_notas_compra_sefaz.sql');
    await aplicar('612_notas_compra_sefaz.sql', true); // idempotente: a segunda vez não muda nada nem falha
    svc = new NotasCompraService(db, sefaz as any, registrar, abrir);

    await q(`insert into empresa (id, nome) values ($1, 'teste notas de compra'), ($2, 'outra empresa das notas')`, [T, T2]);
    [{ id: centro }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id::text as id`, [T]);
    [{ id: praia }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Praia') returning id::text as id`, [T]);
    [{ id: fora }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Fora') returning id::text as id`, [T2]);
    const [{ id: fPres }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Dono', 'presidente') returning id::text as id`, [T]);
    const [{ id: fGer }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente', 'gerente') returning id::text as id`, [T]);
    const [{ id: fPres2 }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Dono', 'presidente') returning id::text as id`, [T2]);
    for (const [k, t, l, f] of [
      ['paulo', T, centro, fPres],
      ['pedro', T, centro, fPres],
      ['pia', T, centro, fPres],
      ['gerson', T, centro, fGer],
      ['tadeu', T2, fora, fPres2],
    ] as const)
      [{ id: gente[k] }] = await q(
        `insert into colaborador (tenant_id, nome, unidade_id, vinculo, status, funcao_id) values ($1, $2, $3, 'clt', 'ativo', $4) returning id::text as id`,
        [t, k[0].toUpperCase() + k.slice(1), l, f],
      );
    // O Paulo e o Pedro têm o PIN de aprovação; a Pia, não.
    for (const p of ['paulo', 'pedro'])
      await q(`insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, 'v1:teste')`, [T, gente[p], await bcrypt.hash(PIN, 4)]);
    // O cadastro fiscal: o CNPJ do Centro (a Praia não tem) e o da loja da outra empresa — o MESMO CNPJ (a conta errada).
    await q(`insert into fiscal_config (tenant_id, unidade_id, ativo, cnpj, codigo_uf) values ($1, $2, false, '12.345.678/0001-95', 35), ($3, $4, false, $5, 35)`, [
      T,
      centro,
      T2,
      fora,
      CNPJ_DA_LOJA,
    ]);
    // O certificado da empresa (a linha pública: nada real — o arquivo é falso e o teste abre o certificado de teste).
    [{ id: credT }] = await q(
      `insert into fiscal_credencial (tenant_id, unidade_id, cert_pfx_cifrado, cert_cnpj, cert_valido_ate) values ($1, null, 'x', $2, now() + interval '365 days') returning id::text as id`,
      [T, CNPJ_DA_LOJA],
    );
    await q(`insert into fiscal_credencial (tenant_id, unidade_id, cert_pfx_cifrado, cert_cnpj, cert_valido_ate) values ($1, null, 'x', $2, now() + interval '365 days')`, [
      T2,
      CNPJ_DA_LOJA,
    ]);
  });

  afterAll(async () => {
    for (const [k, v] of [['EDGE_MODE', antes.edge], ['NOTAS_SEFAZ_AMBIENTE', antes.amb]] as const)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    if (!pool) return;
    for (const t of [T, T2])
      for (const tab of [
        'fiscal_certificado_uso',
        'nota_compra_resposta',
        'nota_compra_evento',
        'nota_compra',
        'nota_compra_fila',
        'nota_compra_ciencia',
        'mister_aprovacao',
        'fiscal_credencial',
        'fiscal_config',
        'colaborador',
        'funcao',
        'unidade',
      ])
        await pool.query(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
    await pool.query(`delete from empresa where id = any($1::uuid[])`, [[T, T2]]).catch(() => {});
    await pool.end();
  });

  it('ligar a loja: só o presidente, com o "só o Regem busca", com o CNPJ e o certificado; o CNPJ numa fila só', async () => {
    await expect(svc.ligarLoja(gerson(), centro, centro, { soORegemBusca: true })).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    await expect(svc.ligarLoja(paulo(), null, centro, {})).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    await expect(svc.ligarLoja(paulo(), null, centro, { soORegemBusca: true, outro: 1 })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    await expect(svc.ligarLoja(paulo(), null, praia, { soORegemBusca: true })).rejects.toMatchObject(codigo('SEM_CNPJ'));
    await expect(svc.ligarLoja(paulo(), null, fora, { soORegemBusca: true })).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));

    // A outra empresa liga o MESMO CNPJ primeiro: esta recebe 409 sem o nome da loja de lá.
    await svc.ligarLoja(tadeu(), null, fora, { soORegemBusca: true });
    const recusa = await svc.ligarLoja(paulo(), null, centro, { soORegemBusca: true }).catch((e) => e);
    expect(recusa).toMatchObject(codigo('CNPJ_JA_LIGADO'));
    expect(recusa.response.message).not.toMatch(/Fora/);
    await svc.desligarLoja(tadeu(), null, fora);
    // O certificado vencido: a loja não liga (conferido antes de gravar).
    await q(`update fiscal_credencial set cert_valido_ate = now() - interval '1 day' where tenant_id = $1`, [T2]);
    await expect(svc.ligarLoja(tadeu(), null, fora, { soORegemBusca: true })).rejects.toMatchObject(codigo('CERTIFICADO_VENCIDO'));
    await q(`update fiscal_credencial set cert_valido_ate = now() + interval '365 days' where tenant_id = $1`, [T2]);

    const ligada = await svc.ligarLoja(paulo(), null, centro, { soORegemBusca: true });
    expect(ligada).toMatchObject({ unidadeId: centro, loja: 'Centro', cnpj: CNPJ_DA_LOJA, ligada: true, ligadaPorNome: 'Paulo', consultasPelaChaveRestam: 20 });
    expect(ligada?.certificado).toMatchObject({ vencido: false, daMesmaEmpresa: true });
    [{ id: filaId }] = await q(`select id::text as id from nota_compra_fila where tenant_id = $1 and unidade_id = $2`, [T, centro]);
    // Ligar de novo não muda quem ligou nem a posição.
    await svc.ligarLoja(pedro(), null, centro, { soORegemBusca: true });
    expect(await fila()).toMatchObject({ ligada: true, ligada_por_nome: 'Paulo', ult_nsu: nsu(0), ambiente: '1' });

    // A Praia com o MESMO CNPJ (o cadastro errado): 409 com o nome da loja desta empresa.
    await q(`insert into fiscal_config (tenant_id, unidade_id, ativo, cnpj, codigo_uf) values ($1, $2, false, $3, 35)`, [T, praia, CNPJ_DA_LOJA]);
    const naPraia = await svc.ligarLoja(paulo(), null, praia, { soORegemBusca: true }).catch((e) => e);
    expect(naPraia).toMatchObject(codigo('CNPJ_JA_LIGADO'));
    expect(naPraia.response.message).toContain('pela loja Centro');
    await q(`delete from fiscal_config where tenant_id = $1 and unidade_id = $2`, [T, praia]);
    expect(auditoria.filter((a) => a.acao === 'notas_compra_ligar' && a.tenantId === T).length).toBeGreaterThanOrEqual(2);
  });

  it('a fila: as páginas na hora, a posição junto com as notas, o evento antes da nota e a espera de 1 hora', async () => {
    const chave1 = ch(1);
    const chave2 = ch(2);
    const chave3 = ch(3);
    sefaz.proximasDist.push(
      retornoDaDistribuicao({
        cStat: '138',
        ultNSU: nsu(2),
        maxNSU: nsu(4),
        docs: [
          { nsu: nsu(1), schema: 'resNFe_v1.01.xsd', xml: resumoDaNota({ chave: chave1 }) },
          // O cancelamento chega ANTES da nota: vale quando ela chegar.
          { nsu: nsu(2), schema: 'resEvento_v1.01.xsd', xml: resumoDoEvento({ chave: chave2, tpEvento: '110111' }) },
        ],
      }),
      retornoDaDistribuicao({
        cStat: '138',
        ultNSU: nsu(4),
        maxNSU: nsu(4),
        docs: [
          { nsu: nsu(3), schema: 'resNFe_v1.01.xsd', xml: resumoDaNota({ chave: chave2 }) },
          { nsu: nsu(4), schema: 'procNFe_v4.00.xsd', xml: notaAutorizada({ chave: chave3, certDoEmitente: certDoFornecedor }) },
        ],
      }),
    );
    const r = await svc.volta(T);
    expect(r).toMatchObject({ filas: 1, paginas: 2, notas: 3, ciencias: 0, reenvios: 0 });
    expect(sefaz.dist).toHaveLength(2);
    expect(sefaz.dist[0].pedidoXml).toContain(`<ultNSU>${nsu(0)}</ultNSU>`);
    expect(sefaz.dist[0].pedidoXml).toContain(`<CNPJ>${CNPJ_DA_LOJA}</CNPJ>`);
    expect(sefaz.dist[1].pedidoXml).toContain(`<ultNSU>${nsu(2)}</ultNSU>`);
    expect(sefaz.dist[0].cert).toBe(certDaLoja);

    const f = await fila();
    expect(f).toMatchObject({ ult_nsu: nsu(4), max_nsu: nsu(4), ultimo_desfecho: 'em_dia', ultimo_cstat: '138', falhas_seguidas: 0, em_busca_marca: null });
    expect(minutosAte(f.proxima_busca_em)).toBeGreaterThan(64);
    expect(minutosAte(f.proxima_busca_em)).toBeLessThan(66);

    expect(await nota(chave1)).toMatchObject({ forma: 'resumo', valor: '36.00', situacao_sefaz: '1', somos_destinatario: true, emitente_documento: CNPJ_DO_FORNECEDOR, nsu: nsu(1) });
    const n1 = await q(`select to_char(prazo_resposta_em, 'YYYY-MM-DD') as p, to_char(ultimo_dia_seguro, 'YYYY-MM-DD') as s from nota_compra where tenant_id = $1 and chave = $2`, [T, chave1]);
    expect(n1[0]).toEqual({ p: '2027-03-20', s: '2027-03-15' }); // 90 dias da emissão (20/12/2026) e 5 antes (NS-7)
    expect(await nota(chave2)).toMatchObject({ situacao_sefaz: '3' });
    expect((await nota(chave2)).cancelada_em).not.toBeNull();
    expect(await nota(chave3)).toMatchObject({ forma: 'completa', conferencia: 'ok', valor: '36.00', somos_destinatario: true });

    const u = await usos('busca_notas');
    expect(u.map((x) => [x.resultado, x.cstat, x.credencial_id])).toEqual([
      ['continua', '138', credT],
      ['em_dia', '138', credT],
    ]);

    // Antes da hora, nenhuma chamada; no servidor da loja, nada roda.
    expect(await svc.volta(T)).toMatchObject({ filas: 0 });
    process.env.EDGE_MODE = 'true';
    expect(await svc.volta(T)).toEqual({ filas: 0, paginas: 0, notas: 0, ciencias: 0, reenvios: 0 });
    delete process.env.EDGE_MODE;
    expect(sefaz.dist).toHaveLength(2);
  });

  it('nada novo (137) espera 1 hora; o bloqueio (656) pausa também a busca pela chave', async () => {
    await devida();
    sefaz.proximasDist.push(retornoDaDistribuicao({ cStat: '137', xMotivo: 'Nenhum documento localizado', ultNSU: nsu(4), maxNSU: nsu(4) }));
    expect(await svc.buscarNaFila(filaId)).toEqual({ paginas: 1, notas: 0, desfecho: 'nada_novo' });
    let f = await fila();
    expect(f).toMatchObject({ ult_nsu: nsu(4), ultimo_desfecho: 'nada_novo', bloqueada_ate: null });
    expect(minutosAte(f.proxima_busca_em)).toBeGreaterThan(64);

    await devida();
    sefaz.proximasDist.push(retornoDaDistribuicao({ cStat: '656', xMotivo: 'Consumo indevido', ultNSU: nsu(4) }));
    expect((await svc.buscarNaFila(filaId))?.desfecho).toBe('bloqueado');
    f = await fila();
    expect(minutosAte(f.bloqueada_ate)).toBeGreaterThan(64);
    expect(minutosAte(f.proxima_busca_em)).toBeGreaterThan(64);
    expect(f.falhas_seguidas).toBe(1);
    const chamadas = sefaz.dist.length;
    await expect(svc.buscarPelaChave(paulo(), null, { chave: ch(9), unidadeId: centro })).rejects.toMatchObject(codigo('SEFAZ_PEDIU_PAUSA'));
    expect(sefaz.dist).toHaveLength(chamadas);
    expect((await svc.situacao(paulo(), centro)).lojas[0].bloqueadaAte).not.toBeNull();
    await q(`update nota_compra_fila set bloqueada_ate = null where id = $1`, [filaId]);
  });

  it('a SEFAZ não respondeu: tenta de novo em 15 minutos, sem andar a posição', async () => {
    await devida();
    sefaz.proximasDist.push(new SefazInalcancavel('tempo esgotado'));
    expect((await svc.buscarNaFila(filaId))?.desfecho).toBe('sem_resposta');
    const f = await fila();
    expect(f).toMatchObject({ ult_nsu: nsu(4), ultimo_desfecho: 'sem_resposta', falhas_seguidas: 2 });
    expect(minutosAte(f.proxima_busca_em)).toBeGreaterThan(14);
    expect(minutosAte(f.proxima_busca_em)).toBeLessThan(16);
  });

  it('uma busca de cada vez por fila (V151): a segunda volta não chama a SEFAZ', async () => {
    await devida();
    let soltar!: () => void;
    const portao = new Promise<void>((ok) => (soltar = ok));
    const antes = sefaz.dist.length;
    sefaz.proximasDist.push(async () => {
      await portao;
      return retornoDaDistribuicao({ cStat: '137', ultNSU: nsu(4), maxNSU: nsu(4) });
    });
    const primeira = svc.buscarNaFila(filaId);
    await esperarAte(() => sefaz.dist.length === antes + 1);
    expect(await svc.buscarNaFila(filaId)).toBeNull();
    expect(await svc.volta(T)).toMatchObject({ filas: 0 });
    soltar();
    expect((await primeira)?.desfecho).toBe('nada_novo');
    expect(sefaz.dist).toHaveLength(antes + 1);
    expect((await fila()).em_busca_marca).toBeNull();
  });

  it('a vez perdida no meio da chamada: nada da página é gravado, nem a posição', async () => {
    await devida();
    const chave5 = ch(5);
    sefaz.proximasDist.push(async () => {
      // Outra volta pega a vez enquanto esta espera a SEFAZ (o processo travou além dos 5 minutos).
      await q(`update nota_compra_fila set em_busca_marca = gen_random_uuid() where id = $1`, [filaId]);
      return retornoDaDistribuicao({ cStat: '138', ultNSU: nsu(5), maxNSU: nsu(5), docs: [{ nsu: nsu(5), schema: 'resNFe_v1.01.xsd', xml: resumoDaNota({ chave: chave5 }) }] });
    });
    expect(await svc.buscarNaFila(filaId)).toEqual({ paginas: 1, notas: 0, desfecho: 'em_dia' });
    expect(await nota(chave5)).toBeUndefined();
    expect((await fila()).ult_nsu).toBe(nsu(4));
    expect((await usos('busca_notas')).some((u) => u.referencia === nsu(5))).toBe(false);
  });

  it('a nota inteira: a conferida vira completa; a adulterada fica recusada e nunca por cima da boa; o resumo não volta atrás', async () => {
    await devida();
    const chave1 = ch(1);
    const chave3 = ch(3);
    const chave6 = ch(6);
    const adulterada = (chave: string) => notaAutorizada({ chave, certDoEmitente: certDoFornecedor }).replace('<vNF>36.00</vNF>', '<vNF>360.00</vNF>');
    sefaz.proximasDist.push(
      retornoDaDistribuicao({
        cStat: '138',
        ultNSU: nsu(8),
        maxNSU: nsu(8),
        docs: [
          { nsu: nsu(5), schema: 'procNFe_v4.00.xsd', xml: adulterada(chave6) },
          { nsu: nsu(6), schema: 'resNFe_v1.01.xsd', xml: resumoDaNota({ chave: chave3, valor: 999 }) },
          { nsu: nsu(7), schema: 'procNFe_v4.00.xsd', xml: notaAutorizada({ chave: chave1, certDoEmitente: certDoFornecedor }) },
          { nsu: nsu(8), schema: 'procNFe_v4.00.xsd', xml: adulterada(chave3) },
        ],
      }),
    );
    const r = await svc.buscarNaFila(filaId);
    expect(r).toMatchObject({ desfecho: 'em_dia' });
    expect(sefaz.dist.at(-1).pedidoXml).toContain(`<ultNSU>${nsu(4)}</ultNSU>`); // a página perdida é pedida de novo
    const n6 = await nota(chave6);
    expect(n6).toMatchObject({ forma: 'resumo', conferencia: 'recusada', xml_completo: null });
    expect(n6.xml_recusado).toContain(chave6);
    expect(n6.conferencia_motivo).toBeTruthy();
    expect(await nota(chave3)).toMatchObject({ forma: 'completa', conferencia: 'ok', valor: '36.00', xml_recusado: null });
    expect(await nota(chave1)).toMatchObject({ forma: 'completa', conferencia: 'ok' });
    expect((await fila()).ult_nsu).toBe(nsu(8));
  });

  it('buscar pela chave: só modelo 55; a nota que já está volta sem chamar; o teto de 20 por hora reservado no banco (V98)', async () => {
    await expect(svc.buscarPelaChave(paulo(), null, { chave: 'abc' })).rejects.toMatchObject(codigo('CHAVE_INVALIDA'));
    await expect(svc.buscarPelaChave(paulo(), null, { chave: chaveDeTeste(30, { modelo: '65' }) })).rejects.toMatchObject(codigo('SO_MODELO_55'));
    await expect(svc.buscarPelaChave(paulo(), null, { chave: ch(31), outro: 1 })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    await expect(svc.buscarPelaChave(paulo(), null, { chave: ch(31) })).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
    await expect(svc.buscarPelaChave(paulo(), null, { chave: ch(31), unidadeId: praia })).rejects.toMatchObject(codigo('LOJA_DESLIGADA'));

    // A nota que já está inteira: o gerente da loja a vê, sem o valor, sem chamar a SEFAZ.
    const chamadas = sefaz.dist.length;
    const ja = await svc.buscarPelaChave(gerson(), centro, { chave: ch(3).replace(/(\d{4})/g, '$1 ').trim() });
    expect(ja).toMatchObject({ achou: true, nota: { chave: ch(3), valor: null, forma: 'completa' } });
    expect(ja.nota?.itens[0]).toMatchObject({ descricao: 'Pao de hamburguer', valorUnitario: null, valorTotal: null });
    expect(sefaz.dist).toHaveLength(chamadas);

    // 25 ao mesmo tempo: 20 chegam à SEFAZ, 5 recebem 429.
    sefaz.padraoDist = retornoDaDistribuicao({ cStat: '137', xMotivo: 'Nenhum documento localizado' });
    const r = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => svc.buscarPelaChave(paulo(), null, { chave: ch(100 + i), unidadeId: centro })));
    sefaz.padraoDist = null;
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(20);
    const recusadas = r.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
    expect(recusadas).toHaveLength(5);
    for (const x of recusadas) expect(x.reason).toMatchObject({ status: 429, ...codigo('LIMITE_DA_CHAVE') });
    expect(sefaz.dist).toHaveLength(chamadas + 20);
    expect((await fila()).consultas_chave).toHaveLength(20);
    expect((await svc.situacao(paulo(), centro)).lojas[0].consultasPelaChaveRestam).toBe(0);
    expect((await usos('busca_pela_chave')).filter((u) => u.resultado === 'rejeitado' && u.cstat === '137')).toHaveLength(20);

    // A hora passou: a consulta que traz a nota inteira.
    await q(`update nota_compra_fila set consultas_chave = '{}' where id = $1`, [filaId]);
    const chave7 = ch(7);
    sefaz.proximasDist.push(
      retornoDaDistribuicao({ cStat: '138', docs: [{ nsu: nsu(99), schema: 'procNFe_v4.00.xsd', xml: notaAutorizada({ chave: chave7, certDoEmitente: certDoFornecedor }) }] }),
    );
    const achou = await svc.buscarPelaChave(paulo(), null, { chave: chave7, unidadeId: centro });
    expect(achou).toMatchObject({ achou: true, nota: { chave: chave7, forma: 'completa', valor: 36 } });
    expect(achou.nota?.itens[0]).toMatchObject({ valorUnitario: 1.5 });
    expect(sefaz.dist.at(-1).pedidoXml).toContain(`<chNFe>${chave7}</chNFe>`);
    expect((await usos('busca_pela_chave')).at(-1)).toMatchObject({ resultado: 'ok', quem: gente.paulo, referencia: chave7 });
  });

  it('a lista e o detalhe: o gerente só a loja dele e sem os valores; o filtro e a contagem no banco', async () => {
    const [{ id: daPraia }] = await q(
      `insert into nota_compra (tenant_id, unidade_id, chave, cnpj_destinatario, emitente_documento, emitente_nome, valor, emitida_em) values ($1, $2, $3, $4, $5, 'OUTRO FORNECEDOR', 10, now()) returning id::text as id`,
      [T, praia, ch(60), CNPJ_DA_LOJA, CNPJ_DO_FORNECEDOR],
    );
    const doGerente = await svc.listar(gerson(), centro, {});
    expect(doGerente.itens.length).toBeGreaterThan(0);
    expect(doGerente.itens.every((i) => i.unidadeId === centro && i.valor === null)).toBe(true);
    expect((await svc.listar(gerson(), centro, { unidadeId: praia })).total).toBe(0);
    expect((await svc.listar(gerson(), null, {})).total).toBe(0); // o gerente sem a loja, com mais de uma na empresa
    await expect(svc.detalhe(gerson(), centro, daPraia)).rejects.toMatchObject(codigo('NOTA_NAO_ENCONTRADA'));

    const tudo = await svc.listar(paulo(), null, {});
    expect(tudo.itens.some((i) => i.id === daPraia && i.valor === 10)).toBe(true);
    expect(tudo.contagens).toMatchObject({ canceladas: 1, com_problema: 1 });
    const canceladas = await svc.listar(paulo(), null, { situacao: 'canceladas' });
    expect(canceladas.itens.map((i) => [i.chave, i.situacaoSefaz])).toEqual([[ch(2), 'cancelada']]);
    expect((await svc.listar(paulo(), null, { busca: '11.222.333/0001-81' })).itens.every((i) => i.emitente.documento === CNPJ_DO_FORNECEDOR)).toBe(true);
    expect((await svc.listar(paulo(), null, { busca: 'OUTRO' })).itens.map((i) => i.id)).toEqual([daPraia]);
    await expect(svc.listar(paulo(), null, { de: '2026-02-30' })).rejects.toMatchObject(codigo('DATA_INVALIDA'));
    await expect(svc.listar(paulo(), null, { situacao: 'outra' })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));

    const n3 = await nota(ch(3));
    const det = await svc.detalhe(paulo(), null, n3.id);
    expect(det).toMatchObject({ chave: ch(3), valor: 36, prazo: '2027-03-20', ultimoDiaSeguro: '2027-03-15', emitente: { documento: CNPJ_DO_FORNECEDOR, ie: '111111111111' } });
    expect(det.itens).toEqual([expect.objectContaining({ codigo: 'P1', quantidade: 24, valorUnitario: 1.5, valorTotal: 36 })]);
    await q(`delete from nota_compra where id = $1`, [daPraia]);
  });

  it('responder: só o presidente com o PIN; o errado conta e a 5ª trava a nota; sem PIN criado; o que já se sabe vem antes do PIN', async () => {
    const n1 = await nota(ch(1));
    const n3 = await nota(ch(3));
    const responder = (u: any, id: string, corpo: any) => svc.responder(u, null, id, corpo);
    await expect(responder(gerson(), n1.id, { resposta: 'confirmacao', pin: PIN })).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    await expect(responder(paulo(), n1.id, { resposta: 'ciencia', pin: PIN })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
    await expect(responder(paulo(), n1.id, { resposta: 'confirmacao', justificativa: 'Uma justificativa longa o bastante', pin: PIN })).rejects.toMatchObject(
      codigo('JUSTIFICATIVA_SO_NA_NAO_REALIZADA'),
    );
    await expect(responder(paulo(), n1.id, { resposta: 'nao_realizada', pin: PIN })).rejects.toMatchObject(codigo('JUSTIFICATIVA'));
    await expect(responder(paulo(), (await nota(ch(2))).id, { resposta: 'desconhecimento', pin: PIN })).rejects.toMatchObject(codigo('NOTA_CANCELADA'));
    await expect(responder(pia(), n1.id, { resposta: 'confirmacao', pin: PIN })).rejects.toMatchObject(codigo('SEM_PIN'));
    expect((await nota(ch(1))).pin_erros).toBe(0); // a tentativa voltou

    // O Pedro erra o PIN 5 vezes na mesma nota: 4 avisam quantas restam, a 5ª trava a nota por 24 horas.
    for (const restam of [4, 3, 2, 1])
      await expect(responder(pedro(), n3.id, { resposta: 'confirmacao', pin: PIN_ERRADO })).rejects.toMatchObject({
        status: 403,
        response: expect.objectContaining({ code: 'PIN_ERRADO', details: { restam } }),
      });
    await expect(responder(pedro(), n3.id, { resposta: 'confirmacao', pin: PIN_ERRADO })).rejects.toMatchObject({ status: 403, ...codigo('PIN_BLOQUEADO') });
    await expect(responder(pedro(), n3.id, { resposta: 'confirmacao', pin: PIN })).rejects.toMatchObject({ status: 409, ...codigo('PIN_BLOQUEADO') });
    const erros = await q(`select count(*)::int as n from audit_log where tenant_id = $1 and actor_id = $2 and acao = 'nota_compra_pin_errado'`, [T, gente.pedro]);
    expect(erros[0].n).toBe(5);
    expect(sefaz.evt).toHaveLength(0);

    // O Paulo, com o PIN certo: a Confirmação registrada (135), com o evento assinado guardado e o uso anotado.
    sefaz.proximosEvt.push(retornoDoEvento({ cStat: '135', chave: ch(1), tpEvento: '210200', nProt: '891260000000077' }));
    const r = await responder(paulo(), n1.id, { resposta: 'confirmacao', pin: PIN });
    expect(r).toMatchObject({ situacao: 'registrada', resposta: 'confirmacao', cStat: '135', protocolo: '891260000000077' });
    const enviado = sefaz.evt[0].eventoAssinado as string;
    expect(enviado).toContain(`Id="ID210200${ch(1)}01"`);
    expect(enviado).toContain('<cOrgao>91</cOrgao>');
    expect(enviado).toContain(`<CNPJ>${CNPJ_DA_LOJA}</CNPJ>`);
    expect(enviado).toContain('<Signature');
    expect(await nota(ch(1))).toMatchObject({ resposta: 'confirmacao', respondida_por: gente.paulo, respondida_por_nome: 'Paulo', pin_erros: 0 });
    const [resp] = await q(`select * from nota_compra_resposta where nota_id = $1`, [n1.id]);
    expect(resp).toMatchObject({ situacao: 'registrada', origem: 'pin', tipo_evento: '210200', pedida_por_nome: 'Paulo', xml_evento: enviado });
    expect(resp.xml_comprovante).toContain('procEventoNFe');
    expect((await usos('confirmacao')).at(-1)).toMatchObject({ resultado: 'registrada', cstat: '135', quem: gente.paulo, credencial_id: credT });
    await expect(responder(paulo(), n1.id, { resposta: 'desconhecimento', pin: PIN })).rejects.toMatchObject(codigo('JA_RESPONDIDA'));
  });

  it('a SEFAZ não respondeu à resposta: fica incerta, uma por nota, e sai de novo IGUAL — o 573 vale como registrada', async () => {
    const n7 = await nota(ch(7));
    const antes = sefaz.evt.length;
    sefaz.proximosEvt.push(new SefazInalcancavel('tempo esgotado'));
    const r = await svc.responder(paulo(), null, n7.id, { resposta: 'nao_realizada', justificativa: 'A mercadoria nunca chegou na loja', pin: PIN });
    expect(r).toMatchObject({ situacao: 'incerta', resposta: 'nao_realizada' });
    expect(sefaz.evt[antes].eventoAssinado).toContain('<xJust>A mercadoria nunca chegou na loja</xJust>');
    let [resp] = await q(`select * from nota_compra_resposta where nota_id = $1`, [n7.id]);
    expect(resp).toMatchObject({ situacao: 'incerta', tentativas: 1, justificativa: 'A mercadoria nunca chegou na loja' });
    expect(minutosAte(resp.proxima_tentativa_em)).toBeGreaterThan(9);
    expect((await nota(ch(7))).resposta).toBeNull();

    // Outra resposta à mesma nota: 409 antes do PIN (o errado nem conta).
    await expect(svc.responder(paulo(), null, n7.id, { resposta: 'desconhecimento', pin: PIN_ERRADO })).rejects.toMatchObject(codigo('RESPOSTA_EM_ANDAMENTO'));
    expect((await nota(ch(7))).pin_erros).toBe(0);
    // Antes da hora, a rotina não reenvia.
    expect(await svc.volta(T)).toMatchObject({ reenvios: 0 });

    await q(`update nota_compra_resposta set proxima_tentativa_em = now() - interval '1 second' where id = $1`, [resp.id]);
    sefaz.proximosEvt.push(retornoDoEvento({ cStat: '573', chave: ch(7), tpEvento: '210240', xMotivo: 'Duplicidade de evento' }));
    expect(await svc.volta(T)).toMatchObject({ reenvios: 1 });
    expect(sefaz.evt).toHaveLength(antes + 2);
    expect(sefaz.evt[antes + 1].eventoAssinado).toBe(sefaz.evt[antes].eventoAssinado); // o MESMO evento
    [resp] = await q(`select * from nota_compra_resposta where nota_id = $1`, [n7.id]);
    expect(resp).toMatchObject({ situacao: 'registrada', cstat: '573', tentativas: 2 });
    expect(await nota(ch(7))).toMatchObject({ resposta: 'nao_realizada', respondida_por_nome: 'Paulo' });
  });

  it('a Ciência automática: só com a autorização do presidente (PIN), só no prazo, e a recusada não volta', async () => {
    const inserir = async (n: number, horasAtras: number) =>
      (
        await q(
          `insert into nota_compra (tenant_id, unidade_id, ambiente, chave, cnpj_destinatario, emitente_documento, valor, emitida_em, autorizada_em, forma)
           values ($1, $2, '1', $3, $4, $5, 10, now() - make_interval(hours => $6::int), now() - make_interval(hours => $6::int), 'resumo') returning id::text as id`,
          [T, centro, ch(n), CNPJ_DA_LOJA, CNPJ_DO_FORNECEDOR, horasAtras],
        )
      )[0].id as string;
    await inserir(21, 48); // no prazo
    await inserir(22, 20 * 24); // passou dos 9 dias: só a resposta final, com o PIN
    await inserir(23, 24); // a SEFAZ recusa
    const antes = sefaz.evt.length;
    expect(await svc.volta(T)).toMatchObject({ ciencias: 0 });
    expect(sefaz.evt).toHaveLength(antes);

    await expect(svc.autorizarCiencia(gerson(), { pin: PIN })).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    await expect(svc.autorizarCiencia(paulo(), { pin: PIN_ERRADO })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PIN_ERRADO', details: { restam: 4 } }) });
    expect((await svc.situacao(paulo(), null)).ciencia.ligada).toBe(false);
    expect(await svc.autorizarCiencia(paulo(), { pin: PIN })).toMatchObject({ ligada: true, autorizadaPorNome: 'Paulo' });
    expect(await svc.autorizarCiencia(paulo(), { pin: PIN })).toMatchObject({ ligada: true, repetido: true });

    sefaz.padraoEvt = (p: any) => {
      const chave = /<chNFe>(\d{44})<\/chNFe>/.exec(p.eventoAssinado)?.[1] ?? '';
      return chave === ch(21)
        ? retornoDoEvento({ cStat: '135', chave, tpEvento: '210210' })
        : retornoDoEvento({ cStat: '596', chave, tpEvento: '210210', xMotivo: 'Rejeicao: Evento apresentado apos o prazo' });
    };
    expect(await svc.volta(T)).toMatchObject({ ciencias: 1 });
    expect(sefaz.evt).toHaveLength(antes + 2);
    expect(sefaz.evt.slice(antes).map((e) => /<chNFe>(\d{44})<\/chNFe>/.exec(e.eventoAssinado)?.[1])).toEqual([ch(21), ch(23)]);
    expect(sefaz.evt[antes].eventoAssinado).toContain(`Id="ID210210${ch(21)}01"`);
    expect((await nota(ch(21))).ciencia_em).not.toBeNull();
    expect(await nota(ch(23))).toMatchObject({ ciencia_em: null, ciencia_motivo: 'Rejeicao: Evento apresentado apos o prazo' });
    expect((await nota(ch(23))).ciencia_recusada_em).not.toBeNull();
    expect((await nota(ch(22))).ciencia_em).toBeNull();
    expect((await usos('ciencia')).map((u) => [u.resultado, u.quem])).toEqual([
      ['registrada', null],
      ['rejeitada', null],
    ]);
    // A volta seguinte: a recusada não volta, a feita não repete.
    expect(await svc.volta(T)).toMatchObject({ ciencias: 0 });
    expect(sefaz.evt).toHaveLength(antes + 2);

    // Desligar é sem PIN, e a nota nova não recebe a Ciência.
    expect(await svc.desligarCiencia(paulo())).toMatchObject({ ligada: false });
    await inserir(24, 2);
    expect(await svc.volta(T)).toMatchObject({ ciencias: 0 });
    expect(sefaz.evt).toHaveLength(antes + 2);
    sefaz.padraoEvt = null;
  });

  it('as respostas feitas fora do Regem e o cancelamento depois da nota chegam pela fila', async () => {
    await devida();
    sefaz.proximasDist.push(
      retornoDaDistribuicao({
        cStat: '138',
        ultNSU: nsu(12),
        maxNSU: nsu(12),
        docs: [
          { nsu: nsu(9), schema: 'resEvento_v1.01.xsd', xml: resumoDoEvento({ chave: ch(24), tpEvento: '210200', autor: CNPJ_DA_LOJA }) },
          { nsu: nsu(10), schema: 'resEvento_v1.01.xsd', xml: resumoDoEvento({ chave: ch(22), tpEvento: '210210', autor: CNPJ_DA_LOJA }) },
          { nsu: nsu(11), schema: 'resEvento_v1.01.xsd', xml: resumoDoEvento({ chave: ch(21), tpEvento: '110111' }) },
          // A resposta de OUTRA empresa (a raiz do CNPJ não é a da loja) não vale para a nota.
          { nsu: nsu(12), schema: 'resEvento_v1.01.xsd', xml: resumoDoEvento({ chave: ch(22), tpEvento: '210220', autor: CNPJ_DO_FORNECEDOR }) },
        ],
      }),
    );
    expect((await svc.buscarNaFila(filaId))?.desfecho).toBe('em_dia');
    expect(await nota(ch(24))).toMatchObject({ resposta: 'confirmacao', respondida_por_nome: 'Fora do Regem', respondida_por: null });
    const n22 = await nota(ch(22));
    expect(n22.ciencia_em).not.toBeNull();
    expect(n22.resposta).toBeNull();
    expect(await nota(ch(21))).toMatchObject({ situacao_sefaz: '3' });
    const det = await svc.detalhe(paulo(), null, n22.id);
    expect(det.eventos.map((e) => e.tipoEvento).sort()).toEqual(['210210', '210220']);
  });

  it('o certificado que não serve: nada sai à SEFAZ, a resposta é recusada antes do PIN e o uso fica anotado', async () => {
    certAtual = certificadoDeTeste('11444777000161'); // a raiz de outra empresa
    try {
      await devida();
      const chamadas = sefaz.dist.length;
      expect(await svc.buscarNaFila(filaId)).toEqual({ paginas: 0, notas: 0, desfecho: 'certificado_invalido' });
      expect(sefaz.dist).toHaveLength(chamadas);
      const f = await fila();
      expect(f).toMatchObject({ ultimo_desfecho: 'certificado_invalido', ult_nsu: nsu(12) });
      expect(minutosAte(f.proxima_busca_em)).toBeGreaterThan(64);
      expect((await usos('busca_notas')).at(-1)).toMatchObject({ resultado: 'certificado_invalido', credencial_id: null });

      const n22 = await nota(ch(22));
      await expect(svc.responder(paulo(), null, n22.id, { resposta: 'desconhecimento', pin: PIN_ERRADO })).rejects.toMatchObject(codigo('CERTIFICADO'));
      expect((await nota(ch(22))).pin_erros).toBe(0);
      expect((await usos('desconhecimento')).at(-1)).toMatchObject({ resultado: 'certificado_invalido', quem: gente.paulo });
      await expect(svc.buscarPelaChave(paulo(), null, { chave: ch(40), unidadeId: centro })).rejects.toMatchObject(codigo('CERTIFICADO'));
      expect((await fila()).consultas_chave).toHaveLength(1); // só a da nota 7 (a recusa veio antes da reserva)
    } finally {
      certAtual = certDaLoja;
    }
  });

  it('o aviso do certificado vencendo vale também com a emissão desligada, pela busca das notas', async () => {
    await q(`update fiscal_credencial set cert_valido_ate = now() + interval '10 days' where id = $1`, [credT]);
    try {
      const avisos = new MisterAvisosService(db, {} as any, {} as any, {} as any);
      const so = (col: string) => sql`and ${sql.raw(col)} in (${T}::uuid)`;
      const comBusca = await (avisos as any).certificadosNasSituacoes(so, new Date());
      expect(comBusca).toHaveLength(1);
      expect(comBusca[0]).toMatchObject({ chave: `certificado:${credT}` });
      expect(comBusca[0].detalhe).toContain('notas de compra');
      // A busca desligada e a emissão desligada: nenhum aviso.
      await svc.desligarLoja(paulo(), null, centro);
      expect(await (avisos as any).certificadosNasSituacoes(so, new Date())).toEqual([]);
      expect(await svc.volta(T)).toMatchObject({ filas: 0 });
    } finally {
      await q(`update fiscal_credencial set cert_valido_ate = now() + interval '365 days' where id = $1`, [credT]);
    }
  });
});
