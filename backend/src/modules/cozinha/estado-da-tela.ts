import { sql } from 'drizzle-orm';
import { dataNoFusoDaLoja } from '../../common/data';
import { type Executor, linhas, ufsDasLojas, UUID } from './cozinha.comum';
import { type AssuntoDaRegra, exigencia } from './regras-da-cozinha';

// O ESTADO E O DIA QUE UMA TELA USA para citar a regra (os avisos do cardápio, o prazo da etiqueta, a frase do pacote). Com a loja
// escolhida, os dela. Em "Todas as lojas", a que tem a regra mais próxima: quem tem uma loja em São Paulo precisa ver o prazo de São
// Paulo, também quando a primeira loja da lista é de outro estado.

export interface EstadoDaTela {
  /** Nulo = não se sabe o estado: vale a regra nacional, e a tela diz que não sabe. */
  uf: string | null;
  /** O dia de hoje no fuso da loja (AAAA-MM-DD). */
  hoje: string;
  fuso: string | null;
}

/** A empresa sem nenhuma loja cadastrada: nenhum id bate, e só o cadastro da empresa inteira responde. */
const SEM_LOJA = '00000000-0000-0000-0000-000000000000';
const PESO = { vale: 0, vem: 1, nao_pede: 2 } as const;

export async function estadoDaTela(ex: Executor, tenantId: string, unidadeAtual: string | null, assunto: AssuntoDaRegra = 'avisar_alergenos'): Promise<EstadoDaTela> {
  const escolhida = unidadeAtual && UUID.test(unidadeAtual) ? unidadeAtual : null;
  const lojas = linhas(
    await ex.execute(sql`
      select id::text as id, timezone as fuso from unidade
       where tenant_id = ${tenantId}::uuid and deleted_at is null ${escolhida ? sql`and id = ${escolhida}::uuid` : sql``}
       order by nome, id`),
  );
  const ufs = await ufsDasLojas(ex, tenantId, lojas.length ? lojas.map((l) => String(l.id)) : [SEM_LOJA]);
  const agora = new Date(Date.now());
  const candidatas = ufs.map((uf, i) => {
    const fuso = lojas[i]?.fuso ? String(lojas[i].fuso) : null;
    const hoje = dataNoFusoDaLoja(agora, fuso);
    return { uf, hoje, fuso, ordem: i, peso: uf ? PESO[exigencia(assunto, uf, hoje).situacao] : 3 };
  });
  const { uf, hoje, fuso } = candidatas.sort((a, b) => a.peso - b.peso || a.ordem - b.ordem)[0];
  return { uf, hoje, fuso };
}
