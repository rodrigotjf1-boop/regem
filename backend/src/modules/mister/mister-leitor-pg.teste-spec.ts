import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { NA_ESPERA_CURTA, apagarEsquemaDeTeste, comEsperaCurta, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO } from '../../common/data';
import * as schema from '../../db/schema';
import { FalhaDaIa } from '../ia/ia-empresa.service';
import { mimeDoPapel } from '../vencimentos/arquivo-do-papel';
import { RECURSO_DA_LEITURA_DO_PAPEL } from '../vencimentos/leitura-do-papel';
import { CaixaDoPresidenteService } from '../vencimentos/leitor/caixa.service';
import { LeitorConsultaService } from '../vencimentos/leitor/leitor-consulta.service';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import { AUTO, pdfDeTeste, type PapelDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { MisterAcoesService } from './mister-acoes.service';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { situacoesDoLeitor } from './mister-avisos-leitor.leitura';
import { MisterAvisosService } from './mister-avisos.service';
import type { QuemMandou, QuemTocou, ResultadoDaMidia } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import type { Botao } from './mister-leitor';
import { MisterLeitorCaixaService } from './mister-leitor-caixa.service';
import { MisterLeitorConsultaService } from './mister-leitor-consulta.service';
import { MisterLeitorService } from './mister-leitor.service';
import { MisterMidiaService } from './mister-midia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterVencimentosService } from './mister-vencimentos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do papel da loja na conversa do Mister, com Postgres (não roda sozinho: o jest pega só `.spec.ts`). O leitor, a caixa do
// presidente, as propostas, os avisos e as ferramentas são os serviços de verdade; de mentira, só a IA (responde o que cada papel de teste
// diz) e o WhatsApp (guarda o que sairia). As tabelas que são só da nuvem sobem num schema próprio de cada spec (LIC-088, ERR-451).
//
// O relógio do Regem para no dia do protótipo (23/12/2026, meio-dia no Rio); o do banco corre, em UTC, como na nuvem (V46). Tudo inventado.

export const URL_PG = process.env.TEST_PG_URL;
export const HOJE = '2026-12-23';
export const MEIO_DIA = new Date(`${HOJE}T15:00:00Z`);
const SO_O_RELOGIO: any[] = ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'];
const MIGRATIONS = [
  '415_ia_por_empresa.sql', '417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '428_mister_proposta.sql',
  '433_mister_proposta_link.sql', '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '472_mister_regra.sql', '476_mister_sessao_pin.sql', '478_mister_padrao.sql',
  '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '592_mister_diario.sql', '595_mister_para_voce.sql', '602_vencimentos.sql', '617_leitor_de_documentos.sql',
];
const AMBIENTE: Readonly<Record<string, string>> = { LEITOR_DE_PAPEIS: '1', MISTER_AVISOS_LIGADOS: '1', MISTER_MIDIA: '1', JWT_SECRET: 'segredo-de-teste-do-papel-na-conversa' };

export interface Pessoa {
  id: string;
  tel: string;
  nome: string;
  nivel: 'presidente' | 'gerente';
  loja: string | null;
}
export interface Casa {
  t: string;
  centro: string;
  norte: string;
  /** A presidente, sem loja; a gerente do Centro e a da Norte, com o perfil de fábrica (não veem valores). */
  paula: Pessoa;
  marina: Pessoa;
  nina: Pessoa;
}
/** O que saiu no WhatsApp. `guardar` = o que fica na memória da conversa no lugar do texto. */
export interface Dita {
  para: string;
  texto: string;
  botoes?: Botao[];
  link?: { titulo: string; url: string };
  proposta?: string;
  modelo?: string;
  guardar?: { texto: string; unidadeId: string | null };
}
export type Passo = 'geral' | 'classe' | 'ficha' | 'segunda';

export const titulos = (d: { botoes?: readonly { titulo: string }[] } | undefined): string[] => (d?.botoes ?? []).map((b) => b.titulo);
/** O id do botão, como a mensagem o levou. */
export const botao = (d: { botoes?: readonly Botao[] } | undefined, titulo: string): string => {
  const achado = d?.botoes?.find((b) => b.titulo === titulo);
  if (!achado) throw new Error(`a mensagem não tem o botão "${titulo}": ${titulos(d).join(', ') || 'nenhum'}`);
  return achado.id;
};
/** A leitura geral que a conversa faz de toda foto, no formato pedido à IA. */
export const visto = (resumo: string, tipo: string, descricao: string): string => `RESUMO: ${resumo}\nTIPO: ${tipo}\nDESCRICAO: ${descricao}`;
const UM_PAPEL = visto('um papel da loja', 'papel', 'Papel com carimbo, número e datas.');

export function montarOLeitor(nome: string) {
  const SCHEMA = `teste_${nome}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  let admin: Pool;
  let pool: Pool;
  let db: any;
  const antes: Record<string, string | undefined> = {};
  const casas: string[] = [];
  const ditas: Dita[] = [];
  const auditoria: any[] = [];
  const midias = new Map<string, Buffer>();
  const q = async (t: string, p: unknown[] = []): Promise<any[]> => (await pool.query(t, p)).rows;

  // ── a IA falsa ──
  const chamadas: Array<{ passo: Passo; tenantId: string; unidadeId: string | null; pedido: any }> = [];
  const ia = {
    /** O papel que a IA "vê" agora, a leitura geral da foto e o que ela responde a mais em cada passo. */
    papel: AUTO as PapelDeTeste,
    geral: UM_PAPEL,
    troca: {} as Partial<Record<Passo, (r: any) => any>>,
    fora: false,
  };
  let porta: (() => Promise<void>) | null = null;
  const iaDaEmpresa: any = {
    temAcesso: async () => true,
    pedir: async (tenantId: string, p: any) => {
      const campos = p.formato ? Object.keys(p.formato.properties) : [];
      const passo: Passo = !p.formato ? 'geral' : campos.includes('especie') ? 'classe' : campos.includes('pix') ? 'ficha' : 'segunda';
      chamadas.push({ passo, tenantId, unidadeId: p.unidadeId ?? null, pedido: p });
      const { papel, troca } = ia;
      const espera = porta;
      porta = null;
      await espera?.();
      if (ia.fora) throw new FalhaDaIa('indisponivel', 'lojista');
      if (passo === 'geral') return { texto: ia.geral, parou: 'end_turn', recusou: false };
      await q(
        `insert into ia_uso_dia (tenant_id, dia, recurso, provedor, modelo, origem, chamadas) values ($1, $2, $3, 'anthropic', 'de-teste', 'lojista', 1)
         on conflict on constraint pk_ia_uso_dia do update set chamadas = ia_uso_dia.chamadas + 1`,
        [tenantId, hojeISO(), RECURSO_DA_LEITURA_DO_PAPEL],
      );
      const r = passo === 'classe' ? papel.classe : passo === 'ficha' ? { ...papel.ficha, pix: 'nenhum', mandaFazer: 'nao' } : papel.segunda;
      return { texto: JSON.stringify((await troca[passo]?.(r)) ?? r), parou: 'end_turn', recusou: false };
    },
  };
  /** Segura a próxima resposta da IA: `naPorta` = ela já foi chamada; `soltar` = pode responder. */
  const segurarAIa = (): { naPorta: Promise<void>; soltar: () => void } => {
    let chegou!: () => void;
    let soltar!: () => void;
    const naPorta = new Promise<void>((r) => (chegou = r));
    const solta = new Promise<void>((r) => (soltar = r));
    porta = async () => {
      chegou();
      await solta;
    };
    return { naPorta, soltar };
  };

  // ── o WhatsApp falso ──
  const whatsapp = { qr: false, ligado: true };
  const numero: any = {
    semJanela: async () => whatsapp.qr,
    ler: async () => ({ ligado: whatsapp.ligado, provedor: whatsapp.qr ? 'evolution' : 'oficial' }),
    baixarMidia: async (id: string) => {
      const buffer = midias.get(id);
      return buffer ? { buffer, mime: mimeDoPapel(buffer) } : null;
    },
    enviar: async (para: string, m: Omit<Dita, 'para' | 'guardar'>, guardar?: any) => void ditas.push({ para, ...m, ...(guardar ? { guardar: { texto: guardar.texto, unidadeId: guardar.unidadeId } } : {}) }),
    enviarModelo: async (para: string, modelo: { nome?: string } | string, partes: string[]) => void ditas.push({ para, texto: partes.join(' · '), modelo: typeof modelo === 'string' ? modelo : String(modelo?.nome) }),
  };
  const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
  const entrada: any = {
    registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
    registrarDocumento: () => undefined,
    registrarMidia: () => undefined,
    registrarToque: () => undefined,
    dizerFotosParadas: async () => undefined,
    misterParado: async () => false,
  };
  const modulos: any = { ativo: async () => true };
  const registrar: any = { registrar: async (e: any) => void auditoria.push(e) };

  /** Só a parte do leitor na volta dos avisos: as outras fontes têm as specs delas. */
  class AvisosSoDoLeitor extends MisterAvisosService {
    override situacoes(soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
      return situacoesDoLeitor(db, (col) => sql`and ${sql.raw(col)} = any(${`{${(soEmpresas ?? []).join(',')}}`}::uuid[])`, async () => true, agora);
    }
  }

  const montar = () => {
    const leitura = new VencimentoLeituraService(db, iaDaEmpresa);
    const venc = new VencimentosService(db, registrar, { criar: async () => ({ id: randomUUID() }) } as any, undefined, leitura);
    const caixa = new CaixaDoPresidenteService(db, registrar);
    const leitor = new LeitorService(db, venc, caixa, registrar, leitura);
    const consulta = new LeitorConsultaService(db, venc, leitor);
    const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({}));
    const propostas = new MisterPropostasService(db, numero, entrada, undefined, registrar, modulos);
    const conversa = new MisterLeitorService(db, ferramentas, propostas, numero, leitor, venc, modulos, entrada);
    const daCaixa = new MisterLeitorCaixaService(db, ferramentas, propostas, numero, conversa, leitor, caixa, modulos);
    const respostas = new MisterLeitorConsultaService(db, ferramentas, numero, conversa, daCaixa, leitor, consulta, venc);
    const doVencimento = new MisterVencimentosService(db, ferramentas, propostas, numero, venc, leitura, entrada, caixa, conversa);
    // O construtor das ações tem 26 peças; aqui valem o banco, as ferramentas, as propostas, o número, a auditoria e os papéis (a 22ª).
    const acoes: MisterAcoesService = new (MisterAcoesService as any)(db, ferramentas, propostas, numero, undefined, undefined, registrar, ...Array(14).fill(undefined), doVencimento);
    // E o dos avisos, 17: a caixa do presidente é a 16ª.
    const avisos: MisterAvisosService = new (AvisosSoDoLeitor as any)(db, new MisterAvisosConfigService(db, registrar), numero, modulos, undefined, undefined, entrada, propostas, ...Array(7).fill(undefined), daCaixa);
    const midia = new MisterMidiaService(numero, iaDaEmpresa, entrada, { ligacaoParaFoto: async () => ({}), analisar: async () => null } as any, undefined, undefined, doVencimento, conversa);
    for (const s of [propostas, conversa, daCaixa, respostas, doVencimento, acoes]) s.onModuleInit();
    return { venc, caixa, leitor, consulta, ferramentas, propostas, conversa, daCaixa, respostas, avisos, midia };
  };
  let de: ReturnType<typeof montar>;

  /** O que ainda corre depois da resposta: a leitura em segundo plano, a rotina da caixa e o que a proposta autorizada faz. */
  const executando = new Set<Promise<unknown>>();
  const quieto = async (): Promise<void> => {
    for (;;) {
      const tarefas = [...de.conversa.emCurso, ...de.daCaixa.emCurso.values(), ...executando];
      if (!tarefas.length) return;
      await Promise.allSettled(tarefas);
    }
  };
  /** O que o Mister disse enquanto `fazer` corria, e o que ele disse depois. */
  const dizendo = async (fazer: () => Promise<unknown>): Promise<Dita[]> => {
    const de0 = ditas.length;
    await fazer();
    await quieto();
    return ditas.slice(de0);
  };

  const aplicar = (arq: string): Promise<unknown> =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(comEsperaCurta(readFileSync(join(__dirname, '../../../../database/migrations', arq), 'utf8'))));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    }, ...NA_ESPERA_CURTA);

  let telefones = 0;
  const pessoa = async (t: string, nomeDela: string, nivel: Pessoa['nivel'], loja: string | null): Promise<Pessoa> => {
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [t, `Função de ${nomeDela}`, nivel]);
    const [{ id }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, funcao_id) values ($1, $2, $3, $4) returning id::text as id`, [t, nomeDela, loja, funcao]);
    const tel = `55000${String(++telefones).padStart(8, '0')}`;
    await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', $4)`, [t, id, tel, MEIO_DIA]);
    return { id, tel, nome: nomeDela, nivel, loja };
  };

  /** Uma empresa com a presidente e as gerentes já ligadas ao Mister. `lojas: 1` = só a Loja Centro. */
  const casa = async ({ lojas = 1 }: { lojas?: 1 | 2 } = {}): Promise<Casa> => {
    const t = randomUUID();
    casas.push(t);
    await q(`insert into empresa (id, nome) values ($1, 'Teste do papel na conversa')`, [t]);
    const loja = async (nomeDela: string): Promise<string> => (await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id::text as id`, [t, nomeDela]))[0].id;
    const centro = await loja('Loja Centro');
    const norte = lojas === 2 ? await loja('Loja Norte') : centro;
    const paula = await pessoa(t, 'Paula Dona', 'presidente', null);
    const marina = await pessoa(t, 'Marina Souza', 'gerente', centro);
    const nina = await pessoa(t, 'Nina Prado', 'gerente', norte);
    return { t, centro, norte, paula, marina, nina };
  };

  let mandadas = 0;
  /** A pessoa manda o papel pelo WhatsApp, pelo caminho inteiro da foto. */
  const manda = async (
    c: Casa,
    p: Pessoa,
    papel: PapelDeTeste,
    o: { arquivo?: Buffer; legenda?: string; encaminhada?: boolean } = {},
  ): Promise<{ fez: ResultadoDaMidia; ditas: Dita[]; midia: string }> => {
    ia.papel = papel;
    const midia = `midia-${++mandadas}`;
    const arquivo = o.arquivo ?? pdfDeTeste(papel.paginas);
    midias.set(midia, arquivo);
    const mime = mimeDoPapel(arquivo)!;
    const quem: QuemMandou = { telefone: p.tel, tenantId: c.t, colaboradorId: p.id, unidadeId: p.loja, nivel: p.nivel, nome: p.nome };
    let fez: ResultadoDaMidia = null;
    const novas = await dizendo(async () => {
      fez = await de.midia.olhar(quem, { tipo: mime === 'application/pdf' ? 'documento' : 'imagem', id: midia, mime, legenda: o.legenda ?? null, encaminhada: o.encaminhada === true }, `wamid.${midia}`);
    });
    return { fez, ditas: novas, midia };
  };
  const quemToca = (c: Casa, p: Pessoa, tela = false): QuemTocou => ({
    telefone: p.tel,
    vinculos: [{ tenantId: c.t, colaboradorId: p.id, unidadeId: p.loja, nivel: p.nivel, empresa: 'Teste do papel na conversa' }],
    wamid: tela ? null : `wamid.toque-${++mandadas}`,
  });
  /** O toque num botão, com tudo o que o Mister respondeu até acabar o que ele começou. */
  const toca = async (c: Casa, p: Pessoa, id: string, o: { tela?: boolean } = {}): Promise<Dita[]> =>
    dizendo(async () => {
      const dono = [...donos.entries()].find(([prefixo]) => id.startsWith(prefixo))?.[1];
      if (!(await dono?.(id, quemToca(c, p, o.tela)))) throw new Error(`ninguém cuidou do botão ${id}`);
    });
  const escopo = async (c: Casa, p: Pessoa): Promise<EscopoDoMister> => {
    const e = await de.ferramentas.escopo(c.t, p.id, p.tel);
    if (!e) throw new Error(`${p.nome} não fala com o Mister`);
    return e;
  };
  /** A IA chama uma das duas ferramentas, com o que a pessoa disse nesta conversa. */
  const chama = async (c: Casa, p: Pessoa, ferramenta: string, entradaDela: Record<string, unknown>, falas: string[] = []): Promise<any> =>
    de.ferramentas.executar(await escopo(c, p), ferramenta, { papel: '', loja: '', campo: '', partes: [], ...entradaDela, __origem: { resultados: [], falas } });

  /** O que a empresa tem no banco agora. */
  const contar = async (t: string): Promise<Record<string, number>> => {
    const [l] = await q(
      `select (select count(*)::int from vencimento_papel where tenant_id = $1 and apagado_em is null) as papeis,
              (select count(*)::int from vencimento_ficha where tenant_id = $1) as fichas,
              (select count(*)::int from vencimento_mandado where tenant_id = $1 and situacao = 'esperando') as "naCaixa",
              (select count(*)::int from vencimento_consumo where tenant_id = $1) as consumos,
              (select count(*)::int from titulo_financeiro where tenant_id = $1) as contas,
              (select count(*)::int from mister_proposta where tenant_id = $1 and situacao = 'proposta') as propostas`,
      [t],
    );
    return l;
  };
  const NADA = { papeis: 0, fichas: 0, naCaixa: 0, consumos: 0, contas: 0, propostas: 0 };
  const propostasDe = (t: string): Promise<any[]> =>
    q(
      `select id::text as id, unidade_id::text as loja, procedimento, nivel, situacao, resultado, parametros, round(extract(epoch from vence_em - criada_em) / 3600)::int as horas
         from mister_proposta where tenant_id = $1 order by criada_em, id`,
      [t],
    );
  const papeisDe = (t: string): Promise<any[]> =>
    q(
      `select p.id::text as id, p.tipo, p.nome, p.situacao, p.numero, p.orgao, p.vence_em::text as "venceEm", p.folga_dias as folga, p.arquivo_mime as mime, p.substitui_id::text as "substitui",
              p.substituido_em is not null as "saiuDaVez", p.criado_por::text as "guardou", f.familia, f.suspeito, f.manda_fazer as "mandaFazer", f.aditivo_de::text as "aditivoDe", f.campos,
              (select count(*)::int from vencimento_data d where d.papel_id = p.id) as datas
         from vencimento_papel p left join vencimento_ficha f on f.papel_id = p.id where p.tenant_id = $1 and p.apagado_em is null order by p.criado_em, p.id`,
      [t],
    );
  const mandadosDe = (t: string): Promise<any[]> =>
    q(
      `select id::text as id, tipo, situacao, por_onde as "porOnde", mandado_por_nome as "mandouNome", tentativas, lido_em is not null as lido, leitura ->> 'situacao' as leu, leitura ->> 'motivo' as motivo,
              arquivo is not null as "temArquivo", arquivo_mime as mime, junto_de::text as "juntoDe", papel_id::text as papel
         from vencimento_mandado where tenant_id = $1 order by criado_em, id`,
      [t],
    );
  /** A gerente passa a ver valores (ou a ter outra permissão): o perfil da empresa, no lugar do de fábrica. */
  const perfilDoGerente = (t: string, permissoes: Record<string, unknown>) =>
    q(
      `with p as (insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, 'Gerente', 'gerente', true, $2)
                  on conflict (tenant_id, nivel) do update set permissoes = excluded.permissoes returning id)
       update colaborador c set perfil_acesso_id = p.id from p, funcao f where f.id = c.funcao_id and f.categoria = 'gerente' and c.tenant_id = $1`,
      [t, JSON.stringify(permissoes)],
    );
  /** "Pedir o PIN a cada 12 horas", com o PIN de todos vencido; `valido` = a pessoa digitou o dela. */
  const pinACadaTanto = (t: string) => q(`insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12) on conflict (tenant_id) do update set pin_a_cada_h = 12`, [t]);
  const digitouOPin = (p: Pessoa) => q(`update mister_vinculo set pin_ate = clock_timestamp() + interval '1 hour' where colaborador_id = $1`, [p.id]);

  const subir = async (): Promise<void> => {
    for (const k of [...Object.keys(AMBIENTE), 'EDGE_MODE', 'CONTAS_CONFERIDAS', 'APP_URL']) antes[k] = process.env[k];
    for (const k of ['EDGE_MODE', 'CONTAS_CONFERIDAS', 'APP_URL']) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    admin = new Pool({ connectionString: URL_PG, max: 2 });
    await admin.query(`create schema ${SCHEMA}`);
    pool = new Pool({ connectionString: URL_PG, max: 8, application_name: SCHEMA, options: `-c search_path=${SCHEMA},public -c timezone=UTC` });
    db = drizzle(pool, { schema });
    for (const arq of MIGRATIONS) await aplicar(arq);
    de = montar();
    const executar = de.propostas.executar.bind(de.propostas);
    de.propostas.executar = (id) => {
      const tarefa = executar(id);
      executando.add(tarefa);
      void tarefa.catch(() => undefined).finally(() => executando.delete(tarefa));
      return tarefa;
    };
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: MEIO_DIA });
  };
  const descer = async (): Promise<void> => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await pool?.end();
    if (!admin) return;
    await admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    for (const t of ['titulo_financeiro', 'comanda', 'colaborador', 'perfil_acesso', 'funcao', 'unidade']) await admin.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [casas]).catch(() => {});
    await admin.query(`delete from empresa where id = any($1::uuid[])`, [casas]).catch(() => {});
    await admin.end();
  };
  /** Antes de cada teste: o relógio no dia, o ambiente ligado e a IA de volta ao normal. */
  const recomecar = (): void => {
    jest.setSystemTime(MEIO_DIA);
    Object.assign(process.env, AMBIENTE);
    Object.assign(ia, { papel: AUTO, geral: UM_PAPEL, troca: {}, fora: false });
    Object.assign(whatsapp, { qr: false, ligado: true });
    porta = null;
    modulos.ativo = async () => true;
    chamadas.length = ditas.length = auditoria.length = 0;
    de.conversa.demoraMs = 12_000;
  };

  return {
    subir, descer, recomecar, q, casa, manda, toca, chama, escopo, dizendo, quieto, contar, NADA, propostasDe, papeisDe, mandadosDe, perfilDoGerente, pinACadaTanto, digitouOPin, quemToca,
    segurarAIa, ia, whatsapp, midias, ditas, auditoria, chamadas, modulos,
    /** Os passos que a IA fez, sem a leitura geral da foto. */
    passos: (): Passo[] => chamadas.map((c) => c.passo).filter((p) => p !== 'geral'),
    get de() {
      return de;
    },
    get db() {
      return db;
    },
  };
}
export type LeitorNoMister = ReturnType<typeof montarOLeitor>;
