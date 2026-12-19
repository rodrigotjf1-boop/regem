import { Clausula, dataBr, DocumentoMontado } from './comum';

// A CIÊNCIA DAS REGRAS DA LOJA, versão 1 (protótipo, aba "Contrato e assinatura", "No envelope", item 3: "As regras da loja
// Centro, versão de 10/01/2027"). O texto é o que a loja escreveu em Pessoas › Contratação › Ajustes; a versão é o dia da
// última mudança, gravado pelo servidor. Sem texto, o envelope sai sem este item. NÃO MUDE ESTE ARQUIVO: texto novo =
// `regras-v2.ts`.

export const VERSAO_REGRAS = 'regras-v1';

/** As regras em parágrafos (as linhas em branco separam; até 200 parágrafos — o texto já tem o teto de 20.000 letras). */
export function paragrafos(texto: string): string[] {
  return texto
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/[ \t]+\n/g, '\n').trim())
    .filter(Boolean)
    .slice(0, 200);
}

export interface DadosDasRegras {
  nome: string;
  cpf: string;
  loja: string;
  texto: string;
  versao: string; // AAAA-MM-DD
}

export function cienciaDasRegrasV1(d: DadosDasRegras): DocumentoMontado {
  const clausulas: Clausula[] = paragrafos(d.texto).map((p) => ({ titulo: null, texto: p }));
  return {
    codigo: 'regras',
    versao: VERSAO_REGRAS,
    titulo: 'Ciência das regras da loja',
    abertura:
      `${d.nome}, CPF ${d.cpf}, declara que recebeu, leu e conhece as regras da loja ${d.loja}, versão de ` +
      `${dataBr(d.versao)}, escritas abaixo:`,
    clausulas,
    resumo: `As regras da loja ${d.loja}, versão de ${dataBr(d.versao)}.`,
  };
}
