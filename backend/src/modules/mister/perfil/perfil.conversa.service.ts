import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ditoNaFerramenta } from '../../cardapio/robo-pedido';
import { MisterConversaConfigService } from '../mister-conversa-config.service';
import { MisterEntradaService, type QuemTocou } from '../mister-entrada.service';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from '../mister-ferramentas.service';
import { FalhaDoEnvioDoMister, MisterNumeroService, type GuardarEnviada } from '../mister-numero.service';
import { MisterPreferenciaService } from '../mister-preferencia.service';
import { MisterPropostasService } from '../mister-propostas.service';
import type { Resposta } from '../mister.regras';
import { linhaDoComeco, type PerguntaDoComeco } from './perfil.comeco';
import {
  botaoDaLinha, desfeito, FALAS_DO_PERFIL as F, falaDoQuePreocupa, lerBotaoDoPerfil, lerDaIa, ONDE_FICA, perguntaDoComeco, perguntaDoQuePercebeu, perguntaSeContinua, PREFIXO_DO_PERFIL,
  RECUSA_NA_CONVERSA as NA_CONVERSA, semBotoes, SIGA_DO_PERFIL, type BotaoDoPerfil,
} from './perfil.conversa';
import { JEITO_DE_FALAR, linhaNaConversa, linhasDoPerfil } from './perfil.regras';
import { MisterPerfilService, semPerfil, type DonoDoPerfil, type Gravou, type LinhaGravada } from './perfil.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER APRENDEU DE CADA PESSOA, NA CONVERSA (fase PV2b). O que vai no bloco "Esta conversa", o que a ferramenta `lembrar` grava quando a frase
// tem assunto, a pergunta no fim da resposta e os botões dela.
//  • É sempre o perfil de quem está falando: a pessoa vem do telefone ligado ou de quem está logado, nunca do que a IA mandou.
//  • Só a fala da própria pessoa grava (quem barra o texto de fora é o agente), e o valor em reais tem de ter saído dela.
//  • A pergunta só sai no fim de uma resposta que a pessoa pediu. Nenhuma mensagem sai só para perguntar.

const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
const donoDe = (e: EscopoDoMister): DonoDoPerfil => ({ tenantId: e.tenantId, colaboradorId: e.colaboradorId, nivel: e.nivel });

@Injectable()
export class MisterPerfilConversaService implements OnModuleInit {
  private readonly logger = new Logger('MisterPerfilConversa');

  constructor(
    private readonly perfil: MisterPerfilService,
    private readonly ferramentas: MisterFerramentasService,
    private readonly config: MisterConversaConfigService,
    private readonly preferencia: MisterPreferenciaService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly entrada?: MisterEntradaService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarPerfil({ lembrar: (e, en) => this.lembrar(e, en), peloTrecho: (e, en) => this.peloTrecho(e, en) });
    this.entrada?.registrarBotao(PREFIXO_DO_PERFIL, (id, quem) => this.tocou(id, quem));
  }

  /** O que entra no bloco "Esta conversa". Com a sessão esperando o PIN, nada: o perfil é da pessoa, e quem está com o celular pode ser outra. */
  async noBloco(e: EscopoDoMister): Promise<string[]> {
    return e.pinPendente ? [] : linhasDoPerfil(await this.perfil.ativas(donoDe(e)), e.nome);
  }

  // ───────────────────────────── a ferramenta `lembrar` ─────────────────────────────

  /** O que é do perfil: com assunto dito, ou a resposta à pergunta que ele fez, ou o "desfaz". Nulo: é da memória da conversa. */
  private async lembrar(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta | null> {
    const acao = String(en.acao ?? '');
    const assunto = ditoNaFerramenta(en.assunto);
    const respondendo = acao === 'desfazer' || acao === 'e_isso' || acao === 'nao_e';
    if (!respondendo && (!assunto || en.sobre === 'empresa')) return null;
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    const p = donoDe(e);
    try {
      if (acao === 'desfazer') return await this.desfazer(p);
      if (respondendo) return await this.respondeu(p, acao === 'e_isso');
      if (acao === 'anotar') return await this.anotar(p, en, assunto);
      if (acao !== 'trocar' && acao !== 'esquecer') return null;
      const linha = await this.perfil.acharDaPessoa(p, en.trecho, assunto);
      // Pode estar anotado como lembrança solta, e não por assunto.
      if ('erro' in linha) return acao === 'esquecer' ? null : recusa(linha.erro);
      return await this.mexer(p, linha, en);
    } catch (err: any) {
      return this.falhou(err, acao);
    }
  }

  /** A pessoa pediu para trocar ou esquecer sem dizer o assunto, e não era uma lembrança solta. */
  private async peloTrecho(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta | null> {
    if (e.pinPendente) return null;
    try {
      const linha = await this.perfil.acharDaPessoa(donoDe(e), en.trecho);
      return 'erro' in linha ? null : await this.mexer(donoDe(e), linha, en);
    } catch (err: any) {
      return this.falhou(err, String(en.acao));
    }
  }

  private falhou(err: any, acao: string): ResultadoDaFerramenta {
    if (semPerfil(err)) return recusa('Isto ainda não está disponível neste servidor.');
    this.logger.error(`lembrar (${acao}) falhou no perfil — ${String(err?.message ?? err).slice(0, 300)}`, err?.stack);
    return recusa('Não consegui mexer nisso agora.');
  }

  private async anotar(p: DonoDoPerfil, en: Record<string, unknown>, assunto: string): Promise<ResultadoDaFerramenta> {
    const dto = lerDaIa(en, assunto, p.nivel);
    if ('erro' in dto) return recusa(dto.erro);
    const r = await this.perfil.dizer(p, dto, 'conversa');
    if (r.ok) await this.fechouOComeco(p, r.linha);
    return this.comoResultado(p, r, 'anotado');
  }

  private async mexer(p: DonoDoPerfil, linha: LinhaGravada, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    if (en.acao === 'esquecer') return this.comoResultado(p, await this.perfil.apagar(p, linha.id, 'conversa'), 'esquecido');
    const dto = lerDaIa(en, ditoNaFerramenta(en.assunto) || linha.assunto, p.nivel);
    return 'erro' in dto ? recusa(dto.erro) : this.comoResultado(p, await this.perfil.mudar(p, linha.id, dto, 'conversa'), 'trocado');
  }

  private async desfazer(p: DonoDoPerfil): Promise<ResultadoDaFerramenta> {
    const id = await this.perfil.ultimaMudanca(p);
    if (!id) return recusa(F.nadaADesfazer);
    const r = await this.perfil.desfazer(p, id, 'conversa');
    return r.ok ? { ok: true, dados: { desfeito: true, frase: desfeito(r.linha), siga: 'Diga isto em uma frase.' } } : recusa(NA_CONVERSA[r.codigo] ?? r.erro);
  }

  /** "É isso" ou "não é", escrito ou falado, à última pergunta que ele fez. */
  private async respondeu(p: DonoDoPerfil, sim: boolean): Promise<ResultadoDaFerramenta> {
    const q = await this.perfil.perguntaAberta(p);
    if (!q) return recusa(F.semPergunta);
    if ('comeco' in q) {
      if (sim && q.comeco !== 'hora') return recusa('Esta pergunta pede uma resposta, e não um sim: anote o que a pessoa disser, com o assunto.');
      const r = await this.perfil.responderAoComeco(p, q.comeco, linhaDoComeco(q.comeco, sim ? 'respondi' : 'pular', p.nivel)!, 'conversa');
      return r.ok ? { ok: true, dados: { feito: true, siga: 'Agradeça em uma frase curta.' } } : recusa(r.erro);
    }
    const linha = (await this.perfil.vivas(undefined, p)).find((l) => l.id === q.linha);
    if (!linha) return recusa(F.semPergunta);
    if (linha.situacao === 'proposta') return this.comoResultado(p, await this.perfil.responder(p, linha.id, sim, 'conversa'), sim ? 'confirmado' : 'recusado');
    if (sim) return this.comoResultado(p, await this.perfil.continua(p, linha.id), 'continua');
    return { ok: true, dados: { vale: linhaNaConversa(linha), siga: 'Pergunte como ela prefere agora. Com a resposta, chame lembrar com acao trocar e um pedaço desta frase no trecho.' } };
  }

  /** O que foi feito, com o que vale agora e as outras do mesmo assunto: a que contradiz precisa sair. */
  private async comoResultado(p: DonoDoPerfil, r: Gravou, feito: 'anotado' | 'trocado' | 'esquecido' | 'confirmado' | 'recusado' | 'continua'): Promise<ResultadoDaFerramenta> {
    if (!r.ok) return recusa(NA_CONVERSA[r.codigo] ?? r.erro);
    const l = r.linha!;
    const vale = feito !== 'esquecido' && feito !== 'recusado';
    const outras = vale ? (await this.perfil.ativas(p)).filter((x) => x.assunto === l.assunto && x.id !== l.id).map((x) => x.ordem) : [];
    return {
      ok: true,
      dados: {
        [feito]: true,
        [vale ? 'vale' : 'deixouDeValer']: linhaNaConversa(l),
        ...(feito === 'trocado' && l.antes ? { antes: l.antes } : {}),
        ...(outras.length ? { outrasNesteAssunto: outras, seContradiz: 'Se uma das outras contradiz esta, chame lembrar com acao esquecer e um pedaço dela.' } : {}),
        siga: SIGA_DO_PERFIL[feito],
      },
      ...(r.mudancaId ? { botoes: [{ id: botaoDaLinha('desfazer', r.mudancaId), titulo: 'Desfazer' }] } : {}),
    };
  }

  /** A resposta escrita a uma das perguntas do começo: a linha já foi gravada pelo caminho de sempre, e aqui só se marca que ela respondeu. */
  private async fechouOComeco(p: DonoDoPerfil, linha: LinhaGravada | null): Promise<void> {
    const q = await this.perfil.perguntaAberta(p);
    const comeco = q && 'comeco' in q ? q.comeco : null;
    const qual: PerguntaDoComeco | null = falaDoQuePreocupa(linha?.ordem) || comeco === 'preocupa' ? 'preocupa' : comeco === 'mostra' && linha?.assunto === JEITO_DE_FALAR ? 'mostra' : null;
    if (qual) await this.perfil.responderAoComeco(p, qual, { como: 'respondeu', linha: null }, 'conversa');
  }

  // ───────────────────────────── a pergunta no fim da resposta ─────────────────────────────

  /**
   * Uma pergunta, se for a hora: quem chama já respondeu ao que a pessoa pediu e conferiu que nada ficou em aberto. Devolve o que saiu, para a conversa
   * lembrar que perguntou. Nunca lança.
   */
  async perguntar(e: EscopoDoMister, telefone: string, naTela: boolean, guardar?: GuardarEnviada): Promise<string | null> {
    if (e.pinPendente) return null;
    const p = donoDe(e);
    try {
      const [ajustes, ordens] = await Promise.all([this.config.daEmpresa(p.tenantId), this.preferencia.ordens(p)]);
      const q = await this.perfil.pegarPergunta(p, { perceber: ajustes.perceberJeito, quieto: !!ordens.quieto });
      if (!q) return null;
      const r = 'comeco' in q.oque ? perguntaDoComeco(q.oque.comeco, p.tenantId, p.nivel) : q.linha!.situacao === 'proposta' ? perguntaDoQuePercebeu(q.linha!) : perguntaSeContinua(q.linha!);
      const comBotao = naTela || (await this.numero.ler()).provedor !== 'evolution';
      const texto = comBotao ? r.texto : semBotoes(r);
      try {
        await this.numero.enviar(telefone, comBotao ? r : { texto }, guardar);
      } catch (err) {
        this.logger.warn(`a pergunta do perfil não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : String((err as Error)?.message ?? err)})`);
        if (q.linha) await this.perfil.soltarPergunta(p, q.linha.id);
        return null;
      }
      return texto;
    } catch (err: any) {
      if (!semPerfil(err)) this.logger.error(`a pergunta do perfil não foi feita — ${err?.message ?? err}`, err?.stack);
      return null;
    }
  }

  // ───────────────────────────── os botões ─────────────────────────────

  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoPerfil(botaoId);
    if (!b || !quem.vinculos.length) return false;
    try {
      const v = b.acao === 'comeco' ? quem.vinculos.find((x) => x.tenantId === b.tenantId) : await this.perfil.deQuem(b.acao === 'desfazer' ? 'mudanca' : 'linha', b.id, quem.vinculos);
      // O botão de outra pessoa, ou o que o "Apagar tudo" já levou.
      if (!v) return await this.dizer(quem, { texto: F.naoESua });
      const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
      if (!e) return false;
      // No WhatsApp, espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
      if (quem.wamid && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return true;
      return await this.dizer(quem, await this.fazer(b, donoDe(e)), { tenantId: v.tenantId, unidadeId: e.presa, colaboradorId: v.colaboradorId, tipo: 'resposta' });
    } catch (err: any) {
      this.logger.error(`o botão do perfil não foi tratado — ${err?.message ?? err}`, err?.stack);
      return this.dizer(quem, { texto: F.falhou });
    }
  }

  private async fazer(b: BotaoDoPerfil, p: DonoDoPerfil): Promise<Resposta> {
    if (b.acao === 'comeco') {
      const linha = linhaDoComeco(b.pergunta, b.resposta, p.nivel);
      if (!linha) return { texto: F.naoESua };
      const r = await this.perfil.responderAoComeco(p, b.pergunta, linha, 'conversa');
      return { texto: !r.ok ? r.erro : linha.como === 'pulou' ? F.pulou : b.pergunta === 'hora' ? F.qualquerHora : F.anotado };
    }
    if (b.acao === 'mudar') return { texto: F.mudar };
    const r = b.acao === 'desfazer' ? await this.perfil.desfazer(p, b.id, 'conversa') : b.acao === 'fica' ? await this.perfil.continua(p, b.id) : await this.perfil.responder(p, b.id, b.acao === 'sim', 'conversa');
    if (!r.ok) return { texto: r.codigo === 'nao_achei' ? F.naoESua : r.codigo === 'ja_mudou' ? `Isto já mudou de outro jeito. O que vale agora está em ${ONDE_FICA}, no Regem.` : r.erro };
    if (b.acao === 'desfazer') return { texto: desfeito(r.linha) };
    return { texto: F[b.acao], ...(r.mudancaId ? { botoes: [{ id: botaoDaLinha('desfazer', r.mudancaId), titulo: 'Desfazer' }] } : {}) };
  }

  private async dizer(quem: QuemTocou, r: Resposta, guardar?: GuardarEnviada): Promise<true> {
    const comBotao = !quem.wamid || (await this.numero.ler()).provedor !== 'evolution';
    await this.numero.enviar(quem.telefone, comBotao ? r : { texto: r.texto }, guardar).catch((err: any) => {
      this.logger.warn(`a resposta do botão do perfil não saiu (${err instanceof FalhaDoEnvioDoMister ? err.motivo : (err?.message ?? err)})`);
    });
    return true;
  }
}
