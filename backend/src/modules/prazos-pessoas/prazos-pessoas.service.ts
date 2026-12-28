import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { avisoDeHoje, type AvisoDoPrazo } from './avisos-dos-prazos';
import { prazoDaRescisao, somarDias } from './contas-dos-prazos';
import { convencaoDaLoja, lerConvencoes, paraAGaveta, paraALista, type ConvencaoLida } from './convencao.leitura';
import { lerDetalhes, lerHistorico } from './detalhes-da-gaveta';
import { dialogoDa, type DialogoDaAcao } from './dialogos-da-gaveta';
import { FiltroDosPrazosDto } from './dto/prazos-pessoas.dto';
import { datasDasFerias, periodoDeFerias } from './ferias';
import { diasDas } from './ferias-em-aberto';
import { escreverOAviso, type AvisoEscrito, type UmPorCento } from './frases-do-aviso';
import { corpoDaGaveta, SEM_DETALHES, type AcaoDaGaveta, type ContextoDaGaveta, type CorpoDaGaveta, type DetalhesDaGaveta } from './gaveta-do-prazo';
import type { PassoDoHistorico } from './historico-dos-prazos';
import {
  faltaNaRescisao, frasePedindo, linhaDaConvencao, linhasDaPessoa, naOrdem, oQueFalta, parteDaExperiencia, PEDE, pedeAgora, recortar, TIPOS_DE_PRAZO,
  type ContagemDosPrazos, type LinhaDoPrazo, type LojaDosPrazos, type RegrasDaLista, type TipoDePrazo,
} from './linhas-dos-prazos';
import { papelDaRenovacao, papelDasFerias, papelDoFimDaExperiencia, type Papel, type QuemAssina } from './papeis';
import { foraDaLista } from './prazos-pessoas-dados.service';
import {
  conflito, ehPresidente, empresaEContador, exigirDisponivel, lerAjustes, linhas, naoAchei, oQueVe, podeGravar, podeMexer, prazosParaEla, versaoDe,
  type Executor, type Visao,
} from './prazos-pessoas.comum';
import { lerEquipe, lerLojas, type EquipeLida, type Lojas, type PessoaLida } from './prazos-pessoas.leitura';
import { diaComSemana, quantoFalta, SEMANA } from './textos';

// A LISTA E A GAVETA dos prazos. Tudo sai de uma leitura só (`lerODia`): a lista, a contagem, "pedem você", a gaveta, o papel, o aviso e a
// conferência de quem grava olham as mesmas linhas (V74).

// ─── O dia ───────────────────────────────────────────────────────────────────

export interface ODia {
  visao: Visao;
  lojas: Lojas;
  hoje: string;
  equipe: EquipeLida;
  /** As que quem pede vê: a da loja dele, ou todas as que têm loja. */
  convencoes: ConvencaoLida[];
  regras: RegrasDaLista;
  linhas: LinhaDoPrazo[];
}

/** Os prazos de hoje, como quem pede os vê. `pessoas`: só destas (lista vazia: de ninguém, só a convenção). */
export async function lerODia(ex: Executor, visao: Visao, agora: Date, pessoas?: readonly string[]): Promise<ODia> {
  const lojas = await lerLojas(ex, visao.tenantId, agora);
  const equipe = await lerEquipe(ex, visao, lojas, agora, pessoas);
  const convencoes = (await lerConvencoes(ex, visao, lojas)).filter((c) => (visao.unidade ? c.lojas.includes(visao.unidade) : c.lojas.length > 0));
  const { hoje } = lojas.de(visao.unidade);
  const regras: RegrasDaLista = {
    resolvidos: equipe.estado.resolvidos, adiados: equipe.estado.adiados, comValores: visao.comValores, afastamentoCom: visao.ajustes.afastamentoCom,
  };
  // O gerente vê a data-base da loja dele, sem o nome das outras.
  const queAparecem = visao.comValores || !visao.unidade ? lojas : { todas: lojas.todas.filter((l) => l.id === visao.unidade) };
  const daConvencao = convencoes.map((c) => linhaDaConvencao(paraALista(c, queAparecem), hoje, regras)).filter((l): l is LinhaDoPrazo => l !== null);
  return { visao, lojas, hoje, equipe, convencoes, regras, linhas: [...equipe.pessoas.flatMap((x) => linhasDaPessoa(x.p, x.loja, regras)), ...daConvencao] };
}

// ─── Uma linha aberta ──────────────────────────────────────────────────────────

const ID_DA_LINHA = new RegExp(`^(${TIPOS_DE_PRAZO.join('|')})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`);

export interface PrazoAberto {
  l: LinhaDoPrazo;
  /** De quem é. Nula na data-base, que é da convenção. */
  x: PessoaLida | null;
  loja: LojaDosPrazos;
  /** A convenção da loja dela, ou a própria. */
  c: ConvencaoLida | null;
  contexto: ContextoDaGaveta;
  corpo: CorpoDaGaveta;
  /** Quem pede pode mexer neste prazo. */
  mexe: boolean;
  versao: string;
}

/** O que a pessoa viu da linha: mudou uma destas, ela confere de novo antes de gravar (V141). */
export const versaoDaLinha = (l: LinhaDoPrazo): string => versaoDe([l.id, l.chave, l.titulo, l.sub, l.marca, l.data, l.seguro, l.adiadoAte]);

/** Os prazos em que o gerente tem o que fazer: combinar as férias, entregar o papel, cobrir os turnos, e o exame e os papéis de quem saiu. */
const DA_GERENCIA: readonly TipoDePrazo[] = ['ferias', 'papel', 'pai', 'rescisao'];

/** Quanto custa cada 1% do reajuste, nas lojas em que a convenção vale. Quem recebe por hora não tem salário e não entra. */
function umPorCento({ convencoes, equipe }: ODia, l: LinhaDoPrazo): UmPorCento | null {
  const lojas = convencoes.find((c) => l.id === `base_${c.id}`)?.lojas ?? [];
  const daqui = equipe.pessoas.filter((x) => !x.p.saiuEm && x.loja.id !== null && lojas.includes(x.loja.id));
  const salarios = daqui.flatMap((x) => (x.p.salario === null ? [] : [x.p.salario]));
  if (!salarios.length) return null;
  return { centavos: Math.round(salarios.reduce((s, v) => s + v, 0) / 100), faltam: daqui.filter((x) => oQueFalta(x.p, true, x.loja.hoje).includes('salario')).length };
}

/** O aviso pronto para mandar, com a hora da loja e a quem ele pode ir. */
export interface AvisoParaMandar extends AvisoDoPrazo, AvisoEscrito {
  /** O dia na loja. */
  hoje: string;
  fuso: string | null;
  /** Não é da gerência: o prazo só se resolve com o presidente, é de alguém do nível dela, ou o ajuste está desligado. */
  soPresidente: boolean;
  /** A empresa tem mais de uma loja: quem é da gerência e não tem loja não vê os prazos de nenhuma. */
  variasLojas: boolean;
}

/** Os botões que só olham: valem para quem só lê. */
const SO_OLHAM = ['imprimir', 'ver_convencao'] as const;
const soOlha = (a: AcaoDaGaveta): boolean => (SO_OLHAM as readonly string[]).includes(a.chave);

/** De quem é uma linha: a das férias com data é achada pelo registro da Escala. */
async function donoDaLinha(ex: Executor, tenantId: string, tipo: TipoDePrazo, id: string): Promise<string[]> {
  if (tipo === 'base') return [];
  if (tipo !== 'papel' && tipo !== 'pagar') return [id];
  const [l] = linhas(await ex.execute(sql`select colaborador_id::text as de from dia_especial where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`));
  return l?.de ? [l.de] : [];
}

/**
 * O prazo pelo id da linha, se ele existe hoje para quem pede. Nulo: já foi resolvido, é de outra loja ou nunca existiu, e a resposta é a
 * mesma. `comDetalhes`: lê também o ponto e a Escala, para a gaveta.
 */
export async function abrirPrazo(ex: Executor, u: AuthUser, visao: Visao, id: string, agora: Date, comDetalhes = false): Promise<PrazoAberto | null> {
  const [, tipo, dono] = ID_DA_LINHA.exec(String(id ?? '').toLowerCase()) ?? [];
  if (!tipo) return null;
  const dia = await lerODia(ex, visao, agora, await donoDaLinha(ex, visao.tenantId, tipo as TipoDePrazo, dono));
  const l = dia.linhas.find((y) => y.id === `${tipo}_${dono}`);
  if (!l) return null;
  const x = dia.equipe.pessoas.find((y) => y.p.id === l.colaboradorId) ?? null;
  const loja = x?.loja ?? dia.lojas.de(visao.unidade);
  const c = x ? convencaoDaLoja(dia.convencoes, loja.id, dia.lojas) : (dia.convencoes.find((y) => y.id === dono) ?? null);
  const detalhes: DetalhesDaGaveta = comDetalhes && x ? await lerDetalhes(ex, visao.tenantId, l, x, agora) : SEM_DETALHES;
  const contexto: ContextoDaGaveta = {
    hoje: loja.hoje, pessoa: x?.p ?? null, loja, convencao: paraAGaveta(c, x?.p.piso?.centavos ?? null), detalhes,
    comValores: visao.comValores, ehPresidente: ehPresidente(u), comRecado: visao.ajustes.prepararRecado,
  };
  const mexe = podeGravar(u) && (x ? podeMexer(u, { id: x.p.id, nivel: x.nivel }) : ehPresidente(u));
  const corpo = corpoDaGaveta(l, contexto);
  return { l, x, loja, c, contexto, corpo: mexe ? corpo : { ...corpo, acoes: corpo.acoes.filter(soOlha) }, mexe, versao: versaoDaLinha(l) };
}

// ─── O que a tela recebe ───────────────────────────────────────────────────────────

export interface DiaNaTela {
  dia: string;
  /** "quarta, em 2 dias". */
  quando: string;
}
export interface PrazoNaTela {
  id: string;
  versao: string;
  tipo: TipoDePrazo;
  colaboradorId: string | null;
  quem: string;
  meta: string;
  titulo: string;
  sub: string;
  marca: string | null;
  situacao: LinhaDoPrazo['situacao'];
  seguro: DiaNaTela | null;
  data: DiaNaTela | null;
  adiadoAte: string | null;
}
export interface GavetaDoPrazo extends PrazoNaTela, Omit<CorpoDaGaveta, 'acoes'> {
  acoes: Array<AcaoDaGaveta & { dialogo: DialogoDaAcao | null }>;
  /** O comprovante da rescisão está guardado, e quem pede pode abri-lo. */
  comComprovante: boolean;
  historico: { total: number; itens: PassoDoHistorico[] };
}
export interface ListaDosPrazos {
  hoje: string;
  comValores: boolean;
  /** Falso para o suporte da DMS, que só lê. */
  podeGravar: boolean;
  /** Para o filtro: só quando quem pede vê mais de uma. */
  lojas: Array<{ id: string; nome: string }>;
  pedem: { quantos: number; ate: string; itens: Array<{ id: string; quem: string; frase: string }> };
  /** Quando nada pede: a frase do próximo. */
  proximo: string | null;
  contagem: ContagemDosPrazos;
  linhas: PrazoNaTela[];
  /** Os três dados de cada um: quantos estão prontos. */
  dados: { todos: number; faltam: number };
  foraDaLista: ReturnType<typeof foraDaLista>;
}

/** A pessoa no seletor de uma tela: "Bruno Nunes", "Cozinheiro · Loja Centro". */
export interface CartaoDaPessoa {
  id: string;
  nome: string;
  meta: string;
}
export const cartaoDaPessoa = ({ p, loja }: PessoaLida): CartaoDaPessoa => ({ id: p.id, nome: p.nome, meta: [p.funcao, loja.nome].filter(Boolean).join(' · ') });
/** Uma pessoa e os prazos dela, pelo id da linha, na ordem da tela. */
export interface PessoaComPrazos extends CartaoDaPessoa {
  loja: string | null;
  /** O dia na loja dela. */
  hoje: string;
  linhas: string[];
}

const diaNaTela = (dia: string | null, hoje: string): DiaNaTela | null =>
  dia ? { dia, quando: `${SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${quantoFalta(dia, hoje)}` } : null;

export const prazoNaTela = (l: LinhaDoPrazo, hoje: string): PrazoNaTela => ({
  id: l.id, versao: versaoDaLinha(l), tipo: l.tipo, colaboradorId: l.colaboradorId, quem: l.quem, meta: l.meta, titulo: l.titulo, sub: l.sub, marca: l.marca, situacao: l.situacao,
  seguro: diaNaTela(l.seguro, hoje), data: diaNaTela(l.data, hoje), adiadoAte: l.adiadoAte,
});

/** "O próximo é a data-base da convenção, em segunda, 01/03/2027." Só entre os que têm dia, de hoje em diante. */
function fraseDoProximo(todas: readonly LinhaDoPrazo[], hoje: string): string | null {
  const diaDe = (l: LinhaDoPrazo): string => l.seguro ?? l.data ?? '';
  const [l] = todas.filter((y) => y.situacao !== 'falta' && diaDe(y) >= hoje).sort((a, b) => diaDe(a).localeCompare(diaDe(b)) || a.id.localeCompare(b.id));
  if (!l) return null;
  const dia = diaComSemana(l.tipo === 'base' ? l.data! : diaDe(l), hoje);
  return l.tipo === 'base' ? `O próximo é a data-base da convenção, em ${dia}.` : `O próximo é de ${l.quem}. ${l.titulo}, até ${dia}.`;
}

@Injectable()
export class PrazosPessoasService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Se a tela existe para esta pessoa (o menu usa a mesma régua, em `/modulos/meus`). */
  async disponibilidade(u: AuthUser): Promise<{ disponivel: boolean }> {
    return { disponivel: await prazosParaEla(this.db, u) };
  }

  /** A lista do filtro, com quantos há em cada situação e o que pede a pessoa agora. */
  async lista(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()): Promise<ListaDosPrazos> {
    exigirDisponivel();
    const f = lerPelaPorta(FiltroDosPrazosDto, consulta);
    const visao = await oQueVe(this.db, u, unidade);
    const { hoje, equipe, lojas, linhas: todas } = await lerODia(this.db, visao, agora);
    const filtro = { grupo: f.tipo ?? null, loja: visao.unidade ? null : (f.loja ?? null), busca: f.busca ?? '' };
    const { linhas: doFiltro, contagem } = recortar(todas, { ...filtro, situacao: f.situacao ?? null });
    // O que pede agora não muda com o filtro: quem filtrou por férias não pode perder a rescisão de hoje.
    const pedem = recortar(todas, { grupo: null, loja: null, busca: '', situacao: null }).linhas.filter((l) => pedeAgora(l, hoje));
    const daCasa = equipe.pessoas.filter((x) => !x.p.saiuEm);
    return {
      hoje, comValores: visao.comValores, podeGravar: podeGravar(u),
      lojas: visao.unidade || lojas.todas.length < 2 ? [] : lojas.todas.map((l) => ({ id: l.id!, nome: l.nome })),
      pedem: { quantos: pedem.length, ate: somarDias(hoje, PEDE), itens: pedem.map((l) => ({ id: l.id, quem: l.quem, frase: frasePedindo(l, hoje) })) },
      proximo: pedem.length ? null : fraseDoProximo(todas, hoje),
      contagem, linhas: doFiltro.map((l) => prazoNaTela(l, hoje)),
      dados: { todos: daCasa.length, faltam: daCasa.filter((x) => oQueFalta(x.p, visao.comValores, x.loja.hoje).length > 0).length },
      foraDaLista: foraDaLista(equipe),
    };
  }

  /** Quem quem pede vê, com os prazos de cada um. É por aqui que o Mister acha a pessoa pelo nome, sem que a IA veja um código. */
  async pessoas(u: AuthUser, unidade: string | null, agora = new Date()): Promise<{ hoje: string; pessoas: PessoaComPrazos[]; daConvencao: string[] }> {
    exigirDisponivel();
    const { hoje, equipe, linhas: todas } = await lerODia(this.db, await oQueVe(this.db, u, unidade), agora);
    const emOrdem = naOrdem(todas);
    const de = (id: string | null): string[] => emOrdem.filter((l) => l.colaboradorId === id).map((l) => l.id);
    return { hoje, pessoas: equipe.pessoas.map((x) => ({ ...cartaoDaPessoa(x), loja: x.loja.id, hoje: x.loja.hoje, linhas: de(x.p.id) })), daConvencao: de(null) };
  }

  async gaveta(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<GavetaDoPrazo> {
    const g = await this.gavetaOuNada(u, unidade, id, agora);
    if (!g) throw naoAchei('Este prazo não está mais na lista.', 'PRAZO_NAO_ENCONTRADO');
    return g;
  }

  /** A chave da situação de agora: é por ela que um aviso antigo sabe se ainda fala da mesma coisa. Nula: o prazo saiu da lista. */
  async chaveDeAgora(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<string | null> {
    exigirDisponivel();
    return (await abrirPrazo(this.db, u, await oQueVe(this.db, u, unidade), id, agora))?.l.chave ?? null;
  }

  /** A gaveta como está agora. Nula: o prazo saiu da lista. */
  async gavetaOuNada(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<GavetaDoPrazo | null> {
    exigirDisponivel();
    const visao = await oQueVe(this.db, u, unidade);
    const a = await abrirPrazo(this.db, u, visao, id, agora, true);
    if (!a) return null;
    const { topo, partes, acoes, fontes } = a.corpo;
    return {
      ...prazoNaTela(a.l, a.loja.hoje), topo, partes, fontes,
      acoes: acoes.map((x) => ({ ...x, dialogo: dialogoDa(x.chave, a.l, a.contexto) })),
      comComprovante: visao.comValores && a.l.tipo === 'rescisao' && a.x!.p.rescisao.comComprovante,
      historico: await lerHistorico(this.db, u, visao, a.l, a.mexe, a.loja.hoje, agora),
    };
  }

  /** O papel que a pessoa assina, quando este prazo tem um: o aviso de férias, a renovação ou o fim da experiência. */
  async papel(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<Papel> {
    exigirDisponivel();
    const a = await abrirPrazo(this.db, u, await oQueVe(this.db, u, unidade), id, agora);
    if (!a?.x) throw naoAchei('Este prazo não está mais na lista.', 'PRAZO_NAO_ENCONTRADO');
    const { p } = a.x;
    if (!a.corpo.acoes.some((x) => x.chave === 'imprimir')) throw conflito('Este prazo não tem papel para imprimir agora.', 'SEM_PAPEL');
    const { empresa } = await empresaEContador(this.db, u.tenantId);
    const q: QuemAssina = { empresa, loja: a.loja.nome, pessoa: p.nome, funcao: p.funcao };
    if (a.l.tipo === 'papel') {
      const m = p.naEscala.find((x) => a.l.id === `papel_${x.id}`)!;
      const dias = diasDas(m);
      return papelDasFerias(q, datasDasFerias(m.comeca, dias, a.loja.feriadosDaCidade), dias, m.combinada && p.admissao ? periodoDeFerias(p.admissao, m.combinada.periodo) : null);
    }
    const e = p.experiencia!;
    const { fim } = parteDaExperiencia(e, a.loja.hoje);
    return e.encerraEm === fim
      ? papelDoFimDaExperiencia(q, { entrou: p.admissao!, fim, pagarAte: prazoDaRescisao(fim, a.loja.feriadosDaCidade).seguro })
      : papelDaRenovacao(q, { entrou: p.admissao!, fim: e.fim1, vaiAte: e.fim2 });
  }

  /**
   * O que avisar hoje, da empresa inteira, na ordem da lista. Ninguém manda daqui: quem manda é a volta dos avisos do Mister. `exameComASaude`:
   * nesta empresa, o exame de saída já é avisado pela saúde e segurança.
   */
  async paraAvisar(tenantId: string, agora = new Date(), { exameComASaude = false } = {}): Promise<AvisoParaMandar[]> {
    exigirDisponivel();
    const ajustes = await lerAjustes(this.db, tenantId);
    const dia = await lerODia(this.db, { tenantId, unidade: null, comValores: true, ajustes }, agora);
    const avisos: AvisoParaMandar[] = [];
    for (const l of naOrdem(dia.linhas)) {
      const x = dia.equipe.pessoas.find((y) => y.p.id === l.colaboradorId) ?? null;
      const loja = x?.loja ?? dia.lojas.de(null);
      const a = avisoDeHoje(l, ajustes, loja.hoje);
      if (!a) continue;
      // Só falta o exame, e dele já avisam: a rescisão não tem o que dizer.
      if (l.tipo === 'rescisao' && exameComASaude && x && !faltaNaRescisao(x.p.rescisao, false).length) continue;
      // O ponto e a Escala só se leem das linhas que têm o que avisar.
      const detalhes = x ? await lerDetalhes(this.db, tenantId, l, x, agora) : SEM_DETALHES;
      avisos.push({
        ...a,
        ...escreverOAviso(l, {
          hoje: loja.hoje, pessoa: x?.p ?? null, loja, convencao: null, detalhes, comRecado: ajustes.prepararRecado, umPorCento: l.tipo === 'base' ? umPorCento(dia, l) : null,
          exameComASaude,
        }),
        hoje: loja.hoje, fuso: dia.lojas.fusoDe(loja.id),
        soPresidente: !ajustes.gerenciaVe || !DA_GERENCIA.includes(l.tipo) || !x || ['presidente', 'gerente'].includes(x.nivel), variasLojas: dia.lojas.todas.length > 1,
      });
    }
    return avisos;
  }
}
