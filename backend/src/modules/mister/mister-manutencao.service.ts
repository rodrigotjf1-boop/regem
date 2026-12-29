import { HttpException, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { podeAcessar } from '../../auth/permissoes';
import { hojeISO } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { type AcaoDaManutencao, lerDitado } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { aFraseDaRecusa, ManutencaoPeloMisterService, SEM_FOTOS } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { lerPerguntaDaManutencao } from '../manutencao-nuvem/mister/na-conversa';
import type { VouFazer } from '../manutencao-nuvem/mister/vou-fazer';
import { detectarImagem } from '../midia/midia.service';
import {
  asFalasDe,
  motivoDaRecusaDaManutencao,
  notaDaFoto,
  preparada,
  type PropostaDaManutencao,
  respostaDaManutencao,
  textoDoToque,
  TEXTOS_DA_MANUTENCAO_NO_MISTER as T,
} from './mister-acoes-manutencao';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { MisterManutencaoFotosService } from './mister-manutencao-fotos.service';
import { comMotivo, motivoDoPerfil } from './mister-motivo';

// A MANUTENÇÃO DA LOJA NO MISTER (fase M4; as regras e as frases em `mister-acoes-manutencao.ts` e, do lado da área, em `manutencao-nuvem/mister/`).
// `manutencao_da_loja` responde com as contas da tela, para a pessoa que está falando e a loja dela, e as ações gravam pelo serviço da tela.

type Loja = { atual: string | null; nome: string };
export const QUEM_CUIDA = 'o presidente, ou quem tem "Manutenção" no perfil';
export const cuidaDaManutencao = (e: Pick<EscopoDoMister, 'nivel' | 'permissoes'>): boolean => e.nivel === 'presidente' || podeAcessar(e.permissoes, 'manutencao');

@Injectable()
export class MisterManutencaoService implements OnModuleInit {
  private readonly logger = new Logger('MisterManutencao');

  constructor(
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly fotos?: MisterManutencaoFotosService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarManutencao((e, en, loja) => this.consulta(e, en, loja));
  }

  /** Achada na hora: o módulo da área é só da nuvem e não entra no do Mister (ERR-321). */
  private area(): ManutencaoPeloMisterService | null {
    try {
      return this.moduleRef?.get(ManutencaoPeloMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** `manutencao_da_loja`: o que as telas mostram, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = this.area();
    if (!area) return recusa(T.indisponivel);
    if (!cuidaDaManutencao(e)) return comMotivo(T.semPermissao, motivoDoPerfil(QUEM_CUIDA));
    // Quanto custou cada conserto e quem fez esperam o PIN da sessão, como os outros valores.
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    try {
      return respostaDaManutencao(await area.consultar(aPessoa(e), loja.atual, lerPerguntaDaManutencao(en)));
    } catch (err) {
      this.logger.error(`a manutenção não foi lida (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  // ─── A foto ────────────────────────────────────────────────────────────────────────────────

  /**
   * A foto que ela mandou fica à mão por um dia: pode ser do caso da luz, ou de um aparelho novo. Com um caso correndo, volta o que a IA precisa saber para
   * propor guardá-la. Nunca lança: sem isto, a foto segue como a de sempre.
   */
  async daFoto(quem: { tenantId: string; colaboradorId: string }, midiaId: string, bytes: Buffer, agora = Date.now()): Promise<string | null> {
    const area = this.area();
    if (!area || !this.fotos || !detectarImagem(bytes)) return null;
    try {
      const e = await this.ferramentas.escopoDaTela(quem.tenantId, quem.colaboradorId);
      if (!e || !cuidaDaManutencao(e)) return null;
      const numero = await this.fotos.chegou(quem, midiaId, bytes, agora);
      const casos = await area.casosEmAndamento(aPessoa(e), e.presa, agora);
      return casos.length ? notaDaFoto(numero, (await this.fotos.mandadas(quem, agora)).map((f) => f.numero), casos) : null;
    } catch (err) {
      this.logger.error(`a manutenção não ficou sabendo da foto da conversa (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return null;
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────────────────────

  /**
   * O que vai ser gravado, conferido com a tela e com o que a pessoa disse (V132), sem gravar nada. `falas` nulo: já foi conferido quando ela pediu, e agora
   * é o presidente quem decide.
   */
  async preparar(e: EscopoDoMister, acao: AcaoDaManutencao, en: Record<string, unknown>, loja: Loja, falas: readonly string[] | null): Promise<PropostaDaManutencao | { erro: string }> {
    const area = this.area();
    if (!area) return { erro: T.indisponivel };
    try {
      const v = await area.preparar(aPessoa(e), loja.atual, acao, lerDitado(en.naManutencao), { falas: falas && asFalasDe(falas), semValores: !!e.pinPendente, fotos: this.fotos?.da(e) ?? SEM_FOTOS });
      return 'erro' in v ? v : preparada(acao, v);
    } catch (err) {
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei };
    }
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: unknown; respondidaEm?: unknown }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string }> {
    const nao = (texto: string) => ({ feita: false, texto });
    const area = this.area();
    if (!area) return nao(T.desligado);
    const { lojaId, grava, depois } = (p.parametros ?? {}) as Partial<VouFazer>;
    if (!lojaId || !grava) return nao(T.falhou);
    // Cada toque é um pedido: a proposta igual, de outra hora, é a mesma linha.
    const chave = uuidDeChave('mister:manutencao:', p.id, ':', p.respondidaEm ? new Date(p.respondidaEm as string).toISOString() : hojeISO());
    try {
      const feito = await area.executar(aPessoa(e), lojaId, { grava, depois: depois ?? [] }, chave, Date.now(), this.fotos?.da(e));
      await this.fotos?.entraram(e, feito.guardadas ?? []);
      return { feita: true, texto: textoDoToque(feito) };
    } catch (err) {
      if (err instanceof HttpException) return nao(motivoDaRecusaDaManutencao(aFraseDaRecusa(err)));
      this.logger.error(`a proposta ${p.id} (${p.procedimento}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.falhou);
    }
  }
}
