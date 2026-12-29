import { foiContado, horaDita, nomeDito, palavras } from '../../dados-da-loja/ditado-na-conversa';
import { daPessoa } from '../../governo/governo.textos';
import { MARCA_ATE, SERIE_ATE } from '../../manutencao/etiqueta-lida';
import { TIPOS_DE_APARELHO, type TipoDeAparelho } from '../../manutencao/prazos-sugeridos';

// O QUE A PESSOA DITA AO MISTER SOBRE A MANUTENÇÃO (M4), como a IA repassa. Funções puras: aqui se confere o formato e de onde veio cada coisa. O vazio é
// sempre "não disse" (V134), e a recusa diz o que perguntar.
//
// O valor, o protocolo, a data da compra, a garantia, quem fez e o que houve são os que a PESSOA disse nesta conversa (V132): o que a IA completar sozinha
// não passa.

export const ACOES_DA_MANUTENCAO = [
  'manutencao_feita', 'mudar_prazo_da_manutencao', 'abrir_conserto', 'queda_de_luz', 'anotar_no_caso_da_luz', 'guardar_fotos_do_caso', 'cadastrar_aparelho',
] as const;
export type AcaoDaManutencao = (typeof ACOES_DA_MANUTENCAO)[number];

/** O que o servidor sem sinal quer dizer, dito por quem está na loja. */
export const A_LUZ = ['um_parou', 'nada_parou', 'nao_foi_luz'] as const;
export const PASSOS_DITOS = ['pedido', 'protocolo', 'vieram', 'ninguem_veio'] as const;
export const PRIORIDADES = ['baixa', 'normal', 'alta', 'critica'] as const;
/** As fotos do caso da luz: são as opções do passo. */
export const O_QUE_A_FOTO_MOSTRA = ['etiqueta', 'visor', 'comida', 'papel', 'outra'] as const;
export interface FotoDita {
  /** O número que o Regem deu a ela. Nulo: só se disse o que ela mostra. */
  numero: number | null;
  como: (typeof O_QUE_A_FOTO_MOSTRA)[number];
}

export interface Ditado {
  /** O serviço ou o aparelho, com as palavras da pessoa; no cadastro, o nome do aparelho novo. */
  qual: string;
  /** AAAA-MM-DD, sem conferir. Vazio: não disse. */
  dia: string;
  hora: string | null | 'invalida';
  voltouAs: string | null | 'invalida';
  quemFez: string;
  /** Em centavos. */
  custou: number | null | 'invalido';
  contou: string;
  prioridade: (typeof PRIORIDADES)[number] | null;
  aLuz: (typeof A_LUZ)[number] | null;
  guardaComida: boolean | null;
  passo: (typeof PASSOS_DITOS)[number] | null;
  protocolo: string;
  deixaramPapel: boolean | null;
  tipo: TipoDeAparelho | null;
  marcaModelo: string;
  serie: string;
  compradoEm: string;
  garantiaMeses: number | null | 'invalida';
  fotos: FotoDita[] | 'invalidas';
  /** O gerente quer que o presidente decida. */
  aoPresidente: boolean;
}

/** O que a pessoa disse nesta conversa. `disseOValor`: quem lê valor numa frase é o Mister, que tem a régua dos números. */
export interface AsFalas {
  textos: readonly string[];
  disseOValor(centavos: number): boolean;
}

const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const escrito = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? daPessoa(v, max) : '');
export const umDe = <T extends string>(lista: readonly T[], v: unknown): T | null => lista.find((x) => x === escrito(v, 30).toLowerCase()) ?? null;
const SIM_OU_NAO: Record<string, boolean> = { sim: true, nao: false, não: false };
const simOuNao = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : (SIM_OU_NAO[escrito(v, 5).toLowerCase()] ?? null));

const VALOR_ATE = 100_000_000;
/** "450", 450, "1.450,00". O zero que a IA manda por não ter o valor é "não disse". */
function emCentavos(v: unknown): number | null | 'invalido' {
  const t = escrito(v, 20).replace(/^r\$\s*/i, '');
  if (!t) return null;
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(t);
  if (!m) return 'invalido';
  const centavos = Number(m[1].replace(/\./g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return centavos === 0 ? null : centavos <= VALOR_ATE ? centavos : 'invalido';
}
function meses(v: unknown): number | null | 'invalida' {
  const t = escrito(v, 6);
  if (!t || Number(t) === 0) return null;
  return /^\d{1,3}$/.test(t) && Number(t) <= 120 ? Number(t) : 'invalida';
}

const UMA_FOTO = /^(?:foto\s*)?(?:(\d{1,4})\s*[:-]?\s*)?(\p{L}+)$/u;
/** "1 etiqueta, 2 visor", ou só "etiqueta". Umas com número e outras sem não dizem qual é qual. */
function fotosDitas(v: unknown): FotoDita[] | 'invalidas' {
  const lidas = escrito(Array.isArray(v) ? v.map(String).join(', ') : v, 300)
    .toLowerCase()
    .split(/[,;]|\se\s/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t): FotoDita | null => {
      const m = UMA_FOTO.exec(t);
      const como = m && umDe(O_QUE_A_FOTO_MOSTRA, m[2]);
      return como ? { numero: m[1] ? Number(m[1]) : null, como } : null;
    });
  const certas = lidas.filter((f): f is FotoDita => f !== null);
  if (certas.length < lidas.length || new Set(certas.map((f) => f.numero === null)).size > 1) return 'invalidas';
  // A mesma foto entra uma vez só.
  return certas.filter((f, i) => f.numero === null || certas.findIndex((o) => o.numero === f.numero) === i);
}

export function lerDitado(v: unknown): Ditado {
  const o = objeto(v);
  return {
    qual: escrito(o.qual, 120),
    dia: escrito(o.dia, 12),
    hora: horaDita(o.hora),
    voltouAs: horaDita(o.voltouAs),
    quemFez: escrito(o.quemFez, 60),
    custou: emCentavos(o.quantoCustou),
    contou: escrito(o.contou, 300),
    prioridade: umDe(PRIORIDADES, o.prioridade),
    aLuz: umDe(A_LUZ, o.aLuz),
    guardaComida: simOuNao(o.guardaComida),
    passo: umDe(PASSOS_DITOS, o.passo),
    protocolo: escrito(o.protocolo, 60),
    deixaramPapel: simOuNao(o.deixaramPapel),
    tipo: umDe(TIPOS_DE_APARELHO, o.tipo),
    marcaModelo: escrito(o.marcaModelo, MARCA_ATE),
    serie: escrito(o.serie, SERIE_ATE),
    compradoEm: escrito(o.compradoEm, 12),
    garantiaMeses: meses(o.garantiaMeses),
    fotos: fotosDitas(o.fotos),
    aoPresidente: simOuNao(o.aoPresidente) === true,
  };
}

// ───────────────────────────────────────────── o que perguntar ────────────────────────────

export const TEXTOS_DO_DITADO_DA_MANUTENCAO = {
  qual: 'Falta saber qual é. Pergunte e mande em qual, com as palavras da pessoa.',
  loja: 'Falta saber de qual loja é. Pergunte e chame de novo com a loja.',
  dia: 'Esse dia não existe. Confirme com a pessoa e mande no formato AAAA-MM-DD.',
  diaQueNaoChegou: 'Esse dia ainda não chegou. Confirme o dia com a pessoa.',
  hora: 'Não entendi a hora. Confirme com a pessoa e mande no formato HH:MM.',
  quemFezDeFora: 'Quem fez tem de ser quem a pessoa disse nesta conversa. Se ela não disse, deixe vazio: a mensagem mostra a empresa da última vez, e ela confere.',
  valor: 'Não entendi o valor. Confirme com a pessoa e mande só o número, em reais.',
  valorDeFora: 'Quanto custou tem de ser o número que a pessoa disse nesta conversa. Se ela não disse, deixe vazio; se disse por extenso, peça em número.',
  valorDaEquipe: 'Quanto custou só se anota quando uma empresa faz o serviço, e este é da equipe. Proponha sem o valor.',
  contou: 'Falta contar o que houve com o aparelho, em uma frase ("não gela", "não liga mais"). Pergunte e mande em contou, com as palavras da pessoa.',
  contouDeFora: 'O que houve tem de ser o que a pessoa contou nesta conversa. Use as palavras dela.',
  aLuz: 'Falta saber o que aconteceu: um aparelho não ligou de novo, nada parou, ou não foi queda de luz. Pergunte e mande em aLuz.',
  qualQueda: 'O Regem não viu o servidor da loja sair do ar nessa hora. Pergunte o dia e a hora em que a luz caiu, e a hora em que voltou, se a pessoa souber. Mande em dia, hora e voltouAs.',
  horaDaQueda: 'Nesse dia o servidor da loja saiu do ar mais de uma vez. Pergunte a que horas a luz caiu e mande em hora.',
  semPergunta: 'Nenhuma pergunta de queda de luz espera resposta agora: não há o que anotar. Se um aparelho não ligou de novo, mande um_parou, com o aparelho em qual.',
  passo: 'Falta saber o que aconteceu: fizeram o pedido, receberam o protocolo, vieram olhar ou ninguém veio. Pergunte e mande em passo.',
  protocolo: 'Falta o número do protocolo. Pergunte e mande em protocolo, igual ao que a pessoa escrever.',
  protocoloDeFora: 'O protocolo tem de ser o que a pessoa escreveu nesta conversa. Pergunte o número de novo.',
  papel: 'Falta saber se quem veio olhar deixou um papel (o laudo ou a ordem de serviço). Pergunte e mande em deixaramPapel.',
  nome: 'Falta o nome do aparelho, como a loja o chama ("Forno", "Geladeira 2"), com até 60 letras. Pergunte e mande em qual.',
  nomeDeFora: 'O nome do aparelho tem de ser o que a pessoa usa. Pergunte como a loja o chama.',
  tipo: 'Falta saber que tipo de aparelho é. Se o nome não disser, pergunte, e mande em tipo.',
  marcaDeFora: 'A marca, o modelo e o número de série só entram se a pessoa escrever ou se a foto da etiqueta mostrar. Deixe vazio: a ficha se completa depois.',
  compraDeFora: 'A data da compra só entra se a pessoa disser, com o ano. Deixe vazia: a garantia fica "sem data" até alguém achar a nota.',
  garantia: 'Não entendi a garantia. Confirme com a pessoa e mande em meses, de 1 a 120.',
  garantiaDeFora: 'A garantia só entra se a pessoa disser quantos meses ou anos. Deixe vazia.',
  fotos: 'Falta dizer quais fotos são e o que cada uma mostra: etiqueta, visor, comida, papel ou outra. Mande em fotos, com o número que o Regem deu a cada uma ("1 etiqueta, 2 visor").',
  semFoto: 'Não achei foto desta pessoa nas últimas 24 horas. Peça para ela mandar a foto aqui na conversa.',
  fotosDemais: 'São fotos demais para uma vez só: proponha até 10, e as outras depois.',
  fotoNaoVeio: 'Não consegui pegar a foto de novo no WhatsApp. Peça para a pessoa mandar outra vez.',
} as const;
const T = TEXTOS_DO_DITADO_DA_MANUTENCAO;

type Recusa = { erro: string } | null;

// ───────────────────────────────────────────── o que a pessoa disse mesmo ─────────────────

export const temLetras = (t: string): boolean => /\p{L}.*\p{L}/u.test(t);
const junto = (t: string): string => palavras(t).join('');
/** O protocolo e o número de série, com ou sem os pontos: "2027.0127.4418" e "2027 0127 4418" são o mesmo. */
export const codigoDito = (n: string, falas: readonly string[]): boolean => !!junto(n) && falas.some((f) => junto(f).includes(junto(n)));

const POR_EXTENSO: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, dezoito: 18, vinte: 20, trinta: 30,
};
/** A garantia em meses ou em anos: "12 meses", "um ano", "garantia de 2 anos". */
export function garantiaDita(quantos: number, falas: readonly string[]): boolean {
  const ditos = new Set(falas.flatMap(palavras).map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : POR_EXTENSO[p])));
  return ditos.has(quantos) || (quantos % 12 === 0 && ditos.has(quantos / 12));
}

const DE_QUANDO = /\b(?:hoje|ontem|anteontem|(?:semana|mes|ano) (?:passad[oa]|retrasad[oa])|n?es[st][ea] (?:semana|mes|ano))\b/;
/** A data da compra leva o ano de quem a disse: "12/03/2024", "março de 24", "ano passado". */
export function compraDita(dia: string, falas: readonly string[]): boolean {
  const ano = dia.slice(0, 4);
  return falas.some((f) => {
    const p = palavras(f);
    return p.includes(ano) || (p.includes(ano.slice(2)) && /\d[/.-]\d|\bde \d\d\b/.test(f)) || DE_QUANDO.test(p.join(' '));
  });
}

/** O que houve com o aparelho, nas palavras de quem contou. */
export function contouMesmo(d: Pick<Ditado, 'contou'>, falas: AsFalas | null): Recusa {
  if (!temLetras(d.contou)) return { erro: T.contou };
  return !falas || foiContado(d.contou, falas.textos) ? null : { erro: T.contouDeFora };
}

const EU = /^eu(?: mesm[oa])?$/;
const DA_CASA = /^(?:nos|a gente|(?:(?:a|nossa|propria) )*equipe(?: d[ae] (?:loja|casa))?)(?: mesm[oa]s?)?$/;
export const A_EQUIPE = 'A equipe da loja';
/** Quem fez. `quem` nulo: ninguém disse, e o cadastro também não sabe. `escolhido`: não é o que a tela já traz. */
export function quemFezMesmo(dito: string, p: { deSempre: string | null; pessoa: string | null }, falas: AsFalas | null): { quem: string | null; escolhido: boolean } | { erro: string } {
  if (!dito) return { quem: p.deSempre, escolhido: false };
  const t = palavras(dito).join(' ');
  if (DA_CASA.test(t)) return { quem: A_EQUIPE, escolhido: true };
  if (EU.test(t)) return { quem: p.pessoa ?? A_EQUIPE, escolhido: true };
  // "A Duto" é a Duto Limpo do cadastro.
  if (p.deSempre && nomeDito(dito, [p.deSempre])) return { quem: p.deSempre, escolhido: false };
  return temLetras(dito) && (!falas || nomeDito(dito, falas.textos)) ? { quem: dito, escolhido: true } : { erro: T.quemFezDeFora };
}
