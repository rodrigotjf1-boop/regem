import 'reflect-metadata';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Pool, type PoolClient } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { perfilPadrao } from '../../auth/permissoes';
import { cifrar } from '../../common/cifra-segredo';
import { NA_ESPERA_CURTA, apagarEsquemaDeTeste, comEsperaCurta, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import * as schema from '../../db/schema';
import { itensDaConvencao, resumoDaConvencao, type ItemDigitado } from './convencao';
import { EQUIPE, FERIADOS, FERIADOS_DA_CIDADE, HOJE, ITENS_DO_RIO, RIO } from './equipe-do-prototipo.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O banco de verdade da `prazos-pessoas-pg.spec.ts`. SCHEMA PRÓPRIO: as tabelas só da nuvem (a Contratação, o calendário, o PIN de
// aprovação, os papéis e as daqui) rodam num schema só da spec, e o resto (empresa, loja, pessoa, escala, ponto, venda) vem do banco,
// que no CI é dividido com as outras specs.

export const URL_PG = process.env.TEST_PG_URL;
export const SCHEMA = `teste_prazos_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

/** Só o relógio para: o que o `pg` e o Nest usam para esperar continua de verdade. */
export const SO_O_RELOGIO: any[] = [
  'nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance',
];

const PASTA = join(__dirname, '../../../../database/migrations');
/** Na ordem em que a nuvem as recebeu. */
const CADEIA = [
  '389_vagas_e_candidatos', '397_candidato_distancia', '419_mister_avisos', '427_candidato_confirmacao', '430_vaga_abertura', '461_calendario_da_loja',
  '576_colaborador_dados_pessoais', '580_pre_entrevista', '581_vaga_clt', '583_admissao', '584_contrato', '588_ponto_secullum',
  '598_mister_pin_de_aprovacao', '602_vencimentos', '617_leitor_de_documentos',
];
export const DESTA_FRENTE = '625_prazos_das_pessoas';
export const A_DA_GORJETA = '636_gorjeta_do_mes';

/** O que a spec apaga entre um teste e outro, dos filhos para os pais. As lojas, os turnos e as funções ficam. */
const ENTRE_UM_E_OUTRO = [
  'gorjeta_evento', 'gorjeta_parte', 'gorjeta_fechamento', 'gorjeta_funcao', 'gorjeta_regra', 'gorjeta_ajuste',
  'prazo_pessoa_evento', 'prazo_pessoa_comprovante', 'prazo_pessoa_ferias', 'prazo_pessoa_convencao_loja', 'prazo_pessoa_convencao',
  'prazo_pessoa_dados', 'prazo_pessoa_ajuste', 'prazo_pessoa_pin', 'mister_aprovacao', 'mister_aviso_regra', 'vencimento_papel', 'contrato_envelope', 'admissao',
  'ponto_afastamento', 'funcao_piso', 'evento_loja', 'comanda', 'tarefa_instancia', 'ponto_marcacao', 'secullum_marcacao', 'dia_especial', 'escala_alocacao', 'escala_regra',
  'contador', 'colaborador',
];

export type LinhaDaConferencia = { objeto: string; ok: boolean };

/** Uma loja com o que a escala dela precisa. */
export interface LojaDoTeste {
  id: string;
  turno: string;
  setor: string;
}

/** Quem está na empresa: a equipe do protótipo pelo apelido do desenho, a convenção que as duas lojas seguem, e quem mexe na tela. */
export interface Cenario {
  gente: Record<string, string>;
  convencao: string;
  presidente: AuthUser;
  /** Da Loja Centro. Presta serviço como PJ: ele mesmo não tem prazo nenhum. */
  gerente: AuthUser;
}

export class BancoDosPrazos {
  admin!: Pool;
  pool!: Pool;
  db: any;
  /** As empresas da spec: a do protótipo e a vizinha, que nunca pode aparecer. */
  readonly T = randomUUID();
  readonly T2 = randomUUID();
  conferencia: LinhaDaConferencia[] = [];
  conferenciaDaGorjeta: LinhaDaConferencia[] = [];
  /** As duas do protótipo. */
  centro!: LojaDoTeste;
  norte!: LojaDoTeste;
  private readonly funcoes = new Map<string, string>();

  q = async (texto: string, valores: any[] = []): Promise<any[]> => (await this.pool.query(texto, valores)).rows as any[];

  async montar(): Promise<void> {
    this.admin = new Pool({ connectionString: URL_PG, max: 2 });
    await this.admin.query(`create schema ${SCHEMA}`);
    this.pool = new Pool({ connectionString: URL_PG, max: 8, application_name: SCHEMA, options: `-c search_path=${SCHEMA},public -c timezone=UTC` });
    this.db = drizzle(this.pool, { schema });
    for (const nome of CADEIA) await this.aplicar(nome);
    this.conferencia = await this.duasVezes(DESTA_FRENTE);
    this.conferenciaDaGorjeta = await this.duasVezes(A_DA_GORJETA);
    await this.q(`insert into empresa (id, nome) values ($1, 'Bar do Teste'), ($2, 'Outra empresa do teste')`, [this.T, this.T2]);
    this.centro = await this.loja(this.T, 'Loja Centro');
    this.norte = await this.loja(this.T, 'Loja Norte');
  }

  async desmontar(): Promise<void> {
    await this.pool?.end();
    if (!this.admin) return;
    await this.admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    const delas = [[this.T, this.T2]];
    for (const t of ['comanda', 'dia_especial', 'ponto_ajuste', 'ponto_marcacao', 'tarefa_instancia', 'escala_alocacao', 'escala_regra', 'etiqueta', 'turno', 'contador', 'colaborador', 'perfil_acesso', 'funcao', 'setor', 'unidade'])
      await this.admin.query(`delete from ${t} where tenant_id = any($1::uuid[])`, delas).catch(() => {});
    // A trilha da auditoria não se apaga: a empresa de teste fica, sem nada dentro.
    await this.admin.query(`delete from empresa where id = any($1::uuid[])`, delas).catch(() => {});
    await this.admin.end();
  }

  /** Entre um teste e outro, ninguém e nada do anterior. */
  async limpar(): Promise<void> {
    await this.esvaziar(ENTRE_UM_E_OUTRO);
  }

  /**
   * Um comando por vez, e de novo quando o banco o derruba por impasse (ERR-481): apagar uma pessoa segura a `empresa` e espera as tabelas que
   * apontam para ela, e a migration que outra spec aplica no mesmo banco segura a tabela nova e espera a `empresa`.
   */
  async esvaziar(tabelas: readonly string[], empresas: readonly string[] = [this.T, this.T2]): Promise<void> {
    for (const t of tabelas) await repetirNoImpasse(() => this.q(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]), { tentativas: 8 });
  }

  /** A migration da frente roda duas vezes, como quando o dono repete o Run, e devolve a conferência da segunda. */
  private async duasVezes(nome: string): Promise<LinhaDaConferencia[]> {
    await this.aplicar(nome);
    const r = await this.aplicar(nome);
    return (Array.isArray(r) ? r[r.length - 1] : r).rows;
  }

  protected aplicar(nome: string): Promise<any> {
    return this.aplicarTexto(readFileSync(join(PASTA, `${nome}.sql`), 'utf8'));
  }

  /** O texto de uma migration, inteiro ou só uma tabela dela: a `empresa` travada primeiro, e de novo no impasse (ERR-377). */
  protected aplicarTexto(sql: string): Promise<any> {
    const texto = comTravaDaEmpresa(comEsperaCurta(sql));
    return repetirNaCorridaDeCatalogo(async () => {
      const c = await this.pool.connect();
      try {
        await c.query('begin');
        const r: any = await c.query(texto);
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    }, ...NA_ESPERA_CURTA);
  }

  // ─── Quem existe na empresa ─────────────────────────────────────────────────────────

  /** Grava uma linha com estes campos e devolve o id dela. */
  async novo(tabela: string, campos: Record<string, unknown>): Promise<string> {
    const nomes = Object.keys(campos);
    const [{ id }] = await this.q(`insert into ${tabela} (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, Object.values(campos));
    return id;
  }

  async loja(t: string, nome: string): Promise<LojaDoTeste> {
    const id = await this.novo('unidade', { tenant_id: t, nome });
    const turno = await this.novo('turno', { tenant_id: t, unidade_id: id, nome: 'Noite', hora_inicio: '18:00', hora_fim: '23:00' });
    return { id, turno, setor: await this.novo('setor', { tenant_id: t, unidade_id: id, nome: 'Salão' }) };
  }

  /** A função pelo nome, uma por empresa: os guardas leem o nível no banco a cada sessão, não no token. */
  async funcao(t: string, nome: string, nivel = 'execucao'): Promise<string> {
    const chave = `${t} ${nome} ${nivel}`;
    if (!this.funcoes.has(chave)) this.funcoes.set(chave, await this.novo('funcao', { tenant_id: t, nome, categoria: nivel }));
    return this.funcoes.get(chave)!;
  }

  async pessoa(t: string, nome: string, loja: LojaDoTeste | null, o: { nivel?: string; vinculo?: string; funcao?: string } = {}): Promise<string> {
    const funcaoId = await this.funcao(t, o.funcao ?? 'Atendente', o.nivel);
    return this.novo('colaborador', { tenant_id: t, nome, unidade_id: loja?.id ?? null, funcao_id: funcaoId, vinculo: o.vinculo ?? 'clt' });
  }

  /** Quem entra no app, com as permissões de fábrica do nível. Sem vínculo de empregado, para não ter prazo nenhum. */
  async usuario(t: string, nome: string, nivel: 'presidente' | 'gerente' | 'supervisao' | 'execucao', loja: LojaDoTeste | null, vinculo = 'pj'): Promise<AuthUser> {
    return {
      tenantId: t, colaboradorId: await this.pessoa(t, nome, loja, { nivel, vinculo, funcao: `Quem é ${nivel}` }), categoria: nivel, nome, unidadeId: loja?.id ?? null,
      permissoes: perfilPadrao(nivel).permissoes,
    } as AuthUser;
  }

  /** O PIN de aprovação dela, com a frase secreta cifrada (a chave é só deste teste). */
  async comPin(u: AuthUser, pin: string): Promise<void> {
    process.env.SEGREDOS_CHAVE ||= Buffer.alloc(32, 7).toString('base64');
    await this.novo('mister_aprovacao', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, pin_hash: await bcrypt.hash(pin, 4), frase: cifrar('Lua cheia no quintal') });
  }

  /** Um turno dela na Escala, já com a presença. */
  async alocada(colaboradorId: string, loja: LojaDoTeste, dia: string, presenca = 'presente'): Promise<string> {
    const [{ t, etiqueta }] = await this.q(
      `select c.tenant_id::text as t, (select r.etiqueta_id::text from escala_regra r where r.colaborador_id = c.id limit 1) as etiqueta from colaborador c where c.id = $1`, [colaboradorId],
    );
    return this.novo('escala_alocacao', { tenant_id: t, unidade_id: loja.id, data: dia, turno_id: loja.turno, etiqueta_id: etiqueta, colaborador_id: colaboradorId, presenca });
  }

  /** Os dias em que ela folga, pela regra da Escala. */
  async escala(colaboradorId: string, loja: LojaDoTeste, folgas: readonly number[], jornada = '5x2', inicio = '2024-01-01'): Promise<string> {
    const [{ t, funcao }] = await this.q(`select tenant_id::text as t, funcao_id::text as funcao from colaborador where id = $1`, [colaboradorId]);
    const etiqueta = await this.novo('etiqueta', { tenant_id: t, unidade_id: loja.id, setor_id: loja.setor, funcao_id: funcao, sigla: 'T', contador: 1 + this.etiquetas++ });
    return this.novo('escala_regra', {
      tenant_id: t, unidade_id: loja.id, colaborador_id: colaboradorId, etiqueta_id: etiqueta, turno_id: loja.turno, jornada_tipo: jornada,
      folgas_semana: JSON.stringify(folgas), data_inicio: inicio, data_fim: '2030-12-31',
    });
  }
  private etiquetas = 0;

  /** A admissão feita pela Contratação do Regem. */
  async contratada(t: string, colaboradorId: string, o: { inicio: string | null; vinculo?: string; salario?: number; situacao?: string }): Promise<string> {
    const { vinculo = 'clt_5x2', situacao = 'pronta' } = o;
    const intermitente = vinculo === 'intermitente';
    return this.novo('admissao', {
      tenant_id: t, colaborador_id: colaboradorId, vinculo, funcao_nome: 'Atendente', situacao, data_inicio: o.inicio,
      salario_mes_centavos: intermitente ? null : (o.salario ?? 190000), hora_dia_centavos: intermitente ? 1000 : null, hora_noite_centavos: intermitente ? 1200 : null,
      pronta_em: situacao === 'pronta' ? `${HOJE}T12:00:00Z` : null,
      encerrada_em: situacao === 'encerrada' ? `${HOJE}T12:00:00Z` : null, encerramento_motivo: situacao === 'encerrada' ? 'desistiu' : null,
    });
  }

  /** O que a loja disse de uma pessoa, já gravado. */
  async ditos(t: string, colaboradorId: string, d: { admissao?: string | null; contrato?: string | null; salario?: number | null; ferias?: string | null; licenca?: string | null }): Promise<void> {
    const com = (v: unknown): string | null => (v == null ? null : 'informado');
    await this.novo('prazo_pessoa_dados', {
      tenant_id: t, colaborador_id: colaboradorId, admissao: d.admissao ?? null, admissao_origem: com(d.admissao), contrato: d.contrato ?? null, contrato_origem: com(d.contrato),
      salario_centavos: d.salario ?? null, salario_origem: com(d.salario), ultimas_ferias: d.ferias ?? null, ferias_origem: com(d.ferias),
      licenca_prevista: d.licenca ?? null, licenca_anotada_em: d.licenca ? '2026-12-18' : null,
    });
  }

  /** A convenção do protótipo: digitada, conferida como está e seguida pelas duas lojas. */
  async convencao(o: { itens?: ItemDigitado[]; conferida?: boolean; lojas?: LojaDoTeste[]; papel?: string } = {}): Promise<string> {
    const { itens = ITENS_DO_RIO, conferida = true, lojas = [this.centro, this.norte], papel = null } = o;
    const id = await this.novo('prazo_pessoa_convencao', {
      tenant_id: this.T, nome: 'Convenção do Rio', papel_id: papel, itens: JSON.stringify(itens), guardada_em: '2026-12-22', conferida_em: conferida ? '2026-12-22T15:00:00Z' : null,
      conferida_por_nome: conferida ? 'Paula Presidente' : null, conferida_resumo: conferida ? resumoDaConvencao(itensDaConvencao([], itens)) : null,
    });
    for (const l of lojas) await this.novo('prazo_pessoa_convencao_loja', { unidade_id: l.id, tenant_id: this.T, convencao_id: id });
    return id;
  }

  /**
   * A equipe do protótipo (`equipe-do-prototipo.teste-spec.ts`) gravada pelas tabelas de onde o servidor a lê: o cadastro, a Escala, o
   * piso, os afastamentos, o desligamento, os feriados da cidade e o que a loja disse.
   */
  async equipeDoPrototipo(): Promise<Cenario> {
    const { T } = this;
    const gente: Record<string, string> = {};
    for (const { loja, p } of EQUIPE) {
      const dela = loja.id === 'centro' ? this.centro : this.norte;
      const id = (gente[p.id] = await this.pessoa(T, p.nome, dela, { funcao: p.funcao }));
      if (p.admissao || p.salario !== null)
        await this.ditos(T, id, { admissao: p.admissao, contrato: p.contrato, salario: p.salario, ferias: p.ultimasFerias, licenca: p.licenca?.dia });
      if (p.folgas) await this.escala(id, dela, p.folgas.diasDaSemana);
      for (const a of p.afastamentos) await this.novo('ponto_afastamento', { tenant_id: T, colaborador_id: id, primeiro_dia: a.primeiroDia, dias: a.dias });
      if (p.saiuEm) await this.q(`update colaborador set desligamento_data = $2, desligamento_tipo = 'sem_justa_causa' where id = $1`, [id, p.saiuEm]);
      // A loja disse o contrato dele já na segunda parte da experiência.
      if (p.experiencia?.renovada)
        await this.novo('prazo_pessoa_evento', { tenant_id: T, colaborador_id: id, tipo: 'falta', chave: `falta:${id}`, acao: 'dados', campos: ['contrato'], dia: '2026-12-22' });
    }
    for (const funcao of ['Garçonete', 'Garçom'])
      await this.novo('funcao_piso', { tenant_id: T, funcao_id: await this.funcao(T, funcao), valor_mes: RIO.piso / 100, vigencia_inicio: RIO.inicio });
    for (const dia of FERIADOS_DA_CIDADE) await this.novo('dia_especial', { tenant_id: T, data: dia, tipo: 'feriado', nome: FERIADOS.get(dia) });
    return { gente, convencao: await this.convencao(), presidente: await this.usuario(T, 'Paula Presidente', 'presidente', null), gerente: await this.usuario(T, 'Gil Gerente', 'gerente', this.centro) };
  }

  // ─── O que dá errado, e o que acontece junto ──────────────────────────────────────────────

  /** O banco que falha na instrução que contém este trecho: a prova do "tudo ou nada", com o banco de verdade por baixo. */
  queFalha(trecho: string): any {
    const dialeto = new PgDialect();
    const embrulhar = (alvo: any): any =>
      new Proxy(alvo, {
        get(o, chave) {
          if (chave === 'execute')
            return async (c: any) => {
              if (dialeto.sqlToQuery(c).sql.replace(/\s+/g, ' ').includes(trecho)) throw new Error(`falha de propósito: ${trecho}`);
              return o.execute(c);
            };
          if (chave === 'transaction') return (fn: any, ...resto: any[]) => o.transaction((tx: any) => fn(embrulhar(tx)), ...resto);
          const v = o[chave];
          return typeof v === 'function' ? v.bind(o) : v;
        },
      });
    return embrulhar(this.db);
  }

  /**
   * O cruzamento de verdade (V72): a conexão do teste segura a trava, as tarefas partem, e só quando TODAS estão presas atrás dela a
   * trava sai. Conta só as sessões desta spec (ERR-1946).
   */
  async aoMesmoTempo<V>(segurar: (c: PoolClient) => Promise<unknown>, tarefas: Array<() => Promise<V>>): Promise<Array<PromiseSettledResult<V>>> {
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await segurar(c);
      const [{ pid }] = (await c.query('select pg_backend_pid() as pid')).rows;
      const soltas = Promise.allSettled(tarefas.map((t) => t()));
      let presas = 0;
      try {
        for (let volta = 0; presas < tarefas.length; volta++) {
          if (volta > 800) throw new Error(`só ${presas} de ${tarefas.length} esperaram a trava`);
          await new Promise((r) => setTimeout(r, 10));
          const { rows } = await this.admin.query(
            `with recursive presos(pid) as (
               select pid from pg_stat_activity where application_name = $2 and $1::int = any(pg_blocking_pids(pid))
               union
               select a.pid from pg_stat_activity a join presos p on p.pid = any(pg_blocking_pids(a.pid)) where a.application_name = $2)
             select count(*)::int as n from presos`,
            [pid, SCHEMA],
          );
          presas = Number(rows[0].n);
        }
      } finally {
        await c.query('rollback');
      }
      return await soltas;
    } finally {
      c.release();
    }
  }
}

/** A recusa esperada, pelo código que a tela lê. */
export async function recusaDe(p: Promise<unknown>, code: string): Promise<any> {
  const e: any = await p.then(
    (v) => ({ message: `não recusou: ${JSON.stringify(v)?.slice(0, 200)}` }),
    (x) => x,
  );
  const corpo = e?.getResponse?.();
  expect(corpo?.code ?? e?.message).toBe(code);
  return corpo;
}
