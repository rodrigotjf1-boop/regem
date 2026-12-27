import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { nomeDaLoja } from '../admissao/link-da-admissao';
import { MidiaService } from '../midia/midia.service';
import { acharAPessoa } from './a-pessoa';
import { cifrarArquivo, emDoisGrupos, guardarArquivo, linkDaCopia, oLinkDoArquivo } from './arquivo-guardado';
import { Bloco, CopiaLida, Secao, secao } from './copia-blocos';
import { lerACopia } from './copia';
import { lerACopiaDaEquipe } from './copia-da-equipe';
import { gerarFolha } from './copia-pdf';
import { TEXTOS, anotarNoPedido, conflito, exigirPresidente, linhas, recusar, type Executor } from './dados.comum';
import * as f from './dados.frases';
import { DIAS_DA_COPIA, HORAS_DA_IMPRESSA, confirmouEscrevendo, fraseQueConfirma } from './dados.regras';
import type { EntregarCopiaDto } from './dto/dados-da-loja.dto';
import { porQuem } from './o-cadastro';
import { contarDaEquipe, contarDaPessoa } from './o-que-tem';
import { pedidaPelaGerencia, type PedidoComConta, type PedidoLido } from './pedido-lido';
import { PedidosLeituraService } from './pedidos-leitura.service';
import { PinDosDadosService } from './pin-dos-dados.service';
import { Guardado, VezDoPedidoService, oGuardado } from './vez-do-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O link vem só aqui, para quem entregou. `texto`: a mensagem pronta, sem o código, que vai por outro caminho. */
export interface LinkEntregue { url: string; codigo: string; ate: string; texto: string }
export type CopiaEntregue = Guardado & { link: LinkEntregue | null };

/** Tudo é lido de um retrato só: a contagem que fica na prova é a do papel. */
const RETRATO = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;
const TETO_DAS_FOTOS = 8 * 1024 * 1024;
const MAX_DE_FOTOS = 120;
const FOTOS_POR_VEZ = 4;

/**
 * ENTREGAR A CÓPIA DOS DADOS (CD-7): impressa, na loja, ou num link com código que vale 7 dias. Só o presidente (e o C&O), escrevendo "entregar" e o
 * número, com o PIN de aprovação, e só depois de alguém conferir quem é (CD-4). O papel nunca vai por conversa nem por e-mail: o Regem mostra o link
 * e o código a quem entregou, e ninguém mais os recebe.
 */
@Injectable()
export class CopiaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
    private readonly leitura: PedidosLeituraService,
    private readonly pin: PinDosDadosService,
    private readonly midia: MidiaService,
  ) {}

  async entregar(u: AuthUser, unidade: string | null, id: string, d: EntregarCopiaDto, agora = new Date()): Promise<CopiaEntregue> {
    exigirPresidente(u);
    const desfecho = `copia_${d.como}` as const;
    const jaEntreguei = async (ex: Executor, p: PedidoLido) => p.desfecho === desfecho && (await this.vez.jaFoi(ex, p, u, d.versao, 'fechou', { como: desfecho }));
    const v = await this.vez.olhar(u, unidade, id, agora);
    if (await jaEntreguei(this.db, v.p)) {
      // A resposta traz o link e o código de novo: quem repete prova quem é outra vez.
      await this.pin.conferir(u, `pedido:${v.p.id}`, d.pin, v.p.lojaId);
      return this.oQueJaFoi(v.p, u);
    }
    this.vez.conferirVersao(v.p, d.versao);
    this.vez.conferirAcao(v, u, 'copia');
    if (!confirmouEscrevendo('entregar', v.p.numero, d.escrito)) recusar(`Para confirmar, escreva: ${fraseQueConfirma('entregar', v.p.numero)}`, 'FALTA_A_FRASE');
    await this.pin.conferir(u, `pedido:${v.p.id}`, d.pin, v.p.lojaId);

    // Ler, buscar as fotos (com rede) e desenhar, tudo fora da transação que grava (V167): se algo falhar aqui, nada mudou.
    const lida = await this.lerTudo(v.p);
    const imagens = await this.asFotos(u.tenantId, lida.secoes);
    const arquivoId = randomUUID();
    const link = d.como === 'link' ? oLinkDoArquivo(arquivoId) : null;
    const arquivo = cifrarArquivo(await gerarFolha(await this.aFolha(v.p, lida.secoes), imagens), 'application/pdf');

    const r = await this.vez.naVez(u, unidade, id, agora, async (tx, na) => {
      const { p } = na;
      if (await jaEntreguei(tx, p)) return { repetido: p };
      this.vez.conferirVersao(p, d.versao);
      this.vez.conferirAcao(na, u, 'copia');
      await this.vez.fecharCodigo(tx, p);
      const vence = await guardarArquivo(tx, p, u, arquivoId, arquivo, { tipo: 'copia', horas: link ? DIAS_DA_COPIA * 24 : HORAS_DA_IMPRESSA, link });
      await anotarNoPedido(tx, p.id, u, 'copia_pronta', { como: d.como });
      const feito = await this.vez.mudar(
        tx, p, u,
        [sql`desfecho = ${desfecho}, feito_dia = ${p.hoje}::date, feito_em = now(), resultado = ${JSON.stringify(lida.resultado)}::jsonb`, this.vez.quem('feito_por', u)],
        { tipo: 'fechou', detalhe: { como: desfecho } }, 'dados.copia', { ...('equipe' in lida.resultado ? { equipe: lida.resultado.equipe } : lida.resultado) },
      );
      return { feito, vence: vence as Date };
    });
    if (r.repetido) return this.oQueJaFoi(r.repetido, u);
    return { ...r.feito, link: link && (await this.oLink(v.p, u, link, r.vence)) };
  }

  /** O mesmo toque de novo: o mesmo link e o mesmo código, enquanto a cópia ainda abre. */
  private async oQueJaFoi(p: PedidoComConta, u: AuthUser): Promise<CopiaEntregue> {
    const [a] = linhas(
      await this.db.execute(sql`
        select id::text as id, vence_em from dados_arquivo
         where tenant_id = ${p.tenantId}::uuid and pedido_id = ${p.id}::uuid and tipo = 'copia' and endereco_hash is not null and conteudo is not null and vence_em > now()`),
    );
    return { ...oGuardado(p), link: a ? await this.oLink(p, u, oLinkDoArquivo(a.id), new Date(a.vence_em)) : null };
  }

  private async oLink(p: PedidoComConta, u: AuthUser, l: { endereco: string; codigo: string }, vence: Date): Promise<LinkEntregue> {
    const url = linkDaCopia(l.endereco);
    const ate = f.diaComSemana(f.naLoja(vence, p.fuso).dia, p.hoje);
    return { url, codigo: emDoisGrupos(l.codigo), ate, texto: f.textoDoLink(p.nome, url, ate, await this.leitura.assinatura(u, p.loja)) };
  }

  /** O que a loja tem desta pessoa e a contagem de cada parte, do mesmo retrato do banco. */
  private lerTudo(p: PedidoComConta): Promise<CopiaLida> {
    const mudou = () => conflito(TEXTOS.mudou, 'MUDOU', { versao: p.versao });
    return this.db.transaction(async (tx: any): Promise<CopiaLida> => {
      if (p.colaboradorId) {
        const o = { fuso: p.fuso, comValores: !(await pedidaPelaGerencia(tx, p)) };
        const secoes = await lerACopiaDaEquipe(tx, p.tenantId, p.colaboradorId, { ...o, hoje: p.hoje });
        if (!secoes) throw mudou();
        const contador = await this.leitura.contador(p.tenantId, tx);
        const exames = secao('Exames', { linhas: [{ texto: `O Regem não guarda. Estão com ${contador ?? 'a contabilidade da loja'}: peça lá.` }] });
        return { secoes: [...secoes, ...exames], resultado: { equipe: await contarDaEquipe(tx, p.tenantId, p.colaboradorId, o), contador } };
      }
      const quem = porQuem(p);
      const pessoa = quem ? await acharAPessoa(tx, p.tenantId, quem, { comVaga: true }) : null;
      if (!pessoa) throw mudou();
      const contagem = await contarDaPessoa(tx, pessoa);
      return { secoes: await lerACopia(tx, pessoa, { fuso: p.fuso, daVagaPrimeiro: p.quem === 'candidato', temConversa: contagem.conversas > 0 }), resultado: { contagem } };
    }, RETRATO);
  }

  private async aFolha(p: PedidoComConta, secoes: Secao[]) {
    const dia = (iso: string) => iso.split('-').reverse().join('/');
    return {
      titulo: 'Cópia dos seus dados',
      sub: [await nomeDaLoja(this.db, p.tenantId, p.lojaId), `Pedido nº ${p.numero}, de ${dia(p.pediuDia)}. Feita em ${dia(p.hoje)}.`],
      abertura: p.colaboradorId ? f.DE_ONDE_VEM_DA_EQUIPE : f.DE_ONDE_VEM,
      secoes,
      rodape: `Pedido nº ${p.numero}. Tem algo errado? Fale com a loja.`,
    };
  }

  /**
   * As fotos do ponto, buscadas onde ficam guardadas: as mais recentes primeiro, até o teto. O que não coube ou já saiu é dito no papel. Sem rede, a
   * entrega para aqui, antes de qualquer efeito.
   */
  private async asFotos(tenantId: string, secoes: readonly Secao[]): Promise<Map<string, Buffer>> {
    const imagens = new Map<string, Buffer>();
    const bloco = secoes.flatMap((s) => s.blocos).find((b): b is Bloco & { fotos: NonNullable<Bloco['fotos']> } => !!b.fotos?.length);
    if (!bloco) return imagens;
    let bytes = 0;
    for (let i = 0; i < Math.min(bloco.fotos.length, MAX_DE_FOTOS) && bytes < TETO_DAS_FOTOS; i += FOTOS_POR_VEZ) {
      const vez = bloco.fotos.slice(i, i + FOTOS_POR_VEZ);
      const lidas = await Promise.all(vez.map((x) => this.midia.lerDaEmpresa(tenantId, x.endereco, TETO_DAS_FOTOS)));
      for (const [k, x] of lidas.entries()) {
        // O PDF só aceita estas duas.
        if (!x || (x.mime !== 'image/jpeg' && x.mime !== 'image/png') || bytes + x.buffer.length > TETO_DAS_FOTOS) continue;
        imagens.set(vez[k].endereco, x.buffer);
        bytes += x.buffer.length;
      }
    }
    const foram = bloco.fotos.filter((x) => imagens.has(x.endereco)).length;
    if (foram < bloco.fotos.length) bloco.nota = f.quantasFotos(foram, bloco.fotos.length);
    return imagens;
  }
}
