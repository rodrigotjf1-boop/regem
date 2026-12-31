import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import type { LugarPublico } from '../../common/resposta-publica';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AvaliacaoIfoodService } from '../atendimento/avaliacao-ifood.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { repetiuChave } from '../contas-a-pagar/contas.comum';
import { registrarAvaliacao } from '../integracoes/ifood/ifood-avaliacao';
import { AvaliacaoPinService, exigirPeloMister, jaConferido } from './avaliacao-pin.service';
import type { MotivoDoEnvio } from './avaliacoes-de-fora';
import { conflito, exigirDisponivel, exigirQuePublique, instante, linhas, naTrilha, oErro, pedidoUsado, quemFaz, recusar } from './avaliacoes.comum';
import type { Lida } from './avaliacoes.leitura';
import { AvaliacoesService } from './avaliacoes.service';
import { GoogleLigacaoService } from './google/google-ligacao.service';
import { GoogleRecusou, type MotivoDoGoogle } from './google/google-perfil';
import { conferirAntesDePublicar } from './quem-nao-aparece';

export interface ParaPublicar {
  /** O id do toque: repetido pela rede, devolve o que o primeiro fez. */
  pedido: string;
  versao: number;
  texto: string;
  pin: string;
}
/** O que o lugar disse da resposta. Só `confirmada` conta como respondida. */
type OQueHouve = { foi: 'confirmada'; em?: string | null } | { foi: 'conferindo' } | { foi: 'recusada'; motivo: MotivoDoEnvio };

const DO_GOOGLE: Readonly<Record<Exclude<MotivoDoGoogle, 'incerta'>, MotivoDoEnvio>> = { esperando: 'acesso', acesso: 'acesso', fora: 'fora', texto: 'texto', sumiu: 'fechada' };
/** O pedido saiu e o caminho caiu antes da resposta: pode ter entrado. */
const SEM_RESPOSTA_DO_CAMINHO = [408, 504];
const doIfood = (status: number): OQueHouve => {
  if (SEM_RESPOSTA_DO_CAMINHO.includes(status)) return { foi: 'conferindo' };
  if ([404, 409, 422].includes(status)) return { foi: 'recusada', motivo: 'fechada' };
  if (status === 401 || status === 403) return { foi: 'recusada', motivo: 'acesso' };
  return { foi: 'recusada', motivo: status === 400 ? 'texto' : 'fora' };
};

/**
 * PUBLICAR A RESPOSTA (RC2; mig 647). A ordem é sempre esta: quem pode, a repetição do mesmo toque, a versão que a pessoa leu, o texto, o PIN, a
 * vez reservada no banco, a chamada ao lugar (nunca de dentro de uma transação) e o que ele disse. "Respondida" só com a confirmação dele; a
 * que não saiu guarda o texto e o porquê, e volta para a pessoa.
 */
@Injectable()
export class RespostaDaAvaliacaoService {
  private readonly log = new Logger('AvaliacoesComResposta');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly avaliacoes: AvaliacoesService,
    private readonly pin: AvaliacaoPinService,
    private readonly ifood: AvaliacaoIfoodService,
    private readonly google: GoogleLigacaoService,
  ) {}

  /** O que a tela diz embaixo do texto enquanto a pessoa escreve. */
  async conferir(u: AuthUser, unidade: string | null, id: string, texto: string) {
    exigirDisponivel();
    exigirQuePublique(u);
    const a = await this.avaliacoes.uma(u, unidade, id);
    if (a.lugar === 'regem') throw conflito('A nota do cardápio é particular: não há resposta para publicar.', 'NAO_ESPERA_RESPOSTA');
    return conferirAntesDePublicar(this.db, u.tenantId, { ...a, lugar: a.lugar }, texto);
  }

  async publicar(u: AuthUser, unidade: string | null, id: string, d: ParaPublicar) {
    return this.publicarCom(u, unidade, id, d, () => this.pin.conferir(u, 'publicar', d.pin));
  }

  /** A resposta que a pessoa autorizou na página do Mister, com o PIN conferido lá. Passa por tudo o que a da tela passa. */
  async publicarAutorizada(u: AuthUser, unidade: string | null, id: string, d: Omit<ParaPublicar, 'pin'>) {
    exigirPeloMister(u);
    return this.publicarCom(u, unidade, id, d, jaConferido);
  }

  private async publicarCom(u: AuthUser, unidade: string | null, id: string, d: Omit<ParaPublicar, 'pin'>, conferirOPin: () => Promise<void>) {
    exigirDisponivel();
    exigirQuePublique(u);
    const texto = d.texto.trim();
    const a = await this.avaliacoes.uma(u, unidade, id);
    if (await this.jaFoi(u.tenantId, id, d.pedido, texto)) return this.avaliacoes.detalhe(u, unidade, id);
    if (a.versao !== d.versao) throw await this.avaliacoes.mudou(u, unidade, id);
    if (a.sit !== 'responder' || a.lugar === 'regem')
      throw conflito('Esta avaliação não está esperando resposta.', 'NAO_ESPERA_RESPOSTA', { avaliacao: await this.avaliacoes.detalhe(u, unidade, id) });
    const lugar: LugarPublico = a.lugar;
    const conferida = await conferirAntesDePublicar(this.db, u.tenantId, { ...a, lugar }, texto);
    if (!conferida.ok) recusar(conferida.diz, 'TEXTO_RECUSADO', 400, { motivo: conferida.motivo });
    await conferirOPin();

    if (!(await this.reservar(u, id, { ...d, texto }))) {
      // O mesmo toque duas vezes ao mesmo tempo: o outro chegou antes. Ou a avaliação mudou enquanto o PIN era conferido.
      if (await this.jaFoi(u.tenantId, id, d.pedido, texto)) return this.avaliacoes.detalhe(u, unidade, id);
      throw await this.avaliacoes.mudou(u, unidade, id);
    }
    const r = await this.mandar(u, { ...a, lugar }, texto);
    await this.gravar(u, a, d.pedido, texto, r);
    return this.avaliacoes.detalhe(u, unidade, id);
  }

  /** Este toque já passou por aqui? O mesmo, com outro texto ou outra avaliação, é engano de quem chamou. */
  private async jaFoi(tenantId: string, id: string, pedido: string, texto: string): Promise<boolean> {
    const [l] = linhas(await this.db.execute(sql`
      select id::text as id, envio_texto as texto from avaliacao_externa where tenant_id = ${tenantId}::uuid and envio_pedido = ${pedido}::uuid`));
    if (!l) return false;
    if (l.id !== id || l.texto !== texto) throw pedidoUsado();
    return true;
  }

  /** A vez de publicar: com ela tomada, ninguém mais manda a mesma resposta, nem de outro computador. */
  private async reservar(u: AuthUser, id: string, d: Omit<ParaPublicar, 'pin'>): Promise<boolean> {
    const quem = quemFaz(u);
    try {
      const [l] = linhas(await this.db.execute(sql`
        update avaliacao_externa
           set envio_pedido = ${d.pedido}::uuid, envio_situacao = 'mandando', envio_texto = ${d.texto}, envio_motivo = null, envio_em = ${instante(Date.now())},
               envio_por = ${quem.id}::uuid, envio_por_nome = ${quem.nome}, versao = versao + 1
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and versao = ${d.versao} and no_lugar = 'aberta' and dispensada_em is null
           and (envio_situacao is null or envio_situacao = 'recusada')
        returning id`));
      return !!l;
    } catch (e) {
      if (repetiuChave(e, 'uq_avaliacao_externa_envio')) throw pedidoUsado();
      throw e;
    }
  }

  /** Só a recusa que o LUGAR disse é recusa. O que se perdeu no caminho fica conferindo, e a leitura seguinte dele decide. */
  private async mandar(u: AuthUser, a: Lida & { lugar: LugarPublico }, texto: string): Promise<OQueHouve> {
    try {
      if (a.lugar === 'google') {
        const r = await this.google.responder(u.tenantId, a.lojaId!, a.externoId!, texto);
        return r.situacao === 'confirmada' ? { foi: 'confirmada', em: r.em } : r.situacao === 'conferindo' ? { foi: 'conferindo' } : { foi: 'recusada', motivo: 'politica' };
      }
      const r = await this.ifood.responderPelaLista(u, await this.casoDaAvaliacao(u.tenantId, a), texto);
      return r.ok ? { foi: 'confirmada' } : doIfood(r.status);
    } catch (e) {
      if (e instanceof GoogleRecusou && e.motivo !== 'incerta') return { foi: 'recusada', motivo: DO_GOOGLE[e.motivo] };
      this.log.warn(`uma resposta ao ${a.lugar} foi mandada e ficou sem confirmação: ${oErro(e)}`);
      return { foi: 'conferindo' };
    }
  }

  /** A resposta do iFood sai pelo caso da Central. A rotina abre um para cada avaliação que se responde; se ele não existir mais, nasce aqui. */
  private async casoDaAvaliacao(tenantId: string, a: Lida): Promise<string> {
    if (a.casoId) return a.casoId;
    await registrarAvaliacao(this.db, () => undefined, { tenantId, unidadeId: a.lojaId }, {
      id: a.externoId!, nota: a.nota, comentario: a.texto, cliente: null, criadaEm: new Date(a.emMs).toISOString(), status: 'NOT_REPLIED', respondida: false, pedidoExterno: null,
      pedidoNumero: a.pedido, perguntas: [],
    });
    const [c] = linhas(await this.db.execute(sql`
      select id::text as id from atendimento_chamado where tenant_id = ${tenantId}::uuid and canal = 'ifood' and externo_id = ${`avaliacao:${a.externoId}`}`));
    return c.id;
  }

  private async gravar(u: AuthUser, a: Lida, pedido: string, texto: string, r: OQueHouve): Promise<void> {
    // A leitura do lugar pode ter visto a resposta antes daqui: o que ela gravou vale.
    const destaVez = sql`id = ${a.id}::uuid and tenant_id = ${u.tenantId}::uuid and envio_pedido = ${pedido}::uuid and envio_situacao in ('mandando', 'conferindo')`;
    if (r.foi === 'confirmada') {
      const em = Date.parse(r.em ?? '');
      await this.db.execute(sql`
        update avaliacao_externa
           set no_lugar = 'respondida', resposta = envio_texto, respondida_em = ${instante(Number.isFinite(em) ? em : Date.now())}, respondida_por = envio_por,
               respondida_por_nome = envio_por_nome, envio_situacao = null, versao = versao + 1
         where ${destaVez}`);
    } else {
      await this.db.execute(sql`
        update avaliacao_externa set envio_situacao = ${r.foi}, envio_motivo = ${r.foi === 'recusada' ? r.motivo : null}, versao = versao + 1 where ${destaVez}`);
    }
    await naTrilha(
      this.auditoria, u, r.foi === 'confirmada' ? 'publicada' : r.foi === 'conferindo' ? 'mandada' : 'nao_saiu',
      { lugar: a.lugar, nota: a.nota, letras: Array.from(texto).length, ...(r.foi === 'recusada' ? { motivo: r.motivo } : {}) },
      { unidadeId: a.lojaId, tipo: 'avaliacao_externa', id: a.id },
    );
  }
}
