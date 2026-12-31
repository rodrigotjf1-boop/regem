import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { avaliacoesComResposta } from '../../../common/avaliacoes-com-resposta';
import { diaDe, linhas, type Executor } from '../avaliacoes.comum';
import { lerAjuste, liberaEm, oQueJaSaiu } from './limite';
import { cabeNoLimite, cupomDoDireito, gravarDesculpa } from './livro-da-desculpa';
import { naoCabe, valorDoPremio, type NaoCabe } from './problemas.regras';
import { porQueNaoCabe } from './problemas.textos';

// O "MANDAR UM PRÊMIO DE DESCULPAS" DO CASO, EM ATENDIMENTO (a peça do Clube, que já existia), GASTA O MESMO LIMITE da loja: sem isto, o teto
// que o presidente definiu com o PIN valeria numa tela e não na outra. Só com a peça ligada e o limite definido; antes disso, o botão é o de
// sempre. São funções soltas: o Clube não depende do módulo das avaliações.

const SEM_VALOR_CERTO = 'Este prêmio não tem um valor certo em reais, e a loja tem um limite por problema. Escolha outro.';

interface DoCaso {
  lojaId: string | null;
  fuso: string | null;
  pedidoId: string | null;
}
type Premio = { tipo: string; valor: number; teto: number | null };
export interface QuemDaOPremio {
  tenantId: string;
  casoId: string;
  chave: string;
  perfil: string;
}

async function doCaso(ex: Executor, tenantId: string, casoId: string): Promise<DoCaso> {
  const [c] = linhas(await ex.execute(sql`
    select c.unidade_id::text as "lojaId", u.timezone as fuso, c.pedido_id::text as "pedidoId"
      from atendimento_chamado c left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
     where c.id = ${casoId}::uuid and c.tenant_id = ${tenantId}::uuid`));
  return { lojaId: c?.lojaId ?? null, fuso: c?.fuso ?? null, pedidoId: c?.pedidoId ?? null };
}
/** O pedido deste caso já teve a desculpa mandada pela tela "Quem teve problema"? */
async function jaTeveDesculpa(ex: Executor, tenantId: string, casoId: string, pedidoId: string | null): Promise<boolean> {
  return linhas(await ex.execute(sql`
    select 1 from avaliacao_desculpa where tenant_id = ${tenantId}::uuid and situacao <> 'falhou' and (caso_id = ${casoId}::uuid or pedido_id = ${pedidoId}::uuid) limit 1`)).length > 0;
}
const JA_TEVE = 'Este pedido já recebeu a desculpa da loja.';
const doPresidente = (perfil: string): boolean => perfil === 'presidente';
const SO_ELE = 'Nesta loja, quem manda a desculpa é o presidente.';

/** Os prêmios que cabem hoje para esta pessoa e, sem nenhum, por quê. Nulo: o limite não se aplica, e vale tudo. */
export async function premiosNoLimite<P extends Premio>(ex: Executor, q: QuemDaOPremio, premios: readonly P[], agora = Date.now()): Promise<{ premios: P[]; motivo: string | null } | null> {
  if (!avaliacoesComResposta()) return null;
  const { limites, quemManda } = await lerAjuste(ex, q.tenantId);
  if (!limites) return null;
  const caso = await doCaso(ex, q.tenantId, q.casoId);
  if (quemManda === 'presidente' && !doPresidente(q.perfil)) return { premios: [], motivo: SO_ELE };
  if (await jaTeveDesculpa(ex, q.tenantId, q.casoId, caso.pedidoId)) return { premios: [], motivo: JA_TEVE };
  const hoje = diaDe(agora, caso.fuso);
  const [saiu] = await oQueJaSaiu(ex, q.tenantId, [{ lojaId: caso.lojaId, chave: q.chave, hoje, fuso: caso.fuso }]);
  const comValor = premios.map((p) => ({ p, valor: valorDoPremio(p) }));
  const cabem = comValor.filter((x) => x.valor && !naoCabe(limites, saiu, x.valor, hoje)).map((x) => x.p);
  if (cabem.length) return { premios: cabem, motivo: null };
  const valores = comValor.flatMap((x) => (x.valor ? [x.valor] : []));
  if (!valores.length) return { premios: [], motivo: 'Nenhum dos prêmios liberados tem um valor certo em reais, e a loja tem um limite por problema.' };
  const porque: NaoCabe = naoCabe(limites, saiu, Math.min(...valores), hoje) ?? 'caso';
  return { premios: [], motivo: porQueNaoCabe(porque, { l: limites, valores: doPresidente(q.perfil), liberaEm: liberaEm(limites, saiu) }) };
}

export interface NoLivro extends DoCaso {
  /** Dito a quem tocou. Nulo: cabe. */
  nao: string | null;
  valor: number;
  hoje: string;
  em: number;
}
/** Dentro da transação que dá o prêmio, com a pessoa já travada: trava o limite e confere. Nulo: o limite não se aplica. */
export async function conferirOPremio(tx: Executor, q: QuemDaOPremio, premio: Premio, agora = Date.now()): Promise<NoLivro | null> {
  if (!avaliacoesComResposta()) return null;
  const caso = await doCaso(tx, q.tenantId, q.casoId);
  const hoje = diaDe(agora, caso.fuso);
  const valor = valorDoPremio(premio) ?? 0;
  const { limites, nao, liberaEm: ate } = await cabeNoLimite(tx, q.tenantId, { lojaId: caso.lojaId, chave: q.chave, hoje, fuso: caso.fuso, valor });
  if (!limites) return null;
  const { quemManda } = await lerAjuste(tx, q.tenantId);
  const porque =
    quemManda === 'presidente' && !doPresidente(q.perfil) ? SO_ELE
    : (await jaTeveDesculpa(tx, q.tenantId, q.casoId, caso.pedidoId)) ? JA_TEVE
    : !valor ? SEM_VALOR_CERTO
    : nao ? porQueNaoCabe(nao, { l: limites, valores: doPresidente(q.perfil), liberaEm: ate })
    : null;
  return { ...caso, nao: porque, valor, hoje, em: agora };
}

/** O prêmio saiu: ele conta no limite, com o nome de quem deu. Ele fica na conta da pessoa mesmo se a mensagem não sair. */
export async function anotarOPremio(
  tx: Executor, q: QuemDaOPremio, l: NoLivro, o: { colaboradorId: string | null; clienteId: string; direitoId: string; premioId: string; nome: string; valeAte: string },
): Promise<void> {
  const [quem] = o.colaboradorId ? linhas(await tx.execute(sql`select id::text as id, nome from colaborador where id::text = ${o.colaboradorId} and tenant_id = ${q.tenantId}::uuid`)) : [];
  await gravarDesculpa(tx, {
    tenantId: q.tenantId, lojaId: l.lojaId, pedidoId: l.pedidoId, casoId: q.casoId, clienteId: o.clienteId, chave: q.chave, tentativa: randomUUID(), situacao: 'mandada', texto: null,
    brinde: { tipo: 'premio', premioId: o.premioId, produtoId: null, direitoId: o.direitoId, cupomId: await cupomDoDireito(tx, q.tenantId, o.direitoId), nome: o.nome, valor: l.valor, valeAte: o.valeAte },
    via: null, custoMilesimos: 0, dia: l.hoje, em: l.em, quem: { id: quem?.id ?? null, nome: quem?.nome ?? null },
  });
}
