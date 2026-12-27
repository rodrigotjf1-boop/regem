import { BadRequestException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { ehServidorLocal } from '../../../common/modo';
import type { CardapioEmImagem, ImagensDoCardapio } from '../../../common/cardapio-em-imagem';
import { MidiaService } from '../../midia/midia.service';
import { CardapioService } from '../cardapio.service';
import { menuParaOPublico } from '../menu-publico';
import { produtoCitado, type ProdutoDaLoja } from '../../whatsapp/foto-do-produto';
import { FolhaDoCardapio, PlanoDasFolhas, desenharCardapio, folhaDoMenu, impressaoDaFolha, planoDasFolhas } from './desenho';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CARDÁPIO EM IMAGEM (pedido do dono de 11/12/2026; o desenho em `desenho.ts`). As folhas saem do cardápio PÚBLICO — o
// mesmo que o cliente vê no link, pela mesma montagem (`CardapioService.menu` + `menuParaOPublico`) — e ficam guardadas na
// mídia da empresa, em `<empresa>/cardapio-em-imagem/<cardápio>/<impressão>-<i>-de-<n>.png`. A impressão digital muda quando
// muda o que a folha escreve: o mesmo cardápio manda as mesmas imagens (desenhadas "uma vez só"), e o cardápio que mudou
// desenha de novo na primeira vez que alguém pede. Só na nuvem: o servidor da loja repassa o botão à nuvem, e o atendente
// responde na nuvem.

const ASSUNTO = 'cardapio-em-imagem';

/** As folhas de OUTRO conteúdo ficam 1 hora antes de sair: a Meta e a Evolution buscam a imagem pelo link no envio. */
export const GUARDAR_AS_ANTIGAS_MS = 60 * 60_000;

export const nomeDaFolha = (impressao: string, i: number, n: number) => `${impressao}-${i}-de-${n}.png`;

/** "fa3bfbca7a754dfe-1-de-2.png" → a impressão, a folha e o total; null para outro nome. */
export function lerNomeDaFolha(nome: string): { impressao: string; i: number; n: number } | null {
  const m = /^([0-9a-f]{16})-(\d)-de-(\d)\.png$/.exec(String(nome ?? ''));
  if (!m) return null;
  const i = Number(m[2]);
  const n = Number(m[3]);
  return i >= 1 && i <= n ? { impressao: m[1], i, n } : null;
}

/** Os arquivos de outra impressão gravados há mais de 1 hora (os que podem sair); o de data desconhecida fica. */
export function folhasParaApagar(guardadas: { nome: string; gravadoEm: number | null }[], impressao: string, agora: number): string[] {
  return guardadas
    .filter((g) => lerNomeDaFolha(g.nome)?.impressao !== impressao && g.gravadoEm !== null && agora - g.gravadoEm > GUARDAR_AS_ANTIGAS_MS)
    .map((g) => g.nome);
}

/**
 * A legenda de cada folha: "Cardápio · Loja (1 de 2)"; a última leva o link (com as fotos), no cardápio enorme quantos
 * itens não couberam, o aviso de que dá para pedir a foto de um produto pelo nome (`dicaDaFoto`) e, no cardápio com algum
 * prato cru ou mal passado, a frase do asterisco.
 */
export function legendasDasFolhas(loja: string, n: number, link: string, fora: number, dica?: string | null, asterisco?: string | null): string[] {
  const nome = String(loja ?? '').trim();
  return Array.from({ length: n }, (_, i) => {
    const cabeca = `Cardápio${nome ? ` · ${nome}` : ''}${n > 1 ? ` (${i + 1} de ${n})` : ''}`;
    if (i < n - 1) return cabeca;
    const linhas = [cabeca];
    if (fora > 0) linhas.push(fora === 1 ? '1 item não coube nas imagens: está no link.' : `${fora} itens não couberam nas imagens: estão no link.`);
    if (link) linhas.push(`Com as fotos: ${link}`);
    if (dica) linhas.push(dica);
    if (asterisco) linhas.push(`* ${asterisco}`);
    return linhas.join('\n');
  });
}

// O AVISO DA FOTO DO PRODUTO (pedido do dono de 11/12/2026: "se quiser ver a foto de algum produto, só dizer o nome e pedir,
// ex. 'Me envia a foto do trio 08'"). As folhas não têm as fotos — quem tem pouca internet pede a de um produto pelo nome, e o
// atendente manda a foto do cadastro com o botão "Ver no cardápio" (`whatsapp/foto-do-produto.ts`, ERR-335). O aviso só sai
// quando alguém responde ao pedido: o atendente virtual desta loja ligado (`robo_ativo`, o mesmo portão do `responder`) e um
// produto com foto para servir de exemplo — o 1º da folha, conferido pela MESMA regra que acha o produto na pergunta
// (`produtoCitado`): o exemplo pedido do jeito que está escrito acha esse produto.

/** Os nomes que levam "do"/"da" no exemplo ("a foto do Trio 08", "a foto da Batata frita"); o resto leva "de". */
const MASCULINOS = new Set(['trio', 'combo', 'lanche', 'hamburguer', 'burger', 'sanduiche', 'numero', 'x', 'acai', 'refrigerante', 'suco', 'milk', 'pastel', 'pao', 'cachorro', 'hot', 'prato', 'file', 'frango', 'espetinho', 'kit', 'balde']);
const FEMININOS = new Set(['batata', 'porcao', 'coca', 'pizza', 'cerveja', 'agua', 'torta', 'salada', 'esfiha', 'coxinha', 'tapioca', 'marmita', 'marmitex', 'sobremesa', 'bebida', 'fritas', 'calabresa', 'picanha', 'costela']);

/** O nome como o cliente escreveria: sem emoji, aspas nem espaços repetidos (o acento e o hífen ficam). */
export function nomeDoExemplo(nome: unknown): string {
  return String(nome ?? '')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}"“”]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "do", "da" ou "de" antes do nome do exemplo, pela primeira palavra. */
export function artigoDoExemplo(nome: string): 'do' | 'da' | 'de' {
  const primeira = String(nome ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .find(Boolean);
  if (!primeira) return 'de';
  if (MASCULINOS.has(primeira)) return 'do';
  if (FEMININOS.has(primeira)) return 'da';
  return 'de';
}

/**
 * A linha do aviso na legenda da última folha, ou null (o atendente desligado, ou nenhum produto com foto que sirva de
 * exemplo). O exemplo: o 1º produto com foto, à venda, na ordem da folha (as categorias na ordem; depois os de categoria
 * desconhecida), com o nome de 3 a 28 letras que o `produtoCitado` acha sozinho entre os do cardápio.
 */
export function dicaDaFoto(menu: any): string | null {
  if (menu?.robo?.ativo !== true) return null;
  const produtos: any[] = Array.isArray(menu?.produtos) ? menu.produtos : [];
  const cats: any[] = Array.isArray(menu?.categorias) ? menu.categorias : [];
  const conhecidas = new Set(cats.map((c) => c?.id));
  const naOrdem = [...cats.flatMap((c) => produtos.filter((p) => p?.categoriaId === c?.id)), ...produtos.filter((p) => !conhecidas.has(p?.categoriaId))];
  const daLoja: ProdutoDaLoja[] = produtos.map((p) => ({ id: String(p?.id ?? ''), nome: String(p?.nome ?? '').trim(), imagem: p?.imagemRef ?? null }));
  for (const p of naOrdem) {
    if (!(typeof p?.imagemRef === 'string' && p.imagemRef.trim()) || p?.esgotado === true) continue;
    const nome = nomeDoExemplo(p?.nome);
    if (nome.length < 3 || nome.length > 28) continue;
    const frase = `Me envia a foto ${artigoDoExemplo(nome)} ${nome}`;
    const achado = produtoCitado(frase, daLoja);
    if (!achado?.ids.includes(String(p.id))) continue;
    return `📷 Quer ver a foto de algum produto? É só pedir pelo nome, por exemplo: "${frase}".`;
  }
  return null;
}

@Injectable()
export class CardapioEmImagemService implements CardapioEmImagem {
  private readonly logger = new Logger('CardapioEmImagem');
  /** O desenho em curso de cada cardápio e conteúdo: dois pedidos juntos esperam o mesmo, sem desenhar duas vezes. */
  private readonly emCurso = new Map<string, Promise<string[]>>();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly cardapio: CardapioService,
    private readonly midia: MidiaService,
  ) {}

  async imagens(tenantId: string, cardapioId?: string | null): Promise<ImagensDoCardapio> {
    if (ehServidorLocal()) throw new ServiceUnavailableException('O cardápio em imagem é montado na nuvem.');
    const cfg = await this.cardapioDaEmpresa(tenantId, cardapioId);
    const link = this.cardapio.linkDoCardapio(cfg.token);
    // `menu` recusa o cardápio desligado ("Cardápio indisponível.") — a mesma regra do link.
    const menu: any = menuParaOPublico(await this.cardapio.menu(cfg.token));
    const folha = folhaDoMenu(menu, link);
    if (!folha.categorias.length) throw new BadRequestException('O cardápio não tem itens à venda para mostrar.');
    const plano = planoDasFolhas(folha);
    const impressao = impressaoDaFolha(folha);
    const pasta = `${tenantId}/${ASSUNTO}/${cfg.id}`;
    const chave = `${pasta}/${impressao}`;
    let urls = this.emCurso.get(chave);
    if (!urls) {
      urls = this.guardadasOuDesenhadas(pasta, impressao, folha, plano).finally(() => this.emCurso.delete(chave));
      this.emCurso.set(chave, urls);
    }
    return {
      urls: await urls,
      legendas: legendasDasFolhas(String(menu?.loja?.nome ?? '').trim() || folha.loja, plano.folhas, link, plano.fora, dicaDaFoto(menu), menu?.loja?.asterisco),
      itens: plano.itens,
      fora: plano.fora,
    };
  }

  /** O cardápio escolhido (conferido na empresa) ou o da empresa — a mesma escolha do PDF de antes. */
  private async cardapioDaEmpresa(tenantId: string, cardapioId?: string | null): Promise<{ id: string; token: string }> {
    const id = String(cardapioId ?? '').trim();
    if (id && !/^[0-9a-fA-F-]{36}$/.test(id)) throw new BadRequestException('Cardápio inválido.');
    const r: any = await this.db.execute(sql`
      select id, token
        from cardapio_config
       where tenant_id = ${tenantId}
         ${id ? sql`and id = ${id}` : sql``}
       order by (unidade_id is null) desc, id
       limit 1
    `);
    const cfg = (r?.rows ?? r)?.[0];
    if (!cfg?.id || !cfg?.token) throw new NotFoundException('Cardápio não encontrado.');
    return { id: String(cfg.id), token: String(cfg.token) };
  }

  /** As folhas desta impressão já guardadas (todas) ou desenhadas agora; depois de subir, as antigas saem. */
  private async guardadasOuDesenhadas(pasta: string, impressao: string, folha: FolhaDoCardapio, plano: PlanoDasFolhas): Promise<string[]> {
    const nomes = Array.from({ length: plano.folhas }, (_, i) => nomeDaFolha(impressao, i + 1, plano.folhas));
    // Não deu para listar: desenha de novo e não apaga nada ("não li" nunca vira "pasta vazia").
    const guardadas = await this.midia.listarPasta(pasta).catch((e: any) => {
      this.logger.warn(`a pasta do cardápio em imagem não foi lida (desenha de novo, sem apagar nada): ${e?.message ?? e}`);
      return null;
    });
    if (guardadas && nomes.every((n) => guardadas.some((g) => g.nome === n))) return nomes.map((n) => this.midia.urlNaPasta(pasta, n));

    const inicio = Date.now();
    const { pngs } = await desenharCardapio(folha, plano);
    const urls: string[] = [];
    for (let i = 0; i < pngs.length; i++) urls.push(await this.midia.subirNaPasta(pasta, nomes[i], pngs[i]));
    this.logger.log(
      `cardápio em imagem desenhado: ${pngs.length} folha(s), ${pngs.map((b) => Math.round(b.length / 1024)).join(' + ')} KB, ` +
        `${plano.itens} itens${plano.fora ? ` (${plano.fora} de fora)` : ''}${plano.comDescricao ? '' : ', sem a descrição'}, ${Date.now() - inicio} ms`,
    );
    if (guardadas?.length) {
      try {
        const velhas = folhasParaApagar(guardadas, impressao, await this.agoraNoBanco());
        if (velhas.length) await this.midia.apagarDaPasta(pasta, velhas);
      } catch (e: any) {
        this.logger.warn(`as imagens antigas do cardápio não saíram (ficam para a próxima vez): ${e?.message ?? e}`);
      }
    }
    return urls;
  }

  /** O relógio do banco (V144): a idade das folhas guardadas não depende do relógio desta máquina. */
  private async agoraNoBanco(): Promise<number> {
    const r: any = await this.db.execute(sql`select extract(epoch from now())::float8 as agora`);
    const s = Number((r?.rows ?? r)?.[0]?.agora);
    if (!Number.isFinite(s)) throw new Error('o relógio do banco não respondeu');
    return Math.round(s * 1000);
  }
}
