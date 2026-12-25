import { sql } from 'drizzle-orm';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehExposto, horasDoServico, naOrdemDoTurno, type TipoDeEquipamento, type VersaoDaRotina } from './cozinha-contas';
import {
  type AjustesDaCozinha,
  folgasDaSemana,
  lerAjustes,
  lerAparelhos,
  lerSemana,
  lerUltimasRotinas,
  type ProprioDoEquipamento,
  type RetratoDaCozinha,
} from './cozinha-dados';
import { type Executor, instante } from './cozinha.comum';

// A VERSÃO DA ROTINA DE CADA EQUIPAMENTO: as horas e a faixa que valem dali em diante. Um lugar só decide qual deveria ser a versão de
// agora (os ajustes da loja + as escolhas do equipamento + os dias em que a loja abre) e grava outra quando a gravada difere. O que já
// passou continua com a versão que valia: por isso a planilha de um mês não muda depois, nem quando a rotina é desligada.

export const SEM_ESCOLHA_PROPRIA: ProprioDoEquipamento = { horasProprias: null, limiteProprio: null, servicoDe: null, servicoAte: null };

/** As horas e a faixa que valem para um equipamento com os ajustes de agora. Horas vazias = não se mede. */
export function rotinaEsperada(
  a: { tipo: TipoDeEquipamento; emUso: boolean },
  proprio: ProprioDoEquipamento,
  ajustes: Pick<AjustesDaCozinha, 'ligada' | 'horasFrio' | 'expostoMinutos' | 'frioMax'>,
  folgas: readonly number[],
): Pick<VersaoDaRotina, 'horas' | 'limite' | 'folgas'> {
  const daLoja = ehExposto(a.tipo) ? (proprio.servicoDe && proprio.servicoAte ? horasDoServico(proprio.servicoDe, proprio.servicoAte, ajustes.expostoMinutos) : []) : ajustes.horasFrio;
  const horas = ajustes.ligada && a.emUso ? (proprio.horasProprias ?? daLoja) : [];
  // A faixa da loja é a da geladeira. Com a do equipamento também escolhida, vale a mais apertada das duas.
  const limites = [proprio.limiteProprio, a.tipo === 'frio' ? ajustes.frioMax : null].filter((n): n is number => n !== null);
  const limite = !limites.length ? null : a.tipo === 'quente' ? Math.max(...limites) : Math.min(...limites);
  return { horas: naOrdemDoTurno([...new Set(horas)]), limite, folgas: [...folgas] };
}

type Conteudo = Pick<VersaoDaRotina, 'horas' | 'limite' | 'folgas'> & ProprioDoEquipamento;
const conteudoEmTexto = (c: Conteudo): string =>
  JSON.stringify([c.horas, c.limite, c.folgas, c.horasProprias, c.limiteProprio, c.servicoDe, c.servicoAte]);
const conteudoDeAgora = (a: { tipo: TipoDeEquipamento; emUso: boolean }, proprio: ProprioDoEquipamento, ajustes: AjustesDaCozinha, folgas: readonly number[]): Conteudo => {
  const { horasProprias, limiteProprio, servicoDe, servicoAte } = proprio;
  return { ...rotinaEsperada(a, proprio, ajustes, folgas), horasProprias, limiteProprio, servicoDe, servicoAte };
};

/**
 * A rotina gravada ficou para trás? Os dias em que a loja abre mudam em outra tela, e ninguém passa pelos ajustes da cozinha. O
 * equipamento sem versão nenhuma não conta: ela pode só não ter descido ainda do outro lado, com as escolhas de quem o cadastrou.
 */
export const rotinaMudou = (r: Pick<RetratoDaCozinha, 'ajustes' | 'semana' | 'equipamentos'>): boolean => {
  const folgas = folgasDaSemana(r.semana);
  return r.equipamentos.some((e) => e.rotina !== null && conteudoEmTexto(e.rotina) !== conteudoEmTexto(conteudoDeAgora(e, e.rotina, r.ajustes, folgas)));
};

/**
 * Grava a versão nova de cada equipamento cuja rotina mudou, e diz quantas. Quem chama já segurou a loja (`travarALoja`). O id sai da
 * versão de antes e do conteúdo: os dois lados fazendo a mesma mudança gravam a MESMA linha. `soQuemJaTem` = quem chama é o relógio, e
 * não uma pessoa nos ajustes: o equipamento sem versão fica como está (`rotinaMudou`).
 */
export async function acertarRotinas(
  tx: Executor,
  p: {
    tenantId: string;
    lojaId: string;
    agora: number;
    quem: { id: string; nome: string | null } | null;
    proprios?: ReadonlyMap<string, ProprioDoEquipamento>;
    soQuemJaTem?: boolean;
  },
): Promise<number> {
  const aparelhos = await lerAparelhos(tx, p.tenantId, p.lojaId);
  if (!aparelhos.length) return 0;
  const ajustes = await lerAjustes(tx, p.tenantId, p.lojaId);
  const folgas = folgasDaSemana(await lerSemana(tx, p.tenantId, p.lojaId));
  const ultimas = await lerUltimasRotinas(tx, p.tenantId, p.lojaId);
  const novas = aparelhos.flatMap((a) => {
    const antes = ultimas.get(a.id) ?? null;
    if (!antes && p.soQuemJaTem) return [];
    const proprio: ProprioDoEquipamento = p.proprios?.get(a.id) ?? antes ?? SEM_ESCOLHA_PROPRIA;
    const agora = conteudoDeAgora(a, proprio, ajustes, folgas);
    const { horasProprias, limiteProprio, servicoDe, servicoAte } = agora;
    if (antes && conteudoEmTexto(antes) === conteudoEmTexto(agora)) return [];
    // Nunca antes da versão anterior: o relógio do outro lado pode estar adiantado.
    const desde = Math.max(p.agora, antes ? antes.desde + 1 : 0);
    const id = uuidDeChave('cozinha_rotina', a.id, antes?.id ?? null, conteudoEmTexto(agora));
    return [
      sql`(${id}::uuid, ${p.tenantId}::uuid, ${p.lojaId}::uuid, ${a.id}::uuid, ${instante(desde)}, ${JSON.stringify(agora.horas)}::jsonb, ${agora.limite}::numeric,
           ${JSON.stringify(agora.folgas)}::jsonb, ${horasProprias ? JSON.stringify(horasProprias) : null}::jsonb, ${limiteProprio}::numeric, ${servicoDe}::text,
           ${servicoAte}::text, ${p.quem?.id ?? null}::uuid, ${p.quem?.nome ?? null}::text)`,
    ];
  });
  if (!novas.length) return 0;
  await tx.execute(sql`
    insert into cozinha_rotina (id, tenant_id, unidade_id, aparelho_id, desde, horas, limite, folgas, horas_proprias, limite_proprio, servico_de, servico_ate, por, por_nome)
    values ${sql.join(novas, sql`, `)}
    on conflict (id) do nothing`);
  return novas.length;
}
