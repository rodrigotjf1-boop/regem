import { sql } from 'drizzle-orm';
import { CHEGANDO_DIAS, situacaoDoPapel, type SituacaoDoPapel } from '../vencimentos.regras';
import { DATAS_QUE_SEGUEM, TIPOS_COM_FICHA, consumoDoTipo } from './leitor.regras';
import { CAMPOS_DO_ADVOGADO } from './para-conferir';

// LEITOR DE DOCUMENTOS (LD1) — A LISTA COM MAIS DE UMA DATA POR PAPEL (mig 617). Só entra na consulta com o leitor ligado. Nas
// três peças, `p` é o papel, `h.hoje` o dia da loja dele, `f` a ficha, `ad` o aditivo que manda nas datas, `e` a data que vale e
// `n` a próxima. O papel sem linha em `vencimento_data` continua pela data única de sempre (`p.vence_em`).
//
// O ADITIVO fica dentro do contrato que ele completa: cada papel guarda só o que está escrito nele, e o que vale se junta na
// leitura. São as mesmas regras de `oQueVale` (`aditivo.ts`): a spec com Postgres compara as duas.
//
// Cada busca destas peças é pelo id do papel, e o jeito de fazê-la não fica à escolha do banco (o `offset 0`): conforme a
// estatística que ele tem na hora, ele lia `vencimento_papel` ou `vencimento_ficha` inteira a cada linha da lista. Sem aditivo
// (`ad.ids` nulo), a conta do conjunto nem roda.

const lista = (valores: readonly string[]): string => valores.map((v) => `'${v}'`).join(', ');

const JUNTAR_A_FICHA = `
  left join lateral (
    select x.papel_id, x.suspeito, x.pede_por, x.campos from vencimento_ficha x where x.papel_id = p.id offset 0) f on true`;
/** `f`: a ficha do papel `p`, nula enquanto ele não foi lido. */
export const juntarAFicha = sql.raw(JUNTAR_A_FICHA);

const JUNTAR_O_ADITIVO = `
  left join lateral (
    select case when pa.vence_em is not null then pa.id end as id, pa.nome, pa.vence_em,
           case when pa.vence_em is not null then pa.folga_dias end as folga_dias,
           array_agg(pa.id) over (order by pa.criado_em, pa.id rows between unbounded preceding and unbounded following) as ids
      from vencimento_ficha fa
     cross join lateral (
           select x.id, x.nome, x.vence_em, x.folga_dias, x.criado_em from vencimento_papel x
            where x.id = fa.papel_id and x.tenant_id = p.tenant_id and x.apagado_em is null
           offset 0) pa
     where fa.aditivo_de = p.id
     order by (pa.vence_em is null), pa.criado_em desc, pa.id desc
     limit 1) ad on true`;
/**
 * `ad`: o aditivo que manda nas datas do papel `p` (o guardado por último que tem data; sem nenhum com data, `ad.id` é nulo) e,
 * em `ad.ids`, todos os aditivos dele, do mais antigo para o mais novo.
 */
export const juntarOAditivo = sql.raw(JUNTAR_O_ADITIVO);
/** Enquanto o contrato existir, o aditivo dele não é linha, conta nem aviso à parte. */
export const semOsAditivos = sql.raw(`and (
  select pai.id from vencimento_papel pai
   where pai.id = (select fa.aditivo_de from vencimento_ficha fa where fa.papel_id = p.id)
     and pai.tenant_id = p.tenant_id and pai.apagado_em is null) is null`);

const DATAS_QUE_VALEM = `
    select d.chave, d.nome, d.dia, d.conta, d.folga_dias, d.decide
      from vencimento_data d
     where d.papel_id = coalesce(ad.id, p.id) and (ad.ids is null or d.chave not in (${lista(DATAS_QUE_SEGUEM)}))
    union all
    (select distinct on (d.chave) d.chave, d.nome, d.dia, d.conta, d.folga_dias, d.decide
       from vencimento_data d
      where ad.ids is not null and d.papel_id = any(ad.ids || p.id) and d.chave in (${lista(DATAS_QUE_SEGUEM)})
      order by d.chave, array_position(ad.ids, d.papel_id) desc nulls last)`;
/** As datas que valem para `p` (com `ad` já ligado), uma por chave. */
export const datasQueValem = sql.raw(DATAS_QUE_VALEM);

/** A data que vale, a MESMA regra de `dataQueVale` (`contas.ts`). As datas que seguem o conjunto só informam: não entram aqui. */
const DATA_QUE_VALE = `
  select d.dia, d.folga_dias from vencimento_data d
   where d.papel_id = coalesce(ad.id, p.id) and d.folga_dias is not null
   order by case when d.dia >= h.hoje then 0 else 1 end,
            case when d.dia >= h.hoje and d.decide then 0 else 1 end,
            case when d.dia >= h.hoje then d.dia end,
            d.dia desc
   limit 1`;

export const juntarALeitura = sql.raw(`${JUNTAR_A_FICHA} ${JUNTAR_O_ADITIVO}
  left join lateral (${DATA_QUE_VALE}) e on true
  left join lateral (
    select d.nome, d.dia from (${DATAS_QUE_VALEM}) d
     where d.dia >= h.hoje
     order by d.dia, d.chave
     limit 1) n on true`);

export const VENCE = 'coalesce(e.dia, ad.vence_em, p.vence_em)';
export const FOLGA = 'coalesce(e.folga_dias, ad.folga_dias, p.folga_dias)';

/** Com aditivos: o que algum papel do conjunto (`x`) pede e nenhum aditivo mais novo trouxe. */
const PEDEM_NO_CONJUNTO = `vencimento_ficha x cross join unnest(x.pede_por) as k (chave)
       where x.papel_id = any(ad.ids || p.id)
         and not exists (
           select 1 from vencimento_ficha y
            where y.papel_id = any(ad.ids) and array_position(ad.ids, y.papel_id) > coalesce(array_position(ad.ids, x.papel_id), 0)
              and case when k.chave = 'data' then (select py.vence_em from vencimento_papel py where py.id = y.papel_id) is not null
                       else y.campos @> jsonb_build_array(jsonb_build_object('chave', k.chave)) end)`;
const PEDE_CONFERIR = `case when ad.ids is null then f.pede_por <> '{}' else exists (select 1 from ${PEDEM_NO_CONJUNTO}) end`;

// A mesma chave é do campo que não deu para ler: aí não há cláusula para o advogado, há uma pergunta.
const PARA_O_ADVOGADO = (ficha: string): string =>
  `k.chave in (${lista(CAMPOS_DO_ADVOGADO)}) and ${ficha}.campos @> jsonb_build_array(jsonb_build_object('chave', k.chave))`;
/** Quantas cláusulas do papel esperam o advogado. */
export const sqlParaOAdvogado = sql.raw(`case
    when ad.ids is null then (select count(*) from unnest(f.pede_por) as k (chave) where ${PARA_O_ADVOGADO('f')})
    else (select count(distinct k.chave) from ${PEDEM_NO_CONJUNTO} and ${PARA_O_ADVOGADO('x')}) end`);

// ─────────────── a situação ───────────────

export type SituacaoDoLeitor = SituacaoDoPapel | 'para_conferir' | 'sem_ler';
/** As duas situações que só o leitor tem, na ordem da tela. */
export const SITUACOES_DO_LEITOR = ['para_conferir', 'sem_ler'] as const;

const TIPOS_DE_CONTA = TIPOS_COM_FICHA.filter((t) => consumoDoTipo(t));

// O que não tem prazo apertando: ainda sem ler, para conferir ou em dia.
const SEM_PRAZO = `case
    when f.papel_id is null then case when p.tipo in (${lista(TIPOS_COM_FICHA)}) and p.arquivo_bytes is not null then 'sem_ler' else 'em_dia' end
    when ${PEDE_CONFERIR} then 'para_conferir'
    else 'em_dia' end`;

/** A situação da lista com o leitor ligado: a MESMA regra de `situacaoComLeitura` (a spec com Postgres compara as duas). */
export const sqlSituacaoComLeitura = sql.raw(`case
  when p.situacao = 'faltando' then 'faltando'
  when p.encerrado_em is not null then 'em_dia'
  when ${VENCE} is null then ${SEM_PRAZO}
  when p.tipo in (${lista(TIPOS_DE_CONTA)}) and ${VENCE} < h.hoje then ${SEM_PRAZO}
  when p.andamento_desde is not null then 'andamento'
  when ${VENCE} < h.hoje then 'vencido'
  when ${VENCE} - ${FOLGA} < h.hoje then 'passou'
  when ${VENCE} - ${FOLGA} <= h.hoje + ${CHEGANDO_DIAS} then 'chegando'
  else ${SEM_PRAZO} end`);

/** A ordem da lista: a conta que já passou e o auto encerrado não têm mais prazo e vão para o fim; o resto, pelo último dia seguro. */
export const sqlOrdemComLeitura = sql.raw(`
  case when p.encerrado_em is not null or (p.tipo in (${lista(TIPOS_DE_CONTA)}) and ${VENCE} < h.hoje) then 1 else 0 end,
  (${VENCE} - ${FOLGA}) asc nulls last, p.nome collate "C", p.id`);

export interface PapelComLeitura {
  tipo: string;
  situacao: string;
  /** A data que vale hoje e a folga dela (`dataQueVale`); sem datas do leitor, as do papel. */
  venceEm: string | null;
  folgaDias: number;
  emAndamento: boolean;
  temArquivo: boolean;
  /** O auto com a defesa entregue ou a multa paga. */
  encerrado?: boolean;
  /** `null` = o papel ainda não tem ficha. */
  ficha: { pedeConferir: boolean } | null;
}

/**
 * A situação com o leitor ligado. A data manda primeiro (vencido, passou, chegando); só o papel que estaria "Em dia" mostra
 * que ainda não foi lido ou que tem o que conferir. A conta de luz, água ou gás que passou não fica "Vencida": o Regem não sabe
 * por aqui se ela foi paga, e ela é o histórico do consumo. O auto encerrado não pede mais nada.
 */
export function situacaoComLeitura(p: PapelComLeitura, hoje: string): SituacaoDoLeitor {
  if (p.situacao !== 'faltando' && p.encerrado) return 'em_dia';
  const semPrazo: SituacaoDoLeitor = !p.ficha ? (TIPOS_COM_FICHA.includes(p.tipo) && p.temArquivo ? 'sem_ler' : 'em_dia') : p.ficha.pedeConferir ? 'para_conferir' : 'em_dia';
  if (p.situacao !== 'faltando' && consumoDoTipo(p.tipo) && p.venceEm && p.venceEm < hoje) return semPrazo;
  const s = situacaoDoPapel(p, hoje);
  return s === 'em_dia' ? semPrazo : s;
}
