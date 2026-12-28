// O LINK DE CADA PESSOA (PC-3 e PC-4): um vivo por pessoa em cada mês, com as partes dela e a data em que para de abrir. O novo para o anterior. O endereço só
// existe no e-mail que o leva: aqui fica o resumo dele.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import type { QuemFaz } from '../governo/governo.comum';
import { listaDeTexto, type Executor } from './fontes/comum';
import type { PacoteRecadosService } from './pacote-recados.service';
import { enderecoDe, resumoDe } from './pacote.link';
import type { Cuida, ParteId } from './pacote.partes';
import { somarDias, valeAte } from './pacote.prazos';

export type NovoLink = {
  tenantId: string;
  mesId: string;
  pessoa: { id: string; nome: string; cuida: Cuida };
  tipo: 'mes' | 'outro' | 'correcao';
  correcaoId?: string;
  /** Só as que têm de onde sair. As que ainda não estão ligadas, o e-mail e a página dizem à parte. */
  partes: readonly ParteId[];
  validade: number;
  chave: string;
  quem: QuemFaz;
};

/** O link e o e-mail dele, na mesma transação. Devolve o recado, para levar depois do commit (V167). */
export async function mandarLink(tx: Executor, recados: Pick<PacoteRecadosService, 'porNaFila'>, d: NovoLink): Promise<string> {
  const { tenantId, mesId, pessoa, quem } = d;
  await tx.execute(sql`
    update pacote_envio set parado_em = clock_timestamp(), parado_porque = 'outro', codigo_hash = null, codigo_vence_em = null
     where mes_id = ${mesId}::uuid and tenant_id = ${tenantId}::uuid and pessoa_id = ${pessoa.id}::uuid and parado_em is null`);
  const id = randomUUID();
  const ate = valeAte(hojeISO(), d.validade);
  await tx.execute(sql`
    insert into pacote_envio (id, tenant_id, mes_id, pessoa_id, tipo, correcao_id, nome, cuida, partes, link_hash, vale_ate, vence_em, chave, mandado_por, mandado_por_nome)
    values (${id}::uuid, ${tenantId}::uuid, ${mesId}::uuid, ${pessoa.id}::uuid, ${d.tipo}, ${d.correcaoId ?? null}::uuid, ${pessoa.nome}, ${pessoa.cuida}, ${listaDeTexto(d.partes)}::text[],
            ${resumoDe(enderecoDe(id))}, ${ate}::date, ${instanteDe(`${somarDias(ate, 1)} 00:00:00`)}, ${d.chave}::uuid, ${quem.id}::uuid, ${quem.nome})`);
  return recados.porNaFila(tx, tenantId, { canal: 'email', tipo: 'link', pessoaId: pessoa.id, envioId: id, chave: `link:${id}` });
}
