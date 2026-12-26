import { sql } from 'drizzle-orm';
import { linhas, type Executor } from './dados.comum';
import { FOLGA_PADRAO, folgaValida } from './dados.regras';
import type { POR_ONDE_PEDEM } from './dto/dados-da-loja.dto';

// OS AJUSTES que valem agora, um por empresa (mig 624). A lista, a gaveta, o cardápio, a página de vagas e o aviso leem por aqui.

export type PorOndePedem = (typeof POR_ONDE_PEDEM)[number];
export interface OsAjustes {
  /** Por onde as pessoas pedem: aparece no cardápio e na página de vagas. */
  porOnde: PorOndePedem;
  /** Oferecer primeiro o cardápio, onde o cliente apaga sozinho (CD-3). */
  oferecerCardapio: boolean;
  /** Dias de folga antes do último (CD-5). */
  folgaDias: number;
}
export const DE_FABRICA: OsAjustes = { porOnde: 'whatsapp', oferecerCardapio: true, folgaDias: FOLGA_PADRAO };

export interface AjustesLidos extends OsAjustes {
  versao: number;
  /** Quem mexeu por último, e quando; ninguém ainda, `null`. */
  quem: string | null;
  em: Date | null;
}

/** Sem a linha, os de fábrica. Ela nasce com o primeiro pedido (o contador do número): sem ninguém ter mexido, a versão é a mesma, 1. */
export async function lerAjustes(ex: Executor, tenantId: string): Promise<AjustesLidos> {
  const [l] = linhas(
    await ex.execute(sql`select por_onde, oferecer_cardapio, folga_dias, versao, quem_id is not null as mexeram, quem_nome, updated_at from dados_ajuste where tenant_id = ${tenantId}::uuid`),
  );
  if (!l) return { ...DE_FABRICA, versao: 1, quem: null, em: null };
  return {
    porOnde: l.por_onde, oferecerCardapio: l.oferecer_cardapio === true, folgaDias: folgaValida(l.folga_dias), versao: Number(l.versao),
    quem: l.mexeram ? (l.quem_nome ?? null) : null, em: l.mexeram ? new Date(l.updated_at) : null,
  };
}
