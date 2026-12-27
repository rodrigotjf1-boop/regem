import { HttpException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { codigoDoErro, conflito, naoAchei, UUID } from '../governo/governo.comum';
import type { DeQuem } from './fontes/oficiais';
import { PacoteArquivosService, type Baixa, type Congelado, type ParaBaixar } from './pacote-arquivos.service';
import { PacoteFontesService } from './pacote-fontes.service';
import { ehRefeito } from './pacote.arquivos';
import { abrirArquivo, lerArquivos, lerConteudos, type MesGuardado } from './pacote.guardado';
import { seApagaram } from './pacote.meses';
import type { ParteId } from './pacote.partes';
import { congeladoDe } from './pacote.retrato';
import { mesNoArquivo } from './pacote.textos';
import { VagasDeBaixar } from './pacote.vagas';

// BAIXAR O QUE FOI MANDADO, um arquivo ou todos. Sai o que foi no dia do envio: os que se guardam, de onde estão; os XML e os cupons, da lista daquele dia.
//
//  • O que pesa (o que se refaz na hora, o "Baixar tudo" e o arquivo grande) ocupa uma vaga, e quem pede tem de soltá-la quando a resposta acabar.
//  • A falha de um arquivo é uma recusa com motivo, antes do primeiro byte. Depois dele, a conexão cai: nunca meio arquivo com cara de inteiro.

/** `soltar`: quem entrega chama quando a resposta acaba ou a conexão cai. Mais de uma vez não faz diferença. */
export type Entrega = { baixa: Baixa; soltar: () => void };
export type DoMes = Pick<MesGuardado, 'id' | 'mes' | 'empresa'>;

/** Até aqui, decifrar e mandar não pesa: a planilha e o PDF de um mês comum têm menos de 1 MB. */
const LEVE = 3 * 1024 * 1024;
const NAO_BAIXOU = 'Não consegui montar o arquivo agora. Tente de novo daqui a pouco.';
const semVaga = (): void => undefined;

/** Já com o primeiro pedaço na mão: a leitura que falha logo de saída ainda é uma recusa com motivo. */
async function comecado(pedacos: AsyncIterable<Buffer>): Promise<AsyncIterable<Buffer>> {
  const it = pedacos[Symbol.asyncIterator]();
  const primeiro = await it.next();
  return (async function* () {
    try {
      for (let p = primeiro; !p.done; p = await it.next()) yield p.value;
    } finally {
      await it.return?.();
    }
  })();
}

export const nomeDoZip = (mes: string): string => `pacote-de-${mesNoArquivo(mes)}.zip`;

@Injectable()
export class PacoteBaixarService {
  private readonly log = new Logger('PacoteDoContador');
  /** Uma conta só para a página do escritório e para a tela: as duas gastam a mesma máquina. */
  readonly vagas = new VagasDeBaixar();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly fontes: PacoteFontesService,
    private readonly arquivos: PacoteArquivosService,
  ) {}

  /** Um arquivo destas partes. `de`: de quem é a vaga (o link da pessoa, ou a empresa). */
  async um(tenantId: string, m: DoMes, partes: readonly ParteId[], id: string, de: string): Promise<Entrega> {
    const a = UUID.test(id) ? (await lerArquivos(this.db, tenantId, m.id, partes)).find((x) => x.id === id) : undefined;
    if (!a) throw naoAchei('Este arquivo não está neste pacote.', 'ARQUIVO_NAO_ENCONTRADO');
    if (a.apagado) throw apagou();
    const { nome, mime, alvo, tipo } = a;
    if (ehRefeito(tipo)) return this.naVaga(m.mes, de, async () => this.arquivos.refazer(await this.deQuem(tenantId, m.mes), { nome, alvo, tipo }, await this.congelado(tenantId, m, [a.parte])));
    const guardado = async (): Promise<Baixa> => ({ nome, mime, bytes: await this.bytesDe(tenantId, a.id) });
    return (a.bytes ?? 0) > LEVE ? this.naVaga(m.mes, de, guardado) : { baixa: await this.semFalhar(m.mes, guardado), soltar: semVaga };
  }

  /** "Baixar tudo" e "Baixar a cópia": os arquivos destas partes num zip, uma pasta por loja. O que já se apagou não está ali, e um texto dentro do zip diz isso. */
  tudo(tenantId: string, m: DoMes, partes: readonly ParteId[], de: string): Promise<Entrega> {
    return this.naVaga(m.mes, de, async () => {
      const todos = await lerArquivos(this.db, tenantId, m.id, partes);
      const guardados = todos.filter((a) => !a.apagado);
      if (!guardados.length) throw todos.length ? apagaram() : naoAchei('Este pacote não tem arquivo.', 'ARQUIVO_NAO_ENCONTRADO');
      const lista: ParaBaixar[] = guardados.map(({ id, tipo, alvo, nome, lojaId }) => ({ tipo, alvo, nome, lojaId, abrir: ehRefeito(tipo) ? null : () => this.bytesDe(tenantId, id) }));
      const falta = seApagaram(todos);
      if (falta) lista.push({ tipo: 'aviso', alvo: null, nome: 'o-que-nao-esta-aqui.txt', lojaId: null, abrir: async () => Buffer.from(`${falta}\r\n`, 'utf8') });
      return this.arquivos.tudo(await this.deQuem(tenantId, m.mes), nomeDoZip(m.mes), lista, await this.congelado(tenantId, m, partes));
    });
  }

  /** `montar` com uma vaga na mão. Se ele falhar, a vaga volta aqui; se der certo, quem entrega é que a solta. */
  async naVaga(mes: string, de: string, montar: () => Promise<Baixa>): Promise<Entrega> {
    const soltar = this.vagas.tomar(de);
    try {
      return { baixa: await this.semFalhar(mes, montar), soltar };
    } catch (e) {
      soltar();
      throw e;
    }
  }

  // ─── As peças ───────────────────────────────────────────────────────────────────────────

  /** O motivo vai ao log sem os valores da consulta. */
  private async semFalhar(mes: string, montar: () => Promise<Baixa>): Promise<Baixa> {
    try {
      const b = await montar();
      return 'bytes' in b ? b : { ...b, pedacos: await comecado(b.pedacos) };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.log.error(`Um arquivo do pacote de ${mes} não saiu: ${codigoDoErro(e)}`);
      throw new ServiceUnavailableException({ message: NAO_BAIXOU, code: 'NAO_BAIXOU' });
    }
  }

  private async bytesDe(tenantId: string, id: string): Promise<Buffer> {
    const bytes = await abrirArquivo(this.db, tenantId, id);
    if (!bytes) throw apagou();
    return bytes;
  }
  /** As lojas daquele mês, para o nome das pastas. */
  private async deQuem(tenantId: string, mes: string): Promise<DeQuem> {
    return { tenantId, lojas: (await this.fontes.recorte({ tenantId, mes, hoje: hojeISO(), loja: null }))?.lojas ?? [] };
  }
  private async congelado(tenantId: string, m: DoMes, partes: readonly ParteId[]): Promise<Congelado> {
    return congeladoDe(m.mes, m.empresa ?? 'Empresa', await lerConteudos(this.db, tenantId, m.id, partes.filter((p) => p === 'emitidas' || p === 'compra')));
  }
}

const apagou = () => conflito('Este arquivo tinha dado da equipe e se apagou quando os links venceram. Peça outro à loja.', 'ARQUIVO_APAGADO');
const apagaram = () => conflito('Os arquivos daqui tinham dado da equipe e se apagaram quando os links venceram.', 'ARQUIVO_APAGADO');
