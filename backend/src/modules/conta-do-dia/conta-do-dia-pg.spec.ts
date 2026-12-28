import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Body, Controller, ForbiddenException, HttpCode, INestApplication, Module, NotFoundException, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../db/drizzle.module';
import { cifrar } from '../../common/cifra-segredo';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { inssDaConta, tabelaDoInss } from '../../common/inss-do-mes';
import { PONTO_SEM_RELOGIO, type CartaoDoDia, type PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ConvocacaoService } from '../convocacao/convocacao.service';
import { criarLinksDoTrabalhador } from '../convocacao/link-do-trabalhador';
import { diaComAno, diaCurto, horaNoFusoDaLoja } from '../convocacao/textos';
import { TrabalhadorPublicoController } from '../convocacao/trabalhador-publico.controller';
import { TrabalhadorPublicoService } from '../convocacao/trabalhador-publico.service';
import { ModuloService } from '../modulo/modulo.service';
import { jornadasDaPessoa } from '../ponto/jornadas';
import { PontoOficialLeituraService } from '../ponto-oficial/ponto-oficial-leitura.service';
import { ENVIO_DO_COMPROVANTE } from './arquivo-do-comprovante';
import { refazerConta } from './calculo-da-conta';
import { ContaDoDiaRotinaService } from './conta-do-dia-rotina.service';
import { ContaDoDiaService } from './conta-do-dia.service';
import { ContaDoTrabalhadorController } from './conta-do-trabalhador.controller';
import { ContaDoTrabalhadorService } from './conta-do-trabalhador.service';
import { PagamentoDaContaService } from './pagamento-da-conta.service';
import { statusDoRecibo } from './status-do-recibo';
import { ValeDoMesService } from './vale-do-mes.service';
import { ValeDoTurnoService } from './vale-do-turno.service';
import { mesPorExtenso, mesSeguinte } from './textos-do-vale-do-mes';
import { diasDeContratoNoMes } from '../../common/vale-transporte';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONTA DO DIA (contratação, frente 3, fase 8; mig 591) contra Postgres de verdade: a conta que nasce do turno que acabou e sai
// das marcações do ponto do Regem pelo dia da JORNADA (a mesma regra do espelho, `ponto/jornadas.ts`) ou do cartão da Secullum; a
// marcação que falta; "não li" que nunca vira "sem batida"; conferir, lançar o pagamento com o comprovante e o INSS pelo acumulado
// do mês (com a corrida de dois lançamentos forçada — V72, V111), a correção por outro lançamento, o recibo guardado; a página da
// pessoa (só as contas dela, a confirmação uma vez, o teto de dúvidas também em paralelo — V98); a multa do desmarcar; a
// "Trabalhada" nas convocações; o vale-transporte; e o imposto de renda, que só avisa.
//
// As tabelas só da nuvem entram como na `convocacao-pg.spec.ts`: cada cadeia só se falta a tabela (ERR-451), com a trava da empresa
// (ERR-377). Os dias são relativos a hoje (o dia da LOJA — V46); o pagamento é de agora, então a competência é a deste mês.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('conta-do-dia-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
/** O nome das conexões deste arquivo no banco (as corridas esperam pelas sessões presas atrás da conexão do teste — V72). */
const APP = `conta-do-dia-pg-${process.pid}`;
const ENDERECO = 'https://app.teste';
const SP = 'America/Sao_Paulo';
const PDF = Buffer.from('%PDF-1.4 comprovante de teste');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('foto de teste')]);
const LOJA = 'Burger da Praça · Centro';
const CPFS = ['52998224725', '11144477735', '12345678909'];

const tel = (n: number) => `(21) 99998-${String(n).padStart(4, '0')}`;
const num = (n: number) => `5521999980${String(n).padStart(3, '0')}`;
/** "2026-12-19T22:10" pela parede de São Paulo. */
const naParede = (d: Date) => d.toLocaleString('sv-SE', { timeZone: SP }).slice(0, 16).replace(' ', 'T');
const codigoNo = (texto: string): string => {
  const m = /\/t\/([A-Za-z0-9_-]{32})(?![A-Za-z0-9_-])/.exec(texto);
  if (!m) throw new Error('o texto não trouxe o link da página do trabalhador');
  return m[1];
};
const VENCEU = { message: 'Este link venceu.', vencido: true };

descrever('a conta do dia · Postgres', () => {
  let pool: Pool;
  let db: any;
  let app: INestApplication;
  let base = '';
  let contas: ContaDoDiaService;
  let pagamentos: PagamentoDaContaService;
  let vales: ValeDoTurnoService;
  let rotina: ContaDoDiaRotinaService;
  let conv: ConvocacaoService;
  const auditoria: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  const antesDoTeste = { app: process.env.APP_URL, chave: process.env.SEGREDOS_CHAVE };
  let lojaA = '';
  let lojaB = '';
  let lojaS = '';
  let lojaC = '';
  let funcaoId = '';
  let HOJE = '';
  const D = (n: number) => somarDias(HOJE, n);
  const gente: Record<string, string> = {};

  // ── O ponto oficial falso: a loja S é da Secullum; as outras, do ponto do Regem ──
  const cartoes = new Map<string, CartaoDoDia>();
  let naSecullum: { existe: boolean; lidoEm: Date | null } = { existe: true, lidoEm: new Date() };
  let pontoQuebrado = false;
  const ponto: PontoOficialLeitura = {
    ...PONTO_SEM_RELOGIO,
    fonteDoDia: async (_t, loja) => {
      if (pontoQuebrado) throw new Error('o ponto oficial não respondeu (teste)');
      return loja === lojaS ? 'secullum' : 'regem';
    },
    cartaoDoDia: async (_t, pessoa, dia) => cartoes.get(`${pessoa}|${dia}`) ?? { situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null },
    funcionarioNaSecullum: async () => naSecullum,
  };

  // ── O WhatsApp oficial da loja, falso ──
  const saidas: any[] = [];
  const modelosPedidos: string[] = [];
  let metaRecusa = false;
  const cloud: any = {
    enviarDocumentoComLink: async (tenantId: string, para: string, d: any) => {
      if (metaRecusa) throw new Error('a Meta recusou (teste)');
      const id = `wamid.f8.${randomUUID()}`;
      saidas.push({ tipo: 'documento', tenantId, para, ...d, id });
      return { id };
    },
    enviarInterno: async (tenantId: string, para: string, conteudo: any) => {
      const id = `wamid.f8.${randomUUID()}`;
      saidas.push({ tipo: 'interno', tenantId, para, conteudo, id });
      return { id };
    },
    enviarOpcoes: async () => ({ id: `wamid.f8.${randomUUID()}` }),
    garantirModeloUtilidade: async (_t: string, nome: string) => (modelosPedidos.push(nome), 'pendente'),
  };
  const registrar = {
    registrar: async (e: any) => void auditoria.push(e),
    registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
  } as any;

  const presidente = (t = T) => ({ tenantId: t, colaboradorId: randomUUID(), categoria: 'presidente', nome: 'Paulo Presidente', permissoes: {} }) as any;
  const gerente = (permissoes: Record<string, boolean> = { admissoes: true, ponto_gerencial: true }) =>
    ({ tenantId: T, colaboradorId: randomUUID(), categoria: 'gerente', nome: 'Paula Nunes', permissoes }) as any;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const existe = async (tabela: string) => (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [tabela]))[0].ok === true;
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
  const daTabela = (arq: string, tabela: string) =>
    readFileSync(MIG(arq), 'utf8')
      .replace(/--[^\n]*/g, '')
      .split(';')
      .map((s) => s.trim())
      .filter((s) => /^(create|alter)\b/i.test(s) && new RegExp(`\\b${tabela}\\b`).test(s) && !/\bcampanha\b/i.test(s));
  const erroDe = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    throw new Error('não recusou');
  };
  /** O corpo da recusa (a mensagem e o código). */
  const recusa = async (p: Promise<unknown>) => (await erroDe(p)).getResponse();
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

  // ── As pessoas, os turnos e as marcações ──
  let cpfs = 0;
  async function pessoa(
    nome: string,
    n: number,
    o: { sexo?: 'F' | 'M'; loja?: string; pix?: string | null; conferencia?: string | null; janela?: boolean; vt?: boolean; candidato?: string | null } = {},
  ): Promise<string> {
    const loja = o.loja ?? lojaA;
    const [{ id }] = await q(
      `insert into colaborador (tenant_id, nome, telefone, unidade_id, vinculo, status) values ($1, $2, $3, $4, 'intermitente', 'ativo') returning id::text as id`,
      [T, nome, tel(n), loja],
    );
    const pix = o.pix === undefined ? 'ana.lima@exemplo.com' : o.pix;
    await q(
      `insert into colaborador_dados_pessoais (colaborador_id, tenant_id, sexo, cpf, pix_tipo, pix_chave_cifrada) values ($1, $2, $3, $4, $5, $6)`,
      [id, T, o.sexo ?? 'F', CPFS[cpfs++] ?? null, pix ? 'email' : null, pix ? cifrar(pix) : null],
    );
    await q(
      `insert into admissao (tenant_id, unidade_id, colaborador_id, candidato_id, vinculo, funcao_id, funcao_nome, hora_dia_centavos,
                             hora_noite_centavos, pix_conferencia, vt_quer, vt_meios)
       values ($1, $2, $3, $4, 'intermitente', $5, 'Atendente de salão', 5000, 6000, $6, $7, '["ônibus"]'::jsonb)`,
      [T, loja, id, o.candidato ?? null, funcaoId, o.conferencia === undefined ? 'ok' : o.conferencia, o.vt ?? false],
    );
    if (o.janela)
      await q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values ($1, $2, 'entrada', 'oi', now() - interval '1 hour')`, [T, num(n)]);
    return String(id);
  }

  const turnos = new Map<string, string>();
  const setores = new Map<string, string>();
  let vagas = 0;
  /** Um turno convocado e aceito: a linha da Escala (com a pessoa, ou vaga) e a convocação com a cópia da jornada. */
  async function convocada(
    pessoaId: string,
    dia: string,
    ini: string,
    fim: string,
    o: { pausa?: [string, string]; loja?: string; naEscala?: boolean; situacao?: string; hora?: number | null } = {},
  ): Promise<string> {
    const loja = o.loja ?? lojaA;
    const alocacao = await naEscala(o.naEscala === false ? null : pessoaId, dia, ini, fim, loja, o.pausa);
    const [a] = await q(`select id::text as id from admissao where tenant_id = $1 and colaborador_id = $2`, [T, pessoaId]);
    const hora = o.hora === undefined ? 5000 : o.hora;
    const [{ id }] = await q(
      `insert into convocacao (tenant_id, unidade_id, escala_alocacao_id, colaborador_id, admissao_id, chave, data, hora_inicio, hora_fim, pausa_inicio,
                               pausa_fim, funcao_nome, hora_dia_centavos, hora_noite_centavos, situacao, convocada_em, respondida_em, respondida_por, envio)
       values ($1, $2, $3, $4, $5, gen_random_uuid(), $6, $7, $8, $9, $10, 'Atendente de salão', $11, $12, $13, $14, $15, 'pagina', 'enviado')
       returning id::text as id`,
      [
        T, loja, alocacao, pessoaId, a.id, dia, ini, fim, o.pausa?.[0] ?? null, o.pausa?.[1] ?? null, hora, hora === null ? null : 6000,
        o.situacao ?? 'aceita', `${somarDias(dia, -5)}T11:00:00-03:00`, `${somarDias(dia, -5)}T12:00:00-03:00`,
      ],
    );
    return String(id);
  }
  async function naEscala(pessoaId: string | null, dia: string, ini: string, fim: string, loja = lojaA, pausa?: [string, string]): Promise<string> {
    const k = `${loja}|${ini}|${fim}|${pausa?.join('-') ?? ''}`;
    if (!turnos.has(k))
      turnos.set(
        k,
        (
          await q(
            `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim, pausa_inicio, pausa_fim) values ($1, $2, $3, $4, $5, $6, $7) returning id::text as id`,
            [T, loja, `T ${ini}`, ini, fim, pausa?.[0] ?? null, pausa?.[1] ?? null],
          )
        )[0].id,
      );
    // Uma etiqueta por vaga (a da Escala é única no dia).
    const [{ id: etiqueta }] = await q(
      `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'AT', $5) returning id::text as id`,
      [T, loja, setores.get(loja), funcaoId, ++vagas],
    );
    const [{ id }] = await q(
      `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, $4, $5, $6) returning id::text as id`,
      [T, loja, dia, turnos.get(k), etiqueta, pessoaId],
    );
    return String(id);
  }
  let nsr = 0;
  const TIPO: Record<string, string> = { E: 'entrada', I: 'intervalo_inicio', V: 'intervalo_fim', S: 'saida' };
  /** As marcações do ponto do Regem: "E 10:00" no dia, "S 03:00+1" no dia seguinte. Devolve os ids, na ordem. */
  async function bater(pessoaId: string, dia: string, marcas: string[], o: { loja?: string | null } = {}): Promise<string[]> {
    const ids: string[] = [];
    for (const m of marcas) {
      const [t, h] = m.split(' ');
      const [hora, mais] = h.split('+');
      const [{ id }] = await q(
        `insert into ponto_marcacao (tenant_id, unidade_id, colaborador_id, nsr, tipo, marcado_em, origem) values ($1, $2, $3, $4, $5, $6, 'terminal') returning id::text as id`,
        [T, o.loja === undefined ? lojaA : o.loja, pessoaId, ++nsr, TIPO[t], `${somarDias(dia, Number(mais ?? 0))}T${hora}:12-03:00`],
      );
      ids.push(String(id));
    }
    return ids;
  }
  const desconsiderar = (pessoaId: string, dia: string, marcacaoId: string) =>
    q(`insert into ponto_ajuste (tenant_id, colaborador_id, data, tipo, marcacao_id, justificativa) values ($1, $2, $3, 'desconsideracao', $4, 'teste')`, [
      T, pessoaId, dia, marcacaoId,
    ]);

  // ── A rotina e as leituras ──
  /** Uma volta da rotina com todas as contas da empresa na vez. */
  const rodar = async (r = rotina) => {
    await q(`update conta_do_dia set proxima_leitura_em = now() where tenant_id = $1 and proxima_leitura_em is not null`, [T]);
    return r.umaVolta(T);
  };
  const contaDe = async (id: string) =>
    (
      await q(
        `select *, to_char(competencia_inss, 'YYYY-MM-DD') as competencia, to_char(pagar_ate, 'YYYY-MM-DD') as pagar,
                extract(epoch from proxima_leitura_em - now())::int as falta_s
           from conta_do_dia where convocacao_id = $1`,
        [id],
      )
    )[0];
  const eventosDe = async (id: string) =>
    (await q(`select e.tipo, e.detalhe from conta_do_dia_evento e join conta_do_dia c on c.id = e.conta_id where c.convocacao_id = $1 order by e.criado_em, e.id`, [id])) as {
      tipo: string;
      detalhe: string;
    }[];
  /** Os lançamentos, com o `pago_em` como instante (o Drizzle faz o driver devolver o timestamptz em texto). */
  const lancamentosDe = async (id: string) =>
    (await q(`select l.*, extract(epoch from l.pago_em) * 1000 as pago_ms from conta_do_dia_lancamento l join conta_do_dia c on c.id = l.conta_id where c.convocacao_id = $1 order by l.lancado_em, l.id`, [id])).map(
      ({ pago_ms, ...l }) => ({ ...l, pago_em: new Date(Number(pago_ms)) }),
    );

  const DIA: [string, string, string, string] = ['E 10:00', 'I 14:00', 'V 15:00', 'S 19:00'];
  const NOITE: [string, string, string, string] = ['E 19:00', 'I 21:00', 'V 22:00', 'S 03:00+1'];
  const deDia = (p: string, dia: string, o: any = {}) => convocada(p, dia, '10:00', '19:00', { pausa: ['14:00', '15:00'], ...o });
  const deNoite = (p: string, dia: string, o: any = {}) => convocada(p, dia, '19:00', '03:00', { pausa: ['21:00', '22:00'], ...o });

  /** Confere a conta pela versão que a gaveta mostrou. */
  async function conferir(id: string, loja = lojaA) {
    const v: any = await contas.ver(gerente(), loja, id);
    await contas.conferir(gerente(), loja, id, { versaoVista: v.versao });
    return v;
  }
  /** O formulário do pagamento de agora, com o que a gaveta e a prévia mostraram. */
  async function corpoDoPagamento(id: string, o: any = {}) {
    const v: any = await contas.ver(gerente(), lojaA, id);
    const pagoEm = o.pagoEm ?? naParede(new Date());
    const p: any = await contas.previa(gerente(), lojaA, id, { pagoEm });
    return { chave: randomUUID(), pagoEm, liquidoVistoCentavos: String(p.liquidoCentavos), versaoVista: v.versao, marcaDoMesVista: p.marcaDoMes, ...o };
  }
  const pagar = async (id: string, o: any = {}) => pagamentos.lancar(gerente(), lojaA, id, await corpoDoPagamento(id, o), { buffer: PDF });
  /** Uma conta do dia de 8 h, calculada, conferida e paga. */
  async function paga(p: string, dia: string): Promise<string> {
    const id = await deDia(p, dia);
    await bater(p, dia, DIA);
    await rodar();
    await conferir(id);
    await pagar(id);
    return id;
  }
  const codigoDa = async (pessoaId: string, loja: string | null = lojaA, t = T) =>
    (await criarLinksDoTrabalhador(db, { tenantId: t, unidadeId: loja, colaboradorIds: [pessoaId] })).get(pessoaId)!;
  const http = async (caminho: string, corpo?: unknown) => {
    const r = await fetch(`${base}/api/v1/${caminho}`, corpo === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    return { status: r.status, cache: r.headers.get('cache-control'), corpo: (await r.json()) as any };
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    process.env.APP_URL = ENDERECO;
    process.env.SEGREDOS_CHAVE = Buffer.alloc(32, 5).toString('base64'); // a chave de segredos do teste (nunca a real)
    pool = new Pool({ connectionString: URL_PG, application_name: APP });
    db = drizzle(pool, { schema });
    if (!(await existe('admissao')))
      for (const arq of [
        '389_vagas_e_candidatos.sql', '397_candidato_distancia.sql', '427_candidato_confirmacao.sql', '430_vaga_abertura.sql',
        '580_pre_entrevista.sql', '581_vaga_clt.sql', '576_colaborador_dados_pessoais.sql', '583_admissao.sql',
      ])
        await aplicar(arq);
    for (const arq of ['584_contrato.sql', '585_esocial.sql']) await aplicar(arq);
    if (!(await existe('secullum_loja_periodo'))) await aplicar('588_ponto_secullum.sql');
    for (const arq of ['589_turno_oferecido.sql', '590_convocacao.sql', '591_conta_do_dia.sql']) await aplicar(arq);
    // O entregador (frente 5): a convocação e a conta guardam a periculosidade; a convocação lê o cadastro e a pasta dele.
    if (!(await existe('entregador_perfil_pagamento')))
      for (const arq of ['202_entregador_pagamento.sql', '205_entregador_perfil_pagamento.sql', '207_entregador_fechamento_periodo.sql']) await aplicar(arq);
    await aplicar('594_entregador_motofrete.sql');
    await aplicar('600_vale_transporte_calculo.sql'); // o vale do turno e o % da loja na leitura da conta (mig 600)
    if (!(await existe('whatsapp_mensagem')))
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('215_whatsapp_mensagem.sql'), 'utf8'))));
    if (!(await existe('whatsapp_template')))
      for (const s of daTabela('227_whatsapp_template.sql', 'whatsapp_template')) await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(s)));
    if (!(await existe('robo_pausa'))) await aplicar('342_robo_pausa_e_config.sql');
    if (!(await existe('mister_aviso'))) await aplicar('419_mister_avisos.sql');
    // `edge_status` é da nuvem: no banco de loja do CI pode faltar, ou vir na forma mínima de outra spec.
    await repetirNaCorridaDeCatalogo(() =>
      pool.query(`create table if not exists edge_status (id uuid default gen_random_uuid(), tenant_id uuid, unidade_id uuid, recebido_em timestamptz not null default now());
                  alter table edge_status add column if not exists equipamento_id uuid`),
    );

    const modulos = new ModuloService(db, registrar);
    contas = new ContaDoDiaService(db, registrar, modulos, cloud, ponto);
    pagamentos = new PagamentoDaContaService(db, registrar, modulos, cloud);
    vales = new ValeDoTurnoService(db, registrar, modulos);
    rotina = new ContaDoDiaRotinaService(db, ponto);
    conv = new ConvocacaoService(db, registrar, modulos, {} as any, {} as any, cloud, ponto);

    await q(`insert into empresa (id, nome) values ($1, 'teste conta do dia'), ($2, 'outra empresa da conta do dia')`, [T, T2]);
    const loja = async (t: string, nome: string) => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id::text as id`, [t, nome]))[0].id;
    lojaA = await loja(T, 'Centro');
    lojaB = await loja(T, 'Praia');
    lojaS = await loja(T, 'Serra');
    lojaC = await loja(T2, 'Centro');
    [{ id: funcaoId }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Atendente de salão', 'execucao') returning id::text as id`, [T]);
    for (const l of [lojaA, lojaB, lojaS])
      setores.set(l, (await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Salão') returning id::text as id`, [T, l]))[0].id);
    await q(
      `insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo)
       values ($1, $2, 'contratacao', true), ($1, $3, 'contratacao', true), ($1, $4, 'contratacao', true), ($5, $6, 'contratacao', true)`,
      [T, lojaA, lojaB, lojaS, T2, lojaC],
    );
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, provedor, wa_cloud_phone_id) values ($1, null, $2, true, 'Burger da Praça', 'cloud', $3)`,
      [T, `f8-${randomUUID()}`, `f8-${randomUUID()}`],
    );
    HOJE = await dataDaLoja(db, T, lojaA);
    gente.ana = await pessoa('Ana Lima', 1, { janela: true });
    gente.igor = await pessoa('Igor Campos', 2, { sexo: 'M', pix: 'igor@exemplo.com' });

    /** A rota do comprovante com os MESMOS interceptadores da de verdade (o limite do multer, sem a guarda). */
    @Controller('teste')
    class PagamentoDoTeste {
      @Post('pagamento/:id')
      @HttpCode(200)
      @UseInterceptors(...ENVIO_DO_COMPROVANTE)
      lancar(@Param('id') id: string, @Body() corpo: any, @UploadedFile() arquivo?: any) {
        return pagamentos.lancar(gerente(), lojaA, id, corpo, arquivo);
      }
    }
    @Module({
      controllers: [TrabalhadorPublicoController, ContaDoTrabalhadorController, PagamentoDoTeste],
      providers: [TrabalhadorPublicoService, ContaDoTrabalhadorService, { provide: DRIZZLE, useValue: db }, { provide: AuditoriaService, useValue: registrar }],
    })
    class ModuloDoTeste {}
    app = await NestFactory.create(ModuloDoTeste, { logger: false });
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
  });

  afterAll(async () => {
    await app?.close();
    for (const [k, v] of [['APP_URL', antesDoTeste.app], ['SEGREDOS_CHAVE', antesDoTeste.chave]] as const)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of [
        'vale_transporte_do_turno', 'conta_do_dia', 'trabalhador_link', 'convocacao_evento', 'convocacao', 'escala_alocacao', 'etiqueta', 'turno', 'setor',
        'ponto_ajuste', 'ponto_marcacao', 'secullum_loja_periodo', 'secullum_cartao', 'secullum_cartao_lido', 'secullum_pessoa', 'secullum_loja', 'secullum_ligacao',
        'mister_aviso', 'edge_status', 'equipamento', 'admissao', 'candidato', 'colaborador_dados_pessoais', 'whatsapp_mensagem', 'whatsapp_template', 'cardapio_config',
        'colaborador', 'funcao', 'modulo_ativacao', 'contratacao_ajuste', 'unidade',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
    saidas.length = 0;
    modelosPedidos.length = 0;
    metaRecusa = false;
    pontoQuebrado = false;
    naSecullum = { existe: true, lidoEm: new Date() };
  });

  // ─────────────────────────────── a conta nasce e se calcula ───────────────────────────────

  describe('a conta sai das marcações do ponto', () => {
    it('1: o turno por vir não tem conta; o que acabou nasce pela rotina e, com as batidas do dia de 8 h, fica "para conferir" com R$ 557,41', async () => {
      const futura = await deDia(gente.ana, D(3));
      const acabou = await deDia(gente.ana, D(-2));
      await bater(gente.ana, D(-2), DIA);
      const v1 = await rotina.umaVolta(T);
      expect(v1).toEqual({ nascidas: 1, lidas: 1, gravadas: 1, falhas: 0 });
      expect(await contaDe(futura)).toBeUndefined();
      const c = await contaDe(acabou);
      expect(c).toMatchObject({
        tipo: 'turno', situacao: 'para_conferir', motivo_espera: null, fonte: 'regem', falta: null, avisos: [], min_dia: 480, min_noite: 0, min_extra_dia: 0,
        min_extra_noite: 0, hora_dia_centavos: 5000, hora_noite_centavos: 6000, horas_centavos: 40000, adicional_centavos: 0, extra_centavos: 0, dsr_centavos: 6667,
        ferias_centavos: 3889, terco_centavos: 1296, decimo_centavos: 3889, bruto_centavos: 55741, fgts_centavos: 4459, conferida_em: null, liquido_centavos: null,
      });
      expect(c.versao).toMatch(/^[0-9a-f]{64}$/);
      expect(c.marcacoes).toEqual([
        { tipo: 'entrada', local: `${D(-2)}T10:00` },
        { tipo: 'saida_intervalo', local: `${D(-2)}T14:00` },
        { tipo: 'volta', local: `${D(-2)}T15:00` },
        { tipo: 'saida', local: `${D(-2)}T19:00` },
      ]);
      expect(c.falta_s).toBeGreaterThan(14 * 60);
      expect(await eventosDe(acabou)).toEqual([{ tipo: 'calculada', detalhe: 'Conta feita pelas marcações do ponto' }]);
      // a volta seguinte não duplica, não regrava nada e remarca a próxima leitura
      expect(await rodar()).toEqual({ nascidas: 0, lidas: 1, gravadas: 0, falhas: 0 });
      const c2 = await contaDe(acabou);
      expect([c2.versao, c2.calculada_em]).toEqual([c.versao, c.calculada_em]);
      expect(await eventosDe(acabou)).toHaveLength(1);
    });

    it('2 e (d): a noite das 19h às 3h é um turno só (R$ 617,13), e o dia de cada marcação é o mesmo do espelho, só com a Escala', async () => {
      const noite = await deNoite(gente.ana, D(-4));
      await bater(gente.ana, D(-4), NOITE);
      await rodar();
      const c = await contaDe(noite);
      expect(c).toMatchObject({ situacao: 'para_conferir', min_dia: 120, min_noite: 300, bruto_centavos: 61713, fgts_centavos: 4937 });
      expect(c.marcacoes.map((m: any) => m.local)).toEqual([`${D(-4)}T19:00`, `${D(-4)}T21:00`, `${D(-4)}T22:00`, `${D(-3)}T03:00`]);
      // os casos 1 e 2 contra a regra do espelho (`jornadasDaPessoa`), chamada só com os turnos da Escala
      expect(await pelaEscala(gente.ana, D(-4))).toEqual(c.marcacoes.map((m: any) => m.local));
      const [dia] = await q(`select convocacao_id::text as id from conta_do_dia where colaborador_id = $1 and data = $2`, [gente.ana, D(-2)]);
      expect(await pelaEscala(gente.ana, D(-2))).toEqual((await contaDe(dia.id)).marcacoes.map((m: any) => m.local));
    });

    /** As marcações que o espelho do ponto põe no dia, pela mesma função, só com os turnos da Escala da pessoa. */
    async function pelaEscala(pessoaId: string, dia: string): Promise<string[]> {
      const marcas = await q(
        `select id::text as id, tipo, marcado_em as "marcadoEm", to_char(marcado_em at time zone '${SP}', 'YYYY-MM-DD') as "dataLocal",
                to_char(marcado_em at time zone '${SP}', 'YYYY-MM-DD"T"HH24:MI') as local
           from ponto_marcacao where colaborador_id = $1 order by marcado_em`,
        [pessoaId],
      );
      const escala = await q(
        `select to_char(ea.data, 'YYYY-MM-DD') as data, (ea.data + t.hora_inicio) at time zone '${SP}' as "inicioEm",
                (ea.data + t.hora_fim + case when t.hora_fim <= t.hora_inicio then interval '1 day' else interval '0' end) at time zone '${SP}' as "fimEm"
           from escala_alocacao ea join turno t on t.id = ea.turno_id where ea.colaborador_id = $1 and ea.deleted_at is null`,
        [pessoaId],
      );
      const { diaDe } = jornadasDaPessoa(marcas, escala);
      return marcas.filter((m) => diaDe.get(m.id) === dia).map((m) => m.local);
    }

    it('3: o Igor sem a saída: falta a saída; a marcação incluída vira "para conferir" na volta seguinte e também ao abrir a gaveta', async () => {
      const a = await deNoite(gente.igor, D(-4));
      const b = await deNoite(gente.igor, D(-8));
      await bater(gente.igor, D(-4), ['E 19:02', 'I 21:00', 'V 22:01']);
      await bater(gente.igor, D(-8), ['E 19:02', 'I 21:00', 'V 22:01']);
      await rodar();
      expect(await contaDe(a)).toMatchObject({ situacao: 'marcacao_faltando', falta: { tipo: 'saida', dia: D(-3) }, bruto_centavos: null });
      // a gaveta: o que falta, onde incluir, e o aviso do Mister só com a entrega que deu certo
      const g: any = await contas.ver(gerente(), lojaA, a);
      expect(g).toMatchObject({
        situacao: 'marcacao_faltando',
        rotulo: 'Marcação faltando',
        faltaNaLista: { rotulo: 'saída' },
        falta: { titulo: `Falta a saída de ${diaCurto(D(-3))}`, avisoDoMister: null, ondeIncluir: 'regem', podeAbrirPonto: true },
        parcelas: [],
        inss: null,
        recibo: null,
        formulario: null,
        rodape: { dica: `A conta espera a saída de ${diaCurto(D(-3))}.`, botoes: [{ id: 'abrir_ponto', rotulo: 'Abrir o Gerenciamento de ponto' }] },
      });
      expect(g.marcacoes).toEqual([
        { hora: '19h02', rotulo: 'entrada', dia: null },
        { hora: '21h00', rotulo: 'saída para o intervalo', dia: null },
        { hora: '22h01', rotulo: 'volta do intervalo', dia: null },
      ]);
      expect(((await contas.ver(gerente({ admissoes: true }), lojaA, a)) as any).falta.podeAbrirPonto).toBe(false);
      const aviso = (entregas: any[]) =>
        q(`insert into mister_aviso (tenant_id, unidade_id, tipo, chave, titulo, entregas, situacao) values ($1, $2, 'ponto_esquecido', $3, 'teste', $4, 'resolvido')`, [
          T, lojaA, `ponto:${lojaA}:${D(-4)}`, JSON.stringify(entregas),
        ]);
      const doMister = async () => ((await contas.ver(gerente(), lojaA, a)) as any).falta.avisoDoMister;
      await aviso([{ destino: 'gerente', ok: false }]);
      expect(await doMister()).toBeNull();
      await aviso([{ destino: 'tela', ok: true }]);
      expect(await doMister()).toBe('O aviso "Ponto esquecido" do Mister já saiu.');
      await aviso([{ destino: 'gerente', ok: true }]);
      expect(await doMister()).toBe('O aviso "Ponto esquecido" do Mister já foi ao gerente.');

      await bater(gente.igor, D(-4), ['S 03:00+1']);
      await rodar();
      expect(await contaDe(a)).toMatchObject({ situacao: 'para_conferir', falta: null, min_dia: 118 + 2, min_noite: 299 });
      await bater(gente.igor, D(-8), ['S 03:00+1']);
      expect(await contas.ver(gerente(), lojaA, b)).toMatchObject({ situacao: 'para_conferir', falta: null, fonte: 'regem' });
    });

    it('4: a desconsiderada e a de outra loja não contam; a sem loja conta; a hora que o turno passou entra como extra', async () => {
      const p = await pessoa('Bia Filtro', 3);
      const id = await deDia(p, D(-2));
      const ids = await bater(p, D(-2), ['E 10:00', 'I 14:00', 'V 15:00']);
      await bater(p, D(-2), ['S 19:30'], { loja: null });
      const [repetida] = await bater(p, D(-2), ['E 10:02']);
      await bater(p, D(-2), ['E 12:00'], { loja: lojaB });
      await rodar();
      // a entrada repetida, sem desconsiderar: fora de ordem
      expect(await contaDe(id)).toMatchObject({ situacao: 'marcacao_faltando', falta: { tipo: 'fora_de_ordem', dia: D(-2) } });
      await desconsiderar(p, D(-2), repetida);
      await rodar();
      const c = await contaDe(id);
      expect(c).toMatchObject({ situacao: 'para_conferir', min_dia: 510, min_extra_dia: 30, extra_centavos: 1250, bruto_centavos: 60968 });
      expect(c.avisos.map((a: any) => a.codigo)).toEqual(['alem_do_convocado', 'hora_extra']);
      expect(ids).toHaveLength(3);
    });

    it('(a) a saída 7 h depois do fim do turno entra na conta', async () => {
      const p = await pessoa('Téo Tarde', 4, { sexo: 'M' });
      const id = await convocada(p, D(-3), '10:00', '14:00');
      await bater(p, D(-3), ['E 10:00', 'S 21:00']);
      await rodar();
      expect(await contaDe(id)).toMatchObject({ situacao: 'para_conferir', min_dia: 660, min_noite: 0, min_extra_dia: 180 });
    });

    it('(b) a saída esquecida não puxa a entrada do dia seguinte', async () => {
      const p = await pessoa('Lia Esquece', 5);
      const a = await deDia(p, D(-3));
      const b = await deDia(p, D(-2));
      await bater(p, D(-3), ['E 10:00', 'I 14:00', 'V 15:00']);
      await bater(p, D(-2), DIA);
      await rodar();
      expect(await contaDe(a)).toMatchObject({ situacao: 'marcacao_faltando', falta: { tipo: 'saida', dia: D(-3) } });
      expect((await contaDe(a)).marcacoes).toHaveLength(3);
      expect(await contaDe(b)).toMatchObject({ situacao: 'para_conferir', bruto_centavos: 55741 });
    });

    it('(c) e (d): a noite das 19h às 3h e o turno das 14h no dia seguinte: cada marcação na sua conta, como no espelho', async () => {
      const p = await pessoa('Nina Dupla', 6);
      const a = await deNoite(p, D(-5));
      const b = await convocada(p, D(-4), '14:00', '22:00', { pausa: ['18:00', '19:00'] });
      await bater(p, D(-5), NOITE);
      await bater(p, D(-4), ['E 14:00', 'I 18:00', 'V 19:00', 'S 22:00']);
      await rodar();
      const [ca, cb] = [await contaDe(a), await contaDe(b)];
      expect(ca).toMatchObject({ situacao: 'para_conferir', min_dia: 120, min_noite: 300 });
      expect(cb).toMatchObject({ situacao: 'para_conferir', min_dia: 420, min_noite: 0 });
      expect(await pelaEscala(p, D(-5))).toEqual(ca.marcacoes.map((m: any) => m.local));
      expect(await pelaEscala(p, D(-4))).toEqual(cb.marcacoes.map((m: any) => m.local));
    });

    it('a vaga da convocação sem a pessoa na Escala: o turno convocado vale do mesmo jeito (quem chega antes da meia-noite)', async () => {
      const p = await pessoa('Olga Vaga', 7);
      const id = await convocada(p, D(-3), '00:00', '06:00', { naEscala: false });
      await bater(p, D(-4), ['E 23:55', 'S 06:00+1']);
      await rodar();
      const c = await contaDe(id);
      expect(c).toMatchObject({ situacao: 'para_conferir', min_dia: 60, min_noite: 300 });
      expect(c.marcacoes[0].local).toBe(`${D(-4)}T23:55`);
    });

    it('dois turnos da pessoa no mesmo dia: cada conta só com as marcações do seu', async () => {
      const p = await pessoa('Caio Dois', 8, { sexo: 'M' });
      const manha = await convocada(p, D(-3), '00:00', '04:00');
      const noite = await convocada(p, D(-3), '17:00', '21:00');
      await bater(p, D(-3), ['E 00:00', 'S 04:00', 'E 17:00', 'S 21:00']);
      await rodar();
      expect(await contaDe(manha)).toMatchObject({ situacao: 'para_conferir', min_dia: 0, min_noite: 240 });
      expect(await contaDe(noite)).toMatchObject({ situacao: 'para_conferir', min_dia: 240, min_noite: 0 });
    });

    it('o horário da Escala mudado depois do aceite: a linha da convocação não vira um 2º turno do dia e não leva as marcações', async () => {
      const p = await pessoa('Ivo Mudou', 40, { sexo: 'M' });
      const id = await convocada(p, D(-3), '10:00', '14:00');
      await q(
        `update escala_alocacao set hora_inicio_override = '17:00', hora_fim_override = '21:00' where id = (select escala_alocacao_id from convocacao where id = $1)`,
        [id],
      );
      await bater(p, D(-3), ['E 17:00', 'S 21:00']);
      await rodar();
      const c = await contaDe(id);
      expect(c).toMatchObject({ situacao: 'para_conferir', min_dia: 240, min_noite: 0 });
      expect(c.marcacoes.map((m: any) => m.local)).toEqual([`${D(-3)}T17:00`, `${D(-3)}T21:00`]);
    });

    it('a entrada e a saída no mesmo minuto: a conta de zero não se confere nem chega ao pagamento', async () => {
      const p = await pessoa('Zoé Minuto', 41);
      const id = await deDia(p, D(-3));
      await bater(p, D(-3), ['E 10:00', 'S 10:00']);
      await rodar();
      expect(await contaDe(id)).toMatchObject({ situacao: 'para_conferir', min_dia: 0, min_noite: 0, bruto_centavos: 0 });
      const v: any = await contas.ver(gerente(), lojaA, id);
      expect(await recusa(contas.conferir(gerente(), lojaA, id, { versaoVista: v.versao }))).toEqual({
        message: 'As marcações não somam nenhum minuto de trabalho: não há o que pagar. Confira a entrada e a saída no ponto.',
        code: 'CONTA_SEM_HORAS',
      });
      expect(await contaDe(id)).toMatchObject({ situacao: 'para_conferir', conferida_em: null });
    });

    it('quem faltou ao turno: relê a cada 15 minutos por 35 dias e, depois, uma vez por dia (a fila não cresce para sempre)', async () => {
      const p = await pessoa('Bia Faltou', 42);
      const faltou = await deDia(p, D(-2));
      const semHora = await deDia(p, D(-6), { hora: null });
      await rodar();
      expect(await contaDe(faltou)).toMatchObject({ situacao: 'marcacao_faltando', falta: { tipo: 'nenhuma' } });
      for (const id of [faltou, semHora]) expect((await contaDe(id)).falta_s).toBeLessThanOrEqual(15 * 60);
      for (const [dias, de, ate] of [[-35, 0, 15 * 60], [-36, 23 * 3600, 24 * 3600]]) {
        await q(`update conta_do_dia set data = $2 where convocacao_id = any($1::uuid[])`, [[faltou, semHora], D(dias)]);
        for (const id of [faltou, semHora]) {
          await refazerConta(db, ponto, T, id, { daRotina: true });
          const s = (await contaDe(id)).falta_s;
          expect(s).toBeGreaterThan(de);
          expect(s).toBeLessThanOrEqual(ate);
        }
      }
    });

    it('sem marcação nenhuma: falta a marcação (nunca zero hora); sem o valor da hora, espera; o ponto que não respondeu não desfaz o que já foi lido', async () => {
      const p = await pessoa('Rê Sem Batida', 9);
      const vazia = await deDia(p, D(-2));
      const semHora = await deDia(p, D(-6), { hora: null });
      await rodar();
      expect(await contaDe(vazia)).toMatchObject({ situacao: 'marcacao_faltando', falta: { tipo: 'nenhuma' }, bruto_centavos: null, min_dia: null });
      expect(await contaDe(semHora)).toMatchObject({ situacao: 'esperando_ponto', motivo_espera: 'sem_valor_da_hora' });
      await bater(p, D(-2), DIA);
      await rodar();
      pontoQuebrado = true;
      const nova = await deDia(p, D(-9));
      await bater(p, D(-9), DIA);
      await rodar();
      expect(await contaDe(vazia)).toMatchObject({ situacao: 'para_conferir', bruto_centavos: 55741 });
      expect(await contaDe(nova)).toMatchObject({ situacao: 'esperando_ponto', motivo_espera: 'nao_lido', fonte: null });
      expect((await contaDe(nova)).falta_s).toBeLessThanOrEqual(300);
    });

    it('5: o servidor da loja sem contato desde antes do fim do turno: espera (as marcações podem estar nele); com o contato, a conta sai', async () => {
      const p = await pessoa('Vera Servidor', 10, { loja: lojaB });
      const id = await deDia(p, D(-2), { loja: lojaB });
      await bater(p, D(-2), ['E 10:00', 'I 14:00'], { loja: lojaB });
      const [{ id: eq }] = await q(`insert into equipamento (tenant_id, unidade_id, tipo, nome, token) values ($1, $2, 'servidor_local', 'Servidor Praia', $3) returning id::text as id`, [
        T, lojaB, randomUUID(),
      ]);
      await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values ($1, $2, $3, $4)`, [eq, T, lojaB, `${D(-2)}T16:40:00-03:00`]);
      await rodar();
      expect(await contaDe(id)).toMatchObject({ situacao: 'esperando_ponto', motivo_espera: 'servidor_sem_contato' });
      const lista: any = await contas.listar(presidente(), lojaB, { periodo: D(-2).slice(0, 7) === HOJE.slice(0, 7) ? 'este_mes' : 'mes_passado' });
      expect(lista.linhas.find((l: any) => l.convocacaoId === id)).toMatchObject({
        detalhe: `Atendente de salão · o servidor da loja não manda o ponto desde ${diaCurto(D(-2))}, 16h40`,
        abrir: false,
        verConvocacao: true,
      });
      await q(`update edge_status set recebido_em = now() where equipamento_id = $1`, [eq]);
      await bater(p, D(-2), ['V 15:00', 'S 19:00'], { loja: lojaB });
      await rodar();
      expect(await contaDe(id)).toMatchObject({ situacao: 'para_conferir', bruto_centavos: 55741 });
      // o servidor revogado não segura a conta de ninguém
      await q(`update edge_status set recebido_em = now() - interval '60 days' where equipamento_id = $1`, [eq]);
      await q(`update equipamento set revogado_em = now() where id = $1`, [eq]);
      const outra = await deDia(p, D(-6), { loja: lojaB });
      await bater(p, D(-6), DIA, { loja: lojaB });
      await rodar();
      expect(await contaDe(outra)).toMatchObject({ situacao: 'para_conferir' });
    });

    it('a loja da Secullum: sem ler, espera; fora dela, o motivo; sem batida, falta a marcação (nunca pelas do Regem); lido, a conta, com as noturnas conferidas', async () => {
      const p = await pessoa('Sônia Secullum', 11, { loja: lojaS });
      const id = await deNoite(p, D(-3), { loja: lojaS });
      // marcações no ponto do Regem num dia que é da Secullum: nunca entram
      await bater(p, D(-3), NOITE, { loja: lojaS });
      await rodar();
      expect(await contaDe(id)).toMatchObject({ situacao: 'esperando_ponto', motivo_espera: 'nao_lido', fonte: 'secullum' });
      // o CPF fora da lista lida da Secullum (a Sônia precisa do CPF no cadastro)
      await q(`update colaborador_dados_pessoais set cpf = '98765432100' where colaborador_id = $1`, [p]);
      naSecullum = { existe: false, lidoEm: new Date() };
      await rodar();
      expect(await contaDe(id)).toMatchObject({ situacao: 'esperando_ponto', motivo_espera: 'fora_da_secullum' });
      const k = `${p}|${D(-3)}`;
      cartoes.set(k, { situacao: 'sem_batida', lidoEm: new Date(), batidas: [], horas: null });
      await rodar();
      expect(await contaDe(id)).toMatchObject({ situacao: 'marcacao_faltando', falta: { tipo: 'nenhuma' }, fonte: 'secullum' });
      const b = (tipo: any, dia: string, h: string) => ({ tipo, instante: `${dia}T${h}:00-03:00` });
      const batidas = [b('entrada', D(-3), '19:00'), b('saida_intervalo', D(-3), '21:00'), b('volta', D(-3), '22:00'), b('saida', D(-2), '03:00')];
      cartoes.set(k, { situacao: 'lido', lidoEm: new Date(), batidas, horas: null });
      await rodar();
      const c = await contaDe(id);
      expect(c).toMatchObject({ situacao: 'para_conferir', bruto_centavos: 61713, noturnas_secullum: null, avisos: [] });
      // o cálculo chega depois: 5 h de relógio ou 5 h 43 min pagas batem; 4 h não batem, e só avisa (a versão não muda)
      for (const noturnas of [300, 343]) {
        cartoes.set(k, { situacao: 'lido', lidoEm: new Date(), batidas, horas: { normais: 120, noturnas, extras: 0 } });
        await rodar();
        expect(await contaDe(id)).toMatchObject({ noturnas_secullum: noturnas, avisos: [], versao: c.versao });
      }
      cartoes.set(k, { situacao: 'lido', lidoEm: new Date(), batidas, horas: { normais: 120, noturnas: 240, extras: 0 } });
      await rodar();
      const d = await contaDe(id);
      expect(d).toMatchObject({ situacao: 'para_conferir', versao: c.versao, noturnas_secullum: 240 });
      expect(d.avisos).toEqual([
        {
          codigo: 'noturnas_nao_batem',
          texto: 'As horas da noite da Secullum (4 h) não batem com as batidas (5 h de relógio, 5 h 43 min pagas). Confira o cartão na Secullum.',
        },
      ]);
      // a gaveta da loja da Secullum: sem a frase do ponto do Regem
      const g: any = await contas.ver(presidente(), lojaS, id);
      expect(g.fonte).toBe('secullum');
      expect(g.horaNoturna.texto).not.toContain('O ponto de hoje');
    });

    it('6: o mês da troca, com a leitura de verdade do ponto oficial: antes da ligação, o Regem; do dia dela em diante, o cartão da Secullum', async () => {
      const p = await pessoa('Duda Troca', 12, { loja: lojaS });
      const CPF = '39053344705';
      await q(`update colaborador_dados_pessoais set cpf = $2 where colaborador_id = $1`, [p, CPF]);
      const DOC = '11222333000181';
      const banco = 880_000 + (process.pid % 10_000);
      await q(`insert into secullum_ligacao (tenant_id, estado, credencial_cifrada, banco_id, funcionarios_lidos_em) values ($1, 'ligado', 'v1:teste', $2, now())`, [T, banco]);
      await q(`insert into secullum_loja (tenant_id, unidade_id, usa_ponto_oficial, empresa_documento, tipo_relogio) values ($1, $2, true, $3, 'rep_c_1510')`, [T, lojaS, DOC]);
      await q(`insert into secullum_loja_periodo (tenant_id, unidade_id, de) values ($1, $2, $3)`, [T, lojaS, `${D(-12)}T09:00:00-03:00`]);
      await q(`insert into secullum_pessoa (tenant_id, banco_id, funcionario_id, nome, cpf, empresa_documento) values ($1, $2, 7, 'DUDA TROCA', $3, $4)`, [T, banco, CPF, DOC]);
      const antes = await deDia(p, D(-13), { loja: lojaS });
      const depois = await deNoite(p, D(-12), { loja: lojaS });
      const naoLida = await deDia(p, D(-10), { loja: lojaS });
      await bater(p, D(-13), DIA, { loja: lojaS });
      await bater(p, D(-10), DIA, { loja: lojaS });
      const celula = (campo: string, hora: string) => ({ campo, hora });
      await q(`insert into secullum_cartao (tenant_id, banco_id, funcionario_id, data, horas) values ($1, $2, 7, $3, $4)`, [
        T, banco, D(-12), JSON.stringify([celula('Entrada1', '19:00'), celula('Saida1', '21:00'), celula('Entrada2', '22:00'), celula('Saida2', '03:00')]),
      ]);
      await rodar(new ContaDoDiaRotinaService(db, new PontoOficialLeituraService(db)));
      expect(await contaDe(antes)).toMatchObject({ fonte: 'regem', situacao: 'para_conferir', bruto_centavos: 55741 });
      expect(await contaDe(depois)).toMatchObject({ fonte: 'secullum', situacao: 'para_conferir', bruto_centavos: 61713 });
      expect(await contaDe(naoLida)).toMatchObject({ fonte: 'secullum', situacao: 'esperando_ponto', motivo_espera: 'nao_lido' });
    });

    it('a falha de uma conta não para a volta nem fica na frente da fila: a próxima tentativa em 15 minutos (V84)', async () => {
      const p = await pessoa('Zeca Falha', 13, { sexo: 'M' });
      const boa = await deDia(p, D(-2));
      const ruim = await deDia(p, D(-4));
      await bater(p, D(-2), DIA);
      await bater(p, D(-4), DIA);
      // a falha vem de dentro da transação de UMA conta, depois de gravar: ela volta inteira
      const comFalha = new Proxy(db, {
        get: (alvo, nome) =>
          nome !== 'transaction'
            ? (alvo as any)[nome]
            : (fn: any) =>
                (alvo as any).transaction(async (tx: any) => {
                  const r = await fn(tx);
                  const [x] = (await tx.execute(sql`select 1 as n from conta_do_dia where convocacao_id = ${ruim}::uuid and situacao = 'para_conferir'`)).rows;
                  if (x) throw new Error('falha de teste na conta');
                  return r;
                }),
      });
      const r = await new ContaDoDiaRotinaService(comFalha, ponto).umaVolta(T);
      expect(r).toMatchObject({ nascidas: 2, lidas: 2, gravadas: 1, falhas: 1 });
      expect(await contaDe(boa)).toMatchObject({ situacao: 'para_conferir' });
      const c = await contaDe(ruim);
      expect(c).toMatchObject({ situacao: 'esperando_ponto', bruto_centavos: null });
      expect(c.falta_s).toBeGreaterThan(14 * 60);
      await rodar();
      expect(await contaDe(ruim)).toMatchObject({ situacao: 'para_conferir' });
    });
  });

  // ─────────────────────────────── a lista, conferir e pagar ───────────────────────────────

  it('quem lê e quem age: a supervisão, o gerente sem "Admissões", a outra loja, a outra empresa e o módulo desligado', async () => {
    const id = await deDia(await pessoa('Fábio Acesso', 14, { sexo: 'M' }), D(-2));
    await rodar();
    const ninguem = 'As contas do dia são do presidente ou do gerente com a permissão "Admissões". Quem muda o perfil é o presidente.';
    for (const quem of [{ ...gerente(), categoria: 'supervisao' }, { ...gerente(), categoria: 'execucao' }, gerente({ ponto_gerencial: true })])
      for (const f of [
        () => contas.listar(quem, lojaA, {}), () => contas.ver(quem, lojaA, id), () => contas.conferir(quem, lojaA, id, {}), () => contas.previa(quem, lojaA, id, {}),
        () => contas.responderDuvida(quem, lojaA, id, {}), () => pagamentos.lancar(quem, lojaA, id, {}), () => pagamentos.corrigir(quem, lojaA, id, {}),
        () => pagamentos.reenviar(quem, lojaA, id, {}), () => pagamentos.recibo(quem, lojaA, id), () => pagamentos.comprovante(quem, lojaA, id),
        () => vales.listar(quem, lojaA), () => vales.creditar(quem, lojaA, id, {}),
      ]) {
        const e = await erroDe(f());
        expect(e).toBeInstanceOf(ForbiddenException);
        expect(e.message).toBe(ninguem);
      }
    for (const [quem, loja] of [[gerente(), lojaB], [presidente(T2), lojaC], [presidente(T2), null]] as const) {
      const e = await erroDe(contas.ver(quem, loja, id));
      expect(e).toBeInstanceOf(NotFoundException);
      expect(e.message).toBe('Conta não encontrada.');
    }
    expect(await erroDe(contas.ver(gerente(), lojaA, 'abc'))).toBeInstanceOf(NotFoundException);
    expect(await erroDe(contas.ver(gerente(), lojaA, randomUUID()))).toBeInstanceOf(NotFoundException);
    // "Todas as lojas": a conta de qualquer loja com o módulo ligado
    expect(await contas.ver(presidente(), null, id)).toMatchObject({ convocacaoId: id });
    // a porta: campo de fora, 400
    expect(await recusa(contas.listar(gerente(), lojaA, { loja: 'x' }))).toEqual({ message: 'Campo que a tela não manda: "loja".', code: 'CORPO_INVALIDO' });
    expect((await recusa(contas.listar(gerente(), lojaA, { situacao: 'abc' }))).code).toBe('CORPO_INVALIDO');
    expect((await recusa(contas.conferir(gerente(), lojaA, id, { versaoVista: 'x' }))).code).toBe('CORPO_INVALIDO');
  });

  it('7: conferir a versão que a tela viu; a velha, 409; o 2º toque devolve a 1ª; a marcação que muda depois tira a conferência', async () => {
    const p = await pessoa('Gil Confere', 15, { sexo: 'M' });
    const id = await deDia(p, D(-2));
    const [entrada] = await bater(p, D(-2), DIA);
    await rodar();
    const v: any = await contas.ver(gerente(), lojaA, id);
    expect(v).toMatchObject({
      situacao: 'para_conferir', rotulo: 'Para conferir', pessoa: { nome: 'Gil Confere', sexo: 'M', primeiroNome: 'Gil' },
      turno: { dia: diaComAno(D(-2)), funcao: 'Atendente de salão · intermitente', convocacao: `10h às 19h, intervalo das 14h às 15h · aceita em ${diaCurto(D(-7))}` },
      resumoDasHoras: '8 h trabalhadas: das 10h às 14h e das 15h às 19h.', falta: null, conferida: null, formulario: null, pagamento: null,
      vale: { texto: 'O Gil não pediu o vale-transporte na admissão.' }, recibo: { previa: true }, rodape: { dica: 'Conferir não paga: libera o lançamento.' },
    });
    expect(v.custo).toEqual({ brutoMaisFgts: 'R$ 602,00', rotuloPorHora: 'Por hora contratada', porHora: 'R$ 75,25, 1,5 vez a hora de R$ 50,00' });
    expect(await recusa(contas.conferir(gerente(), lojaA, id, { versaoVista: 'a'.repeat(64) }))).toEqual({
      message: 'A conta mudou: as marcações foram refeitas. Abra de novo.',
      code: 'CONTA_MUDOU',
    });
    const c1 = await contas.conferir(gerente(), lojaA, id, { versaoVista: v.versao });
    expect(c1).toEqual({ situacao: 'conferida', conferidaEm: expect.any(String), conferidaPorNome: 'Paula Nunes' });
    expect(auditoria).toEqual([expect.objectContaining({ acao: 'conta_do_dia.conferir', detalhe: { convocacaoId: id, versao: v.versao, brutoCentavos: 55741 } })]);
    expect(await contas.conferir(presidente(), lojaA, id, { versaoVista: v.versao })).toEqual(c1);
    expect((await eventosDe(id)).map((e) => e.detalhe)).toEqual(['Conta feita pelas marcações do ponto', 'Conta conferida por Paula Nunes (gerente)']);
    const g: any = await contas.ver(gerente(), lojaA, id);
    expect(g.conferida.texto).toMatch(/^Por Paula Nunes, em .+\. Falta pagar o líquido de R\$ /);
    expect(g.formulario).toEqual({
      para: 'Gil Confere', chavePix: 'ana***@***.com, a chave do próprio Gil, da admissão', chaveAviso: null, valorCentavos: 55741 - 4181, valorTexto: 'R$ 515,60, o líquido',
    });

    // a entrada certa era 9h: a conta se refaz e volta a pedir a conferência
    await desconsiderar(p, D(-2), entrada);
    await bater(p, D(-2), ['E 09:00']);
    await rodar();
    expect(await contaDe(id)).toMatchObject({ situacao: 'para_conferir', min_dia: 540, conferida_em: null, conferida_por_nome: null, conferida_versao: null });
    expect((await eventosDe(id)).pop()).toEqual({ tipo: 'refeita', detalhe: 'A conta foi refeita: as marcações mudaram.' });
    expect(await recusa(contas.conferir(gerente(), lojaA, id, { versaoVista: v.versao }))).toMatchObject({ code: 'CONTA_MUDOU' });
    expect(await recusa(pagamentos.lancar(gerente(), lojaA, id, await corpoDoPagamento(id), { buffer: PDF }))).toEqual({
      message: 'Confira a conta antes de lançar o pagamento.',
      code: 'CONTA_SEM_CONFERIR',
    });
  });

  it('8: lançar — o INSS pelo acumulado (R$ 46,28 e depois R$ 41,81), o comprovante e o recibo guardados, o PDF com o botão nas 24 h e a mesma chave', async () => {
    const [noite] = await q(`select convocacao_id::text as id from conta_do_dia where colaborador_id = $1 and data = $2`, [gente.ana, D(-4)]);
    const [dia] = await q(`select convocacao_id::text as id from conta_do_dia where colaborador_id = $1 and data = $2`, [gente.ana, D(-2)]);
    await conferir(noite.id);
    await conferir(dia.id);
    auditoria.length = 0;
    const pagoEm = naParede(new Date());
    const corpo = await corpoDoPagamento(noite.id, { pagoEm });
    const r1 = await pagamentos.lancar(gerente(), lojaA, noite.id, corpo, { buffer: PDF });
    const mes = `${HOJE.slice(0, 7)}-01`;
    const t = tabelaDoInss(mes).tabela;
    const inss1 = inssDaConta({ brutoAntes: 0, retidoAntes: 0, bruto: 61713, tabela: t }).inss;
    if (t.ano === 2026) expect(inss1).toBe(4628);
    expect(r1).toMatchObject({ situacao: 'paga', valorCentavos: 61713 - inss1, repetido: false, recibo: { envio: 'enviado', motivo: null, waMe: null, enviadoEm: expect.any(String) } });
    expect(await contaDe(noite.id)).toMatchObject({
      situacao: 'paga', competencia: mes, tabela_inss: String(t.ano), bruto_mes_centavos: 61713, inss_mes_centavos: inss1, inss_retido_antes_centavos: 0,
      inss_centavos: inss1, liquido_centavos: 61713 - inss1, ir_a_confirmar: false,
    });
    const [l] = await lancamentosDe(noite.id);
    expect(l).toMatchObject({
      tipo: 'pagamento', valor_centavos: 61713 - inss1, chave_pix_mascarada: 'ana***@***.com', comprovante_mime: 'application/pdf', comprovante_bytes: PDF.length,
      comprovante_sha256: createHash('sha256').update(PDF).digest('hex'), recibo_arquivo: `recibo-${D(-4).slice(8, 10)}-${D(-4).slice(5, 7)}-${D(-4).slice(0, 4)}.pdf`,
      recibo_envio: 'enviado', lancado_por_nome: 'Paula Nunes',
    });
    expect(l.comprovante_cifrado).toMatch(/^v1:/);
    // nas 24 h: o PDF com o botão de link para a página da pessoa, como mensagem interna
    expect(saidas).toHaveLength(1);
    expect(saidas[0]).toMatchObject({
      tipo: 'documento', para: num(1), arquivo: l.recibo_arquivo, rotulo: 'Confirmar o recibo',
      texto: `Recibo do turno de ${diaCurto(D(-4))}: líquido de R$ 570,85, pago no Pix às ${horaNoFusoDaLoja(l.pago_em, SP)}. Confira as parcelas e confirme pelo link.`,
    });
    expect(createHash('sha256').update(saidas[0].pdf).digest('hex')).toBe(l.recibo_sha256);
    expect(codigoNo(saidas[0].url)).toHaveLength(32);
    // "Baixar": os mesmos bytes guardados; o comprovante, como entrou
    const pdf = await pagamentos.recibo(gerente(), lojaA, noite.id);
    expect(pdf).toMatchObject({ arquivo: l.recibo_arquivo, mime: 'application/pdf' });
    expect(createHash('sha256').update(pdf.bytes).digest('hex')).toBe(l.recibo_sha256);
    expect((await pagamentos.comprovante(gerente(), lojaA, noite.id)).bytes.equals(PDF)).toBe(true);
    expect(auditoria).toEqual([
      expect.objectContaining({ acao: 'conta_do_dia.pagar', detalhe: { convocacaoId: noite.id, valorCentavos: 61713 - inss1, competencia: mes, inssCentavos: inss1, valeDescontoCentavos: 0 } }),
    ]);
    expect(semSorteio(auditoria)).not.toMatch(/exemplo\.com|52998224725|99998/);

    // V149: a mesma chave com os mesmos dados devolve a 1ª, sem mandar de novo; outra hora ou outro arquivo, 409; outra chave, já paga
    const rep = await pagamentos.lancar(gerente(), lojaA, noite.id, corpo, { buffer: PDF });
    expect(rep).toMatchObject({ situacao: 'paga', repetido: true, valorCentavos: r1.valorCentavos, pagoEm: r1.pagoEm, recibo: { envio: 'enviado', waMe: null } });
    expect(saidas).toHaveLength(1);
    const outrosDados = { message: 'Este pagamento já foi lançado com outros dados.', code: 'CONTA_OUTROS_DADOS' };
    expect(await recusa(pagamentos.lancar(gerente(), lojaA, noite.id, corpo, { buffer: JPG }))).toEqual(outrosDados);
    expect(await recusa(pagamentos.lancar(gerente(), lojaA, noite.id, { ...corpo, pagoEm: naParede(new Date(Date.now() - 600_000)) }, { buffer: PDF }))).toEqual(outrosDados);
    expect(await recusa(pagamentos.lancar(gerente(), lojaA, noite.id, { ...corpo, chave: randomUUID() }, { buffer: PDF }))).toEqual({
      message: 'O pagamento desta conta já foi lançado.',
      code: 'CONTA_JA_PAGA',
    });

    // a 2ª conta do mês: o acumulado, e a prévia velha recusada com a nova no corpo
    const inss2 = inssDaConta({ brutoAntes: 61713, retidoAntes: inss1, bruto: 55741, tabela: t }).inss;
    if (t.ano === 2026) expect(inss2).toBe(4181);
    const c2 = await corpoDoPagamento(dia.id);
    const velha = await recusa(pagamentos.lancar(gerente(), lojaA, dia.id, { ...c2, marcaDoMesVista: corpo.marcaDoMesVista }, { buffer: PDF }));
    expect(velha).toMatchObject({ code: 'CONTA_INSS_MUDOU', previa: { inssCentavos: inss2, liquidoCentavos: 55741 - inss2, retidoAntesCentavos: inss1, marcaDoMes: c2.marcaDoMesVista } });
    expect(velha.message).toMatch(/^Outra conta da Ana em .+ foi lançada agora há pouco/);
    expect((await recusa(pagamentos.lancar(gerente(), lojaA, dia.id, { ...c2, liquidoVistoCentavos: '1' }, { buffer: PDF }))).code).toBe('CONTA_INSS_MUDOU');
    expect(await lancamentosDe(dia.id)).toEqual([]);
    // a chave de outra conta, 409
    expect(await recusa(pagamentos.lancar(gerente(), lojaA, dia.id, { ...c2, chave: corpo.chave }, { buffer: PDF }))).toEqual(outrosDados);
    const r2 = await pagamentos.lancar(gerente(), lojaA, dia.id, c2, { buffer: JPG });
    expect(r2.valorCentavos).toBe(55741 - inss2);
    const g: any = await contas.ver(gerente(), lojaA, dia.id);
    expect(g.inss.linhas).toEqual([
      { rotulo: `Bruto de ${g.inss.linhas[0].rotulo.split(' ')[2].replace(':', '')}: ${[D(-4), D(-2)].map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`).join(' + ')} (R$ 617,13 + R$ 557,41)`, valorCentavos: 117454 },
      { rotulo: 'INSS do mês pela tabela (7,5% até R$ 1.621,00)', valorCentavos: inss1 + inss2 },
      { rotulo: `Já retido em ${D(-4).slice(8, 10)}/${D(-4).slice(5, 7)}`, valorCentavos: -inss1 },
      { rotulo: 'INSS desta conta', valorCentavos: inss2 },
    ]);
    expect(g).toMatchObject({
      situacao: 'paga', formulario: null, recibo: { previa: false }, pagamento: { titulo: 'Pagamento lançado e recibo mandado', comprovante: { mime: 'image/jpeg', bytes: JPG.length } },
    });
    expect(g.pagamento.pagoEm).toBe(c2.pagoEm);
    expect(g.historico.map((h: any) => h.texto).slice(-2)).toEqual([
      expect.stringMatching(/^Pagamento lançado: R\$ 515,60 no Pix, pago às .+, com o comprovante$/),
      'Recibo em PDF mandado no WhatsApp da Ana',
    ]);
    // a 1ª conta, aberta depois: continua com o INSS de quando foi paga (sem a 2ª na soma)
    expect(((await contas.ver(gerente(), lojaA, noite.id)) as any).inss.linhas[0].rotulo).toContain('a 1ª convocação do mês');
  });

  it('8: as recusas do lançamento — o arquivo, a hora, a versão e a chave Pix — antes de gravar qualquer coisa', async () => {
    const p = await pessoa('Hélio Recusa', 16, { sexo: 'M', pix: null });
    const id = await deDia(p, D(-2));
    await bater(p, D(-2), DIA);
    await rodar();
    await conferir(id);
    const corpo = await corpoDoPagamento(id);
    const lancar = (o: any = {}, arq: any = { buffer: PDF }) => recusa(pagamentos.lancar(gerente(), lojaA, id, { ...corpo, ...o }, arq));
    expect(await lancar({}, null)).toEqual({ message: 'Anexe o comprovante do Pix (PDF ou foto).', code: 'CONTA_SEM_COMPROVANTE' });
    expect(await lancar({}, { buffer: Buffer.from('um texto qualquer') })).toEqual({
      message: 'O comprovante precisa ser PDF ou foto (JPG, PNG ou WebP).', code: 'CONTA_ARQUIVO_INVALIDO',
    });
    expect((await lancar({ pagoEm: 'ontem' })).message).toBe('Informe quando a loja pagou.');
    expect((await lancar({ pagoEm: '2026-02-31T10:00' })).message).toBe('Informe quando a loja pagou.');
    expect((await lancar({ pagoEm: naParede(new Date(Date.now() + 3_600_000)) })).message).toBe('A hora do pagamento está no futuro.');
    expect((await lancar({ pagoEm: `${D(-2)}T18:59` })).message).toBe('O pagamento não pode ser de antes do fim do turno.');
    // a prévia recusa a hora pelas mesmas regras, antes do diálogo
    const previa = (pagoEm: string) => recusa(contas.previa(gerente(), lojaA, id, { pagoEm }));
    expect((await previa(`${D(-2)}T18:59`)).message).toBe('O pagamento não pode ser de antes do fim do turno.');
    expect((await previa(naParede(new Date(Date.now() + 3_600_000)))).message).toBe('A hora do pagamento está no futuro.');
    expect((await previa('2026-02-31T10:00')).message).toBe('Informe quando a loja pagou.');
    expect(await lancar({ versaoVista: 'b'.repeat(64) })).toMatchObject({ code: 'CONTA_MUDOU' });
    expect(await lancar({ valorCentavos: '100' })).toEqual({ message: 'Campo que a tela não manda: "valorCentavos".', code: 'CORPO_INVALIDO' });
    // a chave Pix: sem ela, recusada na conferência, a que não abre; a não conferida só avisa no formulário
    expect(await lancar()).toEqual({ message: 'O Hélio não tem chave Pix na admissão. Peça a chave pelo link da admissão antes de lançar.', code: 'CONTA_SEM_CHAVE_PIX' });
    const pix = (v: string) => q(`update colaborador_dados_pessoais set pix_tipo = 'email', pix_chave_cifrada = $2 where colaborador_id = $1`, [p, v]);
    const conferida = (v: string | null) => q(`update admissao set pix_conferencia = $2 where colaborador_id = $1`, [p, v]);
    await pix('v1:naoabre');
    expect((await lancar()).message).toBe('Não deu para abrir a chave Pix guardada. Avise o suporte da DMS.');
    await pix(cifrar('helio@exemplo.com'));
    await conferida('recusado');
    expect((await lancar()).message).toBe('A chave Pix da admissão foi recusada na conferência: peça uma chave do CPF do Hélio.');
    await conferida(null);
    expect(((await contas.ver(gerente(), lojaA, id)) as any).formulario.chaveAviso).toBe('A chave ainda não foi conferida na admissão.');
    // o comprovante de mais de 5 MB, pela rota de verdade: o multer para no limite
    const form = new FormData();
    for (const [k, v] of Object.entries(corpo)) form.append(k, String(v));
    form.append('arquivo', new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'application/pdf' }), 'grande.pdf');
    const r = await fetch(`${base}/api/v1/teste/pagamento/${id}`, { method: 'POST', body: form });
    expect([r.status, await r.json()]).toEqual([
      413,
      { message: 'O arquivo passa de 5 MB. Mande o comprovante em PDF ou uma foto menor.', code: 'CONTA_ARQUIVO_GRANDE' },
    ]);
    expect(await lancamentosDe(id)).toEqual([]);
    expect((await contaDe(id)).situacao).toBe('conferida');
    // e pela mesma rota, com o formulário certo, o lançamento entra (fora das 24 h e sem o modelo: o wa.me e o pedido à Meta)
    const bom = new FormData();
    for (const [k, v] of Object.entries(corpo)) bom.append(k, String(v));
    bom.append('arquivo', new Blob([new Uint8Array(PDF)], { type: 'application/pdf' }), 'comprovante.pdf');
    const ok = await fetch(`${base}/api/v1/teste/pagamento/${id}`, { method: 'POST', body: bom });
    expect(ok.status).toBe(200);
    const lancado: any = await ok.json();
    expect(lancado.recibo).toMatchObject({ envio: 'fora_da_janela', enviadoEm: null, waMe: expect.stringMatching(/^https:\/\/wa\.me\/5521999980016\?text=/) });
    expect(lancado.recibo.motivo).toMatch(/^O recibo não saiu pelo WhatsApp da loja: o modelo da mensagem ainda espera a aprovação da Meta/);
    expect(modelosPedidos).toEqual(['recibo_do_dia']);
    expect((await eventosDe(id)).pop()?.tipo).toBe('recibo_nao_saiu');
    // a repetição de um recibo que não saiu traz um link novo no wa.me
    const rep = await pagamentos.lancar(gerente(), lojaA, id, corpo, { buffer: PDF });
    expect(rep).toMatchObject({ repetido: true, recibo: { envio: 'fora_da_janela' } });
    expect(codigoNo(decodeURIComponent(rep.recibo.waMe!))).not.toBe(codigoNo(decodeURIComponent(lancado.recibo.waMe)));
  });

  it('8: dois lançamentos da mesma pessoa no mesmo mês ao mesmo tempo: um entra; o outro espera a vez, vê o primeiro e pede o líquido de novo (V111)', async () => {
    const p = await pessoa('Caio Corrida', 17, { sexo: 'M' });
    const [a, b] = [await deDia(p, D(-2)), await deDia(p, D(-5))];
    await bater(p, D(-2), DIA);
    await bater(p, D(-5), DIA);
    await rodar();
    await conferir(a);
    await conferir(b);
    const [ca, cb] = [await corpoDoPagamento(a), await corpoDoPagamento(b)];
    const c = await pool.connect();
    let r: PromiseSettledResult<any>[] = [];
    try {
      await c.query('begin');
      await c.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`conta-inss:${T}:${p}:${HOJE.slice(0, 7)}-01`]);
      const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
      const dois = Promise.allSettled([
        pagamentos.lancar(gerente(), lojaA, a, ca, { buffer: PDF }),
        pagamentos.lancar(gerente(), lojaA, b, cb, { buffer: PDF }),
      ]);
      expect(await presasAtras(pid, 2)).toBe(true);
      await c.query('commit');
      r = await dois;
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const recusado = (r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.getResponse();
    expect(recusado.code).toBe('CONTA_INSS_MUDOU');
    const falta = r[0].status === 'fulfilled' ? b : a;
    const corpo = falta === a ? ca : cb;
    await pagamentos.lancar(gerente(), lojaA, falta, { ...corpo, liquidoVistoCentavos: String(recusado.previa.liquidoCentavos), marcaDoMesVista: recusado.previa.marcaDoMes }, { buffer: PDF });
    const [{ inss, n }] = await q(`select sum(inss_centavos)::int as inss, count(*)::int as n from conta_do_dia where colaborador_id = $1 and situacao = 'paga'`, [p]);
    // a soma dos dois é o INSS do mês inteiro (não duas vezes a 1ª faixa, arredondada em cada dia)
    expect([n, inss]).toEqual([2, inssDaConta({ brutoAntes: 0, retidoAntes: 0, bruto: 111482, tabela: tabelaDoInss(HOJE).tabela }).inss]);
  });

  it('9: o lançamento não se apaga nem muda; só o envio do recibo anda; a exclusão da empresa leva tudo', async () => {
    const id = await paga(await pessoa('Iara Prova', 18), D(-2));
    const [l] = await lancamentosDe(id);
    await expect(q(`delete from conta_do_dia_lancamento where id = $1`, [l.id])).rejects.toThrow('O lançamento do pagamento não se apaga: corrija com outro lançamento.');
    for (const s of [`valor_centavos = 1`, `pago_em = now()`, `comprovante_sha256 = repeat('0', 64)`, `recibo_cifrado = 'v1:x'`, `lancado_por_nome = 'x'`])
      await expect(q(`update conta_do_dia_lancamento set ${s} where id = $1`, [l.id])).rejects.toThrow('O lançamento do pagamento não muda');
    await q(`update conta_do_dia_lancamento set recibo_envio = 'falhou' where id = $1`, [l.id]);
    expect((await lancamentosDe(id))[0].recibo_envio).toBe('falhou');

    // a empresa inteira: a cascata passa pelo gatilho
    const T3 = randomUUID();
    await q(`insert into empresa (id, nome) values ($1, 'empresa a excluir')`, [T3]);
    const [{ id: loja }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id`, [T3]);
    const [{ id: pe }] = await q(`insert into colaborador (tenant_id, nome, unidade_id) values ($1, 'Pessoa', $2) returning id`, [T3, loja]);
    const [{ id: cv }] = await q(
      `insert into convocacao (tenant_id, unidade_id, colaborador_id, chave, data, hora_inicio, hora_fim, situacao) values ($1, $2, $3, gen_random_uuid(), $4, '10:00', '19:00', 'aceita') returning id`,
      [T3, loja, pe, D(-2)],
    );
    const [{ id: ct }] = await q(
      `insert into conta_do_dia (tenant_id, unidade_id, convocacao_id, colaborador_id, tipo, data, situacao) values ($1, $2, $3, $4, 'turno', $5, 'para_conferir') returning id`,
      [T3, loja, cv, pe, D(-2)],
    );
    const lanca = (tipo: string, corrige: string | null) =>
      q(
        `insert into conta_do_dia_lancamento (tenant_id, conta_id, tipo, chave, corrige_id, valor_centavos, pago_em, chave_pix_mascarada, comprovante_mime, comprovante_bytes,
                                              comprovante_sha256, comprovante_cifrado, motivo, recibo_arquivo, recibo_bytes, recibo_sha256, recibo_cifrado)
         values ($1, $2, $3, gen_random_uuid(), $4, 1, now(), 'x', 'application/pdf', 1, repeat('a', 64), 'v1:x', $5, 'r.pdf', 1, repeat('a', 64), 'v1:x') returning id`,
        [T3, ct, tipo, corrige, corrige ? 'teste' : null],
      );
    const [{ id: l1 }] = await lanca('pagamento', null);
    await lanca('correcao', l1);
    await q(`delete from empresa where id = $1`, [T3]);
    expect(await q(`select 1 from conta_do_dia_lancamento where tenant_id = $1`, [T3])).toEqual([]);
  });

  it('10: a correção — outra linha com a hora nova, o recibo de novo e o errado no histórico; o mês, o lançamento velho e nada a mudar são recusados', async () => {
    const p = await pessoa('Júlia Corrige', 19, { janela: true });
    const id = await paga(p, D(-2));
    const [l1] = await lancamentosDe(id);
    saidas.length = 0;
    auditoria.length = 0;
    // 20 minutos antes; nos primeiros minutos do mês isso cairia no mês anterior (recusado): aí, 2 minutos depois.
    const menos20 = naParede(new Date(l1.pago_em.getTime() - 20 * 60_000));
    const nova = menos20.slice(0, 7) === naParede(l1.pago_em).slice(0, 7) ? menos20 : naParede(new Date(l1.pago_em.getTime() + 2 * 60_000));
    const corpo = { chave: randomUUID(), lancamentoVistoId: l1.id, motivo: ' digitei a hora errada ', pagoEm: nova };
    const corrigir = (c: any, arq?: any) => pagamentos.corrigir(gerente(), lojaA, id, c, arq);
    expect(await recusa(corrigir({ ...corpo, pagoEm: undefined }))).toEqual({ message: 'Diga o que corrigir: a hora do pagamento ou o comprovante.', code: 'CONTA_NADA_A_CORRIGIR' });
    expect((await recusa(corrigir({ ...corpo, pagoEm: naParede(l1.pago_em) }))).code).toBe('CONTA_NADA_A_CORRIGIR');
    expect((await recusa(corrigir({ ...corpo, motivo: 'x' }))).code).toBe('CORPO_INVALIDO');
    expect(await recusa(corrigir({ ...corpo, lancamentoVistoId: randomUUID() }))).toEqual({ message: 'O lançamento mudou: abra de novo.', code: 'CONTA_LANCAMENTO_MUDOU' });
    const r = await corrigir(corpo);
    expect(r).toMatchObject({ situacao: 'paga', repetido: false, valorCentavos: l1.valor_centavos, recibo: { envio: 'enviado' } });
    const ls = await lancamentosDe(id);
    expect(ls).toHaveLength(2);
    expect(ls[0]).toEqual({ ...l1, updated_at: ls[0].updated_at });
    expect(ls[1]).toMatchObject({
      tipo: 'correcao', corrige_id: l1.id, motivo: 'digitei a hora errada', valor_centavos: l1.valor_centavos, comprovante_sha256: l1.comprovante_sha256, comprovante_cifrado: l1.comprovante_cifrado,
    });
    expect(naParede(ls[1].pago_em)).toBe(nova);
    expect(ls[1].recibo_sha256).not.toBe(l1.recibo_sha256);
    expect(saidas).toHaveLength(1);
    expect((await eventosDe(id)).find((e) => e.tipo === 'correcao')?.detalhe).toMatch(
      /^Lançamento corrigido por Paula Nunes: a hora do pagamento passou de .+ para .+\. Motivo: digitei a hora errada\.$/,
    );
    expect(auditoria.map((a) => [a.acao, a.detalhe])).toEqual([['conta_do_dia.corrigir', { convocacaoId: id, mudou: ['pagoEm'] }]]);
    // a mesma chave devolve a 1ª; com outro motivo, 409
    expect(await corrigir(corpo)).toMatchObject({ repetido: true });
    expect(await recusa(corrigir({ ...corpo, motivo: 'outro motivo' }))).toMatchObject({ code: 'CONTA_OUTROS_DADOS' });
    expect(await lancamentosDe(id)).toHaveLength(2);
    // o comprovante trocado, sem mexer na hora: parte do lançamento que vale agora
    const c3 = await corrigir({ chave: randomUUID(), lancamentoVistoId: ls[1].id, motivo: 'era outro arquivo' }, { buffer: JPG });
    expect(c3.repetido).toBe(false);
    expect((await pagamentos.comprovante(gerente(), lojaA, id)).mime).toBe('image/jpeg');
    expect((await pagamentos.recibo(gerente(), lojaA, id)).bytes.length).toBeGreaterThan(1000);
    expect(((await contas.ver(gerente(), lojaA, id)) as any).pagamento.pagoEm).toBe(nova);

    // o mês não muda: um turno de 35 dias atrás, pago agora, não vira pagamento do mês anterior
    const velho = await paga(p, D(-35));
    const [lv] = await lancamentosDe(velho);
    const e = await recusa(pagamentos.corrigir(gerente(), lojaA, velho, { chave: randomUUID(), lancamentoVistoId: lv.id, motivo: 'foi no outro mês', pagoEm: `${D(-34)}T12:00` }));
    expect(e).toMatchObject({ code: 'CONTA_OUTRO_MES' });
    expect(e.message).toMatch(/^A correção não muda o mês do pagamento: o INSS de .+ já foi retido por ele\./);
  });

  it('"Mandar de novo": o mesmo PDF, um por vez; a Meta que recusa e o "failed" que chega depois viram "não saiu"', async () => {
    const p = await pessoa('Kaio Reenvia', 20, { sexo: 'M', janela: true });
    const semPagar = await deDia(p, D(-5));
    await bater(p, D(-5), DIA);
    await rodar();
    expect(await recusa(pagamentos.reenviar(gerente(), lojaA, semPagar, {}))).toEqual({ message: 'O recibo sai quando o pagamento for lançado.', code: 'CONTA_SEM_PAGAMENTO' });
    const id = await paga(p, D(-2));
    const [l] = await lancamentosDe(id);
    saidas.length = 0;
    expect(await recusa(pagamentos.reenviar(gerente(), lojaA, id, { agora: true }))).toMatchObject({ code: 'CORPO_INVALIDO' });
    expect(await pagamentos.reenviar(gerente(), lojaA, id, {})).toMatchObject({ recibo: { envio: 'enviado', waMe: null } });
    expect(createHash('sha256').update(saidas[0].pdf).digest('hex')).toBe(l.recibo_sha256);
    // a vez reservada agora: o outro toque espera; a reserva velha (o processo caiu) libera
    await q(`update conta_do_dia_lancamento set recibo_envio = 'reservado', recibo_reservado_em = now() where id = $1`, [l.id]);
    expect(await recusa(pagamentos.reenviar(gerente(), lojaA, id, {}))).toEqual({ message: 'O recibo já está saindo. Espere um instante.', code: 'CONTA_RECIBO_SAINDO' });
    await q(`update conta_do_dia_lancamento set recibo_reservado_em = now() - interval '3 minutes' where id = $1`, [l.id]);
    expect(((await contas.ver(gerente(), lojaA, id)) as any).pagamento.texto).toContain('O envio do recibo ficou sem confirmação');
    metaRecusa = true;
    const r = await pagamentos.reenviar(gerente(), lojaA, id, {});
    expect(r.recibo).toMatchObject({ envio: 'falhou', motivo: 'O recibo não saiu pelo WhatsApp da loja: o WhatsApp da loja não respondeu. Mande pelo seu WhatsApp.', waMe: expect.stringContaining('wa.me') });
    metaRecusa = false;
    await pagamentos.reenviar(gerente(), lojaA, id, {});
    const [{ recibo_wamid: wamid }] = await lancamentosDe(id);
    const n = (await eventosDe(id)).length;
    await statusDoRecibo(db, wamid, 'failed');
    await statusDoRecibo(db, wamid, 'failed');
    expect((await lancamentosDe(id))[0].recibo_envio).toBe('falhou');
    expect((await eventosDe(id)).slice(n).map((e) => e.tipo)).toEqual(['recibo_nao_saiu']);
    const lista: any = await contas.listar(gerente(), lojaA, { busca: 'Kaio', situacao: 'paga', periodo: D(-2).slice(0, 7) === HOJE.slice(0, 7) ? 'este_mes' : 'mes_passado' });
    expect(lista.linhas.map((x: any) => x.rotulo)).toEqual(['Paga · recibo não saiu']);
  });

  // ─────────────────────────────── a página da pessoa ───────────────────────────────

  it('11: "Suas contas" — só as da pessoa do link; a conta, o recibo, a confirmação uma vez e a dúvida; o link de outra pessoa, 404', async () => {
    const p = await pessoa('Lara Página', 21, { janela: true });
    const id = await paga(p, D(-2));
    const conferindo = await deNoite(p, D(-6));
    await bater(p, D(-6), NOITE);
    const esperando = await deDia(p, D(2));
    await rodar();
    const codigo = await codigoDa(p);
    const raiz = `publico/trabalhador/${codigo}`;
    const pagina = await http(raiz);
    expect(pagina.status).toBe(200);
    const [l] = await lancamentosDe(id);
    const pagoDia = dataNoFusoDaLoja(l.pago_em, SP);
    expect(pagina.corpo.contas.map((c: any) => [c.id, c.texto])).toEqual([
      [id, `${diaCurto(D(-2))} · R$ 515,60 · pago em ${pagoDia.slice(8, 10)}/${pagoDia.slice(5, 7)}`],
      [conferindo, `${diaCurto(D(-6))} · a loja está conferindo`],
    ]);
    // a convocação com a conta sai da lista de cima; a do turno por vir fica
    expect(pagina.corpo.convocacoes.map((c: any) => c.id)).toEqual([esperando]);

    const conta = await http(`${raiz}/contas/${id}`);
    expect([conta.status, conta.cache]).toEqual([200, 'no-store']);
    expect(conta.corpo).toMatchObject({
      dia: diaCurto(D(-2)), situacao: 'paga', titulo: `Recibo de ${diaCurto(D(-2))}`, bruto: 55741, inss: 4181, liquido: 51560,
      pagoTexto: `pago no Pix às ${horaNoFusoDaLoja(l.pago_em, SP)}`, confirmadaEm: null, duvidas: [], podeConfirmar: true, podeDuvidar: true,
    });
    expect(conta.corpo.parcelas.parcelas.at(-1)).toEqual(['Líquido, no Pix', '515,60']);
    expect(semSorteio(conta.corpo)).not.toMatch(/exemplo\.com|5521999980|99998/);
    expect((await http(`${raiz}/contas/${conferindo}`)).corpo).toMatchObject({ situacao: 'conferindo', detalhe: 'O recibo aparece aqui quando a loja pagar.', bruto: null, parcelas: null, podeConfirmar: false, podeDuvidar: false });
    const pdf = await fetch(`${base}/api/v1/${raiz}/contas/${id}/recibo`);
    expect([pdf.status, pdf.headers.get('content-type'), pdf.headers.get('content-disposition'), pdf.headers.get('x-content-type-options')]).toEqual([
      200, 'application/pdf', `attachment; filename="${l.recibo_arquivo}"`, 'nosniff',
    ]);
    expect(createHash('sha256').update(Buffer.from(await pdf.arrayBuffer())).digest('hex')).toBe(l.recibo_sha256);

    // o link de outra pessoa, o de outra loja, o código errado e a conta que não existe: a mesma resposta
    const outra = await codigoDa(gente.igor);
    const daPraia = await codigoDa(p, lojaB);
    for (const c of [`publico/trabalhador/${outra}/contas/${id}`, `publico/trabalhador/${daPraia}/contas/${id}`, `publico/trabalhador/abc/contas/${id}`, `${raiz}/contas/${randomUUID()}`, `${raiz}/contas/abc`]) {
      expect(await http(c)).toMatchObject({ status: 404, corpo: VENCEU });
      expect(await http(`${c}/confirmar`, {})).toMatchObject({ status: 404, corpo: VENCEU });
      expect(await http(`${c}/duvida`, { texto: 'uma dúvida' })).toMatchObject({ status: 404, corpo: VENCEU });
    }
    expect((await contaDe(id)).situacao).toBe('paga');

    // a dúvida, a resposta pela loja e a confirmação
    auditoria.length = 0;
    expect((await http(`${raiz}/contas/${conferindo}/duvida`, { texto: 'cadê?' })).corpo).toMatchObject({ code: 'CONTA_SEM_RECIBO', message: 'O recibo ainda não saiu.' });
    expect((await http(`${raiz}/contas/${id}/duvida`, { texto: 'oi', mais: 1 })).status).toBe(400);
    expect((await http(`${raiz}/contas/${id}/duvida`, { texto: 'Por que o INSS de hoje é diferente do de sábado?' })).status).toBe(200);
    expect(auditoria).toEqual([expect.objectContaining({ acao: 'conta_do_dia.duvida', atorTipo: 'colaborador', origem: 'pagina', detalhe: { convocacaoId: id, letras: 48 } })]);
    const g: any = await contas.ver(gerente(), lojaA, id);
    expect(g).toMatchObject({ rotulo: 'Dúvida da Lara', duvidas: [{ texto: 'Por que o INSS de hoje é diferente do de sábado?', resposta: null }] });
    expect(g.historico.at(-1).texto).toBe('A Lara mandou uma dúvida, pelo link');
    expect(g.notaDoHistorico).toContain('A resposta vai pelo WhatsApp da loja');
    expect(await recusa(contas.responderDuvida(gerente(), lojaA, id, { duvidaVistaId: randomUUID(), texto: 'resposta' }))).toEqual({ message: 'Chegou outra dúvida: abra de novo.', code: 'CONTA_OUTRA_DUVIDA' });
    saidas.length = 0;
    auditoria.length = 0;
    const resposta = 'O INSS soma o mês inteiro.';
    expect(await contas.responderDuvida(gerente(), lojaA, id, { duvidaVistaId: g.duvidas[0].id, texto: resposta })).toEqual({ envio: 'enviado', motivo: null, waMe: null });
    expect(saidas).toEqual([expect.objectContaining({ tipo: 'interno', conteudo: { texto: `Sobre o recibo de ${diaCurto(D(-2))}: ${resposta}` } })]);
    expect(JSON.stringify(auditoria)).not.toContain('soma o mês');
    const g2: any = await contas.ver(gerente(), lojaA, id);
    expect(g2).toMatchObject({ rotulo: 'Paga', duvidas: [{ resposta: { texto: resposta, por: 'Paula Nunes' } }] });
    expect(g2.historico.slice(-2).map((h: any) => h.texto)).toEqual([`Resposta à dúvida, por Paula Nunes: ${resposta}`, 'A resposta foi ao WhatsApp da Lara']);
    expect(await recusa(contas.responderDuvida(gerente(), lojaA, id, { duvidaVistaId: g.duvidas[0].id, texto: resposta }))).toEqual({ message: 'Não há dúvida aberta nesta conta.', code: 'CONTA_SEM_DUVIDA' });

    expect((await http(`${raiz}/contas/${conferindo}/confirmar`, {})).corpo).toMatchObject({ code: 'CONTA_SEM_RECIBO' });
    expect((await http(`${raiz}/contas/${id}/confirmar`, { sim: true })).status).toBe(400);
    const c1 = await http(`${raiz}/contas/${id}/confirmar`, {});
    const em1 = (await contaDe(id)).recibo_confirmado_em;
    const c2 = await http(`${raiz}/contas/${id}/confirmar`, {});
    expect([c1.status, c1.corpo.repetida, c2.status, c2.corpo.repetida]).toEqual([200, false, 200, true]);
    expect((await contaDe(id)).recibo_confirmado_em).toEqual(em1);
    expect((await eventosDe(id)).filter((e) => e.tipo === 'recibo_confirmado')).toEqual([{ tipo: 'recibo_confirmado', detalhe: 'A Lara confirmou o recibo, pelo link' }]);
    expect((await http(`${raiz}/contas/${id}`)).corpo).toMatchObject({ situacao: 'confirmada', podeConfirmar: false, duvidas: [{ resposta }] });
  });

  it('11: o teto de 3 dúvidas por conta, também com quatro ao mesmo tempo (V98)', async () => {
    const p = await pessoa('Mara Dúvidas', 22);
    const id = await paga(p, D(-2));
    const codigo = await codigoDa(p);
    const c = await pool.connect();
    let r: Array<{ status: number; corpo: any }> = [];
    try {
      await c.query('begin');
      await c.query(`select id from conta_do_dia where convocacao_id = $1 for update`, [id]);
      const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
      const quatro = Promise.all([1, 2, 3, 4].map((n) => http(`publico/trabalhador/${codigo}/contas/${id}/duvida`, { texto: `dúvida ${n}` })));
      expect(await presasAtras(pid, 4)).toBe(true);
      await c.query('commit');
      r = await quatro;
    } finally {
      await c.query('rollback').catch(() => {});
      c.release();
    }
    expect(r.map((x) => x.status).sort()).toEqual([200, 200, 200, 409]);
    expect(r.find((x) => x.status === 409)!.corpo).toMatchObject({ message: 'Você já mandou 3 dúvidas sobre esta conta. A loja responde pelo WhatsApp.', code: 'CONTA_DUVIDAS_DEMAIS' });
    expect((await eventosDe(id)).filter((e) => e.tipo === 'duvida')).toHaveLength(3);
    expect((await http(`publico/trabalhador/${codigo}/contas/${id}`)).corpo.podeDuvidar).toBe(false);
  });

  // ─────────────────────────────── a multa, a "Trabalhada", a lista, o vale e o imposto ───────────────────────────────

  it('12: desmarcar sem justo motivo cria a multa conferida, para pagar em 30 dias; ela se paga pelo mesmo caminho, sem INSS e fora do INSS do mês', async () => {
    const p = await pessoa('Nádia Multa', 23);
    const id = await deNoite(p, D(4));
    const d: any = await conv.desmarcar(gerente(), lojaA, id, { motivo: 'movimento_menor', justoMotivo: false, situacaoVista: 'aceita' });
    expect(d).toMatchObject({ situacao: 'desmarcada', multaCentavos: 30857, contaDaMulta: true });
    expect(await contaDe(id)).toMatchObject({
      tipo: 'multa', situacao: 'conferida', multa_centavos: 30857, bruto_centavos: 30857, fgts_centavos: 0, pagar: D(30), conferida_por_nome: 'Paula Nunes', proxima_leitura_em: null, fonte: null,
    });
    expect(await eventosDe(id)).toEqual([
      { tipo: 'multa_registrada', detalhe: `Multa de 50% registrada por Paula Nunes ao desmarcar o turno: R$ 308,57, a pagar até ${diaCurto(D(30))}.` },
    ]);
    const g: any = await contas.ver(gerente(), lojaA, id);
    expect(g).toMatchObject({ tipo: 'multa', situacao: 'conferida', inss: null, vale: null, custo: null, horaNoturna: null, marcacoes: [], formulario: { valorCentavos: 30857 } });
    expect(g.parcelas.map((x: any) => [x.codigo, x.valorCentavos])).toEqual([['multa', 30857], ['liquido', 30857]]);
    expect(g.multa.texto).toContain('multa de R$ 308,57');
    const ontem = naParede(new Date(Date.now() - 86_400_000));
    expect((await recusa(pagamentos.lancar(gerente(), lojaA, id, { ...(await corpoDoPagamento(id)), pagoEm: ontem }, { buffer: PDF }))).message).toBe('O pagamento não pode ser de antes do desmarcar.');
    const r = await pagar(id);
    expect(r.valorCentavos).toBe(30857);
    expect(await contaDe(id)).toMatchObject({ situacao: 'paga', inss_centavos: 0, liquido_centavos: 30857, proxima_leitura_em: null });
    // a conta de um turno dela, depois: a multa não entra no bruto do mês
    const dia = await deDia(p, D(-2));
    await bater(p, D(-2), DIA);
    await rodar();
    expect(await contas.previa(gerente(), lojaA, dia, {})).toMatchObject({ contasAntes: [], brutoDoMesCentavos: 55741, inssCentavos: 4181 });
    // com justo motivo: sem multa, sem conta
    const outra = await deNoite(p, D(6));
    expect(await conv.desmarcar(gerente(), lojaA, outra, { motivo: 'loja_fecha', justoMotivo: true, situacaoVista: 'aceita' })).toMatchObject({ contaDaMulta: false });
    expect(await contaDe(outra)).toBeUndefined();
  });

  it('13: a convocação do turno trabalhado aparece como "Trabalhada", com a contagem, o filtro e "Ver a conta do dia"; sem batida nenhuma, continua aceita', async () => {
    const p = await pessoa('Ona Trabalhou', 24);
    const dias = [D(0), D(-1)].map((d) => d.slice(0, 7));
    const periodo = dias[1] === dias[0] ? 'este_mes' : 'mes_passado';
    const com = await convocada(p, D(-1), '06:00', '12:00');
    await bater(p, D(-1), ['E 06:00', 'S 12:00']);
    const sem = await convocada(await pessoa('Ona Faltou', 25), D(-1), '06:00', '12:00');
    await rodar();
    const l: any = await conv.listar(gerente(), lojaA, { periodo, busca: 'Ona' });
    expect(l.contagens).toMatchObject({ trabalhada: 1, aceita: 1 });
    expect(l.situacoes.at(-1)).toEqual({ id: 'trabalhada', rotulo: 'Trabalhadas' });
    const f: any = await conv.listar(gerente(), lojaA, { periodo, busca: 'Ona', situacao: 'trabalhada' });
    expect(f.linhas).toHaveLength(1);
    expect(f.linhas[0]).toMatchObject({
      id: com, situacao: 'trabalhada', rotulo: 'Trabalhada', verConta: true, podeDesmarcar: false,
      detalhe: `Atendente de salão · convocada ${diaCurto(D(-6))} · trabalhou; a conta está em Contas do dia`,
    });
    expect(await conv.ver(gerente(), lojaA, com)).toMatchObject({ situacao: 'trabalhada', desmarcar: null });
    expect(await conv.ver(gerente(), lojaA, sem)).toMatchObject({ situacao: 'aceita', verConta: false });
  });

  it('a lista: as contagens ignoram o filtro, a ordem é a da ação que a conta pede, o líquido é o da gaveta e a busca escapa o "%"', async () => {
    const p = await pessoa('Pilar Lista', 26, { janela: true });
    const semana = D(-1).slice(0, 7) === HOJE.slice(0, 7) ? 'este_mes' : 'mes_passado';
    const dia = D(-1);
    // quatro contas no mesmo dia, de quatro pessoas, uma em cada situação
    const outras = [await pessoa('Pilar Falta', 27), await pessoa('Pilar Confere', 28), await pessoa('Pilar Paga', 29)];
    const id = await convocada(p, dia, '06:00', '12:00');
    const [falta, confere, pagaId] = [await convocada(outras[0], dia, '06:00', '12:00'), await convocada(outras[1], dia, '06:00', '12:00'), await convocada(outras[2], dia, '06:00', '12:00')];
    for (const x of [p, outras[1], outras[2]]) await bater(x, dia, ['E 06:00', 'S 12:00']);
    await bater(outras[0], dia, ['E 06:00']);
    await rodar();
    await conferir(confere);
    await conferir(pagaId);
    await pagar(pagaId);
    const l: any = await contas.listar(gerente(), lojaA, { periodo: semana, busca: 'Pilar' });
    expect(l.linhas.map((x: any) => [x.convocacaoId, x.rotulo])).toEqual([
      [falta, 'Marcação faltando'],
      [id, 'Para conferir'],
      [confere, 'Conferida · falta pagar'],
      [pagaId, 'Paga · recibo não saiu'],
    ]);
    expect(l.contagens).toEqual({ esperando_ponto: 0, marcacao_faltando: 1, para_conferir: 1, conferida: 1, paga: 1, recibo_confirmado: 0 });
    expect(l.total).toBe(4);
    const g: any = await contas.ver(gerente(), lojaA, id);
    expect(l.linhas[1]).toMatchObject({
      titulo: `Pilar Lista · ${diaComAno(dia)} · 6h às 12h`, abrir: true, verConvocacao: false, duvidaAberta: false,
      detalhe: `Atendente de salão · dia de 6 h · bruto ${g.recibo.linhas.parcelas.find((x: any) => x[0] === 'Bruto')[1].replace(/^/, 'R$ ')} · líquido ${g.recibo.linhas.parcelas.at(-1)[1].replace(/^/, 'R$ ')}`,
    });
    const so: any = await contas.listar(gerente(), lojaA, { periodo: semana, busca: 'pilar', situacao: 'conferida' });
    expect(so.linhas.map((x: any) => x.convocacaoId)).toEqual([confere]);
    expect(so.contagens).toEqual(l.contagens);
    expect(await contas.listar(gerente(), lojaA, { periodo: semana, busca: '%' })).toMatchObject({ total: 0, linhas: [], vazio: { titulo: 'Nenhuma conta neste período' } });
    // o turno por vir, sem conta ainda: "Esperando o ponto", com a convocação
    const futura = await convocada(p, D(0), '22:00', '23:00');
    if ((await contaDe(futura)) === undefined) {
      const hoje: any = await contas.listar(gerente(), lojaA, { busca: 'Pilar Lista', situacao: 'esperando_ponto' });
      expect(hoje.linhas.map((x: any) => [x.convocacaoId, x.abrir, x.verConvocacao])).toEqual([[futura, false, true]]);
      expect(hoje.linhas[0].detalhe).toBe(`Atendente de salão · convocação aceita em ${diaCurto(D(-5))} · a conta sai das marcações do ponto`);
    }
    // a loja B e a outra empresa não veem
    expect((await contas.listar(presidente(), lojaB, { periodo: semana, busca: 'Pilar' })).total).toBe(0);
    expect((await contas.listar(presidente(T2), null, { periodo: semana })).total).toBe(0);
  });

  it('14: o vale do turno — a estimativa da ficha, marcado uma vez, sem pedido (409) e sem o valor na ficha (a loja informa)', async () => {
    const candidato = async (n: number, ida: number | null, volta: number | null) =>
      (
        await q(
          `insert into candidato (tenant_id, unidade_id, protocolo, situacao, nome, nascimento, telefone, tipo_vaga, experiencia, estuda, grau_estudo, escola, cursos_situacao,
                                  trabalhando, comeca, consentimento_em, consentimento_versao, expurgo_em, valor_ida, valor_volta)
           values ($1, $2, $3, 'contratado', 'Candidato de teste', '2000-01-01', $4, 'horista', 'sim', false, 'medio', 'x', 'nunca', false, 'ja', now(), 'v1', $5, $6, $7) returning id::text as id`,
          [T, lojaA, `VT-${n}`, num(n), D(90), ida, volta],
        )
      )[0].id as string;
    const igor = await pessoa('Igor Vale', 30, { sexo: 'M', vt: true, candidato: await candidato(30, 5, 5) });
    const semValor = await pessoa('Rita Vale', 31, { vt: true, candidato: await candidato(31, null, null) });
    const naoPediu = await pessoa('Sara Sem Vale', 32);
    const a = await convocada(igor, D(5), '11:00', '19:00');
    const noite = await deNoite(igor, D(6));
    const b = await convocada(semValor, D(5), '11:00', '19:00');
    const c = await convocada(naoPediu, D(5), '11:00', '19:00');
    const longe = await convocada(igor, D(9), '11:00', '19:00');
    const meus = (l: any) => l.aCreditar.filter((x: any) => [a, noite, b, c, longe].includes(x.convocacaoId));
    const l: any = await vales.listar(gerente(), lojaA);
    expect(meus(l).map((x: any) => [x.convocacaoId, x.valorCentavos, x.descricao])).toEqual([
      ...[[a, 1000, 'ida e volta de ônibus'], [b, null, 'ida e volta de ônibus']].sort((x, y) => (String(x[0]) < String(y[0]) ? -1 : 1)),
      [noite, 500, 'a ida de ônibus'],
    ]);
    expect(l.aCreditar.find((x: any) => x.convocacaoId === a)).toEqual({
      convocacaoId: a, nome: 'Igor Vale', sexo: 'M', dia: diaCurto(D(5)), horario: '11h às 19h', valorCentavos: 1000, descricao: 'ida e volta de ônibus', ate: diaCurto(D(4)),
      texto: `Igor Vale · ${diaCurto(D(5))}, 11h às 19h · R$ 10,00 estimado (ida e volta de ônibus, pela declaração de vale da admissão). Crédito no cartão de transporte até ${diaCurto(D(4))}, nunca no Pix.`,
    });
    const r1 = await vales.creditar(gerente(), lojaA, a, {});
    expect(r1).toEqual({ creditadoEm: expect.any(String), creditadoPorNome: 'Paula Nunes', valorCentavos: 1000, descricao: 'ida e volta de ônibus', estimado: true, repetido: false });
    expect(auditoria).toEqual([expect.objectContaining({ acao: 'vale_transporte.creditar', detalhe: { convocacaoId: a, valorCentavos: 1000, estimado: true } })]);
    expect(await vales.creditar(presidente(), lojaA, a, { valorCentavos: 500 })).toEqual({ ...r1, repetido: true });
    expect((await recusa(vales.creditar(gerente(), lojaA, c, {}))).message).toBe('A Sara não pediu o vale-transporte na admissão.');
    expect((await recusa(vales.creditar(gerente(), lojaA, b, {}))).message).toBe('Informe o valor creditado.');
    expect((await recusa(vales.creditar(gerente(), lojaA, b, { valorCentavos: 20001 }))).code).toBe('CORPO_INVALIDO');
    expect(await vales.creditar(gerente(), lojaA, b, { valorCentavos: 940 })).toMatchObject({ valorCentavos: 940, estimado: false, repetido: false });
    expect((await erroDe(vales.creditar(gerente(), lojaB, a, {}))).message).toBe('Convocação não encontrada.');
    const l2: any = await vales.listar(gerente(), lojaA);
    expect(meus(l2).map((x: any) => x.convocacaoId)).toEqual([noite]);
    expect(l2.creditados.find((x: any) => x.convocacaoId === a).texto).toMatch(
      new RegExp(`^Igor Vale · ${diaCurto(D(5)).replace('.', '\\.')} · R\\$ 10,00 no cartão de transporte, marcado por Paula Nunes em .+\\.$`),
    );
    await q(`update convocacao set situacao = 'desmarcada' where id = $1`, [noite]);
    expect((await recusa(vales.creditar(gerente(), lojaA, noite, {}))).message).toBe('Esta convocação não está aceita.');
  });

  it('16: o desconto do vale (mig 600) — 6% das horas até o vale, igual na gaveta, na prévia, no recibo e na lista; congelado no pagamento; o vale que muda no meio é 409', async () => {
    const vera = await pessoa('Vera Vale', 33, { vt: true });
    const dia = D(-2);
    const id = await deDia(vera, dia);
    await bater(vera, dia, DIA);
    await rodar();
    const daGaveta = (g: any, codigo: string) => g.parcelas.find((x: any) => x.codigo === codigo);
    // sem o vale marcado: a linha diz por quê, e o líquido é o de antes (bruto − INSS)
    const g0: any = await contas.ver(gerente(), lojaA, id);
    expect(daGaveta(g0, 'vale')).toMatchObject({ valorCentavos: null, conta: 'nenhum vale creditado para este turno' });
    const bruto = daGaveta(g0, 'bruto').valorCentavos;
    const inss = daGaveta(g0, 'inss').valorCentavos;
    expect(daGaveta(g0, 'liquido').valorCentavos).toBe(bruto - inss);
    // o vale de R$ 10,00: os 6% das 8 h × R$ 50,00 (R$ 24,00) passam dele, e ele sai inteiro
    await vales.creditar(gerente(), lojaA, id, { valorCentavos: 1000 });
    const g1: any = await contas.ver(gerente(), lojaA, id);
    expect(daGaveta(g1, 'vale')).toMatchObject({
      valorCentavos: 1000,
      sinal: '-',
      conta: '6% de R$ 400,00 (as horas, sem os adicionais), até o vale de R$ 10,00',
    });
    expect(daGaveta(g1, 'liquido').valorCentavos).toBe(bruto - inss - 1000);
    expect(g1.vale.nota).toContain('Desconto de R$ 10,00, o vale inteiro: 6% das horas (R$ 400,00, sem os adicionais) dão R$ 24,00');
    expect(g1.recibo.linhas.parcelas).toContainEqual(['Vale-transporte (6% das horas, até o vale de R$ 10,00)', '−10,00']);
    await conferir(id);
    const corpo = await corpoDoPagamento(id);
    expect(Number(corpo.liquidoVistoCentavos)).toBe(bruto - inss - 1000);
    // o vale corrigido para R$ 30,00 depois da prévia: o lançamento recusa e traz a prévia nova (o desconto vira os R$ 24,00)
    await q(`update vale_transporte_do_turno set valor_centavos = 3000 where convocacao_id = $1`, [id]);
    const mudou = await recusa(pagamentos.lancar(gerente(), lojaA, id, corpo, { buffer: PDF }));
    expect(mudou).toMatchObject({ code: 'CONTA_VALE_MUDOU', previa: { liquidoCentavos: bruto - inss - 2400, vale: { valeCentavos: 3000, percentual: 6, baseCentavos: 40000, descontoCentavos: 2400 } } });
    expect(await contaDe(id)).toMatchObject({ situacao: 'conferida' });
    await pagamentos.lancar(gerente(), lojaA, id, { ...corpo, liquidoVistoCentavos: String(mudou.previa.liquidoCentavos) }, { buffer: PDF });
    expect(await contaDe(id)).toMatchObject({ situacao: 'paga', vale_centavos: 3000, vale_desconto_pct: 6, vale_desconto_centavos: 2400, liquido_centavos: bruto - inss - 2400 });
    // paga, não muda mais: nem o vale nem o percentual da loja mexem no que foi pago
    await q(`update vale_transporte_do_turno set valor_centavos = 500 where convocacao_id = $1`, [id]);
    await q(
      `insert into contratacao_ajuste (tenant_id, unidade_id, vale_desconto_pct) values ($1, $2, 4)
       on conflict (tenant_id, unidade_id) do update set vale_desconto_pct = 4`,
      [T, lojaA],
    );
    const paga: any = await contas.ver(gerente(), lojaA, id);
    expect(daGaveta(paga, 'vale')).toMatchObject({ valorCentavos: 2400, conta: '6% de R$ 400,00 (as horas, sem os adicionais), até o vale de R$ 30,00' });
    expect(daGaveta(paga, 'liquido').valorCentavos).toBe(bruto - inss - 2400);
    // a convenção da loja em 4%: a conta seguinte desconta 4% das horas (R$ 16,00), igual na gaveta e na lista
    const ivo = await pessoa('Ivo Vale', 34, { sexo: 'M', vt: true });
    const outra = await deDia(ivo, dia);
    await vales.creditar(gerente(), lojaA, outra, { valorCentavos: 3000 });
    await bater(ivo, dia, DIA);
    await rodar();
    const g4: any = await contas.ver(gerente(), lojaA, outra);
    expect(daGaveta(g4, 'vale')).toMatchObject({ valorCentavos: 1600, conta: '4% de R$ 400,00 (as horas, sem os adicionais), até o vale de R$ 30,00' });
    const periodo = dia.slice(0, 7) === HOJE.slice(0, 7) ? 'este_mes' : 'mes_passado';
    const l: any = await contas.listar(gerente(), lojaA, { periodo, busca: 'Ivo Vale' });
    expect(l.linhas.find((x: any) => x.convocacaoId === outra).detalhe).toContain(`líquido ${g4.recibo.linhas.parcelas.at(-1)[1].replace(/^/, 'R$ ')}`);
    await q(`update contratacao_ajuste set vale_desconto_pct = 6 where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
  });

  it('17: o vale do mês de quem é CLT (mig 600) — os dias da Escala, as faltas do mês anterior, o salário proporcional, o valor do dia da loja e quem fica de fora', async () => {
    const valeDoMes = new ValeDoMesService(db, registrar as any, new ModuloService(db, registrar as any));
    const M = mesSeguinte(HOJE.slice(0, 7));
    const ANTES = HOJE.slice(0, 7);
    const naData = (mes: string, dia: number) => `${mes}-${String(dia).padStart(2, '0')}`;
    const candidatoComFicha = async (n: number, ida: number | null, volta: number | null) =>
      (
        await q(
          `insert into candidato (tenant_id, unidade_id, protocolo, situacao, nome, nascimento, telefone, tipo_vaga, experiencia, estuda, grau_estudo, escola, cursos_situacao,
                                  trabalhando, comeca, consentimento_em, consentimento_versao, expurgo_em, valor_ida, valor_volta)
           values ($1, $2, $3, 'contratado', 'Candidato CLT', '2000-01-01', $4, 'fixa', 'sim', false, 'medio', 'x', 'nunca', false, 'ja', now(), 'v1', $5, $6, $7) returning id::text as id`,
          [T, lojaA, `VM-${n}`, num(n), D(90), ida, volta],
        )
      )[0].id as string;
    /** Uma admissão CLT pronta (ou noutra situação), com o pedido de vale. */
    async function clt(nome: string, n: number, o: { vinculo?: string; salario: number; inicio?: string | null; vt?: boolean; situacao?: string; loja?: string; candidato?: string | null }) {
      const loja = o.loja ?? lojaA;
      const [{ id }] = await q(
        `insert into colaborador (tenant_id, nome, telefone, unidade_id, vinculo, status) values ($1, $2, $3, $4, 'clt', 'ativo') returning id::text as id`,
        [T, nome, tel(n), loja],
      );
      await q(`insert into colaborador_dados_pessoais (colaborador_id, tenant_id, sexo) values ($1, $2, 'F')`, [id, T]);
      const situacao = o.situacao ?? 'pronta';
      const [{ id: adm }] = await q(
        `insert into admissao (tenant_id, unidade_id, colaborador_id, candidato_id, vinculo, funcao_id, funcao_nome, salario_mes_centavos, situacao, pronta_em,
                               vt_quer, vt_meios, data_inicio)
         values ($1, $2, $3, $4, $5, $6, 'Atendente de salão', $7, $8, $9, $10, '["ônibus"]'::jsonb, $11) returning id::text as id`,
        [T, loja, id, o.candidato ?? null, o.vinculo ?? 'clt_12x36', funcaoId, o.salario, situacao, situacao === 'pronta' ? new Date() : null, o.vt ?? true, o.inicio ?? null],
      );
      return { pessoa: String(id), admissao: String(adm) };
    }
    // Joana, 12x36 desde antes: 15 plantões em M, 1 falta (e 1 presença) no mês de antes; o valor do dia pela ficha (R$ 5,50 + R$ 5,50)
    const joana = await clt('Joana Mês', 40, { salario: 190000, inicio: `${ANTES}-01`, candidato: await candidatoComFicha(40, 5.5, 5.5) });
    for (let d = 1; d <= 15; d++) await naEscala(joana.pessoa, naData(M, d), '07:00', '19:00');
    const falta = await naEscala(joana.pessoa, naData(ANTES, 3), '07:00', '19:00');
    await q(`update escala_alocacao set presenca = 'falta_injustificada' where id = $1`, [falta]);
    const veio = await naEscala(joana.pessoa, naData(ANTES, 5), '07:00', '19:00');
    await q(`update escala_alocacao set presenca = 'presente' where id = $1`, [veio]);
    // uma linha apagada e uma de outro status não contam
    const apagada = await naEscala(joana.pessoa, naData(M, 20), '07:00', '19:00');
    await q(`update escala_alocacao set deleted_at = now() where id = $1`, [apagada]);
    // Bruno, 5x2, começa no dia 14 de M: o dia 10 (antes do início) não conta; o salário é proporcional; sem a ficha, sem o valor do dia. No dia
    // 14, os 6% passam do vale também em fevereiro, de 28 dias (ERR-2070).
    const bruno = await clt('Bruno Mês', 41, { vinculo: 'clt_5x2', salario: 200000, inicio: naData(M, 14) });
    for (const d of [10, 16, 17, 18, 19, 20, 23, 24]) await naEscala(bruno.pessoa, naData(M, d), '09:00', '17:00');
    // de fora: sem o pedido do vale, em andamento, intermitente, começa depois do mês e a outra loja (lida pela loja A)
    await clt('Carla Sem Vale', 42, { salario: 190000, vt: false });
    await clt('Eva Andamento', 43, { salario: 190000, situacao: 'em_andamento' });
    await clt('Fábio Depois', 44, { salario: 190000, inicio: `${mesSeguinte(M)}-01` });
    const gil = await clt('Gil Praia', 45, { salario: 190000, loja: lojaB });
    await pessoa('Hugo Intermitente', 46, { vt: true });

    expect((await recusa(valeDoMes.listar(gerente(), lojaA, { mes: '2027-13' }))).code).toBe('CORPO_INVALIDO');
    expect((await recusa(valeDoMes.listar(gerente(), lojaA, { mes: M, outro: 1 }))).code).toBe('CORPO_INVALIDO');
    await expect(valeDoMes.listar({ ...gerente(), categoria: 'supervisao' }, lojaA, {})).rejects.toThrow(ForbiddenException);
    const l: any = await valeDoMes.listar(gerente(), lojaA, {});
    expect([l.mes, l.titulo]).toEqual([M, `Vale-transporte de ${mesPorExtenso(M)}`]);
    const minhas = (x: any) => x.linhas.filter((y: any) => / Mês$| Praia$/.test(y.nome));
    expect(minhas(l).map((x: any) => x.nome)).toEqual(['Bruno Mês', 'Joana Mês']);
    const j = l.linhas.find((x: any) => x.nome === 'Joana Mês');
    expect(j).toMatchObject({
      admissaoId: joana.admissao, vinculo: 'CLT 12x36', diasEscalados: 15, faltasAntes: 1, diasACreditar: 14, valorDiaCentavos: 1100, valorDiaOrigem: 'ficha',
      creditoCentavos: 15400, baseCentavos: 190000, percentual: 6, descontoCentavos: 11400, lojaCentavos: 4000, diasDeContrato: 30, faltaOValor: false,
      origem: 'pelo que a pessoa disse na ficha', loja: null,
    });
    const b = l.linhas.find((x: any) => x.nome === 'Bruno Mês');
    const diasB = diasDeContratoNoMes(M, naData(M, 14));
    expect(b).toMatchObject({
      vinculo: 'CLT 5x2', diasEscalados: 7, faltasAntes: 0, valorDiaCentavos: null, creditoCentavos: null, descontoCentavos: null, lojaCentavos: null,
      faltaOValor: true, diasDeContrato: diasB, baseCentavos: Math.floor((200000 * diasB) / 30),
    });
    // a loja informa o valor do dia do Bruno: R$ 8,00 → 7 × 8,00 = R$ 56,00; 6% do proporcional passa disso: o desconto é o vale inteiro
    expect(await valeDoMes.informarValorDoDia(gerente(), lojaA, bruno.admissao, { valorDiaCentavos: 800 })).toEqual({ valorDiaCentavos: 800, repetido: false });
    expect(auditoria.at(-1)).toMatchObject({ acao: 'vale_transporte.valor_do_dia', detalhe: { admissaoId: bruno.admissao, antes: null, depois: 800 } });
    const n = auditoria.length;
    expect(await valeDoMes.informarValorDoDia(presidente(), lojaA, bruno.admissao, { valorDiaCentavos: 800 })).toEqual({ valorDiaCentavos: 800, repetido: true });
    expect(auditoria.length).toBe(n);
    const b2 = (await valeDoMes.listar(gerente(), lojaA, { mes: M })).linhas.find((x: any) => x.nome === 'Bruno Mês');
    expect(b2).toMatchObject({ valorDiaCentavos: 800, valorDiaOrigem: 'loja', creditoCentavos: 5600, descontoCentavos: 5600, lojaCentavos: 0 });
    // o valor da loja vence a ficha; null volta à ficha
    await valeDoMes.informarValorDoDia(gerente(), lojaA, joana.admissao, { valorDiaCentavos: 1200 });
    expect((await valeDoMes.listar(gerente(), lojaA, { mes: M })).linhas.find((x: any) => x.nome === 'Joana Mês')).toMatchObject({ valorDiaCentavos: 1200, creditoCentavos: 16800, lojaCentavos: 5400 });
    await valeDoMes.informarValorDoDia(gerente(), lojaA, joana.admissao, { valorDiaCentavos: null });
    expect((await valeDoMes.listar(gerente(), lojaA, { mes: M })).linhas.find((x: any) => x.nome === 'Joana Mês')).toMatchObject({ valorDiaCentavos: 1100, valorDiaOrigem: 'ficha' });
    // as recusas antes de gravar
    for (const corpo of [{}, { valorDiaCentavos: 0 }, { valorDiaCentavos: '800' }, { valorDiaCentavos: 20001 }, { valorDiaCentavos: 800, outro: 1 }])
      expect((await recusa(valeDoMes.informarValorDoDia(gerente(), lojaA, bruno.admissao, corpo))).code).toBe('CORPO_INVALIDO');
    const carla = (await q(`select a.id::text as id from admissao a join colaborador c on c.id = a.colaborador_id where c.nome = 'Carla Sem Vale' and a.tenant_id = $1`, [T]))[0].id;
    expect(await recusa(valeDoMes.informarValorDoDia(gerente(), lojaA, carla, { valorDiaCentavos: 800 }))).toEqual({ message: 'A Carla não pediu o vale-transporte na admissão.', code: 'VALE_NAO_PEDIDO' });
    expect((await erroDe(valeDoMes.informarValorDoDia(gerente(), lojaA, gil.admissao, { valorDiaCentavos: 800 }))).message).toBe('Admissão não encontrada.');
    expect((await erroDe(valeDoMes.informarValorDoDia(presidente(T2), null, bruno.admissao, { valorDiaCentavos: 800 }))).message).toBe('Admissão não encontrada.');
    // o presidente em todas as lojas: a Praia entra, com o nome da loja
    const todas: any = await valeDoMes.listar(presidente(), null, { mes: M });
    expect(minhas(todas).map((x: any) => [x.nome, x.loja])).toEqual([['Bruno Mês', 'Centro'], ['Gil Praia', 'Praia'], ['Joana Mês', 'Centro']]);
    expect(todas.totais).toMatchObject({ semValor: expect.any(Number) });
    // o valor do dia da admissão vence a ficha também na estimativa do vale do turno do intermitente
    const hugo = (await q(`select a.id::text as id, a.colaborador_id::text as p from admissao a join colaborador c on c.id = a.colaborador_id where c.nome = 'Hugo Intermitente' and a.tenant_id = $1`, [T]))[0];
    await valeDoMes.informarValorDoDia(gerente(), lojaA, hugo.id, { valorDiaCentavos: 1300 });
    const turno = await convocada(hugo.p, D(3), '11:00', '19:00');
    expect((await vales.listar(gerente(), lojaA)).aCreditar.find((x: any) => x.convocacaoId === turno)).toMatchObject({ valorCentavos: 1300 });
  });

  it('15: a 9ª conta de 8 h do mês passa de R$ 5.000,00: avisa o imposto de renda, guarda a marca e o lançamento passa', async () => {
    const p = await pessoa('Túlio Nove', 33, { sexo: 'M' });
    const mes = `${HOJE.slice(0, 7)}-01`;
    for (let i = 0; i < 8; i++) {
      const id = await deDia(p, D(-20 - i));
      await q(
        `insert into conta_do_dia (tenant_id, unidade_id, convocacao_id, colaborador_id, tipo, data, situacao, bruto_centavos, inss_centavos, liquido_centavos, competencia_inss, paga_em,
                                   conferida_em, versao)
         values ($1, $2, $3, $4, 'turno', $5, 'paga', 55741, 4181, 51560, $6, now(), now(), repeat('c', 64))`,
        [T, lojaA, id, p, D(-20 - i), mes],
      );
    }
    const nona = await deDia(p, D(-2));
    await bater(p, D(-2), DIA);
    await rodar();
    await conferir(nona);
    const previa: any = await contas.previa(gerente(), lojaA, nona, {});
    expect(previa).toMatchObject({ brutoDoMesCentavos: 501669, ir: { aConfirmar: true }, abaixoDoMinimo: false });
    expect(previa.ir.texto).toMatch(/^Imposto de renda: a contabilidade confirma\. O bruto de .+ passa de R\$ 5\.000,00 \(R\$ 5\.016,69\)\.$/);
    expect(previa).not.toHaveProperty('antes');
    await pagar(nona);
    expect(await contaDe(nona)).toMatchObject({ situacao: 'paga', ir_a_confirmar: true, bruto_mes_centavos: 501669 });
    expect((await eventosDe(nona)).find((e) => e.tipo === 'ir_a_confirmar')?.detalhe).toBe(previa.ir.texto);
  });

  it('a regra da conta que muda de versão não marca a conta paga: as marcações são as mesmas; e a hora do pagamento sai no relógio da loja', async () => {
    const p = await pessoa('Rita Regra', 43);
    const id = await paga(p, D(-2));
    await q(`update conta_do_dia set versao = repeat('c', 64) where convocacao_id = $1`, [id]);
    await rodar();
    expect(await contaDe(id)).toMatchObject({ situacao: 'paga', mudou_depois_de_paga_em: null, versao: 'c'.repeat(64) });
    expect((await eventosDe(id)).filter((e) => e.tipo === 'mudou_depois_de_paga')).toEqual([]);

    const [l] = await lancamentosDe(id);
    const [{ timezone }] = await q(`select timezone from unidade where id = $1`, [lojaA]);
    try {
      for (const [cadastro, fuso] of [['America/Manaus', 'America/Manaus'], ['Nada/Errado', SP]]) {
        await q(`update unidade set timezone = $2 where id = $1`, [lojaA, cadastro]);
        const v: any = await contas.ver(gerente(), lojaA, id);
        expect(v.fuso).toBe(fuso);
        expect(v.pagamento.pagoEm).toBe(l.pago_em.toLocaleString('sv-SE', { timeZone: fuso }).slice(0, 16).replace(' ', 'T'));
      }
    } finally {
      await q(`update unidade set timezone = $2 where id = $1`, [lojaA, timezone]);
    }
  });

  it('o entregador de moto: a conta do turno das 18h às 23h com os 30% (R$ 486,52), gravada, na gaveta e no recibo da pessoa; a de antes, sem eles, é a mesma', async () => {
    const p = await pessoa('Igor Entrega', 44, { sexo: 'M', janela: true });
    const id = await convocada(p, D(-2), '18:00', '23:00');
    await q(`update convocacao set periculosidade_pct = 30 where id = $1`, [id]);
    await bater(p, D(-2), ['E 18:00', 'S 23:00']);
    const sem = await convocada(p, D(-4), '18:00', '23:00');
    await bater(p, D(-4), ['E 18:00', 'S 23:00']);
    await rodar();
    expect(await contaDe(id)).toMatchObject({
      situacao: 'para_conferir', min_dia: 240, min_noite: 60, periculosidade_pct: 30, horas_centavos: 25714, periculosidade_centavos: 7714, adicional_centavos: 1486,
      dsr_centavos: 5819, ferias_centavos: 3394, terco_centavos: 1131, decimo_centavos: 3394, bruto_centavos: 48652, fgts_centavos: 3892,
    });
    expect(await contaDe(sem)).toMatchObject({ periculosidade_pct: 0, periculosidade_centavos: 0, adicional_centavos: 1143, bruto_centavos: 37425 });

    const v: any = await contas.ver(gerente(), lojaA, id);
    expect(v.parcelas.slice(0, 3).map((x: any) => [x.codigo, x.rotulo, x.valorCentavos])).toEqual([
      ['horas', 'Horas', 25714],
      ['periculosidade', 'Periculosidade (30%)', 7714],
      ['adicional', 'Adicional noturno', 1486],
    ]);
    expect(((await contas.ver(gerente(), lojaA, sem)) as any).parcelas.some((x: any) => x.codigo === 'periculosidade')).toBe(false);

    await conferir(id);
    await pagar(id);
    const recibo = await http(`publico/trabalhador/${await codigoDa(p)}/contas/${id}`);
    expect(recibo.corpo.parcelas.parcelas.slice(1, 3)).toEqual([['Periculosidade (30%)', '77,14'], ['Adicional noturno (20%)', '14,86']]);

    // a convocação que muda a periculosidade depois da conta feita refaz a versão (nunca a conta velha com o valor novo)
    await conferir(sem);
    const antes = await contaDe(sem);
    await q(`update convocacao set periculosidade_pct = 30 where id = $1`, [sem]);
    await rodar();
    const depois = await contaDe(sem);
    expect(depois).toMatchObject({ situacao: 'para_conferir', periculosidade_pct: 30, bruto_centavos: 48652, conferida_em: null });
    expect(depois.versao).not.toBe(antes.versao);
  });

  it('a marcação que muda DEPOIS do pagamento: os valores pagos ficam; a conta avisa uma vez que a diferença entra no fechamento', async () => {
    const p = await pessoa('Úrsula Depois', 34);
    const id = await paga(p, D(-2));
    const antes = await contaDe(id);
    const [{ id: saida }] = await q(`select id from ponto_marcacao where colaborador_id = $1 and tipo = 'saida'`, [p]);
    await desconsiderar(p, D(-2), saida);
    await bater(p, D(-2), ['S 19:30']);
    await rodar();
    await rodar();
    const c = await contaDe(id);
    expect(c).toMatchObject({ situacao: 'paga', bruto_centavos: 55741, versao: antes.versao, liquido_centavos: antes.liquido_centavos, bruto_refeito_centavos: 60968 });
    expect(c.mudou_depois_de_paga_em).not.toBeNull();
    expect((await eventosDe(id)).filter((e) => e.tipo === 'mudou_depois_de_paga')).toEqual([
      { tipo: 'mudou_depois_de_paga', detalhe: 'As marcações mudaram depois do pagamento: a diferença entra no fechamento do mês.' },
    ]);
    expect(((await contas.ver(gerente(), lojaA, id)) as any).mudouDepoisDePaga).toContain('a diferença entra no fechamento do mês');
    // a paga relê por 35 dias; depois, para
    expect(c.falta_s).toBeGreaterThan(50 * 60);
    await q(`update conta_do_dia set data = $2 where convocacao_id = $1`, [id, D(-36)]);
    await refazerConta(db, ponto, T, id, { daRotina: true });
    expect((await contaDe(id)).proxima_leitura_em).toBeNull();
  });
});
