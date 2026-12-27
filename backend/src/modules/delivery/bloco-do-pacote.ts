import { ALERGENOS, CEREAIS_COM_GLUTEN, rotuloDoAlergeno } from '../../common/alergenos';
import type { AvisosDoPrato } from '../../common/avisos-do-prato';
import { exigencia, nomeDoEstadoDaNorma } from '../cozinha/regras-da-cozinha';

// O QUE O PACOTE DA ENTREGA DIZ (fase S2 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-13): o
// que os pratos dele contêm, a frase do consumo imediato e a do lacre. Em São Paulo as duas frases são obrigatórias a partir de 01/02/2027
// (Portaria CVS 3/2026, arts. 112 e 113, página 23). Sai na via que já vai no pacote ou, na loja que preferir, numa etiqueta à parte.
//
// O prato que ninguém informou aparece pelo nome como "não informado": o pacote nunca dá a entender que ele não tem nada.

export const FRASE_DO_CONSUMO = 'Produto para consumo imediato.';
export const FRASE_DO_LACRE = 'Se o lacre estiver rompido, não consuma.';
export const ADICIONAIS_PODEM_MUDAR = 'Os adicionais podem mudar os alérgenos.';

export interface PratoDoPacote {
  nome: string;
  /** Nulo = o Regem não sabe nada deste prato (o item sem produto ligado, por exemplo). */
  avisos: AvisosDoPrato | null;
}

const juntar = (itens: readonly string[]) => (itens.length <= 1 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`);
const minusculo = (a: string) => rotuloDoAlergeno(a).replace(/ \([^)]*\)$/, '').toLowerCase();
const unicos = (nomes: readonly string[]) => [...new Set(nomes)];
/** Os nomes, sem virar uma bula: três e a conta do resto. */
const nomes = (lista: readonly string[]) => {
  const u = unicos(lista);
  return u.length <= 3 ? u.join(', ') : `${u.slice(0, 3).join(', ')} e mais ${u.length - 3}`;
};
const naOrdem = (lista: readonly string[]) => ALERGENOS.filter((a) => lista.includes(a));

/** O que o pacote contém, em linhas curtas, pela soma dos pratos dele. */
export function avisosDoPacote(pratos: readonly PratoDoPacote[], o: { comAdicionais?: boolean } = {}): string[] {
  if (!pratos.length) return [];
  const com = pratos.map((p) => p.avisos).filter((a): a is AvisosDoPrato => a !== null);
  const contem = naOrdem(com.flatMap((a) => a.contem));
  const pode = naOrdem(com.flatMap((a) => a.podeConter)).filter((a) => !contem.includes(a));
  const lista = contem.map(minusculo);
  // O glúten já está dito no trigo, e a lactose no leite: a palavra só entra quando nada na frase a carrega.
  if (com.some((a) => a.gluten === 'sim') && !contem.some((a) => CEREAIS_COM_GLUTEN.includes(a))) lista.push('glúten');
  if (com.some((a) => a.lactose === 'sim') && !contem.includes('Leite')) lista.push('lactose');
  if (com.some((a) => a.alcool === 'sim')) lista.push('álcool');
  const linhas: string[] = [];
  if (lista.length) linhas.push(`Contém ${juntar(lista)}`);
  if (pode.length) linhas.push(`Pode conter ${juntar(pode.map(minusculo))}`);
  const crus = pratos.filter((p) => p.avisos?.cru).map((p) => p.nome);
  if (crus.length) linhas.push(`Cru ou mal passado: ${nomes(crus)}`);
  const sem = pratos.filter((p) => !p.avisos || p.avisos.aviso === 'sem').map((p) => p.nome);
  const conferir = pratos.filter((p) => p.avisos?.aviso === 'conferir').map((p) => p.nome);
  if (sem.length) linhas.push(!linhas.length && unicos(sem).length === unicos(pratos.map((p) => p.nome)).length ? 'Alérgenos: não informado' : `Alérgenos não informados: ${nomes(sem)}`);
  if (conferir.length) linhas.push(`Alérgenos a conferir: ${nomes(conferir)}`);
  if (!linhas.length) linhas.push('Nenhum alérgeno da lista, segundo os rótulos');
  if (o.comAdicionais) linhas.push(ADICIONAIS_PODEM_MUDAR);
  return linhas;
}

/** O que a regra do estado da loja diz do lacre e da frase, para a tela dos ajustes. */
export function regraDoPacote(uf: string | null, hoje: string): { obrigatoria: boolean; texto: string; ajuda: string; fontes: string[] } {
  const [lacre, frase] = [exigencia('pacote_lacre', uf, hoje), exigencia('pacote_frase', uf, hoje)];
  const fontes = [lacre.fonte, frase.fonte].filter((f): f is string => f !== null);
  const sai = 'Sai na via do pacote.';
  if (uf && lacre.situacao !== 'nao_pede') {
    const estado = nomeDoEstadoDaNorma(uf);
    const dia = lacre.desde!;
    const quando = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
    return lacre.situacao === 'vem'
      ? { obrigatoria: false, texto: `A partir de ${quando}, todo pacote leva o lacre e a frase.`, ajuda: `${sai} Em ${estado}, é obrigatória a partir de ${quando}.`, fontes }
      : { obrigatoria: true, texto: `Em ${estado}, todo pacote leva o lacre e a frase.`, ajuda: `${sai} Em ${estado}, é obrigatória.`, fontes };
  }
  const ajudaTambem = 'O lacre ajuda quando o cliente diz que o pacote chegou aberto.';
  return {
    obrigatoria: false,
    texto: uf ? 'Aqui a regra não pede o lacre. Ele ajuda quando o cliente diz que o pacote chegou aberto.' : `Não sei o estado desta loja, e a regra do pacote muda com ele. ${ajudaTambem}`,
    ajuda: uf ? `${sai} Aqui a regra não pede.` : `${sai} Não sei o estado desta loja, e a regra muda com ele.`,
    fontes,
  };
}

/** O bloco inteiro: o que contém e as duas frases. É o que a via e a etiqueta imprimem. */
export const blocoDoPacote = (pratos: readonly PratoDoPacote[], o: { comAdicionais?: boolean } = {}): string[] => [
  ...avisosDoPacote(pratos, o),
  FRASE_DO_CONSUMO,
  FRASE_DO_LACRE,
];
