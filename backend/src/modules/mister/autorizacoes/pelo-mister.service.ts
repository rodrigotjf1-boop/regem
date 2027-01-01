import { HttpException, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { horaNoFuso } from '../../../common/data';
import { uuidDeChave } from '../../../common/id-deterministico';
import { misterAutorizacoesLigado } from '../../../common/mister-autorizacoes';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { pilhaSemOsDados } from '../../contas-a-pagar/contas-pelo-mister.service';
import { minuscula } from '../../cozinha/cozinha-contas';
import { diaBr } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { codigoDoErro } from '../../governo/governo.comum';
import { aFraseDaRecusa } from '../../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { MisterFerramentasService, type EscopoDoMister } from '../mister-ferramentas.service';
import { pessoaDoGoverno as aPessoa } from '../mister-governo.comum';
import { MisterPropostasService } from '../mister-propostas.service';
import { lerAjustes, type AjustesDasAutorizacoes } from './ajustes';
import { AutorizacoesService, ve } from './autorizacoes.service';
import { comoAntes } from './boleto';
import { CATALOGO, type Tipo } from './catalogo';
import { lojasDaEmpresa, recusa, UUID } from './comum';
import { DEU_LUGAR, estaViva } from './contas';
import { lerAutorizacoes, lojasDela, type Autorizacao } from './leitura';
import { PRAZO_DA_ASSINATURA_MIN, PROCEDIMENTO_DE_ASSINAR, type PropostaDaAssinatura, TEXTOS_DE_ASSINAR as T } from './proposta';
import { faltaCriar } from './tela.service';
import { RECUSAS_NA_VOZ_DELE, TEXTOS_DO_TOQUE as D } from './toques';

// AS AUTORIZAÇÕES PELO MISTER (AG12, fase SQ3): o único lugar por onde a conversa e os botões chegam à porta da tela (`autorizacoes.service.ts`).
//
//  • Dar, mudar, renovar e fazer valer de novo: a conversa só prepara a frase. Ela se lê inteira na página do Regem, e só o PIN dela assina.
//  • Parar e "não desta vez" são chamados direto na porta, com a pessoa de agora.

/** O que a pessoa quer assinar. Sem o limite, o valor ou os dias, valem os de início (ou os da frase de antes). */
export type OQueAssinar =
  | { acao: 'nova'; tipo: Tipo; lojas: readonly string[]; limite?: number; valor?: number; dias?: number }
  | { acao: 'mudar' | 'renovar' | 'voltar'; antiga: Pick<Autorizacao, 'id' | 'versao'>; limite?: number; valor?: number; dias?: number };
export type ParaAssinar = { que: 'pronta'; propostaId: string; texto: string } | { que: 'falta'; texto: string };

const COMO_CONTA: Readonly<Record<AjustesDasAutorizacoes['contar'], string>> = {
  resumo: 'Conto no resumo do dia sempre que eu usar.', hora: 'Conto na hora sempre que eu usar.', os_dois: 'Conto na hora e no resumo do dia sempre que eu usar.',
};
/** A frase que a página mostrou não é mais a que valeria. */
const MUDOU: readonly unknown[] = ['FRASE_MUDOU', 'MUDOU', 'TENTATIVA_DIFERENTE', 'FALTA_PIN'];
const codigoDe = (err: HttpException): unknown => (err.getResponse() as { code?: unknown } | null)?.code;
const nao = (texto: string) => ({ feita: false, texto });
/** A recusa da porta, no botão e na conversa. */
export const recusaNaVozDele = (err: HttpException): string => RECUSAS_NA_VOZ_DELE[String(codigoDe(err))] ?? aFraseDaRecusa(err);

@Injectable()
export class AutorizacoesPeloMisterService implements OnModuleInit {
  private readonly logger = new Logger('MisterAutorizacoes');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly autorizacoes: AutorizacoesService,
  ) {}

  onModuleInit(): void {
    this.propostas.registrarAssinatura((p) => this.executar(p));
  }

  // ─── como está ─────────────────────────────────────────────────────────────

  /** A de agora, a partir de uma que a mensagem citou: renovada ou mudada, é a mais nova. Nula: não está à vista desta pessoa. */
  async atual(e: EscopoDoMister, id: unknown, agora: Date): Promise<Autorizacao | null> {
    if (typeof id !== 'string' || !UUID.test(id)) return null;
    const lojas = await lojasDaEmpresa(this.db, e.tenantId);
    const [dela] = await lerAutorizacoes(this.db, e.tenantId, lojas, agora, { ids: [id] });
    const a = !dela || dela.ultima ? dela : (await lerAutorizacoes(this.db, e.tenantId, lojas, agora, { raiz: dela.raizId })).find((x) => x.ultima);
    return a && ve(e, a) ? a : null;
  }

  /** As que valem agora à vista desta pessoa: nesta loja, ou em qualquer uma das dela. */
  async asQueValem(e: EscopoDoMister, agora: Date, q: { tipo?: Tipo | null; loja?: string | null } = {}): Promise<Autorizacao[]> {
    const vivas = await lerAutorizacoes(this.db, e.tenantId, await lojasDaEmpresa(this.db, e.tenantId), agora, { ...(q.tipo ? { tipo: q.tipo } : {}), semFim: true });
    return vivas.filter((a) => estaViva(a.situacao) && ve(e, a) && lojasDela(a).some((l) => (q.loja ? l.id === q.loja : e.lojas.some((x) => x.id === l.id))));
  }
  /** A que vale agora para isto, nesta loja (nula: em qualquer uma). */
  async queVale(e: EscopoDoMister, tipo: Tipo, loja: string | null, agora: Date): Promise<Autorizacao | null> {
    return (await this.asQueValem(e, agora, { tipo, loja }))[0] ?? null;
  }
  /** A última que parou ou venceu, para fazer valer de novo. Com a loja dita, só a que era daquela loja e de mais nenhuma: a frase volta com as de antes. */
  async aQueParou(e: EscopoDoMister, tipo: Tipo, loja: string | null, agora: Date): Promise<Autorizacao | null> {
    const lidas = await lerAutorizacoes(this.db, e.tenantId, await lojasDaEmpresa(this.db, e.tenantId), agora, { tipo });
    const onde = (a: Autorizacao) => (lojasDela(a).length ? lojasDela(a) : a.lojas);
    return lidas.find((a) => a.ultima && !estaViva(a.situacao) && !(a.fim && DEU_LUGAR.includes(a.fim)) && ve(e, a) && onde(a).every((l) => (loja ? l.id === loja : e.lojas.some((x) => x.id === l.id)))) ?? null;
  }

  /** "Agora não" ou "não ofereça mais", ao que ele ofereceu ou ao que o gerente pediu. Quem já tinha o boleto por foto ouve até quando nada muda. */
  async agoraNao(e: EscopoDoMister, q: { de: 'mister' | 'gerente'; tipo: Tipo; loja: string | null; nunca: boolean }, agora: Date): Promise<string> {
    await this.autorizacoes.agoraNao(aPessoa(e), { de: q.de, tipo: q.tipo, ...(q.loja ? { loja: q.loja } : {}), quando: q.nunca ? 'nunca' : 'depois' }, agora);
    if (q.de === 'gerente') return D.depoisDoGerente;
    const [matriz] = q.tipo === 'boleto' ? await lojasDaEmpresa(this.db, e.tenantId) : [];
    const antes = matriz ? await comoAntes(this.db, e.tenantId, matriz, agora) : null;
    return antes?.vale ? D.boletoDepois(antes.ate) : q.nunca ? D.nunca : D.depois;
  }

  // ─── a frase, para a página do PIN ─────────────────────────────────────────

  /**
   * Monta a frase com o que vale agora e a deixa esperando o PIN. Nada vale ainda. Uma por pessoa, por tipo e por loja: a frase que mudou troca
   * a que esperava, e o link antigo não serve mais.
   */
  async paraAssinar(e: EscopoDoMister, q: OQueAssinar, agora = new Date()): Promise<ParaAssinar> {
    const escolhido = q.acao === 'nova' ? await this.deInicio(e, q) : { limite: q.limite, valor: q.valor, dias: q.dias };
    const em = (n: number | null | undefined) => (n === undefined || n === null ? undefined : String(n));
    const f = await this.autorizacoes.fraseParaAssinar(
      aPessoa(e),
      {
        acao: q.acao, ...(q.acao === 'nova' ? { tipo: q.tipo, lojas: q.lojas.join(',') } : { autorizacaoId: q.antiga.id, versao: String(q.antiga.versao) }),
        limite: em(escolhido.limite), valor: em(escolhido.valor), dias: em(escolhido.dias),
      },
      agora,
    );
    if (faltaCriar(f.pin)) return { que: 'falta', texto: T.semPin };
    const par: PropostaDaAssinatura = {
      colaboradorId: e.colaboradorId, nivel: e.nivel, acao: f.acao, tipo: f.tipo, lojas: f.lojas.map((l) => l.id), antigaId: q.acao === 'nova' ? null : q.antiga.id, versao: q.acao === 'nova' ? null : q.antiga.versao,
      limite: f.limite, valor: f.valor, dias: f.dias, marca: f.marca, frase: f.frase, fica: f.fica,
    };
    const chave = uuidDeChave('mister:autorizacao:', e.tenantId, ':', e.colaboradorId, ':', f.tipo, ':', [...par.lojas].sort().join(','));
    const p = await this.propostas.gravarDaConversa(e.tenantId, par.lojas.length === 1 ? par.lojas[0] : null, chave, PROCEDIMENTO_DE_ASSINAR, 'pin', { ...par }, PRAZO_DA_ASSINATURA_MIN);
    if (!p) return { que: 'falta', texto: T.emAndamento };
    return { que: 'pronta', propostaId: p.id, texto: `${f.frase}\n\n${f.fica}\n\n${T.paraValer(horaNoFuso(new Date(p.venceEm)))}` };
  }
  private async deInicio(e: EscopoDoMister, q: Extract<OQueAssinar, { acao: 'nova' }>): Promise<{ limite: number; valor?: number; dias: number }> {
    const { deInicio, limites } = CATALOGO[q.tipo];
    if (q.limite !== undefined && !limites.includes(q.limite)) throw recusa(`Os limites desta são ${emLista(limites)}.`, 'LIMITE_INVALIDO');
    const { diasNova } = await lerAjustes(this.db, e.tenantId);
    return { limite: q.limite ?? deInicio.limite, valor: q.valor ?? deInicio.valor, dias: q.dias ?? diasNova };
  }

  // ─── depois do PIN ─────────────────────────────────────────────────────────

  /** Pela porta da tela, que confere a frase e a pessoa de novo. O que não se confirmou não é "valendo" (V142). */
  async executar(p: { id: string; tenantId: string; parametros: unknown; autorizadaPor: string | null }, agora = new Date()): Promise<{ feita: boolean; texto: string }> {
    const { colaboradorId } = (p.parametros ?? {}) as Partial<PropostaDaAssinatura>;
    if (!p.autorizadaPor || p.autorizadaPor !== colaboradorId) return nao(T.soDeQuemPediu);
    if (!misterAutorizacoesLigado()) return nao(T.indisponivel);
    const e = await this.ferramentas.escopoDaTela(p.tenantId, p.autorizadaPor);
    if (!e || e.nivel !== 'presidente') return nao(T.mudouOAcesso);
    try {
      const r = await this.autorizacoes.assinarPelaPagina(aPessoa(e), p.id, agora);
      return { feita: true, texto: `Valendo até ${diaBr(r.ate)}. ${COMO_CONTA[(await lerAjustes(this.db, e.tenantId)).contar]}` };
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) return nao(MUDOU.includes(codigoDe(err)) ? T.mudou : minuscula(aFraseDaRecusa(err)));
      this.logger.error(`a autorização da proposta ${p.id} não se confirmou (${codigoDoErro(err)})`, pilhaSemOsDados(err));
      return nao(T.naoConfirmado);
    }
  }
}

const emLista = (ns: readonly number[]): string => (ns.length === 1 ? `só ${ns[0]}` : `${ns.slice(0, -1).join(', ')} ou ${ns[ns.length - 1]}`);
