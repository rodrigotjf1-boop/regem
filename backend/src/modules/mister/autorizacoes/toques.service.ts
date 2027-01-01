import { HttpException, Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { misterAutorizacoesLigado } from '../../../common/mister-autorizacoes';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { pilhaSemOsDados } from '../../contas-a-pagar/contas-pelo-mister.service';
import { comMaiuscula } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { codigoDoErro } from '../../governo/governo.comum';

import { semValoresNoTexto } from '../mister-agente.regras';
import { MisterEntradaService, type QuemTocou } from '../mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from '../mister-ferramentas.service';
import { pessoaDoGoverno as aPessoa } from '../mister-governo.comum';
import { FalhaDoEnvioDoMister, MisterNumeroService } from '../mister-numero.service';
import { MisterPreferenciaService, type Sinal } from '../mister-preferencia.service';
import { MisterPropostasService } from '../mister-propostas.service';
import { MisterRelatoriosService } from '../mister-relatorios.service';
import { noEndereco } from '../mister-saude.service';
import type { Resposta } from '../mister.regras';
import { lerAjustes } from './ajustes';
import { AutorizacoesService } from './autorizacoes.service';
import { autorizacoesPodeIrA, PREFIXO_DAS_AUTORIZACOES } from './aviso';
import { ehTipo, type Tipo } from './catalogo';
import { hojeNa, horaNa, linhas, listaPg, lojasDaEmpresa, semTabela } from './comum';
import { diaDito, estaViva, type Porque } from './contas';
import { AutorizacoesPeloMisterService, type OQueAssinar, recusaNaVozDele } from './pelo-mister.service';
import {
  botoesDoDia, botoesDosPorques, botoesDosUsos, comoEsta, depoisDoNaoEra, lerToque, linhaDoUso, ONDE_FICAM_AS_NOTAS, oQueEuFiz, pedeOPorque, ROTA_DAS_AUTORIZACOES, TEXTOS_DO_TOQUE as T, type Toque,
  type ToqueNoAviso, toquesDoAviso,
} from './toques';
import { AutorizacoesTelaService } from './tela.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DAS AUTORIZAÇÕES (AG12, fase SQ3; o que cada mensagem oferece está em `toques.ts`). Valem também em Mister › Para você.
//
//  • A pessoa é conferida AGORA, e a autorização também: o que mudou desde a mensagem é dito como está, e nada mais acontece.
//  • Nenhum botão assina: "Ver a frase" e "Renovar" levam à página do PIN.
//  • No WhatsApp, o que faz o Mister agir ou mostra o que ele fez espera o PIN da sessão, quando a empresa o usa. Parar, não.

interface Aviso {
  id: string;
  tenantId: string;
  tipo: string;
  situacao: string;
  dados: any;
}
/** Depois disso, o produto pode ter mudado por outro motivo: quem pausa é a pessoa, na tela. */
const PAUSAR_ATE_MS = 24 * 60 * 60_000;

@Injectable()
export class AutorizacoesToquesService implements OnModuleInit {
  private readonly logger = new Logger('MisterAutorizacoesToques');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly autorizacoes: AutorizacoesService,
    private readonly tela: AutorizacoesTelaService,
    private readonly peloMister: AutorizacoesPeloMisterService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly relatorios?: MisterRelatoriosService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DAS_AUTORIZACOES, (id, quem) => this.tocou(id, quem));
    this.relatorios?.registrarDepoisDoResumo((e, telefone, dia) => this.depoisDoResumo(e, telefone, dia));
  }

  async tocou(botaoId: string, quem: QuemTocou, agora = new Date()): Promise<boolean> {
    const b = lerToque(botaoId);
    if (!b || !quem.vinculos.length || !misterAutorizacoesLigado()) return false;
    try {
      const { tenantId, aviso } = await this.deOnde(b, quem.vinculos.map((v) => v.tenantId));
      const vinculo = quem.vinculos.find((v) => v.tenantId === tenantId);
      if (!tenantId || !vinculo) return false;
      const e = await this.ferramentas.escopoDaTela(tenantId, vinculo.colaboradorId);
      if (!e) return await this.dizer(quem, { texto: T.naoESeu });
      return await this.fazer(b, aviso, e, quem, agora);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return this.dizer(quem, { texto: recusaNaVozDele(err), link: naTela() });
      this.logger.error(`o botão ${b.acao} das autorizações não foi tratado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem, { texto: T.falhou });
    }
  }

  private fazer(b: Toque, aviso: Aviso | null, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    switch (b.de) {
      case 'aviso': return this.noAviso(b.acao, aviso!, e, quem, agora);
      case 'uso': return b.acao === 'pausar' ? this.pausar(b.id, e, quem, agora) : this.naoEra(b.id, b.acao === 'porque' ? b.porque : null, e, quem, agora);
      case 'empresa': return b.acao === 'dia' ? this.doDia(b.dia, e, quem, agora) : this.dizer(quem, { texto: T.onde, link: naTela() });
      default: return b.acao === 'pedir' ? this.pedir(b.tipo, b.id, e, quem, agora) : this.dizer(quem, { texto: T.naoPedir });
    }
  }

  // ─── os dos avisos ─────────────────────────────────────────────────────────

  private async noAviso(acao: ToqueNoAviso, a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    if (!autorizacoesPodeIrA(a, e.nivel, e.colaboradorId)) return this.dizer(quem, { texto: T.naoESeu });
    // O mesmo aviso reabriu com outra pergunta, que não oferece mais isto.
    if (!toquesDoAviso(a).includes(acao)) return this.mudou(quem, await this.peloMister.atual(e, a.dados.autorizacaoId, agora));
    switch (acao) {
      case 'frase': return this.aFrase(a, e, quem, agora);
      case 'depois': case 'nunca': return this.agoraNao(acao, a, e, quem, agora);
      case 'desta': return this.desta(a, e, quem, agora);
      case 'parar': return this.parar(a, e, quem, agora);
      case 'certo': return this.certo(a, e, quem, agora);
      case 'ver':
        await this.ciente(a, e);
        await this.anotar('ciente', a, e, quem);
        return this.dizer(quem, { texto: T.aNota, link: { titulo: 'Abrir no Regem', url: noEndereco(ONDE_FICAM_AS_NOTAS.rota) } });
    }
  }

  /** A frase inteira, com o link da página do PIN. */
  private async aFrase(a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const q = await this.qualFrase(a, e, agora);
    if ('como' in q) return this.dizer(quem, { texto: T.mudou(q.como), link: naTela() });
    const r = await this.peloMister.paraAssinar(e, q, agora);
    if (r.que === 'falta') return this.dizer(quem, { texto: r.texto });
    await this.propostas.enviarLink(r.propostaId, e.colaboradorId, quem.telefone, r.texto);
    return true;
  }
  /** `como`: o que a mensagem oferecia não cabe mais, e é assim que está. */
  private async qualFrase(a: Aviso, e: EscopoDoMister, agora: Date): Promise<OQueAssinar | { como: string }> {
    if (a.tipo === 'autorizacao_oferta' || a.tipo === 'autorizacao_pedido') {
      const { tipo, loja } = a.dados;
      if (!ehTipo(tipo)) return { como: comoEsta(null) };
      const jaVale = await this.peloMister.queVale(e, tipo, loja ?? null, agora);
      if (jaVale) return { como: comoEsta(jaVale) };
      return { acao: 'nova', tipo, lojas: loja ? [String(loja)] : (await lojasDaEmpresa(this.db, e.tenantId)).map((l) => l.id) };
    }
    const atual = await this.peloMister.atual(e, a.dados.autorizacaoId, agora);
    // Renovar é da que o aviso citou; fazer valer de novo, da que está parada.
    const serve = atual && (a.tipo === 'autorizacao_acabando' ? atual.id === a.dados.autorizacaoId && estaViva(atual.situacao) : !estaViva(atual.situacao));
    return serve ? { acao: a.tipo === 'autorizacao_acabando' ? 'renovar' : 'voltar', antiga: atual } : { como: comoEsta(atual) };
  }

  private async agoraNao(acao: 'depois' | 'nunca', a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const tipo = a.dados.tipo as Tipo;
    const loja = (a.dados.loja ?? null) as string | null;
    const jaVale = await this.peloMister.queVale(e, tipo, loja, agora);
    if (jaVale) return this.mudou(quem, jaVale);
    const texto = await this.peloMister.agoraNao(e, { de: a.tipo === 'autorizacao_pedido' ? 'gerente' : 'mister', tipo, loja, nunca: acao === 'nunca' }, agora);
    await this.anotar(acao === 'nunca' ? 'recusou' : 'adiou', a, e, quem);
    return this.dizer(quem, { texto });
  }

  /** Só o plano que a mensagem mostrou. */
  private async desta(a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const atual = await this.peloMister.atual(e, a.dados.autorizacaoId, agora);
    if (!atual || !estaViva(atual.situacao)) return this.mudou(quem, atual);
    await this.autorizacoes.naoDestaVez(aPessoa(e), atual.id, {}, agora, String(a.dados.fato ?? ''));
    await this.anotar('recusou', a, e, quem);
    return this.dizer(quem, { texto: T.destaNao });
  }

  private async parar(a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const { parou } = await this.autorizacoes.parar(aPessoa(e), String(a.dados.autorizacaoId), {}, agora);
    await this.anotar('recusou', a, e, quem);
    return this.dizer(quem, { texto: parou.length ? T.parei : T.jaEstavaParada });
  }

  /** "Está certo", "Deixar acabar", "Depois", "Certo". Só na véspera em que o aviso não chegou a tempo é que isto libera alguma coisa. */
  private async certo(a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const atual = a.tipo === 'autorizacao_recado' ? null : await this.peloMister.atual(e, a.dados.autorizacaoId, agora);
    const ditos: Record<string, () => Promise<string | null>> = {
      autorizacao_vespera: () => this.combinado(a, e, quem, agora, !!atual && estaViva(atual.situacao)),
      autorizacao_acabando: async () => (atual?.id === a.dados.autorizacaoId && estaViva(atual!.situacao) ? T.deixaAcabar : null),
      autorizacao_parou: async () => (atual && estaViva(atual.situacao) ? null : T.ficaParada),
      autorizacao_recado: async () => T.nadaMudou,
    };
    const dito = a.situacao === 'aberto' ? await ditos[a.tipo]() : null;
    if (dito === ESPERA_O_PIN) return true;
    if (dito === null) return a.tipo === 'autorizacao_recado' ? this.dizer(quem, { texto: T.nadaMudou }) : this.mudou(quem, atual);
    if (dito === T.jaPedi || dito === T.jaDispensou) return this.dizer(quem, { texto: dito });
    await this.ciente(a, e);
    await this.anotar(a.tipo === 'autorizacao_vespera' ? 'aceitou' : 'ciente', a, e, quem);
    return this.dizer(quem, { texto: dito });
  }
  private async combinado(a: Aviso, e: EscopoDoMister, quem: QuemTocou, agora: Date, vale: boolean): Promise<string | null> {
    if (!vale) return null;
    const [uso] = linhas(
      await this.db.execute(sql`select situacao, unidade_id::text as loja from mister_autorizacao_uso where tenant_id = ${e.tenantId}::uuid and tipo = 'plano' and fato = ${String(a.dados.fato ?? '')}`),
    );
    if (uso) return uso.situacao === 'nao_desta_vez' ? T.jaDispensou : T.jaPedi;
    if (a.dados.fase === 'pergunta') return quem.wamid && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone)) ? ESPERA_O_PIN : T.vouPedir;
    const loja = (await lojasDaEmpresa(this.db, e.tenantId)).find((l) => String(a.dados.fato ?? '').includes(l.id)) ?? { fuso: null };
    const em = new Date(a.dados.combinado);
    return T.combinado(comMaiuscula(diaDito(hojeNa(loja, em), hojeNa(loja, agora))), horaNa(loja, em));
  }

  /** Visto por esta pessoa: a véspera está liberada, e os outros saem do que espera resposta. */
  private async ciente(a: Aviso, e: EscopoDoMister): Promise<void> {
    await this.db.execute(sql`
      update mister_aviso set dados = jsonb_set(coalesce(dados, '{}'::jsonb), '{cientes}', coalesce(dados -> 'cientes', '[]'::jsonb) || to_jsonb(${e.colaboradorId}::text))
       where id = ${a.id}::uuid and tenant_id = ${e.tenantId}::uuid and situacao = 'aberto' and not coalesce(dados -> 'cientes', '[]'::jsonb) @> to_jsonb(${e.colaboradorId}::text)`);
  }

  // ─── "não era para fazer" ──────────────────────────────────────────────────

  private async naoEra(usoId: string, porque: Porque | null, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    const u = aPessoa(e);
    const uso = await this.autorizacoes.oUso(u, usoId);
    if (pedeOPorque(uso, porque)) return this.dizer(quem, { texto: T.porQue(uso.oQue), botoes: botoesDosPorques(usoId) });
    const { parou } = await this.autorizacoes.naoEra(u, usoId, { porque: porque ?? 'outro' }, agora);
    return this.dizer(quem, depoisDoNaoEra(uso, parou, e.nivel === 'presidente'));
  }

  private async pausar(usoId: string, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    if (quem.wamid && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;
    const u = aPessoa(e);
    const uso = await this.autorizacoes.oUso(u, usoId);
    if (!uso.naoEra || !uso.naoEraEm || agora.getTime() - new Date(uso.naoEraEm).getTime() > PAUSAR_ATE_MS) return this.dizer(quem, { texto: T.passouDaHora });
    const { pausou, naoPausou } = await this.autorizacoes.naoEra(u, usoId, { porque: uso.naoEra, pausar: true }, agora);
    return this.dizer(quem, { texto: naoPausou.length || !pausou.length ? T.naoPausei : T.pausei });
  }

  /** O botão do resumo, com mais de um: qual deles. */
  private async doDia(dia: string, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    if (quem.wamid && (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone))) return true;
    const usos = (await this.tela.doDia(aPessoa(e), dia, agora)).filter((x) => x.podeNaoEra);
    if (!usos.length) return this.dizer(quem, { texto: T.nenhumUso, link: naTela() });
    if (usos.length === 1) return this.naoEra(usos[0].usoId, null, e, quem, agora);
    const texto = [T.qualDeles, ...usos.slice(0, 3).map((x, i) => `${i + 1}. ${linhaDoUso(x)}`), ...(usos.length > 3 ? [T.maisDeles(usos.length - 3)] : [])].join('\n');
    return this.dizer(quem, { texto: semOQueNaoVe(e, texto), botoes: botoesDosUsos(usos) });
  }

  // ─── o pedido do gerente ───────────────────────────────────────────────────

  private async pedir(tipo: Tipo, loja: string, e: EscopoDoMister, quem: QuemTocou, agora: Date): Promise<true> {
    return this.dizer(quem, { texto: (await this.autorizacoes.pedir(aPessoa(e), { tipo, loja }, agora)).texto });
  }

  // ─── depois do resumo do dia ───────────────────────────────────────────────

  /** O resumo diz quantas vezes; isto diz quais, com o "não era para fazer" à mão. Nunca lança: o resumo já foi. */
  async depoisDoResumo(e: EscopoDoMister, telefone: string, dia: string, agora = new Date()): Promise<void> {
    if (!misterAutorizacoesLigado()) return;
    try {
      // Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que mensagem é: fica a linha do resumo.
      if ((await lerAjustes(this.db, e.tenantId)).contar === 'hora' || (await this.numero.semJanela())) return;
      const usos = await this.tela.doDia(aPessoa(e), dia, agora);
      const marcaveis = usos.filter((x) => x.podeNaoEra);
      if (!marcaveis.length) return;
      const [loja] = await lojasDaEmpresa(this.db, e.tenantId);
      await this.numero.enviar(
        telefone, { texto: semOQueNaoVe(e, oQueEuFiz(usos, dia, hojeNa(loja, agora))), botoes: botoesDoDia(e.tenantId, dia, marcaveis) },
        { tenantId: e.tenantId, unidadeId: e.presa ?? null, colaboradorId: e.colaboradorId, tipo: 'relatorio' },
      );
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`o que as autorizações fizeram não foi depois do resumo (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
  }

  // ─── de onde é, e a resposta ───────────────────────────────────────────────

  /** A empresa do que o botão cita, entre as desta pessoa. Sem ela, o botão é tratado como de outro. */
  private async deOnde(b: Toque, empresas: readonly string[]): Promise<{ tenantId: string | null; aviso: Aviso | null }> {
    const so = sql`any(${listaPg(empresas)}::uuid[])`;
    if (b.de === 'empresa') return { tenantId: empresas.includes(b.id) ? b.id : null, aviso: null };
    if (b.de === 'aviso') {
      const [a] = linhas(
        await this.db.execute(sql`
          select id::text as id, tenant_id::text as "tenantId", tipo, situacao, coalesce(dados, '{}'::jsonb) as dados from mister_aviso where id = ${b.id}::uuid and tenant_id = ${so} and tipo like 'autorizacao_%'`),
      ) as Aviso[];
      return { tenantId: a?.tenantId ?? null, aviso: a ?? null };
    }
    const [l] = linhas(
      await this.db.execute(
        b.de === 'uso'
          ? sql`select tenant_id::text as "tenantId" from mister_autorizacao_uso where id = ${b.id}::uuid and tenant_id = ${so}`
          : sql`select tenant_id::text as "tenantId" from unidade where id = ${b.id}::uuid and tenant_id = ${so}`,
      ),
    );
    return { tenantId: l?.tenantId ?? null, aviso: null };
  }

  private mudou(quem: QuemTocou, atual: Parameters<typeof comoEsta>[0]): Promise<true> {
    return this.dizer(quem, { texto: T.mudou(comoEsta(atual)), link: naTela() });
  }
  private async anotar(sinal: Sinal, a: Aviso, e: EscopoDoMister, quem: QuemTocou): Promise<void> {
    await this.preferencia?.anotar(e, { sinal, onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
  }
  private async dizer(quem: QuemTocou, resposta: Resposta): Promise<true> {
    try {
      await this.numero.enviar(quem.telefone, resposta);
    } catch (err) {
      this.logger.warn(`a resposta do botão das autorizações não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

/** A sessão com PIN venceu: o link dela já foi, e o toque espera. */
const ESPERA_O_PIN = 'espera_o_pin';
const naTela = (): NonNullable<Resposta['link']> => ({ titulo: 'Abrir no Regem', url: noEndereco(ROTA_DAS_AUTORIZACOES) });
const semOQueNaoVe = (e: EscopoDoMister, texto: string): string => (!e.verValores || e.pinPendente ? semValoresNoTexto(texto) : texto);
