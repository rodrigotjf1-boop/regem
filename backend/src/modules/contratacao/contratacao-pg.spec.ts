import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  INestApplication,
  Module,
  NotFoundException,
  Param,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO, somarDias } from '../../common/data';
import { ContratacaoService } from './contratacao.service';
import { ContratacaoController, disposicaoDoArquivo } from './contratacao.controller';
import { ArquivoGrandeEmPortugues, ENVIO_DO_ACORDO, LIMITE_DO_ACORDO, nomeDoArquivo } from './arquivo-do-acordo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Pessoas › Contratação › Ajustes (frente 1 da contratação; migs 580 e 581) contra Postgres de verdade: os ajustes da
// pré-entrevista (liga/desliga, ausente mantém — V15/V16 —, a loja do cabeçalho — V86), o piso da função (o repetido não
// duplica, a função de outra empresa não entra, o da empresa toda só o presidente tira) e o acordo coletivo pelo HTTP com
// o MESMO envio da rota (`ENVIO_DO_ACORDO`): o PDF falso recusado pelos bytes (V127), 5 MB passa e 5 MB + 1 é recusado
// pelo limite do envio, e o arquivo de outra empresa dá 404. As tabelas são @cloud-only: a spec aplica a cadeia com a
// trava da empresa (ERR-329, ERR-377). A 438 (a fila do aviso) fica de fora: nada aqui a lê.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('contratacao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

/** Quem chama, no app de teste: a empresa, a loja em uso e o nível vêm de cabeçalhos (os guardas da rota de verdade ficam de fora). */
const quem = (h: Record<string, string>) =>
  ({
    tenantId: h['x-teste-empresa'],
    colaboradorId: randomUUID(),
    categoria: h['x-teste-nivel'] || 'gerente',
    nome: 'Ana Gerente',
  }) as any;

@Controller('contratacao')
class AcordoDoTeste {
  constructor(private readonly svc: ContratacaoService) {}

  @Post('acordos')
  @UseInterceptors(...ENVIO_DO_ACORDO)
  enviar(@Headers() h: any, @Body() dto: any, @UploadedFile() file?: any) {
    return this.svc.enviarAcordo(quem(h), h['x-teste-loja'] || null, dto, file);
  }

  @Get('acordos/:id/arquivo')
  async arquivo(@Headers() h: any, @Param('id') id: string) {
    const a = await this.svc.arquivoDoAcordo(h['x-teste-empresa'], h['x-teste-loja'] || null, id);
    return new StreamableFile(a.bytes, { type: 'application/pdf', disposition: disposicaoDoArquivo(a.nome), length: a.bytes.length });
  }
}

descrever('contratação · ajustes, pisos e acordo coletivo (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: ContratacaoService;
  let app: INestApplication;
  let base = '';
  const auditoria: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  let funcaoA = '';
  let funcaoC = '';
  const HOJE = hojeISO();
  const gerente = (tenantId = T) => ({ tenantId, colaboradorId: randomUUID(), categoria: 'gerente', nome: 'Ana Gerente' }) as any;
  const presidente = (tenantId = T) => ({ ...gerente(tenantId), categoria: 'presidente', nome: 'Paulo Presidente' }) as any;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const aplicar = (arq: string, forcar = false) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        // A 580 e a 581 só rodam se faltar a tabela delas (ERR-451): outra spec da cadeia pode já tê-las aplicado.
        const r: any =
          !forcar && (await migrationJaCriada(c, arq)) ? { pulada: true } : await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    for (const arq of [
      '389_vagas_e_candidatos.sql',
      '397_candidato_distancia.sql',
      '427_candidato_confirmacao.sql',
      '430_vaga_abertura.sql',
      '580_pre_entrevista.sql',
      '581_vaga_clt.sql',
      // Os ajustes leem as colunas da assinatura (mig 584), que pedem a admissão (583) e os dados pessoais (576); a 585 fecha
      // a cadeia da frente 2 (as três são idempotentes e reaplicadas com a trava da empresa).
      '576_colaborador_dados_pessoais.sql',
      '583_admissao.sql',
      '584_contrato.sql',
      '585_esocial.sql',
      // O desconto do vale por loja (mig 600): os ajustes leem a coluna; a 600 também muda a conta do dia, que pede a 589 a 591.
      '589_turno_oferecido.sql',
      '590_convocacao.sql',
      '591_conta_do_dia.sql',
      '600_vale_transporte_calculo.sql',
      '607_uniforme_da_loja.sql',
    ])
      await aplicar(arq);
    const registrar = { registrar: async (e: any) => void auditoria.push(e) } as any;
    svc = new ContratacaoService(db, registrar);
    await q(`insert into empresa (id, nome) values ($1, 'teste contratacao'), ($2, 'outra empresa da contratacao')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça · Centro') returning id`, [T]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça') returning id`, [T2]);
    [{ id: funcaoA }] = await q(`insert into funcao (tenant_id, nome) values ($1, 'Auxiliar de cozinha') returning id`, [T]);
    [{ id: funcaoC }] = await q(`insert into funcao (tenant_id, nome) values ($1, 'Auxiliar de cozinha') returning id`, [T2]);

    @Module({
      controllers: [AcordoDoTeste],
      providers: [ContratacaoService, { provide: DRIZZLE, useValue: db }, { provide: AuditoriaService, useValue: registrar }],
    })
    class ModuloDoTeste {}
    app = await NestFactory.create(ModuloDoTeste, { logger: false });
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
  });
  afterAll(async () => {
    await app?.close();
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of ['contratacao_ajuste', 'funcao_piso', 'acordo_coletivo', 'funcao', 'unidade'])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
  });

  // ── Pré-entrevista no WhatsApp ───────────────────────────────────────────────────────────────────────────────────
  it('os ajustes nascem desligados; ligar um mantém o outro (ausente mantém — V16); texto fora de true/false é 400 (V15)', async () => {
    const a0 = await svc.ajustes(T, lojaA);
    expect(a0).toMatchObject({ loja: { id: lojaA, nome: 'Burger da Praça' }, valores: { resumoIa: false, atendenteIa: false, valeDescontoPct: 6 }, quemRecebe: 'Gerente da loja' });
    expect(a0.atualizadoEm).toBeNull();

    const a1 = await svc.salvarAjustes(gerente(), lojaA, { resumoIa: true });
    expect(a1.valores).toEqual({ resumoIa: true, atendenteIa: false, valeDescontoPct: 6 });
    expect(auditoria.map((x) => [x.acao, x.detalhe])).toEqual([
      ['contratacao.ajustes', { antes: { resumoIa: false, atendenteIa: false, valeDescontoPct: 6 }, depois: { resumoIa: true, atendenteIa: false, valeDescontoPct: 6 } }],
    ]);
    const a2 = await svc.salvarAjustes(gerente(), lojaA, { atendenteIa: 'true' });
    expect(a2.valores).toEqual({ resumoIa: true, atendenteIa: true, valeDescontoPct: 6 });
    expect((await svc.salvarAjustes(gerente(), lojaA, {})).valores).toEqual({ resumoIa: true, atendenteIa: true, valeDescontoPct: 6 });
    expect((await svc.salvarAjustes(gerente(), lojaA, { resumoIa: false })).valores).toEqual({ resumoIa: false, atendenteIa: true, valeDescontoPct: 6 });

    await expect(svc.salvarAjustes(gerente(), lojaA, { resumoIa: 'sim' })).rejects.toThrow(BadRequestException);
    await expect(svc.salvarAjustes(gerente(), lojaA, { resumoIa: true, guarda: 90 })).rejects.toThrow(BadRequestException);
    expect((await svc.ajustes(T, lojaA)).valores).toEqual({ resumoIa: false, atendenteIa: true, valeDescontoPct: 6 });
    // Uma linha por loja (a restrição única): a loja B segue desligada.
    expect((await svc.ajustes(T, lojaB)).valores).toEqual({ resumoIa: false, atendenteIa: false, valeDescontoPct: 6 });
    expect(Number((await q(`select count(*)::int as n from contratacao_ajuste where tenant_id = $1`, [T]))[0].n)).toBe(1);
  });

  it('o desconto do vale (mig 600): nasce nos 6% da lei; a convenção baixa por loja; fora de 0 a 6 ou em texto é 400 antes de gravar', async () => {
    expect((await svc.ajustes(T, lojaB)).valores.valeDescontoPct).toBe(6);
    const r = await svc.salvarAjustes(gerente(), lojaB, { valeDescontoPct: 4 });
    expect(r.valores).toEqual({ resumoIa: false, atendenteIa: false, valeDescontoPct: 4 });
    expect(auditoria.map((x) => x.detalhe)).toEqual([
      { antes: { resumoIa: false, atendenteIa: false, valeDescontoPct: 6 }, depois: { resumoIa: false, atendenteIa: false, valeDescontoPct: 4 } },
    ]);
    // ausente mantém (V16); o zero vale (a convenção que dispensa o desconto)
    expect((await svc.salvarAjustes(gerente(), lojaB, { resumoIa: true })).valores.valeDescontoPct).toBe(4);
    expect((await svc.salvarAjustes(gerente(), lojaB, { valeDescontoPct: 0 })).valores.valeDescontoPct).toBe(0);
    for (const ruim of [7, -1, 4.5, '4', null]) {
      const e: any = await svc.salvarAjustes(gerente(), lojaB, { valeDescontoPct: ruim }).catch((x) => x);
      expect(e.getResponse()).toEqual({
        message: 'O desconto do vale-transporte vai de 0% a 6% do salário básico, em número inteiro.',
        code: 'CONTRATACAO_VALE_PCT_INVALIDO',
      });
    }
    expect((await svc.ajustes(T, lojaB)).valores.valeDescontoPct).toBe(0);
    // a loja A não mudou
    expect((await svc.ajustes(T, lojaA)).valores.valeDescontoPct).toBe(6);
    await q(`update contratacao_ajuste set vale_desconto_pct = 6, resumo_ia = false where tenant_id = $1 and unidade_id = $2`, [T, lojaB]);
  });

  it('o uniforme (mig 607): nasce sem; vai e volta inteiro, por loja; ausente mantém, sem peça tira; o errado é 400 antes de gravar; a auditoria diz antes e depois', async () => {
    const uniforme = {
      pecas: [
        { nome: 'Blusa personalizada', quantidade: 2, valorCentavos: 4500 },
        { nome: 'Touca personalizada', quantidade: 1, valorCentavos: 2000 },
      ],
      prazoMeses: 6,
      descartaveis: 'touca descartável',
      roupaPropria: null,
    };
    expect((await svc.ajustes(T, lojaB)).uniforme).toBeNull();
    const r = await svc.salvarAjustes(gerente(), lojaB, { uniforme });
    expect(r.uniforme).toEqual(uniforme);
    expect(auditoria.at(-1).detalhe).toMatchObject({ uniformeAntes: null, uniformeDepois: uniforme });
    // Ausente mantém (V16), e a auditoria de outra mudança não fala do uniforme; a loja A não mudou.
    expect((await svc.salvarAjustes(gerente(), lojaB, { valeDescontoPct: 6 })).uniforme).toEqual(uniforme);
    expect(auditoria.at(-1).detalhe).not.toHaveProperty('uniformeDepois');
    expect((await svc.ajustes(T, lojaA)).uniforme).toBeNull();
    // O errado não grava nada, nem o que veio certo junto.
    const e: any = await svc.salvarAjustes(gerente(), lojaB, { valeDescontoPct: 2, uniforme: { ...uniforme, prazoMeses: 7 } }).catch((x) => x);
    expect(e.getResponse()).toMatchObject({ code: 'CONTRATACAO_UNIFORME_INVALIDO' });
    expect(await svc.ajustes(T, lojaB)).toMatchObject({ uniforme, valores: { valeDescontoPct: 6 } });
    // O banco também recusa o termo sem peça, por qualquer caminho.
    for (const ruim of ['{}', '[]', '{"pecas": []}', '{"pecas": "blusa"}'])
      await expect(q(`update contratacao_ajuste set uniforme = $3::jsonb where tenant_id = $1 and unidade_id = $2`, [T, lojaB, ruim])).rejects.toThrow(
        /ck_contratacao_ajuste_uniforme/,
      );
    expect((await svc.salvarAjustes(gerente(), lojaB, { uniforme: null })).uniforme).toBeNull();
    expect((await q(`select uniforme is null as vazio from contratacao_ajuste where tenant_id = $1 and unidade_id = $2`, [T, lojaB]))[0].vazio).toBe(true);
    // Reaplicar a migration não mexe no que a loja escreveu.
    await svc.salvarAjustes(gerente(), lojaB, { uniforme });
    await aplicar('607_uniforme_da_loja.sql', true); // forçada: a pergunta do ERR-1870 pularia o arquivo já rodado
    expect((await svc.ajustes(T, lojaB)).uniforme).toEqual(uniforme);
    await svc.salvarAjustes(gerente(), lojaB, { uniforme: { ...uniforme, pecas: [] } });
    expect((await svc.ajustes(T, lojaB)).uniforme).toBeNull();
  });

  it('a loja dos ajustes: com várias lojas pede o seletor; a de outra empresa é 404; a empresa de loja única usa a dela', async () => {
    const erro: any = await svc.ajustes(T, null).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException);
    expect(erro.getResponse().code).toBe('CONTRATACAO_ESCOLHA_A_LOJA');
    await expect(svc.ajustes(T, lojaC)).rejects.toThrow(NotFoundException);
    await expect(svc.salvarAjustes(gerente(), lojaC, { resumoIa: true })).rejects.toThrow(NotFoundException);
    await expect(svc.ajustes(T, 'nao-e-um-id')).rejects.toThrow(NotFoundException);
    expect((await svc.ajustes(T2, null)).loja.id).toBe(lojaC);
  });

  // ── Piso da função ───────────────────────────────────────────────────────────────────────────────────────────────
  it('o piso: cria na loja, o repetido devolve o mesmo, a função de outra empresa não entra, os campos são conferidos', async () => {
    const dto = { funcaoId: funcaoA, valorMes: '1900.00', vigenciaInicio: somarDias(HOJE, -30), fonte: 'Convenção da categoria 2026' };
    const r1 = await svc.criarPiso(gerente(), lojaA, dto);
    expect(r1.repetido).toBe(false);
    const r2 = await svc.criarPiso(gerente(), lojaA, { ...dto, valorMes: 1900 });
    expect(r2).toEqual({ id: r1.id, repetido: true });
    expect(auditoria.map((x) => x.acao)).toEqual(['contratacao.piso.criar']);

    const lista = await svc.pisos(T, lojaA);
    expect(lista.pisos).toEqual([
      expect.objectContaining({ id: r1.id, funcaoNome: 'Auxiliar de cozinha', unidadeId: lojaA, valorMes: 1900, vigente: true, fonte: dto.fonte }),
    ]);
    expect(lista.funcoes).toEqual([{ id: funcaoA, nome: 'Auxiliar de cozinha' }]);
    expect((await svc.pisos(T, lojaB)).pisos).toEqual([]); // o da loja A não aparece na B
    expect((await svc.pisos(T2, lojaC)).pisos).toEqual([]);

    await expect(svc.criarPiso(gerente(), lojaA, { ...dto, funcaoId: funcaoC })).rejects.toThrow(NotFoundException);
    for (const ruim of [
      { ...dto, valorMes: 'mil' },
      { ...dto, valorMes: 0 },
      { ...dto, vigenciaInicio: '2027-02-30' },
      { ...dto, vigenciaInicio: '' },
      { ...dto, funcaoId: 'x' },
      { ...dto, origem: 'tela' },
    ])
      await expect(svc.criarPiso(gerente(), lojaA, ruim)).rejects.toThrow(BadRequestException);
    expect(Number((await q(`select count(*)::int as n from funcao_piso where tenant_id = $1`, [T]))[0].n)).toBe(1);
  });

  it('excluir o piso marca `excluido_em`; o da empresa toda só o presidente; o de outra empresa é 404', async () => {
    const [{ id: daEmpresa }] = await q(
      `insert into funcao_piso (tenant_id, unidade_id, funcao_id, valor_mes, vigencia_inicio) values ($1, null, $2, 1800, $3::date) returning id`,
      [T, funcaoA, HOJE],
    );
    const lista = await svc.pisos(T, lojaB);
    expect(lista.pisos.map((p: any) => [p.id, p.unidadeId])).toEqual([[daEmpresa, null]]); // o da empresa toda vale em toda loja
    await expect(svc.excluirPiso(gerente(), lojaB, daEmpresa)).rejects.toThrow(ForbiddenException);
    await expect(svc.excluirPiso(gerente(T2), lojaC, daEmpresa)).rejects.toThrow(NotFoundException);
    expect(await svc.excluirPiso(presidente(), null, daEmpresa)).toEqual({ ok: true });
    const [p] = await q(`select excluido_em is not null as fora, excluido_por from funcao_piso where id = $1`, [daEmpresa]);
    expect(p.fora).toBe(true);
    expect(auditoria.map((x) => x.acao)).toEqual(['contratacao.piso.excluir']);
    // De novo: 404 (já saiu).
    await expect(svc.excluirPiso(presidente(), null, daEmpresa)).rejects.toThrow(NotFoundException);
    expect((await svc.pisos(T, lojaB)).pisos).toEqual([]);
  });

  // ── Convenção ou acordo coletivo ─────────────────────────────────────────────────────────────────────────────────
  const enviar = async (arquivo: Buffer | null, campos: Record<string, string>, cab: Record<string, string>, nome = 'acordo assinado.pdf') => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(campos)) fd.append(k, v);
    if (arquivo) fd.append('file', new Blob([new Uint8Array(arquivo)], { type: 'application/pdf' }), nome);
    const r = await fetch(`${base}/api/v1/contratacao/acordos`, { method: 'POST', body: fd, headers: cab });
    return { status: r.status, corpo: (await r.json().catch(() => null)) as any };
  };
  const PDF = (tamanho: number) => {
    const b = Buffer.alloc(tamanho, 0x20);
    b.write('%PDF-1.7\n', 0, 'latin1');
    return b;
  };
  const CAMPOS = { tipo: 'convencao', permite12x36: 'true', vigenciaInicio: '2026-03-01', vigenciaFim: '2027-02-28' };

  it('a rota de verdade usa o MESMO envio do teste (a tradução por fora e o multer com o limite)', () => {
    const daRota = Reflect.getMetadata(INTERCEPTORS_METADATA, ContratacaoController.prototype.enviarAcordo);
    expect(daRota).toEqual([...ENVIO_DO_ACORDO]);
    expect(daRota[0]).toBe(ArquivoGrandeEmPortugues);
  });

  let acordo = '';
  it('o acordo: PDF pelos bytes (o falso com nome .pdf é 400), 5 MB passa, 5 MB + 1 é recusado pelo limite do envio', async () => {
    const cab = { 'x-teste-empresa': T, 'x-teste-loja': lojaA };
    const falso = await enviar(Buffer.from('<html>não é PDF</html>'), CAMPOS, cab, 'acordo.pdf');
    expect(falso.status).toBe(400);
    expect(falso.corpo.code).toBe('ACORDO_NAO_E_PDF');

    const grande = await enviar(PDF(LIMITE_DO_ACORDO + 1), CAMPOS, cab);
    expect(grande.status).toBe(413);
    expect(grande.corpo).toMatchObject({ message: 'O arquivo passa de 5 MB. Mande o PDF com até 5 MB.', code: 'ACORDO_ARQUIVO_GRANDE' });

    expect((await enviar(null, CAMPOS, cab)).corpo.code).toBe('ACORDO_SEM_ARQUIVO');
    expect((await enviar(PDF(100), { ...CAMPOS, tipo: 'sindicato' }, cab)).status).toBe(400);
    expect((await enviar(PDF(100), { ...CAMPOS, permite12x36: 'talvez' }, cab)).status).toBe(400);
    expect((await enviar(PDF(100), { ...CAMPOS, vigenciaFim: '2026-01-01' }, cab)).status).toBe(400);
    expect((await enviar(PDF(100), { ...CAMPOS, assinadoPor: 'x' }, cab)).status).toBe(400);
    expect(Number((await q(`select count(*)::int as n from acordo_coletivo where tenant_id = $1`, [T]))[0].n)).toBe(0);

    const ok = await enviar(PDF(LIMITE_DO_ACORDO), CAMPOS, cab, '../pasta/Acordo "2026".pdf');
    expect(ok.status).toBe(201);
    acordo = ok.corpo.id;
    const [g] = await q(
      `select unidade_id::text as loja, tipo, permite_12x36, arquivo_nome, arquivo_bytes, arquivo_sha256, octet_length(arquivo) as tam
         from acordo_coletivo where id = $1`,
      [acordo],
    );
    expect(g).toMatchObject({ loja: lojaA, tipo: 'convencao', permite_12x36: true, arquivo_nome: 'Acordo 2026.pdf', arquivo_bytes: LIMITE_DO_ACORDO });
    expect(Number(g.tam)).toBe(LIMITE_DO_ACORDO);
    expect(g.arquivo_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(auditoria.map((x) => x.acao)).toEqual(['contratacao.acordo.enviar']);

    const lista = await svc.acordos(T, lojaA);
    expect(lista.acordos).toEqual([
      expect.objectContaining({ id: acordo, tipo: 'convencao', permite12x36: true, arquivoNome: 'Acordo 2026.pdf', arquivoBytes: LIMITE_DO_ACORDO }),
    ]);
    expect(JSON.stringify(lista)).not.toContain('"arquivo"'); // a lista nunca leva os bytes
  });

  it('baixar: como anexo e PDF, só da empresa e da loja dele (outra empresa ou outra loja, 404)', async () => {
    const r = await fetch(`${base}/api/v1/contratacao/acordos/${acordo}/arquivo`, { headers: { 'x-teste-empresa': T, 'x-teste-loja': lojaA } });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(r.headers.get('content-disposition')).toBe(`attachment; filename="Acordo 2026.pdf"; filename*=UTF-8''Acordo%202026.pdf`);
    const bytes = Buffer.from(await r.arrayBuffer());
    expect(bytes.length).toBe(LIMITE_DO_ACORDO);
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const outra = await fetch(`${base}/api/v1/contratacao/acordos/${acordo}/arquivo`, { headers: { 'x-teste-empresa': T2, 'x-teste-loja': lojaC } });
    expect(outra.status).toBe(404);
    expect((await fetch(`${base}/api/v1/contratacao/acordos/${acordo}/arquivo`, { headers: { 'x-teste-empresa': T, 'x-teste-loja': lojaB } })).status).toBe(404);
    expect((await fetch(`${base}/api/v1/contratacao/acordos/nao-e-um-id/arquivo`, { headers: { 'x-teste-empresa': T } })).status).toBe(404);
  });

  it('excluir o acordo: marca `excluido_em`, sai da lista e do baixar; o de outra empresa é 404', async () => {
    await expect(svc.excluirAcordo(gerente(T2), lojaC, acordo)).rejects.toThrow(NotFoundException);
    expect(await svc.excluirAcordo(gerente(), lojaA, acordo)).toEqual({ ok: true });
    expect((await svc.acordos(T, lojaA)).acordos).toEqual([]);
    await expect(svc.arquivoDoAcordo(T, lojaA, acordo)).rejects.toThrow(NotFoundException);
    expect(auditoria.map((x) => x.acao)).toEqual(['contratacao.acordo.excluir']);
  });

  it('o nome do arquivo e o cabeçalho de baixar: sem caminho, sem aspas, em ASCII e em UTF-8', () => {
    expect(nomeDoArquivo('C:\\docs\\Convenção 2026.PDF')).toBe('Convenção 2026.pdf');
    expect(nomeDoArquivo('')).toBe('acordo-coletivo.pdf');
    expect(nomeDoArquivo(`${'a'.repeat(300)}.pdf`)).toHaveLength(194);
    expect(disposicaoDoArquivo('Convenção 2026.pdf')).toBe(`attachment; filename="Conven__o 2026.pdf"; filename*=UTF-8''Conven%C3%A7%C3%A3o%202026.pdf`);
  });
});
