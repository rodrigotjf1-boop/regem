import { Inject, Injectable, StreamableFile } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import { lerArquivo } from './arquivo-guardado';
import { campos, secao } from './copia-blocos';
import { gerarFolha } from './copia-pdf';
import { TEXTOS, conflito, exigirPresidente, lerEventos, naoAchei } from './dados.comum';
import * as f from './dados.frases';
import { umPedido } from './pedido-lido';
import { PedidosLeituraService } from './pedidos-leitura.service';

export interface Papel { nome: string; mime: string; bytes: Buffer }
/** O arquivo como a rota o devolve. */
export const baixar = (p: Papel) => new StreamableFile(p.bytes, { type: p.mime, disposition: disposicaoDoArquivo(p.nome), length: p.bytes.length });

/** Um "hoje" que nunca é o do pedido: as datas da prova saem sempre com o ano. */
const COM_O_ANO = '0000-01-01';

/** OS PAPÉIS QUE O PRESIDENTE BAIXA: a cópia para imprimir, o pedido assinado da polícia ou da Justiça e a prova do que foi feito. */
@Injectable()
export class PapeisService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly leitura: PedidosLeituraService,
  ) {}

  /** A cópia que vai impressa, na loja. A do link não se baixa por aqui: quem a abre é a pessoa. */
  async impressa(u: AuthUser, unidade: string | null, id: string): Promise<Papel> {
    exigirPresidente(u);
    const p = await umPedido(this.db, u, unidade, id);
    const a = await lerArquivo(this.db, p, sql`tipo = 'copia' and endereco_hash is null and vence_em > now()`);
    if (!a) throw naoAchei(TEXTOS.copiaSaiu, 'COPIA_SAIU');
    return { nome: `copia-dos-dados-pedido-${p.numero}.pdf`, ...a };
  }

  async pedidoAssinado(u: AuthUser, unidade: string | null, id: string): Promise<Papel> {
    exigirPresidente(u);
    const p = await umPedido(this.db, u, unidade, id);
    const a = await lerArquivo(this.db, p, sql`tipo = 'pedido_assinado'`);
    if (!a) throw naoAchei(TEXTOS.semFotoDoPedido, 'SEM_ARQUIVO');
    return { nome: `pedido-assinado-${p.numero}.${EXTENSAO[a.mime] ?? 'pdf'}`, ...a };
  }

  /** A prova do que foi feito: o número, o que foi pedido, as datas, como se soube quem é, o que saiu e quem fez. Nunca o nome nem o telefone de quem pediu. */
  async prova(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<Papel> {
    exigirPresidente(u);
    const contado = await this.leitura.contado(u, unidade, id, agora);
    if (!contado.feitoDia || !contado.desfecho) throw conflito(TEXTOS.naoCabe, 'NAO_CABE');
    // `eu` vazio: no papel, quem fez aparece pelo nome, e não como "você".
    const p = { ...contado, nome: null, hoje: COM_O_ANO };
    const itens = await this.leitura.oQueFoiFeito(p);
    const eventos = await lerEventos(this.db, u.tenantId, p.id);
    const bytes = await gerarFolha({
      titulo: 'Prova do pedido de dados',
      sub: [`Pedido nº ${p.numero}${p.loja ? `, ${p.loja}` : ''}`, `Tirada em ${f.diaComSemana(contado.hoje, COM_O_ANO)}.`],
      secoes: [
        ...secao('O pedido', { campos: [...f.oPedido(p, '').map((x): [string, string] => [x.rotulo, x.valor]), ...(p.quer === 'gravacao' ? [] : campos(['Último dia da lei', f.diaComSemana(p.ultimo, COM_O_ANO)]))] }),
        ...secao('Como se soube quem é', { linhas: [{ texto: f.quemE(p, '', false).texto }] }),
        ...secao(
          'O que foi feito',
          { campos: campos(['Como acabou', f.comoAcabou(contado.desfecho)], ['Feito em', f.diaComSemana(contado.feitoDia, COM_O_ANO)], ['Número do papel', p.entregaPapel], ['Quem recebeu', p.entregaRecebeu]) },
          { titulo: f.TITULO_DA_LISTA[p.quer], linhas: itens.map((x) => ({ forte: x.titulo, texto: [x.detalhe, x.destino].filter(Boolean).map((t) => `${t}.`).join(' ') })) },
        ),
        ...secao('O que aconteceu', { linhas: eventos.map((e) => ({ forte: f.quandoFoi(e.em, p.fuso, COM_O_ANO), texto: `${f.fraseDoEvento(e, '')}.` })) }),
      ],
      rodape: `Pedido nº ${p.numero}. Esta prova não leva o nome nem o telefone de quem pediu.`,
    });
    return { nome: `prova-pedido-${p.numero}.pdf`, mime: 'application/pdf', bytes };
  }
}

export const EXTENSAO: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
