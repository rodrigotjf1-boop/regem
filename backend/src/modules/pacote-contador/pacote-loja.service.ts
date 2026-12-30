import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { conflito, exigirPresidente, linhas, mudou, naoAchei, quemFaz, recusa, UUID, type Executor } from '../governo/governo.comum';
import { ChaveDto, ResponderDto } from './dto/pacote.dto';
import { lerAjustes } from './pacote-ajustes.service';
import { PacoteMesService, type Pergunta } from './pacote-mes.service';
import { daGerencia } from './pacote.composicao';
import { anotar, auditar, exigirDisponivel, naVezDaEmpresa, origemDe } from './pacote.comum';
import { aPedir, lerGerentes } from './pacote.gerencia';
import { historicoDe, mesPara } from './pacote.guardado';
import { fraseDaResposta } from './pacote.mandado';
import { partesDoMes } from './pacote.partes';
import { quemRecebeu } from './pacote.recebimento';
import { comMaiuscula, comoChamarCada, daPessoa, mesEscrito, nomes } from './pacote.textos';

// O QUE A LOJA RESOLVE E RESPONDE: o presidente pede à gerência o que falta (PC-6) e responde o que o escritório perguntou na página.
//
//  • Pedir é um registro: a gerência vê na tela do pacote, e a frase não promete aviso nenhum. O recado pelo Mister é da fase P5.
//  • Cada um dos dois é um toque: a repetição responde o que o primeiro fez.

export type Pedida = { mes: string; frase: string; para: { lojaId: string; loja: string; gerentes: string[]; quantas: number }[] };
export type Respondida = { frase: string; pergunta: Pergunta };

@Injectable()
export class PacoteLojaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── Pedir à gerência ──────────────────────────────────────────────────────────────────────────────────────────────────

  async pedir(u: AuthUser, mesPedido: string, corpo: unknown): Promise<Pedida> {
    exigirDisponivel();
    exigirPresidente(u);
    const { chave } = lerPelaPorta(ChaveDto, corpo);
    const { tenantId } = u;
    const { mes, guardado } = await this.mes.oMes(tenantId, mesPedido);
    const ja = guardado ? await this.doToque(this.db, tenantId, guardado.id, chave) : [];
    if (ja.length) return pedida(mes, ja);

    const jaFoi = () => conflito(`${comMaiuscula(mesEscrito(mes))} já foi mandado.`, 'JA_MANDADO');
    if (guardado?.mandadoEm) throw jaFoi();
    const ajustes = await lerAjustes(this.db, tenantId);
    if (!ajustes.pedirGerencia) throw conflito('Pedir à gerência está desligado nos ajustes do pacote.', 'PEDIDO_DESLIGADO');
    const [{ lido, compostas }, gerentes] = await Promise.all([this.mes.aoVivo({ tenantId, mes, partes: partesDoMes(mes, ajustes).filter(daGerencia) }), lerGerentes(this.db, tenantId)]);
    const pedidos = aPedir(compostas, lido.recorte.lojas, gerentes);
    if (!pedidos.length)
      throw conflito(compostas.some((c) => c.faltas.length) ? 'A loja em que falta alguma coisa está sem gerente no Regem.' : 'Nada do que é da gerência está faltando.', 'NADA_A_PEDIR');

    const quem = quemFaz(u);
    const feito = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const m = await mesPara(tx, tenantId, mes);
      const antes = await this.doToque(tx, tenantId, m.id, chave);
      if (antes.length) return { linhas: antes, novo: false, mesId: m.id };
      if (m.mandadoEm) throw jaFoi();
      for (const { loja, gerentes: quemCuida, faltas } of pedidos)
        for (const g of quemCuida)
          await tx.execute(sql`
            insert into pacote_pedido (tenant_id, mes_id, unidade_id, para_id, itens, chave, pedido_por, pedido_por_nome)
            values (${tenantId}::uuid, ${m.id}::uuid, ${loja.id}::uuid, ${g.id}::uuid, ${JSON.stringify(faltas.map((f) => ({ parte: f.parte, chave: f.chave })))}::jsonb, ${chave}::uuid,
                    ${quem.id}::uuid, ${quem.nome})`);
      const foram = await this.doToque(tx, tenantId, m.id, chave);
      await anotar(tx, tenantId, quem, { acao: 'pedido', mesId: m.id, detalhe: { para: [...new Set(foram.map((x) => x.nome))], coisas: pedidos.reduce((s, x) => s + x.faltas.length, 0) } });
      return { linhas: foram, novo: true, mesId: m.id };
    });
    if (feito.novo) await auditar(this.auditoria, tenantId, quem, 'pedido', feito.mesId, { mes }, origemDe(u));
    return pedida(mes, feito.linhas);
  }

  /** A quem foi um toque, loja por loja. */
  private async doToque(ex: Executor, tenantId: string, mesId: string, chave: string): Promise<LinhaDoPedido[]> {
    const r = linhas(await ex.execute(sql`
      select x.unidade_id::text as "lojaId", u.nome as loja, x.para_id::text as id, c.nome, jsonb_array_length(x.itens) as quantas
        from pacote_pedido x
        join unidade u on u.id = x.unidade_id and u.tenant_id = x.tenant_id
        join colaborador c on c.id = x.para_id and c.tenant_id = x.tenant_id
       where x.tenant_id = ${tenantId}::uuid and x.mes_id = ${mesId}::uuid and x.chave = ${chave}::uuid order by u.created_at, u.id, c.nome, c.id`));
    return r.map((x) => ({ ...x, quantas: Number(x.quantas) }));
  }

  // ─── Responder o escritório ────────────────────────────────────────────────────────────────────────────────────────────

  /** A resposta aparece na página da pessoa. Dá para escrever de novo por cima, com a versão que a tela mostrou. */
  async responder(u: AuthUser, mesPedido: string, id: string, corpo: unknown): Promise<Respondida> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(ResponderDto, corpo);
    const texto = daPessoa(d.texto, 1000);
    if (!texto) throw recusa('Escreva a resposta.', 'SEM_TEXTO');
    const { tenantId } = u;
    const { mes, guardado } = await this.mes.oMes(tenantId, mesPedido);
    const deAgora = async (): Promise<Pergunta> => {
      const p = guardado && UUID.test(id) ? (await this.mes.perguntas(tenantId, guardado.id)).find((x) => x.id === id) : undefined;
      if (!p) throw naoAchei('Esta pergunta não está neste mês.', 'PERGUNTA_NAO_ENCONTRADA');
      return p;
    };
    const { pessoaId } = await deAgora();
    const mesId = guardado!.id;

    const quem = quemFaz(u);
    const feito = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const [foi] = linhas(await tx.execute(sql`
        update pacote_pergunta set resposta = ${texto}, respondida_em = clock_timestamp(), respondida_por = ${quem.id}::uuid, respondida_por_nome = ${quem.nome}, versao = versao + 1
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and mes_id = ${mesId}::uuid and versao = ${d.versao} returning id`));
      if (foi) {
        await anotar(tx, tenantId, quem, { acao: 'respondida', mesId, pessoaId });
        return 'nova';
      }
      // O mesmo toque de novo: a resposta que está lá é a dele.
      const [p] = linhas(await tx.execute(sql`select versao, resposta, respondida_por::text as por from pacote_pergunta where id = ${id}::uuid and tenant_id = ${tenantId}::uuid`));
      return Number(p?.versao) === d.versao + 1 && p.resposta === texto && p.por === quem.id ? 'repetida' : 'mudou';
    });
    const pergunta = await deAgora();
    if (feito === 'mudou') throw mudou(pergunta);
    if (feito === 'nova') await auditar(this.auditoria, tenantId, quem, 'pergunta', id, { mes }, origemDe(u));
    const h = (await historicoDe(this.db, tenantId, [mesId])).get(mesId)!;
    return { frase: fraseDaResposta(quemRecebeu(h).find((q) => q.id === pessoaId) ?? null, hojeISO()), pergunta };
  }
}

type LinhaDoPedido = { lojaId: string; loja: string; id: string; nome: string; quantas: number };
function pedida(mes: string, L: readonly LinhaDoPedido[]): Pedida {
  const chamar = comoChamarCada(L);
  const quem = [...new Set(L.map((x) => chamar(x.id)))];
  const para = new Map<string, Pedida['para'][number]>();
  for (const x of L) {
    const loja = para.get(x.lojaId) ?? { lojaId: x.lojaId, loja: x.loja, gerentes: [], quantas: x.quantas };
    loja.gerentes.push(x.nome);
    para.set(x.lojaId, loja);
  }
  return { mes, frase: `Pedido registrado. ${nomes(quem, 5)} ${quem.length === 1 ? 'vê' : 'veem'} o que falta na tela do pacote. Quem ligou o WhatsApp ao Mister recebe também lá, se o aviso estiver ligado.`, para: [...para.values()] };
}
