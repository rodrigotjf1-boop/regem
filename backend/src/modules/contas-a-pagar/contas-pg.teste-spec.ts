import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { crc16Pix, lerBoleto, modulo10, modulo11Bancario, type BoletoLido } from '../../common/boleto';
import { cifrar } from '../../common/cifra-segredo';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO, somarDias } from '../../common/data';
import * as schema from '../../db/schema';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { FornecedorService } from '../fornecedor/fornecedor.service';
import { AvisoAoPresidenteService } from './aviso-ao-presidente.service';
import { ContasAPagarService } from './contas-a-pagar.service';
import { ContasDeTodoMesService } from './contas-de-todo-mes.service';
import { ContasLeituraService } from './contas-leitura.service';
import { ContasParaAvisarService } from './contas-para-avisar.service';
import { ContasPeloMisterService } from './contas-pelo-mister.service';
import { FornecedorRecebeService } from './fornecedor-recebe.service';
import { GravacaoDasContas } from './gravacao-das-contas.service';
import { PinDasContasService } from './pin-das-contas.service';
import { QuemCobraService } from './quem-cobra.service';
import { QuemRecebeService } from './quem-recebe.service';
import { VoltaDasContasService } from './volta-das-contas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS de Contas a pagar com Postgres (não roda sozinho: o jest pega só `.spec.ts`). As tabelas que são só da nuvem sobem num
// schema próprio de cada spec (LIC-088, ERR-451); o Financeiro, os Fornecedores e o caixa são os do banco de teste, com os serviços de
// verdade. Tudo aqui é inventado: os CNPJs têm raiz 99.99x, que não existe, e nenhum boleto é de ninguém.

export const URL_PG = process.env.TEST_PG_URL;
export const PIN = '730951';
export const PIN_DO_GERENTE = '482613';
export const PIN_ERRADO = '111222';
export const codigo = (code: string) => ({ response: expect.objectContaining({ code }) });
export const DIA = hojeISO();
export const emDias = (n: number): string => somarDias(DIA, n);

const MIGRATIONS = [
  '439_mister_documento.sql',
  '441_mister_nota.sql',
  '518_mister_documento_codigo_unico.sql',
  '499_banco_e_repasses.sql',
  '526_banco_retificacao.sql',
  '598_mister_pin_de_aprovacao.sql',
  '613_contas_a_pagar_conferencia.sql',
];
export const lerMigration = (arq: string): string => readFileSync(join(__dirname, '../../../../database/migrations', arq), 'utf8');

/** Um CNPJ de raiz que não existe, com os dígitos certos. `filial` = o estabelecimento (0001 é a matriz). */
export function cnpjDeTeste(n: number, filial = '0001'): string {
  const base = `9999${String(n).padStart(4, '0')}${filial}`;
  const dv = (s: string): string => {
    let peso = s.length - 7;
    let soma = 0;
    for (const c of s) {
      soma += Number(c) * peso;
      peso = peso === 2 ? 9 : peso - 1;
    }
    const r = soma % 11;
    return String(r < 2 ? 0 : 11 - r);
  };
  const um = dv(base);
  return `${base}${um}${dv(base + um)}`;
}

const lido = (codigoDeBarras: string): BoletoLido => {
  const l = lerBoleto(codigoDeBarras);
  if (!l.ok) throw new Error(`o boleto de teste não fecha: ${l.explicacao}`);
  return l;
};
let campoLivre = 0;
/** Um boleto bancário que confere: banco, valor e vencimento no próprio código, e um campo livre que não se repete. */
export function boletoDeTeste(o: { banco?: string; centavos: number; vencimento: string }): BoletoLido {
  const dias = Math.round((Date.parse(`${o.vencimento}T00:00:00Z`) - Date.UTC(2025, 1, 22)) / 86_400_000);
  const semDv = `${o.banco ?? '001'}9${String(1000 + dias).padStart(4, '0')}${String(o.centavos).padStart(10, '0')}${String(++campoLivre).padStart(25, '0')}`;
  return lido(`${semDv.slice(0, 4)}${modulo11Bancario(semDv)}${semDv.slice(4)}`);
}
/** Uma conta de consumo (arrecadação): o segmento 3 é energia e gás; o vencimento não está no código. */
export function contaDeConsumo(o: { segmento?: number; empresa: string; centavos: number }): BoletoLido {
  const semDv = `8${o.segmento ?? 3}6${String(o.centavos).padStart(11, '0')}${o.empresa.padStart(4, '0')}${String(++campoLivre).padStart(25, '0')}`;
  return lido(`${semDv.slice(0, 3)}${modulo10(semDv)}${semDv.slice(3)}`);
}
/** O texto de um QR Code do Pix: a chave (estático) e o nome de quem recebe. */
export function pixDeTeste(chave: string, nome: string, centavos?: number): string {
  const c = (id: string, v: string) => `${id}${String(v.length).padStart(2, '0')}${v}`;
  const corpo = `${c('00', '01')}${c('26', c('00', 'br.gov.bcb.pix') + c('01', chave))}${c('52', '0000')}${c('53', '986')}${centavos ? c('54', (centavos / 100).toFixed(2)) : ''}${c('58', 'BR')}${c('59', nome)}${c('60', 'CIDADE')}6304`;
  return `${corpo}${crc16Pix(corpo)}`;
}

export interface EmpresaDeTeste {
  t: string;
  centro: string;
  praia: string;
  /** Dois presidentes com o PIN de aprovação e um sem. */
  paulo: AuthUser;
  pedro: AuthUser;
  pia: AuthUser;
  /** O gerente do Centro (com o PIN, sem "Ver valores em R$") e a da Praia (que vê valores). */
  gerson: AuthUser;
  greta: AuthUser;
}

/**
 * Os serviços de verdade, montados à mão, num schema só desta spec. Com `conexoes: 1`, o que consultar ou auditar por fora da transação
 * enquanto ela está aberta não acha conexão livre e falha em 3 segundos (V136): em produção isso só aparece com o pool cheio.
 */
export function montarContas(nome: string, { conexoes = 8 }: { conexoes?: number } = {}) {
  const SCHEMA = `teste_${nome}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  /** O nome das conexões desta spec: no CI, os arquivos dividem o banco, e a espera de `juntos` conta só as daqui (V72). */
  const SESSAO = `${nome}-${process.pid}`;
  const admin = new Pool({ connectionString: URL_PG });
  // O `PGOPTIONS` entra junto: rodar também com PGOPTIONS="-c timezone=UTC", o fuso do banco do CI (V46).
  const pool = new Pool({
    connectionString: URL_PG, options: `${process.env.PGOPTIONS ?? ''} -c search_path=${SCHEMA},public`.trim(), application_name: SESSAO,
    max: conexoes, ...(conexoes === 1 ? { connectionTimeoutMillis: 3_000 } : {}),
  });
  const db = drizzle(pool, { schema }) as any;
  const q = async (texto: string, params: unknown[] = []): Promise<any[]> => (await pool.query(texto, params)).rows;
  const auditados: any[] = [];
  const auditoria = {
    // Grava de verdade: o teto de PIN errado do dia conta por ela.
    registrar: async (e: any) => {
      auditados.push(e);
      await q(`insert into audit_log (tenant_id, actor_id, tipo, acao, detalhe) values ($1, $2, $3, $4, $5)`, [e.tenantId, e.atorId ?? null, e.tipo, e.acao, JSON.stringify(e.detalhe ?? {})]);
    },
  } as any;
  /** A cidade de cada loja (na vida real, do cadastro fiscal): o teste escolhe. */
  const cidades = new Map<string, { uf: string; codigoMunicipio: number | null; municipio: string | null }>();
  const regras = { lugaresDasLojas: async (_t: string, lojas: string[]) => new Map(lojas.filter((l) => cidades.has(l)).map((l) => [l, { lugar: cidades.get(l)! }])) } as any;

  const financeiro = new FinanceiroService(db, auditoria, {} as any);
  const fornecedores = new FornecedorService(db);
  const quemRecebe = new QuemRecebeService(db, regras);
  const gravacao = new GravacaoDasContas(db, quemRecebe, financeiro, fornecedores, auditoria);
  const pin = new PinDasContasService(db, auditoria);
  const contas = new ContasAPagarService(db, gravacao, quemRecebe, pin);
  const leitura = new ContasLeituraService(db);
  const recebe = new FornecedorRecebeService(db, quemRecebe, gravacao, pin, auditoria);
  const quemCobra = new QuemCobraService(db, gravacao, pin, auditoria);
  const deTodoMes = new ContasDeTodoMesService(db, leitura, gravacao, auditoria);
  const volta = new VoltaDasContasService(db, gravacao, quemRecebe);
  const peloMister = new ContasPeloMisterService(db, gravacao, quemRecebe, financeiro, auditoria);
  const aviso = new AvisoAoPresidenteService(db, gravacao);
  const paraAvisar = new ContasParaAvisarService(db, leitura);

  const antes = { edge: process.env.EDGE_MODE, chave: process.env.CONTAS_CONFERIDAS, segredos: process.env.SEGREDOS_CHAVE };
  const empresas: string[] = [];

  const aplicar = (arquivos: readonly string[]) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        let r: any = null;
        for (const [i, a] of arquivos.entries()) r = await c.query(i === 0 ? comTravaDaEmpresa(lerMigration(a)) : lerMigration(a));
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });

  return {
    SCHEMA, pool, db, q, auditados, auditoria, cidades,
    financeiro, fornecedores, quemRecebe, gravacao, pin, contas, leitura, recebe, quemCobra, deTodoMes, volta, peloMister, aviso, paraAvisar,
    aplicar,

    /** No `beforeAll`: como na nuvem, com a conferência ligada e a chave dos segredos de teste. */
    async subir(): Promise<void> {
      delete process.env.EDGE_MODE;
      process.env.CONTAS_CONFERIDAS = '1';
      process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
      await admin.query(`create schema ${SCHEMA}`);
      await aplicar(MIGRATIONS);
    },

    async descer(): Promise<void> {
      for (const [k, v] of [['EDGE_MODE', antes.edge], ['CONTAS_CONFERIDAS', antes.chave], ['SEGREDOS_CHAVE', antes.segredos]] as const)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      await admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
      for (const tabela of ['lancamento_caixa', 'titulo_financeiro', 'fornecedor', 'colaborador', 'funcao', 'unidade'])
        if (empresas.length) await admin.query(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      if (empresas.length) await admin.query(`delete from empresa where id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.end();
      await admin.end();
    },

    /** Uma empresa com duas lojas e as pessoas, já com a conferência valendo nela (a primeira volta da rotina). */
    async novaEmpresa(o: { comecada?: boolean; umaLojaSo?: boolean } = {}): Promise<EmpresaDeTeste> {
      const t = randomUUID();
      const umId = async (texto: string, params: unknown[]): Promise<string> => (await q(texto, params))[0].id;
      await q(`insert into empresa (id, nome) values ($1, $2)`, [t, `teste contas ${t.slice(0, 6)}`]);
      empresas.push(t);
      const centro = await umId(`insert into unidade (tenant_id, nome) values ($1, 'Centro') returning id::text as id`, [t]);
      const praia = o.umaLojaSo ? centro : await umId(`insert into unidade (tenant_id, nome) values ($1, 'Praia') returning id::text as id`, [t]);
      const dono = await umId(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Dono', 'presidente') returning id::text as id`, [t]);
      const gerencia = await umId(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Gerente', 'gerente') returning id::text as id`, [t]);
      const pessoa = async (n: string, categoria: 'presidente' | 'gerente', loja: string, pinDela: string | null, permissoes: Record<string, unknown> = {}): Promise<AuthUser> => {
        const id = await umId(
          `insert into colaborador (tenant_id, nome, unidade_id, vinculo, status, funcao_id) values ($1, $2, $3, 'clt', 'ativo', $4) returning id::text as id`,
          [t, n, loja, categoria === 'presidente' ? dono : gerencia],
        );
        if (pinDela)
          await q(`insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, $4)`, [t, id, await bcrypt.hash(pinDela, 4), cifrar('frase de teste')]);
        return { tenantId: t, colaboradorId: id, categoria, nome: n, permissoes } as any;
      };
      const e: EmpresaDeTeste = {
        t, centro, praia,
        paulo: await pessoa('Paulo', 'presidente', centro, PIN),
        pedro: await pessoa('Pedro', 'presidente', centro, PIN),
        pia: await pessoa('Pia', 'presidente', centro, null),
        gerson: await pessoa('Gerson', 'gerente', centro, PIN_DO_GERENTE),
        greta: await pessoa('Greta', 'gerente', praia, PIN_DO_GERENTE, { ver_financeiro: true }),
      };
      if (o.comecada !== false) await volta.volta(t);
      return e;
    },

    /** Um fornecedor do cadastro, posto direto no banco: o retrato dele nasce na volta seguinte da rotina. */
    async fornecedor(e: EmpresaDeTeste, o: { nome: string; cnpj?: string | null; telefone?: string | null; email?: string | null }): Promise<string> {
      const [f] = await q(`insert into fornecedor (tenant_id, nome, cnpj, telefone, email) values ($1, $2, $3, $4, $5) returning id::text as id`, [e.t, o.nome, o.cnpj ?? null, o.telefone ?? null, o.email ?? null]);
      return f.id;
    },

    /** Lança à mão com o PIN de quem é: a conta entra ou fica segurada. */
    lancar(u: AuthUser, unidade: string | null, o: Record<string, unknown>) {
      return contas.lancarAMao(u, unidade, { chave: `chave-${randomUUID()}`, descricao: 'Conta de teste', categoria: 'fornecedor', pin: u.categoria === 'gerente' ? PIN_DO_GERENTE : PIN, ...o } as any);
    },

    /** O boleto pago do fornecedor: lançado e baixado pela tela, com o PIN. É assim que o Regem aprende o banco e a média dele. */
    async pagou(e: EmpresaDeTeste, fornecedorId: string, o: { banco?: string; centavos: number; vencimento?: string; vezes?: number }): Promise<string[]> {
      const ids: string[] = [];
      for (let i = 0; i < (o.vezes ?? 1); i++) {
        const b = boletoDeTeste({ banco: o.banco, centavos: o.centavos, vencimento: o.vencimento ?? emDias(5) });
        const r = await contas.lancarAMao(e.paulo, null, {
          chave: `chave-${randomUUID()}`, descricao: 'Compra de antes', categoria: 'fornecedor', valor: o.centavos / 100, vencimento: b.vencimento, fornecedorId, lojaId: e.centro, linhaDigitavel: b.linhaDigitavel, pin: PIN,
        } as any);
        if (!r.tituloId) throw new Error(`a conta de antes não entrou nas contas: ${JSON.stringify(r)}`);
        const { versao } = await leitura.ver(e.paulo, null, r.id);
        await contas.baixaComPin(e.paulo, null, r.id, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, versao, pin: PIN });
        ids.push(r.id);
      }
      return ids;
    },

    /** O papel que o Mister leu (a linha que a foto deixa no banco), sem passar pela IA. */
    async documento(
      e: EmpresaDeTeste,
      o: {
        tipo?: 'boleto' | 'conta'; beneficiario?: string | null; cnpj?: string | null; boleto?: BoletoLido | null; centavos?: number | null; vencimento?: string | null; motivo?: string;
        situacao?: string; lojaId?: string | null; dados?: Record<string, unknown>;
      },
    ): Promise<string> {
      const [d] = await q(
        `insert into mister_documento (tenant_id, unidade_id, colaborador_id, wamid, tipo, situacao, motivo, linha_digitavel, codigo_barras, beneficiario, valor_centavos, vencimento, dados)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id::text as id`,
        [
          e.t, o.lojaId === undefined ? e.centro : o.lojaId, e.paulo.colaboradorId, `wamid.${randomUUID()}`, o.tipo ?? 'boleto', o.situacao ?? 'confirmar', o.motivo ?? 'sozinho',
          o.boleto?.linhaDigitavel ?? null, o.boleto?.codigoDeBarras ?? null, o.beneficiario ?? null, o.centavos ?? o.boleto?.valorCentavos ?? null, o.vencimento ?? o.boleto?.vencimento ?? null,
          JSON.stringify({ ...(o.cnpj ? { cnpj: o.cnpj } : {}), ...(o.dados ?? {}) }),
        ],
      );
      return d.id;
    },

    /** Linhas do extrato da loja, como Financeiro › Banco e repasses as guarda (saída = valor negativo). */
    async extrato(e: EmpresaDeTeste, loja: string, linhasDoBanco: { centavos: number; data: string; descricao: string }[], ate: string = DIA): Promise<string[]> {
      await q(`insert into banco_conta (tenant_id, unidade_id, banco, final) values ($1, $2, '341', '0000') on conflict do nothing`, [e.t, loja]);
      const [{ id: contaDoBanco }] = await q(`select id from banco_conta where tenant_id = $1 and unidade_id = $2`, [e.t, loja]);
      const [{ id: arquivo }] = await q(`insert into banco_importacao (tenant_id, unidade_id, conta_id, arquivo_hash, periodo_de, periodo_ate) values ($1, $2, $3, $4, $5, $6) returning id`, [e.t, loja, contaDoBanco, randomUUID(), emDias(-30), ate]);
      const ids: string[] = [];
      for (const l of linhasDoBanco) {
        const [n] = await q(
          `insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, valor_centavos, descricao, descricao_hash) values ($1, $2, $3, $4, $5, $6, $7, $8, 'x') returning id::text as id`,
          [e.t, loja, contaDoBanco, arquivo, randomUUID(), l.data, -l.centavos, l.descricao],
        );
        ids.push(n.id);
      }
      return ids;
    },

    /** A versão da conta que ESTA pessoa está vendo na gaveta. */
    versao: async (u: AuthUser, id: string, unidade: string | null = null): Promise<string> => (await leitura.ver(u, unidade, id)).versao,

    /**
     * Pedidos que se cruzam DE VERDADE (V72, V98): a conexão do teste segura a linha, todos chegam e ficam presos atrás dela, e só então
     * ela solta. "Ao mesmo tempo" sem isso passa por sorte. A tabela do schema da spec vai com o nome dele (`SCHEMA`). A trava se solta
     * também quando algo aqui falha: presa, ela derrubaria os outros arquivos do CI (ERR-1946).
     */
    async juntos<T>(segura: string, params: unknown[], pedidos: readonly (() => Promise<T>)[]): Promise<PromiseSettledResult<T>[]> {
      const c = await admin.connect();
      try {
        await c.query('begin');
        await c.query(segura, params);
        const pid = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
        const todos = Promise.allSettled(pedidos.map((p) => p()));
        for (let i = 0; ; i++) {
          const { n } = (await admin.query(
            `with recursive presas(p) as (
               select a.pid from pg_stat_activity a where a.application_name = $2 and $1 = any(pg_blocking_pids(a.pid))
               union
               select a.pid from pg_stat_activity a join presas on presas.p = any(pg_blocking_pids(a.pid)) where a.application_name = $2
             ) select count(*)::int as n from presas`, [pid, SESSAO])).rows[0];
          if (n >= pedidos.length) break;
          if (i > 600) {
            await c.query('rollback'); // antes de esperar por eles: estão presos nesta trava
            throw new Error(`só ${n} de ${pedidos.length} pedidos chegaram: ${JSON.stringify((await todos).map((x: any) => x.reason?.message ?? x.value))}`);
          }
          await new Promise((r) => setTimeout(r, 25));
        }
        await c.query('commit');
        return await todos;
      } finally {
        await c.query('rollback').catch(() => {});
        c.release();
      }
    },

    // ── o que ficou no banco ──
    /** A conta que nasceu de um documento do Mister. */
    contaDoDocumento: async (documentoId: string): Promise<any> => (await q(`select * from conta_pagar where documento_id = $1`, [documentoId]))[0],
    conta: async (id: string): Promise<any> => (await q(`select * from conta_pagar where id = $1`, [id]))[0],
    contaDoTitulo: async (tituloId: string): Promise<any> => (await q(`select * from conta_pagar where titulo_id = $1`, [tituloId]))[0],
    // A coluna do valor não tem casas fixas: "480" e "480.00" são o mesmo dinheiro.
    titulos: (t: string) => q(`select id::text as id, status, valor::numeric(14, 2)::text as valor, vencimento::text as vencimento, descricao, categoria, fornecedor_id::text as fornecedor_id, unidade_id::text as unidade_id, origem from titulo_financeiro where tenant_id = $1 and tipo = 'pagar' order by created_at, id`, [t]),
    caixa: (t: string) => q(`select titulo_id::text as titulo_id, tipo, forma, round(valor * 100)::int as centavos, estorno_de is not null as estorno from lancamento_caixa where tenant_id = $1 order by created_at, id`, [t]),
    trilha: async (contaId: string): Promise<string[]> => (await q(`select acao from conta_pagar_evento where conta_id = $1 order by criado_em, id`, [contaId])).map((l) => l.acao),
    baixas: (contaId: string) => q(`select situacao, prova, banco_lancamento_id::text as linha, valor_centavos::int as centavos, pago_em::text as dia from conta_pagar_baixa where conta_id = $1 order by criado_em, id`, [contaId]),
  };
}
export type ContasDeTeste = ReturnType<typeof montarContas>;
