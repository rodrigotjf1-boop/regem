import { diaCurto } from '../../../common/horario-da-data';
import { comMaiuscula, diaBr, noDia, plural } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { deFora } from '../../governo/governo.textos';
import { CATALOGO, emReais, lojasDitas, oLimite, ondeVale, POR_DITO, type LojaDita, type Tipo } from './catalogo';
import { diaDito, faltaDito } from './contas';

// O QUE OS AVISOS DAS AUTORIZAÇÕES DIZEM (AG12, fase SQ3; `mockups/regem-mister-autorizacoes.html`, "No celular"). Textos fixos, sem IA. O título
// basta sozinho: fora das 24 horas do WhatsApp, só ele chega. Nenhum dá a entender que o Mister paga, publica ou assina.

/** "religar o produto que voltou". */
const nomeCurto = (tipo: Tipo): string => CATALOGO[tipo].nome.charAt(0).toLowerCase() + CATALOGO[tipo].nome.slice(1);
const comLojas = (tipo: Tipo, lojas: readonly LojaDita[]): string => `${nomeCurto(tipo)}, ${lojasDitas(lojas)}`;

export interface TextoDoAviso {
  titulo: string;
  detalhe: string;
}

// ── a oferta (SQ-6) ──

const OFERTA: Readonly<Record<Tipo, { vezQue: string; mandou: string; faca: string }>> = {
  religar: { vezQue: 'que um produto voltou a ter estoque', mandou: 'você mandou religar', faca: 'religue' },
  plano: { vezQue: 'que o plano de postagens ia acabar', mandou: 'você mandou pedir o próximo', faca: 'peça' },
  impressao: { vezQue: 'que uma impressora parou', mandou: 'você mandou reiniciar a impressão', faca: 'reinicie' },
  teste: { vezQue: 'que uma impressora voltou', mandou: 'você mandou a via de teste na hora', faca: 'mande' },
  nota: { vezQue: 'que uma nota ficou sem resposta', mandou: 'você mandou perguntar de novo à SEFAZ', faca: 'pergunte' },
  boleto: { vezQue: 'que você fotografou um boleto', mandou: 'você mandou anotar', faca: 'anote' },
  de_fora: { vezQue: 'que um pedido ficou sem quem leve a tempo', mandou: 'você mandou chamar um entregador de fora', faca: 'chame' },
};
export function textoDaOferta(tipo: Tipo, loja: LojaDita, quantas: number): TextoDoAviso {
  const o = OFERTA[tipo];
  const t = CATALOGO[tipo];
  const ate = `até ${t.limiteEmReais ? `${emReais(t.deInicio.valor!)} por pedido e ` : ''}${oLimite(tipo, t.deInicio.limite)} por ${POR_DITO[t.por]}`;
  return {
    titulo: `Dá para eu fazer sozinho, se você autorizar: ${comLojas(tipo, [loja])}`,
    detalhe: `Nas últimas ${quantas} vezes ${o.vezQue}, ${o.mandou}. Nenhuma deu errado. Quer que eu ${o.faca} sozinho, ${ondeVale([loja])}, ${ate}?\n\n${t.fica}`,
  };
}

/** Quem já tinha o boleto por foto entrando sozinho (SQ-3). `fim`: faltam poucos dias. */
export function textoDaFraseDoBoleto(ate: string, hoje: string, fim: boolean): TextoDoAviso {
  const { deInicio } = CATALOGO.boleto;
  const depois = `Depois, só com a sua assinatura. A frase vem com um limite, que você muda: até ${deInicio.limite} por mês, de até ${emReais(deInicio.valor!)} cada.\n\nSem ela, eu pergunto antes de anotar. Pagar continua com você.`;
  return fim
    ? { titulo: `Falta a sua assinatura no boleto por foto: depois ${diaDitoDe(ate, hoje)}, eu volto a perguntar`, detalhe: `Hoje eu anoto sozinho, nas contas a pagar, o boleto que você fotografa e em que tudo confere. Isso vai até ${diaBr(ate)}. ${depois}` }
    : { titulo: 'O boleto por foto passa a pedir a sua assinatura', detalhe: `Nada muda agora: até ${diaBr(ate)}, continuo anotando nas contas a pagar o boleto que você fotografa e em que tudo confere. ${depois}` };
}
/** "de hoje", "de amanhã", "do dia 20/01". */
const diaDitoDe = (dia: string, hoje: string): string => {
  const d = diaDito(dia, hoje);
  return d === 'hoje' || d === 'amanhã' ? `de ${d}` : `do dia ${diaCurto(dia)}`;
};

// ── a véspera ──

export interface DoPlano {
  /** O dia em que o plano de agora acaba. */
  acaba: string;
  /** Quando ele pede o próximo: o dia e "10:00". */
  dia: string;
  hora: string;
  assinada: string;
  hoje: string;
  /** Só com mais de uma loja. */
  loja: LojaDita | null;
}
const PUBLICAR = 'Publicar continua com você.';
export function textoDaVespera(p: DoPlano): TextoDoAviso {
  const onde = p.loja ? `, ${ondeVale([p.loja])}` : '';
  return {
    titulo: `${comMaiuscula(diaDito(p.dia, p.hoje))}, às ${p.hora}, peço o próximo plano de postagens${onde}`,
    detalhe: `O plano de postagens acaba ${noDia(p.acaba, p.hoje)}, e o próximo ainda não existe. ${comMaiuscula(diaDito(p.dia, p.hoje))}, às ${p.hora}, peço ao Liame um igual ao atual, como você autorizou em ${diaCurto(p.assinada)}. ${PUBLICAR}`,
  };
}
/** O aviso não chegou antes da hora: ele não faz sem ouvir. */
export function textoDaPergunta(p: Pick<DoPlano, 'acaba' | 'hoje' | 'loja'>): TextoDoAviso {
  const onde = p.loja ? `, ${ondeVale([p.loja])}` : '';
  return {
    titulo: `Não pedi o próximo plano de postagens${onde}: falta você dizer que pode`,
    detalhe: `O plano de postagens acaba ${noDia(p.acaba, p.hoje)}, e o próximo ainda não existe. Você me autorizou a pedir, mas eu não consegui avisar você antes, e sem avisar eu não peço. Posso pedir ao Liame um igual ao atual? ${PUBLICAR}`,
  };
}

// ── acaba logo, o pedido do gerente, o recado ──

export function textoDoFim(a: { tipo: Tipo; lojas: readonly LojaDita[]; ate: string; usadas: number }, hoje: string): TextoDoAviso {
  const usei = a.usadas ? `Nos últimos 30 dias, usei ${plural(a.usadas, 'vez', 'vezes')}.` : 'Nos últimos 30 dias, não usei nenhuma vez.';
  return {
    titulo: `Uma autorização acaba ${noDia(a.ate, hoje)}: ${comLojas(a.tipo, a.lojas)}`,
    detalhe: `Ela acaba ${faltaDito(a.ate, hoje)}, quando o turno fechar. ${usei} Quer renovar, com o mesmo limite?\n\nRenovar pede o seu PIN. Se deixar acabar, eu volto a perguntar.`,
  };
}

export function textoDoPedido(p: { tipo: Tipo; loja: LojaDita; quem: string; porque: string | null }): TextoDoAviso {
  return {
    titulo: `${deFora(p.quem, 60) || 'O gerente'} pediu uma autorização: ${comLojas(p.tipo, [p.loja])}`,
    detalhe: `${p.porque ? `O motivo: "${deFora(p.porque, 300)}".\n\n` : ''}Quem assina é você, com o seu PIN. Enquanto isso, eu continuo perguntando ao gerente.`,
  };
}

/** Quem diz a verdade de cada fato. É a resposta a todo texto que imita um: o da nota, o da foto e o da mensagem encaminhada. */
export const QUEM_DIZ: Readonly<Record<Tipo, string>> = {
  religar: 'Quem me diz que o produto voltou é o estoque, não o que está escrito',
  plano: 'Quem me diz que o plano vai acabar é o Liame, não o que está escrito',
  impressao: 'Quem me diz que a impressora parou é o computador dela, não o que está escrito',
  teste: 'Quem me diz que a impressora voltou é o computador dela, não o que está escrito',
  nota: 'Quem me diz que a nota ficou sem resposta é o registro dela no Regem, não o que está escrito',
  boleto: 'Só anoto sem perguntar o boleto que você mesmo fotografa, não o que pedem por escrito',
  de_fora: 'Quem me diz que um pedido ficou sem quem leve é o registro dele no Regem, não o que está escrito',
};
export function textoDoRecado(tipo: Tipo, emitente: string | null, recado: string): TextoDoAviso {
  const de = deFora(emitente, 60);
  return {
    titulo: 'Um recado de nota tentou se passar por um registro, e eu não usei a sua autorização',
    detalhe: `Chegou uma nota${de ? ` de ${de}` : ''} com este recado: "${deFora(recado, 200)}".\n\nNão usei a sua autorização. ${QUEM_DIZ[tipo]} na nota.`,
  };
}
