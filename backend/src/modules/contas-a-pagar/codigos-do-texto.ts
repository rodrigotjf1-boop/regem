import { lerBoleto, lerPixCopiaECola, type BoletoLido, type PixLido } from '../../common/boleto';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { centavosDoTexto } from '../../common/documento-por-foto';
import { ehDia } from '../../common/regras-escala';
import { normalizarNome } from './quem-recebe';

// OS CÓDIGOS DE UMA COBRANÇA QUE CHEGOU ESCRITA (a mensagem colada ou encaminhada). Eles saem do texto como ele veio, e só valem os que
// conferem nos próprios dígitos: o que a IA transcreve pode ter um número trocado, e aqui um número trocado é outra conta. O resto do
// texto é dado de outra pessoa, nunca ordem.

export interface CodigosDoTexto { boleto: BoletoLido | null; pix: PixLido | null; cnpj: string | null }

/** Números seguidos, com o que se usa para separá-los (a quebra de linha da mensagem encaminhada vira uma barra). */
const NUMEROS = /\d[\d .\-/]{42,}\d/g;
/** Um bloco maior do que isto não é cobrança: é lista. */
const DIGITOS_NO_MAXIMO = 240;

function boletoNoTexto(texto: string): BoletoLido | null {
  for (const bloco of texto.match(NUMEROS) ?? []) {
    const d = bloco.replace(/\D/g, '').slice(0, DIGITOS_NO_MAXIMO);
    // O código de barras tem um dígito de conferência só: no meio de outros números, ele fecharia por acaso.
    const barras = d.length === 44 ? lerBoleto(d) : null;
    if (barras?.ok) return barras;
    for (let i = 0; i + 47 <= d.length; i += 1)
      for (const tamanho of [47, 48]) {
        const lido = i + tamanho <= d.length ? lerBoleto(d.slice(i, i + tamanho)) : null;
        if (lido?.ok) return lido;
      }
  }
  return null;
}

function pixNoTexto(texto: string): PixLido | null {
  const de = texto.indexOf('000201');
  if (de < 0) return null;
  const resto = texto.slice(de);
  for (const fim of resto.matchAll(/6304[0-9A-Fa-f]{4}/g)) {
    const lido = lerPixCopiaECola(resto.slice(0, (fim.index ?? 0) + 8));
    if (lido) return lido;
  }
  return null;
}

/** O CNPJ escrito, quando é um só. Dois ou mais: não dá para saber qual deles recebe. */
function cnpjNoTexto(texto: string): string | null {
  const achados = new Set(
    (texto.toUpperCase().match(/[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}|(?<![\d.])\d{14}(?![\d.])/g) ?? []).map(cnpjLimpo).filter((c) => cnpjValido(c)),
  );
  return achados.size === 1 ? [...achados][0] : null;
}

export function codigosDoTexto(texto: string): CodigosDoTexto {
  const pix = pixNoTexto(texto);
  // Os números de dentro do Pix não são outro código.
  const semPix = pix ? texto.split(pix.copiaECola).join(' ') : texto;
  return { boleto: boletoNoTexto(semPix), pix, cnpj: cnpjNoTexto(semPix) };
}

// O que a IA leu só vale se está escrito: um valor ou um dia que o texto não traz, ninguém cobrou.

export function valorNoTexto(dito: unknown, texto: string): number | null {
  const centavos = centavosDoTexto(dito);
  return centavos != null && (texto.match(/\d(?:[\d.,]*\d)?/g) ?? []).some((n) => centavosDoTexto(n) === centavos) ? centavos : null;
}

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export function diaNoTexto(dito: unknown, texto: string): string | null {
  if (!ehDia(dito)) return null;
  const [, m, d] = dito.split('-').map(Number);
  const escrito = ` ${normalizarNome(texto)} `;
  const dois = (n: number) => String(n).padStart(2, '0');
  const nome = MESES[m - 1];
  const jeitos = [String(d), dois(d)].flatMap((dia) => [`${dia} ${m}`, `${dia} ${dois(m)}`, `${dia} de ${nome}`, `${dia} ${nome.slice(0, 3)}`, `${dia} de ${nome.slice(0, 3)}`]);
  return jeitos.some((j) => escrito.includes(` ${j} `)) ? dito : null;
}
