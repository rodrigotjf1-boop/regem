import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO, horaNoFuso, somarDias } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { deFora } from '../governo/governo.textos';
import { AplicativosParaAvisarService } from '../lojas-nos-aplicativos/aplicativos-para-avisar.service';
import type { AplicativosPeloMisterService } from '../lojas-nos-aplicativos/aplicativos-pelo-mister.service';
import type { OQueAnotar, OQueArrumar, Pronto, SemPronto } from '../lojas-nos-aplicativos/na-conversa';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import {
  BOTOES_DOS_APLICATIVOS, DEFINICOES_DOS_APLICATIVOS, motivoDaRecusaDosAplicativos, perguntaDosAplicativos, TEXTOS_DOS_APLICATIVOS_NO_MISTER, type AcaoDosAplicativos,
} from './mister-acoes-aplicativos';
import { gravarPedidoDosAplicativos, MisterAplicativosService, servicoDosAplicativos } from './mister-aplicativos.service';
import {
  aplicativoPodeIrA, ehAvisoDosAplicativos, idDoBotao, lerBotaoDosAplicativos, ofertasDoAviso, ondeDosAplicativos, PREFIXO_DOS_APLICATIVOS, rotaDosAplicativos, ROTA_DOS_CANCELAMENTOS,
  saiuDosAplicativos, type AcaoDoBotaoDosAplicativos,
} from './mister-avisos-aplicativos';
import { fraseDaVolta } from './mister-avisos-fiscal';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { botoesDaProposta } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';
import { noEndereco } from './mister-saude.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DAS LOJAS NOS APLICATIVOS (fase AP5; os avisos em `mister-avisos-aplicativos.ts`, os pedidos em `mister-acoes-aplicativos.ts`). Valem também em
// Mister › Para você.
//
//  • A pessoa é conferida AGORA: o perfil, a loja, a permissão da tela, e se o aviso continua aberto e ainda oferece aquilo.
//  • O toque faz só o que a mensagem mostrou. Se de lá para cá entrou outro aplicativo na conta, a pergunta volta com tudo à vista.
//  • Preço e foto viram o link do PIN. "Feito" só com a resposta do aplicativo: quem espera por ela é a proposta.

export const TEXTOS_DO_TOQUE_DOS_APLICATIVOS = {
  naoESeu: 'Este aviso não é mais para você: o seu perfil não abre essa parte do Regem.',
  ver: (onde: string): string => `Está em ${onde}.`,
  porQuantoTempo: 'Certo, é de propósito. Paro de avisar por quanto tempo?',
  quantosTem: 'Então fica à venda. Quantos ainda tem? Escreva aqui, e eu acerto o estoque para a conta bater.',
  passos: (nome: string, passos: readonly string[]): string => `${nome}. Como fazer, no Portal:\n${passos.map((p, i) => `${i + 1}. ${p}`).join('\n')}`,
  semPassos: (onde: string): string => `Não achei o passo a passo agora. Ele está em ${onde}.`,
  semPin: 'Para isto, falta o seu PIN de aprovação. Crie em Mister › Pessoas e toque de novo.',
  andando: 'Isto já está sendo feito. O resultado chega aqui.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const T = TEXTOS_DO_TOQUE_DOS_APLICATIVOS;

/** O que cada botão pede ao aplicativo, ao Regem ou ao que já foi contestado. */
const ARRUMA: readonly AcaoDoBotaoDosAplicativos[] = ['abrir', 'pausar', 'religar', 'tirar_da_tv'];
const ACERTA: readonly AcaoDoBotaoDosAplicativos[] = ['acertar_preco', 'por_foto'];
const ESCOLHE: Partial<Record<AcaoDoBotaoDosAplicativos, OQueArrumar>> = {
  hoje_nao_abre: 'hoje_nao_abre', deixar_pausado: 'deixar_pausado', ja_mudei: 'ja_mudei', sempre: 'de_proposito', trinta_dias: 'de_proposito_30_dias',
};
const ANOTA: Partial<Record<AcaoDoBotaoDosAplicativos, OQueAnotar>> = { contestei: 'contestei', aceitou: 'aceitou', nao_aceitou: 'nao_aceitou', voltou: 'voltou' };
/** Estes dois vêm da pergunta do "É de propósito": valem enquanto ele valer. */
const DA_PERGUNTA: readonly AcaoDoBotaoDosAplicativos[] = ['sempre', 'trinta_dias'];
/** Daqui a quantos dias se pergunta de novo o que o aplicativo ainda não respondeu. */
const PERGUNTA_DE_NOVO = { dias: 3, hhmm: '09:30' } as const;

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
type Toque = { a: Aviso; e: EscopoDoMister; quem: QuemTocou; s: AplicativosPeloMisterService; guardar: Guardar };

@Injectable()
export class MisterAplicativosToquesService implements OnModuleInit {
  private readonly logger = new Logger('MisterAplicativosToques');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly aplicativos: MisterAplicativosService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DOS_APLICATIVOS, (id, quem) => this.tocou(id, quem));
  }

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDosAplicativos(botaoId);
    const a = b && quem.vinculos.length ? await this.oAviso(b.aviso, quem.vinculos.map((v) => v.tenantId)) : null;
    if (!b || !a || !ehAvisoDosAplicativos(a.tipo)) return false;
    try {
      const s = servicoDosAplicativos(this.moduleRef);
      if (!s) return await this.dizer(quem, { texto: TEXTOS_DOS_APLICATIVOS_NO_MISTER.indisponivel });
      const e = await this.ferramentas.escopoDaTela(a.tenantId, quem.vinculos.find((v) => v.tenantId === a.tenantId)!.colaboradorId);
      if (!e || !eDela(a, e)) return await this.dizer(quem, { texto: T.naoESeu });
      return await this.fazer(b.acao, { a, e, quem, s, guardar: { tenantId: e.tenantId, unidadeId: a.unidadeId, colaboradorId: e.colaboradorId, tipo: 'resposta' } });
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        const r = err.getResponse() as any;
        return this.dizer(quem, { texto: `Não deu: ${motivoDaRecusaDosAplicativos(typeof r === 'string' ? { message: r } : r)}` });
      }
      this.logger.error(`o botão ${b.acao} das lojas nos aplicativos não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem, { texto: T.falhou });
    }
  }

  private async fazer(acao: AcaoDoBotaoDosAplicativos, t: Toque): Promise<true> {
    const { a, e, quem, s, guardar } = t;
    const d = a.dados ?? {};
    // Abrir a tela vale sempre, também depois que o aviso fechou.
    if (acao === 'ver') return this.dizer(quem, { texto: T.ver(ondeDosAplicativos(d)), link: { titulo: 'Abrir no Regem', url: noEndereco(rotaDosAplicativos(d)) } });
    // O aviso fechou, ou o que ele oferecia mudou desde a mensagem.
    const oferece = DA_PERGUNTA.includes(acao) ? 'de_proposito' : acao;
    if (a.situacao !== 'aberto' || !ofertasDoAviso(d).some((o) => o.acao === oferece) || !(await this.aindaPede(a))) return this.dizer(quem, { texto: saiuDosAplicativos(d) });

    // Estes não mudam nada nem mostram valor: não esperam o PIN da sessão.
    if (acao === 'ver_pedido') return this.dizer(quem, { texto: T.ver(ondeDosAplicativos(d)), link: { titulo: 'Abrir o pedido', url: noEndereco(`${ROTA_DOS_CANCELAMENTOS}?pedido=${d.primeiro?.id}`) } });
    if (acao === 'copiar_passos') return this.osPassos(t);
    if (acao === 'ainda_nao') return this.maisTarde(t);
    if (acao === 'ver_estoque') return this.dizer(quem, { texto: T.quantosTem }, guardar);
    if (acao === 'de_proposito')
      return this.dizer(quem, { texto: T.porQuantoTempo, botoes: [{ id: idDoBotao('sempre', a.id), titulo: 'Para sempre' }, { id: idDoBotao('trinta_dias', a.id), titulo: 'Só por 30 dias' }] }, guardar);
    // No WhatsApp, espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;

    const ids = textos(d.ids);
    if (ARRUMA.includes(acao)) return this.pedir('aplicativo_arrumar', t, () => s.pelosAchados(aPessoa(e), a.unidadeId, ids, 'arrumar'));
    if (ACERTA.includes(acao)) return this.pedir('aplicativo_acertar', t, () => s.pelosAchados(aPessoa(e), a.unidadeId, ids, 'acertar'));
    if (ESCOLHE[acao]) return this.jaFaz(t, await s.pelosAchados(aPessoa(e), a.unidadeId, ids, ESCOLHE[acao]!));
    return this.jaFaz(t, await s.peloPedido(aPessoa(e), a.unidadeId, d.de === 'pergunta' ? String(d.pergunta?.id) : textos(d.pedidos)[0], ANOTA[acao]!));
  }

  /** Entre a volta dos avisos e o toque, alguém pode ter resolvido pela tela, ou pelo celular do lado. */
  private async aindaPede(a: Aviso): Promise<boolean> {
    return (await this.moduleRef!.get(AplicativosParaAvisarService, { strict: false }).aindaPedem(a.tenantId, [a.dados ?? {}]))[0];
  }

  /** O link do PIN; ou, com um toque, o que a mensagem mostrou, pela proposta que espera a resposta do aplicativo. */
  private async pedir(acao: AcaoDosAplicativos, { a, e, quem, guardar }: Toque, pegar: () => Promise<Pronto | SemPronto>): Promise<true> {
    const p = await this.aplicativos.doPedido(e, acao, pegar);
    if ('erro' in p) {
      const semPin = p.motivo?.motivo === 'falta_dado';
      return this.dizer(quem, semPin ? { texto: T.semPin } : { texto: p.erro, ...(p.rota ? { link: { titulo: 'Abrir no Regem', url: noEndereco(p.rota) } } : {}) });
    }
    const g = await gravarPedidoDosAplicativos(this.propostas, e, acao, p);
    if (!g) return this.dizer(quem, { texto: T.andando });
    if (acao === 'aplicativo_acertar') {
      await this.propostas.enviarLink(g.id, e.colaboradorId, quem.telefone, TEXTOS_DAS_ACOES.linkDaAcao(p.resumo, horaNoFuso(new Date(g.venceEm))));
      return true;
    }
    const botoes = botoesDaProposta(g.id, BOTOES_DOS_APLICATIVOS[acao]);
    // V125: na tela vale o que o aviso diz agora; na mensagem, o que ela dizia quando saiu.
    const mostrados = textos(quem.wamid ? a.dados.mostrou : a.dados.ids);
    const pedidos = 'ids' in p.parametros.ditado ? p.parametros.ditado.ids : [];
    if (pedidos.length && pedidos.every((id) => mostrados.includes(id))) return (await this.propostas.responder(botoes[0].id, quem)) || this.dizer(quem, { texto: T.falhou });
    return this.dizer(quem, { texto: perguntaDosAplicativos(acao, p.resumo, DEFINICOES_DOS_APLICATIVOS[acao].prazoMin), botoes }, guardar);
  }

  /** O que se guarda aqui no Regem, sem mandar nada a aplicativo nenhum: vale no toque. */
  private async jaFaz({ e, quem, s, guardar }: Toque, p: Pronto | SemPronto): Promise<true> {
    if ('erro' in p) return this.dizer(quem, { texto: p.erro, ...(p.rota ? { link: { titulo: 'Abrir no Regem', url: noEndereco(p.rota) } } : {}) });
    const r = await s.fazer(aPessoa(e), p.ditado);
    return this.dizer(quem, { texto: r.como === 'nao_deu' ? `Não deu: ${motivoDaRecusaDosAplicativos({ message: r.texto })}` : r.texto }, guardar);
  }

  private async osPassos({ a, e, quem, s, guardar }: Toque): Promise<true> {
    const r = await s.passos(aPessoa(e), a.unidadeId, textos(a.dados.ids));
    if (!r) return this.dizer(quem, { texto: T.semPassos(ondeDosAplicativos(a.dados)), link: { titulo: 'Abrir no Regem', url: noEndereco(rotaDosAplicativos(a.dados)) } });
    const jaMudei = ofertasDoAviso(a.dados).find((o) => o.acao === 'ja_mudei');
    return this.dizer(quem, { texto: T.passos(deFora(r.nome, 120), r.passos), ...(jaMudei ? { botoes: [{ id: idDoBotao('ja_mudei', a.id), titulo: jaMudei.titulo }] } : {}) }, guardar);
  }

  /** "Ainda não": a pergunta fica calada para esta pessoa por uns dias; se o aplicativo não responder até lá, ela volta. */
  private async maisTarde({ a, e, quem }: Toque): Promise<true> {
    if (!this.preferencia) return this.dizer(quem, { texto: T.falhou });
    const hoje = hojeISO();
    const v = { dia: somarDias(hoje, PERGUNTA_DE_NOVO.dias), hhmm: PERGUNTA_DE_NOVO.hhmm };
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.dizer(quem, { texto: fraseDaVolta(v, hoje) });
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
      this.logger.warn(`a resposta do botão das lojas nos aplicativos não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

const textos = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
/** A mesma régua da entrega, com o perfil e a loja de agora. */
const eDela = (a: Aviso, e: EscopoDoMister): boolean =>
  aplicativoPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa, permissoes: e.permissoes }) && (!a.unidadeId || e.lojas.some((l) => l.id === a.unidadeId));
