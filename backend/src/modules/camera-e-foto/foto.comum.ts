import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { caixaConferidoDisponivel } from '../../common/caixa-conferido';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import { SO_O_PRESIDENTE_LE, type AuditoriaService } from '../auditoria/auditoria.service';
import { emMs, linhas, naoAchei, recusar, type Executor } from '../cozinha/cozinha.comum';
import type { QuandoAcabando } from './contas-das-fotos';

// As peças que os serviços da conferência pela foto e pelo caixa dividem (fases OL1 e OL2; protótipo `mockups/regem-camera-e-foto.html`; mig 654):
// as duas chaves, o relógio, a vez de quem grava, os ajustes e a trilha. Quem pede, as lojas que ele vê e as recusas são os da casa.

export {
  aLojaDaGravacao, asLojasDe, conflito, cortar, ehPresidente, emMs, exigirPresidente, exigirQueGrave, fotoDaEmpresa, instante, linhas, listaPg, lojaDaTela, naoAchei, oErro, pedidoUsado,
  podeGravar, quemFaz, recusar, UUID, type Executor, type LojaDaCozinha as LojaVista,
} from '../seguranca-alimentos/alimentos.comum';

const naoExiste = () => naoAchei('Não encontrado.', 'NAO_ENCONTRADO');
/** Toda porta confere antes de ler o pedido e o banco: desligada, ela responde que não existe, e nada é lido nem gravado. */
export function exigirFotos(): void {
  if (!padraoPorFotoDisponivel()) throw naoExiste();
}
export function exigirCaixa(): void {
  if (!caixaConferidoDisponivel()) throw naoExiste();
}

/** O relógio, num lugar só: as provas põem o delas. */
@Injectable()
export class RelogioDaPeca {
  agora: () => number = () => Date.now();
}

/**
 * Uma gravação por vez em cada empresa, inteira: quem chega depois lê o que a primeira gravou. A trava é sempre a PRIMEIRA instrução, e no impasse
 * tudo se repete do começo: `fn` só mexe no banco, e só pelo `tx`.
 */
export const naVez = <T>(db: DrizzleDB, qual: 'foto' | 'caixa', tenantId: string, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${qual}:${tenantId}`}), 654)`);
      return fn(tx);
    }),
  );

// ─── Os ajustes, uma linha por empresa ──────────────────────────────────────

export type SituacaoDaLeitura = 'pronta' | 'sem_ligacao' | 'nao_chegou';
export interface AjusteDaPeca {
  compararFoto: boolean;
  pedirOutra: boolean;
  quandoAcabando: QuandoAcabando;
  /** O que a leitura respondeu por último, e quando (ms). Nula: ninguém perguntou ainda. */
  leitura: SituacaoDaLeitura | null;
  leituraEm: number | null;
  caixaLigado: boolean;
  caixaLigadoEm: number | null;
  aPartirDe: number;
  cienciaDocumentoId: string | null;
  impactoRef: string | null;
  impactoNome: string | null;
  impactoEm: number | null;
  /** 0: ninguém salvou nada ainda. */
  versao: number;
}
export const AJUSTE_DE_FABRICA: AjusteDaPeca = {
  compararFoto: true, pedirOutra: true, quandoAcabando: 'prato_vitrine', leitura: null, leituraEm: null, caixaLigado: false, caixaLigadoEm: null, aPartirDe: 4, cienciaDocumentoId: null,
  impactoRef: null, impactoNome: null, impactoEm: null, versao: 0,
};
export async function lerAjuste(ex: Executor, tenantId: string): Promise<AjusteDaPeca> {
  const [l] = linhas(
    await ex.execute(sql`
      select comparar_foto as "compararFoto", pedir_outra as "pedirOutra", quando_acabando as "quandoAcabando", leitura, ${emMs(sql`leitura_em`)} as "leituraEm", caixa_ligado as "caixaLigado",
             ${emMs(sql`caixa_ligado_em`)} as "caixaLigadoEm", a_partir_de as "aPartirDe", ciencia_documento_id::text as "cienciaDocumentoId", impacto_ref as "impactoRef",
             impacto_nome as "impactoNome", ${emMs(sql`impacto_em`)} as "impactoEm", versao
        from camera_foto_ajuste where tenant_id = ${tenantId}::uuid`),
  );
  const ms = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  return l ? { ...(l as AjusteDaPeca), leituraEm: ms(l.leituraEm), caixaLigadoEm: ms(l.caixaLigadoEm), impactoEm: ms(l.impactoEm), aPartirDe: Number(l.aPartirDe), versao: Number(l.versao) } : AJUSTE_DE_FABRICA;
}

type DeQue = { unidadeId: string | null; tipo: string; id: string | null };
type Trilha = Pick<AuditoriaService, 'registrarNaTransacao'>;
type QuemFez = Pick<AuthUser, 'tenantId'> & { categoria: AuthUser['categoria'] | null; origem?: string; colaboradorId?: string };
/** O que o Regem fez sem ninguém tocar: a linha fica sem pessoa e sem perfil. */
export const oRegem = (tenantId: string): QuemFez => ({ tenantId, categoria: null, origem: 'sistema' });
const naTrilha = (tipo: string, comeco: string) => async (auditoria: Trilha, tx: Executor, u: QuemFez, acao: string, detalhe: Record<string, unknown>, de: DeQue): Promise<void> => {
  await auditoria.registrarNaTransacao(tx, {
    tenantId: u.tenantId, atorId: idDoAutor(u), atorPerfil: u.categoria, tipo, acao: `${comeco}${acao}`, detalhe, origem: u.origem ?? 'web', unidadeId: de.unidadeId, entidadeTipo: de.tipo, entidadeId: de.id,
  });
};
/**
 * A linha da auditoria entra na mesma transação, e é sempre a ÚLTIMA instrução (ela segura a corrente da empresa). O tipo é um dos que já existiam: a
 * lista de tipos da tela é a mesma para todos, e um nome novo contaria ao gerente que a conferência do caixa existe (OL-1).
 */
export const anotarFoto = naTrilha('checklist', 'foto_');
/** A do caixa, só o presidente lê, também na trilha. Nunca o que ele escreveu: só que escreveu. */
export const anotarCaixa = naTrilha('gestao', `${SO_O_PRESIDENTE_LE}caixa_conferido_`);

/** O que a pessoa escreveu, numa linha só. Nulo: nada. */
export function umTexto(v: unknown, maximo: number): string | null {
  const t = String(v ?? '').replace(/[\s\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
  if ([...t].length > maximo) recusar(`São no máximo ${maximo} letras.`, 'TEXTO_COMPRIDO', 400, { maximo });
  return t || null;
}
