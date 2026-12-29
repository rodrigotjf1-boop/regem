import { minuscula } from '../../cozinha/cozinha-contas';
import { comPonto, diaDito, plural } from '../../cozinha/cozinha-textos';
import { reais } from '../../manutencao/manutencao-textos';
import { type Perda, quantoDito, somarPerdas } from './comida-perdida';
import { limiteDe, type MomentoDoCaso, type PrazosDaLuz } from './prazos-da-distribuidora';

// OS TEXTOS PRONTOS DO CASO DE LUZ (M3; MT-9 e MT-10). Função pura. QUEM MANDA É UMA PESSOA, pelo site ou pelo telefone da distribuidora: o
// Regem escreve o que a loja já sabe e nunca fala com ela.
//
//  • Só entra fato que alguém anotou. O que falta sai entre colchetes, com o lugar onde a pessoa acha.
//  • Nenhum texto diz que a distribuidora "tem de pagar", nem promete resultado: pede a vistoria, a resposta, uma nova análise.
//  • A comida vai num texto à parte, e quem não vê valores a recebe sem nenhum número em reais.

export type QualTexto = 'pedido' | 'comida' | 'cobrar' | 'ouvidoria';
export interface TextoPronto {
  chave: QualTexto;
  titulo: string;
  texto: string;
  /** O que a pessoa precisa saber antes de copiar. */
  dica: string | null;
}

export interface ParaOsTextos {
  aparelho: { nome: string; marcaModelo: string | null };
  caiu: { dia: string; hora: string };
  voltou: { dia: string; hora: string } | null;
  oQueHouve: string;
  guardaComida: boolean;
  instalacao: string | null;
  /** Quem vai mandar: a pessoa que está com a tela aberta. */
  contato: { nome: string; cargo: string | null };
  protocolo: string | null;
  pedidoEm: string | null;
  respostaEm: string | null;
  prazos: PrazosDaLuz;
  momento: MomentoDoCaso;
  /** As perdas que a pessoa escolheu. */
  comida: readonly Perda[];
  veValores: boolean;
  hoje: string;
}

export const QUEM_MANDA_E_UMA_PESSOA = 'Quem manda é uma pessoa da loja, pelo site ou pelo telefone deles. Eu guardo a cópia.';
export const FALTA_O_TOTAL = 'Sem os valores: quem os vê copia o texto com o total.';

/** "das 21:32 às 21:51", "às 21:32". */
export const asHoras = (p: Pick<ParaOsTextos, 'caiu' | 'voltou'>, hoje: string): string =>
  !p.voltou ? `às ${p.caiu.hora}` : p.voltou.dia === p.caiu.dia ? `das ${p.caiu.hora} às ${p.voltou.hora}` : `das ${p.caiu.hora} às ${p.voltou.hora} de ${diaDito(p.voltou.dia, hoje)}`;

const CARGO: Record<string, string> = { gerente: 'gerente', supervisao: 'supervisão' };
/** O cargo como se diz à distribuidora; o do presidente e o de quem é da equipe não ajudam em nada. */
export const cargoDito = (categoria: string | null | undefined): string | null => CARGO[categoria ?? ''] ?? null;

function oPedido(p: ParaOsTextos): TextoPronto {
  const voltou = !p.voltou ? '' : p.voltou.dia === p.caiu.dia ? ` A energia voltou às ${p.voltou.hora}.` : ` A energia voltou em ${diaDito(p.voltou.dia, p.hoje)}, às ${p.voltou.hora}.`;
  return {
    chave: 'pedido',
    titulo: 'O pedido à distribuidora',
    texto: [
      'Peço o ressarcimento de um aparelho danificado por uma queda de energia.',
      '',
      `Número da instalação: ${p.instalacao ?? '[está na conta de luz]'}`,
      `Quando: ${diaDito(p.caiu.dia, p.hoje)}, por volta das ${p.caiu.hora}.${voltou}`,
      `O que aconteceu: ${comPonto(minuscula(p.oQueHouve))}`,
      `Aparelho: ${minuscula(p.aparelho.nome)}, marca e modelo ${p.aparelho.marcaModelo ?? '[estão na etiqueta]'}.${p.guardaComida ? ' Ele guarda alimento perecível.' : ''}`,
      `Contato: ${p.contato.nome}${p.contato.cargo ? `, ${p.contato.cargo}` : ''}, por este telefone.`,
      '',
      'Peço o número do protocolo e a data da vistoria.',
    ].join('\n'),
    dica: null,
  };
}

function aComida(p: ParaOsTextos): TextoPronto {
  const { totalCentavos, semValor } = somarPerdas(p.comida);
  const cada = (c: Perda): string => {
    const partes = [quantoDito(c), !p.veValores ? null : c.valorCentavos === null ? 'valor a confirmar' : reais(c.valorCentavos)].filter(Boolean);
    return partes.length ? `${c.nome}: ${partes.join(', ')}` : c.nome;
  };
  const total = p.veValores && semValor < p.comida.length ? [`Total: ${reais(totalCentavos)}${semValor ? `, sem contar ${plural(semValor, 'item', 'itens')} com o valor a confirmar` : ''}`] : [];
  return {
    chave: 'comida',
    titulo: 'A comida perdida',
    texto: [
      `Na mesma queda de energia de ${diaDito(p.caiu.dia, p.hoje)}, às ${p.caiu.hora}${p.protocolo ? ` (protocolo ${p.protocolo})` : ''}, perdemos a comida que estava no aparelho (${minuscula(p.aparelho.nome)}):`,
      '',
      ...p.comida.map(cada),
      ...total,
      '',
      'Mando as fotos com a hora e as notas de compra. Peço o pagamento e a resposta por escrito.',
    ].join('\n'),
    dica: p.veValores ? null : FALTA_O_TOTAL,
  };
}

/** "O pedido 2027.01, de quarta, 27/01," */
const oPedidoDito = (p: ParaOsTextos): string => `O pedido ${p.protocolo ? `${p.protocolo}, ` : ''}de ${diaDito(p.pedidoEm!, p.hoje)},`;

function ninguemVeio(p: ParaOsTextos): TextoPronto {
  const { vistoria, resposta } = p.prazos;
  const espera = limiteDe(resposta);
  return {
    chave: 'cobrar',
    titulo: 'Avisar que ninguém veio',
    texto: [
      `${oPedidoDito(p)} é de um aparelho${p.guardaComida ? ' que guarda comida' : ''} (${minuscula(p.aparelho.nome)}). O prazo da vistoria era de ${plural(vistoria.dias, vistoria.uteis ? 'dia útil' : 'dia', vistoria.uteis ? 'dias úteis' : 'dias')}, e ninguém veio até ${diaDito(limiteDe(vistoria)!, p.hoje)}.`,
      '',
      `Vamos consertar o aparelho e guardamos as fotos, o orçamento e as peças.${espera ? ` Esperamos a resposta até ${diaDito(espera, p.hoje)}.` : ''}`,
    ].join('\n'),
    dica: null,
  };
}

function aReclamacao(p: ParaOsTextos): TextoPronto {
  const queda = `A energia caiu em ${diaDito(p.caiu.dia, p.hoje)}, ${asHoras(p, p.hoje)}, e o aparelho parou na mesma hora.`;
  const chamada = p.protocolo ? `o pedido ${p.protocolo}` : `o pedido de ${diaDito(p.pedidoEm!, p.hoje)}`;
  const ate = (prazo: PrazosDaLuz['resposta'] | null): string => (prazo && limiteDe(prazo) ? diaDito(limiteDe(prazo)!, p.hoje) : 'o dia previsto na norma');
  const corpo: Partial<Record<MomentoDoCaso, string[]>> = {
    negou: [`Discordo da resposta ao${chamada.slice(1)}.`, '', `${queda} Mando o laudo do técnico, as fotos e o orçamento.`, '', 'Peço a cópia do processo e uma nova análise.'],
    sem_resposta: [`Ainda não recebi a resposta sobre ${chamada}. O prazo era até ${ate(p.prazos.resposta)}.`, '', queda, '', 'Peço a resposta por escrito e a cópia do processo.'],
    sem_pagamento: [
      `A resposta ao${chamada.slice(1)} saiu${p.respostaEm ? ` em ${diaDito(p.respostaEm, p.hoje)}` : ''}, e o prazo para consertar, trocar ou pagar era até ${ate(p.prazos.pagamento)}.`,
      '',
      'Peço por escrito o dia em que isso será feito.',
    ],
  };
  return { chave: 'ouvidoria', titulo: 'A reclamação na Ouvidoria', texto: corpo[p.momento]!.join('\n'), dica: null };
}

/** Os que servem ao momento em que o caso está. */
export function textosProntos(p: ParaOsTextos): TextoPronto[] {
  return [
    ...(p.momento === 'fim' ? [] : [oPedido(p)]),
    ...(p.comida.length ? [aComida(p)] : []),
    ...(p.momento === 'passou' ? [ninguemVeio(p)] : []),
    ...(p.momento === 'negou' || p.momento === 'sem_resposta' || p.momento === 'sem_pagamento' ? [aReclamacao(p)] : []),
  ];
}
