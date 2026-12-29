import { sql } from 'drizzle-orm';
import { limiteDoDia, minuscula, temDeFicar } from '../cozinha/cozinha-contas';
import { lerAjustes as lerAjustesDaCozinha, lerAparelhos, lerRotinas } from '../cozinha/cozinha-dados';
import { numeroQueValeOuVem } from '../cozinha/regras-da-cozinha';
import { lerServicos } from '../manutencao/manutencao-dados';
import { cadaDito } from '../manutencao/manutencao-textos';
import { mesesDoExame as mesesDaFuncao } from '../saude-trabalho/contas-da-saude';
import { lerAjustes as lerAjustesDaSaude, lerOQuePede } from '../saude-trabalho/saude-trabalho.leitura';
import { emMs, linhas, listaPg, versaoDoQueViu, type Executor } from './alimentos.comum';
import type { EquipeDaLoja } from './equipe.leitura';
import {
  DA_REGRA, ehPeca, mesmoTexto, nomeDaPeca, perguntasAbertas, perguntasDe, rascunhoDe, regraEscrita, textoGuardado, type DadosDaLoja, type Peca, type Pergunta, type RegraEscrita, type Respostas,
  type Secao, type SituacaoDaPeca,
} from './procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MANUAL E OS PROCEDIMENTOS DE UMA LOJA COMO ESTÃO AGORA (fase S3): o que a loja respondeu, o texto (o pronto, que sai do código com os
// dados dela, ou o que ela mudou à mão), a última versão assinada e quem já leu.
//
// A VERSÃO ASSINADA CONTINUA VALENDO enquanto a nova é rascunho. Ela só deixa de contar quando a regra muda (a nacional para a de São
// Paulo): o texto velho não diz o que a nova pede. O texto mudado à mão também é de uma regra: na outra, volta o pronto.

// ─── O que o Regem já sabe da loja ───────────────────────────────────────────

/** Os serviços que têm procedimento próprio não se repetem no da manutenção. */
const DE_OUTRO_PROCEDIMENTO = new Set(['caixa_dagua', 'pragas']);
const alfabetica = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

export async function lerDadosDaLoja(ex: Executor, tenantId: string, e: EquipeDaLoja, agora: Date): Promise<DadosDaLoja> {
  const { loja, uf, hoje } = e;
  // A faixa escrita é a da regra que vai valer: quem assina hoje, treze dias antes, assina o texto que serve.
  const dia = numeroQueValeOuVem('procedimentos', uf, hoje)?.comeca?.dia ?? hoje;
  const rotinas = await lerRotinas(ex, tenantId, loja.id, agora.getTime());
  const equipamentos = (await lerAparelhos(ex, tenantId, loja.id))
    .filter((a) => a.emUso)
    .map((a) => {
      const r = rotinas.filter((x) => x.aparelhoId === a.id).pop();
      return { nome: a.nome, faixa: temDeFicar(a.tipo, limiteDoDia(a.tipo, uf, dia, r?.limite ?? null)), horas: r?.horas ?? [] };
    });
  const manutencao = (await lerServicos(ex, tenantId, [loja.id]))
    .filter((s) => !DE_OUTRO_PROCEDIMENTO.has(s.papelTipo ?? ''))
    .map((s) => `${s.nome}: ${minuscula(s.que)}${s.prazo || s.quandoEncher ? `, ${minuscula(cadaDito(s))}` : ''}`)
    .sort(alfabetica.compare);
  const papeis = linhas(
    await ex.execute(sql`
      select distinct on (p.tipo) p.tipo, nullif(btrim(p.orgao), '') as quem from vencimento_papel p
       where p.tenant_id = ${tenantId}::uuid and p.unidade_id = ${loja.id}::uuid and p.tipo in ('caixa_dagua', 'pragas') and p.situacao = 'guardado'
         and p.apagado_em is null and p.substituido_em is null and p.encerrado_em is null
         and not exists (select 1 from vencimento_ficha x where x.papel_id = p.id and x.suspeito)
       order by p.tipo, p.vence_em desc nulls last, p.id`),
  );
  const quemFez = (tipo: string): string | null => papeis.find((p) => p.tipo === tipo)?.quem ?? null;
  const daCozinha = mesesDaFuncao('cozinha', { ajuste: await lerAjustesDaSaude(ex, tenantId), pede: await lerOQuePede(ex, tenantId) });
  return {
    loja: loja.nome, uf, hoje, responde: e.pessoas.find((p) => p.responde)?.nome ?? null, equipamentos, manutencao, agua: quemFez('caixa_dagua'), pragas: quemFez('pragas'),
    repetir: e.ajustes.repetir, mesesDoExame: Math.min(daCozinha, e.regra.exame?.valor ?? daCozinha), guardarDias: (await lerAjustesDaCozinha(ex, tenantId, loja.id)).guardarDias,
  };
}

// ─── Cada peça ───────────────────────────────────────────────────────────────

export interface Assinatura {
  versao: number;
  regra: RegraEscrita;
  texto: Secao[];
  /** O dia em que passou a valer. */
  valeDesde: string;
  documentoId: string | null;
  por: string | null;
  em: number;
}
export interface PecaLida {
  peca: Peca;
  nome: string;
  situacao: SituacaoDaPeca;
  /** Assinada, e a loja ou o texto mudou de lá para cá. */
  novo: boolean;
  /** A que vale. A de outra regra não entra. */
  assinatura: Assinatura | null;
  /** O número da próxima versão: o documento é um só, também quando a regra muda. */
  proxima: number;
  /** O documento da peça, mesmo que a assinatura dele seja de outra regra. */
  documentoId: string | null;
  respostas: Respostas;
  perguntas: Pergunta[];
  /** As que faltam. */
  abertas: Pergunta[];
  /** O texto que se assina agora. Nulo: falta resposta. */
  texto: Secao[] | null;
  /** O texto é o que a loja escreveu, e não o pronto. */
  mudado: boolean;
  /** Quem da equipe já leu a versão que vale. */
  leram: string[];
  /** O que a pessoa está vendo: mudou, ela lê de novo antes de assinar (V141). */
  versao: string;
}
export interface ProcedimentosDaLoja {
  regra: RegraEscrita;
  dados: DadosDaLoja;
  manual: PecaLida;
  /** Os 4 da nacional ou os 9 de São Paulo, na ordem da regra. */
  lista: PecaLida[];
}

interface Guardado {
  respostas: Respostas;
  texto: Secao[] | null;
  regra: RegraEscrita | null;
}

/** A conta de uma peça, sem banco. */
export function montarPeca(peca: Peca, d: DadosDaLoja, g: Guardado | undefined, ultima: Assinatura | undefined, leram: readonly string[]): PecaLida {
  const regra = regraEscrita(d.uf, d.hoje);
  const respostas = g?.respostas ?? {};
  const mudado = !!g?.texto && g.regra === regra;
  const texto = mudado ? g!.texto : rascunhoDe(peca, d, respostas);
  const assinatura = ultima && ultima.regra === regra ? ultima : null;
  return {
    peca, nome: nomeDaPeca(peca, regra), situacao: assinatura ? 'ok' : texto ? 'rascunho' : 'pergunta', novo: !!assinatura && !!texto && !mesmoTexto(texto, assinatura.texto),
    assinatura, proxima: (ultima?.versao ?? 0) + 1, documentoId: ultima?.documentoId ?? null, respostas, perguntas: perguntasDe(peca, d), abertas: perguntasAbertas(peca, d, respostas),
    texto, mudado, leram: assinatura ? [...leram] : [], versao: versaoDoQueViu([peca, regra, ultima?.versao ?? 0, respostas, texto]),
  };
}

export async function lerProcedimentos(ex: Executor, tenantId: string, e: EquipeDaLoja, agora: Date): Promise<ProcedimentosDaLoja> {
  const T = sql`${tenantId}::uuid`;
  const L = sql`${e.loja.id}::uuid`;
  const dados = await lerDadosDaLoja(ex, tenantId, e, agora);
  const regra = regraEscrita(dados.uf, dados.hoje);
  const guardados = new Map(
    linhas(await ex.execute(sql`select peca, respostas, texto, regra from alimentos_procedimento where tenant_id = ${T} and unidade_id = ${L}`)).map((l): [string, Guardado] => [
      l.peca, { respostas: (l.respostas ?? {}) as Respostas, texto: textoGuardado(l.texto), regra: l.regra ?? null },
    ]),
  );
  const assinadas = linhas(
    await ex.execute(sql`
      select distinct on (peca) peca, versao, regra, texto, to_char(vale_desde, 'YYYY-MM-DD') as desde, documento_id::text as documento, assinado_por_nome as por, ${emMs(sql`assinado_em`)} as em
        from alimentos_assinatura where tenant_id = ${T} and unidade_id = ${L} order by peca, versao desc`),
  ).filter((l) => ehPeca(l.peca));
  const ultimas = new Map(
    assinadas.map((l): [string, Assinatura] => [
      l.peca, { versao: Number(l.versao), regra: l.regra, texto: textoGuardado(l.texto) ?? [], valeDesde: l.desde, documentoId: l.documento ?? null, por: l.por ?? null, em: Number(l.em) },
    ]),
  );
  const leram = await quemLeu(ex, tenantId, [...ultimas.values()], e.pessoas.map((p) => p.id));
  const de = (peca: Peca): PecaLida => montarPeca(peca, dados, guardados.get(peca), ultimas.get(peca), leram(ultimas.get(peca)));
  return { regra, dados, manual: de('manual'), lista: DA_REGRA[regra].map(de) };
}

/** Das pessoas da equipe, quem já leu cada versão: a ciência do documento controlado, a mesma da tela Documentos. */
async function quemLeu(ex: Executor, tenantId: string, assinadas: readonly Assinatura[], equipe: readonly string[]): Promise<(a: Assinatura | undefined) => string[]> {
  const documentos = assinadas.map((a) => a.documentoId).filter((d): d is string => d !== null);
  if (!documentos.length || !equipe.length) return () => [];
  const lidas = linhas(
    await ex.execute(sql`
      select documento_id::text as documento, versao, colaborador_id::text as pessoa from ciencia
       where tenant_id = ${tenantId}::uuid and documento_id = any(${listaPg(documentos)}::uuid[]) and colaborador_id = any(${listaPg(equipe)}::uuid[])`),
  );
  return (a) => (a ? lidas.filter((l) => l.documento === a.documentoId && Number(l.versao) === a.versao).map((l) => String(l.pessoa)) : []);
}

export const aPeca = (p: ProcedimentosDaLoja, peca: Peca): PecaLida | null => (peca === 'manual' ? p.manual : (p.lista.find((x) => x.peca === peca) ?? null));
/** Quantos faltam assinar e quantos deles já têm o rascunho. O manual não entra na conta. */
export const paraAssinar = (p: ProcedimentosDaLoja): { paraAssinar: number; comRascunho: number } => ({
  paraAssinar: p.lista.filter((x) => x.situacao !== 'ok').length, comRascunho: p.lista.filter((x) => x.situacao === 'rascunho').length,
});

// ─── O próximo turno ─────────────────────────────────────────────────────────

/** O dia do próximo turno de cada pessoa, de hoje em diante. Quem não tem turno marcado fica de fora: para ela é hoje mesmo. */
export async function proximoTurno(ex: Executor, tenantId: string, pessoas: readonly string[], hoje: string, ate?: string): Promise<Map<string, string>> {
  if (!pessoas.length) return new Map();
  return new Map(
    linhas(
      await ex.execute(sql`
        select a.colaborador_id::text as pessoa, to_char(min(a.data), 'YYYY-MM-DD') as dia from escala_alocacao a
         where a.tenant_id = ${tenantId}::uuid and a.colaborador_id = any(${listaPg(pessoas)}::uuid[]) and a.data >= ${hoje}::date ${ate ? sql`and a.data <= ${ate}::date` : sql``}
           and a.status = 'ativa' and a.deleted_at is null and a.presenca::text not like 'falta%'
         group by a.colaborador_id`),
    ).map((l: any): [string, string] => [String(l.pessoa), String(l.dia)]),
  );
}
