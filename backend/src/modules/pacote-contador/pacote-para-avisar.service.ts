import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, hojeISO } from '../../common/data';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { linhas, listaPg } from '../governo/governo.comum';
import { lerAjustes } from './pacote-ajustes.service';
import { PacoteGuiasService } from './pacote-guias.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacotePessoasService } from './pacote-pessoas.service';
import { PacoteRecadosService } from './pacote-recados.service';
import {
  avisoDaLoja, avisoDaPergunta, avisoDoLink, avisoDoMes, avisoDoQueMudou, avisoDoRecibo, avisosDoQueChegou, type AvisoDoPacote, type PerguntaAberta,
} from './pacote.avisos';
import { comporMes, daGerencia } from './pacote.composicao';
import { pacoteDisponivel } from './pacote.comum';
import { conferidas } from './pacote.envio';
import { aPedir, lerGerentes } from './pacote.gerencia';
import { historicoDe, lerMeses, resumosDasPartes } from './pacote.guardado';
import { PARTES, partesDoMes, type Cuida } from './pacote.partes';
import { diaDoAviso, mesFechado, mesSeguinte } from './pacote.prazos';
import { aMandar, quemRecebeACorrecao, quemRecebeu, type Historico } from './pacote.recebimento';
import { somar } from './pacote.soma';
import { comoChamarCada } from './pacote.textos';

// O QUE HÁ PARA AVISAR DE CADA EMPRESA (fase P5): a leitura que o Mister faz a cada volta. Só lê; as frases são de `pacote.avisos.ts`.
//
//  • Antes do envio, o mês se lê inteiro, pelas mesmas contas da tela. Isso pesa: quem chama guarda a leitura e só relê de tempo em tempo ou quando alguma
//    coisa aconteceu (`versoes`).
//  • Depois do envio, tudo já está gravado. Vale para os dois últimos meses que fecharam: no dia 1º, a correção que ficou por mandar não some.

@Injectable()
export class PacoteParaAvisarService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
    private readonly pessoas: PacotePessoasService,
    private readonly recados: PacoteRecadosService,
    private readonly guias: PacoteGuiasService,
  ) {}

  /** As empresas em que já aconteceu alguma coisa no pacote, com a última delas. */
  async versoes(empresas: readonly string[]): Promise<Map<string, number>> {
    if (!pacoteDisponivel() || !empresas.length) return new Map();
    const r = linhas(await this.db.execute(sql`
      select tenant_id::text as id, max(ordem) as ultima from pacote_evento where tenant_id = any(${listaPg(empresas)}::uuid[]) group by tenant_id`));
    return new Map(r.map((l) => [String(l.id), Number(l.ultima)]));
  }

  /** O mês que fechou e ainda não foi: ao presidente, o pacote montado; a cada gerente, o que falta da loja dele. */
  async antesDoEnvio(tenantId: string): Promise<AvisoDoPacote[]> {
    const hoje = hojeISO();
    const mes = mesFechado(hoje);
    const meses = await lerMeses(this.db, tenantId);
    const m = meses.find((x) => x.mes === mes);
    if (!m?.montadoEm || m.mandadoEm || hoje < diaDoAviso(dataNoFuso(m.montadoEm))) return [];
    const [ajustes, pessoas, gerentes] = await Promise.all([lerAjustes(this.db, tenantId), this.pessoas.lista(tenantId), lerGerentes(this.db, tenantId)]);
    const partes = partesDoMes(mes, ajustes);
    const { lido, compostas } = await this.mes.aoVivo({ tenantId, mes, partes });
    const { fatos, recorte } = lido;
    const vao = conferidas(pessoas);
    const chamar = comoChamarCada(vao);
    const doPresidente = avisoDoMes({
      mes, hoje, compostas, vao: vao.map((p) => chamar(p.id)), primeiro: !meses.some((x) => x.mandadoEm), avisarAoFechar: m.avisarAoFechar,
      semNota: fatos.emitidas?.ligada ? somar(fatos.emitidas.fatos.semNota.map((s) => ({ centavos: s.centavos, quantos: s.vendas }))) : null,
    });
    if (!ajustes.pedirGerencia) return [doPresidente];
    // O gerente vê as partes dele sem valor nenhum: as faltas dele são compostas assim, como na tela.
    const semValores = comporMes(partes.filter(daGerencia), fatos, { mes, hoje, lojas: recorte.lojas, valores: false });
    const pedidos = new Map(linhas(await this.db.execute(sql`
      select unidade_id::text as loja, count(distinct chave)::int as n from pacote_pedido where tenant_id = ${tenantId}::uuid and mes_id = ${m.id}::uuid group by unidade_id`)).map((x) => [String(x.loja), Number(x.n)]));
    return [doPresidente, ...aPedir(semValores, recorte.lojas, gerentes).map(({ loja, faltas }) => avisoDaLoja({ mes, hoje, loja, faltas, pedidos: pedidos.get(loja.id) ?? 0, unica: recorte.lojas.length === 1 }))];
  }

  /** O que mudou, o recibo que não veio, o link que parou, a pergunta e o que o escritório mandou de volta. Tudo do presidente. */
  async depoisDoEnvio(tenantId: string): Promise<AvisoDoPacote[]> {
    const hoje = hojeISO();
    const ultimo = mesFechado(hoje);
    const meses = (await lerMeses(this.db, tenantId)).filter((m) => m.mandadoEm && [ultimo, mesSeguinte(ultimo, -1)].includes(m.mes));
    const chegaram = avisosDoQueChegou(await this.guias.paraAvisar(tenantId), hoje, agendaObrigacoesLigada());
    if (!meses.length) return chegaram;

    const historicos = await historicoDe(this.db, tenantId, meses.map((m) => m.id));
    const [{ cobranca }, pessoas] = await Promise.all([lerAjustes(this.db, tenantId), this.pessoas.lista(tenantId)]);
    const recados = await this.recados.situacoes(this.db, tenantId, 'envio_id', [...historicos.values()].flatMap((h) => h.envios.map((e) => e.id)));
    const L: (AvisoDoPacote | null)[] = [];
    for (const { id, mes } of meses) {
      const h = historicos.get(id)!;
      if (aMandar(h).length) L.push(await this.oQueMudou(tenantId, id, mes, h, conferidas(pessoas)));
      for (const q of quemRecebeu(h)) {
        const cobradas = recados.filter((r) => r.de === q.envio.id && r.tipo === 'cobranca' && r.situacao !== 'desistiu').map((r) => dataNoFuso(r.em));
        L.push(avisoDoLink({ mes, hoje, q }), avisoDoRecibo({ mes, hoje, q, cobranca, mandadoEm: dataNoFuso(q.envio.em), cobradas }));
      }
    }
    return [...L.filter((a): a is AvisoDoPacote => !!a), ...(await this.perguntas(tenantId, meses.map((m) => m.id))).map(avisoDaPergunta), ...chegaram];
  }

  private async oQueMudou(tenantId: string, mesId: string, mes: string, h: Historico, pessoas: readonly { id: string; nome: string; cuida: Cuida }[]): Promise<AvisoDoPacote | null> {
    const mudancas = aMandar(h);
    const ligadas = (await resumosDasPartes(this.db, tenantId, mesId)).filter((r) => r.ligada).map((r) => r.parte);
    const recebem = quemRecebeACorrecao(h, ligadas, pessoas, PARTES.filter((p) => mudancas.some((x) => x.parte === p))).map((r) => r.pessoa.id);
    const chamar = comoChamarCada(pessoas);
    return avisoDoQueMudou({ mes, mudancas, recebem: recebem.map(chamar), numero: Math.max(0, ...h.correcoes.map((c) => c.numero)) + 1 });
  }

  /** As que ninguém respondeu, de quem ainda está na lista: quem saiu dela não lê mais a resposta. */
  private async perguntas(tenantId: string, mesIds: readonly string[]): Promise<PerguntaAberta[]> {
    return linhas(await this.db.execute(sql`
      select x.id::text as id, x.pessoa_id::text as "pessoaId", p.nome, p.cuida, m.mes, x.texto
        from pacote_pergunta x
        join pacote_pessoa p on p.id = x.pessoa_id and p.tenant_id = x.tenant_id and p.removida_em is null
        join pacote_mes m on m.id = x.mes_id and m.tenant_id = x.tenant_id
       where x.tenant_id = ${tenantId}::uuid and x.mes_id = any(${listaPg(mesIds)}::uuid[]) and x.respondida_em is null order by x.criado_em, x.id`)) as PerguntaAberta[];
  }
}

/**
 * De quais destas empresas o ponto do mês vai no pacote: com a parte ligada e alguém conferido que cuida da folha. Nelas, o Mister não manda o arquivo do ponto à parte;
 * voltando qualquer uma das duas coisas, ele volta a mandar.
 */
export async function pontoVaiNoPacote(db: Pick<DrizzleDB, 'execute'>, empresas: readonly string[]): Promise<Set<string>> {
  if (!pacoteDisponivel() || !empresas.length) return new Set();
  const r = linhas(await db.execute(sql`
    select distinct p.tenant_id::text as id from pacote_pessoa p left join pacote_ajuste a on a.tenant_id = p.tenant_id
     where p.tenant_id = any(${listaPg(empresas)}::uuid[]) and p.removida_em is null and p.confirmado_em is not null and p.cuida in ('folha', 'tudo') and coalesce(a.ponto, true)`));
  return new Set(r.map((l) => String(l.id)));
}
