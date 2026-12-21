import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';

// O CONTRATO DE EXPERIÊNCIA DOS CLT (pedido do dono de 20/12/2026: "o padrão sempre começa com contrato de experiência"). UMA
// regra para os dois lados que precisam dela (V74): o texto do contrato (`textos/clt-v3.ts`, pelas datas que o envelope guarda
// em `conteudo.experiencia`) e o registro no eSocial (o S-2190 e o S-2200 com `tpContr` 2, o `dtTerm` do PRIMEIRO prazo e o
// `clauAssec` "N" — o eSocial manda o S-2206 na prorrogação, e quem o envia é a contabilidade, CI-21).
//
// 45 + 45 dias: o máximo é 90 (CLT, art. 445, parágrafo único) e só uma prorrogação (CLT, art. 451; TST, Súmula 188). A
// prorrogação automática prevista no contrato vale (TST, 4ª Turma, RR-0000584-22.2025.5.18.0016); as duas datas vão escritas,
// para ninguém dizer que não sabia o fim (a objeção de tribunais regionais à renovação automática). O dia da admissão conta
// como o 1º: o 45º dia é o início + 44 e o 90º, o início + 89 — um dia além disso e o contrato vira sem prazo (CLT, art. 451).
//
// SEM experiência (o contrato já nasce sem data para acabar): o intermitente (CLT, arts. 443 e 452-A — modalidade própria, e
// nenhuma fonte achada aceita o intermitente por prazo; CI-9: quem passa do intermitente à CLT vai por termo aditivo, sem
// experiência) e quem JÁ FOI ADMITIDO nesta empresa (o mesmo cadastro ou o mesmo CPF com outra admissão que chegou a
// "pronta"): a experiência serve para conhecer quem ainda não trabalhou aqui; repetida, a Justiça a anula (TST, 3ª Turma,
// RR-10038-71.2018.5.15.0075; e o novo prazo em menos de 6 meses vira sem prazo, CLT, art. 452).

/** Os dias de CADA um dos dois prazos. */
export const DIAS_DE_CADA_PRAZO = 45;

export interface Experiencia {
  /** O 1º dia de trabalho (AAAA-MM-DD) — o `dtAdm` do eSocial. */
  inicio: string;
  /** O último dia do 1º prazo (o 45º) — o `dtTerm` do S-2200. */
  fimPrimeiro: string;
  /** O último dia, prorrogado (o 90º). */
  fimProrrogado: string;
}

export function prazosDaExperiencia(inicio: string): Experiencia {
  return {
    inicio,
    fimPrimeiro: somarDias(inicio, DIAS_DE_CADA_PRAZO - 1),
    fimProrrogado: somarDias(inicio, 2 * DIAS_DE_CADA_PRAZO - 1),
  };
}

/** O contrato começa com experiência? Só o CLT, e só de quem ainda não foi admitido nesta empresa. */
export function comecaComExperiencia(vinculo: string, jaAdmitidaAntes: boolean): boolean {
  return vinculo !== 'intermitente' && !jaAdmitidaAntes;
}

/** O que o envelope guarda e o eSocial lê, conferido — nulo quando não é uma experiência bem formada. */
export function experienciaGuardada(v: unknown): Experiencia | null {
  if (!v || typeof v !== 'object') return null;
  const x = v as Record<string, unknown>;
  const dia = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (!dia(x.inicio) || !dia(x.fimPrimeiro) || !dia(x.fimProrrogado)) return null;
  const certa = prazosDaExperiencia(String(x.inicio));
  return certa.fimPrimeiro === x.fimPrimeiro && certa.fimProrrogado === x.fimProrrogado ? certa : null;
}

/**
 * "Já foi admitida nesta empresa?" em SQL — a MESMA condição no contrato (`contrato.service`, `lerAdmissao`) e no eSocial
 * (`esocial-dados`, `lerDadosDaAdmissao`). Pede, na consulta de fora, a admissão com o apelido `a` e os dados pessoais com o
 * apelido `dp`. Conta a outra admissão da empresa que chegou a "pronta" (a pessoa pôde trabalhar), do mesmo cadastro ou do
 * mesmo CPF (o cadastro pode ter sido refeito).
 */
export const SQL_JA_ADMITIDA_ANTES = sql`exists (
  select 1
    from admissao a2
    left join colaborador_dados_pessoais dp2 on dp2.colaborador_id = a2.colaborador_id and dp2.tenant_id = a2.tenant_id
   where a2.tenant_id = a.tenant_id and a2.id <> a.id and a2.pronta_em is not null
     and (a2.colaborador_id = a.colaborador_id or (dp.cpf is not null and dp2.cpf = dp.cpf)))`;

/**
 * A experiência que o eSocial manda: a do contrato montado quando há um envelope de admissão vivo (o texto assinado manda; um
 * envelope de antes da versão 3, sem a chave `experiencia`, é contrato sem prazo), senão a da regra (`comecaComExperiencia`).
 * `envelope`: undefined = não há envelope vivo; o objeto `conteudo` dele, se há.
 */
export function experienciaQueVale(
  vinculo: string,
  jaAdmitidaAntes: boolean,
  dataInicio: string | null,
  envelope: Record<string, unknown> | undefined,
): Experiencia | null {
  if (envelope !== undefined) return 'experiencia' in envelope ? experienciaGuardada(envelope.experiencia) : null;
  if (!comecaComExperiencia(vinculo, jaAdmitidaAntes) || !dataInicio) return null;
  return prazosDaExperiencia(dataInicio);
}
