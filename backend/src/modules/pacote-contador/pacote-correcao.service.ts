import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { conflito, exigirPresidente, linhas, mudou, quemFaz, type Executor } from '../governo/governo.comum';
import { CorrecaoDto } from './dto/pacote.dto';
import { lerAjustes } from './pacote-ajustes.service';
import { mudancasDe, PacoteComparacaoService, porMandar, type Comparado } from './pacote-comparacao.service';
import { aMesma, chaveUsada, PacoteEnvioService, type Mandado } from './pacote-envio.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacotePessoasService } from './pacote-pessoas.service';
import { PacotePinService } from './pacote-pin.service';
import { PacoteRecadosService } from './pacote-recados.service';
import { partesNaFrase } from './pacote.composicao';
import { anotar, auditar, exigirDisponivel, naVezDaEmpresa, origemDe } from './pacote.comum';
import { conferidas, versaoDaCorrecao } from './pacote.envio';
import { andarAVersao, gravarArquivos, gravarCorrecao, gravarLinhas, gravarMudancas, historicoDe, lerMes, resumosDasPartes, type MesGuardado } from './pacote.guardado';
import { mandarLink } from './pacote.links';
import { PARTE, PARTES, type ParteId } from './pacote.partes';
import { aMandar, quemRecebeACorrecao, type Historico } from './pacote.recebimento';
import { corrigidas } from './pacote.retrato';
import { mesEscrito, noMeio } from './pacote.textos';

// A CORREÇÃO (PC-9): o que mudou depois do envio, mandado como mudou, com o antes e o depois. O pacote do mês continua o mesmo.
//
//  • O que vai é o que a tela mostrou: na hora de mandar, o mês é comparado de novo. Se uma linha mudou desde então, a tela mostra a de agora e nada sai.
//  • Vai a quem já tinha recebido a parte, num link novo que para o anterior. Quem não tem parte que mudou não recebe nada, nem fica sabendo.
//  • Os arquivos continuam os do dia do envio. Os da equipe que já se apagaram são feitos de novo, com a correção dentro.
//  • O PIN é pedido depois de tudo o que pode impedir, e a rede fica para depois da transação (V167).

const asPartes = (L: readonly { parte: ParteId }[]): ParteId[] => PARTES.filter((p) => L.some((x) => x.parte === p));

@Injectable()
export class PacoteCorrecaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly comparacao: PacoteComparacaoService,
    private readonly envio: PacoteEnvioService,
    private readonly mes: PacoteMesService,
    private readonly pessoas: PacotePessoasService,
    private readonly pin: PacotePinService,
    private readonly recados: PacoteRecadosService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async mandar(u: AuthUser, mesPedido: string, corpo: unknown): Promise<Mandado> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(CorrecaoDto, corpo);
    return this.mandarACorrecao(u, mesPedido, d, () => this.pin.conferir(u, 'correcao', d.pin));
  }

  /** A mesma correção, pela conversa com o Mister: o PIN já foi conferido na página dele (V125). */
  async mandarAutorizada(u: AuthUser, mesPedido: string, d: { chave: string; versao: string }): Promise<Mandado> {
    exigirDisponivel();
    exigirPresidente(u);
    return this.mandarACorrecao(u, mesPedido, d, async () => undefined);
  }

  private async mandarACorrecao(u: AuthUser, mesPedido: string, d: { chave: string; versao: string }, autorizar: () => Promise<void>): Promise<Mandado> {
    const { tenantId } = u;
    const m = await this.envio.oMandado(tenantId, mesPedido);
    /** Lido do banco, também na repetição do mesmo toque (V149). O que mudou e não foi, por falta de leitura ou de quem receba, é dito. */
    const oQueSaiu = async (): Promise<Mandado> => {
      const r = await this.envio.oQueSaiu(tenantId, m, d.chave, `Correção mandada. Fica no mês de ${mesEscrito(m.mes)}.`);
      const ficaram = asPartes(aMandar((await this.doMes(this.db, tenantId, m.id)).h));
      return ficaram.length ? { ...r, frase: `${r.frase} Ficou por mandar: ${partesNaFrase(ficaram)}.` } : r;
    };
    if (await jaFoi(this.db, tenantId, m, d.chave)) return oQueSaiu();

    const apagadas = await this.comparacao.apagadas(this.db, tenantId, m.id);
    const c = await this.comparacao.comparar(tenantId, m, { comArquivos: apagadas.length > 0 });
    const [{ h, ligadas }, lista, { validade }] = await Promise.all([this.doMes(this.db, tenantId, m.id), this.pessoas.lista(tenantId), lerAjustes(this.db, tenantId)]);
    const pessoas = conferidas(lista);
    const agora = porMandar(c, h);
    if (!agora.length || versaoDaCorrecao(agora, quemRecebeACorrecao(h, ligadas, pessoas, asPartes(agora))) !== d.versao) {
      await this.comparacao.gravar(tenantId, c);
      const naTela = await this.mes.ver(u, null, { mes: m.mes });
      throw agora.length ? mudou(naTela) : conflito('O que tinha mudado voltou a ser como foi. Não há correção para mandar.', 'NADA_MUDOU', { agora: naTela });
    }
    const mudaram = asPartes(mudancasDe(c));
    const recebem = quemRecebeACorrecao(h, ligadas, pessoas, mudaram);
    if (!recebem.length) throw mudaram.length ? semQuemReceba(mudaram) : semLeitura(c, asPartes(agora));
    await this.pessoas.exigirCanais(tenantId);
    await autorizar();

    const nosLinks = PARTES.filter((p) => recebem.some((r) => r.partes.includes(p)));
    const vao = c.partes.filter((p) => p.mudancas.length && nosLinks.includes(p.id));
    const refeitos = await this.comparacao.refazer(c, apagadas.filter((p) => nosLinks.includes(p)));
    const quem = quemFaz(u);
    const feito = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
      if (await jaFoi(tx, tenantId, m, d.chave)) return {};
      // Enquanto esta esperava a vez: outra correção, a lista de quem recebe, um link a mais ou a rotina, que apaga arquivo.
      const nesta = await this.doMes(tx, tenantId, m.id);
      const iguais = (await lerMes(tx, tenantId, m.mes, true))?.versao === m.versao
        && String(await this.comparacao.apagadas(tx, tenantId, m.id)) === String(apagadas)
        && JSON.stringify(quemRecebeACorrecao(nesta.h, nesta.ligadas, pessoas, mudaram)) === JSON.stringify(recebem);
      if (!iguais) return { mudou: true };
      for (const r of recebem) if (!(await aMesma(tx, tenantId, r.pessoa))) return { mudou: true };

      await gravarMudancas(tx, tenantId, m.id, c.partes.map((p) => p.id), mudancasDe(c));
      const correcao = await gravarCorrecao(tx, tenantId, m.id, { partes: vao.map((p) => p.id), chave: d.chave, quem });
      for (const p of vao) await gravarLinhas(tx, tenantId, m.id, p.id, corrigidas(p.id, p.foi, p.agora, p.mudancas.map((x) => x.chave)));
      if (refeitos.partes.length) await gravarArquivos(tx, tenantId, m.id, refeitos.partes, refeitos.arquivos);
      await andarAVersao(tx, tenantId, m.id);
      const recados: string[] = [];
      for (const r of recebem)
        recados.push(await mandarLink(tx, this.recados, {
          tenantId, mesId: m.id, pessoa: r.pessoa, partes: r.partes, validade, chave: d.chave, quem, ...(r.tinha ? { tipo: 'correcao', correcaoId: correcao.id } : { tipo: 'mes' }),
        }));
      await anotar(tx, tenantId, quem, { acao: 'correcao', mesId: m.id, detalhe: { numero: correcao.numero, linhas: correcao.linhas, pessoas: recebem.map((r) => r.pessoa.nome) } });
      return { recados };
    });
    if (feito.mudou) throw mudou(await this.mes.ver(u, null, { mes: m.mes }));
    if (feito.recados) {
      await this.recados.levarJa(feito.recados);
      await auditar(this.auditoria, tenantId, quem, 'correcao', m.id, { mes: m.mes }, origemDe(u));
    }
    return oQueSaiu();
  }

  private async doMes(ex: Executor, tenantId: string, mesId: string): Promise<{ h: Historico; ligadas: ParteId[] }> {
    const [h, resumos] = [(await historicoDe(ex, tenantId, [mesId])).get(mesId)!, await resumosDasPartes(ex, tenantId, mesId)];
    return { h, ligadas: resumos.filter((r) => r.ligada).map((r) => r.parte) };
  }
}

/** Este toque já mandou uma correção? A mesma chave num envio que não é dela não é o mesmo toque. */
async function jaFoi(ex: Executor, tenantId: string, m: MesGuardado, chave: string): Promise<boolean> {
  const destaChave = sql`mes_id = ${m.id}::uuid and tenant_id = ${tenantId}::uuid and chave = ${chave}::uuid`;
  const [r] = linhas(await ex.execute(sql`select exists (select 1 from pacote_correcao where ${destaChave}) as correcao, exists (select 1 from pacote_envio where ${destaChave}) as envio`));
  if (!r.correcao && (r.envio || m.chave === chave)) throw chaveUsada();
  return !!r.correcao;
}

const semQuemReceba = (partes: readonly ParteId[]) =>
  conflito(`Falta quem receba ${partesNaFrase(partes)} no escritório, com o contato conferido. Escolha a pessoa, e a correção vai para ela.`, 'SEM_QUEM_RECEBA');
const semLeitura = (c: Comparado, partes: readonly ParteId[]) =>
  conflito(`${c.semLeitura.filter((p) => partes.includes(p.id)).map((p) => `${PARTE[p.id].nome}: ${noMeio(p.porque)}.`).join(' ')} A correção fica guardada até dar para conferir de novo.`, 'SEM_LEITURA');
