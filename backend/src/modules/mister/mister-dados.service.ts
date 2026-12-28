import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { derivar } from '../../common/cifra-segredo';
import { hojeISO } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { DadosPeloMisterService, type NaConversa } from '../dados-da-loja/dados-pelo-mister.service';
import { lerPerguntaDosDados, palavras, type CasoConferido, type PedidoConferido } from '../dados-da-loja/ditado-na-conversa';
import { codigoDoErro } from '../governo/governo.comum';
import { enderecoDoApp } from './link-de-conferencia';
import { ACOES_DOS_DADOS, motivoDaRecusaDosDados, preparada, respostaDosDados, TEXTOS_DOS_DADOS_NO_MISTER as T, type AcaoDosDados, type PropostaDosDados } from './mister-acoes-dados';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DADOS E AS CÂMERAS DA LOJA NO MISTER (fase CD4; as regras e as frases em `mister-acoes-dados.ts` e, do lado da área, em
// `dados-da-loja/dados-na-conversa.ts`). `dados_e_cameras` responde com as contas da tela, sem o nome de ninguém, e as duas ações abrem um pedido ou um caso
// pelo serviço da tela. Apagar, entregar, marcar um passo e decidir são só na tela.
//
// O que a pessoa ditou (um nome, um telefone, o que houve) mora na proposta, em `pessoal`, só enquanto ela espera o toque.

type Loja = { atual: string | null; nome: string };

/** Achado na hora: o módulo da área é só da nuvem e não entra no do Mister (ERR-321). */
function servicoDosDados(moduleRef: ModuleRef | undefined): DadosPeloMisterService | null {
  try {
    return moduleRef?.get(DadosPeloMisterService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

/** O mesmo pedido corrigido troca o anterior; o de outra pessoa, não. A chave leva um resumo do nome que só o Regem sabe refazer. */
function alvoDoPedido(d: PedidoConferido): string {
  try {
    return `${d.quem}:${d.quer}:${derivar(`mister-dados:${palavras(d.nome).join(' ')}`).toString('hex').slice(0, 16)}`;
  } catch {
    // Sem a chave dos segredos não há resumo: o último que ela ditar é o que vale.
    return `${d.quem}:${d.quer}`;
  }
}
const alvoDoCaso = (d: CasoConferido): string => `caso:${d.oQue}:${d.aparelho ?? ''}`;

@Injectable()
export class MisterDadosService implements OnModuleInit {
  private readonly logger = new Logger('MisterDados');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarDadosECameras((e, en, loja) => this.consulta(e, en, loja));
  }

  // ─── A consulta ────────────────────────────────────────────────────────────────────────────

  /** `dados_e_cameras`: o que a tela mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = servicoDosDados(this.moduleRef);
    if (!area) return recusa(T.indisponivel);
    const q = lerPerguntaDosDados(en);
    try {
      if (!e.pinPendente) return comOEndereco(await area.consultar(aPessoa(e), loja.atual, q));
      // Os passos de quem perdeu um aparelho e onde câmera não fica não são dado de ninguém: não esperam o PIN da sessão.
      const semDados = area.semDados(q);
      return semDados ? comOEndereco(semDados) : recusa(SESSAO_PEDE_PIN);
    } catch (err) {
      this.logger.error(`os dados e as câmeras não foram lidos (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  // ─── Propor ────────────────────────────────────────────────────────────────────────────────

  /** A conferência do que foi ditado, sem gravar nada. `falas`: o que a pessoa disse nesta conversa, de onde o nome e o telefone têm de vir (V132). */
  async preparar(e: EscopoDoMister, acao: AcaoDosDados, en: Record<string, unknown>, loja: Loja, falas: readonly string[]): Promise<PropostaDosDados | { erro: string }> {
    const area = servicoDosDados(this.moduleRef);
    if (!area) return { erro: T.indisponivel };
    try {
      if (acao === 'abrir_pedido_de_dados') {
        const r = await area.prepararPedido(aPessoa(e), loja.atual, en.pedidoDeDados, falas);
        return 'erro' in r ? r : preparada(acao, r, alvoDoPedido(r.ditado));
      }
      const r = await area.prepararCaso(aPessoa(e), loja.atual, en.casoDeVazamento, falas);
      return 'erro' in r ? r : preparada(acao, r, alvoDoCaso(r.ditado));
    } catch (err) {
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei };
    }
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any; respondidaEm?: unknown }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string }> {
    const nao = (texto: string) => ({ feita: false, texto });
    const area = servicoDosDados(this.moduleRef);
    if (!area) return nao(T.desligado);
    const { lojaId, pessoal } = p.parametros ?? {};
    if (!pessoal?.ditado || !lojaId) return nao(T.venceu);
    // Cada toque é um pedido: a proposta igual, de outra hora, é a mesma linha.
    const chave = uuidDeChave('mister:dados:', p.id, ':', p.respondidaEm ? new Date(p.respondidaEm as any).toISOString() : hojeISO());
    const endereco = (rota: string): string => `${enderecoDoApp()}${rota}`;
    try {
      const texto =
        p.procedimento === 'abrir_pedido_de_dados'
          ? await area.anotarPedido(aPessoa(e), lojaId, pessoal.ditado, chave, endereco)
          : await area.abrirCaso(aPessoa(e), lojaId, pessoal.ditado, chave, endereco);
      return { feita: true, texto };
    } catch (err) {
      if (err instanceof HttpException) {
        const r = err.getResponse() as any;
        return nao(motivoDaRecusaDosDados(typeof r === 'string' ? { message: r } : r));
      }
      this.logger.error(`a proposta ${p.id} (${p.procedimento}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.falhou);
    } finally {
      await this.esquecer(p.id);
    }
  }

  // ─── O que a pessoa contou não fica ────────────────────────────────────────────────────────

  /** Respondida, a proposta não precisa mais dele. Se falhar, a faxina tira. */
  private async esquecer(id: string): Promise<void> {
    try {
      await this.db.execute(sql`update mister_proposta set parametros = parametros - 'pessoal' where id = ${id}::uuid`);
    } catch (err) {
      this.logger.warn(`o que foi ditado na proposta ${id} ainda não saiu dela (${codigoDoErro(err)})`);
    }
  }

  // ONDE RODA: só na nuvem (as propostas do Mister são só da nuvem).
  @Cron('43 * * * *')
  async faxina(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.limpar();
    } catch (err) {
      if (!semTabela(err)) this.logger.error(`a faxina dos pedidos e dos casos ditados falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
    }
  }

  /** O "Agora não", a que venceu sem resposta e a trocada por outra: ninguém passa por `executar`. `soDaEmpresa` é só dos testes. */
  async limpar(soDaEmpresa?: string): Promise<number> {
    const r = linhas(
      await this.db.execute(sql`
        update mister_proposta set parametros = parametros - 'pessoal'
         where procedimento in (${sql.join(ACOES_DOS_DADOS.map((a) => sql`${a}`), sql`, `)}) and parametros ? 'pessoal' ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and (situacao in ('vencida', 'recusada', 'nao_deu', 'feita') or vence_em < clock_timestamp() - interval '1 hour')
        returning id`),
    );
    return r.length;
  }
}

/** O link da parte da tela que responde à pergunta sai no fim da resposta. */
const comOEndereco = (r: NaConversa): ResultadoDaFerramenta => ({
  ...respostaDosDados(r), ...(r.rota ? { abrir: [{ rotulo: 'Dados e câmeras', url: `${enderecoDoApp()}${r.rota}` }] } : {}),
});
