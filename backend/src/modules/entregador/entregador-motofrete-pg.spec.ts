import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { INestApplication, Module, UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { MSG_PRESTADOR_FORA_DA_ESCALA, MSG_PRESTADOR_SO_POR_ENTREGA, MSG_SEM_NFSE } from '../../common/prestador';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ColaboradorService } from '../colaborador/colaborador.service';
import { MSG_MEI_COM_ADMISSAO, MSG_MEI_FOI_EMPREGADO, MSG_MEI_SO_ENTREGADOR, VERSAO_MINIMA_INTERMITENTE } from '../colaborador/vinculo';
import { EscalaService } from '../escala/escala.service';
import { CadastroDoEntregadorService } from './cadastro-do-entregador.service';
import { EntregadorService } from './entregador.service';
import { KmDasSaidasService } from './km-das-saidas.service';
import { MotofreteController } from './motofrete.controller';
import { NfseDoPrestadorService } from './nfse-do-prestador.service';
import { PastaDoMotofreteService } from './pasta-do-motofrete.service';
import { MAPA_SEM_RESPOSTA, SEM_PONTO_DA_LOJA } from './saidas-do-entregador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MOTOFRETE E O MEI PRESTADOR (contratação, frente 5, fase 11; migs 594 e 596) contra Postgres de verdade: o vínculo `mei`, a Escala
// que recusa o prestador em cada porta, a pasta com o arquivo cifrado, o substituto, a NFS-e que libera o pagamento (com dois
// pagamentos ao mesmo tempo — V72), o km medido pelo mapa (um mapa falso, em HTTP) só com a Contratação ligada na loja, e o
// isolamento entre lojas e empresas. As rotas
// passam pelo controlador de verdade, com os guardas de perfil e de permissão; só a leitura do token é do teste.
//
// As tabelas só da nuvem entram como na `conta-do-dia-pg.spec.ts`: cada cadeia só se falta a tabela, com a trava da empresa.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('entregador-motofrete-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
const APP = `motofrete-pg-${process.pid}`;
const PDF = Buffer.from('%PDF-1.4 documento de teste');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('foto de teste')]);
const CNPJ = '11222333000181';
const OUTRO_CNPJ = '12ABC34501DE35';
const LOJA = { lat: -22.9, lng: -43.2 };

descrever('o motofrete e o MEI prestador · Postgres', () => {
  let pool: Pool;
  let db: any;
  let app: INestApplication;
  let base = '';
  let mapa: Server;
  const T = randomUUID();
  const T2 = randomUUID();
  const antes = { chave: process.env.SEGREDOS_CHAVE, osrm: process.env.OSRM_URL };
  const auditoria: any[] = [];
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  let HOJE = '';
  const D = (n: number) => somarDias(HOJE, n);
  const funcoes: Record<string, string> = {};
  let colaboradores: ColaboradorService;
  let escala: EscalaService;
  let ent: EntregadorService;
  let pastas: PastaDoMotofreteService;
  let notas: NfseDoPrestadorService;
  let cadastro: CadastroDoEntregadorService;
  let km: KmDasSaidasService;

  const registrar = {
    registrar: async (e: any) => void auditoria.push(e),
    registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
  } as any;

  const q = async (texto: string, params: unknown[] = []) => (await repetirNaCorridaDeCatalogo(() => pool.query(texto, params))).rows as any[];
  const existe = async (tabela: string) => (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [tabela]))[0].ok === true;
  const temColuna = async (tabela: string, coluna: string) =>
    (await q(`select count(*)::int as n from information_schema.columns where table_schema = current_schema() and table_name = $1 and column_name = $2`, [tabela, coluna]))[0].n > 0;
  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        if (!(await migrationJaCriada(c, arq))) await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const erroDe = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    throw new Error('não recusou');
  };
  /** O status e o corpo da recusa. */
  const recusa = async (p: Promise<unknown>) => {
    const e = await erroDe(p);
    if (typeof e.getStatus !== 'function') throw e;
    const r = e.getResponse();
    return { status: e.getStatus(), ...(typeof r === 'string' ? { message: r } : r) };
  };
  const presasAtras = async (pid: number, quantas: number): Promise<boolean> => {
    for (let i = 0; i < 600; i++) {
      const [{ n }] = await q(
        `with recursive presas(p) as (
           select a.pid from pg_stat_activity a where $1 = any(pg_blocking_pids(a.pid))
           union
           select a.pid from pg_stat_activity a join presas on presas.p = any(pg_blocking_pids(a.pid)))
         select count(*)::int as n from presas`,
        [pid],
      );
      if (n >= quantas) return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    return false;
  };

  // ── O mapa falso ──
  const caminhos: string[] = [];
  let respostaDoMapa: (caminho: string) => { status: number; corpo: unknown } = () => ({ status: 200, corpo: { code: 'Ok', routes: [{ distance: 5500.4 }] } });

  // ── Quem chama pela porta ──
  const pessoaQueChama = (categoria: string, o: any = {}) => ({ tenantId: T, colaboradorId: randomUUID(), categoria, nome: 'Paula Nunes', permissoes: { delivery: true, ver_financeiro: true }, ...o });
  const quem: Record<string, any> = {};
  async function http(metodo: string, caminho: string, quemChama: string, corpo?: unknown) {
    const form = corpo instanceof FormData;
    const r = await fetch(`${base}/api/v1/entregador/motofrete${caminho}`, {
      method: metodo,
      headers: { 'x-teste': quemChama, ...(corpo !== undefined && !form ? { 'content-type': 'application/json' } : {}) },
      ...(corpo === undefined ? {} : { body: form ? (corpo as FormData) : JSON.stringify(corpo) }),
    });
    const bytes = Buffer.from(await r.arrayBuffer());
    const json = (r.headers.get('content-type') ?? '').includes('json');
    const lido = (json ? JSON.parse(bytes.toString('utf8')) : null) as any;
    // Na API quem põe o `statusCode` no corpo da recusa é o filtro global de erros; aqui vale o código HTTP que saiu de fato.
    return { status: r.status, cabecalhos: r.headers, bytes, corpo: r.status >= 400 ? { ...lido, statusCode: r.status } : lido };
  }
  const formulario = (campos: Record<string, string>, arquivo?: { bytes: Buffer; nome: string; tipo: string }) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(campos)) f.append(k, v);
    if (arquivo) f.append('arquivo', new Blob([new Uint8Array(arquivo.bytes)], { type: arquivo.tipo }), arquivo.nome);
    return f;
  };

  // ── As pessoas e as entregas ──
  async function pessoa(nome: string, vinculo: string, o: { funcao?: string; loja?: string | null; t?: string } = {}): Promise<string> {
    const t = o.t ?? T;
    const [{ id }] = await q(
      `insert into colaborador (tenant_id, nome, unidade_id, vinculo, status, funcao_id) values ($1, $2, $3, $4, 'ativo', $5) returning id::text as id`,
      [t, nome, o.loja === undefined ? lojaA : o.loja, vinculo, funcoes[o.funcao ?? (t === T ? 'entregador' : 'entregador2')]],
    );
    return id;
  }
  const doCadastro = (id: string, o: { veiculo?: string; km?: number; cnpj?: string; t?: string }) =>
    q(`insert into entregador_cadastro (colaborador_id, tenant_id, veiculo, km_centavos, cnpj) values ($1, $2, $3, $4, $5)`, [
      id, o.t ?? T, o.veiculo ?? null, o.km ?? null, o.cnpj ?? null,
    ]);
  /** Uma entrega concluída, para o pagamento e o relatório. */
  const concluida = async (entregador: string, quando: string | null, taxa: number, o: { loja?: string; t?: string } = {}) =>
    (
      await q(
        `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, taxa_entrega, entregador_id, entregue_em, concluido_em)
         values ($1, $2, 'cardapio', 'entrega', 'concluido', 40, $3, $4, coalesce($5::timestamptz, now()), coalesce($5::timestamptz, now())) returning id::text as id`,
        [o.t ?? T, o.loja ?? lojaA, taxa, entregador, quando],
      )
    )[0].id as string;
  let paradas = 0;
  /**
   * Um pedido que saiu com alguém. `saiu` e `entregue` = quando ("130 minutes" atrás, ou o instante). A posição da entrega entra guardada,
   * como a do rastreio: o teste nunca procura endereço na internet.
   */
  async function saiu(
    entregador: string,
    o: { saiu: string; entregue?: string | null; status?: string; saida?: string; ordem?: number; loja?: string; semEndereco?: boolean; tipo?: string },
  ): Promise<string> {
    const em = (campo: string) => `case when ${campo}::text ~ '^\\d{4}-' then ${campo}::text::timestamptz else now() - ${campo}::text::interval end`;
    const [{ id }] = await q(
      `insert into pedido_externo (tenant_id, unidade_id, canal, tipo, status, total, taxa_entrega, entregador_id, despachado_em, entregue_em, concluido_em,
                                   saida_id, ordem_parada, endereco_rua)
       values ($1, $2, 'cardapio', $3, $4, 40, 8, $5, ${em('$6')}, ${em('$7')}, ${em('$7')}, $8, $9, $10) returning id::text as id`,
      [
        T, o.loja ?? lojaA, o.tipo ?? 'entrega', o.status ?? 'concluido', entregador, o.saiu, o.entregue === undefined ? '20 minutes' : o.entregue,
        o.saida ?? null, o.ordem ?? null, o.semEndereco ? null : 'Rua do Teste',
      ],
    );
    if (!o.semEndereco) {
      paradas += 1;
      await q(`insert into entregador_chegada (tenant_id, pedido_id, lat, lng) values ($1, $2, $3, $4)`, [T, id, LOJA.lat - paradas / 1000, LOJA.lng]);
    }
    return id;
  }
  const pontoDe = async (pedidoId: string) => {
    const [c] = await q(`select lat::float8 as lat, lng::float8 as lng from entregador_chegada where pedido_id = $1`, [pedidoId]);
    return `${c.lng},${c.lat}`;
  };
  const daLoja = `${LOJA.lng},${LOJA.lat}`;
  const kmDe = (entregador: string) =>
    q(
      `select chave, to_char(data, 'YYYY-MM-DD') as data, pedidos::text[] as pedidos, paradas, metros, km_centavos, motivo, tentativas,
              round(extract(epoch from proxima_em - now()) / 60)::int as falta_min, voltou_em is not null as voltou
         from entregador_km where colaborador_id = $1 order by saiu_em, chave`,
      [entregador],
    );
  /** A Contratação ligada ou desligada na empresa (sem a loja) ou numa loja, `ha` esse tempo. */
  const contratacao = async (ativo: boolean, ha: string, o: { loja?: string; t?: string } = {}) => {
    await semContratacao(o);
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo, updated_at) values ($1, $2, 'contratacao', $3, now() - $4::interval)`, [
      o.t ?? T, o.loja ?? null, ativo, ha,
    ]);
  };
  const semContratacao = (o: { loja?: string; t?: string } = {}) =>
    q(`delete from modulo_ativacao where tenant_id = $1 and unidade_id is not distinct from $2::uuid and modulo = 'contratacao'`, [o.t ?? T, o.loja ?? null]);

  // ── A Escala ──
  let vagas = 0;
  let setorId = '';
  async function turno(ini = '10:00', fim = '14:00') {
    return (await q(`insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, $3, $4, $5) returning id::text as id`, [T, lojaA, `T ${++vagas}`, ini, fim]))[0].id as string;
  }
  async function etiqueta() {
    return (
      await q(`insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'EN', $5) returning id::text as id`, [
        T, lojaA, setorId, funcoes.entregador, ++vagas,
      ])
    )[0].id as string;
  }
  const alocar = async (pessoaId: string | null, dia: string) =>
    (
      await q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6) returning id::text as id`, [
        T, lojaA, dia, await turno(), await etiqueta(), pessoaId,
      ])
    )[0].id as string;
  const convocar = (pessoaId: string, dia: string, ini: string, fim: string, situacao = 'aceita', alocacao: string | null = null) =>
    q(
      `insert into convocacao (tenant_id, unidade_id, escala_alocacao_id, colaborador_id, chave, data, hora_inicio, hora_fim, situacao, respondida_em, respondida_por, envio)
       values ($1, $2, $3, $4, gen_random_uuid(), $5, $6, $7, $8, ${situacao === 'aceita' ? "now(), 'pagina'" : 'null, null'}, 'enviado')`,
      [T, lojaA, alocacao, pessoaId, dia, ini, fim, situacao],
    );

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    process.env.SEGREDOS_CHAVE = Buffer.alloc(32, 7).toString('base64'); // a chave de segredos do teste (nunca a real)
    pool = new Pool({ connectionString: URL_PG, application_name: APP, max: 12 });
    db = drizzle(pool, { schema });
    if (!(await existe('admissao')))
      for (const arq of [
        '389_vagas_e_candidatos.sql', '397_candidato_distancia.sql', '427_candidato_confirmacao.sql', '430_vaga_abertura.sql',
        '580_pre_entrevista.sql', '581_vaga_clt.sql', '576_colaborador_dados_pessoais.sql', '583_admissao.sql',
      ])
        await aplicar(arq);
    for (const arq of ['584_contrato.sql', '585_esocial.sql', '589_turno_oferecido.sql', '590_convocacao.sql', '591_conta_do_dia.sql']) await aplicar(arq);
    if (!(await existe('entregador_chegada'))) await aplicar('201_entregador_chegada.sql');
    if (!(await existe('entregador_perfil_pagamento')))
      for (const arq of ['202_entregador_pagamento.sql', '205_entregador_perfil_pagamento.sql', '207_entregador_fechamento_periodo.sql']) await aplicar(arq);
    // As colunas da configuração que o pagamento lê (o raio, o lote e o aviso da portaria) e a saída do app.
    if (!(await temColuna('entregador_config', 'raio_chegada_m'))) await aplicar('203_entregador_raio_chegada.sql');
    if (!(await existe('entregador_saida')) || !(await temColuna('entregador_config', 'max_pedidos_entregador'))) await aplicar('210_entregador_saida_rastreio.sql');
    await aplicar('527_aviso_portaria.sql');
    await aplicar('594_entregador_motofrete.sql');
    await aplicar('600_vale_transporte_calculo.sql'); // o vale do turno e o % da loja na leitura da conta (mig 600)
    // `edge_status` é da nuvem: no banco de loja do CI pode faltar, ou vir na forma mínima de outra spec.
    await repetirNaCorridaDeCatalogo(() =>
      pool.query(`create table if not exists edge_status (id uuid default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now());
                  alter table edge_status add column if not exists equipamento_id uuid;
                  alter table edge_status add column if not exists versao text`),
    );

    colaboradores = new ColaboradorService(db, registrar);
    escala = new EscalaService(db);
    const delivery = {
      listarEntregadores: (t: string) =>
        q(`select c.id::text as id, c.nome from colaborador c join funcao f on f.id = c.funcao_id where c.tenant_id = $1 and c.status = 'ativo' and f.nome ilike '%entregador%' order by c.nome`, [t]),
    } as any;
    ent = new EntregadorService(db, delivery, {} as any);
    pastas = new PastaDoMotofreteService(db, registrar);
    notas = new NfseDoPrestadorService(db, registrar, ent);
    cadastro = new CadastroDoEntregadorService(db, registrar, ent, pastas, notas);
    km = new KmDasSaidasService(db, ent);

    await q(`insert into empresa (id, nome) values ($1, 'teste motofrete'), ($2, 'outra empresa do motofrete')`, [T, T2]);
    const loja = async (t: string, nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id::text as id`, [t, nome]))[0].id;
    lojaA = await loja(T, 'Centro');
    lojaB = await loja(T, 'Praia');
    lojaC = await loja(T2, 'Centro');
    const funcao = async (t: string, nome: string) => (await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, 'execucao') returning id::text as id`, [t, nome]))[0].id;
    funcoes.entregador = await funcao(T, 'Entregador de moto');
    funcoes.atendente = await funcao(T, 'Atendente');
    funcoes.entregador2 = await funcao(T2, 'Entregador');
    [{ id: setorId }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Entrega') returning id::text as id`, [T, lojaA]);
    // O ponto no mapa só da loja A: a loja B não tem, e a da empresa inteira também não.
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, end_lat, end_lng) values ($1, $2, $3, $4, $5)`, [T, lojaA, `motofrete-${randomUUID()}`, LOJA.lat, LOJA.lng]);
    HOJE = await dataDaLoja(db, T, lojaA);

    Object.assign(quem, {
      gerente: pessoaQueChama('gerente', { unidadeId: lojaA }),
      semValores: pessoaQueChama('gerente', { unidadeId: lojaA, permissoes: { delivery: true } }),
      supervisao: pessoaQueChama('supervisao', { unidadeId: lojaA, permissoes: { delivery: true } }),
      execucao: pessoaQueChama('execucao', { unidadeId: lojaA }),
      semDelivery: pessoaQueChama('gerente', { unidadeId: lojaA, permissoes: { ver_financeiro: true } }),
      daLojaB: pessoaQueChama('gerente', { unidadeId: lojaB }),
      presidente: pessoaQueChama('presidente'),
      deOutraEmpresa: pessoaQueChama('presidente', { tenantId: T2 }),
    });

    mapa = createServer((req, res) => {
      caminhos.push(String(req.url));
      const { status, corpo } = respostaDoMapa(String(req.url));
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(corpo));
    });
    await new Promise<void>((ok) => mapa.listen(0, '127.0.0.1', ok));
    process.env.OSRM_URL = `http://127.0.0.1:${(mapa.address() as any).port}/`;

    // O controlador de verdade: só o guarda do token vira o do teste; o do perfil e o da permissão são os da casa.
    expect(Reflect.getMetadata(GUARDS_METADATA, MotofreteController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
    class TokenDoTeste {
      canActivate(ctx: any): boolean {
        const req = ctx.switchToHttp().getRequest();
        const u = quem[String(req.headers['x-teste'] ?? '')];
        if (!u) throw new UnauthorizedException();
        req.user = u;
        return true;
      }
    }
    Reflect.defineMetadata(GUARDS_METADATA, [TokenDoTeste, RolesGuard, PermissoesGuard], MotofreteController);
    @Module({
      controllers: [MotofreteController],
      providers: [
        { provide: CadastroDoEntregadorService, useValue: cadastro },
        { provide: PastaDoMotofreteService, useValue: pastas },
        { provide: NfseDoPrestadorService, useValue: notas },
        { provide: AuditoriaService, useValue: registrar },
      ],
    })
    class ModuloDoTeste {}
    app = await NestFactory.create(ModuloDoTeste, { logger: false });
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise((ok) => (mapa ? mapa.close(ok) : ok(null)));
    for (const [k, v] of [['SEGREDOS_CHAVE', antes.chave], ['OSRM_URL', antes.osrm]] as const)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of [
        'entregador_nfse', 'entregador_km', 'entregador_documento', 'entregador_substituto', 'entregador_cadastro', 'entregador_chegada', 'pedido_externo',
        'entregador_saida', 'entregador_fechamento', 'entregador_perfil_pagamento', 'entregador_config', 'lancamento_caixa', 'caixa_sessao', 'convocacao',
        'escala_alocacao', 'escala_regra', 'etiqueta', 'turno', 'setor', 'admissao', 'edge_status', 'equipamento', 'cardapio_config', 'colaborador_funcao',
        'colaborador', 'funcao', 'unidade',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
    caminhos.length = 0;
    respostaDoMapa = () => ({ status: 200, corpo: { code: 'Ok', routes: [{ distance: 5500.4 }] } });
  });

  // ─────────────────────────────── o vínculo ───────────────────────────────

  describe('o vínculo MEI', () => {
    const ator = { colaboradorId: randomUUID(), categoria: 'presidente' } as any;
    const passar = (id: string, dto: any) => colaboradores.update(T, id, dto, ator);

    it('1: só com função de entregador — no cadastro novo, na troca do vínculo e na troca da função', async () => {
      const novo = (funcaoId: string) => colaboradores.create(T, { nome: 'MEI novo', vinculo: 'mei', funcaoId, funcaoIds: [funcaoId] } as any, 'presidente', lojaA, ator);
      expect(await recusa(novo(funcoes.atendente))).toMatchObject({ status: 400, message: MSG_MEI_SO_ENTREGADOR });
      expect(await recusa(colaboradores.create(T, { nome: 'Sem função', vinculo: 'mei' } as any, 'presidente', lojaA, ator))).toMatchObject({ status: 400, message: MSG_MEI_SO_ENTREGADOR });
      const criado = await novo(funcoes.entregador);
      expect(await recusa(passar(criado.id, { funcaoId: funcoes.atendente, funcaoIds: [funcoes.atendente] }))).toMatchObject({ status: 400, message: MSG_MEI_SO_ENTREGADOR });
      const atendente = await pessoa('Autônomo do salão', 'autonomo', { funcao: 'atendente' });
      expect(await recusa(passar(atendente, { vinculo: 'mei' }))).toMatchObject({ status: 400, message: MSG_MEI_SO_ENTREGADOR });
      // Salvar de novo quem já é MEI não confere nada outra vez.
      await expect(passar(criado.id, { nome: 'MEI de sempre', vinculo: 'mei' })).resolves.toMatchObject({ vinculo: 'mei', nome: 'MEI de sempre' });
    });

    it('2: com o servidor de uma loja atrasado, o vínculo não entra; com ele na versão, entra', async () => {
      const autonomo = await pessoa('Autônomo', 'autonomo');
      const [{ id: eq }] = await q(`insert into equipamento (tenant_id, unidade_id, nome, tipo, token, ativo) values ($1, $2, 'Servidor do balcão', 'servidor_local', $3, true) returning id::text as id`, [T, lojaA, `motofrete-${randomUUID()}`]);
      try {
        const r = await recusa(passar(autonomo, { vinculo: 'mei' }));
        expect(r.status).toBe(409);
        expect(r.message).toContain('"Servidor do balcão"');
        expect(r.message).toContain(VERSAO_MINIMA_INTERMITENTE);
        await q(`insert into edge_status (tenant_id, unidade_id, equipamento_id, versao) values ($1, $2, $3, $4)`, [T, lojaA, eq, VERSAO_MINIMA_INTERMITENTE]);
        await expect(passar(autonomo, { vinculo: 'mei' })).resolves.toMatchObject({ vinculo: 'mei' });
      } finally {
        await q(`delete from edge_status where tenant_id = $1`, [T]);
        await q(`delete from equipamento where tenant_id = $1`, [T]);
      }
    });

    it('3: quem era empregado pede a confirmação dos 18 meses, que fica na auditoria; com o contrato vivo, não passa', async () => {
      const exEmpregado = await pessoa('Ex-empregado', 'horista');
      expect(await recusa(passar(exEmpregado, { vinculo: 'mei' }))).toMatchObject({ status: 409, code: 'MEI_FOI_EMPREGADO', message: MSG_MEI_FOI_EMPREGADO });
      expect(await recusa(passar(exEmpregado, { vinculo: 'mei', confirmaMei: false }))).toMatchObject({ code: 'MEI_FOI_EMPREGADO' });
      expect((await q(`select vinculo::text as v from colaborador where id = $1`, [exEmpregado]))[0].v).toBe('horista');
      await passar(exEmpregado, { vinculo: 'mei', confirmaMei: true });
      expect(auditoria.at(-1)).toMatchObject({ acao: 'colaborador_editado', detalhe: { vinculo: { de: 'horista', para: 'mei' }, confirmouSemCarteiraEm18Meses: true } });

      const admitido = await pessoa('Admitido', 'intermitente');
      const [{ id: admissao }] = await q(
        `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_id, funcao_nome) values ($1, $2, $3, 'intermitente', $4, 'Entregador de moto') returning id::text as id`,
        [T, lojaA, admitido, funcoes.entregador],
      );
      expect(await recusa(passar(admitido, { vinculo: 'mei', confirmaMei: true }))).toMatchObject({ status: 409, message: MSG_MEI_COM_ADMISSAO });
      await q(`update admissao set situacao = 'encerrada', encerrada_em = now(), encerramento_motivo = 'desistiu' where id = $1`, [admissao]);
      await expect(passar(admitido, { vinculo: 'mei', confirmaMei: true })).resolves.toMatchObject({ vinculo: 'mei' });
    });

    it('4: com turno na Escala ou convocação viva de hoje em diante, não passa; o turno passado não conta, e a vaga convocada conta uma vez', async () => {
      const id = await pessoa('Com turnos', 'autonomo');
      await alocar(id, D(-1));
      const daqui = await alocar(id, D(2));
      await convocar(id, D(2), '10:00', '18:00', 'aceita', daqui); // a mesma vaga, já com ela: um turno só
      expect(await recusa(passar(id, { vinculo: 'mei' }))).toMatchObject({ status: 409, code: 'MEI_COM_ESCALA', turnos: 1, message: expect.stringContaining('tem 1 turno na Escala') });
      await convocar(id, D(3), '10:00', '18:00', 'esperando', await alocar(null, D(3)));
      expect(await recusa(passar(id, { vinculo: 'mei' }))).toMatchObject({ code: 'MEI_COM_ESCALA', turnos: 2, message: expect.stringContaining('tem 2 turnos na Escala') });
      await q(`update escala_alocacao set deleted_at = now() where id = $1`, [daqui]);
      await q(`update convocacao set situacao = 'desmarcada', desmarcada_em = now() where colaborador_id = $1`, [id]);
      await expect(passar(id, { vinculo: 'mei' })).resolves.toMatchObject({ vinculo: 'mei' });
    });
  });

  // ─────────────────────────────── a Escala ───────────────────────────────

  it('5: a Escala recusa o MEI em cada porta, e ele não entra na lista de quem pode ser escalado', async () => {
    const mei = await pessoa('MEI fora da Escala', 'mei');
    const clt = await pessoa('CLT na Escala', 'clt');
    const fora = { status: 400, message: MSG_PRESTADOR_FORA_DA_ESCALA };
    const [et, tn, vaga, antiga] = [await etiqueta(), await turno(), await alocar(null, D(4)), await alocar(mei, D(5))];
    expect(await recusa(escala.create(T, { data: D(4), turnoId: tn, etiquetaId: et, colaboradorId: mei } as any))).toMatchObject(fora);
    expect(await recusa(escala.alterar(T, vaga, { colaboradorId: mei }))).toMatchObject(fora);
    expect(
      await recusa(escala.gerarEscala(T, { colaboradorId: mei, etiquetaId: et, jornadaTipo: '5x2', horaInicio: '10:00', horaFim: '18:00', dataInicio: D(1), dataFim: D(7) })),
    ).toMatchObject(fora);
    expect(await recusa(escala.editarHorario(T, antiga, { escopo: 'dia', horaInicio: '11:00', horaFim: '19:00' }))).toMatchObject(fora);
    expect(await recusa(escala.regrasParaConvocar(db, T, mei, vaga))).toMatchObject(fora);
    expect(await q(`select colaborador_id from escala_alocacao where id = $1`, [vaga])).toEqual([{ colaborador_id: null }]);
    const lista = JSON.stringify(await escala.regrasDasPessoas(T, lojaA));
    expect([lista.includes(clt), lista.includes(mei)]).toEqual([true, false]);
    await expect(escala.alterar(T, vaga, { colaboradorId: clt })).resolves.toMatchObject({ colaboradorId: clt });
  });

  // ─────────────────────────────── as portas ───────────────────────────────

  describe('quem vê e quem grava', () => {
    it('6: a supervisão só vê a lista; a execução e quem não tem "Delivery", nada; a loja e a empresa de fora não acham a pessoa', async () => {
      const id = await pessoa('Beto da loja A', 'horista');
      const lista = async (u: string) => (await http('GET', '', u)).status;
      expect([await lista('presidente'), await lista('gerente'), await lista('supervisao'), await lista('execucao'), await lista('semDelivery'), await lista('ninguem')]).toEqual([200, 200, 200, 403, 403, 401]);
      const daSupervisao = await http('GET', '', 'supervisao');
      expect(daSupervisao.cabecalhos.get('cache-control')).toBe('no-store');
      expect(daSupervisao.corpo).toMatchObject({ podeEditar: false, verFinanceiro: false, documentosTravam: false, hoje: HOJE });
      for (const [metodo, caminho, corpo] of [
        ['GET', `/${id}`], ['PUT', `/${id}`, { veiculo: 'carro' }], ['PUT', '/ajustes', { documentosTravam: true }], ['PUT', `/${id}/substituto`, { nome: 'Outro' }],
        ['PUT', `/${id}/documentos/curso`, {}], ['DELETE', `/${id}/documentos/curso`], ['GET', `/${id}/documentos/curso/arquivo`],
        ['POST', `/${id}/nfse`, {}], ['GET', `/${id}/nfse/${randomUUID()}/arquivo`], ['DELETE', `/${id}/nfse/${randomUUID()}`],
      ] as [string, string, unknown?][])
        expect([metodo, caminho, (await http(metodo, caminho, 'supervisao', corpo)).status]).toEqual([metodo, caminho, 403]);
      for (const u of ['daLojaB', 'deOutraEmpresa'])
        for (const [metodo, caminho, corpo] of [['GET', `/${id}`], ['PUT', `/${id}`, { veiculo: 'carro' }], ['PUT', `/${id}/documentos/curso`, {}], ['DELETE', `/${id}/documentos/curso`]] as [string, string, unknown?][])
          expect([u, caminho, (await http(metodo, caminho, u, corpo)).status]).toEqual([u, caminho, 404]);
      const nomes = async (u: string) => (await http('GET', '', u)).corpo.entregadores.map((e: any) => e.nome);
      expect(await nomes('daLojaB')).not.toContain('Beto da loja A');
      expect(await nomes('deOutraEmpresa')).toEqual([]);
      expect(await q(`select 1 from entregador_cadastro where colaborador_id = $1`, [id])).toEqual([]);
      // Quem não é entregador não abre aqui, e o id que não é id também não.
      expect((await http('GET', `/${await pessoa('Do salão', 'clt', { funcao: 'atendente' })}`, 'gerente')).status).toBe(404);
      expect((await http('GET', '/qualquer', 'gerente')).status).toBe(404);
    });

    it('7: o cadastro muda só o campo que veio; o valor por km pede "Ver valores em R$"; o CNPJ é do MEI e sai mascarado', async () => {
      const id = await pessoa('Caio', 'intermitente');
      expect((await http('PUT', `/${id}`, 'gerente', { kmCentavos: 75 })).corpo).toEqual({ veiculo: 'moto', veiculoInformado: false, kmCentavos: 75, cnpjMascarado: null });
      expect((await http('PUT', `/${id}`, 'gerente', { veiculo: 'bicicleta' })).corpo).toMatchObject({ veiculo: 'bicicleta', veiculoInformado: true, kmCentavos: 75 });
      expect((await http('PUT', `/${id}`, 'semValores', { veiculo: 'moto' })).corpo).toMatchObject({ veiculo: 'moto', kmCentavos: null });
      expect((await http('PUT', `/${id}`, 'semValores', { kmCentavos: 10 })).status).toBe(403);
      for (const ruim of [{}, { kmCentavos: 0 }, { veiculo: 'patins' }, { cnpj: CNPJ }, { vinculo: 'mei' }]) expect((await http('PUT', `/${id}`, 'gerente', ruim)).status).toBe(400);
      expect((await q(`select veiculo, km_centavos, cnpj from entregador_cadastro where colaborador_id = $1`, [id]))[0]).toEqual({ veiculo: 'moto', km_centavos: 75, cnpj: null });

      const mei = await pessoa('MEI com CNPJ', 'mei');
      expect((await http('PUT', `/${mei}`, 'gerente', { cnpj: '11.222.333/0001-82' })).corpo).toMatchObject({ statusCode: 400, campo: 'cnpj' });
      auditoria.length = 0;
      const r = await http('PUT', `/${mei}`, 'gerente', { cnpj: '11.222.333/0001-81' });
      expect(r.corpo.cnpjMascarado).toBe('**.222.333/0001-**');
      expect(auditoria).toEqual([expect.objectContaining({ acao: 'motofrete.cadastro.salvar', entidadeId: mei, detalhe: { mudou: ['cnpj'] } })]);
      expect(JSON.stringify([r.corpo, auditoria, (await http('GET', `/${mei}`, 'gerente')).corpo])).not.toContain(CNPJ);
    });

    it('8: "Documento vencido ou faltando" vale para a empresa, e a configuração que não existia nasce com os padrões', async () => {
      const padrao = await ent.configPagamento(T);
      expect((await http('PUT', '/ajustes', 'gerente', { documentosTravam: 'true' })).status).toBe(400);
      expect((await http('PUT', '/ajustes', 'gerente', { documentosTravam: true })).corpo).toEqual({ documentosTravam: true });
      expect((await http('GET', '', 'daLojaB')).corpo.documentosTravam).toBe(true);
      expect((await http('GET', '', 'deOutraEmpresa')).corpo.documentosTravam).toBe(false);
      expect(await ent.configPagamento(T)).toEqual(padrao);
      expect(auditoria.at(-1)).toMatchObject({ acao: 'motofrete.ajuste.documentos', detalhe: { documentosTravam: true } });
      await http('PUT', '/ajustes', 'gerente', { documentosTravam: false });
    });
  });

  // ─────────────────────────────── a pasta ───────────────────────────────

  describe('a pasta do motofrete', () => {
    it('9: conferir, trocar e tirar; a CNH e a inspeção pedem a validade; o arquivo vale pelos bytes e fica cifrado', async () => {
      const id = await pessoa('Duda', 'intermitente');
      const doc = (item: string) => `/${id}/documentos/${item}`;
      expect((await http('PUT', doc('cnh'), 'gerente', formulario({}))).corpo).toMatchObject({ statusCode: 400, code: 'MOTOFRETE_SEM_VALIDADE', campo: 'venceEm' });
      expect((await http('PUT', doc('cnh'), 'gerente', formulario({ venceEm: '2027-02-30' }))).corpo).toMatchObject({ statusCode: 400, campo: 'venceEm' });
      expect((await http('PUT', doc('antecedentes'), 'gerente', formulario({}))).status).toBe(404);
      // O programa com o nome e o tipo de um PDF.
      const falso = { bytes: Buffer.from('MZ programa'), nome: 'cnh.pdf', tipo: 'application/pdf' };
      expect((await http('PUT', doc('cnh'), 'gerente', formulario({ venceEm: D(90) }, falso))).corpo).toMatchObject({ statusCode: 400, code: 'MOTOFRETE_ARQUIVO_INVALIDO' });
      const grande = { bytes: Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]), nome: 'cnh.pdf', tipo: 'application/pdf' };
      expect((await http('PUT', doc('cnh'), 'gerente', formulario({ venceEm: D(90) }, grande))).corpo).toMatchObject({ statusCode: 413, code: 'MOTOFRETE_ARQUIVO_GRANDE' });
      expect(await q(`select 1 from entregador_documento where colaborador_id = $1`, [id])).toEqual([]);

      // A foto com o nome de PDF entra como a foto que é.
      const r = await http('PUT', doc('cnh'), 'gerente', formulario({ venceEm: D(90) }, { bytes: JPG, nome: 'cnh.pdf', tipo: 'application/pdf' }));
      expect(r.corpo).toMatchObject({ item: 'cnh', venceEm: D(90), temArquivo: true });
      const [linha] = await q(`select arquivo_mime, arquivo_bytes, arquivo_sha256, arquivo_cifrado from entregador_documento where colaborador_id = $1`, [id]);
      expect(linha).toMatchObject({ arquivo_mime: 'image/jpeg', arquivo_bytes: JPG.length, arquivo_sha256: createHash('sha256').update(JPG).digest('hex') });
      expect(linha.arquivo_cifrado).not.toContain(JPG.toString('base64'));
      auditoria.length = 0;
      const baixado = await http('GET', `${doc('cnh')}/arquivo`, 'gerente');
      expect(baixado.bytes.equals(JPG)).toBe(true);
      expect(['content-type', 'content-disposition', 'x-content-type-options', 'cache-control'].map((h) => baixado.cabecalhos.get(h))).toEqual([
        'image/jpeg', 'attachment; filename="cnh.jpg"', 'nosniff', 'no-store',
      ]);
      expect(auditoria).toEqual([expect.objectContaining({ acao: 'motofrete.documento.baixar', detalhe: { item: 'cnh', substituto: false } })]);

      // Conferir de novo com a mesma validade guarda o arquivo; com outra, ele era do documento antigo.
      expect((await http('PUT', doc('cnh'), 'gerente', formulario({ venceEm: D(90) }))).corpo.temArquivo).toBe(true);
      expect((await http('PUT', doc('cnh'), 'gerente', formulario({ venceEm: D(5) }))).corpo.temArquivo).toBe(false);
      expect((await http('GET', `${doc('cnh')}/arquivo`, 'gerente')).status).toBe(404);
      await http('PUT', doc('inspecao'), 'gerente', formulario({ venceEm: D(-1) }));
      await http('PUT', doc('curso'), 'gerente', formulario({}));
      const { pasta } = (await http('GET', `/${id}`, 'gerente')).corpo;
      expect(pasta.situacao).toBe('vencido');
      expect(pasta.itens.map((i: any) => [i.item, i.situacao])).toEqual([
        ['idade', 'falta'], ['cnh', 'vencendo'], ['curso', 'em_dia'], ['colete', 'falta'], ['moto', 'falta'], ['inspecao', 'vencido'],
      ]);
      expect(pasta.itens[1]).toMatchObject({ venceEm: D(5), conferidoPorNome: 'Paula Nunes', temArquivo: false });
      for (const vez of [1, 2]) expect([vez, (await http('DELETE', doc('inspecao'), 'gerente')).corpo]).toEqual([vez, { item: 'inspecao', situacao: 'falta' }]);
      expect((await q(`select count(*)::int as n from entregador_documento where colaborador_id = $1`, [id]))[0].n).toBe(2);
    });

    it('10: quem não entrega de moto não tem pasta nem periculosidade', async () => {
      const id = await pessoa('Edu de bicicleta', 'intermitente');
      await doCadastro(id, { veiculo: 'bicicleta' });
      expect((await http('GET', `/${id}`, 'gerente')).corpo).toMatchObject({ pasta: { situacao: 'nao_se_aplica', itens: [] }, periculosidadePct: 0 });
      const moto = await pessoa('Fábio de moto', 'intermitente');
      expect((await http('GET', `/${moto}`, 'gerente')).corpo).toMatchObject({ pasta: { situacao: 'falta' }, periculosidadePct: 30, veiculoInformado: false });
    });

    it('11: o substituto é do MEI, um de cada vez, com a pasta dele à parte; retirado, os documentos não servem mais', async () => {
      const empregado = await pessoa('Gil empregado', 'clt');
      expect((await http('PUT', `/${empregado}/substituto`, 'gerente', { nome: 'Outro' })).corpo).toMatchObject({ statusCode: 400, code: 'SO_DO_MEI' });
      const mei = await pessoa('Hugo MEI', 'mei');
      expect((await http('PUT', `/${mei}/substituto`, 'gerente', { nome: ' Zé ' })).status).toBe(400);
      const s = (await http('PUT', `/${mei}/substituto`, 'gerente', { nome: '  Igor   Campos ' })).corpo;
      expect(s).toMatchObject({ nome: 'Igor Campos', indicadoPor: 'loja' });
      expect((await http('PUT', `/${mei}/substituto`, 'gerente', { nome: 'igor campos' })).corpo.id).toBe(s.id);
      expect((await http('PUT', `/${mei}/substituto`, 'gerente', { nome: 'Joana Dias' })).corpo).toMatchObject({ statusCode: 409, code: 'SUBSTITUTO_JA_INDICADO' });
      await http('PUT', `/${mei}/documentos/cnh`, 'gerente', formulario({ venceEm: D(200), substitutoId: s.id }, { bytes: PDF, nome: 'a.pdf', tipo: 'application/pdf' }));
      const g = (await http('GET', `/${mei}`, 'gerente')).corpo;
      expect(g.pasta.itens.find((i: any) => i.item === 'cnh').situacao).toBe('falta');
      expect(g.substituto).toMatchObject({ id: s.id, nome: 'Igor Campos', indicadoPor: 'loja' });
      expect(g.substituto.pasta.itens.find((i: any) => i.item === 'cnh')).toMatchObject({ situacao: 'em_dia', temArquivo: true });
      // O substituto de um não serve na pasta de outro.
      const outro = await pessoa('Outro MEI', 'mei');
      expect((await http('PUT', `/${outro}/documentos/curso`, 'gerente', formulario({ substitutoId: s.id }))).status).toBe(404);
      for (const vez of [1, 2]) expect([vez, (await http('DELETE', `/${mei}/substituto/${s.id}`, 'gerente')).corpo]).toEqual([vez, { id: s.id, retirado: true }]);
      expect((await http('GET', `/${mei}/documentos/cnh/arquivo?substitutoId=${s.id}`, 'gerente')).status).toBe(404);
      expect((await http('GET', `/${mei}`, 'gerente')).corpo.substituto).toBeNull();
      expect((await http('PUT', `/${mei}/substituto`, 'gerente', { nome: 'Joana Dias' })).corpo.nome).toBe('Joana Dias');
    });
  });

  // ─────────────────────────────── a NFS-e e o pagamento ───────────────────────────────

  describe('a NFS-e e o pagamento do MEI', () => {
    const arquivo = { bytes: PDF, nome: 'nota.pdf', tipo: 'application/pdf' };
    const daNota = (o: Record<string, string> = {}) => formulario({ numero: '37', emitidaEm: HOJE, cnpj: '11.222.333/0001-81', valorCentavos: '3400', ...o }, arquivo);
    const contas = async (p: string) => ({
      fechamentos: (await q(`select count(*)::int as n from entregador_fechamento where colaborador_id = $1`, [p]))[0].n,
      semAcerto: (await q(`select count(*)::int as n from pedido_externo where entregador_id = $1 and entregador_fechamento_id is null`, [p]))[0].n,
      sangrias: (await q(`select count(*)::int as n from lancamento_caixa where tenant_id = $1 and categoria = 'pagamento_entregador' and descricao like '%' || (select nome from colaborador where id = $2) || '%'`, [T, p]))[0].n,
    });
    /** Um MEI com três entregas de R$ 8 hoje e uma de R$ 10 há três dias: R$ 34,00. */
    async function comEntregas(nome: string, cnpj: string | null = CNPJ) {
      const p = await pessoa(nome, 'mei');
      await doCadastro(p, { cnpj: cnpj ?? undefined });
      for (let i = 0; i < 3; i++) await concluida(p, null, 8);
      await concluida(p, `${D(-3)}T20:00:00-03:00`, 10);
      return p;
    }

    it('12: a nota entra só com o CNPJ do cadastro e o valor das entregas em aberto — que conta também a de dias antes — e uma de cada vez', async () => {
      const semCnpj = await comEntregas('Ivo sem CNPJ', null);
      expect((await http('POST', `/${semCnpj}/nfse`, 'gerente', daNota())).corpo).toMatchObject({ statusCode: 409, code: 'NFSE_SEM_CNPJ' });

      const p = await comEntregas('Júlia MEI');
      const antesDaNota = (await http('GET', `/${p}`, 'gerente')).corpo.nfse;
      expect(antesDaNota).toEqual({ situacao: 'falta', periodo: { inicio: D(-3), fim: HOJE }, entregas: 4, aPagarCentavos: 3400, depois: null, nota: null, ultimaPaga: null });
      for (const [campos, espera] of [
        [{ cnpj: OUTRO_CNPJ }, { statusCode: 400, code: 'NFSE_CNPJ' }],
        [{ cnpj: '11222333000182' }, { statusCode: 400, campo: 'cnpj' }],
        [{ valorCentavos: '2400' }, { statusCode: 400, code: 'NFSE_VALOR', aPagarCentavos: 3400 }],
        [{ emitidaEm: D(1) }, { statusCode: 400, campo: 'emitidaEm' }],
        [{ emitidaEm: '2026-02-30' }, { statusCode: 400, campo: 'emitidaEm' }],
        [{ numero: '000' }, { statusCode: 400, campo: 'numero' }],
      ] as [Record<string, string>, any][])
        expect((await http('POST', `/${p}/nfse`, 'gerente', daNota(campos))).corpo).toMatchObject(espera);
      expect((await http('POST', `/${p}/nfse`, 'semValores', daNota({ valorCentavos: '2400' }))).corpo).not.toHaveProperty('aPagarCentavos');
      expect((await http('POST', `/${p}/nfse`, 'gerente', formulario({ numero: '37', emitidaEm: HOJE, cnpj: CNPJ, valorCentavos: '3400' }))).corpo).toMatchObject({ code: 'NFSE_SEM_ARQUIVO' });
      expect((await http('POST', `/${p}/nfse`, 'gerente', formulario({ numero: '37', emitidaEm: HOJE, cnpj: CNPJ, valorCentavos: '3400' }, { bytes: Buffer.from('<html>'), nome: 'nota.pdf', tipo: 'application/pdf' }))).corpo).toMatchObject({ code: 'MOTOFRETE_ARQUIVO_INVALIDO' });
      expect(await q(`select 1 from entregador_nfse where colaborador_id = $1`, [p])).toEqual([]);

      const r = await http('POST', `/${p}/nfse`, 'gerente', daNota({ numero: ' 0037 ' }));
      expect([r.status, r.corpo]).toEqual([200, expect.objectContaining({ numero: '37', emitidaEm: HOJE, cnpjMascarado: '**.222.333/0001-**', valorCentavos: 3400, anexadaPorNome: 'Paula Nunes' })]);
      // O mesmo botão outra vez devolve a que entrou; outra nota espera esta sair.
      expect((await http('POST', `/${p}/nfse`, 'gerente', daNota())).corpo.id).toBe(r.corpo.id);
      expect((await http('POST', `/${p}/nfse`, 'gerente', daNota({ numero: '38' }))).corpo).toMatchObject({ statusCode: 409, code: 'NFSE_JA_ANEXADA' });
      expect((await http('PUT', `/${p}`, 'gerente', { cnpj: OUTRO_CNPJ })).corpo).toMatchObject({ statusCode: 409, code: 'NFSE_JA_ANEXADA' });
      const lista = (await http('GET', '', 'gerente')).corpo.entregadores;
      expect([semCnpj, p].map((id) => lista.find((e: any) => e.colaboradorId === id).nfse)).toEqual(['falta', 'anexada']);
      const cartoes = await ent.fechamentoEntregadores(T);
      expect(cartoes.find((c: any) => c.colaboradorId === p)).toMatchObject({ vinculo: 'mei', nfse: 'anexada', modelo: 'so_taxas', diaria: 0, entregas: 4, total: 3400 });
      // Tirada, o número volta a valer.
      for (const vez of [1, 2]) expect([vez, (await http('DELETE', `/${p}/nfse/${r.corpo.id}`, 'gerente')).corpo]).toEqual([vez, { id: r.corpo.id, retirada: true }]);
      expect((await http('GET', `/${p}/nfse/${r.corpo.id}/arquivo`, 'gerente')).status).toBe(404);
      expect((await http('POST', `/${p}/nfse`, 'gerente', daNota())).status).toBe(200);
    });

    it('13: sem a nota, nada sai do caixa por nenhuma das duas portas; com as entregas da nota mudadas também não', async () => {
      await q(`insert into caixa_sessao (tenant_id, status, origem) values ($1, 'aberta', 'delivery')`, [T]);
      const p = await comEntregas('Kauã MEI');
      expect(await recusa(ent.pagarEntregador(T, null, p))).toMatchObject({ status: 409, code: 'NFSE_FALTA', message: MSG_SEM_NFSE });
      expect(await recusa(ent.fechar(T, randomUUID(), p, HOJE))).toMatchObject({ status: 409, code: 'NFSE_FALTA' });
      await notas.anexar(quem.gerente, lojaA, p, { numero: '51', emitidaEm: HOJE, cnpj: CNPJ, valorCentavos: '3400' }, { buffer: PDF });
      // A taxa de uma entrega coberta mudou; depois, ela voltou e uma coberta foi cancelada.
      const [{ pedidos }] = await q(`select pedidos::text[] as pedidos from entregador_nfse where colaborador_id = $1`, [p]);
      await q(`update pedido_externo set taxa_entrega = 14 where id = $1`, [pedidos[1]]);
      const mudou = await recusa(ent.pagarEntregador(T, null, p));
      expect(mudou).toMatchObject({ status: 409, code: 'NFSE_VALOR', notaCentavos: 3400, aPagarCentavos: 4000 });
      expect(mudou.message).toContain('de R$ 34,00 e as entregas que ela cobre somam R$ 40,00');
      await q(`update pedido_externo set taxa_entrega = 8 where id = $1`, [pedidos[1]]);
      await q(`update pedido_externo set status = 'cancelado' where id = $1`, [pedidos[1]]);
      expect(await recusa(ent.pagarEntregador(T, null, p))).toMatchObject({ status: 409, code: 'NFSE_VALOR', notaCentavos: 3400, aPagarCentavos: 2600 });
      expect((await http('GET', `/${p}`, 'gerente')).corpo.nfse).toMatchObject({ situacao: 'anexada', entregas: 3, aPagarCentavos: 2600, nota: { valorCentavos: 3400 } });
      await q(`update pedido_externo set status = 'concluido' where id = $1`, [pedidos[1]]);
      await q(`update entregador_cadastro set cnpj = $2 where colaborador_id = $1`, [p, OUTRO_CNPJ]);
      expect(await recusa(ent.pagarEntregador(T, null, p))).toMatchObject({ status: 409, code: 'NFSE_CNPJ' });
      expect(await contas(p)).toEqual({ fechamentos: 0, semAcerto: 4, sangrias: 0 });
    });

    it('13b: a nota de sábado paga na segunda paga só o sábado; a entrega de domingo continua em aberto para a próxima nota', async () => {
      // "Sábado" = há dois dias, "domingo" = ontem, "segunda" = hoje.
      const p = await pessoa('Túlio MEI', 'mei');
      await doCadastro(p, { cnpj: CNPJ });
      const sabado = [await concluida(p, `${D(-2)}T20:00:00-03:00`, 8), await concluida(p, `${D(-2)}T21:00:00-03:00`, 8)];
      sabado.push(await concluida(p, `${D(-2)}T22:00:00-03:00`, 0)); // sem taxa, logo depois das cobertas: entra junto
      const domingo = await concluida(p, `${D(-1)}T20:00:00-03:00`, 7);
      const anexar = (numero: string, valorCentavos: number) =>
        notas.anexar(quem.gerente, lojaA, p, { numero, emitidaEm: D(-2), cnpj: CNPJ, valorCentavos: String(valorCentavos) }, { buffer: PDF });
      // Só o domingo não serve: a nota cobre da mais antiga em diante.
      const fora = await recusa(anexar('80', 700));
      expect(fora).toMatchObject({ status: 400, code: 'NFSE_VALOR', aPagarCentavos: 2300 });
      expect(fora.message).toContain('da mais antiga em diante');
      await anexar('80', 1600);
      expect(await q(`select pedidos::text[] as pedidos from entregador_nfse where colaborador_id = $1`, [p])).toEqual([{ pedidos: sabado }]);

      const gaveta = async (u = 'gerente') => (await http('GET', `/${p}`, u)).corpo.nfse;
      const cartao = async () => (await ent.fechamentoEntregadores(T)).find((c: any) => c.colaboradorId === p);
      expect(await gaveta()).toMatchObject({ situacao: 'anexada', periodo: { inicio: D(-2), fim: D(-2) }, entregas: 3, aPagarCentavos: 1600, depois: { entregas: 1, centavos: 700 } });
      expect(await gaveta('semValores')).toMatchObject({ aPagarCentavos: null, depois: { entregas: 1, centavos: null } });
      expect(await cartao()).toMatchObject({ nfse: 'anexada', periodo: { inicio: D(-2), fim: D(-2) }, entregas: 3, total: 1600, depoisDeReceber: null });

      const pago = await ent.pagarEntregador(T, null, p);
      expect(pago).toMatchObject({ entregas: 3, total: 1600 });
      expect(
        await q(`select to_char(periodo_inicio, 'YYYY-MM-DD') as ini, to_char(periodo_fim, 'YYYY-MM-DD') as fim, total_centavos from entregador_fechamento where colaborador_id = $1`, [p]),
      ).toEqual([{ ini: D(-2), fim: D(-2), total_centavos: 1600 }]);
      expect(await q(`select id::text as id from pedido_externo where entregador_id = $1 and entregador_fechamento_id is null`, [p])).toEqual([{ id: domingo }]);

      // O pagamento foi hoje, depois do domingo: a entrega de domingo não se perde, e o botão volta a valer no mesmo turno.
      expect(await gaveta()).toMatchObject({ situacao: 'falta', periodo: { inicio: D(-1), fim: HOJE }, entregas: 1, aPagarCentavos: 700, depois: null, nota: null });
      expect(await cartao()).toMatchObject({ nfse: 'falta', entregas: 1, total: 700, pagoCentavos: 1600, pagoNoTurno: false });
      expect(await recusa(ent.pagarEntregador(T, null, p))).toMatchObject({ status: 409, code: 'NFSE_FALTA' });
      await anexar('81', 700);
      await expect(ent.pagarEntregador(T, null, p)).resolves.toMatchObject({ entregas: 1, total: 700 });
      expect(await gaveta()).toMatchObject({ situacao: 'nada_a_pagar', entregas: 0, aPagarCentavos: 0, depois: null });
      expect(await cartao()).toMatchObject({ entregas: 0, total: 0, pagoCentavos: 2300, pagoNoTurno: true });
      expect(await recusa(ent.pagarEntregador(T, null, p))).toMatchObject({ status: 400 });

      // A loja ficou sem internet na sexta e a entrega só chegou agora: continua em aberto, mesmo antes dos dias já pagos.
      await concluida(p, `${D(-3)}T20:00:00-03:00`, 9);
      expect(await gaveta()).toMatchObject({ situacao: 'falta', periodo: { inicio: D(-3), fim: HOJE }, entregas: 1, aPagarCentavos: 900 });
    });

    it('13c: o último acerto sem nota vale pelo dia que ele cobriu; o período que ainda não acabou e o acerto antigo sem período valem pelo dia do pagamento', async () => {
      for (const [nome, periodoFim, aberto] of [
        ['Ugo com a semana de empregado', D(5), 700], // pago há dois dias, com a semana até daqui a cinco: ontem está em aberto
        ['Vera com acerto antigo', null, 700],
        ['Xisto que já cobriu ontem e hoje', D(0), 0],
      ] as [string, string | null, number][]) {
        const p = await pessoa(nome, 'mei');
        await q(
          `insert into entregador_fechamento (tenant_id, colaborador_id, data_ref, modelo, periodo_fim, criado_em) values ($1, $2, $3, 'so_taxas', $4, $5::timestamptz)`,
          [T, p, D(-2), periodoFim, aberto ? `${D(-2)}T12:00:00-03:00` : new Date().toISOString()],
        );
        await concluida(p, `${D(-1)}T20:00:00-03:00`, 7);
        expect([nome, (await ent.pagamentoEmAberto(db, T, [p])).get(p)!.total]).toEqual([nome, aberto]);
      }
    });

    it('14: dois pagamentos ao mesmo tempo pagam uma vez; a nota paga não sai, continua baixando e o número não serve de novo', async () => {
      const p = await comEntregas('Lara MEI');
      const nota = await notas.anexar(quem.gerente, lojaA, p, { numero: '60', emitidaEm: HOJE, cnpj: CNPJ, valorCentavos: '3400' }, { buffer: PDF });
      const c = await pool.connect();
      let dois: PromiseSettledResult<any>[];
      try {
        await c.query('begin');
        await c.query(`select 1 from colaborador where id = $1 for update`, [p]);
        const pid = (await c.query(`select pg_backend_pid() as pid`)).rows[0].pid;
        const juntos = Promise.allSettled([ent.pagarEntregador(T, null, p), ent.pagarEntregador(T, null, p)]);
        expect(await presasAtras(pid, 2)).toBe(true);
        await c.query('commit');
        dois = await juntos;
      } finally {
        await c.query('rollback').catch(() => {});
        c.release();
      }
      expect(dois.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      const pago = (dois.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>).value;
      expect(pago).toMatchObject({ ok: true, entregas: 4, diaria: 0, taxas: 3400, total: 3400 });
      expect((dois.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.getStatus()).toBe(400); // nada mais a pagar
      expect(await contas(p)).toEqual({ fechamentos: 1, semAcerto: 0, sangrias: 1 });
      expect(await q(`select fechamento_id::text as f from entregador_nfse where id = $1`, [nota.id])).toEqual([{ f: pago.fechamentoId }]);

      expect((await http('DELETE', `/${p}/nfse/${nota.id}`, 'gerente')).corpo).toMatchObject({ statusCode: 409, code: 'NFSE_PAGA' });
      const g = (await http('GET', `/${p}`, 'gerente')).corpo.nfse;
      expect(g).toMatchObject({ situacao: 'nada_a_pagar', entregas: 0, aPagarCentavos: 0, nota: null, ultimaPaga: { id: nota.id, numero: '60', valorCentavos: 3400 } });
      const baixado = await http('GET', `/${p}/nfse/${nota.id}/arquivo`, 'gerente');
      expect([baixado.bytes.equals(PDF), baixado.cabecalhos.get('content-disposition')]).toEqual([true, 'attachment; filename="nfse-60.pdf"']);
      expect((await http('GET', `/${p}/nfse/${nota.id}/arquivo`, 'semValores')).status).toBe(403);
      expect((await http('GET', `/${p}/nfse/${nota.id}/arquivo`, 'daLojaB')).status).toBe(404);
      expect((await http('GET', `/${await pessoa('Alheio', 'mei')}/nfse/${nota.id}/arquivo`, 'gerente')).status).toBe(404);
      const semValores = (await http('GET', `/${p}`, 'semValores')).corpo;
      expect([semValores.nfse.aPagarCentavos, semValores.nfse.ultimaPaga.valorCentavos, semValores.kmCentavos, semValores.horaDiaCentavos]).toEqual([null, null, null, null]);

      // A antiga que só chegou depois do pagamento e a nova pedem outra nota, com outro número, da mais antiga em diante.
      await concluida(p, `${D(-5)}T20:00:00-03:00`, 99);
      await concluida(p, null, 7);
      expect((await http('POST', `/${p}/nfse`, 'gerente', daNota({ numero: '060', valorCentavos: '10600' }))).corpo).toMatchObject({ statusCode: 409, code: 'NFSE_REPETIDA' });
      expect((await http('POST', `/${p}/nfse`, 'gerente', daNota({ numero: '61', valorCentavos: '700' }))).corpo).toMatchObject({ statusCode: 400, code: 'NFSE_VALOR', aPagarCentavos: 10600 });
      expect((await http('POST', `/${p}/nfse`, 'gerente', daNota({ numero: '61', valorCentavos: '10600' }))).status).toBe(200);
    });

    it('15: duas notas com o mesmo número ao mesmo tempo: entra uma', async () => {
      const [a, b] = [await comEntregas('Mia MEI'), await comEntregas('Nino MEI')];
      const anexar = (p: string) => notas.anexar(quem.gerente, lojaA, p, { numero: '77', emitidaEm: HOJE, cnpj: CNPJ, valorCentavos: '3400' }, { buffer: PDF });
      const r = await Promise.allSettled([anexar(a), anexar(b)]);
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.getResponse()).toMatchObject({ code: 'NFSE_REPETIDA' });
    });

    it('16: do empregado nada muda — a janela é a do período, a diária conta e não há nota; o MEI não aceita diária no perfil', async () => {
      const clt = await pessoa('Otto CLT', 'clt');
      await concluida(clt, null, 8);
      await concluida(clt, `${D(-3)}T20:00:00-03:00`, 10);
      await ent.salvarPerfilPagamento(T, clt, { modelo: 'diaria_taxas', diariaCentavos: 5000 });
      const daLista = (await ent.fechamentoEntregadores(T)).find((c: any) => c.colaboradorId === clt);
      expect(daLista).toMatchObject({ vinculo: 'clt', nfse: 'nao_se_aplica', entregas: 1, diaria: 5000, taxas: 800, total: 5800 });
      await expect(ent.pagarEntregador(T, null, clt)).resolves.toMatchObject({ entregas: 1, total: 5800 });
      expect((await http('POST', `/${clt}/nfse`, 'gerente', daNota())).corpo).toMatchObject({ statusCode: 400, code: 'SO_DO_MEI' });

      const mei = await pessoa('Pia MEI', 'mei');
      expect(await recusa(ent.salvarPerfilPagamento(T, mei, { modelo: 'diaria_taxas', diariaCentavos: 5000 }))).toMatchObject({ status: 400, message: MSG_PRESTADOR_SO_POR_ENTREGA });
      // O perfil do entregador de outra empresa não se regrava daqui.
      const alheio = await pessoa('De outra empresa', 'clt', { t: T2, loja: lojaC });
      await ent.salvarPerfilPagamento(T2, alheio, { modelo: 'so_diaria', diariaCentavos: 9000 });
      expect(await recusa(ent.salvarPerfilPagamento(T, alheio, { modelo: 'so_taxas' }))).toMatchObject({ status: 404 });
      expect(await q(`select tenant_id::text as t, modelo from entregador_perfil_pagamento where colaborador_id = $1`, [alheio])).toEqual([{ t: T2, modelo: 'so_diaria' }]);
    });
  });

  // ─────────────────────────────── o km ───────────────────────────────

  describe('o km de cada saída', () => {
    // O km é da Contratação: ligada nas duas empresas bem antes das saídas do teste.
    beforeAll(async () => {
      for (const t of [T, T2]) await contratacao(true, '60 days', { t });
    });
    const daSaida = async (p: string) =>
      (await q(`insert into entregador_saida (tenant_id, colaborador_id, status, total_paradas, concluida_em) values ($1, $2, 'concluida', 2, now() - interval '15 minutes') returning id::text as id`, [T, p]))[0].id as string;

    it('17: da loja às paradas na ordem da rota e de volta, com o valor do cadastro; a segunda volta não repete', async () => {
      const p = await pessoa('Quim', 'intermitente');
      await doCadastro(p, { km: 75 });
      const saida = await daSaida(p);
      const segunda = await saiu(p, { saiu: '60 minutes', entregue: '20 minutes', saida, ordem: 2 });
      const primeira = await saiu(p, { saiu: '60 minutes', entregue: '40 minutes', saida, ordem: 1 });
      expect(await km.umaVolta(T)).toEqual({ novas: 1, medidas: 1, semMedida: 0 });
      expect(caminhos).toEqual([`/route/v1/driving/${[daLoja, await pontoDe(primeira), await pontoDe(segunda), daLoja].join(';')}?overview=false`]);
      expect(await kmDe(p)).toEqual([
        { chave: `saida:${saida}`, data: expect.any(String), pedidos: [primeira, segunda], paradas: 2, metros: 5500, km_centavos: 75, motivo: null, tentativas: 1, falta_min: null, voltou: true },
      ]);
      // Mudar o valor do km depois não muda a saída já medida.
      await http('PUT', `/${p}`, 'gerente', { kmCentavos: 90 });
      expect(await km.umaVolta(T)).toEqual({ novas: 0, medidas: 0, semMedida: 0 });
      const g = (await http('GET', `/${p}`, 'gerente')).corpo;
      expect(g.dias).toEqual([expect.objectContaining({ metros: 5500, pendentes: 0, ressarcirCentavos: 413, saidas: [expect.objectContaining({ paradas: 2, metros: 5500, motivo: null })] })]);
      expect((await http('GET', `/${p}`, 'semValores')).corpo.dias[0]).toMatchObject({ metros: 5500, ressarcirCentavos: null });
      const naLista = (await http('GET', '', 'gerente')).corpo.entregadores.find((e: any) => e.colaboradorId === p);
      expect(naLista.ultimoTurno).toMatchObject({ saidas: 1, metros: 5500, pendentes: 0 });
    });

    it('18: o despacho de vários é uma saída; a saída com um pedido ainda na rua espera; o cancelado não é parada', async () => {
      const p = await pessoa('Rui', 'clt');
      const a = await saiu(p, { saiu: '61 minutes' });
      const b = await saiu(p, { saiu: '60 minutes 30 seconds', status: 'despachado', entregue: null });
      await saiu(p, { saiu: '60 minutes 10 seconds', status: 'cancelado', entregue: null });
      const outra = await saiu(p, { saiu: '40 minutes' });
      expect(await km.umaVolta(T)).toEqual({ novas: 1, medidas: 1, semMedida: 0 });
      expect((await kmDe(p)).map((k) => k.pedidos)).toEqual([[outra]]);
      await q(`update pedido_externo set status = 'entregue', entregue_em = now() - interval '5 minutes' where id = $1`, [b]);
      expect(await km.umaVolta(T)).toEqual({ novas: 1, medidas: 1, semMedida: 0 });
      expect((await kmDe(p)).map((k) => [k.chave, k.pedidos, k.paradas])).toEqual([[`pedido:${a}`, [a, b], 2], [`pedido:${outra}`, [outra], 1]]);
    });

    it('19: o mapa fora do ar deixa a saída pendente com o motivo, e a tentativa seguinte mede; a falha de uma não para a outra; na oitava, para', async () => {
      const p = await pessoa('Sol', 'horista');
      const ruim = await saiu(p, { saiu: '90 minutes', semEndereco: true });
      const boa = await saiu(p, { saiu: '50 minutes' });
      expect(await km.umaVolta(T)).toEqual({ novas: 2, medidas: 1, semMedida: 1 });
      expect(await kmDe(p)).toEqual([
        expect.objectContaining({ pedidos: [ruim], metros: null, km_centavos: null, motivo: 'O mapa não achou o endereço de 1 parada.', tentativas: 1, falta_min: 5 }),
        expect.objectContaining({ pedidos: [boa], metros: 5500, motivo: null, falta_min: null }),
      ]);
      const q2 = await pessoa('Téo', 'horista');
      await saiu(q2, { saiu: '50 minutes' });
      for (const [resposta, tentativas, espera] of [
        [{ status: 500, corpo: {} }, 1, 5],
        [{ status: 200, corpo: { code: 'NoRoute', routes: [] } }, 2, 30],
      ] as const) {
        respostaDoMapa = () => resposta;
        await km.umaVolta(T);
        expect((await kmDe(q2))[0]).toMatchObject({ metros: null, motivo: MAPA_SEM_RESPOSTA, tentativas, falta_min: espera });
        // Fora da vez, nem pergunta ao mapa.
        caminhos.length = 0;
        expect(await km.umaVolta(T)).toEqual({ novas: 0, medidas: 0, semMedida: 0 });
        expect(caminhos).toEqual([]);
        await q(`update entregador_km set proxima_em = now() where colaborador_id = $1`, [q2]);
      }
      expect((await http('GET', `/${q2}`, 'gerente')).corpo.dias[0]).toMatchObject({ metros: 0, pendentes: 1, ressarcirCentavos: null, saidas: [expect.objectContaining({ motivo: MAPA_SEM_RESPOSTA })] });
      await q(`update entregador_km set tentativas = 7 where colaborador_id = $1`, [q2]);
      await km.umaVolta(T);
      expect((await kmDe(q2))[0]).toMatchObject({ metros: null, tentativas: 8, falta_min: null, motivo: MAPA_SEM_RESPOSTA });
      await q(`update entregador_km set proxima_em = now(), tentativas = 2 where colaborador_id = $1`, [q2]);
      respostaDoMapa = () => ({ status: 200, corpo: { code: 'Ok', routes: [{ distance: 0 }] } });
      expect(await km.umaVolta(T)).toEqual({ novas: 0, medidas: 1, semMedida: 0 });
      expect((await kmDe(q2))[0]).toMatchObject({ metros: 0, motivo: null, falta_min: null });
    });

    it('20: a loja sem o ponto no mapa diz o que falta; o endereço no lugar errado do mapa não vira quilômetro', async () => {
      const p = await pessoa('Uli', 'intermitente', { loja: lojaB });
      await saiu(p, { saiu: '50 minutes', loja: lojaB });
      await km.umaVolta(T);
      expect([(await kmDe(p))[0].motivo, caminhos]).toEqual([SEM_PONTO_DA_LOJA, []]);
      const longe = await pessoa('Vera', 'intermitente');
      await saiu(longe, { saiu: '50 minutes' });
      respostaDoMapa = () => ({ status: 200, corpo: { code: 'Ok', routes: [{ distance: 2_400_000 }] } });
      await km.umaVolta(T);
      expect((await kmDe(longe))[0]).toMatchObject({ metros: null, motivo: expect.stringContaining('não confere') });
    });

    it('21: a entrega da madrugada é do turno que começou na véspera; sem convocação, do dia da loja', async () => {
      const p = await pessoa('Xis', 'intermitente');
      await convocar(p, D(-2), '19:00', '01:00');
      await saiu(p, { saiu: `${D(-1)}T00:40:00-03:00`, entregue: `${D(-1)}T00:55:00-03:00` });
      await saiu(p, { saiu: `${D(-1)}T12:00:00-03:00`, entregue: `${D(-1)}T12:20:00-03:00` });
      await km.umaVolta(T);
      expect((await kmDe(p)).map((k) => k.data)).toEqual([D(-2), D(-1)]);
    });

    it('22: o MEI, quem não é da empresa por vínculo, quem não anda de moto e a retirada não têm km', async () => {
      const bike = await pessoa('Yago', 'intermitente');
      await doCadastro(bike, { veiculo: 'bicicleta' });
      const todos = [await pessoa('MEI de moto', 'mei'), await pessoa('PJ de moto', 'pj'), bike, await pessoa('Do salão', 'clt', { funcao: 'atendente' })];
      for (const p of todos) await saiu(p, { saiu: '50 minutes' });
      await saiu(await pessoa('Zeca', 'clt'), { saiu: '50 minutes', tipo: 'retirada' });
      expect(await km.umaVolta(T)).toEqual({ novas: 0, medidas: 0, semMedida: 0 });
    });

    it('23: duas voltas ao mesmo tempo medem cada saída uma vez; a outra empresa fica de fora', async () => {
      const p = await pessoa('Wil', 'intermitente');
      for (let i = 0; i < 12; i++) await saiu(p, { saiu: `${200 + i * 5} minutes` });
      const voltas = await Promise.all([km.umaVolta(T), new KmDasSaidasService(db, ent).umaVolta(T)]);
      expect(voltas.reduce((s, v) => s + v.novas, 0)).toBe(12);
      // A que chegou por último pode não ter achado a vez: a soma das medidas e o que sobrou dão as doze, cada uma uma vez.
      await km.umaVolta(T);
      expect(caminhos).toHaveLength(12);
      expect(new Set(caminhos).size).toBe(12);
      expect((await kmDe(p)).every((k) => k.metros === 5500 && k.tentativas === 1)).toBe(true);
      expect(await new KmDasSaidasService(db, ent).umaVolta(T2)).toEqual({ novas: 0, medidas: 0, semMedida: 0 });
    });

    describe('só com a Contratação ligada na loja (V130)', () => {
      const naLista = async (p: string) => (await http('GET', '', 'gerente')).corpo.entregadores.find((e: any) => e.colaboradorId === p);
      afterEach(async () => {
        await semContratacao({ loja: lojaA });
        await contratacao(true, '60 days');
      });

      it('23a: desligada, nada é anotado nem medido, e a tela diz; ligada de novo, só a saída que começou depois', async () => {
        const p = await pessoa('Ney', 'clt');
        const comEla = await saiu(p, { saiu: '300 minutes' });
        respostaDoMapa = () => ({ status: 500, corpo: {} });
        expect(await km.umaVolta(T)).toEqual({ novas: 1, medidas: 0, semMedida: 1 });
        await q(`update entregador_km set proxima_em = now() where colaborador_id = $1`, [p]);
        respostaDoMapa = () => ({ status: 200, corpo: { code: 'Ok', routes: [{ distance: 5500.4 }] } });
        caminhos.length = 0;

        await contratacao(false, '250 minutes');
        await saiu(p, { saiu: '200 minutes' }); // a do tempo desligado: nunca entra
        expect(await km.umaVolta(T)).toEqual({ novas: 0, medidas: 0, semMedida: 0 });
        expect(caminhos).toEqual([]);
        expect((await kmDe(p)).map((k) => [k.pedidos, k.tentativas])).toEqual([[[comEla], 1]]);
        // O dia gravado antes de desligar continua na gaveta, e não vira "último turno" na lista.
        expect(await naLista(p)).toMatchObject({ kmMedido: false, ultimoTurno: null });
        expect((await http('GET', `/${p}`, 'gerente')).corpo).toMatchObject({ kmMedido: false, dias: [expect.objectContaining({ pendentes: 1 })] });

        await contratacao(true, '100 minutes');
        const depois = await saiu(p, { saiu: '50 minutes' });
        expect(await km.umaVolta(T)).toEqual({ novas: 1, medidas: 2, semMedida: 0 });
        expect((await kmDe(p)).map((k) => [k.pedidos, k.metros])).toEqual([[[comEla], 5500], [[depois], 5500]]);
        expect(await naLista(p)).toMatchObject({ kmMedido: true, ultimoTurno: expect.objectContaining({ pendentes: 0 }) });
        expect((await http('GET', `/${p}`, 'gerente')).corpo.kmMedido).toBe(true);
      });

      it('23b: a linha da loja vence a da empresa, nos dois sentidos, e o pedido sem loja segue a da empresa; quem nunca ligou fica de fora', async () => {
        const daA = await pessoa('Olga', 'clt');
        const daB = await pessoa('Pedro', 'clt', { loja: lojaB });
        const daRede = await pessoa('Rita', 'clt', { loja: null });
        const semLoja = async () => q(`update pedido_externo set unidade_id = null where id = $1`, [await saiu(daRede, { saiu: '50 minutes' })]);
        const anotadas = async () => [(await kmDe(daA)).length, (await kmDe(daB)).length, (await kmDe(daRede)).length];

        await contratacao(false, '3 hours', { loja: lojaA });
        await saiu(daA, { saiu: '50 minutes' });
        await saiu(daB, { saiu: '50 minutes', loja: lojaB });
        await semLoja();
        expect((await km.umaVolta(T)).novas).toBe(2);
        expect(await anotadas()).toEqual([0, 1, 1]);
        expect((await naLista(daA)).kmMedido).toBe(false);

        await contratacao(true, '3 hours', { loja: lojaA });
        await contratacao(false, '3 hours');
        await saiu(daB, { saiu: '40 minutes', loja: lojaB });
        await semLoja();
        expect((await km.umaVolta(T)).novas).toBe(1);
        expect(await anotadas()).toEqual([1, 1, 1]);

        await semContratacao();
        await semContratacao({ loja: lojaA });
        await saiu(daA, { saiu: '30 minutes' });
        expect(await km.umaVolta(T)).toEqual({ novas: 0, medidas: 0, semMedida: 0 });
      });
    });
  });

  // ─────────────────────────────── o relatório ───────────────────────────────

  it('24: o relatório vem em ordem alfabética, com o vínculo e os dias com entrega de cada um, só da loja pedida e da empresa', async () => {
    const [t, loja] = [T2, lojaC];
    const ana = await pessoa('Ana', 'intermitente', { t, loja });
    const alvaro = await pessoa('Álvaro', 'mei', { t, loja });
    const bia = await pessoa('Bia', 'clt', { t, loja });
    for (const dia of [-2, -1, -1]) await concluida(bia, `${D(dia)}T21:30:00-03:00`, 8, { t, loja });
    await concluida(alvaro, `${D(-1)}T12:00:00-03:00`, 8, { t, loja });
    const r: any = await ent.relatorioEntregadores(t, D(-7), HOJE, loja, true);
    const linhas = r.entregadores.filter((e: any) => [ana, alvaro, bia].includes(e.colaboradorId));
    // Quem não entregou no período (a Ana) não tem linha, como sempre.
    expect(linhas.map((e: any) => [e.nome, e.vinculo, e.entregas, e.dias, e.datas])).toEqual([
      ['Álvaro', 'mei', 1, 1, [D(-1)]],
      ['Bia', 'clt', 3, 2, [D(-2), D(-1)]],
    ]);
    const daOutra: any = await ent.relatorioEntregadores(T, D(-7), HOJE, lojaA, true);
    expect(daOutra.entregadores.map((e: any) => e.colaboradorId)).not.toContain(bia);
    expect((await http('GET', '', 'deOutraEmpresa')).corpo.entregadores.map((e: any) => e.nome)).toEqual(['Álvaro', 'Ana', 'Bia', 'De outra empresa']);
    expect((await http('GET', `/${bia}`, 'deOutraEmpresa')).corpo.diasComEntrega.dias).toEqual([D(-2), D(-1)].filter((d) => d.slice(0, 7) === HOJE.slice(0, 7)));
  });
});
