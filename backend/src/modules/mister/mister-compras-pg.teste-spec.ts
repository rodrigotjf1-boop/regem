import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import type { Permissoes } from '../../auth/permissoes';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { abrirABancada, type Consulta } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { AGORA } from '../compras-prontas/compras-prontas.teste-spec';
import { FotosDeMentira, montarOsServicos, RedeDeMentira } from '../compras-prontas/envio/envio.bancada.teste-spec';
import { PrecosService } from '../compras-prontas/precos.service';
import { semLinksNoTexto } from './mister-agente.regras';
import { PREFIXO_DAS_COMPRAS } from './mister-compras';
import type { FerramentaDasCompras } from './mister-compras-ferramentas';
import { MisterComprasService } from './mister-compras.service';
import { MisterEntradaService, type Desfecho, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterTelaService } from './mister-tela.service';
import type { RespostaNaTela } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS das compras no Mister, com Postgres (não roda sozinho: o jest pega só `.spec.ts`). A entrada, o número, as propostas, as
// ferramentas e as compras são os serviços de verdade; de mentira, só a rede: o que sairia no WhatsApp do Mister e o e-mail ao fornecedor.
// O instante da história (a terça do protótipo, às 7h) vai em cada chamada das compras; o do Mister é o de agora, o mesmo do banco: assim a
// spec passa em qualquer dia (ERR-2070). As tabelas do Mister são só da nuvem: sobem num esquema desta spec. Tudo aqui é inventado.

export const DO_MISTER = [
  '415_ia_por_empresa.sql', '417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '428_mister_proposta.sql',
  '433_mister_proposta_link.sql', '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '447_mister_jeito.sql', '452_mister_vigia.sql', '468_mister_desligamento.sql', '472_mister_regra.sql', '476_mister_sessao_pin.sql',
  '478_mister_padrao.sql', '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '574_mister_cache_e_citacao.sql', '592_mister_diario.sql', '595_mister_para_voce.sql',
];
const AMBIENTE: Readonly<Record<string, string>> = { MISTER_AVISOS_LIGADOS: '1', JWT_SECRET: 'segredo-de-teste-das-compras-no-mister', RESEND_API_KEY: 're_de_mentira' };
const lerMigration = (arq: string): string => readFileSync(join(__dirname, '../../../../database/migrations', arq), 'utf8');

/** O que saiu no WhatsApp do Mister. */
export interface Dita { para: string; texto: string; botoes?: { id: string; titulo: string }[]; link?: { titulo: string; url: string }; proposta?: string }
/** O id do botão, como a mensagem o levou. */
export const botao = (d: Pick<Dita, 'botoes'> | undefined, titulo: string): string => {
  const achado = d?.botoes?.find((b) => b.titulo === titulo);
  if (!achado) throw new Error(`a mensagem não tem o botão "${titulo}": ${(d?.botoes ?? []).map((b) => b.titulo).join(', ') || 'nenhum'}`);
  return achado.id;
};
/** O desfecho sem a hora, que é a do relógio de quem roda. */
export const semHora = (t: string): string => t.replace(/\b\d\d:\d\d\b/, 'HH:MM');

/** `mais`: as migrations de outra parte do Mister que a spec também usa. */
export async function abrirOMisterDasCompras(nome: string, mais: readonly string[] = []) {
  const esquema = `teste_${nome.replace(/-/g, '_')}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const antes = Object.keys(AMBIENTE).map((k) => [k, process.env[k]] as const);
  const bancada = await abrirABancada(nome, { envio: true });
  Object.assign(process.env, AMBIENTE);
  // O `PGOPTIONS` entra junto: vale também rodar com o fuso do banco do CI (V46).
  const pool = new Pool({ connectionString: process.env.TEST_PG_URL, application_name: nome, max: 10, options: `${process.env.PGOPTIONS ?? ''} -c search_path=${esquema},public`.trim() });
  const db: any = drizzle(pool, { schema });
  const q: Consulta = async (texto, valores = []) => (await pool.query(texto, valores)).rows;

  const fechar = async (empresas: readonly string[]): Promise<void> => {
    await pool.end();
    // As tabelas do Mister apontam para as pessoas, e as pessoas, para o perfil: nesta ordem não sobra linha no banco dividido.
    await bancada.q(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
    await bancada.q('update colaborador set perfil_acesso_id = null where tenant_id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await bancada.q('delete from perfil_acesso where tenant_id = any($1::uuid[])', [empresas]).catch(() => undefined);
    await bancada.fechar(empresas);
    for (const [k, v] of antes)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  };
  try {
    await bancada.q(`create schema ${esquema}`);
    await repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        for (const [i, arq] of [...DO_MISTER, ...mais].entries()) await c.query(i ? lerMigration(arq) : comTravaDaEmpresa(lerMigration(arq)));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    });
  } catch (e) {
    await fechar([]);
    throw e;
  }

  // ── os serviços ─────────────────────────────────────────────────────────────

  /** `parado`: o Mister pausado pela empresa. `qr`: a conexão que não tem botões. `agora`: o instante da história. */
  const estado = { parado: false, qr: false, agora: AGORA };
  const ditas: Dita[] = [];
  /** O que seguiu para a IA responder. */
  const perguntas: string[] = [];
  const modulos: any = { ativo: async () => true };
  const rede = new RedeDeMentira();
  const fotos = new FotosDeMentira();
  const s = montarOsServicos(db, rede, undefined, { fotos });

  const numero = Object.assign(new MisterNumeroService(db), {
    ler: async () => ({ ligado: true, provedor: estado.qr ? 'evolution' : 'oficial' }),
    enviarResposta: async (para: string, r: Omit<Dita, 'para'>) => {
      ditas.push({ para, ...r });
      return { wamid: `wamid.${randomUUID()}`, pelo: 'meta' };
    },
  }) as unknown as MisterNumeroService;
  const fila: any = { enfileirar: async (_dono: unknown, texto: string) => !!perguntas.push(texto), limiteDeMidia: async () => null };
  const entrada = new MisterEntradaService(db, numero, modulos, fila, s.auditoria, { parado: async () => estado.parado } as any);
  const propostas = new MisterPropostasService(db, numero, entrada, undefined, s.auditoria, modulos);
  const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({}));
  const tela = new MisterTelaService(db);
  const precos = new PrecosService(db, s.auditoria);
  const compras = new MisterComprasService(
    db, ferramentas, propostas, entrada, numero, s.pedidos, precos, s.cotacoes, s.diferencas, s.fornecedores, s.envios, s.pin, modulos, new MisterPreferenciaService(db),
  );
  propostas.onModuleInit();
  compras.onModuleInit();
  // As mesmas portas, com o instante da história.
  entrada.registrarBotao(PREFIXO_DAS_COMPRAS, (id, quem) => compras.tocar(id, quem, estado.agora));
  entrada.registrarEnviar('compras', (texto, quem) => compras.enviar(texto, quem, estado.agora));
  propostas.registrarCompras((p) => compras.executar(p, estado.agora));
  ferramentas.registrarCompras((qual, e, en, loja) => compras.atender(qual, e, en, loja, estado.agora));

  // ── as pessoas ──────────────────────────────────────────────────────────────

  const telefones = new Map<string, string>();
  const telefoneDe = (u: AuthUser): string => {
    const t = telefones.get(u.colaboradorId);
    if (!t) throw new Error(`${u.nome} não está com o Mister`);
    return t;
  };
  const lojaDe = async (u: AuthUser): Promise<string | null> => (await q('select unidade_id::text as loja from colaborador where id = $1', [u.colaboradorId]))[0].loja;
  const comoTocou = async (u: AuthUser): Promise<QuemTocou> => ({
    telefone: telefoneDe(u), wamid: null, vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId, unidadeId: await lojaDe(u), nivel: u.categoria as any, empresa: 'Burger da Praça' }],
  });
  const escopo = async (u: AuthUser): Promise<EscopoDoMister> => {
    const e = await ferramentas.escopo(u.tenantId, u.colaboradorId, telefoneDe(u));
    if (!e) throw new Error(`o Mister não reconhece ${u.nome}`);
    return e;
  };

  const ateSair = async <R>(oQue: string, olhar: () => R | undefined | Promise<R | undefined>): Promise<R> => {
    for (let i = 0; i < 400; i++) {
      const r = await olhar();
      if (r !== undefined) return r;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    throw new Error(`${oQue} não saiu`);
  };
  /** O que o Mister disse a esta pessoa desde ali, e no que deu: a execução corre depois da resposta. */
  const desde = (u: AuthUser, de0: number) => ({
    ditas: ditas.slice(de0).filter((d) => d.para === telefoneDe(u)),
    fim: () => ateSair('o desfecho', () => ditas.slice(de0).find((d) => d.para === telefoneDe(u) && /^(✅ Feito às|Não deu:)/.test(d.texto))?.texto),
  });
  const chega = async (u: AuthUser, m: { texto: string; botaoId?: string; encaminhada?: boolean }) => {
    const de0 = ditas.length;
    const fez: Desfecho = await entrada.receber({ telefone: telefoneDe(u), texto: m.texto, botaoId: m.botaoId ?? null, wamid: `wamid.${randomUUID()}`, codigoDoModelo: null, midia: null, cita: null, ...(m.encaminhada ? { encaminhada: true } : {}) } as any);
    return { fez, ...desde(u, de0) };
  };
  const dono = (e: EscopoDoMister) => ({ tenantId: e.tenantId, colaboradorId: e.colaboradorId, unidadeId: e.presa, nivel: e.nivel, verValores: e.verValores });
  const codigoDe = (d: Dita): string => /\/m\/([A-Za-z0-9_-]{32})$/.exec(d.link?.url ?? '')?.[1] ?? '';

  return {
    ...bancada, db, q, daSemente: bancada.q, s, rede, fotos, estado, ditas, perguntas, numero, entrada, propostas, ferramentas, compras, telefoneDe, comoTocou, escopo, fechar,

    /** A pessoa com o Mister no celular. O telefone é sorteado: a entrada o procura em todas as empresas do banco (ERR-2066). */
    async ligar(...quem: AuthUser[]): Promise<void> {
      for (const u of quem) {
        const telefone = `5500${String(randomInt(1e9)).padStart(9, '0')}`;
        await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', now())`, [u.tenantId, u.colaboradorId, telefone]);
        telefones.set(u.colaboradorId, telefone);
      }
    },
    /** Um perfil de acesso só dela, no lugar do padrão do nível. */
    async comPerfil(u: AuthUser, permissoes: Permissoes): Promise<void> {
      const [{ id }] = await q('insert into perfil_acesso (tenant_id, nome, nivel, permissoes) values ($1, $2, $3, $4) returning id', [u.tenantId, `Perfil de ${u.nome}`, u.categoria, permissoes]);
      await q('update colaborador set perfil_acesso_id = $2 where id = $1', [u.colaboradorId, id]);
    },

    /** A pessoa escreve no WhatsApp. */
    digita: (u: AuthUser, texto: string, o: { encaminhada?: boolean } = {}) => chega(u, { texto, ...o }),
    /** A pessoa toca num botão no WhatsApp. */
    toca: (u: AuthUser, botaoId: string) => chega(u, { texto: '', botaoId }),
    /** A IA chama a ferramenta, e o agente manda em seguida a mensagem que ela deixou pronta, com a cópia que a citação usa. */
    async chama(u: AuthUser, qual: FerramentaDasCompras, en: Record<string, unknown> = {}, o: { tela?: boolean } = {}): Promise<{ r: ResultadoDaFerramenta; ditas: { texto: string; botoes?: { id: string; titulo: string }[] }[] }> {
      const e = await escopo(u);
      const r = await ferramentas.executar({ ...e, ...(o.tela ? { naTela: true } : {}) }, qual, en);
      const guardar = { tenantId: u.tenantId, unidadeId: e.presa, colaboradorId: u.colaboradorId, tipo: 'resposta' as const };
      const mandar = async (): Promise<void> => {
        for (const m of r.mensagens ?? [])
          await numero.enviar(telefoneDe(u), { texto: semLinksNoTexto(m.texto), ...(m.botoes?.length ? { botoes: m.botoes } : {}) }, { ...guardar, ...(m.memoria ? { texto: m.memoria } : {}) });
      };
      const de0 = ditas.length;
      if (!o.tela) {
        await mandar();
        return { r, ditas: ditas.slice(de0) };
      }
      const { respostas } = await numero.comEco(telefoneDe(u), mandar, { tudo: true });
      await tela.guardar(dono(e), respostas);
      return { r, ditas: respostas as { texto: string }[] };
    },
    /** A pessoa escreve na conversa da tela. Nula: não é comando, e segue como pergunta. */
    async digitaNaTela(u: AuthUser, texto: string): Promise<RespostaNaTela[] | null> {
      const respostas = await entrada.comandoPelaTela(await comoTocou(u), texto);
      if (respostas) await tela.guardar(dono(await escopo(u)), respostas);
      return respostas;
    },
    /** Um aviso do Mister, com a cópia que ele guarda. */
    async avisa(u: AuthUser, texto: string): Promise<void> {
      await numero.enviar(telefoneDe(u), { texto }, { tenantId: u.tenantId, unidadeId: await lojaDe(u), colaboradorId: u.colaboradorId, tipo: 'aviso' });
    },

    /** A página do PIN: o que ela mostra e, com o PIN, no que deu. */
    pagina: (d: Dita) => propostas.verPeloLink(codigoDe(d)),
    async digitaOPin(u: AuthUser, d: Dita, pin: string): Promise<string> {
      const de0 = ditas.length;
      const vista = await propostas.autorizarPeloLink(codigoDe(d), pin);
      return vista.erro ?? desde(u, de0).fim();
    },
    propostasDe: (t: string): Promise<any[]> =>
      q(`select id::text as id, procedimento, nivel, situacao, unidade_id::text as loja, parametros, resultado from mister_proposta where tenant_id = $1 order by criada_em, id`, [t]),
    ateSair,
  };
}
export type MisterDasCompras = Awaited<ReturnType<typeof abrirOMisterDasCompras>>;
