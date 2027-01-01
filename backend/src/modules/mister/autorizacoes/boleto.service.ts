import { randomUUID } from 'crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { misterAutorizacoesLigado } from '../../../common/mister-autorizacoes';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ModuloService } from '../../modulo/modulo.service';
import { MisterDocumentosService, type BoletoConferido, type FraseDoBoleto, type PelaFrase } from '../mister-documentos.service';
import { abrirAsFrases, comoAntes, entrouDito, porqueDito } from './boleto';
import { CATALOGO } from './catalogo';
import { daRotina, hojeNa, lojasDaEmpresa, naVezDasAutorizacoes, semOsDados } from './comum';
import { caiPelosUsos, esperaResposta, estaViva, porqueNaoPelaFrase, quantosUsou, type PorqueDoBoleto } from './contas';
import { encerrar } from './encerrar';
import { lerAutorizacoes, lerUsos, lojasDela, type Autorizacao } from './leitura';
import { oQueImpede } from './reserva';
import { AutorizacoesUsoService } from './uso.service';

// O BOLETO POR FOTO COM A FRASE ASSINADA (AG12, fase SQ4; SQ-3). O `MisterDocumentosService` lê a foto e confere o código de barras e o
// fornecedor como sempre; quando tudo confere, e só então, pergunta aqui se ele entra sem perguntar.
//
//  • Com a frase: dentro do valor de cada um e da quantidade do mês, na foto de quem assinou, o lugar é guardado antes de o boleto entrar.
//  • Sem a frase: quem já usava continua como antes por 30 dias; depois, e para quem nunca usou, ele pergunta.
//  • Não deu para saber: ele pergunta. Só anota, e nada daqui paga.

@Injectable()
export class AutorizacoesBoletoService implements OnModuleInit, FraseDoBoleto {
  private readonly logger = new Logger('MisterAutorizacoes');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly documentos: MisterDocumentosService,
    private readonly uso: AutorizacoesUsoService,
    private readonly modulos: ModuloService,
    private readonly auditoria: AuditoriaService,
  ) {}

  onModuleInit(): void {
    this.documentos.registrarFrase(this);
  }
  ligada(): boolean {
    return misterAutorizacoesLigado();
  }

  /** O documento chega aqui guardado como pergunta. Só esta transação o muda para "sozinho", junto com o lugar no limite. */
  async podeEntrar(b: BoletoConferido, agora = new Date()): Promise<PelaFrase> {
    try {
      const r = await naVezDasAutorizacoes(this.db, b.tenantId, (tx) => this.decidir(tx, b, agora));
      if ('usoId' in r && r.usoId)
        await this.auditoria.registrar(daRotina(b.tenantId, 'mister_autorizacao_usada', { autorizacao: 'boleto', oQue: r.oQue, fato: fatoDo(b.documentoId), uso: r.usoId, assinadaPor: b.colaboradorId }, r.autorizacaoId, r.unidadeId));
      return r.entra ? { entra: true, usoId: r.usoId } : { entra: false, dito: porqueDito(r.porque, r.a) };
    } catch (e) {
      this.logger.warn(`o boleto por foto: não deu para conferir a autorização, e ele pergunta: ${semOsDados(e)}`);
      return { entra: false, dito: null };
    }
  }

  private async decidir(tx: any, b: BoletoConferido, agora: Date): Promise<Decidido> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const todas = await lojasDaEmpresa(tx, b.tenantId);
    const loja = todas.find((l) => l.id === b.unidadeId) ?? (todas.length === 1 ? todas[0] : null);
    const vivas = (await lerAutorizacoes(tx, b.tenantId, todas, agora, { tipo: 'boleto', semFim: true, travar: true })).filter((a) => estaViva(a.situacao));
    const marcar = async (motivo: PorqueDoBoleto | 'sozinho') => {
      const r = await tx.execute(sql`
        update mister_documento set motivo = ${motivo}, atualizado_em = clock_timestamp()
         where id = ${b.documentoId}::uuid and tenant_id = ${b.tenantId}::uuid and situacao = 'confirmar' returning id`);
      if (!r.rows.length) throw new Error('o documento já foi respondido');
    };
    const pergunta = async (porque: PorqueDoBoleto, a: Autorizacao | null = null): Promise<Decidido> => {
      await marcar(porque);
      return { entra: false, porque, a };
    };

    if (!vivas.length) {
      await abrirAsFrases(tx, hojeNa(loja ?? todas[0] ?? { fuso: null }, agora), [b.tenantId]);
      const antes = await comoAntes(tx, b.tenantId, loja ?? todas[0] ?? { fuso: null }, agora);
      if (!antes?.vale) return pergunta('sem_autorizacao');
      await marcar('sozinho');
      return { entra: true, usoId: null };
    }
    // O boleto sem loja é da empresa inteira: só a frase que vale em todas o cobre.
    const a = vivas.find((x) => (loja ? lojasDela(x).some((l) => l.id === loja.id) : lojasDela(x).length === todas.length));
    if (!a) return pergunta('outra_loja', vivas[0]);
    const onde = loja ?? lojasDela(a)[0];
    const hoje = hojeNa(onde, agora);
    const usos = await lerUsos(tx, b.tenantId, [a.raizId], hoje);
    const impede = !!(await oQueImpede(tx, this.modulos, b.tenantId, a, onde, agora)) || esperaResposta(usos) || !!caiPelosUsos(usos.filter((u) => u.autorizacaoId === a.id), hoje);
    const nao = porqueNaoPelaFrase(a, { centavos: b.centavos, encaminhada: b.encaminhada, deQuemAssinou: b.colaboradorId === a.assinadaPor }, quantosUsou(usos, CATALOGO.boleto.por, hoje), impede);
    if (nao) return pergunta(nao, a);

    const usoId = randomUUID();
    const oQue = (b.beneficiario ?? '').replace(/\s+/g, ' ').trim().slice(0, 160) || 'Boleto';
    const r = await tx.execute(sql`
      insert into mister_autorizacao_uso (id, tenant_id, autorizacao_id, raiz_id, tipo, unidade_id, fato, fato_em, dia, o_que, dados, situacao, saiu_em)
      values (${usoId}::uuid, ${b.tenantId}::uuid, ${a.id}::uuid, ${a.raizId}::uuid, 'boleto', ${onde.id}::uuid, ${fatoDo(b.documentoId)}, ${agora.toISOString()}::timestamptz, ${hoje}::date, ${oQue},
              ${JSON.stringify({ documentoId: b.documentoId, centavos: b.centavos, vencimento: b.vencimento })}::jsonb, 'saindo', clock_timestamp())
      on conflict (tenant_id, tipo, fato) do nothing returning id`);
    if (!r.rows.length) return pergunta('autorizacao_parada', a);
    await marcar('sozinho');
    return { entra: true, usoId, autorizacaoId: a.id, unidadeId: onde.id, oQue };
  }

  /** O que o boleto deu. O que não entrou devolve o lugar no limite; quem recebe deixou de conferir, a frase para. Nunca lança. */
  async terminou(tenantId: string, usoId: string, comoFoi: 'entrou' | 'nao_entrou' | 'quem_recebe_mudou', vencimento: string | null): Promise<void> {
    try {
      await this.uso.fechar(tenantId, usoId, comoFoi === 'entrou' ? 'feito' : 'nao_saiu', comoFoi === 'entrou' ? entrouDito(vencimento) : 'Ele não entrou sozinho. Você decide.', null);
      if (comoFoi === 'quem_recebe_mudou') await this.fornecedorMudou(tenantId, usoId);
    } catch (e) {
      // A rotina lê o documento e fecha o uso depois.
      this.logger.warn(`o uso ${usoId} do boleto por foto não fechou agora: ${semOsDados(e)}`);
    }
  }

  /** O CNPJ ou a conta de quem recebe não é mais a do cadastro: daqui para a frente ele pergunta, até a pessoa assinar de novo. */
  private async fornecedorMudou(tenantId: string, usoId: string): Promise<void> {
    const caiu = await naVezDasAutorizacoes(this.db, tenantId, async (tx) => {
      const r = await tx.execute(sql`select autorizacao_id::text as id from mister_autorizacao_uso where id = ${usoId}::uuid and tenant_id = ${tenantId}::uuid`);
      const id = r.rows[0]?.id as string | undefined;
      return id && (await encerrar(tx, id, 'ligacao', { por: null })) ? id : null;
    });
    if (caiu) await this.auditoria.registrar(daRotina(tenantId, 'mister_autorizacao_caiu', { autorizacao: 'boleto', porque: 'ligacao' }, caiu));
  }
}

type Decidido =
  | { entra: true; usoId: null }
  | { entra: true; usoId: string; autorizacaoId: string; unidadeId: string; oQue: string }
  | { entra: false; porque: PorqueDoBoleto; a: Autorizacao | null };
const fatoDo = (documentoId: string): string => `boleto:${documentoId}`;
