import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import { Cifrado, cifrarArquivo, guardarArquivo } from './arquivo-guardado';
import { TEXTOS, exigirPresidente, recusar, type Executor } from './dados.comum';
import type { EntregarGravacaoDto } from './dto/dados-da-loja.dto';
import type { PedidoLido } from './pedido-lido';
import { PinDosDadosService } from './pin-dos-dados.service';
import { Guardado, VezDoPedidoService, oGuardado } from './vez-do-pedido.service';

/**
 * ENTREGAR A GRAVAÇÃO (CD-10): só o presidente (e o C&O), com o PIN, a quem trouxe o pedido da polícia ou da Justiça. O Regem não recebe o vídeo: anota
 * a quem foi, o número do papel, quem recebeu e o dia, e guarda a foto do pedido assinado, se houver. Quem pediu a gravação nunca a recebe daqui.
 */
@Injectable()
export class GravacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
    private readonly pin: PinDosDadosService,
  ) {}

  async entregar(u: AuthUser, unidade: string | null, id: string, d: EntregarGravacaoDto, enviado?: { buffer?: Buffer }, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    const [papel, recebeu] = [this.escrito(d.papel, 'papel: o número do papel.'), this.escrito(d.recebeu, 'recebeu: quem recebeu.')];
    const foto = this.aFoto(enviado);
    const desfecho = `gravacao_${d.a}` as const;
    // O mesmo toque de novo é o que gravou exatamente isto. Com outro papel, outro nome ou outro dia, é outra entrega (V149).
    const jaEntreguei = async (ex: Executor, p: PedidoLido) =>
      p.desfecho === desfecho && p.entregaPapel === papel && p.entregaRecebeu === recebeu && p.feitoDia === d.dia && (await this.vez.jaFoi(ex, p, u, d.versao, 'fechou', { como: desfecho }));

    const v = await this.vez.olhar(u, unidade, id, agora);
    if (await jaEntreguei(this.db, v.p)) return oGuardado(v.p);
    this.vez.conferirVersao(v.p, d.versao);
    this.vez.conferirAcao(v, u, 'entregar');
    if (d.dia > v.p.hoje || d.dia < (v.p.gravadoDia as string)) recusar(TEXTOS.diaDaEntrega, 'DIA_INVALIDO');
    await this.pin.conferir(u, `pedido:${v.p.id}`, d.pin, v.p.lojaId);
    const arquivo: Cifrado | null = foto && cifrarArquivo(foto.bytes, foto.mime);

    return this.vez.naVez(u, unidade, id, agora, async (tx, na) => {
      const { p } = na;
      if (await jaEntreguei(tx, p)) return oGuardado(p);
      this.vez.conferirVersao(p, d.versao);
      this.vez.conferirAcao(na, u, 'entregar');
      if (arquivo) await guardarArquivo(tx, p, u, randomUUID(), arquivo, { tipo: 'pedido_assinado' });
      return this.vez.mudar(
        tx, p, u,
        [sql`desfecho = ${desfecho}, feito_dia = ${d.dia}::date, feito_em = now(), entrega_papel = ${papel}, entrega_recebeu = ${recebeu}`, this.vez.quem('feito_por', u)],
        // O número do papel e o nome de quem recebeu ficam no pedido. Na trilha, só quantas letras têm.
        { tipo: 'fechou', detalhe: { como: desfecho } }, 'dados.gravacao', { dia: d.dia, letrasDoPapel: papel.length, letrasDeQuemRecebeu: recebeu.length, comFoto: !!arquivo },
      );
    });
  }

  private escrito(t: string, falta: string): string {
    const s = t.replace(/\s+/g, ' ').trim();
    if (s.length < 2) recusar(falta, 'CORPO_INVALIDO');
    return s;
  }

  /** O tipo sai dos bytes do arquivo, nunca do nome (V127). O tamanho já foi barrado na porta, antes de ler tudo. */
  private aFoto(enviado?: { buffer?: Buffer }): { bytes: Buffer; mime: Cifrado['mime'] } | null {
    if (!enviado) return null;
    const bytes = enviado.buffer ?? Buffer.alloc(0);
    const mime = tipoPelosBytes(bytes);
    if (!mime) recusar(TEXTOS.fotoDoPedido, 'ARQUIVO_INVALIDO');
    return { bytes, mime: mime as Cifrado['mime'] };
  }
}
