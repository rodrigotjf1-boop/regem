import { somarDias } from '../../../common/data';
import type { EnvioLido } from '../../compras-prontas/envio/envio.banco';
import { envioNaTela } from '../../compras-prontas/envio/envio.telas';
import { comPonto, diaDito } from '../../cozinha/cozinha-textos';
import { nomeDaLoja } from '../../manutencao/manutencao-tela';
import { juntar } from '../../manutencao/manutencao-textos';
import type { AparelhoNaConta } from '../consertos/aparelhos-na-conta';
import { contaPassou } from '../consertos/consertos.tela';
import { oQuePedeOCaso } from '../luz/caso.tela';
import type { CasoComEstado, PerguntaDaQueda } from '../luz/luz.leitura';
import { FOI_QUEDA_DE_LUZ, oQueSeViu } from '../luz/luz.tela';
import type { LojaNaNuvem } from '../manutencao-nuvem.comum';
import { responderam } from '../orcamentos/orcamentos.regras';
import { orcamentosChegaram, semResposta } from '../orcamentos/orcamentos.tela';
import type { OrcamentoDePe } from '../orcamentos/orcamentos-de-pe';

// O QUE A PARTE DA NUVEM PEDE A ALGUÉM (M2 e M3): a queda de luz, o prazo da distribuidora, o orçamento que chegou e a conta que passou do limite.
// Função pura. "O que pede você" da agenda junta estes com os da M1; o aviso e a conversa com o Mister leem daqui.

export type QuePede = 'queda' | 'caso' | 'dia_marcado' | 'falta_anotar' | 'chegaram' | 'sem_resposta' | 'conta' | 'sem_preco';
export interface PedeNaNuvem {
  chave: string;
  que: QuePede;
  titulo: string;
  loja: string | null;
  texto: string;
  abre: { que: 'queda' | 'caso' | 'orcamento' | 'aparelho'; id: string };
}

/** O conserto que terminou há mais que isto, e ninguém disse quanto custou, já não vale a pergunta. */
export const CONSERTO_DE_AGORA = 30;

/** Quantos itens a tela recebe; o que passa disso vai na conta. */
export const PEDEM_NA_NUVEM = 10;
export interface PedeNaTela {
  itens: (PedeNaNuvem & {
    /** A luz tem prazo de um dia útil: na tela, vem antes do que a agenda pede. */
    antes: boolean;
  })[];
  mais: number;
}
export const pedeNaTela = (pedem: readonly PedeNaNuvem[]): PedeNaTela => ({
  itens: pedem.slice(0, PEDEM_NA_NUVEM).map((x) => ({ ...x, texto: comPonto(x.texto), antes: x.que === 'queda' || x.que === 'caso' })),
  mais: Math.max(0, pedem.length - PEDEM_NA_NUVEM),
});

export interface ParaPedir {
  lojas: readonly LojaNaNuvem[];
  perguntas: readonly PerguntaDaQueda[];
  casos: readonly CasoComEstado[];
  orcamentos: readonly OrcamentoDePe[];
  /** A última mensagem de cada rascunho. */
  envios: ReadonlyMap<string, EnvioLido>;
  aparelhos: readonly AparelhoNaConta[];
}
export interface ParaQuem {
  /** Vê quanto custou, nesta loja. */
  ve: (loja: LojaNaNuvem) => boolean;
  /** Gerente ou presidente: quem pede orçamento e anota a resposta. */
  muda: boolean;
}

export interface PedeOOrcamento extends Pick<PedeNaNuvem, 'titulo' | 'texto'> {
  que: 'dia_marcado' | 'falta_anotar' | 'chegaram' | 'sem_resposta';
  /** Muda quando há algo novo do mesmo tipo: outra resposta, outro dia. É o que faz o aviso ser outro. */
  novidade: string;
}

/** O que um orçamento pede agora: o dia marcado; o que falta anotar; os preços para comparar; quem não respondeu. Um de cada vez. */
export function oQuePedeOOrcamento({ o, de }: OrcamentoDePe, envios: ReadonlyMap<string, EnvioLido>, q: { ve: boolean; muda: boolean }): PedeOOrcamento | null {
  const { loja, nome } = de;
  const escolhida = o.empresas.find((e) => e.escolhidaEm !== null);
  if (escolhida) {
    const quando = escolhida.vemEm === loja.hoje ? 'hoje' : escolhida.vemEm === somarDias(loja.hoje, 1) ? 'amanhã' : null;
    return quando && { que: 'dia_marcado', novidade: escolhida.vemEm!, titulo: `${nome}: ${escolhida.nome} vem ${quando}`, texto: `O dia anotado é ${diaDito(escolhida.vemEm!, loja.hoje)}. Confirme a hora com a empresa` };
  }
  if (!q.muda) return null;
  /** As que ninguém anotou ainda, pela última mensagem de cada uma. */
  const emQue = (situacao: string): { nomes: string[]; novidade: string } => {
    const delas = o.empresas.flatMap((e) => {
      const ultimo = semResposta(e) && e.rascunhoId ? envios.get(e.rascunhoId) : undefined;
      return ultimo && envioNaTela(ultimo, loja, new Date(loja.agora), q.ve).situacao === situacao ? [{ nome: e.nome, envio: ultimo.id }] : [];
    });
    return { nomes: delas.map((e) => e.nome), novidade: delas.map((e) => e.envio.slice(0, 8)).sort().join('-') };
  };
  const leia = emQue('respondido');
  if (leia.nomes.length)
    return { que: 'falta_anotar', novidade: leia.novidade, titulo: `${nome}: ${juntar(leia.nomes)} ${leia.nomes.length === 1 ? 'respondeu' : 'responderam'}`, texto: 'Leia e anote o preço e o dia' };
  const chegaram = responderam(o.empresas).length;
  if (chegaram)
    return {
      que: 'chegaram',
      novidade: String(chegaram),
      titulo: `${nome}: ${orcamentosChegaram(chegaram)}`,
      texto: !q.ve ? 'Os preços ficam com o presidente' : o.ate ? `O prazo é ${diaDito(o.ate, loja.hoje)}` : 'Veja lado a lado e escolha',
    };
  const mudas = emQue('sem_resposta');
  return mudas.nomes.length
    ? { que: 'sem_resposta', novidade: mudas.novidade, titulo: `${nome}: ${juntar(mudas.nomes)} não ${mudas.nomes.length === 1 ? 'respondeu' : 'responderam'}`, texto: 'Telefone, ou peça a outra empresa' }
    : null;
}

export function oQuePedeNaNuvem(p: ParaPedir, q: ParaQuem): PedeNaNuvem[] {
  const loja = (l: LojaNaNuvem): string | null => nomeDaLoja(p.lojas, l.id);
  return [
    ...p.perguntas.map((x): PedeNaNuvem => ({ chave: `q-${x.queda.id}`, que: 'queda', titulo: FOI_QUEDA_DE_LUZ, loja: loja(x.loja), texto: oQueSeViu(x.queda, x.loja), abre: { que: 'queda', id: x.queda.id } })),
    ...p.casos.flatMap((x): PedeNaNuvem[] => {
      const pede = oQuePedeOCaso(x.estado, x.aparelho.nome, x.loja.hoje);
      return pede ? [{ chave: `l-${x.caso.id}`, que: 'caso', titulo: pede.titulo, loja: loja(x.loja), texto: pede.texto, abre: { que: 'caso', id: x.caso.id } }] : [];
    }),
    ...p.orcamentos.flatMap((x): PedeNaNuvem[] => {
      const pede = oQuePedeOOrcamento(x, p.envios, { ve: q.ve(x.de.loja), muda: q.muda });
      return pede ? [{ chave: `o-${x.o.id}`, que: pede.que, titulo: pede.titulo, loja: loja(x.de.loja), texto: pede.texto, abre: { que: 'orcamento', id: x.o.id } }] : [];
    }),
    // Quanto custou e a conta, com a porcentagem, são só de quem vê valores.
    ...p.aparelhos
      .filter((a) => a.pergunta && q.ve(a.loja))
      .map((a): PedeNaNuvem => ({ chave: `c-${a.aparelho.id}`, que: 'conta', titulo: `${a.aparelho.nome}: consertar ou trocar?`, loja: loja(a.loja), texto: contaPassou(a), abre: { que: 'aparelho', id: a.aparelho.id } })),
    ...p.aparelhos
      .filter((a) => q.ve(a.loja))
      .flatMap((a): PedeNaNuvem[] => {
        const ultimo = a.historia.semAnotar.find((s) => s.dia >= somarDias(a.loja.hoje, -CONSERTO_DE_AGORA));
        return ultimo
          ? [{ chave: `p-${a.aparelho.id}`, que: 'sem_preco', titulo: `${a.aparelho.nome}: quanto custou o conserto?`, loja: loja(a.loja), texto: `Terminou em ${diaDito(ultimo.dia, a.loja.hoje)}. Entra na conta dos 2 anos`, abre: { que: 'aparelho', id: a.aparelho.id } }]
          : [];
      }),
  ];
}
