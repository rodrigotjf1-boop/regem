// A SOMA BATE? — a venda do Regem, a nota autorizada, a venda sem nota e o que foi recebido, lado a lado. Funções puras, em centavos
// inteiros. Cada número entra pronto, da mesma leitura da tela de onde ele sai: aqui nada se corrige, só se mostra a diferença.

/** Quanto, e em quantas vendas ou notas. */
export type Valor = { centavos: number; quantos: number };
export const ZERO: Readonly<Valor> = { centavos: 0, quantos: 0 };
export const somar = (L: readonly Valor[]): Valor =>
  L.reduce<Valor>((s, x) => ({ centavos: s.centavos + x.centavos, quantos: s.quantos + x.quantos }), { centavos: 0, quantos: 0 });

/** Um canal de uma loja. `recebido` é o que as formas de pagamento registradas nas vendas dele somam. */
export type DoCanal = { lojaId: string; canal: string; nome: string; venda: Valor; notas: Valor; semNota: Valor; recebido: number };

/** As vendas que ficaram sem nota, pelo motivo e pela loja. */
export type SemNota = {
  chave: string;
  motivo: string;
  lojaId: string;
  loja: string;
  vendas: number;
  centavos: number;
  /** O que fazer com elas. O Regem não emite nota atrasada: quem diz como acertar é a contabilidade. */
  fazer: string;
};

export type Forma = { forma: string; nome: string; centavos: number };

export type LinhaDaSoma = {
  canal: string;
  nome: string;
  venda: Valor;
  notas: Valor;
  semNota: Valor;
  recebido: number;
  /** Venda menos o que as notas e as vendas sem nota explicam. Zero: bate. */
  diferencaDaNota: number;
  /** Recebido menos venda. Zero: bate. */
  diferencaDoRecebido: number;
};

export type ASoma = {
  venda: Valor;
  /** Nulo: a emissão de notas não está ligada, e não há com o que comparar. */
  notas: Valor | null;
  semNota: Valor | null;
  formas: { centavos: number; bate: boolean; diferenca: number };
  /** A nota e a venda batem? Nulo sem notas para comparar. */
  notaBate: boolean | null;
  diferencaDaNota: number | null;
  taxaDeServico: number;
  canais: LinhaDaSoma[];
};

/** Soma as lojas de um canal só, na ordem em que os canais chegam. */
function porCanal(L: readonly DoCanal[]): LinhaDaSoma[] {
  const canais = new Map<string, LinhaDaSoma>();
  for (const x of L) {
    const c = canais.get(x.canal) ?? {
      canal: x.canal, nome: x.nome, venda: { ...ZERO }, notas: { ...ZERO }, semNota: { ...ZERO }, recebido: 0, diferencaDaNota: 0, diferencaDoRecebido: 0,
    };
    c.venda = somar([c.venda, x.venda]);
    c.notas = somar([c.notas, x.notas]);
    c.semNota = somar([c.semNota, x.semNota]);
    c.recebido += x.recebido;
    canais.set(x.canal, c);
  }
  return [...canais.values()].map((c) => ({
    ...c,
    diferencaDaNota: c.venda.centavos - c.notas.centavos - c.semNota.centavos,
    diferencaDoRecebido: c.recebido - c.venda.centavos,
  }));
}

/**
 * A soma do mês. O total da venda chega à parte (é o mesmo número de Relatórios), e não é refeito somando os canais: se um dia os dois
 * não baterem, é isso que a tela precisa mostrar.
 */
export function aSoma(o: {
  venda: Valor;
  canais: readonly DoCanal[];
  formas: readonly Forma[];
  taxaDeServico: number;
  /** As notas do mês (só as autorizadas) e as vendas sem nota; nulo, sem a emissão ligada. */
  notas: { autorizadas: Valor; semNota: readonly SemNota[] } | null;
}): ASoma {
  const formas = o.formas.reduce((s, f) => s + f.centavos, 0);
  const semNota = o.notas ? somar(o.notas.semNota.map((s) => ({ centavos: s.centavos, quantos: s.vendas }))) : null;
  const diferencaDaNota = o.notas && semNota ? o.venda.centavos - o.notas.autorizadas.centavos - semNota.centavos : null;
  return {
    venda: { ...o.venda },
    notas: o.notas ? { ...o.notas.autorizadas } : null,
    semNota,
    formas: { centavos: formas, bate: formas === o.venda.centavos, diferenca: formas - o.venda.centavos },
    notaBate: diferencaDaNota === null ? null : diferencaDaNota === 0,
    diferencaDaNota,
    taxaDeServico: o.taxaDeServico,
    canais: porCanal(o.canais),
  };
}
