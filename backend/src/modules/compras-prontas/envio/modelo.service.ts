import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { canalDoTrabalhador, type CanalDaLoja } from '../../convocacao/canal-do-trabalhador';
import { baseDoApp } from '../../vagas/pagina-para-o-robo';
import { WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import { conflito, exigirLigada, exigirPresidente, linhas, naAuditoria, recusa } from '../compras-prontas.comum';
import { comPrazo } from './entrega.service';
import { semEnderecos } from './envio.textos';
import { corpoDeExemplo, MODELOS, type QualModelo } from './modelo-do-pedido';

/** A tela não espera mais que isto pela Meta: sem resposta, vale o que já se sabia. */
const PRAZO_DA_LEITURA_MS = 5_000;
/** O modelo que saiu daqui e nunca ganhou o número da Meta: passou disto, o processo caiu no meio e a pessoa pode mandar de novo. */
const MANDANDO_MIN = 5;

export type ModeloNaTela = {
  /**
   * `sem_whatsapp`: a loja não tem WhatsApp no Regem. `dispensa`: a conexão por QR Code não usa modelo. `falta`: ninguém mandou à Meta.
   * `em_analise`, `aprovado` e `recusado`: o que a Meta respondeu.
   */
  situacao: 'sem_whatsapp' | 'dispensa' | 'falta' | 'em_analise' | 'aprovado' | 'recusado';
  /** O que o fornecedor lê, com um exemplo. O pedido inteiro vai em PDF junto. */
  texto: string;
  /** Por que a Meta não aprovou, com as palavras dela. */
  motivo: string | null;
  podeMandar: boolean;
};

type Linha = { status: string; metaId: string | null; motivo: string | null; minutos: number };

/** A mesma regra do "pode mandar" no banco (`reservar`): o que a tela oferece é o que a gravação aceita. */
const nuncaChegou = (l: Linha): boolean => l.status === 'rascunho' || (!l.metaId && (l.status === 'rejeitado' || (l.status === 'pendente' && l.minutos >= MANDANDO_MIN)));

/** Qual dos dois a tela pediu. Sem dizer, é o do pedido. */
export function qualModelo(v: unknown): QualModelo {
  if (v === undefined || v === '' || v === 'pedido') return 'pedido';
  if (v === 'cobranca') return 'cobranca';
  throw recusa('Diga qual é o modelo: o do pedido ou o da cobrança.', 'MODELO_INVALIDO');
}

export function modeloNaTela(tipo: CanalDaLoja['tipo'], l: Linha | null, qual: QualModelo = 'pedido'): ModeloNaTela {
  const na = (situacao: ModeloNaTela['situacao'], podeMandar = false, motivo: string | null = null): ModeloNaTela => ({ situacao, texto: corpoDeExemplo(qual), motivo, podeMandar });
  if (tipo === 'sem_whatsapp') return na('sem_whatsapp');
  if (tipo === 'qr') return na('dispensa');
  if (l?.status === 'aprovado') return na('aprovado');
  if (l?.status === 'rejeitado') return na('recusado', nuncaChegou(l), l.motivo);
  if (l?.status === 'pausado') return na('recusado', false, l.motivo ?? 'A Meta pausou o modelo.');
  return !l || nuncaChegou(l) ? na('falta', true) : na('em_analise');
}

/**
 * O MODELO DA META (só com o WhatsApp oficial): fora das 24 horas depois da última mensagem do fornecedor, a Meta só deixa passar o texto que
 * ela aprovou antes. O presidente o manda para a análise em Configurações › Compras, uma vez. Nada disto escreve a fornecedor nenhum.
 */
@Injectable()
export class ModeloDoPedidoService {
  private readonly log = new Logger('ModeloDoPedido');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly oficial: WhatsappCloudService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** A situação de agora. O que está em análise se lê na Meta, sem segurar a tela. */
  async ver(u: AuthUser, pedido?: unknown): Promise<ModeloNaTela> {
    exigirLigada();
    exigirPresidente(u);
    const qual = qualModelo(pedido);
    const { nome } = MODELOS[qual];
    const { tipo } = await canalDoTrabalhador(this.db, u.tenantId, nome);
    const antes = await this.ler(u.tenantId, nome);
    if (tipo === 'cloud' && antes && (antes.status === 'pendente' || (antes.status === 'rejeitado' && !antes.metaId)))
      await comPrazo(this.oficial.atualizarModelo(u.tenantId, nome), PRAZO_DA_LEITURA_MS).catch(() => undefined);
    return modeloNaTela(tipo, await this.ler(u.tenantId, nome), qual);
  }

  /** "Mandar para a Meta aprovar". O toque duplo não manda duas vezes: só um pega a vez, e o outro vê a análise em curso. */
  async mandar(u: AuthUser, pedido?: unknown): Promise<ModeloNaTela> {
    exigirLigada();
    exigirPresidente(u);
    const qual = qualModelo(pedido);
    const { nome } = MODELOS[qual];
    const { tipo } = await canalDoTrabalhador(this.db, u.tenantId, nome);
    if (tipo !== 'cloud') throw conflito('Só o WhatsApp oficial da Meta precisa do modelo.', 'SEM_API_OFICIAL');
    const id = await this.reservar(u.tenantId, qual);
    if (id) {
      try {
        await this.oficial.submeterTemplate(u.tenantId, id);
      } catch (erro) {
        // A recusa da Meta já ficou gravada, com o motivo. O que parou antes de chegar nela (o arquivo, a conta) volta a "falta mandar".
        const [voltou] = linhas(
          await this.db.execute(sql`
            update whatsapp_template set status = 'rascunho', atualizado_em = now()
             where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and status = 'pendente' and meta_id is null returning id`),
        );
        this.log.warn(`o modelo ${nome} não foi aceito: ${semEnderecos(String((erro as Error)?.message ?? erro)).slice(0, 240)}`);
        if (voltou) throw conflito('Não consegui mandar o modelo agora. Tente de novo daqui a pouco.', 'MODELO_NAO_FOI');
      }
      const depois = await this.ler(u.tenantId, nome);
      await this.auditoria.registrar(
        naAuditoria(u, qual === 'cobranca' ? 'mandou_modelo_da_cobranca' : 'mandou_modelo_do_pedido', { situacao: depois?.status ?? null }),
      );
    }
    return modeloNaTela(tipo, await this.ler(u.tenantId, nome), qual);
  }

  private async ler(tenantId: string, nome: string): Promise<Linha | null> {
    const [l] = linhas(
      await this.db.execute(sql`
        select status, meta_id, motivo_rejeicao, floor(extract(epoch from now() - atualizado_em) / 60)::int as minutos from whatsapp_template
         where tenant_id = ${tenantId}::uuid and nome = ${nome} and idioma = 'pt_BR'`),
    );
    return l ? { status: String(l.status), metaId: l.meta_id ?? null, motivo: l.motivo_rejeicao ?? null, minutos: Number(l.minutos) } : null;
  }

  /** O modelo com o texto de agora, já marcado como "indo". Nulo: não há o que mandar (em análise, aprovado, ou outro toque pegou a vez). */
  private async reservar(tenantId: string, qual: QualModelo): Promise<string | null> {
    const m = MODELOS[qual];
    const exemplo = JSON.stringify(m.exemplo);
    const pdf = `${baseDoApp()}${m.pdf}`;
    await this.db.execute(sql`
      insert into whatsapp_template (tenant_id, nome, idioma, categoria, evento, cabecalho_formato, cabecalho_midia_ref, corpo, exemplo, formato, status)
      values (${tenantId}::uuid, ${m.nome}, 'pt_BR', 'UTILITY', ${m.nome}, 'document', ${pdf}, ${m.corpo}, ${exemplo}::jsonb, 'padrao', 'rascunho')
      on conflict (tenant_id, nome, idioma) do nothing`);
    const [l] = linhas(
      await this.db.execute(sql`
        update whatsapp_template
           set status = 'pendente', corpo = ${m.corpo}, exemplo = ${exemplo}::jsonb, cabecalho_midia_ref = ${pdf}, motivo_rejeicao = null, atualizado_em = now()
         where tenant_id = ${tenantId}::uuid and nome = ${m.nome} and idioma = 'pt_BR'
           and (status = 'rascunho' or (meta_id is null and (status = 'rejeitado' or (status = 'pendente' and atualizado_em <= now() - make_interval(mins => ${MANDANDO_MIN}::int)))))
        returning id::text as id`),
    );
    return l ? String(l.id) : null;
  }
}
