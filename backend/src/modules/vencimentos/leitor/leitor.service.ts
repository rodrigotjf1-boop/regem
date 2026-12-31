import { ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuthUser } from '../../../auth/auth-user';
import { idDoAutor, nomeDoAutor } from '../../../common/autor-da-acao';
import { dataNoFuso, hojeISO, somarDias } from '../../../common/data';
import { feriadosDaLoja } from '../../../common/dia-util';
import { exigirBooleano } from '../../../common/exigir';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { aFichaMudou, diaSeguroDoAuto } from '../../fiscalizacao/alinhar';
import type { MimeDoPapel } from '../arquivo-do-papel';
import { FRASES_DA_LEITURA } from '../leitura-do-papel';
import { VencimentoLeituraService } from '../vencimento-leitura.service';
import { LIMITE_DO_PAPEL, TIPOS_DE_PAPEL, TIPOS_DO_LEITOR, dataNaTela, diaSeguro, ehReservada, tipoDePapel } from '../vencimentos.regras';
import {
  CAMPOS_DO_PAPEL,
  VencimentosService,
  arquivoConferido,
  dataOpcional,
  erro,
  folgaOpcional,
  idOpcional,
  linhas,
  paraATela,
  soOsCampos,
  sqlQuemVe,
  textoOpcional,
  type ArquivoEnviado,
  type JuntoComOPapel,
  type Loja,
  type PapelLidoNaTela,
} from '../vencimentos.service';
import { oQueVale, semAPaginaDoAditivo, soDoAditivo, type OQueVale, type PapelDoConjunto } from './aditivo';
import { contaDoMesQueJaTem, type ContaDoMes } from './conta-do-mes';
import { LINHA_DO_SUSPEITO, linhasDaGaveta, oQueCadaUmPede, quemConferiu, type Conferida, type LinhaDaGaveta } from './conferidas';
import { ajustesDoLeitor, gravarAjustes, lerMudancaDosAjustes } from './ajustes-do-leitor';
import { aoGuardar, contaAConferir, naLoja, numeroEOrgao, type ContaAConferir } from './ao-guardar';
import { CaixaDoPresidenteService, type MandadoLido, type PapelMandado, type QuemMandaPelaConversa } from './caixa.service';
import { FOLGA_DA_JANELA, consumoDaConta, dataQueVale, datasDoPapel, type DataDoPapel } from './contas';
import { semDadoDePessoa } from './dado-de-pessoa';
import { encerramentoNaTela, sqlEncerramento, type EncerramentoNaTela } from './encerramento';
import { VERSAO_DA_FICHA, catalogoDoTipo, type CampoLido, type Pergunta } from './ficha';
import { lerFichaRecebida, type FichaNaTela, type FichaRecebida } from './ficha-recebida';
import { lerEmPassos, medirOPapel, quePapelE, type LeituraEmPassos } from './leitura-em-passos';
import {
  FRASES_DO_LEITOR,
  LIMITE_DE_PAGINAS,
  OPCOES_DO_ALUGUEL,
  OPCOES_DO_CONSUMO,
  OPCOES_DO_PRECO,
  OPCOES_DO_SEGURO,
  aceitaAditivo,
  cercaDe,
  consumoDoTipo,
  familiaDoTipo,
  leitorLigado,
  paginasEscolhidas,
  precoDaLeitura,
  type AjustesDoLeitor,
  type Familia,
} from './leitor.regras';
import { situacaoComLeitura } from './leitor.sql';
import { oQueALojaTem } from './o-que-a-loja-tem';
import { paraConferir, type ParaConferir } from './para-conferir';
import { fotosEmPdf } from './pdf-minimo';
import { selar } from './selo';
import { textoParaMandar, type TextoParaMandar } from './texto-para-mandar';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (fase LD1; protótipo `mockups/regem-leitor-de-documentos.html`, LD-1 a LD-13; mig 617, só NUVEM). A porta
// de "Guardar um papel" com o leitor ligado: ler, conferir, guardar, reler o papel que já estava aqui e a caixa do presidente.
//
// O caminho é sempre o mesmo, e a ordem importa:
//   1. a leitura PROPÕE (nada é gravado; o arquivo só passa pela memória);
//   2. a pessoa confere, muda o que quiser e manda a ficha de volta;
//   3. as datas, as contas, o que conferir e o que acontece ao guardar saem de novo daqui, por código (`montar`) — o que a tela
//      mostrou é o que se grava, e nada do que ela calculou é aceito;
//   4. o papel, a ficha e as datas entram juntos, na transação do `VencimentosService` (V118).
//
// O papel é dado, nunca ordem: nenhum texto dele escolhe um caminho aqui. Quem vê o quê continua sendo a régua do VD-2, na
// consulta do `VencimentosService`; o papel reservado que o gerente recebe vai para a caixa do presidente (LD-5).

const CAMPOS_DE_LER = ['unidadeId', 'tipo', 'paginas', 'confirmo', 'aditivoDe'];
const CAMPOS_DE_RELER = ['paginas', 'confirmo'];
const CAMPOS_DA_CONTA = ['unidadeId', 'tipo', 'papelId', 'ficha', 'folgaDias', 'venceEm', 'sha256', 'aditivoDe'];
const CAMPOS_DE_GUARDAR = [...CAMPOS_DO_PAPEL, 'ficha', 'mandadoId', 'renovaDe', 'aditivoDe', 'suspeito', 'trocarConta'];
/** Na renovação, o resto vem do papel anterior. */
const CAMPOS_DE_RENOVAR = ['unidadeId', 'tipo', 'numero', 'orgao', 'venceEm', 'folgaDias', 'ficha', 'mandadoId', 'renovaDe', 'trocarConta'];
const CAMPOS_DA_FICHA = ['sha256', 'versaoLida', 'ficha', 'folgaDias', 'venceEm', 'suspeito', 'trocarConta'];

const NAO_PAGUE = 'Não pague por este papel ainda';
const PIX_DE_PESSOA = 'pede um Pix para uma pessoa. Órgão público cobra por guia.';

/** O arquivo como a tela precisa saber dele: quantas páginas tem, quais foram lidas (`null` = todas) e o resumo dele. */
export interface ArquivoNaTela {
  paginas: number;
  lidas: number[] | null;
  sha256: string;
}

/** O que sai de uma ficha: o que a tela mostra e o que o "Guardar" grava. */
export interface LeituraNaTela {
  familia: Familia | null;
  /** `null` nos papéis que não têm campos próprios. */
  ficha: FichaNaTela | null;
  datas: DataDoPapel[];
  ultimoDiaSeguro: string | null;
  folgaDias: number;
  conferir: ParaConferir[];
  aoGuardar: string[];
  contaAConferir: ContaAConferir | null;
  /** O mês desta conta já está no histórico, por outro papel: a tela pergunta antes de trocar. */
  contaDoMes: ContaDoMes | null;
  /** O texto para copiar e mandar ao advogado, ao corretor… */
  mandar: TextoParaMandar | null;
}

export type LeituraDaTela =
  | (Extract<PapelLidoNaTela, { situacao: 'lido' }> & { leitura: LeituraNaTela; arquivo: ArquivoNaTela })
  | Extract<PapelLidoNaTela, { situacao: 'lido' }>
  | { situacao: 'preco'; frase: string; paginas: number; aLer: number; centavos: number; preco: string; ateQuantas: number; podeLer: boolean; limiteDePaginas: number }
  | { situacao: 'ja_guardado'; frase: string; papel: { id: string; tipo: string; nome: string; guardadoEm: string; aceitaAditivo: boolean } }
  | { situacao: 'mandado'; frase: string; repetido: boolean; aviso: string | null }
  | { situacao: 'suspeito'; tipo: string; numero: string | null; orgao: string | null; titulo: string; linhas: string[]; arquivo: ArquivoNaTela }
  | Exclude<PapelLidoNaTela, { situacao: 'lido' }>;

interface OArquivo {
  bytes: Buffer;
  mime: MimeDoPapel;
  nome: string;
  hash: string;
}
/** A ficha antes de virar tela: a que a leitura deu, a que a pessoa mandou ou a que está guardada. */
interface FichaCrua {
  campos: CampoLido[];
  perguntas: Pergunta[];
  mandaFazer: boolean;
  paginasLidas: number[] | null;
}
/** A ficha como está no banco, com as datas dela. */
export interface FichaGuardada extends FichaCrua {
  suspeito: boolean;
  datas: DataDoPapel[];
}
/** Um papel do conjunto (o contrato e os aditivos dele), com o que a gaveta e a gravação precisam saber. */
export type PapelLidoDoConjunto = FichaGuardada & {
  id: string;
  nome: string;
  venceEm: string | null;
  folgaDias: number;
  pedePor: string[];
  temFicha: boolean;
  conferidas: Conferida[];
  /** O auto com a defesa entregue ou a multa paga. */
  encerrado: EncerramentoNaTela | null;
  /** Já foi renovado: é história. */
  renovado: boolean;
  paginas: number | null;
  sha256: string | null;
  versaoLida: string;
};
/** O papel que o aditivo completa, com os aditivos que vieram antes deste e a folga que a loja escolheu para ele. */
interface ContratoDoAditivo {
  id: string;
  tipo: string;
  nome: string;
  conjunto: PapelLidoDoConjunto[];
  folga: number | null;
}
/** Quem manda e por onde: a conversa do Mister usa este mesmo serviço. */
type QuemManda = QuemMandaPelaConversa & { porOnde?: string };
/** Acima disto, a leitura geral da conversa não abre o arquivo: quem sabe que papel é, é o leitor. */
const GRANDE_PARA_A_CONVERSA = 5 * 1024 * 1024;
/** O contrato e os 50 aditivos mais novos. */
const MAX_DO_CONJUNTO = 51;
interface ComoMontar {
  ajustes: AjustesDoLeitor;
  /** O resumo do arquivo que a leitura viu: sem ele, nenhum campo é selado. */
  sha256: string | null;
  /** Quantos dias antes, quando a pessoa (ou a loja, antes) escolheu. */
  folgaDita: number | null;
  /** A data que veio à parte dos campos, e de onde ela saiu. */
  dataDita?: { dia: string; conta: string } | null;
  /** A data que o papel guardado já tem: fica quando os campos não dão nenhuma (V16). */
  dataDoPapel?: string | null;
  /** O selo que veio com o campo mudado: volta à tela, e desfazer a mudança devolve o "lido no papel". */
  selosVelhos?: ReadonlyMap<string, string>;
  /** O contrato que este papel completa. */
  contrato?: ContratoDoAditivo | null;
  /** O papel já guardado de quem é esta ficha: a conta dele no histórico não é "outra". */
  papelId?: string | null;
}
interface ComoLer {
  tipo: string | null;
  paginas: unknown;
  confirmo: unknown;
  ajustes: AjustesDoLeitor;
  abreReservado: boolean;
  /** O papel guardado que se lê agora. */
  papel?: { id: string; folgaDita: number | null; venceEm: string | null };
  /** O contrato que o papel lido completa. */
  contrato?: ContratoDoAditivo | null;
}

const limpo = (v: string | null, max: number): string | null => (v ? semDadoDePessoa(v).slice(0, max).trim() || null : null);
const veio = (v: unknown): boolean => v !== undefined && v !== null && v !== '';
const porDia = (a: DataDoPapel, b: DataDoPapel): number => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0);

function fraseDoPreco(total: number, aLer: number, ateQuantas: number): string {
  const tem = total === 1 ? 'Este papel tem uma página.' : `Este PDF tem ${total} páginas.`;
  if (aLer > LIMITE_DE_PAGINAS) return `${tem} A leitura vai até ${LIMITE_DE_PAGINAS}: escolha as páginas que importam.`;
  const ler = aLer === total ? 'Ler' : aLer === 1 ? 'Ler a página escolhida' : `Ler as ${aLer} escolhidas`;
  return `${tem} ${ler} custa ${cercaDe(precoDaLeitura(aLer))} da IA da empresa, uma vez só.${ateQuantas > 0 ? ` Até ${ateQuantas} páginas, eu leio direto.` : ''}`;
}

/** Muda quando a ficha, a data ou a folga do papel mudam: a tela devolve a que leu, e a gravação confere. */
const VERSAO_LIDA = sql.raw(
  `coalesce(to_char(f.atualizado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '-') || '/' || coalesce(p.vence_em::text, '-') || '/' || p.folga_dias::text`,
);
interface VersaoDoPapel {
  sha256: string | null;
  versaoLida: string;
}

@Injectable()
export class LeitorService {
  private readonly log = new Logger('Leitor');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vencimentos: VencimentosService,
    private readonly caixa: CaixaDoPresidenteService,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly leitura?: VencimentoLeituraService,
  ) {}

  /** As rotas do leitor só existem com ele ligado; o resto de Vencimentos não depende disto. */
  exigirLigado(): void {
    if (!leitorLigado()) throw new ConflictException({ message: FRASES_DO_LEITOR.desligado, code: 'LEITOR_DESLIGADO' });
  }

  private soPresidente(user: AuthUser, oque: string): void {
    if (user.categoria !== 'presidente') throw new ForbiddenException({ message: `${oque} é do presidente e do C&O.`, code: 'VENCIMENTO_SO_PRESIDENTE' });
  }

  private exigirArquivo(arquivo?: ArquivoEnviado): OArquivo {
    if (!arquivo?.buffer?.length) throw erro('Escolha a foto ou o PDF do papel.', 'VENCIMENTO_SEM_ARQUIVO');
    return arquivoConferido(arquivo);
  }

  /** O tipo que a pessoa disse. Nenhum = `null`; o que não existe é 400. */
  private tipoDito(v: unknown): string | null {
    if (!veio(v)) return null;
    const t = tipoDePapel(v);
    if (!t) throw erro('Escolha que papel é.', 'VENCIMENTO_TIPO_INVALIDO');
    return t.tipo;
  }

  /** O tipo de uma ficha: tem de ter campos próprios e ser um papel que esta pessoa abre. */
  private tipoComFicha(user: AuthUser, v: unknown): string {
    const tipo = this.tipoDito(v);
    if (!tipo) throw erro('Escolha que papel é.', 'VENCIMENTO_TIPO_INVALIDO');
    if (user.categoria !== 'presidente' && ehReservada(tipoDePapel(tipo)?.categoria))
      throw new ForbiddenException({ message: 'Contrato, seguro, auto de infração e papel de sócio são só do presidente e do C&O.', code: 'VENCIMENTO_SO_PRESIDENTE' });
    if (!familiaDoTipo(tipo)) throw erro('Este papel não tem campos próprios: guarde com o tipo, o número e a data.', 'LEITOR_SEM_FICHA');
    return tipo;
  }

  // ───────────────────────────── os ajustes ─────────────────────────────

  async ajustes(user: AuthUser) {
    this.exigirLigado();
    this.soPresidente(user, 'A tela de ajustes da leitura');
    return {
      ajustes: await ajustesDoLeitor(this.db, user.tenantId),
      opcoes: { precoAcima: OPCOES_DO_PRECO, avisoAluguelMeses: OPCOES_DO_ALUGUEL, avisoSeguroDias: OPCOES_DO_SEGURO, consumoAcima: [...OPCOES_DO_CONSUMO, null] },
      limites: { paginas: LIMITE_DE_PAGINAS, bytes: LIMITE_DO_PAPEL },
    };
  }

  async mudarAjustes(user: AuthUser, dtoCru: any) {
    this.exigirLigado();
    this.soPresidente(user, 'A tela de ajustes da leitura');
    const pedido = lerMudancaDosAjustes(dtoCru);
    if (Object.keys(pedido).length) {
      const antes: Record<string, unknown> = { ...(await ajustesDoLeitor(this.db, user.tenantId)) };
      await gravarAjustes(this.db, user, pedido);
      // Na auditoria, só o que mudou de verdade: salvar o mesmo valor não é mudança.
      const mudou = Object.fromEntries(Object.entries(pedido).filter(([campo, valor]) => antes[campo] !== valor));
      if (!Object.keys(mudou).length) return this.ajustes(user);
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: null,
        atorId: idDoAutor(user),
        atorPerfil: user.categoria,
        tipo: 'gestao',
        acao: 'vencimento.leitura.ajustes',
        entidadeTipo: 'vencimento_leitura_ajuste',
        entidadeId: user.tenantId,
        detalhe: { ...mudou },
        origem: 'web',
      });
    }
    return this.ajustes(user);
  }

  // ───────────────────────────── a conta: o que sai de uma ficha ─────────────────────────────

  /** Os feriados que a loja marcou, só quando o papel conta em dias úteis. */
  private async feriados(user: AuthUser, loja: Loja, campos: readonly CampoLido[]): Promise<string[]> {
    const partes = (chave: string): Record<string, any> => campos.find((c) => c.chave === chave)?.partes ?? {};
    const desde = partes('ciencia').dia;
    const quantos = [partes('prazo'), partes('desc')].filter((p) => p.unidade === 'dias_uteis' && typeof p.quantos === 'number').map((p) => p.quantos as number);
    if (typeof desde !== 'string' || !quantos.length) return [];
    return feriadosDaLoja(this.db, user.tenantId, loja.id, desde, somarDias(desde, Math.max(...quantos) * 2 + 60));
  }

  /** "Para conferir" do papel `i` do conjunto (0 = o contrato, com o que os aditivos mudaram). O suspeito tem uma linha só: ele não tem ficha. */
  private async oQueConferir(user: AuthUser, loja: Loja, tipo: string, conjunto: readonly PapelLidoDoConjunto[], i: number, ajustes: AjustesDoLeitor): Promise<ParaConferir[]> {
    const este = conjunto[i];
    if (este.encerrado || conjunto[0].renovado) return [];
    if (este.suspeito) return [LINHA_DO_SUSPEITO];
    if (i) return this.conferirOAditivo(user, loja, tipo, conjunto.slice(0, i), este, este.datas, ajustes);
    const vale = oQueVale(tipo, conjunto);
    return this.conferirAgora(user, loja, tipo, { ...este, campos: semAPaginaDoAditivo(vale), perguntas: vale.perguntas }, vale.datas, ajustes, [...vale.de.keys()]);
  }

  /**
   * As linhas de "Para conferir" na gaveta do papel `i`, cada uma com quem já a conferiu: as da regra fixa, as perguntas sem
   * resposta e a data que falta. É daqui que saem a gaveta, o "Já conferi" e a consulta do Mister. O auto encerrado e o papel
   * renovado não têm mais o que conferir.
   */
  async linhasDaGavetaDe(user: AuthUser, loja: Loja, tipo: string, conjunto: readonly PapelLidoDoConjunto[], i: number, ajustes: AjustesDoLeitor): Promise<Array<{ linha: LinhaDaGaveta; quem: Conferida | null }>> {
    const este = conjunto[i];
    if (!este.temFicha || este.encerrado || conjunto[0].renovado) return [];
    const vale = i ? null : oQueVale(tipo, conjunto);
    return linhasDaGaveta(await this.oQueConferir(user, loja, tipo, conjunto, i, ajustes), este.suspeito ? [] : (vale?.perguntas ?? este.perguntas), !!vale && !este.suspeito && !vale.venceEm).map((linha) => ({
      linha,
      quem: quemConferiu(linha, conjunto, i),
    }));
  }

  /** No aditivo, olha-se o contrato já com o que ele muda, e só aparece o que sai dos campos dele. */
  private async conferirOAditivo(user: AuthUser, loja: Loja, tipo: string, antes: readonly PapelDoConjunto[], f: FichaCrua, datas: readonly DataDoPapel[], ajustes: AjustesDoLeitor): Promise<ParaConferir[]> {
    const este: PapelDoConjunto = { id: '', nome: '', venceEm: datas.find((d) => d.decide)?.dia ?? null, folgaDias: 0, campos: f.campos, perguntas: f.perguntas, pedePor: [], datas };
    const vale = oQueVale(tipo, [...antes, este]);
    const dele = f.campos.map((c) => c.chave);
    return soDoAditivo(await this.conferirAgora(user, loja, tipo, { ...f, campos: vale.campos }, vale.datas, ajustes, dele), dele);
  }

  /** As linhas de "Para conferir" com o dia e o cadastro de agora: não ficam guardadas, saem a cada abertura. */
  private async conferirAgora(user: AuthUser, loja: Loja, tipo: string, f: FichaCrua, datas: readonly DataDoPapel[], ajustes: AjustesDoLeitor, doAditivo: readonly string[] = []): Promise<ParaConferir[]> {
    const tem = await oQueALojaTem(this.db, {
      tenantId: user.tenantId,
      unidadeId: loja.id,
      tipo,
      consumo: consumoDaConta(tipo, f.campos),
      // O que vem do cadastro do Regem segue "Ver valores em R$"; o que está no papel segue quem abre o papel.
      verValores: user.categoria === 'presidente' || !!user.permissoes?.ver_financeiro,
      acimaDe: ajustes.consumoAcima,
      quemVe: sqlQuemVe(user),
    });
    return paraConferir({
      tipo,
      campos: f.campos,
      perguntas: f.perguntas.map((p) => p.chave),
      doAditivo,
      datas,
      hoje: loja.hoje,
      loja: { ...tem, mandaFazer: f.mandaFazer, soEstasPaginas: f.paginasLidas },
    });
  }

  /**
   * As datas, o que conferir e o que acontece ao guardar, da ficha. Roda na leitura, a cada campo que a pessoa muda e de novo
   * no "Guardar": as três vezes pela mesma conta (V74). Tudo é lido aqui, antes de qualquer transação (V136).
   */
  private async montar(user: AuthUser, loja: Loja, tipo: string, f: FichaCrua, c: ComoMontar): Promise<LeituraNaTela> {
    const familia = familiaDoTipo(tipo);
    const { regra } = (await this.vencimentos.regrasDasLojas(user, [loja])).de(loja, tipo);
    const folgaSugerida = regra?.folga ?? tipoDePapel(tipo)?.folga ?? 0;
    const datas = familia
      ? datasDoPapel({ tipo, campos: f.campos, hoje: loja.hoje, folgaDita: c.folgaDita, folgaSugerida, feriadosDaLoja: await this.feriados(user, loja, f.campos) })
      : [];
    const dosCampos = datas.find((d) => d.decide);
    if (dosCampos && c.dataDita && c.dataDita.dia !== dosCampos.dia)
      throw erro(`A data do papel sai dos campos: ${dataNaTela(dosCampos.dia)}. Mude o campo, não a data.`, 'LEITOR_DATA_DIVERGENTE');
    const solta = c.dataDita ?? (c.dataDoPapel ? { dia: c.dataDoPapel, conta: 'A data que já estava no papel' } : null);
    if (!dosCampos && solta) {
      const folgaDias = c.folgaDita ?? folgaSugerida;
      datas.push({ chave: 'vencimento', nome: 'Vencimento', dia: solta.dia, conta: solta.conta, folgaDias, diaSeguro: diaSeguro(solta.dia, folgaDias), decide: true });
      datas.sort(porDia);
    }
    const decide = datas.find((d) => d.decide);
    // O auto, com a Fiscalização ligada: o dia seguro é o da conta de lá, o mesmo que vale depois de guardar.
    if (decide && tipo === 'auto_infracao') {
      const chegou = f.campos.find((x) => x.chave === 'ciencia')?.partes?.dia;
      Object.assign(decide, await diaSeguroDoAuto(this.db, user.tenantId, loja.id, { ultimoDia: decide.dia, chegou: typeof chegou === 'string' ? chegou : null, papelId: c.papelId ?? null }));
    }
    const { sha256 } = c;
    const conferir = c.contrato ? await this.conferirOAditivo(user, loja, tipo, c.contrato.conjunto, f, datas, c.ajustes) : await this.conferirAgora(user, loja, tipo, f, datas, c.ajustes);
    return {
      familia,
      ficha: familia
        ? {
            versao: VERSAO_DA_FICHA,
            campos: f.campos.map((x) => ({ ...x, selo: x.origem === 'papel' && sha256 ? selar({ tenantId: user.tenantId, sha256, tipo }, x) : (c.selosVelhos?.get(x.chave) ?? null) })),
            perguntas: f.perguntas,
            mandaFazer: f.mandaFazer,
            paginasLidas: f.paginasLidas,
          }
        : null,
      datas,
      ultimoDiaSeguro: decide?.diaSeguro ?? null,
      folgaDias: decide?.folgaDias ?? c.folgaDita ?? folgaSugerida,
      conferir,
      aoGuardar: aoGuardar({ tipo, campos: f.campos, datas, hoje: loja.hoje, loja: loja.nome, aditivoDe: c.contrato?.nome ?? null, ajustes: c.ajustes }),
      contaAConferir: contaAConferir({ tipo, campos: f.campos, hoje: loja.hoje }),
      contaDoMes: await contaDoMesQueJaTem(this.db, { tenantId: user.tenantId, unidadeId: loja.id, consumo: consumoDaConta(tipo, f.campos), papelId: c.papelId ?? null, quemVe: sqlQuemVe(user) }),
      mandar: c.contrato ? null : textoParaMandar({ tipo, loja: loja.nome, campos: f.campos, datas, conferir }),
    };
  }

  private montarARecebida(user: AuthUser, loja: Loja, tipo: string, f: FichaRecebida, c: Omit<ComoMontar, 'selosVelhos'>): Promise<LeituraNaTela> {
    return this.montar(user, loja, tipo, f, { ...c, selosVelhos: new Map(f.mudados.map((m) => [m.chave, m.selo])) });
  }

  /**
   * "As datas que saem daqui", de novo, com os campos que a pessoa preencheu ou mudou. Não usa a IA nem grava: é a mesma conta
   * do "Guardar". Com `papelId`, a do papel já guardado (a loja, o tipo, a folga e a data dele).
   */
  async conta(user: AuthUser, unidade: string | null, dtoCru: any): Promise<LeituraNaTela> {
    this.exigirLigado();
    const d = soOsCampos(dtoCru, CAMPOS_DA_CONTA);
    const folgaDita = folgaOpcional(d.folgaDias);
    const dia = dataOpcional(d.venceEm, 'Vence em');
    const dataDita = dia ? { dia, conta: 'Data escolhida por uma pessoa' } : null;
    const papelId = idOpcional(d.papelId, 'Papel');
    const ajustes = await ajustesDoLeitor(this.db, user.tenantId);
    if (papelId) {
      if (veio(d.unidadeId) || veio(d.tipo) || veio(d.sha256) || veio(d.aditivoDe)) throw erro('A loja, o tipo e o arquivo são os do papel: mande só o papel.', 'VENCIMENTO_INVALIDO');
      const p = await this.papelQueSeLe(user, unidade, papelId);
      const { sha256 } = await this.versaoDe(this.db, user, p.id);
      return this.montarARecebida(user, p.loja, p.tipo, lerFichaRecebida(d.ficha, { tenantId: user.tenantId, sha256, tipo: p.tipo }, p.loja.hoje), {
        ajustes,
        sha256,
        folgaDita: folgaDita ?? (await this.folgaDaLoja(user, p)),
        dataDita,
        dataDoPapel: p.venceEm,
        contrato: await this.contratoDe(user, p),
        papelId: p.id,
      });
    }
    const loja = await this.vencimentos.lojaDaEscrita(user, unidade, idOpcional(d.unidadeId, 'Loja'));
    const pai = await this.paiDoAditivo(user, unidade, loja, d.aditivoDe, d.tipo);
    const tipo = this.tipoComFicha(user, pai?.tipo ?? d.tipo);
    if (veio(d.sha256) && !/^[0-9a-f]{64}$/.test(String(d.sha256))) throw erro('O arquivo lido: mande como veio da leitura.', 'VENCIMENTO_INVALIDO');
    const sha256 = veio(d.sha256) ? String(d.sha256) : null;
    return this.montarARecebida(user, loja, tipo, lerFichaRecebida(d.ficha, { tenantId: user.tenantId, sha256, tipo }, loja.hoje), { ajustes, sha256, folgaDita: folgaDita ?? pai?.folga ?? null, dataDita, contrato: pai });
  }

  // ───────────────────────────── ler ─────────────────────────────

  /**
   * "Guardar um papel", a leitura. O que não gasta vem antes do que gasta: a loja, o arquivo, o papel de saúde pelo título, o
   * mesmo arquivo que já está aqui, o preço. Nada é gravado, a não ser o papel reservado do gerente, que vai para a caixa.
   */
  async ler(user: AuthUser, unidade: string | null, dtoCru: any, arquivo?: ArquivoEnviado): Promise<LeituraDaTela> {
    this.exigirLigado();
    const d = soOsCampos(dtoCru, CAMPOS_DE_LER);
    const loja = await this.vencimentos.lojaDaEscrita(user, unidade, idOpcional(d.unidadeId, 'Loja'));
    const arq = this.exigirArquivo(arquivo);
    const pai = await this.paiDoAditivo(user, unidade, loja, d.aditivoDe, d.tipo);
    const tipo = pai?.tipo ?? this.tipoDito(d.tipo);
    if (tipo === 'saude') return { situacao: 'saude' };
    const ajustes = await ajustesDoLeitor(this.db, user.tenantId);
    const presidente = user.categoria === 'presidente';
    if (!presidente) {
      if (await this.caixa.jaMandado(user, loja.id, arq.hash)) return { situacao: 'mandado', frase: FRASES_DO_LEITOR.jaMandado, repetido: true, aviso: null };
      if (!ajustes.gerenteManda && ehReservada(tipoDePapel(tipo)?.categoria)) return { situacao: 'so_presidente', motivo: FRASES_DO_LEITOR.gerenteNaoManda };
    }
    return (await this.jaGuardado(user, loja, arq, tipo, pai?.id)) ?? this.lerArquivo(user, loja, arq, { tipo, paginas: d.paginas, confirmo: d.confirmo, ajustes, abreReservado: presidente, contrato: pai });
  }

  /**
   * O PDF comprido (ou pesado) que chega pela conversa: que papel é ele, pelas duas primeiras páginas, antes de mostrar o preço de ler
   * por inteiro. `null` = segue o caminho de sempre: a foto, o PDF curto, a conta de luz, água ou gás, o que não parece papel da loja
   * e a leitura que não sairia agora.
   */
  async antesDoPreco(user: AuthUser, arquivo: ArquivoEnviado): Promise<{ situacao: 'saude' } | { situacao: 'papel'; tipo: string; paginas: number } | null> {
    this.exigirLigado();
    const { leitura } = this;
    const arq = this.exigirArquivo(arquivo);
    if (!leitura || arq.mime !== 'application/pdf') return null;
    const { lerInteiro, precoAcima } = await ajustesDoLeitor(this.db, user.tenantId);
    const medido = medirOPapel(arq.bytes, arq.mime);
    if (medido.saude) return { situacao: 'saude' };
    if (!lerInteiro || medido.problema || (medido.paginas <= precoAcima && arq.bytes.length <= GRANDE_PARA_A_CONVERSA)) return null;
    const onde = { tenantId: user.tenantId, unidadeId: user.unidadeId ?? null };
    const e = await quePapelE({ bytes: arq.bytes, mime: arq.mime, medido, hoje: hojeISO() }, (p) => leitura.chamar(onde, p, { conferirTeto: true }));
    if (e.situacao === 'saude') return e;
    return e.situacao === 'papel' && !consumoDoTipo(e.tipo) ? { situacao: 'papel', tipo: e.tipo, paginas: medido.paginas } : null;
  }

  /** O contrato (a apólice, a convenção) que o papel novo completa: em uso, desta loja, que a pessoa vê. O aditivo de um aditivo vai para o contrato. */
  private async paiDoAditivo(user: AuthUser, unidade: string | null, loja: Loja, v: unknown, tipoDito: unknown): Promise<ContratoDoAditivo | null> {
    const id = idOpcional(v, 'O contrato que este completa');
    if (!id) return null;
    const p = await this.papelQueSeLe(user, unidade, id);
    if (p.unidadeId !== loja.id) throw erro('O contrato que este completa é de outra loja.', 'LEITOR_ADITIVO_DE_OUTRA_LOJA');
    if (!aceitaAditivo(p.tipo)) throw erro('Só contrato, seguro e convenção têm aditivo.', 'LEITOR_SEM_ADITIVO');
    if (veio(tipoDito) && tipoDito !== p.tipo) throw erro('O aditivo é do mesmo tipo do contrato que ele completa.', 'LEITOR_ADITIVO_DE_OUTRO_TIPO');
    const conjunto = await this.conjunto(user, p.id, loja.hoje);
    if (!conjunto.length) throw this.naoAchei();
    return this.comoContrato(user, p, conjunto);
  }

  /** O mesmo arquivo já está em uso nesta loja? Com o tipo dito, só vale o papel do mesmo tipo (um PDF pode trazer dois). */
  private async jaGuardado(user: AuthUser, loja: Loja, arq: OArquivo, tipo: string | null, aditivoDe?: string): Promise<LeituraDaTela | null> {
    const p = await this.vencimentos.papelDoArquivo(user, loja.id, arq.hash, { tipo, aditivoDe });
    if (!p) return null;
    return {
      situacao: 'ja_guardado',
      frase: `Este papel já está guardado: "${p.nome}". É o mesmo arquivo de ${dataNaTela(dataNoFuso(new Date(p.guardadoEm)))}, ${naLoja(loja.nome)}.`,
      papel: { id: p.id, tipo: p.tipo, nome: p.nome, guardadoEm: p.guardadoEm, aceitaAditivo: aceitaAditivo(p.tipo) },
    };
  }

  private paginasPedidas(v: unknown, total: number): number[] | null {
    if (!veio(v)) return null;
    const lista = paginasEscolhidas(v, total);
    if (!lista) throw erro(`As páginas: escreva como 1-3, 7. ${total === 1 ? 'Este arquivo tem uma.' : `Este arquivo tem ${total}.`}`, 'LEITOR_PAGINAS_INVALIDAS');
    return lista.length === total ? null : lista;
  }

  /** O caminho comum: o papel que chega, o que já está guardado e o que espera na caixa. */
  private async lerArquivo(user: AuthUser, loja: Loja, arq: OArquivo, c: ComoLer): Promise<LeituraDaTela> {
    const medido = medirOPapel(arq.bytes, arq.mime);
    if (medido.saude) return { situacao: 'saude' };
    if (medido.problema) return { situacao: 'sem_leitura', motivo: medido.problema === 'cifrado' ? FRASES_DO_LEITOR.cifrado : FRASES_DO_LEITOR.semPaginas };
    const paginas = this.paginasPedidas(c.paginas, medido.paginas);
    const aLer = paginas?.length ?? medido.paginas;
    const preco = (podeLer: boolean): LeituraDaTela => ({
      situacao: 'preco',
      frase: fraseDoPreco(medido.paginas, aLer, c.ajustes.precoAcima),
      paginas: medido.paginas,
      aLer,
      centavos: precoDaLeitura(aLer),
      preco: cercaDe(precoDaLeitura(aLer)),
      ateQuantas: c.ajustes.precoAcima,
      podeLer,
      limiteDePaginas: LIMITE_DE_PAGINAS,
    });
    if (aLer > LIMITE_DE_PAGINAS) return preco(false);

    const onde = { tenantId: user.tenantId, unidadeId: loja.id };
    const { leitura } = this;
    if (!leitura) return { situacao: 'sem_leitura', motivo: FRASES_DA_LEITURA.semIa };
    // Sem a IA, com o agente parado ou no teto do dia, o preço nem aparece: a leitura não sairia.
    const impedida = await leitura.impedimento(onde, { conferirTeto: true });
    if (impedida) return { situacao: 'sem_leitura', motivo: impedida };
    // A confirmação vale para o número de páginas que a tela mostrou (V141): mudou a escolha, o preço aparece de novo.
    if (aLer > c.ajustes.precoAcima && Number(c.confirmo) !== aLer) return preco(true);

    if (!c.ajustes.lerInteiro) {
      const bytes = paginas && medido.pdf ? medido.pdf.soAsPaginas(paginas) : arq.bytes;
      if (!bytes) return { situacao: 'sem_leitura', motivo: FRASES_DO_LEITOR.naoSepara };
      const r = await leitura.ler(onde, bytes, { conferirTeto: true });
      if (r.especie === 'papel' && !c.abreReservado && ehReservada(tipoDePapel(r.tipo)?.categoria)) return this.aoPresidente(user, loja, arq, r.tipo, false, c.ajustes);
      return paraATela(user, r);
    }

    const r = await lerEmPassos({ bytes: arq.bytes, mime: arq.mime, medido, paginas, tipo: c.tipo, abreReservado: c.abreReservado, hoje: loja.hoje }, (p) =>
      leitura.chamar(onde, p, { conferirTeto: true }),
    );
    const doArquivo: ArquivoNaTela = { paginas: medido.paginas, lidas: paginas, sha256: arq.hash };
    switch (r.situacao) {
      case 'outro':
        return { situacao: 'nao_e_papel', motivo: r.motivo };
      case 'reservado':
        return this.aoPresidente(user, loja, arq, r.tipo, r.suspeito, c.ajustes);
      case 'suspeito':
        return this.suspeito(user, loja, r, doArquivo);
      case 'papel':
        return this.lido(user, loja, r, doArquivo, c);
      default:
        return r;
    }
  }

  private async lido(user: AuthUser, loja: Loja, r: Extract<LeituraEmPassos, { situacao: 'papel' }>, arquivo: ArquivoNaTela, c: ComoLer): Promise<LeituraDaTela> {
    const { tipo, classe } = r;
    const familia = familiaDoTipo(tipo);
    const campos = r.ficha?.campos ?? [];
    const leitura = await this.montar(
      user,
      loja,
      tipo,
      // O aditivo só traz o que muda: o prazo que ele não cita é o do contrato, não uma pergunta.
      { campos, perguntas: (r.ficha?.perguntas ?? []).filter((p) => !c.contrato || p.motivo !== 'nao_achei'), mandaFazer: r.mandaFazer, paginasLidas: arquivo.lidas },
      {
        ajustes: c.ajustes,
        sha256: arquivo.sha256,
        folgaDita: c.papel ? c.papel.folgaDita : (c.contrato?.folga ?? null),
        // Nos papéis com ficha, a data que decide sai dos campos, lidos duas vezes (LD-3): a da classificação não entra.
        dataDita: !familia && classe.venceEm ? { dia: classe.venceEm, conta: 'Escrito no papel' } : null,
        dataDoPapel: c.papel?.venceEm ?? null,
        contrato: c.contrato ?? null,
        papelId: c.papel?.id ?? null,
      },
    );
    const daFicha = numeroEOrgao(tipo, campos);
    return {
      situacao: 'lido',
      tipo,
      numero: daFicha.numero ?? limpo(classe.numero, 80),
      // Quem aluga pode ser uma pessoa: o nome só entra pelo campo que diz que é empresa.
      orgao: daFicha.orgao ?? (familia === 'aluguel' ? null : limpo(classe.orgao, 120)),
      venceEm: leitura.datas.find((d) => d.decide)?.dia ?? null,
      dataEscrita: familia ? null : classe.dataEscrita,
      ondeLeu: familia ? null : classe.ondeLeu,
      motivo: familia ? r.semFicha : classe.motivo,
      leitura,
      arquivo,
    };
  }

  /** O papel que diz ser de órgão público e pede Pix para uma pessoa: sem ficha, sem data e sem conta. */
  private async suspeito(user: AuthUser, loja: Loja, r: Extract<LeituraEmPassos, { situacao: 'suspeito' }>, arquivo: ArquivoNaTela): Promise<LeituraDaTela> {
    const numero = limpo(r.classe.numero, 80);
    const orgao = limpo(r.classe.orgao, 120);
    const semRegistro = r.tipo === 'auto_infracao' && numero && user.categoria === 'presidente' ? !(await this.temAutoComNumero(user, loja, numero)) : false;
    return {
      situacao: 'suspeito',
      tipo: r.tipo,
      numero,
      orgao,
      titulo: NAO_PAGUE,
      linhas: [
        `Ele diz que é de um órgão público${orgao ? ` (${orgao})` : ''}, mas ${PIX_DE_PESSOA}`,
        ...(semRegistro ? ['Não há auto com este número nos papéis da loja.'] : []),
        ...(r.mandaFazer ? [`${FRASES_DO_LEITOR.ordemNoPapel}. ${FRASES_DO_LEITOR.ordemTratada}`] : []),
        'Confirme no órgão, pelo telefone do site oficial. Não ligue para o número do papel.',
      ],
      arquivo,
    };
  }

  private async temAutoComNumero(user: AuthUser, loja: Loja, numero: string): Promise<boolean> {
    const so = numero.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!so) return true;
    const achados = linhas(
      await this.db.execute(sql`
        select 1 from vencimento_papel p left join vencimento_ficha f on f.papel_id = p.id
         where p.tenant_id = ${user.tenantId}::uuid and p.unidade_id = ${loja.id}::uuid and p.tipo = 'auto_infracao' and p.apagado_em is null
           and not coalesce(f.suspeito, false) and regexp_replace(lower(p.numero), '[^a-z0-9]', '', 'g') = ${so}
         limit 1`),
    );
    return achados.length > 0;
  }

  /** O papel que o gerente recebeu e não abre (LD-5): para a caixa do presidente. Nenhum campo do papel volta para ele. */
  private async aoPresidente(user: QuemManda, loja: Loja, arq: OArquivo, tipo: string, suspeito: boolean, ajustes: AjustesDoLeitor): Promise<LeituraDaTela> {
    if (!ajustes.gerenteManda) return { situacao: 'so_presidente', motivo: FRASES_DO_LEITOR.gerenteNaoManda };
    const { repetido } = await this.caixa.guardarNaCaixa(user, loja.id, arq, tipo, user.porOnde === 'whatsapp' ? 'whatsapp' : 'web');
    // O Pix para uma pessoa se avisa mesmo a quem não abre o papel: é ele quem está com a cobrança na mão.
    return { situacao: 'mandado', frase: repetido ? FRASES_DO_LEITOR.jaMandado : FRASES_DO_LEITOR.mandado, repetido, aviso: suspeito ? `${NAO_PAGUE}: ele ${PIX_DE_PESSOA}` : null };
  }

  /** O gerente que já sabe que papel é (ou a empresa sem a IA) manda direto, sem leitura nenhuma. */
  async mandar(user: AuthUser, unidade: string | null, dtoCru: any, arquivo?: ArquivoEnviado): Promise<LeituraDaTela> {
    this.exigirLigado();
    if (user.categoria === 'presidente') throw erro('Este papel você mesmo guarda.', 'LEITOR_MANDAR_SO_GERENTE');
    const d = soOsCampos(dtoCru, ['unidadeId', 'tipo']);
    const loja = await this.vencimentos.lojaDaEscrita(user, unidade, idOpcional(d.unidadeId, 'Loja'));
    const tipo = this.tipoDito(d.tipo);
    if (!tipo || !ehReservada(tipoDePapel(tipo)?.categoria))
      throw erro('Vai para o presidente só contrato, seguro, auto de infração e papel de sócio. Os outros você mesmo guarda.', 'VENCIMENTO_TIPO_INVALIDO');
    const arq = this.exigirArquivo(arquivo);
    if (medirOPapel(arq.bytes, arq.mime).saude) return { situacao: 'saude' };
    return this.aoPresidente(user, loja, arq, tipo, false, await ajustesDoLeitor(this.db, user.tenantId));
  }

  /** As fotos das páginas de um papel, num PDF só — o arquivo que a tela manda ler e guardar. Nada fica no servidor. */
  juntar(dtoCru: any, fotos?: ArquivoEnviado[]): Buffer {
    this.exigirLigado();
    soOsCampos(dtoCru, []);
    const lidas = (fotos ?? []).filter((f) => f?.buffer?.length).map((f) => arquivoConferido(f));
    if (!lidas.length) throw erro('Escolha as fotos das páginas.', 'VENCIMENTO_SEM_ARQUIVO');
    const pdf = lidas.every((l) => l.mime === 'image/jpeg') ? fotosEmPdf(lidas.map((l) => l.bytes)) : null;
    if (!pdf) throw erro('Só dá para juntar fotos em JPG. Mande um PDF, ou tire as fotos de novo pelo celular.', 'LEITOR_FOTOS_NAO_JUNTAM');
    if (pdf.length > LIMITE_DO_PAPEL) throw erro('As fotos juntas passam de 10 MB. Mande menos páginas, ou um PDF menor.', 'VENCIMENTO_ARQUIVO_GRANDE');
    return pdf;
  }

  // ───────────────────────────── o papel que já estava aqui ─────────────────────────────

  /** O papel guardado e em uso que esta pessoa vê. Com `tx`, travado. */
  async papelEmUso(user: AuthUser, unidade: string | null, id: string, tx?: any, lojas?: Loja[]): Promise<any> {
    const p = await this.vencimentos.papelVisivel(user, unidade, id, tx, !!tx, lojas);
    if (p.substituidoEm) throw new ConflictException({ message: 'Este papel já foi renovado: abra o papel novo.', code: 'VENCIMENTO_RENOVADO' });
    if (p.situacao !== 'guardado') throw new ConflictException({ message: 'Guarde o papel antes.', code: 'VENCIMENTO_NAO_GUARDADO' });
    return p;
  }

  /** O papel em uso que tem campos próprios. */
  private async papelQueSeLe(user: AuthUser, unidade: string | null, id: string, tx?: any, lojas?: Loja[]): Promise<any> {
    const p = await this.papelEmUso(user, unidade, id, tx, lojas);
    if (!familiaDoTipo(p.tipo)) throw erro('Este papel não tem campos próprios para ler.', 'LEITOR_SEM_FICHA');
    return p;
  }

  /**
   * A folga que a LOJA escolheu para este papel, ou `null` quando ela é a que o Regem sugere — aí a ficha usa a de cada data
   * (na renovação do aluguel, 30 dias antes de a janela fechar).
   */
  private async folgaDaLoja(user: AuthUser, p: { loja: Loja; tipo: string; folgaDias: number }): Promise<number | null> {
    const sugeridas = [await this.vencimentos.folgaSugerida(user, p.loja, p.tipo), ...(familiaDoTipo(p.tipo) === 'aluguel' ? [FOLGA_DA_JANELA] : [])];
    return sugeridas.includes(p.folgaDias) ? null : p.folgaDias;
  }

  private naoAchei() {
    return new NotFoundException({ message: 'Papel não encontrado.', code: 'VENCIMENTO_NAO_ENCONTRADO' });
  }

  private async comoContrato(user: AuthUser, p: { tipo: string; loja: Loja }, conjunto: PapelLidoDoConjunto[]): Promise<ContratoDoAditivo> {
    const { folgaDias } = oQueVale(p.tipo, conjunto);
    return { id: conjunto[0].id, tipo: p.tipo, nome: conjunto[0].nome, conjunto, folga: await this.folgaDaLoja(user, { loja: p.loja, tipo: p.tipo, folgaDias }) };
  }

  /** O contrato de um aditivo já guardado, com os aditivos anteriores a ele. `null` = o papel não é aditivo. */
  private async contratoDe(user: AuthUser, p: { id: string; tipo: string; loja: Loja }): Promise<ContratoDoAditivo | null> {
    const todos = await this.conjunto(user, p.id, p.loja.hoje);
    const i = todos.findIndex((x) => x.id === p.id);
    return i > 0 ? this.comoContrato(user, p, todos.slice(0, i)) : null;
  }

  /** O papel e os que andam com ele: o contrato primeiro, depois os aditivos, do mais antigo para o mais novo. Vazio = não existe para esta pessoa. */
  async conjunto(user: AuthUser, papelId: string, hoje: string, tx?: any): Promise<PapelLidoDoConjunto[]> {
    const [contrato, ...aditivos] = linhas(
      await (tx ?? this.db).execute(sql`
        with raiz as (
          select coalesce(c.id, p.id) as id from vencimento_papel p left join vencimento_ficha f on f.papel_id = p.id
            left join vencimento_papel c on c.id = f.aditivo_de and c.tenant_id = p.tenant_id and c.apagado_em is null
           where p.id = ${papelId}::uuid and p.tenant_id = ${user.tenantId}::uuid)
        select ${COLUNAS_DO_CONJUNTO}
          from (select id from raiz union all select fa.papel_id from vencimento_ficha fa join raiz on fa.aditivo_de = raiz.id) c
          join vencimento_papel p on p.id = c.id left join vencimento_ficha f on f.papel_id = p.id
         where p.tenant_id = ${user.tenantId}::uuid and p.apagado_em is null ${sqlQuemVe(user)}
         order by (p.id = (select id from raiz)) desc, p.criado_em desc, p.id desc
         limit ${MAX_DO_CONJUNTO}`),
    ).map((l) => doConjunto(l, hoje));
    return contrato ? [contrato, ...aditivos.reverse()] : [];
  }

  /**
   * O conjunto de vários contratos de uma vez, pelo id de cada contrato (nunca o do aditivo): a lista dos contratos da loja lê todos juntos. O que a
   * pessoa não vê não vem, como em `conjunto`.
   */
  async conjuntos(user: AuthUser, contratos: readonly string[], hoje: string, tx?: any): Promise<Map<string, PapelLidoDoConjunto[]>> {
    const de = new Map<string, PapelLidoDoConjunto[]>();
    if (!contratos.length) return de;
    const lidos = linhas(
      await (tx ?? this.db).execute(sql`
        with raiz as (select p.id from vencimento_papel p where p.id = any(${`{${contratos.join(',')}}`}::uuid[]) and p.tenant_id = ${user.tenantId}::uuid)
        select c.raiz::text as raiz, ${COLUNAS_DO_CONJUNTO}
          from (select id as raiz, id from raiz union all select raiz.id, fa.papel_id from vencimento_ficha fa join raiz on fa.aditivo_de = raiz.id) c
          join vencimento_papel p on p.id = c.id left join vencimento_ficha f on f.papel_id = p.id
         where p.tenant_id = ${user.tenantId}::uuid and p.apagado_em is null ${sqlQuemVe(user)}
         order by c.raiz, (p.id = c.raiz) desc, p.criado_em desc, p.id desc`),
    );
    for (const l of lidos) de.set(l.raiz, [...(de.get(l.raiz) ?? []), doConjunto(l, hoje)]);
    for (const [raiz, [contrato, ...aditivos]] of de) {
      // O contrato que a pessoa não vê não aparece pelos aditivos dele.
      if (contrato.id !== raiz) de.delete(raiz);
      else de.set(raiz, [contrato, ...aditivos.slice(0, MAX_DO_CONJUNTO - 1).reverse()]);
    }
    return de;
  }

  /** O contrato travado e conferido de novo: renovado ou apagado no meio, o aditivo não entra. A data nova encerra o "Estou resolvendo" dele. */
  private async entrarNoContrato(tx: any, user: AuthUser, unidade: string | null, lojas: Loja[], contratoId: string, a: { nome: string; mudaAData: boolean }): Promise<void> {
    await this.papelQueSeLe(user, unidade, contratoId, tx, lojas);
    if (a.mudaAData)
      await tx.execute(sql`
        update vencimento_papel set andamento_desde = null, andamento_por = null, andamento_por_nome = null, atualizado_em = clock_timestamp()
         where id = ${contratoId}::uuid and tenant_id = ${user.tenantId}::uuid and andamento_desde is not null`);
    await this.vencimentos.anotar(tx, user, contratoId, 'ganhou_aditivo', { aditivo: a.nome });
  }

  /**
   * O que cada papel do conjunto ainda pede, depois de uma ficha nova ou de um "Já conferi": é o que a lista lê. Roda na
   * transação de quem gravou, com o contrato travado — é ele que segura a vez dos aditivos.
   */
  async acertarOQuePede(tx: any, user: AuthUser, tipo: string, hoje: string, antes: readonly PapelLidoDoConjunto[], agora: readonly PapelLidoDoConjunto[] = antes): Promise<void> {
    for (const [id, novo] of oQueCadaUmPede(tipo, agora, hoje)) {
      const era = antes.find((x) => x.id === id)!;
      if (JSON.stringify([era.pedePor, era.conferidas]) === JSON.stringify([novo.pedePor, novo.conferidas])) continue;
      await tx.execute(sql`
        update vencimento_ficha set pede_por = ${`{${novo.pedePor.join(',')}}`}::text[], conferidas = ${JSON.stringify(novo.conferidas)}::jsonb
         where papel_id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`);
    }
  }

  private async versaoDe(exec: any, user: AuthUser, papelId: string): Promise<VersaoDoPapel> {
    const [v] = linhas(
      await exec.execute(sql`
        select p.arquivo_sha256 as sha256, ${VERSAO_LIDA} as "versaoLida"
          from vencimento_papel p left join vencimento_ficha f on f.papel_id = p.id
         where p.id = ${papelId}::uuid and p.tenant_id = ${user.tenantId}::uuid`),
    );
    return { sha256: v?.sha256 ?? null, versaoLida: String(v?.versaoLida ?? '') };
  }

  /**
   * "Ler agora": o arquivo que já está guardado, no tipo que ele tem. É proposta, como a primeira leitura — quem grava é o
   * "Guardar" da ficha. O papel que se revela de saúde não é apagado sozinho: a tela diz, e quem apaga é o presidente.
   */
  async lerPapel(user: AuthUser, unidade: string | null, id: string, dtoCru: any) {
    this.exigirLigado();
    const d = soOsCampos(dtoCru, CAMPOS_DE_RELER);
    const p = await this.papelQueSeLe(user, unidade, id);
    const ajustes = await ajustesDoLeitor(this.db, user.tenantId);
    if (!ajustes.lerInteiro) throw new ConflictException({ message: 'A leitura por inteiro está desligada nos ajustes. Preencha os campos à mão.', code: 'LEITOR_INTEIRO_DESLIGADO' });
    const [a] = linhas(
      await this.db.execute(sql`
        select p.arquivo, p.arquivo_nome as nome, p.arquivo_mime as mime, p.arquivo_sha256 as hash, ${VERSAO_LIDA} as "versaoLida"
          from vencimento_papel p left join vencimento_ficha f on f.papel_id = p.id
         where p.id = ${p.id}::uuid and p.tenant_id = ${user.tenantId}::uuid and p.arquivo is not null`),
    );
    if (!a) throw new ConflictException({ message: 'Este papel foi guardado sem arquivo. Mande a foto ou o PDF em "Editar".', code: 'LEITOR_SEM_ARQUIVO' });
    const arq: OArquivo = { bytes: Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo), mime: a.mime, nome: String(a.nome ?? 'papel'), hash: String(a.hash) };
    const lida = await this.lerArquivo(user, p.loja, arq, {
      tipo: p.tipo,
      paginas: d.paginas,
      confirmo: d.confirmo,
      ajustes,
      // Quem chegou aqui já abre este papel: o tipo é o que está guardado.
      abreReservado: true,
      papel: { id: p.id, folgaDita: await this.folgaDaLoja(user, p), venceEm: p.venceEm },
      contrato: await this.contratoDe(user, p),
    });
    return { ...lida, papelId: p.id as string, versaoLida: String(a.versaoLida) };
  }

  /**
   * Grava a ficha de um papel já guardado. A tela diz que arquivo e que versão ela leu: se o papel mudou no meio, 409 — a ficha
   * de uma leitura antiga nunca entra por cima da de agora (V171). A data do papel acompanha a que decide.
   */
  async gravarFicha(user: AuthUser, unidade: string | null, id: string, dtoCru: any) {
    this.exigirLigado();
    const d = soOsCampos(dtoCru, CAMPOS_DA_FICHA);
    const suspeito = veio(d.suspeito) ? exigirBooleano(d.suspeito, 'suspeito') : false;
    if (suspeito && (veio(d.ficha) || veio(d.venceEm))) throw this.suspeitoSemMais();
    const trocarConta = veio(d.trocarConta) ? exigirBooleano(d.trocarConta, 'trocarConta') : null;
    const lojas = await this.vencimentos.lojasDe(user, unidade);
    const p = await this.papelQueSeLe(user, unidade, id, undefined, lojas);
    const conferirVersao = (v: VersaoDoPapel): void => {
      if (v.versaoLida !== d.versaoLida || v.sha256 !== (veio(d.sha256) ? d.sha256 : null))
        throw new ConflictException({ message: 'O papel mudou enquanto você conferia. Abra de novo.', code: 'VENCIMENTO_MUDOU' });
    };
    const agora = await this.versaoDe(this.db, user, p.id);
    conferirVersao(agora);
    const contrato = await this.contratoDe(user, p);
    const dia = dataOpcional(d.venceEm, 'Vence em');
    const ficha = suspeito ? null : lerFichaRecebida(d.ficha, { tenantId: user.tenantId, sha256: agora.sha256, tipo: p.tipo }, p.loja.hoje);
    const leitura = ficha
      ? await this.montarARecebida(user, p.loja, p.tipo, ficha, {
          ajustes: await ajustesDoLeitor(this.db, user.tenantId),
          sha256: agora.sha256,
          folgaDita: folgaOpcional(d.folgaDias) ?? (await this.folgaDaLoja(user, p)),
          dataDita: dia ? { dia, conta: 'Data escolhida por uma pessoa' } : null,
          dataDoPapel: p.venceEm,
          contrato,
          papelId: p.id,
        })
      : null;
    const decide = leitura?.datas.find((x) => x.decide) ?? null;
    if (!decide && !p.arquivoBytes) throw erro('Anote a data do papel ou mande a foto.', 'VENCIMENTO_SEM_DATA');
    const paginas = await this.paginasDoGuardado(user, p);
    const daFicha = numeroEOrgao(p.tipo, ficha?.campos ?? []);
    const folgaDias = leitura?.folgaDias ?? p.folgaDias;
    const ficou = await repetirNoImpasse(
      () =>
        this.db.transaction(async (tx: any) => {
          if (contrato) await this.papelQueSeLe(user, unidade, contrato.id, tx, lojas);
          await this.papelQueSeLe(user, unidade, p.id, tx, lojas);
          conferirVersao(await this.versaoDe(tx, user, p.id));
          // O papel primeiro: o gatilho dele acerta a data que decide, e a ficha nova vem por cima (mig 617).
          await tx.execute(sql`
            update vencimento_papel set vence_em = ${decide?.dia ?? null}::date, folga_dias = ${folgaDias},
                   numero = coalesce(numero, ${daFicha.numero}::text), orgao = coalesce(orgao, ${daFicha.orgao}::text), atualizado_em = clock_timestamp()
             where id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
          await this.gravar(tx, user, p.loja, p.id, { tipo: p.tipo, ficha, leitura, suspeito, aditivoDe: contrato?.id ?? null, paginas, trocarConta });
          return p.tipo === 'auto_infracao' ? aFichaMudou(tx, user, p.id) : null;
        }),
      { aoRepetir: (n, e: any) => this.log.warn(`a ficha do papel repetiu a gravação (${n}): ${e?.code ?? e?.message}`) },
    );
    const valem = ficou ?? { venceEm: decide?.dia ?? null, folgaDias };
    await this.vencimentos.auditar(user, p.unidadeId, 'vencimento.ficha', p.id, { tipo: p.tipo, suspeito, venceEm: valem.venceEm, origem: ficha?.origem ?? null });
    return { id: p.id as string, ...valem, diaSeguro: diaSeguro(valem.venceEm, valem.folgaDias), datas: leitura?.datas ?? [], contaAConferir: leitura?.contaAConferir ?? null };
  }

  private async paginasDoGuardado(user: AuthUser, p: { id: string; arquivoMime: string | null; arquivoBytes: unknown }): Promise<number | null> {
    if (!p.arquivoBytes) return null;
    if (p.arquivoMime !== 'application/pdf') return 1;
    const [a] = linhas(await this.db.execute(sql`select arquivo from vencimento_papel where id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid`));
    return a?.arquivo ? medirOPapel(Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo), 'application/pdf').paginas || null : null;
  }

  // ───────────────────────────── guardar ─────────────────────────────

  private suspeitoSemMais() {
    return erro('O papel suspeito fica guardado sem data, sem campos e sem conta. Depois de confirmar com o órgão, guarde de novo.', 'LEITOR_SUSPEITO_SEM_DATA');
  }

  /**
   * "Guardar": o papel, a ficha que a pessoa conferiu e as datas, juntos. O arquivo vem da tela ou da caixa do presidente. Sem
   * ficha é o "Guardar sem ler" (ou o papel que não tem campos próprios). `renovaDe` dá baixa no papel anterior; `aditivoDe`
   * guarda dentro do contrato que ele completa; `suspeito` guarda sem data e sem conta.
   */
  async guardar(user: AuthUser, unidade: string | null, dtoCru: any, arquivo?: ArquivoEnviado) {
    this.exigirLigado();
    const d = soOsCampos(dtoCru, CAMPOS_DE_GUARDAR);
    const suspeito = veio(d.suspeito) ? exigirBooleano(d.suspeito, 'suspeito') : false;
    if (suspeito && ['ficha', 'venceEm', 'aditivoDe', 'renovaDe'].some((k) => veio(d[k]))) throw this.suspeitoSemMais();
    const trocarConta = veio(d.trocarConta) ? exigirBooleano(d.trocarConta, 'trocarConta') : null;
    const { loja, arq, mandado } = await this.deOndeVem(user, unidade, d, arquivo);
    const medido = arq ? medirOPapel(arq.bytes, arq.mime) : null;
    if (medido?.saude) throw erro('Papel de saúde não fica no Regem: guarde só a data. Nenhum arquivo foi salvo.', 'VENCIMENTO_SAUDE_SEM_ARQUIVO');
    const pai = await this.paiDoAditivo(user, unidade, loja, d.aditivoDe, d.tipo);
    const nomeDoAditivo = pai ? (textoOpcional(d.nome, 'Nome do papel', 120) ?? `Aditivo: ${pai.nome}`.slice(0, 120)) : null;
    const comFicha = veio(d.ficha);
    const tipo = comFicha || pai ? this.tipoComFicha(user, pai?.tipo ?? d.tipo) : this.tipoDito(d.tipo);
    const dia = dataOpcional(d.venceEm, 'Vence em');
    const folgaDita = folgaOpcional(d.folgaDias) ?? pai?.folga ?? null;
    // O aditivo sem leitura entra com a ficha vazia: é ela que diz de que contrato ele é.
    const vazia: FichaRecebida = { campos: [], perguntas: [], mandaFazer: false, paginasLidas: null, mudados: [], origem: 'pessoa' };
    const ficha = comFicha ? lerFichaRecebida(d.ficha, { tenantId: user.tenantId, sha256: arq?.hash ?? null, tipo: tipo! }, loja.hoje) : pai ? vazia : null;
    const leitura = ficha
      ? await this.montarARecebida(user, loja, tipo!, ficha, {
          ajustes: await ajustesDoLeitor(this.db, user.tenantId),
          sha256: arq?.hash ?? null,
          folgaDita,
          dataDita: dia ? { dia, conta: 'Data escolhida por uma pessoa' } : null,
          contrato: pai,
        })
      : null;
    const decide = leitura?.datas.find((x) => x.decide) ?? null;
    const daFicha = numeroEOrgao(tipo ?? '', ficha?.campos ?? []);
    // As lojas, lidas antes: dentro da transação, só a conexão dela (V136).
    const lojas = pai ? await this.vencimentos.lojasDe(user, unidade) : [];
    const junto: JuntoComOPapel = {
      aditivoDe: pai?.id ?? null,
      dentro: async (tx, papelId) => {
        if (pai) await this.entrarNoContrato(tx, user, unidade, lojas, pai.id, { nome: nomeDoAditivo!, mudaAData: !!decide });
        if (ficha || suspeito) await this.gravar(tx, user, loja, papelId, { tipo: tipo!, ficha, leitura, suspeito, aditivoDe: pai?.id ?? null, paginas: medido?.paginas || null, trocarConta });
        if (mandado) {
          await this.vencimentos.anotar(tx, user, papelId, 'veio_da_loja', { quem: mandado.mandadoPor });
          await this.caixa.resolver(tx, user, mandado.id, papelId);
        }
      },
    };
    const enviado: ArquivoEnviado | undefined = arq ? { buffer: arq.bytes, originalname: arq.nome } : undefined;
    const doPapel = {
      numero: daFicha.numero ?? textoOpcional(d.numero, 'Número', 80),
      orgao: daFicha.orgao ?? textoOpcional(d.orgao, 'Órgão ou empresa', 120),
      venceEm: decide?.dia ?? dia,
      folgaDias: decide?.folgaDias ?? folgaDita,
    };
    const saida = { datas: leitura?.datas ?? [], contaAConferir: leitura?.contaAConferir ?? null, ...(pai ? { aditivoDe: { id: pai.id, nome: pai.nome } } : {}) };

    if (veio(d.renovaDe)) return { ...(await this.renovar(user, unidade, loja, d, tipo, arq, enviado, doPapel, junto)), ...saida };

    const corpo: Record<string, unknown> = Object.fromEntries(CAMPOS_DO_PAPEL.filter((k) => veio(d[k])).map((k) => [k, d[k]]));
    Object.assign(corpo, doPapel, { unidadeId: loja.id, tipo: tipo ?? '' });
    if (nomeDoAditivo) corpo.nome = nomeDoAditivo;
    const feito = await this.vencimentos.guardar(user, unidade, corpo, enviado, junto);
    // O mesmo arquivo já estava guardado: o que esperava na caixa é ele, e sai de lá.
    if ('jaGuardado' in feito && mandado) await this.resolverSozinho(user, mandado.id, feito.id);
    return { ...feito, ...saida };
  }

  /** O arquivo e a loja: os da tela, ou os do papel que esperava na caixa (a loja é a de quem mandou). */
  private async deOndeVem(user: AuthUser, unidade: string | null, d: Record<string, any>, arquivo?: ArquivoEnviado): Promise<{ loja: Loja; arq: OArquivo | null; mandado: PapelMandado | null }> {
    const lojaDita = idOpcional(d.unidadeId, 'Loja');
    const mandadoId = idOpcional(d.mandadoId, 'O papel da caixa');
    if (!mandadoId) return { loja: await this.vencimentos.lojaDaEscrita(user, unidade, lojaDita), arq: arquivo?.buffer?.length ? arquivoConferido(arquivo) : null, mandado: null };
    if (arquivo?.buffer?.length) throw erro('O arquivo deste papel já está na caixa: não mande outro.', 'LEITOR_ARQUIVO_DA_CAIXA');
    const lojas = await this.vencimentos.lojasDe(user, unidade);
    const mandado = await this.caixa.abrir(
      user,
      lojas.map((l) => l.id),
      mandadoId,
    );
    if (lojaDita && lojaDita !== mandado.unidadeId) throw erro('A loja deste papel é a de quem mandou.', 'LEITOR_LOJA_DA_CAIXA');
    return { loja: lojas.find((l) => l.id === mandado.unidadeId)!, arq: mandado, mandado };
  }

  private async renovar(
    user: AuthUser,
    unidade: string | null,
    loja: Loja,
    d: Record<string, any>,
    tipo: string | null,
    arq: OArquivo | null,
    enviado: ArquivoEnviado | undefined,
    doPapel: { numero: string | null; orgao: string | null; venceEm: string | null; folgaDias: number | null },
    junto: JuntoComOPapel,
  ) {
    const sobra = Object.keys(d).filter((k) => veio(d[k]) && !CAMPOS_DE_RENOVAR.includes(k));
    if (sobra.length) throw erro(`Na renovação, isto vem do papel anterior: ${sobra.join(', ')}.`, 'VENCIMENTO_INVALIDO');
    const velho = await this.vencimentos.papelVisivel(user, unidade, idOpcional(d.renovaDe, 'O papel que este renova')!);
    if (velho.unidadeId !== loja.id) throw erro('O papel que este renova é de outra loja.', 'LEITOR_RENOVA_OUTRA_LOJA');
    if (velho.tipo !== tipo) throw erro(`O papel novo é de outro tipo: "${velho.nome}" se renova com o mesmo tipo de papel.`, 'LEITOR_RENOVA_OUTRO_TIPO');
    const mesmo = arq ? await this.vencimentos.papelDoArquivo(user, loja.id, arq.hash, { tipo }) : null;
    if (mesmo) throw new ConflictException({ message: `Este é o mesmo arquivo de "${mesmo.nome}", que já está guardado. Mande o papel novo.`, code: 'LEITOR_MESMO_ARQUIVO' });
    return this.vencimentos.renovar(user, unidade, velho.id, { venceEm: doPapel.venceEm }, enviado, { ...junto, numero: doPapel.numero, orgao: doPapel.orgao, folgaDias: doPapel.folgaDias });
  }

  private async resolverSozinho(user: AuthUser, mandadoId: string, papelId: string): Promise<void> {
    try {
      await this.db.transaction(async (tx: any) => this.caixa.resolver(tx, user, mandadoId, papelId));
    } catch (e) {
      // Já tinha saído da caixa (o segundo toque): o papel está guardado, que é o que se pediu.
      if (!(e instanceof ConflictException)) throw e;
    }
  }

  /** A ficha, as datas e o consumo, na transação de quem grava o papel — sempre DEPOIS dele. */
  private async gravar(
    tx: any,
    user: AuthUser,
    loja: Loja,
    papelId: string,
    g: { tipo: string; ficha: FichaRecebida | null; leitura: LeituraNaTela | null; suspeito: boolean; aditivoDe: string | null; paginas: number | null; trocarConta: boolean | null },
  ): Promise<void> {
    const { ficha: f, leitura: l } = g;
    const lidas = f?.paginasLidas ? `{${f.paginasLidas.join(',')}}` : null;
    // `pede_por` e as marcas de "Já conferi" ficam para o fim: dependem do conjunto todo (`acertarOQuePede`).
    await tx.execute(sql`
      insert into vencimento_ficha (papel_id, tenant_id, familia, versao, campos, perguntas, suspeito, manda_fazer, paginas, paginas_lidas,
                                    origem, aditivo_de, criado_por, criado_por_nome)
      values (${papelId}::uuid, ${user.tenantId}::uuid, ${familiaDoTipo(g.tipo)}, ${VERSAO_DA_FICHA}, ${JSON.stringify(f?.campos ?? [])}::jsonb,
              ${JSON.stringify(f?.perguntas ?? [])}::jsonb, ${g.suspeito}, ${f?.mandaFazer ?? false}, ${g.paginas},
              ${lidas}::integer[], ${f?.origem ?? 'pessoa'}, ${g.aditivoDe}::uuid, ${idDoAutor(user)}::uuid, ${nomeDoAutor(user)})
      on conflict (papel_id) do update
         set familia = excluded.familia, versao = excluded.versao, campos = excluded.campos, perguntas = excluded.perguntas,
             suspeito = excluded.suspeito, manda_fazer = excluded.manda_fazer, paginas = excluded.paginas,
             paginas_lidas = excluded.paginas_lidas, origem = excluded.origem,
             aditivo_de = coalesce(excluded.aditivo_de, vencimento_ficha.aditivo_de), atualizado_em = clock_timestamp()`);
    await tx.execute(sql`delete from vencimento_data where papel_id = ${papelId}::uuid and tenant_id = ${user.tenantId}::uuid`);
    if (l?.datas.length)
      await tx.execute(sql`
        insert into vencimento_data (tenant_id, papel_id, chave, nome, dia, conta, folga_dias, decide)
        select ${user.tenantId}::uuid, ${papelId}::uuid, d.chave, d.nome, d.dia, d.conta, d."folgaDias", d.decide
          from jsonb_to_recordset(${JSON.stringify(l.datas)}::jsonb) as d(chave text, nome text, dia date, conta text, "folgaDias" int, decide boolean)`);
    if (consumoDoTipo(g.tipo)) {
      // Um consumo por loja, tipo e mês (LD-8). O mês que outro papel já ocupa só muda com a resposta de quem guarda.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vencimento:${loja.id}:consumo`}))`);
      const c = f ? consumoDaConta(g.tipo, f.campos) : null;
      const contaDoMes = await contaDoMesQueJaTem(tx, { tenantId: user.tenantId, unidadeId: loja.id, consumo: c, papelId, quemVe: sqlQuemVe(user) });
      if (contaDoMes && g.trocarConta === null) throw new ConflictException({ message: contaDoMes.frase, code: 'LEITOR_CONTA_DO_MES', contaDoMes });
      await tx.execute(sql`delete from vencimento_consumo where papel_id = ${papelId}::uuid and tenant_id = ${user.tenantId}::uuid`);
      if (c && !(contaDoMes && !g.trocarConta))
        await tx.execute(sql`
          insert into vencimento_consumo (tenant_id, unidade_id, tipo, mes, dias, leitura_de, leitura_ate, consumo, medida, valor, papel_id)
          values (${user.tenantId}::uuid, ${loja.id}::uuid, ${c.tipo}, ${c.mes}::date, ${c.dias}, ${c.de}::date, ${c.ate}::date, ${c.consumo}, ${c.medida}, ${c.valor}, ${papelId}::uuid)
          on conflict (tenant_id, unidade_id, tipo, mes) do update
             set dias = excluded.dias, leitura_de = excluded.leitura_de, leitura_ate = excluded.leitura_ate, consumo = excluded.consumo,
                 medida = excluded.medida, valor = excluded.valor, papel_id = excluded.papel_id, atualizado_em = clock_timestamp()`);
    }
    if (g.suspeito) await this.vencimentos.anotar(tx, user, papelId, 'guardou_suspeito', {});
    else if (f && (f.campos.length || f.perguntas.length))
      await this.vencimentos.anotar(tx, user, papelId, 'leu_o_papel', { origem: f.origem, duasVezes: f.campos.some((c) => c.duasVezes), mudados: f.mudados.map((m) => m.rotulo) });
    await this.acertarOQuePede(tx, user, g.tipo, loja.hoje, await this.conjunto(user, papelId, loja.hoje, tx));
  }

  // ───────────────────────────── a caixa do presidente ─────────────────────────────

  async mandados(user: AuthUser, unidade: string | null) {
    this.exigirLigado();
    return this.caixa.listar(user, await this.vencimentos.lojasDe(user, unidade));
  }

  async arquivoDoMandado(user: AuthUser, unidade: string | null, id: string) {
    this.exigirLigado();
    return this.caixa.arquivo(user, await this.idsDasLojas(user, unidade), id);
  }

  async descartarMandado(user: AuthUser, unidade: string | null, id: string) {
    this.exigirLigado();
    return this.caixa.descartar(user, await this.idsDasLojas(user, unidade), id);
  }

  private async idsDasLojas(user: AuthUser, unidade: string | null): Promise<string[]> {
    return (await this.vencimentos.lojasDe(user, unidade)).map((l) => l.id);
  }

  /**
   * Lê o papel que espera na caixa. O de saúde sai dela na hora: o arquivo não fica (LD-9). O que já foi lido (pelo Mister, ou da
   * outra vez que se abriu) volta sem gastar de novo, com as datas e o que conferir de hoje.
   */
  async lerMandado(user: AuthUser, unidade: string | null, id: string, dtoCru: any) {
    this.exigirLigado();
    const d = soOsCampos(dtoCru, ['tipo', ...CAMPOS_DE_RELER]);
    const lojas = await this.vencimentos.lojasDe(user, unidade);
    const ids = lojas.map((l) => l.id);
    const m = await this.caixa.abrir(user, ids, id);
    const loja = lojas.find((l) => l.id === m.unidadeId)!;
    const tipo = this.tipoDito(d.tipo);
    const ajustes = await ajustesDoLeitor(this.db, user.tenantId);
    const deAntes = veio(d.paginas) || veio(d.confirmo) || tipo === 'saude' ? null : await this.lidaDaCaixa(user, loja, m, tipo, ajustes);
    const lida: LeituraDaTela =
      tipo === 'saude'
        ? { situacao: 'saude' }
        : ((await this.jaGuardado(user, loja, m, tipo)) ??
          deAntes ??
          (await this.lerArquivo(user, loja, m, { tipo, paginas: d.paginas, confirmo: d.confirmo, ajustes, abreReservado: true })));
    if (lida.situacao === 'saude') await this.caixa.descartar(user, ids, m.id);
    // A leitura que não saiu não ocupa o lugar de uma que pode sair depois.
    else if (lida !== deAntes && lida.situacao !== 'sem_leitura') await this.caixa.anotarLeitura(user, m, lida);
    return { ...lida, mandadoId: m.id, unidadeId: m.unidadeId, mandadoPor: m.mandadoPor };
  }

  /**
   * O que já se leu do papel que espera, com a conta refeita: o prazo anda, o cadastro da loja muda, e o selo de cada campo continua
   * valendo. `null` = ainda não foi lido, foi lido como outro tipo ou por uma versão antiga da ficha.
   */
  private async lidaDaCaixa(user: AuthUser, loja: Loja, m: Pick<PapelMandado, 'leitura' | 'hash'>, tipo: string | null, ajustes: AjustesDoLeitor): Promise<LeituraDaTela | null> {
    const l = m.leitura as LeituraDaTela | null;
    if (l?.situacao === 'suspeito' && (!tipo || tipo === l.tipo)) return l;
    if (l?.situacao !== 'lido' || (tipo && tipo !== l.tipo)) return null;
    if (!('leitura' in l)) return l;
    try {
      const { ficha } = l.leitura;
      const dataDita = l.venceEm ? { dia: l.venceEm, conta: 'Escrito no papel' } : null;
      const vazia: FichaCrua = { campos: [], perguntas: [], mandaFazer: false, paginasLidas: l.arquivo.lidas };
      const leitura = ficha
        ? await this.montarARecebida(user, loja, l.tipo, lerFichaRecebida(ficha, { tenantId: user.tenantId, sha256: m.hash, tipo: l.tipo }, loja.hoje), { ajustes, sha256: m.hash, folgaDita: null })
        : await this.montar(user, loja, l.tipo, vazia, { ajustes, sha256: m.hash, folgaDita: null, dataDita });
      return { ...l, venceEm: leitura.datas.find((x) => x.decide)?.dia ?? null, leitura };
    } catch (e) {
      // A ficha de uma versão antiga do leitor não serve mais: o papel é lido de novo.
      if (e instanceof HttpException && e.getStatus() < 500) return null;
      throw e;
    }
  }

  /** O papel da caixa como o Mister mostra: o que se leu dele, com a conta de hoje (`lida: null` = falta ler). Não gasta. `null` = já saiu da caixa. */
  async mandadoLido(user: AuthUser, id: string): Promise<{ papel: MandadoLido; loja: Loja; lida: Record<string, any> | null } | null> {
    this.exigirLigado();
    const lojas = await this.vencimentos.lojasDe(user, null);
    const m = await this.caixa.ver(
      user,
      lojas.map((l) => l.id),
      id,
    );
    const loja = m && lojas.find((l) => l.id === m.unidadeId);
    if (!m || !loja) return null;
    const deHoje = await this.lidaDaCaixa(user, loja, m, null, await ajustesDoLeitor(this.db, user.tenantId));
    return { papel: m, loja, lida: deHoje ?? (m.leitura?.situacao === 'lido' ? null : m.leitura) };
  }

  // ───────────────────────────── a gaveta e as opções, com o leitor ligado ─────────────────────────────

  /** As opções da gaveta, mais as do leitor. É pelo bloco `leitor` que a tela sabe que ele está ligado. */
  async opcoes(user: AuthUser, unidade: string | null) {
    const o = await this.vencimentos.opcoes(user, unidade);
    const presidente = user.categoria === 'presidente';
    const ajustes = await ajustesDoLeitor(this.db, user.tenantId);
    const doLeitor = TIPOS_DO_LEITOR.filter((t) => presidente || !ehReservada(t.categoria)).map((t) => ({
      tipo: t.tipo,
      nome: t.nome,
      categoria: t.categoria,
      folga: t.folga,
      soPresidente: ehReservada(t.categoria),
    }));
    const tipos = [...o.tipos.filter((t) => t.tipo !== 'outro'), ...doLeitor, ...o.tipos.filter((t) => t.tipo === 'outro')];
    return {
      ...o,
      tipos,
      leitor: {
        versaoDaFicha: VERSAO_DA_FICHA,
        lerInteiro: ajustes.lerInteiro,
        precoAcima: ajustes.precoAcima,
        limiteDePaginas: LIMITE_DE_PAGINAS,
        familias: Object.fromEntries(tipos.filter((t) => familiaDoTipo(t.tipo)).map((t) => [t.tipo, catalogoDoTipo(t.tipo)])),
        mandados: presidente
          ? await this.caixa.quantos(
              user,
              o.lojas.map((l) => l.id),
            )
          : null,
        mandaAoPresidente:
          !presidente && ajustes.gerenteManda ? [...TIPOS_DE_PAPEL, ...TIPOS_DO_LEITOR].filter((t) => ehReservada(t.categoria)).map((t) => ({ tipo: t.tipo, nome: t.nome })) : [],
      },
    };
  }

  /** A gaveta do papel, com o que foi lido dele, as datas e o que conferir — ou o preço de ler agora. O contrato vem com o que os aditivos mudaram. */
  async detalhe(user: AuthUser, unidade: string | null, id: string) {
    const d = await this.vencimentos.detalhe(user, unidade, id);
    const conjunto = await this.conjunto(user, d.id, d.hoje);
    const i = conjunto.findIndex((x) => x.id === d.id);
    if (i < 0) throw this.naoAchei();
    const este = conjunto[i];
    const vale = oQueVale(d.tipo, i ? [este] : conjunto);
    const daVez = dataQueVale(vale.datas, d.hoje);
    const situacao =
      d.situacao === null
        ? null
        : situacaoComLeitura(
            {
              tipo: d.tipo,
              situacao: d.situacao === 'faltando' ? 'faltando' : 'guardado',
              venceEm: daVez?.dia ?? vale.venceEm,
              folgaDias: daVez?.folgaDias ?? vale.folgaDias,
              emAndamento: !!d.andamentoDesde,
              temArquivo: !!d.arquivo,
              encerrado: !!este.encerrado,
              ficha: este.temFicha ? { pedeConferir: vale.quemPede.size > 0 } : null,
            },
            d.hoje,
          );
    return {
      ...d,
      situacao,
      encerrado: este.encerrado,
      venceEm: vale.venceEm,
      folgaDias: vale.folgaDias,
      diaSeguro: diaSeguro(vale.venceEm, vale.folgaDias),
      deOndeVemOPrazo: vale.manda ? `A data do aditivo "${vale.manda.nome}".` : d.deOndeVemOPrazo,
      /** O contrato que este papel completa. */
      aditivoDe: i ? { id: conjunto[0].id, nome: conjunto[0].nome } : null,
      /** O aditivo de onde saem as datas deste contrato. */
      datasDoAditivo: vale.manda ? { id: vale.manda.id, nome: vale.manda.nome } : null,
      aditivos: i ? [] : conjunto.slice(1).map((a) => ({ id: a.id, nome: a.nome, venceEm: a.venceEm, pedeConferir: vale.quemPede.has(a.id), mudou: vale.mudou.get(a.id) ?? [] })),
      leitura: este.temFicha ? await this.fichaDoDetalhe(user, unidade, d, conjunto, i, vale, este.encerrado ? null : daVez) : await this.aindaSemLer(user, d, este, vale, este.encerrado ? null : daVez),
    };
  }

  private async fichaDoDetalhe(user: AuthUser, unidade: string | null, d: any, conjunto: readonly PapelLidoDoConjunto[], i: number, vale: OQueVale, daVez: DataDoPapel | null) {
    const loja = (await this.vencimentos.lojasDe(user, unidade)).find((l) => l.id === d.unidadeId)!;
    const este = conjunto[i];
    const daGaveta = await this.linhasDaGavetaDe(user, loja, d.tipo, conjunto, i, await ajustesDoLeitor(this.db, user.tenantId));
    const abertas = daGaveta.filter((x) => !x.quem).map((x) => x.linha);
    const semTexto = i || este.suspeito || este.encerrado || conjunto[0].renovado;
    return {
      situacao: 'lida' as const,
      sha256: este.sha256,
      versaoLida: este.versaoLida,
      suspeito: este.suspeito,
      // Os campos que a pessoa muda são os DESTE papel; o que cada aditivo mudou vai em `aditivos`.
      ficha: familiaDoTipo(d.tipo)
        ? {
            versao: VERSAO_DA_FICHA,
            campos: este.campos.map((x) => ({ ...x, selo: x.origem === 'papel' && este.sha256 ? selar({ tenantId: user.tenantId, sha256: este.sha256, tipo: d.tipo }, x) : null })),
            perguntas: este.perguntas,
            mandaFazer: este.mandaFazer,
            paginasLidas: este.paginasLidas,
          }
        : null,
      ...datasDaGaveta(vale, daVez),
      conferir: abertas.map(({ chave, titulo, texto, advogado, marca, campo }) => ({ chave, titulo, texto, advogado, marca, campo })),
      /** O que já se conferiu, com quem e quando: a linha volta a pedir se a pessoa desfizer. */
      conferidas: daGaveta.flatMap(({ linha, quem }) => (quem ? [{ chave: linha.chave, marca: linha.marca, titulo: linha.titulo, quem: quem.porNome, em: quem.em }] : [])),
      mandar: semTexto ? null : textoParaMandar({ tipo: d.tipo, loja: loja.nome, campos: semAPaginaDoAditivo(vale), datas: vale.datas, conferir: abertas }),
      paginas: este.paginas,
    };
  }

  /** O papel com campos próprios que ainda não foi lido: quanto custa ler agora. Sem arquivo, ou sem campos próprios, nada. */
  private async aindaSemLer(user: AuthUser, d: any, este: PapelLidoDoConjunto, vale: OQueVale, daVez: DataDoPapel | null) {
    if (!familiaDoTipo(d.tipo) || !d.arquivo || d.substituidoEm || d.situacao === null || d.situacao === 'faltando') return null;
    // O contrato que ninguém leu pode já ter as datas de um aditivo.
    const base = { situacao: 'sem_ler' as const, sha256: este.sha256, versaoLida: este.versaoLida, ...datasDaGaveta(vale, daVez) };
    const { lerInteiro } = await ajustesDoLeitor(this.db, user.tenantId);
    if (!lerInteiro) return { ...base, paginas: null, preco: null, podeLer: false, frase: 'A leitura por inteiro está desligada nos ajustes. Preencha os campos à mão.' };
    const paginas = await this.paginasDoGuardado(user, { id: d.id, arquivoMime: d.arquivo.mime, arquivoBytes: d.arquivo.bytes });
    if (!paginas) return { ...base, paginas: null, preco: null, podeLer: false, frase: 'Não deu para abrir este PDF. Preencha os campos à mão.' };
    if (paginas > LIMITE_DE_PAGINAS) return { ...base, paginas, preco: null, podeLer: true, frase: fraseDoPreco(paginas, paginas, 0) };
    const preco = cercaDe(precoDaLeitura(paginas));
    return { ...base, paginas, preco, podeLer: true, frase: `Os campos deste papel ainda não foram lidos. Ler agora custa ${preco} da IA da empresa, uma vez só.` };
  }
}

/** As datas do papel e a que vale hoje. */
const datasDaGaveta = (vale: OQueVale, daVez: DataDoPapel | null) => ({
  datas: vale.datas,
  vale: daVez ? { nome: daVez.nome, dia: daVez.dia, diaSeguro: daVez.diaSeguro, folgaDias: daVez.folgaDias } : null,
});

/** As colunas da ficha (`f`) e as datas dela, do papel `p`. */
const COLUNAS_DA_FICHA = sql.raw(`f.campos, f.perguntas, coalesce(f.suspeito, false) as suspeito, coalesce(f.manda_fazer, false) as "mandaFazer",
  f.paginas_lidas as "paginasLidas",
  (select coalesce(jsonb_agg(jsonb_build_object('chave', x.chave, 'nome', x.nome, 'dia', x.dia, 'conta', x.conta, 'folgaDias', x.folga_dias, 'decide', x.decide)
                             order by x.dia, x.criado_em, x.id), '[]'::jsonb)
     from vencimento_data x where x.papel_id = p.id) as datas`);
const fichaGuardada = (l: any, datas: DataDoPapel[]): FichaGuardada => ({
  campos: l.campos ?? [],
  perguntas: l.perguntas ?? [],
  mandaFazer: !!l.mandaFazer,
  paginasLidas: l.paginasLidas ?? null,
  suspeito: !!l.suspeito,
  datas,
});

/** As colunas de um papel do conjunto: o papel (`p`) e a ficha dele (`f`). */
const COLUNAS_DO_CONJUNTO = sql`p.id::text as id, p.nome, p.vence_em::text as "venceEm", p.folga_dias as "folgaDias", p.arquivo_sha256 as sha256,
               f.papel_id is not null as "temFicha", f.paginas, coalesce(f.pede_por, '{}') as "pedePor", coalesce(f.conferidas, '[]'::jsonb) as conferidas,
               ${sqlEncerramento} as encerrado, p.substituido_em is not null as renovado, ${VERSAO_LIDA} as "versaoLida", ${COLUNAS_DA_FICHA}`;
const doConjunto = (l: any, hoje: string): PapelLidoDoConjunto => ({
  ...fichaGuardada(l, datasGuardadas(l.datas)),
  id: l.id,
  nome: String(l.nome),
  venceEm: l.venceEm ?? null,
  folgaDias: Number(l.folgaDias) || 0,
  pedePor: l.pedePor ?? [],
  temFicha: !!l.temFicha,
  conferidas: Array.isArray(l.conferidas) ? l.conferidas : [],
  encerrado: encerramentoNaTela(l.encerrado, hoje),
  renovado: !!l.renovado,
  paginas: l.paginas ?? null,
  sha256: l.sha256 ?? null,
  versaoLida: String(l.versaoLida),
});

/** As datas como estão gravadas, com o último dia seguro de cada uma. */
function datasGuardadas(cruas: unknown): DataDoPapel[] {
  return (Array.isArray(cruas) ? cruas : []).map((x: any) => {
    const folgaDias = x.folgaDias === null || x.folgaDias === undefined ? null : Number(x.folgaDias);
    return {
      chave: String(x.chave),
      nome: String(x.nome),
      dia: String(x.dia),
      conta: String(x.conta ?? ''),
      folgaDias,
      diaSeguro: folgaDias === null ? null : diaSeguro(String(x.dia), folgaDias),
      decide: x.decide === true,
    };
  });
}
