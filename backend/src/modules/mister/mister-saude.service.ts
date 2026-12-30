import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { hojeISO } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { lerPerguntaDaSaude } from '../saude-trabalho/ditado-do-acidente';
import { passou } from '../saude-trabalho/saude-na-conversa';
import { SaudePeloMisterService, type Gravado, type NaConversa, type PassarDitado } from '../saude-trabalho/saude-pelo-mister.service';
import { saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { enderecoDoApp } from './link-de-conferencia';
import {
  ACOES_DA_SAUDE, alvoDeAbrir, alvoDeAnotar, alvoDePassar, BOTOES_DA_SAUDE, cabeNaMensagem, DEFINICOES_DA_SAUDE, falhouNaSaude, motivoDaRecusaDaSaude, perguntaDaSaude, preparada, respostaDaSaude,
  semAcessoASaude, TEXTOS_DA_SAUDE_NO_MISTER as T, veASaude, type AcaoDaSaude, type PropostaDaSaude,
} from './mister-acoes-saude';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { MOTIVO_DO_PIN, type MotivoDaFerramenta } from './mister-motivo';
import { botoesDaProposta } from './mister-procedimentos';
import type { MisterPropostasService } from './mister-propostas.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SAÚDE E SEGURANÇA NO MISTER (fase SS4; as regras e as frases em `mister-acoes-saude.ts` e, do lado da área, em `saude-trabalho/saude-na-conversa.ts`).
// `saude_e_seguranca` responde com as contas da tela, e as três ações gravam pelo serviço dela, com as mesmas recusas. Mandar ao contador, anotar o número da
// comunicação e nomear são só na tela, com o PIN.
//
// O que alguém contou de um acidente mora na proposta, em `pessoal`, só enquanto ela espera o toque.

type Loja = { atual: string | null; nome: string };
type Feita = { feita: boolean; texto: string };

/** Achado na hora: o módulo da área é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligada aqui, ou sem o módulo. */
export function servicoDaSaude(moduleRef: ModuleRef | undefined): SaudePeloMisterService | null {
  if (!saudeESegurancaDisponivel()) return null;
  try {
    return moduleRef?.get(SaudePeloMisterService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}
/** A loja de que se fala: a dita ou, sem ela, a da pessoa. O presidente que não disse fica com a empresa inteira. */
export const lojaDaConversa = (e: EscopoDoMister, loja: Loja): string | null => loja.atual ?? (e.nivel === 'presidente' ? null : e.semLoja ? NIL_UUID : (e.presa ?? null));
export const noEndereco = (rota: string): string => `${enderecoDoApp()}${rota}`;

/**
 * A pergunta com os botões, a partir do toque num aviso: a mesma linha que `propor_acao` grava, para que só a última espere resposta. Nulo: ela já foi confirmada e
 * está sendo feita.
 */
export async function perguntarNaSaude(propostas: MisterPropostasService, e: EscopoDoMister, acao: AcaoDaSaude, r: PropostaDaSaude): Promise<{ resposta: Resposta; memoria: string } | null> {
  const { prazoMin, nivel } = DEFINICOES_DA_SAUDE[acao];
  const chave = uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', `${r.alvo}:${r.unidadeId}`);
  const p = await propostas.gravarDaConversa(e.tenantId, r.unidadeId, chave, acao, nivel, { ...r.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, prazoMin);
  return p && { resposta: { texto: perguntaDaSaude(acao, r.resumo, prazoMin), botoes: botoesDaProposta(p.id, BOTOES_DA_SAUDE[acao]) }, memoria: perguntaDaSaude(acao, r.paraAIa, prazoMin) };
}

@Injectable()
export class MisterSaudeService implements OnModuleInit {
  private readonly logger = new Logger('MisterSaude');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly tarefas?: TarefaInstanciaService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarSaudeESeguranca((e, en, loja) => this.consulta(e, en, loja));
  }

  // ─── A consulta ────────────────────────────────────────────────────────────

  /** `saude_e_seguranca`: o que a tela desta pessoa mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = servicoDaSaude(this.moduleRef);
    if (!area) return recusa(T.indisponivel);
    const q = lerPerguntaDaSaude(en);
    // O canal não é dado de ninguém: não espera o PIN nem depende do perfil de quem pergunta.
    if (q.assunto !== 'canal') {
      if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
      if (!veASaude(e)) return semAcessoASaude();
    }
    try {
      return comOEndereco(await area.consultar(aPessoa(e), lojaDaConversa(e, loja), q));
    } catch (err) {
      this.logger.error(`a saúde e segurança não foi lida (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  /** A conferência do que foi ditado, sem gravar nada. `falas`: o que a pessoa disse nesta conversa, de onde o nome tem de vir (V132). */
  async preparar(e: EscopoDoMister, acao: AcaoDaSaude, en: Record<string, unknown>, loja: Loja, falas: readonly string[]): Promise<PropostaDaSaude | { erro: string; motivo?: MotivoDaFerramenta }> {
    const area = servicoDaSaude(this.moduleRef);
    if (!area) return { erro: T.indisponivel };
    if (e.pinPendente) return { erro: T.pedeOPin, motivo: MOTIVO_DO_PIN };
    try {
      const p = await this.oQueVaiFazer(area, e, acao, en, loja, falas);
      return 'erro' in p || cabeNaMensagem(acao, p.resumo) ? p : { erro: T.comprido };
    } catch (err) {
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei };
    }
  }

  private async oQueVaiFazer(area: SaudePeloMisterService, e: EscopoDoMister, acao: AcaoDaSaude, en: Record<string, unknown>, loja: Loja, falas: readonly string[]): Promise<PropostaDaSaude | { erro: string }> {
    const [u, unidade] = [aPessoa(e), lojaDaConversa(e, loja)];
    if (acao === 'passar_tarefa_da_maquina') {
      const r = await area.prepararPassar(u, unidade, en.tarefaDaMaquina);
      return 'erro' in r ? r : preparada(acao, r, alvoDePassar(r.ditado));
    }
    if (acao === 'acidente_anotar') {
      const r = await area.prepararAnotar(u, unidade, en.acidente, falas);
      return 'erro' in r ? r : preparada(acao, r, alvoDeAnotar(r.ditado));
    }
    const r = await area.prepararAbrir(u, unidade, en.acidente, falas);
    return 'erro' in r ? r : preparada(acao, r, alvoDeAbrir(r.ditado));
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any; respondidaEm?: unknown }, e: EscopoDoMister): Promise<Feita> {
    const nao = (texto: string): Feita => ({ feita: false, texto });
    const area = servicoDaSaude(this.moduleRef);
    if (!area) return nao(T.desligado);
    const { lojaId, pessoal } = p.parametros ?? {};
    if (!pessoal?.ditado || !lojaId) return nao(T.venceu);
    const acao = p.procedimento as AcaoDaSaude;
    let caso: string | null = null;
    try {
      if (acao === 'passar_tarefa_da_maquina') return await this.passar(area, e, lojaId, pessoal.ditado);
      const feito = await this.naFicha(area, p, acao, aPessoa(e), lojaId, pessoal.ditado);
      caso = feito.caso;
      return { feita: true, texto: feito.texto };
    } catch (err) {
      if (err instanceof HttpException) {
        const r = err.getResponse() as any;
        return nao(motivoDaRecusaDaSaude(typeof r === 'string' ? { message: r } : r));
      }
      this.logger.error(`a proposta ${p.id} (${acao}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(falhouNaSaude(acao));
    } finally {
      await this.esquecer(p.id, caso);
    }
  }

  private naFicha(area: SaudePeloMisterService, p: { id: string; respondidaEm?: unknown }, acao: AcaoDaSaude, u: AuthUser, lojaId: string, ditado: any): Promise<Gravado> {
    if (acao === 'acidente_anotar') return area.anotar(u, lojaId, ditado, noEndereco);
    // Cada toque é um pedido: a proposta igual, de outra hora, é a mesma linha.
    const chave = uuidDeChave('mister:saude:', p.id, ':', p.respondidaEm ? new Date(p.respondidaEm as any).toISOString() : hojeISO());
    return area.abrir(u, lojaId, ditado, chave, noEndereco);
  }

  /** Pela porta de Tarefas, com a mesma trilha da tela. Diz que passou só depois de ler a tarefa de novo. */
  private async passar(area: SaudePeloMisterService, e: EscopoDoMister, lojaId: string, d: PassarDitado): Promise<Feita> {
    if (!this.tarefas) return { feita: false, texto: T.desligado };
    const t = await area.conferirTarefa(aPessoa(e), lojaId, d);
    await this.tarefas.editar(e.tenantId, d.tarefa, { colaboradorResolvidoId: d.para.id }, e.nivel);
    await this.auditoria
      ?.registrar({
        tenantId: e.tenantId, atorId: e.colaboradorId, atorPerfil: e.nivel, tipo: 'checklist', acao: 'editou_tarefa', entidadeTipo: 'tarefa_instancia', entidadeId: d.tarefa,
        detalhe: { titulo: t.titulo }, origem: 'whatsapp',
      } as any)
      .catch((err: unknown) => this.logger.warn(`a trilha da tarefa ${d.tarefa} não foi gravada (${codigoDoErro(err)})`));
    const [r] = linhas(await this.db.execute(sql`select colaborador_resolvido_id::text as dono from tarefa_instancia where id = ${d.tarefa}::uuid and tenant_id = ${e.tenantId}::uuid`));
    return r?.dono === d.para.id ? { feita: true, texto: passou(t, d.para.nome) } : { feita: false, texto: `a tarefa não ficou com ${d.para.nome}. Confira em Tarefas.` };
  }

  // ─── O que a pessoa contou não fica ────────────────────────────────────────

  /** Respondida, a proposta não precisa mais dele. Fica só de qual ficha se falou, para a foto que pode vir em seguida. Se falhar, a faxina tira. */
  private async esquecer(id: string, caso: string | null): Promise<void> {
    try {
      await this.db.execute(sql`update mister_proposta set parametros = (parametros - 'pessoal') || ${JSON.stringify(caso ? { casoId: caso } : {})}::jsonb where id = ${id}::uuid`);
    } catch (err) {
      this.logger.warn(`o que foi ditado na proposta ${id} ainda não saiu dela (${codigoDoErro(err)})`);
    }
  }

  // ONDE RODA: só na nuvem (as propostas do Mister são só da nuvem).
  @Cron('53 * * * *')
  async faxina(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.limpar();
    } catch (err) {
      if (!semTabela(err)) this.logger.error(`a faxina do que foi ditado de um acidente falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
    }
  }

  /** O "Agora não", a que venceu sem resposta e a trocada por outra: ninguém passa por `executar`. `soDaEmpresa` é só dos testes. */
  async limpar(soDaEmpresa?: string): Promise<number> {
    const r = linhas(
      await this.db.execute(sql`
        update mister_proposta set parametros = parametros - 'pessoal'
         where procedimento in (${sql.join(ACOES_DA_SAUDE.map((a) => sql`${a}`), sql`, `)}) and parametros ? 'pessoal' ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and (situacao in ('vencida', 'recusada', 'nao_deu', 'feita') or vence_em < clock_timestamp() - interval '1 hour')
        returning id`),
    );
    return r.length;
  }
}

/** O link da parte da tela que responde à pergunta sai no fim da resposta. */
const comOEndereco = (r: NaConversa): ResultadoDaFerramenta => ({
  ...respostaDaSaude(r), ...(r.rota ? { abrir: [{ rotulo: r.rota.startsWith('/config/') ? 'Configurações › Saúde e segurança' : 'Saúde e segurança', url: noEndereco(r.rota) }] } : {}),
});
