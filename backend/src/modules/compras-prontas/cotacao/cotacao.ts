import { chaveUnidade, unidadesDoProduto, type Conversao } from '../../../common/conversao-unidade';
import { diasEntre, somarDias } from '../../perfil-cliente/calendario-regra';
import type { Agora } from '../compras-prontas.comum';
import { quantidadeDe, soInteira } from '../pedidos-prontos';
import { arred, ehMedidaSolta, embalagensQueCobrem, proximaEntrega, type Embalagem, type Entrega, type Quando } from '../quanto-pedir';

// COTAR COM ATÉ TRÊS (CF-8): a conta da comparação, sem banco. O pedido que nasce dela usa esta mesma conta (V74): o total que a pessoa viu
// ao escolher é o do pedido pronto.

/** Em que se pergunta e se responde o preço. `fator`: quantas unidades do estoque ela traz. */
export type Medida = { unidade: string; fator: number };

/** O que o fornecedor respondeu, depois que uma pessoa conferiu. */
export type Proposta = Medida & {
  /** De uma `unidade`. */
  precoCentavos: number;
  /** Zero: sem frete. Nulo: ele não disse. */
  freteCentavos: number | null;
  /** Nulo: ele não disse. */
  chegaEm: string | null;
  /** Quantos dias depois da entrega; zero: à vista. Nulo: ele não disse. */
  pagaDias: number | null;
};

export const embalagemDaMedida = ({ unidade, fator }: Medida): Embalagem => ({
  unidade, fator, origem: ehMedidaSolta(unidade) ? 'sem' : fator === 1 ? 'propria' : 'cadastro',
});

// ─── Em que medida ───────────────────────────────────────────────────────────

/** O que se cota: `quantidade` e `unidade` são as do estoque, e `medida`, a da pergunta. */
export type Cotada = { quantidade: number; unidade: string; medida: Medida };

/** Quantas `m` cobrem `quantidade`. A embalagem, e de um quilo para cima, só em número inteiro: ninguém pede preço de 39,7 kg. */
export function quantasCobrem(quantidade: number, m: Medida): number {
  const n = quantidade / m.fator;
  return soInteira(embalagemDaMedida(m)) || n >= 1 ? embalagensQueCobrem(quantidade, m.fator) : Math.ceil(arred(n * 1000)) / 1000;
}

/** Em que medida se anota o preço: a da pergunta, e as outras do cadastro. O preço de uma grama não diz nada a ninguém. */
export function medidasParaAnotar(c: Pick<Cotada, 'unidade' | 'medida'>, cadastro: { unidade: string; conversoes: Conversao[] } | null): Medida[] {
  // A unidade do estoque trocada depois da pergunta: o que o cadastro diz agora não vale para ela.
  const outras = cadastro?.unidade === c.unidade ? unidadesDoProduto(cadastro.unidade, cadastro.conversoes) : [];
  const fora = ['grama', 'ml', chaveUnidade(c.medida.unidade)];
  return [c.medida, ...outras.filter((u) => !fora.includes(chaveUnidade(u.unidade)))];
}

/** Do que se conta o que uma embalagem nova traz: do quilo ou do litro, quando se compra assim; senão, da unidade do estoque. */
export const medidaDeDentro = (c: Pick<Cotada, 'unidade' | 'medida'>): Medida =>
  embalagemDaMedida(c.medida).origem === 'sem' ? c.medida : { unidade: c.unidade, fator: 1 };

// ─── A conta ─────────────────────────────────────────────────────────────────

export type ContaDaProposta = {
  embalagens: number;
  /** Na unidade do estoque. A caixa e a peça vêm inteiras, e podem trazer mais do que se precisa. */
  quantidade: number;
  /** Com o frete que ele disse. */
  totalCentavos: number;
};

export function contaDaProposta(quantidade: number, p: Proposta): ContaDaProposta {
  const e = embalagemDaMedida(p);
  const embalagens = soInteira(e) ? embalagensQueCobrem(quantidade, e.fator) : arred(quantidade / e.fator);
  return { embalagens, quantidade: quantidadeDe(embalagens, e), totalCentavos: Math.round(embalagens * p.precoCentavos) + (p.freteCentavos ?? 0) };
}

/**
 * A entrega que ele prometeu. Até quando pedir segue o cadastro dele, menos a hora que já passou: quem respondeu agora ainda espera o pedido.
 */
export function quandoDaProposta(chega: string, entrega: Pick<Entrega, 'dias' | 'pedeAte'> | null, agora: Agora): Quando {
  const vespera = somarDias(chega, -1);
  const pedeAte = entrega?.pedeAte ?? null;
  return {
    chega,
    volta: proximaEntrega(entrega?.dias ?? [], chega) ?? somarDias(chega, 7),
    limiteDia: vespera > agora.dia ? vespera : agora.dia,
    limiteHora: pedeAte && `${vespera} ${pedeAte}` > `${agora.dia} ${agora.hora}` ? pedeAte : null,
  };
}

// ─── A comparação ────────────────────────────────────────────────────────────

export type Concorrente = {
  id: string;
  nome: string;
  /** De quem a loja compra hoje. */
  deCostume: boolean;
  /** Nunca entregou nada a esta empresa. */
  novo: boolean;
  proposta: Proposta | null;
};

export type ComPreco = Concorrente & {
  proposta: Proposta;
  conta: ContaDaProposta;
  /** Dias entre o que tem acabar e ele entregar: até zero, chega a tempo. Nulo: falta um dos dois dias. */
  atraso: number | null;
};

export type Comparacao = {
  /** Quem já disse o preço, do menor total ao maior. */
  comPreco: ComPreco[];
  /** O de menor total. Nulo com um só, no empate e quando o frete que falta pode mudar a ordem. */
  barato: ComPreco | null;
  /** Os que chegam a tempo, do menor total ao maior, e o melhor deles, com o mesmo cuidado. */
  aTempo: ComPreco[];
  melhorATempo: ComPreco | null;
};

/** `xs` do menor total ao maior. O frete não dito só soma: o primeiro sem ele não é o mais barato com certeza. */
function oMenor(xs: readonly ComPreco[]): ComPreco | null {
  const [a, b] = xs;
  if (!a || (b && (a.proposta.freteCentavos === null || a.conta.totalCentavos === b.conta.totalCentavos))) return null;
  return a;
}

export function comparar(quantidade: number, acabaEm: string | null, concorrentes: readonly Concorrente[]): Comparacao {
  const comPreco = concorrentes
    .flatMap((c): ComPreco[] =>
      c.proposta
        ? [{ ...c, proposta: c.proposta, conta: contaDaProposta(quantidade, c.proposta), atraso: acabaEm && c.proposta.chegaEm ? diasEntre(acabaEm, c.proposta.chegaEm) : null }]
        : [],
    )
    .sort((a, b) => a.conta.totalCentavos - b.conta.totalCentavos || (a.id < b.id ? -1 : 1));
  const aTempo = comPreco.filter((p) => p.atraso !== null && p.atraso <= 0);
  return { comPreco, barato: comPreco.length > 1 ? oMenor(comPreco) : null, aTempo, melhorATempo: oMenor(aTempo) };
}
