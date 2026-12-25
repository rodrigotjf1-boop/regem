import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuthUser } from '../../../auth/auth-user';
import { somarMeses } from '../../vencimento-regras/vencimento-regras';
import { dataNaTela, tipoDePapel } from '../vencimentos.regras';
import { VencimentosService, erro, idOpcional, linhas, soOsCampos, sqlQuemVe, type Loja } from '../vencimentos.service';
import { oQueVale } from './aditivo';
import { ajustesDoLeitor } from './ajustes-do-leitor';
import { ehPergunta } from './conferidas';
import { mudancaPorDia, type ConsumoDoMes } from './contas';
import { mesEmTexto, quantidadeEmTexto, type CampoLido } from './ficha';
import { LeitorService } from './leitor.service';
import { TIPOS_COM_FICHA, TIPOS_DE_CONSUMO, type TipoDeConsumo } from './leitor.regras';
import { juntarAFicha, semOsAditivos } from './leitor.sql';
import { COLUNAS_DO_CONSUMO, linhaDoConsumo, mudancaDaVenda, soDoPapelQueVe } from './o-que-a-loja-tem';
import { vendaFalada } from './para-conferir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (LD1) — AS DUAS CONSULTAS, só leitura:
//   • o consumo da loja, mês a mês (LD-8): por DIA de leitura, porque os meses têm tamanhos diferentes, contra o mesmo mês do
//     ano anterior;
//   • a pergunta ao papel (LD-11): o que está na ficha, com a página. O Mister responde por aqui, e o que não está na ficha ele
//     não sabe — por isso a resposta diz também o que ficou sem ler e os papéis que ninguém leu ainda (V37).
// As duas seguem quem abre cada papel (VD-2); o valor em reais do consumo, "Ver valores em R$".

/** O mês de agora e o mesmo do ano passado cabem na primeira vista. */
const MESES_NA_TELA = 13;
const MAX_MESES = 24;
/** Um papel tem até uns 20 campos: três por vez cabem inteiros na conversa. */
const FICHAS_POR_VEZ = 3;
const NOME_DO_CONSUMO: Record<TipoDeConsumo, string> = { luz: 'Luz', agua: 'Água', gas: 'Gás' };

export interface MesDeConsumo {
  /** "2026-12". */
  mes: string;
  nome: string;
  dias: number;
  de: string | null;
  ate: string | null;
  consumo: number;
  medida: string;
  consumoEmTexto: string;
  porDia: number;
  porDiaEmTexto: string;
  valor: number | null;
  /** Quanto por cento por dia, contra o mesmo mês do ano anterior. `null` = sem o que comparar. */
  mudou: number | null;
  papelId: string | null;
}
export interface SerieDeConsumo {
  unidadeId: string;
  loja: string;
  tipo: TipoDeConsumo;
  nome: string;
  meses: MesDeConsumo[];
  /** Do último mês lido: "Dezembro de 2026 gastou 19% a mais por dia que dezembro de 2025. A venda subiu 4%." */
  frase: string | null;
  acimaDoNormal: boolean;
}

const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '').toLowerCase();
/** As palavras que só ligam a pergunta: "qual é o piso do garçom?" procura por "piso" e "garcom". */
const SO_LIGAM = /^(?:qua(?:l|is|ndo|nt[ao]s?)|que|quem|onde|como|por|pel[ao]s?|para|com|sem|sobre|uma?s?|uns|[dn][ao]s|tem|diz|meus?|minhas?|noss[ao]s?)$/;
/** As palavras da busca, sem acento: as de 3 letras ou mais e as que têm número ("0417/2026" fica inteira). */
export function palavrasDaBusca(v: unknown): string[] {
  const t = typeof v === 'string' ? semAcento(v.trim().slice(0, 80)) : '';
  const todas = [...new Set(t.split(/[\s,;:!?"()]+/).filter(Boolean))];
  const boas = todas.filter((p) => (p.length >= 3 && !SO_LIGAM.test(p)) || /\d/.test(p)).slice(0, 8);
  return boas.length ? boas : t ? [t] : [];
}

const COM_ACENTO = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const SEM_ACENTO = 'aaaaaeeeeiiiiooooouuuucn';
const aspas = (t: string): string => `'${t.replace(/'/g, "''")}'`;
const NOME_DO_TIPO = `case p.tipo ${TIPOS_COM_FICHA.map((t) => `when '${t}' then ${aspas(tipoDePapel(t)?.nome ?? t)}`).join(' ')} end`;
/**
 * Tudo o que se procura no papel `p`, com a ficha dele em `f`: o nome, o número, quem emitiu, que papel é e o que foi lido dele e
 * dos aditivos dele. Sem acento pelo `translate`: em locale C, o `lower` do banco não baixa letra acentuada.
 */
const TEXTO_DO_PAPEL = sql.raw(`
  cross join lateral (
    select lower(translate(concat_ws(' ', p.nome, p.numero, p.orgao, ${NOME_DO_TIPO}, (
             select string_agg(concat_ws(' ', x.nome, c->>'rotulo', c->>'texto', c->>'trecho'), ' ')
               from (select null as nome, f.campos
                     union all
                     select (select px.nome from vencimento_papel px where px.id = fa.papel_id), fa.campos
                       from vencimento_ficha fa where fa.aditivo_de = p.id) x
              cross join lateral jsonb_array_elements(x.campos) c)),
             ${aspas(`${COM_ACENTO}${COM_ACENTO.toUpperCase()}'’`)}, '${SEM_ACENTO}${SEM_ACENTO}')) as texto
    offset 0) t`);

/** A frase do último mês. */
export function fraseDoConsumo(agora: Pick<ConsumoDoMes, 'mes'>, antes: Pick<ConsumoDoMes, 'mes'> | null, mudou: number | null, venda: number | null): string | null {
  if (!antes || mudou === null) return null;
  const quanto = mudou === 0 ? 'o mesmo por dia' : `${Math.abs(mudou)}% a ${mudou > 0 ? 'mais' : 'menos'} por dia`;
  return `${mesEmTexto(agora.mes)} gastou ${quanto} que ${minuscula(mesEmTexto(antes.mes))}.${venda === null ? '' : ` A venda ${vendaFalada(venda)}.`}`;
}

@Injectable()
export class LeitorConsultaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vencimentos: VencimentosService,
    private readonly leitor: LeitorService,
  ) {}

  // ───────────────────────────── o consumo por mês ─────────────────────────────

  async consumo(user: AuthUser, unidade: string | null, q: any): Promise<{ meses: number; series: SerieDeConsumo[] }> {
    this.leitor.exigirLigado();
    const d = soOsCampos(q, ['tipo', 'meses']);
    const tipo = TIPOS_DE_CONSUMO.find((t) => t === d.tipo) ?? null;
    if (d.tipo && !tipo) throw erro('O consumo é de luz, agua ou gas.', 'VENCIMENTO_INVALIDO');
    const meses = d.meses === undefined || d.meses === '' ? MESES_NA_TELA : Number(d.meses);
    if (!Number.isInteger(meses) || meses < 1 || meses > MAX_MESES) throw erro(`Escolha de 1 a ${MAX_MESES} meses.`, 'VENCIMENTO_INVALIDO');
    const lojas = await this.vencimentos.lojasDe(user, unidade);
    if (!lojas.length) return { meses, series: [] };

    const primeiroMes = (l: Loja): string => somarMeses(`${l.hoje.slice(0, 7)}-01`, 1 - meses);
    // Um ano a mais do que a tela mostra: é com ele que cada mês se compara.
    const desde = somarMeses(lojas.map(primeiroMes).sort()[0], -12);
    const lidas = linhas(
      await this.db.execute(sql`
        select c.unidade_id::text as "unidadeId", c.papel_id::text as "papelId", ${COLUNAS_DO_CONSUMO}
          from vencimento_consumo c
         where c.tenant_id = ${user.tenantId}::uuid and c.mes >= ${desde}::date
           and c.unidade_id in (${sql.join(
             lojas.map((l) => sql`${l.id}::uuid`),
             sql`, `,
           )})
           ${tipo ? sql`and c.tipo = ${tipo}` : sql``} ${soDoPapelQueVe(sqlQuemVe(user))}
         order by c.unidade_id, c.tipo, c.mes`),
    );
    const { consumoAcima } = await ajustesDoLeitor(this.db, user.tenantId);
    const verValores = user.categoria === 'presidente' || !!user.permissoes?.ver_financeiro;
    const series: SerieDeConsumo[] = [];
    for (const loja of lojas)
      for (const t of TIPOS_DE_CONSUMO) {
        const todos = lidas.filter((l) => l.unidadeId === loja.id && l.tipo === t).map((l) => ({ ...linhaDoConsumo(l), papelId: (l.papelId ?? null) as string | null }));
        const doAnoAntes = (c: ConsumoDoMes): ConsumoDoMes | null => todos.find((x) => x.mes === somarMeses(c.mes, -12)) ?? null;
        const naTela = todos.filter((c) => c.mes >= primeiroMes(loja));
        const ultimo = naTela[naTela.length - 1];
        if (!ultimo) continue;
        const antes = doAnoAntes(ultimo);
        const mudou = mudancaPorDia(ultimo, antes);
        // A venda dos dois períodos só com uma loja na tela: em "Todas as lojas" seriam duas somas por loja e por conta.
        const venda = antes && mudou !== null && verValores && lojas.length === 1 ? await mudancaDaVenda(this.db, user.tenantId, loja.id, ultimo, antes) : null;
        series.push({
          unidadeId: loja.id,
          loja: loja.nome,
          tipo: t,
          nome: NOME_DO_CONSUMO[t],
          meses: naTela.map((c) => {
            const porDia = Math.round((c.consumo / c.dias) * 10) / 10;
            return {
              mes: c.mes.slice(0, 7),
              nome: mesEmTexto(c.mes),
              dias: c.dias,
              de: c.de,
              ate: c.ate,
              consumo: c.consumo,
              medida: c.medida,
              consumoEmTexto: quantidadeEmTexto(c.consumo, c.medida),
              porDia,
              porDiaEmTexto: quantidadeEmTexto(porDia, c.medida),
              valor: verValores ? c.valor : null,
              mudou: mudancaPorDia(c, doAnoAntes(c)),
              papelId: c.papelId,
            };
          }),
          frase: fraseDoConsumo(ultimo, antes, mudou, venda),
          acimaDoNormal: mudou !== null && consumoAcima !== null && mudou >= consumoAcima,
        });
      }
    return { meses, series };
  }

  // ───────────────────────────── a pergunta ao papel ─────────────────────────────

  async fichas(user: AuthUser, unidade: string | null, q: any) {
    this.leitor.exigirLigado();
    const d = soOsCampos(q, ['tipo', 'busca', 'papelId']);
    const papelId = idOpcional(d.papelId, 'Papel');
    if (d.tipo && !TIPOS_COM_FICHA.includes(String(d.tipo))) throw erro(`Só estes papéis têm campos para consultar: ${TIPOS_COM_FICHA.join(', ')}.`, 'VENCIMENTO_TIPO_INVALIDO');
    const palavras = palavrasDaBusca(d.busca);
    const tipos: readonly string[] = d.tipo ? [String(d.tipo)] : TIPOS_COM_FICHA;
    const lojas = await this.vencimentos.lojasDe(user, unidade);
    if (!lojas.length) return { quantos: 0, papeis: [], aindaSemLer: [] };
    const achados = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.unidade_id::text as "unidadeId", p.tipo, p.nome, f.papel_id is not null as "temFicha", count(*) over ()::int as quantos
          from vencimento_papel p ${juntarAFicha} ${palavras.length ? TEXTO_DO_PAPEL : sql``}
         where p.tenant_id = ${user.tenantId}::uuid and p.apagado_em is null and p.substituido_em is null and p.situacao = 'guardado'
           and p.unidade_id in (${sql.join(
             lojas.map((l) => sql`${l.id}::uuid`),
             sql`, `,
           )})
           and p.tipo in (${sql.join(
             tipos.map((t) => sql`${t}`),
             sql`, `,
           )}) ${sqlQuemVe(user)}
           ${papelId ? sql`and p.id = ${papelId}::uuid` : semOsAditivos}
           ${
             palavras.length
               ? sql`and ${sql.join(
                   palavras.map((w) => sql`position(${w} in t.texto) > 0`),
                   sql` and `,
                 )}`
               : sql``
           }
         order by (f.papel_id is not null) desc, p.criado_em desc, p.id
         limit ${FICHAS_POR_VEZ}`),
    );
    const nomeDaLoja = (id: string): string => lojas.find((l) => l.id === id)!.nome;
    const nomeDoTipo = (t: string): string => tipoDePapel(t)?.nome ?? t;
    const ajustes = await ajustesDoLeitor(this.db, user.tenantId);
    const papeis: any[] = [];
    for (const l of achados) {
      const loja = lojas.find((x) => x.id === l.unidadeId)!;
      const conjunto = await this.leitor.conjunto(user, l.id, loja.hoje);
      const i = conjunto.findIndex((x) => x.id === l.id);
      // O contrato responde já com o que os aditivos mudaram; o aditivo perguntado pelo id, só com o que é dele.
      const juntos = i > 0 ? [conjunto[i]] : conjunto;
      if (i < 0 || !juntos.some((x) => x.temFicha)) continue;
      const vale = oQueVale(l.tipo, juntos);
      const onde = (c: CampoLido): string | null => {
        const aditivo = vale.de.get(c.chave)?.nome;
        if (c.origem !== 'papel') return aditivo ? `Preenchido pela loja em "${aditivo}"` : 'Preenchido pela loja';
        return aditivo ? (c.onde ? `${c.onde} de "${aditivo}"` : `Em "${aditivo}"`) : c.onde;
      };
      const aditivos = i ? [] : conjunto.slice(1);
      const { encerrado } = conjunto[i];
      papeis.push({
        papelId: l.id,
        papel: l.nome,
        tipo: nomeDoTipo(l.tipo),
        loja: loja.nome,
        ...(i ? { aditivoDe: conjunto[0].nome } : {}),
        ...(encerrado ? { jaResolvido: encerrado.frase } : {}),
        leu: vale.campos.map((c) => ({ rotulo: c.rotulo, texto: c.texto, onde: onde(c) })),
        semResposta: vale.perguntas.map((p) => ({ rotulo: p.rotulo, texto: p.texto })),
        datas: vale.datas.map((x) => ({ nome: x.nome, dia: dataNaTela(x.dia), conta: x.conta, ultimoDiaSeguro: x.diaSeguro ? dataNaTela(x.diaSeguro) : null })),
        ...(aditivos.length
          ? { aditivos: aditivos.map((a) => ({ papel: a.nome, mudou: (vale.mudou.get(a.id) ?? []).map((m) => ({ rotulo: m.rotulo, antes: m.antes, agora: m.texto })) })) }
          : {}),
        // O que alguém já conferiu não volta como pendência, e a pergunta sem resposta já está em `semResposta`.
        conferir: (await this.leitor.linhasDaGavetaDe(user, loja, l.tipo, conjunto, i, ajustes))
          .filter(({ linha, quem }) => !quem && !ehPergunta(linha.chave))
          .map(({ linha }) => ({ titulo: linha.titulo, texto: linha.texto, paraOAdvogado: linha.advogado })),
      });
    }
    return {
      /** Quantos papéis a pergunta achou; aqui vêm os `FICHAS_POR_VEZ` primeiros. */
      quantos: Number(achados[0]?.quantos ?? 0),
      papeis,
      aindaSemLer: achados.filter((x) => !x.temFicha).map((l) => ({ papelId: l.id, papel: l.nome, tipo: nomeDoTipo(l.tipo), loja: nomeDaLoja(l.unidadeId) })),
    };
  }
}
