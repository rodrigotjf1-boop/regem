import { mesEscrito } from '../../pacote-contador/pacote.textos';
import { deFora, emReais, nomes, plural } from '../textos';
import type { LojaNaTela } from './gorjeta-na-tela';
import { NA_GORJETA } from './regras-da-gorjeta';

// O AVISO DA GORJETA DO MÊS (protótipo, "No celular"): o que a tela mostra ao presidente daquela loja, em poucas frases. O texto é fixo, nunca
// escrito pela IA. Leva o total da loja e quantas pessoas dividem, e nunca a parte de alguém: quem recebe pede para ver. Sem banco e sem
// relógio; quem manda é a volta dos avisos do Mister.

/** `regra`: a loja ainda não disse como divide. `falta`: há o que acertar. `pronta`: dá para fechar. */
export type MomentoDaGorjeta = 'regra' | 'falta' | 'pronta';

export interface AvisoDaGorjeta {
  /** Um por loja e mês. O da regra que falta é um só, e não um por mês. */
  chave: string;
  loja: string;
  mes: string;
  momento: MomentoDaGorjeta;
  /** Sem ponto no fim, e sem valor: é o que vai no modelo do WhatsApp e à escolha da hora. */
  titulo: string;
  detalhe: string;
  fuso: string | null;
}

const MOMENTO: Partial<Record<LojaNaTela['situacao'], MomentoDaGorjeta>> = { sem_regra: 'regra', falta: 'falta', pronta: 'pronta' };
const AQUI = `Está em ${NA_GORJETA.texto}.`;
const minuscula = (t: string): string => t.charAt(0).toLocaleLowerCase('pt-BR') + t.slice(1);
/** "cartão", "Pix", "pago no iFood": o Pix é nome próprio. */
const daForma = (nome: string): string => (nome.startsWith('Pix') ? nome : minuscula(nome));

/** O que avisar desta loja, com a tela como o presidente a vê. Nulo: ela não pede nada agora. */
export function avisoDaGorjeta(l: LojaNaTela, o: { mes: string; fuso: string | null }): AvisoDaGorjeta | null {
  const momento = MOMENTO[l.situacao];
  if (!momento || !l.entrou) return null;
  const { mes, fuso } = o;
  const doMes = mesEscrito(mes);
  const total = emReais(l.entrou.total.centavos);
  const aviso = (titulo: string, ...frases: (string | null)[]): AvisoDaGorjeta => ({
    chave: `gorjeta:${l.id}:${momento === 'regra' ? 'regra' : mes}`, loja: l.id, mes, momento, fuso,
    titulo: `${deFora(l.nome, 40)}: ${titulo}`, detalhe: [...frases.filter(Boolean), AQUI].join('\n\n'),
  });

  if (momento === 'regra')
    return aviso(
      'falta a regra para dividir a gorjeta', `Em ${doMes} entraram ${total} de taxa de serviço. Sem a regra confirmada, eu só somo: não digo quanto cabe a ninguém.`,
      'Ela pode estar na convenção, num acordo da loja ou no contrato. Quem confirma é você.',
    );
  if (momento === 'falta')
    return aviso(
      `falta acertar a gorjeta de ${doMes}`, `Entraram ${total} de taxa de serviço. A parte de cada um só sai com as horas e os pontos de todos.`,
      `Falta acertar: ${nomes(l.conferir.filter((c) => c.falta).map((c) => minuscula(c.titulo)))}.`,
    );
  const { fica, dividir, formas } = l.entrou;
  const comoDivide = `${l.divisao!.porHoras ? 'por horas e pontos' : 'por igual'}, para ${plural(l.divisao!.linhas.length, 'pessoa', 'pessoas')}`;
  return aviso(
    `a gorjeta de ${doMes} está pronta para fechar`,
    fica ? `Entraram ${total}. Ficam na loja ${emReais(-fica.centavos)}, como a regra diz, e ${emReais(dividir!.centavos)} se dividem ${comoDivide}.` : `São ${total}, ${comoDivide}.`,
    `Entrou assim: ${nomes(formas.map((f) => `${daForma(f.nome)} ${emReais(f.centavos)}`), 6)}. Tudo vai para a folha.`,
    l.fechar?.texto ?? null,
  );
}
