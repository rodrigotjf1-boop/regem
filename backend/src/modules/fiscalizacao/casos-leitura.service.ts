import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { naLoja } from '../dados-da-loja/dados.frases';
import type { MensagemPronta } from '../governo/governo.comum';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { CaixaDoPresidenteService } from '../vencimentos/leitor/caixa.service';
import { leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { semAcento } from '../whatsapp/conversa-na-tela';
import type { Caso, Nomes } from './caso';
import { CasoDoBanco, PontoLido, lerCasos, lerPontosDaLoja, lerVisitasDaLoja } from './casos.leitura';
import type { ListarPapeisDto } from './dto/fiscalizacao.dto';
import { ehPresidente, exigirDaLoja, exigirLigada, exigirPresidente, lerEventos, linhas, lojasVisiveis, naoAchei, TEXTOS, type Executor, type Loja } from './fiscalizacao.comum';
import * as f from './fiscalizacao.frases';
import { LinhaDaHistoria, contarAHistoria } from './fiscalizacao.historia';
import type { LugarDaRegra } from './fiscalizacao.leis';
import {
  AcaoDoCaso, NOME_DA_SITUACAO, Orgao, Prazo, Responde, Situacao, TipoDoCaso, UnidadeDoPrazo, acoesDoCaso, compararCasos, contarSituacoes, proximosDias, type EstadoDoPapel,
} from './fiscalizacao.regras';
import { lerAjustes } from './os-ajustes';
import { outrasVezes } from './outras-vezes';
import { lerPassos } from './pasta.linha';
import { aPastaDoCaso, type ComoEAPasta } from './pasta.regras';
import { lerQuemResponde, recadoPronto } from './quem-responde';
import { VezDoCasoService } from './vez-do-caso.service';
import { VisitaNoAlto, visitasNoAlto } from './visitas.banco';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAX_NA_LISTA = 200;
/** Até quando o que a loja já arrumou continua na lista do gerente: meio ano, porque a decisão de uma defesa leva meses. */
const DIAS_DO_FEITO = 180;

export interface LojaNaTela { id: string; nome: string; hoje: string; agora: string }
/** O que a tela mostra de cada ponto: o texto, a quem cabe, se está feito e as fotos. */
export interface PontoNaTela {
  id: string;
  texto: string;
  detalhe: string;
  rotulo: string;
  tom: f.Tom;
  feito: boolean;
  /** Feito, sem a foto de como ficou: ainda dá para pôr. */
  semFoto: boolean;
  fotos: { id: string; tipo: 'antes' | 'depois' }[];
}
export interface LinhaDaLista {
  id: string;
  orgao: string;
  que: string;
  lojaId: string;
  loja: string;
  assunto: string | null;
  /** Nulo: ninguém disse ainda em que dia chegou. */
  chegou: string | null;
  ultimo: string;
  /** Nulo: não há resposta a dar, ou ela já saiu. */
  seguro: string | null;
  situacao: Situacao;
  nome: string;
  tom: f.Tom;
  nota: string;
  papel: EstadoDoPapel;
}
export type Filtro = Situacao | 'todos';
export interface ListaDoPresidente {
  papel: 'presidente';
  hoje: string;
  /** As visitas que ainda não acabaram. */
  abertas: VisitaNoAlto[];
  /** Nula: não há papel nenhum. */
  faixa: f.Faixa | null;
  pede: { id: string; titulo: string; texto: string; pasta: ComoEAPasta | null }[];
  proximos: f.NosProximosDias[];
  contagem: Record<Filtro, number>;
  itens: LinhaDaLista[];
  total: number;
  lojas: LojaNaTela[];
  /** O leitor de documentos está ligado: é ele que lê o prazo no papel. */
  leitor: boolean;
}
/** A resposta do gerente: a parte da loja e as visitas. Nada do papel cabe aqui: nem o número do caso (QF-11). */
export interface ListaDoGerente {
  papel: 'gerente';
  hoje: string;
  abertas: VisitaNoAlto[];
  faixa: f.Faixa;
  pontos: PontoNaTela[];
  /** Nulo: o presidente desligou. */
  visitas: { orgao: string; quando: string; soOrientou: boolean }[] | null;
  /** Dar uma coisa como feita pede foto. */
  pedeFoto: boolean;
  lojas: LojaNaTela[];
}

/** O que o "Corrigir" abre preenchido: o que vale agora, venha da pessoa ou do papel. */
export interface CamposDoCaso {
  orgao: Orgao;
  orgaoNome: string | null;
  tipo: TipoDoCaso;
  responde: Responde;
  assunto: string | null;
  numero: string | null;
  recebidoDia: string | null;
  recebidoHora: string | null;
  caixaDia: string | null;
  prazoComo: UnidadeDoPrazo | 'data' | 'sem' | null;
  prazoQuantos: number | null;
  prazoAte: string | null;
  multa: number | null;
}
export interface CasoAberto {
  id: string;
  versao: number;
  papel: EstadoDoPapel;
  papelId: string | null;
  mandadoId: string | null;
  titulo: string;
  sub: string;
  lojaId: string;
  loja: string;
  situacao: Situacao;
  nome: string;
  tom: f.Tom;
  topo: f.Faixa;
  diz: { titulo: string; linhas: f.LinhaDeDados[] };
  prazo: f.LinhaDeDados[];
  lei: { frase: string; lei: string; link: string; lidaEm: string } | null;
  antesDePagar: f.AntesDePagar | null;
  caixa: string | null;
  pontos: PontoNaTela[];
  historia: LinhaDaHistoria[];
  /** O comprovante, o papel da decisão e o que ele olhou na visita. */
  fotos: { id: string; nome: string }[];
  acoes: AcaoDoCaso[];
  /** A pasta para mandar a quem responde, ou o texto para a pessoa assinar. Nula: não há papel. */
  pasta: ComoEAPasta | null;
  temArquivo: boolean;
  campos: CamposDoCaso;
  recado: MensagemPronta | null;
  agora: { dia: string; hora: string };
  /** Os dias que os diálogos aceitam. */
  dias: { chegou: string | null; entregue: string | null };
  /** O que se entrega: a defesa ou a resposta. */
  sai: 'defesa' | 'resposta';
  /** Quem pode ter entregado, com o nome do cadastro. */
  quem: { responde: Responde; nome: string }[];
  pedeFoto: boolean;
  leitor: boolean;
}

export const pontoNaTela = (p: Pick<PontoLido, 'id' | 'texto' | 'ate' | 'feitoDia' | 'comFoto' | 'com' | 'fotos'>, hoje: string): PontoNaTela => {
  const r = f.rotuloDoPonto(p, hoje);
  return { id: p.id, texto: p.texto, detalhe: f.detalheDoPonto(p, hoje), rotulo: r.texto, tom: r.tom, feito: !!p.feitoDia, semFoto: !!p.feitoDia && !p.comFoto, fotos: p.fotos };
};
/** Um papel na lista do presidente. */
export const linhaDaLista = (c: Caso): LinhaDaLista => ({
  id: c.id, orgao: f.nomeDoOrgao(c), que: f.queEhIsto(c), lojaId: c.lojaId, loja: c.loja, assunto: c.assunto, chegou: c.recebidoDia ? f.diaCurto(c.recebidoDia, c.agora.dia) : null,
  ultimo: f.ultimoNaLista(c), seguro: f.seguroNaLista(c), situacao: c.situacao, nome: NOME_DA_SITUACAO[c.situacao], tom: f.NOME_DO_CHIP[c.situacao], nota: f.notaDaSituacao(c), papel: c.papel,
});
export const lojaNaTela = (l: Loja, agora: Date): LojaNaTela => {
  const a = naLoja(agora, l.fuso);
  return { id: l.id, nome: l.nome, hoje: a.dia, agora: a.hora };
};

/** A empresa pede foto para dar uma tarefa como feita? É o mesmo ajuste de Tarefas. */
export async function pedeFoto(ex: Executor, tenantId: string): Promise<boolean> {
  const [l] = linhas(await ex.execute(sql`select coalesce(bool_or(ativo), false) as pede from entitlement where tenant_id = ${tenantId}::uuid and modulo = 'tarefa_foto_conclusao'`));
  return l?.pede === true;
}

const camposDe = (c: CasoDoBanco): CamposDoCaso => {
  const p: Prazo | null = c.prazo;
  const escrito = p && p !== 'sem' && 'quantos' in p ? p : null;
  return {
    orgao: c.orgao, orgaoNome: c.orgaoNome, tipo: c.tipo, responde: c.responde, assunto: c.assunto, numero: c.numero, recebidoDia: c.recebidoDia, recebidoHora: c.recebidoHora,
    caixaDia: c.caixaDia, prazoComo: !p ? null : p === 'sem' ? 'sem' : escrito ? escrito.unidade : 'data', prazoQuantos: escrito?.quantos ?? null,
    prazoAte: p && p !== 'sem' && 'ate' in p ? p.ate : null, multa: c.multa,
  };
};

/** O que se lê do papel de fiscal. A lista do gerente sai de consultas só dela: o que é do presidente nem é buscado. */
@Injectable()
export class CasosLeituraService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
    private readonly vencimentos: VencimentosService,
    private readonly caixa: CaixaDoPresidenteService,
    private readonly regras: VencimentoRegrasService,
  ) {}

  /** Para o "Aqui": esta conta tem a peça ligada, e a pessoa é da loja? */
  disponivel(u: AuthUser): { ligada: true; papel: 'presidente' | 'gerente' } {
    exigirLigada();
    exigirDaLoja(u);
    return { ligada: true, papel: ehPresidente(u) ? 'presidente' : 'gerente' };
  }

  async listar(u: AuthUser, unidade: string | null, q: ListarPapeisDto = {}, agora = new Date()): Promise<ListaDoPresidente | ListaDoGerente> {
    exigirLigada();
    exigirDaLoja(u);
    const lojas = await lojasVisiveis(this.db, u, unidade);
    return ehPresidente(u) ? this.doPresidente(u, lojas, q, agora) : this.doGerente(u, lojas, agora);
  }

  private async doPresidente(u: AuthUser, lojas: Loja[], q: ListarPapeisDto, agora: Date): Promise<ListaDoPresidente> {
    const folga = await lerAjustes(this.db, u.tenantId);
    const nomes = await lerQuemResponde(this.db, u.tenantId);
    const casos = (await lerCasos(this.db, u.tenantId, { lojas, folga, agora })).casos.sort(compararCasos);
    const faltam = casos.filter((c) => c.situacao === 'urgente' || c.situacao === 'corre');
    const busca = semAcento(q.busca).replace(/\s+/g, ' ').trim();
    const achados = casos.filter((c) => (!q.lojaId || c.lojaId === q.lojaId) && (!busca || this.oQueSeBusca(c).includes(busca)));
    const daSituacao = achados.filter((c) => !q.situacao || q.situacao === 'todos' || c.situacao === q.situacao);
    // Cada papel no relógio da loja dele; o "hoje" do alto é o da primeira.
    const porId = new Map(casos.map((c) => [c.id, c]));
    const aqui = lojas[0] ? naLoja(agora, lojas[0].fuso) : naLoja(agora, null);
    return {
      papel: 'presidente', hoje: aqui.dia, abertas: await visitasNoAlto(this.db, u, lojas, agora), faixa: casos.length ? f.faixaDosUrgentes(casos, nomes) : null,
      pede: faltam.map((c) => ({ id: c.id, titulo: f.orgaoELoja(c), texto: f.oQuePede(c, nomes), pasta: aPastaDoCaso(c) })),
      proximos: proximosDias(casos, aqui).map((e) => f.nosProximosDias(e, porId.get(e.id)!)), contagem: contarSituacoes(achados),
      itens: daSituacao.slice(0, MAX_NA_LISTA).map(linhaDaLista), total: daSituacao.length, lojas: lojas.map((l) => lojaNaTela(l, agora)), leitor: leitorLigado(),
    };
  }
  private oQueSeBusca(c: CasoDoBanco): string {
    return semAcento([f.nomeDoOrgao(c), f.queEhIsto(c), c.numero, c.assunto, c.loja].filter(Boolean).join(' '));
  }

  private async doGerente(u: AuthUser, lojas: Loja[], agora: Date): Promise<ListaDoGerente> {
    const ajustes = await lerAjustes(this.db, u.tenantId);
    const { dia: hoje } = naLoja(agora, lojas[0]?.fuso ?? null);
    const pontos = await lerPontosDaLoja(this.db, u.tenantId, lojas, somarDias(hoje, -DIAS_DO_FEITO));
    const abertos = pontos.filter((p) => !p.feitoDia).sort((a, b) => ((a.ate ?? '9999') < (b.ate ?? '9999') ? -1 : (a.ate ?? '9999') > (b.ate ?? '9999') ? 1 : 0));
    const feitos = pontos.filter((p) => p.feitoDia).sort((a, b) => ((a.feitoDia as string) < (b.feitoDia as string) ? 1 : (a.feitoDia as string) > (b.feitoDia as string) ? -1 : 0));
    const visitas = ajustes.gerenteVisitas ? await lerVisitasDaLoja(this.db, u.tenantId, lojas) : null;
    return {
      papel: 'gerente', hoje, abertas: await visitasNoAlto(this.db, u, lojas, agora), faixa: f.faixaDoGerente(abertos.length, feitos.length), pontos: [...abertos, ...feitos].slice(0, MAX_NA_LISTA).map((p) => pontoNaTela(p, hoje)),
      visitas: visitas?.slice(0, MAX_NA_LISTA).map((v) => ({ orgao: v.orgao, quando: f.visitaDoGerente(v, hoje), soOrientou: v.soOrientou })) ?? null,
      pedeFoto: await pedeFoto(this.db, u.tenantId), lojas: lojas.map((l) => lojaNaTela(l, agora)),
    };
  }

  /** A gaveta de um papel. Só o presidente e o C&O: a gerência recebe a recusa antes de se olhar se ele existe. */
  async abrir(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<CasoAberto> {
    exigirLigada();
    exigirPresidente(u);
    const { c, pontos, ajustes, loja } = await this.vez.olhar(u, unidade, id, agora);
    const nomes = await lerQuemResponde(this.db, u.tenantId);
    const lugar = await this.lugar(u.tenantId, c.lojaId);
    const vaiPagar = c.tipo === 'auto' && c.papel === 'papel' && !c.entregueDia && !c.encerradoDia;
    const eventos = await lerEventos(this.db, u.tenantId, { casoId: c.id, visitaId: c.visitaId });
    return {
      id: c.id, versao: c.versao, papel: c.papel, papelId: c.papelId, mandadoId: c.papel === 'na_caixa' ? c.mandadoId : null, titulo: f.nomeDoOrgao(c), sub: `${f.queEhIsto(c)} · ${c.loja}`,
      lojaId: c.lojaId, loja: c.loja, situacao: c.situacao, nome: NOME_DA_SITUACAO[c.situacao], tom: f.NOME_DO_CHIP[c.situacao], topo: f.topoDoCaso(c), diz: f.oQueDiz(c),
      prazo: f.oPrazo(c, nomes, ajustes), lei: f.aLeiDiz(c, lugar), antesDePagar: vaiPagar ? f.antesDePagar(c, await outrasVezes(this.db, u.tenantId, c, ajustes, agora), lugar) : null,
      caixa: f.aCaixaDoMinisterio(c), pontos: pontos.map((p) => pontoNaTela(p, c.agora.dia)), historia: contarAHistoria(c, { eventos, pontos, pasta: await lerPassos(this.db, u.tenantId, c.id), nomes, eu: u.colaboradorId, fuso: loja.fuso }),
      fotos: await this.asFotos(u.tenantId, c, loja), acoes: acoesDoCaso(c), pasta: aPastaDoCaso(c), temArquivo: c.temArquivo, campos: camposDe(c), recado: recadoPronto(c, nomes), agora: c.agora,
      dias: { chegou: c.recebidoDia, entregue: c.entregueDia }, sai: f.oQueSai(c.tipo), quem: quemPodeTerEntregue(nomes), pedeFoto: await pedeFoto(this.db, u.tenantId), leitor: leitorLigado(),
    };
  }

  /** O papel como o fiscal deixou. Abrir fica anotado, como em Vencimentos. */
  async arquivo(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<{ bytes: Buffer; nome: string; mime: string }> {
    exigirLigada();
    exigirPresidente(u);
    const { c } = await this.vez.olhar(u, unidade, id, agora);
    if (c.papelId) return this.vencimentos.arquivo(u, unidade, c.papelId);
    if (c.papel === 'na_caixa' && c.mandadoId) return this.caixa.arquivo(u, [c.lojaId], c.mandadoId);
    throw naoAchei(TEXTOS.semPapel, 'SEM_ARQUIVO');
  }

  /** A cidade da loja, para a tabela das leis. Sem ela, a tabela só fala do que vale no país inteiro. */
  private async lugar(tenantId: string, lojaId: string): Promise<LugarDaRegra | null> {
    const l = (await this.regras.lugaresDasLojas(tenantId, [lojaId], await this.regras.ligadas())).get(lojaId)?.lugar ?? null;
    return l ? { uf: l.uf, codigoMunicipio: l.codigoMunicipio } : null;
  }

  private async asFotos(tenantId: string, c: CasoDoBanco, loja: Loja): Promise<{ id: string; nome: string }[]> {
    const r = linhas(
      await this.db.execute(sql`
        select t.id::text as id, t.tipo, t.criado_em as em from fiscalizacao_foto t
         where t.tenant_id = ${tenantId}::uuid and (t.caso_id = ${c.id}::uuid or t.visita_id = ${c.visitaId}::uuid)
         order by t.criado_em, t.id`),
    );
    const NOME: Record<string, string> = { comprovante: 'O comprovante da entrega', decisao: 'O papel da decisão', visita: 'O que ele olhou' };
    return r.map((l) => {
      const em = naLoja(new Date(l.em), loja.fuso);
      return { id: l.id, nome: `${NOME[l.tipo] ?? 'Foto'}, ${f.diaCurto(em.dia, c.agora.dia)} às ${em.hora}` };
    });
  }
}

/** Quem pode ter entregado a resposta, para a escolha do protocolo. */
const quemPodeTerEntregue = (n: Nomes): { responde: Responde; nome: string }[] =>
  (['advogado', 'contadora', 'loja'] as const).map((r) => ({ responde: r, nome: f.quemResponde(r, n) }));
