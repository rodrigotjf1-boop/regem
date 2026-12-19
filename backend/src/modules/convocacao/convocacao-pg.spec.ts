import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  INestApplication,
  Module,
  NotFoundException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../db/drizzle.module';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EscalaService } from '../escala/escala.service';
import { ModuloService } from '../modulo/modulo.service';
import { pausarConversa } from '../whatsapp/robo-pausa';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { hashDoCodigo, novoCodigo } from './link-do-trabalhador';
import { OfertaService } from './oferta.service';
import { respostaDoTrabalhador } from './resposta-pelo-whatsapp';
import {
  CORPO_DO_MODELO_TURNO_DISPONIVEL,
  CUSTO_DO_AVISO,
  corpoDoAviso,
  diaComAno,
  diaCurto,
  FRASE_OFERTA_ENCERRADA,
  fraseDaResposta,
  horaNoFusoDaLoja,
  ninguemRecebe,
  NOTA_DE_QUEM_RECEBE,
} from './textos';
import { TrabalhadorPublicoController } from './trabalhador-publico.controller';
import { TrabalhadorPublicoService } from './trabalhador-publico.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVOCAÇÃO (frente 3 da contratação; migs 588 e 589) contra Postgres de verdade. Esta parte é a fase 6, o TURNO OFERECIDO
// aos intermitentes (protótipo `regem-contratacao-intermitente.html`, aba "Convocação", seções 1, 2 e 6): quem pode oferecer e
// onde (o módulo na loja do turno, a outra loja, a outra empresa); a porta (só o id do turno); a gaveta com o turno, a
// antecedência pelo dia da LOJA, o prazo, quem recebe (o intermitente da função, menos férias, o menor de 18 na noite, quem
// saiu, quem é CLT, quem não tem admissão) e o canal; o "Oferecer o turno" numa transação (a oferta, um aviso e um link por
// pessoa, a auditoria sem telefone) com cada aviso pelo caminho certo — os botões dentro da janela de 24 h, o modelo fora dela,
// e o que não sai (sem celular, a equipe na conversa, o modelo sem a aprovação da Meta, a Meta recusando, a conexão por QR
// Code, a loja sem WhatsApp) com o `wa.me` e o motivo; as contagens na Escala; a página do trabalhador pelo HTTP com a rota de
// verdade (o link de 7 dias, a mesma resposta para o link errado, vencido, de outra pessoa ou de quem saiu; a 2ª resposta
// devolve a 1ª); o toque no WhatsApp (só o do Regem e do telefone da pessoa); o turno que não está mais em aberto; o "failed"
// da Meta depois do envio; e as duas corridas forçadas (duas ofertas do mesmo turno, duas respostas ao mesmo aviso — V98).
//
// As tabelas da admissão, da conversa, dos modelos e da pausa são só da nuvem: esta spec aplica cada cadeia SÓ se a tabela
// ainda não existe (no banco dividido do CI, outra spec pode já ter aplicado — ERR-451), sempre com a trava da empresa
// (ERR-377) e repetindo na corrida de catálogo; a 588 e a 589 passam pelo `migrationJaCriada` (ERR-539). A fase 7 (a
// convocação) acrescenta o `describe` dela aqui, com a mesma montagem.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('convocacao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);
/** O nome das conexões deste arquivo no banco (as corridas esperam pelas sessões presas atrás da conexão do teste — V72). */
const APP = `convocacao-pg-${process.pid}`;
/** O endereço do app nos links (`APP_URL`). */
const ENDERECO = 'https://app.teste';

/** Um celular de mentira por pessoa, como a ficha guarda ("(21) 99999-0001"), e o mesmo número como o WhatsApp manda. */
const tel = (n: number) => `(21) 99999-${String(n).padStart(4, '0')}`;
const num = (n: number) => `5521999990${String(n).padStart(3, '0')}`;
/** O código da página do trabalhador (`/t/<32 letras>`) dentro de um texto. */
function codigoNo(texto: string): string {
  const m = /\/t\/([A-Za-z0-9_-]{32})(?![A-Za-z0-9_-])/.exec(texto);
  if (!m) throw new Error('o texto não trouxe o link da página do trabalhador');
  return m[1];
}
/** O texto que o `wa.me` leva, sem a codificação da URL. */
const textoDoWaMe = (waMe: string) => decodeURIComponent(waMe.slice(waMe.indexOf('?text=') + '?text='.length));

/** O que a página e o WhatsApp respondem ao turno que não está mais em aberto. */
const ENCERRADA = { message: 'Este turno não está mais em aberto.', code: 'OFERTA_ENCERRADA' };
/** A resposta do link errado, vencido, de outra pessoa ou de quem saiu (a mesma em todos os casos). */
const VENCEU = { message: 'Este link venceu.', vencido: true };
const NAO_POSSO = 'Tudo bem, anotado. Isso não muda nada no seu contrato.';
const SEM_TELEFONE = 'A ficha não tem um celular que sirva: o aviso não saiu.';
const EQUIPE_KAIO = 'A equipe está na conversa com Kaio: o aviso não saiu pelo WhatsApp da loja. Mande pelo seu WhatsApp.';
const NAO_RESPONDEU = 'O WhatsApp da loja não respondeu: o aviso não saiu. Mande pelo seu WhatsApp.';

descrever('convocação · Postgres', () => {
  let pool: Pool;
  let db: any;
  let app: INestApplication;
  let base = '';
  let svc: OfertaService;
  let escala: EscalaService;
  let pagina: TrabalhadorPublicoService;
  const auditoria: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  const PHONE_ID = `f3-${randomUUID()}`;
  const appUrlAntes = process.env.APP_URL;
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  let etqAT = '';
  let etqAT2 = '';
  let etqCH = '';
  let etqCX = '';
  let etqATb = '';
  let etqATc = '';
  let tNoite = '';
  let tAlmoco = '';
  let tNoiteB = '';
  let tNoiteC = '';
  let HOJE = '';
  /** O dia `n` a partir de hoje — o dia da LOJA (V46). */
  const D = (n: number) => somarDias(HOJE, n);
  /** As pessoas da loja (o id de cada uma). */
  const gente: Record<string, string> = {};
  // As vagas que vários testes usam.
  let a10 = '';
  let a9 = '';
  let a10b = '';
  let a10c = '';
  let a11 = '';
  let a12 = '';
  let a13 = '';
  let a14 = '';

  // ── O WhatsApp oficial da loja, falso: guarda o que sairia e devolve o identificador da Meta ──
  interface Saida {
    tipo: 'opcoes' | 'interno';
    tenantId: string;
    para: string;
    id: string;
    corpo?: string;
    opcoes?: any[];
    botaoLista?: string;
    interno?: boolean;
    conteudo?: any;
  }
  const saidas: Saida[] = [];
  /** Os números para os quais a Meta recusa o envio. */
  const falharPara = new Set<string>();
  /** Os modelos que o Regem pediu à Meta (`garantirModeloUtilidade`). */
  const modelosPedidos: string[] = [];
  const cloud = {
    enviarOpcoes: async (tenantId: string, para: string, corpo: string, opcoes: any[], botaoLista?: string, interno?: boolean) => {
      if (falharPara.has(para)) throw new Error('a Meta recusou (teste)');
      const id = `wamid.f3.${randomUUID()}`;
      saidas.push({ tipo: 'opcoes', tenantId, para, corpo, opcoes, botaoLista, interno, id });
      return { id };
    },
    enviarInterno: async (tenantId: string, para: string, conteudo: any) => {
      if (falharPara.has(para)) throw new Error('a Meta recusou (teste)');
      const id = `wamid.f3.${randomUUID()}`;
      saidas.push({ tipo: 'interno', tenantId, para, conteudo, id });
      return { id };
    },
    garantirModeloUtilidade: async (tenantId: string, nome: string) => {
      modelosPedidos.push(`${tenantId}:${nome}`);
      return 'pendente';
    },
  };

  /** A auditoria falsa: guarda o que seria registrado (a página do trabalhador também, pela injeção). */
  const registrar = {
    registrar: async (e: any) => void auditoria.push(e),
    registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
  } as any;

  const presidente = (t = T) => ({ tenantId: t, colaboradorId: randomUUID(), categoria: 'presidente', nome: 'Paulo Presidente', permissoes: {} }) as any;
  const gerente = (permissoes: Record<string, boolean> = { admissoes: true }) =>
    ({ tenantId: T, colaboradorId: randomUUID(), categoria: 'gerente', nome: 'Rita Gerente', permissoes }) as any;
  const supervisao = () => ({ ...gerente(), categoria: 'supervisao' }) as any;
  const execucao = () => ({ ...gerente(), categoria: 'execucao' }) as any;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const existe = async (tabela: string) =>
    (await q(`select to_regclass(current_schema() || '.' || $1) is not null as ok`, [tabela]))[0].ok === true;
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
  /** Só os comandos de UMA tabela de uma migration que mexe também na `campanha` (que o banco de loja não tem). */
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
  /** Espera `quantas` sessões presas atrás da conexão do teste (direto ou em fila — V72), nunca "qualquer espera do banco". */
  const presasAtras = async (pid: number, quantas: number): Promise<boolean> => {
    for (let i = 0; i < 600; i++) {
      const [{ n }] = await q(
        `with recursive presas(p) as (
           select a.pid from pg_stat_activity a where $1 = any(pg_blocking_pids(a.pid))
           union
           select a.pid from pg_stat_activity a join presas on presas.p = any(pg_blocking_pids(a.pid))
         )
         select count(*)::int as n from presas`,
        [pid],
      );
      if (n >= quantas) return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    return false;
  };

  /** Uma vaga da Escala (a linha sem pessoa) no dia `n` a partir de hoje. */
  async function vaga(
    n: number,
    o: { etiqueta?: string; turno?: string; loja?: string; tenant?: string; pessoa?: string | null; fim?: string | null; apagada?: boolean } = {},
  ): Promise<string> {
    const [{ id }] = await q(
      `insert into escala_alocacao (tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id, hora_fim_override, deleted_at)
       values ($1, $2, $3, $4, $5, $6, $7, ${o.apagada ? 'now()' : 'null'}) returning id::text as id`,
      [o.tenant ?? T, o.loja ?? lojaA, D(n), o.turno ?? tNoite, o.etiqueta ?? etqAT, o.pessoa ?? null, o.fim ?? null],
    );
    return String(id);
  }

  /** Uma pessoa da loja: o cadastro, a admissão (intermitente por padrão, na função de atendente) e as marcas pedidas. */
  async function pessoa(
    nome: string,
    o: {
      tel?: string | null;
      loja?: string;
      funcao?: { id: string; nome: string };
      vinculo?: 'intermitente' | 'clt';
      status?: string;
      apagada?: boolean;
      admissao?: 'intermitente' | 'clt_5x2' | 'encerrada' | null;
      menor?: boolean;
    } = {},
  ): Promise<string> {
    const loja = o.loja ?? lojaA;
    const [{ id }] = await q(
      `insert into colaborador (tenant_id, nome, telefone, unidade_id, vinculo, status, deleted_at)
       values ($1, $2, $3, $4, $5, $6, ${o.apagada ? 'now()' : 'null'}) returning id::text as id`,
      [T, nome, o.tel === undefined ? null : o.tel, loja, o.vinculo ?? 'intermitente', o.status ?? 'ativo'],
    );
    const adm = o.admissao === undefined ? 'intermitente' : o.admissao;
    if (adm) {
      const clt = adm === 'clt_5x2';
      const encerrada = adm === 'encerrada';
      const f = o.funcao ?? funcoes.atendente;
      await q(
        `insert into admissao (tenant_id, unidade_id, colaborador_id, vinculo, funcao_id, funcao_nome, hora_dia_centavos,
                               hora_noite_centavos, salario_mes_centavos, situacao, encerrada_em, encerramento_motivo)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          T, loja, id, clt ? 'clt_5x2' : 'intermitente', f.id, f.nome, clt ? null : 3000, clt ? null : 3600, clt ? 250000 : null,
          encerrada ? 'encerrada' : 'em_andamento', encerrada ? new Date() : null, encerrada ? 'desistiu' : null,
        ],
      );
    }
    if (o.menor)
      await q(
        `insert into colaborador_regra_trabalho (id, tenant_id, menor_18) values ($1, $2, true)
         on conflict (id) do update set menor_18 = true`,
        [id, T],
      );
    return String(id);
  }
  const funcoes: Record<'atendente' | 'chapeiro' | 'caixa', { id: string; nome: string }> = {
    atendente: { id: '', nome: 'Atendente de salão' },
    chapeiro: { id: '', nome: 'Chapeiro' },
    caixa: { id: '', nome: 'Caixa' },
  };

  /** O modelo `turno_disponivel` aprovado pela Meta (o estado normal da loja nos testes). */
  const modeloAprovado = () =>
    q(
      `insert into whatsapp_template (tenant_id, nome, categoria, idioma, corpo, status)
       values ($1, 'turno_disponivel', 'UTILITY', 'pt_BR', $2, 'aprovado')
       on conflict (tenant_id, nome, idioma) do update set status = 'aprovado'`,
      [T, CORPO_DO_MODELO_TURNO_DISPONIVEL],
    );

  // ── as leituras do banco que os testes conferem ──
  const avisoDe = async (ofertaId: string, colaboradorId: string) =>
    (
      await q(
        `select id::text as id, envio, wamid, resposta, respondido_por from turno_oferecido_aviso
          where turno_oferecido_id = $1 and colaborador_id = $2`,
        [ofertaId, colaboradorId],
      )
    )[0];
  const contagens = async (ofertaId: string) => (await q(`select avisados, pode, nao_pode from turno_oferecido where id = $1`, [ofertaId]))[0];
  const contar = async (tabela: string, t = T) => Number((await q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [t]))[0].n);

  // ── o HTTP da página do trabalhador (a rota de verdade) ──
  const verPagina = async (codigo: string) => {
    const r = await fetch(`${base}/api/v1/publico/trabalhador/${encodeURIComponent(codigo)}`);
    return { status: r.status, cache: r.headers.get('cache-control'), corpo: (await r.json()) as any };
  };
  const responderPagina = async (codigo: string, avisoId: string, corpo: unknown) => {
    const r = await fetch(`${base}/api/v1/publico/trabalhador/${encodeURIComponent(codigo)}/ofertas/${encodeURIComponent(avisoId)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    });
    return { status: r.status, corpo: (await r.json()) as any };
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    process.env.APP_URL = ENDERECO;
    pool = new Pool({ connectionString: URL_PG, application_name: APP });
    db = drizzle(pool, { schema });

    // As cadeias só da nuvem, cada uma só se falta a tabela (ERR-451): a admissão (o "quem recebe" confere a admissão viva na
    // função), a convocação (588 desce à loja; a 589 é só da nuvem), a conversa (a janela de 24 h), os modelos da Meta e a
    // pausa do robô (a equipe na conversa).
    if (!(await existe('admissao')))
      for (const arq of [
        '389_vagas_e_candidatos.sql',
        '397_candidato_distancia.sql',
        '427_candidato_confirmacao.sql',
        '430_vaga_abertura.sql',
        '580_pre_entrevista.sql',
        '581_vaga_clt.sql',
        '576_colaborador_dados_pessoais.sql',
        '583_admissao.sql',
      ])
        await aplicar(arq);
    // O contrato e o eSocial (fase 7: a convocação confere o contrato assinado e o recibo do S-2200 da admissão).
    await aplicar('584_contrato.sql');
    await aplicar('585_esocial.sql');
    await aplicar('588_turno_oferecido.sql');
    await aplicar('589_convocacao.sql');
    if (!(await existe('whatsapp_mensagem')))
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('215_whatsapp_mensagem.sql'), 'utf8'))));
    if (!(await existe('whatsapp_template')))
      for (const s of daTabela('227_whatsapp_template.sql', 'whatsapp_template'))
        await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(s)));
    if (!(await existe('robo_pausa'))) await aplicar('342_robo_pausa_e_config.sql');

    svc = new OfertaService(db, registrar, new ModuloService(db, registrar), cloud as any);
    escala = new EscalaService(db);

    await q(`insert into empresa (id, nome) values ($1, 'teste convocacao'), ($2, 'outra empresa da convocacao')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id::text as id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Praia') returning id::text as id`, [T]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id::text as id`, [T2]);
    for (const f of Object.values(funcoes))
      [{ id: f.id }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, 'execucao') returning id::text as id`, [T, f.nome]);
    const [{ id: funcaoT2 }] = await q(
      `insert into funcao (tenant_id, nome, categoria) values ($1, 'Atendente de salão', 'execucao') returning id::text as id`,
      [T2],
    );
    const setor = async (t: string, loja: string) =>
      String((await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Salão') returning id::text as id`, [t, loja]))[0].id);
    const setorA = await setor(T, lojaA);
    const setorB = await setor(T, lojaB);
    const setorC = await setor(T2, lojaC);
    const etiqueta = async (t: string, loja: string, setorId: string, funcaoId: string, sigla: string, contador: number) =>
      String(
        (
          await q(
            `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, $5, $6) returning id::text as id`,
            [t, loja, setorId, funcaoId, sigla, contador],
          )
        )[0].id,
      );
    etqAT = await etiqueta(T, lojaA, setorA, funcoes.atendente.id, 'AT', 1);
    etqAT2 = await etiqueta(T, lojaA, setorA, funcoes.atendente.id, 'AT', 2);
    etqCH = await etiqueta(T, lojaA, setorA, funcoes.chapeiro.id, 'CH', 1);
    etqCX = await etiqueta(T, lojaA, setorA, funcoes.caixa.id, 'CX', 1);
    etqATb = await etiqueta(T, lojaB, setorB, funcoes.atendente.id, 'AT', 1);
    etqATc = await etiqueta(T2, lojaC, setorC, funcaoT2, 'AT', 1);
    const turno = async (t: string, loja: string, nome: string, ini: string, fim: string, pIni: string | null, pFim: string | null) =>
      String(
        (
          await q(
            `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim, pausa_inicio, pausa_fim)
             values ($1, $2, $3, $4, $5, $6, $7) returning id::text as id`,
            [t, loja, nome, ini, fim, pIni, pFim],
          )
        )[0].id,
      );
    tNoite = await turno(T, lojaA, 'Noite', '19:00', '03:00', '21:00', '22:00');
    tAlmoco = await turno(T, lojaA, 'Almoço', '10:00', '16:00', null, null);
    tNoiteB = await turno(T, lojaB, 'Noite', '19:00', '03:00', null, null);
    tNoiteC = await turno(T2, lojaC, 'Noite', '19:00', '03:00', null, null);
    // O módulo "Contratação" ligado só na loja A (e na loja da outra empresa); a loja B fica com o padrão (desligado).
    await q(
      `insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'contratacao', true), ($3, $4, 'contratacao', true)`,
      [T, lojaA, T2, lojaC],
    );
    // O número principal pela API oficial, com o nome público da marca; o modelo do aviso aprovado.
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, provedor, wa_cloud_phone_id)
       values ($1, null, $2, true, 'Burger da Praça', 'cloud', $3)`,
      [T, `f3-${randomUUID()}`, PHONE_ID],
    );
    await modeloAprovado();
    HOJE = await dataDaLoja(db, T, lojaA);

    // As pessoas: os intermitentes que recebem e cada um que NÃO recebe, pelo motivo.
    gente.ana = await pessoa('Ana Lima', { tel: tel(1) });
    gente.bruno = await pessoa('Bruno Costa', { tel: tel(2) });
    gente.carla = await pessoa('Carla Dias', { tel: null });
    gente.davi = await pessoa('Davi Menor', { tel: tel(4), menor: true });
    gente.edu = await pessoa('Edu Ferias', { tel: tel(5) });
    gente.fabi = await pessoa('Fabi Encerrada', { tel: tel(6), admissao: 'encerrada' });
    gente.gil = await pessoa('Gil Chapeiro', { tel: tel(7), funcao: funcoes.chapeiro });
    gente.hugo = await pessoa('Hugo Clt', { tel: tel(8), vinculo: 'clt', admissao: 'clt_5x2' });
    gente.ivo = await pessoa('Ivo Bloqueado', { tel: tel(9), status: 'bloqueado' });
    gente.jo = await pessoa('Jo Apagada', { tel: tel(10), apagada: true });
    gente.kaua = await pessoa('Kauã Teste', { tel: tel(11) });
    gente.lia = await pessoa('Lia Praia', { tel: tel(12), loja: lojaB });
    gente.mia = await pessoa('Mia Sem Admissao', { tel: tel(13), admissao: null });
    // Kauã usa o nome social "Kaio Pausado" — é o que o aviso, a gaveta e a página mostram.
    await q(`insert into colaborador_dados_pessoais (colaborador_id, tenant_id, nome_social) values ($1, $2, 'Kaio Pausado')`, [gente.kaua, T]);
    // Edu de férias do dia 8 ao 60; Bruno com umas férias EXCLUÍDAS nesse período (não contam).
    await q(
      `insert into dia_especial (tenant_id, unidade_id, colaborador_id, data, data_fim, tipo, nome, deleted_at)
       values ($1, $2, $3, $4, $5, 'ferias', 'Férias do Edu', null), ($1, $2, $6, $4, $5, 'ferias', 'Férias apagadas do Bruno', now())`,
      [T, lojaA, gente.edu, D(8), D(60), gente.bruno],
    );
    // A conversa de cada um no WhatsApp da loja: Ana e Kaio falaram há 1 h (a janela de 24 h aberta); Bruno, há 30 h (fora);
    // para Davi só a loja escreveu (a janela é de quem escreve à loja).
    await q(
      `insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto, criado_em) values
         ($1, $2, 'entrada', 'oi', now() - interval '1 hour'),
         ($1, $3, 'entrada', 'oi', now() - interval '1 hour'),
         ($1, $4, 'entrada', 'oi', now() - interval '30 hours'),
         ($1, $5, 'saida', 'oi', now() - interval '1 hour')`,
      [T, num(1), num(11), num(2), num(4)],
    );
    // A equipe está na conversa com o Kaio (a pausa manual do robô).
    await pausarConversa(db, { tenantId: T, telefone: num(11), minutos: null, motivo: 'manual' });

    a10 = await vaga(10);
    a9 = await vaga(9, { apagada: true });
    a10b = await vaga(10, { loja: lojaB, etiqueta: etqATb, turno: tNoiteB });
    a10c = await vaga(10, { tenant: T2, loja: lojaC, etiqueta: etqATc, turno: tNoiteC });
    a11 = await vaga(11, { turno: tAlmoco, fim: '17:00' });
    a12 = await vaga(12, { etiqueta: etqCH });
    a13 = await vaga(13, { etiqueta: etqCX });
    a14 = await vaga(14, { pessoa: gente.hugo });

    @Module({
      controllers: [TrabalhadorPublicoController],
      providers: [TrabalhadorPublicoService, { provide: DRIZZLE, useValue: db }, { provide: AuditoriaService, useValue: registrar }],
    })
    class ModuloDoTeste {}
    app = await NestFactory.create(ModuloDoTeste, { logger: false });
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
    pagina = app.get(TrabalhadorPublicoService);
  });

  afterAll(async () => {
    await app?.close();
    if (appUrlAntes === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = appUrlAntes;
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of [
        'trabalhador_link', 'turno_oferecido_aviso', 'convocacao_evento', 'convocacao', 'turno_oferecido', 'escala_alocacao',
        'etiqueta', 'turno', 'setor', 'esocial_envio', 'contrato_envelope', 'admissao_documento', 'admissao',
        'colaborador_regra_trabalho', 'dia_especial', 'colaborador_dados_pessoais',
        'whatsapp_mensagem', 'whatsapp_template', 'robo_pausa', 'cardapio_config', 'colaborador', 'funcao', 'modulo_ativacao',
        'unidade',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
  });

  describe('o turno oferecido aos intermitentes (fase 6)', () => {
    // O que os testes seguintes usam (a ordem dos testes é a do arquivo).
    let oferta10: any = null;
    const aviso: Record<string, string> = {};
    const codigo: Record<string, string> = {};
    const texto10 = () => ({ loja: 'Burger da Praça · Centro', data: D(10), inicio: '19:00', fim: '03:00', funcao: 'Atendente de salão' });

    it('quem oferece: o presidente e o gerente com "Admissões"; a vaga de outra loja, de outra empresa ou excluída é 404; o módulo desligado na loja do turno, 403', async () => {
      const ninguem = 'Oferecer e convocar turnos é do presidente ou do gerente com a permissão "Admissões". Quem muda o perfil é o presidente.';
      for (const quem of [supervisao(), execucao(), gerente({ candidatos: true, cadastros: true }), gerente({ admissoes: false })]) {
        const e = await erroDe(svc.previa(quem, lojaA, { alocacaoId: a10 }));
        expect(e).toBeInstanceOf(ForbiddenException);
        expect(e.message).toBe(ninguem);
        expect(await erroDe(svc.oferecer(quem, lojaA, { alocacaoId: a10 }))).toBeInstanceOf(ForbiddenException);
        expect(await erroDe(svc.ver(quem, lojaA, randomUUID()))).toBeInstanceOf(ForbiddenException);
      }
      // A vaga da loja A com a loja B no topo, a de outra empresa (pelos dois lados), a excluída e o id que não existe.
      const casos: Array<[any, string, string]> = [
        [presidente(), lojaB, a10],
        [presidente(T2), lojaC, a10],
        [presidente(), lojaA, a10c],
        [presidente(), lojaA, a9],
        [presidente(), lojaA, randomUUID()],
      ];
      for (const [quem, loja, id] of casos) {
        const e = await erroDe(svc.previa(quem, loja, { alocacaoId: id }));
        expect(e).toBeInstanceOf(NotFoundException);
        expect(e.message).toBe('Turno não encontrado.');
        expect(await erroDe(svc.oferecer(quem, loja, { alocacaoId: id }))).toBeInstanceOf(NotFoundException);
      }
      // O módulo "Contratação" desligado na loja B (o padrão): nem a gaveta nem o oferecer.
      const m = await erroDe(svc.previa(presidente(), lojaB, { alocacaoId: a10b }));
      expect(m).toBeInstanceOf(ForbiddenException);
      expect(m.message).toBe('Módulo "contratacao" está desativado para esta unidade.');
      expect(await erroDe(svc.oferecer(gerente(), lojaB, { alocacaoId: a10b }))).toBeInstanceOf(ForbiddenException);
      expect(await contar('turno_oferecido')).toBe(0);
      expect(saidas).toEqual([]);
    });

    it('a porta: só o id do turno; com "Todas as lojas" numa empresa de duas, escolher a loja; a empresa sem quem possa receber não oferece', async () => {
      const corpoInvalido = async (p: Promise<unknown>, message: string) => {
        const e = await erroDe(p);
        expect(e).toBeInstanceOf(BadRequestException);
        expect(e.getResponse()).toEqual({ message, code: 'CORPO_INVALIDO' });
      };
      await corpoInvalido(svc.previa(presidente(), lojaA, { alocacaoId: a10, colaboradorId: gente.ana }), 'Campo que a tela não manda: "colaboradorId".');
      await corpoInvalido(svc.oferecer(presidente(), lojaA, { alocacaoId: a10, avisados: 99 }), 'Campo que a tela não manda: "avisados".');
      for (const c of [{}, { alocacaoId: 'abc' }, { alocacaoId: 123 }])
        await corpoInvalido(svc.oferecer(presidente(), lojaA, c), 'alocacaoId: o turno vem pelo id dele.');
      for (const c of [null, undefined, [], 'abc', [{ alocacaoId: a10 }]])
        await corpoInvalido(svc.oferecer(presidente(), lojaA, c), 'O pedido precisa vir num objeto JSON.');

      const escolha = { message: 'Escolha a loja no seletor do topo para oferecer o turno.', code: 'CONVOCACAO_ESCOLHA_A_LOJA' };
      const e1 = await erroDe(svc.oferecer(presidente(), null, { alocacaoId: a10 }));
      expect(e1).toBeInstanceOf(BadRequestException);
      expect(e1.getResponse()).toEqual(escolha);
      expect((await erroDe(svc.previa(presidente(), null, { alocacaoId: a10 }))).getResponse()).toEqual(escolha);
      expect(await erroDe(svc.previa(presidente(), 'loja-x', { alocacaoId: a10 }))).toBeInstanceOf(NotFoundException);

      // A empresa de uma loja só: "Todas as lojas" é ela. Sem intermitente que possa, a gaveta não oferece e o servidor recusa.
      const pv: any = await svc.previa(presidente(T2), null, { alocacaoId: a10c });
      expect(pv).toMatchObject({
        quemRecebe: [],
        rodape: 'O aviso sai para 0 pessoas.',
        bloqueio: 'Ninguém recebe o aviso: a loja não tem intermitente com a função atendente de salão no contrato que possa pegar este turno.',
        podeOferecer: false,
        aviso: 'A loja não tem o WhatsApp ligado ao Regem. Depois de oferecer, mande pelo seu WhatsApp: o Regem monta a mensagem de cada pessoa.',
      });
      const s = await erroDe(svc.oferecer(presidente(T2), null, { alocacaoId: a10c }));
      expect(s).toBeInstanceOf(BadRequestException);
      expect(s.getResponse()).toEqual({ message: pv.bloqueio, code: 'OFERTA_SEM_QUEM_RECEBA' });
      expect(await contar('turno_oferecido', T2)).toBe(0);
      expect(await contar('trabalhador_link', T2)).toBe(0);
      expect(await contar('turno_oferecido')).toBe(0);
    });

    it('a gaveta: o turno, a antecedência, o prazo, quem recebe (sem férias, sem o menor na noite, sem quem saiu, é CLT ou não tem a admissão), a mensagem e o custo', async () => {
      const pv: any = await svc.previa(gerente(), lojaA, { alocacaoId: a10 });
      const atendente = (temCelular: boolean) =>
        `intermitente · atendente de salão · ${temCelular ? 'o WhatsApp da admissão' : 'sem celular na ficha: o aviso não sai'}`;
      expect(pv).toEqual({
        turno: {
          alocacaoId: a10,
          unidadeId: lojaA,
          data: D(10),
          dia: diaComAno(D(10)),
          horario: '19h às 3h, com 1 h de intervalo (21h às 22h)',
          titulo: `${diaComAno(D(10))} · 19h às 3h`,
          inicio: '19:00',
          fim: '03:00',
          pausaInicio: '21:00',
          pausaFim: '22:00',
          funcao: 'Atendente de salão',
          setor: 'Salão',
        },
        antecedencia: { dias: 10, ok: true, texto: '10 dias corridos', frase: null },
        prazo: {
          texto:
            'Ofereça com pelo menos 5 dias corridos: até 2 dias para a base dizer se pode e os 3 dias corridos da convocação. ' +
            `Para ${diaCurto(D(10))}: oferecer até ${diaCurto(D(5))} e convocar até ${diaCurto(D(7))}.`,
          oferecerAte: D(5),
          convocarAte: D(7),
        },
        quemRecebe: [
          { colaboradorId: gente.ana, nome: 'Ana Lima', detalhe: atendente(true), temCelular: true },
          { colaboradorId: gente.bruno, nome: 'Bruno Costa', detalhe: atendente(true), temCelular: true },
          { colaboradorId: gente.carla, nome: 'Carla Dias', detalhe: atendente(false), temCelular: false },
          { colaboradorId: gente.kaua, nome: 'Kaio Pausado', detalhe: atendente(true), temCelular: true },
        ],
        nota: NOTA_DE_QUEM_RECEBE,
        mensagem: `📅 Turno disponível · Burger da Praça · Centro\n${diaCurto(D(10))}, 19h às 3h · atendente de salão\nVocê pode? Isso ainda não é a convocação.`,
        botoes: ['Posso', 'Não posso'],
        custo: CUSTO_DO_AVISO,
        rodape: 'O aviso sai para 4 pessoas.',
        aviso: null,
        bloqueio: null,
        podeOferecer: true,
      });

      // O turno de dia com a troca do horário no dia: vale a troca; o menor de 18 recebe (o turno não toca a noite).
      const dia: any = await svc.previa(presidente(), lojaA, { alocacaoId: a11 });
      expect(dia.turno).toMatchObject({ inicio: '10:00', fim: '17:00', horario: '10h às 17h', pausaInicio: null, pausaFim: null });
      expect(dia.quemRecebe.map((p: any) => p.nome)).toEqual(['Ana Lima', 'Bruno Costa', 'Carla Dias', 'Davi Menor', 'Kaio Pausado']);
      // A função da vaga decide: o chapeiro recebe o turno da chapa; ninguém tem a de caixa no contrato.
      const chapa: any = await svc.previa(presidente(), lojaA, { alocacaoId: a12 });
      expect(chapa.quemRecebe).toEqual([
        { colaboradorId: gente.gil, nome: 'Gil Chapeiro', detalhe: 'intermitente · chapeiro · o WhatsApp da admissão', temCelular: true },
      ]);
      expect(chapa.rodape).toBe('O aviso sai para 1 pessoa.');
      const caixa: any = await svc.previa(presidente(), lojaA, { alocacaoId: a13 });
      expect(caixa).toMatchObject({ quemRecebe: [], bloqueio: ninguemRecebe('Caixa'), podeOferecer: false, rodape: 'O aviso sai para 0 pessoas.' });
      // A vaga que já tem pessoa não se oferece (a gaveta e o servidor).
      const comPessoa = { message: 'Este turno já tem pessoa.', code: 'TURNO_COM_PESSOA' };
      const e = await erroDe(svc.previa(presidente(), lojaA, { alocacaoId: a14 }));
      expect(e).toBeInstanceOf(ConflictException);
      expect(e.getResponse()).toEqual(comPessoa);
      expect((await erroDe(svc.oferecer(presidente(), lojaA, { alocacaoId: a14 }))).getResponse()).toEqual(comPessoa);
      expect(await contar('turno_oferecido')).toBe(0);
    });

    it('"Oferecer o turno": a oferta, um aviso e um link por pessoa e a auditoria numa transação; os botões dentro das 24 h, o modelo fora; o que não sai volta com o wa.me e o motivo', async () => {
      const r: any = await svc.oferecer(gerente(), lojaA, { alocacaoId: a10 });
      oferta10 = r;
      for (const k of ['ana', 'bruno', 'carla', 'kaua']) aviso[k] = (await avisoDe(r.id, gente[k])).id;
      aviso.kaio = aviso.kaua;
      expect(r).toEqual({
        id: expect.any(String),
        avisados: 4,
        nomes: ['Ana Lima', 'Bruno Costa', 'Carla Dias', 'Kaio Pausado'],
        enviadoEm: expect.any(String),
        faixa:
          `O aviso saiu para 2 pessoas (Ana Lima, Bruno Costa) às ${horaNoFusoDaLoja(new Date(r.enviadoEm), 'America/Sao_Paulo')}. ` +
          'As respostas aparecem aqui no turno e em Pessoas › Contratação › Convocações. 2 avisos não saíram pelo WhatsApp da loja: ' +
          'mande pelo seu WhatsApp.',
        envios: [
          { colaboradorId: gente.ana, nome: 'Ana Lima', resultado: 'enviado', motivo: null, waMe: null },
          { colaboradorId: gente.bruno, nome: 'Bruno Costa', resultado: 'enviado', motivo: null, waMe: null },
          { colaboradorId: gente.carla, nome: 'Carla Dias', resultado: 'sem_telefone', motivo: SEM_TELEFONE, waMe: null },
          {
            colaboradorId: gente.kaua,
            nome: 'Kaio Pausado',
            resultado: 'equipe_na_conversa',
            motivo: EQUIPE_KAIO,
            waMe: expect.stringMatching(/^https:\/\/wa\.me\/5521999990011\?text=/),
          },
        ],
      });
      expect(Math.abs(Date.parse(r.enviadoEm) - Date.now())).toBeLessThan(60_000);

      // O que saiu pelo WhatsApp da loja: a Ana (falou há 1 h) com os botões, como mensagem interna; o Bruno pelo modelo.
      expect(saidas).toHaveLength(2);
      const sAna = saidas.find((s) => s.para === num(1))!;
      const sBruno = saidas.find((s) => s.para === num(2))!;
      codigo.ana = codigoNo(sAna.corpo ?? '');
      expect(sAna).toEqual({
        tipo: 'opcoes',
        tenantId: T,
        para: num(1),
        corpo: `${corpoDoAviso(texto10())}\n\nVer meus turnos: ${ENDERECO}/t/${codigo.ana}`,
        opcoes: [
          { id: `of:${aviso.ana}:p`, titulo: 'Posso' },
          { id: `of:${aviso.ana}:n`, titulo: 'Não posso' },
        ],
        botaoLista: 'Ver opções',
        interno: true,
        id: expect.stringMatching(/^wamid\.f3\./),
      });
      expect(sBruno).toEqual({
        tipo: 'interno',
        tenantId: T,
        para: num(2),
        conteudo: {
          modelo: 'turno_disponivel',
          variaveis: ['Burger da Praça · Centro', diaCurto(D(10)), '19h às 3h', 'atendente de salão'],
          botoes: { payloads: [`of:${aviso.bruno}:p`, `of:${aviso.bruno}:n`], urlSufixo: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/) },
        },
        id: expect.stringMatching(/^wamid\.f3\./),
      });
      codigo.bruno = sBruno.conteudo.botoes.urlSufixo;
      // O wa.me do Kaio: o mesmo aviso, com o link da página dele.
      const waKaio = textoDoWaMe(r.envios[3].waMe);
      codigo.kaio = codigoNo(waKaio);
      expect(waKaio).toBe(`${corpoDoAviso(texto10())}\n\nPara responder "Posso" ou "Não posso", abra:\n${ENDERECO}/t/${codigo.kaio}`);

      // O banco: a oferta com as contagens, o resultado de cada aviso (o `wamid` do que saiu), os links de 7 dias.
      expect((await q(`select avisados, pode, nao_pode, oferecido_por_nome, unidade_id::text as u, escala_alocacao_id::text as a
                          from turno_oferecido where id = $1`, [r.id]))[0]).toEqual({
        avisados: 4, pode: 0, nao_pode: 0, oferecido_por_nome: 'Rita Gerente', u: lojaA, a: a10,
      });
      expect(await avisoDe(r.id, gente.ana)).toMatchObject({ envio: 'enviado', wamid: sAna.id, resposta: null });
      expect(await avisoDe(r.id, gente.bruno)).toMatchObject({ envio: 'enviado', wamid: sBruno.id, resposta: null });
      expect(await avisoDe(r.id, gente.carla)).toMatchObject({ envio: 'sem_telefone', wamid: null });
      expect(await avisoDe(r.id, gente.kaua)).toMatchObject({ envio: 'equipe_na_conversa', wamid: null });
      const links = await q(
        `select colaborador_id::text as c, unidade_id::text as u, codigo_hash, usado_em,
                extract(epoch from vence_em - criado_em)::float8 as validade
           from trabalhador_link where tenant_id = $1`,
        [T],
      );
      expect(links.map((l) => l.c).sort()).toEqual([gente.ana, gente.bruno, gente.carla, gente.kaua].sort());
      for (const l of links) {
        expect(l).toMatchObject({ u: lojaA, usado_em: null });
        expect(Math.abs(l.validade - 7 * 86400)).toBeLessThan(5);
      }
      const doHash = (h: string) => links.find((l) => l.codigo_hash === h)?.c;
      expect(doHash(hashDoCodigo(codigo.ana))).toBe(gente.ana);
      expect(doHash(hashDoCodigo(codigo.bruno))).toBe(gente.bruno);
      expect(doHash(hashDoCodigo(codigo.kaio))).toBe(gente.kaua);
      // A auditoria, sem telefone; o modelo já aprovado não é pedido de novo.
      expect(auditoria).toHaveLength(1);
      expect(auditoria[0]).toMatchObject({
        tenantId: T,
        unidadeId: lojaA,
        atorPerfil: 'gerente',
        tipo: 'pessoas',
        acao: 'turno.oferecer',
        entidadeTipo: 'turno_oferecido',
        entidadeId: r.id,
        detalhe: { alocacaoId: a10, data: D(10), funcao: 'Atendente de salão', avisados: 4 },
        origem: 'web',
      });
      expect(JSON.stringify(auditoria)).not.toContain('99999');
      expect(modelosPedidos).toEqual([]);
    });

    it('o mesmo turno de novo: 409 na gaveta e no oferecer, sem aviso, link nem mensagem a mais', async () => {
      const antes = { saidas: saidas.length, links: await contar('trabalhador_link'), avisos: await contar('turno_oferecido_aviso') };
      const ja = { message: 'Este turno já foi oferecido.', code: 'OFERTA_JA_FEITA' };
      const e = await erroDe(svc.oferecer(presidente(), lojaA, { alocacaoId: a10 }));
      expect(e).toBeInstanceOf(ConflictException);
      expect(e.getResponse()).toEqual(ja);
      expect((await erroDe(svc.previa(presidente(), lojaA, { alocacaoId: a10 }))).getResponse()).toEqual(ja);
      expect({ saidas: saidas.length, links: await contar('trabalhador_link'), avisos: await contar('turno_oferecido_aviso') }).toEqual(antes);
      expect(await contar('turno_oferecido')).toBe(1);
    });

    it('a Escala mostra a oferta no turno (quando, quantos avisados e as respostas); o turno sem oferta vem sem ela', async () => {
      const [{ oferecido_em }] = await q(`select oferecido_em from turno_oferecido where id = $1`, [oferta10.id]);
      const lista: any[] = await escala.periodo(T, D(10), D(11), lojaA);
      const linha = lista.find((l) => l.id === a10);
      expect(linha.oferecido).toEqual({ id: oferta10.id, em: expect.any(Date), avisados: 4, pode: 0, naoPode: 0 });
      expect(linha.oferecido.em.getTime()).toBe(new Date(oferecido_em).getTime());
      expect(lista.find((l) => l.id === a11).oferecido).toBeNull();
      const doDia: any[] = await escala.findAll(T, D(10), lojaA);
      expect(doDia.map((l) => [l.id, l.oferecido?.avisados ?? null])).toEqual([[a10, 4]]);
      expect((await escala.findAll(T, D(10), lojaB)).map((l: any) => l.oferecido)).toEqual([null]);
      expect((await escala.periodo(T2, D(10), D(10))).map((l: any) => l.oferecido)).toEqual([null]);
    });

    it('a página do trabalhador: a loja, o primeiro nome e os turnos dele sem resposta; o "Posso" anota uma vez e a 2ª resposta devolve a 1ª', async () => {
      const r = await verPagina(codigo.ana);
      expect(r.status).toBe(200);
      expect(r.cache).toBe('no-store');
      expect(r.corpo).toEqual({
        loja: 'Burger da Praça · Centro',
        primeiroNome: 'Ana',
        convocacoes: [],
        ofertas: [
          {
            id: aviso.ana,
            data: D(10),
            dia: diaCurto(D(10)),
            horario: '19h às 3h',
            funcao: 'atendente de salão',
            texto: `${diaCurto(D(10))}, 19h às 3h · atendente de salão`,
          },
        ],
      });
      // A 1ª abertura fica anotada (só a 1ª). O instante vem em texto (o drizzle troca o leitor de data do pg ao nascer).
      const usado = async () => (await q(`select usado_em from trabalhador_link where codigo_hash = $1`, [hashDoCodigo(codigo.ana)]))[0].usado_em;
      const primeira = await usado();
      expect(primeira).not.toBeNull();
      expect(Number.isNaN(new Date(primeira).getTime())).toBe(false);
      await verPagina(codigo.ana);
      expect(await usado()).toBe(primeira);
      // O nome social na página (o Kauã usa "Kaio").
      expect((await verPagina(codigo.kaio)).corpo).toMatchObject({ primeiroNome: 'Kaio', ofertas: [{ id: aviso.kaio }] });

      const posso = fraseDaResposta('posso', { data: D(10), inicio: '19:00', fim: '03:00' });
      expect(posso).toBe(
        `Anotado: você pode no ${diaCurto(D(10))}, das 19h às 3h. Se a loja convocar, chega outra mensagem, com o "Aceito" e o "Não aceito".`,
      );
      expect(await responderPagina(codigo.ana, aviso.ana, { resposta: 'posso' })).toEqual({
        status: 200,
        corpo: { estado: 'anotada', resposta: 'posso', texto: posso },
      });
      expect(await responderPagina(codigo.ana, aviso.ana, { resposta: 'nao_posso' })).toEqual({
        status: 200,
        corpo: { estado: 'ja_respondida', resposta: 'posso', texto: posso },
      });
      expect((await verPagina(codigo.ana)).corpo.ofertas).toEqual([]);
      expect(await avisoDe(oferta10.id, gente.ana)).toMatchObject({ resposta: 'posso', respondido_por: 'pagina' });
      expect(await contagens(oferta10.id)).toEqual({ avisados: 4, pode: 1, nao_pode: 0 });
    });

    it('o link errado, vencido, de outra pessoa ou de quem saiu: a mesma resposta "Este link venceu", sem gravar; o corpo errado volta 400', async () => {
      for (const c of ['abc', novoCodigo(), 'A'.repeat(33), `${codigo.ana}x`]) {
        expect(await verPagina(c)).toMatchObject({ status: 404, corpo: VENCEU });
        expect(await responderPagina(c, aviso.bruno, { resposta: 'posso' })).toEqual({ status: 404, corpo: VENCEU });
      }
      // O aviso de outra pessoa pelo link da Ana; o id do aviso fora do formato.
      expect(await responderPagina(codigo.ana, aviso.bruno, { resposta: 'posso' })).toEqual({ status: 404, corpo: VENCEU });
      expect(await responderPagina(codigo.ana, 'nao-e-um-id', { resposta: 'posso' })).toEqual({ status: 404, corpo: VENCEU });
      // O link vencido (pela hora do banco) e o link de quem saiu da empresa.
      const vencido = novoCodigo();
      const daJo = novoCodigo();
      await q(
        `insert into trabalhador_link (tenant_id, unidade_id, colaborador_id, codigo_hash, vence_em)
         values ($1, $2, $3, $4, now() - interval '1 minute'), ($1, $2, $5, $6, now() + interval '1 day')`,
        [T, lojaA, gente.bruno, hashDoCodigo(vencido), gente.jo, hashDoCodigo(daJo)],
      );
      for (const c of [vencido, daJo]) {
        expect(await verPagina(c)).toMatchObject({ status: 404, corpo: VENCEU });
        expect(await responderPagina(c, aviso.bruno, { resposta: 'posso' })).toEqual({ status: 404, corpo: VENCEU });
      }
      // O corpo: só a resposta, "posso" ou "nao_posso".
      const invalido = (message: string) => ({ status: 400, corpo: { message, code: 'CORPO_INVALIDO' } });
      expect(await responderPagina(codigo.bruno, aviso.bruno, {})).toEqual(invalido('resposta: "posso" ou "nao_posso".'));
      expect(await responderPagina(codigo.bruno, aviso.bruno, { resposta: 'talvez' })).toEqual(invalido('resposta: "posso" ou "nao_posso".'));
      expect(await responderPagina(codigo.bruno, aviso.bruno, { resposta: 'posso', colaboradorId: gente.ana })).toEqual(
        invalido('Campo que a tela não manda: "colaboradorId".'),
      );
      expect(await responderPagina(codigo.bruno, aviso.bruno, [])).toEqual(invalido('O pedido precisa vir num objeto JSON.'));
      expect(await avisoDe(oferta10.id, gente.bruno)).toMatchObject({ resposta: null });
      expect(await contagens(oferta10.id)).toEqual({ avisados: 4, pode: 1, nao_pode: 0 });
    });

    it('o "Posso" / "Não posso" pelo WhatsApp: só o toque do Regem e do telefone da própria pessoa; o toque repetido devolve a 1ª resposta', async () => {
      const toque = (r: 'p' | 'n') => `of:${aviso.bruno}:${r}`;
      // O telefone de outra pessoa, a outra empresa, o que não é toque da oferta e o servidor da loja: segue o caminho de sempre.
      expect(await respostaDoTrabalhador(db, { tenantId: T, telefone: num(1), toque: toque('n') })).toEqual({ tratou: false });
      expect(await respostaDoTrabalhador(db, { tenantId: T2, telefone: num(2), toque: toque('n') })).toEqual({ tratou: false });
      for (const t of ['posso', `of:${aviso.bruno}:x`, 'of:abc:p', `cv:${aviso.bruno}:p`, null, 123])
        expect(await respostaDoTrabalhador(db, { tenantId: T, telefone: num(2), toque: t })).toEqual({ tratou: false });
      process.env.EDGE_MODE = 'true';
      try {
        expect(await respostaDoTrabalhador(db, { tenantId: T, telefone: num(2), toque: toque('n') })).toEqual({ tratou: false });
      } finally {
        delete process.env.EDGE_MODE;
      }
      expect(await avisoDe(oferta10.id, gente.bruno)).toMatchObject({ resposta: null });

      // O toque certo, do número sem o nono dígito (como alguns aparelhos mandam); o toque repetido (outro botão) vale a 1ª.
      expect(await respostaDoTrabalhador(db, { tenantId: T, telefone: '552199990002', toque: toque('n') })).toEqual({ tratou: true, responder: NAO_POSSO });
      expect(await respostaDoTrabalhador(db, { tenantId: T, telefone: num(2), toque: `of:${aviso.bruno.toUpperCase()}:P` })).toEqual({
        tratou: true,
        responder: NAO_POSSO,
      });
      expect(await avisoDe(oferta10.id, gente.bruno)).toMatchObject({ resposta: 'nao_posso', respondido_por: 'whatsapp' });
      expect(await contagens(oferta10.id)).toEqual({ avisados: 4, pode: 1, nao_pode: 1 });
    });

    it('o turno oferecido: as contagens, "Quem disse que pode" e o aviso de cada pessoa (sem telefone); outra loja, outra empresa e o módulo desligado não leem', async () => {
      const v: any = await svc.ver(gerente(), lojaA, oferta10.id);
      expect(v).toEqual({
        id: oferta10.id,
        alocacaoId: a10,
        unidadeId: lojaA,
        oferecidoEm: oferta10.enviadoEm,
        oferecidoPorNome: 'Rita Gerente',
        avisados: 4,
        pode: 1,
        naoPode: 1,
        semResposta: 2,
        quemPode: [{ colaboradorId: gente.ana, nome: 'Ana Lima', respondidoEm: expect.any(String) }],
        pessoas: [
          { colaboradorId: gente.ana, nome: 'Ana Lima', resposta: 'posso', respondidoEm: expect.any(String), respondidoPor: 'pagina', envio: 'enviado', motivo: null },
          {
            colaboradorId: gente.bruno,
            nome: 'Bruno Costa',
            resposta: 'nao_posso',
            respondidoEm: expect.any(String),
            respondidoPor: 'whatsapp',
            envio: 'enviado',
            motivo: null,
          },
          { colaboradorId: gente.carla, nome: 'Carla Dias', resposta: null, respondidoEm: null, respondidoPor: null, envio: 'sem_telefone', motivo: SEM_TELEFONE },
          {
            colaboradorId: gente.kaua,
            nome: 'Kaio Pausado',
            resposta: null,
            respondidoEm: null,
            respondidoPor: null,
            envio: 'equipe_na_conversa',
            motivo: EQUIPE_KAIO,
          },
        ],
      });
      expect(Date.parse(v.pessoas[0].respondidoEm)).toBeLessThanOrEqual(Date.parse(v.pessoas[1].respondidoEm));
      expect(JSON.stringify(v)).not.toContain('99999');
      // Com "Todas as lojas", o presidente lê.
      expect((await svc.ver(presidente(), null, oferta10.id)).id).toBe(oferta10.id);
      // O id fora do formato ou que não existe, a outra empresa, a outra loja e a loja fora do formato: 404.
      const casos: Array<[any, string | null, string]> = [
        [presidente(), lojaA, 'abc'],
        [presidente(), lojaA, randomUUID()],
        [presidente(T2), lojaC, oferta10.id],
        [presidente(T2), null, oferta10.id],
        [presidente(), lojaB, oferta10.id],
        [presidente(), 'loja-x', oferta10.id],
      ];
      for (const [quem, loja, id] of casos) {
        const e = await erroDe(svc.ver(quem, loja, id));
        expect(e).toBeInstanceOf(NotFoundException);
        expect(e.message).toBe('Oferta não encontrada.');
      }
      // O módulo desligado na loja da oferta: 403.
      await q(`update modulo_ativacao set ativo = false where tenant_id = $1 and unidade_id = $2 and modulo = 'contratacao'`, [T, lojaA]);
      try {
        expect(await erroDe(svc.ver(presidente(), lojaA, oferta10.id))).toBeInstanceOf(ForbiddenException);
      } finally {
        await q(`update modulo_ativacao set ativo = true where tenant_id = $1 and unidade_id = $2 and modulo = 'contratacao'`, [T, lojaA]);
      }
    });

    it('o turno que não está mais em aberto (ganhou pessoa, foi para ontem): sai da página, a resposta diz que fechou e nada é gravado', async () => {
      // A vaga ganhou pessoa na Escala.
      await q(`update escala_alocacao set colaborador_id = $2 where id = $1`, [a10, gente.hugo]);
      expect((await verPagina(codigo.kaio)).corpo.ofertas).toEqual([]);
      expect(await responderPagina(codigo.kaio, aviso.kaio, { resposta: 'posso' })).toEqual({ status: 409, corpo: ENCERRADA });
      expect(await respostaDoTrabalhador(db, { tenantId: T, telefone: num(11), toque: `of:${aviso.kaio}:p` })).toEqual({
        tratou: true,
        responder: FRASE_OFERTA_ENCERRADA,
      });
      expect(await avisoDe(oferta10.id, gente.kaua)).toMatchObject({ resposta: null });
      expect(await contagens(oferta10.id)).toEqual({ avisados: 4, pode: 1, nao_pode: 1 });

      // O turno oferecido e levado depois para ontem na Escala: o dia da loja já passou.
      const a17 = await vaga(17, { etiqueta: etqAT2 });
      const r17: any = await svc.oferecer(presidente(), lojaA, { alocacaoId: a17 });
      expect(r17.nomes).toEqual(['Ana Lima', 'Bruno Costa', 'Carla Dias', 'Kaio Pausado']);
      await q(`update escala_alocacao set data = $2 where id = $1`, [a17, D(-1)]);
      const ana17 = (await avisoDe(r17.id, gente.ana)).id;
      expect((await verPagina(codigo.ana)).corpo.ofertas).toEqual([]);
      expect(await responderPagina(codigo.ana, ana17, { resposta: 'posso' })).toEqual({ status: 409, corpo: ENCERRADA });
      expect(await respostaDoTrabalhador(db, { tenantId: T, telefone: num(1), toque: `of:${ana17}:n` })).toEqual({
        tratou: true,
        responder: FRASE_OFERTA_ENCERRADA,
      });
      expect(await avisoDe(r17.id, gente.ana)).toMatchObject({ resposta: null });
      expect(await contagens(r17.id)).toEqual({ avisados: 4, pode: 0, nao_pode: 0 });
    });

    it('qualquer link ainda válido da pessoa abre a página com os turnos dela; o vencido não; o turno excluído da Escala sai', async () => {
      const antes = saidas.length;
      const a15 = await vaga(15, { turno: tAlmoco });
      const a16 = await vaga(16, { turno: tAlmoco });
      const r15: any = await svc.oferecer(presidente(), lojaA, { alocacaoId: a15 });
      const r16: any = await svc.oferecer(presidente(), lojaA, { alocacaoId: a16 });
      expect(r15.nomes).toEqual(['Ana Lima', 'Bruno Costa', 'Carla Dias', 'Davi Menor', 'Kaio Pausado']);
      // O Davi não falou com a loja: os dois avisos foram pelo modelo, cada um com um link novo.
      const deDavi = saidas.slice(antes).filter((s) => s.para === num(4));
      expect(deDavi.map((s) => s.tipo)).toEqual(['interno', 'interno']);
      const [c15, c16] = deDavi.map((s) => String(s.conteudo.botoes.urlSufixo));
      expect(c15).not.toBe(c16);
      const davi15 = (await avisoDe(r15.id, gente.davi)).id;
      const davi16 = (await avisoDe(r16.id, gente.davi)).id;
      const linha = (id: string, n: number) => ({
        id,
        data: D(n),
        dia: diaCurto(D(n)),
        horario: '10h às 16h',
        funcao: 'atendente de salão',
        texto: `${diaCurto(D(n))}, 10h às 16h · atendente de salão`,
      });
      for (const c of [c15, c16])
        expect((await verPagina(c)).corpo).toEqual({
          loja: 'Burger da Praça · Centro',
          primeiroNome: 'Davi',
          convocacoes: [],
          ofertas: [linha(davi15, 15), linha(davi16, 16)],
        });

      // O 1º link venceu: não abre nem responde; o 2º responde o turno do 1º aviso.
      await q(`update trabalhador_link set vence_em = now() - interval '1 second' where codigo_hash = $1`, [hashDoCodigo(c15)]);
      expect(await verPagina(c15)).toMatchObject({ status: 404, corpo: VENCEU });
      expect(await responderPagina(c15, davi15, { resposta: 'posso' })).toEqual({ status: 404, corpo: VENCEU });
      expect((await responderPagina(c16, davi15, { resposta: 'posso' })).corpo).toMatchObject({ estado: 'anotada', resposta: 'posso' });
      // O turno excluído da Escala sai da página e não recebe resposta.
      await q(`update escala_alocacao set deleted_at = now() where id = $1`, [a16]);
      expect((await verPagina(c16)).corpo.ofertas).toEqual([]);
      expect(await responderPagina(c16, davi16, { resposta: 'posso' })).toEqual({ status: 409, corpo: ENCERRADA });
      expect(await contagens(r15.id)).toEqual({ avisados: 5, pode: 1, nao_pode: 0 });
      expect(await contagens(r16.id)).toEqual({ avisados: 5, pode: 0, nao_pode: 0 });
    });

    it('a antecedência pelo dia da loja: menos de 3 dias corridos é recusado; 3 ou 4 oferece sem o ✓; o aviso que a Meta não entregou volta como "não saiu"', async () => {
      const casos: Array<[number, string]> = [
        [2, 'Faltam 2 dias corridos. A convocação precisa de pelo menos 3.'],
        [1, 'Falta 1 dia corrido. A convocação precisa de pelo menos 3.'],
        [0, 'O turno é hoje. A convocação precisa de pelo menos 3 dias corridos.'],
        [-1, 'Este turno já passou.'],
      ];
      for (const [n, frase] of casos) {
        const a = await vaga(n);
        const e = await erroDe(svc.oferecer(presidente(), lojaA, { alocacaoId: a }));
        expect(e).toBeInstanceOf(BadRequestException);
        expect(e.getResponse()).toEqual({ message: frase, code: 'OFERTA_ANTECEDENCIA' });
        const pv: any = await svc.previa(presidente(), lojaA, { alocacaoId: a });
        expect(pv).toMatchObject({ antecedencia: { dias: n, ok: false, frase }, bloqueio: frase, podeOferecer: false });
        expect(await q(`select id from turno_oferecido where escala_alocacao_id = $1`, [a])).toEqual([]);
      }
      // 4 dias: oferece, sem o ✓; o Edu volta a receber (fora das férias) e o Davi não (o turno toca a noite).
      const a4 = await vaga(4);
      const pv4: any = await svc.previa(presidente(), lojaA, { alocacaoId: a4 });
      expect(pv4).toMatchObject({ antecedencia: { dias: 4, ok: 'aviso', texto: '4 dias corridos', frase: null }, bloqueio: null, podeOferecer: true });
      expect(pv4.quemRecebe.map((p: any) => p.nome)).toEqual(['Ana Lima', 'Bruno Costa', 'Carla Dias', 'Edu Ferias', 'Kaio Pausado']);

      // 3 dias, de dia: oferecido a seis pessoas.
      const a3 = await vaga(3, { turno: tAlmoco });
      const antes = saidas.length;
      const r3: any = await svc.oferecer(presidente(), lojaA, { alocacaoId: a3 });
      expect(r3.envios.map((e: any) => [e.nome, e.resultado])).toEqual([
        ['Ana Lima', 'enviado'],
        ['Bruno Costa', 'enviado'],
        ['Carla Dias', 'sem_telefone'],
        ['Davi Menor', 'enviado'],
        ['Edu Ferias', 'enviado'],
        ['Kaio Pausado', 'equipe_na_conversa'],
      ]);
      const novas = saidas.slice(antes);
      const sEdu = novas.find((s) => s.para === num(5))!;
      const sAna = novas.find((s) => s.para === num(1))!;
      expect([sEdu.tipo, sAna.tipo]).toEqual(['interno', 'opcoes']);

      // O webhook da Meta: "sent" e "delivered" não mudam nada; o "failed" do aviso do Edu vira "falhou" (ERR-1769).
      const meta = new WhatsappCloudService(db);
      const status = (id: string, s: string) => ({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-teste',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  statuses: [{ id, status: s, recipient_id: num(5), ...(s === 'failed' ? { errors: [{ code: 131026, title: 'Message undeliverable' }] } : {}) }],
                },
              },
            ],
          },
        ],
      });
      await meta.processar(status(sEdu.id, 'sent'));
      await meta.processar(status(sEdu.id, 'delivered'));
      expect((await avisoDe(r3.id, gente.edu)).envio).toBe('enviado');
      await meta.processar(status(sEdu.id, 'failed'));
      expect(await avisoDe(r3.id, gente.edu)).toMatchObject({ envio: 'falhou', wamid: sEdu.id });
      // O "failed" de outra mensagem e o que chega ao servidor da loja não mexem nos avisos.
      await meta.processar(status(`wamid.f3.${randomUUID()}`, 'failed'));
      process.env.EDGE_MODE = 'true';
      try {
        await meta.processar(status(sAna.id, 'failed'));
      } finally {
        delete process.env.EDGE_MODE;
      }
      expect((await avisoDe(r3.id, gente.ana)).envio).toBe('enviado');
      const v: any = await svc.ver(presidente(), lojaA, r3.id);
      expect(v.pessoas.find((p: any) => p.nome === 'Edu Ferias')).toMatchObject({ envio: 'falhou', motivo: NAO_RESPONDEU });
      expect(v.pessoas.find((p: any) => p.nome === 'Ana Lima')).toMatchObject({ envio: 'enviado', motivo: null });
    });

    it('o canal da loja: o modelo esperando a Meta, o modelo que não existe (pedido à Meta), a Meta recusando, a conexão por QR Code e a loja sem WhatsApp', async () => {
      const PENDENTE =
        'O modelo do aviso ainda espera a aprovação da Meta: agora o aviso só sai para quem falou com a loja nas últimas 24 ' +
        'horas. Para os outros, o Regem monta a mensagem para você mandar pelo seu WhatsApp.';
      const motivoPendente = 'O modelo do aviso ainda espera a aprovação da Meta, e Bruno não falou com a loja nas últimas 24 horas. Mande pelo seu WhatsApp.';
      const motivoQr = 'A loja usa a conexão por QR Code: o aviso não sai sozinho por ela (arrisca o número da loja). Mande pelo seu WhatsApp.';
      const motivoSemWhatsapp = 'A loja não tem o WhatsApp ligado ao Regem: mande pelo seu WhatsApp.';
      const oferecerEm = async (n: number) => {
        const a = await vaga(n);
        const pv: any = await svc.previa(presidente(), lojaA, { alocacaoId: a });
        const antes = saidas.length;
        const r: any = await svc.oferecer(presidente(), lojaA, { alocacaoId: a });
        return { pv, r, novas: saidas.slice(antes) };
      };
      const resultados = (r: any) => r.envios.map((e: any) => [e.nome, e.resultado, e.motivo]);
      const waMeDoBruno = /^https:\/\/wa\.me\/5521999990002\?text=/;
      try {
        // 1. O modelo esperando a aprovação: sai só para quem está na janela (a Ana, com os botões).
        await q(`update whatsapp_template set status = 'pendente' where tenant_id = $1 and nome = 'turno_disponivel'`, [T]);
        const v1 = await oferecerEm(19);
        expect(v1.pv.aviso).toBe(PENDENTE);
        expect(resultados(v1.r)).toEqual([
          ['Ana Lima', 'enviado', null],
          ['Bruno Costa', 'sem_modelo', motivoPendente],
          ['Carla Dias', 'sem_telefone', SEM_TELEFONE],
          ['Kaio Pausado', 'equipe_na_conversa', EQUIPE_KAIO],
        ]);
        expect(v1.novas.map((s) => [s.tipo, s.para])).toEqual([['opcoes', num(1)]]);
        expect(v1.r.envios[1].waMe).toMatch(waMeDoBruno);
        expect(await avisoDe(v1.r.id, gente.bruno)).toMatchObject({ envio: 'sem_modelo', wamid: null });
        expect(modelosPedidos).toEqual([]);

        // 2. A loja sem o modelo (ligou a API oficial antes dele existir): o mesmo, e o Regem pede o modelo à Meta.
        await q(`delete from whatsapp_template where tenant_id = $1 and nome = 'turno_disponivel'`, [T]);
        const v2 = await oferecerEm(20);
        expect(v2.pv.aviso).toBe(PENDENTE);
        expect(resultados(v2.r)[1]).toEqual(['Bruno Costa', 'sem_modelo', motivoPendente]);
        expect(modelosPedidos).toEqual([`${T}:turno_disponivel`]);

        // 3. O modelo aprovado e a Meta recusando o envio ao Bruno: "falhou", com o wa.me; a Ana sai.
        await modeloAprovado();
        falharPara.add(num(2));
        const v3 = await oferecerEm(21);
        expect(v3.pv.aviso).toBeNull();
        expect(resultados(v3.r).slice(0, 2)).toEqual([
          ['Ana Lima', 'enviado', null],
          ['Bruno Costa', 'falhou', NAO_RESPONDEU],
        ]);
        expect(v3.r.envios[1].waMe).toMatch(waMeDoBruno);
        expect(await avisoDe(v3.r.id, gente.bruno)).toMatchObject({ envio: 'falhou', wamid: null });
        falharPara.clear();

        // 4. A conexão por QR Code: nada sai sozinho; cada um com o wa.me pronto.
        await q(
          `update cardapio_config set provedor = 'evolution', evolution_instancia = $2, wa_cloud_phone_id = null where tenant_id = $1 and unidade_id is null`,
          [T, `f3-${randomUUID()}`],
        );
        const v4 = await oferecerEm(22);
        expect(v4.pv.aviso).toBe(
          'A loja usa a conexão por QR Code: o aviso não sai sozinho por ela (arrisca o número da loja). Depois de oferecer, ' +
            'mande pelo seu WhatsApp: o Regem monta a mensagem de cada pessoa.',
        );
        expect(v4.novas).toEqual([]);
        expect(resultados(v4.r)).toEqual([
          ['Ana Lima', 'sem_modelo', motivoQr],
          ['Bruno Costa', 'sem_modelo', motivoQr],
          ['Carla Dias', 'sem_telefone', SEM_TELEFONE],
          ['Kaio Pausado', 'sem_modelo', motivoQr],
        ]);
        expect(v4.r.faixa).toBe('4 avisos não saíram pelo WhatsApp da loja: mande pelo seu WhatsApp.');
        const waAna = String(v4.r.envios[0].waMe);
        expect(waAna.startsWith('https://wa.me/5521999990001?text=')).toBe(true);
        const c22 = codigoNo(textoDoWaMe(waAna));
        expect(textoDoWaMe(waAna)).toBe(
          `${corpoDoAviso({ loja: 'Burger da Praça · Centro', data: D(22), inicio: '19:00', fim: '03:00', funcao: 'Atendente de salão' })}` +
            `\n\nPara responder "Posso" ou "Não posso", abra:\n${ENDERECO}/t/${c22}`,
        );
        expect((await q(`select colaborador_id::text as c from trabalhador_link where codigo_hash = $1`, [hashDoCodigo(c22)]))[0].c).toBe(gente.ana);

        // 5. A loja sem o WhatsApp ligado ao Regem.
        await q(
          `update cardapio_config set provedor = 'cloud', evolution_instancia = null, wa_cloud_phone_id = null where tenant_id = $1 and unidade_id is null`,
          [T],
        );
        const v5 = await oferecerEm(23);
        expect(v5.pv.aviso).toBe(
          'A loja não tem o WhatsApp ligado ao Regem. Depois de oferecer, mande pelo seu WhatsApp: o Regem monta a mensagem de cada pessoa.',
        );
        expect(v5.novas).toEqual([]);
        expect(resultados(v5.r)).toEqual([
          ['Ana Lima', 'sem_modelo', motivoSemWhatsapp],
          ['Bruno Costa', 'sem_modelo', motivoSemWhatsapp],
          ['Carla Dias', 'sem_telefone', SEM_TELEFONE],
          ['Kaio Pausado', 'sem_modelo', motivoSemWhatsapp],
        ]);
        expect(modelosPedidos).toEqual([`${T}:turno_disponivel`]);
      } finally {
        falharPara.clear();
        await q(
          `update cardapio_config set provedor = 'cloud', evolution_instancia = null, wa_cloud_phone_id = $2 where tenant_id = $1 and unidade_id is null`,
          [T, PHONE_ID],
        );
        await modeloAprovado();
      }
    });

    it('duas ofertas do mesmo turno ao mesmo tempo: uma oferece, a outra recebe 409; um aviso e um link por pessoa (V98)', async () => {
      const a18 = await vaga(18);
      const links = await contar('trabalhador_link');
      const antes = saidas.length;
      const c = await pool.connect();
      let resultados: PromiseSettledResult<any>[] = [];
      try {
        await c.query('begin');
        await c.query(`select id from escala_alocacao where id = $1 for update`, [a18]);
        const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
        const duas = Promise.allSettled([
          svc.oferecer(presidente(), lojaA, { alocacaoId: a18 }),
          svc.oferecer(gerente(), lojaA, { alocacaoId: a18 }),
        ]);
        // As duas presas atrás da conexão do teste (a vaga travada): só então ela solta.
        expect(await presasAtras(pid, 2)).toBe(true);
        await c.query('commit');
        resultados = await duas;
      } finally {
        await c.query('rollback').catch(() => {});
        c.release();
      }
      const ok = resultados.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<any>[];
      const nao = resultados.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(ok).toHaveLength(1);
      expect(nao).toHaveLength(1);
      expect(ok[0].value.avisados).toBe(4);
      expect(nao[0].reason).toBeInstanceOf(ConflictException);
      expect(nao[0].reason.getResponse()).toEqual({ message: 'Este turno já foi oferecido.', code: 'OFERTA_JA_FEITA' });
      const ofertas = await q(`select id::text as id, avisados from turno_oferecido where escala_alocacao_id = $1`, [a18]);
      expect(ofertas).toEqual([{ id: ok[0].value.id, avisados: 4 }]);
      expect(Number((await q(`select count(*)::int as n from turno_oferecido_aviso where turno_oferecido_id = $1`, [ofertas[0].id]))[0].n)).toBe(4);
      expect(await contar('trabalhador_link')).toBe(links + 4);
      expect(saidas.length - antes).toBe(2);
    });

    it('duas respostas ao mesmo aviso ao mesmo tempo: grava uma, a outra devolve a 1ª; a contagem sobe uma vez (V98)', async () => {
      const [{ id: oferta18 }] = await q(
        `select o.id::text as id from turno_oferecido o join escala_alocacao e on e.id = o.escala_alocacao_id
          where o.tenant_id = $1 and e.data = $2 and e.etiqueta_id = $3`,
        [T, D(18), etqAT],
      );
      const ana18 = (await avisoDe(oferta18, gente.ana)).id;
      const c = await pool.connect();
      let resultados: PromiseSettledResult<any>[] = [];
      try {
        await c.query('begin');
        await c.query(`select id from turno_oferecido_aviso where id = $1 for update`, [ana18]);
        const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
        const duas = Promise.allSettled([
          pagina.responder(codigo.ana, ana18, { resposta: 'posso' }),
          pagina.responder(codigo.ana, ana18, { resposta: 'nao_posso' }),
        ]);
        expect(await presasAtras(pid, 2)).toBe(true);
        await c.query('commit');
        resultados = await duas;
      } finally {
        await c.query('rollback').catch(() => {});
        c.release();
      }
      expect(resultados.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      const valores = (resultados as PromiseFulfilledResult<any>[]).map((r) => r.value);
      expect(valores.map((v) => v.estado).sort()).toEqual(['anotada', 'ja_respondida']);
      const primeira = valores.find((v) => v.estado === 'anotada').resposta;
      expect(valores.map((v) => v.resposta)).toEqual([primeira, primeira]);
      expect((await avisoDe(oferta18, gente.ana)).resposta).toBe(primeira);
      const cont = await contagens(oferta18);
      expect(cont.pode + cont.nao_pode).toBe(1);
      expect(primeira === 'posso' ? cont.pode : cont.nao_pode).toBe(1);
    });
  });
});
