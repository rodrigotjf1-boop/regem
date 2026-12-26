import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { cnpjComMascara, cnpjDoCampo } from '../../common/cnpj';
import { somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { diasEntre, NOME_DA_UF, somarMeses } from '../vencimento-regras/vencimento-regras';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { mimeDoPapel, nomeDoArquivoDoPapel, sha256, type MimeDoPapel } from '../vencimentos/arquivo-do-papel';
import { medirOPapel } from '../vencimentos/leitor/leitura-em-passos';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import { RETENCAO_ANOS } from '../vencimentos/vencimentos.regras';
import type { ArquivoEnviado } from '../vencimentos/vencimentos.service';
import { cadastroDaEmpresa, type CadastroDaEmpresa } from './cadastro-da-empresa';
import { O_SITE_E_SEU } from './caixas.regras';
import {
  carregarCertidoes, COLUNAS_DO_DOCUMENTO, documentoDe, ORDEM_DOS_DOCUMENTOS, paraAFrase, type Certidao, type CertidoesDeAgora,
} from './certidoes.leitura';
import {
  faixaDaCertidao, fichaDaCertidao, fraseDoPedido, modoTravado, ordemDaCertidao, pedeAPessoa, situacaoDoQueDepende, SITUACOES_DA_CERTIDAO,
  type FichaDaCertidao, type SituacaoDaCertidao, type TipoDeCertidao,
} from './certidoes.regras';
import {
  conferirACertidao, nomeDaCertidao as nomeDe, tituloDaCertidao, type AOndeVai, type Conferencia, type OQueFoiLido, type ResultadoGuardado,
} from './conferencia-da-certidao';
import { nomeParaComparar } from './diario.regras';
import {
  DependenciaDto, EnviarCertidaoDto, LerCertidaoDto, LiberarDto, ListarCertidoesDto, ModoDto, nadaNoCorpo, PendenciaDto, PrecisaDto, SoAVersaoDto, TirandoDto,
} from './dto/governo.dto';
import {
  anotar, auditar, conflito, contadorNaTela, ehPresidente, empresaEContador, exigirDisponivel, exigirPresidente, exigirPresidenteOuGerente,
  instante, linhas, listaPg, mensagemPronta, mudou, naoAchei, naVezDaEmpresa, quemFaz, recusa, semContador, trilhaDe, UUID, type Executor,
} from './governo.comum';
import { daPessoa, deFora, diaBr } from './governo.textos';
import { emFrases } from './governo.trilha';
import { lerACertidao, NAO_E_CERTIDAO, pedidoDaCertidao, semLeitura } from './leitura-da-certidao';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** "Estou tirando" cala a contagem até o dia escolhido: um dia longe demais viraria um jeito de esquecer. */
export const TIRANDO_ATE_DIAS = 60;
/** O que o gerente lê em "O que aconteceu" da certidão que o presidente liberou: nada do motivo de ela não sair nem de quem depende. */
const DO_GERENTE = new Set(['guardou', 'abriu', 'liberou']);

/** O que muda na linha da certidão (`null` = só a versão), o que muda junto em outra tabela, e o que fica escrito. */
type Mudanca = { muda: SQL | null; tambem?: SQL; acao: string; detalhe?: Record<string, unknown> };

/** Uma certidão numa escolha ou numa resposta. */
export type CertidaoCurta = { id: string; tipo: TipoDeCertidao; nome: string; loja: string | null };
/** O que a leitura do arquivo devolve, para a tela e para a conversa: é proposta, e nada foi gravado. */
export type CertidaoLida = {
  situacao: 'lida' | 'nao_saiu' | 'nao_e_certidao' | 'sem_leitura';
  /** `false` = papel de saúde: não entra nem com os campos preenchidos à mão (VD-9). */
  digitar: boolean;
  /** Em "não saiu": o que a tela do órgão escreve. Nulo = ela não diz o motivo. */
  motivo: string | null;
  /** Em "não saiu": o dia da consulta, quando está escrito. */
  dia: string | null;
  leitura: (OQueFoiLido & { tipoNome: string | null; numero: string | null }) | null;
  certidao: CertidaoCurta | null;
  /** Abriu na gaveta de uma, e o arquivo é de outra: a tela oferece guardar no lugar certo. */
  outra: CertidaoCurta | null;
  confere: Omit<Conferencia, 'details'>[];
};

const naoAcheiACertidao = () => naoAchei('Certidão não encontrada.', 'CERTIDAO_NAO_ENCONTRADA');
const naoAcheiOArquivo = () => naoAchei('Este arquivo não está guardado.', 'ARQUIVO_NAO_ENCONTRADO');
const tirouEm = (d: { emitidaEm: string }) => `tirada em ${diaBr(d.emitidaEm)}`;

/**
 * AS CERTIDÕES DA EMPRESA (CG-1, CG-2, CG-4, CG-12, CG-13). O Regem não tira certidão nenhuma: guarda o arquivo que a pessoa ou o contador
 * tirou no site oficial, confere o que está escrito nele, conta a validade e diz o que falta.
 *
 * Toda gravação: a chave ligada, o papel e os campos antes de abrir a transação; dentro dela, uma por vez em cada empresa, a tentativa
 * repetida primeiro, depois as recusas e só então o que muda. A auditoria vai depois do commit.
 */
@Injectable()
export class CertidoesService {
  private readonly logger = new Logger(CertidoesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly regrasPorCidade: VencimentoRegrasService,
    private readonly leitura: VencimentoLeituraService,
  ) {}

  // ─── A lista ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  async listar(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidenteOuGerente(u);
    const q = lerPelaPorta(ListarCertidoesDto, consulta ?? {});
    const dono = ehPresidente(u);
    const de = await carregarCertidoes(this.db, u, unidade, agora);
    const { empresa, contador } = await empresaEContador(this.db, u.tenantId);
    const fichas = await this.fichas(u.tenantId, de.certidoes);
    // O presidente com uma loja no seletor vê as da empresa toda e as dela.
    const lojas = dono && unidade ? de.lojas.filter((l) => l.id === unidade) : de.lojas;
    const noSeletor = de.certidoes.filter((c) => !c.loja || lojas.some((l) => l.id === c.loja!.id)).sort((a, b) => this.emOrdem(a, b));

    const precisas = noSeletor.filter((c) => c.precisa);
    const busca = nomeParaComparar(q.busca ?? '');
    const loja = q.loja?.toLowerCase();
    const comFiltros = precisas.filter((c) => {
      if (loja && (loja === 'empresa' ? c.loja : c.loja?.id !== loja)) return false;
      const f = fichas.get(c.id)!;
      return !busca || nomeParaComparar([f.nome, f.orgao, c.loja?.nome ?? 'Empresa toda', c.documento?.numero].join(' ')).includes(busca);
    });
    const contagens = { todos: comFiltros.length, ...(Object.fromEntries(SITUACOES_DA_CERTIDAO.map((s) => [s, 0])) as Record<SituacaoDaCertidao, number>) };
    for (const c of comFiltros) contagens[c.conta.situacao]++;
    const itens = comFiltros.filter((c) => !q.situacao || c.conta.situacao === q.situacao);
    const curto = (c: Certidao) => ({ id: c.id, tipo: c.tipo, nome: fichas.get(c.id)!.nome, loja: c.loja?.nome ?? null });

    return {
      hoje: de.hoje,
      empresa,
      itens: itens.map((c) => this.linha(c, fichas.get(c.id)!, dono)),
      total: itens.length,
      contagens,
      lojas: lojas.map(({ id, nome }) => ({ id, nome })),
      /** "O que pede você", na ordem: a mesma situação e a mesma frase da lista, sem os filtros dela. */
      pedeVoce: dono
        ? precisas.filter((c) => pedeAPessoa(c.conta.situacao)).map((c) => ({ ...curto(c), situacao: c.conta.situacao, frase: fraseDoPedido(paraAFrase(c), c.hoje) }))
        : [],
      dependencias: this.dependenciasNaTela(de, fichas),
      /** As que ele disse que a empresa não precisa ter. */
      naoPrecisa: dono ? noSeletor.filter((c) => !c.precisa).map((c) => ({ ...curto(c), versao: c.versao })) : [],
      contador: dono ? contadorNaTela(contador) : null,
    };
  }

  private emOrdem(a: Certidao, b: Certidao): number {
    const s = ordemDaCertidao({ situacao: a.conta.situacao, diaSeguro: a.conta.diaSeguro }, { situacao: b.conta.situacao, diaSeguro: b.conta.diaSeguro });
    return s || (a.id < b.id ? -1 : 1);
  }

  /** Uma linha, com as mesmas chaves dos papéis de Vencimentos: a tela mostra as duas listas juntas. */
  private linha(c: Certidao, f: FichaDaCertidao, dono: boolean) {
    const andamento = c.andamento && c.andamento.ate >= c.hoje ? c.andamento : null;
    return {
      id: c.id,
      unidadeId: c.loja?.id ?? null,
      /** `null` = vale para a empresa toda. */
      loja: c.loja?.nome ?? null,
      tipo: c.tipo,
      categoria: 'certidao' as const,
      categoriaNome: 'Certidão',
      nome: f.nome,
      numero: c.documento?.numero ?? null,
      orgao: f.orgao,
      pessoa: null,
      venceEm: c.documento?.valeAte ?? null,
      diaSeguro: c.conta.diaSeguro,
      folgaDias: c.conta.folgaDias,
      situacao: c.conta.situacao,
      quemAbre: c.liberadaEm ? ('loja' as const) : ('presidente' as const),
      quemCuidaId: null,
      quemCuida: null,
      emAndamento: !!andamento,
      temArquivo: !!c.documento,
      hoje: c.hoje,
      emitidaEm: c.documento?.emitidaEm ?? null,
      quemTira: f.quemTira,
      // Daqui para baixo, só o presidente recebe: para o gerente sai em branco (CG-12).
      modo: dono ? c.conta.modo : null,
      alguemDepende: dono && !!c.dependeAte,
      dependeAte: dono ? c.dependeAte : null,
      andamentoAte: dono ? (andamento?.ate ?? null) : null,
      pendencia: c.pendencia ? { dia: c.pendencia.dia, motivo: dono ? c.pendencia.motivo : null } : null,
      liberadaEm: c.liberadaEm,
      versao: c.versao,
    };
  }

  private dependenciasNaTela(de: CertidoesDeAgora, fichas: Map<string, FichaDaCertidao>) {
    return de.dependencias.map((d) => ({
      id: d.id,
      nome: d.nome,
      ate: d.ate,
      versao: d.versao,
      marcadaEm: d.marcadaEm,
      marcadaPor: d.marcadaPor,
      // Na ordem de sempre: as da empresa toda, depois as de cada loja. A de uma loja que fechou depois sai daqui: não há mais o que tirar.
      itens: de.certidoes
        .filter((c) => d.certidoes.includes(c.id))
        .map((c) => ({ certidaoId: c.id, nome: fichas.get(c.id)!.nome, loja: c.loja?.nome ?? null, ...situacaoDoQueDepende(paraAFrase(c), d.ate, c.hoje) })),
    }));
  }

  /** O nome, o órgão e o caminho de cada uma. O CNPJ só entra na gaveta. */
  private async fichas(tenantId: string, certidoes: readonly Certidao[], cnpj: string | null = null): Promise<Map<string, FichaDaCertidao>> {
    const ids = [...new Set(certidoes.flatMap((c) => (c.loja ? [c.loja.id] : [])))];
    const lugares = await this.regrasPorCidade.lugaresDasLojas(tenantId, ids, []);
    return new Map(
      certidoes.map((c) => {
        const lugar = c.loja ? (lugares.get(c.loja.id)?.lugar ?? null) : null;
        return [
          c.id,
          fichaDaCertidao(c.tipo, {
            cnpj: cnpj && cnpjComMascara(cnpj),
            estado: lugar ? (NOME_DA_UF[lugar.uf] ?? lugar.uf) : null,
            cidade: lugar?.municipio ? deFora(lugar.municipio, 80) : null,
          }),
        ];
      }),
    );
  }

  // ─── A gaveta ────────────────────────────────────────────────────────────────────────────────────────────────────────

  async detalhe(u: AuthUser, unidade: string | null, id: string, agora = new Date()) {
    exigirDisponivel();
    exigirPresidenteOuGerente(u);
    const dono = ehPresidente(u);
    const de = await carregarCertidoes(this.db, u, unidade, agora);
    const c = this.achar(de, id);
    const cnpj = await this.cnpjDe(this.db, u.tenantId, c);
    const fichas = await this.fichas(u.tenantId, [c], cnpj);
    const f = fichas.get(c.id)!;
    const documentos = linhas(await this.db.execute(sql`
      select ${COLUNAS_DO_DOCUMENTO} from certidao_documento d
       where d.tenant_id = ${u.tenantId}::uuid and d.certidao_id = ${c.id}::uuid order by ${ORDEM_DOS_DOCUMENTOS} limit 50`)).map(documentoDe);
    const { contador } = await empresaEContador(this.db, u.tenantId);
    const trilha = (await trilhaDe(this.db, u.tenantId, 'certidao', c.id)).filter((l) => dono || DO_GERENTE.has(l.acao));

    return {
      ...this.linha(c, f, dono),
      cnpj: cnpj && cnpjComMascara(cnpj),
      faixa: faixaDaCertidao(paraAFrase(c, dono), c.hoje),
      valePara: f.valePara,
      validadeDias: c.documento ? diasEntre(c.documento.emitidaEm, c.documento.valeAte) : null,
      /** O vencimento menos a folga caiu em dia sem expediente, e passou para o dia útil antes. */
      recuou: c.conta.recuou,
      modoTravado: modoTravado(c.tipo),
      precisa: c.precisa,
      documento: documentos[0] ?? null,
      regra: f.regra,
      historico: emFrases('certidao', trilha),
      anteriores: dono ? documentos.slice(1) : [],
      pendencias: dono ? await this.pendencias(u.tenantId, c.id) : [],
      dependencias: de.dependencias.filter((d) => d.certidoes.includes(c.id)).map(({ id: dependenciaId, nome, ate }) => ({ id: dependenciaId, nome, ate })),
      comoTirar: dono ? { endereco: f.endereco, passos: f.passos, aviso: O_SITE_E_SEU } : null,
      seNaoSair: dono ? this.seNaoSair(c) : [],
      contador: dono ? contadorNaTela(contador) : null,
    };
  }

  private seNaoSair(c: Certidao): string[] {
    const frases = ['Com pendência, o órgão não emite. A causa só o órgão e o contador sabem: o Regem guarda o que você escrever, e nunca diz que "a empresa está regular".'];
    if (c.tipo === 'fgts') frases.push('Na do FGTS, a pendência de uma loja só segura a certidão da empresa toda.');
    return frases;
  }

  private async pendencias(tenantId: string, certidaoId: string) {
    const r = linhas(await this.db.execute(sql`
      select p.id::text as id, p.dia::text as dia, p.motivo, u.nome as loja, p.por_nome as quem, p.criado_em as em, p.resolvida_em as "resolvidaEm",
             p.resolvida_como as "resolvidaComo"
        from certidao_pendencia p
        left join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid and p.certidao_id = ${certidaoId}::uuid
       order by (p.resolvida_em is null) desc, p.dia desc, p.criado_em desc, p.id limit 50`));
    return r.map((p) => ({
      id: String(p.id), dia: p.dia as string, motivo: String(p.motivo), loja: p.loja ?? null, quem: p.quem ?? null, em: instante(p.em)!,
      resolvidaEm: instante(p.resolvidaEm), resolvidaComo: (p.resolvidaComo ?? null) as 'saiu' | 'resolvida' | null,
    }));
  }

  private achar(de: CertidoesDeAgora, id: string): Certidao {
    const c = de.certidoes.find((x) => x.id === String(id).toLowerCase());
    if (!c) throw naoAcheiACertidao();
    return c;
  }

  private async cnpjDe(ex: Executor, tenantId: string, c: Certidao): Promise<string | null> {
    const cadastro = await cadastroDaEmpresa(ex, tenantId);
    return c.loja ? cadastro.cnpjDaLoja(c.loja.id) : cadastro.cnpj;
  }

  /** O arquivo guardado. A abertura fica anotada antes de ele sair; o gerente abre só o de agora da que foi liberada. */
  async arquivo(u: AuthUser, unidade: string | null, id: string, documentoId: string, agora = new Date()): Promise<{ bytes: Buffer; nome: string; mime: string }> {
    exigirDisponivel();
    exigirPresidenteOuGerente(u);
    const c = this.achar(await carregarCertidoes(this.db, u, unidade, agora), id);
    const doc = String(documentoId).toLowerCase();
    const [a] =
      UUID.test(doc) && (ehPresidente(u) || c.documento?.id === doc)
        ? linhas(await this.db.execute(sql`
            select arquivo, arquivo_nome as nome, arquivo_mime as mime, emitida_em::text as "emitidaEm" from certidao_documento
             where id = ${doc}::uuid and tenant_id = ${u.tenantId}::uuid and certidao_id = ${c.id}::uuid`))
        : [];
    if (!a) throw naoAcheiOArquivo();
    await anotar(this.db, u, 'certidao', c.id, 'abriu', { emitidaEm: a.emitidaEm });
    return { bytes: Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo), nome: String(a.nome), mime: String(a.mime) };
  }

  // ─── Ler o arquivo, antes de guardar ─────────────────────────────────────────────────────────────────────────────────

  /** O tipo sai dos bytes (V127): o que a pessoa ou o navegador disse não conta. */
  private abrirOArquivo(arquivo: ArquivoEnviado | undefined): { bytes: Buffer; mime: MimeDoPapel } {
    const bytes = arquivo?.buffer;
    if (!bytes?.length) throw recusa('Escolha o PDF ou a foto da certidão.', 'FALTA_O_ARQUIVO');
    const mime = mimeDoPapel(bytes);
    if (!mime) throw recusa('O arquivo não é PDF nem foto (JPG, PNG ou WebP).', 'ARQUIVO_INVALIDO');
    return { bytes, mime };
  }

  /**
   * O que está escrito no arquivo, para preencher os campos, com a mesma conferência da gravação (V74). Nada se grava, e o arquivo não
   * fica: quem guarda é a pessoa. Sem `certidaoId`, a certidão é a do tipo e do CNPJ lidos. A foto da tela que diz "não foi emitida" volta
   * como `nao_saiu`, com o motivo que ela escreve, ou nenhum.
   */
  async ler(u: AuthUser, corpo: unknown, arquivo: ArquivoEnviado | undefined, agora = new Date(), opcoes = { conferirTeto: true }): Promise<CertidaoLida> {
    exigirDisponivel();
    exigirPresidente(u);
    const { certidaoId } = lerPelaPorta(LerCertidaoDto, corpo);
    const { bytes, mime } = this.abrirOArquivo(arquivo);
    const de = await carregarCertidoes(this.db, u, null, agora);
    const alvo = certidaoId ? this.achar(de, certidaoId) : null;
    // O arquivo que já está guardado não paga outra leitura.
    const [igual] = linhas(await this.db.execute(sql`
      select c.id::text as id, c.tipo, d.emitida_em::text as "emitidaEm", d.vale_ate::text as "valeAte"
        from certidao_documento d join certidao c on c.id = d.certidao_id and c.tenant_id = d.tenant_id
       where d.tenant_id = ${u.tenantId}::uuid and d.arquivo_sha256 = ${sha256(bytes)} ${alvo ? sql`and c.id = ${alvo.id}::uuid` : sql``}
       order by d.criado_em desc limit 1`));
    if (igual)
      throw conflito(
        `Este arquivo já está guardado na ${nomeDe(igual.tipo)}: ${tirouEm(igual)}, vale até ${diaBr(igual.valeAte)}. Não precisa enviar de novo.`,
        'JA_GUARDADA', { certidaoId: igual.id },
      );

    const naTela = (c: Certidao | null): CertidaoCurta | null => c && { id: c.id, tipo: c.tipo, nome: tituloDaCertidao(c.tipo), loja: c.loja?.nome ?? null };
    const parou = (situacao: 'nao_e_certidao' | 'sem_leitura', motivo: string): CertidaoLida => ({
      situacao,
      digitar: motivo !== NAO_E_CERTIDAO.saude,
      motivo, dia: null, leitura: null, certidao: naTela(alvo), outra: null, confere: [],
    });

    // Papel de saúde para aqui, sem IA nenhuma, como em Vencimentos.
    const medido = medirOPapel(bytes, mime);
    if (medido.saude) return parou('nao_e_certidao', NAO_E_CERTIDAO.saude);
    if (medido.problema === 'cifrado') return parou('sem_leitura', semLeitura('cifrado'));
    // A certidão cabe em duas páginas: o que vier depois não se paga para ler.
    const comeco = medido.pdf && medido.paginas > 2 ? medido.pdf.soAsPaginas([1, 2]) : bytes;
    const r = comeco
      ? await this.leitura.chamar({ tenantId: u.tenantId, unidadeId: alvo?.loja?.id ?? null }, pedidoDaCertidao(comeco, mime, this.leitura.prazoMs), opcoes)
      : { motivo: '' };
    if ('motivo' in r) return parou('sem_leitura', semLeitura(r.motivo));
    const lida = lerACertidao(r.texto);
    if (!lida) {
      this.logger.warn('a leitura da certidão voltou fora do formato');
      return parou('sem_leitura', semLeitura());
    }
    if (lida.especie === 'saude') return parou('nao_e_certidao', NAO_E_CERTIDAO.saude);
    if (lida.especie === 'outro') return parou('nao_e_certidao', NAO_E_CERTIDAO.outro(lida.motivo));

    const cadastro = await cadastroDaEmpresa(this.db, u.tenantId);
    const dona = lida.tipo ? this.donaDoArquivo(de, lida.tipo, lida.cnpj, cadastro) : null;
    const certidao = alvo ?? dona;
    const saiu = lida.especie === 'certidao';
    const lido = {
      tipo: lida.tipo, resultado: saiu ? lida.resultado : null, cnpj: lida.cnpj, emitidaEm: saiu ? lida.emitidaEm : null,
      valeAte: saiu ? lida.valeAte : null, numero: saiu ? lida.numero : null,
    };
    const confere = certidao ? conferirACertidao(lido, this.aOndeVai(certidao, cadastro)).linhas : [];
    return {
      situacao: saiu ? 'lida' : 'nao_saiu',
      digitar: true,
      motivo: saiu ? null : lida.motivo,
      dia: saiu ? null : lida.dia,
      leitura: { ...lido, tipoNome: lida.tipo && tituloDaCertidao(lida.tipo) },
      certidao: naTela(certidao),
      outra: alvo && dona && dona.id !== alvo.id ? naTela(dona) : null,
      // Da que não saiu, só há a conferir de quem ela é.
      confere: confere.filter((l) => saiu || l.oQue === 'certidao' || l.oQue === 'cnpj').map(({ oQue, estado, frase, code }) => ({ oQue, estado, frase, code })),
    };
  }

  /** De qual certidão é o arquivo: a do tipo lido e, entre as de cada loja, a do CNPJ. Sem ter certeza, nenhuma: a pessoa escolhe. */
  private donaDoArquivo(de: CertidoesDeAgora, tipo: TipoDeCertidao, cnpj: string | null, cadastro: CadastroDaEmpresa): Certidao | null {
    const doTipo = de.certidoes.filter((c) => c.tipo === tipo);
    if (doTipo.length === 1) return doTipo[0];
    const lido = cnpj && cnpjDoCampo(cnpj);
    return (lido && doTipo.find((c) => c.loja && cadastro.cnpjDaLoja(c.loja.id) === lido)) || null;
  }

  private aOndeVai(c: Certidao, cadastro: CadastroDaEmpresa): AOndeVai {
    return {
      tipo: c.tipo, loja: c.loja?.nome ?? null, hoje: c.hoje, cnpj: c.loja ? cadastro.cnpjDaLoja(c.loja.id) : cadastro.cnpj, guardadaDe: c.documento?.emitidaEm ?? null,
    };
  }

  // ─── Guardar a certidão ──────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * O que foi lido no arquivo (o tipo, o CNPJ, as datas) chega pronto e é DADO: aqui se confere contra o cadastro e contra a regra da
   * validade, e nada escrito no arquivo muda outra coisa.
   */
  async enviar(u: AuthUser, id: string, corpo: unknown, arquivo: ArquivoEnviado | undefined, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(EnviarCertidaoDto, corpo);
    const { bytes, mime } = this.abrirOArquivo(arquivo);
    if (medirOPapel(bytes, mime).saude) throw recusa(NAO_E_CERTIDAO.saude, 'PAPEL_DE_SAUDE');
    const hash = sha256(bytes);
    const chave = d.chave.toLowerCase();
    const numero = deFora(d.numero, 80) || null;

    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const c = this.achar(await carregarCertidoes(tx, u, null, agora), id);
      const [igual] = linhas(await tx.execute(sql`
        select certidao_id::text as "certidaoId", arquivo_sha256 as hash, emitida_em::text as "emitidaEm", vale_ate::text as "valeAte", numero, resultado
          from certidao_documento
         where tenant_id = ${u.tenantId}::uuid and (chave = ${chave}::uuid or (certidao_id = ${c.id}::uuid and arquivo_sha256 = ${hash}))
         order by (chave = ${chave}::uuid) desc limit 1`));
      if (igual) {
        if (igual.certidaoId !== c.id || igual.hash !== hash)
          throw conflito('Este envio já foi usado para outro arquivo. Feche, abra de novo e envie.', 'CHAVE_USADA');
        const iguais = igual.emitidaEm === d.emitidaEm && [igual.valeAte, undefined].includes(d.valeAte) && [igual.numero, null].includes(numero);
        if (iguais && (c.tipo === 'fgts' || [igual.resultado, undefined].includes(d.resultado))) return true;
        throw conflito(
          `Este arquivo já está guardado: tirada em ${diaBr(igual.emitidaEm)}, vale até ${diaBr(igual.valeAte)}. Para mudar, apague o arquivo e envie de novo.`,
          'JA_GUARDADA',
        );
      }

      const lido: OQueFoiLido = { tipo: d.tipo ?? null, resultado: d.resultado ?? null, cnpj: d.cnpj ?? null, emitidaEm: d.emitidaEm, valeAte: d.valeAte ?? null };
      const { linhas: conferidas, valeAte, cnpjConferido } = conferirACertidao(lido, this.aOndeVai(c, await cadastroDaEmpresa(tx, u.tenantId)));
      const contra = conferidas.find((l) => l.estado === 'recusa');
      if (contra) throw (contra.oQue === 'mais_nova' ? conflito : recusa)(contra.frase, contra.code!, contra.details);

      await this.garantirLinha(tx, u.tenantId, c);
      const quem = quemFaz(u);
      const resultado = c.tipo === 'fgts' ? null : ((d.resultado ?? null) as ResultadoGuardado | null);
      const [novo] = linhas(await tx.execute(sql`
        insert into certidao_documento (tenant_id, certidao_id, chave, emitida_em, vale_ate, numero, resultado, cnpj_conferido, arquivo, arquivo_nome,
                                        arquivo_mime, arquivo_sha256, por_id, por_nome)
        values (${u.tenantId}::uuid, ${c.id}::uuid, ${chave}::uuid, ${d.emitidaEm}::date, ${valeAte}::date, ${numero}, ${resultado},
                ${cnpjConferido}, ${bytes}, ${nomeDoArquivoDoPapel(arquivo?.originalname, mime)}, ${mime}, ${hash}, ${quem.id}::uuid, ${quem.nome})
        returning id::text as id`));
      // A certidão saiu: o que segurava até o dia dela se resolveu, e ninguém está mais tirando.
      await tx.execute(sql`
        update certidao_pendencia set resolvida_em = clock_timestamp(), resolvida_como = 'saiu', resolvida_por_nome = ${quem.nome}
         where tenant_id = ${u.tenantId}::uuid and certidao_id = ${c.id}::uuid and resolvida_em is null and dia <= ${d.emitidaEm}::date`);
      await this.gravar(tx, u, c, sql`andamento_desde = null, andamento_ate = null, andamento_por_nome = null, precisa = true`);
      await tx.execute(sql`
        delete from certidao_documento
         where tenant_id = ${u.tenantId}::uuid and certidao_id = ${c.id}::uuid and id <> ${novo.id}::uuid
           and vale_ate < ${somarMeses(c.hoje, -12 * RETENCAO_ANOS)}::date`);
      await anotar(tx, u, 'certidao', c.id, 'guardou', { emitidaEm: d.emitidaEm, valeAte, cnpjConferido });
      return false;
    });
    return this.depoisDeGravar(u, id, repetido, agora);
  }

  /** O arquivo errado, ou guardado com a data errada: sai, e vale o que havia antes. O presidente também apaga os papéis (VD-7). */
  async apagarArquivo(u: AuthUser, id: string, documentoId: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao } = lerPelaPorta(SoAVersaoDto, corpo);
    return this.mudar(u, id, versao, agora, async (c, tx) => {
      const [doc] = UUID.test(documentoId)
        ? linhas(await tx.execute(sql`
            select emitida_em::text as "emitidaEm" from certidao_documento
             where id = ${documentoId}::uuid and tenant_id = ${u.tenantId}::uuid and certidao_id = ${c.id}::uuid`))
        : [];
      if (!doc) throw naoAcheiOArquivo();
      return {
        muda: null,
        tambem: sql`delete from certidao_documento where id = ${documentoId}::uuid and tenant_id = ${u.tenantId}::uuid`,
        acao: 'apagou',
        detalhe: { emitidaEm: doc.emitidaEm },
      };
    });
  }

  // ─── O que ele diz da certidão ───────────────────────────────────────────────────────────────────────────────────────

  async tirando(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao, ate } = lerPelaPorta(TirandoDto, corpo);
    return this.mudar(u, id, versao, agora, (c) => {
      if ((c.andamento?.ate ?? null) === ate) return null;
      if (!ate) return { muda: sql`andamento_desde = null, andamento_ate = null, andamento_por_nome = null`, acao: 'tirando', detalhe: { ate } };
      if (ate < c.hoje) throw recusa('Este dia já passou. Escolha de hoje em diante.', 'DIA_PASSOU');
      if (ate > somarDias(c.hoje, TIRANDO_ATE_DIAS)) throw recusa(`Escolha um dia até ${diaBr(somarDias(c.hoje, TIRANDO_ATE_DIAS))}.`, 'DIA_LONGE');
      return {
        muda: sql`andamento_desde = ${c.andamento && c.andamento.ate >= c.hoje ? c.andamento.desde : c.hoje}::date, andamento_ate = ${ate}::date,
                  andamento_por_nome = ${quemFaz(u).nome}`,
        acao: 'tirando',
        detalhe: { ate },
      };
    });
  }

  async mudarModo(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao, modo } = lerPelaPorta(ModoDto, corpo);
    return this.mudar(u, id, versao, agora, (c) => {
      if (modoTravado(c.tipo)) throw recusa(`A ${nomeDe(c.tipo)} fica sempre em dia.`, 'MODO_TRAVADO');
      // Antes do "já está assim": com alguém dependendo, ela fica sempre em dia seja qual for o modo guardado.
      if (modo === 'pedir') this.ninguemDepende(c);
      if (c.modo === modo) return null;
      return { muda: sql`modo = ${modo}`, acao: 'modo', detalhe: { modo } };
    });
  }

  /** CG-12: o gerente vê a que o presidente liberou, e abre o arquivo dela. As outras, as caixas e o Diário continuam só com ele. */
  async liberar(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao, liberar } = lerPelaPorta(LiberarDto, corpo);
    return this.mudar(u, id, versao, agora, (c) => {
      if (!!c.liberadaEm === liberar) return null;
      return liberar
        ? { muda: sql`liberada_em = clock_timestamp(), liberada_por_nome = ${quemFaz(u).nome}`, acao: 'liberou' }
        : { muda: sql`liberada_em = null, liberada_por_nome = null`, acao: 'tirou_do_gerente' };
    });
  }

  async marcarPrecisa(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao, precisa } = lerPelaPorta(PrecisaDto, corpo);
    return this.mudar(u, id, versao, agora, (c) => {
      if (c.precisa === precisa) return null;
      if (!precisa) this.ninguemDepende(c);
      return { muda: sql`precisa = ${precisa}`, acao: precisa ? 'precisa' : 'nao_precisa' };
    });
  }

  private ninguemDepende(c: Certidao): void {
    if (c.dependeAte) throw conflito(`Alguém depende desta certidão até ${diaBr(c.dependeAte)}. Até lá, ela fica sempre em dia.`, 'ALGUEM_DEPENDE', { ate: c.dependeAte });
  }

  // ─── Não saiu ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** "Não saiu": o dia e o que o órgão ou o contador disse, com as palavras de quem escreveu. O Regem não adivinha a causa. */
  async naoSaiu(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(PendenciaDto, corpo);
    const motivo = daPessoa(d.motivo, 500);
    if (motivo.length < 3) throw recusa('Escreva o que o órgão ou o contador disse.', 'FALTA_O_MOTIVO');
    const [chave, unidadeId] = [d.chave.toLowerCase(), d.unidadeId?.toLowerCase() ?? null];

    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const de = await carregarCertidoes(tx, u, null, agora);
      const c = this.achar(de, id);
      const [igual] = linhas(await tx.execute(sql`
        select certidao_id::text as "certidaoId", dia::text as dia, motivo, unidade_id::text as "unidadeId" from certidao_pendencia
         where tenant_id = ${u.tenantId}::uuid and chave = ${chave}::uuid`));
      if (igual) {
        if (igual.certidaoId === c.id && igual.dia === d.dia && igual.motivo === motivo && (igual.unidadeId ?? null) === unidadeId) return true;
        throw conflito('Este pedido já foi usado para outra coisa. Feche, abra de novo e anote.', 'CHAVE_USADA');
      }
      if (d.dia > c.hoje) throw recusa('Este dia ainda não chegou.', 'DIA_DEPOIS_DE_HOJE');
      if (c.documento && d.dia < c.documento.emitidaEm) throw conflito(`Já está guardada uma ${tirouEm(c.documento)}, depois deste dia.`, 'JA_SAIU_DEPOIS');
      const loja = unidadeId ? de.lojas.find((l) => l.id === unidadeId) : null;
      if (unidadeId && (!loja || c.loja)) throw recusa('A loja que segurou só se diz na certidão da empresa toda.', 'LOJA_NAO_CABE');

      await this.garantirLinha(tx, u.tenantId, c);
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into certidao_pendencia (tenant_id, certidao_id, unidade_id, chave, dia, motivo, por_id, por_nome)
        values (${u.tenantId}::uuid, ${c.id}::uuid, ${unidadeId}::uuid, ${chave}::uuid, ${d.dia}::date, ${motivo}, ${quem.id}::uuid, ${quem.nome})`);
      await this.gravar(tx, u, c, null);
      await anotar(tx, u, 'certidao', c.id, 'nao_saiu', { dia: d.dia, motivo, loja: loja?.nome ?? null });
      return false;
    });
    return this.depoisDeGravar(u, id, repetido, agora);
  }

  async resolvida(u: AuthUser, id: string, pendenciaId: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    nadaNoCorpo(corpo);
    const repetido = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const c = this.achar(await carregarCertidoes(tx, u, null, agora), id);
      const [p] = UUID.test(pendenciaId)
        ? linhas(await tx.execute(sql`
            select dia::text as dia, resolvida_em from certidao_pendencia
             where id = ${pendenciaId}::uuid and tenant_id = ${u.tenantId}::uuid and certidao_id = ${c.id}::uuid`))
        : [];
      if (!p) throw naoAchei('Pendência não encontrada.', 'PENDENCIA_NAO_ENCONTRADA');
      if (p.resolvida_em) return true;
      await tx.execute(sql`
        update certidao_pendencia set resolvida_em = clock_timestamp(), resolvida_como = 'resolvida', resolvida_por_nome = ${quemFaz(u).nome}
         where id = ${pendenciaId}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await this.gravar(tx, u, c, null);
      await anotar(tx, u, 'certidao', c.id, 'resolvida', { dia: p.dia });
      return false;
    });
    return this.depoisDeGravar(u, id, repetido, agora);
  }

  /** A pergunta pronta para o contador. Quem manda é a pessoa, pelo WhatsApp dela: o Regem só abre a conversa. */
  async perguntarAoContador(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    nadaNoCorpo(corpo);
    const de = await carregarCertidoes(this.db, u, null, agora);
    const c = this.achar(de, id);
    if (!c.pendencia) throw conflito('Marque antes que a certidão não saiu, com o que o órgão disse.', 'SEM_PENDENCIA');
    const { empresa, contador } = await empresaEContador(this.db, u.tenantId);
    if (!contador) throw semContador();
    const quemSegurou = de.lojas.find((l) => l.id === c.pendencia!.unidadeId)?.nome;
    await anotar(this.db, u, 'certidao', c.id, 'contador', { nome: contador.nome });
    await auditar(this.auditoria, u, 'certidao', c.id);
    return mensagemPronta(
      'contador', contador.nome, contador.whatsapp,
      `A ${nomeDe(c.tipo)} da ${empresa}${c.loja ? ` (${c.loja.nome})` : ''} não saiu em ${diaBr(c.pendencia.dia)}. ` +
        (quemSegurou ? `Você confirma quando a ${quemSegurou} fica acertada?` : 'Você vê o que falta?'),
    );
  }

  // ─── Quem depende (CG-13) ────────────────────────────────────────────────────────────────────────────────────────────

  async criarDependencia(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(DependenciaDto, corpo);
    const nome = daPessoa(d.nome, 80);
    if (nome.length < 3) throw recusa('Diga quem depende das certidões.', 'FALTA_O_NOME');
    const chave = d.chave.toLowerCase();
    const certidoes = d.certidoes.map((x) => x.toLowerCase()).sort();

    const { id, repetido } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [igual] = linhas(await tx.execute(sql`
        select id::text as id, nome, ate::text as ate, certidoes::text[] as certidoes from certidao_dependencia
         where tenant_id = ${u.tenantId}::uuid and chave = ${chave}::uuid`));
      if (igual) {
        if (igual.nome === nome && igual.ate === d.ate && [...igual.certidoes].sort().join() === certidoes.join()) return { id: String(igual.id), repetido: true };
        throw conflito('Este pedido já foi usado para outra coisa. Feche, abra de novo e anote.', 'CHAVE_USADA');
      }
      const de = await carregarCertidoes(tx, u, null, agora);
      const escolhidas = certidoes.map((x) => this.achar(de, x));
      if (d.ate < de.hoje) throw recusa('Este dia já passou. Diga até quando vão pedir.', 'DIA_PASSOU');

      const quem = quemFaz(u);
      const [nova] = linhas(await tx.execute(sql`
        insert into certidao_dependencia (tenant_id, chave, nome, ate, certidoes, por_id, por_nome, criado_em)
        values (${u.tenantId}::uuid, ${chave}::uuid, ${nome}, ${d.ate}::date, ${listaPg(certidoes)}::uuid[], ${quem.id}::uuid, ${quem.nome},
                ${agora.toISOString()}::timestamptz)
        returning id::text as id`));
      for (const c of escolhidas) {
        await this.garantirLinha(tx, u.tenantId, c);
        // Quem depende dela a põe de volta na lista do que a empresa precisa ter.
        await this.gravar(tx, u, c, sql`precisa = true`);
        await anotar(tx, u, 'certidao', c.id, 'depende', { nome, ate: d.ate });
      }
      return { id: String(nova.id), repetido: false };
    });
    if (!repetido) await auditar(this.auditoria, u, 'dependencia', id);
    return { dependencia: await this.umaDependencia(u, id, agora), repetido };
  }

  async encerrarDependencia(u: AuthUser, id: string, corpo: unknown, agora = new Date()) {
    exigirDisponivel();
    exigirPresidente(u);
    const { versao } = lerPelaPorta(SoAVersaoDto, corpo);
    if (!UUID.test(id)) throw naoAchei('Não encontrei quem depende.', 'DEPENDENCIA_NAO_ENCONTRADA');
    const r = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const [d] = linhas(await tx.execute(sql`
        select nome, versao, encerrada_em, certidoes::text[] as certidoes from certidao_dependencia where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`));
      if (!d) throw naoAchei('Não encontrei quem depende.', 'DEPENDENCIA_NAO_ENCONTRADA');
      if (d.encerrada_em) return 'repetido' as const;
      if (Number(d.versao) !== versao) return 'mudou' as const;
      await tx.execute(sql`
        update certidao_dependencia set encerrada_em = clock_timestamp(), encerrada_por_nome = ${quemFaz(u).nome}, versao = versao + 1
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      for (const c of d.certidoes as string[]) await anotar(tx, u, 'certidao', c, 'nao_depende', { nome: d.nome });
      return 'gravou' as const;
    });
    if (r === 'mudou') throw mudou(await this.umaDependencia(u, id, agora));
    if (r === 'gravou') await auditar(this.auditoria, u, 'dependencia', id);
    return { id, encerrada: true, repetido: r === 'repetido' };
  }

  /** `null` = o dia dela já passou, ou alguém a encerrou. */
  private async umaDependencia(u: AuthUser, id: string, agora: Date) {
    const de = await carregarCertidoes(this.db, u, null, agora);
    return this.dependenciasNaTela(de, await this.fichas(u.tenantId, de.certidoes)).find((d) => d.id === id) ?? null;
  }

  // ─── As peças da gravação ────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Uma mudança só. Já está como ele pediu: devolve igual, sem gravar. Mudou desde que ele abriu: 409 com o estado de agora. `oQue` recusa
   * antes de qualquer gravação.
   */
  private async mudar(
    u: AuthUser, id: string, versao: number, agora: Date,
    oQue: (c: Certidao, tx: Executor) => null | Mudanca | Promise<Mudanca>,
  ) {
    const r = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const c = this.achar(await carregarCertidoes(tx, u, null, agora), id);
      const m = await oQue(c, tx);
      if (!m) return 'repetido' as const;
      if (c.versao !== versao) return 'mudou' as const;
      await this.garantirLinha(tx, u.tenantId, c);
      await this.gravar(tx, u, c, m.muda);
      if (m.tambem) await tx.execute(m.tambem);
      await anotar(tx, u, 'certidao', c.id, m.acao, m.detalhe);
      return 'gravou' as const;
    });
    if (r === 'mudou') throw mudou(await this.detalhe(u, null, id, agora));
    return this.depoisDeGravar(u, id, r === 'repetido', agora);
  }

  private async garantirLinha(tx: Executor, tenantId: string, c: Certidao): Promise<void> {
    await tx.execute(sql`
      insert into certidao (id, tenant_id, unidade_id, tipo)
      values (${c.id}::uuid, ${tenantId}::uuid, ${c.loja?.id ?? null}::uuid, ${c.tipo})
      on conflict do nothing`);
  }

  /** A versão sobe em toda mudança, também na que mora em outra tabela (o arquivo, a pendência). */
  private async gravar(tx: Executor, u: AuthUser, c: Certidao, muda: SQL | null): Promise<void> {
    await tx.execute(sql`
      update certidao set versao = versao + 1, atualizado_em = clock_timestamp()${muda ? sql`, ${muda}` : sql``}
       where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
  }

  private async depoisDeGravar(u: AuthUser, id: string, repetido: boolean, agora: Date) {
    if (!repetido) await auditar(this.auditoria, u, 'certidao', id.toLowerCase());
    return { certidao: await this.detalhe(u, null, id, agora), repetido };
  }
}
