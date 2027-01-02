import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../../auth/auth-user';
import { FRASE_DO_MISTER_PARADO } from '../agentes/agentes.regras';
import { TETOS } from './mister-agente.regras';
import { MisterEntradaService } from './mister-entrada.service';
import { EscopoDoMister } from './mister-ferramentas.service';
import { MisterFilaService } from './mister-fila.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterParaVoceService } from './mister-para-voce.service';
import { TEXTOS_DA_PROPOSTA } from './mister-procedimentos';
import { Conversa } from './mister-tela';
import { DonoDaTela, LeitorDaTela, MisterTelaService } from './mister-tela.service';
import { primeiroNome } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVERSA COM O MISTER NA TELA (AG2; D-AG-13: a mesma conversa do WhatsApp, também na tela do Regem).
//
//  • É a MESMA conversa: a mesma fila, a mesma memória, os mesmos tetos, o mesmo agente e as mesmas conferências. Muda só por
//    onde a resposta volta: o que foi perguntado na tela é respondido na tela, e nada sai para o celular.
//  • Quem fala é sempre quem está logado, com o acesso de agora. A tela já entrou com a senha, então a sessão com PIN do
//    WhatsApp não se aplica; a ação que pede PIN continua pedindo.
//  • Falar pela tela NÃO abre a janela de 24 horas da Meta (só a mensagem da pessoa no WhatsApp abre).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const NAO_DEU_CERTO = 'Não consegui fazer isso agora. Tente de novo daqui a pouco.';

/** A loja aberta no aplicativo: uma das que a pessoa vê, ou 'todas'. Com uma loja só não há o que dizer. */
function lojaAberta(e: EscopoDoMister, dita: unknown): string | null {
  if (dita === undefined || dita === null || e.lojas.length < 2) return null;
  if (dita === 'todas' || e.lojas.some((l) => l.id === dita)) return String(dita);
  throw new BadRequestException('Não achei esta loja. Escolha a loja de novo.');
}

export interface ConversaNaTela extends Conversa {
  nome: string;
  /** O WhatsApp desta pessoa está ligado ao Mister? Sem isso, ele não a conhece e não há conversa. */
  ligado: boolean;
  /** O Mister está no ar? */
  disponivel: boolean;
}

@Injectable()
export class MisterConversaTelaService {
  private readonly logger = new Logger('MisterConversaTela');

  constructor(
    private readonly paraVoce: MisterParaVoceService,
    private readonly tela: MisterTelaService,
    private readonly fila: MisterFilaService,
    private readonly entrada: MisterEntradaService,
    private readonly numero: MisterNumeroService,
  ) {}

  private leitor(e: EscopoDoMister): LeitorDaTela {
    return { tenantId: e.tenantId, colaboradorId: e.colaboradorId, nivel: e.nivel, presa: e.presa, verValores: e.verValores };
  }

  async ler(user: AuthUser, antes: unknown): Promise<ConversaNaTela> {
    if (antes !== undefined && antes !== '' && (typeof antes !== 'string' || !INSTANTE.test(antes) || Number.isNaN(Date.parse(antes)))) throw new BadRequestException('Página desconhecida.');
    const e = await this.paraVoce.escopo(user);
    const [w, n] = await Promise.all([this.paraVoce.meuWhatsapp(e), this.numero.ler()]);
    const conversa: Conversa = w ? await this.tela.conversa(this.leitor(e), antes ? String(antes) : null) : { mensagens: [], haMais: false, respondendo: false };
    return { nome: primeiroNome(e.nome), ligado: !!w, disponivel: n.ligado, ...conversa };
  }

  /**
   * Uma mensagem escrita na tela. A `chave` é da tentativa: mandar de novo a mesma (a resposta da rede se perdeu) não pergunta
   * duas vezes. `sobre` é um cartão de "Para você": o Mister recebe o assunto como a mensagem dele que a pessoa está respondendo.
   */
  async mandar(user: AuthUser, dto: any): Promise<{ ok: true }> {
    // Os sinais ⟦ ⟧ são do Regem (dizem que o texto veio de uma foto ou foi encaminhado): ninguém os escreve pela tela.
    const texto = typeof dto?.texto === 'string' ? dto.texto.replace(/[⟦⟧]/g, '').trim() : '';
    if (!texto) throw new BadRequestException('Escreva a mensagem.');
    if (texto.length > TETOS.pergunta) throw new BadRequestException(`A mensagem passou de ${TETOS.pergunta} letras. Encurte e mande de novo.`);
    if (typeof dto?.chave !== 'string' || !UUID.test(dto.chave)) throw new BadRequestException('Não entendi esta mensagem. Atualize a tela e mande de novo.');
    if (dto.sobre !== undefined && dto.sobre !== null && typeof dto.sobre !== 'string') throw new BadRequestException('Assunto desconhecido.');

    const e = await this.paraVoce.escopo(user);
    const quem = await this.paraVoce.quem(e);
    // No aplicativo do Mister, a loja que ela tem aberta vai junto: "e ontem?" é sobre ela.
    const noApp = !!user.celularDoMister;
    const loja = noApp ? lojaAberta(e, dto.loja) : null;
    const chave = `${noApp ? 'app' : 'tela'}:${e.colaboradorId}:${dto.chave.toLowerCase()}`;
    if (await this.fila.jaEntrou(chave)) return { ok: true };
    if (!(await this.numero.ler()).ligado) throw new ConflictException('O Mister está fora do ar agora. Tente mais tarde.');

    const dono: DonoDaTela = { tenantId: e.tenantId, colaboradorId: e.colaboradorId, unidadeId: quem.vinculos[0].unidadeId, nivel: e.nivel, verValores: e.verValores };
    // PARAR AVISOS e VOLTAR AVISOS valem na hora, sem IA, como no WhatsApp.
    const comando = await this.entrada.comandoPelaTela(quem, texto);
    if (comando) {
      await this.tela.guardar(dono, [{ texto }], { de: 'pessoa' });
      await this.tela.guardar(dono, comando);
      return { ok: true };
    }

    // Parado (fase 3 dos agentes), a mensagem não entra na fila: na tela, quem escreveu lê por quê, e nada fica para depois.
    if (await this.entrada.misterParado(quem.vinculos[0])) throw new ConflictException(FRASE_DO_MISTER_PARADO);

    let cita: string | null = null;
    if (dto.sobre) {
      const { cartao: c } = await this.paraVoce.detalhe(user, dto.sobre);
      const assunto = [`Sobre isto: ${c.titulo}${c.loja ? ` (${c.loja})` : ''}.`, c.porque ?? '', c.semResposta ?? ''].map((t) => t.trim()).filter(Boolean).join(' ');
      const [id] = await this.tela.guardar(dono, [{ texto: assunto }]);
      cita = id ? `tela:${id}` : null;
    }
    const entrou = await this.fila.enfileirar({ ...quem.vinculos[0], telefone: quem.telefone }, texto, chave, null, cita, 'tela', loja);
    if (!entrou && !(await this.fila.jaEntrou(chave))) throw new HttpException('Há mensagens suas esperando resposta. Espere o Mister responder.', HttpStatus.TOO_MANY_REQUESTS);
    return { ok: true };
  }

  /** O toque num botão de uma mensagem DESTA conversa. Quem trata é o dono do botão, com as conferências dele. */
  async tocar(user: AuthUser, dto: any): Promise<{ ok: true }> {
    const botao = dto?.botao;
    if (typeof botao !== 'string' || botao.length > 120 || !this.entrada.ehBotaoDaTela(botao)) throw new BadRequestException('Botão desconhecido.');
    const e = await this.paraVoce.escopo(user);
    const achado = await this.tela.temOBotao(this.leitor(e), dto?.mensagem, botao);
    if (!achado) throw new NotFoundException('Não achei esta mensagem. Atualize a tela.');
    const quem = await this.paraVoce.quem(e);
    if (await this.entrada.misterParado(quem.vinculos[0], botao)) throw new ConflictException(FRASE_DO_MISTER_PARADO);
    const dono: DonoDaTela = { tenantId: e.tenantId, colaboradorId: e.colaboradorId, unidadeId: quem.vinculos[0].unidadeId, nivel: e.nivel, verValores: e.verValores };
    await this.tela.guardar(dono, [{ texto: achado.titulo }], { de: 'pessoa' });
    try {
      const { valor, respostas } = await this.numero.comEco(quem.telefone, () => this.entrada.tocarPelaTela(botao, quem), { tudo: true });
      await this.tela.guardar(dono, valor ? respostas : [{ texto: TEXTOS_DA_PROPOSTA.naoAchada }]);
    } catch (err: any) {
      this.logger.error(`o botão tocado na conversa da tela não foi tratado — ${err?.message ?? err}`, err?.stack);
      await this.tela.guardar(dono, [{ texto: NAO_DEU_CERTO }]);
    }
    return { ok: true };
  }

  async arquivo(user: AuthUser, id: string): Promise<{ dados: Buffer; nome: string; tipo: string }> {
    const a = await this.tela.arquivo(this.leitor(await this.paraVoce.escopo(user)), id);
    if (!a) throw new NotFoundException('Este arquivo não está mais aqui. Peça de novo ao Mister.');
    return a;
  }
}
