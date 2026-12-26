import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { linhasDe, type Executor } from './conciliacao.fontes';
import type { Linha, TipoDaMarca, TipoDoAjuste } from './conciliacao.regras';
import { dm, reais, ROTULO_DO_CANAL } from './conciliacao.textos';

// "O QUE ACONTECEU" COM UM RECEBÍVEL: a leitura do canal, os créditos, e tudo o que a pessoa decidiu e desfez, com o motivo de cada um.
// Nada some do histórico: o estorno e o casamento desfeito ficam à vista. Só lê.

export interface Aconteceu {
  dia: string;
  /** O instante, quando se sabe; o crédito do extrato só tem o dia. */
  em: string | null;
  texto: string;
}

/** O que está de pé e pode ser desfeito, com o motivo e o PIN. */
export interface ParaDesfazer {
  tipo: 'ajuste' | 'casamento';
  id: string;
  centavos: number;
  texto: string;
}

export interface Historico {
  aconteceu: Aconteceu[];
  desfazer: ParaDesfazer[];
  /** A pessoa marcou este Pix como devolvido por golpe, e pode desmarcar. */
  desmarcarGolpe: boolean;
}

const DA_MARCA: Record<TipoDaMarca, string> = {
  golpe: 'marcou o Pix como devolvido por suspeita de golpe.',
  nao_reconheco: 'anotou "não reconheço" o contrato.',
  perguntei: 'anotou que perguntou a quem paga.',
  contestei: 'anotou que contestou a devolução.',
  ciente_prazo: 'anotou "ciente do prazo".',
};
const O_QUE_ACEITOU: Record<TipoDoAjuste, (v: string) => string> = {
  diferenca: (v) => `aceitou a diferença de ${v}`,
  taxa: (v) => `aceitou ${v} a mais na taxa`,
  golpe: (v) => `aceitou a perda de ${v}`,
  retido: (v) => `reconheceu o contrato de ${v}`,
  nao_caiu: (v) => `aceitou que ${v} não vem`,
};

const instante = (v: unknown): string => new Date(v as string).toISOString();
const diaDe = (v: unknown): string => dataNoFuso(new Date(v as string));

/** `leitor` = quem está vendo: as decisões dele aparecem como "Você". */
export async function lerHistorico(ex: Executor, tenantId: string, l: Linha, leitor: string): Promise<Historico> {
  const r = l.recebivel;
  const quem = (id: unknown, nome: unknown) => (id === leitor ? 'Você' : String(nome ?? '').trim() || 'Alguém');
  const aconteceu: Aconteceu[] = [];
  const desfazer: ParaDesfazer[] = [];

  if (r.extra?.lidoEm)
    aconteceu.push({
      dia: diaDe(r.extra.lidoEm),
      em: r.extra.lidoEm,
      texto: r.extra.origem === 'arquivo' ? `O relatório${r.extra.arquivo ? ` "${r.extra.arquivo}"` : ''} foi importado.` : `${ROTULO_DO_CANAL[r.canal]}: última leitura do que foi informado.`,
    });
  // A linha do mês pode juntar dezenas de créditos: um a um até seis, e a soma daí em diante.
  const creditos = r.caiu;
  if (creditos.length <= 6)
    for (const c of creditos) {
      const conta = c.conta ? ` na conta ${c.conta}` : '';
      const como = c.como === 'sozinho' ? ', casado sozinho pelo valor exato' : c.como === 'mao' ? ', casado à mão' : '';
      aconteceu.push({ dia: c.dia, em: null, texto: c.centavos < 0 ? `Saiu ${reais(-c.centavos)}${conta}${c.lancamentoId ? '' : ', como você marcou: o extrato não mostra a linha'}.` : `Caiu ${reais(c.centavos)}${conta}${como}.` });
    }
  else {
    const dias = creditos.map((c) => c.dia).sort();
    aconteceu.push({ dia: dias[dias.length - 1], em: null, texto: `${creditos.length} créditos, de ${dm(dias[0])} a ${dm(dias[dias.length - 1])}: ${reais(l.caiuCentavos)}.` });
  }

  const ajustes = linhasDe(
    await ex.execute(sql`
      select id::text as id, tipo, valor_centavos, motivo, estornado_em, criado_por::text as por, criado_por_nome as nome, criado_em
        from conciliacao_ajuste
       where tenant_id = ${tenantId} and chave = ${r.chave}
       order by criado_em, id`),
  );
  for (const a of ajustes) {
    const v = reais(Number(a.valor_centavos));
    const de = quem(a.por, a.nome);
    aconteceu.push({
      dia: diaDe(a.criado_em),
      em: instante(a.criado_em),
      texto: a.tipo === 'estorno' ? `${de} desfez o ajuste de ${reais(-Number(a.valor_centavos))}: "${a.motivo}".` : `${de} ${O_QUE_ACEITOU[a.tipo as TipoDoAjuste](v)}: "${a.motivo}".`,
    });
    if (a.tipo !== 'estorno' && !a.estornado_em) desfazer.push({ tipo: 'ajuste', id: a.id, centavos: Number(a.valor_centavos), texto: `O ajuste de ${v}, de ${dm(diaDe(a.criado_em))}: "${a.motivo}"` });
  }

  const casamentos = linhasDe(
    await ex.execute(sql`
      select k.id::text as id, k.origem, k.valor_centavos, k.motivo, l.data::text as data, k.criado_por::text as por, k.criado_por_nome as nome, k.criado_em,
             k.desfeito_em, k.desfeito_por::text as desfeito_por, k.desfeito_por_nome, k.desfeito_motivo
        from conciliacao_casamento k
        left join banco_lancamento l on l.id = k.lancamento_id and l.tenant_id = k.tenant_id
       where k.tenant_id = ${tenantId} and k.chave = ${r.chave}
       order by k.criado_em, k.id`),
  );
  for (const k of casamentos) {
    const v = Number(k.valor_centavos);
    const linha = `${v < 0 ? 'a saída' : 'o crédito'} de ${reais(Math.abs(v))}${k.data ? `, de ${dm(k.data)}` : ''}`;
    if (k.origem === 'mao') aconteceu.push({ dia: diaDe(k.criado_em), em: instante(k.criado_em), texto: `${quem(k.por, k.nome)} casou ${linha}${k.motivo ? `: "${k.motivo}"` : ''}.` });
    if (k.desfeito_em)
      aconteceu.push({ dia: diaDe(k.desfeito_em), em: instante(k.desfeito_em), texto: `${quem(k.desfeito_por, k.desfeito_por_nome)} desfez o casamento com ${linha}${k.desfeito_motivo ? `: "${k.desfeito_motivo}"` : ''}.` });
    else if (k.origem === 'mao') desfazer.push({ tipo: 'casamento', id: k.id, centavos: v, texto: `O casamento com ${linha}` });
  }

  const marcas = linhasDe(
    await ex.execute(sql`
      select tipo, criado_por::text as por, criado_por_nome as nome, criado_em, desfeita_em
        from conciliacao_marca
       where tenant_id = ${tenantId} and chave = ${r.chave}
       order by criado_em, id`),
  );
  for (const m of marcas) {
    aconteceu.push({ dia: diaDe(m.criado_em), em: instante(m.criado_em), texto: `${quem(m.por, m.nome)} ${DA_MARCA[m.tipo as TipoDaMarca]}` });
    if (m.desfeita_em) aconteceu.push({ dia: diaDe(m.desfeita_em), em: instante(m.desfeita_em), texto: `A anotação de ${dm(diaDe(m.criado_em))} foi tirada.` });
  }

  // Por dia; no mesmo dia, o que veio do extrato antes do que alguém fez, e as decisões na ordem delas (a lista já entra nessa ordem).
  aconteceu.sort((a, b) => (a.dia !== b.dia ? (a.dia < b.dia ? -1 : 1) : (a.em ?? '') < (b.em ?? '') ? -1 : (a.em ?? '') > (b.em ?? '') ? 1 : 0));
  return { aconteceu, desfazer, desmarcarGolpe: marcas.some((m) => m.tipo === 'golpe' && !m.desfeita_em) };
}
