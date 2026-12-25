import { sql } from 'drizzle-orm';
import { CHEGANDO_DIAS, situacaoDoPapel, type SituacaoDoPapel } from '../vencimentos.regras';
import { TIPOS_COM_FICHA, consumoDoTipo } from './leitor.regras';

// LEITOR DE DOCUMENTOS (LD1) — A LISTA COM MAIS DE UMA DATA POR PAPEL (mig 617). Só entra na consulta com o leitor ligado. Nas
// três peças, `p` é o papel, `h.hoje` o dia da loja dele, `f` a ficha, `e` a data que vale e `n` a próxima. O papel sem linha em
// `vencimento_data` continua pela data única de sempre (`p.vence_em`).

/** A data que vale, a MESMA regra de `dataQueVale` (`contas.ts`): a spec com Postgres compara as duas. */
const DATA_QUE_VALE = `
  select d.dia, d.folga_dias from vencimento_data d
   where d.papel_id = p.id and d.folga_dias is not null
   order by case when d.dia >= h.hoje then 0 else 1 end,
            case when d.dia >= h.hoje and d.decide then 0 else 1 end,
            case when d.dia >= h.hoje then d.dia end,
            d.dia desc
   limit 1`;

export const juntarALeitura = sql.raw(`
  left join vencimento_ficha f on f.papel_id = p.id
  left join lateral (${DATA_QUE_VALE}) e on true
  left join lateral (
    select d.nome, d.dia from vencimento_data d
     where d.papel_id = p.id and d.dia >= h.hoje
     order by d.dia, d.chave
     limit 1) n on true`);

export const VENCE = 'coalesce(e.dia, p.vence_em)';
export const FOLGA = 'coalesce(e.folga_dias, p.folga_dias)';

// ─────────────── a situação ───────────────

export type SituacaoDoLeitor = SituacaoDoPapel | 'para_conferir' | 'sem_ler';
/** As duas situações que só o leitor tem, na ordem da tela. */
export const SITUACOES_DO_LEITOR = ['para_conferir', 'sem_ler'] as const;

const TIPOS_DE_CONTA = TIPOS_COM_FICHA.filter((t) => consumoDoTipo(t));
const lista = (tipos: readonly string[]): string => tipos.map((t) => `'${t}'`).join(', ');

// O que não tem prazo apertando: ainda sem ler, para conferir ou em dia.
const SEM_PRAZO = `case
    when f.papel_id is null then case when p.tipo in (${lista(TIPOS_COM_FICHA)}) and p.arquivo_bytes is not null then 'sem_ler' else 'em_dia' end
    when f.pede_conferir then 'para_conferir'
    else 'em_dia' end`;

/** A situação da lista com o leitor ligado: a MESMA regra de `situacaoComLeitura` (a spec com Postgres compara as duas). */
export const sqlSituacaoComLeitura = sql.raw(`case
  when p.situacao = 'faltando' then 'faltando'
  when ${VENCE} is null then ${SEM_PRAZO}
  when p.tipo in (${lista(TIPOS_DE_CONTA)}) and ${VENCE} < h.hoje then ${SEM_PRAZO}
  when p.andamento_desde is not null then 'andamento'
  when ${VENCE} < h.hoje then 'vencido'
  when ${VENCE} - ${FOLGA} < h.hoje then 'passou'
  when ${VENCE} - ${FOLGA} <= h.hoje + ${CHEGANDO_DIAS} then 'chegando'
  else ${SEM_PRAZO} end`);

/** A ordem da lista: a conta que já passou não tem mais prazo e vai para o fim; o resto, pelo último dia seguro. */
export const sqlOrdemComLeitura = sql.raw(`
  case when p.tipo in (${lista(TIPOS_DE_CONTA)}) and ${VENCE} < h.hoje then 1 else 0 end,
  (${VENCE} - ${FOLGA}) asc nulls last, p.nome collate "C", p.id`);

export interface PapelComLeitura {
  tipo: string;
  situacao: string;
  /** A data que vale hoje e a folga dela (`dataQueVale`); sem datas do leitor, as do papel. */
  venceEm: string | null;
  folgaDias: number;
  emAndamento: boolean;
  temArquivo: boolean;
  /** `null` = o papel ainda não tem ficha. */
  ficha: { pedeConferir: boolean } | null;
}

/**
 * A situação com o leitor ligado. A data manda primeiro (vencido, passou, chegando); só o papel que estaria "Em dia" mostra
 * que ainda não foi lido ou que tem o que conferir. A conta de luz, água ou gás que passou não fica "Vencida": o Regem não sabe
 * por aqui se ela foi paga, e ela é o histórico do consumo.
 */
export function situacaoComLeitura(p: PapelComLeitura, hoje: string): SituacaoDoLeitor {
  const semPrazo: SituacaoDoLeitor = !p.ficha ? (TIPOS_COM_FICHA.includes(p.tipo) && p.temArquivo ? 'sem_ler' : 'em_dia') : p.ficha.pedeConferir ? 'para_conferir' : 'em_dia';
  if (p.situacao !== 'faltando' && consumoDoTipo(p.tipo) && p.venceEm && p.venceEm < hoje) return semPrazo;
  const s = situacaoDoPapel(p, hoje);
  return s === 'em_dia' ? semPrazo : s;
}
