import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  INestApplication,
  Module,
  NotFoundException,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { MisterAvisosService } from '../mister/mister-avisos.service';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { VencimentosService } from './vencimentos.service';
import { VencimentosController } from './vencimentos.controller';
import { ArquivoDoPapelGrande, ENVIO_DO_PAPEL } from './arquivo-do-papel';
import { LIMITE_DO_PAPEL, dataNaTela, situacaoDoPapel } from './vencimentos.regras';
import { MisterVencimentosService } from '../mister/mister-vencimentos.service';
import { NOTA_DO_PAPEL_RESERVADO, TEXTOS_DO_VENCIMENTO } from '../mister/mister-acoes-vencimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Vencimentos, fase V1 (mig 602, só nuvem) contra Postgres de verdade: a migration (duas vezes), o RBAC do VD-2 na CONSULTA
// (o gerente não recebe nem conta contrato, seguro, auto de infração, papel de sócio ou o papel "Só presidente e C&O"), o
// papel de saúde recusado com arquivo ou número (VD-9, no serviço e no banco), a situação do SQL igual à regra pura (V74),
// a baixa só com o comprovante (VD-3) e a corrida de duas baixas, "O que esta loja precisa ter", a trilha só de acréscimo,
// o pedido de manutenção sem repetir (V151), apagar (só o presidente) e a retenção de 5 anos (VD-7), o envio pelo HTTP com
// o MESMO envio da rota (10 MB) e a consulta do aviso do último dia seguro (a fonte 18 dos avisos do Mister). As tabelas
// são @cloud-only: a spec aplica a 602 com a trava da empresa (ERR-329, ERR-377).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vencimentos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

const PDF = (tamanho: number) => {
  const b = Buffer.alloc(tamanho, 0x20);
  b.write('%PDF-1.7\n', 0, 'latin1');
  return b;
};

/** Quem chama no app de teste (os guardas da rota de verdade ficam de fora). */
const quem = (h: Record<string, string>) =>
  ({ tenantId: h['x-teste-empresa'], colaboradorId: null, categoria: h['x-teste-nivel'] || 'gerente', nome: 'Pessoa de teste' }) as any;

@Controller('vencimentos')
class EnvioDoTeste {
  constructor(private readonly svc: VencimentosService) {}

  @Post()
  @UseInterceptors(...ENVIO_DO_PAPEL)
  guardar(@Headers() h: any, @Body() dto: any, @UploadedFile() arquivo?: any) {
    return this.svc.guardar(quem(h), h['x-teste-loja'] || null, dto, arquivo);
  }
}

descrever('vencimentos · V1 (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: VencimentosService;
  let app: INestApplication;
  let base = '';
  const auditoria: any[] = [];
  const pedidos: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  let ana = '';
  let bruno = '';
  let HOJE = '';
  const pessoa = (categoria: string, tenantId = T) => ({ tenantId, colaboradorId: null, categoria, nome: `Pessoa ${categoria}` }) as any;
  const presidente = (t = T) => pessoa('presidente', t);
  const gerente = (t = T) => pessoa('gerente', t);

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const aplicar = (arq: string, forcar = false) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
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
    // Duas vezes, forçada: a migration é idempotente (a loja e a nuvem reaplicam).
    await aplicar('602_vencimentos.sql', true);
    await aplicar('602_vencimentos.sql', true);
    const registrar = { registrar: async (e: any) => void auditoria.push(e) } as any;
    const manutencao = {
      criar: async (tenantId: string, ator: string | null, dto: any, unidadeId: string) => {
        const p = { id: randomUUID(), tenantId, ator, dto, unidadeId };
        pedidos.push(p);
        return p;
      },
    } as any;
    svc = new VencimentosService(db, registrar, manutencao);
    await q(`insert into empresa (id, nome) values ($1, 'teste vencimentos'), ($2, 'outra empresa dos vencimentos')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja C') returning id`, [T2]);
    [{ id: ana }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, status) values ($1, 'Ana Teste', $2, 'ativo') returning id`, [T, lojaA]);
    [{ id: bruno }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, status) values ($1, 'Bruno Teste', $2, 'ativo') returning id`, [T, lojaA]);
    HOJE = dataNoFusoDaLoja(new Date(), 'America/Sao_Paulo');

    @Module({
      controllers: [EnvioDoTeste],
      providers: [{ provide: VencimentosService, useValue: svc }],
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
      for (const tab of ['vencimento_evento', 'vencimento_papel', 'colaborador', 'unidade']) await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
    pedidos.length = 0;
  });

  const papeisDe = async (t = T) => q(`select id::text as id, tipo, situacao, substituido_em, apagado_em from vencimento_papel where tenant_id = $1 order by criado_em`, [t]);
  const limparPapeis = async () => {
    await q(`delete from vencimento_papel where tenant_id in ($1, $2)`, [T, T2]);
  };

  it('VD-2: o gerente não guarda papel reservado nem marca "Só presidente e C&O"; o presidente guarda e o reservado nasce fechado', async () => {
    await limparPapeis();
    const seguro: any = await svc.guardar(gerente(), lojaA, { tipo: 'seguro', venceEm: somarDias(HOJE, 200) }).catch((e) => e);
    expect(seguro).toBeInstanceOf(ForbiddenException);
    expect(seguro.getResponse().code).toBe('VENCIMENTO_SO_PRESIDENTE');
    await expect(svc.guardar(gerente(), lojaA, { tipo: 'alvara', venceEm: somarDias(HOJE, 200), quemAbre: 'presidente' })).rejects.toThrow(ForbiddenException);
    // O reservado não abre para a loja nem quando o presidente pede.
    await expect(svc.guardar(presidente(), lojaA, { tipo: 'seguro', venceEm: somarDias(HOJE, 200), quemAbre: 'loja' })).rejects.toThrow(BadRequestException);
    expect(await papeisDe()).toEqual([]);

    const s = await svc.guardar(presidente(), lojaA, { tipo: 'seguro', venceEm: somarDias(HOJE, 200), numero: 'APOLICE 1' });
    const [linha] = await q(`select quem_abre, categoria, folga_dias from vencimento_papel where id = $1`, [s.id]);
    expect(linha).toEqual({ quem_abre: 'presidente', categoria: 'contrato_seguro', folga_dias: 30 });
    expect(auditoria.map((a) => a.acao)).toEqual(['vencimento.guardar']);
  });

  it('VD-2 na CONSULTA: a lista, as contagens, o detalhe, o arquivo e as opções do gerente não trazem o reservado', async () => {
    await limparPapeis();
    const reservado = await svc.guardar(presidente(), lojaA, { tipo: 'aluguel', venceEm: somarDias(HOJE, 10) }, { buffer: PDF(200), originalname: 'contrato.pdf' });
    const marcado = await svc.guardar(presidente(), lojaA, { tipo: 'alvara', venceEm: somarDias(HOJE, 10), quemAbre: 'presidente' });
    const comum = await svc.guardar(gerente(), lojaA, { tipo: 'licenca_sanitaria', venceEm: somarDias(HOJE, 10) });

    const doPresidente = await svc.listar(presidente(), null, {});
    expect(doPresidente.itens.map((i: any) => i.id).sort()).toEqual([reservado.id, marcado.id, comum.id].sort());
    expect(doPresidente.contagens.todos).toBe(3);

    const doGerente = await svc.listar(gerente(), lojaA, {});
    expect(doGerente.itens.map((i: any) => i.id)).toEqual([comum.id]);
    expect(doGerente.contagens.todos).toBe(1);
    expect(doGerente.total).toBe(1);
    // A busca pelo número/nome do reservado não acha nada para o gerente.
    expect((await svc.listar(gerente(), lojaA, { busca: 'alug' })).contagens.todos).toBe(0);
    expect((await svc.listar(gerente(), lojaA, { categoria: 'contrato_seguro' })).itens).toEqual([]);

    for (const id of [reservado.id, marcado.id]) {
      await expect(svc.detalhe(gerente(), lojaA, id)).rejects.toThrow(NotFoundException);
      await expect(svc.arquivo(gerente(), lojaA, id)).rejects.toThrow(NotFoundException);
      await expect(svc.resolvendo(gerente(), lojaA, id, {})).rejects.toThrow(NotFoundException);
      await expect(svc.editar(gerente(), lojaA, id, { numero: 'x' })).rejects.toThrow(NotFoundException);
    }
    const op = await svc.opcoes(gerente(), lojaA);
    expect(op.nivel).toBe('gerente');
    expect(op.tipos.some((t: any) => t.soPresidente)).toBe(false);
    expect(op.categorias.map((c: any) => c.id)).not.toContain('contrato_seguro');
    expect((await svc.opcoes(presidente(), null)).tipos.filter((t: any) => t.soPresidente).map((t: any) => t.tipo).sort()).toEqual(['aluguel', 'auto_infracao', 'seguro', 'socio']);
  });

  it('a loja: o gerente sem a loja (com várias) não vê nada; a loja de outra empresa e o id de outra empresa são 404', async () => {
    await limparPapeis();
    const p = await svc.guardar(presidente(), lojaA, { tipo: 'pragas', venceEm: somarDias(HOJE, 100) });
    expect((await svc.listar(gerente(), null, {})).itens).toEqual([]);
    expect((await svc.listar(gerente(), lojaB, {})).itens).toEqual([]);
    await expect(svc.detalhe(gerente(), lojaB, p.id)).rejects.toThrow(NotFoundException);
    await expect(svc.detalhe(presidente(T2), null, p.id)).rejects.toThrow(NotFoundException);
    await expect(svc.guardar(presidente(), null, { unidadeId: lojaC, tipo: 'pragas', venceEm: somarDias(HOJE, 10) })).rejects.toThrow(NotFoundException);
    // O presidente com várias lojas e sem escolher: 400 pedindo a loja.
    const sem: any = await svc.guardar(presidente(), null, { tipo: 'pragas', venceEm: somarDias(HOJE, 10) }).catch((e) => e);
    expect(sem.getResponse().code).toBe('VENCIMENTO_ESCOLHA_A_LOJA');
    // O campo que a tela não manda é 400 (V158).
    await expect(svc.guardar(presidente(), lojaA, { tipo: 'pragas', venceEm: somarDias(HOJE, 10), origem: 'x' })).rejects.toThrow(BadRequestException);
    await expect(svc.guardar(presidente(), lojaA, { tipo: 'pragas', venceEm: '2027-02-30' })).rejects.toThrow(BadRequestException);
    await expect(svc.guardar(presidente(), lojaA, { tipo: 'pragas', venceEm: somarDias(HOJE, 10), folgaDias: '400' })).rejects.toThrow(BadRequestException);
    await expect(svc.guardar(presidente(), lojaA, { tipo: 'pragas' })).rejects.toThrow(BadRequestException); // sem data e sem arquivo
  });

  it('VD-9: o papel de saúde guarda só a pessoa e a data — o arquivo, o número e o órgão são recusados, no serviço e no banco', async () => {
    await limparPapeis();
    const comArquivo: any = await svc.guardar(gerente(), lojaA, { tipo: 'saude', colaboradorId: ana, venceEm: somarDias(HOJE, 60) }, { buffer: PDF(100), originalname: 'aso.pdf' }).catch((e) => e);
    expect(comArquivo.getResponse().code).toBe('VENCIMENTO_SAUDE_SEM_ARQUIVO');
    await expect(svc.guardar(gerente(), lojaA, { tipo: 'saude', colaboradorId: ana, venceEm: somarDias(HOJE, 60), numero: '123' })).rejects.toThrow(BadRequestException);
    await expect(svc.guardar(gerente(), lojaA, { tipo: 'saude', colaboradorId: ana, venceEm: somarDias(HOJE, 60), nome: 'Exame admissional' })).rejects.toThrow(BadRequestException);
    await expect(svc.guardar(gerente(), lojaA, { tipo: 'saude', venceEm: somarDias(HOJE, 60) })).rejects.toThrow(BadRequestException);
    await expect(svc.guardar(gerente(), lojaA, { tipo: 'saude', colaboradorId: ana })).rejects.toThrow(BadRequestException);
    expect(await papeisDe()).toEqual([]);

    const ok = await svc.guardar(gerente(), lojaA, { tipo: 'saude', colaboradorId: ana, venceEm: somarDias(HOJE, 60) });
    const [item] = (await svc.listar(gerente(), lojaA, {})).itens;
    expect(item).toMatchObject({ id: ok.id, nome: 'Papel de saúde', pessoa: 'Ana Teste', numero: null, orgao: null, temArquivo: false });
    // A baixa do papel de saúde é só com a data (o arquivo é recusado).
    await expect(svc.renovar(gerente(), lojaA, ok.id, { venceEm: somarDias(HOJE, 400) }, { buffer: PDF(100) })).rejects.toThrow(BadRequestException);
    const novo = await svc.renovar(gerente(), lojaA, ok.id, { venceEm: somarDias(HOJE, 400) });
    expect(novo.venceEm).toBe(somarDias(HOJE, 400));

    // O banco também segura: saúde com arquivo, número ou órgão; reservado aberto à loja.
    const inserir = (extra: string, valores: unknown[]) =>
      q(
        `insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, ${extra})
         values ($1, $2, 'saude', 'saude', 'Papel de saúde'${valores.map((_, i) => `, $${i + 3}`).join('')})`,
        [T, lojaA, ...valores],
      );
    await expect(inserir('numero', ['123'])).rejects.toMatchObject({ code: '23514' });
    await expect(inserir('arquivo, arquivo_bytes, arquivo_mime', [PDF(10), 10, 'application/pdf'])).rejects.toMatchObject({ code: '23514' });
    await expect(
      q(`insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, quem_abre) values ($1, $2, 'seguro', 'contrato_seguro', 'Seguro', 'loja')`, [T, lojaA]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      q(`insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, arquivo_mime) values ($1, $2, 'alvara', 'licenca', 'Alvará', 'text/html')`, [T, lojaA]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('a situação da lista (SQL) é a mesma da regra pura, papel a papel, e as contagens batem (V74)', async () => {
    await limparPapeis();
    const casos: [number | null, number, boolean][] = [
      [-1, 30, false], // vencido
      [0, 30, false], // vence hoje: passou do dia seguro
      [20, 30, false], // passou do dia seguro
      [30, 30, false], // hoje é o dia seguro: chegando
      [60, 30, false], // dia seguro em 30 dias: chegando
      [61, 30, false], // em dia
      [-10, 30, true], // em andamento (vencido, mas alguém está resolvendo)
      [null, 0, false], // sem validade
    ];
    for (const [dias, folga, andamento] of casos) {
      await q(
        `insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, vence_em, folga_dias, andamento_desde)
         values ($1, $2, 'outro', 'outro', 'Papel', $3::date, $4, case when $5::boolean then now() end)`,
        [T, lojaA, dias === null ? null : somarDias(HOJE, dias), folga, andamento],
      );
    }
    await q(`insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, situacao) values ($1, $2, 'pmoc', 'higiene', 'PMOC', 'faltando')`, [T, lojaA]);
    const lista = await svc.listar(presidente(), null, {});
    expect(lista.itens).toHaveLength(casos.length + 1);
    const esperado: Record<string, number> = { todos: 0, vencido: 0, passou: 0, chegando: 0, andamento: 0, faltando: 0, em_dia: 0 };
    for (const i of lista.itens as any[]) {
      // A marca vem do banco (o PMOC é o único "Faltando"), nunca da própria resposta da lista.
      const marca = i.tipo === 'pmoc' ? 'faltando' : 'guardado';
      const pura = situacaoDoPapel({ situacao: marca, venceEm: i.venceEm, folgaDias: i.folgaDias, emAndamento: i.emAndamento }, i.hoje);
      expect([i.venceEm, i.situacao]).toEqual([i.venceEm, pura]);
      esperado[pura]++;
      esperado.todos++;
    }
    expect(esperado).toEqual({ todos: 9, vencido: 1, passou: 2, chegando: 2, andamento: 1, faltando: 1, em_dia: 2 });
    expect(lista.contagens).toEqual(esperado);
    // A ordem é a do último dia seguro (o sem data por último).
    const seguros = (lista.itens as any[]).map((i) => i.diaSeguro).filter(Boolean);
    expect(seguros).toEqual([...seguros].sort());
    expect((lista.itens as any[]).at(-1).diaSeguro).toBeNull();
    // A ficha que filtra devolve só a situação, com o total dela.
    const chegando = await svc.listar(presidente(), null, { situacao: 'chegando' });
    expect(chegando.itens.map((i: any) => i.situacao)).toEqual(['chegando', 'chegando']);
    expect(chegando.total).toBe(2);
    await expect(svc.listar(presidente(), null, { situacao: 'qualquer' })).rejects.toThrow(BadRequestException);
  });

  it('"Já renovei" (VD-3): só com o comprovante e a data depois de hoje; o papel novo recomeça e o antigo vira histórico', async () => {
    await limparPapeis();
    const p = await svc.guardar(gerente(), lojaA, { tipo: 'extintores', venceEm: somarDias(HOJE, 5), quemCuidaId: bruno }, { buffer: PDF(300), originalname: 'selo.pdf' });
    const sem: any = await svc.renovar(gerente(), lojaA, p.id, { venceEm: somarDias(HOJE, 365) }).catch((e) => e);
    expect(sem.getResponse().code).toBe('VENCIMENTO_SEM_COMPROVANTE');
    await expect(svc.renovar(gerente(), lojaA, p.id, { venceEm: HOJE }, { buffer: PDF(100) })).rejects.toThrow(BadRequestException);
    await expect(svc.renovar(gerente(), lojaA, p.id, { venceEm: somarDias(HOJE, 365) }, { buffer: Buffer.from('<html>') })).rejects.toThrow(BadRequestException);

    // Dois "Dar baixa" ao mesmo tempo: só um renova; o outro recebe 409.
    const [r1, r2] = await Promise.allSettled([
      svc.renovar(gerente(), lojaA, p.id, { venceEm: somarDias(HOJE, 365) }, { buffer: PDF(100), originalname: 'novo.pdf' }),
      svc.renovar(gerente(), lojaA, p.id, { venceEm: somarDias(HOJE, 366) }, { buffer: PDF(100), originalname: 'novo.pdf' }),
    ]);
    const feitos = [r1, r2].filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>[];
    const recusados = [r1, r2].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(feitos).toHaveLength(1);
    expect(recusados).toHaveLength(1);
    expect(recusados[0].reason).toBeInstanceOf(ConflictException);
    const novo = feitos[0].value;

    const lista = await svc.listar(gerente(), lojaA, {});
    expect(lista.itens.map((i: any) => i.id)).toEqual([novo.id]);
    expect(lista.itens[0]).toMatchObject({ quemCuida: 'Bruno Teste', temArquivo: true, folgaDias: 30 });
    const d = await svc.detalhe(gerente(), lojaA, novo.id);
    expect(d.historico.map((h: any) => h.id)).toEqual([p.id]);
    expect(d.trilha.map((t: any) => t.acao)).toEqual(['renovou', 'renovou', 'guardou']);
    // O antigo continua visível pelo histórico (e não aceita outra baixa).
    expect((await svc.detalhe(gerente(), lojaA, p.id)).substituidoEm).toBeTruthy();
    await expect(svc.renovar(gerente(), lojaA, p.id, { venceEm: somarDias(HOJE, 400) }, { buffer: PDF(100) })).rejects.toThrow(ConflictException);
    await expect(svc.editar(gerente(), lojaA, p.id, { numero: 'x' })).rejects.toThrow(ConflictException);
  });

  it('"Estou resolvendo" deixa em andamento uma vez só; editar muda só o que veio e conta o que mudou', async () => {
    await limparPapeis();
    const p = await svc.guardar(gerente(), lojaA, { tipo: 'caixa_dagua', venceEm: somarDias(HOJE, 3), numero: 'CERT 1' });
    const r1: any = await svc.resolvendo(gerente(), lojaA, p.id, {});
    expect(r1.jaEstava).toBe(false);
    expect((await svc.resolvendo(gerente(), lojaA, p.id, {})).jaEstava).toBe(true);
    await expect(svc.resolvendo(gerente(), lojaA, p.id, { motivo: 'x' })).rejects.toThrow(BadRequestException);
    expect((await svc.listar(gerente(), lojaA, {})).itens[0].situacao).toBe('andamento');

    const e = await svc.editar(gerente(), lojaA, p.id, { orgao: 'Empresa de limpeza', numero: 'CERT 1' });
    expect(e.mudou).toEqual(['o órgão']);
    expect((await svc.editar(gerente(), lojaA, p.id, {})).mudou).toEqual([]);
    await expect(svc.editar(gerente(), lojaA, p.id, { tipo: 'alvara' })).rejects.toThrow(BadRequestException);
    const d = await svc.detalhe(gerente(), lojaA, p.id);
    expect(d).toMatchObject({ numero: 'CERT 1', orgao: 'Empresa de limpeza', andamentoDesde: expect.any(String) });
    expect(d.trilha.map((t: any) => t.acao)).toEqual(['editou', 'estou_resolvendo', 'guardou']);
  });

  it('"O que esta loja precisa ter": a marca vira "Faltando", muda sem repetir, o papel guardado a substitui e depois trava a marca', async () => {
    await limparPapeis();
    const antes = await svc.precisa(gerente(), lojaA, {});
    expect(antes.itens.every((i: any) => i.estado === null)).toBe(true);
    await svc.marcarPrecisa(gerente(), lojaA, { tipo: 'pmoc', marca: 'faltando' });
    await svc.marcarPrecisa(gerente(), lojaA, { tipo: 'pmoc', marca: 'faltando' });
    expect((await papeisDe()).filter((p) => p.tipo === 'pmoc')).toHaveLength(1);
    expect((await svc.listar(gerente(), lojaA, { situacao: 'faltando' })).itens.map((i: any) => i.tipo)).toEqual(['pmoc']);
    await svc.marcarPrecisa(gerente(), lojaA, { tipo: 'pmoc', marca: 'nao_se_aplica' });
    expect((await svc.precisa(gerente(), lojaA, {})).itens.find((i: any) => i.tipo === 'pmoc')?.estado).toBe('nao_se_aplica');
    expect((await svc.listar(gerente(), lojaA, {})).itens).toEqual([]); // "Não se aplica" sai da conta
    await expect(svc.marcarPrecisa(gerente(), lojaA, { tipo: 'seguro', marca: 'faltando' })).rejects.toThrow(BadRequestException);
    await expect(svc.marcarPrecisa(gerente(), lojaA, { tipo: 'pmoc', marca: 'sim' })).rejects.toThrow(BadRequestException);

    await svc.marcarPrecisa(gerente(), lojaA, { tipo: 'ecad', marca: 'faltando' });
    const g = await svc.guardar(gerente(), lojaA, { tipo: 'ecad', venceEm: somarDias(HOJE, 90) });
    const ecad = (await papeisDe()).filter((p) => p.tipo === 'ecad');
    expect(ecad).toEqual([expect.objectContaining({ id: g.id, situacao: 'guardado' })]);
    const tentativa: any = await svc.marcarPrecisa(gerente(), lojaA, { tipo: 'ecad', marca: 'nao_se_aplica' }).catch((e) => e);
    expect(tentativa).toBeInstanceOf(ConflictException);
    expect((await svc.precisa(gerente(), lojaA, {})).itens.find((i: any) => i.tipo === 'ecad')?.estado).toBe('guardado');
    // Tirar a marca (null) apaga a linha da marca.
    await svc.marcarPrecisa(gerente(), lojaA, { tipo: 'pmoc', marca: null });
    expect((await svc.precisa(gerente(), lojaA, {})).itens.find((i: any) => i.tipo === 'pmoc')?.estado).toBeNull();
  });

  it('a trilha é só acréscimo (o banco recusa o UPDATE) e a abertura do arquivo fica anotada', async () => {
    await limparPapeis();
    const p = await svc.guardar(gerente(), lojaA, { tipo: 'pragas', venceEm: somarDias(HOJE, 90) }, { buffer: PDF(150), originalname: 'C:\\docs\\Certificado "pragas".pdf' });
    const a = await svc.arquivo(gerente(), lojaA, p.id);
    expect(a).toMatchObject({ nome: 'Certificado pragas.pdf', mime: 'application/pdf' });
    expect(a.bytes.length).toBe(150);
    const [ev] = await q(`select id from vencimento_evento where papel_id = $1 and acao = 'abriu_arquivo'`, [p.id]);
    expect(ev).toBeTruthy();
    await expect(q(`update vencimento_evento set acao = 'guardou' where id = $1`, [ev.id])).rejects.toThrow();
  });

  it('o pedido de manutenção: só papel de segurança, um só por papel (V151), ligado a ele', async () => {
    await limparPapeis();
    const lic = await svc.guardar(gerente(), lojaA, { tipo: 'alvara', venceEm: somarDias(HOJE, 30) });
    await expect(svc.pedirManutencao(gerente(), lojaA, lic.id)).rejects.toThrow(BadRequestException);
    const ext = await svc.guardar(gerente(), lojaA, { tipo: 'extintores', venceEm: somarDias(HOJE, 10) });
    const [a, b] = await Promise.all([svc.pedirManutencao(gerente(), lojaA, ext.id), svc.pedirManutencao(gerente(), lojaA, ext.id)]);
    expect([a.jaAberto, b.jaAberto].sort()).toEqual([false, true]);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]).toMatchObject({ tenantId: T, unidadeId: lojaA, dto: { titulo: 'Renovar: Extintores' } });
    const [l] = await q(`select manutencao_id::text as m from vencimento_papel where id = $1`, [ext.id]);
    expect(l.m).toBe(pedidos[0].id);
    expect((await svc.detalhe(gerente(), lojaA, ext.id)).manutencaoPedida).toBe(true);
  });

  it('apagar: só o presidente; o arquivo sai na hora e o papel sai da lista', async () => {
    await limparPapeis();
    const p = await svc.guardar(gerente(), lojaA, { tipo: 'coifa', venceEm: somarDias(HOJE, 90) }, { buffer: PDF(100) });
    await expect(svc.apagar(gerente(), lojaA, p.id)).rejects.toThrow(ForbiddenException);
    expect(await svc.apagar(presidente(), null, p.id)).toEqual({ id: p.id, apagado: true });
    const [l] = await q(`select apagado_em is not null as fora, arquivo is null as sem_bytes, arquivo_bytes from vencimento_papel where id = $1`, [p.id]);
    expect(l).toEqual({ fora: true, sem_bytes: true, arquivo_bytes: null });
    expect((await svc.listar(presidente(), null, {})).itens).toEqual([]);
    await expect(svc.detalhe(presidente(), null, p.id)).rejects.toThrow(NotFoundException);
  });

  it('VD-7: a retenção tira o papel que saiu de uso há mais de 5 anos (com a trilha), e só ele', async () => {
    await limparPapeis();
    const velho = await svc.guardar(gerente(), lojaA, { tipo: 'pragas', venceEm: somarDias(HOJE, 90) });
    const recente = await svc.guardar(gerente(), lojaA, { tipo: 'gas', venceEm: somarDias(HOJE, 90) });
    await q(`update vencimento_papel set substituido_em = now() - interval '5 years 1 day' where id = $1`, [velho.id]);
    await q(`update vencimento_papel set substituido_em = now() - interval '4 years' where id = $1`, [recente.id]);
    expect(await svc.reter(T)).toBe(1);
    expect((await papeisDe()).map((p) => p.id)).toEqual([recente.id]);
    expect(await q(`select 1 from vencimento_evento where papel_id = $1`, [velho.id])).toEqual([]);
  });

  it('o envio pelo HTTP usa o MESMO envio da rota: 10 MB passa, 10 MB + 1 é 413 em português', async () => {
    await limparPapeis();
    for (const m of ['guardar', 'editar', 'renovar'] as const) {
      const daRota = Reflect.getMetadata(INTERCEPTORS_METADATA, (VencimentosController.prototype as any)[m]);
      expect(daRota).toEqual([...ENVIO_DO_PAPEL]);
      expect(daRota[0]).toBe(ArquivoDoPapelGrande);
    }
    const enviar = async (bytes: Buffer) => {
      const fd = new FormData();
      fd.append('tipo', 'alvara');
      fd.append('venceEm', somarDias(HOJE, 90));
      fd.append('arquivo', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), 'alvara.pdf');
      const r = await fetch(`${base}/api/v1/vencimentos`, { method: 'POST', body: fd, headers: { 'x-teste-empresa': T, 'x-teste-loja': lojaA, 'x-teste-nivel': 'gerente' } });
      return { status: r.status, corpo: (await r.json().catch(() => null)) as any };
    };
    const grande = await enviar(PDF(LIMITE_DO_PAPEL + 1));
    expect(grande.status).toBe(413);
    expect(grande.corpo).toMatchObject({ code: 'VENCIMENTO_ARQUIVO_GRANDE' });
    const ok = await enviar(PDF(LIMITE_DO_PAPEL));
    expect(ok.status).toBe(201);
    const [l] = await q(`select arquivo_bytes, arquivo_mime, octet_length(arquivo) as tam from vencimento_papel where id = $1`, [ok.corpo.id]);
    expect(l).toMatchObject({ arquivo_bytes: LIMITE_DO_PAPEL, arquivo_mime: 'application/pdf' });
    expect(Number(l.tam)).toBe(LIMITE_DO_PAPEL);
  });

  it('o aviso do Mister (a fonte 18): lê só o papel vivo cujo último dia seguro chegou, e marca o reservado como só do presidente', async () => {
    await limparPapeis();
    const chegou = await svc.guardar(gerente(), lojaA, { tipo: 'alvara', venceEm: somarDias(HOJE, 60), folgaDias: '60' });
    const reservado = await svc.guardar(presidente(), lojaA, { tipo: 'seguro', venceEm: somarDias(HOJE, 10), folgaDias: '30' });
    await svc.guardar(gerente(), lojaA, { tipo: 'pragas', venceEm: somarDias(HOJE, 200) }); // longe
    const apagado = await svc.guardar(gerente(), lojaA, { tipo: 'gas', venceEm: somarDias(HOJE, 1) });
    await svc.apagar(presidente(), null, apagado.id);
    const avisos = new MisterAvisosService(db, {} as any, {} as any, {} as any);
    const so = (col: string) => sql`and ${sql.raw(col)} in (${T}::uuid)`;
    // Às 15h de hoje em São Paulo (depois das 9h da loja).
    const agora = new Date(`${HOJE}T18:00:00Z`);
    const s: any[] = await (avisos as any).vencimentosNasSituacoes(so, agora);
    const porPapel = new Map(s.map((x) => [x.dados.papelId, x]));
    expect([...porPapel.keys()].sort()).toEqual([chegou.id, reservado.id].sort());
    expect(porPapel.get(chegou.id)).toMatchObject({ tipo: 'vencimento_da_lei', unidadeId: lojaA, titulo: 'Alvará de funcionamento · Loja A: hoje é o último dia seguro' });
    expect(porPapel.get(chegou.id).dados.soPresidente).toBe(false);
    expect(porPapel.get(reservado.id)).toMatchObject({ tipo: 'vencimento_dia_seguro' });
    expect(porPapel.get(reservado.id).dados.soPresidente).toBe(true);
  });

  // ── fase V2: o papel pela foto e pela conversa do Mister, contra o banco de verdade ──
  const JPG = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, n % 251)]);
  const resumo = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const escopo = (nivel: string, presa: string | null = null, t = T) => ({ tenantId: t, colaboradorId: ana, nivel, presa, nome: 'Ana Teste', permissoes: null }) as any;
  function mister(o: { foto?: Buffer; leitura?: any; e?: any } = {}) {
    const enviados: string[] = [];
    const propostas: any[][] = [];
    const m = new MisterVencimentosService(
      db,
      { escopoDaTela: async () => o.e ?? escopo('presidente'), registrarPapeis: () => undefined } as any,
      { gravarDaConversa: async (...a: any[]) => void propostas.push(a) } as any,
      { baixarMidia: async () => (o.foto ? { buffer: o.foto } : null), enviar: async (_tel: string, msg: any) => void enviados.push(msg.texto) } as any,
      svc,
      { ler: async () => o.leitura } as any,
    );
    return { m, enviados, propostas };
  }
  const lido = (o: Record<string, unknown> = {}) => ({
    especie: 'papel',
    tipo: 'avcb',
    numero: 'AVCB 1',
    orgao: 'Bombeiros',
    venceEm: somarDias(HOJE, 300),
    dataEscrita: 'x',
    ondeLeu: 'embaixo',
    motivo: null,
    ...o,
  });

  it('V2: o papel do tipo já guardado na loja — o mais novo vivo, pela régua de quem pergunta (VD-2)', async () => {
    await limparPapeis();
    expect(await svc.guardadoDoTipo(presidente(), null, lojaA, 'alvara')).toBeNull();
    const velho = await svc.guardar(presidente(), lojaA, { tipo: 'alvara', venceEm: somarDias(HOJE, 30) });
    const novo: any = await svc.renovar(presidente(), lojaA, velho.id, { venceEm: somarDias(HOJE, 400) }, { buffer: PDF(100), originalname: 'novo.pdf' });
    await svc.guardar(presidente(), lojaB, { tipo: 'alvara', venceEm: somarDias(HOJE, 90) });
    expect(await svc.guardadoDoTipo(presidente(), null, lojaA, 'alvara')).toEqual({ id: novo.id, nome: 'Alvará de funcionamento', venceEm: somarDias(HOJE, 400), folgaDias: 60 });
    expect(await svc.guardadoDoTipo(gerente(), lojaA, lojaA, 'alvara')).toMatchObject({ id: novo.id });
    // A loja que a pessoa não vê e a outra empresa: nada.
    expect(await svc.guardadoDoTipo(gerente(), lojaA, lojaB, 'alvara')).toBeNull();
    expect(await svc.guardadoDoTipo(presidente(T2), null, lojaA, 'alvara')).toBeNull();
    // O reservado: o presidente acha; o gerente não.
    const seg = await svc.guardar(presidente(), lojaA, { tipo: 'seguro', venceEm: somarDias(HOJE, 100) });
    expect(await svc.guardadoDoTipo(presidente(), null, lojaA, 'seguro')).toMatchObject({ id: seg.id });
    expect(await svc.guardadoDoTipo(gerente(), lojaA, lojaA, 'seguro')).toBeNull();
    // O apagado não conta (e o antigo, substituído, também não).
    await svc.apagar(presidente(), null, novo.id);
    expect(await svc.guardadoDoTipo(presidente(), null, lojaA, 'alvara')).toBeNull();
  });

  it('V2: a foto lida vira PROPOSTA (nada é guardado); saúde para; o reservado não vai ao gerente; o mesmo papel não repete', async () => {
    await limparPapeis();
    const foto = JPG(2000);
    // Saúde: nada.
    let x = mister({ leitura: { especie: 'saude' } });
    expect(await x.m.daFoto({ tenantId: T, colaboradorId: ana } as any, foto, 'm-1')).toEqual({ saude: true });
    expect(x.propostas).toEqual([]);
    // O reservado lido pelo gerente: só a nota, sem nada do que foi lido.
    x = mister({ leitura: lido({ tipo: 'aluguel', numero: 'CONTRATO 9' }), e: escopo('gerente', lojaA) });
    const reservado: any = await x.m.daFoto({ tenantId: T, colaboradorId: ana } as any, foto, 'm-2');
    expect(reservado).toEqual({ nota: NOTA_DO_PAPEL_RESERVADO, reservado: true });
    expect(JSON.stringify(reservado)).not.toContain('CONTRATO 9');
    expect(x.propostas).toEqual([]);
    // O gerente com um papel comum: a proposta com a loja dele, o resumo e o hash da foto; nada no banco.
    x = mister({ leitura: lido(), e: escopo('gerente', lojaA) });
    const n: any = await x.m.daFoto({ tenantId: T, colaboradorId: ana } as any, foto, 'm-3');
    expect(n.nota).toContain('nada foi guardado ainda');
    expect(x.propostas).toHaveLength(1);
    const [tenant, unidade, , procedimento, nivel, par, prazo] = x.propostas[0];
    expect([tenant, unidade, procedimento, nivel, prazo]).toEqual([T, null, 'guardar_papel', 'botao', 72 * 60]);
    expect(par).toMatchObject({ acao: 'guardar_papel', colaboradorId: ana, lojaId: lojaA, loja: 'Loja A', hash: resumo(foto), midiaId: 'm-3', folgaDias: 90, papelId: null });
    expect(par.resumoDaAcao).toContain('Guardar em Vencimentos, na Loja A');
    expect(await papeisDe()).toEqual([]);
    // O presidente com duas lojas: a loja fica em aberto (a IA pergunta).
    x = mister({ leitura: lido() });
    expect(((await x.m.daFoto({ tenantId: T, colaboradorId: ana } as any, foto, 'm-4')) as any).nota).toContain('pergunte à pessoa antes de propor');
    expect(x.propostas[0][5]).toMatchObject({ lojaId: null });
    // A loja já tem este papel com a mesma data: nada a fazer, sem proposta.
    await svc.guardar(presidente(), lojaA, { tipo: 'avcb', venceEm: somarDias(HOJE, 300) });
    x = mister({ leitura: lido(), e: escopo('gerente', lojaA) });
    expect(((await x.m.daFoto({ tenantId: T, colaboradorId: ana } as any, foto, 'm-5')) as any).nota).toContain('nada foi guardado');
    expect(x.propostas).toEqual([]);
    // A supervisão nem chega à leitura.
    x = mister({ leitura: lido(), e: escopo('supervisao', lojaA) });
    expect(await x.m.daFoto({ tenantId: T, colaboradorId: ana } as any, foto, 'm-6')).toBeNull();
  });

  it('V2: o "Guardar" da conversa grava pelo serviço da tela só com a MESMA foto; o "feito" sai com a linha conferida', async () => {
    await limparPapeis();
    const foto = JPG(3000);
    const par = {
      acao: 'guardar_papel', colaboradorId: ana, nivel: 'presidente', midiaId: 'midia-1', hash: resumo(foto), tipo: 'avcb', numero: 'AVCB 1', orgao: 'Bombeiros',
      venceEm: somarDias(HOJE, 300), dataEscrita: null, ondeLeu: null, lojaId: lojaA, loja: 'Loja A', folgaDias: 90, papelId: null, papelNome: null, papelVenceEm: null, papelFolga: null,
    };
    const prop = (parametros: any) => ({ id: randomUUID(), tenantId: T, procedimento: 'guardar_papel', parametros });
    // A foto que voltou diferente: nada é guardado.
    expect(await mister({ foto: JPG(3001) }).m.executar(prop(par), escopo('presidente'))).toEqual({ feita: false, texto: expect.stringContaining('Nada foi guardado') });
    // A foto que não voltou: nada é guardado.
    expect((await mister({}).m.executar(prop(par), escopo('presidente'))).feita).toBe(false);
    // O reservado pelo gerente: nada é guardado (a régua de AGORA, V130).
    expect(await mister({ foto }).m.executar(prop({ ...par, tipo: 'seguro' }), escopo('gerente', lojaA))).toEqual({ feita: false, texto: 'esse papel fica só com o presidente e o C&O. Nada foi guardado.' });
    expect(await papeisDe()).toEqual([]);

    const r = await mister({ foto }).m.executar(prop(par), escopo('presidente'));
    expect(r.feita).toBe(true);
    expect(r.texto).toContain(`Guardado em Vencimentos: "Licença dos bombeiros (AVCB)" da Loja A, que vence em ${dataNaTela(somarDias(HOJE, 300))}.`);
    expect(r.texto).toContain('A foto ficou junto.');
    const [l] = await q(
      `select tipo, numero, orgao, vence_em::text as vence, folga_dias, arquivo_sha256, arquivo_mime, unidade_id::text as loja from vencimento_papel where tenant_id = $1`,
      [T],
    );
    expect(l).toEqual({ tipo: 'avcb', numero: 'AVCB 1', orgao: 'Bombeiros', vence: somarDias(HOJE, 300), folga_dias: 90, arquivo_sha256: resumo(foto), arquivo_mime: 'image/jpeg', loja: lojaA });
    expect(auditoria.find((a) => a.acao === 'vencimento.guardar')).toMatchObject({ origem: 'whatsapp', atorId: ana });

    // A baixa: o mesmo tipo já guardado → o papel novo com a foto como comprovante; o antigo vira histórico.
    const [atual] = await papeisDe();
    const foto2 = JPG(4000);
    const baixa = { ...par, midiaId: 'midia-2', hash: resumo(foto2), venceEm: somarDias(HOJE, 800), papelId: atual.id, papelNome: 'Licença dos bombeiros (AVCB)', papelVenceEm: par.venceEm, papelFolga: 90 };
    const r2 = await mister({ foto: foto2 }).m.executar(prop(baixa), escopo('presidente'));
    expect(r2).toEqual({ feita: true, texto: expect.stringContaining('Baixa dada em "Licença dos bombeiros (AVCB)" da Loja A: o papel novo vence em') });
    let ps = await papeisDe();
    expect(ps).toHaveLength(2);
    expect(ps.find((p) => p.id === atual.id)!.substituido_em).not.toBeNull();
    // A mesma baixa de novo (o toque repetido): o antigo já foi renovado — não deu, e nada novo.
    const r3 = await mister({ foto: foto2 }).m.executar(prop(baixa), escopo('presidente'));
    expect(r3.feita).toBe(false);
    expect(r3.texto).toContain('Nada foi guardado.');
    ps = await papeisDe();
    expect(ps).toHaveLength(2);
  });

  it('V2: os botões do aviso — "Estou resolvendo" e "Já renovei" marcam em andamento, "Ver o papel" manda o link; o reservado é "não achei" para o gerente', async () => {
    await limparPapeis();
    const alv = await svc.guardar(gerente(), lojaA, { tipo: 'alvara', venceEm: somarDias(HOJE, 20) });
    const seg = await svc.guardar(presidente(), lojaA, { tipo: 'seguro', venceEm: somarDias(HOJE, 20) });
    const quem = (t = T) => ({ telefone: '5500000000000', vinculos: [{ tenantId: t, colaboradorId: ana }] }) as any;
    let x = mister({ e: escopo('gerente', lojaA) });
    expect(await x.m.tocou(`venc:ver:${alv.id}`, quem())).toBe(true);
    expect(x.enviados[0]).toContain(`/vencimentos?papel=${alv.id}`);
    expect(await x.m.tocou(`venc:resolvendo:${alv.id}`, quem())).toBe(true);
    expect((await q(`select andamento_desde from vencimento_papel where id = $1`, [alv.id]))[0].andamento_desde).not.toBeNull();
    expect(x.enviados[1]).toContain('Anotei: Alvará de funcionamento · Loja A está em andamento desde');
    expect(await x.m.tocou(`venc:renovei:${alv.id}`, quem())).toBe(true);
    expect(x.enviados[2]).toBe(TEXTOS_DO_VENCIMENTO.renovei);
    // O reservado para o gerente: "não achei", e nada muda.
    expect(await x.m.tocou(`venc:resolvendo:${seg.id}`, quem())).toBe(true);
    expect(x.enviados[3]).toBe(TEXTOS_DO_VENCIMENTO.naoAchado);
    expect((await q(`select andamento_desde from vencimento_papel where id = $1`, [seg.id]))[0].andamento_desde).toBeNull();
    // A supervisão: só a frase, nada muda.
    x = mister({ e: escopo('supervisao', lojaA) });
    expect(await x.m.tocou(`venc:resolvendo:${seg.id}`, quem())).toBe(true);
    expect(x.enviados).toEqual([TEXTOS_DO_VENCIMENTO.soGestao]);
    // O vínculo de outra empresa: o botão não é dela.
    x = mister();
    expect(await x.m.tocou(`venc:resolvendo:${alv.id}`, quem(T2))).toBe(false);
    expect(x.enviados).toEqual([]);
  });

  it('V2: a consulta da conversa — os papéis sem nome de pessoa; o gerente sem os reservados', async () => {
    await limparPapeis();
    await svc.guardar(gerente(), lojaA, { tipo: 'alvara', venceEm: somarDias(HOJE, 5), quemCuidaId: bruno });
    await svc.guardar(presidente(), lojaA, { tipo: 'seguro', venceEm: somarDias(HOJE, 5), numero: 'APOLICE 77' });
    await svc.guardar(gerente(), lojaA, { tipo: 'saude', colaboradorId: ana, venceEm: somarDias(HOJE, 100) });
    const g: any = await mister().m.papeisParaAConversa(escopo('gerente', lojaA), { atual: null, nome: 'Loja A' });
    // Os papéis pelo CAMPO `papel`, nunca pelo texto inteiro: a chave `ultimoDiaSeguro` casa com "Seguro" (ERR-1871).
    const nomes = (r: any): string[] => r.dados.papeis.map((x: any) => x.papel);
    expect(nomes(g)).toEqual(expect.arrayContaining(['Alvará de funcionamento']));
    expect(nomes(g)).not.toContain('Seguro');
    // Os valores que não podem sair: o número da apólice e os nomes das pessoas, como palavras inteiras.
    const texto = JSON.stringify(g);
    expect(texto).not.toMatch(/\bAPOLICE\b|\bBruno\b|\bAna Teste\b/);
    expect(g.dados.reservados).toBeDefined();
    expect(g.atencao).toEqual([expect.stringContaining('Alvará de funcionamento (Loja A) passou do último dia seguro')]);
    const p: any = await mister().m.papeisParaAConversa(escopo('presidente'), { atual: lojaA, nome: 'Loja A' });
    expect(nomes(p)).toEqual(expect.arrayContaining(['Alvará de funcionamento', 'Seguro']));
    expect(JSON.stringify(p)).not.toMatch(/\bBruno\b|\bAna Teste\b/);
  });
});
