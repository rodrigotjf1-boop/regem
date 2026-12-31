import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ConferenciaService } from '../conferencia/conferencia.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { MARCA_DO_STORAGE } from '../jobs/expurgo-de-fotos';
import { ProdutoService } from '../produto/produto.service';
import { maiuscula, O } from './achado';
import type { Vivo } from './achados-guardados';
import { AchadosDaPessoaService } from './achados-da-pessoa.service';
import { atorDe, conflito, exigirLigado, exigirPresidente, linhas, naAuditoria, naoAchei, proibido, recusa, semOsDados, type Loja } from './comum';
import { AcertarDto, FotoDto } from './dto/aplicativos.dto';
import { AplicativosPinService } from './pin.service';
import { RespostaDasAcoesService, type Resposta } from './resposta-das-acoes.service';

type OPreco = { id: string; de: number; para: number };
type AFoto = { ids: string[]; temFoto: boolean; imagemRef?: string; quadrada?: string };

/**
 * O QUE MUDA O QUE O CLIENTE VÊ (AP-4): acertar o preço e pôr a foto. Só o presidente, com a prévia e o PIN de aprovação. O preço que vai é o do
 * cadastro, nunca um digitado aqui, e sai por "Conferir com os apps"; a foto é a do produto, pelos mesmos envios da Gestão do catálogo.
 *
 * `acertarAutorizado` e `fotoAutorizada` são do Mister: a página dele já conferiu o PIN da pessoa. Nenhuma rota chega nelas.
 */
@Injectable()
export class MudancasComPinService {
  private readonly log = new Logger('LojasNosAplicativos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pessoa: AchadosDaPessoaService,
    private readonly respostas: RespostaDasAcoesService,
    private readonly pin: AplicativosPinService,
    private readonly conferencia: ConferenciaService,
    private readonly produto: ProdutoService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O preço do cadastro vai ao aplicativo. `de` e `para` são os que a pessoa viu na prévia: outro valor pede outra olhada. */
  async acertar(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    exigirPresidente(u);
    const { pin, ...p } = lerPelaPorta(AcertarDto, corpo);
    return this.oPreco(u, unidade, p, () => this.pin.conferir(u, 'preco', pin), agora);
  }
  acertarAutorizado(u: AuthUser, unidade: string | null, p: OPreco, agora = new Date()): Promise<Resposta> {
    exigirPeloMister(u);
    return this.oPreco(u, unidade, p, jaConferido, agora);
  }
  private async oPreco(u: AuthUser, unidade: string | null, { id, de, para }: OPreco, conferirOPin: () => Promise<unknown>, agora: Date): Promise<Resposta> {
    const linha = await this.pessoa.pegar(u, unidade, [id], ['preco']);
    const [a] = await this.pessoa.pendentes(u, linha, agora);
    const { noApp, noRegem, chave } = a.visto;
    if (noApp !== de || noRegem !== para) throw conflito('O preço mudou enquanto você olhava. Confira de novo.', 'MUDOU', { noApp, noRegem });
    await conferirOPin();

    if (!(await this.pessoa.pegarAVez(u, linha.loja, [{ id: a.id, acao: 'acertar_preco' }])).length) return this.respostas.de(u, unidade, linha, agora);
    const desde = await this.respostas.horaDoBanco();
    try {
      await this.conferencia.mandarPrecoAoApp(u.tenantId, linha.loja.id, { canal: a.aplicativo, tipo: 'item', chave }, atorDe(u));
    } catch (e) {
      await this.pessoa.soltar(u, linha.loja, [a.id]);
      throw e;
    }
    await this.auditar(u, linha.loja, 'acertou_preco_no_aplicativo', [a]);
    return this.respostas.de(u, unidade, linha, agora, { recusas: await this.respostas.semFila(u.tenantId, linha.loja.id, [a], desde) });
  }

  /** A foto entra no produto e vai aos aplicativos em que ele está sem. Quando o produto já tem foto no Regem, é ela que vai. */
  async foto(u: AuthUser, unidade: string | null, corpo: unknown, agora = new Date()): Promise<Resposta> {
    exigirLigado();
    exigirPresidente(u);
    const { pin, ...p } = lerPelaPorta(FotoDto, corpo);
    return this.aFoto(u, unidade, p, () => this.pin.conferir(u, 'foto', pin), agora);
  }
  /** Só a foto que o produto já tem: a nova entra pela tela. */
  fotoAutorizada(u: AuthUser, unidade: string | null, ids: string[], agora = new Date()): Promise<Resposta> {
    exigirPeloMister(u);
    return this.aFoto(u, unidade, { ids, temFoto: true }, jaConferido, agora);
  }
  private async aFoto(u: AuthUser, unidade: string | null, { ids, temFoto, imagemRef, quadrada }: AFoto, conferirOPin: () => Promise<unknown>, agora: Date): Promise<Resposta> {
    const linha = await this.pessoa.pegar(u, unidade, ids, ['foto']);
    const abertos = await this.pessoa.pendentes(u, linha, agora);
    const produtoId = abertos[0].produtoId!;
    if ((await this.temFoto(u.tenantId, produtoId)) !== temFoto) throw conflito('A foto deste produto mudou enquanto você olhava. Confira de novo.', 'MUDOU');
    if (imagemRef && !daPastaDaEmpresa(imagemRef, u.tenantId)) throw recusa('Suba a foto de novo: a que chegou não é a que o Regem guardou.', 'FOTO_DE_FORA');
    if (!imagemRef && !temFoto) throw recusa('Escolha ou tire a foto do prato.', 'FALTA_A_FOTO');
    await conferirOPin();

    const daVez = await this.pessoa.pegarAVez(u, linha.loja, abertos.map((a) => ({ id: a.id, acao: 'por_foto' as const })));
    const meus = abertos.filter((a) => daVez.includes(a.id));
    if (!meus.length) return this.respostas.de(u, unidade, linha, agora);
    const desde = await this.respostas.horaDoBanco();
    const ator = atorDe(u);
    if (imagemRef)
      try {
        await this.produto.fotoDoProduto(u.tenantId, produtoId, imagemRef, ator);
      } catch (e) {
        await this.pessoa.soltar(u, linha.loja, daVez);
        throw e;
      }

    // Daqui em diante a foto já está no Regem: o aplicativo que recusar é dito pelo nome, e não desfaz o resto.
    const recusas = new Map<string, string>();
    const foram: Vivo[] = [];
    for (const a of meus)
      try {
        if (a.aplicativo === 'ifood') await this.conferencia.mandarFotoAoIfood(u.tenantId, linha.loja.id, { produtoId, ...(quadrada ? { imagem: quadrada } : {}) }, ator);
        else await this.conferencia.mandarFotoA99(u.tenantId, linha.loja.id, { produtoId }, ator);
        foram.push(a);
      } catch (e) {
        recusas.set(a.id, this.motivo(e, a));
      }
    // O iFood responde na hora, e leva horas para mostrar: a linha sai da lista e volta se amanhã ele seguir sem foto.
    const noIfood = foram.filter((a) => a.aplicativo === 'ifood').map((a) => a.id);
    if (noIfood.length) await this.pessoa.jaMudou(u, linha.loja, noIfood, agora);
    for (const [id, frase] of await this.respostas.semFila(u.tenantId, linha.loja.id, foram.filter((a) => a.aplicativo !== 'ifood'), desde)) recusas.set(id, frase);
    await this.auditar(u, linha.loja, 'pos_foto_nos_aplicativos', meus, { fotoNova: !!imagemRef, ...(recusas.size ? { naoFoi: [...recusas.values()] } : {}) });
    return this.respostas.de(u, unidade, linha, agora, { recusas, ...(imagemRef ? { jaFicou: 'A foto já está no Regem e no cardápio digital.' } : {}) });
  }

  private async temFoto(tenantId: string, produtoId: string): Promise<boolean> {
    const [p] = linhas(await this.db.execute(sql`select coalesce(btrim(imagem_ref), '') <> '' as tem from produto where id = ${produtoId}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`));
    if (!p) throw naoAchei('Este produto não está mais no cadastro.', 'PRODUTO_NAO_ENCONTRADO');
    return p.tem;
  }
  /** O motivo de uma recusa é para a pessoa; o de um erro nosso fica no log. */
  private motivo(e: unknown, a: Vivo): string {
    if (e instanceof HttpException) return e.message;
    this.log.warn(`a foto não foi ao aplicativo ${a.aplicativo} (achado ${a.id}): ${semOsDados(e)}`);
    return `${maiuscula(O[a.aplicativo])} não recebeu a foto agora. Tente de novo em instantes.`;
  }
  private auditar(u: AuthUser, loja: Loja, acao: string, meus: readonly Vivo[], mais: Record<string, unknown> = {}): Promise<unknown> {
    return this.auditoria.registrar(naAuditoria(u, acao, { ...RespostaDasAcoesService.oQue(meus), ...mais }, loja.id, 'aplicativo_achado', meus[0].id));
  }
}

const jaConferido = async (): Promise<void> => undefined;
/** Só quem vem do Mister, que confere o PIN na página dele e uma vez só para cada pedido. */
function exigirPeloMister(u: AuthUser): void {
  exigirLigado();
  exigirPresidente(u);
  if (u.origem !== 'mister') throw proibido('Falta o PIN de aprovação.', 'FALTA_O_PIN');
}

/** A foto que o envio do Regem acabou de guardar, na pasta desta empresa: outro endereço, de fora ou de outra empresa, não entra no cadastro. */
export function daPastaDaEmpresa(ref: string, tenantId: string): boolean {
  const base = String(process.env.SUPABASE_URL ?? '').trim().replace(/\/$/, '');
  const [host, resto] = [ref.slice(0, ref.indexOf(MARCA_DO_STORAGE)), ref.slice(ref.indexOf(MARCA_DO_STORAGE) + MARCA_DO_STORAGE.length)];
  if (!ref.includes(MARCA_DO_STORAGE) || !(base ? host === base : /^https:\/\/[a-z0-9.-]+$/i.test(host))) return false;
  const partes = resto.split('/');
  return partes.length === 3 && partes[1] === tenantId && /^[\w-]+\.(jpe?g|png|webp)$/i.test(partes[2]);
}
