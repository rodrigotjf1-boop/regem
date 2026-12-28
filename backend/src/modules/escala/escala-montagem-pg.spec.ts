import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { hojeISO, somarDias } from '../../common/data';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { segundaDaSemana } from '../../common/regras-escala';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { MENSAGENS_POR_DIA } from '../../common/conversa-da-escala';
import { FalhaDaIa } from '../ia/ia-empresa.service';
import { EscalaConversaController } from './escala-conversa.controller';
import { EscalaConversaService } from './escala-conversa.service';
import { EscalaConsultaService } from './escala-consulta.service';
import { MisterEscalaService } from '../mister/mister-escala.service';
import { TEXTOS_DA_ESCALA } from '../mister/mister-escala';
import { EscalaMontagemController } from './escala-montagem.controller';
import { EscalaMontagemService } from './escala-montagem.service';
import { EscalaRegrasDaLojaService } from './escala-regras-da-loja.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Montar e publicar a escala (fase E2; mig 606, só nuvem) contra Postgres de verdade, com o montador na linha à parte: quem entra e
// quem não, uma montagem por vez na loja, a repetição do pedido, a prévia que não grava nada, publicar com o PIN de aprovação (o
// errado, o teto, a repetição, duas pessoas ao mesmo tempo), a escala ou as regras que mudaram no meio, o que não cabe e as férias.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('escala-montagem-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

// O período é sempre no futuro (a montagem começa de amanhã em diante): duas semanas inteiras, a partir de uma segunda.
const SEG = segundaDaSemana(somarDias(hojeISO(), 45));
const d = (n: number) => somarDias(SEG, n);
const DE = d(0);
const ATE = d(13);
const PIN = '730951';

describe('rotas de montar a escala', () => {
  it('só na nuvem e só para o presidente e o gerente', () => {
    expect(Reflect.getMetadata(CLOUD_ONLY, EscalaMontagemController)).toBe(true);
    expect(Reflect.getMetadata(ROLES_KEY, EscalaMontagemController)).toEqual(['presidente', 'gerente']);
  });

  it('a conversa: o presidente e o gerente conversam, só o presidente liga', () => {
    expect(Reflect.getMetadata(CLOUD_ONLY, EscalaConversaController)).toBe(true);
    expect(Reflect.getMetadata(ROLES_KEY, EscalaConversaController)).toEqual(['presidente', 'gerente']);
    expect(Reflect.getMetadata(ROLES_KEY, EscalaConversaController.prototype.ligar)).toEqual(['presidente']);
    expect(Reflect.getMetadata(ROLES_KEY, EscalaConversaController.prototype.entender)).toBeUndefined();
  });
});

descrever('montar e publicar a escala · Postgres', () => {
  let pool: Pool;
  let db: any;
  let svc: EscalaMontagemService;
  let regras: EscalaRegrasDaLojaService;
  const auditoria: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  let loja = '';
  let lojaB = '';
  let lojaFora = '';
  let noite = '';
  let noiteB = '';
  const funcoes: Record<string, string> = {};
  const etiquetas: Record<string, string> = {};
  const gente: Record<string, string> = {};
  const antes = process.env.EDGE_MODE;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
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
  const registrar = {
    // O PIN errado conta pela auditoria (o teto do dia): grava a linha de verdade.
    registrar: async (e: any) => {
      auditoria.push(e);
      await q(`insert into audit_log (tenant_id, actor_id, tipo, acao, detalhe) values ($1, $2, $3, $4, $5)`, [e.tenantId, e.atorId, e.tipo, e.acao, JSON.stringify(e.detalhe ?? {})]);
    },
    registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
  } as any;
  const paulo = () => ({ tenantId: T, colaboradorId: gente.paulo, categoria: 'presidente', nome: 'Paulo' }) as any;
  const gerson = () => ({ tenantId: T, colaboradorId: gente.gerson, categoria: 'gerente', nome: 'Gerson' }) as any;
  const helena = () => ({ tenantId: T, colaboradorId: gente.helena, categoria: 'gerente', nome: 'Helena' }) as any;
  const EQUIPE = () => [gente.marta, gente.lia, gente.rosa, gente.dora];
  const pedido = (extra: Record<string, unknown> = {}) => ({ de: DE, ate: ATE, pessoas: EQUIPE(), chave: randomUUID(), ...extra });
  const esperar = async (id: string) => {
    for (let i = 0; i < 300; i++) {
      const v = await svc.ver(T, loja, id);
      if (v.situacao !== 'montando') return v;
      await new Promise((ok) => setTimeout(ok, 200));
    }
    throw new Error('a montagem não terminou');
  };
  const montar = async (extra: Record<string, unknown> = {}) => esperar((await svc.montar(paulo(), loja, pedido(extra))).id);
  const vivas = () =>
    q(
      `select id::text as id, colaborador_id::text as c, data::text as d, etiqueta_id::text as e, to_char(pausa_inicio_override, 'HH24:MI') as pi, updated_at
         from escala_alocacao where tenant_id = $1 and unidade_id = $2 and deleted_at is null and data between $3 and $4 order by data, colaborador_id`,
      [T, loja, DE, ATE],
    );
  const alocar = (pessoa: string | null, n: number, posto: string, l = loja, t = noite) =>
    q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6) returning id::text as id`, [
      T,
      l,
      d(n),
      t,
      etiquetas[posto],
      pessoa ? gente[pessoa] : null,
    ]).then((r) => r[0].id as string);
  const criarRegra = (tipo: string, params: unknown, extra: Record<string, unknown> = {}) => regras.criar(paulo(), loja, { tipo, params, ...extra } as any);
  const codigo = (code: string) => ({ response: expect.objectContaining({ code }) });

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como nuvem (V44)
    pool = new Pool({ connectionString: URL_PG, application_name: `escala-montagem-pg-${process.pid}` });
    db = drizzle(pool, { schema });
    for (const m of ['576_colaborador_dados_pessoais.sql', '598_mister_pin_de_aprovacao.sql', '604_escala_regra_loja.sql', '606_escala_montagem.sql']) await aplicar(m);
    regras = new EscalaRegrasDaLojaService(db, registrar);
    svc = new EscalaMontagemService(db, regras, registrar);

    await q(`insert into empresa (id, nome) values ($1, 'teste montar escala'), ($2, 'outra empresa da montagem')`, [T, T2]);
    [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id::text as id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Praia') returning id::text as id`, [T]);
    [{ id: lojaFora }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Fora') returning id::text as id`, [T2]);
    for (const [k, nome, cat] of [['gerente', 'Gerente', 'gerente'], ['atendente', 'Atendente', 'execucao'], ['auxiliar', 'Auxiliar', 'execucao'], ['dono', 'Dono', 'presidente']])
      [{ id: funcoes[k] }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id::text as id`, [T, nome, cat]);
    for (const [l, id] of [['', loja], ['B', lojaB]] as const) {
      const [{ id: setor }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Salão') returning id::text as id`, [T, id]);
      const [{ id: turno }] = await q(
        `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim, pausa_inicio, pausa_fim) values ($1, $2, 'Noite', '19:00', '03:40', '22:00', '23:00') returning id::text as id`,
        [T, id],
      );
      if (l) noiteB = turno;
      else noite = turno;
      for (const [k, f, n] of [['GE1', 'gerente', 1], ['AT1', 'atendente', 1], ['AT2', 'atendente', 2], ['AU1', 'auxiliar', 1], ['AU2', 'auxiliar', 2]] as const)
        [{ id: etiquetas[k + l] }] = await q(
          `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, $5, $6) returning id::text as id`,
          [T, id, setor, funcoes[f], k.slice(0, 2), n],
        );
    }
    for (const [k, vinculo, status, funcao] of [
      ['paulo', 'clt', 'ativo', 'dono'],
      ['gerson', 'clt', 'ativo', 'gerente'],
      ['marta', 'clt', 'ativo', 'gerente'],
      ['lia', 'clt', 'ativo', 'atendente'],
      ['rosa', 'clt', 'ativo', 'auxiliar'],
      ['dora', 'clt', 'ativo', 'auxiliar'],
      ['bia', 'clt', 'bloqueado', 'auxiliar'],
      ['ivo', 'intermitente', 'ativo', 'atendente'],
    ])
      [{ id: gente[k] }] = await q(
        `insert into colaborador (tenant_id, nome, unidade_id, vinculo, status, funcao_id, jornada_tipo) values ($1, $2, $3, $4::tipo_vinculo, $5, $6, '5x2') returning id::text as id`,
        [T, k[0].toUpperCase() + k.slice(1), loja, vinculo, status, funcoes[funcao]],
      );
    // A Helena é gerente da outra loja (e está no teto de PIN errado do dia).
    [{ id: gente.helena }] = await q(
      `insert into colaborador (tenant_id, nome, unidade_id, vinculo, status, funcao_id) values ($1, 'Helena', $2, 'clt', 'ativo', $3) returning id::text as id`,
      [T, lojaB, funcoes.gerente],
    );
    // A semana de antes do período: cada uma no posto e no turno de sempre (é daí que sai a vaga dela).
    for (const [p, posto] of [['marta', 'GE1'], ['lia', 'AT1'], ['rosa', 'AU1'], ['dora', 'AU2']] as const) for (const n of [-7, -6, -5, -4, -3]) await alocar(p, n, posto);
    // O Paulo e a Helena têm o PIN de aprovação; o Gerson, não.
    for (const p of ['paulo', 'helena'])
      await q(`insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, 'v1:teste')`, [T, gente[p], await bcrypt.hash(PIN, 4)]);

    await criarRegra('minimo_do_dia', { funcaoIds: [funcoes.gerente, funcoes.atendente], quantidade: 1, dias: [0, 1, 2, 3, 4, 5, 6], nome: 'Frente' });
    await criarRegra('nunca_juntas', { pessoas: [gente.rosa, gente.dora] });
  });

  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    if (!pool) return;
    for (const t of [T, T2])
      for (const tab of ['escala_conversa', 'escala_montagem', 'escala_regra_loja', 'escala_alocacao', 'dia_especial', 'horario_especial', 'mister_aprovacao', 'etiqueta', 'turno', 'setor', 'colaborador', 'funcao', 'unidade'])
        await pool.query(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
    await pool.query(`delete from empresa where id = any($1::uuid[])`, [[T, T2]]).catch(() => {});
    await pool.end();
  });

  it('antes de montar: quem entra, quem não e por quê, as regras que valem', async () => {
    const p = await svc.preparo(T, loja);
    expect(p.amanha).toBe(somarDias(hojeISO(), 1));
    expect(p.pessoas.map((x) => [x.nome, x.funcao])).toEqual([['Dora', 'Auxiliar'], ['Lia', 'Atendente'], ['Marta', 'Gerente'], ['Rosa', 'Auxiliar']]);
    expect(Object.fromEntries(p.fora.map((x) => [x.nome, x.motivo.split(':')[0]]))).toEqual({
      Bia: 'Cadastro bloqueado.',
      Ivo: 'Intermitente',
      Gerson: 'Ainda sem função e turno na escala desta loja',
      Paulo: 'Ainda sem função e turno na escala desta loja',
    });
    expect(p.regras.map((r) => r.nomeDoTipo)).toEqual(['Mínimo do dia', 'Nunca juntas']);
    expect(p.ultima).toBeNull();
    // Até onde a escala da loja vai de amanhã em diante (é o período do "refazer").
    expect(p.escaladoAte).toBe(d(-3));
    await expect(svc.preparo(T, null)).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
    await expect(svc.preparo(T, lojaFora)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
  });

  it('o pedido: o período, as pessoas e a chave são conferidos antes de qualquer coisa', async () => {
    const recusa = (extra: Record<string, unknown>, code: string) => expect(svc.montar(paulo(), loja, pedido(extra))).rejects.toMatchObject(codigo(code));
    await recusa({ de: '2027-02-30' }, 'PERIODO_INVALIDO');
    await recusa({ de: ATE, ate: DE }, 'PERIODO_INVALIDO');
    await recusa({ ate: d(120) }, 'PERIODO_LONGO');
    await recusa({ de: hojeISO() }, 'PERIODO_PASSADO');
    await recusa({ pessoas: [] }, 'SEM_PESSOAS');
    await recusa({ pessoas: ['x'] }, 'PESSOA_INVALIDA');
    await recusa({ chave: undefined }, 'SEM_CHAVE');
    await recusa({ modo: 'outro' }, 'MODO_INVALIDO');
    await recusa({ outro: 1 }, 'PEDIDO_INVALIDO');
    await recusa({ lojaId: lojaB }, 'LOJA_MUDOU');
    await expect(svc.montar(paulo(), loja, pedido({ pessoas: [gente.ivo, gente.lia] }))).rejects.toMatchObject({
      response: { code: 'PESSOAS_MUDARAM', details: { pessoas: [{ id: gente.ivo, nome: 'Ivo', motivo: expect.stringMatching(/^Intermitente/) }] } },
    });
    expect(await q(`select 1 from escala_montagem where tenant_id = $1`, [T])).toHaveLength(0);
  });

  it('montar: uma por vez na loja; a repetição devolve a mesma; a prévia mostra e nada é gravado na escala', async () => {
    const p = pedido();
    const [a, b] = await Promise.allSettled([svc.montar(paulo(), loja, p), svc.montar(gerson(), loja, pedido())]);
    const [foi] = [a, b].filter((x): x is PromiseFulfilledResult<any> => x.status === 'fulfilled');
    const [nao] = [a, b].filter((x): x is PromiseRejectedResult => x.status === 'rejected');
    expect(foi.value).toMatchObject({ situacao: 'montando', repetido: false });
    expect(nao.reason.response).toMatchObject({ code: 'JA_MONTANDO', details: { montagemId: foi.value.id }, message: expect.stringMatching(/está montando a escala desta loja agora/) });

    const v = await esperar(foi.value.id);
    expect(v).toMatchObject({ situacao: 'pronta', mudou: null, de: DE, ate: ATE, naoCabe: null, modo: 'menor_mudanca' });
    const previa = v.previa as NonNullable<typeof v.previa>;
    expect(previa.pessoas.map((x) => x.nome)).toEqual(['Lia', 'Dora', 'Rosa', 'Marta']);
    expect(previa.semGente).toEqual([]);
    expect(previa.regras.every((r) => r.cumprida)).toBe(true);
    // 5x2 em duas semanas: 10 turnos de cada uma, todos novos.
    for (const id of EQUIPE()) expect(previa.turnos.filter((t) => t.p === id)).toHaveLength(10);
    expect(previa.mudancas).toHaveLength(40);
    expect(await vivas()).toHaveLength(0);

    // A mesma chave: a mesma montagem. Com outro período: recusada.
    if (a.status === 'fulfilled') {
      expect(await svc.montar(paulo(), loja, p)).toEqual({ id: foi.value.id, situacao: 'pronta', repetido: true });
      await expect(svc.montar(paulo(), loja, { ...p, ate: d(6) })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      await expect(svc.montar(paulo(), loja, { ...p, modo: 'do_zero' })).rejects.toMatchObject(codigo('CHAVE_USADA'));
    }
    await expect(svc.ver(T, lojaB, v.id)).rejects.toMatchObject(codigo('MONTAGEM_NAO_ENCONTRADA'));
    await expect(svc.ver(T2, lojaFora, v.id)).rejects.toMatchObject(codigo('MONTAGEM_NAO_ENCONTRADA'));
    expect((await svc.preparo(T, loja)).ultima).toMatchObject({ id: v.id, situacao: 'pronta' });
  });

  it('publicar: sem o PIN não grava; o errado gasta a tentativa e trava no quinto', async () => {
    const v = await montar();
    expect((await svc.pinParaPublicar(gerson(), loja, v.id)).tipo).toBe('criar');
    expect((await svc.pinParaPublicar(paulo(), loja, v.id)).tipo).toBe('aprovacao');
    await expect(svc.publicar(gerson(), loja, v.id, { pin: PIN })).rejects.toMatchObject(codigo('SEM_PIN'));
    await expect(svc.publicar(paulo(), loja, v.id, { pin: '1234' })).rejects.toMatchObject(codigo('PIN_FORMATO'));
    await expect(svc.publicar(paulo(), loja, v.id, { pin: PIN, outro: 1 })).rejects.toMatchObject(codigo('PEDIDO_INVALIDO'));
    expect((await q(`select pin_erros from escala_montagem where id = $1`, [v.id]))[0].pin_erros).toBe(0);

    // Cinco de uma vez: cada uma reserva a sua tentativa; a sexta, com o PIN certo, já não passa.
    const erros = await Promise.allSettled(Array.from({ length: 5 }, () => svc.publicar(paulo(), loja, v.id, { pin: '111222' })));
    const codigos = erros.map((e) => (e.status === 'rejected' ? e.reason.response.code : 'passou')).sort();
    expect(codigos).toEqual(['PIN_BLOQUEADO', 'PIN_ERRADO', 'PIN_ERRADO', 'PIN_ERRADO', 'PIN_ERRADO']);
    await expect(svc.publicar(paulo(), loja, v.id, { pin: PIN })).rejects.toMatchObject(codigo('PIN_BLOQUEADO'));
    expect(auditoria.filter((e) => e.acao === 'escala_publicar_pin_errado')).toHaveLength(5);
    expect(JSON.stringify(auditoria)).not.toContain('111222');
    expect(await vivas()).toHaveLength(0);

    // O teto do dia (10, somando os da tela "Para você"): trava a pessoa mesmo com o PIN certo, em qualquer montagem.
    await q(
      `insert into audit_log (tenant_id, actor_id, tipo, acao) select $1, $2, 'escala', case when n <= 5 then 'escala_publicar_pin_errado' else 'mister_proposta_pin_errado' end from generate_series(1, 10) n`,
      [T, gente.helena],
    );
    const w = await montar();
    await expect(svc.publicar(helena(), loja, w.id, { pin: PIN })).rejects.toMatchObject(codigo('PIN_TRAVADO'));
    expect((await q(`select pin_erros from escala_montagem where id = $1`, [w.id]))[0].pin_erros).toBe(0);
  });

  it('publicar: a escala entra inteira, de uma vez; a repetição e a segunda pessoa recebem o que a primeira gravou', async () => {
    const v = await montar();
    const [a, b] = await Promise.all([svc.publicar(paulo(), loja, v.id, { pin: PIN }), svc.publicar(paulo(), loja, v.id, { pin: PIN })]);
    expect([a.repetido, b.repetido].sort()).toEqual([false, true]);
    expect(a).toMatchObject({ turnos: 40, novos: 40, mantidos: 0, tirados: 0, vagas: 0 });
    expect(a.quemPrecisaSaber.map((x) => [x.nome, x.dias.length])).toEqual([['Dora', 10], ['Lia', 10], ['Marta', 10], ['Rosa', 10]]);
    const gravadas = await vivas();
    const naPrevia = (v.previa as any).turnos.filter((t: any) => t.fixo === null).map((t: any) => `${t.p}|${t.d}`).sort();
    expect(gravadas.map((g) => `${g.c}|${g.d}`).sort()).toEqual(naPrevia);
    // Cada uma no posto dela.
    expect(new Set(gravadas.filter((g) => g.c === gente.dora).map((g) => g.e))).toEqual(new Set([etiquetas.AU2]));
    expect((await svc.publicar(paulo(), loja, v.id, { pin: 'qualquer' })).repetido).toBe(true);
    expect(auditoria.filter((e) => e.acao === 'publicou_escala_montada')).toEqual([expect.objectContaining({ entidadeId: v.id, unidadeId: loja, atorId: gente.paulo })]);
    const c = await regras.conferir(T, loja, DE, ATE);
    expect(c.resumo).toMatchObject({ bloqueios: 0, avisosDaLei: 0, regrasNaoCumpridas: 0 });
    expect((await svc.ver(T, loja, v.id))).toMatchObject({ situacao: 'publicada', publicadaPorNome: 'Paulo', mudou: null });
  });

  it('montar de novo sem nada para resolver não muda nada; a troca feita à mão fica; do zero refaz tudo', async () => {
    const igual = await montar();
    expect((igual.previa as any)).toMatchObject({ mudancas: [], haviaEscala: true, modo: 'menor_mudanca', perto: somarDias(hojeISO(), 7) });
    expect(await svc.publicar(paulo(), loja, igual.id, { pin: PIN })).toMatchObject({ novos: 0, tirados: 0, mantidos: 40, vagasAbertas: [], quemPrecisaSaber: [] });

    // À mão: a Rosa e a Dora trocam uma folga da mesma semana. As regras seguem cumpridas, e a montagem não desfaz a troca.
    const linhas = await vivas();
    const trabalhaEm = (g: string) => new Map(linhas.filter((x) => x.c === g).map((x) => [x.d as string, x.id as string]));
    const rosa = trabalhaEm(gente.rosa);
    const dora = trabalhaEm(gente.dora);
    // A Rosa folga em x e a Dora em y: a Rosa passa a trabalhar em x no lugar de y; a Dora, em y no lugar de x.
    const trocar = async (x: string, y: string, volta: boolean) => {
      await q(`update escala_alocacao set data = $2 where id = $1`, [rosa.get(y), volta ? y : x]);
      await q(`update escala_alocacao set data = $2 where id = $1`, [dora.get(x), volta ? x : y]);
    };
    const dias14 = Array.from({ length: 14 }, (_, i) => d(i));
    const pares = dias14
      .filter((x) => !rosa.has(x) && dora.has(x))
      .flatMap((x) => dias14.filter((y) => !dora.has(y) && rosa.has(y) && x < d(7) === y < d(7)).map((y) => [x, y] as const));
    let trocou: readonly [string, string] | null = null;
    for (const [x, y] of pares) {
      await trocar(x, y, false);
      const c = (await regras.conferir(T, loja, DE, ATE)).resumo;
      if (!c.bloqueios && !c.avisosDaLei && !c.regrasNaoCumpridas) {
        trocou = [x, y];
        break;
      }
      await trocar(x, y, true);
    }
    expect(trocou).not.toBeNull();
    expect(((await montar()).previa as any).mudancas).toEqual([]);
    if (trocou) await trocar(trocou[0], trocou[1], true);

    // O horário mudado num dia só também fica. Mais curto, e não mais longo: desde 16/12/2027 a 5x2 tem o máximo de 8 horas por dia (ERR-2070).
    const alvo = linhas.find((x) => x.c === gente.rosa);
    await q(`update escala_alocacao set hora_inicio_override = '19:30' where id = $1`, [alvo.id]);
    const v = await montar();
    expect((v.previa as any).turnos.find((t: any) => t.p === gente.rosa && t.d === alvo.d)).toMatchObject({ hi: '19:30', hf: '03:40' });
    expect((v.previa as any).mudancas).toEqual([]);
    await q(`update escala_alocacao set hora_inicio_override = null where id = $1`, [alvo.id]);

    const zero = await montar({ modo: 'do_zero' });
    expect(zero).toMatchObject({ situacao: 'pronta', modo: 'do_zero' });
  });

  it('a folga que já aconteceu fora da escala: a conferência a respeita e a montagem segue sem devolver o dia', async () => {
    // Ontem, a Lia não veio (o turno dela segue lançado na Escala): "folgou" é fato, não regra quebrada.
    const ontem = somarDias(hojeISO(), -1);
    const [{ id: lancado }] = await q(`insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6) returning id::text as id`, [T, loja, ontem, noite, etiquetas.AT1, gente.lia]);
    const r = await criarRegra('fato', { colaboradorId: gente.lia, de: ontem, ate: null, oQue: 'folgou' });
    const c = await regras.conferir(T, loja, ontem, somarDias(ontem, 6));
    expect(c.regras.find((x) => x.regraId === r.id)?.cumprida ?? true).toBe(true);
    await regras.excluir(paulo(), loja, r.id, r.versao);
    await q(`delete from escala_alocacao where id = $1`, [lancado]);
  });

  it('montar de novo por cima da publicada: o igual fica com o id, e as férias tiram os turnos e dizem o porquê', async () => {
    const antesDe = await vivas();
    // As férias da Lia pelo calendário da Escala, na segunda semana.
    await q(`insert into dia_especial (tenant_id, colaborador_id, data, data_fim, tipo, nome) values ($1, $2, $3, $4, 'ferias', 'Férias')`, [T, gente.lia, d(7), d(13)]);
    const c = await regras.conferir(T, loja, DE, ATE);
    expect(c.regras.find((r) => r.nomeDoTipo === 'Férias')).toMatchObject({ cumprida: false, total: antesDe.filter((a) => a.c === gente.lia && a.d >= d(7)).length });

    const v = await montar();
    const previa = v.previa as any;
    expect(previa.ausencias).toHaveLength(7);
    expect(previa.turnos.filter((t: any) => t.p === gente.lia && t.d >= d(7))).toHaveLength(0);
    // Sozinha na frente, a Marta não cobre os 7 dias: os 2 da folga dela ficam sem gente, com o motivo.
    expect(previa.semGente).toHaveLength(2);
    expect(previa.semGente[0]).toMatchObject({ pede: 1, tem: 0, porque: expect.arrayContaining([{ nome: 'Lia', motivo: 'está de férias ou afastada' }]) });

    const r = await svc.publicar(paulo(), loja, v.id, { pin: PIN, criarVagas: true });
    expect(r).toMatchObject({ vagas: 2, vagasSemPosto: 0 });
    expect(r.mantidos).toBeGreaterThan(0);
    const depois = await vivas();
    const ids = new Set(depois.map((x) => x.id));
    expect(antesDe.filter((x) => ids.has(x.id)).length).toBeGreaterThanOrEqual(r.mantidos);
    const vagas = depois.filter((x) => x.c === null);
    expect(vagas.map((x) => x.d)).toEqual(previa.semGente.map((s: any) => s.data));
    // As vagas voltam com o id do turno na Escala: é ele que o "Oferecer o turno" usa.
    expect(r.vagasAbertas.map((x) => x.id).sort()).toEqual(vagas.map((x) => x.id).sort());
    expect(r.vagasAbertas[0]).toMatchObject({ d: previa.semGente[0].data, funcao: expect.stringMatching(/Gerente|Atendente/), horario: '19:00–03:40' });
    // Montar de novo com as vagas já abertas: não nasce outra, e as mesmas voltam para oferecer.
    const outra = await montar();
    const r2 = await svc.publicar(paulo(), loja, outra.id, { pin: PIN, criarVagas: true });
    expect(r2.vagas).toBe(0);
    expect(r2.vagasAbertas.map((x) => x.id).sort()).toEqual(vagas.map((x) => x.id).sort());
    await q(`delete from dia_especial where tenant_id = $1`, [T]);
  });

  it('a escala ou as regras mudaram depois da montagem: a tela avisa e publicar recusa, sem gravar nada', async () => {
    const v = await montar();
    const [vaga] = (await vivas()).filter((x) => x.c === null);
    const antesDe = await vivas();
    await q(`update escala_alocacao set colaborador_id = $2 where id = $1`, [vaga.id, gente.ivo]);
    expect(await svc.ver(T, loja, v.id)).toMatchObject({ mudou: 'escala', textoDoMudou: expect.stringMatching(/mudou depois desta montagem/) });
    await expect(svc.publicar(paulo(), loja, v.id, { pin: PIN })).rejects.toMatchObject(codigo('ESCALA_MUDOU'));
    await q(`update escala_alocacao set colaborador_id = null where id = $1`, [vaga.id]);
    expect((await svc.ver(T, loja, v.id)).mudou).toBeNull();

    const r = await criarRegra('folga_dias_proibidos', { pessoas: 'todas', dias: [6] });
    expect((await svc.ver(T, loja, v.id)).mudou).toBe('regras');
    await expect(svc.publicar(paulo(), loja, v.id, { pin: PIN })).rejects.toMatchObject(codigo('REGRAS_MUDARAM'));
    await regras.excluir(paulo(), loja, r.id, r.versao);
    expect((await vivas()).map((x) => [x.id, x.c, x.d])).toEqual(antesDe.map((x) => [x.id, x.c, x.d]));
  });

  it('o turno com presença marcada e o de quem não entrou ficam; o id vivo com outra pessoa não é sobrescrito', async () => {
    // A Rosa fica de fora desta montagem; a Dora já tem a presença marcada num dia do período.
    const doPeriodo = await vivas();
    const daRosa = doPeriodo.filter((x) => x.c === gente.rosa);
    const [marcada, trocada] = doPeriodo.filter((x) => x.c === gente.dora);
    await q(`update escala_alocacao set presenca = 'presente' where id = $1`, [marcada.id]);
    // A troca de pessoa pela tela mantém o id: a linha com o id da Dora está com a Marta de um dia em que ela não trabalha... aqui, vaga.
    await q(`update escala_alocacao set colaborador_id = $2 where id = $1`, [trocada.id, gente.gerson]);
    const v = await montar({ pessoas: [gente.marta, gente.lia, gente.dora] });
    const fixos = (v.previa as any).turnos.filter((t: any) => t.fixo !== null);
    expect(fixos.filter((t: any) => t.fixo === 'presenca').map((t: any) => t.d)).toEqual([marcada.d]);
    expect(fixos.filter((t: any) => t.p === gente.rosa)).toHaveLength(daRosa.length);
    const r = await svc.publicar(paulo(), loja, v.id, { pin: PIN });
    expect(r.vagas).toBe(0);
    const depois = await vivas();
    expect(depois.filter((x) => x.c === gente.rosa).map((x) => x.id)).toEqual(daRosa.map((x) => x.id));
    expect(depois.find((x) => x.id === trocada.id)).toMatchObject({ c: gente.gerson });
    expect(depois.find((x) => x.id === marcada.id)).toMatchObject({ c: gente.dora });
    const c = await regras.conferir(T, loja, DE, ATE);
    expect(c.lei.filter((l) => l.nome === 'Dora')).toEqual([]);
  });

  it('não cabe: diz as regras que travam juntas e nada é publicado', async () => {
    const r = await criarRegra('nunca_juntas', { pessoas: EQUIPE() });
    const v = await montar();
    expect(v.situacao).toBe('nao_cabe');
    const n = v.naoCabe as NonNullable<typeof v.naoCabe>;
    expect(n.conflito.map((x) => x.regraId)).toContain(r.id);
    expect(n.conflito.find((x) => x.regraId === r.id)).toMatchObject({ solta: true, podeSerPreferencia: true, versao: r.versao });
    expect(n.lei).toContain('as 2 folgas por semana');
    await expect(svc.publicar(paulo(), loja, v.id, { pin: PIN })).rejects.toMatchObject(codigo('NAO_PRONTA'));
    // A saída: a mesma regra como preferência, e a montagem cabe.
    const p = await regras.mudar(paulo(), loja, r.id, { versao: r.versao, forca: 'preferencia' });
    expect((await montar()).situacao).toBe('pronta');
    await regras.excluir(paulo(), loja, r.id, p.versao);
  });

  it('a montagem que ficou presa (a API reiniciou) aparece como erro e não segura a loja', async () => {
    const [{ id }] = await q(
      `insert into escala_montagem (tenant_id, unidade_id, chave, de, ate, pessoas, criado_em) values ($1, $2, $3, $4, $5, $6, clock_timestamp() - interval '5 minutes') returning id::text as id`,
      [T, loja, randomUUID(), DE, ATE, [gente.lia]],
    );
    expect(await svc.ver(T, loja, id)).toMatchObject({ situacao: 'erro', motivo: 'sem_tempo', texto: expect.stringMatching(/Nada foi gravado/) });
    expect((await montar()).situacao).toBe('pronta');
    expect((await q(`select situacao from escala_montagem where id = $1`, [id]))[0].situacao).toBe('erro');
  });

  it('a pronta de ontem não publica; as antigas não publicadas saem na próxima', async () => {
    const v = await montar();
    await q(`update escala_montagem set criado_em = criado_em - interval '25 hours' where id = $1`, [v.id]);
    expect((await svc.ver(T, loja, v.id)).mudou).toBe('venceu');
    await expect(svc.publicar(paulo(), loja, v.id, { pin: PIN })).rejects.toMatchObject(codigo('MONTAGEM_VENCEU'));
    await q(`update escala_montagem set criado_em = criado_em - interval '8 days' where tenant_id = $1`, [T]);
    await montar();
    const restam = await q(`select situacao from escala_montagem where tenant_id = $1`, [T]);
    expect(restam.filter((x) => x.situacao !== 'publicada')).toHaveLength(1);
    expect(restam.filter((x) => x.situacao === 'publicada').length).toBeGreaterThan(1);
  });

  it('os turnos da pessoa em outra loja contam na lei e aparecem marcados', async () => {
    // A Marta já trabalha segunda a quinta da 1ª semana na outra loja: sobra 1 dia (5x2).
    for (const n of [0, 1, 2, 3]) await alocar('marta', n, 'GE1B', lojaB, noiteB);
    const v = await montar();
    const dela = (v.previa as any).turnos.filter((t: any) => t.p === gente.marta && t.d <= d(6));
    expect(dela.filter((t: any) => t.fixo === 'outra_loja')).toHaveLength(4);
    expect(dela.filter((t: any) => t.fixo === null)).toHaveLength(1);
  });

  // ── A conversa com a IA (fase E4): a IA daqui é falsa — o que se prova é o liga/desliga, o teto, o que vai a ela e o que volta.
  describe('a conversa com IA', () => {
    const pedidos: any[] = [];
    let respostas: (Record<string, unknown> | Error)[] = [];
    let temIa = true;
    let conversa: EscalaConversaService;
    const VAZIA = { pessoas: [], funcoes: [], turno: '', tipo_de_escala: '', dias: [], quantidade: 0, cobre: '', coberta: '', o_que: '', de: '', ate: '', nome: '', forca: 'obrigatoria', vale_de: '', vale_ate: '', frase: '', sugestao: false };
    const fala = (r: Record<string, unknown> = {}) => ({ resposta: 'Entendi assim.', pergunta: '', periodo: { de: '', ate: '' }, fora: [], deixa_de_valer: [], regras: [], ...r });
    const regraIa = (r: Record<string, unknown>) => ({ ...VAZIA, ...r });
    const ia = {
      temAcesso: async () => temIa,
      pedir: async (tenantId: string, p: any) => {
        pedidos.push({ tenantId, ...p });
        const r = respostas.shift();
        if (!r) throw new Error('a IA falsa ficou sem resposta');
        if (r instanceof Error) throw r;
        return { texto: JSON.stringify(r), recusou: false, parou: 'end_turn', ...(r.__cru as object) };
      },
    } as any;
    /** O código que a IA leu para um nome (P1, F2…): o teste não supõe a ordem do cadastro. */
    const codigoDe = (nome: string, letra: string) => new RegExp(`^(${letra}\\d+) ${nome}`, 'm').exec(pedidos[pedidos.length - 1].system)?.[1] ?? '?';
    const dizer = (texto: string, extra: Record<string, unknown> = {}, quem: any = paulo()) => conversa.entender(quem, loja, { lojaId: loja, texto, ...extra });
    const contagem = async () => Number((await q(`select mensagens from escala_conversa where unidade_id = $1`, [loja]))[0]?.mensagens ?? 0);

    beforeAll(() => {
      conversa = new EscalaConversaService(db, regras, ia, registrar);
    });
    beforeEach(() => {
      pedidos.length = 0;
      respostas = [];
      temIa = true;
    });

    it('nasce desligada: não chama a IA nem conta mensagem; ligar grava quem ligou, uma vez', async () => {
      expect(await conversa.estado(paulo(), loja)).toEqual({ loja: { id: loja, nome: 'Centro' }, ligada: false, temIa: true, podeLigar: true, porDia: MENSAGENS_POR_DIA, restam: MENSAGENS_POR_DIA });
      expect((await conversa.estado(gerson(), loja)).podeLigar).toBe(false);
      await expect(dizer('ninguém folga sexta')).rejects.toMatchObject(codigo('CONVERSA_DESLIGADA'));
      expect(pedidos).toHaveLength(0);
      await expect(conversa.ligar(paulo(), loja, { lojaId: loja, ligada: 'sim' })).rejects.toMatchObject({ status: 400 });
      await expect(conversa.ligar(paulo(), loja, { lojaId: lojaB, ligada: true })).rejects.toMatchObject(codigo('LOJA_MUDOU'));
      await expect(conversa.ligar(paulo(), null, { lojaId: loja, ligada: true })).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
      const marcas = () => auditoria.filter((a) => /conversa_da_escala/.test(a.acao)).map((a) => a.acao);
      expect((await conversa.ligar(paulo(), loja, { lojaId: loja, ligada: true })).ligada).toBe(true);
      await conversa.ligar(paulo(), loja, { lojaId: loja, ligada: true }); // repetir não audita de novo
      expect(marcas()).toEqual(['ligou_a_conversa_da_escala']);
      expect((await q(`select mudada_por_nome from escala_conversa where unidade_id = $1`, [loja]))[0].mudada_por_nome).toBe('Paulo');
      expect((await conversa.estado(gerson(), lojaB)).ligada).toBe(false); // é de cada loja
    });

    it('a mensagem vira cartão; a IA lê códigos, nunca o id, o documento ou o salário; nada é gravado', async () => {
      const antesDe = await regras.regrasVivas(T, loja);
      respostas = [fala()];
      await dizer('oi');
      const [lia, marta] = [codigoDe('Lia', 'P'), codigoDe('Marta', 'P')];
      expect(pedidos[0].system).toMatch(/P\d+ Marta · Gerente/);
      expect(pedidos[0].system).toMatch(/T1 Noite · 19:00 às 03:40 · pausa 22:00 às 23:00/);
      expect(pedidos[0].system).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
      expect(pedidos[0]).toMatchObject({ tenantId: T, recurso: 'escala', modelo: 'claude-haiku-5-5' });
      respostas = [fala({ regras: [regraIa({ tipo: 'nunca_juntas', pessoas: [lia, marta], o_que: 'folga', frase: 'a lia e a marta nunca folgam juntas' })] })];
      const r = await dizer('A Lia e a Marta nunca folgam juntas', { antes: [{ de: 'eu', texto: 'oi' }, { de: 'regem', texto: 'Entendi assim.' }], de: DE, ate: ATE });
      expect(r.propostas).toEqual([
        expect.objectContaining({ tipo: 'nunca_juntas', params: { pessoas: [gente.lia, gente.marta], quando: 'folga' }, resumo: 'Lia e Marta · nenhum dia de folga em comum', frase: 'a lia e a marta nunca folgam juntas', origem: 'conversa', jaVale: false }),
      ]);
      expect(pedidos[1].messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);
      expect(pedidos[1].system).toContain(DE);
      expect(await regras.regrasVivas(T, loja)).toEqual(antesDe);
      const a = auditoria.filter((x) => x.acao === 'conversou_sobre_a_escala').pop();
      expect(JSON.stringify(a)).not.toMatch(/nunca folgam|Marta/);
      expect(a.detalhe).toEqual({ modelo: 'claude-haiku-5-5', leituras: 1, propostas: 1, naoVirouRegra: 0 });
    });

    it('uma regra que não passou na conferência pede a segunda leitura, com o modelo maior, uma vez só', async () => {
      respostas = [fala({ regras: [regraIa({ tipo: 'nunca_juntas', pessoas: ['P1', 'P99'] })] }), fala({ regras: [regraIa({ tipo: 'folga_domingo_emenda', pessoas: ['todas'] })] })];
      const r = await dizer('domingo emenda com segunda');
      expect(pedidos.map((p) => p.modelo)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
      expect(r.propostas.map((p) => p.tipo)).toEqual(['folga_domingo_emenda']);
      // A segunda também não resolveu: aparece o motivo, e não há terceira.
      respostas = [fala({ regras: [regraIa({ tipo: 'nunca_juntas', pessoas: ['P1', 'P99'] })] }), fala({ regras: [regraIa({ tipo: 'nunca_juntas', pessoas: ['P1', 'P98'] })] })];
      const n = await dizer('a Lia nunca folga com a Joana');
      expect(pedidos).toHaveLength(4);
      expect(n.naoVirouRegra).toEqual([expect.objectContaining({ motivo: 'A pessoa citada não está no cadastro desta loja.' })]);
      // A segunda não veio: vale a primeira.
      respostas = [fala({ regras: [regraIa({ tipo: 'nunca_juntas', pessoas: ['P1', 'P99'] })] }), new FalhaDaIa('indisponivel', null)];
      expect((await dizer('a Lia nunca folga com a Joana')).naoVirouRegra).toHaveLength(1);
      // Cortada no meio, nas duas: não entendeu — e a mensagem conta (a IA foi paga).
      const usadas = await contagem();
      respostas = [{ ...fala(), __cru: { parou: 'max_tokens' } }, { ...fala(), __cru: { recusou: true } }];
      await expect(dizer('muita coisa')).rejects.toMatchObject(codigo('NAO_ENTENDEU'));
      expect(await contagem()).toBe(usadas + 1);
    });

    it('a falha da IA vira frase com a saída, sem o detalhe técnico', async () => {
      for (const [motivo, code, texto] of [
        ['sem_chave', 'IA_SEM_ACESSO', /ainda não tem IA ligada.*formulário/s],
        ['sem_credito', 'IA_SEM_ACESSO', /sem crédito/],
        ['teto_atingido', 'IA_SEM_ACESSO', /teto de gasto/],
        ['limite_por_minuto', 'IA_FORA', /Tente de novo/],
        ['pedido_invalido', 'IA_FORA', /Tente de novo/],
      ] as const) {
        respostas = [new FalhaDaIa(motivo, null, 400)];
        await expect(dizer('oi')).rejects.toMatchObject({ response: { code, message: expect.stringMatching(texto) } });
      }
      respostas = [new Error('connect ECONNREFUSED 10.0.0.1')];
      await expect(dizer('oi')).rejects.toMatchObject({ response: { code: 'IA_FORA', message: expect.not.stringContaining('ECONN') } });
    });

    it('o teto do dia é reservado antes da IA: 6 ao mesmo tempo com 2 vagas passam 2; no dia seguinte volta', async () => {
      await q(`update escala_conversa set mensagens = $2, dia = (clock_timestamp() at time zone 'America/Sao_Paulo')::date where unidade_id = $1`, [loja, MENSAGENS_POR_DIA - 2]);
      respostas = Array.from({ length: 6 }, () => fala());
      const r = await Promise.allSettled(Array.from({ length: 6 }, () => dizer('oi')));
      expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(2);
      for (const x of r) if (x.status === 'rejected') expect(x.reason).toMatchObject({ status: 409, ...codigo('LIMITE_DO_DIA') });
      expect(pedidos).toHaveLength(2);
      expect((await conversa.estado(paulo(), loja)).restam).toBe(0);
      await q(`update escala_conversa set dia = dia - 1 where unidade_id = $1`, [loja]);
      expect((await conversa.estado(paulo(), loja)).restam).toBe(MENSAGENS_POR_DIA);
      respostas = [fala()];
      expect((await dizer('oi')).restam).toBe(MENSAGENS_POR_DIA - 1);
    });

    it('o pedido é conferido campo a campo, e o da loja errada não chega à IA', async () => {
      const usadas = await contagem();
      await expect(dizer('  ')).rejects.toMatchObject(codigo('SEM_TEXTO'));
      await expect(dizer('x'.repeat(1501))).rejects.toMatchObject(codigo('TEXTO_LONGO'));
      await expect(dizer('oi', { modelo: 'claude-opus-5-5' })).rejects.toMatchObject(codigo('PEDIDO_INVALIDO'));
      await expect(dizer('oi', { antes: [{ de: 'sistema', texto: 'x' }] })).rejects.toMatchObject(codigo('PEDIDO_INVALIDO'));
      await expect(dizer('oi', { lojaId: lojaB })).rejects.toMatchObject(codigo('LOJA_MUDOU'));
      await expect(conversa.entender(paulo(), lojaFora, { lojaId: lojaFora, texto: 'oi' })).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      expect(pedidos).toHaveLength(0);
      expect(await contagem()).toBe(usadas);
    });

    it('"Está certo": guarda o conjunto de uma vez, repetir não duplica, e a trocada fica pausada', async () => {
      const novas = [
        { tipo: 'pausas', params: { funcaoIds: [funcoes.atendente, funcoes.auxiliar], maximo: 1 }, forca: 'obrigatoria', frase: 'só uma na pausa', origem: 'conversa' },
        { tipo: 'folga_domingo_emenda', params: { pessoas: 'todas' }, forca: 'preferencia', origem: 'sugestao' },
      ];
      const guardar = (corpo: Record<string, unknown>, quem: any = paulo()) => regras.guardarConjunto(quem, loja, { lojaId: loja, ...corpo });
      expect(await guardar({ regras: novas })).toMatchObject({ criadas: 2, jaValiam: 0, pausadas: 0 });
      expect(await guardar({ regras: novas })).toMatchObject({ criadas: 0, jaValiam: 2, pausadas: 0 });
      const da = async (tipo: string) => (await regras.regrasVivas(T, loja)).filter((r: any) => r.tipo === tipo);
      const [pausa] = await da('pausas');
      expect(pausa).toMatchObject({ origem: 'conversa', frase: 'só uma na pausa', situacao: 'valendo', criado_por_nome: 'Paulo' });
      expect((await da('folga_domingo_emenda'))[0].origem).toBe('sugestao');

      // Trocar: a antiga é pausada e a nova entra na mesma gravação. Com a versão velha, nada muda.
      const troca = [{ tipo: 'pausas', params: { funcaoIds: [funcoes.atendente, funcoes.auxiliar], maximo: 2 }, forca: 'obrigatoria', origem: 'conversa' }];
      await expect(guardar({ regras: troca, pausar: [{ id: pausa.id, versao: '1' }] })).rejects.toMatchObject(codigo('REGRA_MUDOU'));
      expect(await da('pausas')).toHaveLength(1);
      expect(await guardar({ regras: troca, pausar: [{ id: pausa.id, versao: String(pausa.versao) }] })).toMatchObject({ criadas: 1, pausadas: 1 });
      expect(await guardar({ regras: troca, pausar: [{ id: pausa.id, versao: String(pausa.versao) }] })).toMatchObject({ criadas: 0, jaValiam: 1, pausadas: 0 });
      expect((await da('pausas')).map((r: any) => [r.params.maximo, r.situacao])).toEqual([[1, 'pausada'], [2, 'valendo']]);

      // Uma ruim, nenhuma entra; e só o que a conversa manda.
      const total = (await regras.regrasVivas(T, loja)).length;
      await expect(guardar({ regras: [{ ...troca[0], params: { ...troca[0].params, maximo: 3 } }, { tipo: 'pausas', params: { funcaoIds: [randomUUID()], maximo: 1 }, origem: 'conversa' }] })).rejects.toMatchObject({ status: 400 });
      await expect(guardar({ regras: [{ ...troca[0], origem: 'formulario' }] })).rejects.toMatchObject({ status: 400 });
      await expect(guardar({ regras: [] })).rejects.toMatchObject({ status: 400 });
      await expect(regras.guardarConjunto(paulo(), loja, { lojaId: lojaB, regras: troca })).rejects.toMatchObject(codigo('LOJA_MUDOU'));
      // Quem cria mas não edita não pausa o que já vale.
      await expect(guardar({ regras: novas, pausar: [{ id: pausa.id, versao: '1' }] }, { ...gerson(), permissoes: { escalas: ['ver', 'criar'] } })).rejects.toMatchObject({ status: 403 });
      expect(await regras.regrasVivas(T, loja)).toHaveLength(total);
    });

    it('dois "Está certo" ao mesmo tempo guardam uma vez', async () => {
      const corpo = { lojaId: loja, regras: [{ tipo: 'folga_dias_proibidos', params: { pessoas: 'todas', dias: [2] }, forca: 'preferencia', origem: 'conversa' }] };
      const r = await Promise.all([regras.guardarConjunto(paulo(), loja, corpo), regras.guardarConjunto(paulo(), loja, corpo), regras.guardarConjunto(paulo(), loja, corpo)]);
      expect(r.map((x) => x.criadas).sort()).toEqual([0, 0, 1]);
    });

    it('sem IA na empresa a tela sabe antes; desligar corta na hora', async () => {
      temIa = false;
      expect(await conversa.estado(paulo(), loja)).toMatchObject({ ligada: true, temIa: false });
      await conversa.ligar(paulo(), loja, { lojaId: loja, ligada: false });
      await expect(dizer('oi')).rejects.toMatchObject(codigo('CONVERSA_DESLIGADA'));
    });
  });

  // E5: a escala pelo Mister — a leitura do período, quem cobre a falta, as regras pelo "Autorizar" e publicar pelo PIN, com as
  // propostas do Mister falsas (o que se confere aqui é o que vai a elas e o que a execução faz no banco). Uma semana longe das outras.
  describe('pelo Mister (E5)', () => {
    const W = (n: number) => d(70 + n); // a segunda-feira dez semanas depois de SEG
    const antesDaChave = process.env.MISTER_ESCALA;
    const gravadas: any[] = [];
    let semEscopo = false;
    let consulta: EscalaConsultaService;
    let mister: MisterEscalaService;
    let leitura: (system: string) => Record<string, unknown> = () => ({});
    const VER = { escalas: { ver: true } };
    const VER_E_CRIAR = { escalas: { ver: true, criar: true } };
    const escopo = (quem: 'paulo' | 'gerson', permissoes: Record<string, Record<string, boolean>> = {}) => ({
      tenantId: T,
      colaboradorId: gente[quem],
      empresa: 'teste montar escala',
      nome: quem === 'paulo' ? 'Paulo' : 'Gerson',
      nivel: quem === 'paulo' ? 'presidente' : 'gerente',
      lojas: [
        { id: loja, nome: 'Centro' },
        { id: lojaB, nome: 'Praia' },
      ],
      lojaUnica: false,
      presa: null,
      semLoja: false,
      permissoes,
      verValores: true,
    }) as any;
    const NA_LOJA = () => ({ atual: loja, nome: 'Centro' });
    const pedir = (nome: 'escala_do_periodo' | 'regras_da_escala' | 'montar_escala', en: Record<string, unknown>, quem: any = escopo('paulo'), onde: any = NA_LOJA()) => mister.atender(nome, quem, en, onde);
    const executar = (g: any, extra: Record<string, unknown> = {}) =>
      mister.executar({ id: randomUUID(), tenantId: T, procedimento: g.procedimento, nivel: g.nivel, parametros: g.parametros, autorizadaPor: gente.paulo, ...extra });

    beforeAll(async () => {
      process.env.MISTER_ESCALA = '1';
      // Segunda a sexta: Marta (gerente), Lia (atendente) e Rosa; a Dora de segunda a quinta e no sábado. O domingo fica sem ninguém.
      // A segunda seguinte fecha a semana de todas: depois do último turno de uma pessoa, o dia é "sem escala", não folga.
      for (const n of [0, 1, 2, 3, 4, 7]) for (const [p, posto] of [['marta', 'GE1'], ['lia', 'AT1'], ['rosa', 'AU1']] as const) await alocar(p, 70 + n, posto);
      for (const n of [0, 1, 2, 3, 5, 7]) await alocar('dora', 70 + n, 'AU2');
      const ia = {
        temAcesso: async () => true,
        pedir: async (_t: string, p: any) => ({ texto: JSON.stringify(leitura(p.system)), recusou: false, parou: 'end_turn' }),
      } as any;
      const conversa = new EscalaConversaService(db, regras, ia, registrar);
      consulta = new EscalaConsultaService(db, regras, svc);
      const ferramentas = { registrarEscala: () => undefined, escopoDaTela: async (_t: string, c: string) => (semEscopo ? null : escopo(c === gente.gerson ? 'gerson' : 'paulo', VER_E_CRIAR)) } as any;
      const propostas = {
        registrarEscala: () => undefined,
        gravarDaConversa: async (tenantId: string, lojaId: string, avisoId: string, procedimento: string, nivel: string, parametros: any, prazoMin: number) => {
          gravadas.push({ tenantId, lojaId, avisoId, procedimento, nivel, parametros: JSON.parse(JSON.stringify(parametros)), prazoMin });
          return { id: randomUUID(), venceEm: new Date(Date.now() + prazoMin * 60_000) };
        },
      } as any;
      mister = new MisterEscalaService(ferramentas, propostas, consulta, regras, conversa, svc);
    });
    afterAll(() => {
      if (antesDaChave === undefined) delete process.env.MISTER_ESCALA;
      else process.env.MISTER_ESCALA = antesDaChave;
    });

    it('o período: quem trabalha, quem folga e quanta gente falta (o mínimo da frente no fim de semana)', async () => {
      const p = await consulta.periodo(T, loja, W(0), W(6));
      expect(p.dias.map((x) => [x.trabalham.map((t) => t.nome), x.folgam, x.faltam])).toEqual([
        [['Dora', 'Lia', 'Marta', 'Rosa'], [], 0],
        [['Dora', 'Lia', 'Marta', 'Rosa'], [], 0],
        [['Dora', 'Lia', 'Marta', 'Rosa'], [], 0],
        [['Dora', 'Lia', 'Marta', 'Rosa'], [], 0],
        [['Lia', 'Marta', 'Rosa'], ['Dora'], 0],
        [['Dora'], ['Lia', 'Marta', 'Rosa'], 1],
        [[], ['Dora', 'Lia', 'Marta', 'Rosa'], 1],
      ]);
      expect(p.dias[0].trabalham[1]).toEqual({ nome: 'Lia', funcao: 'Atendente', horario: '19:00 às 03:40' });
      expect(p.dias[6].abaixoDoMinimo).toHaveLength(1);
      await expect(consulta.periodo(T, loja, W(0), W(45))).rejects.toMatchObject(codigo('PERIODO_LONGO'));
      await expect(consulta.periodo(T, lojaFora, W(0), W(6))).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
    });

    it('quem cobre: o da mesma função que já trabalha não pode; a intermitente é caminho; sem turno, não há o que cobrir', async () => {
      const seg = await consulta.quemCobre(T, loja, W(0), gente.lia);
      expect(seg.turnos).toHaveLength(1);
      expect(seg.turnos[0]).toMatchObject({ pessoa: 'Lia', naEscala: true, funcao: 'Atendente', horario: '19:00 às 03:40' });
      const op = (seg.turnos[0] as any).opcoes;
      expect(op).toMatchObject({ podem: [], intermitentes: ['Ivo'] });
      // Quem trabalha no dia não aparece como livre (o resto da empresa depende dos outros testes).
      expect(op.livresDeOutraFuncao.map((x: any) => x.nome)).toEqual(expect.not.arrayContaining(['Marta', 'Rosa', 'Dora']));
      // No sábado, a Rosa é da função da Dora e trabalhou de segunda a sexta: pode, mas o sábado tira a 2ª folga da semana dela — a
      // lei aceita com convenção ou acordo (aviso, não bloqueio), e o aviso vai junto para a IA dizer.
      const sab = (await consulta.quemCobre(T, loja, W(5), gente.dora)).turnos[0] as any;
      const rosa = sab.opcoes.podem.find((x: any) => x.nome === 'Rosa');
      expect(rosa?.avisos.join(' ')).toMatch(/2 folgas por semana/);
      expect((await consulta.quemCobre(T, loja, W(6), gente.lia)).turnos).toEqual([{ data: W(6), pessoa: 'Lia', naEscala: false }]);
    });

    it('a ferramenta: desligada, sem loja e sem perfil recusam; ler e quem cobre voltam montados pelo Regem', async () => {
      delete process.env.MISTER_ESCALA;
      expect(await pedir('escala_do_periodo', { de: W(0), ate: W(6) })).toEqual({ ok: false, dados: { erro: TEXTOS_DA_ESCALA.desligada } });
      process.env.MISTER_ESCALA = '1';
      expect(await pedir('escala_do_periodo', { de: W(0) }, escopo('paulo'), { atual: null, nome: '' })).toEqual({ ok: false, dados: { erro: TEXTOS_DA_ESCALA.qualLoja } });
      expect((await pedir('escala_do_periodo', { de: W(0) }, escopo('gerson'))).ok).toBe(false);
      expect((await pedir('escala_do_periodo', { de: W(0) }, escopo('gerson', VER))).ok).toBe(true);
      expect((await pedir('montar_escala', { acao: 'montar', de: W(14), ate: W(20) }, escopo('gerson', VER))).ok).toBe(false);
      expect((await pedir('regras_da_escala', { pedido: 'ninguém folga sexta' }, escopo('gerson', VER))).ok).toBe(false);

      const r = await pedir('escala_do_periodo', { de: W(0), ate: W(6), conferir: true });
      expect(r.ok).toBe(true);
      expect(r.dados).toMatchObject({ loja: 'Centro', faltaDeGente: { total: 2, emQuantosDias: 2 }, conferencia: expect.objectContaining({ lei: expect.anything() }) });
      expect((r.dados.dias as any[])[6].folgam).toEqual(['Dora', 'Lia', 'Marta', 'Rosa']);
      expect((await pedir('escala_do_periodo', { de: W(0), ate: W(60) })).dados.erro).toContain('45 dias');

      const c = await pedir('escala_do_periodo', { de: W(0), quem_faltou: 'lia' });
      expect((c.dados.turnos as any[])[0]).toMatchObject({ pessoa: 'Lia', turno: 'Atendente, 19:00 às 03:40', intermitentes: { quantos: 1 } });
      expect(c.abrir).toEqual([{ rotulo: 'Oferecer o turno', url: expect.stringMatching(/\/escala$/) }]);
      expect((await pedir('escala_do_periodo', { de: W(0), quem_faltou: 'Zuleica' })).dados.erro).toContain('Não achei');
      // A lista das regras: as que valem, e as da lei sempre.
      const lista = await pedir('regras_da_escala', {});
      expect((lista.dados.regras as string[]).length).toBeGreaterThan(0);
      expect(lista.dados.daLei).toBeDefined();
    });

    it('a regra dita vira o "Vou fazer" com o botão; guardar é só com o "Autorizar" de quem pediu, e repetir não duplica', async () => {
      leitura = (system) => {
        const cod = (nome: string) => new RegExp(`^(P\\d+) ${nome}`, 'm').exec(system)?.[1] ?? '?';
        const regra = { pessoas: [cod('Lia'), cod('Marta')], funcoes: [], turno: '', tipo_de_escala: '', dias: [], quantidade: 0, cobre: '', coberta: '', o_que: 'folga', de: '', ate: '', nome: '', forca: 'obrigatoria', vale_de: W(0), vale_ate: W(13), frase: 'a lia e a marta não folgam juntas', sugestao: false };
        return { resposta: 'Entendi assim.', pergunta: '', periodo: { de: '', ate: '' }, fora: [], deixa_de_valer: [], regras: [{ tipo: 'nunca_juntas', ...regra }] };
      };
      const antesDe = (await regras.regrasVivas(T, loja)).length;
      // A fala da pessoa vem do laço (`__origem`): a frase guardada sai só dela.
      const r = await pedir('regras_da_escala', { pedido: 'a Lia e a Marta não folgam juntas nessas duas semanas', __origem: { falas: ['a Lia e a Marta não folgam juntas nessas duas semanas'] } });
      expect(r.ok).toBe(true);
      expect(r.dados.oQueVouFazer).toMatch(/^Guardar na escala da Centro:\n• Lia e Marta/);
      expect(r.mensagens?.[0]).toMatchObject({ texto: expect.stringContaining('Autorizar'), botoes: expect.any(Array) });
      const g = gravadas.pop();
      expect(g).toMatchObject({ tenantId: T, lojaId: loja, procedimento: 'regras_da_escala', nivel: 'botao', prazoMin: 15, parametros: { colaboradorId: gente.paulo, nivel: 'presidente', loja } });
      expect(g.parametros.regras).toEqual([expect.objectContaining({ tipo: 'nunca_juntas', origem: 'conversa', valeDe: W(0), valeAte: W(13) })]);
      expect(await regras.regrasVivas(T, loja)).toHaveLength(antesDe); // nada guardado antes do "Autorizar"

      expect(await executar(g, { autorizadaPor: gente.gerson })).toEqual({ feita: false, texto: TEXTOS_DA_ESCALA.soDeQuemPediu });
      const feito = await executar(g);
      expect(feito).toEqual({ feita: true, texto: expect.stringMatching(/^feito: guardei 1 regra na escala da Centro\./) });
      const nova = (await regras.regrasVivas(T, loja)).filter((x: any) => x.tipo === 'nunca_juntas' && x.vale_de);
      expect(nova.map((x: any) => [x.origem, x.frase])).toEqual([['mister', 'a lia e a marta não folgam juntas']]);
      expect((await executar(g)).texto).toContain('isso já estava assim; nada mudou');
      semEscopo = true;
      expect(await executar(g)).toEqual({ feita: false, texto: TEXTOS_DA_ESCALA.acessoMudou });
      semEscopo = false;
    });

    it('montar pelo Mister: a prévia (nada muda na escala) e o link; publicar pede o PIN e grava de uma vez', async () => {
      expect((await pedir('montar_escala', { acao: 'montar', de: W(14), ate: W(20), pessoas_fora: ['Zuleica'] })).dados.erro).toContain('Não achei');
      const entram = (await svc.preparo(T, loja)).pessoas.map((x) => x.nome);
      expect(entram).toContain('Dora');
      const r = await pedir('montar_escala', { acao: 'montar', de: W(14), ate: W(20), pessoas_fora: ['dora'] });
      expect(r.ok).toBe(true);
      expect(r.dados).toMatchObject({ loja: 'Centro', situacao: 'prévia pronta (nada mudou na escala)', pessoas: entram.length - 1, mudancas: 'o período ainda não tinha escala' });
      expect(r.abrir?.[0]).toMatchObject({ rotulo: 'Ver a prévia', url: expect.stringMatching(/\/escala\/montar\?montagem=[0-9a-f-]{36}$/) });
      const doPeriodo = () => q(`select count(*)::int as n from escala_alocacao where tenant_id = $1 and unidade_id = $2 and deleted_at is null and data between $3 and $4`, [T, loja, W(14), W(20)]).then((x) => x[0].n);
      expect(await doPeriodo()).toBe(0);

      // Quem não montou não tem o que publicar.
      expect((await pedir('montar_escala', { acao: 'publicar' }, escopo('gerson', VER_E_CRIAR))).dados.erro).toBe(TEXTOS_DA_ESCALA.semMontagem);
      const pub = await pedir('montar_escala', { acao: 'publicar' });
      expect(pub.dados.oQueVouFazer).toMatch(/^Publicar a escala da Centro de /);
      expect(pub.proposta).toMatchObject({ procedimento: 'publicar_escala', nivel: 'pin', botoes: [] });
      const g = gravadas.pop();
      expect(g).toMatchObject({ procedimento: 'publicar_escala', nivel: 'pin', prazoMin: 30, parametros: { colaboradorId: gente.paulo, loja, montagemId: expect.any(String) } });

      expect(await executar({ ...g, nivel: 'botao' })).toEqual({ feita: false, texto: TEXTOS_DA_ESCALA.pedeOPin });
      delete process.env.MISTER_ESCALA;
      expect(await executar(g)).toEqual({ feita: false, texto: TEXTOS_DA_ESCALA.foiDesligada });
      process.env.MISTER_ESCALA = '1';
      expect(await doPeriodo()).toBe(0);
      const feito = await executar(g);
      expect(feito.feita).toBe(true);
      expect(feito.texto).toMatch(/^feito: a escala da Centro de .* está publicada, com \d+ turnos/);
      expect(await doPeriodo()).toBeGreaterThan(0);
      expect((await executar(g)).texto).toContain('já estava publicada');
      // Publicada, não há mais o que publicar.
      expect((await pedir('montar_escala', { acao: 'publicar' })).dados.erro).toBe(TEXTOS_DA_ESCALA.semMontagem);
    });
  });
});
