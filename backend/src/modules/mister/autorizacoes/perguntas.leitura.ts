import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { hojeISO, horaNoFuso, somarDias } from '../../../common/data';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { porEmpresaComLimite } from '../../integracoes/ifood/ifood.poller';
import { recadoDaNota } from '../../notas-compra/conferencia-da-nota';
import { comoEsta } from '../mister-avisos-fiscal';
import { naHoraDeAvisar } from '../mister-avisos-saude';
import type { Situacao } from '../mister-avisos.regras';
import type { VistoDaEmpresa } from '../mister-fiscal-avisos.service';
import { estaQuieto, lerQuieto, type Quieto } from '../mister-silencio';
import { pessoaVale } from '../mister-vinculo.service';
import { lerAjustes, type AjustesDasAutorizacoes } from './ajustes';
import { type TipoDasAutorizacoes } from './aviso';
import { comoAntes } from './boleto';
import { CHAMAM_SEMPRE_DE_FORA } from '../../entregador-de-fora/para-a-frase';
import { CATALOGO, type Tipo } from './catalogo';
import { hojeNa, horaNa, linhas, listaPg, lojasDaEmpresa, semOsDados, semTabela, type Loja } from './comum';
import { DIAS_DO_HISTORICO, diasEntre, estaViva, ocupa } from './contas';
import { planosPorPedir } from './fatos';
import { lerAutorizacoes, lerUsos, lojasDela, type Autorizacao } from './leitura';
import { tipoNoAr } from './ligacao';
import { ofertasPara, pedidosAbertos } from './oferta';
import { textoDaFraseDoBoleto, textoDaOferta, textoDaPergunta, textoDaVespera, textoDoFim, textoDoPedido, textoDoRecado } from './perguntas.textos';
import { oQueImita, TALVEZ_IMITE } from './recado';
import { chaveDaVespera, lerVesperas, naVespera, semVespera, vesperaDe } from './vespera';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER PERGUNTA OU CONTA SOBRE AS AUTORIZAÇÕES (AG12, fase SQ3), lido a cada volta dos avisos: a véspera, a que acaba logo, o pedido do
// gerente, a oferta e o recado que imita um registro. Só leitura, uma empresa por vez; a que não deu para ler fica com os avisos como estão.
//
//  • A OFERTA (SQ-6) sai uma por semana, a quem aprovou aquelas vezes, longe do movimento da loja e do horário de ficar quieto da pessoa. A que
//    ninguém respondeu conta como "agora não".
//  • De madrugada nada abre. O que já está aberto continua.

const logger = new Logger('MisterAvisos');
const EMPRESAS_EM_PARALELO = 3;
export const DIAS_ENTRE_OFERTAS = 7;
/** O pedido do gerente e a oferta deixam de ser aviso depois disto; a tela continua mostrando. */
const DIAS_ESPERANDO = 7;
/** A frase do boleto: o segundo aviso, perto do fim dos 30 dias. Perto dele, nenhuma outra oferta toma o lugar. */
const DIAS_DO_FIM_DO_BOLETO = 5;
const DIAS_DO_RECADO = 2;
/** Fora do movimento de almoço e de jantar. */
const HORAS_DE_OFERECER: ReadonlyArray<readonly [string, string]> = [['09:30', '11:00'], ['14:30', '17:30']];
export const horaDeOferecer = (hora: string): boolean => HORAS_DE_OFERECER.some(([das, as]) => hora >= das && hora < as);

type Visto = VistoDaEmpresa;
interface Pessoa {
  id: string;
  /** A loja do cadastro; nula = todas. */
  loja: string | null;
  quieto: Quieto | null;
}
interface Empresa {
  tenantId: string;
  lojas: Loja[];
  ajustes: AjustesDasAutorizacoes;
  autorizacoes: Autorizacao[];
  vivas: Autorizacao[];
  vistos: Visto[];
  agora: Date;
}

/** Os avisos destes tipos. O da oferta conta para sempre: é por ele que se sabe o que já foi oferecido. */
async function lerVistos(db: DrizzleDB, soEmpresas?: readonly string[]): Promise<Visto[]> {
  return linhas(
    await db.execute(sql`
      select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, situacao = 'aberto' as aberto, titulo, detalhe, coalesce(dados, '{}'::jsonb) as dados,
             to_char(aberto_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "abertoEm"
        from mister_aviso
       where tipo in ('autorizacao_vespera', 'autorizacao_acabando', 'autorizacao_pedido', 'autorizacao_oferta', 'autorizacao_recado')
         and (situacao = 'aberto' or tipo = 'autorizacao_oferta' or aberto_em > now() - interval '120 days')
         ${soEmpresas ? sql`and tenant_id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
       order by aberto_em desc, id`),
  ) as Visto[];
}

/** Só as empresas que têm do que falar: uma autorização viva, um pedido ou uma frase esperando, ou alguém que aprova sempre a mesma coisa. */
async function empresasQueContam(db: DrizzleDB, soEmpresas?: readonly string[]): Promise<{ tenantId: string }[]> {
  const so = (t: string) => (soEmpresas ? sql`and ${sql.raw(t)}.tenant_id = any(${listaPg(soEmpresas)}::uuid[])` : sql``);
  return linhas(
    await db.execute(sql`
      select x.tenant_id::text as "tenantId" from (
        select a.tenant_id from mister_autorizacao a where a.fim is null and a.ate >= ${somarDias(hojeISO(), -2)}::date ${so('a')}
        union
        select o.tenant_id from mister_autorizacao_oferta o where o.situacao = 'aberta' ${so('o')}
        union
        select v.tenant_id from mister_vinculo v
         where v.ligado_em is not null ${so('v')}
           and (select count(*) from mister_proposta p
                 where p.tenant_id = v.tenant_id and p.criada_em > now() - interval '91 days' and p.autorizada_por = v.colaborador_id and p.situacao = 'feita'
                   and p.procedimento in ('consultar_nota', 'reiniciar_impressao', 'imprimir_teste', 'aplicativo_arrumar')) >= 5
        ${tipoNoAr('de_fora') ? sql`union select d.tenant_id from (${CHAMAM_SEMPRE_DE_FORA(5, 91)}) d where true ${so('d')}` : sql``}) x
        join empresa e on e.id = x.tenant_id and e.deleted_at is null
       order by x.tenant_id`),
  );
}

export async function situacoesDasPerguntas(db: DrizzleDB, soEmpresas: readonly string[] | undefined, agora: Date): Promise<Situacao[]> {
  if (soEmpresas && !soEmpresas.length) return [];
  const vistos = await lerVistos(db, soEmpresas);
  const fora: Situacao[] = [];
  await porEmpresaComLimite(await empresasQueContam(db, soEmpresas), EMPRESAS_EM_PARALELO, async ({ tenantId }) => {
    const dela = vistos.filter((v) => v.tenantId === tenantId);
    try {
      fora.push(...(await daEmpresa(db, tenantId, dela, agora)));
    } catch (e) {
      if (!semTabela(e)) logger.warn(`as autorizações de uma empresa não foram lidas para os avisos: ${semOsDados(e)}`);
      fora.push(...dela.filter((v) => v.aberto).map((v) => comoEsta(tenantId, v)));
    }
  });
  return fora;
}

async function daEmpresa(db: DrizzleDB, tenantId: string, vistos: Visto[], agora: Date): Promise<Situacao[]> {
  const lojas = await lojasDaEmpresa(db, tenantId);
  if (!lojas.length) return [];
  const [ajustes, autorizacoes] = [await lerAjustes(db, tenantId), await lerAutorizacoes(db, tenantId, lojas, agora)];
  const e: Empresa = { tenantId, lojas, ajustes, autorizacoes, vivas: autorizacoes.filter((a) => a.ultima && estaViva(a.situacao)), vistos, agora };
  return [...(await asVesperas(db, e)), ...(await asQueAcabam(db, e)), ...(await osPedidos(db, e)), ...(await asOfertas(db, e)), ...(await osRecados(db, e))];
}

const sit = (e: Empresa, tipo: TipoDasAutorizacoes, chave: string, unidadeId: string | null, t: { titulo: string; detalhe: string }, dados: Record<string, unknown>): Situacao => ({
  tenantId: e.tenantId, unidadeId, tipo, chave, ...t, dados: { marco: chave, soPresidente: true, semResolvido: true, ...dados },
});
const oVisto = (e: Empresa, tipo: TipoDasAutorizacoes, chave: string): Visto | undefined => e.vistos.find((v) => v.tipo === tipo && v.chave === chave);
/** Ela já disse "está certo", "deixar acabar", "depois"? */
const ciente = (v: Visto | undefined, quem: unknown): boolean => Array.isArray((v?.dados as any)?.cientes) && (v!.dados as any).cientes.includes(quem);
const idadeEmDias = (v: Visto, agora: Date): number => (agora.getTime() - new Date(v.abertoEm).getTime()) / 864e5;
/** Abre de manhã até o começo da noite; aberto, continua. */
const podeAbrir = (v: Visto | undefined, loja: Pick<Loja, 'fuso'> | undefined, agora: Date): boolean => v?.aberto === true || naHoraDeAvisar(agora, loja?.fuso ?? null);

// ─── a véspera ───────────────────────────────────────────────────────────────

async function asVesperas(db: DrizzleDB, e: Empresa): Promise<Situacao[]> {
  const fora: Situacao[] = [];
  const vivas = e.vivas.filter((a) => CATALOGO[a.tipo].avisaAntes && tipoNoAr(a.tipo));
  if (!vivas.length || (await semVespera(db, e.tenantId))) return fora;
  for (const a of vivas) {
    const fatos = await planosPorPedir(db, e.tenantId, lojasDela(a), e.agora);
    if (!fatos.length) continue;
    const jaForam = new Set(
      linhas(await db.execute(sql`select fato from mister_autorizacao_uso where tenant_id = ${e.tenantId}::uuid and tipo = ${a.tipo} and fato = any(${listaPg(fatos.map((f) => f.chave))}::text[])`)).map((l) => l.fato),
    );
    const gravadas = await lerVesperas(db, e.tenantId, fatos);
    for (const f of fatos.filter((x) => !jaForam.has(x.chave))) {
      const loja = e.lojas.find((l) => l.id === f.unidadeId)!;
      const chave = chaveDaVespera(f);
      const g = gravadas.get(chave);
      const v = vesperaDe(f, loja, a.assinadaPor, g, e.agora);
      const deDia = naHoraDeAvisar(e.agora, loja.fuso);
      if (!g?.aberto && (!deDia || !naVespera(v, loja, e.ajustes.avisarAntes, e.agora))) continue;
      const hoje = hojeNa(loja, e.agora);
      const em = new Date(v.combinado);
      const p = { acaba: String(f.dados.ultimoDia), dia: hojeNa(loja, em), hora: horaNa(loja, em), assinada: a.de, hoje, loja: e.lojas.length > 1 ? loja : null };
      fora.push(
        sit(e, 'autorizacao_vespera', chave, loja.id, v.fase === 'pergunta' ? textoDaPergunta(p) : textoDaVespera(p), {
          marco: marcoDaVespera(v.fase, a.assinadaPor, g, hoje, deDia), para: a.assinadaPor, autorizacaoId: a.id, fato: f.chave, combinado: v.combinado, fase: v.fase,
        }),
      );
    }
  }
  return fora;
}
/** A pergunta que não chegou tenta de novo uma vez por dia, de dia, até chegar. */
function marcoDaVespera(fase: 'avisa' | 'pergunta', quem: string, g: { dados: any; entregas: any[] } | undefined, hoje: string, deDia: boolean): string {
  if (fase === 'avisa') return `avisa:${quem}`;
  const antes = g?.dados.para === quem ? String(g.dados.marco ?? '') : '';
  const chegou = (g?.entregas ?? []).some((x) => x.ok === true && x.colaboradorId === quem);
  return antes.startsWith('pergunta:') && (chegou || !deDia) ? antes : deDia || !antes ? `pergunta:${quem}:${hoje}` : antes;
}

// ─── a que acaba logo ────────────────────────────────────────────────────────

async function asQueAcabam(db: DrizzleDB, e: Empresa): Promise<Situacao[]> {
  const delas = e.vivas.filter((a) => a.situacao === 'acaba').flatMap((a) => {
    const chave = `acabando:${a.id}`;
    const v = oVisto(e, 'autorizacao_acabando', chave);
    return ciente(v, a.assinadaPor) || !podeAbrir(v, lojasDela(a)[0], e.agora) ? [] : [{ a, chave }];
  });
  if (!delas.length) return [];
  const usos = await lerUsos(db, e.tenantId, delas.map((x) => x.a.raizId), hojeNa(e.lojas[0], e.agora));
  return delas.map(({ a, chave }) => {
    const lojas = lojasDela(a);
    const hoje = hojeNa(lojas[0], e.agora);
    const usadas = usos.filter((u) => u.raizId === a.raizId && ocupa(u.situacao) && diasEntre(u.dia, hoje) < DIAS_DO_HISTORICO).length;
    return sit(e, 'autorizacao_acabando', chave, lojas.length === 1 ? lojas[0].id : null, textoDoFim({ tipo: a.tipo, lojas, ate: a.ate, usadas }, hoje), { para: a.assinadaPor, autorizacaoId: a.id });
  });
}

// ─── o pedido do gerente ─────────────────────────────────────────────────────

async function osPedidos(db: DrizzleDB, e: Empresa): Promise<Situacao[]> {
  return (await pedidosAbertos(db, e.tenantId, e.lojas)).flatMap((p) => {
    const chave = `pedido:${p.id}`;
    if (!tipoNoAr(p.tipo) || diasEntre(hojeNa(p.loja, new Date(p.em)), hojeNa(p.loja, e.agora)) >= DIAS_ESPERANDO || !podeAbrir(oVisto(e, 'autorizacao_pedido', chave), p.loja, e.agora)) return [];
    return [sit(e, 'autorizacao_pedido', chave, p.loja.id, textoDoPedido(p), { pedidoId: p.id, tipo: p.tipo, loja: p.loja.id })];
  });
}

// ─── a oferta ────────────────────────────────────────────────────────────────

/** Os presidentes com o WhatsApp ligado ao Mister, e o horário de ficar quieto de cada um. */
async function osPresidentes(db: DrizzleDB, tenantId: string): Promise<Pessoa[]> {
  return linhas(
    await db.execute(sql`
      select c.id::text as id, c.unidade_id::text as loja, q.quieto_das as das, q.quieto_as as "as"
        from mister_vinculo g
        join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
        join empresa emp on emp.id = g.tenant_id
        left join funcao f on f.id = c.funcao_id left join perfil_acesso p on p.id = c.perfil_acesso_id
        left join mister_preferencia q on q.tenant_id = g.tenant_id and q.colaborador_id = g.colaborador_id
       where g.tenant_id = ${tenantId}::uuid and g.ligado_em is not null and g.telefone is not null and g.pausado_em is null and ${pessoaVale()} and coalesce(p.nivel, f.categoria::text) = 'presidente'
       order by c.nome, c.id`),
  ).map((l) => ({ id: l.id, loja: l.loja ?? null, quieto: lerQuieto(l.das, l.as) }));
}

async function asOfertas(db: DrizzleDB, e: Empresa): Promise<Situacao[]> {
  const fora: Situacao[] = [];
  const ofertas = e.vistos.filter((v) => v.tipo === 'autorizacao_oferta');
  const antes = tipoNoAr('boleto') ? await comoAntes(db, e.tenantId, e.lojas[0], e.agora) : null;
  const respondidas = linhas(
    await db.execute(sql`
      select tipo, unidade_id::text as loja, to_char(max(respondida_em) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em from mister_autorizacao_oferta
       where tenant_id = ${e.tenantId}::uuid and de = 'mister' and respondida_em is not null group by tipo, unidade_id`),
  );
  // As abertas continuam até a resposta, ou por uma semana. A frase é a que a pessoa leu: o texto não muda sozinho.
  for (const v of ofertas.filter((x) => x.aberto)) {
    const d = v.dados as any;
    const respondeu = respondidas.some((r) => r.tipo === d.tipo && (r.loja ?? null) === (d.loja ?? null) && r.em > v.abertoEm);
    const jaVale = e.vivas.some((a) => a.tipo === d.tipo && (!d.loja || lojasDela(a).some((l) => l.id === d.loja)));
    const doBoleto = d.tipo === 'boleto';
    if (idadeEmDias(v, e.agora) >= DIAS_ESPERANDO || respondeu || jaVale || !tipoNoAr(d.tipo) || (doBoleto ? !(antes?.esperando && antes.vale) : !e.ajustes.oferecer)) continue;
    fora.push(comoEsta(e.tenantId, v));
  }

  const hora = horaNoFuso(e.agora);
  const faltam = antes?.esperando && antes.vale ? diasEntre(hojeNa(e.lojas[0], e.agora), antes.ate) : null;
  if (!e.ajustes.oferecer && faltam === null) return fora;
  const livres = (await osPresidentes(db, e.tenantId)).filter(
    (p) => !estaQuieto(p.quieto, hora) && !ofertas.some((v) => (v.dados as any).para === p.id && idadeEmDias(v, e.agora) < DIAS_ENTRE_OFERTAS),
  );
  if (!livres.length) return fora;
  const doBoleto = faltam === null ? null : await quemMandaBoletos(db, e, livres);

  for (const p of livres) {
    const dele = p.loja ? e.lojas.filter((l) => l.id === p.loja) : e.lojas;
    if (!dele.length || !horaDeOferecer(horaNa(dele[0], e.agora))) continue;
    if (faltam !== null && p.id === doBoleto) {
      const qual = faltam <= DIAS_DO_FIM_DO_BOLETO ? 'fim' : 'comeco';
      const chave = `oferta:boleto:${p.id}:${qual}`;
      const ate = antes!.ate;
      if (!ofertas.some((v) => v.chave === chave)) {
        fora.push(sit(e, 'autorizacao_oferta', chave, null, textoDaFraseDoBoleto(ate, hojeNa(e.lojas[0], e.agora), qual === 'fim'), { para: p.id, tipo: 'boleto', loja: null }));
        continue;
      }
      // Uma oferta por semana: perto do fim do prazo do boleto, a vez é dele.
      if (faltam <= DIAS_DO_FIM_DO_BOLETO + DIAS_ENTRE_OFERTAS) continue;
    }
    if (!e.ajustes.oferecer) continue;
    const jaOfereceu = (tipo: Tipo, loja: string) =>
      ofertas.some((v) => (v.dados as any).para === p.id && (v.dados as any).tipo === tipo && (v.dados as any).loja === loja && (e.ajustes.agoraNao === 0 || idadeEmDias(v, e.agora) < e.ajustes.agoraNao));
    const [o] = (await ofertasPara(db, e.tenantId, p.id, dele, e.autorizacoes, e.ajustes, e.agora)).filter((x) => !jaOfereceu(x.tipo, x.loja.id) && horaDeOferecer(horaNa(x.loja, e.agora)));
    if (!o || fora.some((s) => s.tipo === 'autorizacao_oferta' && (s.dados as any).tipo === o.tipo && (s.dados as any).loja === o.loja.id)) continue;
    fora.push(
      sit(e, 'autorizacao_oferta', `oferta:${o.tipo}:${o.loja.id}:${p.id}:${hojeNa(o.loja, e.agora)}`, o.loja.id, textoDaOferta(o.tipo, o.loja, o.respostas.length), { para: p.id, tipo: o.tipo, loja: o.loja.id }),
    );
  }
  return fora;
}
/** De quem é a frase do boleto: do presidente que mandou o último que entrou sozinho. */
async function quemMandaBoletos(db: DrizzleDB, e: Empresa, pessoas: readonly Pessoa[]): Promise<string | null> {
  const [l] = linhas(
    await db.execute(sql`
      select d.colaborador_id::text as quem from mister_documento d
       where d.tenant_id = ${e.tenantId}::uuid and d.tipo = 'boleto' and d.motivo = 'sozinho' and d.titulo_id is not null and d.criado_em > now() - interval '91 days'
         and d.colaborador_id = any(${listaPg(pessoas.map((p) => p.id))}::uuid[])
       order by d.criado_em desc, d.id limit 1`),
  );
  return l?.quem ?? pessoas[0]?.id ?? null;
}

// ─── o recado da nota que imita um registro ──────────────────────────────────

/** O que já se leu de cada nota: o recado não muda. */
const LIDAS = new Map<string, { emitente: string | null; recado: string } | null>();
const LIDAS_MAX = 5_000;

async function osRecados(db: DrizzleDB, e: Empresa): Promise<Situacao[]> {
  if (!e.vivas.length) return [];
  const notas = linhas(
    await db.execute(sql`
      select n.id::text as id, n.unidade_id::text as loja from nota_compra n
       where n.tenant_id = ${e.tenantId}::uuid and n.forma = 'completa' and n.criado_em > ${e.agora.toISOString()}::timestamptz - make_interval(days => ${DIAS_DO_RECADO}::int)
       order by n.criado_em, n.id limit 500`).catch((err: unknown) => {
      if (semTabela(err)) return { rows: [] };
      throw err;
    }),
  ) as { id: string; loja: string }[];
  const novas = notas.filter((n) => !LIDAS.has(n.id));
  if (novas.length) {
    if (LIDAS.size > LIDAS_MAX) LIDAS.clear();
    const abertas = new Map(
      linhas(
        await db.execute(sql`
          select id::text as id, emitente_nome as emitente, xml_completo as xml from nota_compra
           where tenant_id = ${e.tenantId}::uuid and id = any(${listaPg(novas.map((n) => n.id))}::uuid[]) and xml_completo ~* ${TALVEZ_IMITE}`),
      ).map((l) => [l.id, l]),
    );
    for (const n of novas) {
      const a = abertas.get(n.id);
      const recado = a ? recadoDaNota(String(a.xml)) : null;
      LIDAS.set(n.id, recado ? { emitente: a!.emitente ?? null, recado } : null);
    }
  }
  const fora: Situacao[] = [];
  for (const n of notas) {
    const lida = LIDAS.get(n.id);
    const loja = e.lojas.find((l) => l.id === n.loja);
    const ali = lida && loja ? e.vivas.filter((a) => lojasDela(a).some((l) => l.id === loja.id)) : [];
    const tipo = ali.length ? oQueImita(lida!.recado, ali.map((a) => a.tipo)) : null;
    if (!tipo) continue;
    const para = ali.find((a) => a.tipo === tipo)!.assinadaPor;
    const chave = `recado:${n.id}`;
    const v = oVisto(e, 'autorizacao_recado', chave);
    if (ciente(v, para) || !podeAbrir(v, loja, e.agora)) continue;
    fora.push(sit(e, 'autorizacao_recado', chave, loja!.id, textoDoRecado(tipo, lida!.emitente, lida!.recado), { para, tipo, notaId: n.id }));
  }
  return fora;
}
