// A MAQUININHA NA CONTAGEM DO TURNO (27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`, FT-2 a FT-4). A maquininha dá um total só
// no fim do dia. Quem fecha escolhe "Um total só" ou cada forma separada, e o computador lembra. No servidor: `common/maquininha-no-fechamento.ts`.

export type FormaParaContar = { chave: string; rotulo: string; naMaquininha?: boolean };
export type JeitoDeContar = 'junto' | 'separado';

/** A chave do total único, a mesma do servidor. */
export const MAQUININHA = 'maquininha';
export const TOTAL_DA_MAQUININHA: FormaParaContar = { chave: MAQUININHA, rotulo: 'Total da maquininha' };

const ROTULO_CURTO: Record<string, string> = {
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  pix: 'Pix',
  vr: 'Vale-refeição',
  online: 'Pago online',
  maquininha: 'Maquininha',
  pix_transferido: 'Pix transferido',
};

const comMaiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** O nome curto de cada forma (o do servidor, `rotuloDaFormaDoCaixa`); a própria da loja vem em minúsculas e ganha a maiúscula. */
export const rotuloCurto = (chave: string, rotulo?: string): string => ROTULO_CURTO[chave] ?? comMaiuscula(rotulo ?? chave);

/** "Cartão e Pix"; "Dinheiro, Cartão e Pix". */
export function listaDeRotulos(formas: readonly { chave: string; rotulo?: string }[]): string {
  return juntar(formas.map((f) => rotuloCurto(f.chave, f.rotulo)));
}
const juntar = (r: string[]) => (r.length <= 1 ? r.join('') : `${r.slice(0, -1).join(', ')} e ${r[r.length - 1]}`);

/** As formas que saem no total da maquininha. Uma só (ou o servidor antigo, que não diz quais): não há o que juntar. */
export function formasDaMaquininha(formas: readonly FormaParaContar[]): FormaParaContar[] {
  const dela = formas.filter((f) => f.naMaquininha === true);
  return dela.length > 1 ? dela : [];
}

/** Os campos da contagem no jeito escolhido: no total só, a maquininha entra no lugar das formas dela, onde a primeira estava. */
export function camposDaContagem(formas: readonly FormaParaContar[], jeito: JeitoDeContar): FormaParaContar[] {
  if (jeito === 'separado' || !formasDaMaquininha(formas).length) return [...formas];
  const campos: FormaParaContar[] = [];
  for (const f of formas) {
    if (!f.naMaquininha) campos.push(f);
    else if (!campos.includes(TOTAL_DA_MAQUININHA)) campos.push(TOTAL_DA_MAQUININHA);
  }
  return campos;
}

/**
 * Contando separado, só o Cartão foi preenchido e as outras da maquininha ficaram em branco (FT-3)? São elas: a tela pergunta se o valor
 * do Cartão já é o total. O zero digitado é resposta ("não houve"), e não entra na pergunta.
 */
export function cartaoPareceOTotal(formas: readonly FormaParaContar[], valores: Record<string, number | null>): FormaParaContar[] {
  const outras = formasDaMaquininha(formas).filter((f) => f.chave !== 'cartao');
  if (!outras.length || !(Number(valores.cartao) > 0)) return [];
  return outras.every((f) => valores[f.chave] === null || valores[f.chave] === undefined) ? outras : [];
}

/** O digitado com o total no lugar das formas da maquininha: o que estava em Cartão é o da maquininha inteira. */
export function cartaoComoTotal(formas: readonly FormaParaContar[], digitado: Record<string, string>): Record<string, string> {
  const dela = new Set(formasDaMaquininha(formas).map((f) => f.chave));
  const saida: Record<string, string> = { [MAQUININHA]: digitado.cartao ?? '' };
  for (const [k, v] of Object.entries(digitado)) if (!dela.has(k) && k !== MAQUININHA) saida[k] = v;
  return saida;
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "R$ 50,00 parecem ter sido registrados em Dinheiro e pagos na maquininha." (FT-4) */
export const textoDaTroca = (t: { registradoEm: string; pagoEm: string; valor: number }): string =>
  `${brl(t.valor)} parecem ter sido registrados ${naForma(t.registradoEm)} e pagos ${naForma(t.pagoEm)}.`;
const naForma = (rotulo: string) => (rotulo === ROTULO_CURTO.maquininha ? 'na maquininha' : `em ${comMaiuscula(rotulo)}`);

/** A leitura que o servidor faz do turno em que o Cartão contado parece ser o total da maquininha (FT-5), em reais. */
export type LeituraDoTurno = {
  juntas: string[];
  contado: number;
  esperadoSoCartao: number;
  esperadoJunto: number;
  diferenca: number;
  diferencaDaMaquininha: number;
  diferencaDasOutras: number;
};

const zero = (n: number) => Math.abs(n) < 0.005;
const sobraOuFalta = (n: number, onde: string) => `${n < 0 ? 'faltam' : 'sobram'} ${brl(Math.abs(n))} ${onde}`;

/** "R$ 750,00 está mais perto de Cartão, Pix e Voucher juntos (R$ 700,00) do que só do Cartão (R$ 200,00). Lendo assim, o turno bate: …" */
export function textoDaLeitura(l: LeituraDoTurno, diferencaPorForma?: Record<string, number | null> | null): string {
  const outras = Object.entries(diferencaPorForma ?? {}).filter(([k, v]) => k !== 'cartao' && v !== null && !zero(Number(v)));
  const ondeAsOutras = outras.length === 1 && outras[0][0] === 'dinheiro' ? 'no dinheiro' : 'nas outras formas';
  const partes = [
    ...(zero(l.diferencaDasOutras) ? [] : [sobraOuFalta(l.diferencaDasOutras, ondeAsOutras)]),
    ...(zero(l.diferencaDaMaquininha) ? [] : [sobraOuFalta(l.diferencaDaMaquininha, 'na maquininha')]),
  ];
  const fim = zero(l.diferenca) ? 'o turno bate' : `a diferença do turno é ${l.diferenca < 0 ? 'falta' : 'sobra'} de ${brl(Math.abs(l.diferenca))}`;
  return (
    `${brl(l.contado)} está mais perto de ${juntar(l.juntas.map(comMaiuscula))} juntos (${brl(l.esperadoJunto)}) do que só do Cartão (${brl(l.esperadoSoCartao)}). ` +
    `Lendo assim, ${fim}${partes.length ? `: ${partes.join(' e ')}` : ''}.`
  );
}

/** "1 venda" / "3 vendas". */
export const vendasEm = (n: number): string => `${n} ${n === 1 ? 'venda' : 'vendas'}`;

const LUGAR = 'regem_contagem_da_maquininha';

/** A última escolha neste computador. Sem escolha guardada, um total só: é como a maquininha mostra. */
export function lerJeitoDeContar(): JeitoDeContar {
  try {
    return window.localStorage.getItem(LUGAR) === 'separado' ? 'separado' : 'junto';
  } catch {
    return 'junto';
  }
}
export function guardarJeitoDeContar(jeito: JeitoDeContar): void {
  try {
    window.localStorage.setItem(LUGAR, jeito);
  } catch {
    /* navegador sem armazenamento: só não lembra */
  }
}
