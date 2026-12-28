import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso } from '../../../common/data';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import type { Anexo } from '../../fiscal-conferencia/fiscal-conferencia.planilha';
import { comoChamar } from '../../fiscal-conferencia/fiscal-conferencia.telas';
import { lerCadastro } from '../../pacote-contador/fontes/cadastro';
import { mesEscrito } from '../../pacote-contador/pacote.textos';
import { WhatsappService } from '../../whatsapp/whatsapp.service';
import { MandarPlanilhaDto } from '../dto/gorjeta.dto';
import { anotar, conflito, exigirDisponivel, exigirPresidente, linhas, naoAchei, naVezDaEmpresa, UUID, type Executor } from '../prazos-pessoas.comum';
import { PrazosPessoasPinService } from '../prazos-pessoas-pin.service';
import { CADASTRO_DO_CONTADOR, comMaiuscula, deFora, emReais, plural } from '../textos';
import { lerEventos, lerFechamento, lerPartes, type Fechamento } from './gorjeta.leitura';
import { doMesmoToque, gravarEvento, toqueDe } from './gorjeta.gravacao';
import { comoVai, NO_PACOTE, situacaoDoEnvio, versaoDoContato, type FaseDoEnvio } from './gorjeta-na-tela';
import { lerParaQuemVai } from './loja-no-mes';
import type { RegraDaLoja } from './mes-da-gorjeta';
import { planilhaDaGorjeta } from './planilha-da-gorjeta';

// A PLANILHA DO MÊS FECHADO, pelo WhatsApp da loja, ao contador do cadastro. O envio tem duas gravações, com a rede no meio e fora de qualquer
// transação (V167): a que diz que começou e a que diz como ficou. Se o programa parar entre as duas, a tela diz que não dá para saber se foi
// (V142), e nunca que foi. Com o pacote do contador ligado, a parte de cada um vai nele: aqui nada sai.

/** Quem recebe, com o número do cadastro. */
export interface QuemRecebe {
  nome: string;
  whatsapp: string;
}
export interface ComoFicou {
  fase: Exclude<FaseDoEnvio, 'comecou'>;
  /** Por que não foi, e onde se resolve. */
  motivo: string | null;
}

export function idDoFechamento(v: unknown): string {
  const id = String(v ?? '').toLowerCase();
  if (!UUID.test(id)) throw naoAchei('Este fechamento não está mais aqui. Atualize a tela.', 'FECHAMENTO_NAO_ENCONTRADO');
  return id;
}

/** A planilha do retrato: é a mesma que se baixa e a que vai. */
export async function planilhaDoFechado(ex: Executor, tenantId: string, f: Fechamento): Promise<{ anexo: Anexo; loja: string }> {
  const { dentro } = (await lerPartes(ex, tenantId, [f.id])).get(f.id)!;
  const [l] = linhas(await ex.execute(sql`select nome from unidade where id = ${f.loja}::uuid and tenant_id = ${tenantId}::uuid`));
  const loja = { id: f.loja, nome: String(l?.nome ?? 'Loja').trim() || 'Loja' };
  const cadastro = await lerCadastro(ex, { tenantId }, dentro.map((p) => p.id));
  const { mes, regra, entrou, total, fica, dividido } = f;
  return { loja: loja.nome, anexo: planilhaDaGorjeta({ loja, mes, regra, entrou, total, fica, dividido, dentro, cadastro, fechado: { dia: dataNoFuso(new Date(f.em)), por: f.por } }) };
}

/** O que a contabilidade lê junto do arquivo. O valor de cada pessoa só vai na planilha. */
export const mensagemDaPlanilha = (contador: string, loja: string, f: Pick<Fechamento, 'mes' | 'dividido' | 'pessoas'> & { regra: Pick<RegraDaLoja, 'forma'> }): string => {
  const quem = comoChamar(deFora(contador));
  return `Olá${quem ? `, ${quem}` : ''}. Segue a gorjeta de ${mesEscrito(f.mes)} de ${f.mes.slice(0, 4)} da ${deFora(loja)}, para a folha: ${emReais(f.dividido)} para ${plural(f.pessoas, 'pessoa', 'pessoas')}. A planilha tem o valor${
    f.regra.forma === 'horas' ? ' e as horas' : ''
  } de cada uma.`;
};

@Injectable()
export class GorjetaEnvioService {
  private readonly logger = new Logger('Gorjeta');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly whatsapp: WhatsappService,
    private readonly pins: PrazosPessoasPinService,
  ) {}

  /** "Mandar a planilha", ou mandar de novo a que não foi: com o PIN, porque leva o nome e o valor de cada um para fora da loja. */
  async mandar(u: AuthUser, id: string, corpo: unknown, agora = new Date()): Promise<{ feito: boolean; repetido: boolean; mensagem: string }> {
    exigirDisponivel();
    exigirPresidente(u);
    const { pin, pedido, versao } = lerPelaPorta(MandarPlanilhaDto, corpo);
    const alvo = idDoFechamento(id);
    const toque = toqueDe('mandou', [alvo, versao]);
    if (!(await doMesmoToque(this.db, u, pedido, toque))) {
      await this.conferir(this.db, u, alvo, versao, agora);
      await this.pins.conferir(u, `gorjeta:mandar:${alvo}`, pin);
    }
    const quem = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      if (await doMesmoToque(tx, u, pedido, toque)) return null;
      const { f, contador } = await this.conferir(tx, u, alvo, versao, agora);
      await gravarEvento(tx, u, { loja: f.loja, mes: f.mes, acao: 'mandou', fechamentoId: f.id, detalhe: { para: contador.nome, fase: 'comecou' }, pedido, toque }, agora);
      return contador;
    });
    if (!quem) return { feito: true, repetido: true, mensagem: 'Este envio já tinha sido pedido. Veja na tela como ficou.' };
    const { fase, motivo } = await this.entregar(u, alvo, quem);
    const mensagem = {
      foi: `A planilha foi a ${quem.nome}.`, nao_foi: `A planilha não foi. ${motivo ?? ''}`.trim(),
      incerto: `O WhatsApp da loja não respondeu, e não dá para saber se a planilha foi. Confira na conversa com ${quem.nome} antes de mandar de novo.`,
    }[fase];
    return { feito: fase === 'foi', repetido: false, mensagem };
  }

  /** Manda a planilha de um começo já gravado e anota como ficou. Nunca lança: o mês já está fechado, e o que falhou se diz. */
  async entregar(u: AuthUser, id: string, quem: QuemRecebe): Promise<ComoFicou> {
    let como: ComoFicou;
    let f: Fechamento | null = null;
    try {
      f = await lerFechamento(this.db, u.tenantId, id);
      const { anexo, loja } = await planilhaDoFechado(this.db, u.tenantId, f!);
      como = await this.pelaLoja(u.tenantId, quem, anexo, mensagemDaPlanilha(quem.nome, loja, f!));
    } catch (e) {
      this.logger.error(`a planilha do fechamento ${id} não saiu: ${e instanceof Error ? e.message : e}`, e instanceof Error ? e.stack : undefined);
      como = { fase: 'nao_foi', motivo: 'Não consegui montar a planilha. Tente de novo, ou baixe aqui.' };
    }
    try {
      await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
        const { loja, mes } = f!;
        await gravarEvento(tx, u, { loja, mes, acao: 'mandou', fechamentoId: id, detalhe: { para: quem.nome, fase: como.fase, ...(como.motivo && { motivo: como.motivo }) } }, new Date());
        await anotar(this.auditoria, tx, u, 'gorjeta_mandou', { mes, para: quem.nome, como: como.fase }, { unidadeId: loja });
      });
    } catch (e) {
      // Sem o fim gravado, a tela passa a dizer que não dá para saber se foi.
      this.logger.error(`a planilha do fechamento ${id} ficou "${como.fase}", e isso não foi gravado: ${e instanceof Error ? e.message : e}`);
    }
    return como;
  }

  /** Um envio só. O detalhe técnico fica no log, sem o número. */
  private async pelaLoja(tenantId: string, quem: QuemRecebe, anexo: Anexo, texto: string): Promise<ComoFicou> {
    try {
      await this.whatsapp.enviarDocumento(tenantId, quem.whatsapp, anexo.bytes.toString('base64'), anexo.arquivo, texto, anexo.mime);
      return { fase: 'foi', motivo: null };
    } catch (e) {
      const erro = e as { response?: { message?: unknown }; message?: unknown };
      const motivo = String(erro?.response?.message ?? erro?.message ?? e);
      this.logger.warn(`a planilha da gorjeta não foi confirmada: ${motivo.replace(/\d{8,}/g, '(número)').slice(0, 240)}`);
      if (e instanceof NotFoundException) return { fase: 'nao_foi', motivo: 'O WhatsApp da loja não está ligado ao Regem. Ligue em Delivery › WhatsApp.' };
      if (/número inválido|"exists"\s*:\s*false/i.test(motivo))
        return { fase: 'nao_foi', motivo: `O número de ${quem.nome}, com final ${quem.whatsapp.slice(-4)}, não existe no WhatsApp. Confira em ${CADASTRO_DO_CONTADOR.texto}.` };
      if (/\((sem resposta|408|499|502|503|504)\)/.test(motivo)) return { fase: 'incerto', motivo: null };
      return { fase: 'nao_foi', motivo: 'O WhatsApp da loja recusou a mensagem. Confira em Delivery › WhatsApp se ele está ligado.' };
    }
  }

  /** O que impede de mandar, antes de gastar uma tentativa do PIN e de novo na vez. */
  private async conferir(ex: Executor, u: AuthUser, id: string, versao: string, agora: Date): Promise<{ f: Fechamento; contador: QuemRecebe }> {
    const f = await lerFechamento(ex, u.tenantId, id);
    if (!f) throw naoAchei('Este fechamento não está mais aqui. Atualize a tela.', 'FECHAMENTO_NAO_ENCONTRADO');
    if (f.reaberto) throw conflito(`${comMaiuscula(mesEscrito(f.mes))} foi reaberto. Feche de novo antes de mandar.`, 'JA_REABERTO');
    const para = await lerParaQuemVai(ex, u.tenantId);
    if (comoVai(para) === 'pacote') throw conflito(`A parte de cada um vai no pacote do contador, em ${NO_PACOTE.texto}.`, 'VAI_NO_PACOTE');
    const { contador } = para;
    if (!contador) throw conflito(`Falta o contador. Cadastre em ${CADASTRO_DO_CONTADOR.texto}.`, 'SEM_CONTADOR');
    if (!contador.whatsapp) throw conflito(`Falta o WhatsApp de ${contador.nome}. Complete em ${CADASTRO_DO_CONTADOR.texto}.`, 'SEM_WHATSAPP');
    if (versaoDoContato(contador) !== versao) throw conflito('O contador do cadastro mudou depois que você abriu. Nada foi mandado: confira de novo.', 'CONTATO_MUDOU');
    const ultimo = (await lerEventos(ex, u.tenantId, f.loja, f.mes, true)).find((e) => e.acao === 'mandou' && e.fechamentoId === id) ?? null;
    if (situacaoDoEnvio(ultimo, agora.toISOString()) === 'mandando') throw conflito('A planilha já está indo. Espere um instante e atualize a tela.', 'MANDANDO');
    return { f, contador: { nome: contador.nome, whatsapp: contador.whatsapp } };
  }
}
