import { sql } from 'drizzle-orm';
import { sqlChaveTelefone, telefoneCadastro } from '../../../common/telefone-chave';
import { validadeDoPresente } from '../../aniversario/aniversario.service';
import { codigoDoCupom } from '../../relacionamento/relacionamento';
import { instante, linhas, type Executor, type Quem } from '../avaliacoes.comum';
import { lerAjuste, liberaEm, oQueJaSaiu } from './limite';
import { naoCabe, type Limites, type NaoCabe } from './problemas.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LIVRO DAS DESCULPAS (RC3; mig 662): conferir o limite com ele travado, gravar a desculpa e desfazer o brinde da que não saiu. São funções
// soltas, e não um serviço, porque duas portas escrevem aqui: "Quem teve problema" e o "Mandar um prêmio de desculpas" do caso em Atendimento.
//
// A ordem das travas é a mesma nas duas: primeiro a pessoa, depois o limite da empresa. Ordem trocada seria um impasse (ERR-481).

/** Uma desculpa de cada vez para a mesma pessoa. É a trava que o Clube já usa: o prêmio de lá e o daqui se enxergam. */
export const travarAPessoa = (tx: Executor, tenantId: string, chave: string): Promise<unknown> =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`clube-desculpas:${tenantId}`}), hashtext(${chave}))`);

/** Cabe, com o limite travado até o fim da transação? O último valor do mês sai para um só (V98). `limites` nulo: a loja não definiu. */
export async function cabeNoLimite(
  tx: Executor, tenantId: string, o: { lojaId: string | null; chave: string; hoje: string; fuso: string | null; valor: number },
): Promise<{ limites: Limites | null; nao: NaoCabe | null; liberaEm: string | null }> {
  const { limites } = await lerAjuste(tx, tenantId, true);
  if (!limites) return { limites, nao: 'sem_limite', liberaEm: null };
  const [saiu] = await oQueJaSaiu(tx, tenantId, [o]);
  return { limites, nao: naoCabe(limites, saiu, o.valor, o.hoje), liberaEm: liberaEm(limites, saiu) };
}

export interface NovaDesculpa {
  tenantId: string;
  lojaId: string | null;
  pedidoId: string | null;
  casoId: string | null;
  clienteId: string | null;
  chave: string | null;
  tentativa: string;
  situacao: 'mandando' | 'mandada';
  texto: string | null;
  brinde: { tipo: 'premio' | 'cupom'; premioId: string | null; produtoId: string | null; direitoId: string | null; cupomId: string | null; nome: string; valor: number; valeAte: string } | null;
  via: 'conversa' | 'modelo' | null;
  custoMilesimos: number;
  dia: string;
  em: number;
  quem: Quem;
}
export async function gravarDesculpa(tx: Executor, n: NovaDesculpa): Promise<string> {
  const b = n.brinde;
  const [l] = linhas(await tx.execute(sql`
    insert into avaliacao_desculpa (tenant_id, unidade_id, pedido_id, caso_id, cliente_id, chave_telefone, tentativa, situacao, texto, compensacao, premio_id, produto_id, direito_id, cupom_id,
                                    brinde_nome, valor_centavos, vale_ate, via, custo_milesimos, dia, dada_em, dada_por, dada_por_nome)
    values (${n.tenantId}::uuid, ${n.lojaId}::uuid, ${n.pedidoId}::uuid, ${n.casoId}::uuid, ${n.clienteId}::uuid, ${n.chave}, ${n.tentativa}::uuid, ${n.situacao}, ${n.texto}, ${b?.tipo ?? 'nada'},
            ${b?.premioId ?? null}::uuid, ${b?.produtoId ?? null}::uuid, ${b?.direitoId ?? null}::uuid, ${b?.cupomId ?? null}::uuid, ${b?.nome ?? null}, ${b?.valor ?? 0}, ${b?.valeAte ?? null}::date,
            ${n.via}, ${n.custoMilesimos}, ${n.dia}::date, ${instante(n.em)}, ${n.quem.id}::uuid, ${n.quem.nome})
    returning id::text as id`));
  return l.id;
}

/**
 * O cadastro da pessoa: o cupom pessoal pede um. O mais recente com o mesmo telefone; sem nenhum, nasce agora. A trava da pessoa é só das
 * desculpas: um pedido novo dela pode criar o cadastro entre a procura e o insert, e aí vale o dele.
 */
export async function cadastroDaPessoa(tx: Executor, tenantId: string, o: { chave: string; nome: string | null; telefone: string }): Promise<string> {
  const achar = async (): Promise<string | undefined> =>
    linhas(await tx.execute(sql`
      select id::text as id from cliente where tenant_id = ${tenantId}::uuid and ${sqlChaveTelefone(sql`telefone`)} = ${o.chave} order by ultimo_pedido_em desc nulls last, criado_em limit 1`))[0]?.id;
  const ja = await achar();
  if (ja) return ja;
  const [novo] = linhas(await tx.execute(sql`
    insert into cliente (tenant_id, nome, telefone) values (${tenantId}::uuid, ${o.nome}, ${telefoneCadastro(o.telefone)}) on conflict do nothing returning id::text as id`));
  const id = novo?.id ?? (await achar());
  if (!id) throw new Error('o cadastro da pessoa não ficou gravado');
  return id;
}

/** O cupom que nasceu com o prêmio do Clube. */
export async function cupomDoDireito(tx: Executor, tenantId: string, direitoId: string): Promise<string> {
  const [c] = linhas(await tx.execute(sql`select cupom_id::text as id from clube_direito where id = ${direitoId}::uuid and tenant_id = ${tenantId}::uuid`));
  return c.id;
}

const PREFIXO = 'VALE';
/** Um cupom só desta pessoa, no valor do produto, para usar uma vez. O código é sorteado de novo se já existir. */
export async function cupomDaPessoa(
  tx: Executor, tenantId: string, o: { clienteId: string; chave: string; nome: string; valor: number; dias: number; hoje: string },
): Promise<{ id: string; codigo: string; valeAte: string }> {
  const valeAte = validadeDoPresente(o.dias, o.hoje);
  for (let i = 0; i < 8; i += 1) {
    const [c] = linhas(await tx.execute(sql`
      insert into cupom (tenant_id, codigo, tipo, valor, ativo, validade, valido_de, max_usos, max_por_cliente, nome)
      values (${tenantId}::uuid, ${codigoDoCupom(PREFIXO)}, 'valor', ${(o.valor / 100).toFixed(2)}, true, ${valeAte}::date, ${o.hoje}::date, 1, 1, ${`Desculpa · ${o.nome.slice(0, 60)}`})
      on conflict do nothing returning id::text as id, codigo`));
    if (!c) continue;
    await tx.execute(sql`insert into cupom_regra (cupom_id, tenant_id, cliente_id, chave_telefone) values (${c.id}::uuid, ${tenantId}::uuid, ${o.clienteId}::uuid, ${o.chave})`);
    return { id: c.id, codigo: c.codigo, valeAte };
  }
  throw new Error('não consegui sortear um código de cupom livre');
}

/**
 * A desculpa que não chegou não conta, e o brinde dela volta: o prêmio que a pessoa ainda não abriu some, e o cupom que ninguém usou se
 * desliga. Se ela já abriu ou usou, é porque a mensagem chegou: a desculpa vale (devolve `false`).
 */
export async function desfazerDesculpa(tx: Executor, tenantId: string, id: string, falha: string): Promise<boolean> {
  const [d] = linhas(await tx.execute(sql`
    select direito_id::text as direito, cupom_id::text as cupom from avaliacao_desculpa where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao <> 'falhou' for update`));
  if (!d) return false;
  const [usado] = d.cupom || d.direito ? linhas(await tx.execute(sql`
    select (exists (select 1 from cupom_uso u where u.tenant_id = ${tenantId}::uuid and u.cupom_id = ${d.cupom}::uuid)
         or exists (select 1 from clube_direito c where c.tenant_id = ${tenantId}::uuid and c.id = ${d.direito}::uuid and c.revelado_em is not null)) as sim`)) : [{ sim: false }];
  if (usado.sim) {
    await tx.execute(sql`update avaliacao_desculpa set situacao = 'mandada', falha = null where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
    return false;
  }
  if (d.cupom) await tx.execute(sql`update cupom set ativo = false where id = ${d.cupom}::uuid and tenant_id = ${tenantId}::uuid`);
  if (d.direito) await tx.execute(sql`delete from clube_direito where id = ${d.direito}::uuid and tenant_id = ${tenantId}::uuid and revelado_em is null`);
  await tx.execute(sql`update avaliacao_desculpa set situacao = 'falhou', falha = ${falha.slice(0, 200)} where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`);
  return true;
}
/** A tela que estava aberta relê: o que ela mostrava mudou. */
export const subirAVersao = (tx: Executor, tenantId: string, pedidoId: string): Promise<unknown> =>
  tx.execute(sql`update avaliacao_problema set versao = versao + 1 where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid`);
