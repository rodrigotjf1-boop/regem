import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { CampanhasParaAvisarService } from '../campanhas-com-teto/campanhas-para-avisar.service';
import { linhas, listaPg } from '../campanhas-com-teto/campanhas.comum';
import { mesDe } from '../campanhas-com-teto/teto.service';
import { semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { chaveDaProposta, oQueJaDei, podeAbrir, situacaoDaProposta, situacaoDaVerba, situacaoDoTeto, TIPOS_DAS_CAMPANHAS, type TipoDasCampanhas } from './mister-avisos-campanhas';
import { comoEsta } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { avisosVistos, semTabela, type VistoDaEmpresa } from './mister-fiscal-avisos.service';

// OS AVISOS DAS CAMPANHAS para a volta (as regras estão em `mister-avisos-campanhas.ts`). Três partes, cada uma por si: a que não deu para ler agora deixa os
// avisos dela como estão, sem fechar nem lembrar (V37).

const logger = new Logger('MisterAvisos');

/** `area`: nula no servidor sem o módulo das campanhas. Aí a proposta e a verba não abrem, e as abertas ficam como estão. */
export async function situacoesDasCampanhasNaVolta(db: DrizzleDB, soEmpresas: string[] | undefined, agora: Date, area: CampanhasParaAvisarService | null = null): Promise<Situacao[]> {
  if (!campanhasComTeto()) return []; // desligado: o que estava aberto fecha calado
  let vistos: VistoDaEmpresa[];
  try {
    vistos = await avisosVistos(db, TIPOS_DAS_CAMPANHAS, soEmpresas);
  } catch (e) {
    if (!semTabela(e)) logger.warn(`os avisos das campanhas: não li os abertos nesta volta — ${semOsDados(e)}`);
    return [];
  }
  const so = soEmpresas?.length ? soEmpresas : null;
  const parte = async (tipo: TipoDasCampanhas, ler: () => Promise<Situacao[]>): Promise<Situacao[]> => {
    try {
      return await ler();
    } catch (e) {
      if (semTabela(e)) return []; // o banco sem a 650 ainda
      logger.warn(`${tipo}: não li nesta volta — ${semOsDados(e)}`);
      return comoEstavam(vistos, tipo);
    }
  };
  return [
    ...(await parte('campanhas_teto', async () => (await osTetosQueChegaram(db, so, agora)).flatMap((t) => situacaoDoTeto(t, vistos, agora) ?? []))),
    ...(await parte('campanha_proposta', () => (area ? asPropostas(area, so, vistos, agora) : Promise.resolve(comoEstavam(vistos, 'campanha_proposta'))))),
    ...(await parte('anuncio_verba', () => (area ? asVerbas(area, so, vistos, agora) : Promise.resolve(comoEstavam(vistos, 'anuncio_verba'))))),
  ];
}

const comoEstavam = (vistos: readonly VistoDaEmpresa[], tipo: TipoDasCampanhas, qual: (v: VistoDaEmpresa) => boolean = () => true): Situacao[] =>
  vistos.filter((v) => v.aberto && v.tipo === tipo && qual(v)).map((v) => comoEsta(v.tenantId, v));

async function osTetosQueChegaram(db: DrizzleDB, so: readonly string[] | null, agora: Date) {
  return linhas(await db.execute(sql`
    select t.tenant_id::text as "tenantId", to_char(m.mes, 'YYYY-MM-DD') as mes, t.teto_centavos::int as centavos,
           (select u.timezone from unidade u where u.tenant_id = t.tenant_id and u.deleted_at is null order by u.nome, u.id limit 1) as fuso
      from campanha_teto t join campanha_teto_mes m on m.tenant_id = t.tenant_id and m.mes = ${mesDe(agora)}::date
      join empresa e on e.id = t.tenant_id and e.deleted_at is null
     where t.teto_centavos is not null and m.chegou_em is not null ${so ? sql`and t.tenant_id = any(${listaPg(so)}::uuid[])` : sql``}
     order by t.tenant_id`)).map((t) => ({ tenantId: t.tenantId, mes: t.mes, centavos: t.centavos, fuso: t.fuso ?? null }));
}

/** A conta de cada uma é pesada: só se faz para abrir o aviso, ou quando a proposta mudou depois dele. */
async function asPropostas(area: CampanhasParaAvisarService, so: readonly string[] | null, vistos: readonly VistoDaEmpresa[], agora: Date): Promise<Situacao[]> {
  const fora: Situacao[] = [];
  for (const p of await area.queEsperam(so, agora)) {
    const antes = oQueJaDei(vistos, p.tenantId, 'campanha_proposta', chaveDaProposta(p.id));
    if (antes?.aberto && antes.dados.versao === p.versao) {
      fora.push(comoEsta(p.tenantId, antes));
      continue;
    }
    if (!antes?.aberto && !podeAbrir(antes, p.fuso, agora, DIAS_PARA_REABRIR)) continue;
    try {
      const diz = await area.aProposta(p, agora);
      if (diz) fora.push(situacaoDaProposta(p, diz));
    } catch (e) {
      logger.warn(`a proposta ${p.id} não foi lida para o aviso — ${semOsDados(e)}`);
      if (antes?.aberto) fora.push(comoEsta(p.tenantId, antes));
    }
  }
  return fora;
}

async function asVerbas(area: CampanhasParaAvisarService, so: readonly string[] | null, vistos: readonly VistoDaEmpresa[], agora: Date): Promise<Situacao[]> {
  const { verbas, naoLidas } = await area.asVerbas(so, agora);
  return [
    ...verbas.flatMap((v) => situacaoDaVerba(v, vistos, agora, DIAS_PARA_REABRIR) ?? []),
    ...comoEstavam(vistos, 'anuncio_verba', (v) => naoLidas.some((n) => n.tenantId === v.tenantId && (n.lojaId === null || n.lojaId === v.unidadeId))),
  ];
}
