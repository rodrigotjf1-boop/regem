import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { horaNoFuso } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehDia } from '../../common/regras-escala';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { fraseDoLancamento } from '../agenda-obrigacoes/agenda-na-conversa';
import { guiaNaTela } from '../agenda-obrigacoes/agenda-na-tela';
import { acoesDaObrigacao } from '../agenda-obrigacoes/agenda.regras';
import { nomeNaMensagem } from '../agenda-obrigacoes/agenda.textos';
import { avisosEmVigor } from '../agenda-obrigacoes/ajustes-da-agenda';
import { ArquivosDaAgendaService, ondeEntra } from '../agenda-obrigacoes/arquivos-da-agenda.service';
import { BaseDaAgenda } from '../agenda-obrigacoes/base-da-agenda.service';
import { CaixaDaAgendaService } from '../agenda-obrigacoes/caixa-da-agenda.service';
import { ContadorDaAgendaService } from '../agenda-obrigacoes/contador-da-agenda.service';
import { GuiasDaAgendaService, paraAsContas } from '../agenda-obrigacoes/guias.service';
import type { GuiaDoArquivo } from '../agenda-obrigacoes/leitura-da-guia';
import type { Obrigacao } from '../agenda-obrigacoes/obrigacao-da-agenda';
import { OBRIGACOES, type Tipo } from '../agenda-obrigacoes/obrigacoes';
import { PerguntaAoContadorService } from '../agenda-obrigacoes/pergunta-ao-contador.service';
import { pilhaSemOsDados, semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { UUID } from '../contas-a-pagar/contas.comum';
import { PinDasContasService } from '../contas-a-pagar/pin-das-contas.service';
import { MidiaService } from '../midia/midia.service';
import { FRASES_DO_PAPEL_DE_SAUDE } from '../vencimentos/leitura-do-papel';
import { enderecoDoApp } from './link-de-conferencia';
import {
  daMarca, lerToque, notaDaGuia, PROCEDIMENTO_DE_LANCAR_A_GUIA, respostaDaGuia, respostaDoDecimo, resumoDeLancarAGuia, textoDoCaixa, TEXTOS_DA_AGENDA_NA_CONVERSA as T, TEXTOS_DA_PERGUNTA as P,
  VISTO_DA_GUIA, type ToqueDaAgenda,
} from './mister-agenda';
import { BOTOES_DA_AGENDA as B, daEmpresa, PREFIXO_DA_AGENDA } from './mister-avisos-agenda';
import { motivoDaTela, usuarioDaTela } from './mister-contas.service';
import { FEITO_NAS_CONTAS, PRAZO_DO_PIN_MIN, textoDoLinkDasContas } from './mister-contas';
import { MisterDocumentosService } from './mister-documentos.service';
import { MisterEntradaService, type MidiaDoMister, type QuemMandou, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import type { RespostaDoLeitor } from './mister-leitor.service';
import { MisterNumeroService } from './mister-numero.service';
import { TEXTOS_DA_SESSAO } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';
import { esperaOPin } from './mister-sessao';
import { MisterVigiaService } from './mister-vigia.service';
import type { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AGENDA DE IMPOSTOS PELO MISTER (fase O3; os textos e as regras em `mister-agenda.ts`). Fala com os mesmos serviços da tela Financeiro ›
// Impostos e obrigações, como a pessoa, e só com o presidente (AO-15).
//
//  • Só na nuvem e com `AGENDA_OBRIGACOES` ligada. Nada aqui paga, apura ou transmite: lançar a guia vira uma proposta de PIN, e quem
//    confirma é quem pediu, na página do Regem.
//  • Cada toque confere de novo a pessoa e a obrigação: o botão é de uma mensagem que pode ter dias.
//  • A pergunta ao contador só sai com o toque da pessoa, e para o contato que ela viu.
//  • O que está escrito numa guia é dado de outra pessoa. O que se diz dela sai da conferência da tela.

/** Os toques que não mudam nada nem mostram valor: não esperam o PIN da sessão. */
const SEM_EFEITO: readonly string[] = ['ver', 'agoranao', 'cuido'];
type NaoDeu = { feita: false; texto: string };
const nao = (texto: string): NaoDeu => ({ feita: false, texto });
/** A recusa da tela, no meio de uma frase. */
const noMeio = (frase: string): string => `${frase.charAt(0).toLowerCase()}${frase.slice(1)}`;
const tipoDe = (obrigacaoId: string): Tipo => obrigacaoId.split('.')[0] as Tipo;
const podePerguntar = (o: Obrigacao): boolean => acoesDaObrigacao(o, true).includes('perguntar');

@Injectable()
export class MisterAgendaService implements OnModuleInit {
  private readonly logger = new Logger('MisterAgenda');
  /** Depois disto sem resposta, a pessoa lê que a leitura está andando (a spec encurta). */
  demoraMs = 12_000;
  /** A foto que a agenda já olhou e devolveu: os documentos, que vêm depois, não perguntam de novo. */
  private readonly olhadas = new WeakSet<MidiaDoMister>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly entrada: MisterEntradaService,
    private readonly documentos: MisterDocumentosService,
    private readonly numero: MisterNumeroService,
    private readonly vigia: MisterVigiaService,
    private readonly pin: PinDasContasService,
    private readonly midia: MidiaService,
    private readonly base: BaseDaAgenda,
    private readonly arquivos: ArquivosDaAgendaService,
    private readonly guias: GuiasDaAgendaService,
    private readonly perguntas: PerguntaAoContadorService,
    private readonly caixa: CaixaDaAgendaService,
    private readonly ajustes: ContadorDaAgendaService,
  ) {}

  onModuleInit(): void {
    this.entrada.registrarBotao(PREFIXO_DA_AGENDA, (botaoId, quem) => this.tocar(botaoId, quem));
    this.propostas.registrarAgenda((p) => this.executar(p));
    this.documentos.registrarAgenda(async (quem, midia, bytes) => (await this.daFoto(quem, midia, bytes)) !== null);
  }

  private async dizer(telefone: string, r: Resposta | string): Promise<true> {
    try {
      await this.numero.enviar(telefone, typeof r === 'string' ? { texto: r } : r);
    } catch (e: any) {
      this.logger.warn(`uma resposta da agenda não saiu: ${e?.motivo ?? semOsDados(e)}`);
    }
    return true;
  }

  /** A recusa da tela é dita como ela é; o erro de verdade vai ao log, sem os dados. */
  private recusa(err: unknown, oQue: string): string {
    const motivo = motivoDaTela(err);
    if (!motivo) this.logger.error(`${oQue} falhou: ${semOsDados(err)}`, pilhaSemOsDados(err));
    return !motivo ? T.falhou : motivo.codigo === 'GUIA_SEM_VALOR' ? T.semValor : motivo.frase;
  }

  // ── o toque num botão da agenda ───────────────────────────────────────────────────────

  /** Devolve se achou de que o botão fala. A pessoa e a obrigação são conferidas de novo a cada toque. */
  async tocar(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const toque = lerToque(botaoId);
    if (!toque) return false;
    if (toque.acao === 'deixa') return this.dizer(quem.telefone, T.certo);
    if (!agendaObrigacoesLigada()) return this.dizer(quem.telefone, T.desligada);
    const v = daMarca(toque.marca, quem.vinculos);
    if (!v) return false;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || e.nivel !== 'presidente') return this.dizer(quem.telefone, T.semAcesso);
    if (!SEM_EFEITO.includes(toque.acao) && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return true;
    try {
      const r = await this.fazer(toque, e, quem.telefone);
      if (r === false) return false;
      return r === null ? true : this.dizer(quem.telefone, typeof r === 'string' || !r.botoes ? r : { ...r, botoes: daEmpresa(e.tenantId, r.botoes) });
    } catch (err) {
      return this.dizer(quem.telefone, this.recusa(err, `o toque "${toque.acao}"`));
    }
  }

  /** O que cada botão faz. `null` = a resposta já saiu (o link do PIN); `false` = botão que ninguém conhece. */
  private async fazer({ acao, partes: [o = '', resto = ''] }: ToqueDaAgenda, e: EscopoDoMister, telefone: string): Promise<Resposta | string | null | false> {
    const user = usuarioDaTela(e);
    switch (acao) {
      case 'pergunta': return this.perguntar(e, o);
      case 'manda': {
        const m = await this.perguntas.mandar(user, null, o, { contato: resto || null });
        await this.ciente(e, o);
        return P.mandei({ tipo: tipoDe(o) }, m);
      }
      case 'perguntas': return { texto: P.perguntas(await this.perguntas.preparar(user, null, o)), botoes: [B.mandarAoContador(o), B.deixa()] };
      case 'cuido': return this.euCuido(e, o, resto === 'comigo');
      case 'lancar': return UUID.test(o) && resto ? this.pedirOPin(e, telefone, o, resto) : false;
      case 'agoranao': {
        const achada = await this.guiaDe(e, o);
        return achada && achada.g.agora !== 'chegou' ? T.jaNasContas : T.agoraNao;
      }
      case 'ver': {
        const { o: esta } = await this.base.achar(user, null, o);
        return { texto: T.ver(nomeNaMensagem(esta)), link: { titulo: 'Abrir a agenda', url: `${enderecoDoApp()}/financeiro?obrigacao=${encodeURIComponent(esta.id)}` } };
      }
      case 'caixa': return textoDoCaixa(await this.caixa.caixa(user));
      case 'decimo': return this.oDecimo(e);
      case 'decimotodomes': return this.lembrarODecimo(e);
      case 'lembra': return ehDia(o) ? this.lembrarDoCaixa(e, o) : false;
      default: return false;
    }
  }

  // ── a pergunta ao contador ────────────────────────────────────────────────────────────

  /** Com o contato que o presidente confirmou com o PIN, o toque manda. Com outro, a pessoa olha antes para quem vai; sem o WhatsApp da loja, recebe o texto. */
  private async perguntar(e: EscopoDoMister, obrigacaoId: string): Promise<Resposta | string> {
    const user = usuarioDaTela(e);
    const p = await this.perguntas.preparar(user, null, obrigacaoId);
    if (p.contato === 'mudou') return P.contatoMudou;
    if (!p.peloRegem) return { texto: P.pronta(p), link: { titulo: 'Abrir o WhatsApp', url: p.link } };
    if (p.contato !== 'confirmado') return { texto: P.confira(p), botoes: [B.podeMandar(obrigacaoId, p.marca), B.deixa()] };
    const m = await this.perguntas.mandar(user, null, obrigacaoId);
    await this.ciente(e, obrigacaoId);
    return P.mandei(p.obrigacao, m);
  }

  /** A pessoa já tratou: o cartão da obrigação sai da espera dela. O aviso continua aberto enquanto a obrigação estiver. */
  private async ciente(e: EscopoDoMister, obrigacaoId: string): Promise<void> {
    await this.db.execute(sql`
      update mister_aviso set dados = jsonb_set(coalesce(dados, '{}'::jsonb), '{cientes}', coalesce(dados -> 'cientes', '[]'::jsonb) || to_jsonb(${e.colaboradorId}::text))
       where tenant_id = ${e.tenantId}::uuid and situacao = 'aberto' and dados ->> 'obrigacaoId' = ${obrigacaoId}
         and not coalesce(dados -> 'cientes', '[]'::jsonb) @> to_jsonb(${e.colaboradorId}::text)`);
  }

  /** "Eu cuido": a pergunta desta obrigação fecha e não volta. O aviso do último dia seguro é obrigatório: só fica visto. */
  private async euCuido(e: EscopoDoMister, obrigacaoId: string, estaComigo: boolean): Promise<string> {
    const resposta = JSON.stringify({ resposta: 'cuido', respondidoPor: e.colaboradorId });
    await this.db.execute(sql`
      update mister_aviso
         set situacao = 'resolvido', resolvido_em = clock_timestamp(),
             dados = coalesce(dados, '{}'::jsonb) || ${resposta}::jsonb || jsonb_build_object('respondidoEm', clock_timestamp())
       where tenant_id = ${e.tenantId}::uuid and situacao = 'aberto' and tipo in ('obrigacao_sem_guia', 'obrigacao_declaracao') and dados ->> 'obrigacaoId' = ${obrigacaoId}`);
    await this.ciente(e, obrigacaoId);
    return T.cuido(estaComigo ? 'comigo' : OBRIGACOES[tipoDe(obrigacaoId)]?.guia ? 'guia' : 'recibo');
  }

  // ── o 13º e o lembrete ────────────────────────────────────────────────────────────────

  private async oDecimo(e: EscopoDoMister): Promise<Resposta> {
    const user = usuarioDaTela(e);
    const { ajuste } = await this.base.vista(user, null);
    return respostaDoDecimo(await this.caixa.decimoTerceiro(user, null), avisosEmVigor(ajuste.avisos).decimo === true);
  }

  /** O mesmo ajuste da tela: quem lembra todo dia 5 é o aviso da agenda. */
  private async lembrarODecimo(e: EscopoDoMister): Promise<string> {
    const user = usuarioDaTela(e);
    const { ajuste } = await this.base.vista(user, null);
    if (avisosEmVigor(ajuste.avisos).decimo !== true) await this.ajustes.mudarAjustes(user, { versao: ajuste.versao, avisos: { decimo: true } });
    return T.decimoLigado;
  }

  /** O lembrete de um dia é o do Mister, que a pessoa vê e apaga em Jeito e memória. */
  private async lembrarDoCaixa(e: EscopoDoMister, dia: string): Promise<string> {
    if (!(await this.vigia.ligado(e.tenantId))) return T.lembreteDesligado;
    const r = await this.vigia.lembrar({ tenantId: e.tenantId, colaboradorId: e.colaboradorId }, T.lembreteDoCaixa, `${dia}T09:00`, new Date());
    return r.ok ? T.marquei(r.quando) : r.erro;
  }

  // ── lançar a guia: o que pede o PIN de aprovação ──────────────────────────────────────

  private async guiaDe(e: EscopoDoMister, guiaId: string): Promise<{ o: Obrigacao; g: Obrigacao['guias'][number]; lojas: { id: string; nome: string }[] } | null> {
    const v = await this.base.vista(usuarioDaTela(e), null);
    for (const o of v.obrigacoes) {
      const g = o.guias.find((x) => x.id === guiaId);
      if (g) return { o, g, lojas: v.lojas };
    }
    return null;
  }

  private async temPin(e: { tenantId: string; colaboradorId: string }): Promise<boolean> {
    return (await this.pin.pagina(e)).tipo !== 'criar';
  }

  /**
   * A proposta de quem pediu, com o link da página do PIN: uma por guia. Pedir de novo troca a que esperava, e o link dela deixa de valer
   * (V125). A guia que não bate com a agenda nunca chega aqui: a pessoa lê por quê.
   */
  private async pedirOPin(e: EscopoDoMister, telefone: string, guiaId: string, versao: string): Promise<Resposta | string | null> {
    const achada = await this.guiaDe(e, guiaId);
    if (!achada || achada.g.agora === 'descartada') return T.sumiu;
    const { o, g, lojas } = achada;
    if (g.agora !== 'chegou') return T.jaNasContas;
    if (g.resultado.situacao !== 'confere' || g.versao !== versao) {
      const cartao = respostaDaGuia(o, guiaNaTela(g, o.fuso), { comBotoes: true, podePerguntar: podePerguntar(o) });
      return g.versao === versao ? cartao : { ...cartao, texto: `${T.mudou}\n\n${cartao.texto}` };
    }
    if (!(await this.temPin(e))) return T.semPin;
    const { vencimento, lojaId, valorCentavos } = paraAsContas(o, g);
    const centavos = e.verValores ? valorCentavos : null;
    const resumo = resumoDeLancarAGuia(o, { centavos, vencimento, loja: lojas.length > 1 ? (lojas.find((l) => l.id === lojaId)?.nome ?? null) : null });
    const avisoId = uuidDeChave('mister:agenda:', e.tenantId, ':', e.colaboradorId, ':', PROCEDIMENTO_DE_LANCAR_A_GUIA, ':', guiaId);
    const prop = await this.propostas.gravarDaConversa(
      e.tenantId, o.lojaId, avisoId, PROCEDIMENTO_DE_LANCAR_A_GUIA, 'pin',
      { colaboradorId: e.colaboradorId, nivel: e.nivel, loja: o.lojaId, resumo, guiaId, versao, valorCentavos: centavos }, PRAZO_DO_PIN_MIN,
    );
    if (!prop) return T.emAndamento;
    await this.propostas.enviarLink(prop.id, e.colaboradorId, telefone, textoDoLinkDasContas(resumo, horaNoFuso(new Date(prop.venceEm))));
    return null;
  }

  /** Depois do PIN certo: só quem pediu, com o acesso de AGORA. A guia que mudou vira "não deu", com o motivo, e nada fica pela metade. */
  async executar(p: { id: string; tenantId: string; nivel?: string | null; parametros: any; autorizadaPor: string | null }): Promise<{ feita: boolean; texto: string }> {
    const par = (p.parametros ?? {}) as Record<string, any>;
    if (!p.autorizadaPor || p.autorizadaPor !== String(par.colaboradorId ?? '')) return nao(T.soDeQuemPediu);
    if (!agendaObrigacoesLigada()) return nao(T.foiDesligada);
    if (p.nivel !== 'pin') return nao(T.pedeOPin);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    if (!e || e.nivel !== 'presidente') return nao(T.acessoMudou);
    const guiaId = String(par.guiaId ?? '');
    try {
      if (!(await this.temPin(e))) return nao(T.semPinAgora);
      const { conta } = await this.guias.lancarComOPinConferido(usuarioDaTela(e), null, guiaId, { versao: String(par.versao ?? '') });
      return { feita: true, texto: await this.oQueLancou(e, guiaId, conta.jaEstava) };
    } catch (err) {
      const motivo = motivoDaTela(err);
      if (!motivo) {
        this.logger.error(`o lançamento da guia, depois do PIN, falhou: ${semOsDados(err)}`, pilhaSemOsDados(err));
        return nao(T.naoConfirmado);
      }
      if (motivo.codigo === 'CONTA_SEGURADA') return nao(FEITO_NAS_CONTAS.continuaSegurada(Array.isArray(motivo.detalhes?.motivos) ? motivo.detalhes.motivos.map(String) : []));
      return nao(noMeio(motivo.frase));
    }
  }

  /** A conta já está lançada: o que falhar daqui só muda a frase. */
  private async oQueLancou(e: EscopoDoMister, guiaId: string, jaEstava: boolean): Promise<string> {
    try {
      const achada = await this.guiaDe(e, guiaId);
      if (achada) return fraseDoLancamento(achada.o, { vencimento: paraAsContas(achada.o, achada.g).vencimento, temPix: achada.g.lida.pix !== null, jaEstava });
    } catch (err) {
      this.logger.warn(`a guia foi lançada, e a releitura para a frase falhou: ${semOsDados(err)}`);
    }
    return T.lancada;
  }

  // ── a foto ou o PDF da guia ───────────────────────────────────────────────────────────

  /**
   * A guia que chegou na conversa: lida, conferida e guardada como a da tela, e a resposta com os botões. `null` = não é com a agenda (não é
   * uma guia, ou é de algo que ela não acompanha), e a foto segue o caminho de antes. Com algo escrito junto, a nota vai à IA.
   */
  async daFoto(quem: QuemMandou, midia: MidiaDoMister, bytes: Buffer): Promise<RespostaDoLeitor> {
    if (!agendaObrigacoesLigada() || this.olhadas.has(midia)) return null;
    this.olhadas.add(midia);
    const e = await this.ferramentas.escopo(quem.tenantId, quem.colaboradorId, quem.telefone);
    const basta = async (r: Resposta | string): Promise<'tratada'> => (await this.dizer(quem.telefone, r)) && 'tratada';
    if (!e || e.nivel !== 'presidente') return basta(T.guiaDoGerente);
    const falar = async (texto: string): Promise<void> => void (await this.dizer(quem.telefone, texto));
    if (await esperaOPin(this.db, this.propostas, falar, { tenantId: e.tenantId, colaboradorId: e.colaboradorId, telefone: quem.telefone, texto: TEXTOS_DA_SESSAO.fotoPedePin })) return 'tratada';
    try {
      const l = await this.comOLendo(quem.telefone, () => this.arquivos.ler({ tenantId: e.tenantId, unidadeId: quem.unidadeId }, bytes, { conferirTeto: false }));
      if (l.especie === 'sem_leitura') return await basta(T.naoLeu(l.motivo));
      if (l.especie === 'saude') return await basta(FRASES_DO_PAPEL_DE_SAUDE.conversa);
      if (l.especie === 'recibo') return await basta(T.recibo);
      if (l.especie !== 'guia') return null;
      const feita = await this.guardarAGuia(e, l, bytes);
      if (!feita) return null;
      await this.dizer(quem.telefone, feita.resposta);
      return feita.nome && midia.legenda?.trim() && !midia.encaminhada ? { nota: notaDaGuia(feita.nome), visto: VISTO_DA_GUIA } : 'tratada';
    } catch (err) {
      return basta(this.recusa(err, 'a guia que chegou na conversa'));
    }
  }

  /** `null` = a agenda não acompanha isto. Sem o nome: nada foi guardado, e a resposta diz por quê. */
  private async guardarAGuia(e: EscopoDoMister, l: GuiaDoArquivo, bytes: Buffer): Promise<{ resposta: Resposta | string; nome?: string } | null> {
    const user = usuarioDaTela(e);
    const { dela } = ondeEntra(l, (await this.base.vista(user, null)).obrigacoes, null);
    if (!dela) return l.tipo === 'parcelamento' ? { resposta: T.semParcelamento } : null;
    const { valorCentavos, linhaDigitavel, pixCopiaECola } = l.campos;
    if (!valorCentavos && !linhaDigitavel && !pixCopiaECola) return { resposta: T.semValor };
    const fotoRef = await this.guardarOArquivo(e.tenantId, bytes);
    if (!fotoRef) return { resposta: T.naoGuardou };
    let ligado = false;
    try {
      const { guia } = await this.guias.registrar(user, null, { obrigacaoId: dela.id, fotoRef, ...l.campos }, { ficaOArquivo: true });
      ligado = guia.id !== null && guia.fotoRef === fotoRef;
      const r = respostaDaGuia(dela, guia, { comBotoes: !(await this.numero.semJanela()), podePerguntar: podePerguntar(dela) });
      return { resposta: r.botoes ? { ...r, botoes: daEmpresa(e.tenantId, r.botoes) } : r, nome: nomeNaMensagem(dela) };
    } finally {
      // O arquivo que não ficou ligado a uma guia (a recusada, a que já estava, a de uma obrigação paga) sai do armazenamento.
      if (!ligado) await this.midia.remover(fotoRef).catch(() => false);
    }
  }

  private async guardarOArquivo(tenantId: string, bytes: Buffer): Promise<string | null> {
    try {
      return (await this.midia.uploadDocumento(tenantId, bytes)).url;
    } catch (err) {
      this.logger.warn(`o arquivo da guia não foi guardado: ${semOsDados(err)}`);
      return null;
    }
  }

  /** A leitura pode levar quase um minuto: depois de alguns segundos, a pessoa lê que ela está andando. */
  private async comOLendo<R>(telefone: string, ler: () => Promise<R>): Promise<R> {
    const relogio = setTimeout(() => void this.dizer(telefone, T.lendo), this.demoraMs);
    try {
      return await ler();
    } finally {
      clearTimeout(relogio);
    }
  }
}
