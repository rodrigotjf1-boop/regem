import { HttpException, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { misterAutorizacoesLigado } from '../../../common/mister-autorizacoes';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { pilhaSemOsDados } from '../../contas-a-pagar/contas-pelo-mister.service';
import { codigoDoErro } from '../../governo/governo.comum';
import { MisterFerramentasService, SESSAO_PEDE_PIN, type EscopoDoMister, type ResultadoDaFerramenta } from '../mister-ferramentas.service';
import type { PropostaPendente } from '../mister-propostas.service';
import { pessoaDoGoverno as aPessoa } from '../mister-governo.comum';
import { comMotivo, motivoDoPerfil } from '../mister-motivo';
import type { AtoDaAutorizacao } from '../mister-autorizacoes-ferramentas';
import { AutorizacoesService } from './autorizacoes.service';
import { autorizacoesPodeIrA, TIPOS_DAS_AUTORIZACOES } from './aviso';
import { CATALOGO, naLoja, type Tipo, TIPOS, tiposDaInstalacao } from './catalogo';
import { hojeNa, linhas, lojasDaEmpresa, semTabela } from './comum';
import {
  aGavetaNaConversa, depoisDeParar, faltaDizerQual, foraDaLista, lerAto, lerPergunta, linhaDaAutorizacao, nomeEOnde, oQueDaParaAutorizar, oQueFez, oQueSaiPorAjuste, oQueVale, TEXTOS_DA_CONVERSA as T,
  type AtoPedido, type PerguntaDasAutorizacoes,
} from './conversa';
import { lerPortao, portaoFechado } from './portao';
import { lerAutorizacoes, lojasDela, type Autorizacao } from './leitura';
import { AutorizacoesPeloMisterService, type OQueAssinar, recusaNaVozDele } from './pelo-mister.service';
import { PROCEDIMENTO_DE_ASSINAR } from './proposta';
import { AutorizacoesSozinhoService } from './sozinho.service';
import { AutorizacoesTelaService } from './tela.service';
import { botaoDaLista, botoesDePedir, botoesDosPorques, comoEsta, depoisDoNaoEra, pedeOPorque, TEXTOS_DO_TOQUE as D } from './toques';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVERSA DAS AUTORIZAÇÕES (AG12, fase SQ3): o que as duas ferramentas da IA fazem. A conversa é dela; aqui só se confere e se chama a mesma porta da tela.
//
//  • Nada daqui usa uma autorização, e nada daqui assina: autorizar e renovar devolvem a frase, com a página do PIN.
//  • Parar, "não desta vez" e "não era para fazer" valem na hora, também com a sessão esperando o PIN: são a pessoa segurando o Mister.
//  • O gerente não fica sabendo das que são da empresa inteira: a resposta é a mesma, exista ou não exista uma.

type Loja = { atual: string | null; nome: string };
const SEM_ESPERAR_O_PIN: readonly AtoDaAutorizacao[] = ['parar', 'parar_tudo', 'nao_desta_vez', 'nao_era'];
/** Enquanto o aviso está à vista na conversa, "pode", "renova" e "desta vez não" falam dele. */
const AVISO_NA_CONVERSA_MS = 72 * 60 * 60_000;
const nao = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
const sim = (dados: Record<string, unknown>, mais: Partial<ResultadoDaFerramenta> = {}): ResultadoDaFerramenta => ({ ok: true, dados, ...mais });
const soDoPresidente = (erro: string): ResultadoDaFerramenta => comMotivo(erro, motivoDoPerfil('o presidente'));
const ehDoPresidente = (e: EscopoDoMister): boolean => e.nivel === 'presidente';

@Injectable()
export class AutorizacoesConversaService implements OnModuleInit {
  private readonly logger = new Logger('MisterAutorizacoes');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly autorizacoes: AutorizacoesService,
    private readonly tela: AutorizacoesTelaService,
    private readonly sozinho: AutorizacoesSozinhoService,
    private readonly peloMister: AutorizacoesPeloMisterService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarAutorizacoes({ ver: (e, en) => this.ver(e, en), mexer: (e, en, loja) => this.mexer(e, en, loja) });
    this.ferramentas.registrarAndamento((e) => this.emAndamento(e));
  }

  // ─── ver ───────────────────────────────────────────────────────────────────

  ver(e: EscopoDoMister, en: Record<string, unknown>, agora = new Date()): Promise<ResultadoDaFerramenta> {
    return this.comARecusa(T.naoLi, async () => {
      if (e.pinPendente) return nao(SESSAO_PEDE_PIN);
      const p = lerPergunta(en);
      if ('erro' in p) return nao(p.erro);
      if (p.tipo && CATALOGO[p.tipo].soPresidente && !ehDoPresidente(e)) return soDoPresidente(T.daEmpresa);
      const u = aPessoa(e);
      if (p.sobre === 'ajustes') return sim(oQueSaiPorAjuste(await this.sozinho.daTela(u, agora)));
      if (p.sobre === 'o_que_da') return sim(oQueDaParaAutorizar(await this.tela.paraDar(u, agora), p.tipo));
      return sim(p.sobre === 'fez' ? await this.noDia(e, p, agora) : await this.asQueValem(e, p.tipo, agora));
    });
  }
  private async noDia(e: EscopoDoMister, p: PerguntaDasAutorizacoes, agora: Date): Promise<Record<string, unknown>> {
    const u = aPessoa(e);
    const loja = (await lojasDaEmpresa(this.db, e.tenantId)).find((l) => e.lojas.some((x) => x.id === l.id)) ?? { fuso: null };
    const hoje = hojeNa(loja, agora);
    if (p.dia && p.dia !== hoje) return oQueFez(await this.tela.doDia(u, p.dia, agora), p.dia, hoje, p.tipo, null);
    const { fez } = await this.tela.daTela(u, agora);
    return oQueFez(fez.linhas, hoje, hoje, p.tipo, fez.resumo);
  }
  private async asQueValem(e: EscopoDoMister, tipo: Tipo | null, agora: Date): Promise<Record<string, unknown>> {
    const u = aPessoa(e);
    const t = await this.tela.daTela(u, agora);
    if (!tipo) return oQueVale(t);
    const delas: Record<string, unknown>[] = [];
    for (const x of t.lista.filter((l) => l.tipo === tipo).slice(0, 3)) delas.push(aGavetaNaConversa(await this.tela.daGaveta(u, x.id, agora)));
    return delas.length ? { [delas.length === 1 ? 'esta' : 'estas']: delas } : { nota: T.nenhumaDessas };
  }

  // ─── mexer ─────────────────────────────────────────────────────────────────

  mexer(e: EscopoDoMister, en: Record<string, unknown>, loja: Loja, agora = new Date()): Promise<ResultadoDaFerramenta> {
    return this.comARecusa(T.naoConfirmado, async () => {
      const p = lerAto(en);
      if ('erro' in p) return nao(p.erro);
      if (e.pinPendente && !SEM_ESPERAR_O_PIN.includes(p.ato)) return nao(SESSAO_PEDE_PIN);
      // Com uma loja só, não há o que dizer.
      const onde = loja.atual ?? (e.lojas.length === 1 ? e.lojas[0].id : null);
      switch (p.ato) {
        case 'parar_tudo': return this.pararTudo(e, onde, agora);
        case 'parar': return this.parar(e, p, onde, agora);
        case 'nao_desta_vez': return this.naoDestaVez(e, p, onde, agora);
        case 'nao_era': return this.naoEra(e, p, agora);
        case 'agora_nao': case 'nao_oferecer_mais': return this.agoraNao(e, p, onde, agora);
        case 'renovar': return this.renovar(e, p, onde, agora);
        case 'autorizar': return this.autorizar(e, p, onde, agora);
        // O presidente não pede a si mesmo: para ele, é assinar.
        case 'pedir_ao_presidente': return ehDoPresidente(e) ? this.autorizar(e, p, onde, agora) : this.pedir(e, p, onde, agora);
      }
    });
  }

  /** Para primeiro, conta depois: a leitura que falha não desfaz nem esconde o que parou. */
  private async pararTudo(e: EscopoDoMister, onde: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    const u = aPessoa(e);
    const soAli = !!onde && e.lojas.length > 1;
    const parou: string[] = [];
    if (soAli) for (const a of await this.peloMister.asQueValem(e, agora, { loja: onde })) parou.push(...(await this.autorizacoes.parar(u, a.id, {}, agora)).parou);
    else parou.push(...(await this.autorizacoes.pararTodas(u, {}, agora)).parou);
    const [nomes, continuam, sobraram] = await Promise.all([
      this.seDer(() => this.nomesDe(e, parou, agora)), this.seDer(() => this.sozinho.oQueContinua(u)), soAli ? this.seDer(async () => (await this.peloMister.asQueValem(e, agora)).map((a) => nomeEOnde(a, e.lojas))) : [],
    ]);
    return sim({ ...depoisDeParar(nomes, continuam, sobraram ?? []), ...(nomes ? {} : { pararam: parou.length }) }, { botoes: [botaoDaLista(e.tenantId)] });
  }

  private async parar(e: EscopoDoMister, p: AtoPedido, onde: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    if (p.tipo && CATALOGO[p.tipo].soPresidente && !ehDoPresidente(e)) return soDoPresidente(T.daEmpresa);
    const vivas = await this.peloMister.asQueValem(e, agora, { tipo: p.tipo, loja: onde });
    if (!vivas.length) return sim({ parou: 0, comoEsta: comoEsta(null) });
    if (!p.tipo && vivas.length > 1) return nao(`Há mais de uma valendo. Qual: ${vivas.map((a) => nomeEOnde(a, e.lojas)).join('; ')}?`);
    const parou: string[] = [];
    const tambem: string[] = [];
    for (const a of vivas) {
      if (!(await this.autorizacoes.parar(aPessoa(e), a.id, p.motivo ? { motivo: p.motivo } : {}, agora)).parou.length) continue;
      parou.push(nomeEOnde(a, e.lojas));
      // O presidente para a autorização inteira, como na tela: quem falou de uma loja fica sabendo das outras.
      if (onde && ehDoPresidente(e)) tambem.push(...lojasDela(a).filter((l) => l.id !== onde).map((l) => naLoja(l.nome)));
    }
    return sim({ parou, daquiParaAFrente: parou.length ? T.voltaAPerguntar : comoEsta(null), ...(tambem.length ? { parouTambem: [...new Set(tambem)] } : {}) });
  }

  /** Só a próxima vez marcada. Hoje, só o plano de postagens avisa antes. */
  private async naoDestaVez(e: EscopoDoMister, p: AtoPedido, onde: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    const tipo = p.tipo ?? 'plano';
    if (!CATALOGO[tipo].avisaAntes) return nao(T.semProxima);
    if (!ehDoPresidente(e)) return soDoPresidente(T.daEmpresa);
    const vivas = await this.peloMister.asQueValem(e, agora, { tipo, loja: onde });
    if (!vivas.length) return sim({ comoEsta: comoEsta(null) });
    if (vivas.length > 1) return nao(`De qual: ${vivas.map((a) => nomeEOnde(a, e.lojas)).join('; ')}?`);
    await this.autorizacoes.naoDestaVez(aPessoa(e), vivas[0].id, {}, agora);
    return sim({ texto: D.destaNao });
  }

  private async naoEra(e: EscopoDoMister, p: AtoPedido, agora: Date): Promise<ResultadoDaFerramenta> {
    if (!p.uso) return nao(T.semCodigo);
    const achados = linhas(
      await this.db.execute(sql`
        select id::text as id from mister_autorizacao_uso where tenant_id = ${e.tenantId}::uuid and criado_em > ${agora.toISOString()}::timestamptz - interval '31 days' and left(id::text, 8) = ${p.uso} limit 2`),
    );
    if (achados.length !== 1) return nao(T.codigoErrado);
    const id = String(achados[0].id);
    const u = aPessoa(e);
    const uso = await this.autorizacoes.oUso(u, id);
    if (pedeOPorque(uso, p.porque)) return sim({ pergunte: D.porQue(uso.oQue), guardado: false }, { botoes: botoesDosPorques(id) });
    const { parou } = await this.autorizacoes.naoEra(u, id, { porque: p.porque ?? 'outro' }, agora);
    const r = depoisDoNaoEra(uso, parou, ehDoPresidente(e));
    return sim({ oQue: uso.oQue, texto: r.texto }, r.botoes ? { botoes: r.botoes } : {});
  }

  // ─── a oferta e o pedido do gerente ────────────────────────────────────────

  private async agoraNao(e: EscopoDoMister, p: AtoPedido, onde: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    if (!ehDoPresidente(e)) return sim({ texto: D.naoPedir });
    const nunca = p.ato === 'nao_oferecer_mais';
    const { pede } = await this.tela.daTela(aPessoa(e), agora);
    const abertas = pede.filter((x) => (x.qual === 'oferta' || x.qual === 'pedido') && (!p.tipo || x.tipo === p.tipo) && (!onde || !x.loja || x.loja.id === onde));
    if (abertas.length > 1) return nao(`Há mais de uma esperando. Qual: ${abertas.map((x) => x.nome).join('; ')}?`);
    const [x] = abertas;
    if (x) return sim({ sobre: x.nome, texto: await this.peloMister.agoraNao(e, { de: x.qual === 'pedido' ? 'gerente' : 'mister', tipo: x.tipo, loja: x.loja?.id ?? null, nunca: nunca && x.qual === 'oferta' }, agora) });
    // "Não me ofereça mais isto", sem oferta à vista: basta saber qual e onde.
    if (!nunca || !p.tipo || (p.tipo !== 'boleto' && !onde)) return nao(nunca && p.tipo ? 'Falta dizer em qual loja.' : T.semOferta);
    return sim({ sobre: CATALOGO[p.tipo].nome, texto: await this.peloMister.agoraNao(e, { de: 'mister', tipo: p.tipo, loja: p.tipo === 'boleto' ? null : onde, nunca: true }, agora) });
  }

  private async pedir(e: EscopoDoMister, p: AtoPedido, onde: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    if (!p.tipo) return nao(faltaDizerQual(TIPOS.filter((t) => !CATALOGO[t].soPresidente)));
    if (CATALOGO[p.tipo].soPresidente) return soDoPresidente(T.daEmpresa);
    const r = await this.autorizacoes.pedir(aPessoa(e), { tipo: p.tipo, ...(onde ? { loja: onde } : {}), ...(p.motivo ? { porque: p.motivo } : {}) }, agora);
    return sim({ texto: r.texto });
  }

  // ─── a frase, para o PIN ───────────────────────────────────────────────────

  private async autorizar(e: EscopoDoMister, p: AtoPedido, onde: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    const { tipo } = p;
    if (!ehDoPresidente(e)) return this.oGerenteQuer(e, tipo, onde, agora);
    if (!tipo) return nao(faltaDizerQual(tiposDaInstalacao()));
    const viva = await this.peloMister.queVale(e, tipo, onde, agora);
    // Antes do portão, não se escolhe limite nenhum: o que dá é aprovar cada uma.
    if (!viva && CATALOGO[tipo].soDepoisDaProva) {
      const portao = await lerPortao(this.db, e.tenantId, agora);
      if (!portao.aberto) return nao(`${portaoFechado(portao)} ${T.enquantoIsso}`);
    }
    const fora = foraDaLista(tipo, p);
    if (fora) return nao(fora);
    const escolhas = { limite: p.limite, valor: p.valor, dias: p.dias };
    if (viva) {
      const muda = (p.limite ?? viva.limite) !== viva.limite || (p.valor ?? viva.valorCentavos) !== viva.valorCentavos || (p.dias ?? viva.dias) !== viva.dias;
      return muda ? this.aFrase(e, { acao: 'mudar', antiga: viva, ...escolhas }, agora) : sim({ jaVale: comoEsta(viva) });
    }
    const parada = await this.peloMister.aQueParou(e, tipo, onde, agora);
    if (parada) return this.aFrase(e, { acao: 'voltar', antiga: parada, ...escolhas }, agora);
    const o = (await this.tela.paraDar(aPessoa(e), agora)).opcoes.find((x) => x.tipo === tipo);
    if (!o || o.situacao !== 'livre') return nao(o?.nota ?? T.indisponivel);
    const lojas = onde ? o.lojas.filter((l) => l.id === onde) : o.todas || o.lojas.length === 1 ? o.lojas : [];
    if (!lojas.length) return nao(onde ? `Não dá para autorizar isto nessa loja agora. Dá em: ${o.lojas.map((l) => l.nome).join(', ')}.` : `Falta dizer em qual loja: ${o.lojas.map((l) => l.nome).join(', ')}.`);
    return this.aFrase(e, { acao: 'nova', tipo, lojas: lojas.map((l) => l.id), ...escolhas }, agora);
  }

  private async renovar(e: EscopoDoMister, p: AtoPedido, onde: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    if (!ehDoPresidente(e)) return soDoPresidente(T.soPresidente);
    const vivas = await this.peloMister.asQueValem(e, agora, { tipo: p.tipo, loja: onde });
    const acabando = vivas.filter((a) => a.situacao === 'acaba');
    const quais = p.tipo || !acabando.length ? vivas : acabando;
    if (!quais.length) return p.tipo ? this.autorizar(e, p, onde, agora) : sim({ comoEsta: comoEsta(null) });
    if (quais.length > 1) return nao(`Qual delas: ${quais.map((a) => nomeEOnde(a, e.lojas)).join('; ')}?`);
    const fora = foraDaLista(quais[0].tipo, p);
    return fora ? nao(fora) : this.aFrase(e, { acao: 'renovar', antiga: quais[0], limite: p.limite, valor: p.valor, dias: p.dias }, agora);
  }

  /** Nada vale ainda: o link da página do PIN sai logo depois da resposta. */
  private async aFrase(e: EscopoDoMister, q: OQueAssinar, agora: Date): Promise<ResultadoDaFerramenta> {
    const r = await this.peloMister.paraAssinar(e, q, agora);
    if (r.que === 'falta') return nao(r.texto);
    // O procedimento é de uma peça à parte, com a própria porta de assinar: não está entre os que o aviso propõe.
    const procedimento = PROCEDIMENTO_DE_ASSINAR as unknown as PropostaPendente['procedimento'];
    return sim({ frase: r.texto, comoFica: T.aindaNaoVale }, { proposta: { id: r.propostaId, procedimento, nivel: 'pin', pergunta: r.texto, botoes: [] } });
  }

  /** O gerente não assina: ele pede, para a loja dele. */
  private async oGerenteQuer(e: EscopoDoMister, tipo: Tipo | null, onde: string | null, agora: Date): Promise<ResultadoDaFerramenta> {
    if (!tipo) return nao(`${T.soPresidente} ${faltaDizerQual(TIPOS.filter((t) => !CATALOGO[t].soPresidente))}`);
    if (CATALOGO[tipo].soPresidente) return soDoPresidente(T.daEmpresa);
    const loja = e.lojas.find((l) => l.id === onde);
    if (!loja) return nao('Falta dizer em qual loja.');
    const vale = await this.peloMister.queVale(e, tipo, loja.id, agora);
    if (vale) return sim({ jaVale: comoEsta({ ...vale, lojas: vale.lojas.filter((l) => e.lojas.some((x) => x.id === l.id)) }) });
    return sim({ quemAutoriza: 'o presidente, com o PIN dele', pergunte: `se é para você pedir a ele "${CATALOGO[tipo].nome}", ${naLoja(loja.nome)}`, aindaNaoPediu: true }, { botoes: botoesDePedir(tipo, loja.id) });
  }

  // ─── o aviso que a pessoa recebeu ──────────────────────────────────────────

  /** Os avisos das autorizações que esta pessoa recebeu há pouco e continuam abertos. Nunca lança. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (e.pinPendente || !ehDoPresidente(e) || !misterAutorizacoesLigado()) return [];
    try {
      const desde = new Date(Date.now() - AVISO_NA_CONVERSA_MS).toISOString();
      const avisos = linhas(
        await this.db.execute(sql`
          select a.tipo, a.titulo, a.dados from mister_aviso a
           where a.tenant_id = ${e.tenantId}::uuid and a.situacao = 'aberto' and a.tipo in (${sql.join(TIPOS_DAS_AUTORIZACOES.map((t) => sql`${t}`), sql`, `)})
             and exists (
               select 1 from jsonb_array_elements(a.entregas) x
                where (x ->> 'ok')::boolean and (x ->> 'em')::timestamptz > ${desde}::timestamptz
                  and (x ->> 'colaboradorId' = ${e.colaboradorId}
                       or x ->> 'final' = (select right(g.telefone, 4) from mister_vinculo g
                                            where g.tenant_id = a.tenant_id and g.colaborador_id = ${e.colaboradorId}::uuid and g.ligado_em is not null limit 1)))
             and not coalesce(a.dados -> 'cientes', '[]'::jsonb) @> to_jsonb(${e.colaboradorId}::text)
           order by a.aberto_em desc, a.id desc limit 5`),
      ) as { tipo: string; titulo: string; dados: any }[];
      return avisos.filter((a) => autorizacoesPodeIrA(a, e.nivel, e.colaboradorId)).map(linhaDaAutorizacao);
    } catch (err) {
      if (!semTabela(err)) this.logger.warn(`não deu para ver o que a pessoa recebeu das autorizações (${codigoDoErro(err)})`);
      return [];
    }
  }

  // ─── as peças ──────────────────────────────────────────────────────────────

  /** As que acabaram de parar, pelo nome. */
  private async nomesDe(e: EscopoDoMister, ids: readonly string[], agora: Date): Promise<string[]> {
    if (!ids.length) return [];
    return (await lerAutorizacoes(this.db, e.tenantId, await lojasDaEmpresa(this.db, e.tenantId), agora, { ids })).map((a: Autorizacao) => nomeEOnde(a, e.lojas));
  }
  /** O que se conta depois de parar: se não der para ler, a resposta sai sem isto. */
  private async seDer<X>(ler: () => Promise<X>): Promise<X | null> {
    try {
      return await ler();
    } catch (err) {
      this.logger.warn(`as autorizações pararam, e uma leitura de depois falhou (${codigoDoErro(err)})`);
      return null;
    }
  }
  /** A recusa da porta vai à IA na voz dele; o erro fica no log, sem o que as autorizações dizem. */
  private async comARecusa(seFalhar: string, fazer: () => Promise<ResultadoDaFerramenta>): Promise<ResultadoDaFerramenta> {
    if (!misterAutorizacoesLigado()) return nao(T.indisponivel);
    try {
      return await fazer();
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return nao(recusaNaVozDele(err));
      this.logger.error(`a conversa das autorizações não respondeu (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(seFalhar);
    }
  }
}
