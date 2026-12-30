import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { conflito, exigirPresidente, linhas } from '../governo/governo.comum';
import { PacoteCorrecaoService } from './pacote-correcao.service';
import { PacoteEnvioService } from './pacote-envio.service';
import { PacoteGuiasService } from './pacote-guias.service';
import { PacoteLojaService } from './pacote-loja.service';
import { PacoteMesService, type MesDoPresidente } from './pacote-mes.service';
import {
  aParteNaConversa, mandadoNaConversa, oMesDoGerente, oMesDoPresidente, paraAvisar, paraCobrar, paraCorrigir, paraMandar, paraResponder,
  type Ditado, type NaConversa, type PerguntaDoMes, type PerguntaDoPacote, type Pronto, type SemPronto,
} from './pacote-na-conversa';
import { exigirDisponivel, naVezDaEmpresa } from './pacote.comum';
import { lerMeses, type MesGuardado } from './pacote.guardado';
import { fraseDoQueSaiu } from './pacote.mandado';
import { mesFechado, mesSeguinte } from './pacote.prazos';
import { comMaiuscula, mesEscrito } from './pacote.textos';

// O PACOTE PELA CONVERSA COM O MISTER (fase P5): as respostas e os pedidos, pelos mesmos serviços da tela, com a mesma versão e as mesmas recusas. As frases são de
// `pacote-na-conversa.ts`.
//
//  • Mandar e corrigir chegam aqui com o PIN já conferido na página dele; o primeiro envio da empresa continua só na tela.
//  • O contato do escritório não se vê nem se troca por aqui, nem com o PIN.

export const FEITOS = ['mandar', 'corrigir', 'responder', 'cobrar', 'avisar'] as const;
export type Feito = (typeof FEITOS)[number];
/** O que a pessoa pediu. `pessoa` e `pergunta` vêm do botão de um aviso; `quem`, do que ela disse. */
export type Pedido = { mes?: string | null; quem?: string; texto?: string; pessoa?: string; pergunta?: string };

@Injectable()
export class PacotePeloMisterService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
    private readonly envio: PacoteEnvioService,
    private readonly correcao: PacoteCorrecaoService,
    private readonly loja: PacoteLojaService,
    private readonly guias: PacoteGuiasService,
  ) {}

  // ─── A pergunta ─────────────────────────────────────────────────────────────────────

  async consultar(u: AuthUser, unidade: string | null, q: PerguntaDoPacote): Promise<NaConversa> {
    if (q.parte) return aParteNaConversa(await this.mes.parte(u, unidade, q.mes ?? mesFechado(hojeISO()), q.parte));
    const v = await this.mes.ver(u, unidade, q.mes ? { mes: q.mes } : {});
    if (v.quem === 'gerente') return oMesDoGerente(v);
    const chegou = await this.guias.paraAvisar(u.tenantId);
    return oMesDoPresidente(v, hojeISO(), { guias: chegou.filter((x) => x.tipo === 'guia').length, contracheques: chegou.filter((x) => x.tipo === 'contracheques').length });
  }

  // ─── O que a mensagem mostra antes ─────────────────────────────────────────────────────────

  /** Sem gravar nada. A recusa é a frase da tela. */
  async preparar(u: AuthUser, feito: Feito, p: Pedido): Promise<Pronto | SemPronto> {
    exigirDisponivel();
    exigirPresidente(u);
    if (feito === 'responder') return paraResponder(await this.abertas(u.tenantId), { quem: p.quem ?? '', texto: p.texto ?? '', pergunta: p.pergunta });
    if (feito === 'mandar') return paraMandar(await this.doPresidente(u, p.mes), hojeISO());
    if (feito === 'avisar') return paraAvisar(await this.doPresidente(u, p.mes));
    const v = await this.oMandado(u, p.mes, feito === 'corrigir' ? (x) => !!x.correcao : (x) => !!x.mandado?.pessoas.some((q) => q.cobrar));
    return feito === 'corrigir' ? paraCorrigir(v) : paraCobrar(v, { quem: p.quem ?? '', pessoa: p.pessoa });
  }

  private async doPresidente(u: AuthUser, mes?: string | null): Promise<MesDoPresidente> {
    const v = await this.mes.ver(u, null, mes ? { mes } : {});
    if (v.quem !== 'presidente') throw conflito('Só o presidente cuida do envio.', 'SO_PRESIDENTE');
    return v;
  }

  /** O mês dito. Sem dizer, o mais novo dos dois últimos em que há o que fazer: no dia 1º, a correção que ficou por mandar é do mês anterior. */
  private async oMandado(u: AuthUser, mes: string | null | undefined, serve: (v: MesDoPresidente) => boolean): Promise<MesDoPresidente> {
    if (mes) return this.doPresidente(u, mes);
    const vistos: MesDoPresidente[] = [];
    for (const m of await this.mandados(u.tenantId)) {
      const v = await this.doPresidente(u, m.mes);
      if (serve(v)) return v;
      vistos.push(v);
    }
    return vistos[0] ?? this.doPresidente(u);
  }
  private async mandados(tenantId: string): Promise<MesGuardado[]> {
    const ultimo = mesFechado(hojeISO());
    return (await lerMeses(this.db, tenantId)).filter((m) => m.mandadoEm && [ultimo, mesSeguinte(ultimo, -1)].includes(m.mes)).sort((a, b) => (a.mes < b.mes ? 1 : -1));
  }
  private async abertas(tenantId: string): Promise<PerguntaDoMes[]> {
    const L: PerguntaDoMes[] = [];
    for (const m of await this.mandados(tenantId)) for (const p of await this.mes.perguntas(tenantId, m.id)) if (!p.respondidaEm) L.push({ ...p, mes: m.mes });
    return L;
  }

  // ─── Fazer ───────────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. `chave`: a deste toque (V149). A recusa sobe com a frase da tela. */
  async fazer(u: AuthUser, feito: Feito, d: Ditado, chave: string): Promise<string> {
    exigirDisponivel();
    exigirPresidente(u);
    if (feito === 'mandar' && 'versao' in d) {
      const { links } = await this.envio.mandarAutorizado(u, d.mes, { chave, versao: String(d.versao) });
      const v = await this.doPresidente(u, d.mes);
      return mandadoNaConversa(fraseDoQueSaiu('Mandado. ✅', links), (v.mandado?.pessoas ?? []).map((p) => ({ nome: p.nome, frase: p.recebeu })), v.mandado?.pessoas[0]?.link.valeAte ?? null, hojeISO());
    }
    if (feito === 'corrigir' && 'versao' in d) return (await this.correcao.mandarAutorizada(u, d.mes, { chave, versao: String(d.versao) })).frase;
    if (feito === 'responder' && 'pergunta' in d) return (await this.loja.responder(u, d.mes, d.pergunta, { versao: d.versao, texto: d.texto })).frase;
    if (feito === 'cobrar' && 'pessoa' in d) return (await this.envio.cobrar(u, d.mes, { chave, pessoaId: d.pessoa, texto: d.texto })).frase;
    if (feito === 'avisar') return this.avisarAoFechar(u.tenantId, d.mes);
    throw conflito('Este pedido chegou incompleto. Peça de novo.', 'PEDIDO_INCOMPLETO');
  }

  private async avisarAoFechar(tenantId: string, mes: string): Promise<string> {
    const doMes = mesEscrito(mes);
    const [foi] = await naVezDaEmpresa(this.db, tenantId, async (tx) => linhas(await tx.execute(sql`
      update pacote_mes set avisar_ao_fechar = true, atualizado_em = clock_timestamp() where tenant_id = ${tenantId}::uuid and mes = ${mes} and mandado_em is null returning id::text as id`)));
    if (!foi) {
      const { guardado } = await this.mes.oMes(tenantId, mes);
      throw conflito(guardado ? `${comMaiuscula(doMes)} já foi mandado.` : `O Regem ainda não montou o pacote de ${doMes}.`, 'NAO_HA_O_QUE_AVISAR');
    }
    return `Combinado. Quando nada mais faltar em ${doMes}, eu aviso aqui, e você decide se manda.`;
  }
}
