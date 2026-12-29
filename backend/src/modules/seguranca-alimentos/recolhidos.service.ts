import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EtiquetaValidadeService } from '../etiqueta-validade/etiqueta-validade.service';
import {
  aLojaDaTela, anotar, asLojasDe, conflito, cuidaDosRecolhidos, ehPresidente, exigirDisponivel, exigirQueCuideDosRecolhidos, fotoDaEmpresa, instante, linhas, naoAchei, naVezDaEmpresa, pedidoUsado,
  quemFaz, recusar,
  type Executor, type LojaDaCozinha,
} from './alimentos.comum';
import { AnvisaRotina, MINUTOS_PELO_BOTAO } from './anvisa.rotina';
import type { LoteDto } from './dto/recolhidos.dto';
import { codigoDoLote } from './lote-da-foto';
import { ondeVai } from './onde-vai.leitura';
import { etiquetasNaoUsar, faixaDosRecolhidos, leituraDita, NOME_DA_RESPOSTA, type Faixa, type LeituraDita } from './recolhidos-contas';
import { etiquetaNaoUsar, gavetaDoRecolhido, linhaDoRecolhido, pedeEtiqueta, type GavetaDoRecolhido, type LinhaDoRecolhido } from './recolhidos-tela';
import { lerRecolhidosDaLoja, type RecolhidoLido, type RecolhidosDaLoja } from './recolhidos.leitura';

export interface RecolhidosNaTela {
  loja: { id: string; nome: string };
  /** Com mais de uma, a tela mostra o seletor. */
  lojas: { id: string; nome: string }[];
  podeGravar: boolean;
  leitura: LeituraDita & { lendo: boolean; podeTentar: boolean };
  faixa: Faixa | null;
  itens: LinhaDoRecolhido[];
}
interface Aberto {
  loja: LojaDaCozinha;
  lida: RecolhidosDaLoja;
  r: RecolhidoLido;
}

/**
 * OS RECOLHIDOS (fase S4; SA-10 e SA-11; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Quando dá problema"; mig 637): o que a Anvisa
 * mandou recolher e a loja comprou. NADA SAI DO ESTOQUE SOZINHO: o Regem avisa, a pessoa separa, lê o lote na embalagem, compara com a
 * resolução e responde. O destino do que é do lote recolhido quem diz é o fabricante.
 *
 * Quem confere é o presidente ou o gerente da loja do aviso, com o checklist ou o "editar" do Estoque. A lista é lida pela `AnvisaRotina`.
 */
@Injectable()
export class RecolhidosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly rotina: AnvisaRotina,
    private readonly etiquetas: EtiquetaValidadeService,
  ) {}

  async lista(u: AuthUser, unidade: string | null, lojaId?: string, agora = Date.now()): Promise<RecolhidosNaTela> {
    exigirDisponivel();
    const { loja, lojas } = await aLojaDaTela(this.db, u, unidade, lojaId);
    return this.daLoja(u, loja, lojas, agora);
  }

  async abrir(u: AuthUser, unidade: string | null, id: string, agora = Date.now()): Promise<GavetaDoRecolhido> {
    exigirDisponivel();
    return this.gaveta(this.db, u, await this.oAviso(this.db, u, unidade, id, agora));
  }

  /** "Conferir o lote": o que a pessoa leu na embalagem, comparado por ela com a resolução. */
  async conferir(u: AuthUser, unidade: string | null, id: string, d: LoteDto): Promise<{ feito: string; repetido: boolean; gaveta: GavetaDoRecolhido }> {
    exigirDisponivel();
    exigirQueCuideDosRecolhidos(u);
    const lote = d.lote === undefined ? null : codigoDoLote(d.lote);
    if (d.lote !== undefined && !lote) recusar('Escreva o lote como está na embalagem: letras, números, traço, ponto e barra.', 'LOTE_INVALIDO');
    if (!lote && d.resposta !== 'ilegivel') recusar('Escreva o lote que está na embalagem.', 'FALTA_O_LOTE');
    const foto = d.fotoRef === undefined ? null : fotoDaEmpresa(d.fotoRef, u.tenantId);
    const pedido = d.pedido.toLowerCase();
    return naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const aberto = await this.oAviso(tx, u, unidade, id, Date.now());
      const { loja, r, lida } = aberto;
      const [usado] = linhas(await tx.execute(sql`select recolhido_id::text as recolhido, resposta, lote from alimentos_lote where tenant_id = ${u.tenantId}::uuid and pedido = ${pedido}::uuid`));
      if (usado) {
        if (usado.recolhido !== r.id || usado.resposta !== d.resposta || (usado.lote ?? null) !== lote) throw pedidoUsado();
        return { feito: GUARDADO, repetido: true, gaveta: await this.gaveta(tx, u, aberto) };
      }
      if (r.versao !== d.versao) throw conflito('Este aviso mudou depois que você abriu. Nada foi gravado: confira de novo.', 'MUDOU', { gaveta: await this.gaveta(tx, u, aberto) });
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into alimentos_lote (tenant_id, recolhido_id, resposta, lote, foto_ref, publicado_em, dia, pedido, conferido_por, conferido_por_nome, conferido_em)
        values (${u.tenantId}::uuid, ${r.id}::uuid, ${d.resposta}, ${lote}, ${foto}, ${r.publicadoEm}::date, ${lida.hoje}::date, ${pedido}::uuid, ${quem.id}::uuid, ${quem.nome}, ${instante(Date.now())})`);
      await anotar(
        this.auditoria, tx, u, 'lote_conferido', { produto: r.naLoja.nome, marca: r.naLoja.marca, resposta: NOME_DA_RESPOSTA[d.resposta].nome, lote },
        { unidadeId: loja.id, tipo: 'alimentos_recolhido', id: r.id },
      );
      return { feito: GUARDADO, repetido: false, gaveta: await this.gaveta(tx, u, await this.oAviso(tx, u, unidade, id, Date.now())) };
    });
  }

  /** As etiquetas "NÃO USAR", na impressora de etiquetas da loja: uma por unidade que sobra, ou as que a pessoa pediu. */
  async imprimir(u: AuthUser, unidade: string | null, id: string, quantas?: number): Promise<{ feito: string; etiquetas: number }> {
    exigirDisponivel();
    exigirQueCuideDosRecolhidos(u);
    const { loja, r, lida } = await this.oAviso(this.db, u, unidade, id, Date.now());
    if (!pedeEtiqueta(r)) throw conflito('Deste produto não há nada separado.', 'NADA_SEPARADO');
    const n = quantas ?? etiquetasNaoUsar(r.naLoja.sobra, r.naLoja.unidade);
    const saiu = await this.etiquetas.imprimirAvulsas(u.tenantId, loja.id, Array.from({ length: n }, () => etiquetaNaoUsar(r, lida.hoje)));
    if (!saiu) throw conflito('Nenhuma impressora cadastrada nesta loja. O cadastro fica em Configurações › Impressoras e cupons.', 'SEM_IMPRESSORA');
    return { feito: n === 1 ? 'A etiqueta foi para a impressora.' : `As ${n} etiquetas foram para a impressora.`, etiquetas: n };
  }

  /** "Tentar de novo": a lista é lida por trás, e a tela pergunta de novo. */
  async lerAgora(u: AuthUser, unidade: string | null, lojaId?: string, agora = Date.now()): Promise<{ feito: string; lista: RecolhidosNaTela }> {
    exigirDisponivel();
    exigirQueCuideDosRecolhidos(u);
    const { loja, lojas } = await aLojaDaTela(this.db, u, unidade, lojaId);
    const antes = await this.daLoja(u, loja, lojas, agora);
    if (antes.leitura.emDia) return { feito: 'A lista de hoje já foi lida.', lista: antes };
    if (!antes.leitura.podeTentar && !antes.leitura.lendo) throw conflito('A leitura da lista da Anvisa está desligada nesta loja.', 'LEITURA_DESLIGADA');
    const r = await this.rotina.tentarDeNovo(u.tenantId, agora);
    return { feito: O_QUE_DEU[r], lista: await this.daLoja(u, loja, lojas, Date.now()) };
  }

  // ─── Por dentro ──────────────────────────────────────────────────────────────

  private async daLoja(u: AuthUser, loja: LojaDaCozinha, lojas: readonly LojaDaCozinha[], agora: number): Promise<RecolhidosNaTela> {
    const { recolhidos, leitura, hoje } = await lerRecolhidosDaLoja(this.db, u.tenantId, loja, agora);
    const dita = leituraDita(leitura, recolhidos.length, hoje);
    const grava = cuidaDosRecolhidos(u);
    return {
      loja: { id: loja.id, nome: loja.nome }, lojas: lojas.map((l) => ({ id: l.id, nome: l.nome })), podeGravar: grava,
      leitura: { ...dita, lendo: leitura.lendo === true, podeTentar: grava && !dita.emDia && !leitura.desligada && !leitura.lendo },
      faixa: faixaDosRecolhidos(recolhidos.map((r) => r.naLoja)), itens: recolhidos.map(linhaDoRecolhido),
    };
  }

  /** O aviso diz a loja, e o presidente alcança todas, mesmo com outra no seletor. O de outra loja não existe para quem pede. */
  private async oAviso(ex: Executor, u: AuthUser, unidade: string | null, id: string, agora: number): Promise<Aberto> {
    const lojas = await asLojasDe(ex, u, ehPresidente(u) ? null : unidade);
    const [veio] = linhas(await ex.execute(sql`select unidade_id::text as loja from alimentos_recolhido where tenant_id = ${u.tenantId}::uuid and id = ${id}::uuid`));
    const loja = lojas.find((l) => l.id === veio?.loja);
    const lida = loja && (await lerRecolhidosDaLoja(ex, u.tenantId, loja, agora, id));
    if (!loja || !lida?.recolhidos.length) throw naoAchei('Aviso não encontrado.', 'RECOLHIDO_NAO_ENCONTRADO');
    return { loja, lida, r: lida.recolhidos[0] };
  }

  private async gaveta(ex: Executor, u: AuthUser, { loja, lida, r }: Aberto): Promise<GavetaDoRecolhido> {
    return gavetaDoRecolhido(r, loja, await ondeVai(ex, u.tenantId, loja.id, r.itemId), cuidaDosRecolhidos(u), lida.relogio);
  }
}

const GUARDADO = 'Guardado, com a hora e quem conferiu.';
const O_QUE_DEU = {
  lendo: 'Estou lendo a lista. Leva mais ou menos um minuto.',
  comparou: 'Comparei de novo a última lista com as suas compras.',
  espere: `A última tentativa foi há pouco. Tente de novo daqui a ${MINUTOS_PELO_BOTAO} minutos.`,
} as const;
