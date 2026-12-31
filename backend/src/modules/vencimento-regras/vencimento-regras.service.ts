import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { hojeISO } from '../../common/data';
import { AutorDaDistribuicao, inserirAuditoriaDaDistribuicao } from '../distribuicao/distribuicao-auditoria';
import { type Categoria, TIPOS_DE_PAPEL, tipoDePapel } from '../vencimentos/vencimentos.regras';
import { contatoDoTipo, contatosPorCidade, oQueFaltaNoContato } from './contatos-por-cidade';
import { oQueFaltaNaRegraDoVale, regraDoVale, regrasLidasNoDia, TIPO_DO_VALE } from './regra-do-vale';
import { oQueFaltaNaRegraDoSalao, regraDoSalao, regrasDoSalao } from './regras-do-salao';
import {
  ABRANGENCIAS,
  type CidadeComRegra,
  CODIGO_DA_UF,
  CONFERIDA_DIAS,
  type LugarDaLoja,
  MESES,
  NOME_DA_UF,
  type Prazo,
  type Regra,
  SITUACOES_DA_REGRA,
  type SituacaoDaRegra,
  TIPOS_DE_PRAZO,
  entraNaConta,
  lugarDaLoja,
  lugarNaTela,
  municipioValido,
  normalizarCidade,
  prazoNaTela,
  situacaoDaRegra,
  ufValida,
  valeAte,
} from './vencimento-regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VENCIMENTOS, fase V3 — a tabela das regras por cidade (mig 605, só NUVEM; protótipo `mockups/regem-vencimentos.html`, abas
// "Regras por cidade (console)" e "O que esta loja precisa ter").
//
//  • Da DISTRIBUIÇÃO: criar, mudar e conferir é só pelo console (Diretoria e Técnico; as rotas ficam em
//    `distribuicao.controller.ts`). A loja lê o resultado pelas rotas de Vencimentos, nunca esta tabela.
//  • Toda mudança vai à auditoria do console NA transação (V128), com o antes e o depois; o histórico da gaveta é ela.
//  • A tela manda a `versao` que leu: outra pessoa mudou no meio, 409 e nada se grava (V141).
//  • O endereço da norma é só texto `https`: o servidor NUNCA abre esse endereço (V68).

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const codigoDoErro = (e: any): string | undefined => e?.code ?? e?.cause?.code;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITE_DA_LISTA = 300;
const HISTORICO_MAX = 50;

const CAMPOS_DA_REGRA = ['prazoTipo', 'prazoMeses', 'prazoDia', 'prazoMes', 'prazoTexto', 'folgaDias', 'norma', 'normaUrl', 'observacao'];
const CAMPOS_DE_CRIAR = ['tipo', 'abrangencia', 'uf', 'codigoMunicipio', 'municipio', ...CAMPOS_DA_REGRA];
const CAMPOS_DE_EDITAR = ['versao', 'ativa', ...CAMPOS_DA_REGRA];

/** Só papel que uma norma pública rege: contrato, seguro, papel de sócio, auto de infração e saúde não têm regra por cidade. */
const CATEGORIAS_COM_REGRA: readonly Categoria[] = ['licenca', 'seguranca', 'higiene', 'taxa'];
export const TIPOS_COM_REGRA = TIPOS_DE_PAPEL.filter((t) => CATEGORIAS_COM_REGRA.includes(t.categoria));
export const temRegra = (tipo: unknown): boolean => TIPOS_COM_REGRA.some((t) => t.tipo === tipo);
/** O telefone por cidade é telefone, a regra do salão é uma frase, e a do vale são dois números: nenhum deles tem folga. */
function conferirOQueNaoVence(tipo: unknown, p: Prazo, folga: number | null): void {
  const falta = contatoDoTipo(tipo) ? oQueFaltaNoContato(p, folga) : regraDoSalao(tipo) ? oQueFaltaNaRegraDoSalao(p, folga) : regraDoVale(tipo) ? oQueFaltaNaRegraDoVale(p, folga) : null;
  if (falta) throw erro(falta, 'REGRA_PRAZO_INVALIDO');
}

/**
 * A regra de lugar que não é papel: o que a loja não pode entregar ao cliente (mig 635). Fica fora de Vencimentos, e quem lê é o pedido pronto,
 * antes de pedir. Não tem prazo nem folga: a regra se escreve em palavras.
 */
export const PROIBIDOS_NO_LUGAR = [
  { tipo: 'plastico_descartavel', nome: 'Copo, prato e talher de plástico', folga: 0 },
  { tipo: 'canudo_plastico', nome: 'Canudo de plástico', folga: 0 },
] as const;
const ehProibido = (tipo: unknown): boolean => PROIBIDOS_NO_LUGAR.some((t) => t.tipo === tipo);
/** O que o console oferece. O limite do vale, o telefone por cidade e as regras do salão, só com a peça de cada um ligada. */
const doConsole = (): readonly { tipo: string; nome: string; folga: number }[] => [
  ...TIPOS_COM_REGRA, ...PROIBIDOS_NO_LUGAR, ...regrasLidasNoDia(), ...regrasDoSalao(), ...contatosPorCidade(),
];
const nomeDoTipo = (tipo: unknown): string =>
  tipoDePapel(tipo)?.nome ?? contatoDoTipo(tipo)?.nome ?? regraDoSalao(tipo)?.nome ?? regraDoVale(tipo)?.nome ?? PROIBIDOS_NO_LUGAR.find((t) => t.tipo === tipo)?.nome ?? String(tipo);
/** A do vale vale só no dia em que alguém a leu; as outras, por 180 dias. */
const situacaoDe = (tipo: unknown, conferidaEm: string | null, hoje: string): SituacaoDaRegra =>
  regraDoVale(tipo) && conferidaEm ? (conferidaEm === hoje ? 'conferida' : 'conferir_de_novo') : situacaoDaRegra(conferidaEm, hoje);
/** Por quantos dias o pedido de leitura de uma loja aparece para quem lê. */
const ESPERA_A_LEITURA_DIAS = 7;

export const ACOES_DA_REGRA = ['regra_vencimento_criou', 'regra_vencimento_editou', 'regra_vencimento_conferiu'] as const;

function erro(message: string, code = 'REGRA_INVALIDA'): BadRequestException {
  return new BadRequestException({ message, code });
}
const naoAchada = () => new NotFoundException({ message: 'Regra não encontrada.', code: 'REGRA_NAO_ENCONTRADA' });
const mudou = () => new ConflictException({ message: 'Outra pessoa mudou esta regra enquanto você olhava. Confira de novo antes de gravar.', code: 'REGRA_MUDOU' });

function soOsCampos(d: any, campos: string[]): Record<string, any> {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw erro('Mande os dados da regra.');
  const fora = Object.keys(d).filter((k) => !campos.includes(k));
  if (fora.length) throw erro(`Campo que esta tela não usa: ${fora.join(', ')}.`);
  return d;
}

function texto(v: unknown, rotulo: string, min: number, max: number): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw erro(`${rotulo}: escreva um texto.`);
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length < min || t.length > max) throw erro(`${rotulo}: de ${min} a ${max} letras.`);
  return t;
}

/** Número inteiro do formulário (número ou texto só com dígitos). Vazio = `null`. */
function inteiro(v: unknown, rotulo: string, min: number, max: number): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) throw erro(`${rotulo}: um número de ${min} a ${max}.`);
  return n;
}

/** O endereço da norma: só `https`, sem usuário e senha, com um domínio de verdade. Guardado como texto (nunca aberto daqui). */
export function enderecoDaNorma(v: unknown): string | null {
  const t = texto(v, 'Endereço da norma', 1, 500);
  if (!t) return null;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw erro('Endereço da norma: copie o endereço inteiro, começando por https://.', 'REGRA_ENDERECO_INVALIDO');
  }
  if (u.protocol !== 'https:' || u.username || u.password || !/\.[a-z]{2,}$/i.test(u.hostname) || /\s/.test(t))
    throw erro('Endereço da norma: só o endereço oficial que começa por https://.', 'REGRA_ENDERECO_INVALIDO');
  return t;
}

/** O que não pode ser entregue não vence. */
function exigirEmPalavras(tipo: unknown, p: Prazo): void {
  if (ehProibido(tipo) && p.prazoTipo !== 'texto') throw erro('Para este, escreva a regra em palavras: o que não pode ser entregue ao cliente.', 'REGRA_PRAZO_INVALIDO');
}

/** O prazo inteiro de uma vez (o tipo diz quais campos valem; os outros ficam vazios). */
function prazoDoCorpo(dto: Record<string, any>): Prazo {
  const tipo = dto.prazoTipo;
  if (!(TIPOS_DE_PRAZO as readonly string[]).includes(tipo)) throw erro('Escolha como é o prazo.', 'REGRA_PRAZO_INVALIDO');
  const p: Prazo = { prazoTipo: tipo, prazoMeses: null, prazoDia: null, prazoMes: null, prazoTexto: null };
  if (tipo === 'meses') {
    p.prazoMeses = inteiro(dto.prazoMeses, 'De quantos em quantos meses', 1, 120);
    if (p.prazoMeses === null) throw erro('Diga de quantos em quantos meses.', 'REGRA_PRAZO_INVALIDO');
  } else if (tipo === 'dia_fixo') {
    p.prazoDia = inteiro(dto.prazoDia, 'Dia', 1, 31);
    p.prazoMes = inteiro(dto.prazoMes, 'Mês', 1, 12);
    if (p.prazoDia === null || p.prazoMes === null) throw erro('Escolha o dia e o mês.', 'REGRA_PRAZO_INVALIDO');
    // 29/02 existe a cada quatro anos: 28/02 é o que vale todo ano.
    const max = p.prazoMes === 2 ? 28 : [4, 6, 9, 11].includes(p.prazoMes) ? 30 : 31;
    if (p.prazoDia > max) throw erro(`O dia ${p.prazoDia} não existe todo ano em ${MESES[p.prazoMes - 1]}.`, 'REGRA_PRAZO_INVALIDO');
  } else if (tipo === 'ultimo_dia_util') {
    p.prazoMes = inteiro(dto.prazoMes, 'Mês', 1, 12);
    if (p.prazoMes === null) throw erro('Escolha o mês.', 'REGRA_PRAZO_INVALIDO');
  } else if (tipo === 'texto') {
    p.prazoTexto = texto(dto.prazoTexto, 'O prazo em palavras', 3, 160);
    if (!p.prazoTexto) throw erro('Escreva o prazo em palavras.', 'REGRA_PRAZO_INVALIDO');
  }
  return p;
}

/** A situação em SQL — a MESMA regra de `situacaoDe` (V74; o teste com Postgres compara as duas). */
const sqlSituacao = (hoje: string) => sql`case
  when r.conferida_em is null then 'a_confirmar'
  when r.tipo = ${TIPO_DO_VALE} then case when r.conferida_em = ${hoje}::date then 'conferida' else 'conferir_de_novo' end
  when r.conferida_em >= ${hoje}::date - ${CONFERIDA_DIAS}::int then 'conferida'
  else 'conferir_de_novo' end`;

const COLUNAS = sql`r.id::text as id, r.tipo, r.abrangencia, r.uf, r.codigo_municipio as "codigoMunicipio", r.municipio,
  r.prazo_tipo as "prazoTipo", r.prazo_meses as "prazoMeses", r.prazo_dia as "prazoDia", r.prazo_mes as "prazoMes", r.prazo_texto as "prazoTexto",
  r.folga_dias as "folgaDias", r.norma, r.norma_url as "normaUrl", r.observacao, r.conferida_em::text as "conferidaEm",
  r.conferida_por::text as "conferidaPor", r.conferida_por_nome as "conferidaPorNome", r.ativa, r.versao,
  r.atualizado_por_nome as "atualizadoPorNome", to_char(r.atualizado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "atualizadoEm"`;

/** O que a consulta "sem acento" do Postgres entende (a busca chega normalizada do mesmo jeito). */
const semAcento = (col: any) => sql`lower(translate(${col}, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc'))`;
const normalizarBusca = (v: unknown): string =>
  typeof v === 'string'
    ? v
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60)
    : '';

export interface LugarNaTela {
  lugar: LugarDaLoja | null;
  /** "Rio de Janeiro, RJ" — ou `null` quando o Regem não sabe a cidade. */
  cidade: string | null;
}

@Injectable()
export class VencimentoRegrasService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** O "hoje" da distribuição (o fuso da operação). O teste troca. */
  protected hoje(): string {
    return hojeISO();
  }

  // ───────────────────────────── o console ─────────────────────────────

  /** A lista, com a contagem de cada situação e o que o formulário oferece. A regra desligada só aparece em "Todas". */
  async painel(q: any = {}) {
    const hoje = this.hoje();
    const situacao = typeof q?.situacao === 'string' && q.situacao && q.situacao !== 'todas' ? q.situacao : null;
    if (situacao && !(SITUACOES_DA_REGRA as readonly string[]).includes(situacao)) throw erro('Situação desconhecida.');
    const busca = normalizarBusca(q?.busca);
    const s = sqlSituacao(hoje);
    // O nome do papel e o do estado moram no código: a busca vira a lista dos que casam.
    const tipos = busca ? doConsole().filter((t) => normalizarBusca(t.nome).includes(busca)).map((t) => t.tipo) : [];
    const ufs = busca ? Object.keys(NOME_DA_UF).filter((uf) => uf.toLowerCase() === busca || normalizarBusca(NOME_DA_UF[uf]).includes(busca)) : [];
    const ou = [
      sql`position(${busca} in ${semAcento(sql`coalesce(r.municipio, '')`)}) > 0`,
      ...(tipos.length ? [sql`r.tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})`] : []),
      ...(ufs.length ? [sql`r.uf in (${sql.join(ufs.map((u) => sql`${u}`), sql`, `)})`] : []),
      ...('brasil'.includes(busca) ? [sql`r.abrangencia = 'brasil'`] : []),
    ];
    const filtro = busca ? sql`(${sql.join(ou, sql` or `)})` : sql`true`;

    const contagens: Record<'todas' | SituacaoDaRegra, number> = { todas: 0, conferida: 0, conferir_de_novo: 0, a_confirmar: 0 };
    let semMigration = false;
    let lidas: any[] = [];
    try {
      for (const c of linhas(await this.db.execute(sql`select ${s} as situacao, r.ativa, count(*)::int as n from vencimento_regra r where ${filtro} group by 1, 2`))) {
        contagens.todas += Number(c.n);
        if (c.ativa) contagens[c.situacao as SituacaoDaRegra] += Number(c.n);
      }
      lidas = linhas(
        await this.db.execute(sql`
          select ${COLUNAS} from vencimento_regra r
           where ${filtro} ${situacao ? sql`and r.ativa and ${s} = ${situacao}` : sql``}
           order by array_position(array[${sql.join([...regrasLidasNoDia(), ...TIPOS_DE_PAPEL, ...PROIBIDOS_NO_LUGAR, ...regrasDoSalao()].map((t) => sql`${t.tipo}`), sql`, `)}]::text[], r.tipo),
                    case r.abrangencia when 'brasil' then 0 when 'estado' then 1 else 2 end, r.uf collate "C", r.municipio collate "C", r.id
           limit ${LIMITE_DA_LISTA}`),
      );
    } catch (e) {
      if (codigoDoErro(e) !== '42P01') throw e;
      semMigration = true;
    }
    const esperam = await this.quantasEsperam(lidas);
    return {
      semMigration,
      hoje,
      itens: lidas.map((l) => this.naTela(l, hoje, esperam)),
      total: situacao ? contagens[situacao as SituacaoDaRegra] : contagens.todas,
      contagens,
      opcoes: {
        tipos: doConsole().map((t) => ({ tipo: t.tipo, nome: t.nome, folga: t.folga, ...(contatoDoTipo(t.tipo) ? { contato: true } : {}) })),
        ufs: Object.keys(NOME_DA_UF)
          .sort((a, b) => NOME_DA_UF[a].localeCompare(NOME_DA_UF[b], 'pt-BR'))
          .map((uf) => ({ uf, nome: NOME_DA_UF[uf], codigo: CODIGO_DA_UF[uf] })),
      },
    };
  }

  /** Quantas empresas abriram a mensagem à operadora do vale e esperam a leitura da norma. Zero depois de lida: elas já podem mandar. */
  private async quantasEsperam(lidas: readonly any[]): Promise<number> {
    if (!lidas.some((l) => regraDoVale(l.tipo) && l.ativa && l.conferidaEm !== this.hoje())) return 0;
    const desde = new Date(Date.now() - ESPERA_A_LEITURA_DIAS * 86_400_000).toISOString();
    try {
      const [{ n }] = linhas(
        await this.db.execute(sql`
          select count(distinct tenant_id)::int as n from lucro_reclamacao where espera_leitura_em >= ${desde}::timestamptz and enviada_em is null`),
      );
      return Number(n);
    } catch (e) {
      if (codigoDoErro(e) === '42P01') return 0;
      throw e;
    }
  }

  private naTela(l: any, hoje: string, esperam = 0) {
    const conferidaEm: string | null = l.conferidaEm ?? null;
    const situacao = situacaoDe(l.tipo, conferidaEm, hoje);
    const doDia = !!regraDoVale(l.tipo);
    return {
      id: String(l.id),
      tipo: String(l.tipo),
      papel: nomeDoTipo(l.tipo),
      ...(contatoDoTipo(l.tipo) ? { contato: true } : {}),
      ...(regraDoSalao(l.tipo) ? { salao: true } : {}),
      ...(doDia ? { doDia: true, esperam: situacao === 'conferida' || !l.ativa ? 0 : esperam } : {}),
      onde: lugarNaTela(l),
      abrangencia: l.abrangencia,
      uf: l.uf ?? null,
      codigoMunicipio: l.codigoMunicipio ?? null,
      municipio: l.municipio ?? null,
      prazo: prazoNaTela(l),
      prazoTipo: l.prazoTipo,
      prazoMeses: l.prazoMeses ?? null,
      prazoDia: l.prazoDia ?? null,
      prazoMes: l.prazoMes ?? null,
      prazoTexto: l.prazoTexto ?? null,
      folgaDias: l.folgaDias ?? null,
      /** A folga do tipo: é a que vale quando a regra não diz outra. */
      folgaDoTipo: tipoDePapel(l.tipo)?.folga ?? null,
      norma: String(l.norma),
      normaUrl: l.normaUrl ?? null,
      observacao: l.observacao ?? null,
      conferidaEm,
      conferidaPorNome: l.conferidaPorNome ?? null,
      situacao,
      ativa: !!l.ativa,
      naConta: !!l.ativa && (doDia ? situacao === 'conferida' : entraNaConta(conferidaEm, hoje)),
      valeAte: conferidaEm ? (doDia ? conferidaEm : valeAte(conferidaEm)) : null,
      versao: Number(l.versao),
      atualizadoEm: l.atualizadoEm ?? null,
      atualizadoPorNome: l.atualizadoPorNome ?? null,
    };
  }

  private async lerRegra(id: unknown, exec: { execute: (q: any) => Promise<any> } = this.db as any, travar = false): Promise<any> {
    if (typeof id !== 'string' || !UUID.test(id)) throw naoAchada();
    const [l] = linhas(await exec.execute(sql`select ${COLUNAS} from vencimento_regra r where r.id = ${id}::uuid ${travar ? sql`for update` : sql``}`));
    if (!l) throw naoAchada();
    return l;
  }

  /** A gaveta: a regra e o que já mudou nela (a auditoria do console). */
  async uma(id: string) {
    const l = await this.lerRegra(id);
    const historico = linhas(
      await this.db.execute(sql`
        select acao, usuario_nome as quem, detalhe, to_char(criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em
          from distribuicao_auditoria
         where alvo = ${l.id} and acao in (${sql.join(ACOES_DA_REGRA.map((a) => sql`${a}`), sql`, `)})
         order by criado_em desc, id desc limit ${HISTORICO_MAX}`),
    );
    return {
      ...this.naTela(l, this.hoje(), await this.quantasEsperam([l])),
      historico: historico.map((h) => ({ frase: fraseDoHistorico(h.acao, h.detalhe), quem: h.quem ?? null, em: h.em })),
    };
  }

  /** "Nova regra": nasce "A confirmar" (quem escreve não é quem confere; a conferência é um passo próprio). */
  async criar(dtoCru: unknown, autor: AutorDaDistribuicao | null) {
    const dto = soOsCampos(dtoCru, CAMPOS_DE_CRIAR);
    if (!doConsole().some((t) => t.tipo === dto.tipo)) throw erro('Escolha que papel é.', 'REGRA_TIPO_INVALIDO');
    const tipo = String(dto.tipo);
    if (!(ABRANGENCIAS as readonly string[]).includes(dto.abrangencia)) throw erro('Escolha onde a regra vale.', 'REGRA_LUGAR_INVALIDO');
    const lugar = await this.lugarDoCorpo(dto);
    const p = prazoDoCorpo(dto);
    exigirEmPalavras(tipo, p);
    const norma = texto(dto.norma, 'Norma', 3, 300);
    if (!norma) throw erro('Escreva qual é a norma.', 'REGRA_SEM_NORMA');
    const normaUrl = enderecoDaNorma(dto.normaUrl);
    const folga = inteiro(dto.folgaDias, 'Folga sugerida', 0, 365);
    conferirOQueNaoVence(tipo, p, folga);
    const observacao = texto(dto.observacao, 'Observação', 1, 1000);
    const nome = autor?.nome ?? null;
    let id: string;
    try {
      id = await this.db.transaction(async (tx: any) => {
        const [n] = linhas(
          await tx.execute(sql`
            insert into vencimento_regra (tipo, abrangencia, uf, codigo_municipio, municipio, prazo_tipo, prazo_meses, prazo_dia, prazo_mes,
                                          prazo_texto, folga_dias, norma, norma_url, observacao, criado_por_nome, atualizado_por_nome)
            values (${tipo}, ${lugar.abrangencia}, ${lugar.uf}, ${lugar.codigoMunicipio}, ${lugar.municipio}, ${p.prazoTipo}, ${p.prazoMeses},
                    ${p.prazoDia}, ${p.prazoMes}, ${p.prazoTexto}, ${folga}, ${norma}, ${normaUrl}, ${observacao}, ${nome}, ${nome})
            returning id::text as id`),
        );
        await inserirAuditoriaDaDistribuicao(tx, autor, 'regra_vencimento_criou', n.id, {
          papel: tipo,
          onde: lugarNaTela(lugar),
          prazo: prazoNaTela(p),
          folga,
          norma,
          endereco: normaUrl,
        });
        return n.id as string;
      });
    } catch (e: any) {
      if (codigoDoErro(e) !== '23505') throw e;
      throw new ConflictException({
        message: `Já existe a regra de "${nomeDoTipo(tipo)}" para ${lugar.abrangencia === 'brasil' ? 'o Brasil' : lugarNaTela(lugar)}. Mude a que existe.`,
        code: 'REGRA_JA_EXISTE',
      });
    }
    return this.uma(id);
  }

  /** O lugar do formulário: Brasil, um estado, ou a cidade pelo código do IBGE com o nome (sempre o mesmo nome por código). */
  private async lugarDoCorpo(dto: Record<string, any>) {
    if (dto.abrangencia === 'brasil') return { abrangencia: 'brasil', uf: null, codigoMunicipio: null, municipio: null };
    const uf = ufValida(dto.uf);
    if (!uf) throw erro('Escolha o estado.', 'REGRA_LUGAR_INVALIDO');
    if (dto.abrangencia === 'estado') return { abrangencia: 'estado', uf, codigoMunicipio: null, municipio: null };
    const municipio = texto(dto.municipio, 'Cidade', 2, 80);
    if (!municipio) throw erro('Escreva o nome da cidade.', 'REGRA_LUGAR_INVALIDO');
    const m = municipioValido(dto.codigoMunicipio);
    if (!m) throw erro('Código da cidade no IBGE: são 7 números.', 'REGRA_LUGAR_INVALIDO');
    if (m.uf !== uf) throw erro(`O código ${m.codigo} é de uma cidade de ${NOME_DA_UF[m.uf]}, não de ${NOME_DA_UF[uf]}.`, 'REGRA_LUGAR_INVALIDO');
    // A loja sem o código acha a cidade pelo nome: dois nomes para um código (ou o contrário) quebrariam essa busca.
    for (const c of await this.cidades()) {
      const mesmoNome = c.uf === uf && normalizarCidade(c.municipio) === normalizarCidade(municipio);
      if (c.codigoMunicipio === m.codigo && !mesmoNome) throw erro(`O código ${m.codigo} já está nas regras como "${c.municipio}".`, 'REGRA_LUGAR_INVALIDO');
      if (c.codigoMunicipio !== m.codigo && mesmoNome) throw erro(`"${c.municipio}, ${uf}" já está nas regras com o código ${c.codigoMunicipio}.`, 'REGRA_LUGAR_INVALIDO');
    }
    return { abrangencia: 'cidade', uf, codigoMunicipio: m.codigo, municipio };
  }

  /**
   * Mudar a regra. O papel e o lugar não mudam (é outra regra). O ausente mantém (V16); o prazo vai inteiro. Mudou o prazo ou
   * a norma, a conferência antiga não vale mais: volta a "A confirmar" até alguém conferir — a loja não recebe um prazo que
   * ninguém leu na norma.
   */
  async editar(id: string, dtoCru: unknown, autor: AutorDaDistribuicao | null) {
    const dto = soOsCampos(dtoCru, CAMPOS_DE_EDITAR);
    const versao = this.versaoDoCorpo(dto.versao);
    if (dto.ativa !== undefined && typeof dto.ativa !== 'boolean') throw erro('Ligada: use sim ou não.');
    const temPrazo = ['prazoTipo', 'prazoMeses', 'prazoDia', 'prazoMes', 'prazoTexto'].some((k) => dto[k] !== undefined);
    const p = temPrazo ? prazoDoCorpo(dto) : null;
    const norma = dto.norma !== undefined ? texto(dto.norma, 'Norma', 3, 300) : undefined;
    if (norma === null) throw erro('Escreva qual é a norma.', 'REGRA_SEM_NORMA');
    const normaUrl = dto.normaUrl !== undefined ? enderecoDaNorma(dto.normaUrl) : undefined;
    const folga = dto.folgaDias !== undefined ? inteiro(dto.folgaDias, 'Folga sugerida', 0, 365) : undefined;
    const observacao = dto.observacao !== undefined ? texto(dto.observacao, 'Observação', 1, 1000) : undefined;
    await this.db.transaction(async (tx: any) => {
      const a = await this.lerRegra(id, tx, true);
      if (Number(a.versao) !== versao) throw mudou();
      if (p) exigirEmPalavras(a.tipo, p);
      const novo = {
        ...(p ?? { prazoTipo: a.prazoTipo, prazoMeses: a.prazoMeses, prazoDia: a.prazoDia, prazoMes: a.prazoMes, prazoTexto: a.prazoTexto }),
        norma: norma ?? a.norma,
        normaUrl: normaUrl === undefined ? (a.normaUrl ?? null) : normaUrl,
        folgaDias: folga === undefined ? (a.folgaDias ?? null) : folga,
        observacao: observacao === undefined ? (a.observacao ?? null) : observacao,
        ativa: dto.ativa === undefined ? !!a.ativa : dto.ativa,
      };
      conferirOQueNaoVence(a.tipo, novo, novo.folgaDias);
      const de: Record<string, unknown> = {};
      const para: Record<string, unknown> = {};
      const anotar = (campo: string, antes: unknown, depois: unknown) => {
        if ((antes ?? null) === (depois ?? null)) return;
        de[campo] = antes ?? null;
        para[campo] = depois ?? null;
      };
      anotar('prazo', prazoNaTela(a), prazoNaTela(novo));
      anotar('folga', a.folgaDias, novo.folgaDias);
      anotar('norma', a.norma, novo.norma);
      anotar('endereco', a.normaUrl, novo.normaUrl);
      anotar('observacao', a.observacao, novo.observacao);
      anotar('ligada', !!a.ativa, novo.ativa);
      if (!Object.keys(para).length) return;
      const pedeConferencia = !!a.conferidaEm && ('prazo' in para || 'norma' in para);
      await tx.execute(sql`
        update vencimento_regra set prazo_tipo = ${novo.prazoTipo}, prazo_meses = ${novo.prazoMeses}, prazo_dia = ${novo.prazoDia}, prazo_mes = ${novo.prazoMes},
               prazo_texto = ${novo.prazoTexto}, folga_dias = ${novo.folgaDias}, norma = ${novo.norma}, norma_url = ${novo.normaUrl},
               observacao = ${novo.observacao}, ativa = ${novo.ativa},
               ${pedeConferencia ? sql`conferida_em = null, conferida_por = null, conferida_por_nome = null,` : sql``}
               versao = versao + 1, atualizado_por_nome = ${autor?.nome ?? null}, atualizado_em = clock_timestamp()
         where id = ${a.id}::uuid`);
      await inserirAuditoriaDaDistribuicao(tx, autor, 'regra_vencimento_editou', a.id, {
        papel: a.tipo,
        onde: lugarNaTela(a),
        de,
        para,
        ...(pedeConferencia ? { conferenciaTirada: a.conferidaEm } : {}),
      });
    });
    return this.uma(id);
  }

  /** "Conferi a norma hoje": a data de hoje, com quem conferiu. Vale para a regra que a tela mostrou (`versao`). */
  async conferir(id: string, dtoCru: unknown, autor: AutorDaDistribuicao | null) {
    const dto = soOsCampos(dtoCru, ['versao']);
    const versao = this.versaoDoCorpo(dto.versao);
    const hoje = this.hoje();
    const quem = autor?.id ?? autor?.sub ?? null;
    await this.db.transaction(async (tx: any) => {
      const a = await this.lerRegra(id, tx, true);
      // A mesma conferência chegando de novo (a resposta se perdeu na rede): já está feita, nada se repete.
      if (Number(a.versao) === versao + 1 && a.conferidaEm === hoje && quem && a.conferidaPor === quem) return;
      if (Number(a.versao) !== versao) throw mudou();
      if (!a.ativa) throw new ConflictException({ message: 'Esta regra está desligada. Ligue antes de conferir.', code: 'REGRA_DESLIGADA' });
      await tx.execute(sql`
        update vencimento_regra set conferida_em = ${hoje}::date, conferida_por = ${quem}::uuid, conferida_por_nome = ${autor?.nome ?? null},
               versao = versao + 1, atualizado_por_nome = ${autor?.nome ?? null}, atualizado_em = clock_timestamp()
         where id = ${a.id}::uuid`);
      await inserirAuditoriaDaDistribuicao(tx, autor, 'regra_vencimento_conferiu', a.id, {
        papel: a.tipo,
        onde: lugarNaTela(a),
        prazo: prazoNaTela(a),
        norma: a.norma,
        em: hoje,
        antes: a.conferidaEm ?? null,
      });
    });
    return this.uma(id);
  }

  private versaoDoCorpo(v: unknown): number {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw erro('Abra a regra de novo antes de gravar.', 'REGRA_SEM_VERSAO');
    return v;
  }

  // ───────────────────────────── as lojas e as dependências ─────────────────────────────

  /**
   * As regras ligadas (a escolha por lugar e pela conferência é de `regraDoLugar`). Sem a migration, nenhuma. Quem já está numa transação passa a
   * dela em `ex`, aqui e nas lojas: outra conexão no meio dela pode esperar para sempre (V136).
   */
  async ligadas(ex: Pick<DrizzleDB, 'execute'> = this.db): Promise<Regra[]> {
    try {
      return linhas(await ex.execute(sql`select ${COLUNAS} from vencimento_regra r where r.ativa order by r.id`)) as Regra[];
    } catch (e) {
      if (codigoDoErro(e) === '42P01') return [];
      throw e;
    }
  }

  private async cidades(): Promise<CidadeComRegra[]> {
    return linhas(
      await this.db.execute(sql`select distinct uf, codigo_municipio as "codigoMunicipio", municipio from vencimento_regra where abrangencia = 'cidade'`),
    ) as CidadeComRegra[];
  }

  /**
   * A cidade de cada loja: a configuração fiscal da loja; depois, o endereço do cardápio dela. A configuração da empresa
   * inteira (sem loja) só serve à empresa de uma loja só — com duas, não se sabe de qual das duas ela fala.
   */
  async lugaresDasLojas(
    tenantId: string,
    lojas: readonly string[],
    regras: readonly Regra[],
    ex: Pick<DrizzleDB, 'execute'> = this.db,
  ): Promise<Map<string, LugarNaTela>> {
    const saida = new Map<string, LugarNaTela>(lojas.map((l) => [l, { lugar: null, cidade: null }]));
    if (!lojas.length) return saida;
    const cadastros = linhas(
      await ex.execute(sql`
        select 'fiscal' as de, unidade_id::text as "unidadeId", uf, codigo_municipio as "codigoMunicipio", municipio
          from fiscal_config where tenant_id = ${tenantId}::uuid
        union all
        select 'cardapio', unidade_id::text, end_estado, null, end_cidade
          from cardapio_config where tenant_id = ${tenantId}::uuid`),
    );
    const [{ n }] = linhas(await ex.execute(sql`select count(*)::int as n from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null`));
    const lojaUnica = Number(n) === 1;
    const cidades: CidadeComRegra[] = regras
      .filter((r) => r.abrangencia === 'cidade')
      .map((r) => ({ uf: r.uf!, codigoMunicipio: Number(r.codigoMunicipio), municipio: r.municipio! }));
    for (const loja of lojas) {
      const daLoja = (de: string) => cadastros.find((c) => c.de === de && c.unidadeId === loja);
      const daEmpresa = (de: string) => (lojaUnica ? cadastros.find((c) => c.de === de && !c.unidadeId) : null);
      const lugar = lugarDaLoja([daLoja('fiscal'), daEmpresa('fiscal'), daLoja('cardapio'), daEmpresa('cardapio')], cidades);
      saida.set(loja, { lugar, cidade: lugar?.municipio ? `${lugar.municipio}, ${lugar.uf}` : null });
    }
    return saida;
  }

  /**
   * As regras para a vigilância das dependências (Console › Dependências): as que esperam uma conferência nova primeiro. A
   * nunca conferida não entra: ela não está em uso. A do vale também não: ela se lê no dia em que uma loja pede, e a lista das regras já mostra
   * quem espera. Sem rede e sem rotina: é a conta dos 180 dias na hora de abrir a tela.
   */
  async paraAsDependencias(): Promise<Array<{ papel: string; onde: string; norma: string; situacao: SituacaoDaRegra; conferidaEm: string; valeAte: string }> | null> {
    const hoje = this.hoje();
    try {
      const lidas = linhas(
        await this.db.execute(sql`
          select ${COLUNAS} from vencimento_regra r where r.ativa and r.conferida_em is not null and r.tipo <> ${TIPO_DO_VALE} order by r.conferida_em, r.id limit ${LIMITE_DA_LISTA}`),
      );
      return lidas.map((l) => ({
        papel: nomeDoTipo(l.tipo),
        onde: lugarNaTela(l),
        norma: String(l.norma),
        situacao: situacaoDaRegra(l.conferidaEm, hoje),
        conferidaEm: l.conferidaEm,
        valeAte: valeAte(l.conferidaEm),
      }));
    } catch (e) {
      if (codigoDoErro(e) === '42P01') return null;
      throw e;
    }
  }
}

const ROTULO_DO_CAMPO: Record<string, string> = {
  prazo: 'o prazo',
  folga: 'a folga',
  norma: 'a norma',
  endereco: 'o endereço da norma',
  observacao: 'a observação',
};

/** A linha do histórico, montada da auditoria (o antes e o depois só do prazo, da folga e da norma: o resto é texto longo). */
export function fraseDoHistorico(acao: string, detalhe: Record<string, any> | null | undefined): string {
  const d = detalhe ?? {};
  if (acao === 'regra_vencimento_criou') return 'Criou a regra.';
  if (acao === 'regra_vencimento_conferiu') return 'Conferiu a norma.';
  const de = d.de ?? {};
  const para = d.para ?? {};
  const partes: string[] = [];
  for (const campo of Object.keys(para)) {
    if (campo === 'ligada') {
      partes.push(para.ligada ? 'ligou a regra' : 'desligou a regra');
      continue;
    }
    const rotulo = ROTULO_DO_CAMPO[campo] ?? campo;
    const valor = (v: unknown) => (v === null || v === undefined ? 'a do papel' : campo === 'folga' ? `${v} dias` : String(v));
    partes.push(campo === 'observacao' || campo === 'endereco' ? `mudou ${rotulo}` : `mudou ${rotulo} de ${valor(de[campo])} para ${valor(para[campo])}`);
  }
  if (!partes.length) return 'Mudou a regra.';
  const t = partes.join('; ');
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}.${d.conferenciaTirada ? ' A conferência antiga deixou de valer.' : ''}`;
}
