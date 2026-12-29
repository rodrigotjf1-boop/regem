import { HttpException, Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { dataNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { linhas, listaPg } from '../manutencao/manutencao.comum';
import { aFraseDaRecusa, ManutencaoPeloMisterService } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { textoDoToque, TEXTOS_DA_MANUTENCAO_NO_MISTER } from './mister-acoes-manutencao';
import { manutencaoPodeIrA, TEXTOS_DA_MANUTENCAO_NOS_AVISOS as T, TIPOS_DA_MANUTENCAO_NA_NUVEM } from './mister-avisos-manutencao-nuvem';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService } from './mister-ferramentas.service';
import { pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { cuidaDaManutencao } from './mister-manutencao.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import { type AcaoDaManutencao, lerToque, oQueOToqueGrava, perguntaDaCopia, PREFIXO_DA_MANUTENCAO } from './mister-toques-da-manutencao';

// O TOQUE NOS AVISOS DA MANUTENÇÃO NA NUVEM (fase M4): a resposta de uma palavra, do WhatsApp ou de "Para você". O que cada botão quer dizer está em
// `mister-toques-da-manutencao.ts`; quem grava é o serviço da tela.
//
//  • A mensagem pode ter dias: a pessoa, a permissão e a loja se conferem de novo a cada toque.
//  • Vale também no aviso que já fechou: quem toca na manhã seguinte ainda responde sobre ontem. Se não couber mais, quem diz é o serviço da tela.
//  • Respondido, o aviso fecha para todos, calado, e não volta.

type Vinculo = QuemTocou['vinculos'][number];
type Tocado = { id: string; tenantId: string; lojaId: string | null; tipo: string; dados: Record<string, unknown> };

@Injectable()
export class MisterManutencaoAvisosService implements OnModuleInit {
  private readonly logger = new Logger('MisterManutencaoAvisos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly entrada: MisterEntradaService,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada.registrarBotao(PREFIXO_DA_MANUTENCAO, (botaoId, quem) => this.tocou(botaoId, quem));
  }

  /** Achada na hora: o módulo da área é só da nuvem e não entra no do Mister (ERR-321). */
  private area(): ManutencaoPeloMisterService | null {
    try {
      return this.moduleRef?.get(ManutencaoPeloMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  async tocou(botaoId: string, quem: QuemTocou, agora = Date.now()): Promise<boolean> {
    const toque = lerToque(botaoId);
    const a = toque && (await this.oAviso(toque.avisoId, quem));
    const v = quem.vinculos.find((x) => x.tenantId === a?.tenantId);
    if (!toque || !a || !v) return false;
    const { telefone } = quem;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    const ehDele = e && cuidaDaManutencao(e) && e.lojas.some((l) => l.id === a.lojaId) && manutencaoPodeIrA(a, { nivel: e.nivel, veValores: e.verValores });
    if (!e || !ehDele || !a.lojaId) return this.dizer(telefone, { texto: T.naoESeu });
    const area = this.area();
    if (!area) return this.dizer(telefone, { texto: TEXTOS_DA_MANUTENCAO_NO_MISTER.indisponivel });
    const pergunta = toque.acao === 'vieram' ? perguntaDaCopia(a, dataNoFuso(new Date(agora))) : null;
    const resposta = pergunta ? null : oQueOToqueGrava(toque.acao, a);
    if (!pergunta && !resposta) return this.dizer(telefone, { texto: T.saiu });
    try {
      // No WhatsApp, o que grava espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
      if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, telefone))) return true;
      // Fica guardada: quem responder a esta mensagem dizendo outro dia chega à conversa com ela.
      if (!resposta) return await this.dizer(telefone, pergunta!, { tenantId: a.tenantId, unidadeId: a.lojaId, colaboradorId: v.colaboradorId, tipo: 'resposta' });
      const chave = uuidDeChave('mister:manutencao:aviso:', a.id, ':', quem.wamid ?? randomUUID());
      const feito = await area.peloAviso(aPessoa(e), a.lojaId, resposta, chave, agora);
      await this.fechar(a, v, toque.acao);
      return await this.dizer(telefone, { texto: textoDoToque(feito) });
    } catch (err) {
      if (err instanceof HttpException) return this.dizer(telefone, { texto: aFraseDaRecusa(err) });
      this.logger.error(`o botão "${toque.acao}" do aviso ${a.id} não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(telefone, { texto: T.falhou });
    }
  }

  /** Aberto ou não. Só os destes três tipos, e só das empresas de quem tocou. */
  private async oAviso(id: string, quem: QuemTocou): Promise<Tocado | null> {
    const [a] = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "lojaId", tipo, coalesce(dados, '{}'::jsonb) as dados
          from mister_aviso
         where id = ${id}::uuid and tenant_id = any(${listaPg(quem.vinculos.map((v) => v.tenantId))}::uuid[])
           and tipo in (${sql.join(TIPOS_DA_MANUTENCAO_NA_NUVEM.map((t) => sql`${t}`), sql`, `)})`),
    );
    return (a as Tocado | undefined) ?? null;
  }

  /** A resposta já está gravada: se isto falhar, a volta seguinte fecha o aviso. */
  private async fechar(a: Tocado, v: Vinculo, resposta: AcaoDaManutencao): Promise<void> {
    try {
      await this.db.execute(sql`
        update mister_aviso
           set situacao = 'resolvido', resolvido_em = clock_timestamp(),
               dados = coalesce(dados, '{}'::jsonb) || ${JSON.stringify({ resposta, respondidoPor: v.colaboradorId })}::jsonb || jsonb_build_object('respondidoEm', clock_timestamp())
         where id = ${a.id}::uuid and tenant_id = ${a.tenantId}::uuid and situacao = 'aberto'`);
    } catch (err) {
      this.logger.warn(`o aviso ${a.id} foi respondido e continua aberto até a volta seguinte (${codigoDoErro(err)})`);
    }
  }

  private async dizer(telefone: string, m: Parameters<MisterNumeroService['enviar']>[1], guardar?: Parameters<MisterNumeroService['enviar']>[2]): Promise<true> {
    try {
      await this.numero.enviar(telefone, m, guardar);
    } catch (err) {
      this.logger.warn(`a resposta do botão da manutenção não saiu (${codigoDoErro(err)})`);
    }
    return true;
  }
}
