import { sql, type SQL } from 'drizzle-orm';

// A DIFERENÇA DE UMA LEITURA DA CONTAGEM (EST-R1-92 da auditoria do Estoque, rodada 1 de 06/12/2026 — V74: a mesma conta do
// fechamento). O fechamento compara a leitura com o saldo ESPERADO no instante dela (o saldo até a hora da leitura + os ajustes
// lançados depois dela até a gravação — `saldosNoInstante`), e a gravação guarda essa base na linha (`saldo_esperado`, mig 904).
// Antes o histórico comparava com o saldo da ABERTURA (`saldo_sistema`): 10 kg na abertura, saída de 2 kg antes da leitura, 8
// contados — o fechamento não ajustava (certo) e o histórico dizia "1 produto com diferença". Linha gravada antes da coluna: a
// régua de antes (o saldo da abertura). A mesma tolerância do fechamento (1e-9).

/** O alias de tabela da `contagem_item` na consulta (só letras, números e `_` — vai cru no SQL). */
function alias(ci: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ci)) throw new Error(`alias inválido para contagem_item: ${ci}`);
  return ci;
}

/** `contado − saldo esperado no instante da leitura` (a base que o fechamento usou; na linha antiga, o saldo da abertura). */
export function sqlDiferencaDaLeitura(ci = 'ci'): SQL {
  const a = alias(ci);
  return sql.raw(`(${a}.contado - coalesce(${a}.saldo_esperado, ${a}.saldo_sistema))`);
}

/** A linha lida que deu diferença — o mesmo critério do ajuste do fechamento (`Math.abs(diff) > 1e-9`). */
export function sqlLeituraComDiferenca(ci = 'ci'): SQL {
  const a = alias(ci);
  return sql.raw(`(${a}.contado is not null and abs(${a}.contado - coalesce(${a}.saldo_esperado, ${a}.saldo_sistema)) > 0.000000001)`);
}
