import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFusoDaLoja, FUSO_OPERACAO } from '../../../common/data';
import { misterAutorizacoesLigado } from '../../../common/mister-autorizacoes';
import { fusoValido } from '../../../common/relogio-no-fuso';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../../db/drizzle.module';
import type { AuditEntry } from '../../auditoria/auditoria.service';
import { linhas, listaPg, naoAchei, recusa, type Executor, type Loja } from '../../compras-prontas/compras-prontas.comum';

export { conflito, lojasDaEmpresa, linhas, listaPg, naoAchei, proibido, recusa, semOsDados, semTabela, sqlInstante, UUID, type Executor, type Loja } from '../../compras-prontas/compras-prontas.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços das autorizações dividem: a chave, o corpo do pedido, a vez da empresa, o relógio das lojas e a trilha. Nenhuma
// conta mora aqui (`contas.ts`) nem nenhuma frase assinada (`catalogo.ts`).

export const NAO_EXISTE = 'NAO_EXISTE';
/** Toda porta confere antes de ler o pedido e o banco: desligada, é como se ela não existisse. */
export function exigirLigado(): void {
  if (!misterAutorizacoesLigado()) throw naoAchei('Não encontrado.', NAO_EXISTE);
}
/** O que é de outra empresa, de outra loja ou não existe responde igual: quem tenta não descobre qual dos três é. */
export const naoEncontrada = () => naoAchei('Autorização não encontrada.', 'NAO_ENCONTRADA');

/** O corpo com os campos daquela porta e mais nenhum (V158). Quem confere o valor de cada um é o serviço. */
export function lerCorpo(dto: unknown, campos: readonly string[]): Record<string, any> {
  if (dto === undefined || dto === null) return {};
  if (typeof dto !== 'object' || Array.isArray(dto)) throw recusa('Pedido inválido.', 'PEDIDO_INVALIDO');
  const sobra = Object.keys(dto).filter((k) => !campos.includes(k));
  if (sobra.length) throw recusa('Pedido inválido.', 'CAMPO_A_MAIS', { campos: sobra.slice(0, 10) });
  return dto as Record<string, any>;
}
/** Um texto escrito pela pessoa: opcional, sem as pontas, até `max` letras. */
export function lerTexto(v: unknown, max: number, code: string): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw recusa('Escreva o texto.', code);
  const t = v.replace(/\s+/g, ' ').trim();
  if (t.length > max) throw recusa(`O texto pode ter até ${max} letras.`, code);
  return t || null;
}
export function lerVersao(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw recusa('Abra de novo e tente outra vez.', 'FALTA_A_VERSAO');
  return v;
}

/**
 * Uma gravação por vez na empresa: a assinatura, a parada e a reserva do uso esperam umas pelas outras. No impasse a transação se repete
 * do começo: `fn` só mexe no banco, e só pelo `tx` (V136).
 */
export const naVezDasAutorizacoes = <T>(db: DrizzleDB, tenantId: string, fn: (tx: any) => Promise<T>): Promise<T> =>
  repetirNoImpasse(
    () =>
      db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mister-autorizacoes:${tenantId}`}), 0)`);
        return fn(tx);
      }),
    { tentativas: 8 },
  );

export type Quem = Pick<AuthUser, 'tenantId' | 'colaboradorId' | 'categoria' | 'origem'>;
const ENTIDADE = 'mister_autorizacao';
export const naAuditoria = (u: Quem, acao: string, detalhe: Record<string, unknown>, id: string | null = null, unidadeId: string | null = null): AuditEntry => ({
  tenantId: u.tenantId, unidadeId, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'mister', acao, detalhe, origem: u.origem ?? 'web', entidadeTipo: ENTIDADE, entidadeId: id,
});
/** O que a rotina fez sozinha: sem pessoa. O detalhe diz por qual autorização. */
export const daRotina = (tenantId: string, acao: string, detalhe: Record<string, unknown>, id: string, unidadeId: string | null = null): AuditEntry => ({
  tenantId, unidadeId, atorId: null, atorPerfil: null, tipo: 'mister', acao, detalhe, origem: 'mister', entidadeTipo: ENTIDADE, entidadeId: id,
});

// ── o relógio das lojas ──

export const hojeNa = (l: Pick<Loja, 'fuso'>, agora: Date): string => dataNoFusoDaLoja(agora, l.fuso);
/** "19:42", no relógio da loja. */
export const horaNa = (l: Pick<Loja, 'fuso'>, quando: Date): string =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: fusoValido(l.fuso) ? l.fuso : FUSO_OPERACAO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(quando);

/** O dia em que abriu o turno mais antigo ainda aberto em cada loja. Loja sem turno aberto não está no mapa. O caixa sem loja é da única. */
export async function turnosAbertos(ex: Executor, tenantId: string, lojas: readonly Loja[]): Promise<Map<string, string>> {
  if (!lojas.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select s.unidade_id::text as loja, min(s.aberta_em) as desde from caixa_sessao s
       where s.tenant_id = ${tenantId}::uuid and s.status = 'aberta' and (s.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) or s.unidade_id is null)
       group by s.unidade_id`),
  );
  const abertos = new Map<string, string>();
  for (const l of lojas) {
    const dela = lidos.filter((x) => x.loja === l.id || (x.loja === null && l.sozinha)).map((x) => new Date(x.desde).getTime());
    if (dela.length) abertos.set(l.id, dataNoFusoDaLoja(new Date(Math.min(...dela)), l.fuso));
  }
  return abertos;
}
