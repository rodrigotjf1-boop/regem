import { SQL, sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { CasoLido, naHoraDaLoja } from './caso-lido';
import { TEXTOS, recusar } from './dados.comum';
import { dataInteira, junta, mil } from './dados.frases';
import { Alcance, GRUPOS, GrupoDeDado, MESES_DO_REGISTRO, NOME_DO_GRUPO, OQueHouve } from './vazamento.regras';

// OS FATOS DE UM CASO (CD3): o que a loja conta ao abrir e o que o presidente corrige, conferidos do mesmo jeito e gravados nas mesmas colunas. O
// dia e a hora chegam no relógio da loja, e é por ele que viram instante: o prazo da lei conta daí.

export interface Fatos {
  foiEm: Date | null;
  soubeEm: Date;
  soubeDia: string;
  descricao: string | null;
  usavaId: string | null;
  equipamentoId: string | null;
  whatsappNele: boolean | null;
  dados: readonly GrupoDeDado[];
  quantas: number | null;
}
/** O que vem da tela: ausente e nulo dizem a mesma coisa, "ninguém sabe" ou "nenhum". */
export interface FatosDaTela {
  foiDia?: string | null;
  foiHora?: string | null;
  soubeDia: string;
  soubeHora: string;
  descricao?: string | null;
  usavaId?: string | null;
  equipamentoId?: string | null;
  whatsappNele?: boolean | null;
  dados?: readonly GrupoDeDado[] | null;
  quantas?: number | null;
}

/** O relógio do aparelho de quem digita pode estar um pouco à frente. */
export const FOLGA_DO_RELOGIO_MS = 60_000;
/** Antes disso, o ano foi digitado errado. */
const NUNCA_ANTES_DE = '2000-01-01';
/** O texto da pessoa, sem controle nem espaço sobrando. */
export const limpo = (t: string | null | undefined): string | null => (t ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim() || null;
/** O dia e a hora da loja viram o instante. */
export const noRelogioDaLoja = (dia: string, hora: string, fuso: string): Date => instanteDoRelogio(`${dia}T${hora}`, fuso) ?? recusar(TEXTOS.horaQueSoube, 'HORA_INVALIDA');

export function osFatos(d: FatosDaTela, fuso: string): Fatos {
  if (!d.foiDia !== !d.foiHora) recusar(TEXTOS.foiDiaEHora, 'FALTA_A_HORA');
  return {
    foiEm: d.foiDia && d.foiHora ? noRelogioDaLoja(d.foiDia, d.foiHora, fuso) : null, soubeEm: noRelogioDaLoja(d.soubeDia, d.soubeHora, fuso), soubeDia: d.soubeDia, descricao: limpo(d.descricao),
    usavaId: d.usavaId?.toLowerCase() ?? null, equipamentoId: d.equipamentoId?.toLowerCase() ?? null, whatsappNele: d.whatsappNele ?? null, dados: GRUPOS.filter((g) => d.dados?.includes(g)),
    quantas: d.quantas ?? null,
  };
}

/** Cada fato cabe no que houve, e as horas fazem sentido. */
export function conferirOsFatos(oQue: OQueHouve, f: Fatos, agora: Date): void {
  if (oQue !== 'aparelho' && (f.usavaId || f.equipamentoId || f.whatsappNele !== null)) recusar(TEXTOS.soEmAparelho, 'NAO_CABE');
  // Num aparelho e no WhatsApp clonado, o Regem conta sozinho; no resto, só a loja sabe o que foi.
  if ((oQue === 'aparelho' || oQue === 'whatsapp') && (f.dados.length || f.quantas !== null)) recusar(TEXTOS.soSemAparelho, 'NAO_CABE');
  if (oQue === 'outro' && !f.descricao) recusar(TEXTOS.conteOQueHouve, 'CONTE_O_QUE_HOUVE');
  if (f.soubeEm.getTime() > agora.getTime() + FOLGA_DO_RELOGIO_MS) recusar(TEXTOS.horaQueSoube, 'HORA_INVALIDA');
  if (f.soubeDia < somarMeses(dataNoFuso(agora), -MESES_DO_REGISTRO)) recusar(TEXTOS.soubeHaMuito, 'HORA_INVALIDA');
  if (!f.foiEm) return;
  if (f.foiEm > f.soubeEm) recusar(TEXTOS.foiAntes, 'HORA_INVALIDA');
  if (dataNoFuso(f.foiEm) < NUNCA_ANTES_DE) recusar(TEXTOS.foiLonge, 'HORA_INVALIDA');
}

/** São os mesmos fatos? (a mesma tentativa, de novo: V149) */
export const osMesmosFatos = (c: CasoLido, f: Fatos): boolean => {
  // Num aparelho e no WhatsApp clonado, quem conta é o Regem: o que vier da tela não é o fato que está ali, e a conferência recusa.
  const [dados, quantas] = c.oQue === 'pessoa_errada' || c.oQue === 'outro' ? [c.alcance.grupos.join(), c.alcance.dito] : ['', null];
  return (
    (c.foiEm?.getTime() ?? null) === (f.foiEm?.getTime() ?? null) && c.soubeEm.getTime() === f.soubeEm.getTime() && c.descricao === f.descricao && c.usavaId === f.usavaId
    && c.equipamentoId === f.equipamentoId && c.whatsappNele === f.whatsappNele && dados === f.dados.join() && quantas === f.quantas
  );
};

// ── gravar ──────────────────────────────────────────────────────────────────────────────
/** Quem usava e qual era o aparelho. O id some quando o cadastro é apagado; o nome fica no caso. */
export interface QuemEOQue {
  quem: { id: string | null; nome: string | null; pin: string | null } | null;
  aparelho: { id: string | null; nome: string | null; tipo: string | null } | null;
}

/** As colunas dos fatos e do que se contou, as mesmas para abrir e para corrigir. */
export function colunasDosFatos(f: Fatos, q: QuemEOQue, a: Alcance): [string, SQL][] {
  const conta = (n: number | null): SQL => sql`${n}::int`;
  return [
    ['descricao', sql`${f.descricao}::text`], ['foi_em', sql`${f.foiEm?.toISOString() ?? null}::timestamptz`], ['soube_em', sql`${f.soubeEm.toISOString()}::timestamptz`],
    ['soube_dia', sql`${f.soubeDia}::date`], ['usava_id', sql`${q.quem?.id ?? null}::uuid`], ['usava_nome', sql`${q.quem?.nome ?? null}::text`], ['usava_pin_sha256', sql`${q.quem?.pin ?? null}::text`],
    ['equipamento_id', sql`${q.aparelho?.id ?? null}::uuid`], ['equipamento_nome', sql`${q.aparelho?.nome ?? null}::text`], ['equipamento_tipo', sql`${q.aparelho?.tipo ?? null}::text`],
    ['whatsapp_nele', sql`${f.whatsappNele}::boolean`], ['alcance_grupos', sql`${`{${a.grupos.join(',')}}`}::text[]`], ['alcance_clientes', conta(a.clientes)], ['alcance_conversas', conta(a.conversas)],
    ['alcance_saude', conta(a.saude)], ['alcance_equipe', conta(a.equipe)], ['alcance_candidatos', conta(a.candidatos)], ['alcance_notas', conta(a.notas)], ['alcance_idade', conta(a.idade)],
    ['alcance_dito', conta(a.dito)],
  ];
}

// ── corrigir ───────────────────────────────────────────────────────────────────────────────
export interface CampoCorrigido { campo: 'foi' | 'soube' | 'quantas' | 'dados' | 'descricao' | 'usava' | 'aparelho' | 'whatsapp'; antes: string | null; agora: string | null }
const simNao = (v: boolean | null): string | null => (v === null ? null : v ? 'sim' : 'não');
const osNomes = (l: readonly GrupoDeDado[]): string | null => (l.length ? junta(l.map((g) => NOME_DO_GRUPO[g])) : null);

/** O que a correção muda, com o antes e o agora: é o que fica no registro. O dia vai com o ano, porque se lê até 5 anos depois. */
export function oQueMudou(c: CasoLido, f: Fatos, q: QuemEOQue): CampoCorrigido[] {
  const quando = (d: Date | null): string | null => {
    if (!d) return null;
    const { dia, hora } = naHoraDaLoja(c, d);
    return `${dataInteira(dia)}, às ${hora}`;
  };
  const daTela = c.oQue === 'pessoa_errada' || c.oQue === 'outro';
  const l: [boolean, CampoCorrigido][] = [
    [c.foiEm?.getTime() !== f.foiEm?.getTime(), { campo: 'foi', antes: quando(c.foiEm), agora: quando(f.foiEm) }],
    [c.soubeEm.getTime() !== f.soubeEm.getTime(), { campo: 'soube', antes: quando(c.soubeEm), agora: quando(f.soubeEm) }],
    [c.descricao !== f.descricao, { campo: 'descricao', antes: c.descricao, agora: f.descricao }],
    [c.usavaId !== f.usavaId, { campo: 'usava', antes: c.usavaNome, agora: q.quem?.nome ?? null }],
    [c.equipamentoId !== f.equipamentoId, { campo: 'aparelho', antes: c.equipamentoNome, agora: q.aparelho?.nome ?? null }],
    [c.whatsappNele !== f.whatsappNele, { campo: 'whatsapp', antes: simNao(c.whatsappNele), agora: simNao(f.whatsappNele) }],
    [daTela && c.alcance.grupos.join() !== f.dados.join(), { campo: 'dados', antes: osNomes(c.alcance.grupos), agora: osNomes(f.dados) }],
    [daTela && c.alcance.dito !== f.quantas, { campo: 'quantas', antes: c.alcance.dito === null ? null : mil(c.alcance.dito), agora: f.quantas === null ? null : mil(f.quantas) }],
  ];
  return l.flatMap(([mudou, x]) => (mudou ? [x] : []));
}
