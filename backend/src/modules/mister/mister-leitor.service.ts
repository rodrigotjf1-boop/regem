import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { pode, podeAcessar } from '../../auth/permissoes';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados, semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { ModuloService } from '../modulo/modulo.service';
import { mimeDoPapel, sha256 } from '../vencimentos/arquivo-do-papel';
import { consumoDaConta } from '../vencimentos/leitor/contas';
import { leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { LeitorService, type LeituraDaTela } from '../vencimentos/leitor/leitor.service';
import { fotosEmPdf } from '../vencimentos/leitor/pdf-minimo';
import type { TextoParaMandar } from '../vencimentos/leitor/texto-para-mandar';
import { LIMITE_DO_PAPEL, diaSeguro, ehReservada, tipoDePapel } from '../vencimentos/vencimentos.regras';
import { VencimentosService, type ArquivoEnviado, type Loja } from '../vencimentos/vencimentos.service';
import { enderecoDoApp } from './link-de-conferencia';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import { PRAZO_DO_PAPEL_LIDO_MIN } from './mister-acoes-vencimentos';
import { MisterEntradaService, type QuemMandou, type QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { MisterFiscalizacaoService } from './mister-fiscalizacao.service';
import {
  PREFIXO_DO_PAPEL,
  SEM_CONTA,
  SEM_ID,
  TEXTOS_DO_PAPEL as T,
  botoesDaLoja,
  botoesDoPapelLido,
  botoesDoPreco,
  botoesDoSuspeito,
  cartaoDoPapel,
  cartaoNaMemoria,
  comALeitura,
  ehToqueDaCaixa,
  guardeiOPapel,
  lerBotaoDoPapel,
  lerPapelNaConversa,
  lojaDita,
  notaDoCartao,
  paginasDasDuas,
  papelVazio,
  perguntaDaLoja,
  perguntaDoPapel,
  perguntaOQueE,
  podemSerOMesmoPapel,
  renovaSozinho,
  resumoDoPapelLido,
  textoDoPreco,
  textoDoSuspeito,
  type Botao,
  type FonteDoPapel,
  type Limpar,
  type PapelNaConversa,
  type ToqueNoPapel,
  type VisaoDoPapel,
} from './mister-leitor';
import { limparPara } from './mister-leitor-respostas';
import type { OQueViu } from './mister-midia.regras';
import { motivoDaTela } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';
import { idDoBotao } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';
import type { Resposta } from './mister.regras';
import { presidenteRecebe } from './presidente-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAPEL DA LOJA NA CONVERSA (leitor de documentos, fase LD3; os textos, as regras e os botões em `mister-leitor.ts`). Só na nuvem e com
// `LEITOR_DE_PAPEIS` ligada. Lê, conta e guarda pelos mesmos serviços da tela Vencimentos, como a pessoa: a loja dela, o papel dela e as
// mesmas recusas.
//
//  • A foto chega → o papel é lido → a pessoa recebe o cartão com o que ele diz e os botões. O que fica à espera do toque mora numa
//    proposta `guardar_papel`, com o papel em `lido`: é ela que diz de quem é o papel, o que a mensagem mostrou e até quando vale.
//  • Cada cartão tem a sua proposta. A leitura de novo, a correção e a outra página fazem outra, e a antiga deixa de valer: o botão só
//    faz o que a mensagem dele mostrou (V125).
//  • Guardar e ler o papel comprido pedem o toque de quem mandou, com o acesso de agora. Nada aqui paga, lança ou manda para fora.
//  • O texto do papel nunca vai para o log nem para a memória da conversa.

/** Quem fala com o leitor pela conversa: a pessoa da tela, com a loja e as permissões dela. */
export type PessoaDoLeitor = AuthUser & { porOnde: 'whatsapp'; recebidoEm?: Date };
export const pessoaDoLeitor = (e: EscopoDoMister, recebidoEm?: Date): PessoaDoLeitor => ({
  tenantId: e.tenantId,
  colaboradorId: e.colaboradorId,
  categoria: e.nivel,
  unidadeId: e.presa ?? null,
  nome: e.nome,
  permissoes: e.permissoes,
  porOnde: 'whatsapp',
  ...(recebidoEm ? { recebidoEm } : {}),
});

/** A foto ou o PDF que acabou de chegar. */
export interface FotoDoPapel {
  id: string;
  buffer: Buffer;
  /** A hora em que a mensagem chegou: é a ordem das páginas. */
  em: Date;
  legenda: string | null;
  encaminhada: boolean;
}
/** O que o leitor fez da foto: já respondeu, respondeu e a pessoa pediu mais alguma coisa junto, ou não é com ele (`null`). */
export type RespostaDoLeitor = 'tratada' | { nota: string; visto: OQueViu } | null;

/** O que a pessoa recebe: o cartão, com a proposta dele, ou uma frase. */
export interface RespostaDoPapel {
  resposta: Resposta;
  cartao?: { id: string; resumo: string; lojaId: string | null };
  /** Não deu agora e pode dar depois: o que a pessoa tocou continua de pé. */
  deNovo?: true;
}
/** O papel com a conta do servidor, pronto para mostrar ou guardar. */
export interface PapelConferido {
  p: PapelNaConversa;
  v: VisaoDoPapel;
  hoje: string;
}
/** O último papel que a pessoa mandou. `recusado` = ela tocou no outro botão ("Corrigir", "Agora não", "Descartar"). */
export interface PapelEmConversa {
  id: string;
  p: PapelNaConversa;
  recusado: boolean;
  em: Date;
  resumo: string;
}
export type BotaoDoPapel = { acao: ToqueNoPapel; id: string; resto: string | null };
interface PropostaDoPapel {
  id: string;
  tenantId: string;
  dono: string;
  situacao: string;
  venceu: boolean;
  parametros: any;
}

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const NOME_DO_ARQUIVO = 'papel-pelo-mister';
/** O que vai à IA no lugar do que a foto mostra. */
const VISTO_DO_PAPEL: OQueViu = { resumo: 'um papel da loja', descricao: 'Papel da loja: o Regem leu e já respondeu com o cartão dele.', financeiro: false };
const LEITURA_VENCE_S = 180;
/** Até quando a foto seguinte ainda pode ser outra página do mesmo papel. */
const PAGINAS_ATE_MIN = 10;

@Injectable()
export class MisterLeitorService implements OnModuleInit {
  private readonly logger = new Logger('MisterLeitor');
  /** Quanto a conversa espera calada antes de dizer que está lendo. */
  demoraMs = 12_000;
  /** As leituras que seguem depois da resposta ao toque. */
  readonly emCurso = new Set<Promise<void>>();
  private daCaixa: ((b: BotaoDoPapel, quem: QuemTocou) => Promise<boolean>) | null = null;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly leitor?: LeitorService,
    @Optional() private readonly vencimentos?: VencimentosService,
    @Optional() private readonly modulos?: ModuloService,
    @Optional() private readonly entrada?: MisterEntradaService,
    // Quando o fiscal chega (fase QF4): o papel mandado ao presidente com uma visita aberta é o que o fiscal deixou. Sem ele, ou desligada, nada muda.
    @Optional() private readonly fiscalizacao?: MisterFiscalizacaoService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DO_PAPEL, (id, quem) => this.tocou(id, quem));
  }

  /** Os toques no aviso do papel que espera na caixa do presidente moram no `MisterLeitorCaixaService`. */
  registrarCaixa(f: (b: BotaoDoPapel, quem: QuemTocou) => Promise<boolean>): void {
    this.daCaixa = f;
  }

  ligado(): boolean {
    return leitorLigado() && !!this.leitor && !!this.vencimentos;
  }

  // ───────────────────────────── a foto que chega ─────────────────────────────

  /**
   * O PDF comprido, antes da leitura geral da conversa: que papel é, pelas primeiras páginas, e o preço de ler por inteiro. O que é só
   * do presidente vai para a caixa dele sem ler. `null` = segue o caminho de toda foto.
   */
  async antesDeLer(quem: QuemMandou, foto: FotoDoPapel): Promise<RespostaDoLeitor> {
    if (!this.ligado() || mimeDoPapel(foto.buffer) !== 'application/pdf') return null;
    const e = await this.escopoDaConversa(quem);
    if (!e) return null;
    let antes: Awaited<ReturnType<LeitorService['antesDoPreco']>>;
    try {
      antes = await this.leitor!.antesDoPreco(pessoaDoLeitor(e), { buffer: foto.buffer, originalname: NOME_DO_ARQUIVO });
    } catch (err) {
      // O arquivo que nenhuma leitura abre (passa de 10 MB) se diz agora; o erro de verdade segue o caminho de sempre.
      if (motivoDaTela(err)) return this.recusar(quem.telefone, err);
      this.logger.warn(`a primeira olhada no PDF não saiu — ${semOsDados(err)}`);
      return null;
    }
    if (!antes) return null;
    return antes.situacao === 'saude' ? this.responderSaude(quem) : this.receber(quem, foto, antes);
  }

  /** A foto que a leitura geral reconheceu como papel da loja. */
  async daFoto(quem: QuemMandou, foto: FotoDoPapel): Promise<RespostaDoLeitor> {
    return this.ligado() ? this.receber(quem, foto, null) : null;
  }

  /** Exame, atestado e laudo: nada foi lido nem guardado, e a pessoa sabe o que fazer. */
  async responderSaude(quem: QuemMandou): Promise<'tratada'> {
    const e = await this.escopoDaConversa(quem);
    await this.numero.enviar(quem.telefone, e ? this.deSaude(e).resposta : { texto: T.saude });
    return 'tratada';
  }

  /**
   * A conta de luz, água ou gás que os documentos já trataram como conta a pagar: daqui sai o consumo do mês, com o botão de guardar. A
   * pessoa já foi respondida, então sem consumo para guardar, ou sem conseguir ler, não sai outra mensagem.
   */
  async oConsumoDaConta(quem: QuemMandou, foto: FotoDoPapel): Promise<void> {
    if (!this.ligado()) return;
    try {
      const o = await this.deQueLoja(quem, foto);
      if (!o?.loja) return;
      const lida = await this.leitor!.ler(o.user, o.unidade, { unidadeId: o.loja.id }, { buffer: foto.buffer, originalname: NOME_DO_ARQUIVO });
      if (lida.situacao !== 'lido' || !('leitura' in lida) || !lida.leitura.ficha || !consumoDaConta(lida.tipo, lida.leitura.ficha.campos)) return;
      const r = await this.oQueDeu(o.user, o.e, o.p, lida);
      if (r?.cartao) await this.mandar(o.e, quem.telefone, r);
    } catch (err) {
      if (!motivoDaTela(err)) this.logger.warn(`o consumo da conta não foi lido — ${semOsDados(err)}`);
    }
  }

  /** Quem mandou, as lojas que ele alcança e a loja do papel (a única dele ou a da legenda). `null` = não é com o leitor. */
  private async deQueLoja(quem: QuemMandou, foto: FotoDoPapel): Promise<{ e: EscopoDoMister; user: PessoaDoLeitor; unidade: string | null; lojas: Loja[]; loja: Loja | null; p: PapelNaConversa } | null> {
    const e = await this.escopoDaConversa(quem);
    if (!e) return null;
    const user = pessoaDoLeitor(e, foto.em);
    const unidade = e.presa ?? null;
    const lojas = await this.vencimentos!.lojasDe(user, unidade);
    if (!lojas.length) return null;
    const loja = lojas.length === 1 ? lojas[0] : foto.encaminhada ? null : lojaDita(foto.legenda, lojas);
    const fonte: FonteDoPapel = { de: 'foto', midias: [{ id: foto.id, em: foto.em.getTime() }], hash: sha256(foto.buffer), jpeg: mimeDoPapel(foto.buffer) === 'image/jpeg' };
    return { e, user, unidade, lojas, loja, p: { ...papelVazio(fonte), lojaId: loja?.id ?? null, loja: loja?.nome ?? null } };
  }

  /** O caminho da foto: de que loja é, a leitura (ou o preço), e a resposta. O papel nunca segue como foto comum por causa de um erro. */
  private async receber(quem: QuemMandou, foto: FotoDoPapel, sabido: { tipo: string; paginas: number } | null): Promise<RespostaDoLeitor> {
    try {
      const o = await this.deQueLoja(quem, foto);
      if (!o) return null;
      const { e, user, unidade, loja } = o;
      const p = { ...o.p, tipo: sabido?.tipo ?? null, paginas: sabido?.paginas ?? null };
      const r = loja
        ? await this.comOLendo(quem.telefone, async () => {
            const arquivo = { buffer: foto.buffer, originalname: NOME_DO_ARQUIVO };
            const soDoPresidente = !!sabido && e.nivel !== 'presidente' && ehReservada(tipoDePapel(sabido.tipo)?.categoria);
            const lida = soDoPresidente
              ? await this.leitor!.mandar(user, unidade, { unidadeId: loja.id, tipo: sabido!.tipo }, arquivo)
              : await this.leitor!.ler(user, unidade, { unidadeId: loja.id }, arquivo);
            return this.oQueDeu(user, e, p, lida);
          })
        : await this.cartao(user, e, p);
      if (!r) return null;
      await this.mandar(e, quem.telefone, r);
      // O que a própria pessoa escreveu junto do papel ainda vai à IA, com a nota do que o cartão já respondeu.
      return r.cartao && !foto.encaminhada && foto.legenda?.trim() ? { nota: notaDoCartao(r.cartao.resumo), visto: VISTO_DO_PAPEL } : 'tratada';
    } catch (err) {
      return this.recusar(quem.telefone, err);
    }
  }

  private escopoDaConversa(quem: Pick<QuemMandou, 'tenantId' | 'colaboradorId' | 'telefone'>): Promise<EscopoDoMister | null> {
    return this.ferramentas.escopo(quem.tenantId, quem.colaboradorId, quem.telefone);
  }

  /** A leitura leva até um minuto e meio: passados uns segundos, a pessoa sabe que está lendo. */
  private async comOLendo<R>(telefone: string, ler: () => Promise<R>): Promise<R> {
    const aviso = setTimeout(() => void this.falar(telefone, T.lendo).catch((e) => this.logger.warn(`o "lendo" não saiu — ${semOsDados(e)}`)), this.demoraMs);
    try {
      return await ler();
    } finally {
      clearTimeout(aviso);
    }
  }

  // ───────────────────────────── o que a leitura deu ─────────────────────────────

  /** A resposta ao que se leu. `null` = não é papel da loja: a foto segue como foto comum (no segundo plano, a pessoa espera uma resposta). */
  async oQueDeu(user: PessoaDoLeitor, e: EscopoDoMister, p: PapelNaConversa, lida: LeituraDaTela & { versaoLida?: string }, o: { emFundo?: boolean } = {}): Promise<RespostaDoPapel | null> {
    switch (lida.situacao) {
      case 'lido':
      case 'preco':
      case 'suspeito':
        return this.cartao(user, e, comALeitura(p, lida)!);
      case 'ja_guardado':
        return this.jaGuardado(user, e, lida);
      case 'mandado':
        return { resposta: { texto: [lida.aviso, lida.repetido ? T.jaMandado : (await this.oPresidenteRecebe(e, p.lojaId)) ? T.mandado : T.mandadoSemAviso, await this.fiscalizacao?.oPapelDaVisita(e, p.lojaId, p.fonte.hash)].filter(Boolean).join('\n\n') } };
      case 'saude':
        return this.deSaude(e);
      case 'so_presidente':
        return { resposta: { texto: lida.motivo } };
      case 'nao_e_papel':
        return o.emFundo ? { resposta: { texto: T.naoLido(lida.motivo ?? T.naoEPapel) } } : null;
      default:
        return { resposta: { texto: T.naoLido(lida.motivo) }, deNovo: true };
    }
  }

  private deSaude(e: EscopoDoMister): RespostaDoPapel {
    if (!podeAcessar(e.permissoes, 'ponto_gerencial') || !pode(e.permissoes, 'ponto', 'editar')) return { resposta: { texto: T.saude } };
    return { resposta: { texto: `${T.saude}\n\n${T.anoteOsDias}`, link: { titulo: 'Anotar os dias', url: `${enderecoDoApp()}/pessoas?afastamento=1` } } };
  }

  /** O mesmo arquivo já está em Vencimentos. Se os campos dele nunca foram lidos, oferece ler. */
  private async jaGuardado(user: PessoaDoLeitor, e: EscopoDoMister, lida: Extract<LeituraDaTela, { situacao: 'ja_guardado' }>): Promise<RespostaDoPapel> {
    const { papel, frase } = lida;
    return (await this.lerOGuardado(user, e, papel.id, `${frase} Os campos dele ainda não foram lidos.`)) ?? { resposta: { texto: T.jaGuardado(frase) } };
  }

  /** O papel que está em Vencimentos sem os campos lidos: sai o preço, com o "Ler". `null` = já foi lido, ou não dá para ler por aqui. */
  async lerOGuardado(user: PessoaDoLeitor, e: EscopoDoMister, papelId: string, antes = ''): Promise<RespostaDoPapel | null> {
    const { leitura: l, ...papel } = await this.leitor!.detalhe(user, e.presa ?? null, papelId);
    if (l?.situacao !== 'sem_ler' || !l.podeLer || !l.preco) return null;
    const fonte: FonteDoPapel = { de: 'guardado', papelId, hash: l.sha256, versaoLida: l.versaoLida };
    return this.cartao(user, e, { ...papelVazio(fonte), fase: 'preco', lojaId: papel.unidadeId, loja: papel.loja, tipo: papel.tipo, paginas: l.paginas, aLer: l.paginas, preco: l.preco }, antes);
  }

  /** O presidente recebe o aviso do papel que foi para a caixa? Sem conseguir ler, a frase não promete. */
  private async oPresidenteRecebe(e: EscopoDoMister, lojaId: string | null): Promise<boolean> {
    try {
      return await presidenteRecebe(this.db, this.modulos, e.tenantId, lojaId, 'papel_mandado');
    } catch (err) {
      this.logger.warn(`não deu para ver se o presidente recebe o aviso do papel — ${semOsDados(err)}`);
      return false;
    }
  }

  // ───────────────────────────── o cartão ─────────────────────────────

  /**
   * O cartão do papel e a proposta dele. `antes` = o que vai na frente do texto. A frase no lugar do cartão é o papel que não dá baixa
   * no que já está guardado, ou o que está sendo guardado agora.
   */
  async cartao(user: PessoaDoLeitor, e: EscopoDoMister, papel: PapelNaConversa, antes = ''): Promise<RespostaDoPapel> {
    let p = papel;
    let texto: string;
    let botoes: Botao[];
    let resumo: string;
    if (p.fase === 'loja') {
      const lojas = await this.vencimentos!.lojasDe(user, e.presa ?? null);
      botoes = botoesDaLoja(SEM_ID, lojas);
      texto = perguntaDaLoja(lojas, botoes.length > 0);
      resumo = resumoDoPapelLido(p);
    } else if (p.fase === 'preco') {
      [texto, botoes, resumo] = [textoDoPreco(p), botoesDoPreco(SEM_ID, p), resumoDoPapelLido(p)];
    } else if (p.fase === 'suspeito') {
      [texto, botoes, resumo] = [this.limpar(e)(textoDoSuspeito(p.aviso?.titulo ?? 'Não pague por este papel ainda', p.aviso?.linhas ?? [])), botoesDoSuspeito(SEM_ID), resumoDoPapelLido(p)];
    } else {
      const c = await this.conferido(user, e, await this.comOQueJaExiste(user, e, p));
      if ('resposta' in c) return c;
      p = c.p;
      botoes = botoesDoPapelLido(SEM_ID, p, c.v, await this.outraPagina(e, p));
      texto = cartaoDoPapel(p, c.v, c.hoje, this.limpar(e));
      resumo = resumoDoPapelLido(p, c.v.datas);
    }
    const id = await this.gravar(e, p, botoes, resumo);
    if (!id) return { resposta: { texto: T.guardando } };
    return { resposta: { texto: [antes, texto].filter(Boolean).join('\n\n'), botoes: comOId(botoes, id) }, cartao: { id, resumo, lojaId: p.lojaId } };
  }

  /** A proposta do cartão. `null` = a deste mesmo papel já foi autorizada e está sendo feita. */
  async gravar(e: EscopoDoMister, p: PapelNaConversa, botoes: readonly Botao[], resumo: string): Promise<string | null> {
    const alvo = p.fonte.de === 'foto' ? `foto:${p.fonte.midias.map((m) => m.id).join('+')}` : p.fonte.de === 'caixa' ? `caixa:${p.fonte.mandadoId}` : `guardado:${p.fonte.papelId}`;
    const g = await this.propostas.gravarDaConversa(
      e.tenantId,
      p.lojaId,
      uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', 'guardar_papel', ':', `${alvo}:empresa`),
      'guardar_papel',
      'botao',
      { acao: 'guardar_papel', colaboradorId: e.colaboradorId, nivel: e.nivel, lojaId: p.lojaId, loja: p.loja, tipo: p.tipo, lido: p, botoes, resumoDaAcao: resumo },
      PRAZO_DO_PAPEL_LIDO_MIN,
    );
    return g?.id ?? null;
  }

  /** O que o papel novo é do que a loja já tem. O que a pessoa já respondeu continua valendo enquanto o papel guardado for o mesmo. */
  private async comOQueJaExiste(user: PessoaDoLeitor, e: EscopoDoMister, p: PapelNaConversa): Promise<PapelNaConversa> {
    if (p.fonte.de === 'guardado' || p.como === 'novo' || !p.tipo || !p.lojaId) return p;
    const sozinho = renovaSozinho(p.tipo);
    const outro = sozinho || perguntaOQueE(p.tipo) ? await this.vencimentos!.emUsoDoTipo(user, e.presa ?? null, p.lojaId, p.tipo) : null;
    if (!outro) return { ...p, outro: null, como: null };
    return { ...p, outro, como: p.outro?.id === outro.id && p.como ? p.como : sozinho ? 'renova' : null };
  }

  /** O papel com a conta de agora: a mesma da tela, refeita a cada cartão e de novo antes de guardar. A frase é o que impede. */
  async conferido(user: PessoaDoLeitor, e: EscopoDoMister, p: PapelNaConversa): Promise<PapelConferido | RespostaDoPapel> {
    const loja = (await this.vencimentos!.lojasDe(user, e.presa ?? null)).find((l) => l.id === p.lojaId);
    if (!loja) return { resposta: { texto: T.semAcesso } };
    const { ficha, ...v } = await this.visao(user, e, p);
    if (p.como === 'renova' && p.outro) {
      const dia = v.datas.find((d) => d.decide)?.dia ?? null;
      if (dia && p.outro.venceEm && dia <= p.outro.venceEm) return { resposta: { texto: T.jaTemMaisNovo(p.outro) } };
      if (dia && dia <= loja.hoje) return { resposta: { texto: T.jaVenceu(p.outro, dia) } };
    }
    return { p: { ...p, loja: loja.nome, ficha }, v, hoje: loja.hoje };
  }

  private async visao(user: PessoaDoLeitor, e: EscopoDoMister, p: PapelNaConversa): Promise<VisaoDoPapel & Pick<PapelNaConversa, 'ficha'>> {
    const unidade = e.presa ?? null;
    const folga = folgaDe(p);
    if (p.ficha) {
      const daFolga = folga === null ? {} : { folgaDias: folga };
      const { datas, conferir, contaDoMes, mandar, ficha } = await this.leitor!.conta(
        user,
        unidade,
        p.fonte.de === 'guardado'
          ? { papelId: p.fonte.papelId, ficha: p.ficha, ...daFolga }
          : { unidadeId: p.lojaId, tipo: p.tipo, ficha: p.ficha, sha256: p.fonte.hash, ...daFolga, ...(p.como === 'aditivo' && p.outro ? { aditivoDe: p.outro.id } : {}) },
      );
      return { datas, conferir, contaDoMes, mandar, ficha };
    }
    const vazia = { ...SEM_CONTA, ficha: null };
    if (!p.venceEm) return vazia;
    const folgaDias = folga ?? (await this.vencimentos!.lojaEFolga(user, unidade, p.lojaId, p.tipo ?? 'outro')).folgaDias;
    return { ...vazia, datas: [{ chave: 'vencimento', nome: 'Vencimento', dia: p.venceEm, conta: 'Escrito no papel', folgaDias, diaSeguro: diaSeguro(p.venceEm, folgaDias), decide: true }] };
  }

  /**
   * O que veio do papel, como esta pessoa pode receber na conversa: nunca com link (escrito num papel, ele viraria um toque) e, sem "Ver
   * valores em R$" ou com o PIN da conversa vencido, sem o dinheiro.
   */
  limpar(e: EscopoDoMister): Limpar {
    return limparPara(e.verValores);
  }

  /** A foto que chegou logo antes, ainda à espera, e que pode ser outra página deste papel. */
  private async outraPagina(e: EscopoDoMister, p: PapelNaConversa): Promise<string | null> {
    if (p.fonte.de !== 'foto' || !p.fonte.jpeg) return null;
    const outras = linhas(
      await this.db.execute(sql`
        select id::text as id, parametros from mister_proposta
         where tenant_id = ${e.tenantId}::uuid and procedimento = 'guardar_papel' and situacao = 'proposta' and vence_em > clock_timestamp()
           and parametros ->> 'colaboradorId' = ${e.colaboradorId} and parametros #>> '{lido,fonte,de}' = 'foto'
           and criada_em > clock_timestamp() - make_interval(mins => ${PAGINAS_ATE_MIN})
         order by criada_em desc, id desc limit 10`),
    );
    return (
      outras.find((o) => {
        const outra = lerPapelNaConversa(o.parametros);
        return !!outra && podemSerOMesmoPapel(outra, p);
      })?.id ?? null
    );
  }

  /** Manda o que saiu daqui. O que fica guardado para a citação é o resumo, nunca o texto do papel. */
  async mandar(e: EscopoDoMister, telefone: string, r: RespostaDoPapel): Promise<void> {
    await this.numero.enviar(
      telefone,
      r.resposta,
      r.cartao ? { tenantId: e.tenantId, unidadeId: r.cartao.lojaId, colaboradorId: e.colaboradorId, tipo: 'resposta', texto: cartaoNaMemoria(r.cartao.resumo) } : undefined,
    );
  }

  async falar(telefone: string, texto: string): Promise<void> {
    await this.numero.enviar(telefone, { texto });
  }

  /** A recusa da tela vira a frase dela; o erro de verdade vai ao log, sem o que estava no papel. */
  async recusar(telefone: string, err: unknown): Promise<'tratada'> {
    const frase = motivoDaTela(err);
    if (!frase) this.logger.error(`o papel da conversa não andou — ${semOsDados(err)}`, pilhaSemOsDados(err));
    await this.falar(telefone, frase ?? T.falhou).catch((e) => this.logger.warn(`a resposta do papel não saiu — ${semOsDados(e)}`));
    return 'tratada';
  }

  // ───────────────────────────── os toques ─────────────────────────────

  /** O toque num botão `papel:`. `false` = não é de nenhuma empresa deste telefone. */
  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoPapel(botaoId);
    if (!b) return false;
    if (ehToqueDaCaixa(b.acao)) return this.daCaixa ? this.daCaixa(b, quem) : false;
    const prop = await this.proposta(
      b.id,
      quem.vinculos.map((v) => v.tenantId),
    );
    const v = quem.vinculos.find((x) => x.tenantId === prop?.tenantId);
    if (!prop || !v) return false;
    try {
      await this.fazer(b, prop, quem, v.colaboradorId);
    } catch (err) {
      await this.recusar(quem.telefone, err);
    }
    return true;
  }

  /** O acesso de agora de quem tocou: na tela, a pessoa já entrou com a senha; na conversa, vale também o PIN dela. */
  escopoDoToque(quem: QuemTocou, tenantId: string, colaboradorId: string): Promise<EscopoDoMister | null> {
    return quem.wamid === null ? this.ferramentas.escopoDaTela(tenantId, colaboradorId) : this.ferramentas.escopo(tenantId, colaboradorId, quem.telefone);
  }

  private async fazer(b: BotaoDoPapel, prop: PropostaDoPapel, quem: QuemTocou, colaboradorId: string): Promise<void> {
    if (prop.dono !== colaboradorId) return this.falar(quem.telefone, TEXTOS_DAS_ACOES.naoDisponivel);
    if (!this.ligado()) return this.falar(quem.telefone, T.desligado);
    const e = await this.escopoDoToque(quem, prop.tenantId, colaboradorId);
    if (!e || e.semLoja) return this.falar(quem.telefone, T.semAcesso);
    if (b.acao === 'texto') return this.oTexto(e, quem, prop);
    const p = emAberto(prop);
    if (!p) return this.falar(quem.telefone, T.venceu);
    const user = pessoaDoLeitor(e);
    switch (b.acao) {
      case 'loja': {
        const loja = (await this.vencimentos!.lojasDe(user, e.presa ?? null)).find((l) => l.id === b.resto);
        if (p.fase !== 'loja' || !loja) break;
        return this.lerDepois(e, quem.telefone, prop.id, { ...p, lojaId: loja.id, loja: loja.nome });
      }
      case 'ler':
        if (p.fase !== 'preco' || !p.aLer) break;
        // Ler gasta da IA da empresa: com o PIN da conversa vencido, espera por ele.
        if (await this.propostas.sessaoPendente(e.tenantId, colaboradorId, quem.telefone)) return;
        return this.lerDepois(e, quem.telefone, prop.id, p, p.aLer);
      case 'semler':
        if (p.fase !== 'preco' || p.fonte.de === 'guardado') break;
        return this.decidir(e, quem, prop.id, await this.comOQueJaExiste(user, e, { ...p, fase: 'lido', tipo: p.tipo ?? 'outro', ficha: null, venceEm: null }));
      case 'juntar':
        return this.juntar(e, quem, prop.id, p, b.resto);
      case 'renova':
      case 'aditivo':
      case 'novo':
        if (p.fase !== 'lido' || !p.outro) break;
        // O aditivo só traz o que muda: o prazo que ele não cita é o do contrato, não uma pergunta.
        return this.decidir(e, quem, prop.id, {
          ...p,
          como: b.acao,
          ficha: b.acao === 'aditivo' && p.ficha ? { ...p.ficha, perguntas: p.ficha.perguntas.filter((q) => q.motivo !== 'nao_achei') } : p.ficha,
        });
      case 'trocar':
      case 'manter':
        if (p.fase !== 'lido') break;
        return this.decidir(e, quem, prop.id, { ...p, trocarConta: b.acao === 'trocar' });
    }
    return this.falar(quem.telefone, T.venceu);
  }

  /** "Guardar" no aviso do papel que espera na caixa: sem mais nada para responder, guarda; senão, sai o cartão com a pergunta. */
  async guardarDaCaixa(e: EscopoDoMister, quem: QuemTocou, papel: PapelNaConversa): Promise<void> {
    const suspeito = papel.fase === 'suspeito';
    const p = suspeito ? papel : await this.comOQueJaExiste(pessoaDoLeitor(e), e, papel);
    const id = await this.gravar(e, p, suspeito ? botoesDoSuspeito(SEM_ID) : [], resumoDoPapelLido(p));
    if (!id) return this.falar(quem.telefone, T.guardando);
    if (!suspeito) return this.decidir(e, quem, id, p);
    await this.propostas.responder(idDoBotao(id, true), quem);
  }

  /** A pessoa respondeu o que o cartão perguntou: se ainda falta alguma coisa, sai a pergunta seguinte; senão, guarda. */
  async decidir(e: EscopoDoMister, quem: QuemTocou, id: string, p: PapelNaConversa): Promise<void> {
    const c = await this.conferido(pessoaDoLeitor(e), e, p);
    if ('resposta' in c) return this.mandar(e, quem.telefone, c);
    const botoes = botoesDoPapelLido(SEM_ID, c.p, c.v);
    const resumo = resumoDoPapelLido(c.p, c.v.datas);
    const mudou = linhas(
      await this.db.execute(sql`
        update mister_proposta
           set parametros = parametros || ${JSON.stringify({ lojaId: c.p.lojaId, loja: c.p.loja, tipo: c.p.tipo, lido: c.p, botoes, resumoDaAcao: resumo })}::jsonb
         where id = ${id}::uuid and tenant_id = ${e.tenantId}::uuid and situacao = 'proposta' and vence_em > clock_timestamp()
        returning id`),
    );
    if (!mudou.length) return this.falar(quem.telefone, T.venceu);
    if (perguntaDoPapel(c.p, c.v) === 'guardar') {
      await this.propostas.responder(idDoBotao(id, true), quem);
      return;
    }
    return this.mandar(e, quem.telefone, { resposta: { texto: cartaoDoPapel(c.p, c.v, c.hoje, this.limpar(e)), botoes: comOId(botoes, id) }, cartao: { id, resumo, lojaId: c.p.lojaId } });
  }

  /** O texto para o advogado, o corretor, a empresa ou a contabilidade: sai para a pessoa copiar. Vale também depois de guardado. */
  private async oTexto(e: EscopoDoMister, quem: QuemTocou, prop: PropostaDoPapel): Promise<void> {
    if (await this.propostas.sessaoPendente(e.tenantId, e.colaboradorId, quem.telefone)) return;
    const user = pessoaDoLeitor(e);
    const guardado = prop.parametros?.papelGuardado;
    if (typeof guardado === 'string' && guardado) {
      const l = (await this.leitor!.detalhe(user, e.presa ?? null, guardado)).leitura;
      return this.mandarOTexto(e, quem.telefone, l?.situacao === 'lida' ? l.mandar : null);
    }
    const p = lerPapelNaConversa(prop.parametros);
    if (p?.fase !== 'lido' || prop.venceu || ['vencida', 'nao_deu'].includes(prop.situacao)) return this.falar(quem.telefone, T.venceu);
    const c = await this.conferido(user, e, p);
    return 'resposta' in c ? this.mandar(e, quem.telefone, c) : this.mandarOTexto(e, quem.telefone, c.v.mandar);
  }

  async mandarOTexto(e: EscopoDoMister, telefone: string, mandar: TextoParaMandar | null): Promise<void> {
    if (!mandar) return this.falar(telefone, T.semTexto);
    await this.falar(telefone, T.oTexto(mandar.para));
    // Sozinho na mensagem: é só encaminhar.
    await this.numero.enviar(telefone, { texto: this.limpar(e)(mandar.texto) }, { tenantId: e.tenantId, unidadeId: e.presa ?? null, colaboradorId: e.colaboradorId, tipo: 'resposta', texto: T.oTextoNaMemoria(mandar.para) });
  }

  // ───────────────────────────── ler depois do toque ─────────────────────────────

  /** Lê em segundo plano, uma leitura por vez para cada cartão. O que não deu agora e pode dar depois devolve o botão à pessoa. */
  async lerDepois(e: EscopoDoMister, telefone: string, id: string, p: PapelNaConversa, confirmo: number | null = null): Promise<void> {
    if (!(await this.pegarAVez(e.tenantId, id))) return this.falar(telefone, T.jaLendo);
    await this.falar(telefone, T.lendo);
    const user = pessoaDoLeitor(e, p.fonte.de === 'foto' ? new Date(p.fonte.midias[0].em) : undefined);
    this.emSegundoPlano(telefone, e.tenantId, [id], async () => this.oQueDeu(user, e, p, await this.lerDaFonte(user, e, p, confirmo), { emFundo: true }), e);
  }

  /** As duas fotos são páginas do mesmo papel: viram um arquivo só, lido de novo por inteiro. */
  private async juntar(e: EscopoDoMister, quem: QuemTocou, id: string, p: PapelNaConversa, outraId: string | null): Promise<void> {
    const prop = outraId ? await this.proposta(outraId, [e.tenantId]) : null;
    const outra = prop && prop.dono === e.colaboradorId ? emAberto(prop) : null;
    if (!prop || !outra || !podemSerOMesmoPapel(outra, p)) return this.falar(quem.telefone, T.naoDeuParaJuntar);
    if (!(await this.pegarAVez(e.tenantId, id))) return this.falar(quem.telefone, T.jaLendo);
    await this.falar(quem.telefone, T.lendo);
    const midias = paginasDasDuas(outra.fonte, p.fonte);
    const user = pessoaDoLeitor(e, new Date(midias[0].em));
    this.emSegundoPlano(
      quem.telefone,
      e.tenantId,
      [id, prop.id],
      async () => {
        const fotos = await this.baixar(midias);
        const pdf = fotos && fotosEmPdf(fotos);
        if (!pdf || pdf.length > LIMITE_DO_PAPEL) return { resposta: { texto: T.naoDeuParaJuntar }, deNovo: true };
        const novo = { ...papelVazio({ de: 'foto', midias, hash: sha256(pdf), jpeg: true }), lojaId: p.lojaId, loja: p.loja };
        const r = await this.oQueDeu(user, e, novo, await this.leitor!.ler(user, e.presa ?? null, { unidadeId: p.lojaId }, { buffer: pdf, originalname: NOME_DO_ARQUIVO }), { emFundo: true });
        // Sem o cartão do papel inteiro, os das duas fotos continuam valendo.
        return r?.cartao ? r : { ...(r ?? { resposta: { texto: T.naoDeuParaJuntar } }), deNovo: true };
      },
      e,
    );
  }

  private emSegundoPlano(telefone: string, tenantId: string, propostas: string[], ler: () => Promise<RespostaDoPapel | null>, e: EscopoDoMister): void {
    const roda = async (): Promise<void> => {
      let r: RespostaDoPapel | null = null;
      try {
        r = await ler();
        const antigas = propostas.filter((id) => id !== r?.cartao?.id);
        await (r?.deNovo ? this.soltarAVez(tenantId, propostas) : this.encerrar(tenantId, antigas));
        if (r) await this.mandar(e, telefone, r);
      } catch (err) {
        if (!r) await this.soltarAVez(tenantId, propostas).catch((x) => this.logger.warn(`a vez da leitura não voltou — ${semOsDados(x)}`));
        await this.recusar(telefone, err);
      }
    };
    const tarefa: Promise<void> = roda().finally(() => this.emCurso.delete(tarefa));
    this.emCurso.add(tarefa);
  }

  private async lerDaFonte(user: PessoaDoLeitor, e: EscopoDoMister, p: PapelNaConversa, confirmo: number | null): Promise<LeituraDaTela & { versaoLida?: string }> {
    const unidade = e.presa ?? null;
    const sim = confirmo ? { confirmo } : {};
    if (p.fonte.de === 'caixa') return this.leitor!.lerMandado(user, unidade, p.fonte.mandadoId, sim);
    if (p.fonte.de === 'guardado') return this.leitor!.lerPapel(user, unidade, p.fonte.papelId, sim);
    const arquivo = await this.doWhatsapp(p.fonte);
    return arquivo ? this.leitor!.ler(user, unidade, { unidadeId: p.lojaId, ...sim }, arquivo) : { situacao: 'sem_leitura', motivo: T.semFoto };
  }

  private async baixar(midias: readonly { id: string }[]): Promise<Buffer[] | null> {
    const baixadas: Buffer[] = [];
    for (const m of midias) {
      const a = await this.numero.baixarMidia(m.id).catch(() => null);
      if (!a?.buffer?.length) return null;
      baixadas.push(a.buffer);
    }
    return baixadas;
  }

  /** O arquivo de novo, só se for o MESMO que foi lido: as mesmas fotos dão o mesmo PDF. */
  private async doWhatsapp(fonte: Extract<FonteDoPapel, { de: 'foto' }>): Promise<ArquivoEnviado | null> {
    const fotos = await this.baixar(fonte.midias);
    const buffer = fotos && (fotos.length === 1 ? fotos[0] : fotosEmPdf(fotos));
    return buffer && sha256(buffer) === fonte.hash ? { buffer, originalname: NOME_DO_ARQUIVO } : null;
  }

  // ───────────────────────────── a proposta ─────────────────────────────

  private async proposta(id: string, empresas: readonly string[]): Promise<PropostaDoPapel | null> {
    if (!empresas.length) return null;
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", parametros ->> 'colaboradorId' as dono, situacao, vence_em <= clock_timestamp() as venceu, parametros
          from mister_proposta
         where id = ${id}::uuid and procedimento = 'guardar_papel'
           and tenant_id in (${sql.join(
             empresas.map((t) => sql`${t}::uuid`),
             sql`, `,
           )})`),
    );
    return p ?? null;
  }

  /** O papel que esta pessoa mandou por último e ainda está em conversa (ou que ela pediu para corrigir). */
  async emConversa(e: EscopoDoMister): Promise<PapelEmConversa | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        select id::text as id, situacao, parametros, to_char(criada_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em from mister_proposta
         where tenant_id = ${e.tenantId}::uuid and procedimento = 'guardar_papel' and situacao in ('proposta', 'recusada')
           and parametros ->> 'colaboradorId' = ${e.colaboradorId} and parametros -> 'lido' is not null
           and criada_em > clock_timestamp() - make_interval(mins => ${PRAZO_DO_PAPEL_LIDO_MIN}::int)
         order by criada_em desc, id desc limit 1`),
    );
    const papel = p ? lerPapelNaConversa(p.parametros) : null;
    return papel ? { id: p.id, p: papel, recusado: p.situacao === 'recusada', em: new Date(p.em), resumo: String(p.parametros.resumoDaAcao ?? '') } : null;
  }

  /** O papel que esta pessoa acabou de guardar pela conversa: "e quanto é a multa?", logo depois do "Guardar", é sobre ele. */
  async guardadoAgora(e: EscopoDoMister): Promise<{ papelId: string; lojaId: string | null; em: Date } | null> {
    const [p] = linhas(
      await this.db.execute(sql`
        select parametros ->> 'papelGuardado' as "papelId", unidade_id::text as "lojaId", to_char(concluida_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em
          from mister_proposta
         where tenant_id = ${e.tenantId}::uuid and procedimento = 'guardar_papel' and situacao = 'feita'
           and parametros ->> 'colaboradorId' = ${e.colaboradorId} and parametros ->> 'papelGuardado' is not null
           and concluida_em > clock_timestamp() - make_interval(mins => ${PRAZO_DO_PAPEL_LIDO_MIN}::int)
         order by concluida_em desc, id desc limit 1`),
    );
    return p ? { papelId: p.papelId, lojaId: p.lojaId ?? null, em: new Date(p.em) } : null;
  }

  private async pegarAVez(tenantId: string, id: string): Promise<boolean> {
    const r = linhas(
      await this.db.execute(sql`
        update mister_proposta set parametros = parametros || jsonb_build_object('lendoEm', clock_timestamp())
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'proposta' and vence_em > clock_timestamp()
           and coalesce((parametros ->> 'lendoEm')::timestamptz < clock_timestamp() - make_interval(secs => ${LEITURA_VENCE_S}), true)
        returning id`),
    );
    return r.length > 0;
  }

  private async soltarAVez(tenantId: string, ids: readonly string[]): Promise<void> {
    await this.db.execute(sql`update mister_proposta set parametros = parametros - 'lendoEm' where tenant_id = ${tenantId}::uuid and id in ${uuids(ids)} and situacao = 'proposta'`);
  }

  /** O cartão antigo deixou de valer: o que foi lido sai junto. */
  private async encerrar(tenantId: string, ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    await this.db.execute(sql`
      update mister_proposta set situacao = 'vencida', concluida_em = clock_timestamp(), resultado = 'substituída por um pedido novo', parametros = parametros - 'lido' - 'botoes'
       where tenant_id = ${tenantId}::uuid and id in ${uuids(ids)} and situacao = 'proposta'`);
  }

  // ───────────────────────────── guardar (depois do toque) ─────────────────────────────

  /**
   * Guarda o papel do cartão que a pessoa autorizou, pelo mesmo caminho da tela, com a conta refeita agora. O "feito" sai do que está no
   * banco (V43), e o que foi lido sai da proposta: daqui em diante mora no papel.
   */
  async executar(prop: { id: string; tenantId: string; parametros: any }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string }> {
    const nao = (frase: string): { feita: false; texto: string } => ({ feita: false, texto: frase });
    const p = lerPapelNaConversa(prop.parametros);
    if (!this.ligado()) return nao('a leitura de papéis está desligada agora. Nada foi guardado.');
    if (!p || (p.fase !== 'lido' && p.fase !== 'suspeito')) return nao('este papel ainda não foi lido. Nada foi guardado.');
    const user = pessoaDoLeitor(e);
    try {
      let pronto = p;
      if (p.fase === 'lido') {
        const c = await this.conferido(user, e, p);
        if ('resposta' in c) return nao(minuscula(c.resposta.texto));
        if (perguntaDoPapel(c.p, c.v) !== 'guardar') return nao('o que está em Vencimentos mudou depois da pergunta. Mande o papel de novo. Nada foi guardado.');
        pronto = c.p;
      }
      const r = pronto.fonte.de === 'guardado' ? await this.gravarOsCampos(user, e, pronto, pronto.fonte) : await this.guardarOPapel(user, e, pronto);
      if (!r) return nao(`${minuscula(T.semFoto)} Mande outra vez. Nada foi guardado.`);
      if (!(await this.gravado(prop.tenantId, r.id, pronto.fonte.hash, r.venceEm))) return nao('não consegui conferir o papel no Regem. Confira em Vencimentos antes de mandar de novo.');
      await this.db.execute(sql`
        update mister_proposta set parametros = (parametros - 'lido' - 'botoes') || ${JSON.stringify({ papelGuardado: r.id })}::jsonb
         where id = ${prop.id}::uuid and tenant_id = ${prop.tenantId}::uuid`);
      return { feita: true, texto: guardeiOPapel(pronto, r) };
    } catch (err) {
      const frase = motivoDaTela(err);
      if (!frase) this.logger.error(`o papel da proposta ${prop.id} não foi guardado — ${semOsDados(err)}`, pilhaSemOsDados(err));
      return nao(`${frase ? minuscula(frase) : 'não consegui guardar agora.'} Nada foi guardado.`);
    }
  }

  private async guardarOPapel(user: PessoaDoLeitor, e: EscopoDoMister, p: PapelNaConversa): Promise<{ id: string; nome?: string; venceEm: string | null; diaSeguro: string | null; jaGuardado?: boolean } | null> {
    const { fonte } = p;
    const arquivo = fonte.de === 'foto' ? await this.doWhatsapp(fonte) : undefined;
    if (arquivo === null) return null;
    const suspeito = p.fase === 'suspeito';
    const folga = folgaDe(p);
    const r: any = await this.leitor!.guardar(
      user,
      e.presa ?? null,
      {
        ...(fonte.de === 'caixa' ? { mandadoId: fonte.mandadoId } : { unidadeId: p.lojaId }),
        tipo: p.tipo ?? 'outro',
        ...(p.numero ? { numero: p.numero } : {}),
        ...(p.orgao ? { orgao: p.orgao } : {}),
        ...(suspeito
          ? { suspeito: true }
          : {
              ...(p.ficha ? { ficha: p.ficha } : p.venceEm ? { venceEm: p.venceEm } : {}),
              ...(folga === null ? {} : { folgaDias: folga }),
              ...(p.outro && p.como === 'renova' ? { renovaDe: p.outro.id } : p.outro && p.como === 'aditivo' ? { aditivoDe: p.outro.id } : {}),
              ...(p.trocarConta === null ? {} : { trocarConta: p.trocarConta }),
            }),
      },
      arquivo,
    );
    // O mesmo arquivo já estava guardado, sem os campos: o que a pessoa conferiu entra nele.
    if (r.jaGuardado && p.ficha) {
      const l = (await this.leitor!.detalhe(user, e.presa ?? null, r.id)).leitura;
      if (l?.situacao === 'sem_ler') return { ...(await this.gravarOsCampos(user, e, p, { de: 'guardado', papelId: r.id, hash: l.sha256, versaoLida: l.versaoLida })), nome: r.nome };
    }
    return r;
  }

  private async gravarOsCampos(user: PessoaDoLeitor, e: EscopoDoMister, p: PapelNaConversa, fonte: Extract<FonteDoPapel, { de: 'guardado' }>): Promise<{ id: string; venceEm: string | null; diaSeguro: string | null }> {
    const folga = folgaDe(p);
    return this.leitor!.gravarFicha(user, e.presa ?? null, fonte.papelId, {
      sha256: fonte.hash,
      versaoLida: fonte.versaoLida,
      ficha: p.ficha,
      ...(folga === null ? {} : { folgaDias: folga }),
      ...(p.trocarConta === null ? {} : { trocarConta: p.trocarConta }),
    });
  }

  private async gravado(tenantId: string, id: string, hash: string | null, venceEm: string | null): Promise<boolean> {
    const r = linhas(
      await this.db.execute(sql`
        select 1 from vencimento_papel
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and apagado_em is null and arquivo_sha256 is not distinct from ${hash} and vence_em is not distinct from ${venceEm}::date`),
    );
    return r.length > 0;
  }
}

const uuids = (ids: readonly string[]) =>
  sql`(${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
/** O papel do cartão que ainda espera a resposta. */
const emAberto = (prop: PropostaDoPapel): PapelNaConversa | null => (prop.situacao === 'proposta' && !prop.venceu ? lerPapelNaConversa(prop.parametros) : null);
const comOId = (botoes: readonly Botao[], id: string): Botao[] => botoes.map((b) => ({ ...b, id: b.id.split(SEM_ID).join(id) }));
/** Quantos dias antes: o que a pessoa disse, ou o do papel que este renova. */
const folgaDe = (p: PapelNaConversa): number | null => p.folgaDias ?? (p.como === 'renova' ? (p.outro?.folgaDias ?? null) : null);
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
