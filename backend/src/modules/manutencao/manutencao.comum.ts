import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { ehDia, relogioDaLoja } from '../cozinha/cozinha-contas';
import { conflito, type Executor, linhas, type LojaDaCozinha as Loja, lojasVisiveis, naoAchei, podeMudar, proibido, recusar } from '../cozinha/cozinha.comum';

// As peças que os serviços da manutenção dividem. O cadastro de aparelhos é UM SÓ com a cozinha, e por isso as lojas que a pessoa vê, a
// trava da loja, a versão e as recusas também são as dela: aqui só se diz o que é próprio da manutenção.
//
// A TRAVA: trocar os aparelhos, os prazos e os ajustes segura a loja (`travarALoja`, a mesma da cozinha), porque um conversa com o outro. O
// que é de um serviço só (já foi feito, deu problema, desfazer) ou de um aparelho só (parou, voltou) tranca a linha dele e mais nada.

export {
  conflito,
  cortar,
  type CozinhaMudou,
  emMs,
  EVENTO_DA_COZINHA,
  type Executor,
  fotoDaEmpresa,
  instante,
  linhas,
  listaPg,
  type LojaDaCozinha as Loja,
  lojaDaEscrita,
  lojaDaTela,
  lojasComARotina,
  lojasVisiveis,
  naoAchei,
  podeMudar,
  proibido,
  recusar,
  travarALoja,
  versaoDe,
} from '../cozinha/cozinha.comum';

export const TEXTOS = {
  soOGerente: 'Só o gerente da loja e o presidente mudam os aparelhos e os prazos.',
  soOPresidente: 'Só o presidente muda estes ajustes.',
  naoAcheiAparelho: 'Aparelho não encontrado.',
  naoAcheiServico: 'Manutenção não encontrada.',
  naoAcheiRegistro: 'Esta anotação não está mais aqui.',
  mudouAparelho: 'Alguém mudou este aparelho enquanto você olhava. Confira como está agora e tente de novo.',
  mudouServico: 'Alguém mexeu nesta manutenção enquanto você olhava. Confira como está agora e tente de novo.',
  outraNoLugar: 'Esta anotação já foi gravada com outros dados. Confira na lista e anote de novo.',
} as const;

export const naoAcheiOServico = () => naoAchei(TEXTOS.naoAcheiServico, 'SERVICO_NAO_ENCONTRADO');
export const naoAcheiOAparelho = () => naoAchei(TEXTOS.naoAcheiAparelho, 'APARELHO_NAO_ENCONTRADO');
export const outraNoLugar = (code: string) => conflito(TEXTOS.outraNoLugar, code);

/** Mudar aparelho e prazo é do gerente da loja e do presidente. O guarda da rota já barra; aqui vale para quem chamar por outro caminho. */
export function exigirQuemMuda(u: Pick<AuthUser, 'categoria'>): void {
  if (!podeMudar(u)) throw proibido(TEXTOS.soOGerente, 'SEM_ACESSO');
}

/**
 * Quem recebe o que custou (MT-13): o presidente; e o gerente, só com o ajuste da loja ligado pelo presidente E o perfil que já vê valores
 * em R$. Para os outros, o campo nem existe na resposta.
 */
export const veQuantoCustou = (u: Pick<AuthUser, 'categoria' | 'permissoes'>, gerenteVeValor: boolean): boolean =>
  u.categoria === 'presidente' || (u.categoria === 'gerente' && gerenteVeValor && podeAcessar(u.permissoes, 'ver_financeiro'));

/**
 * De qual das lojas que a pessoa vê é esta linha, com o dia de lá. O que é de outra loja ou de outra empresa responde como o que não
 * existe.
 */
export async function lojaDaLinha(
  ex: Executor,
  u: AuthUser,
  unidade: string | null,
  tabela: 'aparelho' | 'manutencao_servico',
  id: string,
  agora: number,
): Promise<{ loja: Loja; lojas: Loja[]; hoje: string } | null> {
  const lojas = await lojasVisiveis(ex, u, unidade);
  const [dona] = linhas(
    await ex.execute(
      tabela === 'aparelho'
        ? sql`select unidade_id::text as loja from aparelho where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and deleted_at is null`
        : sql`select unidade_id::text as loja from manutencao_servico where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`,
    ),
  );
  const loja = dona && lojas.find((l) => l.id === dona.loja);
  return loja ? { loja, lojas, hoje: relogioDaLoja(loja.fuso).dia(agora) } : null;
}

/** Antes disto, é erro de digitação. */
const DIA_MAIS_ANTIGO = '1990-01-01';
/** O dia que a pessoa disse: existe no calendário, já chegou e não é de outro século. */
export function conferirDia(dia: string, hoje: string): string {
  // O ano antes do resto: quem digitou "0026" precisa ouvir que é o ano.
  if (dia < DIA_MAIS_ANTIGO) recusar('Confira o ano.', 'DIA_ANTIGO');
  if (!ehDia(dia)) recusar('Este dia não existe no calendário.', 'DIA_INVALIDO');
  if (dia > hoje) recusar('Este dia ainda não chegou.', 'DIA_NO_FUTURO');
  return dia;
}

/** Já existe outro aparelho em uso com este nome na loja? A comparação é toda do banco: o acento tem um jeito em cada servidor. */
export async function conferirNome(tx: Executor, tenantId: string, lojaId: string, nome: string, menos: string): Promise<void> {
  const [outro] = linhas(
    await tx.execute(sql`
      select 1 as ha from aparelho where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and deleted_at is null and em_uso and id <> ${menos}::uuid
         and lower(btrim(nome)) = lower(${nome}) limit 1`),
  );
  if (outro) throw conflito('Já existe um aparelho com este nome nesta loja.', 'NOME_REPETIDO');
}

/** A trilha entra na mesma transação da mudança. Quanto custou nunca vai para ela: quem lê a trilha pode não ver valores (MT-13). */
export const anotarNaTrilha = (
  auditoria: AuditoriaService,
  tx: Executor,
  u: AuthUser,
  p: { lojaId: string; entidade: 'aparelho' | 'manutencao_servico' | 'manutencao_config'; id: string; acao: string; detalhe: unknown },
): Promise<void> =>
  auditoria.registrarNaTransacao(tx, {
    tenantId: u.tenantId,
    atorId: u.colaboradorId,
    atorPerfil: u.categoria,
    tipo: 'modulos',
    acao: p.acao,
    unidadeId: p.lojaId,
    entidadeTipo: p.entidade,
    entidadeId: p.id,
    detalhe: p.detalhe,
  });

/** O que cada gravação responde: a tela mostra a frase e lê de novo. */
export interface Gravado {
  id: string;
  /** A mesma anotação já tinha chegado: nada foi gravado em dobro. */
  repetido: boolean;
  texto: string;
}
