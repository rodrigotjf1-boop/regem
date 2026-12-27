import { exigencia, nomeDoEstadoDaNorma } from '../cozinha/regras-da-cozinha';

// A FAIXA DO ALTO DE "AVISOS AO CLIENTE" (Cadastros › Cardápio): quantos pratos ainda não respondem ao cliente, e o que a regra do estado
// da loja pede. No estado que tem regra marcada, ela conta os dias; fora dele, diz por que vale a pena responder assim mesmo. Quando o
// Regem não sabe o estado da loja, diz isso, e não que ali a regra não pede.

export interface FaixaDosAvisos {
  tom: 'atencao' | 'info' | 'ok';
  titulo: string;
  texto: string;
  /** A norma, o artigo e a página, sem repetir. */
  fontes: string[];
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
export const O_QUE_O_CARDAPIO_AVISA = 'alérgeno, glúten, lactose, álcool e prato cru';

export function faixaDosAvisos(p: { sem: number; conferir: number; uf: string | null; hoje: string }): FaixaDosAvisos {
  const abertos = p.sem + p.conferir;
  const regras = (['avisar_alergenos', 'avisar_gluten_lactose_alcool', 'avisar_cru'] as const).map((a) => exigencia(a, p.uf, p.hoje));
  const pede = regras.find((r) => r.situacao !== 'nao_pede');
  const fontes = regras.map((r) => r.fonte).filter((f): f is string => f !== null);
  if (pede && p.uf) {
    const estado = nomeDoEstadoDaNorma(p.uf);
    const vem = pede.situacao === 'vem';
    const faltam = `${pede.faltam === 1 ? 'Falta' : 'Faltam'} ${plural(pede.faltam, 'dia', 'dias')}`;
    const titulo = vem
      ? abertos
        ? `${faltam} e ${plural(abertos, 'prato', 'pratos')}`
        : `${faltam}, e nenhum prato em aberto`
      : abertos
        ? plural(abertos, 'prato em aberto', 'pratos em aberto')
        : 'Nenhum prato em aberto';
    return {
      tom: abertos ? 'atencao' : 'ok',
      titulo,
      texto: `${vem ? `A partir de ${ddmm(pede.desde!)}, o` : 'O'} cardápio de ${estado} avisa ${O_QUE_O_CARDAPIO_AVISA}. Vale também nos aplicativos.`,
      fontes,
    };
  }
  const contagem = [p.sem ? plural(p.sem, 'prato sem informação', 'pratos sem informação') : '', p.conferir ? `${p.sem ? p.conferir : plural(p.conferir, 'prato', 'pratos')} para conferir` : '']
    .filter(Boolean)
    .join(' e ');
  const porque = 'o cliente alérgico pergunta, e o atendente responde "não informado"';
  return {
    tom: abertos ? 'info' : 'ok',
    titulo: contagem || 'Nenhum prato em aberto',
    texto: p.uf
      ? abertos
        ? `Aqui a regra não pede o aviso no cardápio. Mas ${porque}.`
        : 'Aqui a regra não pede o aviso no cardápio. O cliente que pergunta já tem a resposta.'
      : `Não sei o estado desta loja, e a regra do cardápio muda com ele.${abertos ? ` De todo jeito, ${porque}.` : ''}`,
    fontes,
  };
}
