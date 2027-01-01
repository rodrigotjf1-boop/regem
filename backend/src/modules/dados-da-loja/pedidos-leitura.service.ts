import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { FUSO_OPERACAO, dataNoFuso, dataNoFusoDaLoja, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { telefoneMascarado } from '../vagas/decisao/decisao';
import { Pessoa, acharAPessoa, uuids } from './a-pessoa';
import { CamerasLidas, guardaDosGravadores, lerCameras } from './cameras-lidas';
import { CamerasNaParteDela, camerasNaParteDaGerencia } from './cameras.frases';
import { casoNosProximosDias } from './caso.frases';
import { CasoQuePede, CasosDoPresidente, casosDaGerencia, casosDoPresidente } from './casos-em-pedidos';
import { TEXTOS, UUID, ehPresidente, ehSuporte, exigirPresidente, lerEventos, linhas, naoAchei, recorteDe, type Executor, type Loja } from './dados.comum';
import * as f from './dados.frases';
import {
  AcaoDoPedido, DIAS_NA_GERENCIA, ERROS_DA_COPIA, ERROS_DO_CODIGO, Fecho, GUARDA_PADRAO, NOME_DE_QUEM, PedidoParaAsAcoes, Quem, Quer, SituacaoDoPedido, acoesDoPedido, compararPedidos, contarSituacoes,
  fechosDoPedido, proximosDias,
} from './dados.regras';
import type { ListarPedidosDto } from './dto/dados-da-loja.dto';
import { CadastroDoPedido, cadastrosDosPedidos, nomeDiferente, porQuem } from './o-cadastro';
import { AjustesLidos, lerAjustes } from './os-ajustes';
import { Contagem, casosDeSaude, contarDaEquipe, contarDaPessoa } from './o-que-tem';
import { PedidoComConta, bateNoPedido, lerPedidos, limparBusca, paraAConta, pedidaPelaGerencia, pedidosComConta, sqlBateComABusca, umPedido } from './pedido-lido';
import { juntarEventos } from './vazamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A TELA LÊ (CD1). Duas respostas, montadas à parte: a do presidente (e do C&O) e a da gerência, que só leva a parte dela — nunca a lista dos
// dados, o telefone (nem mascarado) nem o que a pessoa quer quando o pedido já não depende da loja (CD-13). O servidor não manda: a tela não esconde.

export const POR_PAGINA = 50;
/** Quantos dias para trás a lista mostra quem pediu para não receber promoção: o SAIR já parou tudo na hora. */
const DIAS_DAS_SAIDAS = 90;

export type Filtro = SituacaoDoPedido | 'todos';

export interface LinhaDaLista {
  tipo: 'pedido' | 'saida';
  id: string;
  nome: string;
  quem: string;
  quer: string;
  chegou: string;
  /** "27/05"; na gravação, o dia em que o gravador apaga. Nulo quando feito. */
  ultimo: string | null;
  seguro: string | null;
  gravador: boolean;
  feitoEm: string | null;
  situacao: SituacaoDoPedido;
  nota: string;
}

/** A loja, com o dia de hoje no relógio dela: é o último que os diálogos aceitam. */
export interface LojaNaTela { id: string; nome: string; hoje: string }
/** Um código mandado e ainda valendo: até que horas, e quantas vezes ainda dá para errar. */
export interface CodigoValendo { ate: string; restam: number }
/** Por quantos dias o gravador da loja guarda. `registrado`: é o que está em Câmeras, e quem anota um pedido não precisa dizer de novo. */
export interface GuardaDaLoja { lojaId: string | null; dias: number; registrado: boolean }

export interface ListaDoPresidente {
  papel: 'presidente';
  hoje: string;
  lojas: LojaNaTela[];
  /** Ajuste: a dica de oferecer primeiro o cardápio, em "Alguém pediu" (CD-3). */
  oferecerCardapio: boolean;
  guarda: GuardaDaLoja[];
  /** Os casos de vazamento com algo a fazer: a faixa e o "O que pede você" deles vêm antes dos pedidos. */
  casos: CasosDoPresidente;
  faixa: f.Faixa | null;
  pede: { id: string; nome: string; texto: string }[];
  /** Dos pedidos e dos casos, juntos. */
  dias: f.NosProximosDias[];
  contagem: Record<Filtro, number>;
  itens: LinhaDaLista[];
  total: number;
  pagina: number;
  porPagina: number;
}

export interface ListaDaGerencia {
  papel: 'gerente';
  hoje: string;
  loja: LojaNaTela | null;
  oferecerCardapio: boolean;
  guarda: GuardaDaLoja[];
  /** Os casos da loja com passo por fazer: só quantos faltam. */
  casos: CasoQuePede[];
  /** O que as câmeras da loja pedem a ela. Vazio também quando o ajuste deixa as câmeras só com o presidente. */
  cameras: CamerasNaParteDela[];
  /** `desde`: o primeiro dia que o diálogo aceita; `ate`, o último. `temCodigo`: o cadastro tem um celular para onde o código pode ir. */
  partes: (f.ParteDaGerencia & {
    id: string; numero: number; versao: number; nome: string | null; desde: string; ate: string; temCodigo: boolean; codigo: CodigoValendo | null; trecho: string;
  })[];
  pedidos: { id: string; titulo: string; texto: string; com: 'voce' | 'presidente' | 'feito' }[];
}

export interface Gaveta {
  tipo: 'pedido' | 'saida';
  id: string;
  numero: number | null;
  versao: number;
  situacao: SituacaoDoPedido;
  /** Na palavra do banco: quem trabalha na loja se acha pelo nome, e os outros pelo telefone. */
  quem: Quem;
  quer: Quer;
  titulo: string;
  subtitulo: string;
  topo: f.Faixa;
  oPedido: f.LinhaDeDados[];
  quemE: f.QuemE & {
    /** O cadastro a que o pedido se liga. O número vai mascarado. */
    cadastro: { nome: string | null; telefone: string | null; outroNome: boolean } | null;
    codigo: CodigoValendo | null;
  };
  prazo: f.LinhaDeDados[];
  /** `aviso`: por que ainda não dá para apagar. `atencao`: dá, mas há algo a saber antes. */
  tem: { titulo: string; itens: f.Item[]; aviso: string | null; atencao: string | null };
  /** A contagem que a tela devolve ao apagar. */
  contagem: Contagem | null;
  aconteceu: { quando: string; texto: string }[];
  acoes: AcaoDoPedido[];
  fechos: { como: Fecho; nome: string }[];
  /** `depois`: o que o "Apagar" diz de como a pessoa fica sabendo. */
  textos: { resposta: string | null; cashback: string | null; depois: string | null };
  /** Os dias que os diálogos aceitam: do pedido (ou da gravação) até hoje. */
  dias: { hoje: string; pediu: string; gravado: string | null };
  gravacao: { trecho: string; quem: 'policia' | 'justica' | null; papel: string | null; recebeu: string | null; temFoto: boolean } | null;
  copia: { link: boolean; ate: string; aberta: string | null; saiu: boolean; travada: boolean } | null;
}

/** "Não receber promoção": o SAIR, o desmarcar no cardápio e o painel. O último evento de cada número diz se ele segue fora. */
const saidas = (tenantId: string, desde: string): SQL => sql`
  select x.*, c.nome from (
    select distinct on (m.telefone_chave) m.id::text as id, m.tenant_id, m.cliente_id, m.telefone, m.origem, m.acao, m.em
      from marketing_consentimento m where m.tenant_id = ${tenantId}::uuid and m.em >= (${desde}::date::timestamp at time zone ${FUSO_OPERACAO})
     order by m.telefone_chave, m.em desc, m.id) x
    left join cliente c on c.id = x.cliente_id and c.tenant_id = x.tenant_id
   where x.acao = 'saida' or (x.acao = 'recusa' and x.origem = 'cardapio_perfil')`;
const DE_ONDE_SAIU: Record<string, string> = { whatsapp: 'WhatsApp da loja', cardapio_perfil: 'Cardápio digital', painel: 'Na loja', integracao: 'Programa ligado à loja' };
const naTela = (l: Loja, agora: Date): LojaNaTela => ({ id: l.id, nome: l.nome, hoje: dataNoFusoDaLoja(agora, l.fuso) });
const nomeDaSaida = (l: { nome: string | null; telefone: string | null }): string => l.nome?.trim() || `Cliente ${telefoneMascarado(l.telefone)}`.trim();

@Injectable()
export class PedidosLeituraService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Os dias de folga antes do último, dos ajustes da empresa. */
  async folga(tenantId: string, ex: Executor = this.db): Promise<number> {
    return (await lerAjustes(ex, tenantId)).folgaDias;
  }

  async listar(u: AuthUser, unidade: string | null, q: ListarPedidosDto, agora = new Date()): Promise<ListaDoPresidente | ListaDaGerencia> {
    return ehPresidente(u) ? this.doPresidente(u, unidade, q, agora) : this.daGerencia(u, unidade, agora);
  }

  // ── o presidente ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async doPresidente(u: AuthUser, unidade: string | null, q: ListarPedidosDto, agora: Date): Promise<ListaDoPresidente> {
    const { tenantId } = u;
    const { lojas, onde } = await recorteDe(this.db, u, unidade);
    const hoje = dataNoFuso(agora);
    const busca = limparBusca(q.busca);
    const situacao: Filtro = q.situacao ?? 'todos';
    const pagina = Number(q.pagina ?? 1);
    const daLoja = q.unidadeId ? sql`(p.unidade_id = ${q.unidadeId}::uuid or p.unidade_id is null)` : sql`true`;
    // Os abertos vêm todos: a situação depende do dia de hoje e dos feriados de cada loja, e o que pede o presidente não se esconde num filtro.
    const lidos = await lerPedidos(this.db, tenantId, sql`${onde} and p.feito_em is null`, { bate: sql`(${daLoja} and ${bateNoPedido(busca)})` });
    const batem = new Set(lidos.filter((p) => p.bate).map((p) => p.id));
    const { folgaDias, oferecerCardapio } = await lerAjustes(this.db, tenantId);
    const abertos = (await pedidosComConta(this.db, tenantId, lidos, folgaDias, agora)).sort(compararPedidos);
    const naLista = abertos.filter((p) => batem.has(p.id));
    const feitos = this.feitos(tenantId, sql`${onde} and ${daLoja}`, busca, agora, !unidade && !q.unidadeId);
    const [conta] = linhas(await this.db.execute(sql`select count(*)::int as n from (${feitos}) f`));
    const quantosFeitos = Number(conta?.n ?? 0);
    const contagem = { ...contarSituacoes(naLista), feito: quantosFeitos, todos: naLista.length + quantosFeitos };
    // Em "todos", os abertos primeiro e os feitos depois, na mesma paginação.
    const daSituacao = situacao === 'todos' ? naLista : situacao === 'feito' ? [] : naLista.filter((p) => p.situacao === situacao);
    const inicio = (pagina - 1) * POR_PAGINA;
    const itens: LinhaDaLista[] = daSituacao.slice(inicio, inicio + POR_PAGINA).map((p) => this.linha(p));
    if ((situacao === 'todos' || situacao === 'feito') && itens.length < POR_PAGINA && quantosFeitos) {
      const r = linhas(
        await this.db.execute(sql`
          select * from (${feitos}) f order by f.feito_dia desc, f.numero desc nulls last, f.id collate "C" limit ${POR_PAGINA - itens.length} offset ${Math.max(0, inicio - daSituacao.length)}`),
      );
      itens.push(...r.map((l) => this.linhaFeita(l, hoje)));
    }
    const porId = new Map(abertos.map((p) => [p.id, p]));
    const casos = await casosDoPresidente(this.db, u, onde, agora);
    return {
      papel: 'presidente',
      hoje,
      lojas: lojas.map((l) => naTela(l, agora)),
      oferecerCardapio,
      guarda: await this.guardas(tenantId, lojas, onde),
      casos: { faixa: casos.faixa, pede: casos.pede },
      faixa: f.faixaDosQuePassaram(abertos),
      pede: abertos.filter((p) => p.situacao !== 'loja').map((p) => ({ id: p.id, nome: f.tituloDoPedido(p), texto: f.oQuePede(p) })),
      dias: juntarEventos(casos.eventos, this.proximos(abertos)).map((e) => {
        const caso = 'oQue' in e ? casos.porId.get(e.id) : undefined;
        return 'oQue' in e && caso ? casoNosProximosDias(e, caso) : f.nosProximosDias(e, porId.get(e.id) as PedidoComConta);
      }),
      contagem,
      itens,
      total: situacao === 'todos' ? contagem.todos : situacao === 'feito' ? quantosFeitos : daSituacao.length,
      pagina,
      porPagina: POR_PAGINA,
    };
  }

  /** Cada loja tem o seu "hoje": os próximos dias de cada pedido contam do dia da loja dele. */
  private proximos(abertos: readonly PedidoComConta[]) {
    const hojes = [...new Set(abertos.map((p) => p.hoje))];
    const l = hojes.flatMap((hoje) => proximosDias(abertos.filter((p) => p.hoje === hoje), hoje));
    return hojes.length > 1 ? l.sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : a.qual === b.qual ? 0 : a.qual === 'ultimo' ? -1 : 1)) : l;
  }

  private linha(p: PedidoComConta): LinhaDaLista {
    return {
      tipo: 'pedido', id: p.id, nome: f.tituloDoPedido(p), quem: [NOME_DE_QUEM[p.quem], p.loja].filter(Boolean).join(' · '), quer: f.oQueQuer(p), chegou: f.diaCurto(p.pediuDia, p.hoje),
      ultimo: f.diaCurto(p.ultimo, p.hoje), seguro: f.diaCurto(p.seguro, p.hoje), gravador: p.quer === 'gravacao', feitoEm: null, situacao: p.situacao, nota: f.notaDaSituacao(p),
    };
  }

  /** Os pedidos feitos que batem com a busca e, na empresa inteira, quem pediu para não receber promoção (não tem loja). */
  private feitos(tenantId: string, onde: SQL, busca: string, agora: Date, comSaidas: boolean): SQL {
    const pedidos = sql`
      select 'pedido' as tipo, p.id::text as id, p.numero, p.nome, p.quem, p.quer, l.nome as loja, p.gravado_onde, p.pediu_dia::text as pediu_dia, p.feito_dia::text as feito_dia, null::text as telefone
        from dados_pedido p left join unidade l on l.id = p.unidade_id and l.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid and p.feito_em is not null and ${onde} and ${bateNoPedido(busca)}`;
    if (!comSaidas) return pedidos;
    const dia = sql`to_char(s.em at time zone ${FUSO_OPERACAO}, 'YYYY-MM-DD')`;
    return sql`${pedidos}
      union all
      select 'saida', s.id, null::int, s.nome, 'cliente', 'promocao', null::text, null::text, ${dia}, ${dia}, s.telefone
        from (${saidas(tenantId, somarDias(dataNoFuso(agora), -DIAS_DAS_SAIDAS))}) s
       where ${sqlBateComABusca(busca, { nome: sql`s.nome`, quem: sql`'cliente'::text`, quer: sql`'promocao'::text`, loja: sql`null::text` })}`;
  }

  private linhaFeita(l: any, hoje: string): LinhaDaLista {
    const saida = l.tipo === 'saida';
    const conta = { situacao: 'feito' as const, pediuDia: l.pediu_dia, feitoDia: l.feito_dia, ultimo: l.feito_dia, seguro: l.feito_dia, hoje };
    return {
      tipo: l.tipo, id: l.id, nome: saida ? nomeDaSaida(l) : f.tituloDoPedido({ nome: l.nome, quem: l.quem, numero: Number(l.numero) }),
      quem: [NOME_DE_QUEM[l.quem as keyof typeof NOME_DE_QUEM], l.loja].filter(Boolean).join(' · '), quer: f.oQueQuer({ quem: l.quem, quer: l.quer, gravadoOnde: l.gravado_onde }),
      chegou: f.diaCurto(l.pediu_dia, hoje), ultimo: null, seguro: null, gravador: l.quer === 'gravacao', feitoEm: f.diaCurto(l.feito_dia, hoje), situacao: 'feito', nota: f.notaDaSituacao(conta),
    };
  }

  /** O que está em Câmeras e, na loja que ainda não disse, o que o último pedido dela disse. */
  private async guardas(tenantId: string, lojas: readonly Loja[], onde: SQL): Promise<GuardaDaLoja[]> {
    const registradas = await guardaDosGravadores(this.db, tenantId, lojas.map((l) => l.id));
    const r = linhas(
      await this.db.execute(sql`
        select distinct on (p.unidade_id) p.unidade_id::text as loja, p.guarda_dias from dados_pedido p
         where p.tenant_id = ${tenantId}::uuid and ${onde} and p.guarda_dias is not null order by p.unidade_id, p.criado_em desc, p.id`),
    );
    return [
      ...[...registradas].map(([lojaId, dias]) => ({ lojaId, dias, registrado: true })),
      ...r.filter((l) => !registradas.has(l.loja)).map((l) => ({ lojaId: l.loja, dias: Number(l.guarda_dias) || GUARDA_PADRAO, registrado: false })),
    ];
  }

  // ── a gerência ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async daGerencia(u: AuthUser, unidade: string | null, agora: Date): Promise<ListaDaGerencia> {
    const { tenantId } = u;
    const { lojas, onde } = await recorteDe(this.db, u, unidade);
    const desde = somarDias(dataNoFuso(agora), -DIAS_NA_GERENCIA);
    const lidos = await lerPedidos(this.db, tenantId, sql`${onde} and (p.feito_em is null or p.feito_dia >= ${desde}::date)`);
    const ajustes = await lerAjustes(this.db, tenantId);
    const contados = await pedidosComConta(this.db, tenantId, lidos, ajustes.folgaDias, agora);
    const minhas = contados
      .filter((p) => p.situacao !== 'feito')
      .sort(compararPedidos)
      .map((p) => ({ p, parte: f.parteDaGerencia(p) }))
      .filter((x): x is { p: PedidoComConta; parte: f.ParteDaGerencia } => !!x.parte);
    const aConferir = minhas.filter((x) => x.parte.tipo === 'documento').map((x) => x.p.id);
    const cadastros = await cadastrosDosPedidos(this.db, tenantId, aConferir);
    const codigos = await this.codigosValendo(tenantId, aConferir);
    const loja = lojas[0] ? naTela(lojas[0], agora) : null;
    return {
      papel: 'gerente',
      hoje: loja?.hoje ?? dataNoFuso(agora),
      loja,
      oferecerCardapio: ajustes.oferecerCardapio,
      guarda: await this.guardas(tenantId, lojas, onde),
      casos: await casosDaGerencia(this.db, tenantId, onde, agora),
      cameras: await this.camerasDela(tenantId, loja, ajustes),
      partes: minhas.map(({ p, parte }) => ({
        ...parte, id: p.id, numero: p.numero, versao: p.versao, nome: parte.tipo === 'documento' ? p.nome : null,
        desde: parte.tipo === 'gravacao' ? (p.gravadoDia as string) : p.pediuDia, ate: parte.tipo === 'gravacao' && p.ultimo < p.hoje ? p.ultimo : p.hoje,
        temCodigo: !!cadastros.get(p.id)?.celular, codigo: this.naHora(codigos.get(p.id), p.fuso), trecho: parte.tipo === 'gravacao' ? f.trechoDaGravacao(p) : '',
      })),
      pedidos: [...contados].sort((a, b) => (a.pediuDia !== b.pediuDia ? (a.pediuDia < b.pediuDia ? 1 : -1) : a.id < b.id ? -1 : 1)).map((p) => {
        const { titulo, texto, com } = f.pedidoParaAGerencia(p);
        return { id: p.id, titulo, texto, com };
      }),
    };
  }

  private async camerasDela(tenantId: string, loja: LojaNaTela | null, a: AjustesLidos): Promise<CamerasNaParteDela[]> {
    if (!loja || !a.gerenteCameras) return [];
    const c = (await lerCameras(this.db, tenantId, [loja.id])).get(loja.id) as CamerasLidas;
    return camerasNaParteDaGerencia(c, a.guardaImagemDias, a.perguntarMeses, loja.hoje);
  }

  // ── a gaveta ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A gaveta do pedido: só do presidente (e do C&O). O gerente recebe 403 antes de qualquer leitura (CD-13). */
  async abrir(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<Gaveta> {
    exigirPresidente(u);
    const p = await this.contado(u, unidade, id, agora);
    const eu = u.colaboradorId;
    const [cadastro, eventos, codigo, arquivos] = [
      (await cadastrosDosPedidos(this.db, u.tenantId, [p.id])).get(p.id) ?? null, await lerEventos(this.db, u.tenantId, p.id), (await this.codigosValendo(u.tenantId, [p.id])).get(p.id),
      await this.arquivos(u.tenantId, p.id),
    ];
    const temCelular = !!cadastro?.celular;
    const { itens, contagem, pessoa } = await this.oQueTem(p);
    const para = this.paraAsAcoes(p, cadastro, contagem);
    const acoes = acoesDoPedido(para, 'presidente');
    const vaiApagar = p.quer === 'apagar' && p.situacao !== 'feito' ? pessoa : null;
    const aviso = vaiApagar && f.seguraPeloPedido(vaiApagar.emAndamento);
    const saude = vaiApagar && (await casosDeSaude(this.db, vaiApagar));
    const atencao = saude?.ultimo ? f.antesDeApagarASaude(saude.quantos, f.naLoja(saude.ultimo, p.fuso).dia, p.hoje) : null;
    const copia = arquivos.find((a) => a.tipo === 'copia');
    return {
      tipo: 'pedido', id: p.id, numero: p.numero, versao: p.versao, situacao: p.situacao, quem: p.quem, quer: p.quer,
      titulo: f.tituloDoPedido(p),
      subtitulo: [f.oQueQuer(p), p.loja].filter(Boolean).join(' · '),
      topo: f.topoDoPedido(p),
      oPedido: f.oPedido(p, eu),
      quemE: {
        ...f.quemE(p, eu, temCelular),
        cadastro: cadastro ? { nome: cadastro.nome, telefone: telefoneMascarado(cadastro.telefone) || null, outroNome: nomeDiferente(p.nome, cadastro.nome) } : null,
        codigo: p.prova || p.situacao === 'feito' ? null : this.naHora(codigo, p.fuso),
      },
      prazo: f.oPrazo(p, await this.folga(u.tenantId)),
      tem: { titulo: f.TITULO_DA_LISTA[p.quer], itens, aviso, atencao },
      contagem: p.quer === 'apagar' && p.situacao !== 'feito' ? contagem : null,
      aconteceu: eventos.map((e) => ({ quando: f.quandoFoi(e.em, p.fuso, p.hoje), texto: f.fraseDoEvento(e, eu) })),
      acoes,
      fechos: fechosDoPedido(para).map((como) => ({ como, nome: f.NOME_DO_FECHO[como] })),
      textos: {
        resposta: acoes.includes('responder') ? f.respostaPronta(p, await this.assinatura(u, p.loja), temCelular, contagem?.cashback) : null,
        cashback: acoes.includes('cashback') && contagem ? f.avisoDoCashback(p.nome, contagem.cashback) : null,
        depois: acoes.includes('apagar') ? f.comoRecebeAResposta(p.prova === 'codigo' && temCelular) : null,
      },
      dias: { hoje: p.hoje, pediu: p.pediuDia, gravado: p.gravadoDia },
      gravacao: p.quer === 'gravacao'
        ? {
            trecho: f.trechoDaGravacao(p), quem: p.desfecho === 'gravacao_policia' ? 'policia' : p.desfecho === 'gravacao_justica' ? 'justica' : null, papel: p.entregaPapel, recebeu: p.entregaRecebeu,
            temFoto: arquivos.some((a) => a.tipo === 'pedido_assinado'),
          }
        : null,
      copia: copia
        ? { link: copia.link, ate: f.diaComSemana(f.naLoja(copia.vence, p.fuso).dia, p.hoje), aberta: copia.link && copia.aberta ? f.quandoFoi(copia.aberta, p.fuso, p.hoje) : null, saiu: copia.saiu, travada: copia.travada }
        : null,
    };
  }

  /** O pedido que esta pessoa alcança, com as contas de agora. 404 quando não é dela. */
  async contado(u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<PedidoComConta> {
    const p = await umPedido(this.db, u, unidade, id);
    return (await pedidosComConta(this.db, u.tenantId, [p], await this.folga(u.tenantId), agora))[0];
  }

  /** O que as contas de "o que dá para fazer" leem: a gaveta e a gravação perguntam igual (V74). */
  paraAsAcoes(p: PedidoComConta, cadastro: CadastroDoPedido | null, contagem: Contagem | null): PedidoParaAsAcoes {
    return { ...paraAConta(p), quem: p.quem, ligado: p.ligado, peloCodigo: p.prova === 'codigo', temCelular: !!cadastro?.celular, cashback: contagem?.cashback ?? 0 };
  }

  /** O que ficou na prova de um pedido feito: a mesma lista da gaveta. */
  async oQueFoiFeito(p: PedidoComConta): Promise<f.Item[]> {
    return (await this.oQueTem(p)).itens;
  }

  private async oQueTem(p: PedidoComConta): Promise<{ itens: f.Item[]; contagem: Contagem | null; pessoa: Pessoa | null }> {
    const nada = (itens: f.Item[]) => ({ itens, contagem: null, pessoa: null });
    if (p.quer === 'gravacao') return nada(f.daGravacao(p));
    const daVaga = p.quem === 'candidato';
    if (p.situacao === 'feito') {
      const { contagem, equipe, contador } = p.resultado;
      if (p.desfecho === 'apagado' && contagem) return nada(f.oQueSai(contagem, daVaga, true));
      if (p.desfecho !== 'copia_link' && p.desfecho !== 'copia_impressa') return nada([]);
      return nada(equipe ? f.daEquipe(equipe, 'copia', contador ?? null, true) : contagem ? f.oQueVai(contagem, daVaga, true) : []);
    }
    if (p.colaboradorId) {
      if (p.quer === 'corrigir') return nada(f.ondeCorrige(null, true));
      const comValores = !(await pedidaPelaGerencia(this.db, p));
      return nada(f.daEquipe(await contarDaEquipe(this.db, p.tenantId, p.colaboradorId, { fuso: p.fuso, comValores }), p.quer === 'copia' ? 'copia' : 'outro', await this.contador(p.tenantId)));
    }
    const quem = porQuem(p);
    const pessoa = quem ? await acharAPessoa(this.db, p.tenantId, quem, { comVaga: true }) : null;
    if (!pessoa) return nada([f.SEM_CADASTRO]);
    const contagem = await contarDaPessoa(this.db, pessoa);
    const itens = p.quer === 'apagar' ? f.oQueSai(contagem, daVaga) : p.quer === 'copia' ? f.oQueVai(contagem, daVaga) : f.ondeCorrige(contagem, false);
    return { itens, contagem, pessoa };
  }

  /** O primeiro nome de quem faz a contabilidade: com quem estão os exames. */
  async contador(tenantId: string, ex: Executor = this.db): Promise<string | null> {
    const [l] = linhas(await ex.execute(sql`select nome from contador where tenant_id = ${tenantId}::uuid and ativo order by created_at, id limit 1`));
    return l?.nome ? String(l.nome).trim().split(/\s+/)[0] : null;
  }

  /** "Paulo, Loja Centro": quem assina o que a loja responde. */
  async assinatura(u: AuthUser, loja: string | null): Promise<string> {
    if (u.nome) return f.assinaturaDe(u.nome, loja);
    const [l] = linhas(await this.db.execute(sql`select nome from colaborador where id = ${u.colaboradorId}::uuid and tenant_id = ${u.tenantId}::uuid`));
    return f.assinaturaDe(l?.nome ?? null, loja);
  }

  private async codigosValendo(tenantId: string, ids: readonly string[]): Promise<Map<string, { vence: Date; restam: number }>> {
    if (!ids.length) return new Map();
    const r = linhas(
      await this.db.execute(sql`
        select pedido_id::text as pedido, vence_em, erros from dados_codigo
         where tenant_id = ${tenantId}::uuid and pedido_id = any(${uuids(ids)}) and usado_em is null and encerrado_em is null and vence_em > now()`),
    );
    return new Map(r.map((l) => [l.pedido, { vence: new Date(l.vence_em), restam: ERROS_DO_CODIGO - Number(l.erros) }]));
  }
  private naHora(c: { vence: Date; restam: number } | undefined, fuso: string | null): CodigoValendo | null {
    return c ? { ate: f.naLoja(c.vence, fuso).hora, restam: c.restam } : null;
  }

  private async arquivos(tenantId: string, pedidoId: string): Promise<{ tipo: string; link: boolean; vence: Date; aberta: Date | null; saiu: boolean; travada: boolean }[]> {
    const r = linhas(
      await this.db.execute(sql`
        select tipo, endereco_hash is not null as link, vence_em, aberto_em, conteudo is null as saiu, erros >= ${ERROS_DA_COPIA} as travada from dados_arquivo
         where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid order by criado_em desc, id`),
    );
    return r.map((l) => ({ tipo: l.tipo, link: l.link === true, vence: new Date(l.vence_em), aberta: l.aberto_em ? new Date(l.aberto_em) : null, saiu: l.saiu === true, travada: l.travada === true }));
  }

  /** A gaveta de quem pediu para não receber promoção: o SAIR já parou tudo, e a lista só mostra. */
  async abrirSaida(u: AuthUser, id: string, agora = new Date()): Promise<Gaveta> {
    exigirPresidente(u);
    if (!UUID.test(id)) throw naoAchei(TEXTOS.naoAchei, 'PEDIDO_NAO_ENCONTRADO');
    const hoje = dataNoFuso(agora);
    const [l] = linhas(await this.db.execute(sql`select * from (${saidas(u.tenantId, somarDias(hoje, -DIAS_DAS_SAIDAS))}) s where s.id = ${id}`));
    if (!l) throw naoAchei(TEXTOS.naoAchei, 'PEDIDO_NAO_ENCONTRADO');
    const em = new Date(l.em);
    const { dia, hora } = f.naLoja(em, FUSO_OPERACAO);
    const porOnde = DE_ONDE_SAIU[l.origem] ?? 'Na loja';
    const quando = f.quandoFoi(em, FUSO_OPERACAO, hoje);
    return {
      tipo: 'saida', id: l.id, numero: null, versao: 0, situacao: 'feito', quem: 'cliente', quer: 'promocao', titulo: nomeDaSaida(l), subtitulo: f.oQueQuer({ quem: 'cliente', quer: 'promocao' }),
      topo: { tom: 'ok', titulo: 'Feito na hora', texto: 'Para parar mensagem, basta pedir.' },
      oPedido: [
        { rotulo: 'Quem', valor: 'Cliente' }, { rotulo: 'Quer', valor: f.oQueQuer({ quem: 'cliente', quer: 'promocao' }) },
        { rotulo: 'Pediu em', valor: `${f.diaComSemana(dia, hoje)}, às ${hora}` }, { rotulo: 'Por onde', valor: porOnde },
      ],
      quemE: { estado: 'nao_precisa', texto: 'Para parar mensagem, basta pedir.', cadastro: null, codigo: null },
      prazo: [],
      tem: {
        titulo: f.TITULO_DA_LISTA.promocao, aviso: null, atencao: null,
        itens: [
          { titulo: 'Mensagens de promoção', detalhe: 'Pararam na hora', tom: 'ok', destino: 'Feito' }, { titulo: 'Aviso do pedido', detalhe: 'Continua chegando', tom: 'neu', destino: 'Fica' },
        ],
      },
      contagem: null,
      aconteceu: [{ quando, texto: 'Pediu para não receber promoção' }, { quando, texto: 'As mensagens pararam' }],
      acoes: [], fechos: [], textos: { resposta: null, cashback: null, depois: null }, dias: { hoje, pediu: dia, gravado: null }, gravacao: null, copia: null,
    };
  }

  // ── o que as outras telas mostram ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** Os pedidos abertos que chegaram pelo WhatsApp, para a Central de Atendimento: os mesmos daqui, com o mesmo prazo. */
  async noAtendimento(u: AuthUser, unidade: string | null, agora = new Date()): Promise<{ itens: { id: string; titulo: string; texto: string; nota: string; situacao: SituacaoDoPedido }[] }> {
    if (ehSuporte(u)) return { itens: [] };
    const { onde } = await recorteDe(this.db, u, unidade);
    const lidos = await lerPedidos(this.db, u.tenantId, sql`${onde} and p.feito_em is null and p.por_onde = 'whatsapp'`);
    const l = (await pedidosComConta(this.db, u.tenantId, lidos, await this.folga(u.tenantId), agora)).sort(compararPedidos);
    const presidente = ehPresidente(u);
    return {
      itens: l.map((p) => {
        const dela = f.pedidoParaAGerencia(p);
        return {
          id: p.id, situacao: p.situacao, nota: f.notaDaSituacao(p), titulo: presidente ? f.tituloDoPedido(p) : dela.titulo,
          texto: presidente ? [f.oQueQuer(p), p.loja].filter(Boolean).join(' · ') : dela.texto,
        };
      }),
    };
  }

  /** Quem trabalha ou trabalhou na loja, para ligar o pedido à pessoa certa. Só o presidente, e só o nome, a função e se saiu. */
  async equipe(u: AuthUser, unidade: string | null, busca: string | undefined): Promise<{ itens: { id: string; nome: string; detalhe: string }[] }> {
    exigirPresidente(u);
    const t = limparBusca(busca);
    const daLoja = unidade && UUID.test(unidade) ? sql`and (c.unidade_id = ${unidade}::uuid or c.unidade_id is null)` : sql``;
    const r = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.nome, g.nome as funcao, l.nome as loja, (c.deleted_at is not null or c.desligamento_data is not null) as saiu
          from colaborador c left join funcao g on g.id = c.funcao_id and g.tenant_id = c.tenant_id left join unidade l on l.id = c.unidade_id and l.tenant_id = c.tenant_id
         where c.tenant_id = ${u.tenantId}::uuid ${daLoja}
           and ${sqlBateComABusca(t, { nome: sql`c.nome`, quem: sql`''::text`, quer: sql`''::text`, loja: sql`g.nome` })}
         order by saiu, lower(c.nome) collate "C", c.id limit 30`),
    );
    return { itens: r.map((l) => ({ id: l.id, nome: l.nome, detalhe: [l.funcao, l.loja, l.saiu ? 'já saiu' : ''].filter(Boolean).join(' · ') })) };
  }
}
