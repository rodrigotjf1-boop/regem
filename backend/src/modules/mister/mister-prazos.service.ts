import { HttpException, Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { uuidDeChave } from '../../common/id-deterministico';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../governo/governo.comum';
import type { TipoDePrazo } from '../prazos-pessoas/linhas-dos-prazos';
import type { ChaveDaAcao } from '../prazos-pessoas/gaveta-do-prazo';
import { lerAjustes, linhas } from '../prazos-pessoas/prazos-pessoas.comum';
import type { GavetaDoPrazo, PessoaComPrazos } from '../prazos-pessoas/prazos-pessoas.service';
import type { AssuntoDoRecado } from '../prazos-pessoas/recados';
import { deFora, nomes, primeiroNome } from '../prazos-pessoas/textos';
import { sha256 } from '../vencimentos/arquivo-do-papel';
import { acharPessoa } from './link-de-conferencia';
import {
  ACOES_DOS_PRAZOS, botaoDaGaveta, DEFINICOES_DOS_PRAZOS, diaDoDialogo, fraseDaDecisao, fraseDaGorjeta, fraseDaLicenca, fraseDasFerias, fraseDoAnotado, fraseDoComprovante,
  fraseDoRecado, motivoDaRecusaDosPrazos, naoCabeAgora, ondeConferirOsPrazos, ONDE_FICAM_OS_PRAZOS, oQueAindaFalta, pedidoComOComprovante, pedidoDaGorjeta, pedidoDaLicenca,
  pedidoDasFerias, pedidoDoDialogo, pedidoDoRecado, pedidoSemOComprovante, semPessoa, TEXTOS_DOS_PRAZOS_NO_MISTER as T, tipoDaLinha, type AcaoDosPrazos,
  type ParametrosDosPrazos, type PedidoDosPrazos,
} from './mister-acoes-prazos';
import { pinDaPagina } from './mister-aprovacao.service';
import { botaoDepoisDosPrazos, TIPOS_DOS_PRAZOS } from './mister-avisos-prazos';
import { DOCUMENTO_PEDE_PIN, MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { semTabela } from './mister-fiscal-avisos.service';
import { mensagemDe } from './mister-governo.comum';
import { comMotivo, MOTIVO_DO_PIN, motivoDoPerfil, type MotivoDaFerramenta } from './mister-motivo';
import { midiaNaInstalacao } from './mister-midia.regras';
import { MisterNumeroService } from './mister-numero.service';
import {
  DE_QUEM_E_A_CONTA, feriasNaConversa, gorjetaNaConversa, lerConsultaDosPrazos, linhaDaRescisao, linhaDoAviso, listaNaConversa, pessoaNaConversa, quemE, recusaDosPrazos,
  saidaNaConversa, SO_O_PRESIDENTE_VE, type ConsultaDosPrazos,
} from './mister-prazos-conversa';
import { abreOsPrazos, lojaDeQuemPede, pessoaDosPrazos, servicosDosPrazos, type ServicosDosPrazos } from './mister-prazos.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS PRAZOS DAS PESSOAS E A GORJETA DO MÊS NO MISTER (fase D5; as regras e as frases em `mister-acoes-prazos.ts` e
// `mister-prazos-conversa.ts`; os botões dos avisos e o comprovante, em `mister-prazos-toques.service.ts`).
//
//  • `prazos_das_pessoas` responde com o que a tela mostra a quem pergunta: a gerência recebe as pessoas da loja dela, sem salário, piso,
//    custo nem a parte de cada um na gorjeta.
//  • O que grava passa pelos serviços das telas, com a mesma versão e as mesmas recusas. A conta de uma saída é de UMA pessoa, a que o
//    presidente escolher, e cada consulta fica anotada.
//  • Com `PRAZOS_DAS_PESSOAS` desligada, tudo recusa.

type Loja = { atual: string | null; nome: string };
export type PreparadaDosPrazos = PedidoDosPrazos & { unidadeId: string | null };
export type NaoDeu = { erro: string; motivo?: MotivoDaFerramenta };
/** O que vai junto da mensagem de "Feito". */
export type MaisDoFeito = { link?: { titulo: string; url: string }; botoes?: { id: string; titulo: string }[] };
type Desfecho = { texto: string; mais?: MaisDoFeito; /** A tela deixa desfazer. */ desfaz?: boolean };
type Botao = { chave: ChaveDaAcao; tipos: readonly TipoDePrazo[] | null };
/** De quem é o prazo, e o dia na loja dela. No que é da equipe inteira, sem id e sem nome. */
export type Dona = Pick<PessoaComPrazos, 'id' | 'nome' | 'loja' | 'hoje'>;
export const daEquipe = (hoje: string): Dona => ({ id: '', nome: '', loja: null, hoje });

const DESLIGADO = 'os prazos da equipe e a gorjeta não estão ligados agora. Nada foi feito.';
const O_ARQUIVO_SUMIU = 'não consegui abrir o arquivo de novo. Nada foi guardado: me mande o comprovante outra vez.';
/** Quantos prazos de uma pessoa a conversa abre: ninguém tem mais do que isto ao mesmo tempo. */
const PRAZOS_DE_UMA_PESSOA = 5;
/** Por quanto tempo um aviso entregue ainda é o assunto da conversa. */
const AVISO_NA_CONVERSA_MS = 72 * 60 * 60_000;

/** A recusa que é nossa, com a frase pronta. */
class NaoFoi extends Error {}

@Injectable()
export class MisterPrazosService implements OnModuleInit {
  private readonly logger = new Logger('MisterPrazos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarPrazosDasPessoas((e, en, loja) => this.consulta(e, en, loja));
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  // ─── A consulta ────────────────────────────────────────────────────────────

  /** `prazos_das_pessoas`: o que a tela mostra a esta pessoa, para a conversa. Só lê; a conta de uma saída fica anotada, como na tela. */
  async consulta(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja): Promise<ResultadoDaFerramenta> {
    const nao = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const s = servicosDosPrazos(this.moduleRef);
    if (!s) return nao(T.indisponivel);
    if (e.pinPendente) return nao(DOCUMENTO_PEDE_PIN);
    if (!abreOsPrazos(e)) return comMotivo(T.semAcesso, motivoDoPerfil('o presidente, ou um gerente com essa permissão no perfil'));
    const q = lerConsultaDosPrazos(en);
    if ('erro' in q) return nao(q.erro);
    try {
      return await this.responder(s, e, q, loja.atual);
    } catch (err) {
      if (!(err instanceof HttpException) || err.getStatus() >= 500) throw err;
      return (err.getResponse() as any)?.code === 'SO_PRESIDENTE' ? recusaDosPrazos(mensagemDe(err)) : nao(mensagemDe(err));
    }
  }

  private async responder(s: ServicosDosPrazos, e: EscopoDoMister, q: ConsultaDosPrazos, lojaDita: string | null): Promise<ResultadoDaFerramenta> {
    const sim = (dados: Record<string, unknown>): ResultadoDaFerramenta => ({ ok: true, dados });
    const nao = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    const u = pessoaDosPrazos(e);
    const daLoja = lojaDeQuemPede(e) ?? (e.nivel === 'presidente' ? lojaDita : null);

    if (q.assunto === 'desligar') {
      if (e.nivel !== 'presidente') return recusaDosPrazos(SO_O_PRESIDENTE_VE.desligar);
      if (!q.pessoa) return nao(DE_QUEM_E_A_CONTA);
      const p = await this.aPessoa(s, e, q.pessoa, lojaDita);
      return 'erro' in p ? nao(p.erro) : sim(saidaNaConversa(await s.saida.ver(u, null, p.pessoa.id, { dia: q.dia ?? p.pessoa.hoje })));
    }
    if (q.assunto === 'gorjeta') {
      const v = await s.gorjeta.ver(u, daLoja, q.mes ? { mes: q.mes } : {});
      return sim(gorjetaNaConversa(v, v.comValores && e.verValores));
    }
    if (!q.pessoa) return sim(listaNaConversa(await s.prazos.lista(u, daLoja, q.assunto === 'ferias' ? { tipo: 'ferias' } : {})));

    const p = await this.aPessoa(s, e, q.pessoa, lojaDita);
    if ('erro' in p) return nao(p.erro);
    if (q.assunto === 'ferias') {
      const pedido = { ...(q.dia ? { comeca: q.dia } : {}), ...(q.dias ? { dias: String(q.dias) } : {}) };
      return sim(feriasNaConversa(await s.ferias.ver(u, lojaDeQuemPede(e), p.pessoa.id, pedido), q.dias));
    }
    const abertos: GavetaDoPrazo[] = [];
    for (const id of p.pessoa.linhas.slice(0, PRAZOS_DE_UMA_PESSOA)) {
      const g = await s.prazos.gavetaOuNada(u, lojaDeQuemPede(e), id);
      if (g) abertos.push(g);
    }
    return sim(pessoaNaConversa(p.pessoa, abertos));
  }

  /** A pessoa pelo nome dito, entre as que quem pede vê. O presidente que falou de uma loja: primeiro nela, depois nas outras. */
  private async aPessoa(s: ServicosDosPrazos, e: EscopoDoMister, dito: string, lojaDita: string | null): Promise<{ pessoa: PessoaComPrazos } | { erro: string }> {
    const { pessoas } = await s.prazos.pessoas(pessoaDosPrazos(e), lojaDeQuemPede(e));
    const daLoja = e.nivel === 'presidente' && lojaDita ? pessoas.filter((p) => p.loja === lojaDita) : [];
    const nela = acharPessoa(dito, daLoja);
    return nela.tipo === 'nenhum' ? quemE(dito, acharPessoa(dito, pessoas), pessoas) : quemE(dito, nela, daLoja);
  }

  // ─── Propor ────────────────────────────────────────────────────────────────

  /** A conferência do que a IA pediu, sem gravar nada. O que a proposta guarda é o que a mensagem mostra (V125). Pode lançar. */
  async preparar(e: EscopoDoMister, c: ParametrosDosPrazos, loja: Loja): Promise<PreparadaDosPrazos | NaoDeu> {
    const s = servicosDosPrazos(this.moduleRef);
    if (!s) return { erro: T.indisponivel };
    if (e.pinPendente) return { erro: DOCUMENTO_PEDE_PIN, motivo: MOTIVO_DO_PIN };
    return this.comAsRecusasDaTela(async () => {
      const pronta = await this.oQueMostrar(s, e, c, loja.atual);
      return 'erro' in pronta ? pronta : this.comOPin(e, c.acao, pronta);
    });
  }

  /** O 4xx do serviço da tela vira a frase que volta à IA ou à pessoa. */
  async comAsRecusasDaTela(fn: () => Promise<PreparadaDosPrazos | NaoDeu>): Promise<PreparadaDosPrazos | NaoDeu> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return { erro: mensagemDe(err) };
      throw err;
    }
  }

  /** Sem o PIN de aprovação, o link não teria o que conferir: melhor dizer antes. */
  async faltaOPin(e: EscopoDoMister, acao: AcaoDosPrazos): Promise<boolean> {
    return DEFINICOES_DOS_PRAZOS[acao].nivel === 'pin' && (await pinDaPagina(this.db, e.tenantId, e.colaboradorId, 'tela')).tipo === 'criar';
  }

  private async comOPin(e: EscopoDoMister, acao: AcaoDosPrazos, pronta: PreparadaDosPrazos): Promise<PreparadaDosPrazos | NaoDeu> {
    if (!(await this.faltaOPin(e, acao))) return pronta;
    return { erro: T.semPin, motivo: { motivo: 'falta_dado', caminhos: ['criar o PIN de aprovação em Mister › Pessoas, e pedir de novo', `fazer pela tela, em ${ONDE_FICAM_OS_PRAZOS}`] } };
  }

  /** Quem pede da loja dela grava na loja dela; o presidente, na da pessoa. */
  private naLoja = (e: EscopoDoMister, loja: string | null): string | null => (e.nivel === 'presidente' ? loja : (e.presa ?? null));

  private async oQueMostrar(s: ServicosDosPrazos, e: EscopoDoMister, c: ParametrosDosPrazos, lojaDita: string | null): Promise<PreparadaDosPrazos | NaoDeu> {
    if (c.acao === 'gorjeta_fechar') return this.aGorjeta(s, e, lojaDita, c.mes);
    if (c.acao === 'prazo_recado' && c.assunto === 'convencao') return this.oRecado(s, e, c.assunto, null, null, null);
    if (c.acao === 'prazo_anotar' && semPessoa(c.oQue, c.qual)) {
      const { hoje, daConvencao } = await s.prazos.pessoas(pessoaDosPrazos(e), lojaDeQuemPede(e) ?? lojaDita);
      return this.aLinha(s, e, c.acao, daConvencao, botaoDaGaveta(c)!, c.dia, daEquipe(hoje));
    }
    const achada = await this.aPessoa(s, e, c.pessoa!, lojaDita);
    if ('erro' in achada) return achada;
    const p = achada.pessoa;
    switch (c.acao) {
      case 'prazo_ferias':
        return this.asFerias(s, e, p, c.dia, c.dias);
      case 'prazo_licenca':
        return this.aLicenca(s, e, p, c.dia);
      case 'prazo_recado':
        if (c.assunto === 'custo') return this.oRecado(s, e, c.assunto, p.id, c.dia ?? p.hoje, p);
        return this.aLinha(s, e, c.acao, p.linhas, botaoDaGaveta(c)!, null, p);
      default:
        return this.aLinha(s, e, c.acao, p.linhas, botaoDaGaveta(c)!, c.dia, p);
    }
  }

  /** O prazo, entre estes, em que a tela oferece o botão agora. `dia`: o dito, ou nulo. */
  private async aLinha(
    s: ServicosDosPrazos, e: EscopoDoMister, acao: AcaoDosPrazos, ids: readonly string[], botao: Botao, dia: string | null, dona: Dona,
  ): Promise<PreparadaDosPrazos | NaoDeu> {
    const abertas = await this.comOBotao(s, e, ids, botao);
    if (!abertas.length) return { erro: naoCabeAgora(quemEh(dona)) };
    if (abertas.length > 1 && !botao.tipos)
      return { erro: `${quemEh(dona) ?? 'A equipe'} tem mais de um prazo: ${nomes(abertas.map((x) => deFora(x.titulo)), 5)}. Pergunte de qual é o lembrete e mande em qualPrazo.` };
    return this.doBotao(s, e, acao, abertas[0], botao.chave, dia, dona);
  }

  /** As gavetas, na ordem da tela, em que este botão existe agora. */
  async comOBotao(s: ServicosDosPrazos, e: EscopoDoMister, ids: readonly string[], { chave, tipos }: Botao): Promise<GavetaDoPrazo[]> {
    const abertas: GavetaDoPrazo[] = [];
    for (const id of ids.filter((x) => !tipos || tipos.includes(tipoDaLinha(x))).slice(0, PRAZOS_DE_UMA_PESSOA)) {
      const g = await s.prazos.gavetaOuNada(pessoaDosPrazos(e), lojaDeQuemPede(e), id);
      if (g?.acoes.some((a) => a.chave === chave)) abertas.push(g);
      // Só o "lembrar depois" cabe em qualquer prazo: nele, quando há mais de um, a pessoa diz qual.
      if (abertas.length && chave !== 'adiar') break;
    }
    return abertas;
  }

  /** O "Vou fazer" de um botão desta gaveta, com o diálogo da tela. */
  async doBotao(
    s: ServicosDosPrazos, e: EscopoDoMister, acao: AcaoDosPrazos, g: GavetaDoPrazo, chave: ChaveDaAcao, dia: string | null, dona: Dona,
  ): Promise<PreparadaDosPrazos | NaoDeu> {
    if (acao === 'prazo_recado') return this.oRecado(s, e, chave.slice('recado_'.length) as AssuntoDoRecado, g.id, null, dona);
    const dialogo = g.acoes.find((a) => a.chave === chave)?.dialogo;
    if (!dialogo) return { erro: naoCabeAgora(quemEh(dona)) };
    // Sem a leitura de fotos, o arquivo que a pessoa mandasse não chegaria a ninguém.
    if (acao === 'rescisao_paga' && !midiaNaInstalacao()) return { erro: T.semFoto, motivo: { motivo: 'so_na_tela', caminhos: [`guardar o comprovante pela tela, em ${ONDE_FICAM_OS_PRAZOS}`] } };
    const d = diaDoDialogo(dialogo, dia);
    if ('erro' in d) return d;
    const quem = g.colaboradorId ? deFora(primeiroNome(g.quem)) : '';
    const unidadeId = this.naLoja(e, dona.loja);
    if (acao === 'rescisao_paga') return { ...(await this.oPagamento(e, { linha: g.id, quem, dia: d.dia!, hoje: dona.hoje, versao: g.versao })), unidadeId };
    return {
      ...pedidoDoDialogo({
        alvo: `prazo:${g.id}`, dialogo, dia: d.dia, dito: dia !== null, hoje: dona.hoje, ...(chave === 'adiar' ? { antes: [`${deFora(g.quem)}: ${g.titulo}`] } : {}),
        parametros: { acao, linha: g.id, chave, quem, versao: g.versao },
      }),
      unidadeId,
    };
  }

  /** De quem é esta linha, e o dia na loja dela. */
  async aDona(s: ServicosDosPrazos, e: EscopoDoMister, linha: string): Promise<Dona> {
    const { hoje, pessoas } = await s.prazos.pessoas(pessoaDosPrazos(e), lojaDeQuemPede(e));
    return pessoas.find((p) => p.linhas.includes(linha)) ?? daEquipe(hoje);
  }

  /** "Já paguei": o comprovante que já chegou continua valendo quando a pessoa só corrige o dia. */
  private async oPagamento(e: EscopoDoMister, o: { linha: string; quem: string; dia: string; hoje: string; versao: string }): Promise<PedidoDosPrazos> {
    const [ja] = await this.abertas(e, sql`procedimento = 'rescisao_paga' and parametros ->> 'linha' = ${o.linha} and parametros ->> 'midia' is not null`);
    const d = ja?.parametros;
    return d ? pedidoComOComprovante({ ...o, midia: String(d.midia), hash: String(d.hash), nome: String(d.nome) }) : pedidoSemOComprovante(o);
  }

  private async asFerias(s: ServicosDosPrazos, e: EscopoDoMister, p: Dona, comeca: string, dias: number | null): Promise<PreparadaDosPrazos | NaoDeu> {
    const v = await s.ferias.ver(pessoaDosPrazos(e), lojaDeQuemPede(e), p.id, { comeca, ...(dias ? { dias: String(dias) } : {}) });
    const pronto = pedidoDasFerias({ pessoaId: p.id, quem: deFora(primeiroNome(p.nome)), comeca, dias, hoje: p.hoje, versao: v.versao, v });
    return 'erro' in pronto ? pronto : { ...pronto, unidadeId: this.naLoja(e, p.loja) };
  }

  private async aLicenca(s: ServicosDosPrazos, e: EscopoDoMister, p: Dona, dia: string): Promise<PreparadaDosPrazos | NaoDeu> {
    const { campo, pessoas } = await s.licenca.ver(pessoaDosPrazos(e), lojaDeQuemPede(e));
    const x = pessoas.find((y) => y.id === p.id);
    if (!x) return { erro: e.nivel === 'presidente' ? `${quemEh(p)} já saiu ou não está na equipe de hoje.` : `A licença de ${quemEh(p)} é com o presidente.` };
    const d = diaDoDialogo({ dia: campo }, dia);
    if ('erro' in d) return d;
    return { ...pedidoDaLicenca({ pessoaId: p.id, quem: deFora(primeiroNome(p.nome)), dia, hoje: p.hoje, versao: x.versao }), unidadeId: this.naLoja(e, p.loja) };
  }

  private async oRecado(s: ServicosDosPrazos, e: EscopoDoMister, assunto: AssuntoDoRecado, de: string | null, dia: string | null, p: Dona | null): Promise<PreparadaDosPrazos | NaoDeu> {
    const r = await s.recado.ver(pessoaDosPrazos(e), null, { assunto, ...(de ? { de } : {}), ...(dia ? { dia } : {}) });
    if (r.falta) return { erro: `${r.falta.titulo}. ${r.falta.texto}` };
    const pronto = pedidoDoRecado({ assunto, de, dia, quem: p?.nome ? deFora(primeiroNome(p.nome)) : null, r });
    if ('erro' in pronto) return { erro: pronto.erro, motivo: { motivo: 'so_na_tela', caminhos: [`ler e mandar pela tela, em ${ONDE_FICAM_OS_PRAZOS}`] } };
    const { mensagem, ...pedido } = pronto;
    return { ...pedido, resumo: mensagem, unidadeId: this.naLoja(e, p?.loja ?? null) };
  }

  /** Sem a loja dita, a primeira que espera o fechamento: a mensagem diz qual é. */
  async aGorjeta(s: ServicosDosPrazos, e: EscopoDoMister, loja: string | null, mes: string | null): Promise<PreparadaDosPrazos | NaoDeu> {
    const v = await s.gorjeta.ver(pessoaDosPrazos(e), loja, mes ? { mes } : {});
    const pronto = pedidoDaGorjeta(v);
    return 'erro' in pronto ? pronto : { ...pronto, unidadeId: v.loja!.id };
  }

  // ─── Fazer ─────────────────────────────────────────────────────────────────

  /** O que a proposta autorizada mostrou, pelo serviço da tela. Recusa: o motivo exato (V131). */
  async executar(p: { id: string; procedimento: string; parametros: any; respondidaEm?: unknown }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string; mais?: MaisDoFeito }> {
    const nao = (texto: string) => ({ feita: false, texto });
    const s = servicosDosPrazos(this.moduleRef);
    if (!s) return nao(DESLIGADO);
    const acao = p.procedimento as AcaoDosPrazos;
    // O pedido igual renova a mesma proposta: cada confirmação é um toque.
    const respondida = p.respondidaEm instanceof Date ? p.respondidaEm.toISOString() : String(p.respondidaEm ?? '');
    try {
      const { texto, mais } = await this.fazer(s, e, acao, p.parametros ?? {}, uuidDeChave('mister:prazos', p.id, respondida));
      return { feita: true, texto, ...(mais ? { mais } : {}) };
    } catch (err) {
      if (err instanceof NaoFoi) return nao(err.message);
      if (err instanceof HttpException && err.getStatus() < 500) {
        const r = err.getResponse() as any;
        return nao(`${motivoDaRecusaDosPrazos(typeof r === 'string' ? { message: r } : r)}.`);
      }
      this.logger.error(`a proposta ${p.id} (${acao}) não foi executada — ${codigoDoErro(err)}`, pilhaSemOsDados(err));
      return nao(`algo falhou no meio. Confira em ${ondeConferirOsPrazos(acao)} antes de pedir de novo.`);
    }
  }

  /** `d`: o que a mensagem mostrou. `pedido`: a chave deste toque (V149). */
  async fazer(s: ServicosDosPrazos, e: EscopoDoMister, acao: AcaoDosPrazos, d: any, pedido: string): Promise<Desfecho> {
    const u = pessoaDosPrazos(e);
    const loja = lojaDeQuemPede(e);
    const hoje = hojeISO();
    const base = { versao: d.versao, pedido };
    const avisar = (g: GavetaDoPrazo | null, chave: ChaveDaAcao): Pick<Desfecho, 'mais'> =>
      e.nivel === 'presidente' && g?.acoes.some((a) => a.chave === chave) ? { mais: { botoes: [botaoDepoisDosPrazos(chave, g.id)] } } : {};
    switch (acao) {
      case 'prazo_anotar': {
        const r = d.chave === 'adiar'
          ? await s.acoes.adiar(u, loja, d.linha, { ate: d.dia, ...base })
          : await s.acoes.anotar(u, loja, d.linha, { acao: d.chave, ...(d.dia ? { dia: d.dia } : {}), ...base });
        return {
          texto: `${fraseDoAnotado(d.chave, d.quem, d.dia, hoje)}${tipoDaLinha(d.linha) === 'rescisao' ? oQueAindaFalta(r.gaveta, hoje) : ''}`,
          desfaz: r.evento.podeDesfazer,
        };
      }
      case 'prazo_decidir': {
        const r = await s.acoes.decidirAutorizado(u, loja, d.linha, { decisao: d.chave, dia: d.dia ?? null, ...base });
        return { texto: fraseDaDecisao(d.chave, d.quem, d.dia, d.datas ?? [], hoje), ...avisar(r.gaveta, d.chave === 'encerrar' ? 'recado_encerramento' : 'recado_renovacao') };
      }
      case 'prazo_ferias': {
        const r = await s.ferias.combinar(u, loja, d.pessoaId, { comeca: d.comeca, dias: d.dias, ...base });
        return { texto: fraseDasFerias(r.frase, d.datas ?? []), ...avisar(r.gaveta, 'recado_ferias') };
      }
      case 'prazo_licenca':
        await s.licenca.anotar(u, loja, d.pessoaId, { dia: d.dia, ...base });
        return { texto: fraseDaLicenca(d.quem, d.dia, hoje) };
      case 'rescisao_paga': {
        const r = await s.acoes.pagamento(u, loja, d.linha, { dia: d.dia, ...base }, await this.oArquivo(d));
        return { texto: fraseDoComprovante(d.quem, d.dia, hoje, oQueAindaFalta(r.gaveta, hoje)) };
      }
      case 'prazo_recado': {
        const r = await s.recado.mandarAutorizado(u, loja, { assunto: d.assunto, ...(d.de ? { de: d.de } : {}), ...(d.dia ? { dia: d.dia } : {}) }, base);
        return { texto: fraseDoRecado(d.para), mais: { link: { titulo: 'Abrir no WhatsApp', url: r.whatsapp } } };
      }
      case 'gorjeta_fechar': {
        const r = await s.gorjeta.fecharOMes(u, loja, { loja: d.loja, mes: d.mes, versao: d.versao, fora: [] }, pedido, new Date(), async () => undefined);
        return { texto: fraseDaGorjeta(r.mensagem, (await lerAjustes(this.db, e.tenantId)).gorjetaPessoaVe) };
      }
    }
  }

  /** O comprovante sai do WhatsApp outra vez, e tem de ser o arquivo que a pessoa confirmou. */
  private async oArquivo(d: any): Promise<{ buffer: Buffer; originalname: string }> {
    if (!d.midia) throw new NaoFoi('falta o comprovante. Nada foi guardado: me mande a foto ou o PDF.');
    const a = await this.numero.baixarMidia(String(d.midia)).catch(() => null);
    if (!a || sha256(a.buffer) !== d.hash) throw new NaoFoi(O_ARQUIVO_SUMIU);
    return { buffer: a.buffer, originalname: String(d.nome) };
  }

  // ─── O que espera uma palavra ──────────────────────────────────────────────

  /** As propostas destas que esperam resposta desta pessoa, a mais nova primeiro. */
  async abertas(e: Pick<EscopoDoMister, 'tenantId' | 'colaboradorId'>, quais: ReturnType<typeof sql>): Promise<{ id: string; procedimento: string; parametros: any }[]> {
    return linhas(await this.db.execute(sql`
      select id::text as id, procedimento, parametros from mister_proposta
       where tenant_id = ${e.tenantId}::uuid and situacao = 'proposta' and vence_em > clock_timestamp() and parametros ->> 'colaboradorId' = ${e.colaboradorId}
         and procedimento in (${sql.join(ACOES_DOS_PRAZOS.map((a) => sql`${a}`), sql`, `)}) and ${quais}
       order by criada_em desc, id desc limit 5`)) as any[];
  }

  /**
   * Para o "TRABALHO EM ANDAMENTO" da conversa: o comprovante que se espera e os avisos que esta pessoa recebeu e continuam abertos — é por eles
   * que "renovar" e "combinei com ele dia 27" têm de quem. Nunca lança.
   */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (e.pinPendente || !abreOsPrazos(e) || !servicosDosPrazos(this.moduleRef)) return [];
    try {
      const rescisoes = (await this.abertas(e, sql`procedimento = 'rescisao_paga'`)).map(linhaDaRescisao).filter((l): l is string => !!l);
      const desde = new Date(Date.now() - AVISO_NA_CONVERSA_MS).toISOString();
      const avisos = linhas(await this.db.execute(sql`
        select a.titulo, a.dados, c.nome as quem
          from mister_aviso a
          left join colaborador c on c.tenant_id = a.tenant_id and c.id::text = a.dados ->> 'pessoa'
         where a.tenant_id = ${e.tenantId}::uuid and a.situacao = 'aberto' and a.tipo in (${sql.join(TIPOS_DOS_PRAZOS.map((t) => sql`${t}`), sql`, `)})
           and exists (
             select 1 from jsonb_array_elements(a.entregas) x
              where (x ->> 'ok')::boolean and (x ->> 'em')::timestamptz > ${desde}::timestamptz
                and (x ->> 'colaboradorId' = ${e.colaboradorId}
                     or x ->> 'final' = (select right(g.telefone, 4) from mister_vinculo g
                                          where g.tenant_id = a.tenant_id and g.colaborador_id = ${e.colaboradorId}::uuid and g.ligado_em is not null limit 1)))
         order by a.aberto_em desc, a.id desc limit 5`));
      return [...rescisoes, ...avisos.map((a) => linhaDoAviso(a, a.quem, e.nivel === 'presidente'))];
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que espera a pessoa nos prazos da equipe — ${codigoDoErro(err)}`);
      return [];
    }
  }
}

const quemEh = (p: Pick<Dona, 'nome'>): string | null => (p.nome ? deFora(primeiroNome(p.nome)) : null);
