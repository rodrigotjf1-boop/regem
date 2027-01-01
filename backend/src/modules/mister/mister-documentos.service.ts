import { BadRequestException, Inject, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { hojeISO, somarDias } from '../../common/data';
import { sqlUnidade } from '../../common/filtro-unidade';
import { cnpjLimpo } from '../../common/cnpj';
import { sqlCnpjLimpo } from '../../common/cnpj-sql';
import { uuidDeChave } from '../../common/id-deterministico';
import { tipoPelosBytes } from './mister-midia.regras';
import {
  ComprovanteLido,
  DadosDoLancamento,
  FRASE_DA_LEITURA_CORTADA,
  FRASES_DO_DOCUMENTO,
  MAX_TOKENS_DO_DOCUMENTO,
  MODELO_DO_DOCUMENTO_PADRAO,
  ModoDoBoleto,
  RECURSO_DO_DOCUMENTO,
  OrigemDoCampo,
  decidirDocumento,
  cupomNaInstalacao,
  documentosNaInstalacao,
  instrucoesDoDocumento,
  lerLeituraDaFoto,
} from '../../common/documento-por-foto';
import { MAX_BYTES_DA_FOTO, mimeDaFoto } from '../../common/foto-do-cliente';
import { NotaNoMister, destinosDosItens } from '../../common/nota-por-foto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { CodigosDoTexto } from '../contas-a-pagar/codigos-do-texto';
import { NAO_CONFERI, NOTA_E_COM_O_PRESIDENTE, OUTRA_FOTO_NA_SEGURADA } from '../contas-a-pagar/contas-na-conversa';
import { ContasPeloMisterService, pixLidoParaGuardar, semOsDados, type PessoaDoMister, type RespostaDaCobranca } from '../contas-a-pagar/contas-pelo-mister.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { AGENTE_DAS_FOTOS } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { FalhaDaIa, IaEmpresaService } from '../ia/ia-empresa.service';
import { MidiaDoMister, MisterEntradaService, QuemMandou, QuemTocou } from './mister-entrada.service';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { MisterNotasService } from './mister-notas.service';
import type { EscopoDoMister, ResultadoDaFerramenta } from './mister-ferramentas.service';
import { pareceGuia } from './mister-agenda';
import type { ContasDoMister } from './mister-contas';
import { DOCUMENTO_ABERTO_H, lerInformado } from './mister-documento-conversa';
import { PdfDoDocumento, gerarPdfDoDocumento, nomeDoPdf } from './documento-pdf';
import { MisterNumeroService } from './mister-numero.service';
import { Resposta } from './mister.regras';
import { MidiaService } from '../midia/midia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { TEXTOS_DA_SESSAO } from './mister-procedimentos';
import { esperaOPin } from './mister-sessao';

/** O botão de documento que não mexe em dinheiro nem mostra valor: "Mandar outra foto" / "Cancelar" (ERR-641). */
const BOTAO_SEM_EFEITO = 'outra';
const ID_DO_DOCUMENTO_NO_BOTAO = /^doc:([a-z]+):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

const DIAS_DA_LISTA = [7, 30, 90] as const;
/** Para achar o boleto pelo nome dito (M3g): minúsculas, sem acento. */
const semAcento = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
const LIMITE_DA_LISTA = 200;

/** O boleto em que o código de barras e o fornecedor já conferiram: falta saber se ele entra sem perguntar. */
export interface BoletoConferido {
  tenantId: string;
  colaboradorId: string;
  unidadeId: string | null;
  documentoId: string;
  centavos: number;
  beneficiario: string | null;
  vencimento: string | null;
  encaminhada: boolean;
}
/** `usoId` nulo: entrou como antes, sem frase (os 30 dias de quem já usava). `dito`: por que ele pergunta. */
export type PelaFrase = { entra: true; usoId: string | null } | { entra: false; dito: string | null };
export interface FraseDoBoleto {
  ligada(): boolean;
  podeEntrar(b: BoletoConferido): Promise<PelaFrase>;
  terminou(tenantId: string, usoId: string, comoFoi: 'entrou' | 'nao_entrou' | 'quem_recebe_mudou', vencimento: string | null): Promise<void>;
}

/** Um documento na parte "Documentos" (Mister na loja). A situação "pago" e "cancelado" vem da conta a pagar ligada. */
export interface DocumentoNaTela {
  id: string;
  tipo: string;
  beneficiario: string | null;
  fornecedor: string | null;
  valorCentavos: number | null;
  vencimento: string | null;
  situacao: 'confirmar' | 'falta' | 'recusado' | 'lancado' | 'desfeito' | 'pago' | 'cancelado';
  motivo: string | null;
  origem: { valor: OrigemDoCampo | null; vencimento: OrigemDoCampo | null };
  linhaDigitavel: string | null;
  quem: string | null;
  telefoneFinal: string | null;
  criadoEm: string;
  respondidoEm: string | null;
  tituloId: string | null;
  podeDesfazer: boolean;
  /** Só da nota do fornecedor (M3b.3): o número, as parcelas e cada item com o destino — a mesma linha da conversa. */
  nota: {
    numero: string | null;
    parcelas: number;
    noEstoque: number;
    itens: ReturnType<typeof destinosDosItens>;
    recebimentoId: string | null;
    /** Versão 6, M6h: o cupom fiscal de compra e a resposta ao "Como deseja lançar?". */
    especie: 'nota' | 'cupom';
    comoLancar: 'despesa' | 'estoque' | null;
  } | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

const PREFIXO_DO_BOTAO = 'doc:';
const PRAZO_DA_IA_MS = 40_000;
const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Rodada 7, MIS-F-08: o `lancar` achou o mesmo código de barras já lançado na empresa (mig 518). */
const JA_LANCADO = 'ja_lancado' as const;
/** Outro toque (ou a outra metade de uma corrida) já terminou este lançamento: nada novo foi feito agora. */
const JA_FEITO = 'ja_feito' as const;
/**
 * A chave ESTÁVEL da conta a pagar de um documento (FIN-R6-02 da auditoria de 30/11/2026): a criação da conta é idempotente
 * pela chave (FIN-R3-06) — o toque que retoma um lançamento interrompido acha a MESMA conta, nunca uma segunda.
 */
export const chaveDoDocumento = (documentoId: string) => `mister-doc-${documentoId}`;

/** O resumo da nota para a tela: sem as sugestões nem os ids dos insumos (só o que a gaveta mostra). */
function resumoDaNota(n: NotaNoMister, recebimentoId: string | null): NonNullable<DocumentoNaTela['nota']> {
  return {
    numero: n.numero ?? null,
    parcelas: Math.max(1, Array.isArray(n.duplicatas) ? n.duplicatas.length : 0),
    noEstoque: n.itens.filter((x) => x.estado === 'ligado').length,
    itens: destinosDosItens(n),
    recebimentoId: recebimentoId ?? null,
    especie: n.especie === 'cupom' ? 'cupom' : 'nota',
    comoLancar: n.comoLancar ?? null,
  };
}

/** `pago` = "Já paguei" do aviso de vencimento (M3a parte 4); `reabrir` = o "Desfazer" dele; `pdf` = "Ver o PDF" (4b). */
type AcaoDoBotao = 'lancar' | 'outra' | 'desfazer' | 'pago' | 'reabrir' | 'pdf';
/** "doc:<ação>:<id do documento>". */
export function lerBotaoDoDocumento(botaoId: unknown): { acao: AcaoDoBotao; documentoId: string } | null {
  const m = /^doc:(lancar|outra|desfazer|pago|reabrir|pdf):(.+)$/.exec(String(botaoId ?? ''));
  return m && UUID.test(m[2]) ? { acao: m[1] as AcaoDoBotao, documentoId: m[2] } : null;
}
const botao = (acao: AcaoDoBotao, id: string, titulo: string) => ({ id: `${PREFIXO_DO_BOTAO}${acao}:${id}`, titulo });
/** Os botões do lançamento feito: "Desfazer" e "Ver o PDF" (4b). */
const botoesDoLancado = (id: string) => [botao('desfazer', id, 'Desfazer'), botao('pdf', id, 'Ver o PDF')];

/**
 * OS DOCUMENTOS POR FOTO DO MISTER (M3a, mig 439 — versão 3 do protótipo aprovada em 17/11/2026, conversas 11 a 13).
 *
 * O presidente manda a foto (ou o PDF) de um boleto ou conta pelo WhatsApp do Mister. Daqui: baixar (a credencial da
 * distribuição), a IA ler (o modelo mais forte, pela porta ÚNICA da IA da empresa, com o medidor no recurso
 * `mister_documento`), o código conferir (`decidirDocumento` → `lerBoleto`) e:
 *   · lançar sozinho (o boleto bancário conferido, de fornecedor cadastrado) — com "Desfazer";
 *   · perguntar "Lanço?" (conta de consumo, sem código, fornecedor novo) — "Lançar" / "Mandar outra foto";
 *   · pedir outra foto, ou dizer que não é documento, ou que a nota é da próxima parte.
 * A conta a pagar sai pelo MESMO `FinanceiroService.criar` da tela (com `origem: 'mister'`), e o "Desfazer" é o MESMO
 * `cancelar` (só a conta ainda em aberto). Uma leitura por foto (a entrada já não repete a mensagem; o índice no `wamid`
 * também segura). A foto não é guardada.
 *
 * NASCE DESLIGADO: só com `MISTER_DOCUMENTOS=1` na nuvem (o dono liga). Desligado, a foto segue como antes ("só leio
 * texto"). Por enquanto só o presidente lança (como a autorização das propostas).
 */
@Injectable()
export class MisterDocumentosService implements OnModuleInit {
  private readonly logger = new Logger('MisterDocumentos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly numero: MisterNumeroService,
    private readonly ia: IaEmpresaService,
    private readonly financeiro: FinanceiroService,
    private readonly conversa: MisterConversaConfigService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly auditoria?: AuditoriaService,
    // M3b: a nota do fornecedor (a leitura dos itens, as perguntas e o lançamento pelo recebimento) mora à parte.
    @Optional() private readonly notas?: MisterNotasService,
    // 27/11/2026 (pedido do dono): a foto do boleto, da conta ou da nota fica guardada na conta a pagar que o Mister lança.
    @Optional() private readonly midia?: MidiaService,
    // ERR-641: a sessão com PIN (a mesma régua e o mesmo link do "Autorizar" das propostas).
    @Optional() private readonly propostas?: MisterPropostasService,
    // A parada do leitor de fotos (fase 3 dos agentes). Sem ele (os testes antigos), nunca parado.
    @Optional() private readonly agentes?: AgentesService,
    // As contas a pagar conferidas (C1, `CONTAS_CONFERIDAS`): ligadas, quem recebe é conferido antes de qualquer lançamento.
    @Optional() private readonly contas?: ContasPeloMisterService,
  ) {}

  /** A conferência de quem recebe, quando ligada. Desligada (o padrão), o caminho é o de sempre. */
  private get conferidas(): ContasPeloMisterService | null {
    return this.contas?.ligada() ? this.contas : null;
  }

  // Quem manda conta, os botões e o comprovante (C3) moram no `MisterContasService`, que se apresenta aqui.
  private pelaConversa: ContasDoMister | null = null;
  registrarContas(f: ContasDoMister): void {
    this.pelaConversa = f;
  }

  // A frase que o presidente assinou (`mister/autorizacoes/boleto.service.ts`): é ela que diz se o boleto que conferiu entra sem perguntar.
  private frase: FraseDoBoleto | null = null;
  registrarFrase(f: FraseDoBoleto): void {
    this.frase = f;
  }

  // A guia de imposto (fase O3) é da agenda: devolve se ela respondeu. O que ela não reconhece segue como conta a pagar.
  private agenda: ((quem: QuemMandou, midia: MidiaDoMister, bytes: Buffer) => Promise<boolean>) | null = null;
  registrarAgenda(f: (quem: QuemMandou, midia: MidiaDoMister, bytes: Buffer) => Promise<boolean>): void {
    this.agenda = f;
  }

  /** A pessoa pela régua das contas: o nível, a loja e se vê valores. Nulo = ela não manda conta (o gerente sem "Financeiro"). */
  private async pessoaDasContas(p: { tenantId: string; colaboradorId: string }, nivel: string | null | undefined): Promise<PessoaDoMister | null> {
    const v = this.conferidas ? await this.pelaConversa?.quemManda({ tenantId: p.tenantId, colaboradorId: p.colaboradorId }) : null;
    return v ?? (nivel === 'presidente' ? { tenantId: p.tenantId, colaboradorId: p.colaboradorId } : null);
  }

  /**
   * ERR-641 (rodada 7 de segurança, MIS-A-04): com a sessão com PIN ligada e o PIN desta pessoa vencido, o documento espera
   * o PIN — a foto (que mostra o valor e pode lançar sozinha) e os botões que lançam, pagam, desfazem, escolhem ou mostram o
   * PDF. A MESMA régua do "Autorizar" das propostas (`sessaoPendente`, que manda o link). Devolve se esperou: a pessoa já
   * foi avisada e nada foi lido nem gravado.
   */
  private esperarOPin(tenantId: string, colaboradorId: string, telefone: string, texto: string): Promise<boolean> {
    return esperaOPin(this.db, this.propostas, (t) => this.falar(telefone, { texto: t }), { tenantId, colaboradorId, telefone, texto });
  }

  /**
   * O toque num botão de documento espera o PIN? O do presidente da empresa do documento e, com a conferência das contas ligada, o
   * "Tentar de novo" do gerente que mandou a conta (os outros recebem a recusa de sempre).
   */
  private async botaoEsperaOPin(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const m = ID_DO_DOCUMENTO_NO_BOTAO.exec(botaoId);
    if (!m || m[1] === BOTAO_SEM_EFEITO || !quem.vinculos.length) return false;
    const [d] = linhas(
      await this.db.execute(sql`
        select tenant_id::text as "tenantId" from mister_documento
         where id = ${m[2]}::uuid and tenant_id in (${sql.join(quem.vinculos.map((v) => sql`${v.tenantId}::uuid`), sql`, `)})`),
    );
    const v = d && quem.vinculos.find((x) => x.tenantId === d.tenantId);
    if (!v || (v.nivel !== 'presidente' && !(this.conferidas && m[1] === 'lancar'))) return false;
    return this.esperarOPin(v.tenantId, v.colaboradorId, quem.telefone, TEXTOS_DA_SESSAO.botaoPedePin);
  }

  /**
   * Guarda a foto (imagem; o PDF fica de fora) na mídia da empresa e devolve o endereço, que vai para a conta a pagar no
   * lançamento (`foto_ref`, o mesmo campo da tela). Nunca derruba a leitura: sem a mídia, a conta entra sem a foto.
   */
  private async guardarFoto(tenantId: string, buffer: Buffer, tipo: string): Promise<string | null> {
    if (!this.midia || !tipo.startsWith('image/')) return null;
    try {
      const r: any = await this.midia.uploadBuffer(tenantId, buffer);
      const url = typeof r === 'string' ? r : (r?.url ?? r?.publicUrl ?? null);
      return typeof url === 'string' && url ? url.slice(0, 500) : null;
    } catch (e: any) {
      this.logger.warn(`documento de ${tenantId.slice(0, 8)}: a foto não foi guardada — ${e?.message ?? e}`);
      return null;
    }
  }

  /** MIS-F-02: a foto que subiu e não ficou ligada a nada (a mesma mensagem lida de novo) sai do armazenamento. */
  private async descartarFoto(fotoRef: string | null): Promise<void> {
    if (!fotoRef || typeof (this.midia as any)?.remover !== 'function') return;
    await this.midia!.remover(fotoRef).catch(() => false);
  }

  /** A foto e os botões chegam pela entrada do WhatsApp, que mora no módulo de baixo. */
  onModuleInit(): void {
    this.entrada?.registrarDocumento((quem, midia, wamid) => this.receber(quem, midia, wamid));
    // Versão 10, C1a: o valor e o vencimento ditos na conversa chegam pela ferramenta da IA (`documento_em_andamento`).
    this.notas?.registrarBoleto((e, acao, en) => this.boletoPelaConversa(e, acao, en));
    this.entrada?.registrarBotao(PREFIXO_DO_BOTAO, (botaoId, quem) => this.responderBotao(botaoId, quem));
  }

  /** A leitura de documentos está ligada nesta nuvem? (A regra mora em `documentosNaInstalacao`: a tela lê a mesma.) */
  ligado(): boolean {
    return documentosNaInstalacao();
  }

  modelo(): string {
    return String(process.env.MISTER_DOCUMENTOS_MODELO ?? '').trim() || MODELO_DO_DOCUMENTO_PADRAO;
  }

  /** O jeito de lançar o boleto conferido: o ajuste da empresa em "Avisos e relatórios › Conversa" (mig 440). */
  protected async modoDoBoleto(tenantId: string): Promise<ModoDoBoleto> {
    return (await this.conversa.daEmpresa(tenantId)).documentosModo;
  }

  // ───────────────────────────── a foto ──────────────────────────

  /** `'parada'`: o leitor de fotos está parado (ou parou no meio da leitura). Nada foi gravado, e a entrada diz a frase. */
  async receber(quem: QuemMandou, midia: MidiaDoMister, wamid: string | null): Promise<boolean | 'parada'> {
    if (!this.ligado()) return false;
    const tipo = midia.tipo === 'imagem' ? mimeDaFoto(midia.mime) : String(midia.mime ?? '').toLowerCase().startsWith('application/pdf') ? 'application/pdf' : null;
    // Figurinha, áudio, planilha: não é com os documentos (segue como antes).
    if (!tipo) return false;
    // A empresa desligou "Lançar boletos e notas por foto": a foto segue como antes ("só leio texto").
    if (!(await this.conversa.daEmpresa(quem.tenantId)).documentosLigado) return false;
    // Com a conferência das contas ligada, o gerente com "Financeiro" manda a conta da loja dele; o resto continua com o presidente.
    const pessoa = await this.pessoaDasContas(quem, quem.nivel);
    if (!pessoa) {
      await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.soPresidente });
      return true;
    }
    if (await this.agentes?.parado(AGENTE_DAS_FOTOS, quem)) return 'parada';
    // ERR-641: a sessão com PIN vencida — antes de baixar e de ler (nem a IA é paga à toa).
    if (await this.esperarOPin(quem.tenantId, quem.colaboradorId, quem.telefone, TEXTOS_DA_SESSAO.fotoPedePin)) return true;
    if (!(await this.ia.temAcesso(quem.tenantId))) {
      await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.semIa });
      return true;
    }
    const arquivo = await this.numero.baixarMidia(midia.id);
    if (!arquivo || !arquivo.buffer.length || arquivo.buffer.length > MAX_BYTES_DA_FOTO) {
      await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.outraFoto('ilegivel') });
      return true;
    }

    let texto: string;
    let cortada = false;
    // MIS-F-04 (ERR-658): o tipo pelos bytes, não pelo declarado (o PNG declarado como JPEG era recusado pela IA).
    const real = tipoPelosBytes(arquivo.buffer, tipo);
    const bloco =
      real === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: arquivo.buffer.toString('base64') } }
        : { type: 'image', source: { type: 'base64', media_type: real, data: arquivo.buffer.toString('base64') } };
    try {
      const r = await this.ia.pedir(quem.tenantId, {
        recurso: RECURSO_DO_DOCUMENTO,
        unidadeId: quem.unidadeId,
        modelo: this.modelo(),
        maxTokens: MAX_TOKENS_DO_DOCUMENTO,
        system: instrucoesDoDocumento(cupomNaInstalacao(), !!this.conferidas),
        messages: [{ role: 'user', content: [bloco, { type: 'text', text: 'Leia este documento.' }] }],
        prazoMs: PRAZO_DA_IA_MS,
      });
      texto = r.texto;
      cortada = r.parou === 'max_tokens';
    } catch (e: any) {
      if (e instanceof FalhaDaIa && e.motivo === 'agente_parado') return 'parada';
      this.logger.warn(`documento de ${quem.tenantId.slice(0, 8)}: a IA não leu (${e instanceof FalhaDaIa ? e.motivo : e?.message ?? e})`);
      await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.semIa });
      return true;
    }
    // Parou enquanto a IA lia: nada é gravado nem lançado.
    if (await this.agentes?.parado(AGENTE_DAS_FOTOS, quem)) return 'parada';
    if (cortada) {
      this.logger.warn(`documento de ${quem.tenantId.slice(0, 8)}: a leitura parou no teto de ${MAX_TOKENS_DO_DOCUMENTO} tokens`);
      await this.registrar(quem, wamid, { tipo: 'outro', situacao: 'recusado', motivo: 'leitura_cortada' });
      await this.falar(quem.telefone, { texto: FRASE_DA_LEITURA_CORTADA });
      return true;
    }

    const leitura = lerLeituraDaFoto(texto);
    if (!leitura) {
      await this.registrar(quem, wamid, { tipo: 'outro', situacao: 'recusado', motivo: 'leitura_fora_do_formato' });
      await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.outraFoto('ilegivel') });
      return true;
    }
    // C3: a foto é o comprovante de um pagamento já feito. Só com a conferência ligada (é ela que pede este campo à IA).
    if (leitura.comprovante && this.conferidas && this.pelaConversa) {
      // Dar baixa e pedir a devolução são com o presidente: do gerente, nada é guardado.
      const id = pessoa.nivel === 'gerente' ? '' : await this.guardarComprovante(quem, wamid, leitura.comprovante, arquivo.buffer, tipo);
      if (id !== null) await this.falar(quem.telefone, await this.pelaConversa.comprovante(pessoa, leitura.comprovante, id));
      return true;
    }
    if (this.agenda && pareceGuia(leitura) && (await this.agenda(quem, midia, arquivo.buffer))) return true;
    const achado = await this.fornecedorDe(quem.tenantId, leitura.cnpj, leitura.beneficiario);
    // MIS-F-06: com o CNPJ lido diferente do cadastrado, o fornecedor achado pelo nome NÃO é ligado ao documento.
    const fornecedor = achado && achado.como !== 'cnpj_diferente' ? achado.id : null;
    const decisao = decidirDocumento(leitura, achado?.como ?? null, await this.modoDoBoleto(quem.tenantId));
    // 27/11/2026: a leitura que vira conta (boleto, conta, nota) guarda a foto, para ela ir à conta a pagar no lançamento.
    // MIS-F-02 (ERR-658): a nota guarda a foto só depois da segunda leitura valer (a função vai ao serviço das notas).
    const fotoRef =
      decisao.acao === 'perguntar' || decisao.acao === 'confirmar' || decisao.acao === 'lancar' ? await this.guardarFoto(quem.tenantId, arquivo.buffer, tipo) : null;
    // Para a conferência de quem recebe: o Pix como a foto trouxe (também o que está em outro nome) e se a mensagem é de outra pessoa.
    const mais = this.conferidas
      ? { ...pixLidoParaGuardar(leitura.pix), ...(midia.encaminhada ? { encaminhada: true } : {}), ...(leitura.avisoDeCorte ? { avisoDeCorte: leitura.avisoDeCorte } : {}) }
      : undefined;
    // Com as autorizações ligadas, tudo conferir não basta: quem diz que entra sem perguntar é a frase assinada. Guardado como pergunta antes.
    const frase = decisao.acao === 'lancar' && pessoa.nivel !== 'gerente' && this.frase?.ligada() ? this.frase : null;
    const sozinho = frase ? 'sem_autorizacao' : 'sozinho';
    const pelaFrase = (documentoId: string, d: DadosDoLancamento): Promise<PelaFrase> =>
      frase!.podeEntrar({
        tenantId: quem.tenantId, colaboradorId: quem.colaboradorId, unidadeId: quem.unidadeId, documentoId, centavos: d.valorCentavos ?? 0, beneficiario: d.beneficiario, vencimento: d.vencimento,
        encaminhada: midia.encaminhada === true,
      });
    // Com ela ligada, a foto não lança nem pergunta "Lanço?": a conta entra (se tudo confere), espera na tela ou fica segurada.
    if (this.conferidas && (decisao.acao === 'confirmar' || decisao.acao === 'lancar')) {
      const id = await this.registrar(quem, wamid, {
        tipo: decisao.dados.tipo, situacao: 'confirmar', motivo: decisao.acao === 'lancar' ? sozinho : decisao.porque, dados: decisao.dados, fornecedorId: fornecedor, fotoRef, mais,
      });
      if (!id) {
        await this.descartarFoto(fotoRef);
        return true;
      }
      const f = frase ? await pelaFrase(id, decisao.dados) : null;
      const { resposta, como } = await this.conferirEResponder(pessoa, id);
      if (f?.entra && f.usoId)
        await frase!.terminou(quem.tenantId, f.usoId, como === 'lancada' ? 'entrou' : como === 'segurada' ? 'quem_recebe_mudou' : 'nao_entrou', decisao.dados.vencimento);
      await this.falar(quem.telefone, f && !f.entra && f.dito && como === 'conferir' ? { ...resposta, texto: `${resposta.texto}\n\n${f.dito}` } : resposta);
      return true;
    }

    switch (decisao.acao) {
      case 'nota':
        if (quem.nivel !== 'presidente') {
          await this.descartarFoto(fotoRef);
          await this.falar(quem.telefone, { texto: NOTA_E_COM_O_PRESIDENTE });
          return true;
        }
        // M3b: com as notas ligadas, a leitura dos itens e a conversa (sempre pergunta antes de lançar).
        if (this.notas?.ligadas()) {
          return (await this.notas.receber(quem, wamid, bloco, this.modelo(), () => this.guardarFoto(quem.tenantId, arquivo.buffer, tipo))) ?? true;
        }
        await this.registrar(quem, wamid, { tipo: 'nota', situacao: 'recusado', motivo: 'nota' });
        await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.nota });
        return true;
      case 'nao_e_documento':
        await this.registrar(quem, wamid, { tipo: 'outro', situacao: 'recusado', motivo: 'nao_e_documento' });
        await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.naoEDocumento });
        return true;
      case 'outra_foto':
        await this.registrar(quem, wamid, { tipo: leitura.tipo, situacao: 'recusado', motivo: decisao.porque });
        await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.outraFoto(decisao.porque) });
        return true;
      case 'perguntar':
        if (!(await this.registrar(quem, wamid, { tipo: decisao.dados.tipo, situacao: 'falta', motivo: decisao.falta.join(','), dados: decisao.dados, fornecedorId: fornecedor, fotoRef, mais })))
          await this.descartarFoto(fotoRef);
        await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.perguntar(decisao.falta) });
        return true;
      case 'confirmar': {
        const id = await this.registrar(quem, wamid, { tipo: decisao.dados.tipo, situacao: 'confirmar', motivo: decisao.porque, dados: decisao.dados, fornecedorId: fornecedor, fotoRef });
        if (!id) return this.descartarFoto(fotoRef).then(() => true);
        await this.falar(quem.telefone, {
          texto: FRASES_DO_DOCUMENTO.confirmar(decisao.dados, decisao.porque),
          botoes: [botao('lancar', id, 'Lançar'), botao('outra', id, 'Mandar outra foto')],
        });
        return true;
      }
      case 'lancar': {
        const id = await this.registrar(quem, wamid, { tipo: decisao.dados.tipo, situacao: 'confirmar', motivo: sozinho, dados: decisao.dados, fornecedorId: fornecedor, fotoRef });
        if (!id) return this.descartarFoto(fotoRef).then(() => true);
        const f = frase ? await pelaFrase(id, decisao.dados) : null;
        if (f && !f.entra) {
          await this.falar(quem.telefone, {
            texto: FRASES_DO_DOCUMENTO.confirmar(decisao.dados, 'modo', f.dito),
            botoes: [botao('lancar', id, 'Lançar'), botao('outra', id, 'Mandar outra foto')],
          });
          return true;
        }
        const titulo = await this.lancar(id, quem.tenantId, quem.colaboradorId, quem.unidadeId);
        if (f?.entra && f.usoId) await frase!.terminou(quem.tenantId, f.usoId, titulo && titulo !== JA_LANCADO ? 'entrou' : 'nao_entrou', decisao.dados.vencimento);
        if (titulo === JA_LANCADO) {
          await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.jaNasContas });
          return true;
        }
        if (!titulo) {
          // Não lançou (a conta a pagar foi recusada): fica para a pessoa decidir.
          await this.falar(quem.telefone, {
            texto: FRASES_DO_DOCUMENTO.confirmar(decisao.dados, 'modo'),
            botoes: [botao('lancar', id, 'Lançar'), botao('outra', id, 'Mandar outra foto')],
          });
          return true;
        }
        await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.lancado(decisao.dados), botoes: botoesDoLancado(id) });
        return true;
      }
    }
  }

  /** O comprovante fica guardado com a foto: é a prova da baixa e, se o dinheiro foi para outro, a do pedido no banco. Nulo = já tinha sido lido. */
  private async guardarComprovante(quem: QuemMandou, wamid: string | null, lido: ComprovanteLido, imagem: Buffer, tipo: string): Promise<string | null> {
    const fotoRef = await this.guardarFoto(quem.tenantId, imagem, tipo);
    const id = await this.registrar(quem, wamid, { tipo: 'outro', situacao: 'recusado', motivo: 'comprovante', fotoRef, mais: { comprovante: lido } });
    if (!id) await this.descartarFoto(fotoRef);
    return id;
  }

  /**
   * O que a conferência de quem recebe fez com este documento, para dizer à pessoa. Só a conta que entrou tem "Desfazer" e "Ver o PDF"; os
   * botões da segurada e da que falta conferir são do `MisterContasService`, por quem recebe.
   */
  private async conferirEResponder(p: PessoaDoMister, documentoId: string, naTela = false): Promise<{ resposta: Resposta; como: RespostaDaCobranca['como'] | 'falhou' }> {
    try {
      const r = await this.contas!.conferirODocumento(p, documentoId, uuidDeChave('criar-titulo', p.tenantId, chaveDoDocumento(documentoId)));
      if (r.como === 'respondido') return { como: r.como, resposta: { texto: FRASES_DO_DOCUMENTO.jaRespondido } };
      if (r.como === 'lancada') {
        await this.auditar(p.tenantId, p.colaboradorId, 'mister_documento_lancado', documentoId, { titulo: r.tituloId, valor: (r.valorCentavos ?? 0) / 100 });
        return { como: r.como, resposta: { texto: r.texto, botoes: botoesDoLancado(documentoId) } };
      }
      if (this.pelaConversa) return { como: r.como, resposta: await this.pelaConversa.responder(p, r, documentoId, naTela) };
      return { como: r.como, resposta: r.como === 'conferir' && r.dele ? { texto: r.texto, botoes: [botao('outra', documentoId, 'Mandar outra foto')] } : { texto: r.texto } };
    } catch (e: any) {
      this.logger.error(`documento ${documentoId}: a conferência de quem recebe falhou — ${semOsDados(e)}`);
      return { como: 'falhou', resposta: { texto: NAO_CONFERI, botoes: [botao('lancar', documentoId, 'Tentar de novo')] } };
    }
  }

  /**
   * A cobrança que chegou ESCRITA (a mensagem colada ou encaminhada): entra pelo mesmo caminho da foto, sempre como dado de outra pessoa, e
   * nunca vira conta sozinha. A mesma mensagem, mostrada de novo, cai no mesmo documento.
   */
  async cobrancaPorMensagem(
    p: PessoaDoMister,
    c: { lojaId: string | null; escrito: string; codigos: CodigosDoTexto; beneficiario: string | null; valorCentavos: number | null; vencimento: string | null; naTela: boolean },
  ): Promise<{ resposta: Resposta; como: RespostaDaCobranca['como'] | 'falhou'; documentoId: string }> {
    const { boleto, pix, cnpj } = c.codigos;
    const marca = createHash('sha256').update([p.tenantId, p.colaboradorId, c.escrito.replace(/\s+/g, ' ').trim()].join('|')).digest('hex');
    const wamid = `msg:${marca.slice(0, 40)}`;
    const achado = await this.fornecedorDe(p.tenantId, cnpj, c.beneficiario);
    const dados: DadosDoLancamento = {
      tipo: boleto && !boleto.codigoDeBarras.startsWith('8') ? 'boleto' : 'conta',
      valorCentavos: c.valorCentavos,
      vencimento: c.vencimento,
      beneficiario: c.beneficiario,
      cnpj,
      boleto,
      origem: { valor: c.valorCentavos == null ? null : boleto?.valorCentavos || pix?.valorCentavos ? 'codigo' : 'ia', vencimento: c.vencimento == null ? null : boleto?.vencimento ? 'codigo' : 'ia' },
    };
    const novo = await this.registrar({ tenantId: p.tenantId, colaboradorId: p.colaboradorId, unidadeId: c.lojaId, telefone: null }, wamid, {
      tipo: dados.tipo, situacao: 'confirmar', motivo: 'por_mensagem', dados, fornecedorId: achado && achado.como !== 'cnpj_diferente' ? achado.id : null,
      mais: { ...pixLidoParaGuardar(pix?.copiaECola), encaminhada: true },
    });
    const documentoId = novo ?? String(linhas(await this.db.execute(sql`select id::text as id from mister_documento where wamid = ${wamid} and tenant_id = ${p.tenantId}::uuid`))[0]?.id ?? '');
    return { ...(await this.conferirEResponder(p, documentoId, c.naTela)), documentoId };
  }

  // ───────────────────────────── os botões ──────────────────────────

  async responderBotao(botaoId: string, quem: QuemTocou): Promise<boolean> {
    // ERR-641: o toque que lança, paga, desfaz, escolhe o insumo ou mostra o PDF espera o PIN (a sessão vencida) — antes de
    // qualquer dono do botão. Só o "Mandar outra foto" / "Cancelar" passa (não mexe em dinheiro).
    if (await this.botaoEsperaOPin(String(botaoId ?? ''), quem)) return true;
    // M3b: a escolha do insumo de um item da nota ("doc:ni:…") é do serviço das notas.
    if (String(botaoId ?? '').startsWith('doc:ni:')) return this.notas ? this.notas.escolher(botaoId, quem) : false;
    // Versão 6, M6h: o "Como deseja lançar?" do cupom fiscal ("doc:cl:…") também é do serviço das notas.
    if (String(botaoId ?? '').startsWith('doc:cl:')) return this.notas ? this.notas.comoLancar(botaoId, quem) : false;
    // P4 de "Pedidos e recebimento": "Receber o pedido" / "Não é deste pedido" e "Lançar no estoque" / "Só marcar recebido".
    if (String(botaoId ?? '').startsWith('doc:pd:')) return this.notas ? this.notas.pedidoDaNota(botaoId, quem) : false;
    // L2b: o "Lançar assim" da nota cuja soma não fecha ("doc:ns:…").
    if (String(botaoId ?? '').startsWith('doc:ns:')) return this.notas ? this.notas.lancarAssim(botaoId, quem) : false;
    // O "Deixar fora" da bebida destilada, que não entra no estoque por foto ("doc:sd:…").
    if (String(botaoId ?? '').startsWith('doc:sd:')) return this.notas ? this.notas.deixarForaODestilado(botaoId, quem) : false;
    // Versão 9, O1: o "Aceitar as sugestões" da nota ligada pela IA ("doc:ia:…").
    if (String(botaoId ?? '').startsWith('doc:ia:')) return this.notas ? this.notas.aceitarSugestoes(botaoId, quem) : false;
    // M3g: o "Desfazer" da correção do vencimento.
    if (String(botaoId ?? '').startsWith('doc:volta:')) return this.desfazerCorrecao(String(botaoId), quem);
    const b = lerBotaoDoDocumento(botaoId);
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!b || !empresas.length) return false;
    const d = await this.documentoDoBotao(b.documentoId, empresas);
    if (!d) return false;
    const v = quem.vinculos.find((x) => x.tenantId === d.tenantId)!;
    // Do gerente, só o "Tentar de novo" da conta que ele mesmo mandou.
    const pessoa = v.nivel === 'presidente' || (b.acao === 'lancar' && d.tipo !== 'nota' && d.colaboradorId === v.colaboradorId) ? await this.pessoaDasContas(v, v.nivel) : null;
    if (!pessoa) {
      await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.soPresidente });
      return true;
    }

    // O "Lançar" de uma foto já lida, com o leitor parado: ela fica esperando, sem lançar. O lançamento que já tinha começado
    // ("lancado", ainda sem a conta) segue e termina.
    if (b.acao === 'lancar' && d.situacao !== 'lancado' && (await this.agentes?.parado(AGENTE_DAS_FOTOS, { tenantId: d.tenantId, unidadeId: d.unidadeId ?? null }))) {
      await this.entrada?.dizerFotosParadas({ tenantId: d.tenantId, telefone: quem.telefone }, quem.wamid, true);
      return true;
    }

    // M3b: a nota do fornecedor só tem "Lançar" e "Cancelar"; o resto (desfazer, pagar, PDF) é do boleto.
    if (d.tipo === 'nota') {
      // M6h: o "Desfazer" do cupom lançado como só despesa (o pagamento estornado e a conta cancelada).
      if (b.acao === 'desfazer' && this.notas && d.especie === 'cupom' && d.comoLancar === 'despesa') {
        const r = await this.notas.desfazerCupom(d, v.colaboradorId);
        await this.falar(quem.telefone, {
          texto: r === 'feito' ? 'Desfeito: a despesa do cupom saiu das contas.' : r === 'nao_da' ? FRASES_DO_DOCUMENTO.naoDaParaDesfazer : FRASES_DO_DOCUMENTO.jaRespondido,
        });
        return true;
      }
      if (b.acao === 'lancar' && this.notas) {
        await this.falar(quem.telefone, await this.notas.lancar(d.id, d.tenantId, v.colaboradorId, d.unidadeId ?? null));
        return true;
      }
      if (b.acao === 'outra') {
        const [mudou] = linhas(
          await this.db.execute(sql`
            update mister_documento set situacao = 'recusado', motivo = 'cancelado', respondido_em = now(), atualizado_em = clock_timestamp()
             where id = ${d.id}::uuid and situacao in ('confirmar', 'falta') returning id`),
        );
        await this.falar(quem.telefone, { texto: mudou ? 'Certo: não lancei a nota.' : FRASES_DO_DOCUMENTO.jaRespondido });
        return true;
      }
      await this.falar(quem.telefone, { texto: `A nota entrou pelo ${d.peloPedido ? 'Estoque › Pedidos' : 'Estoque › Recebimento'}: o que mudar nela é por lá.` });
      return true;
    }

    if (b.acao === 'lancar') {
      // "lancado" SEM a conta ligada é o lançamento que parou no meio (FIN-R6-02): o toque retoma.
      if (d.situacao !== 'confirmar' && !(d.situacao === 'lancado' && !d.tituloId)) {
        await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.jaRespondido });
        return true;
      }
      // O "Lançar" de uma mensagem de antes, ou o "Tentar de novo": com a conferência ligada, quem recebe se confere primeiro.
      if (this.conferidas) {
        await this.falar(quem.telefone, (await this.conferirEResponder(pessoa, d.id, !quem.wamid)).resposta);
        return true;
      }
      const titulo = await this.lancar(d.id, d.tenantId, v.colaboradorId, d.unidadeId ?? null);
      if (!titulo || titulo === JA_LANCADO || titulo === JA_FEITO) {
        await this.falar(quem.telefone, { texto: titulo === JA_LANCADO ? FRASES_DO_DOCUMENTO.jaNasContas : FRASES_DO_DOCUMENTO.jaRespondido });
        return true;
      }
      const [dados] = linhas(await this.db.execute(sql`select dados from mister_documento where id = ${d.id}::uuid`));
      await this.falar(quem.telefone, {
        texto: `Lancei nas contas a pagar${dados?.dados?.vencimento ? `, para ${String(dados.dados.vencimento).slice(8, 10)}/${String(dados.dados.vencimento).slice(5, 7)}` : ''}.`,
        botoes: botoesDoLancado(d.id),
      });
      return true;
    }

    // "Ver o PDF" (4b): o boleto lançado em PDF, mandado pelo número do Mister (o toque abriu a janela de 24 horas).
    if (b.acao === 'pdf') {
      const arquivo = await this.pdf(d.tenantId, d.id);
      if (!arquivo) {
        await this.falar(quem.telefone, { texto: 'O PDF é do boleto lançado: este documento não foi lançado.' });
        return true;
      }
      try {
        await this.numero.enviarDocumento(quem.telefone, arquivo.pdf, arquivo.nome, arquivo.legenda);
        await this.auditar(d.tenantId, v.colaboradorId, 'mister_documento_pdf', d.id, { arquivo: arquivo.nome });
      } catch (e: any) {
        this.logger.warn(`documento ${d.id}: o PDF não saiu — ${e?.message ?? e}`);
        await this.falar(quem.telefone, { texto: 'Não consegui mandar o PDF agora. Tente de novo em instantes.' });
      }
      return true;
    }

    if (b.acao === 'outra') {
      // A cobrança que já virou conta (a conferir) sai junto, para a foto nova entrar no lugar; a segurada fica.
      const daConta = this.conferidas && d.situacao === 'confirmar' ? await this.conferidas.outraFoto({ tenantId: d.tenantId, colaboradorId: v.colaboradorId }, d.id) : 'sem_conta';
      if (daConta === 'segurada') {
        await this.falar(quem.telefone, { texto: OUTRA_FOTO_NA_SEGURADA });
        return true;
      }
      const [mudou] =
        daConta === 'sem_conta'
          ? linhas(
              await this.db.execute(sql`
                update mister_documento set situacao = 'recusado', motivo = 'outra_foto', respondido_em = now(), atualizado_em = clock_timestamp()
                 where id = ${d.id}::uuid and situacao = 'confirmar' returning id`),
            )
          : [daConta === 'saiu'];
      await this.falar(quem.telefone, { texto: mudou ? 'Certo: manda a outra foto, com o documento inteiro, de perto e com luz.' : FRASES_DO_DOCUMENTO.jaRespondido });
      return true;
    }

    // "Já paguei" e o "Desfazer" dele (M3a parte 4): o MESMO pagar e o MESMO estornar da tela das contas a pagar, que
    // fazem uma vez só (a troca condicional da situação — ERR-506).
    if (b.acao === 'pago') {
      await this.falar(quem.telefone, await this.marcarPago(d, v.colaboradorId));
      return true;
    }
    if (b.acao === 'reabrir') {
      await this.falar(quem.telefone, await this.reabrir(d, v.colaboradorId));
      return true;
    }

    // Desfazer: o mesmo caminho do botão da tela.
    const r = await this.desfazer(d, v.colaboradorId, 'presidente');
    await this.falar(quem.telefone, {
      texto: r === 'feito' ? FRASES_DO_DOCUMENTO.desfeito : r === 'nao_da' || d.situacao === 'desfeito' ? FRASES_DO_DOCUMENTO.naoDaParaDesfazer : FRASES_DO_DOCUMENTO.jaRespondido,
    });
    return true;
  }

  // ───────────────────── versão 10, C1a: o boleto e a conta pela conversa ─────────────────────

  /**
   * A conversa 13, agora pela IA: o boleto ou a conta que esperava o valor ou o vencimento recebe o que a pessoa disse, do
   * jeito que ela disse ("vence dia 30, 480 reais") — quem entende a frase é a IA, que chama `documento_em_andamento` com
   * `informar` (antes, um leitor de código lia o texto antes dela). Só o último documento ESPERANDO desta pessoa, dentro do
   * tempo do trabalho em aberto. Completo, o "Lanço assim?" com os botões sai depois da resposta — nunca lança sozinho.
   * `ver` mostra o que ele traz e o que falta. Null = não há boleto nem conta em aberto (quem chamou decide a resposta).
   */
  async boletoPelaConversa(e: EscopoDoMister, acao: 'ver' | 'informar', en: Record<string, unknown>): Promise<ResultadoDaFerramenta | null> {
    const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
    if (!this.ligado()) return acao === 'informar' ? recusa('A leitura de boleto por foto não está ligada neste servidor.') : null;
    let d: any;
    try {
      [d] = linhas(
        await this.db.execute(sql`
          select id::text as id, tipo, motivo, valor_centavos as "valorCentavos", vencimento::text as vencimento, beneficiario,
                 linha_digitavel as linha, codigo_barras as codigo, dados
            from mister_documento
           where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid and situacao = 'falta'
             and tipo <> 'nota'
             and atualizado_em > clock_timestamp() - make_interval(hours => ${DOCUMENTO_ABERTO_H}::int)
           order by atualizado_em desc
           limit 1`),
      );
    } catch (err: any) {
      if (err?.code === '42P01' || err?.cause?.code === '42P01') return null;
      throw err;
    }
    if (!d) return null;
    const falta = String(d.motivo ?? '')
      .split(',')
      .filter((f): f is 'valor' | 'vencimento' => f === 'valor' || f === 'vencimento');
    const nome = d.tipo === 'conta' ? 'Conta' : 'Boleto';
    if (acao === 'ver') {
      return {
        ok: true,
        dados: {
          documento: nome,
          beneficiario: d.beneficiario ?? null,
          ...(e.verValores && d.valorCentavos != null ? { valor: Number(d.valorCentavos) / 100 } : {}),
          vencimento: d.vencimento ?? null,
          falta: falta.length ? falta : ['nada'],
          siga: 'Peça o que falta do jeito da conversa. Quando a pessoa disser, chame documento_em_andamento com acao informar (valor em reais e vencimento AAAA-MM-DD).',
        },
      };
    }
    // Com a conferência ligada, completar o documento já o põe em "A conferir": só quem manda conta, com o acesso de agora.
    const pessoa = this.conferidas ? await this.pessoaDasContas(e, e.nivel) : null;
    if (this.conferidas && !pessoa) return recusa(FRASES_DO_DOCUMENTO.soPresidente);
    const dito = lerInformado(en, hojeISO());
    if ('erro' in dito) return recusa(dito.erro);
    const valor = dito.valorCentavos ?? (d.valorCentavos != null ? Number(d.valorCentavos) : null);
    const vencimento = dito.vencimento ?? d.vencimento ?? null;
    const origem = {
      valor: (dito.valorCentavos != null ? 'pessoa' : (d.dados?.origem?.valor ?? null)) as OrigemDoCampo | null,
      vencimento: (dito.vencimento ? 'pessoa' : (d.dados?.origem?.vencimento ?? null)) as OrigemDoCampo | null,
    };
    const resta = (['valor', 'vencimento'] as const).filter((f) => (f === 'valor' ? valor == null : vencimento == null));
    const [mudou] = linhas(
      await this.db.execute(sql`
        update mister_documento
           set valor_centavos = ${valor}, vencimento = ${vencimento}::date,
               situacao = ${resta.length ? 'falta' : 'confirmar'}, motivo = ${resta.length ? resta.join(',') : 'informado'},
               dados = dados || ${JSON.stringify({ origem, vencimento })}::jsonb, atualizado_em = clock_timestamp()
         where id = ${d.id}::uuid and situacao = 'falta'
        returning id`),
    );
    // Outra resposta completou no mesmo instante: ela segue; esta não grava de novo.
    if (!mudou) return recusa('Esse documento acabou de ser respondido: nada mais foi gravado.');
    await this.auditoria
      ?.registrar({ tenantId: e.tenantId, atorId: e.colaboradorId, atorPerfil: e.nivel, tipo: 'mister', acao: 'mister_documento_informado', entidadeTipo: 'mister_documento', entidadeId: d.id, origem: 'whatsapp', detalhe: { valor: dito.valorCentavos != null, vencimento: !!dito.vencimento } } as any)
      .catch(() => undefined);
    const feito = [
      ...(dito.valorCentavos != null ? [`Valor: R$ ${(dito.valorCentavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`] : []),
      ...(dito.vencimento ? [`Vencimento: ${dito.vencimento.slice(8, 10)}/${dito.vencimento.slice(5, 7)}/${dito.vencimento.slice(0, 4)}.`] : []),
    ];
    if (resta.length) {
      return {
        ok: true,
        dados: { gravado: true, feito, falta: resta, lancado: false, siga: 'Diga em uma frase o que foi gravado e peça o que ainda falta, do jeito da conversa. Nada foi lançado.' },
      };
    }
    if (pessoa)
      return {
        ok: true,
        dados: {
          gravado: true,
          feito,
          lancado: false,
          siga: 'Diga em uma frase o que foi gravado. O resultado da conferência de quem recebe sai sozinho logo depois da sua resposta: não repita nem pergunte. Nada foi lançado.',
        },
        mensagens: [{ ...(await this.conferirEResponder(pessoa, d.id, e.naTela === true)).resposta, chave: `documento:${d.id}` }],
      };
    const dados: DadosDoLancamento = {
      tipo: d.tipo === 'conta' ? 'conta' : 'boleto',
      valorCentavos: valor,
      vencimento,
      beneficiario: d.beneficiario ?? null,
      cnpj: d.dados?.cnpj ?? null,
      boleto: d.linha ? ({ ok: true, linhaDigitavel: d.linha, codigoDeBarras: d.codigo } as any) : null,
      origem,
    };
    return {
      ok: true,
      dados: {
        gravado: true,
        feito,
        lancado: false,
        siga: 'Diga em uma frase o que foi gravado. O resumo com o botão "Lançar" sai sozinho logo depois da sua resposta: não repita nem pergunte. Nada foi lançado.',
      },
      mensagens: [{ texto: FRASES_DO_DOCUMENTO.confirmar(dados, 'informado'), botoes: [botao('lancar', d.id, 'Lançar'), botao('outra', d.id, 'Mandar outra foto')], chave: `documento:${d.id}` }],
    };
  }

  // ───────────────────────────── a tela ("Documentos") ──────────────────────────

  /**
   * Os documentos da empresa no período (7, 30 ou 90 dias; os mais novos primeiro, até 200). Só o presidente (a rota).
   * Rodada 7, MIS-F-09 (ERR-658): a loja de agora (`@UnidadeAtual()`), a mesma régua da tela do Financeiro, onde a conta
   * lançada mora — o presidente preso a uma loja via, baixava e desfazia os boletos das outras.
   */
  async listar(tenantId: string, diasPedidos?: unknown, atual: string | null = null): Promise<{ dias: number; limite: number; documentos: DocumentoNaTela[] }> {
    const dias = DIAS_DA_LISTA.find((x) => String(x) === String(diasPedidos ?? '')) ?? 30;
    let lidas: any[] = [];
    try {
      lidas = linhas(
        await this.db.execute(sql`
          select d.id::text as id, d.tipo, d.beneficiario, f.nome as fornecedor, d.valor_centavos as "valorCentavos",
                 d.vencimento::text as vencimento, d.situacao, d.motivo, d.dados, d.linha_digitavel as "linhaDigitavel",
                 c.nome as quem, d.telefone_final as "telefoneFinal", d.criado_em as "criadoEm", d.respondido_em as "respondidoEm",
                 d.titulo_id::text as "tituloId", t.status as "tituloStatus", d.recebimento_id::text as "recebimentoId"
            from mister_documento d
            left join colaborador c on c.id = d.colaborador_id and c.tenant_id = d.tenant_id
            left join fornecedor f on f.id = d.fornecedor_id and f.tenant_id = d.tenant_id
            left join titulo_financeiro t on t.id = d.titulo_id and t.tenant_id = d.tenant_id
           where d.tenant_id = ${tenantId}::uuid and d.criado_em > now() - make_interval(days => ${dias}) ${sqlUnidade('d.unidade_id', atual)}
           order by d.criado_em desc
           limit ${LIMITE_DA_LISTA}`),
      );
    } catch (e: any) {
      if (!(e?.code === '42P01' || e?.cause?.code === '42P01')) throw e;
    }
    return {
      dias,
      limite: LIMITE_DA_LISTA,
      documentos: lidas.map((l) => {
        const situacao: DocumentoNaTela['situacao'] =
          l.situacao === 'lancado' && l.tituloStatus === 'pago' ? 'pago' : l.situacao === 'lancado' && l.tituloStatus === 'cancelado' ? 'cancelado' : l.situacao;
        return {
          id: l.id,
          tipo: l.tipo,
          beneficiario: l.beneficiario ?? null,
          fornecedor: l.fornecedor ?? null,
          valorCentavos: l.valorCentavos != null ? Number(l.valorCentavos) : null,
          vencimento: l.vencimento ?? null,
          situacao,
          motivo: l.motivo ?? null,
          origem: { valor: l.dados?.origem?.valor ?? null, vencimento: l.dados?.origem?.vencimento ?? null },
          linhaDigitavel: l.linhaDigitavel ?? null,
          quem: l.quem ? String(l.quem).split(' ')[0] : null,
          telefoneFinal: l.telefoneFinal ?? null,
          criadoEm: new Date(l.criadoEm).toISOString(),
          respondidoEm: l.respondidoEm ? new Date(l.respondidoEm).toISOString() : null,
          tituloId: l.tituloId ?? null,
          // A nota (M3b) entrou pelo recebimento: o "Desfazer" do boleto não vale para ela.
          podeDesfazer:
            l.situacao === 'lancado' &&
            (l.tipo !== 'nota'
              ? l.tituloStatus === 'aberto'
              : // M6h: o cupom do "Só despesa" (a conta já paga, sem entrada no estoque)
                l.dados?.nota?.especie === 'cupom' && l.dados?.nota?.comoLancar === 'despesa' && (l.tituloStatus === 'pago' || l.tituloStatus === 'aberto')),
          nota: l.tipo === 'nota' && Array.isArray(l.dados?.nota?.itens) ? resumoDaNota(l.dados.nota, l.recebimentoId) : null,
        };
      }),
    };
  }

  // ───────────────────────────── M3g: corrigir o que o Mister lançou ─────────────────────────────

  /**
   * M3g — corrigir o VENCIMENTO de um boleto (ou conta) lançado pelo Mister (conversa 22: "o boleto da Distribuidora vence
   * dia 28, não 25"). Só o presidente; só o documento lançado com a conta ainda em aberto; pelo MESMO
   * `FinanceiroService.atualizar` da tela (a conta inteira, só o vencimento muda). O documento guarda o de antes, para o
   * "Desfazer". O aviso de vencimento segue a conta: avisa pela data nova. O VALOR nunca se corrige por aqui (é dinheiro):
   * isso é na tela de Contas a pagar.
   */
  async corrigirVencimento(
    e: { tenantId: string; colaboradorId: string; nivel: string; presa?: string | null; lojaUnica?: boolean },
    boleto: unknown,
    vencimento: unknown,
  ): Promise<{ dados: Record<string, unknown>; botoes: { id: string; titulo: string }[] } | { erro: string }> {
    if (e.nivel !== 'presidente') return { erro: FRASES_DO_DOCUMENTO.soPresidente };
    const novo = String(vencimento ?? '').trim();
    const hoje = hojeISO();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(novo) || Number.isNaN(Date.parse(`${novo}T12:00:00Z`)) || new Date(`${novo}T12:00:00Z`).toISOString().slice(0, 10) !== novo)
      return { erro: 'O vencimento precisa ser uma data (AAAA-MM-DD) que existe no calendário.' };
    if (novo < somarDias(hoje, -30) || novo > somarDias(hoje, 366)) return { erro: 'O vencimento novo precisa estar entre 30 dias atrás e um ano à frente.' };
    const palavras = semAcento(boleto)
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !['boleto', 'conta', 'da', 'do', 'de'].includes(w));
    if (!palavras.length) return { erro: 'Diga de quem é o boleto (o nome que aparece nele).' };
    // MIS-F-09: o presidente preso a uma loja corrige só os boletos dela (a régua das rotas: empresa de uma loja só = sem filtro).
    const daLoja = e.lojaUnica ? null : (e.presa ?? null);
    const lancados = linhas(
      await this.db.execute(sql`
        select d.id::text as id, d.beneficiario, f.nome as fornecedor, d.vencimento::text as vencimento, d.valor_centavos as "valorCentavos",
               d.dados -> 'origem' ->> 'vencimento' as "origemDoVencimento", d.titulo_id::text as "tituloId"
          from mister_documento d
          join titulo_financeiro t on t.id = d.titulo_id and t.tenant_id = d.tenant_id and t.status = 'aberto'
          left join fornecedor f on f.id = d.fornecedor_id and f.tenant_id = d.tenant_id
         where d.tenant_id = ${e.tenantId}::uuid and d.situacao = 'lancado' and d.tipo in ('boleto', 'conta') ${sqlUnidade('d.unidade_id', daLoja)}
         order by d.criado_em desc
         limit 200`),
    );
    const casam = lancados.filter((d) => {
      const nome = semAcento(`${d.beneficiario ?? ''} ${d.fornecedor ?? ''}`);
      return palavras.every((w) => nome.includes(w));
    });
    const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    const reaisDe = (c: unknown) => (Number(c ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    if (!casam.length) return { erro: 'Não achei boleto lançado pelo Mister, ainda em aberto, com esse nome.' };
    if (casam.length > 1)
      return {
        dados: {
          precisaEscolher: casam.slice(0, 5).map((d) => `${d.beneficiario ?? d.fornecedor ?? 'sem nome'} · ${reaisDe(d.valorCentavos)} · vence ${d.vencimento ? dm(d.vencimento) : 'sem data'}`),
          siga: 'Pergunte qual destes boletos, com o nome e o valor como vieram.',
        },
        botoes: [],
      };
    const d = casam[0];
    if (d.vencimento === novo) return { erro: `O vencimento desse boleto já é ${dm(novo)}.` };
    const antes = String(d.vencimento ?? '');
    await this.mudarVencimento(e.tenantId, e.colaboradorId, d.tituloId, novo, daLoja);
    await this.db.execute(sql`
      update mister_documento set vencimento = ${novo}::date, atualizado_em = clock_timestamp(),
             dados = coalesce(dados, '{}'::jsonb) || jsonb_build_object('correcao', jsonb_build_object('de', ${antes || null}::text, 'para', ${novo}::text))
       where id = ${d.id}::uuid and tenant_id = ${e.tenantId}::uuid`);
    const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
    return {
      dados: {
        corrigido: true,
        boleto: d.beneficiario ?? d.fornecedor,
        de: antes ? dm(antes) : null,
        para: `${dm(novo)} (${DIAS_DA_SEMANA[new Date(`${novo}T12:00:00Z`).getUTCDay()]})`,
        ...(d.origemDoVencimento === 'codigo' && antes
          ? { codigoDeBarrasDiz: dm(antes), siga: `Diga que o código de barras diz ${dm(antes)}: se o fornecedor prorrogou, é para guardar o boleto novo para pagar.` }
          : {}),
        avisos: 'O aviso de vencimento segue a data nova.',
        desfazer: 'Vai o botão "Desfazer" logo na sua resposta (pelo número oficial).',
      },
      botoes: antes ? [{ id: `${PREFIXO_DO_BOTAO}volta:${d.id}:${antes}`, titulo: 'Desfazer' }] : [],
    };
  }

  /** A conta inteira pelo MESMO serviço da tela, só com o vencimento novo. */
  private async mudarVencimento(tenantId: string, atorId: string, tituloId: string, vencimento: string, atual: string | null = null): Promise<void> {
    const [t] = linhas(
      await this.db.execute(sql`
        select tipo, descricao, categoria, fornecedor_id::text as "fornecedorId", valor::text as valor, recorrencia, foto_ref as "fotoRef"
          from titulo_financeiro where id = ${tituloId}::uuid and tenant_id = ${tenantId}::uuid`),
    );
    // O valor vai como está gravado (o texto do banco): a correção do vencimento não mexe nem na forma do valor.
    await this.financeiro.atualizar(
      tenantId,
      atorId,
      'presidente',
      tituloId,
      { tipo: t.tipo, descricao: t.descricao, categoria: t.categoria ?? undefined, fornecedorId: t.fornecedorId ?? undefined, valor: t.valor, vencimento, recorrencia: t.recorrencia ?? undefined, fotoRef: t.fotoRef ?? undefined } as any,
      atual,
    );
  }

  /** O "Desfazer" da correção ("doc:volta:<documento>:<data de antes>"): só se o vencimento ainda for o corrigido. */
  private async desfazerCorrecao(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const m = /^doc:volta:([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/i.exec(botaoId);
    if (!m || !UUID.test(m[1])) return false;
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!empresas.length) return false;
    const d = await this.documentoDoBotao(m[1], empresas);
    if (!d) return false;
    const v = quem.vinculos.find((x) => x.tenantId === d.tenantId)!;
    if (v.nivel !== 'presidente') {
      await this.falar(quem.telefone, { texto: FRASES_DO_DOCUMENTO.soPresidente });
      return true;
    }
    const [atual] = linhas(
      await this.db.execute(sql`
        select d.vencimento::text as vencimento, d.dados -> 'correcao' ->> 'para' as para, d.titulo_id::text as "tituloId", t.status
          from mister_documento d join titulo_financeiro t on t.id = d.titulo_id and t.tenant_id = d.tenant_id
         where d.id = ${d.id}::uuid and d.tenant_id = ${d.tenantId}::uuid`),
    );
    if (!atual || atual.status !== 'aberto' || !atual.para || atual.vencimento !== atual.para) {
      await this.falar(quem.telefone, { texto: 'Este vencimento já mudou de novo (ou a conta não está mais em aberto): não desfiz.' });
      return true;
    }
    await this.mudarVencimento(d.tenantId, v.colaboradorId, atual.tituloId, m[2]);
    await this.db.execute(sql`
      update mister_documento set vencimento = ${m[2]}::date, atualizado_em = clock_timestamp(), dados = dados - 'correcao'
       where id = ${d.id}::uuid and tenant_id = ${d.tenantId}::uuid`);
    await this.falar(quem.telefone, { texto: `Desfeito: o vencimento voltou para ${m[2].slice(8, 10)}/${m[2].slice(5, 7)}.` });
    return true;
  }

  /** "Desfazer o lançamento" pela tela: o mesmo caminho do botão da conversa. Devolve o documento como a tela mostra. */
  async desfazerPelaTela(
    tenantId: string,
    atorId: string,
    atorPerfil: string,
    documentoId: string,
    atual: string | null = null,
  ): Promise<{ resultado: 'feito' | 'nao_da' | 'ja_respondido' }> {
    if (!UUID.test(String(documentoId ?? ''))) throw new NotFoundException('Documento não encontrado.');
    const d = await this.documentoDoBotao(documentoId, [tenantId], atual);
    if (!d) throw new NotFoundException('Documento não encontrado.');
    // M6h: o cupom lançado como só despesa se desfaz pela tela também (a conta paga: o estorno e o cancelamento).
    const cupomDespesa = d.tipo === 'nota' && d.especie === 'cupom' && d.comoLancar === 'despesa';
    if (d.tipo === 'nota' && !cupomDespesa)
      throw new BadRequestException(`A nota entrou pelo ${d.peloPedido ? 'Estoque › Pedidos' : 'Estoque › Recebimento'}: o que mudar nela é por lá.`);
    const r = cupomDespesa && this.notas ? await this.notas.desfazerCupom(d, atorId, atorPerfil, 'pela_tela') : await this.desfazer(d, atorId, atorPerfil, atual, 'pela_tela');
    if (r === 'nao_da') throw new BadRequestException(FRASES_DO_DOCUMENTO.naoDaParaDesfazer);
    if (r === 'ja_respondido') throw new BadRequestException(d.situacao === 'desfeito' ? 'Este lançamento já foi desfeito.' : 'Este documento não foi lançado.');
    return { resultado: r };
  }

  /**
   * O PDF do boleto lançado (4b): os dados do documento, da conta a pagar e do cadastro — nada da IA além do que já foi
   * conferido. Só do documento lançado (com a conta). Devolve o arquivo, o nome e a legenda, ou null.
   */
  async pdf(tenantId: string, documentoId: string, atual: string | null = null): Promise<{ pdf: Buffer; nome: string; legenda: string } | null> {
    if (!UUID.test(String(documentoId ?? ''))) return null;
    const [l] = linhas(
      await this.db.execute(sql`
        select d.tipo, d.beneficiario, d.valor_centavos as "valorCentavos", d.vencimento::text as vencimento, d.linha_digitavel as "linhaDigitavel",
               d.codigo_barras as "codigoDeBarras", d.dados, d.criado_em as "criadoEm", d.situacao, emp.nome as empresa, c.nome as quem,
               f.nome as fornecedor, t.status as "tituloStatus"
          from mister_documento d
          join empresa emp on emp.id = d.tenant_id
          left join colaborador c on c.id = d.colaborador_id and c.tenant_id = d.tenant_id
          left join fornecedor f on f.id = d.fornecedor_id and f.tenant_id = d.tenant_id
          left join titulo_financeiro t on t.id = d.titulo_id and t.tenant_id = d.tenant_id
         where d.id = ${documentoId}::uuid and d.tenant_id = ${tenantId}::uuid and d.situacao = 'lancado' and d.titulo_id is not null
           and d.tipo in ('boleto', 'conta') ${sqlUnidade('d.unidade_id', atual)}`),
    );
    if (!l) return null;
    const dados: PdfDoDocumento = {
      empresa: String(l.empresa ?? ''),
      quem: l.quem ? String(l.quem).split(' ')[0] : null,
      criadoEm: new Date(l.criadoEm).toISOString(),
      tipo: l.tipo === 'conta' ? 'conta' : 'boleto',
      beneficiario: l.beneficiario ?? null,
      fornecedor: l.fornecedor ?? null,
      valorCentavos: l.valorCentavos != null ? Number(l.valorCentavos) : null,
      vencimento: l.vencimento ?? null,
      linhaDigitavel: l.linhaDigitavel ?? null,
      codigoDeBarras: l.codigoDeBarras ?? null,
      pix: typeof l.dados?.pix === 'string' ? l.dados.pix : null,
      origem: { valor: l.dados?.origem?.valor ?? null, vencimento: l.dados?.origem?.vencimento ?? null },
      situacao: l.tituloStatus === 'pago' ? 'pago' : l.tituloStatus === 'cancelado' ? 'cancelado na tela' : 'em aberto nas contas a pagar',
    };
    const nome = nomeDoPdf(dados);
    return { pdf: await gerarPdfDoDocumento(dados), nome, legenda: `${dados.tipo === 'conta' ? 'Conta' : 'Boleto'} · ${dados.beneficiario ?? 'lançado por foto'}` };
  }

  /** "Já paguei": dá baixa na conta a pagar do documento hoje, com o "Desfazer". O aviso de vencimento fecha na volta. */
  private async marcarPago(d: { id: string; tenantId: string; situacao: string; tituloId: string | null }, atorId: string): Promise<Resposta> {
    if (d.situacao !== 'lancado' || !d.tituloId) return { texto: 'Este boleto não está nas contas a pagar.' };
    // Com a conferência ligada, a palavra não é prova (CB-6): a conta para de avisar e espera o extrato ou o PIN.
    if (this.conferidas) {
      try {
        const r = await this.conferidas.jaPaguei({ tenantId: d.tenantId, colaboradorId: atorId }, d.tituloId);
        return r.esperando ? { texto: r.texto, botoes: [botao('reabrir', d.id, 'Desfazer')] } : { texto: r.texto };
      } catch (e: any) {
        this.logger.warn(`documento ${d.id}: o "Já paguei" falhou — ${semOsDados(e)}`);
        return { texto: 'Não consegui anotar agora. Tente de novo em instantes.' };
      }
    }
    try {
      await this.financeiro.pagar(d.tenantId, atorId, 'presidente', d.tituloId, {} as any, null);
    } catch (e: any) {
      if (e instanceof BadRequestException) return { texto: 'Esta conta já estava paga, ou foi cancelada na tela.' };
      if (e instanceof NotFoundException) return { texto: 'Este boleto não está mais nas contas a pagar.' };
      this.logger.warn(`documento ${d.id}: o "Já paguei" falhou — ${e?.message ?? e}`);
      return { texto: 'Não consegui dar baixa agora. Tente de novo em instantes.' };
    }
    await this.auditar(d.tenantId, atorId, 'mister_documento_pago', d.id, { titulo: d.tituloId });
    const hoje = hojeISO();
    return {
      texto: `Marquei como pago hoje, ${hoje.slice(8, 10)}/${hoje.slice(5, 7)}. Saiu da lista de vencimentos.`,
      botoes: [botao('reabrir', d.id, 'Desfazer')],
    };
  }

  /** O "Desfazer" do "Já paguei": estorna o pagamento (a conta volta a aberta e à lista de vencimentos). */
  private async reabrir(d: { id: string; tenantId: string; tituloId: string | null }, atorId: string): Promise<Resposta> {
    if (!d.tituloId) return { texto: 'Este boleto não está nas contas a pagar.' };
    if (this.conferidas) {
      try {
        return { texto: await this.conferidas.desfazerJaPaguei({ tenantId: d.tenantId, colaboradorId: atorId }, d.tituloId) };
      } catch (e: any) {
        this.logger.warn(`documento ${d.id}: o "Desfazer" do "Já paguei" falhou — ${semOsDados(e)}`);
        return { texto: 'Não consegui desfazer agora. Tente de novo em instantes.' };
      }
    }
    try {
      await this.financeiro.estornar(d.tenantId, atorId, 'presidente', d.tituloId, null);
    } catch (e: any) {
      if (e instanceof BadRequestException || e instanceof NotFoundException) return { texto: 'Esta conta não está paga: não há o que desfazer.' };
      this.logger.warn(`documento ${d.id}: o "Desfazer" do pagamento falhou — ${e?.message ?? e}`);
      return { texto: 'Não consegui desfazer agora. Tente de novo em instantes.' };
    }
    await this.auditar(d.tenantId, atorId, 'mister_documento_reaberto', d.id, { titulo: d.tituloId });
    return { texto: 'Desfeito: o boleto voltou para as contas a pagar, em aberto.' };
  }

  /**
   * Desfaz o lançamento: só o documento lançado, e só com a conta a pagar ainda em aberto — pelo MESMO cancelamento da
   * tela do Financeiro (que recusa a conta paga). Depois, a passagem condicional "lancado" → "desfeito".
   */
  private async desfazer(
    d: { id: string; tenantId: string; situacao: string; tituloId: string | null },
    atorId: string,
    atorPerfil: string,
    atual: string | null = null,
    onde: 'pela_conversa' | 'pela_tela' = 'pela_conversa',
  ): Promise<'feito' | 'nao_da' | 'ja_respondido'> {
    if (d.situacao !== 'lancado' || !d.tituloId) return 'ja_respondido';
    if (this.conferidas) {
      if ((await this.conferidas.desfazerLancamento({ tenantId: d.tenantId, colaboradorId: atorId }, d.tituloId, onde)) !== 'feito') return 'nao_da';
    } else {
      try {
        await this.financeiro.cancelar(d.tenantId, atorId, atorPerfil, d.tituloId, atual);
      } catch {
        return 'nao_da';
      }
    }
    await this.db.execute(sql`
      update mister_documento set situacao = 'desfeito', respondido_em = now(), atualizado_em = clock_timestamp()
       where id = ${d.id}::uuid and situacao = 'lancado'`);
    await this.auditar(d.tenantId, atorId, 'mister_documento_desfeito', d.id, { titulo: d.tituloId });
    return 'feito';
  }

  // ───────────────────────────── por dentro ──────────────────────────

  /**
   * O documento do botão, só entre as empresas de quem tocou. A situação lida aqui é só para a resposta: quem garante o
   * "uma vez" é a passagem condicional do `lancar` (e o teste segura duas leituras juntas para provar isso).
   */
  protected async documentoDoBotao(documentoId: string, empresas: string[], atual: string | null = null): Promise<any | null> {
    const [d] = linhas(
      await this.db.execute(sql`
        select id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", colaborador_id::text as "colaboradorId", situacao, tipo, titulo_id::text as "tituloId",
               dados->'nota'->>'especie' as especie, dados->'nota'->>'comoLancar' as "comoLancar",
               dados->'nota'->'pedido'->>'resposta' = 'receber' as "peloPedido"
          from mister_documento
         where id = ${documentoId}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)}) ${sqlUnidade('unidade_id', atual)}`),
    );
    return d ?? null;
  }

  /**
   * Lança o documento como conta a pagar, uma vez: primeiro a passagem condicional "confirmar" → "lancado" (o toque
   * repetido e o de outro aparelho não passam), depois a conta pelo serviço da tela. Se a conta for recusada, o documento
   * volta a "confirmar". Devolve o id da conta, ou null.
   */
  private async lancar(
    documentoId: string,
    tenantId: string,
    colaboradorId: string,
    unidadeId: string | null,
  ): Promise<string | null | typeof JA_LANCADO | typeof JA_FEITO> {
    let d: any;
    try {
      // A passagem para "lancado" OU a RETOMADA do lançamento que parou no meio (FIN-R6-02): "lancado" sem a conta ligada é a
      // operação pendente (o processo parou depois de marcar e antes de criar ou de ligar a conta) — antes, todo toque depois
      // disso dizia "já respondido" e a conta nunca nascia.
      [d] = linhas(
        await this.db.execute(sql`
          update mister_documento set situacao = 'lancado', respondido_em = coalesce(respondido_em, now()), atualizado_em = clock_timestamp()
           where id = ${documentoId}::uuid and tenant_id = ${tenantId}::uuid
             and (situacao = 'confirmar' or (situacao = 'lancado' and titulo_id is null))
          returning tipo, valor_centavos as "valorCentavos", vencimento::text as vencimento, beneficiario, fornecedor_id::text as "fornecedorId", dados ->> 'fotoRef' as "fotoRef",
                    atualizado_em::text as "minhaVez"`),
      );
    } catch (e: any) {
      // Rodada 7, MIS-F-08 (mig 518): o mesmo código de barras já está lançado nesta empresa — a cobrança chegou de novo em
      // outra mensagem. O documento sai do caminho ("recusado · repetido") e nenhuma conta nasce.
      if (e?.code !== '23505' && e?.cause?.code !== '23505') throw e;
      await this.db.execute(sql`
        update mister_documento set situacao = 'recusado', motivo = 'repetido', respondido_em = now(), atualizado_em = clock_timestamp()
         where id = ${documentoId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'confirmar'`);
      return JA_LANCADO;
    }
    if (!d || d.valorCentavos == null) return null;
    let criada: string | null = null;
    try {
      let t: any;
      try {
        t = await this.financeiro.criar(
          tenantId,
          colaboradorId,
          'presidente',
          {
            tipo: 'pagar',
            descricao: `${d.tipo === 'conta' ? 'Conta' : 'Boleto'} · ${d.beneficiario ?? 'lançado por foto'}`.slice(0, 200),
            valor: Number(d.valorCentavos) / 100,
            vencimento: d.vencimento ?? undefined,
            fornecedorId: d.fornecedorId ?? undefined,
            // 27/11/2026: a foto do boleto ou da conta, guardada na leitura, fica na conta a pagar (a mesma da tela).
            ...(d.fotoRef ? { fotoRef: d.fotoRef } : {}),
            // A chave estável do documento (FIN-R6-02): a retomada e o toque em corrida acham a mesma conta.
            chave: chaveDoDocumento(documentoId),
          } as any,
          unidadeId,
          { origem: 'mister' },
        );
      } catch (e: any) {
        // A conta desta chave já existe com outro conteúdo (o vencimento foi corrigido depois): é a conta DESTE documento.
        const ja = e?.getResponse?.()?.code === 'CONTA_JA_CADASTRADA' ? e.getResponse()?.details?.conta?.id : null;
        if (!ja) throw e;
        t = { id: ja };
      }
      criada = t.id;
      // Quem LIGA a conta é quem lançou agora; o outro toque (ou a retomada de algo já ligado) não repete o "Lancei". O vínculo e a
      // situação final na MESMA gravação (FIN-R6-02, parcial da rodada 7): a volta de outro toque que caiu podia pôr a linha em
      // "confirmar" entre a conta nascer e ser ligada — e ela terminava COM a conta e "confirmar".
      const [ligou] = linhas(await this.db.execute(sql`${this.ligarConta(documentoId, t.id)} returning id`));
      if (!ligou) return JA_FEITO;
      await this.auditar(tenantId, colaboradorId, 'mister_documento_lancado', documentoId, { titulo: t.id, valor: Number(d.valorCentavos) / 100 });
      return t.id;
    } catch (e: any) {
      // MIS-F-08: a conta JÁ nasceu e só a ligação falhou — o documento fica "lancado" (voltar a "confirmar" deixava um novo
      // "Lançar" criar a segunda conta); a ligação é tentada mais uma vez e o erro fica no log.
      if (criada) {
        this.logger.error(`documento ${documentoId}: a conta ${criada} nasceu, mas a ligação ao documento falhou — ${e?.message ?? e}`, e?.stack);
        await this.db.execute(this.ligarConta(documentoId, criada)).catch(() => undefined);
        return criada;
      }
      this.logger.warn(`documento ${documentoId}: a conta a pagar foi recusada — ${e?.message ?? e}`);
      // A volta para "confirmar" só desfaz a PRÓPRIA tentativa (FIN-R6-02, parcial da rodada 7): sem conta ligada E com a linha como
      // esta passagem a deixou (`atualizado_em`). Se outro toque retomou depois (e pode estar ligando a conta agora), a linha é
      // dele — antes, a volta deste a punha em "confirmar" por baixo do outro.
      await this.db.execute(sql`
        update mister_documento set situacao = 'confirmar', respondido_em = null, atualizado_em = clock_timestamp()
         where id = ${documentoId}::uuid and situacao = 'lancado' and titulo_id is null and atualizado_em = ${d.minhaVez}::timestamptz`);
      return null;
    }
  }

  /**
   * Liga a conta ao documento, uma vez, e o deixa "lancado" na mesma gravação: a conta existe, então o documento está lançado,
   * mesmo que outro toque tenha voltado a linha para "confirmar" no meio (FIN-R6-02, parcial da rodada 7).
   */
  private ligarConta(documentoId: string, tituloId: string) {
    return sql`
      update mister_documento set titulo_id = ${tituloId}::uuid, situacao = 'lancado', respondido_em = coalesce(respondido_em, now()),
                                  atualizado_em = clock_timestamp()
       where id = ${documentoId}::uuid and titulo_id is null`;
  }

  /** Grava o documento (uma vez por foto). Devolve o id, ou null quando a mesma foto já tinha sido lida. */
  private async registrar(
    quem: Pick<QuemMandou, 'tenantId' | 'colaboradorId' | 'unidadeId'> & { telefone: string | null },
    wamid: string | null,
    // `mais` = o que só a conferência de quem recebe usa (o Pix como a foto trouxe, a mensagem encaminhada, o aviso de corte, o comprovante).
    r: { tipo: string; situacao: string; motivo: string; dados?: DadosDoLancamento; fornecedorId?: string | null; fotoRef?: string | null; mais?: Record<string, unknown> },
  ): Promise<string | null> {
    const d = r.dados;
    const [linha] = linhas(
      await this.db.execute(sql`
        insert into mister_documento (tenant_id, unidade_id, colaborador_id, telefone_final, wamid, tipo, situacao, motivo,
                                      valor_centavos, vencimento, beneficiario, fornecedor_id, linha_digitavel, codigo_barras, dados)
        values (${quem.tenantId}::uuid, ${quem.unidadeId}::uuid, ${quem.colaboradorId}::uuid, ${quem.telefone?.slice(-4) ?? null}, ${wamid},
                ${r.tipo}, ${r.situacao}, ${r.motivo}, ${d?.valorCentavos ?? null}, ${d?.vencimento ?? null}::date, ${d?.beneficiario ?? null},
                ${r.fornecedorId ?? null}::uuid, ${d?.boleto?.linhaDigitavel ?? null}, ${d?.boleto?.codigoDeBarras ?? null},
                ${JSON.stringify({
                  ...(d ? { origem: d.origem, vencimento: d.vencimento, cnpj: d.cnpj, ...(d.pix ? { pix: d.pix } : {}) } : {}),
                  ...(r.fotoRef ? { fotoRef: r.fotoRef } : {}),
                  ...(r.mais ?? {}),
                })}::jsonb)
        on conflict (wamid) where wamid is not null do nothing
        returning id::text as id`),
    );
    return linha?.id ?? null;
  }

  /** O fornecedor cadastrado do beneficiário: pelo CNPJ, ou pelo nome igual (sem caixa e sem espaços a mais). */
  private async fornecedorDe(
    tenantId: string,
    cnpj: string | null,
    nome: string | null,
  ): Promise<{ id: string; como: 'cnpj' | 'nome' | 'cnpj_diferente' } | null> {
    // O CNPJ sem a pontuação e em maiúscula dos dois lados — também o com letras (AG0, C4; `sqlCnpjLimpo` = `cnpjLimpo`).
    const doc = cnpjLimpo(cnpj) || null;
    const nomeLimpo = String(nome ?? '').trim().replace(/\s+/g, ' ').toLowerCase() || null;
    if (!doc && !nomeLimpo) return null;
    // No `sql` do Drizzle a barra vai dobrada ('\\s'), senão o Postgres recebe 's'.
    const cnpjDoCadastro = sqlCnpjLimpo(sql`cnpj`);
    const [f] = linhas(
      await this.db.execute(sql`
        select id::text as id, (${cnpjDoCadastro} = ${doc ?? ''}) as "peloCnpj",
               ${cnpjDoCadastro} as "cnpjCadastrado"
          from fornecedor
         where tenant_id = ${tenantId}::uuid and deleted_at is null
           and ((${doc}::text is not null and ${cnpjDoCadastro} = ${doc}::text)
             or (${nomeLimpo}::text is not null and lower(regexp_replace(trim(nome), '\\s+', ' ', 'g')) = ${nomeLimpo}::text))
         order by 2 desc, created_at
         limit 1`),
    );
    if (!f) return null;
    if (doc && f.peloCnpj) return { id: f.id, como: 'cnpj' };
    // Achado pelo nome: o CNPJ lido que não é o do cadastro é sinal de outro recebedor; sem um dos dois, não há o que conferir.
    if (doc && f.cnpjCadastrado && f.cnpjCadastrado !== doc) return { id: f.id, como: 'cnpj_diferente' };
    return { id: f.id, como: 'nome' };
  }

  private async falar(telefone: string, resposta: Resposta): Promise<void> {
    try {
      await this.numero.enviar(telefone, resposta);
    } catch (e: any) {
      this.logger.warn(`a resposta do documento não saiu para ***${telefone.slice(-4)} — ${e?.message ?? e}`);
    }
  }

  private async auditar(tenantId: string, atorId: string, acao: string, documentoId: string, detalhe: Record<string, unknown>): Promise<void> {
    await this.auditoria
      ?.registrar({ tenantId, atorId, atorPerfil: 'presidente', tipo: 'mister', acao, entidadeTipo: 'mister_documento', entidadeId: documentoId, detalhe } as any)
      .catch(() => undefined);
  }
}
