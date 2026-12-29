import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { EtiquetaValidadeService } from '../etiqueta-validade/etiqueta-validade.service';
import { TELEFONE_DA_VIGILANCIA } from '../vencimento-regras/contatos-por-cidade';
import { regraDoLugar } from '../vencimento-regras/vencimento-regras';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import {
  anotar, asLojasDe, conflito, ehPresidente, exigirDisponivel, exigirQueGrave, instante, linhas, lojasVisiveis, naoAchei, naVezDaEmpresa, oErro, pedidoUsado, podeGravar, proibido, quemFaz, recusar, ufDaLoja,
  type Executor, type LojaDaCozinha,
} from './alimentos.comum';
import { casoNoPapel, etiquetasDoCaso, NOME_DA_MARCA, painelDoCaso, surtoDoCaso, type CasoPassouMal, type QuemVe, type TelefoneDaVigilancia, type TudoDoCaso } from './caso-tela';
import { pdfDoCaso } from './caso-pdf';
import { lerCaso, lerChamados, lerFatos, lerPassos, lerPedidosDosCasos, lerRelatos, type CasoLido } from './caso.leitura';
import type { MarcaDoCaso, PassoDto } from './dto/caso.dto';

const FUSO_SEM_LOJA = 'America/Sao_Paulo';
const SEM_TELEFONE: TelefoneDaVigilancia = { cidade: null, telefone: null, fonte: null };

interface Aberto {
  caso: CasoLido;
  loja: LojaDaCozinha | null;
  /** A empresa tem uma loja só: o que ficou sem loja é dela. */
  sozinha: boolean;
}

/**
 * O CASO DO CLIENTE QUE PASSOU MAL (fase S4; SA-12 e SA-13; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Quando dá problema"; mig
 * 637): o que a loja faz agora e o que o Regem sabe do pedido e da cozinha naquele turno.
 *
 * O caso é do Atendimento, e nada daqui o muda: nem a situação, nem quem está com ele, nem a conversa. Quem manda o texto ao cliente é a pessoa,
 * pela caixa de resposta de sempre; aqui ela só anota que falou. O Regem não escreve ao cliente nem à Vigilância.
 *
 * Vê quem atende na loja do caso. Quem estava na cozinha, só o presidente e o gerente.
 */
@Injectable()
export class CasoService {
  private readonly log = new Logger('SegurancaDosAlimentos');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly etiquetas: EtiquetaValidadeService,
    private readonly regras: VencimentoRegrasService,
  ) {}

  async abrir(u: AuthUser, unidade: string | null, id: string, agora = Date.now()): Promise<CasoPassouMal> {
    exigirDisponivel();
    return painelDoCaso(await this.tudo(u, await this.oCaso(this.db, u, unidade, id), agora), this.quemVe(u));
  }

  async pdf(u: AuthUser, unidade: string | null, id: string, agora = Date.now()): Promise<{ bytes: Buffer; nome: string }> {
    exigirDisponivel();
    const t = await this.tudo(u, await this.oCaso(this.db, u, unidade, id), agora);
    return { bytes: await pdfDoCaso(casoNoPapel(t, this.quemVe(u))), nome: `caso-passou-mal-${t.relogio.dia(t.caso.em)}.pdf` };
  }

  /** "Já falei", "Já separei", "Já avisei" e "Mais de uma pessoa passou mal": quem fez e quando. Vale uma vez. */
  async marcar(u: AuthUser, unidade: string | null, id: string, d: PassoDto): Promise<{ feito: string; repetido: boolean; caso: CasoPassouMal }> {
    exigirDisponivel();
    this.exigirQueMarque(u, d.passo);
    const T = u.tenantId;
    const pedido = d.pedido.toLowerCase();
    const r = await naVezDaEmpresa(this.db, T, async (tx) => {
      const { caso, loja } = await this.oCaso(tx, u, unidade, id);
      const [usado] = linhas(await tx.execute(sql`select chamado_id::text as caso, passo from alimentos_caso_passo where tenant_id = ${T}::uuid and pedido = ${pedido}::uuid`));
      if (usado && (usado.caso !== caso.id || usado.passo !== d.passo)) throw pedidoUsado();
      if (usado) return { repetido: true };
      const quem = quemFaz(u);
      // Dois da equipe tocando ao mesmo tempo: fica o primeiro, com o nome e a hora dele.
      const novas = linhas(
        await tx.execute(sql`
          insert into alimentos_caso_passo (tenant_id, chamado_id, passo, pedido, feito_por, feito_por_nome, feito_em)
          values (${T}::uuid, ${caso.id}::uuid, ${d.passo}, ${pedido}::uuid, ${quem.id}::uuid, ${quem.nome}, ${instante(Date.now())})
          on conflict (chamado_id, passo) where desfeito_em is null do nothing returning id::text as id`),
      );
      if (!novas.length) return { repetido: true };
      await anotar(this.auditoria, tx, u, 'caso_anotou', { passo: NOME_DA_MARCA[d.passo] }, { unidadeId: loja?.id ?? null, tipo: 'atendimento_chamado', id: caso.id });
      return { repetido: false };
    });
    return { feito: FEITO[d.passo], repetido: r.repetido, caso: await this.abrir(u, unidade, id) };
  }

  /** Marcou sem querer. A linha fica, com quem desfez. */
  async desfazer(u: AuthUser, unidade: string | null, id: string, marca: string): Promise<{ feito: string; repetido: boolean; caso: CasoPassouMal }> {
    exigirDisponivel();
    const T = u.tenantId;
    const repetido = await naVezDaEmpresa(this.db, T, async (tx) => {
      const { caso, loja } = await this.oCaso(tx, u, unidade, id);
      const [linha] = linhas(
        await tx.execute(sql`select passo, desfeito_em is not null as desfeita from alimentos_caso_passo where tenant_id = ${T}::uuid and chamado_id = ${caso.id}::uuid and id = ${marca}::uuid`),
      );
      if (!linha) throw naoAchei('Esta anotação não existe neste caso.', 'ANOTACAO_NAO_ENCONTRADA');
      this.exigirQueMarque(u, linha.passo);
      if (linha.desfeita) return true;
      const quem = quemFaz(u);
      await tx.execute(sql`
        update alimentos_caso_passo set desfeito_em = ${instante(Date.now())}, desfeito_por = ${quem.id}::uuid, desfeito_por_nome = ${quem.nome}
         where tenant_id = ${T}::uuid and id = ${marca}::uuid and desfeito_em is null`);
      await anotar(this.auditoria, tx, u, 'caso_desfez', { passo: NOME_DA_MARCA[linha.passo as MarcaDoCaso] }, { unidadeId: loja?.id ?? null, tipo: 'atendimento_chamado', id: caso.id });
      return false;
    });
    return { feito: 'Desfeito.', repetido, caso: await this.abrir(u, unidade, id) };
  }

  /** As etiquetas "NÃO USAR" do que sobrou. Nada sai do estoque: quem separa é a pessoa. */
  async imprimir(u: AuthUser, unidade: string | null, id: string, copias = 1): Promise<{ feito: string; etiquetas: number }> {
    exigirDisponivel();
    if (!this.atende(u)) throw soLe();
    const t = await this.tudo(u, await this.oCaso(this.db, u, unidade, id), Date.now());
    if (!t.loja) recusar('O caso e o pedido não dizem de que loja são.', 'CASO_SEM_LOJA', 409);
    const delas = etiquetasDoCaso(t, t.relogio.dia(t.agora));
    if (!delas.length) throw conflito('Eu não sei o que o cliente comeu. Quando ele disser, separe e escreva na embalagem.', 'NADA_A_SEPARAR');
    const todas = delas.flatMap((e) => Array.from({ length: copias }, () => e));
    const saiu = await this.etiquetas.imprimirAvulsas(u.tenantId, (t.loja as { id: string }).id, todas);
    if (!saiu) throw conflito('Nenhuma impressora cadastrada nesta loja. O cadastro fica em Configurações › Impressoras e cupons.', 'SEM_IMPRESSORA');
    return { feito: todas.length === 1 ? 'A etiqueta foi para a impressora.' : `As ${todas.length} etiquetas foram para a impressora.`, etiquetas: todas.length };
  }

  /** Para o aviso do Mister: o caso com tudo o que o Regem sabe, sem recorte de quem lê. Quem recebe o quê, o aviso decide. */
  async paraAvisar(tenantId: string, id: string, agora: number): Promise<TudoDoCaso> {
    const sistema = { tenantId, categoria: 'presidente' } as AuthUser;
    return this.tudo(sistema, await this.oCaso(this.db, sistema, null, id), agora);
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  /** A sessão de suporte da DMS só lê. */
  private atende = (u: AuthUser): boolean => u.categoria !== 'suporte';
  private exigirQueMarque(u: AuthUser, passo: string): void {
    if (!this.atende(u)) throw soLe();
    // Avisar a Vigilância é decisão de quem responde pela loja.
    if (passo === 'vigilancia') exigirQueGrave(u);
  }
  private quemVe(u: AuthUser): QuemVe {
    const decide = podeGravar(u);
    return { nome: quemFaz(u).nome ?? 'Equipe da loja', categoria: u.categoria, veQuem: decide, marca: this.atende(u), decide };
  }

  /**
   * O caso e a loja dele: a que o Atendimento gravou, a do pedido ou a única da empresa. O presidente alcança todas; os outros, a loja deles e o
   * caso que não diz a loja, como na fila do Atendimento. O de outra loja não existe para quem pede.
   */
  private async oCaso(ex: Executor, u: AuthUser, unidade: string | null, id: string): Promise<Aberto> {
    const T = u.tenantId;
    const caso = await lerCaso(ex, T, id);
    if (!caso) throw naoAchei('Caso não encontrado.', 'CASO_NAO_ENCONTRADO');
    const todas = await lojasVisiveis(ex, { tenantId: T, categoria: 'presidente' }, null);
    const sozinha = todas.length === 1;
    const daqui = caso.loja ?? (sozinha ? todas[0].id : ((await lerPedidosDosCasos(ex, T, [caso])).get(caso.id)?.loja ?? null));
    if (!ehPresidente(u)) {
      const minhas = await asLojasDe(ex, u, unidade);
      if (daqui && !minhas.some((l) => l.id === daqui)) throw naoAchei('Caso não encontrado.', 'CASO_NAO_ENCONTRADO');
    }
    return { caso, loja: todas.find((l) => l.id === daqui) ?? null, sozinha };
  }

  private async tudo(u: AuthUser, { caso, loja, sozinha }: Aberto, agora: number): Promise<TudoDoCaso> {
    const T = u.tenantId;
    const relogio = relogioDaLoja(loja?.fuso ?? FUSO_SEM_LOJA);
    const { relatos, pedido } = await lerRelatos(this.db, T, caso, loja?.id ?? null, relogio);
    const marcas = await lerPassos(this.db, T, caso.id);
    const { juntos } = surtoDoCaso({ relatos, marcas });
    const lidos = await lerFatos(this.db, T, { loja, sozinha, pedido, naTela: relatos[0].pedido, juntos, agora });
    return {
      caso, loja: loja && { id: loja.id, nome: loja.nome }, uf: loja ? await ufDaLoja(this.db, T, loja.id) : null, agora, relogio, relatos, marcas, ...lidos,
      chamados: await lerChamados(this.db, T, caso.id, relogio), vigilancia: loja ? await this.vigilancia(T, loja, relogio.dia(agora)) : SEM_TELEFONE,
    };
  }

  /** O telefone é da distribuição, conferido como as regras por cidade. Sem ele, a tela diz que não tem: nada é inventado. */
  private async vigilancia(tenantId: string, loja: LojaDaCozinha, hoje: string): Promise<TelefoneDaVigilancia> {
    try {
      const regras = await this.regras.ligadas();
      const lugar = (await this.regras.lugaresDasLojas(tenantId, [loja.id], regras)).get(loja.id);
      const { regra } = regraDoLugar(regras, TELEFONE_DA_VIGILANCIA, lugar?.lugar ?? null, hoje);
      return { cidade: lugar?.cidade ?? null, telefone: regra?.prazoTexto ?? null, fonte: regra?.normaUrl ?? null };
    } catch (e) {
      this.log.warn(`O telefone da Vigilância não foi lido: ${oErro(e)}`);
      return SEM_TELEFONE;
    }
  }
}

const soLe = () => proibido('Este acesso só lê. Quem anota é a equipe da loja.', 'SO_LEITURA');
const FEITO: Record<MarcaDoCaso, string> = {
  responder: 'Anotado: você falou com o cliente.',
  separar: 'Anotado: o que sobrou está separado.',
  vigilancia: 'Anotado: a Vigilância foi avisada.',
  mais_de_uma: 'Anotado: mais de uma pessoa. O Regem passa a tratar como surto.',
};
