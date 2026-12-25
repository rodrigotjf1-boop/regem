import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { avisosLigados, regraQueVale, type RegraDoAviso } from '../mister/mister-avisos.regras';
import { ehAvisoObrigatorio } from '../mister/mister-travas';
import { pessoaVale } from '../mister/mister-vinculo.service';
import { ModuloService } from '../modulo/modulo.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { contaDaPessoa, exigirAcao, exigirVersao, type ContaAgora } from './conta-agora';
import { anotar, exigirLigada, linhas, naoAchei, quemFaz, semTabela, UUID, type Executor } from './contas.comum';
import { semOsDados } from './contas-pelo-mister.service';
import { VersaoDto } from './dto/contas-a-pagar.dto';
import { GravacaoDasContas } from './gravacao-das-contas.service';

// "AVISAR O PRESIDENTE" (CB-3 e CB-7) — o gerente não libera a conta segurada nem muda como um fornecedor recebe: ele pede que o
// presidente olhe. Quem manda a mensagem é a rotina de avisos do Mister; aqui o pedido só fica anotado, para ela levar.
//
//  • A resposta diz a verdade: se o presidente não recebe este aviso (os avisos desligados, o Mister sem ninguém ligado, a regra da empresa),
//    o gerente fica sabendo e conta ele mesmo. Nada fica anotado como "avisado" sem ter como avisar.
//  • O número de conta que veio no pedido nunca é guardado, nem perguntado.
//  • NUNCA importado por `contas-pelo-mister.service.ts`: este arquivo conhece o Mister (ERR-625).

/** O mesmo pedido, sobre o mesmo fornecedor, não se repete neste tempo. */
const DIAS_DO_PEDIDO = 2;
type Aviso = 'conta_segurada' | 'conta_fornecedor_pediu' | 'conta_aviso_de_corte';
export interface RespostaDoPedido { avisado: boolean; frase: string }

export const FRASES_DO_PEDIDO = {
  conta: 'Combinado: aviso o presidente agora, com o motivo. Só ele libera.',
  fornecedor: (nome: string) => `Combinado: aviso o presidente agora. Ele liga para ${nome} no número do cadastro antes de mudar qualquer coisa.`,
  jaAvisei: 'O presidente já foi avisado.',
  naoRecebe: 'O presidente não recebe este aviso pelo Mister. Conte a ele você mesmo.',
} as const;

@Injectable()
export class AvisoAoPresidenteService {
  private readonly log = new Logger('ContasAPagar');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly gravacao: GravacaoDasContas,
    @Optional() private readonly modulos?: ModuloService,
  ) {}

  /** Algum presidente recebe este aviso pelo Mister agora? A mesma régua da entrega (o obrigatório sai mesmo em pausa). Sem conseguir ler, não: a frase não promete. */
  async recebe(tenantId: string, lojaId: string | null, tipo: Aviso): Promise<boolean> {
    if (!avisosLigados()) return false;
    try {
      if (this.modulos && !(await this.modulos.ativo(tenantId, lojaId, 'mister'))) return false;
      const [salva] = linhas(await this.db.execute(sql`select ligado, destinos from mister_aviso_regra where tenant_id = ${tenantId}::uuid and tipo = ${tipo}`));
      const regra = regraQueVale(tipo, (salva ?? null) as Partial<RegraDoAviso> | null);
      if (!regra.ligado || !regra.destinos.includes('presidente')) return false;
      return linhas(
        await this.db.execute(sql`
          select 1 from mister_vinculo g
            join colaborador c on c.id = g.colaborador_id and c.tenant_id = g.tenant_id
            left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
            left join perfil_acesso p on p.id = c.perfil_acesso_id and p.tenant_id = c.tenant_id
            join empresa emp on emp.id = g.tenant_id
           where g.tenant_id = ${tenantId}::uuid and g.ligado_em is not null and g.telefone is not null and (${ehAvisoObrigatorio(tipo)}::boolean or g.pausado_em is null)
             and coalesce(p.nivel, f.categoria::text) = 'presidente' and ${pessoaVale()}
           limit 1`),
      ).length > 0;
    } catch (e) {
      if (!semTabela(e)) this.log.warn(`Avisar o presidente: não deu para ver se ele recebe: ${semOsDados(e)}`);
      return false;
    }
  }

  /** "Avisar o presidente" na gaveta da conta segurada. */
  async pelaTela(user: AuthUser, unidade: string | null, id: string, corpo: unknown): Promise<RespostaDoPedido> {
    exigirLigada();
    const d = lerPelaPorta(VersaoDto, corpo);
    const conta = await contaDaPessoa(this.db, user, unidade, id);
    exigirAcao(conta, user, 'avisar_presidente');
    exigirVersao(conta, d.versao);
    return this.daConta(user, conta);
  }

  /** A conta segurada que esta pessoa vê. O pedido repetido, com a conta ainda segurada, não avisa de novo. */
  async daConta(user: AuthUser, conta: ContaAgora): Promise<RespostaDoPedido> {
    exigirLigada();
    exigirAcao(conta, user, 'avisar_presidente');
    if (!(await this.recebe(user.tenantId, conta.lojaId, 'conta_segurada'))) return { avisado: false, frase: FRASES_DO_PEDIDO.naoRecebe };
    const quem = quemFaz(user);
    return this.gravacao.emTransacao(async (tx) => {
      const agora = await this.gravacao.travar(tx, user.tenantId, conta);
      exigirAcao(agora, user, 'avisar_presidente');
      const contaId = agora.contaId as string;
      if (await this.jaPediu(tx, quem, contaId)) return { avisado: true, frase: FRASES_DO_PEDIDO.jaAvisei };
      await anotar(tx, contaId, quem, 'avisou_o_presidente');
      return { avisado: true, frase: FRASES_DO_PEDIDO.conta };
    });
  }

  /** Já pediram depois da última vez em que ela foi segurada? */
  private async jaPediu(tx: Executor, quem: { tenantId: string }, contaId: string): Promise<boolean> {
    const [ultimo] = linhas(
      await tx.execute(sql`
        select acao from conta_pagar_evento where tenant_id = ${quem.tenantId}::uuid and conta_id = ${contaId}::uuid and acao in ('segurada', 'avisou_o_presidente')
         order by criado_em desc, id desc limit 1`),
    );
    return ultimo?.acao === 'avisou_o_presidente';
  }

  /**
   * "A conta do fornecedor mudou": alguém pediu, e o gerente conta. Só o nome do fornecedor vai ao presidente. O pedido fica guardado como um
   * aviso já fechado, e é dele que a rotina abre o do presidente.
   */
  async doFornecedor(user: AuthUser, fornecedorId: string): Promise<RespostaDoPedido> {
    exigirLigada();
    const { tenantId } = user;
    const [f] = UUID.test(fornecedorId) ? linhas(await this.db.execute(sql`select nome from fornecedor where id = ${fornecedorId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`)) : [];
    if (!f) throw naoAchei('Fornecedor não encontrado.', 'FORNECEDOR_NAO_ENCONTRADO');
    if (!(await this.recebe(tenantId, null, 'conta_fornecedor_pediu'))) return { avisado: false, frase: FRASES_DO_PEDIDO.naoRecebe };
    const chave = `pediu:${fornecedorId}`;
    const nome = String(f.nome ?? 'este fornecedor');
    return this.gravacao.emTransacao(async (tx) => {
      // Dois toques juntos: um pedido só.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`conta-pediu|${tenantId}|${chave}`}, 0))`);
      const ja = linhas(
        await tx.execute(sql`
          select 1 from mister_aviso where tenant_id = ${tenantId}::uuid and aberto_em >= now() - make_interval(days => ${DIAS_DO_PEDIDO}::int) and tipo = 'conta_fornecedor_pediu' and chave = ${chave} limit 1`),
      );
      if (ja.length) return { avisado: true, frase: FRASES_DO_PEDIDO.jaAvisei };
      await tx.execute(sql`
        insert into mister_aviso (tenant_id, tipo, chave, situacao, titulo, dados, resolvido_em)
        values (${tenantId}::uuid, 'conta_fornecedor_pediu', ${chave}, 'resolvido', 'Pedido para mudar a conta de um fornecedor',
                ${JSON.stringify({ fornecedorId, fornecedor: nome })}::jsonb
                  || jsonb_build_object('quem', coalesce(${user.nome ?? null}::text, (select nome from colaborador where id = ${user.colaboradorId}::uuid and tenant_id = ${tenantId}::uuid))),
                clock_timestamp())`);
      return { avisado: true, frase: FRASES_DO_PEDIDO.fornecedor(nome) };
    });
  }
}
