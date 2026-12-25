import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { perfilPadrao } from '../../auth/permissoes';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AGENTE_DAS_FOTOS, AGENTE_MISTER } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { pilhaSemOsDados, semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { ModuloService } from '../modulo/modulo.service';
import { CaixaDoPresidenteService, ESPERA_DAS_PAGINAS_S, TENTATIVAS_DE_LER, TENTATIVA_VENCE_S } from '../vencimentos/leitor/caixa.service';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import { enderecoDoApp } from './link-de-conferencia';
import { PRAZO_DO_PAPEL_LIDO_MIN } from './mister-acoes-vencimentos';
import { contaPelaConexao } from './mister-avisos-contas';
import type { QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import {
  SEM_CONTA,
  SEM_ID,
  TEXTOS_DO_PAPEL as T,
  botaoDeDescartarMesmo,
  botoesDaCaixa,
  botoesDoPreco,
  cartaoNaMemoria,
  comALeitura,
  mensagemDaCaixa,
  papelDaCaixa,
  resumoDoPapelLido,
  soOMotivo,
  type PapelNaConversa,
  type VisaoDoPapel,
} from './mister-leitor';
import { MisterLeitorService, pessoaDoLeitor, type BotaoDoPapel } from './mister-leitor.service';
import { motivoDaTela } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import type { Resposta } from './mister.regras';
import { presidenteRecebe } from './presidente-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAPEL QUE ESPERA NA CAIXA DO PRESIDENTE (leitor de documentos, fase LD3; LD-5). O gerente manda, e um minuto depois o presidente
// recebe o papel já lido. Aqui moram as três partes que não são da conversa de quem mandou:
//
//  • A rotina que lê sozinha o que chegou, com a chave de IA da empresa: só quando algum presidente recebe o aviso, um papel de cada loja
//    por vez e até três tentativas. O papel comprido não é lido: volta com o preço, e quem paga decide.
//  • A mensagem do aviso (`papel_mandado`), montada na hora do envio, com o acesso de agora de quem recebe.
//  • Os toques nos botões dela. "Guardar" só guarda a leitura que a mensagem mostrou (V125), pelo mesmo caminho da tela.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const semTabela = (e: any): boolean => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
/** Quantas leituras ao mesmo tempo neste processo. Cada uma leva até um minuto e meio. */
const LEITURAS_AO_MESMO_TEMPO = 6;

/** Quem lê é o Mister, não uma pessoa: na trilha fica o nome, sem o id de ninguém. */
const comoMister = (tenantId: string): AuthUser & { porOnde: 'whatsapp' } => ({
  tenantId,
  colaboradorId: 'mister',
  categoria: 'presidente',
  unidadeId: null,
  nome: 'Mister',
  permissoes: perfilPadrao('presidente').permissoes,
  porOnde: 'whatsapp',
});

/** Por que a mensagem não traz o cartão. */
const semCartao = (lida: Record<string, any> | null): string => {
  if (lida?.situacao === 'ja_guardado') return String(lida.frase);
  if (typeof lida?.motivo === 'string') return soOMotivo(lida.motivo);
  return lida?.situacao === 'nao_e_papel' ? T.naoEPapel : 'Este papel ainda não foi lido.';
};

export interface AvisoDoPapel {
  titulo: string;
  dados?: any;
}

/** O papel da caixa como está agora: o que se leu dele, com a conta refeita, ou por que não há o que mostrar. */
export interface PapelDaCaixa {
  /** Que papel é, de que loja e quem mandou: o que se sabe mesmo sem `p`. */
  base: PapelNaConversa;
  /** O papel lido, com o preço de ler ou o aviso do suspeito. `null` = vale o `motivo`. */
  p: PapelNaConversa | null;
  v: VisaoDoPapel;
  hoje: string;
  motivo: string | null;
  /** A da leitura mostrada: mudou, o "Guardar" daquela mensagem não guarda. */
  versao: string;
}

@Injectable()
export class MisterLeitorCaixaService implements OnModuleInit {
  private readonly logger = new Logger('MisterLeitorCaixa');
  /** As leituras que estão rodando, pela loja. */
  readonly emCurso = new Map<string, Promise<void>>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly conversa: MisterLeitorService,
    @Optional() private readonly leitor?: LeitorService,
    @Optional() private readonly caixa?: CaixaDoPresidenteService,
    @Optional() private readonly modulos?: ModuloService,
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  onModuleInit(): void {
    this.conversa.registrarCaixa((b, quem) => this.tocou(b, quem));
  }

  private ligado(): boolean {
    return this.conversa.ligado() && !!this.leitor && !!this.caixa;
  }

  // ───────────────────────────── ler sozinho o que chegou ─────────────────────────────

  // ONDE RODA: só na nuvem (a caixa do presidente, a IA da empresa e o número do Mister são só da nuvem).
  @Cron(CronExpression.EVERY_MINUTE)
  async rotina(): Promise<void> {
    if (ehServidorLocal() || !this.ligado()) return;
    try {
      await this.lerOsQueEsperam();
    } catch (e) {
      if (!semTabela(e)) this.logger.error(`a leitura da caixa do presidente não andou — ${semOsDados(e)}`, pilhaSemOsDados(e));
    }
  }

  /**
   * Começa a ler o papel mais antigo de cada loja. A leitura segue em segundo plano: uma loja com muitos papéis, ou uma leitura demorada,
   * não segura as outras. `soDaEmpresa` é só dos testes. Devolve quantas começaram.
   */
  async lerOsQueEsperam(soDaEmpresa?: string): Promise<number> {
    if (!this.ligado()) return 0;
    const daVez = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId"
          from (select distinct on (m.unidade_id) m.id, m.tenant_id, m.unidade_id, m.criado_em
                  from vencimento_mandado m
                  join empresa emp on emp.id = m.tenant_id and emp.deleted_at is null
                  join unidade u on u.id = m.unidade_id and u.tenant_id = m.tenant_id and u.deleted_at is null
                 where m.situacao = 'esperando' and m.lido_em is null and m.tentativas < ${TENTATIVAS_DE_LER}
                   and (m.lendo_em is null or m.lendo_em < clock_timestamp() - make_interval(secs => ${TENTATIVA_VENCE_S}))
                   and m.criado_em < clock_timestamp() - make_interval(secs => ${ESPERA_DAS_PAGINAS_S})
                   -- Sem ninguém com o WhatsApp ligado não há aviso: o papel espera a tela, sem gastar.
                   and exists (select 1 from mister_vinculo g where g.tenant_id = m.tenant_id and g.ligado_em is not null and g.pausado_em is null)
                   ${soDaEmpresa ? sql`and m.tenant_id = ${soDaEmpresa}::uuid` : sql``}
                 order by m.unidade_id, m.criado_em, m.id) x
         order by criado_em, id`),
    ) as { id: string; tenantId: string; unidadeId: string }[];
    let comecaram = 0;
    for (const m of daVez) {
      if (this.emCurso.size >= LEITURAS_AO_MESMO_TEMPO) break;
      if (this.emCurso.has(m.unidadeId) || !(await this.podeLer(m))) continue;
      const tarefa = this.ler(m)
        .catch((e) => this.logger.error(`o papel ${m.id} da caixa não foi lido — ${semOsDados(e)}`, pilhaSemOsDados(e)))
        .finally(() => this.emCurso.delete(m.unidadeId));
      this.emCurso.set(m.unidadeId, tarefa);
      comecaram++;
    }
    return comecaram;
  }

  /** Ler gasta da IA da empresa: só quando o aviso vai mesmo a um presidente, e com o Mister e o leitor de fotos andando. */
  private async podeLer(m: { tenantId: string; unidadeId: string }): Promise<boolean> {
    if (!(await presidenteRecebe(this.db, this.modulos, m.tenantId, m.unidadeId, 'papel_mandado'))) return false;
    return !(await this.agentes?.parado(AGENTE_MISTER, m)) && !(await this.agentes?.parado(AGENTE_DAS_FOTOS, m));
  }

  private async ler(m: { id: string; tenantId: string; unidadeId: string }): Promise<void> {
    const id = await this.caixa!.juntarAsPaginas(m.tenantId, m.id);
    const tentativa = id ? await this.caixa!.pegarAVez(m.tenantId, id) : null;
    if (!id || !tentativa) return;
    const user = comoMister(m.tenantId);
    let motivo: string | null = null;
    try {
      const lida = await this.leitor!.lerMandado(user, m.unidadeId, id, {});
      if (lida.situacao !== 'sem_leitura') return;
      motivo = lida.motivo;
    } catch (e) {
      motivo = motivoDaTela(e);
      if (!motivo) this.logger.warn(`o papel ${id} da caixa não foi lido (tentativa ${tentativa}) — ${semOsDados(e)}`);
    }
    if (tentativa < TENTATIVAS_DE_LER) return;
    // Não deu nas três vezes: o presidente fica sabendo que o papel espera, e por quê.
    const espera = await this.caixa!.ver(user, [m.unidadeId], id);
    if (espera && !espera.leitura) await this.caixa!.anotarLeitura(user, espera, { situacao: 'sem_leitura', motivo: motivo ?? 'Não consegui ler este papel.' });
  }

  // ───────────────────────────── a mensagem do aviso ─────────────────────────────

  /**
   * O papel como esta pessoa pode vê-lo agora, com os botões, e o que fica na memória da conversa no lugar dele. `abertura` = o lembrete,
   * no lugar de quem mandou. `null` = o papel já saiu da caixa, ou esta pessoa não o vê mais.
   */
  async mensagem(quem: { tenantId: string; colaboradorId: string; telefone: string }, a: AvisoDoPapel, abertura: string | null = null): Promise<{ resposta: Resposta; memoria: string } | null> {
    const id = a.dados?.mandadoId;
    if (typeof id !== 'string' || !this.ligado()) return null;
    const e = await this.ferramentas.escopo(quem.tenantId, quem.colaboradorId, quem.telefone);
    return e?.nivel === 'presidente' ? this.montar(e, id, a.titulo, abertura) : null;
  }

  /**
   * O mesmo cartão, quando a pessoa pede o papel de novo na conversa. Sem o endereço da caixa no texto: quem manda a resposta o põe à
   * parte. Só para o presidente, que é de quem é a caixa.
   */
  mensagemDe(e: EscopoDoMister, id: string): Promise<{ resposta: Resposta; memoria: string } | null> {
    return this.montar(e, id, 'Mostrei de novo um papel que espera na caixa do presidente.', null, null);
  }

  /** O papel que espera, com o que se leu dele. `null` = já saiu da caixa. Não gasta da IA. */
  async papel(e: EscopoDoMister, id: string): Promise<PapelDaCaixa | null> {
    const user = pessoaDoLeitor(e);
    const achado = await this.leitor!.mandadoLido(user, id);
    if (!achado) return null;
    const base = papelDaCaixa(achado.papel, achado.loja);
    const p = achado.lida && comALeitura(base, achado.lida as any);
    const pronto = { base, p: null, v: SEM_CONTA, hoje: achado.loja.hoje, motivo: null, versao: achado.papel.versao ?? '' };
    if (!p) return { ...pronto, motivo: semCartao(achado.lida) };
    if (p.fase !== 'lido') return { ...pronto, p };
    const c = await this.conversa.conferido(user, e, p);
    return 'resposta' in c ? { ...pronto, base: p, motivo: c.resposta.texto } : { ...pronto, base: c.p, p: c.p, v: c.v, hoje: c.hoje };
  }

  private async montar(
    e: EscopoDoMister,
    id: string,
    titulo: string,
    abertura: string | null,
    verEm: string | null = `${enderecoDoApp()}/vencimentos?caixa=1`,
  ): Promise<{ resposta: Resposta; memoria: string } | null> {
    const a = await this.papel(e, id);
    if (!a) return null;
    const { base, p, v, hoje, motivo, versao } = a;
    const texto = mensagemDaCaixa(p ?? base, v, hoje, this.conversa.limpar(e), { abertura, verEm, motivo });
    const { texto: dito, botoes } = contaPelaConexao(texto, botoesDaCaixa(id, p, v.mandar?.para ?? null, versao), !e.naTela && (await this.numero.semJanela()));
    return { resposta: { texto: dito, ...(botoes.length ? { botoes } : {}) }, memoria: p ? cartaoNaMemoria(resumoDoPapelLido(p, v.datas)) : titulo };
  }

  // ───────────────────────────── os toques ─────────────────────────────

  /** O toque num botão do aviso. `false` = não é de nenhuma empresa deste telefone. */
  async tocou(b: BotaoDoPapel, quem: QuemTocou): Promise<boolean> {
    if (!this.caixa || !quem.vinculos.length) return false;
    const [m] = linhas(
      await this.db.execute(sql`
        select m.tenant_id::text as "tenantId" from vencimento_mandado m
         where m.id = ${b.id}::uuid and m.tenant_id in (${sql.join(
           quem.vinculos.map((v) => sql`${v.tenantId}::uuid`),
           sql`, `,
         )})`),
    );
    const v = quem.vinculos.find((x) => x.tenantId === m?.tenantId);
    if (!v) return false;
    try {
      await this.fazer(b, quem, v);
    } catch (err) {
      await this.conversa.recusar(quem.telefone, err);
    }
    return true;
  }

  private async fazer(b: BotaoDoPapel, quem: QuemTocou, v: { tenantId: string; colaboradorId: string }): Promise<void> {
    const falar = (texto: string): Promise<void> => this.conversa.falar(quem.telefone, texto);
    if (!this.ligado()) return falar(T.desligado);
    const e = await this.conversa.escopoDoToque(quem, v.tenantId, v.colaboradorId);
    if (!e || e.semLoja || e.nivel !== 'presidente') return falar(T.semAcesso);
    const user = pessoaDoLeitor(e);
    const achado = await this.leitor!.mandadoLido(user, b.id);
    if (!achado) return falar(T.saiuDaCaixa);
    if (b.acao === 'cdescartar') {
      await this.numero.enviar(quem.telefone, { texto: T.descartarMesmo, botoes: botaoDeDescartarMesmo(b.id) });
      return;
    }
    // Guardar, ler, tirar da caixa e o texto do papel: com o PIN da conversa vencido, esperam por ele.
    if (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone)) return;
    if (b.acao === 'cdescartarsim') {
      await this.leitor!.descartarMandado(user, achado.loja.id, b.id);
      return falar(T.descartado);
    }
    const p: PapelNaConversa | null = achado.lida && comALeitura(papelDaCaixa(achado.papel, achado.loja), achado.lida as any);
    switch (b.acao) {
      case 'cguardar':
        if ((p?.fase !== 'lido' && p?.fase !== 'suspeito') || achado.papel.versao !== b.resto) return falar(T.mudou);
        return this.conversa.guardarDaCaixa(e, quem, p);
      case 'ctexto': {
        if (p?.fase !== 'lido') return falar(T.mudou);
        const c = await this.conversa.conferido(user, e, p);
        return 'resposta' in c ? this.conversa.mandar(e, quem.telefone, c) : this.conversa.mandarOTexto(e, quem.telefone, c.v.mandar);
      }
      case 'cler': {
        // Outra pessoa já leu, na tela ou na conversa: vai o cartão, sem gastar de novo.
        if (p?.fase !== 'preco') {
          const m = await this.montar(e, b.id, '', null);
          return m ? void (await this.numero.enviar(quem.telefone, m.resposta, m.memoria ? { tenantId: e.tenantId, unidadeId: achado.loja.id, colaboradorId: e.colaboradorId, tipo: 'resposta', texto: m.memoria } : undefined)) : falar(T.saiuDaCaixa);
        }
        const id = await this.conversa.gravar(e, p, botoesDoPreco(SEM_ID, p), resumoDoPapelLido(p));
        return id ? this.conversa.lerDepois(e, quem.telefone, id, p, p.aLer) : falar(T.guardando);
      }
    }
  }

  // ───────────────────────────── a faxina ─────────────────────────────

  // ONDE RODA: só na nuvem (as propostas do Mister são só da nuvem).
  @Cron('23 * * * *')
  async faxina(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.limpar();
    } catch (e) {
      if (!semTabela(e)) this.logger.error(`a faxina dos papéis em conversa falhou — ${semOsDados(e)}`, pilhaSemOsDados(e));
    }
  }

  /**
   * O que se leu de um papel não mora na proposta: sai quando ela deixa de valer e, esquecida, quando passa o prazo dela. Roda também com o
   * leitor desligado, para nada ficar para trás. `soDaEmpresa` é só dos testes.
   */
  async limpar(soDaEmpresa?: string): Promise<number> {
    const r = linhas(
      await this.db.execute(sql`
        update mister_proposta set parametros = parametros - 'lido' - 'botoes'
         where procedimento = 'guardar_papel' and parametros ? 'lido' ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and (situacao in ('vencida', 'nao_deu', 'feita') or criada_em < clock_timestamp() - make_interval(mins => ${PRAZO_DO_PAPEL_LIDO_MIN}::int))
        returning id`),
    );
    return r.length;
  }
}
