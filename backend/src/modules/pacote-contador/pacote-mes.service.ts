import { HttpException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { codigoDoErro, ehPresidente, exigirPresidente, instante, linhas, lojasVisiveis, naoAchei, proibido } from '../governo/governo.comum';
import type { PinDaPagina } from '../mister/mister-aprovacao';
import { ConsultaDoMesDto, PaginaDto } from './dto/pacote.dto';
import { lerAjustes, type AjustesGravados } from './pacote-ajustes.service';
import { PacoteFontesService, type MesLido } from './pacote-fontes.service';
import { fraseDoRecado, PacotePessoasService, semCanal, type PessoaNaTela, type Sugestao } from './pacote-pessoas.service';
import { PacotePinService } from './pacote-pin.service';
import { PacoteRecadosService } from './pacote-recados.service';
import { comporMes, faixaAntesDeMandar, partesNaFrase, porque, somaDoMes, type Faixa } from './pacote.composicao';
import { ehRefeito, gerarArquivo } from './pacote.arquivos';
import { exigirDisponivel } from './pacote.comum';
import { conferidas, envioPrevisto, versaoDaCorrecao, versaoDoMes, type Previsto } from './pacote.envio';
import type { Composta, Falta, Loja, Secao } from './pacote.fatos';
import { EM_NOTAS } from './pacote.fiscal';
import { lerGerentes, pedidoDePe, pedirNaTela, ultimosPedidos, type PedirAGerencia } from './pacote.gerencia';
import { historicoDe, lerArquivos, lerConteudos, lerMes, paraGuardar, resumosDasPartes, type MesGuardado, type NovoArquivo } from './pacote.guardado';
import {
  avisosDoMandado, cobradaNoDia, cobrancaPara, faixasDoMandado, linkNaTela, mudancaNaTela, naoCobra, oQueMudouNaParte, topoDaParte, type Aviso, type MudancaNaTela, type Topo,
} from './pacote.mandado';
import { cuidaDe, ehParte, filtrarPartes, O_QUE_CUIDA, PARTE, partesDoMes, ROTULO, situacaoDaParte, type Cuida, type Filtros, type ParteId, type Situacao } from './pacote.partes';
import { ehMes, mesFechado } from './pacote.prazos';
import { aMandar, noEnvio, partesDoLink, quemRecebeACorrecao, quemRecebeu, type Historico, type QuemRecebeu, type SituacaoDoLink } from './pacote.recebimento';
import type { ASoma, SemNota } from './pacote.soma';
import { comoChamarCada, diaEscrito, emReais, mesComAno, nomes, quantos, type OndeFica } from './pacote.textos';

// O MÊS NA TELA: as partes com a situação de cada uma, a soma, o que falta, o que vai no envio e, depois dele, quem recebeu, quem confirmou e o que mudou.
// Ler não grava nada.
//
//  • O mês que ainda não foi é lido na hora. O que já foi vem do retrato do dia do envio, e o que mudou desde então aparece como mudança, com o antes e o depois.
//  • O gerente recebe outra resposta: só as partes que são da loja dele e o que falta em cada uma, sem valor, sem contato e sem o envio.

export type SituacaoDaTela = 'primeira_vez' | 'falta' | 'pronto' | 'mandado';
type ParaQuem = { id: string; nome: string; cuida: Cuida };
export type ParteNaLista = { id: ParteId; nome: string; vai: readonly string[]; situacao: Situacao; rotulo: string; porque: string | null; para: ParaQuem[] };
type NaTela = {
  mes: string; nome: string; situacao: SituacaoDaTela; topo: string; lidoEm: string | null; faixas: Faixa[]; partes: ParteNaLista[]; contagens: Record<Situacao | 'todas', number>;
  /** O que mudou depois do envio e ainda não foi ao escritório. */
  mudou: MudancaNaTela[];
};
export type MesDoGerente = NaTela & { quem: 'gerente' };
export type PessoaNoMandado = ParaQuem & {
  naLista: boolean; recebeu: string; abriu: { vezes: number; em: string } | null; confirmouEm: string | null; espera: 'mes' | 'correcao' | null;
  link: { situacao: SituacaoDoLink; valeAte: string; frase: string; pediuOutroEm: string | null; recado: string | null };
  /** Nulo: não há o que cobrar, ou ela não tem mais como abrir. */
  cobrar: { pode: boolean; porque: string | null; texto: string } | null;
  /** "Mandar outro". `pedePin`: vai alguma parte que ela ainda não recebeu neste mês. Nulo: o contato dela não está conferido. */
  outro: { pedePin: boolean; partes: ParteId[]; frase: string } | null;
};
export type Pergunta = { id: string; pessoaId: string; nome: string; texto: string; em: string; resposta: string | null; respondidaEm: string | null; respondidaPor: string | null; versao: number };
export type MesDoPresidente = NaTela & {
  quem: 'presidente'; soma: ASoma | null; pin: PinDaPagina | null;
  /** Antes de alguém ser escolhido: o contador do cadastro, para aproveitar. */
  primeiraVez: { sugestao: Sugestao | null } | null;
  envio: (Previsto & { versao: string }) | null;
  /** "Pedir à gerência". Nulo: desligado nos ajustes, ou não há o que pedir. */
  pedir: PedirAGerencia | null;
  mandado: { em: string; por: string | null; vistoEm: string | null; pessoas: PessoaNoMandado[]; faltaMandar: (ParaQuem & { partes: ParteId[]; frase: string })[] } | null;
  /** "Mandar a correção". `novas`: o que vai junto a quem ainda não tinha recebido. Com `para` vazio, falta alguém no escritório que cuide do que mudou. */
  correcao: { para: (ParaQuem & { novas: string | null })[]; versao: string } | null;
  perguntas: Pergunta[];
  avisos: Aviso[];
};

export type ParteNaTela = {
  id: ParteId; nome: string; sub: string; situacao: Situacao; rotulo: string; topo: Topo; mudou: MudancaNaTela[]; secoes: Secao[]; faltas: Pick<Falta, 'texto' | 'onde'>[];
  arquivos: { nome: string; detalhe: string }[]; acao: Composta['acao'];
};
export type SemNotaNaTela = {
  mes: string; titulo: string; topo: Topo; grupos: SemNota[]; onde: OndeFica;
  /** Uma a uma, em páginas. Nulo depois do envio: ali elas estão na relação das notas. */
  vendas: { loja: string; em: string; canal: string; centavos: number; motivo: string; nota: { serie: number; numero: number; codigo: string | null } | null }[] | null;
  pagina: number; paginas: number;
};

export type AoVivo = { lido: MesLido; compostas: Composta[]; soma: ASoma | null };
type Inicio = { empresa: string; lojas: number; jaMandou: boolean; temAlguem: boolean };

const NAO_MONTOU = 'Não consegui montar o pacote agora. Nada foi mandado, e o mês continua como estava.';
const VENDAS_POR_PAGINA = 50;
const NENHUMA = filtrarPartes([], { situacao: 'todas', busca: '', lado: null }).contagens;

/** O pacote é do presidente; o gerente vê o que falta da loja dele. O suporte da DMS não vê nada daqui. */
function exigirQuemVe(u: Pick<AuthUser, 'categoria'>): void {
  if (!ehPresidente(u) && u.categoria !== 'gerente') throw proibido('Só o presidente e o gerente veem o pacote.', 'SO_PRESIDENTE_E_GERENTE');
}

@Injectable()
export class PacoteMesService {
  private readonly log = new Logger('PacoteDoContador');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly fontes: PacoteFontesService,
    private readonly pessoas: PacotePessoasService,
    private readonly recados: PacoteRecadosService,
    private readonly pin: PacotePinService,
  ) {}

  // ─── A leitura de agora ────────────────────────────────────────────────────────────────────────────────────────────────

  /** O mês como ele está neste instante. A tela, o envio, a comparação e a rotina passam por aqui: o número que a pessoa vê é o que vai. */
  async aoVivo(o: { tenantId: string; mes: string; partes: readonly ParteId[]; loja?: string | null; valores?: boolean; comArquivos?: boolean }): Promise<AoVivo> {
    const hoje = hojeISO();
    try {
      const recorte = await this.fontes.recorte({ tenantId: o.tenantId, mes: o.mes, hoje, loja: o.loja ?? null });
      if (!recorte) throw proibido('Esta loja não está entre as suas.', 'SEM_LOJA');
      const lido = await this.fontes.ler(recorte, o.partes, o.comArquivos);
      return { lido, compostas: comporMes(o.partes, lido.fatos, { mes: o.mes, hoje, lojas: recorte.lojas, valores: o.valores ?? true }), soma: somaDoMes(lido.fatos) };
    } catch (e) {
      throw this.semMontar(o.tenantId, o.mes, e);
    }
  }

  /** Os arquivos destas partes, já cifrados para guardar. Um de cada vez e antes da transação: planilha e PDF demoram, e ninguém espera por eles com a vez na mão. */
  async escrever(lido: MesLido, partes: readonly Composta[]): Promise<NovoArquivo[]> {
    try {
      const L: NovoArquivo[] = [];
      for (const c of partes) for (const a of c.arquivos) L.push(paraGuardar(c.id, a, ehRefeito(a.tipo) ? null : await gerarArquivo(a, lido, c)));
      return L;
    } catch (e) {
      throw this.semMontar(lido.recorte.tenantId, lido.recorte.mes, e);
    }
  }

  /** O que a tela diz de uma falha destas. O motivo vai ao log sem os valores da consulta: neles há nome, hora e dinheiro. */
  private semMontar(tenantId: string, mes: string, e: unknown): HttpException {
    if (e instanceof HttpException) return e;
    this.log.error(`O pacote de ${mes} da empresa ${tenantId} não foi montado: ${codigoDoErro(e)}`);
    return new ServiceUnavailableException({ message: NAO_MONTOU, code: 'NAO_MONTOU' });
  }

  /** O mês pedido, quando ele tem pacote: o último que fechou ou um que o Regem já montou. */
  async oMes(tenantId: string, pedido?: string): Promise<{ mes: string; guardado: MesGuardado | null }> {
    const ultimo = mesFechado(hojeISO());
    const mes = pedido ?? ultimo;
    const guardado = ehMes(mes) ? await lerMes(this.db, tenantId, mes) : null;
    if (!guardado && mes !== ultimo) throw naoAchei('Este mês não tem pacote.', 'MES_NAO_ENCONTRADO');
    return { mes, guardado };
  }

  // ─── O mês ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

  async ver(u: AuthUser, unidade: string | null, consulta: unknown): Promise<MesDoPresidente | MesDoGerente> {
    exigirDisponivel();
    exigirQuemVe(u);
    const c = lerPelaPorta(ConsultaDoMesDto, consulta ?? {});
    const filtros: Filtros = { situacao: c.situacao ?? 'todas', busca: c.busca ?? '', lado: c.lado ?? null };
    const loja = ehPresidente(u) ? null : await this.lojaDoGerente(u, unidade);
    const [{ mes, guardado }, inicio] = await Promise.all([this.oMes(u.tenantId, c.mes), this.inicio(u.tenantId)]);
    if (loja) return this.doGerente(u.tenantId, loja, mes, guardado, filtros, inicio);
    if (guardado?.mandadoEm) return this.depoisDoEnvio(u, guardado, filtros, inicio);
    return inicio.temAlguem || inicio.jaMandou ? this.antesDoEnvio(u, mes, guardado, filtros, inicio) : this.primeiraVez(u, mes, inicio);
  }

  private async inicio(tenantId: string): Promise<Inicio> {
    const t = sql`${tenantId}::uuid`;
    const [r] = linhas(await this.db.execute(sql`
      select (select nome from empresa where id = ${t}) as empresa, (select count(*)::int from unidade where tenant_id = ${t} and deleted_at is null) as lojas,
             exists (select 1 from pacote_mes where tenant_id = ${t} and mandado_em is not null) as "jaMandou",
             exists (select 1 from pacote_pessoa where tenant_id = ${t} and removida_em is null) as "temAlguem"`));
    return { ...r, empresa: String(r.empresa ?? '').trim(), lojas: Number(r.lojas) };
  }

  private async lojaDoGerente(u: AuthUser, unidade: string | null): Promise<Loja> {
    const [loja] = await lojasVisiveis(this.db, u, unidade, new Date());
    if (!loja) throw proibido('Falta dizer em que loja você trabalha. Fale com quem cuida do seu acesso.', 'SEM_LOJA');
    return { id: loja.id, nome: loja.nome };
  }

  private async primeiraVez(u: AuthUser, mes: string, inicio: Inicio): Promise<MesDoPresidente> {
    const [sugestao, pin] = await Promise.all([this.pessoas.sugestao(u.tenantId), this.pin.pagina(u)]);
    return { ...this.vazio(mes, topoDaEmpresa(inicio)), quem: 'presidente', situacao: 'primeira_vez', soma: null, pin, primeiraVez: { sugestao }, envio: null, pedir: null, mandado: null, correcao: null, perguntas: [], avisos: [] };
  }
  private vazio(mes: string, topo: string): Omit<NaTela, 'situacao'> {
    return { mes, nome: mesComAno(mes), topo, lidoEm: null, faixas: [], partes: [], contagens: NENHUMA, mudou: [] };
  }

  private async antesDoEnvio(u: AuthUser, mes: string, guardado: MesGuardado | null, filtros: Filtros, inicio: Inicio): Promise<MesDoPresidente> {
    const { tenantId } = u;
    const [ajustes, pessoas, canais, pin, gerentes, pedidos] = await Promise.all([
      lerAjustes(this.db, tenantId), this.pessoas.lista(tenantId), this.pessoas.canais(tenantId), this.pin.pagina(u), lerGerentes(this.db, tenantId),
      guardado ? ultimosPedidos(this.db, tenantId, guardado.id) : [],
    ]);
    const { lido, compostas, soma } = await this.aoVivo({ tenantId, mes, partes: partesDoMes(mes, ajustes) });
    const { recorte, fatos, lidoEm } = lido;
    const previsto = envioPrevisto({ hoje: recorte.hoje, validade: ajustes.validade, compostas, fatos, pessoas, primeiro: !inicio.jaMandou, semCanal: semCanal(canais) });
    const { linhas: partes, contagens } = filtrarPartes(compostas.map((c) => antes(c, pessoas.filter((p) => cuidaDe(p.cuida, c.id)))), filtros);
    return {
      quem: 'presidente', mes, nome: mesComAno(mes), situacao: previsto.falta ? 'falta' : 'pronto', topo: topoDaEmpresa(inicio), lidoEm: lidoEm.toISOString(), soma, partes, contagens, mudou: [], pin,
      faixas: [faixaAntesDeMandar(compostas, recorte, false)], primeiraVez: null, envio: { ...previsto, versao: versaoDoMes({ mes, validade: ajustes.validade, compostas, pessoas }) },
      pedir: ajustes.pedirGerencia ? pedirNaTela(compostas, recorte.lojas, gerentes, pedidos) : null, mandado: null, correcao: null, perguntas: [], avisos: [],
    };
  }

  private async depoisDoEnvio(u: AuthUser, m: MesGuardado, filtros: Filtros, inicio: Inicio): Promise<MesDoPresidente> {
    const { tenantId } = u;
    const hoje = hojeISO();
    const [historicos, resumos, pessoas, perguntas, pin] = await Promise.all([
      historicoDe(this.db, tenantId, [m.id]), resumosDasPartes(this.db, tenantId, m.id), this.pessoas.lista(tenantId), this.perguntas(tenantId, m.id), this.pin.pagina(u),
    ]);
    const h = historicos.get(m.id)!;
    const [quem, pendentes] = [quemRecebeu(h), aMandar(h)];
    const mudou = pendentes.map((x) => mudancaNaTela(x, true));
    const { linhas: partes, contagens } = filtrarPartes(resumos.map((r) => {
      const e = noEnvio(r.parte, h);
      const situacao = situacaoDaParte({ ligada: r.ligada, faltas: r.faltas, ...e });
      const quemTem = quem.filter((q) => q.recebeu.includes(r.parte)).map(soQuem);
      const naoFoi = r.ligada && !e.mandada ? 'Não foi: ninguém do escritório recebe esta parte' : null;
      return naLista(r.parte, r.vai, situacao, situacao === 'mudou' ? oQueMudouNaParte(mudou.filter((x) => x.parte === r.parte)) : naoFoi, quemTem);
    }), filtros);
    const ligadas = resumos.filter((r) => r.ligada).map((r) => r.parte);
    const recebemACorrecao = quemRecebeACorrecao(h, ligadas, conferidas(pessoas), ligadas.filter((p) => pendentes.some((x) => x.parte === p)));
    return {
      quem: 'presidente', mes: m.mes, nome: mesComAno(m.mes), situacao: 'mandado', topo: topoDaEmpresa(inicio), lidoEm: instante(m.lidoEm), soma: m.soma, partes, contagens, mudou, pin,
      faixas: faixasDoMandado({ mes: m.mes, hoje, mandadoEm: m.mandadoEm!, quem, mudou, gerente: false }), primeiraVez: null, envio: null, pedir: null,
      mandado: { em: m.mandadoEm!.toISOString(), por: m.mandadoPor, vistoEm: m.lidoDia, ...(await this.cadaUm(tenantId, m.mes, h, quem, pessoas, ligadas, hoje)) },
      correcao: !pendentes.length ? null : {
        para: recebemACorrecao.map(({ pessoa, novas }) => ({ ...soQuem(pessoa), novas: novas.length ? partesNaFrase(novas) : null })), versao: versaoDaCorrecao(pendentes, recebemACorrecao),
      },
      perguntas, avisos: avisosDoMandado(quem, hoje),
    };
  }

  /** Cada pessoa do escritório depois do envio: o que recebeu, o link, a cobrança e "mandar outro". `partes`: as do mês que têm de onde sair. */
  private async cadaUm(
    tenantId: string, mes: string, h: Historico, quem: readonly QuemRecebeu[], naListaHoje: readonly PessoaNaTela[], partes: readonly ParteId[], hoje: string,
  ): Promise<Pick<NonNullable<MesDoPresidente['mandado']>, 'pessoas' | 'faltaMandar'>> {
    const recados = await this.recados.situacoes(this.db, tenantId, 'envio_id', h.envios.map((e) => e.id));
    const conferidasHoje = conferidas(naListaHoje);
    return {
      pessoas: quem.map((q): PessoaNoMandado => {
        const conferida = conferidasHoje.some((p) => p.id === q.id);
        const doEmail = recados.filter((r) => r.de === q.envio.id && r.tipo === 'link').at(-1);
        const nao = naoCobra(q, { conferida, cobradaHoje: cobradaNoDia(recados, q.id, hoje) });
        const link = partesDoLink(h, partes, q);
        return {
          ...soQuem(q), naLista: q.naLista, recebeu: partesNaFrase(q.recebeu), abriu: q.abriuEm ? { vezes: q.aberturas, em: q.abriuEm.toISOString() } : null, confirmouEm: instante(q.confirmouEm), espera: q.espera,
          link: { ...linkNaTela(q.envio, hoje), pediuOutroEm: instante(q.envio.pediuOutroEm), recado: doEmail ? fraseDoRecado(doEmail) : null },
          cobrar: nao && nao.code !== 'JA_COBROU_HOJE' ? null : { pode: !nao, porque: nao?.frase ?? null, texto: cobrancaPara(q, mes) },
          outro: conferida ? { pedePin: link.novas.length > 0, partes: link.partes, frase: partesNaFrase(link.partes) } : null,
        };
      }),
      faltaMandar: conferidasHoje.filter((p) => !quem.some((q) => q.id === p.id)).map((p) => {
        const link = partesDoLink(h, partes, p);
        return { ...soQuem(p), partes: link.partes, frase: partesNaFrase(link.partes) };
      }),
    };
  }

  async perguntas(tenantId: string, mesId: string, pessoaId: string | null = null): Promise<Pergunta[]> {
    const r = linhas(await this.db.execute(sql`
      select x.id::text as id, x.pessoa_id::text as "pessoaId", p.nome, x.texto, x.criado_em as em, x.resposta, x.respondida_em as "respondidaEm", x.respondida_por_nome as "respondidaPor", x.versao
        from pacote_pergunta x join pacote_pessoa p on p.id = x.pessoa_id and p.tenant_id = x.tenant_id
       where x.tenant_id = ${tenantId}::uuid and x.mes_id = ${mesId}::uuid ${pessoaId ? sql`and x.pessoa_id = ${pessoaId}::uuid` : sql``} order by x.criado_em, x.id`));
    return r.map((x) => ({ ...x, em: instante(x.em)!, respondidaEm: instante(x.respondidaEm), versao: Number(x.versao) }));
  }

  // ─── O gerente ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async doGerente(tenantId: string, loja: Loja, mes: string, guardado: MesGuardado | null, filtros: Filtros, inicio: Inicio): Promise<MesDoGerente> {
    const mandado = !!guardado?.mandadoEm;
    if (!mandado && !inicio.temAlguem && !inicio.jaMandou)
      return {
        ...this.vazio(mes, loja.nome), quem: 'gerente', situacao: 'primeira_vez',
        faixas: [{ tom: 'info', titulo: 'O pacote ainda não começou', texto: 'Quem liga e escolhe quem recebe é o presidente.', lista: [] }],
      };
    const { lido, compostas } = await this.daLoja(tenantId, loja, mes, await lerAjustes(this.db, tenantId));
    const h = mandado ? (await historicoDe(this.db, tenantId, [guardado!.id])).get(guardado!.id)! : null;
    const pediu = guardado && !mandado ? pedidoDePe(await ultimosPedidos(this.db, tenantId, guardado.id), loja.id, compostas.flatMap((c) => c.faltas)) : null;
    const antesDeIr = faixaAntesDeMandar(compostas, lido.recorte, true);
    const mudou = h ? this.oQueOGerenteVe(h, loja) : [];
    const { linhas: partes, contagens } = filtrarPartes(compostas.map((c) => (h ? this.depois(c, h, loja, mudou) : antes(c, []))), { ...filtros, lado: null });
    return {
      quem: 'gerente', mes, nome: mesComAno(mes), situacao: mandado ? 'mandado' : compostas.some((c) => c.faltas.length) ? 'falta' : 'pronto', topo: loja.nome, lidoEm: lido.lidoEm.toISOString(),
      faixas: h
        ? faixasDoMandado({ mes, hoje: hojeISO(), mandadoEm: guardado!.mandadoEm!, quem: [], mudou, gerente: true })
        : [pediu ? { ...antesDeIr, texto: `O presidente pediu em ${diaEscrito(dataNoFuso(pediu), hojeISO())}.` } : antesDeIr],
      partes, contagens, mudou,
    };
  }

  private daLoja(tenantId: string, loja: Loja, mes: string, ajustes: AjustesGravados, partes = partesDoMes(mes, ajustes)): Promise<AoVivo> {
    return this.aoVivo({ tenantId, mes, loja: loja.id, valores: false, partes: partes.filter((p) => PARTE[p].gerente) });
  }
  /** Das partes que ele vê, só as linhas da loja dele. */
  private oQueOGerenteVe(h: Historico, loja: Loja): MudancaNaTela[] {
    return aMandar(h, loja.id).filter((m) => PARTE[m.parte].gerente).map((m) => mudancaNaTela(m, false));
  }
  private depois(c: Composta, h: Historico, loja: Loja, mudou: readonly MudancaNaTela[]): ParteNaLista {
    const situacao = situacaoDaParte({ ligada: c.ligada, faltas: c.faltas.length, ...noEnvio(c.id, h, loja.id) });
    return naLista(c.id, c.vai, situacao, situacao === 'mudou' ? oQueMudouNaParte(mudou.filter((m) => m.parte === c.id)) : situacao === 'falta' ? porque(c.faltas) : null, []);
  }

  // ─── A gaveta de uma parte ─────────────────────────────────────────────────────────────────────────────────────────────

  async parte(u: AuthUser, unidade: string | null, mesPedido: string, parte: string): Promise<ParteNaTela> {
    exigirDisponivel();
    exigirQuemVe(u);
    const { tenantId } = u;
    const loja = ehPresidente(u) ? null : await this.lojaDoGerente(u, unidade);
    if (!ehParte(parte) || (loja && !PARTE[parte].gerente)) throw semEstaParte();
    const { mes, guardado } = await this.oMes(tenantId, mesPedido);
    const h = guardado?.mandadoEm ? (await historicoDe(this.db, tenantId, [guardado.id])).get(guardado.id)! : null;
    const quem = h ? quemRecebeu(h) : [];
    const mudou = (!h ? [] : loja ? this.oQueOGerenteVe(h, loja) : aMandar(h).map((m) => mudancaNaTela(m, true))).filter((m) => m.parte === parte);

    // O que foi mandado se mostra como foi. Ao gerente, sempre o de agora: o retrato guarda valores.
    const c = h && !loja ? await this.doRetrato(tenantId, guardado!.id, parte) : await this.deAgora(tenantId, loja, mes, parte);
    if (!c) throw semEstaParte();
    const situacao = situacaoDaParte({ ligada: c.ligada, faltas: c.faltas.length, ...(h ? noEnvio(parte, h, loja?.id) : { mandada: false, recebida: false, mudou: false }) });
    const para = loja ? [] : h ? quem.filter((q) => q.recebeu.includes(parte)) : (await this.pessoas.lista(tenantId)).filter((p) => cuidaDe(p.cuida, parte));
    return {
      id: parte, nome: PARTE[parte].nome, sub: [mesComAno(mes), ...(loja ? [loja.nome] : para.length ? [paraQuemE(para)] : [])].join(' · '), situacao, rotulo: ROTULO[situacao].linha,
      topo: topoDaParte({ parte, situacao, mandado: !!h, faltas: c.faltas, naoLigada: c.ligada ? null : c.vai[1], quem, mudou, hoje: hojeISO(), gerente: !!loja }),
      mudou, secoes: c.secoes, faltas: c.faltas.map(({ texto, onde }) => ({ texto, onde })), arquivos: c.arquivos.map(({ nome, detalhe }) => ({ nome, detalhe })), acao: c.acao,
    };
  }

  private async deAgora(tenantId: string, loja: Loja | null, mes: string, parte: ParteId): Promise<Composta | null> {
    const ajustes = await lerAjustes(this.db, tenantId);
    if (!partesDoMes(mes, ajustes).includes(parte)) return null;
    const { compostas } = loja ? await this.daLoja(tenantId, loja, mes, ajustes, [parte]) : await this.aoVivo({ tenantId, mes, partes: [parte] });
    return compostas[0] ?? null;
  }
  /** Do que já foi não se corrige nada por aqui: o botão de resolver sai, menos o de ver as vendas sem nota. */
  private async doRetrato(tenantId: string, mesId: string, parte: ParteId): Promise<Pick<Composta, 'ligada' | 'vai' | 'faltas' | 'secoes' | 'arquivos' | 'acao'> | null> {
    const [r] = await lerConteudos(this.db, tenantId, mesId, [parte]);
    return r ? { ...r.conteudo, ligada: r.ligada, vai: r.vai, arquivos: await lerArquivos(this.db, tenantId, mesId, [parte]), acao: parte === 'emitidas' ? r.conteudo.acao : null } : null;
  }

  // ─── As vendas sem nota (PC-7) ─────────────────────────────────────────────────────────────────────────────────────────

  async semNota(u: AuthUser, mesPedido: string, consulta: unknown): Promise<SemNotaNaTela> {
    exigirDisponivel();
    exigirPresidente(u);
    const pagina = Number(lerPelaPorta(PaginaDto, consulta ?? {}).pagina ?? 1);
    const { mes, guardado } = await this.oMes(u.tenantId, mesPedido);
    const [foi] = guardado?.mandadoEm ? await lerConteudos(this.db, u.tenantId, guardado.id, ['emitidas']) : [];
    const lidas = !foi ? await this.asSemNota(u.tenantId, mes) : foi.ligada ? { grupos: foi.conteudo.semNota, vendas: null } : null;
    if (!lidas) throw naoAchei('A emissão de notas não está ligada, e não há venda sem nota para mostrar.', 'PARTE_NAO_ENCONTRADA');
    const [n, centavos] = [lidas.grupos.reduce((s, g) => s + g.vendas, 0), lidas.grupos.reduce((s, g) => s + g.centavos, 0)];
    return {
      mes, titulo: n ? `${quantos(n, 'venda', 'vendas')} sem nota` : 'Nenhuma venda sem nota', grupos: lidas.grupos, onde: EM_NOTAS, pagina, paginas: Math.max(Math.ceil((lidas.vendas?.length ?? 0) / VENDAS_POR_PAGINA), 1),
      topo: n
        ? { tom: 'aviso', titulo: `${emReais(centavos)} sem nota`, texto: `${foi ? 'Foi' : 'Vai'} no pacote do jeito que está, numa folha à parte.` }
        : { tom: 'ok', titulo: 'Toda venda do mês tem nota', texto: null },
      vendas: lidas.vendas?.slice((pagina - 1) * VENDAS_POR_PAGINA, pagina * VENDAS_POR_PAGINA)
        .map((v) => ({ loja: v.loja.nome, em: v.em.toISOString(), canal: v.canal, centavos: v.centavos, motivo: v.motivo, nota: v.nota })) ?? null,
    };
  }
  private async asSemNota(tenantId: string, mes: string): ReturnType<PacoteFontesService['semNota']> {
    const recorte = await this.fontes.recorte({ tenantId, mes, hoje: hojeISO(), loja: null });
    return recorte && this.fontes.semNota(recorte);
  }
}

const semEstaParte = () => naoAchei('Esta parte não está no pacote deste mês.', 'PARTE_NAO_ENCONTRADA');
const soQuem = ({ id, nome, cuida }: ParaQuem): ParaQuem => ({ id, nome, cuida });
const topoDaEmpresa = (i: Inicio): string => [i.empresa, ...(i.lojas > 1 ? ['todas as lojas'] : [])].join(' · ');
const naLista = (id: ParteId, vai: readonly string[], situacao: Situacao, porQue: string | null, para: ParaQuem[]): ParteNaLista =>
  ({ id, nome: PARTE[id].nome, vai, situacao, rotulo: ROTULO[situacao].linha, porque: porQue, para });
/** Uma parte do mês que ainda não foi. */
const antes = (c: Composta, para: readonly ParaQuem[]): ParteNaLista =>
  naLista(c.id, c.vai, situacaoDaParte({ ligada: c.ligada, faltas: c.faltas.length, mandada: false, recebida: false, mudou: false }), porque(c.faltas), para.map(soQuem));
/** "para Rita, fiscal"; com mais de uma pessoa, só os nomes. */
function paraQuemE(L: readonly ParaQuem[]): string {
  const chamar = comoChamarCada(L);
  return `para ${nomes(L.map((p) => chamar(p.id)), 5)}${L.length === 1 ? `, ${O_QUE_CUIDA[L[0].cuida]}` : ''}`;
}
