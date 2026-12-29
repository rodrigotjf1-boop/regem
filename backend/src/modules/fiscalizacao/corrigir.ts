import { SQL, sql } from 'drizzle-orm';
import type { CasoDoBanco } from './casos.leitura';
import { TEXTOS, recusar } from './fiscalizacao.comum';
import { Orgao, PRAZO_MAX, Prazo, Responde, TipoDoCaso, UnidadeDoPrazo, contaDesde } from './fiscalizacao.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE MUDA NUM CASO quando a pessoa confere ou corrige. Função pura: recebe o caso como está e os campos que a tela mandou, recusa o que não cabe antes de
// qualquer gravação e devolve as colunas a gravar. O campo que não veio não muda (V16); o que veio vazio (`null`) volta a ser lido do papel.

export interface PrazoNoCorpo {
  prazoComo?: UnidadeDoPrazo | 'data' | 'sem' | null;
  prazoQuantos?: number | null;
  prazoAte?: string | null;
}
export interface CamposNoCorpo extends PrazoNoCorpo {
  orgao?: Orgao;
  orgaoNome?: string | null;
  tipo?: TipoDoCaso;
  responde?: Responde;
  assunto?: string | null;
  numero?: string | null;
  recebidoDia?: string | null;
  recebidoHora?: string | null;
  caixaDia?: string | null;
  multa?: number | null;
}
/** Os nomes que a história conta. */
export type CampoDoCaso = 'orgao' | 'tipo' | 'responde' | 'assunto' | 'recebido' | 'caixa' | 'prazo' | 'multa' | 'numero';
export interface OQueMuda {
  campos: CampoDoCaso[];
  /** Coluna de `fiscalizacao_caso` e o valor novo. */
  colunas: Record<string, unknown>;
  /** Mora em `vencimento_papel`. `undefined` = não muda. */
  numero: string | null | undefined;
  /** O caso como fica, para a conta das duas datas. */
  novo: CasoDoBanco;
}

const TIPO_DA_COLUNA: Readonly<Record<string, string>> = {
  recebido_dia: 'date', recebido_hora: 'time', caixa_dia: 'date', prazo_quantos: 'integer', prazo_ate: 'date', multa_centavos: 'bigint', decisao_dia: 'date', decisao_centavos: 'bigint', rodada: 'integer',
};
/** As colunas no `set` do SQL. Os nomes são sempre os daqui, nunca os do corpo. */
export const emColunas = (m: Readonly<Record<string, unknown>>): SQL[] => Object.entries(m).map(([k, v]) => sql`${sql.raw(k)} = ${v ?? null}::${sql.raw(TIPO_DA_COLUNA[k] ?? 'text')}`);

const limpo = (t: string | null | undefined): string | null => String(t ?? '').replace(/\s+/g, ' ').trim() || null;

/** O prazo como a pessoa escreveu. `undefined` = ela não falou dele; `null` = volta a valer o do papel. */
export function prazoDoCorpo(d: PrazoNoCorpo): Prazo | null | undefined {
  const { prazoComo: como, prazoQuantos: quantos, prazoAte: ate } = d;
  const sobra = (v: unknown): boolean => v !== undefined && v !== null;
  if (como === undefined || como === null) {
    if (sobra(quantos) || sobra(ate)) recusar(TEXTOS.prazoIncompleto, 'PRAZO_INCOMPLETO');
    return como;
  }
  if (como === 'sem') return sobra(quantos) || sobra(ate) ? recusar(TEXTOS.prazoIncompleto, 'PRAZO_INCOMPLETO') : 'sem';
  if (como === 'data') return !ate || sobra(quantos) ? recusar(TEXTOS.prazoIncompleto, 'PRAZO_INCOMPLETO') : { ate };
  if (!quantos || sobra(ate)) return recusar(TEXTOS.prazoIncompleto, 'PRAZO_INCOMPLETO');
  if (quantos > PRAZO_MAX[como]) recusar(TEXTOS.prazoGrande, 'PRAZO_GRANDE');
  return { quantos, unidade: como };
}
/** As três colunas do prazo. */
export function colunasDoPrazo(p: Prazo | null): Record<string, unknown> {
  if (!p) return { prazo_unidade: null, prazo_quantos: null, prazo_ate: null };
  if (p === 'sem') return { prazo_unidade: 'sem', prazo_quantos: null, prazo_ate: null };
  if ('ate' in p) return { prazo_unidade: 'data', prazo_quantos: null, prazo_ate: p.ate };
  return { prazo_unidade: p.unidade, prazo_quantos: p.quantos, prazo_ate: null };
}
const mesmoPrazo = (a: Prazo | null, b: Prazo | null): boolean => JSON.stringify(colunasDoPrazo(a)) === JSON.stringify(colunasDoPrazo(b));
const contado = (p: Prazo | null): boolean => !!p && p !== 'sem' && 'quantos' in p;

/** O que só existe quando há papel. */
const DO_PAPEL = ['tipo', 'responde', 'numero', 'caixaDia', 'prazoComo', 'prazoQuantos', 'prazoAte', 'multa'] as const;

/** `cru`: a linha do caso no banco, para saber o que uma pessoa disse e o que ainda vem do papel. */
export function oQueMuda(c: CasoDoBanco, cru: Readonly<Record<string, any>>, d: CamposNoCorpo): OQueMuda {
  const campos: CampoDoCaso[] = [];
  const colunas: Record<string, unknown> = {};
  const novo: CasoDoBanco = { ...c };
  const hoje = c.agora.dia;
  if (c.papel === 'sem_papel' && DO_PAPEL.some((k) => d[k] !== undefined && d[k] !== null)) recusar(TEXTOS.semPrazoNaVisita, 'SEM_PAPEL');

  // O órgão. O aviso da caixa eletrônica só existe no do Ministério do Trabalho.
  if (d.orgao !== undefined || d.orgaoNome !== undefined) {
    novo.orgao = d.orgao ?? c.orgao;
    novo.orgaoNome = novo.orgao === 'outro' ? limpo(d.orgaoNome === undefined ? c.orgaoNome : d.orgaoNome) : null;
    if (novo.orgao === 'outro' ? !novo.orgaoNome : !!limpo(d.orgaoNome)) recusar(TEXTOS.digaOOrgao, 'DIGA_O_ORGAO');
    if (novo.orgao !== c.orgao || novo.orgaoNome !== c.orgaoNome) {
      campos.push('orgao');
      Object.assign(colunas, { orgao: novo.orgao, orgao_nome: novo.orgaoNome });
    }
  }
  for (const k of ['tipo', 'responde'] as const) {
    const v = d[k];
    if (v === undefined || v === c[k]) continue;
    campos.push(k);
    colunas[k] = v;
    Object.assign(novo, { [k]: v });
  }
  if (d.assunto !== undefined) {
    const v = limpo(d.assunto);
    if (v ? v !== c.assunto : cru.assunto) {
      campos.push('assunto');
      colunas.assunto = v;
    }
  }
  let numero: string | null | undefined;
  if (d.numero !== undefined && limpo(d.numero) !== c.numero) {
    campos.push('numero');
    numero = limpo(d.numero);
  }

  // Quando chegou: o dia que a pessoa diz; vazio, volta o que está escrito no papel.
  const dia = d.recebidoDia === undefined ? c.recebidoDia : (d.recebidoDia ?? c.recebidoNoPapel);
  const hora = d.recebidoHora === undefined ? c.recebidoHora : d.recebidoHora;
  if (dia !== c.recebidoDia || hora !== c.recebidoHora || (d.recebidoDia === null && cru.recebido_dia)) {
    if (hora && !dia) recusar(TEXTOS.digaODia, 'DIGA_O_DIA');
    if (dia && dia > hoje) recusar(TEXTOS.diaAFrente, 'DIA_A_FRENTE');
    if (dia === hoje && hora && hora > c.agora.hora) recusar(TEXTOS.horaAFrente, 'HORA_A_FRENTE');
    campos.push('recebido');
    // A hora só fica com o dia ao lado: o dia que vinha do papel é gravado junto.
    colunas.recebido_dia = hora || d.recebidoDia ? dia : d.recebidoDia === null ? null : (cru.recebido_dia ?? null);
    colunas.recebido_hora = hora;
    Object.assign(novo, { recebidoDia: dia, recebidoHora: hora });
  }

  const caixa = novo.orgao !== 'trabalho' && d.caixaDia === undefined ? null : d.caixaDia === undefined ? c.caixaDia : d.caixaDia;
  if (caixa && novo.orgao !== 'trabalho') recusar(TEXTOS.caixaSoDoTrabalho, 'CAIXA_SO_DO_TRABALHO');
  if (caixa !== c.caixaDia) {
    if (caixa && caixa > hoje) recusar(TEXTOS.diaAFrente, 'DIA_A_FRENTE');
    campos.push('caixa');
    colunas.caixa_dia = caixa;
    novo.caixaDia = caixa;
  }
  if (novo.caixaDia && novo.recebidoDia && novo.caixaDia > novo.recebidoDia) recusar(TEXTOS.caixaDepois, 'CAIXA_DEPOIS');

  if (d.multa !== undefined) {
    if (d.multa !== null && novo.tipo !== 'auto') recusar(TEXTOS.multaSoNoAuto, 'MULTA_SO_NO_AUTO');
    if (d.multa === null ? cru.multa_centavos !== null && cru.multa_centavos !== undefined : d.multa !== c.multa) {
      campos.push('multa');
      colunas.multa_centavos = d.multa;
    }
  }

  const prazo = prazoDoCorpo(d);
  if (prazo !== undefined && (prazo === null ? cru.prazo_unidade : !mesmoPrazo(prazo, c.prazo))) {
    campos.push('prazo');
    Object.assign(colunas, colunasDoPrazo(prazo));
    novo.prazo = prazo;
  }
  if (campos.length) conferirOPrazo(novo);
  return { campos, colunas, numero, novo };
}

/** O prazo contado em dias ou horas precisa do dia em que chegou; o escrito como data não acaba antes de o papel chegar. */
export function conferirOPrazo(c: Pick<CasoDoBanco, 'prazo' | 'recebidoDia' | 'caixaDia'>): void {
  if (contado(c.prazo) && !contaDesde(c)) recusar(TEXTOS.digaODia, 'DIGA_O_DIA');
  if (c.prazo && c.prazo !== 'sem' && 'ate' in c.prazo && c.recebidoDia && c.prazo.ate < c.recebidoDia) recusar(TEXTOS.prazoAntes, 'PRAZO_ANTES');
}
