import type { AuthUser } from '../../../auth/auth-user';
import type { Ajuste } from '../compras-ajustes.service';
import { agoraNaLoja, ehPresidente, veValores, type Executor, type Loja } from '../compras-prontas.comum';
import { oQueVai } from '../pedido-que-vai';
import type { RascunhoLido } from '../rascunhos.banco';
import { noTeto, quemManda } from './envio';
import { lerMandadoNoDia, lerUltimos } from './envio.banco';
import { doEnvio, type DoEnvio } from './envio.telas';

/**
 * O que falta para cada pedido pronto sair, para quem olha: o botão dele, quem já pediu ao presidente e a mensagem que não fechou o pedido.
 * O fornecedor novo e o contato que mudou só pedem o PIN, e isso o diálogo diz: o botão é o mesmo.
 */
export async function lerDoEnvio(
  ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria' | 'permissoes'>, ajuste: Ajuste, rascunhos: readonly RascunhoLido[], lojas: ReadonlyMap<string, Loja>, agora: Date,
): Promise<Map<string, DoEnvio>> {
  if (!rascunhos.length) return new Map();
  const ultimos = await lerUltimos(ex, u.tenantId, rascunhos.map((r) => r.id));
  // O presidente manda sempre: o que já saiu hoje só muda o botão do gerente, que vê uma loja só.
  const jaFoi = new Map<string, number>();
  if (!ehPresidente(u))
    for (const id of new Set(rascunhos.map((r) => r.loja.id)))
      jaFoi.set(id, await lerMandadoNoDia(ex, u.tenantId, id, agoraNaLoja((lojas.get(id) as Loja).fuso, agora).dia));
  return new Map(
    rascunhos.map((r): [string, DoEnvio] => {
      const semPreco = oQueVai(r).filter((l) => l.precoCentavos === null).length;
      const teto = noTeto(ajuste.tetoDiaCentavos, jaFoi.get(r.loja.id) ?? 0, r.totalCentavos, semPreco);
      const decisao = quemManda({ categoria: u.categoria, gerenteManda: ajuste.gerenteManda, teto, novo: false, mudou: false });
      return [r.id, doEnvio(r, decisao, ultimos.get(r.id) ?? null, lojas.get(r.loja.id) as Loja, agora, veValores(u))];
    }),
  );
}
