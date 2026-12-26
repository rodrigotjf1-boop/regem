import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { AvisoAoPresidenteService, FRASES_DO_PEDIDO, type RespostaDoPedido } from '../contas-a-pagar/aviso-ao-presidente.service';
import { linhas, quemFaz } from '../contas-a-pagar/contas.comum';
import { anotarNaAgenda, chaveDoPedido, DIAS_DO_PEDIDO, exigirAgenda, nomeDeQuem } from './agenda.comum';
import { fraseDoVencimento, nomeNaMensagem } from './agenda.textos';
import { BaseDaAgenda } from './base-da-agenda.service';
import { exigirAcao, GravacaoDaAgenda, travar } from './gravacao-da-agenda.service';

// "AVISAR O PRESIDENTE" NA AGENDA (AO-15): o gerente vê o salário, o 13º e a taxa da loja dele e não muda nada; daqui, ele pede que o
// presidente olhe. Quem leva a mensagem é a rotina de avisos do Mister: aqui o pedido só fica guardado, como um aviso já fechado, e é dele que
// sai o do presidente (`mister/mister-avisos-agenda.leitura.ts`).
//
//  • A resposta diz a verdade: sem ninguém que receba este aviso, nada fica guardado, e o gerente sabe que precisa contar ele mesmo.
//  • Só o nome e a data vão ao presidente. O valor, nunca: ele abre a agenda para ver.
//  • O mesmo pedido, dentro de dois dias, não avisa de novo.

export const PEDIDO_ANOTADO = 'Combinado: aviso o presidente agora, com a data.';

@Injectable()
export class PedidoAoPresidenteService {
  constructor(
    private readonly base: BaseDaAgenda,
    private readonly gravacao: GravacaoDaAgenda,
    private readonly aviso: AvisoAoPresidenteService,
  ) {}

  async avisar(user: AuthUser, unidade: string | null, id: string): Promise<RespostaDoPedido> {
    exigirAgenda();
    const { v, o } = await this.base.achar(user, unidade, id);
    exigirAcao(o, 'avisar_presidente', v.presidente);
    if (!(await this.aviso.recebe(user.tenantId, o.lojaId, 'obrigacao_pedido'))) return { avisado: false, frase: FRASES_DO_PEDIDO.naoRecebe };
    const quem = quemFaz(user);
    return this.gravacao.naVez(user.tenantId, async (tx, depois) => {
      const agora = await travar(tx, user.tenantId, o);
      exigirAcao(agora, 'avisar_presidente', v.presidente);
      const chave = chaveDoPedido(agora.id);
      const ja = await tx.execute(sql`
        select 1 from mister_aviso
         where tenant_id = ${user.tenantId}::uuid and aberto_em >= now() - make_interval(days => ${DIAS_DO_PEDIDO}::int) and tipo = 'obrigacao_pedido' and chave = ${chave} limit 1`);
      if (linhas(ja).length) return { avisado: true, frase: FRASES_DO_PEDIDO.jaAvisei };
      const dados = JSON.stringify({ obrigacaoId: agora.id, nome: nomeNaMensagem(agora), faixa: fraseDoVencimento(agora, agora.hoje) });
      await tx.execute(sql`
        insert into mister_aviso (tenant_id, unidade_id, tipo, chave, situacao, titulo, dados, resolvido_em)
        values (${user.tenantId}::uuid, ${agora.lojaId}::uuid, 'obrigacao_pedido', ${chave}, 'resolvido', 'Pedido para olhar uma obrigação',
                ${dados}::jsonb || jsonb_build_object('quem', ${nomeDeQuem(quem)}), clock_timestamp())`);
      await anotarNaAgenda(tx, quem, 'avisou_o_presidente', { obrigacaoId: agora.linha.id });
      depois(() => this.gravacao.auditar(quem, 'avisou_o_presidente', { obrigacao: agora }));
      return { avisado: true, frase: PEDIDO_ANOTADO };
    });
  }
}
