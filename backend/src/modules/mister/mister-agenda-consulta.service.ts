import { Injectable, OnModuleInit } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { horaNoFuso } from '../../common/data';
import { avisosEmVigor } from '../agenda-obrigacoes/ajustes-da-agenda';
import { BaseDaAgenda } from '../agenda-obrigacoes/base-da-agenda.service';
import { CaixaDaAgendaService } from '../agenda-obrigacoes/caixa-da-agenda.service';
import { PerguntaAoContadorService } from '../agenda-obrigacoes/pergunta-ao-contador.service';
import {
  aDaPergunta, aPerguntaPronta, contatoMudou, eDoGerente, lerConsultaDaAgenda, ofertaDoLembrete, perguntaSoNaTela, qualDelas, recusaDaAgenda, sobreAsObrigacoes, sobreOCaixa, sobreODecimo,
  type ConsultaDaAgenda,
} from './mister-agenda-consulta';
import { usuarioDaTela } from './mister-contas.service';
import { MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { comMotivo, motivoDaTela, MOTIVO_DO_PIN } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';

// AS PERGUNTAS DA AGENDA DE IMPOSTOS (fase O3): `consultar_agenda` lê pelos mesmos serviços da tela, como a pessoa, e `mister-agenda-consulta.ts`
// diz o que volta à IA. Só lê: a pergunta ao contador e o lembrete do 13º saem no toque da pessoa, pelos botões que o `MisterAgendaService`
// já trata. Com `AGENDA_OBRIGACOES` desligada, tudo recusa.

type Loja = { atual: string | null; nome: string };
type Onde = { loja: string; lidoAs: string };
const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });

export const TEXTOS_DA_CONSULTA_DA_AGENDA = {
  desligada: 'A agenda de impostos e obrigações está desligada agora.',
  pedeOPin: 'A agenda de impostos espera o PIN desta pessoa.',
} as const;

@Injectable()
export class MisterAgendaConsultaService implements OnModuleInit {
  constructor(
    private readonly ferramentas: MisterFerramentasService,
    private readonly numero: MisterNumeroService,
    private readonly base: BaseDaAgenda,
    private readonly caixa: CaixaDaAgendaService,
    private readonly perguntas: PerguntaAoContadorService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarAgenda((e, en, loja) => this.consulta(e, en, loja));
  }

  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    if (!agendaObrigacoesLigada()) return recusa(TEXTOS_DA_CONSULTA_DA_AGENDA.desligada);
    if (e.pinPendente) return comMotivo(TEXTOS_DA_CONSULTA_DA_AGENDA.pedeOPin, MOTIVO_DO_PIN);
    const q = lerConsultaDaAgenda(en);
    if ('erro' in q) return recusa(q.erro);
    const user = usuarioDaTela(e);
    const onde: Onde = { loja: loja.nome, lidoAs: horaNoFuso(new Date()) };
    try {
      return e.nivel === 'presidente' ? await this.aoPresidente(e, user, q, loja, onde) : await this.aoGerente(user, q, loja, onde);
    } catch (err) {
      // A recusa da tela é dita como ela é; o erro de verdade sobe, e quem chamou registra e diz que não leu.
      const frase = motivoDaTela(err);
      if (frase === null) throw err;
      return recusa(frase);
    }
  }

  private async aoPresidente(e: EscopoDoMister, user: AuthUser, q: ConsultaDaAgenda, loja: Loja, onde: Onde): Promise<ResultadoDaFerramenta> {
    if (q.assunto === 'caixa') return { ok: true, dados: sobreOCaixa(await this.caixa.caixa(user), onde) };
    if (q.assunto === 'decimo') return this.oDecimo(e, user, loja, onde);
    const v = await this.base.vista(user, loja.atual);
    if (q.assunto === 'obrigacoes') return { ok: true, dados: sobreAsObrigacoes(v, q, onde) };

    const qual = aDaPergunta(v.obrigacoes, q, v.hoje);
    if ('quais' in qual) return { ok: true, dados: qualDelas(qual.quais, onde, v.hoje) };
    if (!(await this.comBotoes(e))) return perguntaSoNaTela(qual.uma);
    const pronta = await this.perguntas.preparar(user, null, qual.uma.id);
    return pronta.contato === 'mudou' ? contatoMudou() : aPerguntaPronta(pronta, e.tenantId, onde);
  }

  private async oDecimo(e: EscopoDoMister, user: AuthUser, loja: Loja, onde: Onde): Promise<ResultadoDaFerramenta> {
    const d = await this.caixa.decimoTerceiro(user, loja.atual);
    const ligado = avisosEmVigor((await this.base.vista(user, null)).ajuste.avisos).decimo === true;
    const oferece = !ligado && d.conta !== null && (await this.comBotoes(e));
    return {
      ok: true, dados: sobreODecimo(d, onde, ligado ? 'ligado' : oferece ? 'com_botoes' : 'pela_tela'), ...(oferece ? { mensagens: [ofertaDoLembrete(e.tenantId)] } : {}),
    };
  }

  /** AO-15: o salário, o 13º e a taxa da loja dele. Quem não abre o Financeiro não lê nem isso. */
  private async aoGerente(user: AuthUser, q: ConsultaDaAgenda, loja: Loja, onde: Onde): Promise<ResultadoDaFerramenta> {
    if (!podeAcessar(user.permissoes, 'financeiro')) return recusaDaAgenda(q, null);
    const v = await this.base.vista(user, loja.atual);
    return eDoGerente(q) ? { ok: true, dados: sobreAsObrigacoes(v, q, onde) } : recusaDaAgenda(q, v);
  }

  /** Pela conexão por QR Code não há botão; na conversa da tela, há sempre. */
  private async comBotoes(e: EscopoDoMister): Promise<boolean> {
    return !!e.naTela || !(await this.numero.semJanela());
  }
}
