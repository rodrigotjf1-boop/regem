import { HttpException, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import type { RetiradaParaAnotar } from '../caixa-90-dias/caixa-na-conversa';
import { CaixaPeloMisterService } from '../caixa-90-dias/caixa-pelo-mister.service';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { minuscula } from '../cozinha/cozinha-contas';
import { codigoDoErro } from '../governo/governo.comum';
import { aFraseDaRecusa } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { respostaDaManutencao as aResposta } from './mister-acoes-manutencao';
import { type PropostaDaRetirada, retiradaPreparada, TEXTOS_DA_RETIRADA as T } from './mister-acoes-retirada';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { comMotivo, MOTIVO_DO_PIN, type MotivoDaFerramenta, motivoDoPerfil } from './mister-motivo';

type Feita = { feita: boolean; texto: string };

/**
 * O CAIXA DOS PRÓXIMOS DIAS PELO MISTER (CX5; as frases em `mister-acoes-retirada.ts` e, do lado da área, em `caixa-90-dias/caixa-na-conversa.ts`).
 * `previsao_do_caixa` responde com a conta da tela, e `anotar_retirada` grava pelo serviço dela, depois do botão. Só do presidente. Nada aqui paga,
 * antecipa, pede empréstimo ou muda a data de uma conta.
 */
@Injectable()
export class MisterPrevisaoDoCaixaService implements OnModuleInit {
  private readonly logger = new Logger('MisterPrevisaoDoCaixa');

  constructor(
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarPrevisaoDoCaixa((e, en) => this.consultar(e, en));
  }

  /** Achada na hora: o módulo da área é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligada aqui, ou sem o módulo. */
  private area(): CaixaPeloMisterService | null {
    if (!caixa90DiasLigado()) return null;
    try {
      return this.moduleRef?.get(CaixaPeloMisterService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /** `previsao_do_caixa`: o caixa, o limite do banco, a conta de um empréstimo ou as retiradas dos sócios. Só lê. */
  async consultar(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = this.area();
    if (!area) return recusa(T.indisponivel);
    if (!ehDaEmpresaInteira(e)) return comMotivo(T.soPresidente, motivoDoPerfil('o presidente'));
    if (e.pinPendente) return recusa(SESSAO_PEDE_PIN);
    try {
      return aResposta(await area.consultar(aPessoa(e), en));
    } catch (err) {
      if (err instanceof HttpException) return recusa(aFraseDaRecusa(err));
      this.logger.error(`o caixa dos próximos dias não foi lido (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  /** O que a pessoa disse de uma retirada, conferido com o extrato, sem gravar nada. `falas`: o que ela disse nesta conversa, de onde o nome do sócio vem. */
  async preparar(e: EscopoDoMister, en: Record<string, unknown>, falas: readonly string[]): Promise<PropostaDaRetirada | { erro: string; motivo?: MotivoDaFerramenta }> {
    const area = this.area();
    if (!area) return { erro: T.indisponivel };
    if (!ehDaEmpresaInteira(e)) return { erro: T.soPresidente, motivo: motivoDoPerfil('o presidente') };
    if (e.pinPendente) return { erro: T.pedeOPin, motivo: MOTIVO_DO_PIN };
    try {
      const dita = en.daRetirada && typeof en.daRetirada === 'object' && !Array.isArray(en.daRetirada) ? (en.daRetirada as Record<string, unknown>) : {};
      const r = await area.prepararRetirada(aPessoa(e), dita, falas);
      return 'erro' in r ? r : retiradaPreparada(r);
    } catch (err) {
      if (err instanceof HttpException) return { erro: aFraseDaRecusa(err) };
      this.logger.error(`a anotação da retirada não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei };
    }
  }

  /** O que a mensagem mostrou, pelo serviço da tela. A retirada que mudou no meio recusa com o motivo dele (V131). */
  async executar(p: { id: string; parametros: unknown }, e: EscopoDoMister): Promise<Feita> {
    const nao = (texto: string): Feita => ({ feita: false, texto });
    const area = this.area();
    if (!area) return nao(T.desligado);
    const { retirada } = (p.parametros ?? {}) as { retirada?: RetiradaParaAnotar };
    if (!retirada?.id) return nao(T.venceu);
    try {
      return { feita: true, texto: (await area.anotarRetirada(aPessoa(e), retirada)).texto };
    } catch (err) {
      if (err instanceof HttpException) return nao(minuscula(aFraseDaRecusa(err)));
      this.logger.error(`a anotação da proposta ${p.id} não se confirmou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.falhou);
    }
  }
}

/** O caixa é da empresa inteira: nem o presidente de uma loja só o vê. */
const ehDaEmpresaInteira = (e: Pick<EscopoDoMister, 'nivel' | 'presa'>): boolean => e.nivel === 'presidente' && !e.presa;
