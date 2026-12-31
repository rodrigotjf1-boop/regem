import type { Aplicativo, Assunto, Guardado, Visto } from '../lojas-nos-aplicativos/achado';
import type { BebidaNaTela, QuadroDaBebida } from '../lojas-nos-aplicativos/bebida/bebida.service';
import type { Fatos } from '../lojas-nos-aplicativos/cancelamentos/contestar';
import { gavetaDe, quadroDos, type GavetaDoCancelamento, type QuadroDosCancelamentos } from '../lojas-nos-aplicativos/cancelamentos/linha-do-cancelamento';
import {
  acharLinha, acharPedido, arrumarNaConversa, bebidaNaConversa, cancelamentoNaConversa, cancelamentosNaConversa, prontoDaLinha, prontoParaAnotar, type NaConversa, type Pronto, type SemPronto,
} from '../lojas-nos-aplicativos/na-conversa';
import { montarQuadro, type Quadro } from '../lojas-nos-aplicativos/quadro';
import { lerPerguntaDosAplicativos, propostaDosAplicativos, type ParametrosDosAplicativos, type PropostaDosAplicativos } from './mister-acoes-aplicativos';
import type { NivelDoMister } from './mister-agente.regras';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';

// AS LOJAS NOS APLICATIVOS NA AVALIAÇÃO DO MISTER (fase AP5) — funções puras. Tudo na loja de teste é inventado, e o que a IA recebe sai das MESMAS funções da
// conversa, sobre a resposta que a tela daria (ERR-639). Nada é lido do banco, gravado nem mandado a aplicativo nenhum.
//
// Na loja de teste, sexta, 13/11/2026, 20:15: a 99 devia ter aberto às 20:00 e está fechada; o Pudim da casa acabou e segue à venda no iFood e na 99; o Suco de uva
// voltou e segue pausado na 99; o X-Bacon está mais caro no iFood do que no cadastro; o Filé à parmegiana está sem foto; e o feriado do dia 20 só muda no Portal.
// Dos cancelamentos, dá para contestar o 4755 do iFood, até amanhã, e o 2207 da 99; o iFood analisa o 4801 e já aceitou o 4702, cujo dinheiro ainda não voltou.

type Quem = { nivel: NivelDoMister };
const LOJA = { id: '00000000-0000-4000-8000-0000000000c1', nome: 'Loja Centro' };
const HOJE = '2026-11-13';
const AGORA = new Date(`${HOJE}T20:15:00-03:00`);
const em = (dia: string, hhmm: string): string => new Date(`2026-11-${dia}T${hhmm}:00-03:00`).toISOString();
const presidente = (q: Quem): boolean => q.nivel === 'presidente';

// ─── O que está diferente ────────────────────────────────────────────────────

let quantos = 0;
const achado = (assunto: Assunto, apps: Aplicativo[], alvo: string, visto: Visto, mais: Partial<Guardado> = {}): Guardado[] =>
  apps.map((aplicativo) => ({
    id: `00000000-0000-4000-8000-${String(++quantos).padStart(12, 'a')}`, lojaId: LOJA.id, aplicativo, assunto, alvo, produtoId: alvo.startsWith('prato-') ? alvo : null, situacao: 'aberto', visto,
    leituraEm: em('13', '20:12'), abertoEm: em('13', '20:05'), quietoAte: null, quietoEm: null, mudeiEm: null, ...mais,
  }));
const ACHADOS: Guardado[] = [
  ...achado('loja_fechada', ['99food'], 'loja', { dia: HOJE, deviaAbrir: '20:00', la: 'fechada', vendeNoTurno: 41_200 }),
  ...achado('sem_estoque', ['ifood', '99food'], 'prato-pudim', { nome: 'Pudim da casa', porque: 'estoque', desde: em('13', '19:20') }),
  ...achado('voltou', ['99food'], 'prato-suco', { nome: 'Suco de uva', porque: 'estoque', desde: em('13', '18:40') }),
  ...achado('preco', ['ifood'], 'prato-bacon', { nome: 'X-Bacon', noRegem: 3295, noApp: 3495, chave: '1012' }),
  ...achado('foto', ['ifood', '99food'], 'prato-file', { nome: 'Filé à parmegiana' }),
  ...achado('feriado', ['ifood'], '2026-11-20', { nome: 'Consciência Negra', dia: '2026-11-20', ate: null, fechaTudo: false, abre: '11:00', fecha: '16:00', fechaDeSempre: '23:00', pausoSozinho: true }),
  ...achado('preco', ['99food'], 'prato-salada', { nome: 'Salada com frango', noRegem: 3000, noApp: 2800 }, { situacao: 'proposito', quietoEm: em('02', '15:00') }),
];
const quadro = (q: Quem): Quadro =>
  montarQuadro({
    lojas: [{
      ...LOJA, naHora: true, ligados: ['ifood', '99food'],
      lugares: [{ lugar: 'ifood', situacao: 'pausado', ate: em('13', '20:40') }, { lugar: '99food', situacao: 'fechado' }, { lugar: 'cardapio', situacao: 'aberto' }],
    }],
    achados: ACHADOS, leituras: [{ lojaId: LOJA.id, lugar: 'ifood', oQue: 'cardapio', lidoEm: em('13', '20:12'), falhou: false }], semLeitura: [], pausa: null,
    contexto: { agora: AGORA, presidente: presidente(q), colaboradorId: null, vendas: () => null, andamento: () => null, quemDisse: () => null, temFoto: () => true, proximaAbertura: () => null },
  });

// ─── Os cancelamentos ────────────────────────────────────────────────────────

const pedido = (numero: string, dia: string, entrou: string, cancelou: string, centavos: number, mais: Partial<Fatos> = {}): Fatos => ({
  pedidoId: `00000000-0000-4000-8000-${numero.padStart(12, '0')}`, numero, canal: 'ifood', lojaId: LOJA.id, loja: LOJA.nome, fuso: 'America/Sao_Paulo', centavos, entrouEm: em(dia, entrou), aceitoEm: em(dia, entrou),
  prontoEm: null, saiuEm: null, levou: null, entregueEm: null, comCodigo: false, canceladoEm: em(dia, cancelou), quemCancelou: 'aplicativo', aLojaDisse: null, disputa: null, chegandoEm: null, chat: null,
  gemeo: null, atendeu: null, marca: null, ...mais,
});
const marca = (m: Partial<NonNullable<Fatos['marca']>>): NonNullable<Fatos['marca']> => ({
  versao: 3, motivoDito: null, largadoEm: null, contestadoEm: null, protocolo: null, resposta: null, respostaMotivo: null, respondidoEm: null, voltouEm: null, centavos: null, ...m,
});
const recusada = (dia: string): Fatos['disputa'] => ({ pediuEm: em(dia, '19:12'), fim: 'recusou', recusouEm: em(dia, '19:16') });
const FATOS: Fatos[] = [
  pedido('4755', '07', '18:32', '19:20', 11_890, { prontoEm: em('07', '18:58'), saiuEm: em('07', '19:06'), levou: 'loja', disputa: recusada('07') }),
  pedido('2207', '12', '19:20', '20:10', 5825, { canal: '99food', prontoEm: em('12', '19:41'), saiuEm: em('12', '19:47'), levou: 'loja', entregueEm: em('12', '19:58'), comCodigo: true }),
  pedido('4801', '10', '18:40', '19:20', 7190, { prontoEm: em('10', '19:02'), saiuEm: em('10', '19:08'), levou: 'loja', disputa: recusada('10'), marca: marca({ contestadoEm: '2026-11-12', centavos: 7190 }) }),
  pedido('4702', '03', '18:30', '19:20', 9420, {
    prontoEm: em('03', '18:55'), saiuEm: em('03', '19:02'), levou: 'loja', disputa: recusada('03'),
    marca: marca({ contestadoEm: '2026-11-05', resposta: 'aceitou', respondidoEm: em('07', '10:00'), centavos: 9420 }),
  }),
];
const cancelamentos = (q: Quem): QuadroDosCancelamentos => quadroDos(FATOS, [], '2026-08-15', AGORA, presidente(q), true);
const gaveta = (q: Quem, id: string): GavetaDoCancelamento => gavetaDe(FATOS.find((f) => f.pedidoId === id)!, AGORA, presidente(q));

// ─── A bebida ────────────────────────────────────────────────────────────────

const bebida = (nome: string, situacao: BebidaNaTela['situacao'], vendeu: number): BebidaNaTela => ({
  id: nome, nome, grupo: 'Bebidas', situacao, onde: ['loja', 'cardapio'], noDigital: true, vendeu, resposta: null, leva: [], podeMarcar: true,
});
const daBebida = (q: Quem): QuadroDaBebida => ({
  ultimoDia: '2027-03-17', aPartirDe: '2027-03-18', faltam: 124, valendo: false, escolha: null, como: 'vende', bebidas: [bebida('Cerveja pilsen', 'net', 38), bebida('Batida de coco', 'falta', 6), bebida('Refrigerante lata', 'sem', 210)],
  presidente: presidente(q), loja: LOJA.nome, versao: 0, podeEscolher: presidente(q) ? ['tirar', 'retirada', 'seguir'] : [], cliente: 'Venda proibida para menores de 18 anos.', via: { pedeDocumento: true, texto: '' },
  opcoesSoltas: { total: 0, primeiras: [] }, lembro: presidente(q),
});

// ─── A consulta e as propostas ───────────────────────────────────────────────

function consultar(q: Quem, p: Exclude<ReturnType<typeof lerPerguntaDosAplicativos>, { erro: string }>): NaConversa | SemPronto {
  if (p.assunto === 'arrumar') return arrumarNaConversa(quadro(q));
  if (p.assunto === 'bebida') return bebidaNaConversa(daBebida(q));
  if (!p.pedido) return cancelamentosNaConversa(cancelamentos(q));
  const l = acharPedido(cancelamentos(q).linhas, { numero: p.pedido, aplicativo: p.aplicativo });
  return 'erro' in l ? l : cancelamentoNaConversa(gaveta(q, l.id));
}

export function aplicativosNaAvaliacao(en: Record<string, unknown>, q: Quem): ResultadoDaFerramenta {
  const p = lerPerguntaDosAplicativos(en);
  const r = 'erro' in p ? p : consultar(q, p);
  return 'erro' in r ? { ok: false, dados: { erro: r.erro } } : { ok: r.ok, dados: r.dados };
}

function preparar(q: Quem, { pedido: p }: ParametrosDosAplicativos): Pronto | SemPronto {
  if (p.faz === 'anotar') {
    const l = acharPedido(cancelamentos(q).linhas, { numero: p.pedido, aplicativo: p.aplicativo });
    return 'erro' in l ? l : prontoParaAnotar(gaveta(q, l.id), p, { id: LOJA.id });
  }
  const oQue = p.faz === 'arrumar' ? p.oQue : 'acertar';
  const l = acharLinha(quadro(q).linhas, { oQue, item: p.item, aplicativo: p.aplicativo });
  return 'erro' in l ? l : prontoDaLinha(l, oQue, presidente(q));
}
/** O mesmo que a mensagem mostraria, com as mesmas recusas. O perfil já foi conferido. */
export function propostaDosAplicativosNaAvaliacao(p: ParametrosDosAplicativos, q: Quem): PropostaDosAplicativos | { erro: string } {
  const r = preparar(q, p);
  return 'erro' in r ? { erro: r.erro } : propostaDosAplicativos(p.acao, r);
}
