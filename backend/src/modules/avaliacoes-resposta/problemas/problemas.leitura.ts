import { sql, type SQL } from 'drizzle-orm';
import { chaveTelefone, sqlChaveTelefone, sqlFormasDaChave } from '../../../common/telefone-chave';
import { somarDias } from '../../../common/data';
import { instanteDe } from '../../../common/fuso-sql';
import { sqlTemOSinal } from '../../../common/passou-mal';
import { canalDoTrabalhador, type CanalDaLoja } from '../../convocacao/canal-do-trabalhador';
import { sqlPedidoDoRegem } from '../../avaliacao-pedido/nota-do-pedido';
import { delicadaNaAvaliacao } from '../assunto-delicado';
import { diaDe, emMs, horaDe, instante, linhas, listaPg, type Executor, type Loja } from '../avaliacoes.comum';
import { atrasoDe, motivoDa, porQue, type PassosDoPedido } from '../motivo-da-nota';
import {
  DIAS_DA_LEI, DIAS_DOS_PROBLEMAS, DIAS_PARA_VOLTAR, ehProblema, fechaEm, JANELA_MS, ordemDosProblemas, situacaoDoProblema, type Conversa, type MotivoDoProblema, type PorQueNao,
  type SituacaoDoProblema,
} from './problemas.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM TEVE PROBLEMA (RC3): uma linha por pedido, de 90 dias para cá. Entra o pedido que virou caso no Atendimento ou nota com motivo, e a
// linha só vira desculpa depois de CONFIRMADA: pelo Regem, com a hora de cada passo, ou pela equipe, no caso ou na gaveta desta tela. O que a
// pessoa escreveu e o que a IA entendeu dela são pista, e pista nunca confirma nada (RC-8).
//
// Fica de fora: a nota baixa por gosto, o pedido cancelado, o do iFood e dos outros aplicativos (a conversa e o cupom do Regem não chegam lá,
// RC-12) e o assunto de saúde, que continua em Atendimento com uma pessoa.

/** Depois disto é atraso. Antes, a hora prometida e a hora anotada podem não bater por pouco, e quem diz é a cozinha. */
export const MINUTOS_DE_ATRASO = 10;
/** O modelo da Meta que leva a desculpa quando a conversa fechou. */
export const MODELO_DA_DESCULPA = 'desculpa_do_pedido';

export type Conferencia = 'saiu_sem' | 'saiu_certo' | 'ninguem_lembra';
export type Dispensa = 'falei' | 'nao_foi_erro' | 'outro';
export interface QuemQuando {
  em: number;
  por: string | null;
}
/** A desculpa que vale. `null` no nome do brinde: saiu só a desculpa. */
export interface Desculpa {
  id: string;
  situacao: 'mandando' | 'mandada' | 'incerta';
  texto: string | null;
  brinde: string | null;
  valor: number;
  valeAte: string | null;
  via: 'conversa' | 'modelo' | null;
  dia: string;
  em: number;
  por: string | null;
}

export interface Problema {
  /** O id é o do pedido: um problema por pedido. */
  id: string;
  pedido: string | null;
  lojaId: string | null;
  loja: string | null;
  fuso: string | null;
  emMs: number;
  dia: string;
  hora: string;
  motivo: MotivoDoProblema | null;
  confirmado: boolean;
  porQuem: 'regem' | 'equipe' | null;
  /** A hora de verdade que explica o motivo ("Ficou 27 minutos pronto, esperando"). */
  porQue: string;
  atraso: number | null;
  /** O que a equipe marcou no caso. */
  produtos: string[];
  passos: PassosDoPedido;
  nota: number | null;
  /** O que a pessoa escreveu na nota. É dado: a tela mostra como fala do cliente e nada obedece a ele. */
  comentario: string | null;
  casoId: string | null;
  casoAberto: boolean;
  /** Quando a equipe fechou o caso (o último, se foram vários). Nulo: não tem caso, ou ainda está aberto. */
  casoFechadoEm: number | null;
  nome: string | null;
  clienteId: string | null;
  telefone: string | null;
  chave: string | null;
  /** Escolheu não ser analisado: o histórico não aparece em lugar nenhum. */
  semHistorico: boolean;
  pedidos: number;
  primeiroPedido: number | null;
  ultimoPedido: number | null;
  pediuSair: boolean;
  conversa: Conversa;
  /** Até quando a conversa de graça fica aberta. */
  conversaAte: number | null;
  conferencia: (QuemQuando & { o: Conferencia }) | null;
  dispensa: (QuemQuando & { o: Dispensa }) | null;
  fotoPedidaEm: number | null;
  esperaEm: number | null;
  presidente: QuemQuando | null;
  versao: number;
  desculpa: Desculpa | null;
  /** A última que o WhatsApp recusou: a tela diz, e a pessoa pode tentar de novo. */
  falhou: { em: number; motivo: string | null } | null;
  voltouEm: number | null;
  sit: SituacaoDoProblema;
  porQueNao: PorQueNao | null;
}

/** O que foi reclamado e não entra na lista: não vira desculpa pelo WhatsApp, mas conta no registro do mês. */
export interface ForaDaLista extends Pick<Problema, 'id' | 'lojaId' | 'loja' | 'fuso' | 'emMs' | 'dia' | 'hora' | 'motivo' | 'produtos' | 'casoId' | 'casoAberto' | 'casoFechadoEm'> {
  por: 'saude' | 'cancelado' | 'gosto';
  canceladoEm: number | null;
}

export interface OsProblemas {
  lista: Problema[];
  canal: CanalDaLoja;
  /** Quantos ficaram de fora por falarem de saúde: a tela manda ao Atendimento. */
  deSaude: number;
  /** Só com `paraORegistro`. */
  fora: ForaDaLista[];
}

export interface OQueLerDosProblemas {
  tenantId: string;
  lojas: readonly Loja[];
  semLoja: boolean;
  agora: number;
  /** Um pedido só. */
  id?: string;
  /** O registro do mês conta também a que não vira desculpa: a de saúde, a do pedido cancelado e a nota baixa sem motivo que dê para conferir. */
  paraORegistro?: boolean;
}

const texto = (l: readonly (string | null)[]): string => JSON.stringify(l);
const PASSOS = sql`
  ${emMs(sql`p.criado_em`)} as "criadoEm", ${emMs(sql`p.pronto_em`)} as "prontoEm", ${emMs(sql`p.despachado_em`)} as "saiuEm",
  ${emMs(sql`coalesce(p.entregue_em, z.fim_em)`)} as "entregueEm", ${emMs(sql`z.prometido_ate`)} as "prometidoAte", (p.tipo <> 'entrega') as retirada`;

/** O que se sabe de um pedido antes de olhar quem é a pessoa. */
interface Pista {
  em: number;
  motivoDito: MotivoDoProblema | null;
  equipe: MotivoDoProblema | null;
  equipeNegou: boolean;
  produtos: string[];
  casoId: string | null;
  casoAberto: boolean;
  /** Alguém fechou o caso sem dizer o que foi: a loja já tratou dele por lá. */
  casoFechado: boolean;
  fechadoEm: number | null;
  /** A equipe olhou e disse que não era reclamação. */
  naoFoi: boolean;
  /** O caso é de erro no pedido, mesmo sem dar para dizer qual. */
  erro: boolean;
  nota: number | null;
  comentario: string | null;
  deSaude: boolean;
  casos: string[];
}

const problemaDito = (m: string): MotivoDoProblema | null => (ehProblema(m) ? m : null);

/** As reclamações, juntas por pedido. A primeira é a que conta para o prazo. */
function juntarPorPedido(casos: any[], notas: any[], comOGosto = false): Map<string, Pista> {
  const porPedido = new Map<string, Pista>();
  const da = (pedidoId: string, em: number): Pista => {
    const ja = porPedido.get(pedidoId);
    if (ja) {
      ja.em = Math.min(ja.em, em);
      return ja;
    }
    const nova: Pista = {
      em, motivoDito: null, equipe: null, equipeNegou: false, produtos: [], casoId: null, casoAberto: false, casoFechado: false, fechadoEm: null, naoFoi: false, erro: false, nota: null,
      comentario: null, deSaude: false, casos: [],
    };
    porPedido.set(pedidoId, nova);
    return nova;
  };
  // Do mais antigo para o mais novo: o que a equipe marcou por último é o que vale.
  for (const c of casos) {
    const p = da(c.pedidoId, c.em);
    const marca = c.marca && typeof c.marca === 'object' ? c.marca : null;
    p.casos.push(c.id);
    p.casoId = c.id;
    p.casoAberto ||= c.status !== 'resolvido';
    if (c.fechadoEm != null) p.fechadoEm = Math.max(p.fechadoEm ?? 0, c.fechadoEm);
    p.erro ||= c.tipo === 'erro';
    p.deSaude ||= !!c.saude || !!delicadaNaAvaliacao(c.mensagem ?? null);
    if (marca?.motivo) {
      p.equipe = problemaDito(String(marca.motivo));
      p.equipeNegou = marca.motivo === 'nao' || marca.motivo === 'qualidade';
      p.naoFoi = marca.motivo === 'nao';
      p.produtos = Array.isArray(marca.produtos) ? marca.produtos.filter((x: unknown) => typeof x === 'string') : [];
    }
    p.motivoDito ??= problemaDito(motivoDa({ nota: null, texto: c.mensagem ?? null }));
  }
  for (const n of notas) {
    const dito = problemaDito(motivoDa({ nota: n.nota, texto: n.comentario ?? null, pesou: n.pesou }));
    const saude = !!delicadaNaAvaliacao(n.comentario ?? null);
    // A nota baixa sem um motivo que dê para conferir é gosto: não é problema da loja. Só o registro do mês a conta.
    if (!dito && !saude && !porPedido.has(n.pedidoId) && !(comOGosto && n.nota < 3 && n.comentario?.trim())) continue;
    const p = da(n.pedidoId, n.em);
    p.nota = n.nota;
    p.comentario = n.comentario?.trim() || null;
    p.deSaude ||= saude;
    p.motivoDito = dito ?? p.motivoDito;
  }
  for (const p of porPedido.values()) {
    p.casoFechado = p.casos.length > 0 && !p.casoAberto;
    if (p.casoAberto) p.fechadoEm = null;
  }
  return porPedido;
}

/** Uma linha por pedido, com a situação de agora, já na ordem da lista. */
export async function lerProblemas(ex: Executor, o: OQueLerDosProblemas): Promise<OsProblemas> {
  const { tenantId, agora } = o;
  const canal = await canalDoTrabalhador(ex, tenantId, MODELO_DA_DESCULPA);
  const vazio: OsProblemas = { lista: [], canal, deSaude: 0, fora: [] };
  const tenant = sql`${tenantId}::uuid`;
  const desde = instanteDe(somarDias(diaDe(agora, null), -(DIAS_DOS_PROBLEMAS - 1)));
  const ids = listaPg(o.lojas.map((l) => l.id));
  const doPedido = sql`${o.semLoja ? sql`(p.unidade_id = any(${ids}::uuid[]) or p.unidade_id is null)` : sql`p.unidade_id = any(${ids}::uuid[])`}
    ${o.paraORegistro ? sql`` : sql`and p.status <> 'cancelado'`} and ${sqlPedidoDoRegem('p.canal')} ${o.id ? sql`and p.id = ${o.id}::uuid` : sql``}`;

  const casos = linhas(await ex.execute(sql`
    select c.id::text as id, c.pedido_id::text as "pedidoId", c.tipo, c.status, c.mensagem, ${emMs(sql`c.criado_em`)} as em, ${emMs(sql`c.resolvido_em`)} as "fechadoEm", c.detalhe -> 'classificacao' as marca,
           ${sqlTemOSinal(sql`c.sinais`)} as saude
      from atendimento_chamado c join pedido_externo p on p.id = c.pedido_id and p.tenant_id = c.tenant_id
     where c.tenant_id = ${tenant} and c.criado_em >= ${desde} and coalesce(c.canal, 'whatsapp') in ('whatsapp', 'cardapio')
       and (c.tipo in ('erro', 'avaliacao') or c.detalhe -> 'classificacao' ->> 'motivo' not in ('nao', 'outro', 'qualidade')) and ${doPedido}
     order by c.criado_em, c.id`));
  const notas = linhas(await ex.execute(sql`
    select a.pedido_id::text as "pedidoId", a.nota::float8 as nota, a.comentario, a.pesou, ${emMs(sql`a.criado_em`)} as em
      from pedido_avaliacao a join pedido_externo p on p.id = a.pedido_id and p.tenant_id = a.tenant_id
     where a.tenant_id = ${tenant} and a.criado_em >= ${desde} and a.nota <= 4 and ${doPedido}
     order by a.criado_em, a.id`));
  const pistas = juntarPorPedido(casos, notas, o.paraORegistro);
  if (!pistas.size) return vazio;

  const pedidos = listaPg([...pistas.keys()]);
  const deCasos = listaPg([...pistas.values()].flatMap((p) => p.casos));
  const lidos = linhas(await ex.execute(sql`
    select p.id::text as id, p.unidade_id::text as loja, coalesce(p.display_id, p.numero::text) as pedido, coalesce(nullif(trim(c.nome), ''), p.cliente_nome) as nome,
           (p.status = 'cancelado') as cancelado, ${emMs(sql`p.cancelado_em`)} as "canceladoEm", coalesce(nullif(p.cliente_telefone, ''), c.telefone) as telefone, c.id::text as "clienteId", coalesce(c.total_pedidos, 0)::int as pedidos,
           ${emMs(sql`c.primeiro_pedido_em`)} as "primeiroPedido", ${emMs(sql`c.ultimo_pedido_em`)} as "ultimoPedido", ${PASSOS},
           coalesce((select e.valor from cliente_escolha e where e.cliente_id = c.id and e.tenant_id = p.tenant_id and e.escolha = 'nao_analisar' order by e.em desc limit 1), false) as "semHistorico",
           b.conferencia, ${emMs(sql`b.conferida_em`)} as "conferidaEm", b.conferida_por_nome as "conferidaPor", b.dispensa, ${emMs(sql`b.dispensada_em`)} as "dispensadaEm",
           b.dispensada_por_nome as "dispensadaPor", ${emMs(sql`b.foto_pedida_em`)} as "fotoPedidaEm", ${emMs(sql`b.espera_em`)} as "esperaEm", ${emMs(sql`b.presidente_em`)} as "presidenteEm",
           b.presidente_por_nome as "presidentePor", coalesce(b.versao, 0)::int as versao
      from pedido_externo p left join pedido_prazo z on z.pedido_id = p.id and z.tenant_id = p.tenant_id
      left join cliente c on c.id = p.cliente_id and c.tenant_id = p.tenant_id
      left join avaliacao_problema b on b.pedido_id = p.id and b.tenant_id = p.tenant_id
     where p.tenant_id = ${tenant} and p.id = any(${pedidos}::uuid[])`));
  const desculpas = linhas(await ex.execute(sql`
    select d.id::text as id, d.pedido_id::text as "pedidoId", d.caso_id::text as "casoId", d.situacao, d.texto, d.brinde_nome as brinde, d.valor_centavos as valor, d.vale_ate::text as "valeAte",
           d.via, d.dia::text as dia, ${emMs(sql`d.dada_em`)} as em, d.dada_por_nome as por, d.falha
      from avaliacao_desculpa d
     where d.tenant_id = ${tenant} and (d.pedido_id = any(${pedidos}::uuid[]) or d.caso_id = any(${deCasos}::uuid[]))
     order by d.dada_em, d.id`));
  // O prêmio que saiu pelo botão do Atendimento antes deste livro existir também é desculpa mandada.
  const antigos = linhas(await ex.execute(sql`
    select d.id::text as id, d.ref as "casoId", d.premio_nome as brinde, d.valido_ate::text as "valeAte", ${emMs(sql`d.criado_em`)} as em
      from clube_direito d
     where d.tenant_id = ${tenant} and d.gatilho = 'reclamacao' and d.ref in (select unnest(${deCasos}::uuid[])::text)`));

  const porId = new Map(o.lojas.map((l) => [l.id, l]));
  const doPedidoOuCaso = <T extends { pedidoId?: string | null; casoId?: string | null }>(l: T[], id: string, p: Pista): T[] => l.filter((d) => d.pedidoId === id || (d.casoId != null && p.casos.includes(d.casoId)));
  let deSaude = 0;
  const fora: ForaDaLista[] = [];
  const deFora = (l: any, p: Pista, por: ForaDaLista['por']): void => {
    const loja = porId.get(l.loja) ?? null;
    const fuso = loja?.fuso ?? null;
    // A que a equipe disse que não era reclamação não é de mês nenhum.
    if (o.paraORegistro && !p.naoFoi)
      fora.push({
        id: l.id, por, lojaId: l.loja ?? null, loja: loja?.nome ?? null, fuso, emMs: p.em, dia: diaDe(p.em, fuso), hora: horaDe(p.em, fuso), motivo: por === 'cancelado' ? (p.equipe ?? p.motivoDito) : null,
        produtos: por === 'cancelado' ? p.produtos : [], casoId: p.casoId, casoAberto: p.casoAberto, casoFechadoEm: p.fechadoEm, canceladoEm: l.canceladoEm,
      });
  };
  const meio: { l: any; p: Pista; dele: Desculpa | null; falhou: Problema['falhou']; chave: string | null }[] = [];
  for (const l of lidos) {
    const p = pistas.get(l.id)!;
    if (p.deSaude) {
      deSaude += 1;
      deFora(l, p, 'saude');
      continue;
    }
    if (l.cancelado) {
      deFora(l, p, 'cancelado');
      continue;
    }
    const suas = doPedidoOuCaso(desculpas, l.id, p);
    const vale = suas.filter((d) => d.situacao !== 'falhou').pop();
    const [antigo] = doPedidoOuCaso(antigos, l.id, p);
    const fuso = porId.get(l.loja)?.fuso ?? null;
    const dele: Desculpa | null = vale
      ? { id: vale.id, situacao: vale.situacao, texto: vale.texto, brinde: vale.brinde, valor: Number(vale.valor), valeAte: vale.valeAte, via: vale.via, dia: vale.dia, em: vale.em, por: vale.por }
      : antigo
        ? { id: antigo.id, situacao: 'mandada', texto: null, brinde: antigo.brinde, valor: 0, valeAte: antigo.valeAte, via: null, dia: diaDe(antigo.em, fuso), em: antigo.em, por: null }
        : null;
    const ultima = suas[suas.length - 1];
    meio.push({ l, p, dele, falhou: !vale && ultima ? { em: ultima.em, motivo: ultima.falha ?? null } : null, chave: chaveTelefone(l.telefone) });
  }
  if (!meio.length) return { ...vazio, deSaude, fora };

  const voltas = await quemVoltou(ex, tenantId, meio.map((m) => ({ id: m.l.id, cliente: m.l.clienteId, chave: m.chave, desde: m.dele?.em ?? m.p.em })));
  // A conversa e o SAIR só decidem o que ainda dá para mandar.
  const chaves = [...new Set(meio.filter((m) => !m.dele && m.chave && m.p.em >= agora - (DIAS_DA_LEI + 2) * 86_400_000).map((m) => m.chave!))];
  const { falou, saiu } = chaves.length ? await aConversaDe(ex, tenantId, chaves, agora) : { falou: new Map<string, number>(), saiu: new Set<string>() };

  const lista = meio.map(({ l, p, dele, falhou, chave }) => {
    const loja = porId.get(l.loja) ?? null;
    const fuso = loja?.fuso ?? null;
    const passos: PassosDoPedido = { criadoEm: l.criadoEm, prontoEm: l.prontoEm, saiuEm: l.saiuEm, entregueEm: l.entregueEm, prometidoAte: l.prometidoAte, retirada: !!l.retirada };
    const motivo = p.equipe ?? p.motivoDito;
    const atraso = motivo === 'atraso' ? atrasoDe(passos) : null;
    const medido = motivo === 'murcha' || motivo === 'frio' || motivo === 'atraso' ? porQue(motivo, passos) : '';
    const peloRegem = motivo === 'atraso' ? (atraso ?? 0) >= MINUTOS_DE_ATRASO : !!medido;
    const conferencia = l.conferencia as Conferencia | null;
    const pelaEquipe = !!p.equipe || !!conferencia;
    const conversa = comoEsta(canal, chave ? falou.get(chave) : undefined, agora);
    const dia = diaDe(p.em, fuso);
    const confirmado = pelaEquipe || peloRegem;
    // Quem pediu para não ser analisado não é seguido depois da desculpa.
    const voltouEm = l.semHistorico ? null : (voltas.get(l.id) ?? null);
    const { sit, porQueNao } = situacaoDoProblema(
      {
        dia, confirmado, desculpa: !!dele, voltou: voltouEm !== null, pediuSair: !!chave && saiu.has(chave), temTelefone: !!chave, conversa,
        decidido: (l.dispensa as Dispensa | null) ?? (p.casoFechado && !confirmado ? 'no_atendimento' : null),
      },
      diaDe(agora, fuso),
    );
    const quem = (em: number | null, por: string | null): QuemQuando | null => (em == null ? null : { em, por });
    const problema: Problema = {
      id: l.id, pedido: l.pedido ?? null, lojaId: l.loja ?? null, loja: loja?.nome ?? null, fuso, emMs: p.em, dia, hora: horaDe(p.em, fuso), motivo, confirmado,
      porQuem: pelaEquipe ? 'equipe' : peloRegem ? 'regem' : null, porQue: medido, atraso, produtos: p.produtos, passos, nota: p.nota, comentario: p.comentario, casoId: p.casoId, casoAberto: p.casoAberto,
      casoFechadoEm: p.fechadoEm, nome: l.nome?.trim() || null, clienteId: l.clienteId ?? null, telefone: l.telefone ?? null, chave, semHistorico: !!l.semHistorico, pedidos: Number(l.pedidos), primeiroPedido: l.primeiroPedido,
      ultimoPedido: l.ultimoPedido, pediuSair: !!chave && saiu.has(chave), conversa, conversaAte: conversa.como === 'aberta' ? conversa.ate : null,
      conferencia: conferencia ? { o: conferencia, em: l.conferidaEm, por: l.conferidaPor } : null, dispensa: l.dispensa ? { o: l.dispensa, em: l.dispensadaEm, por: l.dispensadaPor } : null,
      fotoPedidaEm: l.fotoPedidaEm, esperaEm: l.esperaEm, presidente: quem(l.presidenteEm, l.presidentePor), versao: Number(l.versao), desculpa: dele, falhou, voltouEm, sit, porQueNao,
    };
    const entra = entraNaLista(p, problema);
    if (!entra && p.nota !== null && p.nota < 3 && p.comentario) deFora(l, p, 'gosto');
    return { problema, entra };
  });
  return { lista: lista.filter((x) => x.entra).map((x) => x.problema).sort(ordemDosProblemas), canal, deSaude, fora };
}

/** A equipe disse que não foi reclamação, ou que foi gosto: sai da lista, a não ser que a hora medida ou a conferência digam o contrário. */
function entraNaLista(p: Pista, x: Problema): boolean {
  if (x.desculpa || x.conferencia || x.dispensa) return true;
  if (p.equipeNegou) return x.porQuem === 'regem';
  return !!x.motivo || p.erro;
}

function comoEsta(canal: CanalDaLoja, falou: number | undefined, agora: number): Conversa {
  if (canal.tipo === 'sem_whatsapp') return { como: 'nenhuma' };
  if (canal.tipo === 'qr') return { como: 'aberta', ate: null };
  return falou !== undefined && fechaEm(falou) > agora ? { como: 'aberta', ate: fechaEm(falou) } : { como: 'fechada' };
}

/** O primeiro pedido que a pessoa fez pelo Regem depois, em até 30 dias. Pelo cadastro e, sem ele, pelo telefone. */
async function quemVoltou(ex: Executor, tenantId: string, l: readonly { id: string; cliente: string | null; chave: string | null; desde: number }[]): Promise<Map<string, number>> {
  const de = JSON.stringify(l.map((x) => ({ ...x, desde: new Date(x.desde).toISOString() })));
  const outro = (casa: SQL): SQL => sql`
    select n.criado_em from pedido_externo n
     where n.tenant_id = ${tenantId}::uuid and ${casa} and n.id <> b.id and n.status <> 'cancelado' and ${sqlPedidoDoRegem('n.canal')}
       and n.criado_em > b.desde and n.criado_em <= b.desde + make_interval(days => ${DIAS_PARA_VOLTAR})`;
  const achados = linhas(await ex.execute(sql`
    with b as materialized (select * from jsonb_to_recordset(${de}::jsonb) as x(id uuid, cliente uuid, chave text, desde timestamptz))
    select b.id::text as id, ${emMs(sql`v.em`)} as em from b
      cross join lateral (
        select min(x.criado_em) as em from (
          (${outro(sql`n.cliente_id = b.cliente`)})
          union all
          (select t.criado_em from unnest(${sqlFormasDaChave(sql`b.chave`)}) as f(forma) cross join lateral (${outro(sql`n.cliente_telefone = f.forma`)}) t)
        ) x) v
     where v.em is not null`));
  return new Map(achados.map((x) => [x.id, x.em]));
}

/** A última mensagem de cada pessoa nas últimas 24 horas, e quem pediu para sair. O relógio é o de quem chama, e não o do banco. */
async function aConversaDe(ex: Executor, tenantId: string, chaves: string[], agora: number): Promise<{ falou: Map<string, number>; saiu: Set<string> }> {
  const as = sql`(select c.chave from jsonb_array_elements_text(${texto(chaves)}::jsonb) as c(chave))`;
  const falas = linhas(await ex.execute(sql`
    with b as materialized ${as}
    select b.chave, ${emMs(sql`v.em`)} as em from b
      cross join lateral (
        select max(m.criado_em) as em from unnest(${sqlFormasDaChave(sql`b.chave`)}) as f(forma)
          cross join lateral (
            select wm.criado_em from whatsapp_mensagem wm
             where wm.tenant_id = ${tenantId}::uuid and wm.telefone = f.forma and wm.criado_em > ${instante(agora - JANELA_MS)} and wm.direcao = 'entrada'
             order by wm.criado_em desc limit 1) m) v
     where v.em is not null`));
  const saidas = linhas(await ex.execute(sql`
    select distinct x.chave from (select ${sqlChaveTelefone(sql`mo.telefone`)} as chave from marketing_optout mo where mo.tenant_id = ${tenantId}::uuid) x
     where x.chave in ${as}`));
  return { falou: new Map(falas.map((x) => [x.chave, x.em])), saiu: new Set(saidas.map((x) => x.chave)) };
}
