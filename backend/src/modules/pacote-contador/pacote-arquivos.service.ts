// OS ARQUIVOS QUE SE REFAZEM E O "BAIXAR TUDO". Os XML das notas e as fotos dos cupons já moram no Regem: em vez de uma segunda cópia, o pacote guarda a
// lista do que foi mandado, e o arquivo nasce de novo na hora de baixar, sempre igual. O zip sai um arquivo de cada vez, sem encher a memória e sem
// segurar quem está vendendo.
import { Inject, Injectable } from '@nestjs/common';
import { zipAosPoucos, type NoZip } from '../../common/zip';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { codigoDoErro } from '../governo/governo.comum';
import { MidiaService } from '../midia/midia.service';
import type { ComprasDoMes } from './fontes/compra';
import { SEM_LOJA } from './fontes/comum';
import type { OficiaisEmitidas } from './fontes/notas-emitidas';
import { oficiaisDeCompra, oficiaisEmitidas, type DeQuem } from './fontes/oficiais';
import type { MesLido } from './pacote-fontes.service';
import { ehRefeito, MIME, type Refeito } from './pacote.arquivos';
import { cuponsEmPdf, fotoAbre, type CupomNoPdf } from './pacote.cupons-pdf';
import type { ArquivoDoPacote, Loja } from './pacote.fatos';
import { nomesDeArquivo } from './pacote.textos';

/** As listas que o pacote guarda no dia do envio: delas saem, depois, os mesmos XML e os mesmos cupons. */
export type Congelado = { mes: string; empresa: string; emitidas: OficiaisEmitidas | null; compra: ComprasDoMes | null };
export const congelar = ({ recorte, detalhes }: MesLido): Congelado =>
  ({ mes: recorte.mes, empresa: detalhes.empresa, emitidas: detalhes.notas?.oficiais ?? null, compra: detalhes.compra });

/** Um arquivo de uma lista a baixar. `abrir` traz os bytes na vez dele; nos que se refazem, é nulo. O 'aviso' é um texto do próprio zip, e não uma parte. */
export type ParaBaixar = Pick<ArquivoDoPacote, 'alvo' | 'nome' | 'lojaId'> & { tipo: ArquivoDoPacote['tipo'] | 'aviso'; abrir: (() => Promise<Buffer>) | null };
/** O que a porta manda a quem baixa: os bytes de uma vez, com o tamanho, ou aos poucos. */
export type Baixa = { nome: string; mime: string; bytes: Buffer } | { nome: string; mime: string; pedacos: AsyncIterable<Buffer> };

/** A foto do WhatsApp tem uns 300 KB; maior que isto, não é uma. */
const FOTO_ATE = 10 * 1024 * 1024;
/** O PDF dos cupons inteiro. O que passa disto vai na lista, dito. */
const FOTOS_ATE = 40 * 1024 * 1024;
const FOTOS_POR_VEZ = 4;

/** Dois arquivos com o mesmo nome são um só para quem abre o zip: o segundo ganha um número antes do ponto. */
async function* semNomeRepetido(arquivos: AsyncIterable<NoZip>): AsyncGenerator<NoZip> {
  const usados = new Set<string>();
  for await (const a of arquivos) {
    let nome = a.nome;
    for (let i = 2; usados.has(nome.toLowerCase()); i++) nome = a.nome.replace(/(\.[^./]+)?$/, `-${i}$1`);
    usados.add(nome.toLowerCase());
    yield { nome, conteudo: a.conteudo };
  }
}

/** Parou no meio: quem baixa vê a falha (a conexão cai, nunca um zip cortado que parece inteiro), e o log fica sem os valores da consulta. */
async function* zipado(arquivos: AsyncIterable<NoZip>): AsyncGenerator<Buffer> {
  try {
    yield* zipAosPoucos(semNomeRepetido(arquivos));
  } catch (e) {
    throw new Error(`O arquivo do pacote parou no meio: ${codigoDoErro(e)}`);
  }
}

@Injectable()
export class PacoteArquivosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // O tipo só diz o que daqui se usa: sem o `@Inject`, o Nest não teria o que procurar.
    @Inject(MidiaService) private readonly midia: Pick<MidiaService, 'lerDaEmpresa'>,
  ) {}

  /** Um arquivo dos que não se guardam, da lista do dia do envio. */
  async refazer(q: DeQuem, a: Pick<ArquivoDoPacote, 'alvo' | 'nome'> & { tipo: Refeito }, c: Congelado): Promise<Baixa> {
    const mime = MIME[a.tipo];
    if (a.tipo === 'cupons') return { nome: a.nome, mime, bytes: await this.cupons(q.tenantId, c) };
    return { nome: a.nome, mime, pedacos: zipado(a.tipo === 'xml_emitidas' ? oficiaisEmitidas(this.db, q, c.emitidas!, a.alvo) : this.comprasPorLoja(q, c)) };
  }

  /**
   * Tudo num zip, uma pasta por loja (PC-2), com os XML soltos: zip dentro de zip só dá trabalho a quem abre. O PDF dos cupons fica pronto antes do
   * primeiro byte: se o lugar das fotos não responder, a pessoa recebe a recusa, e não meio arquivo.
   */
  async tudo(q: DeQuem, nome: string, arquivos: readonly ParaBaixar[], c: Congelado): Promise<Baixa> {
    const cupons = arquivos.some((a) => a.tipo === 'cupons') ? await this.cupons(q.tenantId, c) : null;
    return { nome, mime: 'application/zip', pedacos: zipado(this.emPastas(q, arquivos, c, cupons)) };
  }

  private async *emPastas(q: DeQuem, arquivos: readonly ParaBaixar[], c: Congelado, cupons: Buffer | null): AsyncGenerator<NoZip> {
    const pasta = this.pastas(q.lojas);
    const na = (loja: string | null, nome: string): string => (loja ? `${pasta(loja)}/${nome}` : nome);
    for (const a of arquivos) {
      if (a.tipo === 'xml_emitidas') for await (const x of oficiaisEmitidas(this.db, q, c.emitidas!, a.alvo)) yield { ...x, nome: na(x.loja.id, `notas-emitidas/${x.nome}`) };
      else if (a.tipo === 'xml_compra') for await (const x of oficiaisDeCompra(this.db, q, c.compra!.oficiais)) yield { ...x, nome: na(x.loja.id, `notas-de-compra/${x.nome}`) };
      else if (a.tipo === 'cupons') yield { nome: na(a.lojaId, a.nome), conteudo: cupons! };
      else yield { nome: na(a.lojaId, a.nome), conteudo: await a.abrir!() };
    }
  }

  /** As notas de compra: numa empresa de várias lojas, uma pasta por loja; numa de uma só, os arquivos direto. */
  private async *comprasPorLoja(q: DeQuem, c: Congelado): AsyncGenerator<NoZip> {
    const pasta = this.pastas(q.lojas);
    for await (const x of oficiaisDeCompra(this.db, q, c.compra!.oficiais)) yield { ...x, nome: q.lojas.length > 1 ? `${pasta(x.loja.id)}/${x.nome}` : x.nome };
  }

  /** A pasta de cada loja, com a de "Sem loja" no fim: o mesmo pedaço de nome que os arquivos dela levam. */
  private pastas(lojas: readonly Loja[]): (id: string) => string {
    const nomes = nomesDeArquivo([...lojas, SEM_LOJA]);
    return (id) => nomes.get(id) ?? nomes.get(SEM_LOJA.id)!;
  }

  /** O lugar das fotos fora do ar é uma recusa ("tente de novo"): nunca um PDF com foto faltando, calado. */
  private async cupons(tenantId: string, c: Congelado): Promise<Buffer> {
    const { cupons } = c.compra!;
    const lidos: CupomNoPdf[] = [];
    let total = 0;
    for (let i = 0; i < cupons.length; i += FOTOS_POR_VEZ) {
      const lote = cupons.slice(i, i + FOTOS_POR_VEZ);
      const cheio = total >= FOTOS_ATE;
      const fotos = cheio ? [] : await Promise.all(lote.map((x) => (x.foto ? this.midia.lerDaEmpresa(tenantId, x.foto, FOTO_ATE) : null)));
      lote.forEach((x, k) => {
        const imagem = fotos[k]?.buffer ?? null;
        const semFoto = !x.foto ? 'Sem a foto: ela não está no Regem em JPG ou PNG'
          : cheio || (imagem && total + imagem.length > FOTOS_ATE) ? 'A foto não coube neste arquivo: peça à loja'
          : !imagem ? 'A foto não está mais no Regem'
          : !fotoAbre(imagem) ? 'A foto não abriu' : null;
        if (!semFoto) total += imagem!.length;
        lidos.push({ ...x, imagem: semFoto ? null : imagem, semFoto });
      });
    }
    return cuponsEmPdf({ empresa: c.empresa, mes: c.mes, cupons: lidos });
  }
}

/** Os arquivos de um mês lido agora, prontos para baixar: cada um se escreve na vez dele. */
export const aoVivo = (arquivos: readonly ArquivoDoPacote[], escrever: (a: ArquivoDoPacote) => Promise<Buffer>): ParaBaixar[] =>
  arquivos.map((a) => ({ tipo: a.tipo, alvo: a.alvo, nome: a.nome, lojaId: a.lojaId, abrir: ehRefeito(a.tipo) ? null : () => escrever(a) }));
