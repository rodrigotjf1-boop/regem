import type { LidoPeloMister, SemPronto } from '../../common/pelo-mister';
import { diaDito, diaInteiro, plural } from '../cozinha/cozinha-textos';
import { emLista } from '../compras-prontas/quanto-pedir.textos';
import { agoraNaLoja } from '../compras-prontas/compras-prontas.comum';
import { deFora } from '../governo/governo.textos';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { acharPeloNome, limpo } from '../manutencao-nuvem/mister/na-conversa';
import { CATALOGO, DIAS_DE_PROVA, emReais } from '../mister/autorizacoes/catalogo';
import type { Portao } from '../mister/autorizacoes/portao';
import type { CorridasDeForaService } from './corridas.service';
import {
  ASSUNTOS_DO_DE_FORA, ONDE_FICA_O_CUSTO, ONDE_FICAM_AS_CORRIDAS, ONDE_FICAM_OS_AJUSTES, ONDE_SE_LEVA, ROTA_DAS_CORRIDAS, ROTA_DE_QUEM_LEVA, ROTA_DO_CUSTO, SEMANAS_DITAS,
} from './entregador.nomes';
import { asQueServem, cabeNoDia, contraOPrometido, horaNa, numeroDe, oOutroDoGerente, oPedidoDoGerente, primeiroNome } from './entregador-proposto';
import type { LojaLida, NaLista } from './lista.service';
import type { QuantoCustaService } from './quanto-custa.service';
import { daConta, falaDo, horaDoRegem, osLigados, pelo, semPrecoDe, temServico } from './servico-na-conversa';

// O ENTREGADOR DE FORA NA CONVERSA (EF4): o que a tela mostra, dito para o Mister. Sem banco. Sem "Ver valores em R$", nenhum número em reais sai daqui, e a
// conta do quanto custa não existe. O que o serviço de entrega escreveu (o motivo, o nome de quem leva) é dado: passa por `deFora` e vai com o nome dele.

type Dados = Record<string, unknown>;

const PEDIDOS = 12, CORRIDAS = 15;

// ─── A pergunta ──────────────────────────────────────────────────────────────

export interface PerguntaDoDeFora { assunto: (typeof ASSUNTOS_DO_DE_FORA)[number]; semanas: string }
export function lerPergunta(pedido: Dados): PerguntaDoDeFora | SemPronto {
  const dito = escrito(pedido.assuntoDoDeFora, 30);
  const assunto = dito ? umDe(ASSUNTOS_DO_DE_FORA, dito) : 'agora';
  if (!assunto) return { erro: `Este assunto não existe nesta consulta. O que há aqui: ${emLista(ASSUNTOS_DO_DE_FORA)}.` };
  return { assunto, semanas: umDe(SEMANAS_DITAS, pedido.semanas) ?? '8' };
}

// ─── Qual pedido, e quem da casa ─────────────────────────────────────────────

export interface Achado { l: LojaLida; n: NaLista }
const soNumero = (v: string): string => v.replace(/\D/g, '').replace(/^0+/, '');
/** O pedido que a pessoa disse, entre os prontos. Um só: senão, os que há. */
export function oPedidoDito(lidas: readonly LojaLida[], dito: unknown): Achado | SemPronto {
  const todos = lidas.flatMap((l) => l.pedidos.map((n) => ({ l, n })));
  if (!todos.length) return { erro: 'Nenhum pedido pronto espera entregador agora.', rota: ROTA_DE_QUEM_LEVA };
  const q = escrito(dito, 40);
  const nomes = (A: readonly Achado[]): string => emLista(A.slice(0, PEDIDOS).map(({ l, n }) => `${numeroDe(n.pedido)}${lidas.length > 1 ? ` (${deFora(l.loja.nome, 40)})` : ''}`));
  if (!q) return todos.length === 1 ? todos[0] : { erro: `Falta o pedido. Os que esperam agora: ${nomes(todos)}. Pergunte qual.` };
  const quais = todos.filter(({ n }) => n.pedido.numero != null && (n.pedido.numero === q || (soNumero(q) !== '' && soNumero(n.pedido.numero) === soNumero(q))));
  if (quais.length === 1) return quais[0];
  return quais.length
    ? { erro: `Há mais de um com esse número: ${nomes(quais)}. Pergunte de qual loja.` }
    : { erro: `O pedido ${q} não está entre os prontos que esperam entregador. Os que esperam: ${nomes(todos)}. Confirme com a pessoa.` };
}
/** A pessoa da casa que foi dita; sem nome, a que chega primeiro. */
export function quemDaCasa(l: LojaLida, n: NaLista, dito: unknown): LojaLida['pessoas'][number] | SemPronto {
  const naVez = l.pessoas.filter((e) => !e.faltou);
  const q = escrito(dito, 60);
  if (!q) return l.pessoas.find((e) => e.id === n.daCasa?.quem) ?? { erro: naVez.length ? `Falta dizer quem leva. Os da casa agora: ${emLista(naVez.map((e) => deFora(e.nome, 40)))}. Pergunte.` : 'Nenhum entregador da casa está nesta loja agora.' };
  const quais = acharPeloNome<LojaLida['pessoas'][number]>(l.pessoas, q, (e) => [e.nome]);
  if (quais.length === 1) return quais[0].faltou ? { erro: `${deFora(quais[0].nome, 40)} está com falta marcada hoje. Confirme com a pessoa.` } : quais[0];
  return { erro: quais.length ? `Há mais de uma pessoa com esse nome: ${emLista(quais.map((e) => deFora(e.nome, 40)))}. Pergunte qual.` : `Não achei essa pessoa entre os entregadores desta loja hoje${naVez.length ? `. Os que há: ${emLista(naVez.map((e) => deFora(e.nome, 40)))}` : ''}.` };
}

// ─── Agora ───────────────────────────────────────────────────────────────────

const dosDaCasa = (l: LojaLida): string[] =>
  l.pessoas.map((e) => `${deFora(e.nome, 40)}: ${e.situacao === 'faltou' ? 'com falta hoje' : e.situacao === 'na_loja' ? 'na loja' : e.situacao === 'volta' && e.volta != null ? `na rua, volta às ${horaNa(l, e.volta)}` : 'na rua, sem hora de volta'}`);

function comoEsta(l: LojaLida, n: NaLista): string {
  const quem = l.pessoas.find((e) => e.id === (n.pedido.entregador?.id ?? n.recado?.colaboradorId ?? n.daCasa?.quem));
  const c = n.daCasa;
  const dele = c && quem ? `${primeiroNome(quem.nome)} entrega perto das ${horaNa(l, c.chega)}, ${contraOPrometido(l, n, c.chega)}` : null;
  switch (n.situacao) {
    case 'chamada': {
      const f = falaDo(n.corrida?.servico);
      return n.corrida?.situacao === 'a_conferir' ? `chamado, e não se sabe se ${f.o} recebeu: confira ${f.onde}` : `com um entregador de fora${n.corrida?.carimbos.pegou ? ', já na rua' : n.corrida?.carimbos.aceitou ? ', que vem buscar' : `: ${f.o} procura quem leve`}`;
    }
    case 'casa':
      if (n.pedido.entregador) return `já está com ${deFora(n.pedido.entregador.nome ?? 'um da casa', 40)}`;
      if (n.pronto.receber && !c?.ok) return `o cliente paga na porta: só vai com os da casa${dele ? `. ${dele}` : ''}`;
      if (n.pronto.deFora && !c?.ok) return `é de outro aplicativo: só vai com os da casa${dele ? `. ${dele}` : ''}`;
      return n.recado?.tipo === 'esperar' ? `a loja espera ${dele ?? 'um da casa'}` : (dele ?? 'vai com os da casa');
    case 'nao_sei':
      return n.falta === 'hora' ? 'sem hora prometida: falta o tempo de entrega nos ajustes' : n.falta === 'distancia' ? 'o endereço não foi achado no mapa' : 'não sei a que horas quem está na rua volta';
    case 'espera':
      return 'ninguém da casa chega a tempo; ainda não deu o tempo que a loja espera antes de propor um de fora';
    default:
      return `ninguém da casa chega a tempo${dele ? `: ${dele}` : ''}`;
  }
}
/** Cada serviço com a hora e o preço dele, na ordem que a loja escolheu; e por que o outro não deu preço. */
function oDeFora(l: LojaLida, n: NaLista, valores: boolean): string | null {
  const naoDeu = semPrecoDe(n);
  if (!n.ofertas.length) return n.situacao !== 'sem_preco' ? null : n.faltaDado.length ? `falta ${emLista(n.faltaDado)} para um de fora levar` : naoDeu ? `sem preço agora. ${naoDeu}` : temServico(l) ? 'ainda sem preço' : null;
  const ditas = n.ofertas.map((o) => {
    const passa = !o.cabe ? ', acima do teto por pedido' : !cabeNoDia(l, o.centavos) ? ', acima do limite do dia' : '';
    return `${falaDo(o.servico).nome}: entrega perto das ${horaNa(l, o.chega)}${daConta(o.servico)}, ${contraOPrometido(l, n, o.chega)}${valores ? `, por ${emReais(o.centavos)}` : ''}${passa}`;
  });
  return `${ditas.join('; ')}${naoDeu ? `. ${naoDeu}` : ''}`;
}
/** O que se pode fazer pela conversa. O presidente chama; o gerente pede a ele. Com mais de um serviço que serve, qual é o da vez. */
function daParaFazer(l: LojaLida, n: NaLista, presidente: boolean): string | null {
  if (n.situacao === 'chamada' || n.pedido.entregador || n.recado?.tipo === 'esperar') return null;
  const [o, ...outras] = asQueServem(l, n), jaPediu = oPedidoDoGerente(n);
  const qual = outras.length ? ` (${pelo(o.servico)}; se a pessoa preferir ${emLista(outras.map((x) => falaDo(x.servico).o))}, com esse serviço)` : '';
  return [o && (presidente ? `fora_chamar, com o PIN${qual}` : !jaPediu && `fora_pedir${qual}`), presidente && jaPediu && 'fora_recusar', n.daCasa && !n.daCasa.ok && 'fora_esperar'].filter(Boolean).join('; ') || null;
}
/** O que o gerente pediu, com o outro pedido quando foi para os dois na mesma corrida. */
function oQuePediram(l: LojaLida, n: NaLista): string | null {
  const r = oPedidoDoGerente(n), outro = oOutroDoGerente(l.pedidos, n);
  return r ? `${deFora(r.quem ?? 'a gerência', 40)} pediu um de fora ao presidente às ${horaNa(l, new Date(r.em))}${outro ? `, na mesma corrida do ${numeroDe(outro.pedido)}: quem chama os dois é o presidente, na tela` : ''}` : null;
}
/** Os pares que saem mais baratos numa corrida só. A conversa chama um por vez. */
function juntos(l: LojaLida, valores: boolean): string[] {
  const numero = (id: string): string => numeroDe(l.pedidos.find((n) => n.pedido.id === id)!.pedido);
  return l.juntos.filter((j) => cabeNoDia(l, j.centavos)).map((j) =>
    `${numero(j.ids[0])} e ${numero(j.ids[1])}, ${pelo(j.servico)}${valores ? `: os dois por ${emReais(j.centavos)}, em vez de ${emReais(j.separados)} separados, pela conta do Regem` : ''}. Juntar é na tela`);
}

export function oQuadro(lidas: readonly LojaLida[], naoLidas: readonly string[], x: { valores: boolean; presidente: boolean }): LidoPeloMister {
  const umaSo = lidas.length + naoLidas.length === 1;
  return {
    rota: ROTA_DE_QUEM_LEVA,
    dados: limpo({
      assunto: 'agora',
      lojas: lidas.map((l) => {
        const deGente = l.pedidos.filter((n) => n.situacao !== 'casa'), dosNossos = l.pedidos.filter((n) => n.situacao === 'casa');
        const ditos = [...deGente, ...dosNossos].slice(0, PEDIDOS);
        return limpo({
          loja: umaSo ? null : deFora(l.loja.nome, 40),
          daCasa: dosDaCasa(l), ninguemDaCasa: l.pessoas.length ? null : 'nenhum entregador da casa no turno de agora',
          pedidos: ditos.map((n) => limpo({
            pedido: numeroDe(n.pedido), bairro: n.pedido.bairro ? deFora(n.pedido.bairro, 40) : null, prontoDesde: n.pedido.prontoEm ? horaNa(l, n.pedido.prontoEm) : null, prometidoAte: n.pronto.prometido == null ? null : horaNa(l, n.pronto.prometido),
            comoEsta: comoEsta(l, n), deFora: oDeFora(l, n, x.valores),
            pediram: oQuePediram(l, n),
            ultimaCorrida: n.ultima ? (n.ultima.situacao === 'ninguem' ? 'ninguém aceitou a última corrida' : n.ultima.situacao === 'voltou' ? 'voltou com o último entregador de fora' : n.ultima.situacao === 'recusada' ? `${falaDo(n.ultima.servico).o} não aceitou o último chamado` : 'a última corrida foi cancelada') : null,
            daParaFazer: daParaFazer(l, n, x.presidente),
          })),
          eMais: l.pedidos.length > ditos.length ? `e mais ${l.pedidos.length - ditos.length}, na tela` : null,
          nenhum: l.pedidos.length ? null : 'nenhum pedido pronto espera entregador',
          maisBaratoNaMesmaCorrida: juntos(l, x.valores),
          servicos: temServico(l) ? emLista(osLigados(l).map((s) => falaDo(s).nome)) : `nenhum serviço de entrega está ligado nesta loja. Quem liga é o presidente, na tela: ${ONDE_FICAM_OS_AJUSTES}`,
          gastoDeHoje: x.valores ? `${emReais(l.gasto.centavos)} de ${emReais(l.ajuste.tetoDia)}, em ${plural(l.gasto.corridas, 'corrida', 'corridas')}` : null,
          tetoPorPedido: x.valores ? emReais(l.ajuste.tetoPedido) : null,
        });
      }),
      naoLi: naoLidas.length ? `não consegui ler agora: ${emLista(naoLidas.map((n) => deFora(n, 40)))}` : null,
      onde: `${ONDE_SE_LEVA}, em "Quem leva?"`,
    }),
  };
}

// ─── As corridas ─────────────────────────────────────────────────────────────

type Corridas = Awaited<ReturnType<CorridasDeForaService['lista']>>;
type NaTela = Corridas['corridas'][number];
const hora = (t: string | null, fuso: string): string | null => (t ? agoraNaLoja(fuso, new Date(t)).hora : null);
function comoFoi(c: NaTela): string {
  const h = (t: string | null) => hora(t, c.fuso);
  const f = falaDo(c.servico);
  switch (c.situacao) {
    case 'entregue': return `entregue às ${h(c.horas.entregou)}${c.atrasoMin ? `, ${plural(c.atrasoMin, 'minuto', 'minutos')} depois do prometido` : ', dentro do prometido'}`;
    case 'ninguem': return 'ninguém aceitou, e nada foi cobrado';
    case 'voltou': return `voltou para a loja às ${h(c.horas.voltou)}`;
    case 'cancelada': return `cancelada${c.cancelouPor ? ` por ${deFora(c.cancelouPor, 40)}` : ` do lado ${f.do}`}${h(c.horas.cancelou) ? ` às ${h(c.horas.cancelou)}` : ''}`;
    case 'recusada': return `${f.o} não aceitou o chamado, e nada foi cobrado`;
    case 'a_conferir': return `não se sabe se ${f.o} recebeu`;
    case 'procurando': return `${f.o} procura quem leve`;
    case 'vindo': return `um entregador aceitou às ${h(c.horas.aceitou)}`;
    case 'rua': return `saiu com o pedido às ${h(c.horas.pegou)}, ${horaDoRegem(c.servico) ? 'e, pela conta do Regem, entrega' : 'com previsão de entregar'} perto das ${h(c.previsto)}`;
  }
}
/** O recado da tela, dito fora dela. */
export const naConversa = (recado: string): string => deFora(recado, 300).replace('diga aqui', 'diga na tela');
export function asCorridas(r: Corridas, umaLoja: boolean): LidoPeloMister {
  const lidas = r.corridas.slice(0, CORRIDAS);
  return {
    rota: ROTA_DAS_CORRIDAS,
    dados: limpo({
      assunto: 'corridas', periodo: `últimos ${r.dias} dias`, quantas: r.total || null, nenhuma: r.total ? null : `Nenhuma corrida de fora nos últimos ${r.dias} dias.`,
      corridas: lidas.map((c) => limpo({
        quando: c.horas.pediu ? `${diaDito(agoraNaLoja(c.fuso, new Date(c.horas.pediu)).dia, agoraNaLoja(c.fuso, new Date(r.agora)).dia)}, às ${hora(c.horas.pediu, c.fuso)}` : null,
        loja: umaLoja ? null : deFora(c.loja, 40), pedido: emLista(c.pedidos.map(numeroDe)), comoFoi: comoFoi(c),
        // Cancelada depois do aceite: o valor é o do chamado, e ninguém sabe se foi cobrado.
        custou: c.centavos == null || c.cobranca === 'nada' ? null : c.cobranca === 'a_conferir' ? `a conferir ${falaDo(c.servico).onde}` : emReais(c.centavos),
        quemLeva: c.entregador && (c.situacao === 'vindo' || c.situacao === 'rua') ? deFora(c.entregador, 40) : null,
        oQueOServicoEscreveu: c.motivo && (c.situacao === 'recusada' || (c.situacao === 'cancelada' && !c.cancelouPor)) ? deFora(c.motivo, 160) : null,
        quemPediu: c.pedidaPor ? deFora(c.pedidaPor, 40) : null, quemAprovou: c.quem ? deFora(c.quem, 40) : null,
        recados: [...c.recados.map(naConversa), ...(c.conferir === 'recebeu' ? ['Depois de conferir, a pessoa diz na tela o que houve.'] : [])],
      })),
      eMais: r.total > lidas.length ? `mostrei as últimas ${lidas.length}; as outras estão na tela` : null,
      onde: ONDE_FICAM_AS_CORRIDAS,
    }),
  };
}

// ─── Chamar sem perguntar ────────────────────────────────────────────────────

/** O limite assinado mexe com dinheiro: antes dos 60 dias sem erro das primeiras autorizações, ele não existe. `p` nulo: as autorizações não estão no ar. */
export function seFazSozinho(p: Portao | null, presidente: boolean): LidoPeloMister {
  const { limites, valores, deInicio } = CATALOGO.de_fora;
  const cada = (v: readonly number[]): string => emLista(v.map(emReais));
  const aberto = !!p?.aberto;
  return {
    dados: limpo({
      assunto: 'sozinho',
      chamaSozinho: aberto ? 'só com um limite assinado pelo presidente, com o PIN' : 'ainda não: cada chamado passa pelo presidente, com o PIN',
      porque: aberto ? null : `mexe com dinheiro: o limite assinado só entra depois de ${DIAS_DE_PROVA} dias sem nenhum erro nas primeiras autorizações (Mister › Autorizações)`,
      // A conta olha a empresa inteira: quem a acompanha é o presidente.
      diasSemErro: aberto || !p || !presidente ? null : p.dias === null ? 'a conta ainda não começou: começa na primeira autorização que o presidente der' : `${p.dias} de ${DIAS_DE_PROVA}`,
      aPartirDe: !aberto && presidente && p?.quando ? diaInteiro(p.quando) : null,
      limitesQueExistem: aberto && presidente ? `até ${cada(valores!)} por pedido, e até ${cada(limites.map((n) => n * 100))} por dia` : null,
      seAPessoaNaoDisser: aberto && presidente ? `${emReais(deInicio.valor!)} por pedido e ${emReais(deInicio.limite * 100)} por dia, por ${deInicio.dias} dias` : null,
      oQueFazer: aberto
        ? presidente ? 'mexer_na_autorizacao, com autorizar e de_fora: a frase e o link do PIN vão logo depois. O que já vale está em ver_autorizacoes.' : 'quem assina é o presidente'
        : presidente ? 'quando um pedido ficar sem quem leve, você manda a proposta com o preço e a hora, e ele aprova com o PIN. Não anote este pedido como se já valesse.' : 'o gerente pede em cada pedido, com fora_pedir',
    }),
  };
}

// ─── Quanto custa ────────────────────────────────────────────────────────────

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'] as const;
type Custo = Awaited<ReturnType<QuantoCustaService['ver']>>;
export const SEM_VALORES: SemPronto = { erro: 'Este perfil não vê valores em reais no Regem, e esta conta é toda em reais.', porque: 'perfil', quemPode: 'o presidente, ou quem tem "Ver valores em R$" no perfil' };
const quantas = (n: number): string => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Vale mais um da casa? A conta da tela, com o "a partir de quantas" e o que ela não sabe. */
function valeMaisUm(u: Custo['lojas'][number]['umAMais'], semanas: number): string {
  if (!u) return `Ainda é pouco para comparar: com 4 semanas de corridas, a conta mostra. Até agora foram ${semanas}.`;
  if (u.motivo === 'sem_diaria') return 'Para comparar, falta a diária do entregador em Delivery › Entregadores.';
  if (u.motivo === 'nunca') return 'Não, só pelo custo: a corrida de fora sai por menos que o valor de uma entrega de quem é da casa.';
  const dia = DIAS[u.dia];
  return `${u.vale ? 'Sim' : 'Ainda não'}, pela conta de ${dia}, o dia com mais entregas de fora: são ${quantas(u.porNoite)} por noite, e um a mais da casa (${emReais(u.diaria)} de diária${u.porEntrega ? ` e ${emReais(u.porEntrega)} por entrega` : ''}) sai mais barato a partir de ${u.aPartirDe} por noite.`;
}
/** Dois pedidos na mesma corrida são duas entregas: só então as duas contas são ditas. */
const corridasE = (d: { corridas: number; entregas: number }): string => (d.entregas === d.corridas ? plural(d.corridas, 'corrida', 'corridas') : `${plural(d.corridas, 'corrida', 'corridas')}, com ${plural(d.entregas, 'entrega', 'entregas')}`);
export function oCusto(r: Custo): LidoPeloMister | SemPronto {
  if (!r.valores) return SEM_VALORES;
  return {
    rota: ROTA_DO_CUSTO,
    dados: limpo({
      assunto: 'custo', periodo: `últimas ${r.semanas} semanas, até ontem`,
      lojas: r.lojas.map((l) => limpo({
        loja: r.lojas.length > 1 ? deFora(l.nome, 40) : null,
        deFora: l.deFora.corridas
          ? `${corridasE(l.deFora)}, ${emReais(l.deFora.centavos)} no total, ${emReais(l.deFora.medio!)} por entrega, em média. ${l.deFora.pos > 0 ? `Os clientes pagaram ${emReais(l.deFora.taxa)} de taxa: a loja pôs ${emReais(l.deFora.pos)}.` : `A taxa dos clientes, ${emReais(l.deFora.taxa)}, cobriu.`}`
          : 'nenhuma corrida no período',
        daCasa: l.daCasa.entregas ? `${plural(l.daCasa.entregas, 'entrega', 'entregas')}${l.daCasa.porEntrega == null ? '' : `, ${emReais(l.daCasa.porEntrega)} cada uma, com a diária dentro`}` : 'nenhuma entrega no período',
        porDia: l.dias.map((d) => `${DIAS[d.dia]}: ${corridasE(d)}`), valeMaisUmDaCasa: valeMaisUm(l.umAMais, l.semanasDeHistoria),
        aConferir: l.deFora.aConferir ? `${plural(l.deFora.aConferir, 'corrida cancelada', 'corridas canceladas')} com taxa a conferir com o serviço de entrega, fora desta conta` : null,
      })),
      oQueAContaNaoDiz: 'A conta é só de custo. Contratar é decisão do presidente, e a Escala não muda por aqui.',
      onde: ONDE_FICA_O_CUSTO,
    }),
  };
}
