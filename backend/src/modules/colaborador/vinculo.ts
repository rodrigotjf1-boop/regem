import { BadRequestException, ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataDaLoja } from '../../common/data-da-loja';
import { ehFuncaoDeEntregador } from '../../common/motofrete';
import { ehPrestador, VINCULO_PRESTADOR } from '../../common/prestador';
import { fraseDosAtrasados, servidoresAtrasados } from '../../common/servidores-da-empresa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O VÍNCULO do cadastro do colaborador (`colaborador.vinculo`, enum `tipo_vinculo`) e as regras da frente 2 da contratação
// (protótipo da contratação intermitente, aba Admissão, linhas 2334–2340; plano CI-2 e CI-9):
//  - `intermitente` é novo (mig 582) e só grava com os servidores das lojas na versão que conhece o valor do enum — senão a
//    linha não desce à loja (o enum do servidor antigo não tem o valor);
//  - `diarista` sai do cadastro novo: para a contabilidade da loja, a empresa não pode contratar diarista. Quem já está como
//    diarista fica como está (salvar de novo com o mesmo valor passa);
//  - quem já é CLT não vira intermitente (CI-2): mudar o contrato pede o acordo do empregado e não pode prejudicar ele (CLT,
//    art. 468). O caminho ao contrário existe: o intermitente passa a CLT por termo aditivo (CI-9);
//  - `mei` é o entregador prestador (mig 593, frente 5, CI-10): só com função de entregador, com os servidores das lojas na
//    mesma versão, fora da Escala, e quem já foi empregado só com a confirmação da loja (`conferirPrestador`).
// Todo caminho que grava o vínculo passa por aqui: o criar e o editar de Cadastros › Colaboradores e o "Contratar" da
// admissão (que cria o colaborador pelo `criarNaTransacao`).

/** A versão do servidor da loja que traz as migs 582 e 593 (os valores `intermitente` e `mei` do enum `tipo_vinculo`). */
export const VERSAO_MINIMA_INTERMITENTE = '1.30.22';

export const VINCULOS_DO_CADASTRO = ['clt', 'intermitente', 'horista', 'diarista', 'pj', 'autonomo', 'mei'] as const;

export const MSG_DIARISTA =
  'Diarista saiu do cadastro novo: para a contabilidade da loja, a empresa não pode contratar diarista. Escolha CLT, intermitente, horista, prestador de serviço ou autônomo.';

export const MSG_CLT_NAO_VIRA_INTERMITENTE =
  'Quem já é CLT na empresa não vira intermitente (CI-2): mudar o contrato pede o acordo do empregado e não pode prejudicar ele (CLT, art. 468). O caminho ao contrário existe: o intermitente passa a CLT por termo aditivo.';

// ── O MEI prestador (mig 593) ──

export const MSG_MEI_SO_ENTREGADOR =
  'O vínculo MEI é do entregador prestador. Para outra função, use Prestador de serviço.';

export const CODIGO_MEI_FOI_EMPREGADO = 'MEI_FOI_EMPREGADO';
export const MSG_MEI_FOI_EMPREGADO =
  'Quem trabalhou com carteira assinada na loja nos últimos 18 meses não pode voltar como prestador (Lei 6.019, art. 5º-C). Confirme que não é o caso.';

/** [proposta] Quem tem admissão pelo Regem é empregado agora: passar a MEI não tem saída enquanto ela não for encerrada. */
export const MSG_MEI_COM_ADMISSAO =
  'Esta pessoa tem um contrato de trabalho pelo Regem (Pessoas › Contratação › Admissões). Enquanto ele não for encerrado, ela não pode passar a MEI.';

/** [proposta] O servidor da loja não tem a admissão (só da nuvem): sem ler, não troca (V37). */
export const MSG_MEI_SO_NA_NUVEM =
  'Passar um empregado a MEI confere o contrato dele, que fica só na nuvem. Faça esta troca em app.dmsregem.com.';

/** O MEI fica fora da Escala: o turno já marcado sai antes, por quem decide — nunca calado pela troca do vínculo. */
export const CODIGO_MEI_COM_ESCALA = 'MEI_COM_ESCALA';
export function msgMeiComEscala(turnos: number): string {
  return turnos === 1
    ? 'Esta pessoa tem 1 turno na Escala de hoje em diante. Tire o turno dela antes: o MEI prestador fica fora da Escala.'
    : `Esta pessoa tem ${turnos} turnos na Escala de hoje em diante. Tire os turnos dela antes: o MEI prestador fica fora da Escala.`;
}

/** De quais vínculos a troca para MEI pede a confirmação (Lei 6.019, art. 5º-C): os de empregado. */
export const VINCULOS_DE_EMPREGADO: readonly string[] = ['clt', 'intermitente', 'horista'];

/**
 * A regra pura da troca de vínculo. `antes` = o gravado (null no criar); `depois` = o pedido (undefined = não muda).
 * Devolve o motivo da recusa ou null. Não confere os servidores (isso lê o banco — `conferirVinculo`).
 */
export function recusaDoVinculo(
  antes: string | null,
  depois: string | undefined,
): { status: 400 | 409; mensagem: string } | null {
  if (depois === undefined || depois === antes) return null;
  if (depois === 'diarista') return { status: 400, mensagem: MSG_DIARISTA };
  if (antes === 'clt' && depois === 'intermitente') return { status: 409, mensagem: MSG_CLT_NAO_VIRA_INTERMITENTE };
  return null;
}

/** A frase do 409 do MEI com o servidor da loja atrasado. */
export function msgMeiAtrasado(atrasados: Parameters<typeof fraseDosAtrasados>[0]): string {
  return `O vínculo MEI precisa do servidor da loja atualizado: ${fraseDosAtrasados(atrasados, VERSAO_MINIMA_INTERMITENTE)}.`;
}

/** A frase do 409 do intermitente com o servidor da loja atrasado. */
export function msgIntermitenteAtrasado(atrasados: Parameters<typeof fraseDosAtrasados>[0]): string {
  return `O vínculo intermitente precisa do servidor da loja atualizado: ${fraseDosAtrasados(atrasados, VERSAO_MINIMA_INTERMITENTE)}.`;
}

/**
 * Confere a troca de vínculo antes da gravação: a regra pura e, quando o vínculo PASSA a ser intermitente ou MEI, os
 * servidores das lojas da empresa (o valor novo do enum só entra na loja que já tem a migration dele). `conn` = a conexão de quem chama (o `tx` dentro de uma transação — V136). Lança 400/409 com o motivo.
 */
export async function conferirVinculo(
  conn: any,
  tenantId: string,
  antes: string | null,
  depois: string | undefined,
): Promise<void> {
  const recusa = recusaDoVinculo(antes, depois);
  if (recusa) {
    throw recusa.status === 400 ? new BadRequestException(recusa.mensagem) : new ConflictException(recusa.mensagem);
  }
  if ((depois === 'intermitente' || depois === VINCULO_PRESTADOR) && antes !== depois) {
    const atrasados = await servidoresAtrasados(conn, tenantId, VERSAO_MINIMA_INTERMITENTE);
    if (atrasados.length)
      throw new ConflictException(depois === 'intermitente' ? msgIntermitenteAtrasado(atrasados) : msgMeiAtrasado(atrasados));
  }
}

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const temTabela = async (conn: any, nome: string): Promise<boolean> =>
  linhas(await conn.execute(sql`select to_regclass(current_schema() || '.' || ${nome}::text) is not null as tem`))[0]?.tem === true;

/**
 * Quem passa a MEI não pode ter turno de hoje em diante (o dia da LOJA dele — V46): o ponto mostraria a falta de quem não marca, e
 * a convocação e o espelho contariam um turno que não existe mais. Os turnos passados ficam: são o histórico. Conta também a
 * convocação viva (só na nuvem), uma vez só com a linha da Escala dela. 409 com a quantidade.
 *
 * `travar`: dentro da transação da gravação, segura a pessoa antes de contar. O turno que está entrando agora referencia a pessoa
 * (a chave estrangeira da alocação espera esta trava): a contagem vê o que já entrou.
 */
export async function conferirSemEscala(conn: any, tenantId: string, pessoaId: string, travar = false): Promise<void> {
  const [pessoa] = linhas(
    await conn.execute(sql`
      select unidade_id::text as loja from colaborador
       where id = ${pessoaId}::uuid and tenant_id = ${tenantId}::uuid ${travar ? sql`for update` : sql``}`),
  );
  const hoje = await dataDaLoja(conn, tenantId, pessoa?.loja ?? null);
  const daPessoa = sql`tenant_id = ${tenantId}::uuid and colaborador_id = ${pessoaId}::uuid and data >= ${hoje}::date`;
  const convocadas = (await temTabela(conn, 'convocacao'))
    ? sql`(select count(*) from convocacao cv
            where ${daPessoa} and cv.situacao in ('enviando', 'esperando', 'aceita')
              and not exists (select 1 from escala_alocacao ea
                               where ea.id = cv.escala_alocacao_id and ea.colaborador_id = cv.colaborador_id and ea.deleted_at is null))`
    : sql`0`;
  const [c] = linhas(
    await conn.execute(sql`
      select ((select count(*) from escala_alocacao where ${daPessoa} and deleted_at is null) + ${convocadas})::int as n`),
  );
  const turnos = Number(c?.n ?? 0);
  if (turnos > 0) throw new ConflictException({ code: CODIGO_MEI_COM_ESCALA, message: msgMeiComEscala(turnos), turnos });
}

/**
 * O que só o MEI prestador confere, com o vínculo e a função que VÃO valer depois de salvar (criar e editar): a função de
 * entregador e, de quem era empregado, os turnos na Escala, a admissão viva e a confirmação dos 18 meses. Lança 400/409 com o
 * motivo. Devolve `confirmouMei` (a confirmação que vai à auditoria). `pessoaId` nulo = cadastro novo, sem nada para trás.
 * `conn` = a conexão de quem chama (V136). Nada é gravado aqui (V86).
 */
export async function conferirPrestador(
  conn: any,
  tenantId: string,
  p: {
    pessoaId: string | null;
    antes: string | null;
    depois: string | null | undefined;
    /** A função principal de antes e a que vai ficar. */
    funcaoAntes: string | null;
    funcaoDepois: string | null;
    confirmaMei?: boolean;
  },
): Promise<{ confirmouMei: boolean }> {
  if (!ehPrestador(p.depois)) return { confirmouMei: false };
  const passaASer = !ehPrestador(p.antes);
  // Quem já é MEI e salva de novo com a mesma função não é recusado (a função pode ter mudado de nome no cadastro dela).
  if (passaASer || p.funcaoAntes !== p.funcaoDepois) {
    const [f] = p.funcaoDepois
      ? linhas(await conn.execute(sql`select nome from funcao where id = ${p.funcaoDepois}::uuid and tenant_id = ${tenantId}::uuid`))
      : [];
    if (!ehFuncaoDeEntregador(f?.nome)) throw new BadRequestException(MSG_MEI_SO_ENTREGADOR);
  }
  if (!passaASer || !p.pessoaId) return { confirmouMei: false };

  // Antes da pergunta dos 18 meses, para a loja não confirmar e só depois saber dos turnos. Quem grava confere de novo, com a
  // pessoa travada (`conferirSemEscala`).
  await conferirSemEscala(conn, tenantId, p.pessoaId);

  if (!VINCULOS_DE_EMPREGADO.includes(String(p.antes))) return { confirmouMei: false };
  // A admissão mora só na nuvem: o servidor da loja não a lê, e "não li" não é "não tem" (V37).
  if (!(await temTabela(conn, 'admissao'))) throw new ConflictException(MSG_MEI_SO_NA_NUVEM);
  const [admissao] = linhas(
    await conn.execute(sql`
      select 1 as viva from admissao
       where tenant_id = ${tenantId}::uuid and colaborador_id = ${p.pessoaId}::uuid and situacao <> 'encerrada'
       limit 1`),
  );
  if (admissao) throw new ConflictException(MSG_MEI_COM_ADMISSAO);
  if (p.confirmaMei !== true)
    throw new ConflictException({ code: CODIGO_MEI_FOI_EMPREGADO, message: MSG_MEI_FOI_EMPREGADO });
  return { confirmouMei: true };
}
