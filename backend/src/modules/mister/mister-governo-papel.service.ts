import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados, semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { ultimaListaDoBc } from '../governo/caixas.leitura';
import { codigoDoErro } from '../governo/governo.comum';
import type { GovernoMisterService } from '../governo/governo-mister.service';
import { mimeDoPapel, sha256 } from '../vencimentos/arquivo-do-papel';
import { medirOPapel } from '../vencimentos/leitor/leitura-em-passos';
import type { ArquivoEnviado } from '../vencimentos/vencimentos.service';
import { enderecoDoApp } from './link-de-conferencia';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import { TEXTOS_DO_GOVERNO_NO_MISTER as T, type AcaoDoGoverno, type PedidoDoGoverno } from './mister-acoes-governo';
import { CABE_COM_BOTOES } from './mister-contas';
import type { QuemMandou, QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { botoesDoPedidoDoGoverno } from './mister-governo-conversa';
import {
  TEXTOS_DO_PAPEL_DO_GOVERNO as P, aListaComAResposta, cartaoDaCertidao, cartaoDoRelatorio, emMensagens, fraseDaGuardada, fraseDaLista, fraseDoNaoSaiu,
  listaParaGuardar, notaDoPapelDoGoverno, papelDoGovernoPeloTexto, responderAsNovas, type CartaoDoGoverno, type PapelDoGoverno,
} from './mister-governo-foto';
import { codigoDe, gravarPedido, linhas, pessoaDoGoverno, servicoDoGoverno } from './mister-governo.comum';
import type { FotoDoPapel, RespostaDoLeitor } from './mister-leitor.service';
import type { OQueViu } from './mister-midia.regras';
import { motivoDaTela } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';
import { idDoBotao } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ARQUIVO DO GOVERNO NA CONVERSA (fase G3 de "Certidões e caixas do governo"; as frases e as regras em `mister-governo-foto.ts`): a certidão,
// a foto da tela que diz que ela não saiu e o relatório do Banco Central. Só na nuvem, só para o presidente e com a chave ligada.
//
//  • Lê e guarda pelos mesmos serviços da tela, como a pessoa e com as mesmas recusas. Nada se guarda antes do toque dela.
//  • O que espera o toque mora numa proposta: é ela que diz o que a mensagem mostrou, de quem é e até quando vale (V125).
//  • Do que está escrito no arquivo, nada vai ao log nem à memória da conversa.

/** O que vai à IA no lugar do que a foto mostra. */
const VISTO: OQueViu = { resumo: 'um papel do governo', descricao: 'Papel do governo: o Regem leu e já respondeu com o cartão dele.', financeiro: false };
const NOME_DO_ARQUIVO = 'certidao-pelo-mister';
const ABRIR = 'Abrir em Vencimentos';

@Injectable()
export class MisterGovernoPapelService {
  private readonly logger = new Logger('MisterGoverno');
  /** Quanto a conversa espera calada antes de dizer que está lendo. */
  demoraMs = 12_000;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  ligado(): boolean {
    return !!servicoDoGoverno(this.moduleRef);
  }

  // ─── O arquivo que chega ─────────────────────────────────────────────────────────────

  /** O PDF que tem texto diz sozinho o que é, sem pagar a leitura geral da conversa. `null` = segue o caminho de toda foto. */
  async antesDeLer(quem: QuemMandou, foto: FotoDoPapel): Promise<RespostaDoLeitor> {
    if (!this.ligado() || mimeDoPapel(foto.buffer) !== 'application/pdf') return null;
    const oQue = papelDoGovernoPeloTexto(medirOPapel(foto.buffer, 'application/pdf').pdf?.textoDaPagina(1));
    return oQue ? this.daFoto(quem, foto, oQue) : null;
  }

  /** `null` = lido de perto, não é papel do governo: segue como qualquer arquivo. */
  async daFoto(quem: QuemMandou, foto: FotoDoPapel, oQue: PapelDoGoverno): Promise<RespostaDoLeitor> {
    const s = servicoDoGoverno(this.moduleRef);
    if (!s) return null;
    try {
      const e = await this.ferramentas.escopo(quem.tenantId, quem.colaboradorId, quem.telefone);
      if (!e) return null;
      // CG-12: do arquivo que a gerência manda, nada se lê nem se guarda.
      if (e.nivel !== 'presidente') {
        await this.falar(quem.telefone, P.gerente);
        return 'tratada';
      }
      const cartao = await this.comOLendo(quem.telefone, () => this.ler(s, e, foto, oQue));
      if (!cartao) return null;
      await this.mandar(e, quem.telefone, cartao);
      // O que a própria pessoa escreveu junto do arquivo ainda vai à IA, com a nota do que o cartão já respondeu.
      return !foto.encaminhada && foto.legenda?.trim() ? { nota: notaDoPapelDoGoverno(cartao.memoria), visto: VISTO } : 'tratada';
    } catch (err) {
      return this.recusar(quem.telefone, err);
    }
  }

  private async ler(s: GovernoMisterService, e: EscopoDoMister, foto: FotoDoPapel, oQue: PapelDoGoverno): Promise<CartaoDoGoverno | null> {
    const u = pessoaDoGoverno(e);
    const arquivo = { buffer: foto.buffer, originalname: NOME_DO_ARQUIVO };
    const agora = new Date();
    return oQue === 'certidao'
      ? cartaoDaCertidao(await s.certidoes.ler(u, {}, arquivo, agora, { conferirTeto: true }), { midia: foto.id, hash: sha256(foto.buffer) }, hojeISO())
      : cartaoDoRelatorio(await s.relatorio.ler(u, arquivo, agora, { conferirTeto: true }), { midia: foto.id }, hojeISO());
  }

  /** A leitura leva até um minuto e meio: passados uns segundos, a pessoa sabe que está lendo. */
  private async comOLendo<R>(telefone: string, ler: () => Promise<R>): Promise<R> {
    const aviso = setTimeout(() => void this.falar(telefone, P.lendo).catch((err) => this.logger.warn(`o "lendo" não saiu — ${semOsDados(err)}`)), this.demoraMs);
    try {
      return await ler();
    } finally {
      clearTimeout(aviso);
    }
  }

  /** O cartão, com a proposta dele quando há o que confirmar. A lista comprida vai em mais de uma mensagem, e os botões na última. */
  private async mandar(e: EscopoDoMister, telefone: string, c: CartaoDoGoverno): Promise<void> {
    const guardar = { tenantId: e.tenantId, unidadeId: null, colaboradorId: e.colaboradorId, tipo: 'resposta' as const, texto: c.memoria };
    if (!c.pedido) {
      const link = c.rota && { titulo: ABRIR, url: `${enderecoDoApp()}${c.rota}` };
      await this.numero.enviar(telefone, { texto: c.linhas.join('\n'), ...(link ? { link } : {}) }, guardar);
      return;
    }
    const { parametros } = c.pedido;
    const acao = parametros.acao as AcaoDoGoverno;
    const p = await gravarPedido(this.propostas, e, acao, c.pedido);
    if (!p) return this.falar(telefone, P.guardando);
    const partes = emMensagens([...c.linhas, `\n${c.pergunta} ${P.valePor}`], CABE_COM_BOTOES).map((t) => t.trim());
    const ultima = partes.pop()!;
    for (const texto of partes) await this.numero.enviar(telefone, { texto });
    await this.numero.enviar(telefone, { texto: ultima, botoes: botoesDoPedidoDoGoverno({ id: p.id, procedimento: acao, parametros }) }, guardar);
  }

  // ─── A lista do Banco Central ────────────────────────────────────────────────────────

  /** O que a pessoa escreveu da lista que espera a resposta dela: "a do Banco Exemplo eu não conheço", ou "são todas nossas". */
  async prepararALista(e: EscopoDoMister, desconhecidas: readonly string[], hoje: string): Promise<PedidoDoGoverno | { erro: string }> {
    const [p] = linhas(await this.db.execute(sql`
      select parametros from mister_proposta
       where tenant_id = ${e.tenantId}::uuid and procedimento = 'guardar_lista_do_bc' and situacao = 'proposta' and vence_em > clock_timestamp()
         and parametros ->> 'colaboradorId' = ${e.colaboradorId}
       order by criada_em desc, id desc limit 1`));
    return p ? aListaComAResposta(p.parametros, desconhecidas, hoje) : { erro: T.semLista };
  }

  /**
   * "É nossa", "São nossas" e "Não conheço": a resposta entra na proposta, e só então ela é autorizada. A lista fica como foi lida, e o
   * segundo toque, se o primeiro não chegou ao fim, vale no lugar dele.
   */
  async responderALista(acao: 'nossas' | 'desconheco', id: string, quem: QuemTocou): Promise<boolean> {
    if (!quem.vinculos.length) return false;
    const [p] = linhas(await this.db.execute(sql`
      select tenant_id::text as "tenantId", parametros ->> 'colaboradorId' as dono, (parametros ->> 'novas')::int as novas,
             situacao = 'proposta' and vence_em > clock_timestamp() as aberta
        from mister_proposta
       where id = ${id}::uuid and procedimento = 'guardar_lista_do_bc'
         and tenant_id in (${sql.join(quem.vinculos.map((v) => sql`${v.tenantId}::uuid`), sql`, `)})`));
    const v = quem.vinculos.find((x) => x.tenantId === p?.tenantId);
    if (!p || !v) return false;
    const dizer = async (texto: string): Promise<true> => {
      await this.falar(quem.telefone, texto);
      return true;
    };
    try {
      if (p.dono !== v.colaboradorId) return await dizer(TEXTOS_DAS_ACOES.naoDisponivel);
      if (!p.aberta) return await dizer(P.venceu);
      // São várias, e o botão não diz qual: quem diz é a pessoa.
      if (acao === 'desconheco' && p.novas !== 1) return await dizer(P.qualDelas);
      if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return true;
      const respondeu = linhas(await this.db.execute(sql`
        update mister_proposta set parametros = parametros || ${JSON.stringify({ resposta: acao })}::jsonb
         where id = ${id}::uuid and tenant_id = ${v.tenantId}::uuid and situacao = 'proposta' and vence_em > clock_timestamp()
        returning id`));
      return respondeu.length ? await this.propostas.responder(idDoBotao(id, true), quem) : await dizer(P.venceu);
    } catch (err) {
      await this.recusar(quem.telefone, err);
      return true;
    }
  }

  // ─── Guardar ─────────────────────────────────────────────────────────────────────────

  /**
   * O que a pessoa autorizou, pelo serviço da tela, que confere tudo de novo. As recusas dele sobem como vieram: quem as escreve é
   * `MisterGovernoService.executar`. `chave`: a da proposta, para o mesmo pedido nunca gravar duas vezes.
   */
  async executar(s: GovernoMisterService, p: { id: string; procedimento: string; parametros: any }, e: EscopoDoMister, chave: string): Promise<{ feita: boolean; texto: string }> {
    const u = pessoaDoGoverno(e);
    const d = p.parametros ?? {};
    const agora = new Date();
    const naoDeu = (texto: string) => ({ feita: false, texto: `${texto}.` });

    if (p.procedimento === 'guardar_lista_do_bc') {
      const itens = d.resposta ? responderAsNovas(d.itens, d.resposta === 'nossas') : d.itens;
      const lista = listaParaGuardar({ itens, traz: d.traz }, (await ultimaListaDoBc(this.db, e.tenantId)).itens);
      if (typeof lista === 'string') return naoDeu(P[lista]);
      const r = await s.caixas.relatorio(u, { chave, ...lista }, agora);
      return { feita: true, texto: fraseDaLista(lista.resultado === 'estranho', r.caixa.lembrete, hojeISO()) };
    }

    const certidao = String(d.certidao ?? '');
    if (p.procedimento === 'certidao_nao_saiu') {
      const r = await s.certidoes.naoSaiu(u, certidao, { chave, dia: d.dia, motivo: d.motivo }, agora);
      return { feita: true, texto: fraseDoNaoSaiu(d.dia, !!r.certidao.contador) };
    }
    const arquivo = await this.deNovo(d);
    if (!arquivo) return naoDeu(P.semArquivo);
    await s.certidoes.enviar(u, certidao, { chave, ...d.lido }, arquivo, agora);
    return { feita: true, texto: await this.oQueFicou(s, p.id, e, certidao, agora) };
  }

  /** O arquivo outra vez, só se for o MESMO que foi lido. */
  private async deNovo(d: { midia?: unknown; hash?: unknown }): Promise<ArquivoEnviado | null> {
    const a = await this.numero.baixarMidia(String(d.midia ?? '')).catch(() => null);
    return a?.buffer?.length && sha256(a.buffer) === d.hash ? { buffer: a.buffer, originalname: NOME_DO_ARQUIVO } : null;
  }

  /** A certidão já está guardada: o que falhar daqui em diante só deixa a frase mais curta. */
  private async oQueFicou(s: GovernoMisterService, propostaId: string, e: EscopoDoMister, certidao: string, agora: Date): Promise<string> {
    try {
      // Os campos lidos, com o CNPJ e o número, agora moram na certidão.
      await this.db.execute(sql`update mister_proposta set parametros = parametros - 'lido' where id = ${propostaId}::uuid and tenant_id = ${e.tenantId}::uuid`);
      return fraseDaGuardada(await s.retrato(e.tenantId, agora), certidao);
    } catch (err) {
      this.logger.warn(`a certidão foi guardada, e o resumo dela não saiu — ${codigoDoErro(err)}`);
      return P.guardada;
    }
  }

  // ─── Miúdos ──────────────────────────────────────────────────────────────────────────

  private async falar(telefone: string, texto: string, link?: { titulo: string; url: string }): Promise<void> {
    await this.numero.enviar(telefone, { texto, ...(link ? { link } : {}) });
  }

  /** A recusa da tela vira a frase dela; o erro de verdade vai ao log, sem o que estava no arquivo. */
  private async recusar(telefone: string, err: unknown): Promise<'tratada'> {
    const frase = motivoDaTela(err);
    if (!frase) this.logger.error(`o papel do governo não andou — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
    const guardada = codigoDe(err) === 'JA_GUARDADA' ? ((err as HttpException).getResponse() as any)?.details?.certidaoId : null;
    const link = guardada ? { titulo: ABRIR, url: `${enderecoDoApp()}/vencimentos?certidao=${guardada}` } : undefined;
    await this.falar(telefone, frase ?? P.falhou, link).catch((e) => this.logger.warn(`a resposta do papel do governo não saiu — ${semOsDados(e)}`));
    return 'tratada';
  }
}
