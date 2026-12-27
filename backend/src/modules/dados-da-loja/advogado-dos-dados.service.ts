import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { emailParaEnvio, telefoneParaWhatsapp } from '../compras/pedido-texto';
import { type Advogado, anotar, auditar, lerAdvogado, naVezDaEmpresa, quemFaz } from '../governo/governo.comum';
import { daPessoa } from '../governo/governo.textos';
import { TEXTOS, conflito, exigirPresidente, recusar, type Executor } from './dados.comum';
import type { SalvarAdvogadoDto } from './dto/casos.dto';
import { PinDosDadosService } from './pin-dos-dados.service';

/** O contato, com o resumo dele: quem salva devolve o que viu. */
export interface ContatoDoAdvogado extends Advogado { visto: string }
const NINGUEM: Advogado = { escritorio: null, whatsapp: null, email: null };
const CAMPOS: readonly (keyof Advogado)[] = ['escritorio', 'whatsapp', 'email'];

const comOResumo = (a: Advogado | null): ContatoDoAdvogado => {
  const { escritorio, whatsapp, email } = a ?? NINGUEM;
  return { escritorio, whatsapp, email, visto: createHash('sha256').update(JSON.stringify([escritorio, whatsapp, email])).digest('hex').slice(0, 32) };
};

/**
 * QUEM AJUDA A DECIDIR (Ajustes de Dados e câmeras › "Ver o contato"): o MESMO advogado de Vencimentos, na mesma linha do banco. Aquela tela só abre
 * com as certidões ligadas; esta porta é a de quem só tem um caso de vazamento para resolver.
 *
 * É para ele que o caso vai: mudar o contato pede o PIN, como lá, e deixa a mesma trilha.
 */
@Injectable()
export class AdvogadoDosDadosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly pin: PinDosDadosService,
  ) {}

  async ver(u: AuthUser): Promise<ContatoDoAdvogado> {
    exigirPresidente(u);
    return comOResumo(await lerAdvogado(this.db, u.tenantId));
  }

  async salvar(u: AuthUser, d: SalvarAdvogadoDto): Promise<ContatoDoAdvogado> {
    exigirPresidente(u);
    const novo = this.oContato(d);
    const antes = await this.comoEleViu(this.db, u, d.visto, novo);
    if (this.oQueMuda(antes, novo).length === 0) return antes;
    await this.pin.conferir(u, 'advogado:', d.pin);
    const { campos, contato } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const agora = await this.comoEleViu(tx, u, d.visto, novo);
      const mudam = this.oQueMuda(agora, novo);
      if (mudam.length) await this.gravar(tx, u, agora, novo, mudam);
      return { campos: mudam, contato: comOResumo(novo) };
    });
    if (campos.length) await auditar(this.auditoria, u, 'advogado', null, { campos });
    return contato;
  }

  /** O contato inteiro, como vai ficar. Sem WhatsApp e sem e-mail, não há por onde falar com ele. */
  private oContato(d: SalvarAdvogadoDto): Advogado {
    const escrito = (t: string | null): string => (t ?? '').trim();
    const [whatsapp, email] = [escrito(d.whatsapp), escrito(d.email)];
    const novo: Advogado = { escritorio: daPessoa(escrito(d.escritorio), 80) || null, whatsapp: whatsapp ? telefoneParaWhatsapp(whatsapp) : null, email: email ? emailParaEnvio(email) : null };
    if (whatsapp && !novo.whatsapp) recusar(TEXTOS.whatsappInvalido, 'WHATSAPP_INVALIDO');
    if (email && !novo.email) recusar(TEXTOS.emailInvalido, 'EMAIL_INVALIDO');
    if (!novo.whatsapp && !novo.email) recusar(TEXTOS.contatoDoAdvogado, 'FALTA_O_CONTATO');
    return novo;
  }

  /** É o contato que a pessoa viu? Se já está como ela quer, é o mesmo toque de novo. */
  private async comoEleViu(ex: Executor, u: AuthUser, visto: string, novo: Advogado): Promise<ContatoDoAdvogado> {
    const agora = comOResumo(await lerAdvogado(ex, u.tenantId));
    if (agora.visto !== visto && this.oQueMuda(agora, novo).length) throw conflito(TEXTOS.advogadoMudou, 'MUDOU');
    return agora;
  }
  private oQueMuda(antes: Advogado, novo: Advogado): (keyof Advogado)[] {
    return CAMPOS.filter((k) => antes[k] !== novo[k]);
  }

  private async gravar(tx: Executor, u: AuthUser, antes: Advogado, novo: Advogado, campos: readonly (keyof Advogado)[]): Promise<void> {
    const quem = quemFaz(u);
    await tx.execute(sql`
      insert into advogado as a (tenant_id, escritorio, whatsapp, email, por_id, por_nome)
      values (${u.tenantId}::uuid, ${novo.escritorio}, ${novo.whatsapp}, ${novo.email}, ${quem.id}::uuid, ${quem.nome})
      on conflict (tenant_id) do update
         set escritorio = excluded.escritorio, whatsapp = excluded.whatsapp, email = excluded.email, por_id = excluded.por_id, por_nome = excluded.por_nome, atualizado_em = clock_timestamp()`);
    // Os Ajustes de Vencimentos mostram o advogado junto, com uma versão só: quem está com eles abertos precisa reler. Sem a linha deles, não há o que avisar.
    await tx.execute(sql`
      update governo_ajuste set versao = versao + 1, por_id = ${quem.id}::uuid, por_nome = ${quem.nome}, atualizado_em = clock_timestamp() where tenant_id = ${u.tenantId}::uuid`);
    // O número de antes fica só pelo fim: basta para achar a troca que ninguém reconhece.
    const fim = (n: string | null): string | null => (n ? n.slice(-4) : null);
    await anotar(tx, u, 'advogado', u.tenantId, 'mudou', { campos, fimDoWhatsapp: { de: fim(antes.whatsapp), para: fim(novo.whatsapp) } });
  }
}
