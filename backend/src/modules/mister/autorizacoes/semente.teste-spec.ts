import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Client } from 'pg';
import type { AuthUser } from '../../../auth/auth-user';
import { cifrar } from '../../../common/cifra-segredo';
import { dataNoFuso, somarDias } from '../../../common/data';
import { pelaRota } from '../../../common/pela-rota.teste-spec';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { AutorizacoesController } from './autorizacoes.controller';
import type { Tipo } from './catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS das autorizações (não roda sozinho): a loja aberta com o que cada tipo precisa, os fatos no registro do Regem, e as portas.

export const PIN = '730951';
export const MIN = 60_000;
export const ha = (min: number): Date => new Date(Date.now() - min * MIN);

export const FRASE_SECRETA = 'o girassol da varanda';

/** As chaves que a frente usa. Devolve quem desfaz. */
export function ligarAsChaves(): () => void {
  const novas: Record<string, string> = { MISTER_AUTORIZACOES: '1', LOJAS_NOS_APLICATIVOS: '1', MISTER_PEDIDO_DE_PLANO: '1', MISTER_DOCUMENTOS: '1', SEGREDOS_CHAVE: randomBytes(32).toString('base64') };
  const antes = Object.fromEntries(Object.keys(novas).map((c) => [c, process.env[c]]));
  Object.assign(process.env, novas);
  return () => {
    for (const [c, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
    }
  };
}

export async function comPin(b: Bancada, u: AuthUser): Promise<AuthUser> {
  await b.q('insert into mister_aprovacao (tenant_id, colaborador_id, pin_hash, frase) values ($1, $2, $3, $4)', [u.tenantId, u.colaboradorId, await bcrypt.hash(PIN, 4), cifrar(FRASE_SECRETA)]);
  return u;
}

/** O número do Mister é um só do banco: ligado para as provas do uso. */
export const ligarONumero = (b: Bancada): Promise<any> =>
  b.q(`insert into mister_numero (id, phone_id, waba_id, numero, nome_exibido, forma, situacao, ligado, conectado_em, situacao_em)
       values (1, '100', '200', '5511900000000', 'Mister', 'token', 'conectado', true, now(), now())
       on conflict (id) do update set phone_id = '100', waba_id = '200', numero = '5511900000000', situacao = 'conectado', ligado = true`);
export const desligarONumero = (b: Bancada): Promise<any> => b.q('update mister_numero set ligado = false where id = 1');

export interface LojaPronta {
  id: string;
  servidorId: string;
  impressoras: { id: string; nome: string }[];
  caixaId: string;
}

/** A loja aberta, com o servidor respondendo, duas impressoras e o cupom fiscal valendo. */
export async function lojaPronta(b: Bancada, casa: CasaDeTeste, i = 0): Promise<LojaPronta> {
  const loja = casa.lojas[i].id;
  const t = { tenant_id: casa.tenantId, unidade_id: loja };
  const servidor = await b.inserir('equipamento', { ...t, tipo: 'servidor', nome: 'Servidor da loja', ativo: true });
  await b.inserir('edge_status', { ...t, equipamento_id: servidor.id, versao: '9.9.9', saude: JSON.stringify({ impressaoPendentes: 3 }), recebido_em: new Date() });
  const impressoras: LojaPronta['impressoras'] = [];
  for (const nome of ['Impressora da cozinha', 'Impressora do balcão']) impressoras.push({ id: (await b.inserir('equipamento', { ...t, tipo: 'impressora', nome, ativo: true })).id, nome });
  const caixa = await b.inserir('caixa_sessao', { ...t, status: 'aberta', aberta_em: ha(120) });
  await b.inserir('fiscal_config', { ...t, ativo: true });
  await b.inserir('fiscal_credencial', { ...t, cert_valido_ate: new Date(Date.now() + 200 * 864e5) });
  return { id: loja, servidorId: servidor.id, impressoras, caixaId: caixa.id };
}

/** Uma impressora parada, com via esperando: o episódio que o vigia grava. */
export async function impressoraParou(b: Bancada, casa: CasaDeTeste, l: LojaPronta, o: { qual?: number; min?: number } = {}): Promise<{ id: string; chave: string }> {
  const imp = l.impressoras[o.qual ?? 0];
  const chave = `srv:${l.servidorId}:impressora:${imp.id}`;
  const i = await b.inserir('vigia_incidente', {
    tenant_id: casa.tenantId, unidade_id: l.id, equipamento_id: l.servidorId, regra: 'impressora_parada', chave, gravidade: 'critico', publico: 'loja', situacao: 'aberto',
    evidencia: JSON.stringify({ nome: imp.nome, motivo: 'sem_responder', impressoraId: imp.id }), primeira_em: ha(o.min ?? 4), ultima_em: new Date(),
  });
  return { id: i.id, chave };
}
export const impressoraVoltou = (b: Bancada, id: string): Promise<any> => b.q(`update vigia_incidente set situacao = 'recuperado', fechado_em = clock_timestamp() where id = $1`, [id]);

let numero = randomInt(1_000, 900_000);
/** Uma nota mandada há `min` minutos, sem resposta. */
export async function notaSemResposta(b: Bancada, casa: CasaDeTeste, loja: string, o: { min?: number; tentativas?: number } = {}): Promise<{ id: string; numero: number }> {
  const n = ++numero;
  const l = await b.inserir('nota_fiscal', {
    tenant_id: casa.tenantId, unidade_id: loja, numero: n, serie: 2, status: 'pendente', simulada: false, chave: String(n).padStart(44, '3'), created_at: ha(o.min ?? 40),
    tentativas_consulta: o.tentativas ?? 0, consultada_em: null,
  });
  return { id: l.id, numero: n };
}

/** O produto que acabou, com a ficha de um insumo, e a nota que fez o insumo subir: o aplicativo continua com ele pausado. */
export async function produtoVoltou(b: Bancada, casa: CasaDeTeste, loja: string, o: { nome?: string; aplicativos?: string[]; refTipo?: string; porque?: string; min?: number } = {}) {
  const quando = ha(o.min ?? 5);
  const t = { tenant_id: casa.tenantId };
  const item = await b.inserir('item_estoque', { ...t, unidade_id: loja, nome: `Insumo ${randomUUID().slice(0, 6)}` });
  const produto = await b.inserir('produto', { ...t, nome: o.nome ?? 'Batata grande', item_id: item.id, ativo: true, preco_venda: '20.00' });
  await b.inserir('movimento_estoque', { ...t, unidade_id: loja, item_id: item.id, tipo: 'entrada', quantidade: '10', ref_tipo: o.refTipo ?? 'recebimento_item', ref_id: randomUUID(), created_at: quando });
  const ids: string[] = [];
  for (const aplicativo of o.aplicativos ?? ['ifood', '99food'])
    ids.push((await b.inserir('aplicativo_achado', {
      ...t, unidade_id: loja, aplicativo, assunto: 'voltou', alvo: `produto:${produto.id}`, produto_id: produto.id, situacao: 'aberto', leitura_em: new Date(),
      visto: JSON.stringify({ porque: o.porque ?? 'estoque', desde: quando.toISOString() }),
    })).id);
  return { produtoId: produto.id as string, itemId: item.id as string, ids };
}

const resumoDe = (t: string): string => createHash('sha256').update(t).digest('hex');

/** O Liame ligado nesta loja, com a permissão de receber o pedido de plano. */
export async function liameLigado(b: Bancada, casa: CasaDeTeste, loja: string): Promise<string> {
  const token = await b.inserir('integracao_token_loja', {
    tenant_id: casa.tenantId, unidade_id: loja, cliente: 'liame', prefixo: `rgm_it_${randomUUID().slice(0, 6)}`, token_hash: resumoDe(randomUUID()), escopos: '{marketing.resumo.enviar,marketing.plano.atender}',
    autorizado_via: 'autorizacao_loja', autorizado_por: casa.presidente.colaboradorId,
  });
  await b.inserir('integracao_ligacao', { id: token.id, tenant_id: casa.tenantId, aplicativo: 'liame-app', prefixo: `dms_lg_regem_${randomUUID().slice(0, 5)}`, segredo_hash: resumoDe(randomUUID()) });
  return token.id;
}

/** O plano de agora, com o último dia daqui a `dias`, e o aviso do Liame de que ele acaba. */
export async function planoAcabando(b: Bancada, casa: CasaDeTeste, loja: string, ligacaoId: string, dias: number): Promise<{ ultimoDia: string }> {
  const ultimoDia = somarDias(dataNoFuso(new Date()), dias);
  const inicio = somarDias(ultimoDia, -29);
  const base = { tenant_id: casa.tenantId, unidade_id: loja, cliente: 'liame', ligacao_id: ligacaoId, formato: 1, gerado_em: new Date() };
  await b.inserir('marketing_resumo', {
    ...base, tipo: 'semana', referencia: `semana:${randomUUID()}`, periodo_de: inicio, periodo_ate: ultimoDia, conteudo_hash: resumoDe(randomUUID()),
    blocos: JSON.stringify({ plano: { objetivo: 'engajamento', inicio, fim: ultimoDia, formatos: [{ formato: 'reels', planejados: 4, publicados: 2 }] } }),
  });
  await b.inserir('marketing_resumo', {
    ...base, tipo: 'aviso', referencia: `plano_acabando:${randomUUID()}`, situacao_aviso: 'aberto', conteudo_hash: resumoDe(randomUUID()),
    blocos: JSON.stringify({ aviso: { tipo: 'plano_acabando', prazo: `${somarDias(ultimoDia, 1)}T03:00:00.000Z` } }),
  });
  return { ultimoDia };
}

// ── as portas ──

export const naPorta = (b: Bancada) => {
  const c = () => b.peca(AutorizacoesController);
  const ler = (metodo: string) => (user: AuthUser, query: Record<string, string> = {}, id?: string) => pelaRota(c(), metodo, { user, query, params: id ? { id } : {} });
  const mandar = (metodo: string) => (user: AuthUser, body: unknown = {}, id?: string) => pelaRota(c(), metodo, { user, body, params: id ? { id } : {} });
  return {
    tela: ler('daTela'), dar: ler('paraDar'), sozinho: ler('jaSaiSozinho'), frase: ler('frase'), gaveta: (user: AuthUser, id: string) => ler('daGaveta')(user, {}, id), ajustes: ler('ajustes'), salvarAjustes: mandar('salvarAjustes'),
    assinar: mandar('assinar'), parar: (user: AuthUser, id: string, body: unknown = {}) => mandar('parar')(user, body, id), pararTodas: mandar('pararTodas'), pedir: mandar('pedir'), agoraNao: mandar('agoraNao'),
    naoEra: (user: AuthUser, id: string, body: unknown) => mandar('naoEra')(user, body, id), naoDestaVez: (user: AuthUser, id: string) => mandar('naoDestaVez')(user, {}, id),
  };
};
export type Portas = ReturnType<typeof naPorta>;

/** Lê a frase e a assina, como a tela faz. */
export async function dar(p: Portas, u: AuthUser, o: { tipo: Tipo; lojas: string[]; limite: number; valor?: number; dias?: number; pin?: string }): Promise<{ id: string; frase: any }> {
  const { tipo, lojas, limite, valor, dias = 90 } = o;
  const frase = await p.frase(u, { acao: 'nova', tipo, lojas: lojas.join(','), limite: String(limite), ...(valor ? { valor: String(valor) } : {}), dias: String(dias) });
  const id = randomUUID();
  await p.assinar(u, { id, acao: 'nova', tipo, lojas, limite, ...(valor ? { valor } : {}), dias, marca: frase.marca, pin: o.pin ?? PIN });
  return { id, frase };
}

/** Junta os pedidos na vez da empresa: os dois primeiros param atrás do teste, um depois do outro, e só então a vez é solta. */
export async function juntosNaVez<T>(tenantId: string, fazer: (() => Promise<T>)[]): Promise<PromiseSettledResult<T>[]> {
  const c = new Client({ connectionString: process.env.DATABASE_URL, application_name: 'autorizacoes-na-vez' });
  await c.connect();
  try {
    await c.query('begin');
    await c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`mister-autorizacoes:${tenantId}`]);
    const todos = Promise.allSettled(fazer.map((f) => f()));
    const desde = Date.now();
    for (;;) {
      const { rows } = await c.query('select count(*)::int as n from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid))');
      if (rows[0].n >= Math.min(2, fazer.length)) break;
      if (Date.now() - desde > 20_000) throw new Error('os pedidos não chegaram à vez da empresa');
      await new Promise((r) => setTimeout(r, 20));
    }
    await c.query('commit');
    return await todos;
  } finally {
    await c.end();
  }
}

/**
 * O tempo que passou, ou a ação que mudou numa versão nova: a guarda do banco não deixa reescrever o que foi assinado, então o teste
 * passa por fora dela, só nesta transação.
 */
export const porForaDaGuarda = (b: Bancada, muda: string): Promise<unknown> => b.q(`begin; set local session_replication_role = replica; update mister_autorizacao set ${muda}; commit`);

/** A recusa inteira: a situação, o código e o que vem junto. */
export async function recusa(fazer: () => Promise<unknown>): Promise<any> {
  const e: any = await fazer().then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return { status: e.getStatus(), ...(e.getResponse() as object) };
}
