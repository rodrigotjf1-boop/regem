import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { uuidDeChave } from '../../common/id-deterministico';
import { ehServidorLocal } from '../../common/modo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { lerPerguntaDoFiscal } from '../fiscalizacao/ditado-do-fiscal';
import { notaDaFotoDoPonto } from '../fiscalizacao/fiscalizacao-na-conversa';
import { FiscalizacaoPeloMisterService, type NaConversa, type Pronto, type Recusa } from '../fiscalizacao/fiscalizacao-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import { detectarImagem } from '../midia/midia.service';
import {
  ACOES_DA_FISCALIZACAO, cabeNaMensagem, FALHOU_NA_FISCALIZACAO, fotoPedida, motivoDaRecusaDaFiscalizacao, preparada, respostaDaFiscalizacao, temAFiscalizacao, TEXTOS_DA_FISCALIZACAO_NO_MISTER as T,
  type AcaoDaFiscalizacao, type FotoDaProposta, type PropostaDaFiscalizacao,
} from './mister-acoes-fiscalizacao';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { linhas, pessoaDoGoverno as aPessoa } from './mister-governo.comum';
import { MisterManutencaoFotosService } from './mister-manutencao-fotos.service';
import { MOTIVO_DO_PIN, motivoDoPerfil, type MotivoDaFerramenta } from './mister-motivo';
import { lojaDaConversa, noEndereco } from './mister-saude.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUANDO O FISCAL CHEGA, NO MISTER (fase QF4; as regras e as frases em `mister-acoes-fiscalizacao.ts` e, do lado da área, em `fiscalizacao/fiscalizacao-na-conversa.ts`).
// `fiscalizacao_da_loja` responde com as contas da tela, e as seis ações gravam pelos serviços dela, com as mesmas recusas. Mandar a pasta, liberar dado de cliente, o
// protocolo e a decisão são só na tela, com o PIN.
//
// O nome do fiscal e o que ele perguntou moram na proposta, em `pessoal`, só enquanto ela espera o toque.

type Loja = { atual: string | null; nome: string };
type Feita = { feita: boolean; texto: string };
type Quem = { tenantId: string; colaboradorId: string };
const SEM_LOJA_DITA: Loja = { atual: null, nome: '' };

/** Achado na hora: o módulo da área é só da nuvem e não entra no do Mister (ERR-321). Nulo: desligada aqui, ou sem o módulo. */
export function servicoDaFiscalizacao(moduleRef: ModuleRef | undefined): FiscalizacaoPeloMisterService | null {
  if (!fiscalizacaoLigada()) return null;
  try {
    return moduleRef?.get(FiscalizacaoPeloMisterService, { strict: false }) ?? null;
  } catch {
    return null;
  }
}

@Injectable()
export class MisterFiscalizacaoService implements OnModuleInit {
  private readonly logger = new Logger('MisterFiscalizacao');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly moduleRef?: ModuleRef,
    // A foto que a pessoa manda ganha um número por um dia, na mesma lista da manutenção: "a foto 2" é a mesma para as duas.
    @Optional() private readonly fotos?: MisterManutencaoFotosService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarFiscalizacao((e, en, loja) => this.consulta(e, en, loja));
  }

  // ─── A consulta ────────────────────────────────────────────────────────────

  /** `fiscalizacao_da_loja`: o que a tela desta pessoa mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const area = servicoDaFiscalizacao(this.moduleRef);
    if (!area) return recusa(T.indisponivel);
    if (!temAFiscalizacao(e)) return recusa(T.semAcesso);
    const q = lerPerguntaDoFiscal(en);
    // O que fazer com o fiscal ao lado não é dado de ninguém: não espera o PIN.
    if (e.pinPendente) return q.assunto === 'agora' ? comOEndereco(area.oQueFazer(q.orgao)) : recusa(SESSAO_PEDE_PIN);
    try {
      return comOEndereco(await area.consultar(aPessoa(e), lojaDaConversa(e, loja), q));
    } catch (err) {
      this.logger.error(`a fiscalização não foi lida (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return recusa(T.naoLi);
    }
  }

  // ─── A foto ────────────────────────────────────────────────────────────────

  /**
   * Com algo para arrumar na lista desta pessoa, a foto que ela mandou ganha um número, e volta o que a IA precisa saber para propor "está pronto". Nunca lança: sem
   * isto, a foto segue como a de sempre.
   */
  async daFoto(quem: Quem, midiaId: string, bytes: Buffer): Promise<string | null> {
    const area = servicoDaFiscalizacao(this.moduleRef);
    if (!area || !this.fotos || !detectarImagem(bytes)) return null;
    try {
      const e = await this.ferramentas.escopoDaTela(quem.tenantId, quem.colaboradorId);
      if (!e || !temAFiscalizacao(e)) return null;
      const pontos = await area.aFotoServe(aPessoa(e), lojaDaConversa(e, SEM_LOJA_DITA));
      return pontos.length ? notaDaFotoDoPonto(await this.fotos.chegou(quem, midiaId, bytes), pontos) : null;
    } catch (err) {
      this.logger.error(`a fiscalização não ficou sabendo da foto da conversa (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return null;
    }
  }

  /** O papel que o leitor acabou de mandar à caixa do presidente é o que o fiscal deixou? Se é, a visita acaba, e volta o que dizer a quem mandou. Nunca lança. */
  async oPapelDaVisita(e: EscopoDoMister, lojaId: string | null, hash: string | null): Promise<string | null> {
    const area = temAFiscalizacao(e) ? servicoDaFiscalizacao(this.moduleRef) : null;
    return area && lojaId && hash ? area.oPapelDaVisita(aPessoa(e), lojaId, hash) : null;
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  /** A conferência do que foi ditado, sem gravar nada. `falas`: o que a pessoa disse nesta conversa, de onde o nome do fiscal tem de vir (V132). */
  async preparar(
    e: EscopoDoMister, acao: AcaoDaFiscalizacao, en: Record<string, unknown>, loja: Loja, falas: readonly string[],
  ): Promise<PropostaDaFiscalizacao | { erro: string; motivo?: MotivoDaFerramenta }> {
    const area = servicoDaFiscalizacao(this.moduleRef);
    if (!area) return { erro: T.indisponivel };
    if (e.pinPendente) return { erro: T.pedeOPin, motivo: MOTIVO_DO_PIN };
    try {
      const r = await this.oQueVaiFazer(area, aPessoa(e), lojaDaConversa(e, loja), acao, en.doFiscal, falas);
      if ('erro' in r) return r.doPresidente ? { erro: T.soPresidente, motivo: motivoDoPerfil('o presidente') } : { erro: r.erro };
      const foto = await this.aFoto(e, fotoPedida(r));
      if (foto && 'erro' in foto) return foto;
      const p = preparada(acao, r, foto);
      return cabeNaMensagem(acao, p.resumo) ? p : { erro: T.comprido };
    } catch (err) {
      this.logger.error(`${acao} não foi preparada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return { erro: T.naoPreparei };
    }
  }

  private oQueVaiFazer(area: FiscalizacaoPeloMisterService, u: AuthUser, unidade: string | null, acao: AcaoDaFiscalizacao, ditado: unknown, falas: readonly string[]): Promise<Pronto<unknown> | Recusa> {
    switch (acao) {
      case 'visita_do_fiscal_abrir': return area.prepararAbrir(u, unidade, ditado, falas);
      case 'visita_do_fiscal_anotar': return area.prepararAnotar(u, unidade, ditado, falas);
      case 'visita_do_fiscal_orientou': return area.prepararOrientou(u, unidade, ditado, falas);
      case 'papel_do_fiscal_tarefa': return area.prepararPassar(u, unidade, ditado, falas);
      case 'papel_do_fiscal_feito': return area.prepararFeito(u, unidade, ditado);
      case 'papel_do_fiscal_pergunta': return area.prepararPergunta(u, unidade, ditado);
    }
  }

  /** A foto que a pessoa quer junto, entre as que ela mandou e ainda valem. */
  private async aFoto(e: EscopoDoMister, numero: number | null): Promise<FotoDaProposta | { erro: string } | null> {
    if (numero === null) return null;
    const ha = (await this.fotos?.mandadas(e)) ?? [];
    const f = ha.find((x) => x.numero === numero);
    return f ? { numero, midiaId: f.midiaId, sha256: f.sha256 } : { erro: T.semEssaFoto(numero, ha.map((x) => x.numero)) };
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /** O que a mensagem mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any; respondidaEm?: unknown }, e: EscopoDoMister): Promise<Feita> {
    const nao = (texto: string): Feita => ({ feita: false, texto });
    const area = servicoDaFiscalizacao(this.moduleRef);
    if (!area) return nao(T.desligado);
    const { lojaId, pessoal } = p.parametros ?? {};
    if (!pessoal?.ditado || !lojaId) return nao(T.venceu);
    try {
      const foto = pessoal.foto as FotoDaProposta | undefined;
      const arquivo = foto ? ((await this.fotos?.da(e).deNovo(foto))?.buffer ?? null) : null;
      if (foto && !arquivo) return nao(T.aFotoSumiu);
      const texto = await this.gravar(area, p, aPessoa(e), lojaId, pessoal.ditado, arquivo);
      if (foto) await this.fotos?.entraram(e, [foto.midiaId]);
      return { feita: true, texto };
    } catch (err) {
      if (err instanceof HttpException) {
        const r = err.getResponse() as any;
        return nao(motivoDaRecusaDaFiscalizacao(typeof r === 'string' ? { message: r } : r));
      }
      this.logger.error(`a proposta ${p.id} (${p.procedimento}) não foi executada (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(FALHOU_NA_FISCALIZACAO);
    } finally {
      await this.esquecer(p.id);
    }
  }

  private gravar(area: FiscalizacaoPeloMisterService, p: { id: string; procedimento: string; respondidaEm?: unknown }, u: AuthUser, lojaId: string, ditado: any, arquivo: Buffer | null): Promise<string> {
    // Cada toque é um pedido: a proposta igual, de outra hora, é a mesma linha.
    const chave = uuidDeChave('mister:fiscalizacao:', p.id, ':', p.respondidaEm ? new Date(p.respondidaEm as any).toISOString() : hojeISO());
    switch (p.procedimento as AcaoDaFiscalizacao) {
      case 'visita_do_fiscal_abrir': return area.abrir(u, lojaId, ditado, chave, noEndereco);
      case 'visita_do_fiscal_anotar': return area.anotar(u, lojaId, ditado, chave, noEndereco);
      case 'visita_do_fiscal_orientou': return area.orientou(u, lojaId, ditado, chave, noEndereco);
      case 'papel_do_fiscal_tarefa': return area.passar(u, lojaId, ditado, chave, noEndereco);
      case 'papel_do_fiscal_feito': return area.darComoFeito(u, lojaId, ditado, arquivo, noEndereco);
      case 'papel_do_fiscal_pergunta': return area.perguntar(u, lojaId, ditado, noEndereco);
    }
  }

  // ─── O que a pessoa contou não fica ────────────────────────────────────────

  /** Respondida, a proposta não precisa mais dele. Se falhar, a faxina tira. */
  private async esquecer(id: string): Promise<void> {
    try {
      await this.db.execute(sql`update mister_proposta set parametros = parametros - 'pessoal' where id = ${id}::uuid`);
    } catch (err) {
      this.logger.warn(`o que foi ditado na proposta ${id} ainda não saiu dela (${codigoDoErro(err)})`);
    }
  }

  // ONDE RODA: só na nuvem (as propostas do Mister são só da nuvem).
  @Cron('57 * * * *')
  async faxina(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.limpar();
    } catch (err) {
      if (!semTabela(err)) this.logger.error(`a faxina do que foi ditado de uma visita falhou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
    }
  }

  /** O "Agora não", a que venceu sem resposta e a trocada por outra: ninguém passa por `executar`. `soDaEmpresa` é só dos testes. */
  async limpar(soDaEmpresa?: string): Promise<number> {
    const r = linhas(
      await this.db.execute(sql`
        update mister_proposta set parametros = parametros - 'pessoal'
         where procedimento in (${sql.join(ACOES_DA_FISCALIZACAO.map((a) => sql`${a}`), sql`, `)}) and parametros ? 'pessoal' ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
           and (situacao in ('vencida', 'recusada', 'nao_deu', 'feita') or vence_em < clock_timestamp() - interval '1 hour')
        returning id`),
    );
    return r.length;
  }
}

/** O link da parte da tela que responde à pergunta sai no fim da resposta. */
const comOEndereco = (r: NaConversa): ResultadoDaFerramenta => ({ ...respostaDaFiscalizacao(r), ...(r.rota ? { abrir: [{ rotulo: 'Fiscalização', url: noEndereco(r.rota) }] } : {}) });
