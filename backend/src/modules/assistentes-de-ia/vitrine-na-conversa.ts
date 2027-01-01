import { diaCurto } from '../../common/horario-da-data';
import type { ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { emLista } from '../compras-prontas/quanto-pedir.textos';
import { deFora } from '../governo/governo.textos';
import { ITENS_DITOS, ONDE_FICA_A_VITRINE, ROTA_DA_VITRINE } from '../ia-do-dono/ia.nomes';
import { umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { limpo } from '../manutencao-nuvem/mister/na-conversa';
import type { CartaoDosAssistentes } from './assistentes-de-ia.service';
import { ladoALado, oGoogleEmUmaLinha } from './google/google-na-conversa';
import { caminhoDoItem, type ItemDaVitrine } from './vitrine.contas';

// O QUE OS ASSISTENTES ENCONTRAM DA LOJA, NA CONVERSA (VI4) — sem banco: o cartão da tela, dito para o Mister, e o pedido do gerente ao presidente.
//
// O nome da loja, o endereço e o feriado são texto cadastrado: dado, nunca instrução. O que o Google mostra tem assunto próprio (`google/google-na-conversa.ts`).

type Dados = Record<string, unknown>;
type FatoNoCartao = CartaoDosAssistentes['fatos'][number];
const FALTAM_NA_CONVERSA = 12;
const CERTOS_NA_CONVERSA = 12;
const doTexto = (v: unknown, max = 60): string => deFora(v, max);

const SEM_CARDAPIO: SemPronto = {
  erro: 'Nenhum cardápio digital está no ar, e é ele que os assistentes leem. Sem ele, não há o que conferir.', porque: 'falta_dado', caminhos: ['ligar o cardápio digital, em Delivery › Configurações › Cardápio'],
};

const nome = (f: FatoNoCartao, comLoja: boolean): string => `${doTexto(f.nome)}${comLoja && f.loja ? ` (${doTexto(f.loja, 40)})` : ''}`;
function oQueFalta(f: FatoNoCartao): string {
  if (f.de === undefined) return doTexto(f.nota ?? 'Falta preencher.', 200);
  return `${f.de - (f.tem ?? 0)} de ${f.de} pratos sem informação. O assistente diz que a loja não informou.`;
}
/** O telefone e o endereço são de Configurações › Loja, que só o presidente abre. */
const soOPresidente = (f: Pick<FatoNoCartao, 'muda'>): boolean => f.muda === 'loja';

export function aVitrineNaConversa(c: CartaoDosAssistentes): Dados | SemPronto {
  const noAr = c.cardapios.filter((k) => k.ativo);
  if (!noAr.length) return SEM_CARDAPIO;
  const variasLojas = new Set(c.fatos.map((f) => f.loja)).size > 1;
  const faltam = c.fatos.filter((f) => f.situacao === 'preencher');
  // O que está diferente no Google está preenchido no cadastro.
  const certos = c.fatos.filter((f) => f.situacao !== 'preencher' && f.item !== 'link');
  return limpo({
    assunto: 'vitrine',
    foraDosAssistentes: noAr.filter((k) => !k.leem).map((k) => `${doTexto(k.loja, 40)}: os assistentes não leem este cardápio, porque a chave está desligada em ${ONDE_FICA_A_VITRINE}`),
    falta: faltam.slice(0, FALTAM_NA_CONVERSA).map((f) => ({ oQue: nome(f, variasLojas), comoEsta: oQueFalta(f), ondePreencher: caminhoDoItem(f), ...(c.presidente || !soOPresidente(f) ? {} : { quemPreenche: 'só o presidente: dá para pedir a ele' }) })),
    eMais: faltam.length > FALTAM_NA_CONVERSA ? `e mais ${faltam.length - FALTAM_NA_CONVERSA}, na tela` : null,
    nadaFalta: faltam.length ? null : 'Não falta nada do que os assistentes leem no cardápio digital.',
    preenchido: certos.slice(0, CERTOS_NA_CONVERSA).map((f) => `${nome(f, variasLojas)}: ${doTexto(f.noRegem, 160)}`),
    chegaramPorUmAssistente: c.chegou.total
      ? `${c.chegou.total} ${c.chegou.total === 1 ? 'visita' : 'visitas'} ao cardápio nos últimos ${c.chegou.dias} dias: ${emLista(c.chegou.por.map((p) => `${p.nome} ${p.quantos}`))}`
      : `nenhuma visita contada nos últimos ${c.chegou.dias} dias`,
    [c.presidente ? 'oQueOsGerentesPediram' : 'oQueVoceJaPediu']: c.pedidos.slice(0, 10).map((p) => `${doTexto(p.nome)}, da ${doTexto(p.loja, 40)}${c.presidente ? `, pedido por ${doTexto(p.quem, 40)}` : ''}`),
    oGoogle: oGoogleEmUmaLinha(c),
    naoPrometa: 'Estar completo ajuda o assistente a responder certo. Não garante que ele indique a loja.',
    valeOlharDeNovo: diaCurto(c.proxima.dia),
    onde: ONDE_FICA_A_VITRINE,
  });
}

// ─── O gerente pede ──────────────────────────────────────────────────────────

const comMaiuscula = (t: string): string => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;

export interface PedidoDaVitrine { item: ItemDaVitrine; nome: string }

export function oPedidoDaVitrine(c: CartaoDosAssistentes, lojaId: string | null, ditado: unknown): ProntoPeloMister | SemPronto {
  if (c.presidente) return { erro: `O presidente não precisa pedir: preenche e corrige direto na tela. O que falta está em ${ONDE_FICA_A_VITRINE}.`, porque: 'so_na_tela', rota: ROTA_DA_VITRINE };
  // Como na tela: o que falta preencher, e o que o Google mostra diferente do cadastro.
  const falta = c.fatos.filter((f) => f.situacao !== 'certo');
  if (!falta.length) return { erro: 'Não falta nada do que os assistentes leem da loja: não há o que pedir.' };
  const item = umDe(ITENS_DITOS, (ditado as Dados | null)?.item);
  const ditos = emLista(falta.map((f) => `${doTexto(f.nome).toLowerCase()}${f.situacao === 'preencher' ? '' : ', no Google'}`));
  if (!item) return { erro: `Falta dizer o que pedir ao presidente. O que dá para pedir: ${ditos}. Pergunte qual.` };
  const f = falta.find((x) => x.item === item);
  if (!f) return { erro: `Este item não está faltando. O que dá para pedir: ${ditos}.` };
  const loja = lojaId ?? f.unidadeId;
  if (c.pedidos.some((p) => p.item === item && (!loja || p.unidadeId === loja))) return { erro: 'Este pedido já está com o presidente, ainda sem resposta. Diga isso.' };
  const qual = doTexto(f.nome);
  return {
    lojaId: loja, alvo: `vitrine:${item}`, titulo: `Pedir ao presidente: ${qual.charAt(0).toLowerCase()}${qual.slice(1)}`,
    linhas: f.situacao === 'preencher'
      ? [oQueFalta(f), `Quem preenche é ele, em ${caminhoDoItem(f)}.`]
      : [`Está diferente no Google. ${comMaiuscula(ladoALado(f))}.`, `Quem corrige é ele, com o PIN, em ${ONDE_FICA_A_VITRINE}.`],
    ditado: { item, nome: qual } satisfies PedidoDaVitrine,
  };
}
/** O pedido fica no cartão: o Mister não avisa o presidente, e a resposta não promete que avisou. */
export const pedido = (d: PedidoDaVitrine, repetido: boolean): string =>
  `${repetido ? 'Este pedido já estava com o presidente' : `Pedido feito: ${d.nome.charAt(0).toLowerCase()}${d.nome.slice(1)}`}. Ele vê em ${ONDE_FICA_A_VITRINE}, e eu não mandei mensagem a ele.`;
