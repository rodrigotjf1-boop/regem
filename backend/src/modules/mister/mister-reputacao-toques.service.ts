import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { horaNoFuso } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { AvaliacoesPeloMisterService, PedidoDaReputacao } from '../avaliacoes-resposta/pelo-mister/avaliacoes-pelo-mister.service';
import { botaoDeAvisar, BOTOES_DO_AVISO, type BotaoDoCaso } from '../avaliacoes-resposta/pelo-mister/avisos-da-reputacao';
import { textoLimpo } from '../avaliacoes-resposta/pelo-mister/na-conversa';
import { ReputacaoParaAvisarService } from '../avaliacoes-resposta/pelo-mister/reputacao-para-avisar.service';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import { BOTOES_DA_REPUTACAO, DEFINICOES_DA_REPUTACAO, motivoDaRecusaDaReputacao, perguntaDaReputacao, TEXTOS_DA_REPUTACAO_NO_MISTER, type AcaoDaReputacao } from './mister-acoes-reputacao';
import {
  ehAvisoDaReputacao, idDoBotaoDaReputacao, lerBotaoDaReputacao, ofertasDaReputacao, ondeDaReputacao, PREFIXO_DA_REPUTACAO, reputacaoPodeIrA, rotaDaReputacao, saiuDaReputacao,
} from './mister-avisos-reputacao';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { botoesDaProposta } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';
import { gravarPedidoDaReputacao, MisterReputacaoService, servicoDaReputacao } from './mister-reputacao.service';
import { noEndereco } from './mister-saude.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DAS AVALIAÇÕES E DE QUEM TEVE PROBLEMA (fase RC5; os avisos em `mister-avisos-reputacao.ts`, os pedidos em `mister-acoes-reputacao.ts`). Valem
// também em Mister › Para você.
//
//  • A pessoa é conferida AGORA: o perfil, a loja, a permissão da tela, e se o aviso continua aberto e ainda oferece aquilo.
//  • Publicar e mandar com o brinde viram o link do PIN, e a página mostra o texto inteiro. "Só a desculpa" manda no toque o que a mensagem mostrou, e nada além dela.
//  • "Mudar o texto" espera a pessoa escrever, e o que ela escrever volta para conferir.

export const TEXTOS_DO_TOQUE_DA_REPUTACAO = {
  naoESeu: 'Este aviso não é mais para você: o seu perfil não abre essa parte do Regem.',
  ver: (onde: string): string => `Está em ${onde}.`,
  mudar: 'Escreva aqui como você quer, do seu jeito. Eu mostro o texto antes, e ele só é publicado com o seu PIN.',
  semPin: 'Para isto, falta o seu PIN de aprovação. Crie em Mister › Pessoas e toque de novo.',
  mudou: 'O texto mudou desde a minha mensagem. Agora está assim:',
  andando: 'Isto já está sendo feito. O resultado chega aqui.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const T = TEXTOS_DO_TOQUE_DA_REPUTACAO;

interface Aviso {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  tipo: string;
  situacao: string;
  dados: any;
}
type Guardar = NonNullable<Parameters<MisterNumeroService['enviar']>[2]>;
/** Quem tocou, com o acesso de agora. */
type Toque = { a: Aviso; e: EscopoDoMister; quem: QuemTocou; s: AvaliacoesPeloMisterService; guardar: Guardar };

@Injectable()
export class MisterReputacaoToquesService implements OnModuleInit {
  private readonly logger = new Logger('MisterReputacaoToques');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly reputacao: MisterReputacaoService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DA_REPUTACAO, (id, quem) => this.tocou(id, quem));
  }

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDaReputacao(botaoId);
    const a = b && quem.vinculos.length ? await this.oAviso(b.aviso, quem.vinculos.map((v) => v.tenantId)) : null;
    if (!b || !a || !ehAvisoDaReputacao(a.tipo)) return false;
    try {
      const s = servicoDaReputacao(this.moduleRef);
      if (!s) return await this.dizer(quem, { texto: TEXTOS_DA_REPUTACAO_NO_MISTER.indisponivel });
      const e = await this.ferramentas.escopoDaTela(a.tenantId, quem.vinculos.find((v) => v.tenantId === a.tenantId)!.colaboradorId);
      if (!e || !eDela(a, e)) return await this.dizer(quem, { texto: T.naoESeu });
      return await this.fazer(b.acao, { a, e, quem, s, guardar: { tenantId: e.tenantId, unidadeId: a.unidadeId, colaboradorId: e.colaboradorId, tipo: 'resposta' } });
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        const r = err.getResponse() as any;
        return this.dizer(quem, { texto: `Não deu: ${motivoDaRecusaDaReputacao(typeof r === 'string' ? { message: r } : r)}` });
      }
      this.logger.error(`o botão ${b.acao} das avaliações não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem, { texto: T.falhou });
    }
  }

  private async fazer(acao: BotaoDoCaso, t: Toque): Promise<true> {
    const { a, e, quem, s, guardar } = t;
    const d = a.dados ?? {};
    // Abrir a tela vale sempre, também depois que o aviso fechou.
    if (acao === 'ver' || acao === 'respostas') return this.dizer(quem, { texto: T.ver(ondeDaReputacao(d)), link: { titulo: 'Abrir no Regem', url: noEndereco(rotaDaReputacao(d)) } });
    // O aviso fechou, ou o que ele oferecia mudou desde a mensagem. "Avisar" vem da pergunta da ideia: vale enquanto ela valer.
    const oferece = acao === 'avisar' ? 'ideia' : acao;
    if (a.situacao !== 'aberto' || !ofertasDaReputacao(d).some((o) => o.acao === oferece) || !(await this.aindaPede(a))) return this.dizer(quem, { texto: saiuDaReputacao(d) });

    // Estes dois não mudam nada nem mostram valor: não esperam o PIN da sessão.
    if (acao === 'mudar') return this.dizer(quem, { texto: T.mudar }, guardar);
    if (acao === 'ideia') return this.aIdeia(t);
    // No WhatsApp, espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;

    if (acao === 'avisar' || acao === 'agora_nao') return this.decidir(t, acao === 'avisar' ? 'avisada' : 'agora_nao');
    if (acao === 'nao_mandar') return this.dizer(quem, { texto: await s.naoMandar(aPessoa(e), a.unidadeId, String(d.id)) }, guardar);
    if (acao === 'publicar') return this.pedir('resposta_publicar', t, { faz: 'publicar', qual: String(d.id), texto: '' });
    const comBrinde = acao === 'mandar';
    return this.pedir(comBrinde ? 'desculpa_com_brinde' : 'desculpa_sem_brinde', t, { faz: 'desculpa', qual: String(d.id), texto: '', comBrinde, brinde: '' });
  }

  /** Entre a volta dos avisos e o toque, alguém pode ter resolvido pela tela, ou pelo celular do lado. */
  private async aindaPede(a: Aviso): Promise<boolean> {
    return (await this.moduleRef!.get(ReputacaoParaAvisarService, { strict: false }).aindaPedem(a.tenantId, [a.dados ?? {}]))[0];
  }

  // ─── O motivo que se repete ────────────────────────────────────────────────

  private async aIdeia({ a, e, quem, s, guardar }: Toque): Promise<true> {
    const m = await s.oMotivo(aPessoa(e), a.dados.lojaDoMotivo ?? null, String(a.dados.motivo));
    if (m?.estado !== 'pede') return this.dizer(quem, { texto: saiuDaReputacao(a.dados) });
    const botoes = [{ id: idDoBotaoDaReputacao('avisar', a.id), titulo: botaoDeAvisar(m.avisar) }, { id: idDoBotaoDaReputacao('agora_nao', a.id), titulo: BOTOES_DO_AVISO.agora_nao }];
    return this.dizer(quem, { texto: [m.podeSer, `A ideia: ${m.ideia.charAt(0).toLowerCase()}${m.ideia.slice(1)}`, m.comoSaber].join('\n'), botoes }, guardar);
  }
  private async decidir({ a, e, quem, s, guardar }: Toque, decisao: 'avisada' | 'agora_nao'): Promise<true> {
    const lojaId = a.dados.lojaDoMotivo ?? null;
    const m = await s.oMotivo(aPessoa(e), lojaId, String(a.dados.motivo));
    if (!m) return this.dizer(quem, { texto: saiuDaReputacao(a.dados) });
    const r = await s.fazer(aPessoa(e), { faz: 'motivo', motivo: m.motivo, lojaId, decisao, avisar: m.avisar }, a.id);
    return this.dizer(quem, { texto: r.texto }, guardar);
  }

  // ─── A resposta e a desculpa ───────────────────────────────────────────────

  /** O link do PIN; ou, com um toque, o que a mensagem mostrou, pela proposta que guarda o texto. */
  private async pedir(acao: AcaoDaReputacao, { a, e, quem, guardar }: Toque, pedido: PedidoDaReputacao): Promise<true> {
    const p = await this.reputacao.doPedido(e, acao, a.unidadeId, pedido);
    if ('erro' in p) {
      const semPin = p.motivo?.motivo === 'falta_dado';
      return this.dizer(quem, semPin ? { texto: T.semPin } : { texto: p.erro, ...(p.rota ? { link: { titulo: 'Abrir no Regem', url: noEndereco(p.rota) } } : {}) });
    }
    const g = await gravarPedidoDaReputacao(this.propostas, e, acao, p);
    if (!g) return this.dizer(quem, { texto: T.andando });
    if (DEFINICOES_DA_REPUTACAO[acao].nivel === 'pin') {
      await this.propostas.enviarLink(g.id, e.colaboradorId, quem.telefone, TEXTOS_DAS_ACOES.linkDaAcao(p.resumo, horaNoFuso(new Date(g.venceEm))));
      return true;
    }
    const botoes = botoesDaProposta(g.id, BOTOES_DA_REPUTACAO[acao]);
    // V125: na tela vale o que o aviso diz agora; na mensagem, o que ela dizia quando saiu.
    const mostrado = quem.wamid ? a.dados.mostrou : a.dados.texto;
    if (typeof mostrado === 'string' && p.parametros.texto === textoLimpo(mostrado)) return (await this.propostas.responder(botoes[0].id, quem)) || this.dizer(quem, { texto: T.falhou });
    return this.dizer(quem, { texto: `${T.mudou}\n\n${perguntaDaReputacao(acao, p.resumo, DEFINICOES_DA_REPUTACAO[acao].prazoMin)}`, botoes }, guardar);
  }

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async oAviso(id: string, empresas: readonly string[]): Promise<Aviso | null> {
    try {
      const [a] = linhas(await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, situacao, dados from mister_aviso
         where id = ${id}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`)) as Aviso[];
      return a ?? null;
    } catch (err) {
      if (semTabela(err)) return null;
      throw err;
    }
  }

  private async dizer(quem: QuemTocou, resposta: Resposta, guardar?: Guardar): Promise<true> {
    try {
      await this.numero.enviar(quem.telefone, resposta, guardar);
    } catch (err) {
      this.logger.warn(`a resposta do botão das avaliações não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

/** A mesma régua da entrega, com o perfil e a loja de agora. */
const eDela = (a: Aviso, e: EscopoDoMister): boolean =>
  reputacaoPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa, permissoes: e.permissoes }) && (!a.unidadeId || e.lojas.some((l) => l.id === a.unidadeId));
