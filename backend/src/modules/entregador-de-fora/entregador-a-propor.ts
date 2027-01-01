import type { ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { emLista } from '../compras-prontas/quanto-pedir.textos';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { quemDaCasa, type Achado } from './entregador-na-conversa';
import {
  aOferta, asQueServem, cabeNoDia, horaNa, numeroDe, oPedidoDoGerente, paraChamar, paraEsperar, paraPedir, paraRecusar, passaDoDia, primeiroNome, semOferta,
} from './entregador-proposto';
import { ONDE_FICAM_OS_AJUSTES, ROTA_DE_QUEM_LEVA, ROTA_DOS_AJUSTES, SERVICOS_DITOS } from './entregador.nomes';
import type { NaLista } from './lista.service';
import { motivoDeNaoChamar, quandoEntrega } from './reguas';
import { aQuemPerguntar, falaDo, osLigados, temServico } from './servico-na-conversa';

// O QUE DÁ PARA PROPOR (EF4), com a loja já lida: a proposta, ou a recusa com o motivo. Sem banco e sem rede: quem pergunta o preço é o serviço, que
// volta aqui com a resposta. A avaliação do Mister usa esta mesma função.

type Dados = Record<string, unknown>;
/** Ainda não há preço de agora para este pedido: é preciso perguntar. */
export const FALTA_O_PRECO = 'falta_o_preco' as const;

const SO_O_PRESIDENTE: SemPronto = { erro: 'Chamar um entregador de fora é do presidente, com o PIN.', porque: 'perfil', quemPode: 'o presidente', caminhos: ['pedir a ele, com fora_pedir'] };
/** Antes de qualquer leitura: a ação que não é deste perfil. */
export const naoEDele = (acao: string, presidente: boolean): SemPronto | null =>
  (acao === 'fora_chamar' || acao === 'fora_recusar') && !presidente ? SO_O_PRESIDENTE : acao === 'fora_pedir' && presidente ? { erro: 'Quem está falando é o presidente: ele mesmo aprova. Proponha fora_chamar.' } : null;

function oDaCasa({ l, n }: Achado, d: Dados, agora: Date): ProntoPeloMister | SemPronto {
  const numero = numeroDe(n.pedido);
  if (n.situacao === 'chamada') return { erro: `O pedido ${numero} já está com um entregador de fora.` };
  if (n.pedido.entregador) return { erro: `O pedido ${numero} já está com ${primeiroNome(n.pedido.entregador.nome ?? 'Alguém da casa')}.` };
  const e = quemDaCasa(l, n, d.quemDaCasa);
  if ('erro' in e) return e;
  const chega = quandoEntrega(l, n, e, agora);
  if (chega == null)
    return { erro: `Não sei a que horas ${primeiroNome(e.nome)} entrega o pedido ${numero}: falta a hora da volta, ou o endereço no mapa. Diga isso.`, porque: 'falta_dado', caminhos: ['marcar quem leva na tela, no Painel'], rota: ROTA_DE_QUEM_LEVA };
  return paraEsperar(l, n, e, chega, escrito(d.avisarCliente, 5).toLowerCase() !== 'nao');
}

/** `perguntei`: o preço acabou de ser pedido, e o que houver agora é a resposta. As recusas da tela (a receber na porta, de outro aplicativo…) vêm como exceção, com o texto dela. */
function oDeFora({ l, n }: Achado, d: Dados, chamar: boolean, valores: boolean, perguntei: boolean): ProntoPeloMister | SemPronto | typeof FALTA_O_PRECO {
  const numero = numeroDe(n.pedido);
  if (n.recado?.tipo === 'esperar')
    return { erro: `A loja decidiu esperar ${primeiroNome(n.recado.colaborador ?? '')} no pedido ${numero}. Para propor um de fora de novo, a pessoa toca em "Não esperar mais", na tela.`, porque: 'so_na_tela', rota: ROTA_DE_QUEM_LEVA };
  motivoDeNaoChamar(n);
  if (!temServico(l)) return { erro: 'Nenhum serviço de entrega está ligado nesta loja. Quem liga é o presidente, na tela.', porque: 'so_na_tela', caminhos: [`ligar em ${ONDE_FICAM_OS_AJUSTES}`], rota: ROTA_DOS_AJUSTES };
  const dito = escrito(d.servico, 30), so = dito ? umDe(SERVICOS_DITOS, dito) : null, ligados = osLigados(l);
  if (dito && (!so || !ligados.includes(so)))
    return { erro: `${so ? falaDo(so).O : 'Esse serviço'} não está entre os serviços de entrega desta loja. O que há: ${emLista(ligados.map((s) => falaDo(s).nome))}. Pergunte se serve.` };
  const dele: NaLista = so ? { ...n, ofertas: n.ofertas.filter((x) => x.servico === so), recusas: n.recusas.filter((x) => x.servico === so) } : n;
  if (!perguntei && (!dele.ofertas.length || (!so && aQuemPerguntar(l, n).length))) return FALTA_O_PRECO;
  const o = aOferta(l, dele);
  if (!o) return semOferta(l, dele, valores, so ?? undefined, so ? (asQueServem(l, n)[0] ?? null) : null);
  if (!cabeNoDia(l, o.centavos)) return passaDoDia(l, o.centavos, valores);
  return chamar ? paraChamar(l, n, o) : paraPedir(l, n, o, valores);
}

export function aProposta(a: Achado, acao: string, d: Dados, x: { valores: boolean; agora: Date; perguntei?: boolean }): ProntoPeloMister | SemPronto | typeof FALTA_O_PRECO {
  const { l, n } = a, jaPediu = oPedidoDoGerente(n);
  if (acao === 'fora_esperar') return oDaCasa(a, d, x.agora);
  if (acao === 'fora_recusar') return jaPediu ? paraRecusar(l, n, jaPediu) : { erro: `Ninguém está pedindo um entregador de fora para o pedido ${numeroDe(n.pedido)}. Não há o que responder.` };
  if (acao === 'fora_pedir' && jaPediu) return { erro: `O pedido ${numeroDe(n.pedido)} já está com o presidente desde as ${horaNa(l, new Date(jaPediu.em))}. Diga isso: falta ele responder.` };
  return oDeFora(a, d, acao === 'fora_chamar', x.valores, !!x.perguntei);
}
