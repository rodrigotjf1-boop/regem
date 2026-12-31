import { BadGatewayException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import type { LugarPublico } from '../../common/resposta-publica';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { jeitoDoAtendente, perfisDaEmpresa } from '../cardapio/perfis-do-atendente';
import { FalhaDaIa, IaEmpresaService } from '../ia/ia-empresa.service';
import { conflito, exigirDisponivel, exigirQuePublique, instante, linhas, oErro } from './avaliacoes.comum';
import type { Lida } from './avaliacoes.leitura';
import { AvaliacoesService } from './avaliacoes.service';
import { porQue } from './motivo-da-nota';
import { lerAjuste, type Tom } from './problemas/limite';
import { pedidoDaResposta, RECURSO_DA_RESPOSTA, SAIDA_DA_RESPOSTA, TENTATIVAS_AO_TODO, textoDaIa, textoSemComentario, TEXTOS_POR_DIA } from './proposta';
import { conferirAntesDePublicar } from './quem-nao-aparece';

const MODELO = 'claude-haiku-5-5';
const PRAZO_MS = 25_000;
/** Quem tomou a vez há menos que isto ainda pode estar escrevendo. */
const ESPERA_MS = 60_000;

/** Escreveu; a IA falhou ou o texto não passou na conferência; ou não era a vez (alguém escreve agora, ou o dia já deu). */
export type DaProposta = 'escrita' | 'nao_deu' | 'sem_vez';

/**
 * O TEXTO PRONTO PARA A PESSOA LER (RC2): a rotina escreve antes, e a tela pede quando ele não está ali. Quem fala de saúde, de menor com bebida ou
 * dos próprios dados não ganha texto pronto. O que a IA escreveu e não passa na conferência é jogado fora: a pessoa nunca vê uma
 * proposta que não poderia publicar.
 */
@Injectable()
export class PropostaDaRespostaService {
  private readonly log = new Logger('AvaliacoesComResposta');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB, private readonly ia: IaEmpresaService, private readonly avaliacoes: AvaliacoesService) {}

  /** "Escrever para mim": a pessoa pede, e a gaveta volta com o texto. */
  async pedir(u: AuthUser, unidade: string | null, id: string) {
    exigirDisponivel();
    exigirQuePublique(u);
    const a = await this.avaliacoes.uma(u, unidade, id);
    if (a.sit !== 'responder' || a.proposta) return this.avaliacoes.detalhe(u, unidade, id);
    if (a.delicada) throw conflito('Este assunto não ganha resposta pronta. Cuide primeiro do caso.', 'ASSUNTO_DELICADO');
    if (a.texto && !(await this.ia.temAcesso(u.tenantId))) throw new ServiceUnavailableException({ message: 'A empresa ainda não tem IA ligada. Escreva a resposta aqui mesmo.', code: 'IA_SEM_ACESSO' });
    const foi = await this.escrever(u.tenantId, a, { teto: TEXTOS_POR_DIA.tela, tentativas: TENTATIVAS_AO_TODO, agora: Date.now() });
    if (foi === 'sem_vez') throw conflito('Já estou escrevendo esta, ou os textos de hoje acabaram. Escreva a resposta aqui mesmo, ou volte daqui a pouco.', 'ESCREVENDO');
    if (foi === 'nao_deu') throw new BadGatewayException({ message: 'Não consegui escrever agora. Escreva a resposta aqui mesmo, ou tente de novo daqui a pouco.', code: 'IA_FORA' });
    return this.avaliacoes.detalhe(u, unidade, id);
  }

  async escrever(tenantId: string, a: Lida, o: { teto: number; tentativas: number; agora: number }): Promise<DaProposta> {
    const alvo = { ...a, lugar: a.lugar as LugarPublico };
    // A vez, a tentativa e o teto do dia na mesma instrução, antes de gastar (V98 e V129).
    const [vez] = linhas(await this.db.execute(sql`
      update avaliacao_externa a set proposta_vez = ${instante(o.agora)}, proposta_tentativas = a.proposta_tentativas + 1
       where a.id = ${a.id}::uuid and a.tenant_id = ${tenantId}::uuid and a.proposta is null and a.no_lugar = 'aberta' and a.proposta_tentativas < ${o.tentativas}
         and (a.proposta_vez is null or a.proposta_vez <= ${instante(o.agora - ESPERA_MS)})
         and (select coalesce(sum(d.proposta_tentativas), 0) from avaliacao_externa d where d.tenant_id = a.tenant_id and d.proposta_vez >= ${instanteDe(hojeISO())}) < ${o.teto}
      returning a.id`));
    if (!vez) return 'sem_vez';
    const { tom } = await lerAjuste(this.db, tenantId);
    const texto = a.texto ? await this.daIa(tenantId, alvo, tom) : textoSemComentario(a.nota, tom);
    if (!texto) return 'nao_deu';
    const conferida = await conferirAntesDePublicar(this.db, tenantId, alvo, texto);
    if (!conferida.ok) {
      // Só o motivo: o texto que a IA escreveu pode ter justamente o nome ou o telefone que o fez cair.
      this.log.warn(`o texto da IA não passou na conferência (${conferida.motivo}) e foi jogado fora`);
      return 'nao_deu';
    }
    // O cliente mudou o que escreveu enquanto a IA lia: este texto responderia ao anterior.
    const [posta] = linhas(await this.db.execute(sql`
      update avaliacao_externa set proposta = ${texto}, proposta_em = ${instante(o.agora)}
       where id = ${a.id}::uuid and tenant_id = ${tenantId}::uuid and proposta is null and no_lugar = 'aberta' and texto is not distinct from ${a.texto} and nota is not distinct from ${a.nota}::numeric
      returning id`));
    return posta ? 'escrita' : 'sem_vez';
  }

  private async daIa(tenantId: string, a: Lida & { lugar: LugarPublico }, tom: Tom): Promise<string | null> {
    const perfis = await perfisDaEmpresa(this.db, tenantId);
    // O jeito que a loja escolheu para falar em público; sem um, o do WhatsApp.
    const jeito = jeitoDoAtendente(perfis, 'comentarios', true) || jeitoDoAtendente(perfis, 'whatsapp', true);
    const { system, mensagem } = pedidoDaResposta({ lugar: a.lugar, nota: a.nota, texto: a.texto!, motivo: a.motivo, porQue: a.passos ? porQue(a.motivo, a.passos) : '' }, jeito, tom);
    try {
      const r = await this.ia.pedir(tenantId, {
        recurso: RECURSO_DA_RESPOSTA, unidadeId: a.lojaId, modelo: MODELO, ...SAIDA_DA_RESPOSTA, prazoMs: PRAZO_MS, system, messages: [{ role: 'user', content: mensagem }],
      });
      // O texto cortado no meio não serve: ele iria ao ar pela metade.
      return r.recusou || r.parou === 'max_tokens' ? null : textoDaIa(r.texto) || null;
    } catch (e) {
      this.log.warn(`a IA não escreveu a resposta: ${e instanceof FalhaDaIa ? e.motivo : oErro(e)}`);
      return null;
    }
  }
}
