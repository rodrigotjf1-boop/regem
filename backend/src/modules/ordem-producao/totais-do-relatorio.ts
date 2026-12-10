import { proporcaoFixa } from '../../common/conversao-unidade';
import { normalizarUnidade } from '../estoque/unidades';

// OS TOTAIS DO RELATÓRIO PLANEJADO × PRODUZIDO, POR UNIDADE (EST-R2-24 da auditoria do Estoque, PDF R2).
//
// A ordem guarda a quantidade na unidade que a pessoa escolheu ("1 kg", "1000 grama", "10 porção"). O resumo somava os números
// crus de todas as ordens: 1 kg + 1000 g planejados e 0,5 kg + 500 g feitos viravam "1.001 planejado, 501 produzido, 50%" — a
// aderência real é 50% e o total, 2 kg. Agora (V40):
//  • massa vai para kg e volume para litro pela medida fixa (`proporcaoFixa`: 1000 grama = 1 kg, 500 ml = 0,5 litro);
//  • o que não é medida (porção, unidade, caixa…) fica em linha própria, pelo nome da lista (`normalizarUnidade`: "un" = "unidade");
//  • grandezas que não se somam (kg × litro × porção) NUNCA se juntam: cada uma tem o seu planejado, produzido, quebra e aderência;
//  • os campos de antes (`planejadoTotal`, `produzidoTotal`, `quebraTotal`, `aderenciaMedia`) só valem quando o período tem UMA
//    unidade (ou nenhuma ordem); com mais de uma, `null` — a tela mostra as linhas de `totais`.

export type GrupoDoRelatorio = { unidade: unknown; ordens: unknown; planejado: unknown; produzido: unknown };

export type TotalPorUnidade = {
  unidade: string;
  ordens: number;
  planejado: number;
  produzido: number;
  quebra: number;
  aderencia: number | null;
};

export type ResumoDoRelatorio = {
  ordens: number;
  totais: TotalPorUnidade[];
  /** A unidade dos campos abaixo quando o período tem uma só; `null` com nenhuma ou mais de uma. */
  unidadeTotal: string | null;
  planejadoTotal: number | null;
  produzidoTotal: number | null;
  quebraTotal: number | null;
  aderenciaMedia: number | null;
};

/** 12 algarismos significativos: tira o ruído do binário da soma (V157). */
const limpa = (x: number) => Number(x.toPrecision(12));

/** A unidade em que a soma é feita e quanto 1 da unidade da ordem vale nela. */
export function unidadeDaSoma(unidade: unknown): { unidade: string; fator: number } {
  const kg = proporcaoFixa(unidade, 'kg');
  if (kg != null) return { unidade: 'kg', fator: kg };
  const litro = proporcaoFixa(unidade, 'litro');
  if (litro != null) return { unidade: 'litro', fator: litro };
  const texto = String(unidade ?? '').trim();
  return { unidade: normalizarUnidade(texto) ?? (texto || 'unidade'), fator: 1 };
}

export function totaisDoRelatorio(grupos: GrupoDoRelatorio[]): ResumoDoRelatorio {
  const porUnidade = new Map<string, { ordens: number; planejado: number; produzido: number }>();
  let ordens = 0;
  for (const g of grupos) {
    const n = Number(g.ordens) || 0;
    if (!n) continue;
    ordens += n;
    const { unidade, fator } = unidadeDaSoma(g.unidade);
    const t = porUnidade.get(unidade) ?? { ordens: 0, planejado: 0, produzido: 0 };
    t.ordens += n;
    t.planejado += (Number(g.planejado) || 0) * fator;
    t.produzido += (Number(g.produzido) || 0) * fator;
    porUnidade.set(unidade, t);
  }
  const totais: TotalPorUnidade[] = [...porUnidade.entries()]
    .map(([unidade, t]) => {
      const planejado = limpa(t.planejado);
      const produzido = limpa(t.produzido);
      return {
        unidade,
        ordens: t.ordens,
        planejado,
        produzido,
        quebra: limpa(planejado - produzido),
        aderencia: planejado ? Number(((produzido / planejado) * 100).toFixed(1)) : null,
      };
    })
    // Mais ordens primeiro; o nome desempata (ordem total — V168).
    .sort((a, b) => b.ordens - a.ordens || (a.unidade < b.unidade ? -1 : a.unidade > b.unidade ? 1 : 0));
  const so = totais.length === 1 ? totais[0] : null;
  const vazio = totais.length === 0;
  return {
    ordens,
    totais,
    unidadeTotal: so ? so.unidade : null,
    planejadoTotal: so ? so.planejado : vazio ? 0 : null,
    produzidoTotal: so ? so.produzido : vazio ? 0 : null,
    quebraTotal: so ? so.quebra : vazio ? 0 : null,
    aderenciaMedia: so ? so.aderencia : null,
  };
}
