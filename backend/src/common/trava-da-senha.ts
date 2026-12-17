import { HttpException, Logger } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A TRAVA POR CONTA DAS SENHAS (AG0 do plano de agentes da DMS, A21 e A22; mig 578). O limite por endereço de quem chama
// (o `@Throttle`) não segura quem troca de endereço: cada conta agora conta as próprias senhas erradas e trava por um prazo,
// que passa sozinho. Vale em TODA porta que confere senha — a regra é uma só, aqui:
//
//  • a tentativa é RESERVADA antes de conferir a senha, na MESMA instrução que confere o teto (V98): vinte pedidos ao mesmo
//    tempo numa conta com nove erradas conferem UMA senha — a 10ª reserva já fecha a porta para as outras enquanto confere;
//  • o acerto zera a conta; a errada fica contada (a reserva já é o erro);
//  • travada, a porta recusa SEM conferir a senha — quem acertasse durante a trava não ficaria sabendo — e quem chama gasta
//    o mesmo tempo de uma conferência (`gastarTempoDeSenha`), para a resposta não denunciar a trava pelo relógio.
//
// As réguas são as do RegemCast (`backend/src/modules/auth/auth.service.ts`, `segunda-etapa.service.ts`,
// `distribuicao/distribuicao-auth.service.ts` e `integracao/autorizacao.regras.ts` de lá), para a DMS ter uma só.
//
// Cada lado conta o seu: a tabela não tem `tenant_id` e não sincroniza (como a `sessao_encerrada`, mig 457) — a nuvem conta
// as senhas que recebeu, o servidor da loja as dele; nada aqui depende de dado que só a nuvem tem (V37). A chave é o id de
// uma conta que EXISTE (ou de quem pede, numa sessão): quem digita e-mails inventados não cria linha.

export type PortaDaSenha = 'entrada' | 'console' | 'confirmacao';

export interface ReguaDaTrava {
  /** Quantas senhas erradas (seguidas) travam. */
  erros: number;
  /** Quanto tempo a porta fica travada. */
  minutos: number;
  /** Com janela: a conta recomeça quando a última errada passou disto. Sem janela (`null`): só o acerto zera. */
  janelaMin: number | null;
}

/**
 * A senha que ABRE a conta (o login da nuvem e do servidor da loja; a conta que instala ou move o servidor da loja): 10 erradas
 * seguidas travam 15 minutos. Passado o prazo, sem acerto no meio, cada nova errada trava outros 15 (a conta não recomeça
 * sozinha). RegemCast: `MAX_ERROS_SENHA = 10` + `MINUTOS_TRAVA = 15`.
 */
export const REGUA_DA_ENTRADA: Readonly<ReguaDaTrava> = Object.freeze({ erros: 10, minutos: 15, janelaMin: null });

/** O console da distribuição (senha e código do app autenticador no mesmo contador). RegemCast: `MAX_TENTATIVAS = 5` + `MINUTOS_BLOQUEIO = 15`. */
export const REGUA_DO_CONSOLE: Readonly<ReguaDaTrava> = Object.freeze({ erros: 5, minutos: 15, janelaMin: null });

/**
 * A senha conferida DENTRO de uma sessão (a troca da própria senha; a senha do gestor que libera cancelar, reabrir, despachar
 * sem estações, a sangria…), contada em quem está pedindo: 5 erradas em 15 minutos travam 15 minutos. RegemCast:
 * `MAX_ERROS_SENHA_AUTORIZACAO = 5` + `MINUTOS_TRAVA_AUTORIZACAO = 15` — a mesma régua do código do Mister
 * (`mister-vinculo.service.ts`). A senha da autorização por clique (`integracao-api/autorizacao-clique.service.ts`) passa por
 * esta porta, contada na pessoa como as outras.
 */
export const REGUA_DA_CONFIRMACAO: Readonly<ReguaDaTrava> = Object.freeze({ erros: 5, minutos: 15, janelaMin: 15 });

/** A vez de conferir uma senha: reservada (com quantas erradas a conta terá se esta errar) ou recusada pela trava. */
export type VezDaSenha =
  | { reservou: true; erros: number; travou: boolean }
  | { reservou: false; travadaAte: Date | null };

type Executor = { execute: (q: any) => Promise<any> };

const logger = new Logger('TravaDaSenha');
let avisouSemTabela = false;

/** A tabela ainda não existe (servidor da loja com o código antes da migration): a porta segue como antes, com o aviso no log. */
function semTabela(e: any): boolean {
  const code = e?.code ?? e?.cause?.code;
  if (code !== '42P01') return false;
  if (!avisouSemTabela) {
    avisouSemTabela = true;
    logger.warn('trava por conta das senhas SEM a tabela senha_tentativa (mig 578): as senhas são conferidas sem a trava até a migration');
  }
  return true;
}

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

/**
 * Reserva a tentativa de conferir uma senha nesta porta e conta. UMA instrução: soma a errada (provisória), confere o teto e,
 * no teto, já fecha a porta — tudo só se ela não estiver travada. Sem linha de volta = travada (nada foi reservado).
 */
export async function reservarTentativa(
  db: Executor,
  porta: PortaDaSenha,
  chave: string,
  regua: Readonly<ReguaDaTrava>,
): Promise<VezDaSenha> {
  for (let volta = 0; volta < 2; volta++) {
    let r: any;
    try {
      r = await db.execute(sql`
        insert into senha_tentativa as t (porta, chave, erros, ultimo_erro_em, travada_ate)
        values (${porta}, ${chave}, 1, now(),
                case when 1 >= ${regua.erros}::int then now() + make_interval(mins => ${regua.minutos}::int) end)
        on conflict (porta, chave) do update
           set erros = case when ${regua.janelaMin}::int is not null
                                 and t.ultimo_erro_em < now() - make_interval(mins => ${regua.janelaMin}::int)
                            then 1 else t.erros + 1 end,
               ultimo_erro_em = now(),
               travada_ate = case when (case when ${regua.janelaMin}::int is not null
                                                  and t.ultimo_erro_em < now() - make_interval(mins => ${regua.janelaMin}::int)
                                             then 1 else t.erros + 1 end) >= ${regua.erros}::int
                                  then now() + make_interval(mins => ${regua.minutos}::int) end
         where t.travada_ate is null or t.travada_ate <= now()
        returning erros`);
    } catch (e) {
      if (semTabela(e)) return { reservou: true, erros: 0, travou: false };
      throw e;
    }
    const reservada = linhas(r)[0];
    if (reservada) {
      const erros = Number(reservada.erros);
      return { reservou: true, erros, travou: erros >= regua.erros };
    }
    // Travada: lê até quando, só para dizer o prazo a quem está numa sessão (a decisão já foi tomada na instrução de cima).
    const t = linhas(await db.execute(sql`select travada_ate from senha_tentativa where porta = ${porta} and chave = ${chave}`))[0];
    if (t) return { reservou: false, travadaAte: t.travada_ate ? new Date(t.travada_ate) : null };
    // A linha sumiu entre as duas instruções: só o ACERTO a apaga (`zerarTentativas`), então a conta não está mais travada —
    // reserva de novo (a errada desta vez também conta).
  }
  // Duas vezes travada e apagada no meio: a conta acertou duas vezes neste instante — esta segue como a primeira da conta.
  return { reservou: true, erros: 0, travou: false };
}

/** O acerto: a conta zera e a trava sai. */
export async function zerarTentativas(db: Executor, porta: PortaDaSenha, chave: string): Promise<void> {
  try {
    await db.execute(sql`delete from senha_tentativa where porta = ${porta} and chave = ${chave}`);
  } catch (e) {
    if (!semTabela(e)) throw e;
  }
}

/**
 * Até quando a conta está travada nesta porta (nulo: não está). Só para a TELA dizer o prazo antes de pedir a senha (a página
 * da autorização por clique); quem DECIDE é `reservarTentativa`, na hora de conferir. A hora comparada é a do banco (V144).
 */
export async function travadaAteNaPorta(db: Executor, porta: PortaDaSenha, chave: string): Promise<Date | null> {
  try {
    const t = linhas(
      await db.execute(sql`select travada_ate from senha_tentativa where porta = ${porta} and chave = ${chave} and travada_ate > now()`),
    )[0];
    return t?.travada_ate ? new Date(t.travada_ate) : null;
  } catch (e) {
    if (semTabela(e)) return null;
    throw e;
  }
}

/**
 * A senha CERTA num passo que ainda não abre a sessão (o console pede, depois dela, o código do app ou o cadastro dele): a vez
 * reservada volta — a senha certa não conta como errada. NÃO zera: zerar ali deixaria quem sabe a senha tentar códigos sem fim
 * (senha → zera → código errado → senha → zera…); cada código errado continua contado. Só devolve se ninguém reservou depois
 * (o mesmo número de erradas); a trava que esta vez armou sai junto — antes dela a conta não estava travada, senão não haveria vez.
 */
export async function devolverTentativa(db: Executor, porta: PortaDaSenha, chave: string, vez: VezDaSenha): Promise<void> {
  if (!vez.reservou || vez.erros <= 0) return;
  try {
    await db.execute(sql`
      update senha_tentativa set erros = erros - 1, travada_ate = null
       where porta = ${porta} and chave = ${chave} and erros = ${vez.erros}::int`);
  } catch (e) {
    if (!semTabela(e)) throw e;
  }
}

// O mesmo custo das senhas guardadas (bcrypt 12): conferir contra ele gasta o tempo de uma conferência de verdade.
let resumoQueNuncaConfere: Promise<string> | null = null;
const resumoFalso = (): Promise<string> => (resumoQueNuncaConfere ??= bcrypt.hash(randomBytes(24).toString('base64'), 12));

/** Gasta o tempo de conferir uma senha, sem conferir nada: a conta que não existe e a travada respondem no mesmo tempo da errada. */
export async function gastarTempoDeSenha(senha: unknown): Promise<void> {
  await bcrypt.compare(typeof senha === 'string' ? senha : '', await resumoFalso());
}

/** Os minutos que faltam da trava (no mínimo 1), pelo instante gravado. */
export function minutosQueFaltam(travadaAte: Date | null, agora = Date.now()): number {
  if (!travadaAte) return REGUA_DA_CONFIRMACAO.minutos;
  return Math.max(1, Math.ceil((travadaAte.getTime() - agora) / 60_000));
}

/**
 * A recusa da senha conferida DENTRO de uma sessão quando a pessoa está travada: 423 (não 429 — a tela troca qualquer 429
 * pelo aviso de "chamadas demais desta rede"; nem 401, que a tela lê como sessão vencida). Quem está logado já sabe que existe:
 * a frase diz o prazo.
 */
export function recusaDaConfirmacaoTravada(travadaAte: Date | null): HttpException {
  const min = minutosQueFaltam(travadaAte);
  return new HttpException(
    {
      statusCode: 423,
      code: 'SENHA_TRAVADA',
      message: `Muitas senhas erradas: a confirmação com senha fica travada para você por ${min} ${min === 1 ? 'minuto' : 'minutos'}. Nada foi feito.`,
      details: { ate: travadaAte ? travadaAte.toISOString() : null },
    },
    423,
  );
}

/**
 * O console da distribuição travado, no passo do código (quem chegou nele já provou a senha, então pode saber do prazo). Na
 * entrada com e-mail e senha, a recusa é a genérica de sempre.
 */
export function recusaDoConsoleTravado(travadaAte: Date | null): HttpException {
  const min = minutosQueFaltam(travadaAte);
  return new HttpException(
    {
      statusCode: 423,
      code: 'SENHA_TRAVADA',
      message: `Muitas tentativas erradas: a entrada no console fica travada por ${min} ${min === 1 ? 'minuto' : 'minutos'}.`,
      details: { ate: travadaAte ? travadaAte.toISOString() : null },
    },
    423,
  );
}

/**
 * Quem conta numa confirmação feita dentro de uma sessão: a pessoa logada (o id do colaborador, ou o `sup:` da sessão de
 * suporte) ou o aparelho (`equipamento:<id>`, o KDS sem pessoa). Sem nenhum dos dois, a empresa — nunca "ninguém".
 */
export function chaveDeQuemPede(tenantId: string, quemPede: string | null | undefined): string {
  const q = typeof quemPede === 'string' ? quemPede.trim() : '';
  return q || `empresa:${tenantId}`;
}
