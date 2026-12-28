// O RÓTULO NO CADASTRO DO INSUMO (Estoque › Produtos; fase S2 da "Segurança dos alimentos", mig 628). Sem rede e sem React, para o
// `npm run check:alimentos` rodar as mesmas contas. A regra de verdade (quando o rótulo pede outra conferência) é do servidor:
// `backend/src/common/rotulo-do-insumo.ts`. Aqui ficam o que a gaveta pergunta e o que o "Salvar" manda.
import { marcacaoDe, marcacaoVazia, type MarcacaoDeAlergenos, type SimNao } from './alergenos';
import { mesmaMarcacao } from './avisos-ao-cliente';
import { dataHoraNaLoja } from './hoje-na-loja';
import { chaveDaMarca, marcasDe } from './produto-compra';

/** O que a lista do estoque traz de cada insumo sobre o rótulo. O servidor da loja na versão anterior não manda nada disso. */
export interface InsumoComRotulo {
  id?: string;
  alergenos?: unknown;
  alcool?: unknown;
  marcas?: unknown;
  fornecedorId?: string | null;
  fornecedorIds?: string[];
  rotuloConferido?: { porNome: string | null; em: string | null } | null;
  trocaDoRotulo?: { oQue: 'marca' | 'fornecedor'; em: string | null } | null;
  /** O nome lembra bebida alcoólica, e ninguém respondeu. Só vira pergunta. */
  pareceAlcool?: boolean;
  /** "É bebida destilada?" (mig 635). A marcada só entra no estoque com a nota. */
  destilado?: unknown;
  /** Contém álcool, o nome lembra destilado e ninguém respondeu. Só vira pergunta. */
  pareceDestilado?: boolean;
}

/** "Contém álcool" gravado; o que não é "sim" nem "não" é "ninguém respondeu". */
export const alcoolGravado = (i: InsumoComRotulo | null | undefined): SimNao | null => (i?.alcool === 'sim' || i?.alcool === 'nao' ? i.alcool : null);
/** A marca do destilado só existe na bebida com álcool: é a regra do servidor. */
export const destiladoGravado = (i: InsumoComRotulo | null | undefined): SimNao | null =>
  alcoolGravado(i) === 'sim' && (i?.destilado === 'sim' || i?.destilado === 'nao') ? i.destilado : null;

const dia = (em: string | null | undefined): string => (em ? ` em ${dataHoraNaLoja(em, { day: '2-digit', month: '2-digit', year: 'numeric' })}` : '');
/** "Rótulo conferido por Marina em 08/01/2027." Nulo quando não há o que dizer. */
export function quemConferiu(i: InsumoComRotulo | null | undefined): string | null {
  const r = i?.rotuloConferido;
  if (!r || (!r.porNome && !r.em)) return null;
  return `Rótulo conferido${r.porNome ? ` por ${r.porNome}` : ''}${dia(r.em)}.`;
}

/**
 * O rótulo novo que ninguém conferiu. A troca já gravada é o servidor que diz; a marca ou o fornecedor que a pessoa acabou de pôr, e ainda
 * não salvou, é comparado com o que o insumo tinha. Nulo = nada a perguntar: produto novo, ou insumo de que ninguém respondeu nada.
 */
export function trocaNoCadastro(i: InsumoComRotulo | null | undefined, agora: { marcas: readonly string[]; fornecedorIds: readonly string[] }): string | null {
  if (!i?.id) return null;
  if (i.trocaDoRotulo) return `${i.trocaDoRotulo.oQue === 'marca' ? 'Entrou marca nova' : 'Entrou fornecedor novo'}${dia(i.trocaDoRotulo.em)}, depois da conferência do rótulo.`;
  if (!marcacaoDe(i.alergenos).conferido && alcoolGravado(i) !== 'nao') return null;
  const tinha = marcasDe(i).map(chaveDaMarca);
  const marca = agora.marcas.find((m) => !tinha.includes(chaveDaMarca(m)));
  if (marca) return `A marca ${marca} entrou depois da conferência do rótulo.`;
  const fornecedores = [i.fornecedorId, ...(i.fornecedorIds ?? [])];
  return agora.fornecedorIds.some((f) => !fornecedores.includes(f)) ? 'Entrou fornecedor novo depois da conferência do rótulo.' : null;
}

export interface FormularioDoCadastro {
  alergenos: MarcacaoDeAlergenos;
  alcool: SimNao | null;
  /** A pergunta só aparece com "contém álcool: sim". */
  destilado: SimNao | null;
  /** "Conferi com o rótulo novo". */
  conferiu: boolean;
}
export interface CorpoDoCadastro {
  alergenos?: MarcacaoDeAlergenos | null;
  alcool?: SimNao | null;
  destilado?: SimNao | null;
  rotuloConferido?: true;
}
/**
 * O que o cadastro manda do rótulo. No produto que já existe, só o que mudou: "Avisos ao cliente" mexe nas mesmas respostas, e a gaveta
 * aberta desde cedo não apaga o que outra pessoa respondeu lá. Quem confere o rótulo novo, com a caixa ou marcando os alérgenos de novo,
 * manda tudo como está na tela, também o álcool em branco: é aquilo que ele leu. A marca do destilado só vai quando mudou: sem o álcool, o
 * servidor a tira sozinho.
 */
export function corpoDoCadastro(i: InsumoComRotulo | null | undefined, f: FormularioDoCadastro, troca: string | null): CorpoDoCadastro {
  const novo = !i?.id;
  const conferindo = !novo && f.conferiu && troca !== null;
  const mudou = novo || !mesmaMarcacao(f.alergenos, marcacaoDe(i.alergenos));
  return {
    ...(mudou || conferindo ? { alergenos: marcacaoVazia(f.alergenos) ? null : f.alergenos } : {}),
    ...(novo || conferindo || f.alcool !== alcoolGravado(i) || (mudou && troca !== null) ? { alcool: f.alcool } : {}),
    ...(f.alcool === 'sim' && f.destilado !== (novo ? null : destiladoGravado(i)) ? { destilado: f.destilado } : {}),
    ...(conferindo ? { rotuloConferido: true as const } : {}),
  };
}

/**
 * O que passa para a cópia ("Duplicar" é para o mesmo produto de outra marca): o que contém, como ponto de partida, e nenhuma conferência. O
 * destilado marcado continua marcado: a cópia sem a marca entraria no estoque sem a nota.
 */
export function rotuloDaCopia(i: InsumoComRotulo): Pick<InsumoComRotulo, 'alergenos' | 'alcool' | 'destilado' | 'rotuloConferido' | 'trocaDoRotulo'> {
  const m = marcacaoDe(i.alergenos);
  const semOsNaos = { ...m, conferido: false, gluten: m.gluten === 'sim' ? m.gluten : null, lactose: m.lactose === 'sim' ? m.lactose : null };
  return {
    alergenos: marcacaoVazia(semOsNaos) ? null : semOsNaos,
    alcool: alcoolGravado(i) === 'sim' ? 'sim' : null,
    destilado: destiladoGravado(i) === 'sim' ? 'sim' : null,
    rotuloConferido: null,
    trocaDoRotulo: null,
  };
}
