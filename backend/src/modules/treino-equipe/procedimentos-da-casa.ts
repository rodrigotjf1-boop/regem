import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { emMicros, linhas, listaPg, UUID, type Executor } from '../regras-do-salao/salao.comum';
import { ehPeca, nomeDaPeca, regraEscrita, textoGuardado } from '../seguranca-alimentos/procedimentos';

// OS PROCEDIMENTOS QUE A CASA ESCREVEU, lidos de onde ela os escreveu, sem copiar nenhum: Documentos (os publicados), POP & Guias (os ativos) e
// Equipe e procedimentos da cozinha (o último assinado). A aula de 2 minutos sai de um deles, e de mais nada. A MARCA é a do texto lido: quando
// ela muda, o procedimento mudou, e a aula pede "mudou, refazer".

export const ORIGENS = ['cozinha', 'documento', 'guia'] as const;
export type Origem = (typeof ORIGENS)[number];
export interface QualProcedimento {
  origem: Origem;
  id: string;
}
export interface ProcedimentoDaCasa extends QualProcedimento {
  nome: string;
  texto: string;
  marca: string;
  /** Desde quando ele está como está, com os microssegundos do banco. */
  versaoEm: string;
  /** As funções a que ele foi dado. Vazio: ele não diz de quem é, e serve à equipe toda. */
  funcoes: string[];
}

/** Menos que isto não é procedimento: é um título, ou um arquivo anexado sem texto. */
const MENOR_TEXTO = 40;
const MAIOR_TEXTO = 12_000;

export const chaveDoProcedimento = (p: QualProcedimento): string => `${p.origem}:${p.id.toLowerCase()}`;
export const marcaDoProcedimento = (nome: string, texto: string): string => createHash('sha256').update(`${nome}\n${texto}`).digest('hex').slice(0, 40);

const pronto = (origem: Origem, id: string, nome: string, texto: string, versaoEm: string, funcoes: string[] = []): ProcedimentoDaCasa | null => {
  const [n, t] = [nome.replace(/\s+/g, ' ').trim().slice(0, 200), texto.replace(/\r\n/g, '\n').trim().slice(0, MAIOR_TEXTO)];
  return n && t.length >= MENOR_TEXTO ? { origem, id, nome: n, texto: t, marca: marcaDoProcedimento(n, t), versaoEm, funcoes } : null;
};

/** Os da loja e os da empresa inteira, em ordem de nome. `so`: só estes, para a gaveta e para as gravações. */
export async function lerProcedimentos(ex: Executor, tenantId: string, loja: { id: string; hoje: string; uf: string | null }, so?: readonly QualProcedimento[]): Promise<ProcedimentoDaCasa[]> {
  const T = sql`${tenantId}::uuid`;
  const L = sql`${loja.id}::uuid`;
  const pedidos = (origem: Origem): string[] | null => (so ? so.filter((p) => p.origem === origem).map((p) => p.id) : null);
  const [cozinha, documentos, guias] = [pedidos('cozinha'), pedidos('documento')?.filter((id) => UUID.test(id)) ?? null, pedidos('guia')?.filter((id) => UUID.test(id)) ?? null];
  const lidos: (ProcedimentoDaCasa | null)[] = [];

  if (!documentos || documentos.length)
    for (const d of linhas(
      await ex.execute(sql`
        select d.id::text as id, d.titulo, d.conteudo->>'texto' as texto, ${emMicros(sql`coalesce(d.publicado_em, d.created_at)`)} as em
          from documento_controlado d
         where d.tenant_id = ${T} and d.deleted_at is null and d.estado = 'vigente' and d.tipo <> 'comunicado' and (d.unidade_id is null or d.unidade_id = ${L})
           and jsonb_typeof(d.conteudo) = 'object' and d.conteudo->'procedimento' is null ${documentos ? sql`and d.id = any(${listaPg(documentos)}::uuid[])` : sql``}`),
    ))
      lidos.push(pronto('documento', String(d.id), String(d.titulo ?? ''), String(d.texto ?? ''), String(d.em)));

  if (!guias || guias.length)
    for (const g of linhas(
      await ex.execute(sql`
        select g.id::text as id, g.titulo, g.descricao, g.materiais, ${emMicros(sql`g.updated_at`)} as em, g.funcao_id::text as funcao,
               (select string_agg(btrim(p.descricao), E'\n' order by p.ordem, p.id) from guia_passo p where p.guia_id = g.id and p.tenant_id = g.tenant_id) as passos,
               case when g.funcao_id is null and g.setor_id is not null then array(
                 select f.id::text from funcao f where f.tenant_id = g.tenant_id and f.setor_id = g.setor_id and f.deleted_at is null order by 1) end as "doSetor"
          from guia g
         where g.tenant_id = ${T} and g.deleted_at is null and g.estado = 'ativo' and (g.unidade_id is null or g.unidade_id = ${L})
           ${guias ? sql`and g.id = any(${listaPg(guias)}::uuid[])` : sql``}`),
    )) {
      const texto = [g.descricao, g.materiais, g.passos].map((x) => String(x ?? '').trim()).filter(Boolean).join('\n');
      lidos.push(pronto('guia', String(g.id), String(g.titulo ?? ''), texto, String(g.em), g.funcao ? [String(g.funcao)] : Array.isArray(g.doSetor) ? g.doSetor.map(String) : []));
    }

  const pecas = cozinha?.filter(ehPeca) ?? null;
  if (!pecas || pecas.length) {
    const assinadas = linhas(
      await ex.execute(sql`
        select distinct on (a.peca) a.peca, a.regra, a.texto, ${emMicros(sql`a.assinado_em`)} as em,
               array(select m.funcao_id::text from alimentos_funcao m where m.tenant_id = a.tenant_id and m.mexe order by 1) as funcoes
          from alimentos_assinatura a
         where a.tenant_id = ${T} and a.unidade_id = ${L} and a.regra = ${regraEscrita(loja.uf, loja.hoje)} ${pecas ? sql`and a.peca = any(${listaPg(pecas)}::text[])` : sql``}
         order by a.peca, a.ordem desc`),
    );
    for (const a of assinadas) {
      if (!ehPeca(a.peca) || a.peca === 'manual') continue; // o manual junta todos: a aula sai de um só
      const texto = (textoGuardado(a.texto) ?? []).filter((s) => s.titulo !== 'De onde vem').flatMap((s) => s.itens).join('\n');
      lidos.push(pronto('cozinha', a.peca, nomeDaPeca(a.peca, a.regra), texto, String(a.em), (a.funcoes ?? []).map(String)));
    }
  }
  return lidos.filter((p): p is ProcedimentoDaCasa => !!p).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || (chaveDoProcedimento(a) < chaveDoProcedimento(b) ? -1 : 1));
}
