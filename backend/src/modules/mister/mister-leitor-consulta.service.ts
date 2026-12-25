import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { pilhaSemOsDados, semOsDados } from '../contas-a-pagar/contas-pelo-mister.service';
import { daLoja } from '../vencimentos/leitor/ao-guardar';
import { ehPergunta } from '../vencimentos/leitor/conferidas';
import { VALE_OLHAR } from '../vencimentos/leitor/consumo';
import { LeitorConsultaService } from '../vencimentos/leitor/leitor-consulta.service';
import { consumoDoTipo, type TipoDeConsumo } from '../vencimentos/leitor/leitor.regras';
import { LeitorService } from '../vencimentos/leitor/leitor.service';
import type { TextoParaMandar } from '../vencimentos/leitor/texto-para-mandar';
import { dataNaTela, ehReservada, tipoDePapel } from '../vencimentos/vencimentos.regras';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { enderecoDoApp } from './link-de-conferencia';
import { ROTULO_DO_LINK_MAX, type LinkParaAbrir } from './mister-abrir';
import { contaPelaConexao } from './mister-avisos-contas';
import { DOCUMENTO_PEDE_PIN, MisterFerramentasService, type EscopoDoMister, type ResultadoDaFerramenta } from './mister-ferramentas.service';
import { origemDe } from './mister-imagem-numeros';
import {
  SEM_CONTA,
  TEXTOS_DO_PAPEL as T,
  cartaoNaMemoria,
  comACorrecao,
  comoCorrigir,
  dizQuePapel,
  ehDestePapel,
  linhaDaCaixa,
  linhaDoPapelEmConversa,
  lojaNaResposta,
  papelFalado,
  papelQueEspera,
  perguntaDaLoja,
  tipoDito,
  type Limpar,
  type PapelNaConversa,
} from './mister-leitor';
import { MisterLeitorCaixaService, type PapelDaCaixa } from './mister-leitor-caixa.service';
import { ACOES_NO_PAPEL, FERRAMENTA_DA_FICHA, NAO_DEU_NO_PAPEL as NAO, SIGA_DO_PAPEL as SIGA, SITUACAO_DO_PAPEL, SITUACAO_DO_RECUSADO, type FerramentaDoLeitor } from './mister-leitor-ferramentas';
import { MisterLeitorService, pessoaDoLeitor, type RespostaDoPapel } from './mister-leitor.service';
import { motivoDaTela } from './mister-motivo';
import { MisterNumeroService } from './mister-numero.service';
import { primeiroNome } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE ESTÁ ESCRITO NOS PAPÉIS, PELA CONVERSA (leitor de documentos, fase LD3; LD-11). Atende as duas ferramentas do leitor no Mister (a
// descrição e a regra delas em `mister-leitor-ferramentas.ts`), como a pessoa: a loja dela, os papéis que ela abre e "Ver valores em R$".
//
//  • `ficha_do_papel` só lê: o papel que acabou de chegar (na conversa ou na caixa do presidente) e os guardados, cada campo com a página ou
//    a cláusula. O que não está na ficha o Mister não sabe, e a resposta diz também o que ninguém leu ainda.
//  • `mexer_no_papel` manda em outra mensagem, escrito pelo Regem: o texto para copiar, o cartão com a correção, o preço de ler ou os botões
//    de novo. Guardar e gastar da IA continuam sendo o toque da pessoa.
//  • À IA vão os campos, em formato fechado, sem link e sem o trecho copiado do papel.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });

interface LojaDaPergunta {
  atual: string | null;
  nome: string;
}
/** O papel de que a pessoa pode estar falando sem dizer o nome: o que ela mandou, um da caixa do presidente ou o que ela acabou de guardar. */
interface ComFala {
  id: string;
  em: number;
  fala: string;
}
type DaConversa = ComFala & { de: 'conversa'; p: PapelNaConversa; recusado: boolean };
type AindaSemGuardar = DaConversa | (ComFala & { de: 'caixa' });
type NaMao = AindaSemGuardar | (ComFala & { de: 'guardado' });
type Fichas = Awaited<ReturnType<LeitorConsultaService['fichas']>>;

/** Dois ou mais da caixa, e nenhum mais novo na conversa: só a pessoa sabe de qual está falando. */
const qualDeles = (l: readonly NaMao[]): NaMao | null => (l.length && (l[0].de !== 'caixa' || l.filter((m) => m.de === 'caixa').length === 1) ? l[0] : null);

const doTexto = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const partesDe = (v: unknown): { parte: string; valor: string }[] =>
  (Array.isArray(v) ? v : [])
    .slice(0, 8)
    .filter((x) => x && typeof x === 'object')
    .map((x: any) => ({ parte: doTexto(x.parte, 40), valor: doTexto(x.valor, 300) }));

/** O que vai à IA, limpo como o cartão que vai à pessoa. */
const limpo = (v: unknown, limpar: Limpar): unknown => {
  if (typeof v === 'string') return limpar(v);
  if (Array.isArray(v)) return v.map((x) => limpo(x, limpar));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, limpo(x, limpar)])) : v;
};

/** O papel que ainda não está guardado, como a IA o recebe: em que pé está, o que ele diz e o que a pessoa pode corrigir. */
function oQueDiz({ base, p, v, motivo }: PapelDaCaixa, recusado: boolean): Record<string, unknown> {
  const x = p ?? base;
  const soltos = [
    { campo: 'numero', rotulo: 'Número', texto: x.numero },
    { campo: 'orgao', rotulo: 'Quem emitiu', texto: x.orgao },
    { campo: 'data', rotulo: 'Vencimento', texto: x.venceEm && dataNaTela(x.venceEm) },
  ].filter((c) => c.texto);
  return {
    papel: papelFalado(x.tipo),
    loja: x.loja ?? 'ainda não se sabe',
    ...(x.mandadoPor ? { quemMandou: primeiroNome(x.mandadoPor) } : {}),
    situacao: motivo ?? (recusado ? SITUACAO_DO_RECUSADO : SITUACAO_DO_PAPEL[x.fase]),
    ...(x.fase === 'preco' ? { paginas: x.paginas ?? x.aLer } : {}),
    ...(x.fase === 'suspeito' && x.aviso ? { porque: x.aviso.linhas } : {}),
    ...(x.fase === 'lido'
      ? {
          leu: x.ficha ? x.ficha.campos.map((c) => ({ campo: c.chave, rotulo: c.rotulo, texto: c.texto, onde: c.origem === 'papel' ? c.onde : 'preenchido à mão' })) : soltos,
          semResposta: (x.ficha?.perguntas ?? []).map((q) => ({ campo: q.chave, rotulo: q.rotulo, texto: q.texto, ...(q.leituras.length ? { leituras: q.leituras.map((l) => l.texto) } : {}) })),
          datas: v.datas.map((d) => ({ nome: d.nome, dia: dataNaTela(d.dia), conta: d.conta, ultimoDiaSeguro: d.diaSeguro ? dataNaTela(d.diaSeguro) : null })),
          conferir: v.conferir.filter((c) => !ehPergunta(c.chave)).map((c) => ({ titulo: c.titulo, texto: c.texto, paraOAdvogado: c.advogado })),
          ...(p ? { paraCorrigir: comoCorrigir(p) } : {}),
        }
      : {}),
  };
}

const nomes = (l: readonly { papel: string; loja: string }[]): string[] => l.map((p) => `${p.papel} · ${p.loja}`);
const naCaixa = (): LinkParaAbrir => ({ rotulo: 'Vencimentos · a caixa do presidente', url: `${enderecoDoApp()}/vencimentos?caixa=1` });

@Injectable()
export class MisterLeitorConsultaService implements OnModuleInit {
  private readonly logger = new Logger('MisterLeitorConsulta');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly numero: MisterNumeroService,
    private readonly conversa: MisterLeitorService,
    private readonly caixa: MisterLeitorCaixaService,
    @Optional() private readonly leitor?: LeitorService,
    @Optional() private readonly consulta?: LeitorConsultaService,
    @Optional() private readonly vencimentos?: VencimentosService,
  ) {}

  onModuleInit(): void {
    this.ferramentas.registrarLeitorDePapeis({ atender: (nome, e, en, loja) => this.atender(nome, e, en, loja), emAndamento: (e) => this.emAndamento(e) });
  }

  private ligado(): boolean {
    return this.conversa.ligado() && !!this.leitor && !!this.consulta && !!this.vencimentos;
  }

  /** As duas ferramentas. Nunca lança: a recusa da tela vira a frase dela, e o erro de verdade vai ao log sem o que estava no papel. */
  async atender(nome: FerramentaDoLeitor, e: EscopoDoMister, en: Record<string, unknown>, loja: LojaDaPergunta): Promise<ResultadoDaFerramenta> {
    if (!this.ligado()) return recusa(T.desligado);
    if (e.pinPendente) return recusa(DOCUMENTO_PEDE_PIN);
    const papel = doTexto(en.papel, 120);
    try {
      return nome === FERRAMENTA_DA_FICHA ? await this.ficha(e, papel, loja) : await this.mexer(e, en, papel, loja);
    } catch (err) {
      const frase = motivoDaTela(err);
      if (!frase) this.logger.error(`${nome} falhou — ${semOsDados(err)}`, pilhaSemOsDados(err));
      return recusa(frase ?? NAO.falhou);
    }
  }

  // ───────────────────────────── de que papel a pessoa fala ─────────────────────────────

  /** Os papéis à mão que podem ser o que a pessoa disse, do mais novo ao mais antigo. O que ela já guardou só quando não disse qual é. */
  private async naMao(e: EscopoDoMister, papel: string, lojaId: string | null, comOGuardado: boolean): Promise<NaMao[]> {
    const destaLoja = (id: string | null): boolean => !lojaId || !id || id === lojaId;
    const lista: NaMao[] = [];
    const c = await this.conversa.emConversa(e);
    // O que ela recusou acabou ali, menos o papel lido: dele ainda se espera a correção.
    if (c && (!c.recusado || c.p.fase === 'lido') && destaLoja(c.p.lojaId) && ehDestePapel(papel, c.p))
      lista.push({ de: 'conversa', id: c.id, p: c.p, recusado: c.recusado, em: c.em.getTime(), fala: `${papelFalado(c.p.tipo)}${c.p.loja ? ` ${daLoja(c.p.loja)}` : ''}, que a pessoa mandou` });
    if (e.nivel === 'presidente') {
      const jaEsta = lista[0]?.de === 'conversa' && lista[0].p.fonte.de === 'caixa' ? lista[0].p.fonte.mandadoId : null;
      const { itens } = await this.leitor!.mandados(pessoaDoLeitor(e), e.presa ?? null);
      for (const m of itens)
        if (m.id !== jaEsta && destaLoja(m.unidadeId) && ehDestePapel(papel, { tipo: m.tipo, numero: null, orgao: null, loja: m.loja, mandadoPor: m.mandadoPor }))
          lista.push({ de: 'caixa', id: m.id, em: Date.parse(m.mandadoEm), fala: papelQueEspera(m) });
    }
    const g = comOGuardado ? await this.conversa.guardadoAgora(e) : null;
    if (g && destaLoja(g.lojaId)) lista.push({ de: 'guardado', id: g.papelId, em: g.em.getTime(), fala: 'o que a pessoa acabou de guardar' });
    return lista.sort((a, b) => b.em - a.em);
  }

  /** O papel que ainda não está guardado, com a conta de agora. `null` = já saiu da caixa. */
  private async aberto(e: EscopoDoMister, m: AindaSemGuardar): Promise<PapelDaCaixa | null> {
    if (m.de === 'caixa') return this.caixa.papel(e, m.id);
    const pronto = { base: m.p, p: m.p, v: SEM_CONTA, hoje: '', motivo: null, versao: '' };
    if (m.p.fase !== 'lido') return pronto;
    const c = await this.conversa.conferido(pessoaDoLeitor(e), e, m.p);
    return 'resposta' in c ? { ...pronto, p: null, motivo: c.resposta.texto } : { ...pronto, base: c.p, p: c.p, v: c.v, hoje: c.hoje };
  }

  /** Os papéis guardados que a pessoa abre: pelo tipo que ela disse e, se vieram de mais ou nenhum, pelas palavras dela. */
  private async guardados(e: EscopoDoMister, papel: string, lojaId: string | null, papelId: string | null = null): Promise<Fichas> {
    const user = pessoaDoLeitor(e);
    const onde = lojaId ?? e.presa ?? null;
    if (papelId) return this.consulta!.fichas(user, onde, { papelId });
    const tipo = tipoDito(papel);
    const busca = dizQuePapel(papel) ? { busca: papel } : {};
    const f = await this.consulta!.fichas(user, onde, tipo ? { tipo } : busca);
    if (!tipo || (f.quantos && f.quantos <= f.papeis.length + f.aindaSemLer.length)) return f;
    const outra = await this.consulta!.fichas(user, onde, f.quantos ? { tipo, ...busca } : busca);
    return outra.quantos ? outra : f;
  }

  // ───────────────────────────── o que está escrito ─────────────────────────────

  private async ficha(e: EscopoDoMister, papel: string, loja: LojaDaPergunta): Promise<ResultadoDaFerramenta> {
    const disse = dizQuePapel(papel);
    const naMao = await this.naMao(e, papel, loja.atual, !disse);
    const daVez = qualDeles(naMao);
    const dados: Record<string, unknown> = {};
    const abrir: LinkParaAbrir[] = [];
    let siga: string = SIGA.ficha;
    if (naMao.length && !daVez) {
      dados.esperamNaCaixa = naMao.map((m) => m.fala);
      abrir.push(naCaixa());
      siga = SIGA.qual;
    } else if (daVez && daVez.de !== 'guardado') {
      const a = await this.aberto(e, daVez);
      if (a) dados.papelQueChegou = oQueDiz(a, daVez.de === 'conversa' && daVez.recusado);
      if (a?.base.fonte.de === 'caixa') abrir.push(naCaixa());
    }
    const guardado = daVez?.de === 'guardado' ? daVez.id : null;
    if (disse || guardado || !naMao.length) {
      const g = await this.guardados(e, papel, loja.atual, guardado);
      const consumo = consumoDoTipo(tipoDito(papel));
      // Da conta de consumo, a mais nova: os outros meses vêm somados, em `consumo`.
      const papeis = consumo ? g.papeis.slice(0, 1) : g.papeis;
      if (!disse && !guardado) {
        if (g.quantos) Object.assign(dados, { papeisGuardados: [...nomes(g.papeis), ...nomes(g.aindaSemLer).map((n) => `${n} (ainda sem ler)`)], quantosGuardados: g.quantos });
        siga = SIGA.qual;
      } else {
        if (papeis.length) dados.papeis = papeis.map(({ papelId: _id, ...p }) => p);
        if (g.aindaSemLer.length) dados.aindaSemLer = nomes(g.aindaSemLer);
        if (!consumo && g.quantos > g.papeis.length + g.aindaSemLer.length) dados.quantosAchados = g.quantos;
        const series = consumo ? await this.oConsumo(e, consumo, loja.atual) : [];
        if (series.length) dados.consumo = series;
        for (const p of papeis.slice(0, 2)) abrir.push({ rotulo: this.conversa.limpar(e)(`${p.papel} · ${p.loja}`).slice(0, ROTULO_DO_LINK_MAX), url: `${enderecoDoApp()}/vencimentos?papel=${p.papelId}` });
      }
    }
    if (!Object.keys(dados).length) return { ok: true, dados: { nada: this.nadaAchado(e, papel) } };
    return { ok: true, dados: { ...(limpo(dados, this.conversa.limpar(e)) as Record<string, unknown>), siga }, ...(abrir.length ? { abrir } : {}) };
  }

  /** Ao gerente que pergunta por um papel que é só do presidente, nem sim nem não: só quem vê. */
  private nadaAchado(e: EscopoDoMister, papel: string): string {
    const tipo = tipoDito(papel);
    if (e.nivel === 'presidente' || (tipo && !ehReservada(tipoDePapel(tipo)?.categoria))) return NAO.nada;
    return tipo ? NAO.soDoPresidente : `${NAO.nada} ${NAO.soDoPresidente}`;
  }

  /** O consumo por dia: treze meses de uma loja, ou os três últimos de cada uma. */
  private async oConsumo(e: EscopoDoMister, tipo: TipoDeConsumo, lojaId: string | null): Promise<Record<string, unknown>[]> {
    const { series } = await this.consulta!.consumo(pessoaDoLeitor(e), lojaId ?? e.presa ?? null, { tipo });
    return series.map((s) => ({
      loja: s.loja,
      conta: s.nome,
      comparado: s.frase,
      acimaDoNormal: s.acimaDoNormal,
      ...(s.acimaDoNormal ? { oQueOlhar: VALE_OLHAR[tipo] } : {}),
      porMes: s.meses.slice(series.length > 1 ? -3 : -13).map((m) => ({ mes: m.nome, dias: m.dias, consumo: m.consumoEmTexto, porDia: m.porDiaEmTexto, valorEmReais: m.valor, contraOAnoAntes: m.mudou === null ? null : `${m.mudou}%` })),
    }));
  }

  // ───────────────────────────── o que a pessoa pediu sobre o papel ─────────────────────────────

  private async mexer(e: EscopoDoMister, en: Record<string, unknown>, papel: string, loja: LojaDaPergunta): Promise<ResultadoDaFerramenta> {
    const acao = ACOES_NO_PAPEL.find((a) => a === en.acao);
    if (!acao) return recusa(`A acao é uma destas: ${ACOES_NO_PAPEL.join(', ')}.`);
    const naMao = await this.naMao(e, papel, loja.atual, acao !== 'guardar' && !dizQuePapel(papel));
    const m = qualDeles(naMao);
    if (naMao.length && !m) return { ok: true, dados: { esperamNaCaixa: naMao.map((x) => this.conversa.limpar(e)(x.fala)), siga: SIGA.qual } };
    if (acao === 'texto') return this.texto(e, papel, loja.atual, m);
    if (acao === 'corrigir') return this.corrigir(e, en, m);
    if (m?.de === 'caixa') return this.daCaixaDeNovo(e, m.id);
    if (m?.de === 'conversa') return acao === 'ler' && m.p.fase === 'loja' ? this.lerDaLoja(e, en, m, loja.atual) : this.comCartao(e, await this.conversa.cartao(pessoaDoLeitor(e), e, m.p), SIGA.cartao);
    if (acao === 'guardar') return recusa(NAO.nadaParaGuardar);
    // "Lê o contrato que está guardado": sai o preço, com o botão.
    const g = await this.guardados(e, papel, loja.atual, m?.id ?? null);
    if (g.aindaSemLer.length > 1) return { ok: true, dados: { aindaSemLer: nomes(g.aindaSemLer).map(this.conversa.limpar(e)), siga: SIGA.qual } };
    if (!g.aindaSemLer.length) return recusa(g.papeis.length ? NAO.jaLido : this.nadaAchado(e, papel));
    const r = await this.conversa.lerOGuardado(pessoaDoLeitor(e), e, g.aindaSemLer[0].papelId);
    return r ? this.comCartao(e, r, SIGA.cartao) : recusa(NAO.naoDaParaLer);
  }

  /** O texto para o advogado, o corretor, a empresa ou a contabilidade: sozinho na mensagem, para copiar. Nada sai para fora. */
  private async texto(e: EscopoDoMister, papel: string, lojaId: string | null, m: NaMao | null): Promise<ResultadoDaFerramenta> {
    let mandar: TextoParaMandar | null;
    if (m && m.de !== 'guardado') {
      const a = await this.aberto(e, m);
      if (!a) return recusa(T.saiuDaCaixa);
      if (a.p?.fase !== 'lido') return recusa(a.motivo ?? SITUACAO_DO_PAPEL[a.base.fase]);
      mandar = a.v.mandar;
    } else {
      const g = await this.guardados(e, papel, lojaId, m?.id ?? null);
      const todos = [...g.papeis, ...g.aindaSemLer];
      if (!todos.length) return recusa(this.nadaAchado(e, papel));
      if (g.quantos > 1) return { ok: true, dados: { papeisGuardados: nomes(todos).map(this.conversa.limpar(e)), quantosGuardados: g.quantos, siga: SIGA.qual } };
      if (!g.papeis.length) return recusa(NAO.semLer);
      const { leitura } = await this.leitor!.detalhe(pessoaDoLeitor(e), e.presa ?? null, g.papeis[0].papelId);
      mandar = leitura?.situacao === 'lida' ? leitura.mandar : null;
    }
    if (!mandar) return recusa(T.semTexto);
    return { ok: true, dados: { para: mandar.para, siga: SIGA.texto }, mensagens: [{ texto: this.conversa.limpar(e)(mandar.texto), chave: 'papel:texto', memoria: T.oTextoNaMemoria(mandar.para) }] };
  }

  /** Um campo do papel que ainda espera o "Guardar", com o que a pessoa disse. O cartão sai de novo, e o antigo deixa de valer. */
  private async corrigir(e: EscopoDoMister, en: Record<string, unknown>, m: NaMao | null): Promise<ResultadoDaFerramenta> {
    if (!m || m.de === 'guardado') return recusa(NAO.soNaTela);
    const a = await this.aberto(e, m);
    if (!a) return recusa(T.saiuDaCaixa);
    const p = a.p ?? a.base;
    if (p.fase !== 'lido') return recusa(a.motivo ?? SITUACAO_DO_PAPEL[p.fase]);
    const user = pessoaDoLeitor(e);
    const lojas = await this.vencimentos!.lojasDe(user, e.presa ?? null);
    const hoje = lojas.find((l) => l.id === p.lojaId)?.hoje;
    if (!hoje) return recusa(T.semAcesso);
    const novo = comACorrecao(p, { campo: doTexto(en.campo, 60), partes: partesDe(en.partes) }, { falas: origemDe(en.__origem).falas, hoje, lojas });
    return 'erro' in novo ? recusa(novo.erro) : this.comCartao(e, await this.conversa.cartao(user, e, novo.p), SIGA.corrigido);
  }

  /** Faltava a loja, e a pessoa disse qual é: o papel é lido como no toque do botão. Só com o nome que ela mesma escreveu ou falou. */
  private async lerDaLoja(e: EscopoDoMister, en: Record<string, unknown>, m: DaConversa, lojaId: string | null): Promise<ResultadoDaFerramenta> {
    const lojas = await this.vencimentos!.lojasDe(pessoaDoLeitor(e), e.presa ?? null);
    const { falas } = origemDe(en.__origem);
    const loja = lojas.find((l) => l.id === lojaId) ?? lojaNaResposta(falas[0], lojas);
    if (!loja || !falas.some((f) => lojaNaResposta(f, lojas)?.id === loja.id)) return recusa(perguntaDaLoja(lojas, false));
    const [v] = linhas(
      await this.db.execute(sql`
        select telefone from mister_vinculo
         where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid and ligado_em is not null and telefone is not null`),
    );
    if (!v?.telefone) return recusa(T.falhou);
    await this.conversa.lerDepois(e, String(v.telefone), m.id, { ...m.p, lojaId: loja.id, loja: loja.nome });
    return { ok: true, dados: { lendo: `${papelFalado(m.p.tipo)} ${daLoja(loja.nome)}`, siga: SIGA.lendo } };
  }

  /** O cartão, a pergunta ou o preço, em outra mensagem. A frase no lugar do cartão é o que impede. */
  private async comCartao(e: EscopoDoMister, r: RespostaDoPapel, siga: string): Promise<ResultadoDaFerramenta> {
    if (!r.cartao) return recusa(r.resposta.texto);
    const { texto, botoes } = contaPelaConexao(r.resposta.texto, [...(r.resposta.botoes ?? [])], !e.naTela && (await this.numero.semJanela()));
    return this.emOutraMensagem(e, r.cartao.resumo, siga, { texto, botoes, memoria: cartaoNaMemoria(r.cartao.resumo) });
  }

  private async daCaixaDeNovo(e: EscopoDoMister, id: string): Promise<ResultadoDaFerramenta> {
    const r = await this.caixa.mensagemDe(e, id);
    if (!r) return recusa(T.saiuDaCaixa);
    return { ...this.emOutraMensagem(e, r.memoria, SIGA.cartao, { ...r.resposta, memoria: r.memoria }), abrir: [naCaixa()] };
  }

  private emOutraMensagem(e: EscopoDoMister, resumo: string, siga: string, m: { texto: string; botoes?: { id: string; titulo: string }[]; memoria: string }): ResultadoDaFerramenta {
    return {
      ok: true,
      dados: { papel: this.conversa.limpar(e)(resumo), siga },
      mensagens: [{ texto: m.texto, ...(m.botoes?.length ? { botoes: m.botoes } : {}), chave: 'papel:cartao', memoria: m.memoria }],
    };
  }

  // ───────────────────────────── o trabalho em andamento ─────────────────────────────

  /** O papel que espera esta pessoa, em uma linha cada, para a IA saber do que ela fala. Nunca lança: sem ler, a conversa segue sem isso. */
  async emAndamento(e: EscopoDoMister): Promise<string[]> {
    if (!this.ligado() || e.semLoja || e.pinPendente) return [];
    try {
      const c = await this.conversa.emConversa(e);
      const daConversa = c && linhaDoPapelEmConversa(c.p.fase, c.resumo, c.recusado);
      const jaEsta = daConversa && c.p.fonte.de === 'caixa' ? c.p.fonte.mandadoId : null;
      const { total, itens } = e.nivel === 'presidente' ? await this.leitor!.mandados(pessoaDoLeitor(e), e.presa ?? null) : { total: 0, itens: [] };
      const esperam = itens.filter((m) => m.id !== jaEsta);
      const faltam = total - (itens.length - esperam.length);
      const daCaixa = esperam.length ? linhaDaCaixa(faltam, esperam.slice(-3).reverse().map(papelQueEspera)) : null;
      return [daConversa, daCaixa].filter((l): l is string => !!l).map(this.conversa.limpar(e));
    } catch (err) {
      this.logger.warn(`o papel em andamento não foi lido, e a resposta vai sem ele — ${semOsDados(err)}`);
      return [];
    }
  }
}
