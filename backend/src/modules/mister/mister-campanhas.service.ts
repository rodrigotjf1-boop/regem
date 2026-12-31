import { HttpException, Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { type CampanhaMostrada, lerPerguntaDasCampanhas } from '../campanhas-com-teto/campanhas-na-conversa';
import { CampanhasPeloMisterService } from '../campanhas-com-teto/campanhas-pelo-mister.service';
import { PROCEDIMENTO_DA_CAMPANHA, type PropostaDaCampanha } from '../campanhas-com-teto/proposta-da-campanha';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { minuscula } from '../cozinha/cozinha-contas';
import { codigoDoErro } from '../governo/governo.comum';
import { aFraseDaRecusa } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { respostaDaManutencao as aResposta } from './mister-acoes-manutencao';
import { aMensagem, campanhaMostradaAIa, fuiEuQuePediAFrase, PRAZO_DO_PIN_DA_CAMPANHA_MIN, TEXTOS_DA_CAMPANHA as T, veAsCampanhas } from './mister-campanhas';
import { lerEnviar } from './mister-compras';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { codigoDe, linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comMotivo, motivoDoPerfil } from './mister-motivo';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';
import { lojaDaConversa } from './mister-saude.service';

// AS CAMPANHAS COM TETO PELO MISTER (CV5; as regras e as frases em `mister-campanhas.ts` e, do lado da área, em `campanhas-com-teto/campanhas-na-conversa.ts`).
//
//  • `campanhas_da_loja` responde com o que a tela mostra a esta pessoa. `campanha_para_mandar` mostra a campanha inteira ao presidente.
//  • Ele digita "enviar" e o número, e a página pede o PIN. Quem lê a frase é o código, antes da IA. Só o que a página mostrou sai, e a porta do envio confere o
//    teto, a lei, o preço, quem pediu para sair e a versão de novo.

type Vinculo = QuemTocou['vinculos'][number];
type Desfecho = { feita: boolean; texto: string };
type Loja = { atual: string | null; nome: string };

const nao = (texto: string): Desfecho => ({ feita: false, texto });
/** A campanha mudou depois que a pessoa a viu: nada saiu, e ela vê de novo. */
const MUDOU: readonly unknown[] = ['FALTA_PIN', 'PROPOSTA_MUDOU'];

@Injectable()
export class MisterCampanhasService implements OnModuleInit {
  private readonly logger = new Logger('MisterCampanhas');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarEnviar('campanhas', (texto, quem) => this.enviar(texto, quem));
    this.ferramentas.registrarCampanhas({ consultar: (e, en, loja) => this.consultar(e, en, loja), mostrar: (e, en, loja) => this.pedir(e, en, loja) });
    this.propostas.registrarCampanhas((p) => this.executar(p));
  }

  /** Nulo: desligada aqui, ou sem o módulo da área, que é só da nuvem (ERR-321). */
  area(): CampanhasPeloMisterService | null {
    if (!campanhasComTeto()) return null;
    try {
      return this.moduleRef?.get(CampanhasPeloMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  // ─── O que a IA chama ──────────────────────────────────────────────────────

  /** `campanhas_da_loja`: o que a tela desta pessoa mostra. Só lê. */
  consultar(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    return this.paraAIa(e, async (area) => aResposta(await area.consultar(aPessoa(e), lojaDaConversa(e, loja), lerPerguntaDasCampanhas(en))));
  }

  /** `campanha_para_mandar`: a campanha inteira, para o presidente conferir. Nada sai daqui, e nada fica guardado. */
  pedir(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    return this.paraAIa(e, async (area) => {
      if (e.nivel !== 'presidente') return comMotivo(T.soPresidente, motivoDoPerfil('o presidente'));
      const x = await area.preparar(aPessoa(e), lojaDaConversa(e, loja), lerPerguntaDasCampanhas(en).qual);
      if (x.que === 'erro') return aResposta({ ok: false, dados: x.dados, links: x.links });
      return { ok: true, dados: campanhaMostradaAIa(x.mostrada), mensagens: [aMensagem(x.mostrada)] };
    });
  }

  /** As recusas das duas ferramentas, e o erro sem o que a campanha diz. */
  private async paraAIa(e: EscopoDoMister, fazer: (area: CampanhasPeloMisterService) => Promise<ResultadoDaFerramenta>): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = this.area();
    if (!area) return recusa(T.indisponivelAqui);
    if (!veAsCampanhas(e)) return comMotivo(T.semAcesso, motivoDoPerfil('o presidente, ou um gerente com essa permissão no perfil'));
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    try {
      return await fazer(area);
    } catch (err) {
      if (err instanceof HttpException) return recusa(aFraseDaRecusa(err));
      this.logger.error(`as campanhas da loja não responderam (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  // ─── "Enviar 1", digitado ──────────────────────────────────────────────────

  /** Antes da IA. Falso: o último pedido desta frase não foi meu, ou quem digitou não manda campanha, e a mensagem segue o caminho de sempre. */
  async enviar(textoDela: string, quem: QuemTocou, agora = Date.now()): Promise<boolean> {
    const numeros = lerEnviar(textoDela);
    const [v] = quem.vinculos;
    const area = numeros && v ? this.area() : null;
    if (!numeros || !area) return false;
    let e: EscopoDoMister | null;
    try {
      if (!fuiEuQuePediAFrase(await this.oQuePediParaDigitar(v), numeros)) return false;
      e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
      if (!e || e.nivel !== 'presidente') return false;
    } catch (err) {
      // Sem saber quem pediu a frase, nada se responde por ela.
      this.logger.error(`não deu para saber de quem é o "enviar" digitado (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return false;
    }
    if (numeros.length > 1) return this.dizer(quem.telefone, T.umaDeCadaVez);
    try {
      const resposta = await this.aoEnviar(area, e, numeros[0], v, quem, agora);
      return resposta === null || this.dizer(quem.telefone, resposta);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return this.dizer(quem.telefone, aFraseDaRecusa(err));
      this.logger.error(`o "enviar" digitado falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return this.dizer(quem.telefone, T.falhou);
    }
  }

  /** Nulo: a resposta já saiu, com o link do PIN. */
  private async aoEnviar(area: CampanhasPeloMisterService, e: EscopoDoMister, numero: number, v: Vinculo, quem: QuemTocou, agora: number): Promise<string | null> {
    // No WhatsApp, espera o PIN da sessão. A tela já é a pessoa dentro do Regem.
    if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return null;
    const u = aPessoa(e);
    const id = await area.deQuemE(u, numero, agora);
    if (!id) return T.naoAchei(numero);
    const x = await area.mostrar(u, null, id, agora);
    if (x.que === 'erro') return String(x.dados.erro ?? T.falhou);
    if (await area.semPin(u)) return T.semPin(numero, x.mostrada.frase);
    const pronta = await this.guardar(e, x.mostrada);
    if (!pronta) return T.emAndamento;
    await this.propostas.enviarLink(pronta.id, e.colaboradorId, quem.telefone, T.link(x.mostrada.resumo, x.mostrada.sai, horaNoFuso(new Date(pronta.venceEm))));
    return null;
  }

  /** Uma por pessoa e por campanha: a que mudou no meio troca a que esperava, e o link antigo não vale mais. */
  private guardar(e: EscopoDoMister, m: CampanhaMostrada): Promise<{ id: string; venceEm: string | Date } | null> {
    const par: PropostaDaCampanha = {
      colaboradorId: e.colaboradorId, nivel: e.nivel, loja: m.loja, propostaId: m.propostaId, numero: m.numero, versao: m.versao, quantos: m.quantos, frase: m.frase, resumo: m.resumo,
    };
    const chave = uuidDeChave('mister:campanha:', e.tenantId, ':', e.colaboradorId, ':', m.propostaId);
    return this.propostas.gravarDaConversa(e.tenantId, m.loja, chave, PROCEDIMENTO_DA_CAMPANHA, 'pin', { ...par }, PRAZO_DO_PIN_DA_CAMPANHA_MIN);
  }

  /** O que o Mister disse a esta pessoa com a palavra "enviar", no WhatsApp e na tela, da mais nova para a mais antiga. */
  private async oQuePediParaDigitar(v: Vinculo): Promise<string[]> {
    return linhas(
      await this.db.execute(sql`
        select texto from (
          select texto, enviada_em as em from mister_enviada
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.colaboradorId}::uuid and enviada_em > now() - interval '7 days' and texto ~* '\\menviar\\M'
          union all
          select texto, em from mister_tela
           where tenant_id = ${v.tenantId}::uuid and colaborador_id = ${v.colaboradorId}::uuid and de = 'mister' and em > now() - interval '7 days' and texto ~* '\\menviar\\M') x
         order by em desc limit 20`),
    ).map((l) => String(l.texto ?? ''));
  }

  // ─── Depois do PIN ─────────────────────────────────────────────────────────

  /** Pela porta do envio, que confere tudo de novo. O que não se confirmou não é "feito" (V142). */
  async executar(p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }, agora = Date.now()): Promise<Desfecho> {
    const { colaboradorId } = (p.parametros ?? {}) as Partial<PropostaDaCampanha>;
    if (!p.autorizadaPor || p.autorizadaPor !== colaboradorId) return nao(T.soDeQuemPediu);
    const area = this.area();
    if (!area) return nao(T.indisponivel);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    if (!e || e.nivel !== 'presidente') return nao(T.mudouOAcesso);
    try {
      return await area.mandarPelaProposta(aPessoa(e), p.id, agora);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return nao(MUDOU.includes(codigoDe(err)) ? T.mudouNoMeio : minuscula(aFraseDaRecusa(err)));
      this.logger.error(`a campanha da proposta ${p.id} não se confirmou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.naoConfirmado);
    }
  }

  private async dizer(telefone: string, texto: string): Promise<true> {
    try {
      await this.numero.enviar(telefone, { texto });
    } catch (err) {
      this.logger.warn(`a resposta da campanha não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : codigoDoErro(err)})`);
    }
    return true;
  }
}

