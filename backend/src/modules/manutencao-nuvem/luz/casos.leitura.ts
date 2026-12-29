import { sql } from 'drizzle-orm';
import { feriadosDaLoja } from '../../../common/dia-util';
import { somarDias } from '../../../common/data';
import { type AparelhoLido, lerAparelhos } from '../../manutencao/manutencao-dados';
import { emMs, type Executor, instante, linhas, listaPg } from '../../manutencao/manutencao.comum';
import { type CasoNaConta, type MomentoDoCaso, momentoDoCaso, type Pausa, type PrazosDaLuz, prazosDaDistribuidora } from './prazos-da-distribuidora';
import type { RespostaDaQueda } from './queda.regras';

// O CASO DO APARELHO QUE QUEIMOU COM A LUZ (mig 641): a queda, o aparelho e os passos, na ordem em que foram anotados. O passo é só acréscimo:
// o que está errado se desfaz com outra linha. Do que vale saem os prazos e o momento, por uma conta só (`prazos-da-distribuidora.ts`).

export const TIPOS_DO_PASSO = [
  'pedido',
  'protocolo',
  'vistoria',
  'ninguem_veio',
  'conserto_antes',
  'pediram_papel',
  'entreguei_papel',
  'resposta',
  'pago',
  'ouvidoria',
  'aneel',
  'foto',
  'fim',
] as const;
export type TipoDoPasso = (typeof TIPOS_DO_PASSO)[number];

export interface PassoLido {
  id: string;
  ordem: number;
  casoId: string;
  tipo: TipoDoPasso | 'desfez';
  dia: string | null;
  /** "09:50". */
  hora: string | null;
  numero: string | null;
  como: string | null;
  valorCentavos: number | null;
  nota: string | null;
  fotoRef: string | null;
  desfazId: string | null;
  por: string | null;
  porNome: string | null;
  em: number;
}

export interface QuedaLida {
  id: string;
  lojaId: string;
  origem: 'servidor' | 'pessoa';
  caiuEm: number;
  voltouEm: number | null;
  peloCaixa: boolean;
  resposta: RespostaDaQueda | null;
  respondidaEm: number | null;
  respondidaPorNome: string | null;
  versao: number;
}

export interface CasoLido {
  id: string;
  lojaId: string;
  aparelhoId: string;
  oQueHouve: string;
  guardaComida: boolean;
  instalacao: string | null;
  comida: string[];
  versao: number;
  criadoEm: number;
  criadoPor: string | null;
  criadoPorNome: string | null;
  queda: QuedaLida;
  /** Todos, na ordem, com os que foram desfeitos. */
  passos: PassoLido[];
}

const texto = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** As quedas das lojas, da mais nova para a mais antiga. `perguntas` = só as do servidor que ninguém respondeu. `travar` segura as linhas (só com `ids`). */
export async function lerQuedas(
  ex: Executor,
  tenantId: string,
  lojas: readonly string[],
  so: { ids?: readonly string[]; desde?: number; perguntas?: boolean; travar?: boolean } = {},
): Promise<QuedaLida[]> {
  if (!lojas.length || so.ids?.length === 0) return [];
  return linhas(
    await ex.execute(sql`
      select q.id::text as id, q.unidade_id::text as "lojaId", q.origem, ${emMs(sql`q.caiu_em`)} as "caiuEm", ${emMs(sql`q.voltou_em`)} as "voltouEm", q.pelo_caixa as "peloCaixa", q.resposta,
             ${emMs(sql`q.respondida_em`)} as "respondidaEm", q.respondida_por_nome as "respondidaPorNome", q.versao
        from queda_de_luz q
       where q.tenant_id = ${tenantId}::uuid and q.unidade_id = any(${listaPg(lojas)}::uuid[])
         ${so.ids ? sql`and q.id = any(${listaPg(so.ids)}::uuid[])` : sql``}
         ${so.desde === undefined ? sql`` : sql`and coalesce(q.voltou_em, q.caiu_em) >= ${instante(so.desde)}`}
         ${so.perguntas ? sql`and q.origem = 'servidor' and q.resposta is null` : sql``}
       order by q.caiu_em desc, q.id ${so.travar ? sql`for update` : sql``}`),
  ).map((q) => ({
    id: String(q.id),
    lojaId: String(q.lojaId),
    origem: q.origem,
    caiuEm: Number(q.caiuEm),
    voltouEm: num(q.voltouEm),
    peloCaixa: q.peloCaixa === true,
    resposta: q.resposta ?? null,
    respondidaEm: num(q.respondidaEm),
    respondidaPorNome: texto(q.respondidaPorNome),
    versao: Number(q.versao),
  }));
}

/** Os casos das lojas, do mais novo para o mais antigo, com os passos. `travar` segura a linha do caso até o fim da transação (só com `id`). */
export async function lerCasos(
  ex: Executor,
  tenantId: string,
  lojas: readonly string[],
  so: { id?: string; aparelhos?: readonly string[]; quedas?: readonly string[]; travar?: boolean } = {},
): Promise<CasoLido[]> {
  if (!lojas.length || so.aparelhos?.length === 0 || so.quedas?.length === 0) return [];
  if (so.travar && so.id) await ex.execute(sql`select 1 from caso_de_luz where id = ${so.id}::uuid and tenant_id = ${tenantId}::uuid for update`);
  const lidos = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.unidade_id::text as "lojaId", c.queda_id::text as "quedaId", c.aparelho_id::text as "aparelhoId", c.o_que_houve as "oQueHouve", c.guarda_comida as "guardaComida",
             c.instalacao, c.comida::text[] as comida, c.versao, ${emMs(sql`c.criado_em`)} as "criadoEm", c.criado_por::text as "criadoPor", c.criado_por_nome as "criadoPorNome"
        from caso_de_luz c
       where c.tenant_id = ${tenantId}::uuid and c.unidade_id = any(${listaPg(lojas)}::uuid[])
         ${so.id ? sql`and c.id = ${so.id}::uuid` : sql``} ${so.aparelhos ? sql`and c.aparelho_id = any(${listaPg(so.aparelhos)}::uuid[])` : sql``}
         ${so.quedas ? sql`and c.queda_id = any(${listaPg(so.quedas)}::uuid[])` : sql``}
       order by c.criado_em desc, c.id`),
  );
  if (!lidos.length) return [];
  const quedas = new Map((await lerQuedas(ex, tenantId, lojas, { ids: [...new Set(lidos.map((c) => String(c.quedaId)))] })).map((q) => [q.id, q]));
  const passos = linhas(
    await ex.execute(sql`
      select p.id::text as id, p.ordem::text as ordem, p.caso_id::text as "casoId", p.tipo, p.dia::text as dia, to_char(p.hora, 'HH24:MI') as hora, p.numero, p.como,
             p.valor_centavos::text as "valorCentavos", p.nota, p.foto_ref as "fotoRef", p.desfaz_id::text as "desfazId", p.por::text as por, p.por_nome as "porNome", ${emMs(sql`p.criado_em`)} as em
        from caso_de_luz_passo p
       where p.tenant_id = ${tenantId}::uuid and p.caso_id = any(${listaPg(lidos.map((c) => String(c.id)))}::uuid[])
       order by p.ordem`),
  ).map(
    (p): PassoLido => ({
      id: String(p.id),
      ordem: Number(p.ordem),
      casoId: String(p.casoId),
      tipo: p.tipo,
      dia: texto(p.dia),
      hora: texto(p.hora),
      numero: texto(p.numero),
      como: texto(p.como),
      valorCentavos: num(p.valorCentavos),
      nota: texto(p.nota),
      fotoRef: texto(p.fotoRef),
      desfazId: texto(p.desfazId),
      por: texto(p.por),
      porNome: texto(p.porNome),
      em: Number(p.em),
    }),
  );
  return lidos.map((c) => ({
    id: String(c.id),
    lojaId: String(c.lojaId),
    aparelhoId: String(c.aparelhoId),
    oQueHouve: String(c.oQueHouve),
    guardaComida: c.guardaComida === true,
    instalacao: texto(c.instalacao),
    comida: ((c.comida ?? []) as unknown[]).map(String),
    versao: Number(c.versao),
    criadoEm: Number(c.criadoEm),
    criadoPor: texto(c.criadoPor),
    criadoPorNome: texto(c.criadoPorNome),
    queda: quedas.get(String(c.quedaId))!,
    passos: passos.filter((p) => p.casoId === c.id),
  }));
}

/** Os aparelhos dos casos, onde quer que estejam agora: o caso fica na loja da queda, mesmo quando o aparelho muda de loja. */
export async function lerAparelhosDosCasos(ex: Executor, tenantId: string, ids: readonly string[]): Promise<Map<string, AparelhoLido>> {
  if (!ids.length) return new Map();
  const donas = linhas(await ex.execute(sql`select distinct unidade_id::text as id from aparelho where tenant_id = ${tenantId}::uuid and id = any(${listaPg(ids)}::uuid[])`)).map((l) => String(l.id));
  const lidos = await lerAparelhos(ex, tenantId, donas);
  return new Map(lidos.filter((a) => ids.includes(a.id)).map((a) => [a.id, a]));
}

/** O caso que ainda corre, de cada aparelho: o mais novo sem o fim anotado. */
export async function lerCasosAbertos(ex: Executor, tenantId: string, aparelhos: readonly string[]): Promise<Map<string, string>> {
  if (!aparelhos.length) return new Map();
  const abertos = linhas(
    await ex.execute(sql`
      select distinct on (c.aparelho_id) c.aparelho_id::text as aparelho, c.id::text as id
        from caso_de_luz c
       where c.tenant_id = ${tenantId}::uuid and c.aparelho_id = any(${listaPg(aparelhos)}::uuid[])
         and not exists (select 1 from caso_de_luz_passo p
                          where p.caso_id = c.id and p.tipo in ('fim', 'pago') and not exists (select 1 from caso_de_luz_passo d where d.desfaz_id = p.id))
       order by c.aparelho_id, c.criado_em desc, c.id`),
  );
  return new Map(abertos.map((c) => [String(c.aparelho), String(c.id)]));
}

// ───────────────────────────────────────────── o que os passos dizem ─────────────────────────

/** Os que valem, na ordem: nenhum outro os desfez. */
export function passosQueValem(passos: readonly PassoLido[]): PassoLido[] {
  const desfeitos = new Set(passos.flatMap((p) => (p.desfazId ? [p.desfazId] : [])));
  return passos.filter((p) => p.tipo !== 'desfez' && !desfeitos.has(p.id));
}

export interface EstadoDoCaso {
  valem: PassoLido[];
  /** O último que vale de cada tipo. */
  ultimo: (tipo: TipoDoPasso) => PassoLido | null;
  protocolo: string | null;
  conta: CasoNaConta & { fim: string | null };
  prazos: PrazosDaLuz;
  momento: MomentoDoCaso;
}

/** O papel da loja que faltou: do pedido deles até a entrega. O segundo pedido, com o primeiro ainda aberto, não abre outra pausa. */
function pausasDe(valem: readonly PassoLido[]): Pausa[] {
  const pausas: Pausa[] = [];
  for (const p of valem) {
    const aberta = pausas.find((x) => x.ate === null);
    if (p.tipo === 'pediram_papel' && !aberta) pausas.push({ de: p.dia!, ate: null });
    if (p.tipo === 'entreguei_papel' && aberta) aberta.ate = p.dia! < aberta.de ? aberta.de : p.dia!;
  }
  return pausas;
}

/** O caso visto no dia `hoje` da loja: a mesma conta na tela, na lista, no aviso, no texto pronto e no Mister. */
export function estadoDoCaso(c: Pick<CasoLido, 'passos' | 'guardaComida' | 'queda'>, relogio: { dia: (ms: number) => string }, hoje: string, feriadosDaCidade: readonly string[]): EstadoDoCaso {
  const valem = passosQueValem(c.passos);
  const ultimo = (tipo: TipoDoPasso): PassoLido | null => valem.filter((p) => p.tipo === tipo).pop() ?? null;
  const resposta = ultimo('resposta');
  const conta = {
    caiu: relogio.dia(c.queda.caiuEm),
    guardaComida: c.guardaComida,
    pedido: ultimo('pedido')?.dia ?? null,
    vistoria: ultimo('vistoria')?.dia ?? null,
    resposta: resposta ? { dia: resposta.dia!, disse: resposta.como as 'sim' | 'nao' } : null,
    pago: ultimo('pago')?.dia ?? null,
    pausas: pausasDe(valem),
    fim: ultimo('fim')?.dia ?? null,
  };
  const prazos = prazosDaDistribuidora(conta, hoje, feriadosDaCidade);
  return { valem, ultimo, protocolo: ultimo('protocolo')?.numero ?? ultimo('pedido')?.numero ?? null, conta, prazos, momento: momentoDoCaso(conta, prazos, hoje) };
}

/** Os feriados que a loja marcou, do dia da queda até onde os prazos chegam: uma leitura por loja. */
export async function feriadosDoCaso(ex: Executor, tenantId: string, lojaId: string, hoje: string, desde: string): Promise<string[]> {
  return feriadosDaLoja(ex, tenantId, lojaId, desde, somarDias(hoje, 200));
}
