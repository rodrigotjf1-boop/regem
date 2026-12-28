import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { cadaUma, DataDeUmaPessoaDto, DatasDto } from './dto/saude-trabalho.dto';
import { diaBr, plural } from './frases-da-saude';
import { pedidoUsado } from './gravacao-na-pessoa';
import { diasQueValem, SEM_FUNCAO } from './pessoa-na-tela';
import {
  anotar, conflito, exigirDisponivel, exigirQueGrave, exigirQueMexa, linhas, naVezDaEmpresa, oQueVe, oQueVeDaPessoa, porQueSoLe, quemFaz, recusa, type Executor,
} from './saude-trabalho.comum';
import { lerEquipeDaSaude, type EquipeDaSaude, type PessoaLida } from './saude-trabalho.leitura';

// PREENCHER AS DATAS: uma linha por pessoa, com o dia do último exame de quem ainda não tem nenhum. Grava as que vieram, todas ou nenhuma,
// e diz quantas faltam. O tipo do exame e o que o papel diz não se perguntam aqui, e por isso ficam em branco.

export interface DatasNaTela {
  /** Quem ainda não tem data nenhuma e quem pede pode anotar, em ordem de nome. */
  pessoas: Array<{ id: string; nome: string; funcao: string; loja: string; de: string; ate: string }>;
  /** Quantas já têm a data. */
  prontas: number;
  /** Também não têm, mas quem anota é o presidente. */
  comOPresidente: number;
}

/** Quantos nomes a trilha de uma gravação leva. A contagem é sempre a inteira. */
const NOMES_NA_TRILHA = 50;

function naTela(u: AuthUser, e: EquipeDaSaude): DatasNaTela {
  const faltam = e.pessoas.filter((x) => !x.conta.exame);
  const dele = faltam.filter((x) => porQueSoLe(u, { id: x.p.id, nivel: x.nivel }) === null);
  return {
    pessoas: dele.map((x) => ({ id: x.p.id, nome: x.p.nome, funcao: x.p.funcao || SEM_FUNCAO, loja: x.loja.nome, ...diasQueValem(x) })),
    prontas: e.pessoas.length - faltam.length, comOPresidente: faltam.length - dele.length,
  };
}

@Injectable()
export class SaudeTrabalhoDatasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async ler(u: AuthUser, unidade: string | null, agora = new Date()): Promise<DatasNaTela> {
    exigirDisponivel();
    exigirQueGrave(u);
    return naTela(u, await lerEquipeDaSaude(this.db, oQueVe(u, unidade), agora));
  }

  async gravar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<{ feito: string; gravadas: number; repetido: boolean } & DatasNaTela> {
    exigirDisponivel();
    exigirQueGrave(u);
    const { pessoas, pedido } = lerPelaPorta(DatasDto, corpo);
    const ditas = cadaUma(DataDeUmaPessoaDto, 'pessoas', pessoas);
    const gravadas = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const e = await lerEquipeDaSaude(tx, oQueVeDaPessoa(u, unidade), agora, ditas.map((d) => d.id));
      const doToque = await doMesmoToque(tx, u, pedido);
      const porId = new Map(e.pessoas.map((x) => [x.p.id, x]));
      const novas: Array<{ x: PessoaLida; dia: string }> = [];
      let mudou = false;
      for (const { id, dia } of ditas) {
        const x = porId.get(id);
        if (x) exigirQueMexa(u, { id, nivel: x.nivel });
        // A mesma data já está lá: a rede que repetiu, ou outro aparelho que chegou primeiro.
        if (doToque?.get(id) === dia || x?.exames.some((y) => y.dia === dia)) continue;
        if (doToque) throw pedidoUsado();
        // De outra loja, de outra empresa, que saiu, inexistente ou com outra data agora: a mesma resposta, sem o nome (V130).
        if (!x || x.conta.exame) mudou = true;
        else {
          const { de, ate } = diasQueValem(x);
          if (dia < de || dia > ate) throw recusa(`Confira o dia do exame de ${x.p.nome}: de ${diaBr(de)} a ${diaBr(ate)}.`, 'DIA_FORA');
          novas.push({ x, dia });
        }
      }
      if (mudou)
        throw conflito('A lista mudou depois que você abriu. Nada foi gravado: confira e salve de novo.', 'DATAS_MUDARAM', { datas: naTela(u, await lerEquipeDaSaude(tx, oQueVe(u, unidade), agora)) });
      if (!novas.length) return 0;
      const quem = quemFaz(u);
      const lote = novas.map(({ x, dia }) => ({ id: x.p.id, dia, funcao: x.funcaoId }));
      await tx.execute(sql`
        insert into sst_exame (tenant_id, colaborador_id, dia, funcao_id, pedido, anotado_por, anotado_por_nome)
        select ${u.tenantId}::uuid, x.id, x.dia, x.funcao, ${pedido}::uuid, ${quem.id}::uuid, ${quem.nome}::text
          from jsonb_to_recordset(${JSON.stringify(lote)}::jsonb) as x(id uuid, dia date, funcao uuid) order by x.id`);
      const [{ x: primeira }] = novas;
      await anotar(
        this.auditoria, tx, u, 'datas', { quantas: novas.length, pessoas: novas.slice(0, NOMES_NA_TRILHA).map(({ x }) => x.p.nome) },
        novas.length === 1 ? { colaboradorId: primeira.p.id, unidadeId: primeira.loja.id } : undefined,
      );
      return novas.length;
    });
    const datas = await this.ler(u, unidade, agora);
    const faltam = datas.pessoas.length;
    const feito = gravadas ? 'Salvo. Já sei quem vence primeiro.' : 'Já estava salvo.';
    return { feito: faltam ? `${feito} ${faltam === 1 ? 'Falta' : 'Faltam'} ${plural(faltam, 'pessoa', 'pessoas')}.` : feito, gravadas, repetido: gravadas === 0, ...datas };
  }
}

/** O dia que este mesmo toque já gravou de cada pessoa. Nulo: é a primeira vez dele. O toque de outro autor é recusado. */
async function doMesmoToque(tx: Executor, u: AuthUser, pedido: string): Promise<Map<string, string> | null> {
  const lidas = linhas(
    await tx.execute(sql`
      select colaborador_id::text as pessoa, to_char(dia, 'YYYY-MM-DD') as dia, tipo, anotado_por::text as por
        from sst_exame where tenant_id = ${u.tenantId}::uuid and pedido = ${pedido}::uuid`),
  );
  if (!lidas.length) return null;
  if (lidas.some((l) => l.tipo !== null || l.por !== quemFaz(u).id)) throw pedidoUsado();
  return new Map(lidas.map((l) => [l.pessoa, l.dia]));
}
