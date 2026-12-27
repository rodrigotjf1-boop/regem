import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO, horaNoFuso } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados, semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import type { Caixa, ResultadoDaOlhada } from '../governo/caixas.regras';
import { idDaCertidao } from '../governo/certidoes.leitura';
import { ehDaEmpresa, TIPOS_DE_CERTIDAO, type TipoDeCertidao } from '../governo/certidoes.regras';
import { codigoDoErro } from '../governo/governo.comum';
import { lerAjustes } from '../governo/governo-ajustes.service';
import type { GovernoMisterService } from '../governo/governo-mister.service';
import { ModuloService } from '../modulo/modulo.service';
import { enderecoDoApp } from './link-de-conferencia';
import {
  ACOES_DO_GOVERNO, aCaixa, DIGA_QUE_E_DA_EMPRESA, esperaOMotivo, esperaOPrazo, fraseDaOlhada, fraseDoNaoE, motivoDaRecusaDoGoverno, ondeConferir,
  PERGUNTA_DO_MOTIVO, PERGUNTA_DO_PRAZO, PRAZO_DA_ESPERA_MIN, TEXTOS_DO_GOVERNO_NO_MISTER as T,
  type AcaoDoGoverno, type Olhada, type ParametrosDoGoverno, type PedidoDoGoverno,
} from './mister-acoes-governo';
import { fraseDaVolta } from './mister-avisos-fiscal';
import {
  aCertidao, botaoDoGoverno, ehAvisoDoGoverno, governoPodeIrA, lerBotaoDoGoverno, MARCA_DE_QUEM_PEDIU, ONDE_FICAM_AS_CAIXAS, PREFIXO_DO_GOVERNO, quandoVoltarNoGoverno,
  rotaDoGoverno, type AcaoDoBotaoDoGoverno, type AssuntoDoGoverno,
} from './mister-avisos-governo';
import { MisterEntradaService, type QuemTocou } from './mister-entrada.service';
import { DOCUMENTO_PEDE_PIN, MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { MisterGovernoPapelService } from './mister-governo-papel.service';
import {
  aOlhadaDaConversa, aPublicacaoDaConversa, botoesDoPedidoDoGoverno, botoesDoQueTinha, falaDeCertidao, fraseDasLiberadas, lerPedidoDaConsulta, liberadasNaConversa,
  linhaDoQueEspera, MANDE_O_PDF, mensagemDoCaminho, perguntaDoQueTinha, perguntaSeAvisa, recusaAGerencia, respostaDoGoverno, SITE_OFICIAL, type CertidaoLiberada,
} from './mister-governo-conversa';
import { codigoDe, gravarPedido, linhas, mensagemDe, pessoaDoGoverno, servicoDoGoverno } from './mister-governo.comum';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import type { Resposta } from './mister.regras';
import { presidenteRecebe } from './presidente-recebe';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CERTIDÕES, AS CAIXAS DO GOVERNO E O DIÁRIO NO MISTER (fase G3; as regras e as frases em `mister-acoes-governo.ts`,
// `mister-governo-conversa.ts` e `mister-avisos-governo.ts`; o arquivo que chega na conversa, em `mister-governo-papel.service.ts`).
//
//  • `certidoes_e_caixas` responde "a federal está em dia?", "quem depende da do FGTS?" e "alguém olhou a caixa da Justiça?", com o que a
//    tela mostra. Só ao presidente: a gerência recebe a certidão que ele liberou para a loja dela, ou o motivo e a oferta de avisar.
//  • Nada aqui abre mensagem do governo, nem com o PIN (CG-5), tira certidão, responde a um órgão ou fala com alguém. O "Já olhei", o "É a
//    minha" e o "Já cuidei" anotam o que a PESSOA fez, pelo serviço da tela. A pergunta ao contador ou ao advogado é um texto pronto: quem
//    manda é ela.
//  • Com `CERTIDOES_E_CAIXAS` desligada, tudo recusa.

export const TEXTOS_DO_TOQUE_DO_GOVERNO = {
  naoESeu: 'Esse botão não vale para você: as certidões e as caixas do governo são do presidente.',
  jaResolvido: 'Esse aviso já foi resolvido. O que vale agora está em Vencimentos.',
  mudou: 'Esse aviso mudou depois da mensagem. Veja como está agora em Vencimentos.',
  ver: 'Está em Vencimentos.',
  feita: `Anotado: feita. Ela sai de "Para fazer", em ${ONDE_FICAM_AS_CAIXAS}.`,
  avisado: 'Combinado: o presidente vai saber que você pediu.',
  naoRecebe: 'O presidente não recebe este aviso pelo Mister. Conte a ele você mesmo.',
  naoPrecisa: 'Certo, não aviso.',
  falhou: 'Não consegui tratar o toque agora. Tente de novo em instantes.',
} as const;
const D = TEXTOS_DO_TOQUE_DO_GOVERNO;

const DESLIGADO = 'as certidões e as caixas do governo não estão ligadas agora. Nada foi feito.';
const ABRIR = 'Abrir em Vencimentos';

/** Os botões de cada assunto. O aviso pode ter mudado depois da mensagem: quem confere é o serviço da tela, com o que vale agora. */
const CABEM: Record<AssuntoDoGoverno, readonly AcaoDoBotaoDoGoverno[]> = {
  certidao: ['caminho', 'contador', 'ver', 'depois'],
  caixa: ['caminho', 'contador', 'olhei', 'nada', 'abri', 'outro', 'li', 'estranho', 'depois'],
  publicacao: ['minha', 'naoe', 'ver'],
  tarefa: ['feita', 'ver', 'depois'],
  perguntou: ['ver'],
};
/** O caminho, a pergunta pronta e a tela servem também depois de o aviso fechar. */
const VALEM_NO_FECHADO: readonly AcaoDoBotaoDoGoverno[] = ['ver', 'caminho', 'contador'];
/** Não mostram nem mudam nada: não esperam o PIN da sessão. */
const NAO_ESPERAM_O_PIN: readonly AcaoDoBotaoDoGoverno[] = ['ver', 'depois'];
/** "Tinha alguma coisa?": a resposta que o serviço da tela guarda. */
const TINHA: Partial<Record<AcaoDoBotaoDoGoverno, ResultadoDaOlhada>> = { nada: 'nada', outro: 'outro_abre', li: 'nada', estranho: 'estranho' };
const DO_RELATORIO: readonly AcaoDoBotaoDoGoverno[] = ['li', 'estranho'];

type Loja = { atual: string | null; nome: string };
type Preparada = PedidoDoGoverno & { unidadeId: null };
type Pedida = { alvo: string; tipo: TipoDeCertidao | null };

@Injectable()
export class MisterGovernoService implements OnModuleInit {
  private readonly logger = new Logger('MisterGoverno');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    private readonly papel: MisterGovernoPapelService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly preferencia?: MisterPreferenciaService,
    @Optional() private readonly modulos?: ModuloService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DO_GOVERNO, (id, quem) => this.tocou(id, quem));
    this.ferramentas.registrarCertidoesECaixas((e, en, loja) => this.consulta(e, en, loja));
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  // ─── A consulta ──────────────────────────────────────────────────────────────────────

  /** `certidoes_e_caixas`: o que a tela mostra, para a conversa. Só lê. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const s = servicoDoGoverno(this.moduleRef);
    if (!s) return recusa(T.indisponivel);
    if (e.pinPendente) return recusa(DOCUMENTO_PEDE_PIN);
    if (e.nivel !== 'presidente') return this.aoGerente(e, en);
    return { ok: true, dados: respostaDoGoverno(await s.retrato(e.tenantId, new Date()), lerPedidoDaConsulta(en), loja.atual) };
  }

  /** A gerência que perguntou ou pediu: a certidão que ela tem liberada, ou o motivo, o que ela pode ver e a oferta de avisar o presidente. */
  async aoGerente(e: EscopoDoMister, en: Record<string, unknown>): Promise<ResultadoDaFerramenta> {
    const s = servicoDoGoverno(this.moduleRef);
    if (!s) return { ok: false, dados: { erro: T.indisponivel } };
    const pedido = lerPedidoDaConsulta(en);
    const liberadas = await this.liberadas(s, e);
    const asQuePediu = liberadasNaConversa(pedido, liberadas);
    if (asQuePediu) return asQuePediu;
    const oferta = falaDeCertidao(pedido) && (await this.podeAvisar(s, e)) ? this.oferta(e, pedido.certidao) : null;
    return { ...recusaAGerencia(fraseDasLiberadas(liberadas), !!oferta), ...(oferta ? { mensagens: [oferta] } : {}) };
  }

  /** As que o presidente liberou, pela mesma lista da tela da gerência. */
  private async liberadas(s: GovernoMisterService, e: EscopoDoMister): Promise<CertidaoLiberada[]> {
    if (e.nivel !== 'gerente') return [];
    const { hoje, itens } = await s.certidoes.listar(pessoaDoGoverno(e), e.presa, {});
    return itens.map((c) => ({ tipo: c.tipo, loja: c.loja ? { nome: c.loja } : null, venceEm: c.venceEm, hoje }));
  }

  private oferta(e: EscopoDoMister, tipo: TipoDeCertidao | null) {
    const { alvo } = this.asQuePodePedir(e).find((p) => p.tipo === tipo) ?? { alvo: e.tenantId };
    return {
      texto: perguntaSeAvisa(tipo),
      botoes: [botaoDoGoverno('avisar', alvo, 'Avisar o presidente'), botaoDoGoverno('naoprecisa', alvo, 'Não precisa')],
      chave: `oferta-governo:${alvo}`,
    };
  }

  /** O botão leva o id da certidão que ela pediu, ou o da empresa quando ela não disse qual: na volta, é por aqui que se sabe qual era. */
  private asQuePodePedir(e: EscopoDoMister): Pedida[] {
    const loja = e.presa ?? (e.lojas.length === 1 ? e.lojas[0].id : null);
    const daVez = TIPOS_DE_CERTIDAO.filter((t) => ehDaEmpresa(t) || loja);
    return [{ alvo: e.tenantId, tipo: null }, ...daVez.map((tipo) => ({ alvo: idDaCertidao(e.tenantId, tipo, ehDaEmpresa(tipo) ? null : loja), tipo }))];
  }

  private async podeAvisar(s: GovernoMisterService, e: EscopoDoMister): Promise<boolean> {
    return e.nivel === 'gerente' && (!!e.naTela || !(await this.numero.semJanela())) && (await this.oPresidenteRecebe(s, e.tenantId));
  }

  /** Só se oferece e só se promete o aviso que sai. */
  private async oPresidenteRecebe(s: GovernoMisterService, tenantId: string): Promise<boolean> {
    try {
      return (await presidenteRecebe(this.db, this.modulos, tenantId, null, 'governo_certidao')) && (await s.olha(tenantId));
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver se o presidente recebe o aviso das certidões — ${codigoDoErro(err)}`);
      return false;
    }
  }

  // ─── Propor ──────────────────────────────────────────────────────────────────────────

  /**
   * A conferência do que a IA pediu, sem gravar nada. O que a proposta guarda é o que a mensagem mostra (V125). `falas`: o que a pessoa
   * disse na conversa, de onde o motivo tem de vir (V132).
   */
  async preparar(e: EscopoDoMister, c: ParametrosDoGoverno, falas: readonly string[]): Promise<Preparada | { erro: string }> {
    const s = servicoDoGoverno(this.moduleRef);
    if (!s) return { erro: T.indisponivel };
    if (e.nivel !== 'presidente') return { erro: T.soPresidente };
    const pronta = await this.oQueMostrar(s, e, c, falas);
    return 'erro' in pronta ? pronta : { ...pronta, unidadeId: null };
  }

  private async oQueMostrar(s: GovernoMisterService, e: EscopoDoMister, c: ParametrosDoGoverno, falas: readonly string[]): Promise<PedidoDoGoverno | { erro: string }> {
    const hoje = hojeISO();
    if (c.acao === 'guardar_lista_do_bc') return this.papel.prepararALista(e, c.desconhecidas, hoje);
    if (c.acao === 'caixa_olhada') return aOlhadaDaConversa(c, (await lerAjustes(this.db, e.tenantId)).valores.respostaDoContador, hoje, falas);
    return aPublicacaoDaConversa(c, await s.publicacao(e.tenantId, c.publicacao), hoje, falas);
  }

  /** O que espera uma palavra desta pessoa, para o "TRABALHO EM ANDAMENTO" da conversa. Nunca lança. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (e.nivel !== 'presidente' || e.pinPendente || !servicoDoGoverno(this.moduleRef)) return [];
    try {
      const abertas = linhas(await this.db.execute(sql`
        select procedimento, parametros from mister_proposta
         where tenant_id = ${e.tenantId}::uuid and situacao = 'proposta' and vence_em > clock_timestamp()
           and parametros ->> 'colaboradorId' = ${e.colaboradorId}
           and procedimento in (${sql.join(ACOES_DO_GOVERNO.map((a) => sql`${a}`), sql`, `)})
         order by criada_em desc, id desc limit 5`));
      return abertas.map(linhaDoQueEspera).filter((l): l is string => !!l);
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que espera a pessoa nas certidões e nas caixas — ${codigoDoErro(err)}`);
      return [];
    }
  }

  // ─── Fazer ───────────────────────────────────────────────────────────────────────────

  /** O que a proposta autorizada mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string }> {
    const nao = (texto: string) => ({ feita: false, texto });
    const s = servicoDoGoverno(this.moduleRef);
    if (!s) return nao(DESLIGADO);
    const acao = p.procedimento as AcaoDoGoverno;
    const d = p.parametros ?? {};
    const u = pessoaDoGoverno(e);
    // O pedido igual renova a mesma proposta: no outro dia, é outra olhada.
    const chave = uuidDeChave('mister:governo', p.id, hojeISO());
    try {
      switch (acao) {
        case 'caixa_olhada':
          return { feita: true, texto: await this.anotarAOlhada(s, e, d as Olhada, chave, null) };
        case 'publicacao_da_empresa':
          await s.diario.daEmpresa(u, d.publicacao, { versao: d.versao, mandarAoAdvogado: false });
          return { feita: true, texto: DIGA_QUE_E_DA_EMPRESA };
        case 'publicacao_nao_e':
          if (!d.motivo) return nao('falta o motivo. Nada foi anotado.');
          return { feita: true, texto: fraseDoNaoE((await s.diario.naoE(u, d.publicacao, { versao: d.versao, motivo: d.motivo })).outras) };
        default:
          return await this.papel.executar(s, p, e, chave);
      }
    } catch (err) {
      if (err instanceof HttpException) {
        const r = err.getResponse() as any;
        return nao(`${motivoDaRecusaDoGoverno(typeof r === 'string' ? { message: r } : r)}.`);
      }
      this.logger.error(`a proposta ${p.id} (${acao}) não foi executada — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return nao(`algo falhou no meio. Confira em ${ondeConferir(acao)} antes de pedir de novo.`);
    }
  }

  /** A olhada, pelo serviço da tela, e a frase do que ficou anotado. */
  private async anotarAOlhada(s: GovernoMisterService, e: EscopoDoMister, o: Olhada, chave: string, hora: string | null): Promise<string> {
    const u = pessoaDoGoverno(e);
    const { repetido, caixa } =
      o.caixa === 'banco_central'
        ? await s.caixas.relatorio(u, { chave, resultado: o.resultado })
        : await s.caixas.olhada(u, o.caixa, { chave, resultado: o.resultado, quem: o.quem, ...(o.prazo ? { prazo: o.prazo } : {}) });
    return fraseDaOlhada(o, { repetido, lembrete: caixa.lembrete, faixa: caixa.faixa.texto }, hojeISO(), hora);
  }

  // ─── Os botões ───────────────────────────────────────────────────────────────────────

  /** Os botões `gov:`, no WhatsApp e em Mister › Para você. A pessoa é conferida AGORA: o acesso, o perfil e o assunto do aviso. */
  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoGoverno(botaoId);
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!b || !empresas.length) return false;
    if (b.acao === 'avisar' || b.acao === 'naoprecisa') return this.tocouNaOferta(b.acao, b.alvo, quem);
    if (b.acao === 'nossas' || b.acao === 'desconheco') return this.papel.responderALista(b.acao, b.alvo, quem);
    const [a] = await this.osAvisos(sql`id = ${b.alvo}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`);
    if (!a || !ehAvisoDoGoverno(a.tipo)) return false;
    const v = quem.vinculos.find((x) => x.tenantId === a.tenantId)!;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || !governoPodeIrA(a, e.nivel)) return this.falarE(quem.telefone, D.naoESeu);
    const s = servicoDoGoverno(this.moduleRef);
    if (!s) return this.falarE(quem.telefone, T.indisponivel);
    if (a.situacao !== 'aberto' && !VALEM_NO_FECHADO.includes(b.acao)) return this.falarE(quem.telefone, D.jaResolvido);
    if (!CABEM[a.dados?.assunto as AssuntoDoGoverno]?.includes(b.acao)) return this.falarE(quem.telefone, D.mudou);
    try {
      // No WhatsApp, o que mostra ou muda algo espera o PIN da sessão, quando a empresa o usa. A tela já é a pessoa dentro do Regem.
      if (quem.wamid && !NAO_ESPERAM_O_PIN.includes(b.acao) && (await this.propostas.sessaoPendente(v.tenantId, v.colaboradorId, quem.telefone))) return true;
      return await this.tratar(s, b.acao, a, e, quem);
    } catch (err) {
      if (err instanceof HttpException) return this.falarE(quem.telefone, codigoDe(err) === 'MUDOU' ? D.mudou : mensagemDe(err));
      this.logger.error(`o botão ${b.acao} do aviso ${a.id} não foi tratado — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return this.falarE(quem.telefone, D.falhou);
    }
  }

  private async tratar(s: GovernoMisterService, acao: AcaoDoBotaoDoGoverno, a: any, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    const { telefone } = quem;
    const d = a.dados;
    switch (acao) {
      case 'depois':
        return this.depoisPeloToque(a, e, quem);
      case 'caminho':
        return this.oCaminho(s, d, e, telefone);
      case 'contador': {
        const u = pessoaDoGoverno(e);
        const m = d.caixa ? await s.caixas.perguntar(u, d.caixa, {}) : await s.certidoes.perguntarAoContador(u, d.certidao, {});
        return this.falarE(telefone, perguntaPronta(m), { titulo: 'Abrir no WhatsApp', url: m.link });
      }
      case 'olhei':
        return this.falarE(telefone, perguntaDoQueTinha(d.caixa), undefined, botoesDoQueTinha(a.id, d.caixa));
      case 'abri':
        if (d.caixa === 'banco_central') return this.falarE(telefone, D.mudou);
        return this.perguntar(e, 'caixa_olhada', esperaOPrazo(d.caixa), PERGUNTA_DO_PRAZO, telefone);
      case 'nada':
      case 'outro':
      case 'li':
      case 'estranho':
        return this.oQueTinha(s, acao, a.id, d.caixa, e, telefone);
      case 'minha':
      case 'naoe':
        return this.aPublicacao(s, acao, d, e, telefone);
      case 'feita': {
        const t = (await s.retrato(e.tenantId, new Date())).tarefas.find((x) => x.id === d.tarefa);
        if (!t) return this.falarE(telefone, D.jaResolvido);
        await s.tarefas.marcar(pessoaDoGoverno(e), t.id, { versao: t.versao, feita: true });
        return this.falarE(telefone, D.feita);
      }
      default:
        return this.falarE(telefone, D.ver, this.naTela(d));
    }
  }

  /** O passo a passo, com o endereço oficial no botão: quem entra é a pessoa, no navegador dela. */
  private async oCaminho(s: GovernoMisterService, d: any, e: EscopoDoMister, telefone: string): Promise<true> {
    const u = pessoaDoGoverno(e);
    const relatorio = d.caixa === 'banco_central';
    const { titulo, como } = d.caixa
      ? { titulo: relatorio ? 'Como pegar o relatório do Banco Central' : `Como olhar ${aCaixa(d.caixa)}`, como: (await s.caixas.detalhe(u, d.caixa)).comoOlhar }
      : await s.certidoes.detalhe(u, null, d.certidao).then((c) => ({ titulo: `Como tirar a ${aCertidao({ tipo: c.tipo, loja: c.loja ? { nome: c.loja } : null })}`, como: c.comoTirar! }));
    const texto = mensagemDoCaminho(titulo, como.passos, d.caixa && !relatorio ? null : MANDE_O_PDF);
    return this.falarE(telefone, texto, como.endereco ? { titulo: SITE_OFICIAL, url: como.endereco } : undefined);
  }

  /** "Nada novo", "O contador abre", "Não, tudo nosso" e "Tinha": a olhada, com a resposta da pessoa. */
  private async oQueTinha(s: GovernoMisterService, acao: AcaoDoBotaoDoGoverno, avisoId: string, caixa: Caixa, e: EscopoDoMister, telefone: string): Promise<true> {
    if ((caixa === 'banco_central') !== DO_RELATORIO.includes(acao)) return this.falarE(telefone, D.mudou);
    const resultado = TINHA[acao]!;
    const chave = uuidDeChave('mister:governo', avisoId, hojeISO(), resultado);
    const texto = await this.anotarAOlhada(s, e, { caixa, resultado, prazo: null, quem: 'presidente' }, chave, horaNoFuso(new Date()));
    const pedir = acao === 'outro' ? [botaoDoGoverno('contador', avisoId, caixa === 'justica' ? 'Pedir ao advogado' : 'Pedir ao contador')] : [];
    return this.falarE(telefone, texto, undefined, pedir);
  }

  private async aPublicacao(s: GovernoMisterService, acao: 'minha' | 'naoe', d: any, e: EscopoDoMister, telefone: string): Promise<true> {
    const p = await s.publicacao(e.tenantId, d.publicacao);
    if (!p) return this.falarE(telefone, D.jaResolvido);
    if (acao === 'naoe') return this.perguntar(e, 'publicacao_nao_e', esperaOMotivo(p, hojeISO()), PERGUNTA_DO_MOTIVO, telefone);
    await s.diario.daEmpresa(pessoaDoGoverno(e), p.id, { versao: p.versao, mandarAoAdvogado: false });
    return this.falarE(telefone, DIGA_QUE_E_DA_EMPRESA, this.naTela(d));
  }

  /** Falta a pessoa escrever a data ou o motivo: a proposta guarda o que já se sabe, e nada fica anotado antes disso. */
  private async perguntar(e: EscopoDoMister, acao: AcaoDoGoverno, pedido: PedidoDoGoverno, pergunta: string, telefone: string): Promise<true> {
    const p = await gravarPedido(this.propostas, e, acao, pedido, PRAZO_DA_ESPERA_MIN);
    if (!p) return this.falarE(telefone, T.emAndamento);
    return this.falarE(telefone, pergunta, undefined, botoesDoPedidoDoGoverno({ id: p.id, procedimento: acao, parametros: pedido.parametros }));
  }

  /** "Agora não": este aviso fica calado para esta pessoa até o dia de voltar; se continuar em aberto, ele volta. */
  private async depoisPeloToque(a: any, e: EscopoDoMister, quem: QuemTocou): Promise<true> {
    if (!this.preferencia) return this.falarE(quem.telefone, D.falhou);
    const hoje = hojeISO();
    const v = quandoVoltarNoGoverno(a.dados, hoje);
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(`${v.dia}T${v.hhmm}:00`)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    await this.preferencia.calar(e, { escopo: 'caso', alvo: a.id, motivo: 'agora_nao', ate: new Date(l.em) });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: quem.wamid ? 'whatsapp' : 'tela', assunto: a.tipo, ref: a.id });
    return this.falarE(quem.telefone, fraseDaVolta(v, hoje));
  }

  /** "Avisar o presidente" e "Não precisa", na conversa com a gerência. */
  private async tocouNaOferta(acao: 'avisar' | 'naoprecisa', alvo: string, quem: QuemTocou): Promise<boolean> {
    try {
      for (const v of quem.vinculos) {
        const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
        const pedida = e && this.asQuePodePedir(e).find((p) => p.alvo === alvo);
        if (!e || !pedida) continue;
        if (acao === 'naoprecisa') return await this.falarE(quem.telefone, D.naoPrecisa);
        const s = servicoDoGoverno(this.moduleRef);
        if (!s) return await this.falarE(quem.telefone, T.indisponivel);
        if (!(await this.oPresidenteRecebe(s, e.tenantId))) return await this.falarE(quem.telefone, D.naoRecebe);
        await this.anotarQuemPediu(e, pedida);
        return await this.falarE(quem.telefone, D.avisado);
      }
      return false;
    } catch (err) {
      this.logger.error(`o pedido para avisar o presidente não foi anotado — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return this.falarE(quem.telefone, D.falhou);
    }
  }

  /** Uma marca por pessoa, certidão e dia: um aviso já fechado. É dele que a rotina abre o do presidente (`deQuemPediu`). */
  private async anotarQuemPediu(e: EscopoDoMister, { alvo, tipo }: Pedida): Promise<void> {
    // `presa` só existe na empresa de mais de uma loja: é nela que dizer a loja ajuda.
    const loja = e.lojas.find((l) => l.id === e.presa)?.nome ?? null;
    const dados = { assunto: MARCA_DE_QUEM_PEDIU, pessoa: e.colaboradorId, quem: e.nome ?? null, loja, tipo, certidao: tipo && alvo };
    const chave = `${MARCA_DE_QUEM_PEDIU}:${e.colaboradorId}:${tipo ?? 'uma'}:${hojeISO()}`;
    await this.db.transaction(async (tx) => {
      // Dois toques juntos: uma marca só.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`governo-pediu|${e.tenantId}|${chave}`}, 0))`);
      await tx.execute(sql`
        insert into mister_aviso (tenant_id, tipo, chave, situacao, titulo, dados, resolvido_em)
        select ${e.tenantId}::uuid, 'governo_certidao', ${chave}::text, 'resolvido', 'Pedido de uma certidão', ${JSON.stringify(dados)}::jsonb, clock_timestamp()
         where not exists (select 1 from mister_aviso where tenant_id = ${e.tenantId}::uuid and tipo = 'governo_certidao' and chave = ${chave}::text)`);
    });
  }

  // ─── Miúdos ──────────────────────────────────────────────────────────────────────────

  private naTela = (d: any): { titulo: string; url: string } => ({ titulo: ABRIR, url: `${enderecoDoApp()}${rotaDoGoverno(d)}` });

  /** O servidor ainda sem a tabela do Mister: o botão é tratado como de outro. */
  private async osAvisos(quais: ReturnType<typeof sql>): Promise<any[]> {
    try {
      return linhas(await this.db.execute(sql`select id::text as id, tenant_id::text as "tenantId", tipo, situacao, dados from mister_aviso where ${quais}`));
    } catch (err) {
      if (semTabela(err)) return [];
      throw err;
    }
  }

  private async falarE(telefone: string, texto: string, link?: { titulo: string; url: string }, botoes?: { id: string; titulo: string }[]): Promise<true> {
    const m: Resposta = { texto, ...(link ? { link } : {}), ...(botoes?.length ? { botoes } : {}) };
    try {
      await this.numero.enviar(telefone, m);
    } catch (err) {
      this.logger.warn(`a resposta do botão das certidões e das caixas não saiu — ${semOsDados(err)}`);
    }
    return true;
  }
}

/** O texto que a pessoa manda, com o aviso de quem manda. Sem o número no cadastro, ela escolhe a conversa. */
function perguntaPronta(m: { mensagem: string; para: { quem: string; nome: string | null; temWhatsapp: boolean } }): string {
  const quem = m.para.nome ?? (m.para.quem === 'advogado' ? 'o advogado' : 'o contador');
  return [
    `Deixei a pergunta pronta para ${quem}. Quem manda é você:`,
    `"${m.mensagem}"`,
    m.para.temWhatsapp ? null : 'O WhatsApp não está no cadastro: escolha a conversa na hora de mandar.',
  ].filter(Boolean).join('\n\n');
}
