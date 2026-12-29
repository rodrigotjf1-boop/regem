import type { Regra } from '../vencimento-regras/vencimento-regras';
import { doEstado } from './preco-do-insumo.textos';
import { emLista } from './quanto-pedir.textos';

// O PLÁSTICO DESCARTÁVEL NO PEDIDO. Há cidade e estado que não deixam entregar copo, prato, talher ou canudo de plástico ao cliente, e o Regem avisa
// antes de pedir. O lugar e a lei saem de `vencimento_regra`, que a DMS escreve e confere no console: nenhuma lista de cidades mora aqui. Aqui só se
// lê o nome do produto, e na dúvida o aviso pergunta em vez de afirmar.

export const TIPOS_DO_PLASTICO = ['plastico_descartavel', 'canudo_plastico'] as const;
export type TipoDoPlastico = (typeof TIPOS_DO_PLASTICO)[number];

/** `certo`: o cadastro diz que é de plástico. Senão, só se for. */
export type Plastico = { tipo: TipoDoPlastico; certo: boolean };

const palavras = (t: string | null | undefined): string[] =>
  (t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9/]+/)
    .filter(Boolean);
const tem = (lista: readonly string[], quais: RegExp): boolean => lista.some((p) => quais.test(p));

/** O que o fornecedor escreve antes do nome da coisa: "Pct c/100 un de copo", "Kit talher". */
const ANTES = /^(kit|pacotes?|pcte?|cx|caixas?|fardos?|embalage(m|ns)|milheiros?|centos?|com|de|para|c\/?|un|und|unidades?|pcs?|pecas?|(c\/)?\d+(un|und|pcs?)?)$/;
const CANUDO = /^canud(os?|inhos?)$/;
const COPO_PRATO_E_TALHER = /^(copos?|copinhos?|pratos?|pratinhos?|talher(es)?|garf(os?|inhos?)|facas?|faquinhas?|colher(es)?|colherinhas?|mexedor(es)?|agitador(es)?)$/;
/** Copo, prato e talher também são de vidro, de louça e de aço: sem nada escrito sobre o material, só estes perguntam. */
const SO_PODE_SER_DESCARTAVEL = /^(canudos?|mexedor(es)?|agitador(es)?)$/;

const DE_PLASTICO = /^(plastic[oa]s?|plast|pp|ps|pet|eps|isopor|poliestireno|polipropileno)$/;
const DE_OUTRA_COISA =
  /^(papel|papelao|kraft|biodegrada(vel|veis)|composta(vel|veis)|bagaco|madeira|pau|bambu|palha|trigo|amido|mandioca|pla|aluminio|inox|aco|metal|vidro|cristal|porcelana|ceramica|louca|barro|melamina|silicone|acrilico|policarbonato|reutiliza(vel|veis)|comesti(vel|veis))$/;
const APARELHO = /^(liquidificador|mixer|batedeira|coqueteleira|medidor(a|as|es)?|dosador(a|as|es)?|chef|churrasco)$/;
/** "Canudo de doce de leite" é comida. */
const CANUDO_DE_COMER = /^(doces?|recheados?|wafer|chocolates?|brigadeiros?|maionese|fritos?|massas?|salgad[oa]s?|leite|creme|confeitaria|sobremesas?|padaria|panificacao|paes|congelados?)$/;
const DESCARTAVEL = /^descarta(vel|veis)$/;
const CATEGORIA_DE_DESCARTAVEL = /^(descarta(vel|veis)|embalage(m|ns))$/;

/** O que se lê do cadastro. O nome da ficha e o comercial valem juntos: um deles costuma dizer o material. */
export type DoCadastro = { nomes: readonly string[]; categoria: string | null };

export function plasticoDe(i: DoCadastro): Plastico | null {
  const ditas = i.nomes.map(palavras);
  const coisa = ditas.map((p) => p.slice(Math.max(0, p.findIndex((x) => !ANTES.test(x))))[0] ?? '').find((c) => CANUDO.test(c) || COPO_PRATO_E_TALHER.test(c));
  if (!coisa) return null;
  const [todas, categoria] = [ditas.flat(), palavras(i.categoria)];
  if (tem(todas, DE_OUTRA_COISA) || tem(todas, APARELHO)) return null;
  const tipo: TipoDoPlastico = CANUDO.test(coisa) ? 'canudo_plastico' : 'plastico_descartavel';
  if (tem(todas, DE_PLASTICO)) return { tipo, certo: true };
  if (tipo === 'canudo_plastico' && (tem(todas, CANUDO_DE_COMER) || tem(categoria, CANUDO_DE_COMER))) return null;
  return SO_PODE_SER_DESCARTAVEL.test(coisa) || tem(todas, DESCARTAVEL) || tem(categoria, CATEGORIA_DE_DESCARTAVEL) ? { tipo, certo: false } : null;
}

// ─── O aviso ─────────────────────────────────────────────────────────────────

export type AvisoDoPlastico = {
  titulo: string;
  partes: {
    /** "Copo plástico 300 ml e prato descartável." */
    itens: string;
    /** "Na cidade de São Paulo, copo, prato e talher de plástico não podem ser entregues ao cliente." */
    regra: string;
    norma: string;
    url: string | null;
  }[];
};

const onde = (r: Pick<Regra, 'abrangencia' | 'uf' | 'municipio'>): string => {
  if (r.abrangencia === 'cidade') return `Na cidade ${r.municipio === 'Rio de Janeiro' ? 'do' : 'de'} ${r.municipio}`;
  return r.abrangencia === 'estado' ? `No estado ${doEstado(r.uf ?? '')}` : 'No Brasil';
};
const noMeio = (t: string): string => (/^[A-ZÀ-Ý]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));
const comPonto = (t: string): string => `${t.trim().replace(/[.\s]+$/, '')}.`;

/** `regra`: a que vale para o tipo na loja, ou nula. Sem produto e sem regra, não há aviso. */
export function avisoDoPlastico(insumos: readonly (DoCadastro & { nome: string })[], regra: (tipo: TipoDoPlastico) => Regra | null): AvisoDoPlastico | null {
  const lidos = insumos.flatMap((i) => {
    const plastico = plasticoDe(i);
    return plastico ? [{ nome: i.nome, ...plastico }] : [];
  });
  const partes = TIPOS_DO_PLASTICO.flatMap((tipo) => {
    const deles = lidos.filter((l) => l.tipo === tipo);
    const r = deles.length ? regra(tipo) : null;
    if (!r?.prazoTexto) return [];
    const [certos, talvez] = [deles.filter((l) => l.certo), deles.filter((l) => !l.certo)].map((quais) => emLista(quais.map((l) => l.nome)));
    return [
      {
        certo: deles.some((l) => l.certo),
        itens: [certos ? `${certos}.` : '', talvez ? `Se for de plástico: ${talvez}.` : ''].filter(Boolean).join(' '),
        regra: comPonto(`${onde(r)}, ${noMeio(r.prazoTexto)}`),
        norma: r.norma,
        url: r.normaUrl,
      },
    ];
  });
  if (!partes.length) return null;
  return {
    titulo: partes.some((p) => p.certo) ? 'Há plástico aqui que não pode ir ao cliente' : 'Confira o material antes de pedir',
    partes: partes.map(({ certo: _, ...p }) => p),
  };
}
