import { sql } from 'drizzle-orm';
import { dataNoFusoDaLoja } from '../../common/data';
import { type Executor, linhas, ufsDasLojas, UUID } from './cozinha.comum';
import { type AssuntoDaRegra, normaQueVem, numeroDaRegra } from './regras-da-cozinha';

// O ESTADO E O DIA QUE UMA TELA USA para citar a regra (os avisos do cardápio, o prazo da etiqueta, a frase do pacote). Com a loja
// escolhida, os dela. Em "Todas as lojas", a que tem regra do PRÓPRIO estado para o assunto, valendo ou marcada para começar: quem tem uma
// loja em São Paulo precisa ver o prazo de São Paulo, também quando a primeira loja da lista é de outro estado.

export interface EstadoDaTela {
  /** Nulo = não se sabe o estado: vale a regra nacional, e a tela diz que não sabe. */
  uf: string | null;
  /** O dia de hoje no fuso da loja (AAAA-MM-DD). */
  hoje: string;
  fuso: string | null;
}

/** A empresa sem nenhuma loja cadastrada: nenhum id bate, e só o cadastro da empresa inteira responde. */
const SEM_LOJA = '00000000-0000-0000-0000-000000000000';
/** 0 = o estado tem regra própria para o assunto; 1 = vai ter; 2 = só a nacional (ou nenhuma); 3 = não se sabe o estado. */
function pesoDaRegra(assunto: AssuntoDaRegra, uf: string | null, hoje: string): number {
  if (!uf) return 3;
  if (numeroDaRegra(assunto, uf, hoje)?.norma.uf) return 0;
  const vem = normaQueVem(uf, hoje);
  return vem && numeroDaRegra(assunto, uf, vem.norma.desde)?.norma.uf ? 1 : 2;
}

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
    return { uf, hoje, fuso, ordem: i, peso: pesoDaRegra(assunto, uf, hoje) };
  });
  const { uf, hoje, fuso } = candidatas.sort((a, b) => a.peso - b.peso || a.ordem - b.ordem)[0];
  return { uf, hoje, fuso };
}
