import { Column, sql, SQL } from 'drizzle-orm';

/**
 * O CNPJ como se compara, em SQL: sem pontuação e com as letras em maiúscula — o `cnpjLimpo` (`common/cnpj.ts`) dentro da
 * consulta, para casar o que foi gravado antes (com máscara, em minúscula) com o que chega agora, também no CNPJ com letras.
 * A classe vai sem barra invertida de propósito (V31: no `sql` do Drizzle a barra simples chega ao banco como letra).
 */
export function sqlCnpjLimpo(expr: SQL | Column): SQL {
  return sql`upper(regexp_replace(coalesce((${expr})::text, ''), '[^0-9A-Za-z]', '', 'g'))`;
}
