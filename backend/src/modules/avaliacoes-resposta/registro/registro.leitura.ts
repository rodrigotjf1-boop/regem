import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import { instanteDe } from '../../../common/fuso-sql';
import { diaDe, emMs, horaDe, linhas, listaPg, type Executor, type Loja } from '../avaliacoes.comum';
import { lerAvaliacoes } from '../avaliacoes.leitura';
import { lerProblemas } from '../problemas/problemas.leitura';
import { mesCivil, relogioDaLei } from '../problemas/problemas.regras';
import { assuntoDoRegistro } from '../problemas/problemas.textos';
import { lerCasosDosAplicativos, linhasDosAplicativos } from './dos-aplicativos';
import {
  assuntoDaNota, DIAS_DO_CONSUMIDOR, ehReclamacao, feitoDaAvaliacao, feitoDaDeFora, feitoDaGuardada, feitoDoProblema, maisNovaAntes, MESES_DO_RECLAME_AQUI, type DosOutrosLugares, type LinhaDoRegistro,
  type LugarDaAnotada,
} from './registro.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LER O REGISTRO DO MÊS (RC4): as reclamações de cada lugar numa lista só, sem copiar nada. A do cardápio é a mesma de "Quem teve problema"; a do
// iFood e a do Google, a mesma de Avaliações; a do Google que já saiu daqui vem do que se guardou dela; a do iFood e a da 99 que não veio como
// avaliação, dos casos de Atendimento; e a dos outros lugares, a equipe anota.

export interface OQueLerDoRegistro {
  tenantId: string;
  lojas: readonly Loja[];
  semLoja: boolean;
  agora: number;
}
/** Uma anotada pela equipe, como a gaveta a mostra. */
export interface Anotada {
  id: string;
  lugar: LugarDaAnotada;
  lojaId: string;
  loja: string | null;
  fuso: string | null;
  emMs: number;
  dia: string;
  hora: string;
  oQue: string;
  feito: string | null;
  resolvida: string | null;
  por: string | null;
  anotadaDia: string;
  mudadaPor: string | null;
  mudadaDia: string | null;
  versao: number;
}

/** Este mês e o anterior: o que o fiscal pede, e o que as leituras alcançam. */
export const mesesDoRegistro = (hoje: string): { este: string; anterior: string } => ({ este: hoje.slice(0, 7), anterior: somarDias(`${hoje.slice(0, 7)}-01`, -1).slice(0, 7) });

const daLoja = (o: OQueLerDoRegistro) => sql`unidade_id = any(${listaPg(o.lojas.map((l) => l.id))}::uuid[])`;

export async function lerAnotadas(ex: Executor, o: OQueLerDoRegistro, desde: string, id?: string): Promise<Anotada[]> {
  const porId = new Map(o.lojas.map((l) => [l.id, l]));
  return linhas(await ex.execute(sql`
    select id::text as id, unidade_id::text as "lojaId", lugar, ${emMs(sql`chegou_em`)} as em, o_que as "oQue", feito, resolvida_dia::text as resolvida, criada_por_nome as por,
           ${emMs(sql`criada_em`)} as "criadaEm", mudada_por_nome as "mudadaPor", ${emMs(sql`mudada_em`)} as "mudadaEm", versao
      from avaliacao_reclamacao
     where tenant_id = ${o.tenantId}::uuid and tirada_em is null and ${daLoja(o)} and chegou_em >= ${instanteDe(desde)} ${id ? sql`and id = ${id}::uuid` : sql``}`)).map((x: any) => {
    const loja = porId.get(x.lojaId) ?? null;
    const fuso = loja?.fuso ?? null;
    return {
      id: x.id, lugar: x.lugar, lojaId: x.lojaId, loja: loja?.nome ?? null, fuso, emMs: x.em, dia: diaDe(x.em, fuso), hora: horaDe(x.em, fuso), oQue: x.oQue, feito: x.feito, resolvida: x.resolvida,
      por: x.por, anotadaDia: diaDe(x.criadaEm, fuso), mudadaPor: x.mudadaPor, mudadaDia: x.mudadaEm == null ? null : diaDe(x.mudadaEm, fuso), versao: Number(x.versao),
    };
  });
}

/** Todas as reclamações deste mês e do anterior, da mais nova para a mais antiga, e o que se sabe dos outros lugares. */
export async function lerRegistro(ex: Executor, o: OQueLerDoRegistro): Promise<{ todas: LinhaDoRegistro[]; outros: DosOutrosLugares }> {
  const hoje = diaDe(o.agora, null);
  const { de } = mesCivil(mesesDoRegistro(hoje).anterior);
  const seisMeses = somarDias(hoje, -(MESES_DO_RECLAME_AQUI * 30));
  const { lista, fora } = await lerProblemas(ex, { ...o, paraORegistro: true });
  const avaliacoes = (await lerAvaliacoes(ex, o)).filter((a) => a.lugar !== 'regem' && ehReclamacao(a));
  const lidas = new Set(avaliacoes.map((a) => a.id));
  // Um dia a mais nas pontas: o mês de cada linha é o do relógio da loja dela, e não o do banco.
  const guardadas = linhas(await ex.execute(sql`
    select avaliacao_id::text as id, unidade_id::text as "lojaId", ${emMs(sql`chegou_em`)} as em, motivo, resolvida_dia::text as dia, como
      from avaliacao_registro where tenant_id = ${o.tenantId}::uuid and ${daLoja(o)} and chegou_em >= ${instanteDe(somarDias(de, -1))}`)).filter((x: any) => !lidas.has(x.id));
  const casos = await lerCasosDosAplicativos(ex, o, somarDias(de, -1));
  const anotadas = await lerAnotadas(ex, o, seisMeses < de ? seisMeses : somarDias(de, -1));
  const porId = new Map(o.lojas.map((l) => [l.id, l]));

  const todas: LinhaDoRegistro[] = [
    ...lista.map((p): LinhaDoRegistro => ({
      tipo: 'problema', id: p.id, lugar: 'regem', lojaId: p.lojaId, loja: p.loja, emMs: p.emMs, dia: p.dia, hora: p.hora,
      assunto: assuntoDoRegistro({ motivo: p.motivo, confirmado: true, atraso: p.atraso, produtos: p.produtos }), ...feitoDoProblema(p),
    })),
    ...fora.map((p): LinhaDoRegistro => ({
      tipo: p.casoId ? 'atendimento' : 'guardada', id: p.casoId ?? p.id, lugar: 'regem', lojaId: p.lojaId, loja: p.loja, emMs: p.emMs, dia: p.dia, hora: p.hora,
      assunto: assuntoDoRegistro({ motivo: p.motivo, confirmado: true, atraso: null, produtos: p.produtos }), ...feitoDaDeFora(p),
    })),
    ...avaliacoes.map((a): LinhaDoRegistro => ({
      tipo: 'avaliacao', id: a.id, lugar: a.lugar, lojaId: a.lojaId, loja: a.loja, emMs: a.emMs, dia: a.dia, hora: a.hora, assunto: assuntoDaNota(a.motivo), ...feitoDaAvaliacao(a),
    })),
    ...linhasDosAplicativos(casos, o.lojas, new Set(avaliacoes.flatMap((a) => (a.pedidoId ? [a.pedidoId] : [])))),
    ...guardadas.map((x: any): LinhaDoRegistro => {
      const loja = porId.get(x.lojaId) ?? null;
      const fuso = loja?.fuso ?? null;
      return {
        tipo: 'guardada', id: x.id, lugar: 'google', lojaId: x.lojaId, loja: loja?.nome ?? null, emMs: x.em, dia: diaDe(x.em, fuso), hora: horaDe(x.em, fuso), assunto: assuntoDaNota(x.motivo),
        ...feitoDaGuardada(x.como, x.dia),
      };
    }),
    ...anotadas.map((a): LinhaDoRegistro => ({
      tipo: 'anotada', id: a.id, lugar: a.lugar, lojaId: a.lojaId, loja: a.loja, emMs: a.emMs, dia: a.dia, hora: a.hora, assunto: a.oQue, feito: a.feito ?? 'Falta responder', resolvida: a.resolvida,
    })),
  ].filter((x) => x.dia >= de).sort(maisNovaAntes);

  const doReclameAqui = anotadas.filter((a) => a.lugar === 'reclame_aqui' && a.dia >= seisMeses);
  return {
    todas,
    outros: {
      hoje,
      daLei: relogioDaLei(todas.filter((x) => x.lugar === 'regem')),
      reclameAqui: { total: doReclameAqui.length, respondidas: doReclameAqui.filter((a) => a.feito).length },
      consumidor: anotadas.filter((a) => a.lugar === 'consumidor' && !a.feito).map((a) => somarDias(a.dia, DIAS_DO_CONSUMIDOR)).sort(),
    },
  };
}
