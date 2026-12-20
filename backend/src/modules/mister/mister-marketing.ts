import { FUSO_OPERACAO, dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/relogio-no-fuso';
import { linkDoLiame } from '../integracao-api/marketing-resumo.regras';
import { semValoresNoTexto } from './mister-agente.regras';
import { LINKS_PARA_ABRIR_MAX, type LinkParaAbrir } from './mister-abrir';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MARKETING DA LOJA NO MISTER (PC11b do `docs/plano-mister-marketing.md`, aprovado pelo dono em 28/11/2026 com o protótipo P49
// `mockups/regem-mister-marketing.html` e as decisões D-PC-40 a D-PC-49 na recomendada). As regras puras da consulta
// `marketing_da_loja` e do bloco no resumo da semana; o SQL fica em `mister-marketing.leitura.ts`.
//
//  • O Mister lê o resumo GUARDADO (a tabela `marketing_resumo`, mig 541): nunca chama o Liame (D-PC-12) e devolve sempre a
//    data de cada resumo (D-PC-46). "Velho": a atualização do dia com mais de 36 horas; o resumo da semana com mais de 8 dias.
//  • A régua de AGORA a cada uso (V130): só a loja com o acesso do Liame vivo E com a permissão `marketing.resumo.enviar`
//    mostra números. Sem o Liame, sem a permissão ou esperando o primeiro resumo, a consulta diz qual dos três.
//  • O presidente vê as lojas somadas; o gerente, só a dele, e só com o ajuste "O gerente vê o marketing da loja dele" ligado
//    (D-PC-42, D-PC-43). Os blocos C (o que virou venda) e D (as campanhas) são CORTADOS AQUI, no servidor, para quem não vê
//    o dinheiro do marketing — o gerente sempre; o presidente com o PIN da sessão pendente. Junto saem a sugestão e a meta que
//    falam de dinheiro ou de pedido (o mesmo dado de C e D por outro caminho).
//  • O que o Liame ainda não mede vem null no formato (PC11b, item 0): aqui vira "não medido", nunca zero (V117).
//  • Dinheiro em REAIS e em número (o filtro de saída só reconhece o valor em número como origem — V132). Os links do Liame não
//    vão à IA: saem em `abrir`, conferidos de novo pelo endereço do Liame (D-PC-47), e o agente os escreve depois do filtro.

export const CLIENTE_DO_LIAME = 'liame' as const;
/** D-PC-46: a atualização do dia fica velha com mais de 36 horas… */
export const HORAS_DA_ATUALIZACAO_VELHA = 36;
/** …e o resumo da semana, com mais de 8 dias. */
export const DIAS_DO_RESUMO_VELHO = 8;
/** O que o Liame ainda não mede (o campo null ou ausente no formato): nunca zero. */
export const NAO_MEDIDO = 'não medido pelo Liame';
/** Com mais lojas que isto recebendo (e nenhuma nomeada), cada loja vem só com os números principais e a soma. */
export const LOJAS_COM_DETALHE_MAX = 2;

const MS_HORA = 3_600_000;
const MS_DIA = 24 * MS_HORA;

export type SituacaoDoMarketing = 'recebendo' | 'sem_liame' | 'sem_permissao' | 'esperando_primeiro';

export interface ResumoGuardado {
  tipo: 'semana' | 'dia';
  /** AAAA-MM-DD. */
  periodoDe: string;
  periodoAte: string;
  /** A hora em que o Liame gerou (a régua do "velho"). */
  geradoEm: Date;
  blocos: Record<string, unknown>;
}

/** O que a leitura traz de cada loja que a pessoa consulta (a régua de agora já aplicada). */
export interface MarketingDaLojaLido {
  unidadeId: string;
  loja: string;
  /** Um acesso vivo do Liame nesta loja (com ou sem a permissão do resumo). */
  ligado: boolean;
  /** O acesso vivo, pela ligação viva, com a permissão `marketing.resumo.enviar`. */
  liberado: boolean;
  /** Quando o acesso com a permissão nasceu (a liberação). */
  liberadoEm: Date | null;
  /** O resumo da semana e a atualização do dia mais novos (só quando liberado). */
  semana: ResumoGuardado | null;
  dia: ResumoGuardado | null;
}

export interface EscopoDoMarketing {
  nivel: 'presidente' | 'gerente';
  verValores: boolean;
  pinPendente?: boolean;
}

/** D-PC-43: o dinheiro do marketing (C e D) é só do presidente, vendo valores (o PIN da sessão pendente esconde, como no resto). */
export function veODinheiroDoMarketing(e: EscopoDoMarketing): boolean {
  return e.nivel === 'presidente' && e.verValores === true && !e.pinPendente;
}

export function situacaoDaLoja(l: Pick<MarketingDaLojaLido, 'ligado' | 'liberado' | 'semana' | 'dia'>): SituacaoDoMarketing {
  if (!l.ligado) return 'sem_liame';
  if (!l.liberado) return 'sem_permissao';
  if (!l.semana && !l.dia) return 'esperando_primeiro';
  return 'recebendo';
}

/** D-PC-46: a atualização do dia com mais de 36 horas; o resumo da semana com mais de 8 dias. */
export function estaVelho(tipo: 'semana' | 'dia', geradoEm: Date, agora: Date): boolean {
  const idade = agora.getTime() - geradoEm.getTime();
  return tipo === 'dia' ? idade > HORAS_DA_ATUALIZACAO_VELHA * MS_HORA : idade > DIAS_DO_RESUMO_VELHO * MS_DIA;
}

// ───────────────────────────── as datas, como a pessoa lê ─────────────────────────────

const DIA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
/** "2026-11-23" → "23/11". */
export function diaCurto(v: unknown): string | null {
  const m = DIA_ISO.exec(String(v ?? ''));
  return m ? `${m[3]}/${m[2]}` : null;
}
/** Um instante → "segunda, 23/11, 07:00" (no fuso da operação). */
export function quando(d: Date): string {
  const dia = d.toLocaleDateString('pt-BR', { timeZone: FUSO_OPERACAO, weekday: 'long' }).replace(/-feira$/, '');
  const dm = d.toLocaleDateString('pt-BR', { timeZone: FUSO_OPERACAO, day: '2-digit', month: '2-digit' });
  const hm = d.toLocaleTimeString('pt-BR', { timeZone: FUSO_OPERACAO, hour: '2-digit', minute: '2-digit', hour12: false });
  return `${dia}, ${dm}, ${hm}`;
}
/** O instante em texto ISO do formato → "25/11 19:00" (no fuso da operação); inválido, null. */
function instante(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const dm = d.toLocaleDateString('pt-BR', { timeZone: FUSO_OPERACAO, day: '2-digit', month: '2-digit' });
  const hm = d.toLocaleTimeString('pt-BR', { timeZone: FUSO_OPERACAO, hour: '2-digit', minute: '2-digit', hour12: false });
  return `${dm} ${hm}`;
}

/**
 * AG0, B4 do plano dos agentes da DMS: o último dia do plano de conteúdo (AAAA-MM-DD) no fuso da loja. O `prazo` que o Liame
 * manda no plano acabando é a meia-noite que ABRE o dia seguinte ao último (no fuso dele); escrito como instante ("28/12 00:00"),
 * lia-se um dia depois do certo. 12 horas antes cai no meio do último dia — o mesmo dia em qualquer fuso do Brasil e em UTC.
 * Fuso ausente ou inválido: o da operação. Aqui (e não nos avisos) para o aviso e a conversa usarem a mesma conta.
 */
export function ultimoDiaDoPlano(prazo: Date, fuso?: string | null): string {
  return dataNoFusoDaLoja(new Date(prazo.getTime() - 12 * MS_HORA), fusoValido(fuso) ? fuso : FUSO_OPERACAO);
}
const DIA_DA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
/** "2026-12-27" → "domingo, 27/12". */
export function diaDoPlano(dia: string): string {
  const [a, m, d] = dia.split('-').map(Number);
  return `${DIA_DA_SEMANA[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()]}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}
/** "2026-12-27" → "no domingo, 27/12"; "2026-12-28" → "na segunda, 28/12" (como o protótipo P49: "acaba no domingo, 20/12"). */
export function noDiaDoPlano(dia: string): string {
  const escrito = diaDoPlano(dia);
  return `${escrito.startsWith('domingo') || escrito.startsWith('sábado') ? 'no' : 'na'} ${escrito}`;
}
/** AG3: o dia até quando decidir, como o Liame mandou (AAAA-MM-DD que existe no calendário); fora disso, nulo — nunca inventado. */
export function diaDaDecisao(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}
/** Há quanto tempo: "há 40 minutos", "há 13 horas", "há 5 dias" (a conta é do código, nunca da IA). */
export function haQuanto(d: Date, agora: Date): string {
  const ms = Math.max(0, agora.getTime() - d.getTime());
  if (ms < MS_HORA) {
    const m = Math.max(1, Math.floor(ms / 60_000));
    return `há ${m} ${m === 1 ? 'minuto' : 'minutos'}`;
  }
  if (ms < 2 * MS_DIA) {
    const h = Math.floor(ms / MS_HORA);
    return `há ${h} ${h === 1 ? 'hora' : 'horas'}`;
  }
  return `há ${Math.floor(ms / MS_DIA)} dias`;
}

// ───────────────────────────── os blocos, como a IA lê ─────────────────────────────

const ehObjeto = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const lista = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
/** Centavos → reais, em número (o filtro de saída reconhece o valor em número). */
const reais = (v: unknown): number | null => {
  const n = numero(v);
  return n === null ? null : Math.round(n) / 100;
};
/** O campo que o Liame pode ainda não medir: null ou ausente vira "não medido", nunca zero. */
const medido = (v: unknown): number | string => numero(v) ?? NAO_MEDIDO;
const reaisMedido = (v: unknown): number | string => reais(v) ?? NAO_MEDIDO;
/** Só as chaves com valor (o null de "não se aplica" sai — nunca vira zero). */
const semVazios = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

/** Até `max` itens, com a observação do corte (a IA sabe que há mais). */
function cortar<T>(itens: T[], max: number, nome: string, notas: string[]): T[] {
  if (itens.length > max) notas.push(`${nome}: vieram ${max} de ${itens.length}.`);
  return itens.slice(0, max);
}

/** As palavras de dinheiro ou de pedido numa chave ou num texto (a sugestão ou a meta que repetem C e D por outro caminho). */
const FALA_DE_DINHEIRO = /(receita|verba|custo|centavo|reais|real\b|valor|gast|retorno|\broi\b|ticket|faturament|lucro|margem|dinheiro|pedido|venda|cupo|r\$)/i;
const falaDeDinheiro = (...partes: unknown[]): boolean => partes.some((p) => typeof p === 'string' && FALA_DE_DINHEIRO.test(p.normalize('NFD').replace(/[̀-ͯ]/g, '')));

export interface BlocosParaAIa {
  blocos: Record<string, unknown>;
  /** O que foi cortado para esta pessoa (C, D, a sugestão e a meta de dinheiro), para a IA dizer que é do presidente. */
  cortado: string[];
  /** Os cortes de lista (a IA sabe que há mais). */
  notas: string[];
}

/**
 * Os nove blocos guardados → o que vai à IA. `comDinheiro` falso (o gerente, ou o presidente com o PIN pendente): C e D NÃO
 * entram, nem a sugestão e a meta que falam de dinheiro ou de pedido. Os links nunca entram (saem por `linksDoResumo`).
 */
export function blocosParaAIa(guardado: Record<string, unknown>, comDinheiro: boolean): BlocosParaAIa {
  const b = ehObjeto(guardado) ? guardado : {};
  const fora: Record<string, unknown> = {};
  const cortado: string[] = [];
  const notas: string[] = [];

  if (ehObjeto(b.plano)) {
    const p = b.plano;
    fora.plano = semVazios({
      objetivo: texto(p.objetivo),
      de: diaCurto(p.inicio),
      ate: diaCurto(p.fim),
      formatos: lista(p.formatos).map((f) => semVazios({ formato: texto(f?.formato), planejados: numero(f?.planejados), publicados: numero(f?.publicados), atrasados: numero(f?.atrasados), falharam: numero(f?.falharam) })),
      aguardandoAprovacao: ehObjeto(p.aguardando_aprovacao) ? semVazios({ quantidade: numero(p.aguardando_aprovacao.quantidade), prazo: instante(p.aguardando_aprovacao.prazo) }) : null,
      proximos7Dias: cortar(lista(p.proximos_7_dias), 14, 'Os próximos 7 dias da Agenda', notas).map((d) => semVazios({ dia: diaCurto(d?.dia), formato: texto(d?.formato), quantidade: numero(d?.quantidade) })),
    });
  }

  if (ehObjeto(b.desempenho)) {
    const d = b.desempenho;
    const post = (x: any) => semVazios({ formato: texto(x?.formato), publicadoEm: instante(x?.publicado_em), alcance: numero(x?.alcance), envios: numero(x?.envios), salvos: numero(x?.salvos) });
    fora.desempenho = semVazios({
      formatos: lista(d.formatos).map((f) =>
        semVazios({
          formato: texto(f?.formato),
          posts: numero(f?.posts),
          alcance: numero(f?.alcance),
          visualizacoes: numero(f?.visualizacoes),
          envios: numero(f?.envios),
          salvos: numero(f?.salvos),
          comentarios: numero(f?.comentarios),
          alcanceMedio: numero(f?.alcance_medio),
        }),
      ),
      seguidoresGanhos: medido(d.seguidores_ganhos),
      visitasPerfil: medido(d.visitas_perfil),
      melhores: lista(d.melhores).slice(0, 3).map(post),
      piores: lista(d.piores).slice(0, 3).map(post),
      // A comparação null é "sem comparação" (a primeira semana, por exemplo): fica de fora, nunca zero.
      comparacao: ehObjeto(d.comparacao)
        ? semVazios({ alcanceContraASemanaAnteriorPct: numero(d.comparacao.alcance_semana_anterior_pct), alcanceContraAMedia4SemanasPct: numero(d.comparacao.alcance_media_4_semanas_pct) })
        : null,
    });
  }

  if (ehObjeto(b.vendas)) {
    if (!comDinheiro) cortado.push('o que virou venda (os pedidos e a receita pelos posts, os cupons do plano e o produto destacado)');
    else {
      const v = b.vendas;
      const periodo = (x: any) => (ehObjeto(x) ? semVazios({ pedidos: numero(x.pedidos), receita: reais(x.receita_centavos) }) : null);
      fora.vendas = semVazios({
        pedidos: numero(v.pedidos),
        receita: reais(v.receita_centavos),
        cuponsUsados: numero(v.cupons_usados),
        produtoDestacado: ehObjeto(v.produto_destacado) ? semVazios({ nome: texto(v.produto_destacado.nome), antes: periodo(v.produto_destacado.antes), durante: periodo(v.produto_destacado.durante) }) : null,
      });
    }
  }

  if (ehObjeto(b.campanhas)) {
    if (!comDinheiro) cortado.push('as campanhas (a verba, os pedidos, a receita e o retorno)');
    else {
      const c = b.campanhas;
      fora.campanhas = semVazios({
        verbaGasta: reais(c.verba_gasta_centavos),
        verbaPlanejada: reais(c.verba_planejada_centavos),
        pedidos: numero(c.pedidos),
        receita: reais(c.receita_centavos),
        custoPorPedido: reais(c.custo_por_pedido_centavos),
        retorno: numero(c.retorno),
        ritmo: texto(c.ritmo),
        itens: cortar(lista(c.itens), 10, 'As campanhas', notas).map((i) =>
          semVazios({
            nome: texto(i?.nome),
            origem: texto(i?.origem),
            de: diaCurto(i?.inicio),
            ate: diaCurto(i?.fim),
            verbaGasta: reais(i?.verba_gasta_centavos),
            verbaPlanejada: reais(i?.verba_planejada_centavos),
            // A campanha de alcance ou de seguidores não tem pedido atribuído no Liame: "não medido", nunca zero.
            pedidos: medido(i?.pedidos),
            receita: reaisMedido(i?.receita_centavos),
            situacao: texto(i?.situacao),
          }),
        ),
      });
    }
  }

  if (ehObjeto(b.objetivo)) {
    const o = b.objetivo;
    if (!comDinheiro && falaDeDinheiro(o.metrica)) {
      cortado.push('os números da meta do plano (a meta é de dinheiro ou de pedidos)');
      fora.objetivo = semVazios({ metrica: texto(o.metrica), situacao: texto(o.situacao) });
    } else fora.objetivo = semVazios({ metrica: texto(o.metrica), meta: numero(o.meta), realizado: medido(o.realizado), situacao: texto(o.situacao) });
  }

  if (ehObjeto(b.material)) {
    const m = b.material;
    fora.material = semVazios({
      fotosNovas: numero(m.fotos_novas),
      videosNovos: numero(m.videos_novos),
      itensParados: numero(m.itens_parados),
      aProduzir: cortar(lista(m.a_produzir), 10, 'A lista "Foto a produzir"', notas).map((i) => semVazios({ nome: texto(i?.nome), formato: texto(i?.formato) })),
    });
  }

  if (ehObjeto(b.agenda)) {
    fora.agenda = cortar(lista(b.agenda.itens), 10, 'O que vem aí', notas).map((i) => semVazios({ data: diaCurto(i?.data), tipo: texto(i?.tipo), nome: texto(i?.nome), sugestao: texto(i?.sugestao) }));
  }

  if (ehObjeto(b.sugestoes)) {
    let doPresidente = 0;
    const itens = lista(b.sugestoes.itens).filter((s) => {
      if (comDinheiro) return true;
      const numeros = lista(s?.numeros);
      const deDinheiro = falaDeDinheiro(s?.texto, s?.porque) || numeros.some((n) => falaDeDinheiro(n?.chave));
      if (deDinheiro) doPresidente++;
      return !deDinheiro;
    });
    if (doPresidente) cortado.push(`${doPresidente} ${doPresidente === 1 ? 'sugestão que fala' : 'sugestões que falam'} de dinheiro ou de pedidos`);
    fora.sugestoes = cortar(itens, 5, 'As sugestões', notas).map((s) =>
      semVazios({
        acao: texto(s?.acao),
        // Segunda trava: sem dinheiro, nenhum "R$" passa nem no texto.
        texto: comDinheiro ? texto(s?.texto) : semValoresNoTexto(texto(s?.texto) ?? '') || null,
        porque: comDinheiro ? texto(s?.porque) : semValoresNoTexto(texto(s?.porque) ?? '') || null,
        numeros: lista(s?.numeros)
          .map((n) => semVazios({ chave: texto(n?.chave), valor: numero(n?.valor) }))
          .filter((n) => n.chave && n.valor !== undefined),
      }),
    );
  }

  if (ehObjeto(b.avisos)) {
    fora.avisos = cortar(lista(b.avisos.itens), 10, 'Os avisos', notas).map((a) => {
      // AG0, B4: no plano acabando, o prazo é a meia-noite que abre o dia seguinte ao último — vai o ÚLTIMO dia, sem a hora
      // (o "28/12 00:00" fazia a IA dizer que o plano acaba um dia depois do certo).
      const fim = texto(a?.tipo) === 'plano_acabando' && typeof a?.prazo === 'string' ? new Date(a.prazo) : null;
      const ultimoDia = fim && !Number.isNaN(fim.getTime()) ? diaDoPlano(ultimoDiaDoPlano(fim)) : null;
      // AG3 (D-AG-19): até quando decidir para as peças saírem a tempo — o dia que o Liame mandou.
      const decidirAte = texto(a?.tipo) === 'plano_acabando' ? diaDaDecisao(a?.decidir_ate) : null;
      return semVazios({
        tipo: texto(a?.tipo),
        situacao: texto(a?.situacao),
        desde: instante(a?.desde),
        ate: instante(a?.ate),
        prazo: ultimoDia ? null : instante(a?.prazo),
        ultimoDia,
        decidirAte: decidirAte ? diaDoPlano(decidirAte) : null,
        conta: texto(a?.conta),
        formato: texto(a?.formato),
        tentativas: numero(a?.tentativas),
        quantidade: numero(a?.quantidade),
      });
    });
  }

  return { blocos: fora, cortado, notas };
}

/** Os números principais de um resumo (o modo curto, com muitas lojas): A, B, C e D (com o dinheiro), E e as contagens. */
export function numerosPrincipais(guardado: Record<string, unknown>, comDinheiro: boolean): Record<string, unknown> {
  const s = somaDoResumo(guardado);
  const { blocos } = blocosParaAIa(guardado, comDinheiro);
  return semVazios({
    posts: s.planejados === null ? null : { planejados: s.planejados, publicados: s.publicados },
    alcance: s.alcance,
    seguidoresGanhos: (blocos.desempenho as any)?.seguidoresGanhos ?? null,
    vendas: comDinheiro && blocos.vendas ? { pedidos: (blocos.vendas as any).pedidos, receita: (blocos.vendas as any).receita } : null,
    campanhas: comDinheiro && blocos.campanhas ? { verbaGasta: (blocos.campanhas as any).verbaGasta, pedidos: (blocos.campanhas as any).pedidos, receita: (blocos.campanhas as any).receita } : null,
    objetivo: blocos.objetivo ?? null,
    sugestoes: Array.isArray(blocos.sugestoes) ? blocos.sugestoes.length : null,
    avisos: Array.isArray(blocos.avisos) ? blocos.avisos.length : null,
  });
}

/** O que se soma de um resumo entre as lojas (null = o bloco não veio ou o número não foi medido). */
interface SomaDoResumo {
  planejados: number | null;
  publicados: number | null;
  alcance: number | null;
  seguidores: number | null;
  vendasPedidos: number | null;
  vendasReceita: number | null;
  verbaGasta: number | null;
  verbaPlanejada: number | null;
  campanhasPedidos: number | null;
  campanhasReceita: number | null;
}
const somaDe = (itens: any[], campo: string): number | null => {
  const ns = itens.map((i) => numero(i?.[campo])).filter((n): n is number => n !== null);
  return ns.length ? ns.reduce((a, n) => a + n, 0) : null;
};
function somaDoResumo(guardado: Record<string, unknown>): SomaDoResumo {
  const b: any = ehObjeto(guardado) ? guardado : {};
  const p = ehObjeto(b.plano) ? lista(b.plano.formatos) : null;
  const d = ehObjeto(b.desempenho) ? b.desempenho : null;
  const v = ehObjeto(b.vendas) ? b.vendas : null;
  const c = ehObjeto(b.campanhas) ? b.campanhas : null;
  return {
    planejados: p ? somaDe(p, 'planejados') : null,
    publicados: p ? somaDe(p, 'publicados') : null,
    alcance: d ? somaDe(lista(d.formatos), 'alcance') : null,
    seguidores: d ? numero(d.seguidores_ganhos) : null,
    vendasPedidos: v ? numero(v.pedidos) : null,
    vendasReceita: v ? reais(v.receita_centavos) : null,
    verbaGasta: c ? reais(c.verba_gasta_centavos) : null,
    verbaPlanejada: c ? reais(c.verba_planejada_centavos) : null,
    campanhasPedidos: c ? numero(c.pedidos) : null,
    campanhasReceita: c ? reais(c.receita_centavos) : null,
  };
}

/** A soma entre as lojas: todas mediram → o número; nenhuma → "não medido"; parte → a soma e em quantas lojas. */
function somarEntre(valores: (number | null)[], centavos = false): number | string | { soma: number; medidoEm: string } {
  const ns = valores.filter((n): n is number => n !== null);
  if (!ns.length) return NAO_MEDIDO;
  const soma = ns.reduce((a, n) => a + n, 0);
  const s = centavos ? Math.round(soma * 100) / 100 : soma;
  return ns.length === valores.length ? s : { soma: s, medidoEm: `${ns.length} de ${valores.length} lojas` };
}

/**
 * D-PC-42: o presidente vê as lojas somadas. Soma só os resumos do MESMO período (o da maioria; empate, o mais novo); as lojas
 * de outro período ficam fora da soma, com o motivo.
 */
export function somarLojas(resumos: { loja: string; r: ResumoGuardado }[], comDinheiro: boolean): Record<string, unknown> | null {
  if (resumos.length < 2) return null;
  const chave = (r: ResumoGuardado) => `${r.periodoDe}|${r.periodoAte}`;
  const contagem = new Map<string, number>();
  for (const x of resumos) contagem.set(chave(x.r), (contagem.get(chave(x.r)) ?? 0) + 1);
  const escolhido = [...contagem.entries()].sort((a, b) => b[1] - a[1] || (b[0] > a[0] ? 1 : b[0] < a[0] ? -1 : 0))[0][0];
  const dentro = resumos.filter((x) => chave(x.r) === escolhido);
  const foraDaSoma = resumos.filter((x) => chave(x.r) !== escolhido).map((x) => ({ loja: x.loja, motivo: `o resumo dela é de ${diaCurto(x.r.periodoDe)} a ${diaCurto(x.r.periodoAte)}` }));
  if (dentro.length < 2) return null;
  const somas = dentro.map((x) => somaDoResumo(x.r.blocos));
  const de = (k: keyof SomaDoResumo, centavos = false) => somarEntre(somas.map((s) => s[k]), centavos);
  return semVazios({
    periodo: `${diaCurto(dentro[0].r.periodoDe)} a ${diaCurto(dentro[0].r.periodoAte)}`,
    lojas: dentro.map((x) => x.loja),
    foraDaSoma: foraDaSoma.length ? foraDaSoma : null,
    posts: { planejados: de('planejados'), publicados: de('publicados') },
    alcance: de('alcance'),
    seguidoresGanhos: de('seguidores'),
    vendas: comDinheiro ? { pedidos: de('vendasPedidos'), receita: de('vendasReceita', true) } : null,
    campanhas: comDinheiro ? { verbaGasta: de('verbaGasta', true), verbaPlanejada: de('verbaPlanejada', true), pedidos: de('campanhasPedidos'), receita: de('campanhasReceita', true) } : null,
  });
}

/** O link da tela do Liame que o resumo trouxe: o do plano, ou o do material — conferido de novo (D-PC-47). */
export function linksDoResumo(guardado: Record<string, unknown>, loja: string | null): LinkParaAbrir[] {
  const b: any = ehObjeto(guardado) ? guardado : {};
  const doPlano = ehObjeto(b.plano) ? b.plano.link : null;
  const doMaterial = ehObjeto(b.material) ? b.material.link : null;
  const sufixo = loja ? ` (${loja})` : '';
  if (typeof doPlano === 'string' && linkDoLiame(doPlano)) return [{ rotulo: `Abrir o plano no Liame${sufixo}`, url: doPlano }];
  if (typeof doMaterial === 'string' && linkDoLiame(doMaterial)) return [{ rotulo: `Abrir o material no Liame${sufixo}`, url: doMaterial }];
  return [];
}

// ───────────────────────────── a resposta da consulta ─────────────────────────────

/** O que cada situação quer dizer (dado para a IA dizer com as palavras dela — nunca frase pronta para a pessoa). */
export const EXPLICA_DA_SITUACAO: Record<Exclude<SituacaoDoMarketing, 'recebendo'> | 'gerente_nao_liberado', string> = {
  sem_liame: 'Esta loja não está ligada ao Liame (o marketing): o Regem não recebe resumo do marketing dela.',
  sem_permissao:
    'O Liame está ligado a esta loja, mas a permissão "Resumo do marketing para o Mister" não está liberada: o Liame não manda o resumo. ' +
    'A liberação é pedida pelo Liame e confirmada no Regem pelo presidente, com a senha dele.',
  esperando_primeiro: 'A permissão "Resumo do marketing para o Mister" foi liberada, mas o primeiro resumo do Liame ainda não chegou.',
  gerente_nao_liberado: 'O marketing da loja está liberado só para o presidente: quem libera ao gerente é o presidente, no Regem.',
};

export interface PedidoDaConsulta {
  agora: Date;
  escopo: EscopoDoMarketing;
  /** O gerente: o ajuste "O gerente vê o marketing da loja dele", lido agora. */
  gerenteLiberado: boolean;
  lojas: MarketingDaLojaLido[];
  /** A pessoa nomeou uma loja (o detalhe dela vem inteiro). */
  lojaNomeada: boolean;
}

export interface RespostaDoMarketing {
  dados: Record<string, unknown>;
  abrir: LinkParaAbrir[];
  /** Alguma loja tem resumo para mostrar (o bloco do resumo da semana só entra assim). */
  temResumo: boolean;
}

function resumoParaAIa(r: ResumoGuardado, agora: Date, comDinheiro: boolean, curto: boolean) {
  const velho = estaVelho(r.tipo, r.geradoEm, agora);
  const base = {
    periodo: `${diaCurto(r.periodoDe)} a ${diaCurto(r.periodoAte)}`,
    geradoPeloLiameEm: quando(r.geradoEm),
    ha: haQuanto(r.geradoEm, agora),
    velho,
    ...(velho
      ? { porQueVelho: r.tipo === 'dia' ? `a atualização do dia tem mais de ${HORAS_DA_ATUALIZACAO_VELHA} horas` : `o resumo da semana tem mais de ${DIAS_DO_RESUMO_VELHO} dias` }
      : {}),
  };
  if (curto) return { ...base, numeros: numerosPrincipais(r.blocos, comDinheiro), cortado: blocosParaAIa(r.blocos, comDinheiro).cortado };
  const b = blocosParaAIa(r.blocos, comDinheiro);
  return { ...base, ...b.blocos, ...(b.notas.length ? { cortesDaLista: b.notas } : {}), cortado: b.cortado };
}

/** A consulta `marketing_da_loja` (e a rota de leitura da mesma régua): o que vai à IA e os links do Liame. */
export function montarMarketing(p: PedidoDaConsulta): RespostaDoMarketing {
  const oQueE =
    'O resumo que o Liame (o marketing da loja: o plano de conteúdo, as postagens no Instagram, as campanhas pagas) manda ao Regem. ' +
    'É lido do que o Regem guardou, nunca do Liame na hora. Não é a campanha de WhatsApp de Delivery › Marketing.';
  if (p.escopo.nivel !== 'presidente' && !p.gerenteLiberado)
    return { dados: { oQueE, situacao: 'gerente_nao_liberado', explica: EXPLICA_DA_SITUACAO.gerente_nao_liberado }, abrir: [], temResumo: false };
  const comDinheiro = veODinheiroDoMarketing(p.escopo);
  const recebendo = p.lojas.filter((l) => situacaoDaLoja(l) === 'recebendo');
  const curto = !p.lojaNomeada && recebendo.length > LOJAS_COM_DETALHE_MAX;
  const abrir: LinkParaAbrir[] = [];
  const lojas = p.lojas.map((l) => {
    const situacao = situacaoDaLoja(l);
    if (situacao !== 'recebendo')
      return semVazios({ loja: l.loja, situacao, explica: EXPLICA_DA_SITUACAO[situacao], liberadoEm: situacao === 'esperando_primeiro' && l.liberadoEm ? quando(l.liberadoEm) : null });
    for (const r of [l.semana, l.dia]) {
      if (!r) continue;
      for (const link of linksDoResumo(r.blocos, p.lojas.length > 1 ? l.loja : null))
        if (abrir.length < LINKS_PARA_ABRIR_MAX && !abrir.some((x) => x.url === link.url)) abrir.push(link);
    }
    return semVazios({
      loja: l.loja,
      situacao,
      semana: l.semana ? resumoParaAIa(l.semana, p.agora, comDinheiro, curto) : null,
      atualizacaoDoDia: l.dia ? resumoParaAIa(l.dia, p.agora, comDinheiro, curto) : null,
    });
  });
  const somado =
    p.escopo.nivel === 'presidente' && recebendo.length > 1
      ? semVazios({
          semana: somarLojas(recebendo.filter((l) => l.semana).map((l) => ({ loja: l.loja, r: l.semana! })), comDinheiro),
          atualizacaoDoDia: somarLojas(recebendo.filter((l) => l.dia).map((l) => ({ loja: l.loja, r: l.dia! })), comDinheiro),
        })
      : null;
  const dados = semVazios({
    oQueE,
    lojas,
    somado: somado && Object.keys(somado).length ? somado : null,
    semDinheiro: comDinheiro
      ? null
      : p.escopo.nivel === 'presidente'
        ? 'Os pedidos, a receita e a verba das campanhas esperam o PIN da sessão: não vieram.'
        : 'Os pedidos, a receita e a verba das campanhas (o que virou venda e as campanhas) ficam só com o presidente: não vieram para este perfil.',
    detalhe: curto ? 'Com muitas lojas, cada uma veio só com os números principais. Para o detalhe de uma (os posts, o material, a agenda e as sugestões), chame de novo com "loja".' : null,
    comoLer:
      'Diga sempre de quando é o resumo ("geradoPeloLiameEm"). Com "velho", diga que os números podem estar velhos e desde quando nada chega. ' +
      `"${NAO_MEDIDO}" é o que o Liame ainda não mede: nunca diga zero. Os números vêm prontos do Liame: não refaça a conta. ` +
      'As sugestões vêm do Liame com o porquê: diga com as suas palavras, com o número de cada uma; a mudança é feita no Liame, nunca pelo Mister.',
  });
  return { dados, abrir, temResumo: recebendo.length > 0 };
}

// ───────────────────────────── o cartão "Marketing (Liame)" no Resumo do Mister (PC11c) ─────────────────────────────

/** A situação do cartão (protótipo P49, "Mister na loja"): as quatro da consulta, o "velho" e o gerente sem o ajuste. */
export type SituacaoDoCartao = SituacaoDoMarketing | 'velho' | 'gerente_nao_liberado';

/** Uma data como a tela mostra: o instante, "segunda, 23/11, 07:00" e "há 5 dias" (a conta é do servidor). */
export interface DataDoCartao {
  em: string;
  quando: string;
  ha: string;
}

export interface CartaoDoMarketing {
  situacao: SituacaoDoCartao;
  /** A consulta do marketing ligada nesta instalação (`MISTER_MARKETING`); desligada, o Mister ainda não fala do marketing. */
  ligadoNaInstalacao: boolean;
  /** O ajuste "O gerente vê o marketing da loja dele" (lido agora). */
  gerenteVe: boolean;
  /** Os pedidos pelos posts (bloco C) vieram: só o presidente vendo valores (D-PC-43, cortado aqui). */
  comDinheiro: boolean;
  /** Cada loja do escopo com a situação dela (o presidente com várias lojas vê a lista). */
  lojas: { loja: string; situacao: SituacaoDoCartao }[];
  /** Esperando o primeiro: quando foi liberado (a liberação mais nova). */
  liberadoEm: DataDoCartao | null;
  /** O resumo mais novo de cada tipo (da loja, ou o mais novo entre as lojas). */
  ultimoDoDia: DataDoCartao | null;
  ultimoDaSemana: DataDoCartao | null;
  /** Velho: desde quando nada chega (o resumo mais novo). */
  semNadaDesde: DataDoCartao | null;
  /** O período dos números (o do resumo mais novo; várias lojas, só quando todas têm o mesmo). */
  periodo: string | null;
  numeros: {
    posts: { publicados: number; planejados: number } | null;
    /** Uma loja: o alcance médio do Reels e o da foto (o que o Liame mandou). */
    alcanceMedioReels: number | null;
    alcanceMedioFoto: number | null;
    /** Várias lojas: o alcance somado. */
    alcanceSomado: number | null;
    /** Bloco C: só com `comDinheiro` (nunca no gerente). */
    pedidos: number | null;
  } | null;
  /** Os avisos de marketing abertos no Mister, das lojas do escopo (null = não li). */
  avisosAbertos: number | null;
  abrir: LinkParaAbrir[];
}

export interface PedidoDoCartao {
  agora: Date;
  escopo: EscopoDoMarketing;
  /** O ajuste do gerente, lido agora. */
  gerenteVe: boolean;
  ligadoNaInstalacao: boolean;
  lojas: MarketingDaLojaLido[];
  avisosAbertos: number | null;
}

const dataDoCartao = (d: Date, agora: Date): DataDoCartao => ({ em: d.toISOString(), quando: quando(d), ha: haQuanto(d, agora) });
/** O resumo mais novo da loja (o dia ou a semana, pela hora em que o Liame gerou). */
const maisNovo = (l: Pick<MarketingDaLojaLido, 'semana' | 'dia'>): ResumoGuardado | null =>
  [l.dia, l.semana].filter((r): r is ResumoGuardado => !!r).sort((a, b) => b.geradoEm.getTime() - a.geradoEm.getTime())[0] ?? null;
const alcanceMedio = (r: ResumoGuardado, formato: string): number | null => {
  const d: any = ehObjeto(r.blocos) && ehObjeto((r.blocos as any).desempenho) ? (r.blocos as any).desempenho : null;
  const f = d ? lista(d.formatos).find((x) => x?.formato === formato) : null;
  return f ? numero(f.alcance_medio) : null;
};

/** A situação de uma loja no cartão: a da consulta, e "velho" quando o resumo mais novo está velho (D-PC-46). */
export function situacaoNoCartao(l: MarketingDaLojaLido, agora: Date): SituacaoDoCartao {
  const s = situacaoDaLoja(l);
  if (s !== 'recebendo') return s;
  const r = maisNovo(l);
  return r && estaVelho(r.tipo, r.geradoEm, agora) ? 'velho' : 'recebendo';
}

/**
 * O cartão "Marketing (Liame)" do Resumo do Mister. O gerente sem o ajuste recebe SÓ a situação (nada da loja); com o ajuste, os
 * números sem os pedidos (bloco C) — o corte é aqui, no servidor (D-PC-43). Cada número é o do Liame, com a data do resumo.
 */
export function cartaoDoMarketing(p: PedidoDoCartao): CartaoDoMarketing {
  const vazio: CartaoDoMarketing = {
    situacao: 'gerente_nao_liberado',
    ligadoNaInstalacao: p.ligadoNaInstalacao,
    gerenteVe: p.gerenteVe,
    comDinheiro: false,
    lojas: [],
    liberadoEm: null,
    ultimoDoDia: null,
    ultimoDaSemana: null,
    semNadaDesde: null,
    periodo: null,
    numeros: null,
    avisosAbertos: null,
    abrir: [],
  };
  if (p.escopo.nivel !== 'presidente' && !p.gerenteVe) return vazio;
  const comDinheiro = veODinheiroDoMarketing(p.escopo);
  const lojas = p.lojas.map((l) => ({ l, situacao: situacaoNoCartao(l, p.agora) }));
  // A situação do cartão: a melhor entre as lojas (uma recebendo basta; depois velho, esperando, sem a permissão, sem o Liame).
  const ORDEM: SituacaoDoCartao[] = ['recebendo', 'velho', 'esperando_primeiro', 'sem_permissao', 'sem_liame'];
  const situacao = ORDEM.find((s) => lojas.some((x) => x.situacao === s)) ?? 'sem_liame';
  const comResumo = lojas.filter((x) => x.situacao === 'recebendo' || x.situacao === 'velho').map((x) => x.l);
  const novos = comResumo.map((l) => ({ l, r: maisNovo(l)! })).filter((x) => !!x.r);
  const maisNovoDe = (tipo: 'dia' | 'semana') =>
    comResumo
      .map((l) => l[tipo])
      .filter((r): r is ResumoGuardado => !!r)
      .sort((a, b) => b.geradoEm.getTime() - a.geradoEm.getTime())[0] ?? null;
  const dia = maisNovoDe('dia');
  const semana = maisNovoDe('semana');
  const doCartao = situacao === 'recebendo' ? novos.filter((x) => situacaoNoCartao(x.l, p.agora) === 'recebendo') : novos;
  let numeros: CartaoDoMarketing['numeros'] = null;
  let periodo: string | null = null;
  const mesmoPeriodo = doCartao.length > 0 && doCartao.every((x) => x.r.periodoDe === doCartao[0].r.periodoDe && x.r.periodoAte === doCartao[0].r.periodoAte);
  if (mesmoPeriodo) {
    periodo = `${diaCurto(doCartao[0].r.periodoDe)} a ${diaCurto(doCartao[0].r.periodoAte)}`;
    const somas = doCartao.map((x) => somaDoResumo(x.r.blocos));
    const soma = (k: keyof SomaDoResumo): number | null => (somas.every((s) => s[k] !== null) ? somas.reduce((a, s) => a + (s[k] as number), 0) : null);
    const planejados = soma('planejados');
    const publicados = soma('publicados');
    const uma = doCartao.length === 1 ? doCartao[0].r : null;
    numeros = {
      posts: planejados !== null && publicados !== null ? { publicados, planejados } : null,
      alcanceMedioReels: uma ? alcanceMedio(uma, 'reels') : null,
      alcanceMedioFoto: uma ? alcanceMedio(uma, 'foto') : null,
      alcanceSomado: uma ? null : soma('alcance'),
      pedidos: comDinheiro ? soma('vendasPedidos') : null,
    };
  }
  const liberadas = lojas.filter((x) => x.situacao === 'esperando_primeiro' && x.l.liberadoEm).map((x) => x.l.liberadoEm as Date);
  const liberadoEm = liberadas.length ? new Date(Math.max(...liberadas.map((d) => d.getTime()))) : null;
  const ultimo = [dia, semana].filter((r): r is ResumoGuardado => !!r).sort((a, b) => b.geradoEm.getTime() - a.geradoEm.getTime())[0] ?? null;
  const abrir: LinkParaAbrir[] = [];
  for (const { l, r } of novos)
    for (const link of linksDoResumo(r.blocos, comResumo.length > 1 ? l.loja : null))
      if (abrir.length < LINKS_PARA_ABRIR_MAX && !abrir.some((x) => x.url === link.url)) abrir.push(link);
  return {
    ...vazio,
    situacao,
    comDinheiro,
    lojas: lojas.map((x) => ({ loja: x.l.loja, situacao: x.situacao })),
    liberadoEm: situacao === 'esperando_primeiro' && liberadoEm ? dataDoCartao(liberadoEm, p.agora) : null,
    ultimoDoDia: dia ? dataDoCartao(dia.geradoEm, p.agora) : null,
    ultimoDaSemana: semana ? dataDoCartao(semana.geradoEm, p.agora) : null,
    semNadaDesde: situacao === 'velho' && ultimo ? dataDoCartao(ultimo.geradoEm, p.agora) : null,
    periodo,
    numeros,
    avisosAbertos: p.avisosAbertos,
    abrir,
  };
}
