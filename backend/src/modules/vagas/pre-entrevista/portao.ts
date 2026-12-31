/* eslint-disable @typescript-eslint/no-explicit-any */
import { Logger } from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import { chaveTelefone, formasDaChaveTelefone } from '../../../common/telefone-chave';
import { dataNoFuso } from '../../../common/data';
import { ehServidorLocal } from '../../../common/modo';
import { vagasEmOrdem } from '../../../common/vagas-em-ordem';
import { situacaoDaEquipe } from '../../atendimento/horario-da-equipe';
import { gerarProtocolo, paginaDaLinha, PaginaDeVagas } from '../vagas';
import { querANoite } from '../pendencias';
import * as P from './perguntas';

// O PORTÃO DA PRÉ-ENTREVISTA (frente 1 da contratação, mig 580; protótipo `regem-contratacao-intermitente.html`, aba
// "Pré-entrevista"). Fica nas duas entradas do WhatsApp (API oficial e conexão por QR Code), DEPOIS da pausa da conversa e
// ANTES do atendente: com uma pré-entrevista ativa, a mensagem é a resposta da pergunta da vez (o toque, o "1" da conexão por
// QR Code, o título do botão escrito, o texto livre) e o Regem grava e manda a próxima — o atendente não vê (nem conta no
// "fora do assunto"). O que não é resposta (uma pergunta da pessoa, áudio, a 3ª resposta que não casa, a conversa parada há
// mais de 24 h) segue para o atendente, que retoma pela ferramenta `iniciar_pre_entrevista`.
//
// Regras: cada gravação é condicional ao passo LIDO (V141 — duas mensagens ao mesmo tempo: uma grava, a outra não duplica
// nem responde); o envio sai DEPOIS do commit (V167), por quem chamou; documento oferecido nunca é gravado; a IA (quando a
// loja liga) é chamada FORA da transação, com prazo total curto (V106); qualquer falha devolve `tratou: false` — o atendente
// segue como antes, nunca a conversa muda.

const log = new Logger('PreEntrevista');
const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';

export type CanalDaPreEntrevista = 'cloud' | 'evolution';

/** A mensagem que chegou, como a entrada do WhatsApp leu. */
export interface EntradaDoPortao {
  tenantId: string;
  /** A loja do número que recebeu (`cardapio_config.unidade_id`); null = a empresa (a de uma loja só). */
  unidadeId: string | null;
  canal: CanalDaPreEntrevista;
  /** O telefone de quem mandou (só dígitos, com o 55). */
  de: string;
  texto?: string | null;
  /** O id da opção tocada (botão ou lista da API oficial). */
  opcaoId?: string | null;
  /** text | interactive | button | poll | image | document | video | audio | sticker | location… */
  tipo?: string | null;
  /** O robô da loja está desligado: só o "Pedir explicação" do retorno da decisão vale (o resto é da equipe). */
  soExplicar?: boolean;
}

/** O pedido à IA (o `IaEmpresaService.pedir`, com o modelo do atendente posto pelo serviço). */
export interface PedidoDaIaDoPortao {
  recurso: string;
  maxTokens: number;
  /** Raciocínio adaptativo e curto (`IaEmpresaService`): a leitura de uma opção não precisa de mais. */
  esforco?: 'low' | 'medium' | 'high';
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  prazoMs: number;
}

export interface DepsDoPortao {
  /** O módulo de vagas ligado na loja (`ModuloService.ativo`). */
  moduloLigado?: (tenantId: string, unidadeId: string) => Promise<boolean>;
  /** A IA da empresa (só com `contratacao_ajuste.atendente_ia` ligado). */
  /** `parou`: por que o modelo parou (`max_tokens` = cortada pelo teto — vale como "não leu", ERR-593). */
  ia?: (tenantId: string, pedido: PedidoDaIaDoPortao) => Promise<{ texto: string; parou?: string | null }>;
  /** A equipe está atendendo agora? (padrão: `situacaoDaEquipe`). */
  equipe?: (tenantId: string, unidadeId: string, agora: Date) => Promise<{ atendendo: boolean; voltaTexto: string | null }>;
  /** O relógio (os testes fixam). Sem ele, o instante é o do banco (`now()` — V144). */
  agora?: () => Date;
}

export interface ResultadoDoPortao {
  /** true = o Regem tratou a mensagem (mandou o que está em `mensagens`, ou nada): o atendente NÃO responde. */
  tratou: boolean;
  mensagens: P.MensagemDoPortao[];
}

const NAO: ResultadoDoPortao = { tratou: false, mensagens: [] };
const SILENCIO: ResultadoDoPortao = { tratou: true, mensagens: [] };
const respondeu = (...mensagens: P.MensagemDoPortao[]): ResultadoDoPortao => ({ tratou: true, mensagens });

/** O que a conexão por QR Code e a API oficial leem como texto (o resto: mídia). */
const TIPOS_DE_TEXTO = new Set(['text', 'interactive', 'button', 'poll', 'conversation', 'extendedTextMessage', '']);
/** Foto, documento e vídeo: a pessoa pode estar mandando documento — nunca guardado. */
const TIPOS_DE_DOCUMENTO = new Set(['image', 'imagem', 'document', 'documento', 'video', 'video_note']);

/** Uma pré-entrevista ativa (com o que a pergunta e a gravação precisam da ficha). */
interface Ativa {
  id: string;
  tenantId: string;
  unidadeId: string;
  telefone: string;
  candidatoId: string | null;
  passo: string;
  repeticoes: number;
  canal: CanalDaPreEntrevista;
  /** A última atividade foi há menos de 24 h. */
  recente: boolean;
}

/** O que a pergunta e a leitura da resposta precisam saber da loja e da ficha. */
interface Contexto {
  pagina: PaginaDeVagas;
  vagas: Array<{ id: string; funcao_nome: string; escala: string; entrada: string; saida: string }>;
  cand: { nome: string | null; turno: string | null; vagaId: string | null } | null;
}

// ───────────────────────── a entrada ─────────────────────────

let depsRegistradas: DepsDoPortao | null = null;

/** O serviço da pré-entrevista registra o que o portão usa (o módulo e a IA), uma vez, no boot da nuvem. */
export function definirDepsDaPreEntrevista(d: DepsDoPortao | null): void {
  depsRegistradas = d;
}

/**
 * O portão como as entradas do WhatsApp chamam. Sem o serviço registrado (o módulo de vagas não subiu) ou no servidor da
 * loja (as tabelas são só da nuvem), nada muda: `tratou: false`.
 */
export async function portaoNaEntrada(db: any, e: EntradaDoPortao): Promise<ResultadoDoPortao> {
  if (!depsRegistradas || ehServidorLocal()) return NAO;
  return portaoDaPreEntrevista(db, e, depsRegistradas);
}

/** As mensagens pelo canal: as opções em botões/lista (API oficial) ou numeradas (conexão por QR Code — `menu`). */
export interface EnvioDoCanal {
  texto: (t: string) => Promise<unknown>;
  opcoes?: (t: string, ops: P.OpcaoDoEnvio[], botaoLista?: string) => Promise<unknown>;
  menu?: (t: string, ops: P.OpcaoDoEnvio[]) => string;
}

export async function mandarAsMensagens(mensagens: P.MensagemDoPortao[], envio: EnvioDoCanal): Promise<void> {
  for (const m of mensagens) {
    if (m.opcoes?.length && envio.opcoes) await envio.opcoes(m.texto, m.opcoes, m.botaoLista);
    else if (m.opcoes?.length && envio.menu) await envio.texto(envio.menu(m.texto, m.opcoes));
    else await envio.texto(m.texto);
  }
}

/**
 * Lê a mensagem e, se ela é da pré-entrevista, grava e devolve o que mandar. Nunca lança: na falha, `tratou: false` e a
 * mensagem segue ao atendente.
 */
export async function portaoDaPreEntrevista(db: any, e: EntradaDoPortao, deps: DepsDoPortao = {}): Promise<ResultadoDoPortao> {
  try {
    return await portaoSemFalha(db, e, deps);
  } catch (err: any) {
    if (!semTabela(err)) log.warn(`Pré-entrevista: a mensagem seguiu ao atendente pela falha (${String(err?.message ?? err).slice(0, 200)}).`);
    return NAO;
  }
}

async function portaoSemFalha(db: any, e: EntradaDoPortao, deps: DepsDoPortao): Promise<ResultadoDoPortao> {
  const chave = chaveTelefone(e.de);
  if (!e.tenantId || !chave) return NAO;
  const agora = deps.agora?.() ?? null;
  const toque = P.ehIdDaPreEntrevista(e.opcaoId) ? String(e.opcaoId) : null;
  const texto = String(e.texto ?? '').trim();

  if (toque === P.ID_EXPLICAR) return (await explicar(db, e.tenantId, chave, agora, false, P.DIAS_DA_EXPLICACAO * 24)) ?? NAO;
  const escrito = pedeExplicacaoPorTexto(e, texto);
  if (e.soExplicar) return escrito ? ((await explicar(db, e.tenantId, chave, agora, true, escrito)) ?? NAO) : NAO;

  const ativa = await lerAtiva(db, e.tenantId, chave, agora);
  if (!ativa) {
    if (escrito) {
      const r = await explicar(db, e.tenantId, chave, agora, true, escrito);
      if (r) return r;
    }
    return responderBanco(db, e, chave, toque, texto, agora);
  }
  return responderAtiva(db, e, ativa, toque, texto, deps, agora);
}

/**
 * Com o robô da loja desligado, só o "Pedir explicação" vale (`soExplicar`): a entrada consulta a pausa e chama o portão só
 * quando a mensagem pode ser ele — as outras nem leem o banco.
 */
export function podeSerPedidoDeExplicacao(e: Pick<EntradaDoPortao, 'canal' | 'texto' | 'opcaoId'>): boolean {
  return e.opcaoId === P.ID_EXPLICAR || pedeExplicacaoPorTexto(e, String(e.texto ?? '').trim()) > 0;
}

/**
 * O "Pedir explicação" escrito, com a janela em horas em que ele vale (0 = não é): o título do botão vale os 7 dias do
 * retorno; o "1" do menu numerado (conexão por QR Code) só nas 24 h seguintes — depois, o "1" é de outro menu (o do pedido).
 */
function pedeExplicacaoPorTexto(e: Pick<EntradaDoPortao, 'canal'>, texto: string): number {
  const n = P.normalizar(texto);
  if (n === 'pedir explicacao' || n === 'quero uma explicacao' || n === 'quero explicacao') return P.DIAS_DA_EXPLICACAO * 24;
  return e.canal === 'evolution' && n === '1' ? P.HORAS_DA_RETOMADA : 0;
}

// ───────────────────────── leituras ─────────────────────────

const agoraSql = (agora: Date | null): SQL => (agora ? sql`${agora.toISOString()}::timestamptz` : sql`now()`);
const hojeDe = (agora: Date | null) => dataNoFuso(agora ?? new Date());

async function lerAtiva(db: any, tenantId: string, chave: string, agora: Date | null): Promise<Ativa | null> {
  const [a] = linhas(
    await db.execute(sql`
      select id::text as id, unidade_id::text as unidade_id, telefone, candidato_id::text as candidato_id, passo, repeticoes, canal,
             atividade_em > ${agoraSql(agora)} - make_interval(hours => ${P.HORAS_DA_RETOMADA}::int) as recente
        from pre_entrevista
       where tenant_id = ${tenantId} and telefone = ${chave} and situacao = 'ativa'`),
  );
  if (!a) return null;
  return {
    id: a.id,
    tenantId,
    unidadeId: a.unidade_id,
    telefone: a.telefone,
    candidatoId: a.candidato_id ?? null,
    passo: String(a.passo),
    repeticoes: Number(a.repeticoes) || 0,
    canal: a.canal === 'evolution' ? 'evolution' : 'cloud',
    recente: a.recente === true,
  };
}

/** A página da loja, as vagas CLT abertas e o que a ficha já tem (o nome, o turno, a vaga). */
async function lerContexto(db: any, tenantId: string, unidadeId: string, candidatoId: string | null): Promise<Contexto> {
  const [pg] = linhas(await db.execute(sql`select * from vaga_pagina where tenant_id = ${tenantId} and unidade_id = ${unidadeId}`));
  let vagas: Contexto['vagas'] = [];
  try {
    vagas = linhas(
      await db.execute(sql`
        select id::text as id, funcao_nome, escala, to_char(entrada, 'HH24:MI') as entrada, to_char(saida, 'HH24:MI') as saida
          from vaga
         where tenant_id = ${tenantId} and unidade_id = ${unidadeId} and situacao = 'aberta'
         order by publicada_em desc, id
         limit 10`),
    );
  } catch (e) {
    if (!semTabela(e)) throw e;
  }
  let cand: Contexto['cand'] = null;
  if (candidatoId) {
    const [c] = linhas(
      await db.execute(sql`select nome, turno, vaga_id::text as vaga_id from candidato where id = ${candidatoId} and tenant_id = ${tenantId}`),
    );
    if (c) cand = { nome: c.nome ?? null, turno: c.turno ?? null, vagaId: c.vaga_id ?? null };
  }
  return { pagina: paginaDaLinha(pg), vagas, cand };
}

/** As funções abertas: as vagas CLT abertas e as funções abertas da página (sem repetir o nome). */
function funcoesDoContexto(ctx: Contexto): P.OpcaoDoPasso[] {
  const opcoes = P.opcoesDaFuncao(
    ctx.pagina.funcoes.filter((f) => f.aberta).map((f) => ({ codigo: f.codigo, nome: f.nome })),
    ctx.vagas.map((v) => ({ vagaId: v.id, nome: v.funcao_nome, escala: v.escala })),
  );
  // Os jeitos de escrever: o nome sem o "(a)" ("Chapeiro(a)" → "chapeiro").
  return opcoes.map((o) => ({ ...o, apelidos: [P.normalizar(o.titulo.replace(/\([^)]*\)/g, ' '))] }));
}

/** "03:00" → "3h"; "19:30" → "19h30". */
function horaCurta(hhmm: string | null | undefined): string {
  const m = String(hhmm ?? '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  const h = Number(m[1]);
  return m[2] === '00' ? `${h}h` : `${h}h${m[2]}`;
}
const passaDaMeiaNoite = (inicio: string, fim: string) => !!inicio && !!fim && fim < inicio;

/** O horário da noite: o da vaga CLT escolhida, ou o primeiro da página que passa da meia-noite. */
function horarioDaNoite(ctx: Contexto): { inicio: string; fim: string } | null {
  const vaga = ctx.cand?.vagaId ? ctx.vagas.find((v) => v.id === ctx.cand?.vagaId) : null;
  if (vaga && (passaDaMeiaNoite(vaga.entrada, vaga.saida) || vaga.saida > '22:00')) return { inicio: vaga.entrada, fim: vaga.saida };
  const h = ctx.pagina.horarios;
  for (const x of [h.horista, h['5x2'], h['12x36']]) if (x?.ativa && passaDaMeiaNoite(x.inicio, x.fim)) return { inicio: x.inicio, fim: x.fim };
  return null;
}

/** A pergunta de um passo com o que a loja e a ficha têm. */
function perguntaCom(ctx: Contexto, passo: P.Passo, extra: { pulou?: boolean; retomando?: boolean } = {}): P.MensagemDoPortao {
  const noite = horarioDaNoite(ctx);
  return P.perguntaDoPasso(passo, {
    nome: ctx.cand?.nome ?? null,
    turno: ctx.cand?.turno ?? null,
    funcoes: funcoesDoContexto(ctx),
    fimDaNoite: noite ? horaCurta(noite.fim) : null,
    ...extra,
  });
}

/** O passo que vale: a pergunta da função não sai sem função aberta (nem vaga CLT), e as da condução ficam para a admissão com as vagas em ordem. */
function passoQueVale(passo: P.Passo, ctx: Contexto): P.Passo {
  if (vagasEmOrdem()) passo = P.semAConducao(passo);
  return passo === 'funcao' && !funcoesDoContexto(ctx).length ? 'ja_trabalhou' : passo;
}

// ───────────────────────── a gravação condicional ─────────────────────────

/**
 * Grava em `pre_entrevista` SÓ se o passo e as repetições ainda são os lidos e ela está ativa (V141): a outra mensagem que
 * chegou junto não grava de novo nem responde. Devolve se gravou.
 */
async function gravarSeAindaFor(tx: any, a: Ativa, sets: SQL[], hoje: string): Promise<boolean> {
  const r = linhas(
    await tx.execute(sql`
      update pre_entrevista
         set ${sql.join([...sets, sql`atividade_em = clock_timestamp()`, sql`expurgo_em = ${hoje}::date + ${P.DIAS_DA_CONVERSA}::int`], sql`, `)}
       where id = ${a.id} and tenant_id = ${a.tenantId} and situacao = 'ativa'
         and passo = ${a.passo} and repeticoes = ${a.repeticoes}
      returning id`),
  );
  return r.length > 0;
}

async function evento(tx: any, tenantId: string, candidatoId: string, tipo: string, para: string | null, texto: string): Promise<void> {
  await tx.execute(sql`
    insert into candidato_evento (candidato_id, tenant_id, tipo, para, texto)
    values (${candidatoId}, ${tenantId}, ${tipo}, ${para}, ${texto})`);
}

/** As formas em que o número pode estar guardado (com e sem 55, com e sem o 9), como lista de parâmetros. */
const listaDeTelefones = (chave: string): SQL => sql.join(formasDaChaveTelefone(chave).map((f) => sql`${f}`), sql`, `);

const arrTexto = (lista: string[]): SQL =>
  lista.length ? sql`array[${sql.join(lista.map((x) => sql`${x}`), sql`, `)}]::text[]` : sql`'{}'::text[]`;

// ───────────────────────── a pré-entrevista ativa ─────────────────────────

async function responderAtiva(
  db: any,
  e: EntradaDoPortao,
  a: Ativa,
  toque: string | null,
  texto: string,
  deps: DepsDoPortao,
  agora: Date | null,
): Promise<ResultadoDoPortao> {
  const lido = P.lerPasso(a.passo);
  if (!lido) return NAO;
  // Parada há mais de 24 h: o texto solto não é mais lido como resposta (o atendente retoma pela ferramenta); o toque, sim.
  if (!toque && !a.recente) return NAO;
  const tipo = String(e.tipo ?? '');
  const hoje = hojeDe(agora);

  // Foto, documento, vídeo: o aviso de que não precisa, e a pergunta de novo. Nada é guardado.
  if (TIPOS_DE_DOCUMENTO.has(tipo)) {
    const ctx = await lerContexto(db, a.tenantId, a.unidadeId, a.candidatoId);
    const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`passo = ${lido.passo}`], hoje));
    return ok ? respondeu({ texto: P.TEXTO_DO_DOCUMENTO }, perguntaCom(ctx, lido.passo, { retomando: true })) : SILENCIO;
  }
  if (!TIPOS_DE_TEXTO.has(tipo) && !toque) return NAO; // áudio, figurinha, localização: o atendente

  if (toque) {
    const l = P.lerIdDaOpcao(toque);
    if (!l) return SILENCIO;
    if (l.passo === 'pessoa') {
      if (l.valor === 'esperar') return esperar(db, a, lido.passo, hoje);
      if (l.valor === 'continuar') return continuar(db, a, lido.passo, hoje, 'Combinado! ');
      return SILENCIO;
    }
    // "Falar com uma pessoa" vale a qualquer momento (a abertura diz).
    if (l.passo === 'abertura' && l.valor === 'pessoa') return pedirPessoa(db, e, a, lido.passo, deps, agora);
    if (l.passo !== lido.passo) return SILENCIO; // o toque de uma pergunta que já passou
    return responderPasso(db, e, a, lido.passo, { valor: l.valor, texto: null }, deps, agora);
  }

  if (!texto) return NAO;
  if (P.pedePessoa(texto)) return pedirPessoa(db, e, a, lido.passo, deps, agora);
  // Logo depois do "Falar com uma pessoa": "Continuar" e "Esperar a gerente" escritos — na conexão por QR Code, o "1" e o
  // "2" do menu dessas opções (sem isto, o "2" de "Esperar" respondia a pergunta da vez). O resto é a resposta da pergunta.
  if (lido.pessoa) {
    const o = P.casarOpcao(texto, P.OPCOES_DA_PESSOA, e.canal);
    if (o?.valor === 'esperar') return esperar(db, a, lido.passo, hoje);
    if (o?.valor === 'continuar') return continuar(db, a, lido.passo, hoje, 'Combinado! ');
  }
  // "Esperar a gerente": a próxima mensagem traz a pergunta de volta.
  if (lido.esperando) return continuar(db, a, lido.passo, hoje, '');
  return responderPasso(db, e, a, lido.passo, { valor: null, texto }, deps, agora);
}

type Resposta = { valor: string | null; texto: string | null };

/** O que a resposta faz: avança (com o que grava), repete a pergunta (com uma dica) ou segue ao atendente. */
type Leitura =
  | {
      tipo: 'avanca';
      sets?: SQL[];
      respostas?: Record<string, unknown>;
      proximo: P.Passo | 'concluir';
      antes?: P.MensagemDoPortao[];
      pulou?: boolean;
      muda?: Partial<NonNullable<Contexto['cand']>>;
    }
  | { tipo: 'repete'; dica?: string }
  | { tipo: 'solta' };

const OPCOES_DO_TEXTO_LIVRE: Partial<Record<P.Passo, true>> = { experiencia: true };

async function responderPasso(
  db: any,
  e: EntradaDoPortao,
  a: Ativa,
  passo: P.Passo,
  r: Resposta,
  deps: DepsDoPortao,
  agora: Date | null,
): Promise<ResultadoDoPortao> {
  const hoje = hojeDe(agora);
  if (passo === 'abertura') return responderAbertura(db, e, a, r, deps, agora);
  if (passo === 'banco') return NAO; // a pergunta do banco é da pré-entrevista concluída
  if (!a.candidatoId) {
    // A ficha saiu no meio (a loja apagou os dados): a conversa acaba aqui, e a mensagem vai ao atendente.
    await db.execute(sql`update pre_entrevista set situacao = 'desistiu' where id = ${a.id} and situacao = 'ativa'`);
    return NAO;
  }
  const ctx = await lerContexto(db, a.tenantId, a.unidadeId, a.candidatoId);
  const doc = r.texto ? P.ofereceDocumento(r.texto) : false;
  let leitura = lerResposta(passo, r, ctx, e.canal, doc);

  // A resposta escrita que não casa: a IA lê (só com a loja ligando) — fora da transação, com prazo curto.
  if (leitura.tipo === 'repete' && r.texto && !doc && !P.ehPergunta(r.texto) && ehPassoDeOpcaoComIa(passo)) {
    const valor = await interpretarComIa(db, deps, a, passo, ctx, r.texto);
    if (valor) leitura = lerResposta(passo, { valor, texto: null }, ctx, e.canal, false);
  }

  if (leitura.tipo === 'solta') return NAO;
  if (leitura.tipo === 'repete') {
    // A pessoa perguntou outra coisa: o atendente responde, sem contar como resposta errada.
    if (r.texto && P.ehPergunta(r.texto) && !doc) return NAO;
    if (doc) {
      const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`passo = ${a.passo}`], hoje));
      return ok ? respondeu({ texto: P.TEXTO_DO_DOCUMENTO }, perguntaCom(ctx, passo, { retomando: true })) : SILENCIO;
    }
    return repetir(db, e, a, passo, ctx, hoje, leitura.dica);
  }

  // Avança: grava na ficha e no andamento, na mesma transação, só se o passo ainda é o lido.
  const proximo = leitura.proximo === 'concluir' ? 'concluir' : passoQueVale(leitura.proximo, ctx);
  const guardaMeses = ctx.pagina.guardaMeses || 12;
  const ok = await db.transaction(async (tx: any) => {
    const setsDoAndamento =
      proximo === 'concluir'
        ? [sql`passo = 'banco'`, sql`repeticoes = 0`, sql`situacao = 'concluida'`, sql`concluida_em = clock_timestamp()`]
        : [sql`passo = ${proximo}`, sql`repeticoes = 0`];
    if (!(await gravarSeAindaFor(tx, a, setsDoAndamento, hoje))) return false;
    // A guarda: 90 dias depois da última resposta; concluída, a guarda da página (CI-15) — sempre a maior.
    const expurgo =
      proximo === 'concluir'
        ? sql`expurgo_em = greatest(expurgo_em, (${hoje}::date + make_interval(months => ${guardaMeses}::int))::date, ${hoje}::date + ${P.DIAS_DA_CONVERSA}::int)`
        : sql`expurgo_em = greatest(expurgo_em, ${hoje}::date + ${P.DIAS_DA_CONVERSA}::int)`;
    const sets: SQL[] = [
      ...(leitura.sets ?? []),
      sql`pre_respostas = pre_respostas || ${JSON.stringify(leitura.respostas ?? {})}::jsonb`,
      expurgo,
      sql`atualizado_em = clock_timestamp()`,
    ];
    if (proximo === 'concluir') {
      sets.push(sql`situacao = case when situacao = 'pre_entrevista' then 'novo' else situacao end`, sql`pre_concluida_em = clock_timestamp()`);
    }
    await tx.execute(sql`update candidato set ${sql.join(sets, sql`, `)} where id = ${a.candidatoId} and tenant_id = ${a.tenantId}`);
    if (proximo === 'concluir') await evento(tx, a.tenantId, a.candidatoId!, 'pre_entrevista', 'concluida', 'Respondeu a pré-entrevista pelo WhatsApp.');
    return true;
  });
  if (!ok) return SILENCIO;

  const antes: P.MensagemDoPortao[] = [...(doc ? [{ texto: P.TEXTO_DO_DOCUMENTO }] : []), ...(leitura.antes ?? [])];
  const ctxNovo: Contexto = { ...ctx, cand: { nome: null, turno: null, vagaId: null, ...(ctx.cand ?? {}), ...(leitura.muda ?? {}) } };
  if (proximo === 'concluir') {
    return respondeu(...antes, { texto: P.textoDoFim(ctxNovo.cand?.nome) }, P.perguntaDoPasso('banco'));
  }
  return respondeu(...antes, perguntaCom(ctxNovo, proximo, { pulou: leitura.pulou }));
}

const ehPassoDeOpcaoComIa = (p: P.Passo) => P.ehPassoDeOpcao(p) && !OPCOES_DO_TEXTO_LIVRE[p] && p !== 'abertura' && p !== 'banco';

/** As opções de um passo (a função vem da loja). */
function opcoesDe(passo: P.Passo, ctx: Contexto): P.OpcaoDoPasso[] {
  return passo === 'funcao' ? funcoesDoContexto(ctx) : (P.OPCOES_DO_PASSO[passo] ?? []);
}

/** A opção escolhida: pelo toque (o valor) ou pelo texto (o número, o título, um apelido, o começo da frase). */
function opcaoEscolhida(passo: P.Passo, r: Resposta, ctx: Contexto, canal: CanalDaPreEntrevista): P.OpcaoDoPasso | null {
  const opcoes = opcoesDe(passo, ctx);
  if (r.valor) return opcoes.find((o) => o.valor === r.valor) ?? null;
  if (!r.texto) return null;
  const o = P.casarOpcao(r.texto, opcoes, canal);
  if (o) return o;
  if (passo === 'funcao') {
    // "cozinha" casa com uma função só quando só uma tem a palavra.
    const n = P.normalizar(r.texto);
    const achou = n.length >= 4 ? opcoes.filter((x) => (x.apelidos ?? []).some((a) => ` ${a} `.includes(` ${n} `))) : [];
    return achou.length === 1 ? achou[0] : null;
  }
  return null;
}

/** A leitura da resposta de cada passo (pura: o banco só grava depois). */
function lerResposta(passo: P.Passo, r: Resposta, ctx: Contexto, canal: CanalDaPreEntrevista, doc: boolean): Leitura {
  const t = r.texto ?? '';
  // Texto livre com número de documento: nunca guardado (o aviso e a pergunta de novo).
  if (doc && P.ehPassoDeTexto(passo)) return { tipo: 'repete' };
  switch (passo) {
    case 'nome': {
      if (P.ehPergunta(t)) return { tipo: 'repete' };
      const nome = P.lerNome(t);
      return nome ? { tipo: 'avanca', sets: [sql`nome = ${nome}`], proximo: 'funcao', muda: { nome } } : { tipo: 'repete' };
    }
    case 'funcao': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      if (!o) return { tipo: 'repete' };
      if (o.valor.startsWith('v:')) {
        const vaga = ctx.vagas.find((v) => `v:${v.id}` === o.valor);
        if (!vaga) return { tipo: 'repete' };
        const daPagina = ctx.pagina.funcoes.find((f) => P.normalizar(f.nome) === P.normalizar(vaga.funcao_nome));
        const funcao = daPagina?.codigo ?? vaga.funcao_nome;
        return { tipo: 'avanca', sets: [sql`funcoes = ${arrTexto([funcao])}`, sql`vaga_id = ${vaga.id}::uuid`], proximo: 'ja_trabalhou', muda: { vagaId: vaga.id } };
      }
      const codigo = o.valor.slice(2);
      return { tipo: 'avanca', sets: [sql`funcoes = ${arrTexto([codigo])}`, sql`vaga_id = null`], proximo: 'ja_trabalhou', muda: { vagaId: null } };
    }
    case 'ja_trabalhou': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      return o ? { tipo: 'avanca', sets: [sql`experiencia = ${o.valor}`], proximo: 'experiencia' } : { tipo: 'repete' };
    }
    case 'experiencia': {
      const pular = r.valor === 'pular' || (!!t && P.OPCOES_DO_PASSO.experiencia!.some((o) => [o.titulo, ...(o.apelidos ?? [])].some((a) => P.normalizar(a) === P.normalizar(t))));
      if (pular) return { tipo: 'avanca', proximo: 'dias', pulou: true, respostas: { experiencia: null } };
      if (!t || P.ehPergunta(t)) return { tipo: 'repete' };
      return { tipo: 'avanca', proximo: 'dias', respostas: { experiencia: P.umaLinha(t, P.LETRAS_DA_RESPOSTA) } };
    }
    case 'dias': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      if (o?.valor === 'outros') return { tipo: 'avanca', proximo: 'dias_texto', respostas: {} };
      const dias = o ? P.diasDaOpcao(o.valor) : null;
      if (dias) return { tipo: 'avanca', sets: [sql`dias = ${arrTexto(dias)}`], proximo: 'turno', respostas: { dias: null } };
      const escritos = t ? P.lerDias(t) : [];
      if (escritos.length) return { tipo: 'avanca', sets: [sql`dias = ${arrTexto(escritos)}`], proximo: 'turno', respostas: { dias: P.umaLinha(t, 200) } };
      return { tipo: 'repete' };
    }
    case 'dias_texto': {
      if (!t || P.ehPergunta(t)) return { tipo: 'repete' };
      return { tipo: 'avanca', sets: [sql`dias = ${arrTexto(P.lerDias(t))}`], proximo: 'turno', respostas: { dias: P.umaLinha(t, 200) } };
    }
    case 'turno': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      return o ? { tipo: 'avanca', sets: [sql`turno = ${o.valor}`], proximo: 'maior_18', muda: { turno: o.valor } } : { tipo: 'repete' };
    }
    case 'maior_18': {
      // A idade escrita vale antes da opção: "tenho 17" começa por "tenho" (um jeito de dizer "Sim") e é um "Não". O "1"/"2"
      // da conexão por QR Code não é idade (`lerMaioridade` só lê de 10 a 99) e cai na opção.
      const idade = r.texto ? P.lerMaioridade(r.texto) : null;
      const o = idade === null ? opcaoEscolhida(passo, r, ctx, canal) : null;
      const maior = idade ?? (o ? o.valor === 'sim' : null);
      if (maior === null) return { tipo: 'repete' };
      // CI-17: a menor de 18 que quer a noite ouve a regra e SEGUE — quem decide é a gerente.
      const noite = horarioDaNoite(ctx);
      const antes = !maior && querANoite(ctx.cand?.turno)
        ? [{ texto: P.textoDoMenorNaNoite(noite ? `das ${horaCurta(noite.inicio)} às ${horaCurta(noite.fim)}` : null) }]
        : [];
      return { tipo: 'avanca', sets: [sql`maior_de_18 = ${maior}`], proximo: 'tipo_vaga', antes };
    }
    case 'tipo_vaga': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      return o ? { tipo: 'avanca', sets: [sql`tipo_vaga = ${o.valor}`], proximo: 'bairro' } : { tipo: 'repete' };
    }
    case 'bairro': {
      if (!t || P.ehPergunta(t)) return { tipo: 'repete' };
      if (P.pareceEndereco(t)) return { tipo: 'repete', dica: P.TEXTO_SO_O_BAIRRO };
      const bairro = P.umaLinha(t, P.LETRAS_DO_BAIRRO);
      return bairro.length >= 2 ? { tipo: 'avanca', sets: [sql`bairro = ${bairro}`], proximo: 'tempo' } : { tipo: 'repete' };
    }
    case 'tempo': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      if (o) return { tipo: 'avanca', sets: [sql`tempo_ate_loja = ${o.valor}`], proximo: 'conducoes' };
      const lido = t ? P.lerTempo(t) : null;
      return lido ? { tipo: 'avanca', sets: [sql`tempo_ate_loja = ${lido}`], proximo: 'conducoes', respostas: { tempo: P.umaLinha(t, 200) } } : { tipo: 'repete' };
    }
    case 'conducoes': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      return o ? { tipo: 'avanca', sets: [sql`conducoes = ${Number(o.valor)}`], proximo: 'gasto' } : { tipo: 'repete' };
    }
    case 'gasto': {
      if (!t || P.ehPergunta(t)) return { tipo: 'repete' };
      return { tipo: 'avanca', sets: [sql`gasto_dia = ${P.lerGasto(t)}`], proximo: 'volta', respostas: { gasto: P.umaLinha(t, 200) } };
    }
    case 'volta': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      return o
        ? { tipo: 'avanca', sets: [sql`volta_noite = ${o.valor}`], proximo: 'ctps', respostas: { volta_turno: ctx.cand?.turno === 'dia' ? 'dia' : 'noite' } }
        : { tipo: 'repete' };
    }
    case 'ctps': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      return o ? { tipo: 'avanca', sets: [sql`ctps_digital = ${o.valor}`], proximo: 'conta' } : { tipo: 'repete' };
    }
    case 'conta': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      return o ? { tipo: 'avanca', sets: [sql`conta_banco = ${o.valor === 'sim'}`], proximo: 'adaptacao' } : { tipo: 'repete' };
    }
    case 'adaptacao': {
      const o = opcaoEscolhida(passo, r, ctx, canal);
      if (!o) return { tipo: 'repete' };
      if (o.valor === 'nao') return { tipo: 'avanca', sets: [sql`adaptacao = null`], proximo: 'concluir', respostas: { adaptacao: null } };
      // "Sim, preciso de rampa na entrada": a explicação já veio junto.
      const palavras = P.normalizar(t).split(' ').filter(Boolean);
      if (!doc && palavras.length > 3) {
        const adaptacao = P.umaLinha(t, P.LETRAS_DA_RESPOSTA);
        return { tipo: 'avanca', sets: [sql`adaptacao = ${adaptacao}`], proximo: 'concluir', respostas: { adaptacao } };
      }
      return { tipo: 'avanca', proximo: 'adaptacao_texto' };
    }
    case 'adaptacao_texto': {
      if (!t) return { tipo: 'repete' };
      const adaptacao = P.umaLinha(t, P.LETRAS_DA_RESPOSTA);
      return { tipo: 'avanca', sets: [sql`adaptacao = ${adaptacao}`], proximo: 'concluir', respostas: { adaptacao } };
    }
    default:
      return { tipo: 'solta' };
  }
}

/**
 * A resposta que não casa: repete a pergunta DUAS vezes ("Para seguir, toque numa das opções 👇"); na 3ª, a mensagem vai ao
 * atendente (a pré-entrevista continua ativa, e a próxima resposta que casa segue de onde estava).
 */
async function repetir(db: any, e: EntradaDoPortao, a: Ativa, passo: P.Passo, ctx: Contexto, hoje: string, dica?: string): Promise<ResultadoDoPortao> {
  if (a.repeticoes >= P.REPETICOES_SOLTA) return NAO;
  const novo = a.repeticoes + 1;
  if (novo > P.REPETICOES_ANTES_DE_SOLTAR) {
    const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`repeticoes = ${P.REPETICOES_SOLTA}`], hoje));
    return ok ? NAO : SILENCIO;
  }
  const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`repeticoes = ${novo}`], hoje));
  if (!ok) return SILENCIO;
  const p = perguntaCom(ctx, passo, { retomando: true });
  const texto = dica ? `${dica}\n\n${p.texto}` : p.opcoes?.length ? `${p.texto}\n\n${P.textoParaSeguir(e.canal)}` : p.texto;
  return respondeu({ ...p, texto });
}

/** "Esperar a gerente": guarda a pergunta da vez; a próxima mensagem a traz de volta. */
async function esperar(db: any, a: Ativa, passo: P.Passo, hoje: string): Promise<ResultadoDoPortao> {
  const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`passo = ${P.PREFIXO_DA_ESPERA + passo}`], hoje));
  return ok ? respondeu({ texto: P.TEXTO_ESPERAR }) : SILENCIO;
}

/** "Continuar" (ou a mensagem depois do "Esperar a gerente"): a pergunta da vez de novo. */
async function continuar(db: any, a: Ativa, passo: P.Passo, hoje: string, prefixo: string): Promise<ResultadoDoPortao> {
  if (!a.candidatoId && passo !== 'abertura') return NAO;
  const ctx = await lerContexto(db, a.tenantId, a.unidadeId, a.candidatoId);
  const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`passo = ${passo}`, sql`repeticoes = 0`], hoje));
  if (!ok) return SILENCIO;
  const p = perguntaCom(ctx, passo, { retomando: true });
  return respondeu({ ...p, texto: `${prefixo}${p.texto}` });
}

// ───────────────────────── a abertura e a ficha ─────────────────────────

async function responderAbertura(db: any, e: EntradaDoPortao, a: Ativa, r: Resposta, deps: DepsDoPortao, agora: Date | null): Promise<ResultadoDoPortao> {
  const hoje = hojeDe(agora);
  const o = r.valor
    ? (P.OPCOES_DO_PASSO.abertura ?? []).find((x) => x.valor === r.valor) ?? null
    : P.casarOpcao(r.texto, P.OPCOES_DO_PASSO.abertura ?? [], e.canal);
  if (!o) {
    if (r.texto && P.ehPergunta(r.texto)) return NAO;
    if (r.texto && P.ofereceDocumento(r.texto)) {
      const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`passo = ${a.passo}`], hoje));
      return ok ? respondeu({ texto: P.TEXTO_DO_DOCUMENTO }, P.perguntaDoPasso('abertura')) : SILENCIO;
    }
    const ctx = await lerContexto(db, a.tenantId, a.unidadeId, null);
    return repetir(db, e, a, 'abertura', ctx, hoje);
  }
  if (o.valor === 'agora_nao') {
    const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`situacao = 'desistiu'`], hoje));
    return ok ? respondeu({ texto: P.TEXTO_AGORA_NAO }) : SILENCIO;
  }
  return comecar(db, e, a, o.valor === 'pessoa' ? 'pessoa' : 'perguntas', deps, agora);
}

/** A ficha da loja para este telefone (em qualquer das formas em que o número pode estar guardado). */
async function fichaDoTelefone(tx: any, tenantId: string, unidadeId: string, chave: string, travar: boolean): Promise<{ id: string; situacao: string } | null> {
  const [c] = linhas(
    await tx.execute(sql`
      select id::text as id, situacao from candidato
       where tenant_id = ${tenantId} and unidade_id = ${unidadeId}
         and telefone in (${listaDeTelefones(chave)})
       order by atualizado_em desc, id
       limit 1
       ${travar ? sql`for update` : sql``}`),
  );
  return c ? { id: c.id, situacao: String(c.situacao) } : null;
}

/** As situações em que a pré-entrevista recomeça na mesma ficha (o resto está com a gerente). */
const RECOMECA = new Set(['pre_entrevista', 'banco', 'reprovado']);

/**
 * "Começar" (ou "Falar com uma pessoa" na abertura): a ficha nasce (ou recomeça a da pessoa que estava no banco de talentos
 * ou não seguiu), com o aceite da abertura, e o andamento vai para a 1ª pergunta. Tudo numa transação, só se o passo ainda é
 * a abertura. A ficha com a gerente (nova, em análise, entrevista…) não recomeça.
 */
async function comecar(db: any, e: EntradaDoPortao, a: Ativa, depois: 'perguntas' | 'pessoa', deps: DepsDoPortao, agora: Date | null): Promise<ResultadoDoPortao> {
  const hoje = hojeDe(agora);
  if (deps.moduloLigado && !(await deps.moduloLigado(a.tenantId, a.unidadeId))) {
    await db.transaction((tx: any) => gravarSeAindaFor(tx, a, [sql`situacao = 'desistiu'`], hoje));
    return NAO;
  }
  const equipe = depois === 'pessoa' ? await equipeAgora(db, deps, a, agora) : null;
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    try {
      const r = await db.transaction(async (tx: any): Promise<ResultadoDoPortao | { candidatoId: string }> => {
        const primeiro = depois === 'pessoa' ? `${P.PREFIXO_DA_PESSOA}nome` : 'nome';
        if (!(await gravarSeAindaFor(tx, a, [sql`passo = ${primeiro}`, sql`repeticoes = 0`], hoje))) return SILENCIO;
        const ficha = await fichaDoTelefone(tx, a.tenantId, a.unidadeId, a.telefone, true);
        if (ficha && !RECOMECA.has(ficha.situacao)) {
          await tx.execute(sql`update pre_entrevista set situacao = 'desistiu', candidato_id = ${ficha.id} where id = ${a.id}`);
          return respondeu({ texto: P.TEXTO_FICHA_COM_A_GERENTE });
        }
        let candidatoId: string;
        if (ficha) {
          candidatoId = ficha.id;
          await tx.execute(sql`
            update candidato
               set situacao = 'pre_entrevista', origem = coalesce(origem, 'pre_entrevista'),
                   pre_respostas = '{}'::jsonb, pre_concluida_em = null, pre_resumo = null, pre_resumo_em = null,
                   consentimento_em = clock_timestamp(), consentimento_versao = ${P.VERSAO_DO_CONSENTIMENTO},
                   expurgo_em = greatest(expurgo_em, ${hoje}::date + ${P.DIAS_DA_CONVERSA}::int),
                   atualizado_em = clock_timestamp(), recebido_em = clock_timestamp()
             where id = ${candidatoId} and tenant_id = ${a.tenantId}`);
          await tx.execute(sql`
            insert into candidato_evento (candidato_id, tenant_id, tipo, de, para, texto)
            values (${candidatoId}, ${a.tenantId}, 'pre_entrevista', ${ficha.situacao}, 'pre_entrevista', 'Começou a pré-entrevista de novo pelo WhatsApp.')`);
        } else {
          const [c] = linhas(
            await tx.execute(sql`
              insert into candidato (tenant_id, unidade_id, protocolo, situacao, telefone, origem, consentimento_em, consentimento_versao, expurgo_em)
              values (${a.tenantId}, ${a.unidadeId}, ${gerarProtocolo()}, 'pre_entrevista', ${a.telefone}, 'pre_entrevista',
                      clock_timestamp(), ${P.VERSAO_DO_CONSENTIMENTO}, ${hoje}::date + ${P.DIAS_DA_CONVERSA}::int)
              returning id::text as id`),
          );
          candidatoId = c.id;
          await evento(tx, a.tenantId, candidatoId, 'pre_entrevista', 'pre_entrevista', 'Começou a pré-entrevista pelo WhatsApp.');
        }
        await tx.execute(sql`update pre_entrevista set candidato_id = ${candidatoId} where id = ${a.id}`);
        if (equipe) await gravarPedidoDePessoa(tx, a.tenantId, candidatoId, agora, equipe.atendendo ? 'no_horario' : 'fora_do_horario');
        return { candidatoId };
      });
      if ('tratou' in r) return r;
      if (equipe) return respondeu({ texto: P.textoDaPessoa(equipe.atendendo, equipe.voltaTexto), opcoes: P.opcoesDaPessoa() });
      return respondeu(P.perguntaDoPasso('nome'));
    } catch (err: any) {
      // Protocolo repetido na empresa (raríssimo) ou a ficha pública gravada no mesmo instante: tenta de novo (a transação
      // voltou inteira — o passo ainda é a abertura).
      if (err?.code === '23505' || err?.cause?.code === '23505') continue;
      throw err;
    }
  }
  return NAO;
}

// ───────────────────────── falar com uma pessoa ─────────────────────────

async function equipeAgora(db: any, deps: DepsDoPortao, a: Ativa, agora: Date | null): Promise<{ atendendo: boolean; voltaTexto: string | null }> {
  const quando = agora ?? new Date();
  try {
    if (deps.equipe) return await deps.equipe(a.tenantId, a.unidadeId, quando);
    return await situacaoDaEquipe(db, a.tenantId, { unidadeId: a.unidadeId }, quando);
  } catch {
    return { atendendo: true, voltaTexto: null };
  }
}

/**
 * O pedido de uma pessoa: grava na ficha (o aviso do Mister à gerente sai por ele — CI-27, fora da fila dos pedidos) e o
 * histórico. O pedido ainda aberto há menos de 72 h não se grava de novo (a gerente já foi avisada).
 */
async function gravarPedidoDePessoa(tx: any, tenantId: string, candidatoId: string, agora: Date | null, para: string, motivo = 'pre_entrevista'): Promise<boolean> {
  const r = linhas(
    await tx.execute(sql`
      update candidato
         set pessoa_pedida_em = clock_timestamp(), pessoa_pedida_motivo = ${motivo}, pessoa_respondida_em = null,
             atualizado_em = clock_timestamp()
       where id = ${candidatoId} and tenant_id = ${tenantId}
         and not (pessoa_pedida_em is not null and pessoa_respondida_em is null and pessoa_pedida_motivo = ${motivo}
                  and pessoa_pedida_em > ${agoraSql(agora)} - make_interval(hours => ${P.HORAS_DO_PEDIDO_DE_PESSOA}::int))
      returning id`),
  );
  if (!r.length) return false;
  await evento(
    tx,
    tenantId,
    candidatoId,
    'pessoa',
    para,
    motivo === 'explicacao' ? 'Pediu explicação da decisão pelo WhatsApp.' : 'Pediu para falar com uma pessoa na pré-entrevista.',
  );
  return true;
}

async function pedirPessoa(db: any, e: EntradaDoPortao, a: Ativa, passo: P.Passo, deps: DepsDoPortao, agora: Date | null): Promise<ResultadoDoPortao> {
  if (!a.candidatoId) return passo === 'abertura' ? comecar(db, e, a, 'pessoa', deps, agora) : NAO;
  const hoje = hojeDe(agora);
  const equipe = await equipeAgora(db, deps, a, agora);
  const ok = await db.transaction(async (tx: any) => {
    // O passo ganha o prefixo: a próxima resposta escrita é lida primeiro contra "Continuar" / "Esperar a gerente".
    if (!(await gravarSeAindaFor(tx, a, [sql`passo = ${P.PREFIXO_DA_PESSOA + passo}`], hoje))) return false;
    await gravarPedidoDePessoa(tx, a.tenantId, a.candidatoId!, agora, equipe.atendendo ? 'no_horario' : 'fora_do_horario');
    return true;
  });
  return ok ? respondeu({ texto: P.textoDaPessoa(equipe.atendendo, equipe.voltaTexto), opcoes: P.opcoesDaPessoa() }) : SILENCIO;
}

// ───────────────────────── o banco de talentos ─────────────────────────

/** A resposta da pergunta do banco de talentos (a pré-entrevista concluída): o toque a qualquer hora; o texto, até 24 h. */
async function responderBanco(db: any, e: EntradaDoPortao, chave: string, toque: string | null, texto: string, agora: Date | null): Promise<ResultadoDoPortao> {
  let valor: string | null = null;
  if (toque) {
    const l = P.lerIdDaOpcao(toque);
    if (l?.passo !== 'banco') return NAO;
    valor = l.valor;
  } else {
    // Só o texto que É uma resposta do banco consulta o banco de dados (cada mensagem da loja passa por aqui).
    const o = P.casarOpcao(texto, P.OPCOES_DO_PASSO.banco ?? [], e.canal);
    if (!o) return NAO;
    valor = o.valor;
  }
  if (valor !== 'sim' && valor !== 'nao') return NAO;
  const [b] = linhas(
    await db.execute(sql`
      select p.id::text as id, p.candidato_id::text as candidato_id,
             p.concluida_em > ${agoraSql(agora)} - make_interval(hours => ${P.HORAS_DA_RETOMADA}::int) as recente
        from pre_entrevista p
       where p.tenant_id = ${e.tenantId} and p.telefone = ${chave} and p.situacao = 'concluida' and p.passo = 'banco'
         and p.candidato_id is not null
       order by p.concluida_em desc
       limit 1`),
  );
  if (!b || (!toque && b.recente !== true)) return NAO;
  const hoje = hojeDe(agora);
  const ok = await db.transaction(async (tx: any) => {
    const r = linhas(
      await tx.execute(sql`
        update pre_entrevista set passo = ${P.PASSO_FIM}, atividade_em = clock_timestamp()
         where id = ${b.id} and passo = 'banco' and situacao = 'concluida'
        returning id`),
    );
    if (!r.length) return false;
    if (valor === 'sim') {
      await tx.execute(sql`
        update candidato
           set banco_aceito_em = case when banco_aceito_em is not null and banco_cancelado_em is null then banco_aceito_em
                                      else clock_timestamp() end,
               banco_versao = case when banco_aceito_em is not null and banco_cancelado_em is null then banco_versao
                                   else ${P.VERSAO_DO_BANCO} end,
               banco_cancelado_em = null,
               comunicacao_aceita_em = case when comunicacao_aceita_em is not null and comunicacao_cancelada_em is null
                                            then comunicacao_aceita_em else clock_timestamp() end,
               comunicacao_versao = case when comunicacao_aceita_em is not null and comunicacao_cancelada_em is null
                                         then comunicacao_versao else ${P.VERSAO_DO_BANCO} end,
               comunicacao_cancelada_em = null,
               expurgo_em = greatest(expurgo_em, (${hoje}::date + make_interval(months => ${P.MESES_DO_BANCO}::int))::date),
               atualizado_em = clock_timestamp()
         where id = ${b.candidato_id} and tenant_id = ${e.tenantId}`);
      await evento(tx, e.tenantId, b.candidato_id, 'banco', 'entrou', 'Quis ficar no banco de talentos por 12 meses (pré-entrevista).');
    }
    return true;
  });
  if (!ok) return SILENCIO;
  return respondeu({ texto: valor === 'sim' ? P.TEXTO_BANCO_SIM : P.TEXTO_BANCO_NAO });
}

// ───────────────────────── o "Pedir explicação" ─────────────────────────

/**
 * O "Pedir explicação" do retorno da decisão (o botão `pre:explicar`, ou o "1" do menu na conexão por QR Code): a última
 * decisão mandada a este telefone nos últimos 7 dias. Grava o pedido na decisão e na ficha (o aviso do Mister à gerente) e
 * responde. `soComPendente` (o texto): só com a decisão sem pedido ainda — senão null, e a mensagem segue ao atendente.
 */
async function explicar(
  db: any,
  tenantId: string,
  chave: string,
  agora: Date | null,
  soComPendente: boolean,
  horas: number,
): Promise<ResultadoDoPortao | null> {
  return db.transaction(async (tx: any) => {
    const [d] = linhas(
      await tx.execute(sql`
        select id::text as id, candidato_id::text as candidato_id, explicacao_pedida_em is not null as ja
          from candidato_decisao
         where tenant_id = ${tenantId}
           and telefone in (${listaDeTelefones(chave)})
           and retorno = 'enviado'
           and retorno_em > ${agoraSql(agora)} - make_interval(hours => ${horas}::int)
         order by retorno_em desc, id
         limit 1
         for update`),
    );
    if (!d) return null;
    if (d.ja) return soComPendente ? null : respondeu({ texto: P.TEXTO_EXPLICACAO_ANOTADA });
    await tx.execute(sql`update candidato_decisao set explicacao_pedida_em = clock_timestamp() where id = ${d.id} and explicacao_pedida_em is null`);
    if (d.candidato_id) await gravarPedidoDePessoa(tx, tenantId, d.candidato_id, agora, 'explicacao', 'explicacao');
    return respondeu({ texto: P.TEXTO_EXPLICACAO_ANOTADA });
  });
}

// ───────────────────────── a IA (quando a loja liga) ─────────────────────────

/** Quanto a leitura pela IA pode levar, no total (a pessoa está esperando — V106). */
export const PRAZO_DA_IA_MS = 6_000;
/**
 * O teto da leitura pela IA (ERR-593): no modelo 5.5 o raciocínio vem ligado e conta no `max_tokens` — um teto do tamanho
 * da resposta (um código) sairia vazio. 1.500 com o esforço baixo; só se paga o que sai.
 */
export const SAIDA_DA_LEITURA_DA_PRE = { maxTokens: 1_500, esforco: 'low' } as const;

async function interpretarComIa(db: any, deps: DepsDoPortao, a: Ativa, passo: P.Passo, ctx: Contexto, texto: string): Promise<string | null> {
  if (!deps.ia) return null;
  try {
    const [aj] = linhas(
      await db.execute(sql`select atendente_ia from contratacao_ajuste where tenant_id = ${a.tenantId} and unidade_id = ${a.unidadeId}`),
    );
    if (aj?.atendente_ia !== true) return null;
    const opcoes = opcoesDe(passo, ctx);
    if (!opcoes.length) return null;
    const pergunta = perguntaCom(ctx, passo, { retomando: true }).texto;
    const pedido: PedidoDaIaDoPortao = {
      recurso: 'pre_entrevista_ia',
      ...SAIDA_DA_LEITURA_DA_PRE,
      prazoMs: PRAZO_DA_IA_MS,
      system:
        'Você lê a resposta de um candidato a uma pergunta de múltipla escolha de uma pré-entrevista de emprego. ' +
        'Responda SÓ com o código de UMA das opções, exatamente como está escrito, ou com NENHUMA quando a resposta não escolhe ' +
        'claramente uma delas. Nunca escreva outra coisa.',
      messages: [
        {
          role: 'user',
          content: `Pergunta: ${pergunta}\nOpções:\n${opcoes.map((o) => `${o.valor} = ${o.titulo}`).join('\n')}\nResposta do candidato: """${P.umaLinha(texto, 300)}"""`,
        },
      ],
    };
    let relogio: NodeJS.Timeout | undefined;
    const r = await Promise.race([
      deps.ia(a.tenantId, pedido),
      new Promise<null>((ok) => {
        relogio = setTimeout(() => ok(null), PRAZO_DA_IA_MS);
      }),
    ]).finally(() => relogio && clearTimeout(relogio));
    if (r?.parou === 'max_tokens') {
      log.warn('Pré-entrevista: a leitura pela IA saiu cortada pelo teto (ERR-593) — a pergunta é repetida.');
      return null;
    }
    const valor = String(r?.texto ?? '').trim().split(/\s+/)[0] ?? '';
    return opcoes.some((o) => o.valor === valor) ? valor : null;
  } catch (err: any) {
    if (!semTabela(err)) log.warn(`Pré-entrevista: a IA não leu a resposta (${String(err?.motivo ?? err?.message ?? err).slice(0, 120)}).`);
    return null;
  }
}

// ───────────────────────── a ferramenta do atendente ─────────────────────────

export type ResultadoDoInicio =
  | { ok: true; mensagens: P.MensagemDoPortao[] }
  | { ok: false; motivo: 'telefone' | 'loja' | 'pagina' };

/** O primeiro passo que a ficha ainda não respondeu (a retomada de uma ficha em pré-entrevista sem andamento ativo). */
function primeiroSemResposta(c: any): P.Passo {
  if (!c.nome) return 'nome';
  if (!(c.funcoes ?? []).length) return 'funcao';
  if (!c.experiencia) return 'ja_trabalhou';
  if (!(c.dias ?? []).length && !(c.pre_respostas ?? {}).dias) return 'dias';
  if (!c.turno) return 'turno';
  if (c.maior_de_18 === null || c.maior_de_18 === undefined) return 'maior_18';
  if (!c.tipo_vaga) return 'tipo_vaga';
  if (!c.bairro) return 'bairro';
  if (!c.tempo_ate_loja) return 'tempo';
  if (c.conducoes === null || c.conducoes === undefined) return 'conducoes';
  if (!('gasto' in (c.pre_respostas ?? {}))) return 'gasto';
  if (!c.volta_noite) return 'volta';
  if (!c.ctps_digital) return 'ctps';
  if (c.conta_banco === null || c.conta_banco === undefined) return 'conta';
  return 'adaptacao';
}

/**
 * A ferramenta `iniciar_pre_entrevista`: cria (ou retoma) a pré-entrevista deste telefone e devolve o que mandar — a
 * abertura (com o aceite), a pergunta em que parou, ou o aviso de que a ficha já está com a gerente. Quem chama manda.
 */
export async function iniciarPreEntrevista(
  db: any,
  e: { tenantId: string; unidadeId: string | null; canal: CanalDaPreEntrevista; de: string; nomeDaLoja: string | null },
  deps: DepsDoPortao = {},
): Promise<ResultadoDoInicio> {
  const chave = chaveTelefone(e.de);
  if (!e.tenantId || !chave) return { ok: false, motivo: 'telefone' };
  const agora = deps.agora?.() ?? null;
  const hoje = hojeDe(agora);

  // A loja: a do número; sem ela, a única da empresa (com mais de uma, não dá para saber a vaga de qual loja).
  let unidadeId = e.unidadeId;
  if (!unidadeId) {
    const lojas = linhas(await db.execute(sql`select id::text as id from unidade where tenant_id = ${e.tenantId} and deleted_at is null order by id limit 2`));
    if (lojas.length !== 1) return { ok: false, motivo: 'loja' };
    unidadeId = lojas[0].id as string;
  }
  if (deps.moduloLigado && !(await deps.moduloLigado(e.tenantId, unidadeId))) return { ok: false, motivo: 'pagina' };
  const [pg] = linhas(await db.execute(sql`select ligada from vaga_pagina where tenant_id = ${e.tenantId} and unidade_id = ${unidadeId}`));
  if (pg?.ligada !== true) return { ok: false, motivo: 'pagina' };

  const abertura = P.mensagensDaAbertura(e.nomeDaLoja ?? '');
  const ativa = await lerAtiva(db, e.tenantId, chave, agora);
  if (ativa) {
    const lido = P.lerPasso(ativa.passo);
    if (!lido || lido.passo === 'abertura') {
      const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, ativa, [sql`passo = 'abertura'`, sql`repeticoes = 0`], hoje));
      if (!ok) return { ok: true, mensagens: [] };
      // Parada há pouco: só o convite com os botões (a pessoa já leu o resto); há mais de 24 h, a abertura inteira.
      return { ok: true, mensagens: ativa.recente ? [abertura[abertura.length - 1]] : abertura };
    }
    const ctx = await lerContexto(db, ativa.tenantId, ativa.unidadeId, ativa.candidatoId);
    const passo = passoQueVale(lido.passo, ctx);
    const ok = await db.transaction((tx: any) => gravarSeAindaFor(tx, ativa, [sql`passo = ${passo}`, sql`repeticoes = 0`], hoje));
    if (!ok) return { ok: true, mensagens: [] };
    const p = perguntaCom(ctx, passo, { retomando: true });
    return { ok: true, mensagens: [{ ...p, texto: `${P.TEXTO_RETOMADA}\n\n${p.texto}` }] };
  }

  const ficha = await fichaDoTelefone(db, e.tenantId, unidadeId, chave, false);
  if (ficha && !RECOMECA.has(ficha.situacao)) return { ok: true, mensagens: [{ texto: P.TEXTO_FICHA_COM_A_GERENTE }] };

  // A ficha em pré-entrevista sem andamento ativo (a conversa ficou para trás): retoma na 1ª pergunta sem resposta.
  let passo: P.Passo = 'abertura';
  let ctx: Contexto | null = null;
  if (ficha?.situacao === 'pre_entrevista') {
    const [c] = linhas(await db.execute(sql`select * from candidato where id = ${ficha.id} and tenant_id = ${e.tenantId}`));
    ctx = await lerContexto(db, e.tenantId, unidadeId, ficha.id);
    passo = passoQueVale(primeiroSemResposta(c ?? {}), ctx);
  }
  const canal = e.canal === 'evolution' ? 'evolution' : 'cloud';
  const criada = linhas(
    await db.execute(sql`
      insert into pre_entrevista (tenant_id, unidade_id, telefone, candidato_id, passo, canal, expurgo_em)
      values (${e.tenantId}, ${unidadeId}, ${chave}, ${passo === 'abertura' ? null : ficha!.id}, ${passo}, ${canal},
              ${hoje}::date + ${P.DIAS_DA_CONVERSA}::int)
      on conflict (tenant_id, telefone) where situacao = 'ativa' do nothing
      returning id`),
  );
  // Duas chamadas ao mesmo tempo: a outra criou e mandou.
  if (!criada.length) return { ok: true, mensagens: [] };
  if (passo === 'abertura') return { ok: true, mensagens: abertura };
  const p = perguntaCom(ctx!, passo, { retomando: true });
  return { ok: true, mensagens: [{ ...p, texto: `${P.TEXTO_RETOMADA}\n\n${p.texto}` }] };
}
