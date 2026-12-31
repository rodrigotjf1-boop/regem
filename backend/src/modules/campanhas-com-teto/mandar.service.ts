import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idDoAutor } from '../../common/autor-da-acao';
import { uuidDeChave } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CampanhaService } from '../campanha/campanha.service';
import { instanteNaLoja } from '../compras-prontas/compras-prontas.comum';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { CampanhaPinService } from './campanha-pin.service';
import { conflito, diaDe, exigirDisponivel, exigirPresidente, instante, linhas, naTrilha, pedidoUsado, quemFaz, recusar, SEGMENTO_DA_PROPOSTA } from './campanhas.comum';
import { falaDeBebida, oQueSegura } from './o-que-a-lei-nao-deixa';
import { ofertasQueMudaram, recusaDaOferta } from './oferta-de-agora';
import { desfazerSeNadaSaiu } from './parar-campanha';
import { lerCampanhaConfirmada } from './proposta-da-campanha';
import { sqlDaLista } from './proposta.leitura';
import { numaLinha } from './proposta.montagem';
import { jaSaiu, type Proposta } from './propostas.leitura';
import { custoDe, PropostasService } from './propostas.service';
import { MODELO_DA_PROPOSTA, produtoTemAlcool, QuemRecebeService, type Envio } from './quem-recebe.service';
import { reais, TetoService } from './teto.service';

// MANDAR A CAMPANHA (CV-5): o presidente escreve "enviar" e o número dela, e põe o PIN. A lista de quem recebe é refeita aqui, na mesma consulta
// que grava os envios: quem pediu SAIR ou recebeu outra oferta depois de a proposta ser montada já não está nela, e ninguém além de quantos
// a tela mostrou recebe. A proposta marcada, os envios e o lugar no teto ficam gravados juntos, ou nada fica.

export type OrdemDeMandar = { pedido: string; versao: number; quantos: number; frase: string; pin: string };
type OrdemSemPin = Omit<OrdemDeMandar, 'pin'>;

/** A mensagem que não vai por modelo da Meta leva a saída escrita. */
export const COMO_SAIR = 'Para não receber mais, responda SAIR.';
/** Passada esta hora, o que ainda estava na fila não sai mais. */
export const HORA_DE_PARAR = '22:00';
const SEGUNDOS_ENTRE_MENSAGENS = { oficial: 3, qrcode: 7 } as const;

export const mudouNoMeio = () => conflito('Esta campanha mudou enquanto a tela estava aberta. Confira de novo antes de mandar.', 'PROPOSTA_MUDOU');
export const semTeto = () => conflito('Escolha antes o teto do mês. Sem ele, nenhuma proposta sai.', 'SEM_TETO');
const semGente = () => conflito('Ninguém pode receber esta campanha agora. Nada foi mandado.', 'SEM_GENTE');

const PORQUE_NAO_SAI: Readonly<Record<Exclude<Envio['modelo'], 'aprovado' | 'nao_precisa'>, string>> = {
  nao_enviado: 'A Meta ainda precisa aprovar o modelo da mensagem. Peça a aprovação na aba Propostas, e mande depois que ela responder.',
  em_analise: 'A Meta ainda está conferindo o modelo da mensagem. Costuma levar menos de um dia.',
  recusado: 'A Meta recusou o modelo da mensagem. Fale com o suporte da DMS para mandar outro.',
};
/** O caminho está pronto para esta mensagem sair? */
export function exigirCaminho(envio: Envio): asserts envio is Envio & { caminho: 'oficial' | 'qrcode' } {
  if (!envio.caminho) throw conflito('O número de marketing não está ligado. Ligue em WhatsApp, e mande depois.', 'SEM_NUMERO');
  if (envio.modelo !== 'aprovado' && envio.modelo !== 'nao_precisa') throw conflito(PORQUE_NAO_SAI[envio.modelo], 'MODELO_NAO_APROVADO', { modelo: envio.modelo });
}

/** O texto que a lei não deixa: a mesma recusa da tela de Campanhas. */
export function exigirQueALeiDeixe(texto: string, saiEm: string, produtoComAlcool: boolean): void {
  const [a] = oQueSegura(texto, { saiEm, produtoComAlcool });
  if (a) throw conflito(`Segurei esta mensagem. ${a.motivo}`, 'CAMPANHA_SEGURADA', { trecho: a.trecho, motivo: a.motivo, troca: a.troca, como: a.como, lei: a.lei });
}

@Injectable()
export class MandarPropostaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly propostas: PropostasService,
    private readonly quem: QuemRecebeService,
    private readonly teto: TetoService,
    private readonly campanhas: CampanhaService,
    private readonly cloud: WhatsappCloudService,
    private readonly pin: CampanhaPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  mandar(u: AuthUser, unidade: string | null, id: string, o: OrdemDeMandar, agora = Date.now()) {
    return this.conferirEMandar(u, unidade, id, o, () => this.pin.conferir(u, 'mandar', o.pin), agora);
  }

  /** Pela conversa com o Mister: o que a pessoa viu, a frase dela e o PIN já dado estão na proposta confirmada. Tudo o mais se confere de novo, como na tela. */
  async mandarPelaProposta(u: AuthUser, propostaDoMister: string, agora = Date.now()) {
    exigirDisponivel();
    exigirPresidente(u);
    const c = await lerCampanhaConfirmada(this.db, u.tenantId, idDoAutor(u), propostaDoMister);
    if (!c) throw conflito('Falta o seu PIN de aprovação para mandar esta campanha.', 'FALTA_PIN');
    return this.conferirEMandar(u, null, c.propostaId, { pedido: c.tentativa, versao: c.versao, quantos: c.quantos, frase: c.frase }, async () => undefined, agora);
  }

  private async conferirEMandar(u: AuthUser, unidade: string | null, id: string, o: OrdemSemPin, conferirOPin: () => Promise<unknown>, agora: number) {
    exigirDisponivel();
    exigirPresidente(u);
    const p = await this.propostas.achar(u, unidade, id, agora);
    const antes = await this.oQueOToqueJaFez(u.tenantId, p, o.pedido);
    if (antes) return antes;
    if (p.situacao !== 'esperando' || p.versao !== o.versao) throw mudouNoMeio();
    if (numaLinha(o.frase).toLowerCase() !== `enviar ${p.numero}`) recusar(`Escreva "enviar ${p.numero}" para mandar esta campanha.`, 'FRASE');
    if (p.saiEm <= agora) throw conflito('A hora desta campanha já passou. Nada foi mandado.', 'HORA_PASSOU');
    const c = await this.quem.contexto(u.tenantId, agora);
    if (c.ajustes.tetoCentavos === null) throw semTeto();
    exigirCaminho(c.envio);
    const fuso = (c.lojas.find((l) => l.id === p.lojaId) ?? c.lojas[0])?.fuso ?? null;
    const dia = diaDe(p.saiEm, fuso);
    // O produto pode ter ganhado a marca "contém álcool" depois de a proposta ser montada.
    const alcool = await produtoTemAlcool(this.db, u.tenantId, p.produtoId);
    exigirQueALeiDeixe(p.mensagem, dia, alcool);
    // O preço que ela anuncia é o que a loja cobra agora. Se ele mudar depois de marcada, ela não sai (`parar-campanha.ts`).
    const mudou = (await ofertasQueMudaram(this.db, u.tenantId, [p.id])).get(p.id);
    if (mudou) throw recusaDaOferta(mudou);
    const paraQuem = { ...this.propostas.paraQuem(p), soMaiores: p.soMaiores || falaDeBebida(p.mensagem, alcool) };

    // No máximo quantas a tela mostrou, e nunca mais do que o WhatsApp deixa mandar num dia.
    const porDia = c.envio.caminho === 'oficial' ? await this.limiteDoWhatsapp(u.tenantId) : null;
    const alvo = await this.quem.alvo(c, paraQuem, porDia === null ? o.quantos : Math.min(o.quantos, porDia));
    // A criação lê a lista duas vezes (quem recebe, e quem fica sem receber), a segunda com os envios da primeira já na fila.
    const lista = sqlDaLista({ ...alvo, campanhaId: uuidDeChave('campanha', u.tenantId, o.pedido) });
    const [{ recebem }] = linhas(await this.db.execute(sql`select count(*)::int as recebem from ${lista} x where x.situacao = 'envio'`));
    if (!recebem) throw alvo.maximo === 0 ? conflito('O teto do mês chegou, e esta campanha não cabe. Mude o teto para mandar.', 'TETO_DO_MES') : semGente();
    await conferirOPin();

    const quem = quemFaz(u);
    const oficial = c.envio.caminho === 'oficial';
    const terminaEm = instanteNaLoja(dia, HORA_DE_PARAR, fuso);
    const feita = await repetirNoImpasse(() =>
      this.campanhas.criar(
        u.tenantId, quem.id, p.lojaId,
        {
          segmento: SEGMENTO_DA_PROPOSTA, mensagem: oficial ? p.mensagem : `${p.mensagem}\n\n${COMO_SAIR}`, instanciaTipo: 'marketing', intervaloSeg: SEGUNDOS_ENTRE_MENSAGENS[c.envio.caminho!],
          agendada: true, iniciaEm: new Date(p.saiEm).toISOString(), terminaEm: terminaEm.toISOString(),
          ...(oficial ? { templateNome: MODELO_DA_PROPOSTA, templateIdioma: 'pt_BR', templateVars: { '1': 'nome', '2': p.mensagem } } : {}),
          chave: o.pedido,
        } as Parameters<CampanhaService['criar']>[3],
        {
          verOTeto: true,
          proposta: {
            publico: sql`from cliente c join ${lista} l on l.cliente_id = c.id where c.tenant_id = ${u.tenantId}::uuid`,
            situacao: sql`l.situacao`,
            naTransacao: async (tx, f) => {
              if (!f.total) throw semGente();
              const [minha] = linhas(await tx.execute(sql`
                update campanha_proposta
                   set situacao = 'marcada', campanha_id = ${f.campanhaId}::uuid, envio_pedido = ${o.pedido}::uuid, versao = versao + 1,
                       decidida_em = ${instante(agora)}, decidida_por = ${quem.id}::uuid, decidida_por_nome = ${quem.nome}
                 where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = 'esperando' and versao = ${o.versao} returning 1 as ok`));
              if (!minha) throw mudouNoMeio();
            },
          },
        },
      ),
    );
    if (!('repetida' in feita)) await naTrilha(this.auditoria, u, 'marcada', { numero: p.numero, pessoas: feita.total, custo: reais(custoDe(c, feita.total)), saiEm: new Date(p.saiEm).toISOString() }, { unidadeId: p.lojaId, tipo: 'campanha_proposta', id: p.id });
    return this.feito(p, feita.total);
  }

  /** Dá para desistir até a hora de ela sair. Nada foi mandado, e o lugar no teto volta. */
  async desistir(u: AuthUser, unidade: string | null, id: string, versao: number, agora = Date.now()) {
    exigirDisponivel();
    exigirPresidente(u);
    const p = await this.propostas.achar(u, unidade, id, agora);
    if (p.situacao === 'desistida') return { desmarcada: true as const };
    const f = p.campanha;
    if (p.situacao !== 'marcada' || !f || p.versao !== versao) throw mudouNoMeio();
    const tarde = () => conflito('Esta campanha já começou a sair, e não dá mais para desistir. Em Campanhas, dá para pausar.', 'JA_SAIU');
    if (f.comecaEm <= agora || jaSaiu(f)) throw tarde();
    const quem = quemFaz(u);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const [minha] = linhas(await tx.execute(sql`
          update campanha_proposta set situacao = 'desistida', versao = versao + 1, decidida_em = ${instante(agora)}, decidida_por = ${quem.id}::uuid, decidida_por_nome = ${quem.nome}
           where id = ${p.id}::uuid and tenant_id = ${u.tenantId}::uuid and situacao = 'marcada' and versao = ${versao} returning 1 as ok`));
        if (!minha) throw mudouNoMeio();
        if (!(await desfazerSeNadaSaiu(tx, this.teto, u.tenantId, f.id))) throw tarde();
      }),
    );
    await naTrilha(this.auditoria, u, 'desmarcada', { numero: p.numero, pessoas: f.pendentes }, { unidadeId: p.lojaId, tipo: 'campanha_proposta', id: p.id });
    return { desmarcada: true as const };
  }

  /** O toque repetido da rede: devolve o que o primeiro fez. A chave que serviu a outra campanha é recusada. */
  private async oQueOToqueJaFez(tenantId: string, p: Proposta, pedido: string) {
    if (p.envioPedido === pedido) return this.feito(p, p.campanha ? p.campanha.enviadas + p.campanha.pendentes : 0);
    const [outra] = linhas(await this.db.execute(sql`select 1 from campanha_proposta where tenant_id = ${tenantId}::uuid and envio_pedido = ${pedido}::uuid`));
    if (outra) throw pedidoUsado();
    return null;
  }
  private feito = (p: Proposta, quantos: number) => ({ marcada: true as const, id: p.id, quantos, saiEm: p.saiEm, versao: p.envioPedido ? p.versao : p.versao + 1 });

  /** Quantas pessoas o WhatsApp deixa chamar em 24 horas. Sem resposta da Meta, a campanha segue sem esse limite, como as outras. */
  private async limiteDoWhatsapp(tenantId: string): Promise<number | null> {
    try {
      return (await this.cloud.limiteEnvio(tenantId))?.limite ?? null;
    } catch {
      return null;
    }
  }
}
