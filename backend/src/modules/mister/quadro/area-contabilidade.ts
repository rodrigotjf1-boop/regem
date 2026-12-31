import { sql } from 'drizzle-orm';
import { agendaObrigacoesLigada } from '../../../common/agenda-obrigacoes';
import { AgendaLeituraService } from '../../agenda-obrigacoes/agenda-leitura.service';
import { completar, linhas, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/financeiro?impostos=aba';
const VAZIO = completar('Nenhuma obrigação prevista para a empresa', 'Conferir a agenda', TELA);

/** A agenda conta a partir do dia em que o presidente a abre: o que venceu antes não é cobrado. Abrir o quadro não pode começar por ele. */
const jaComecou = async (c: ContextoDoQuadro): Promise<boolean> =>
  linhas(await c.db.execute(sql`select 1 from obrigacao_ajuste where tenant_id = ${c.tenantId}::uuid limit 1`)).length > 0;

/** Impostos e obrigações: as atrasadas, a guia que não chegou, quantas tem o mês e a próxima. */
async function daAgenda(c: ContextoDoQuadro): Promise<Parte> {
  if (!(await jaComecou(c))) return { falta: completar('A agenda de impostos ainda não foi aberta', 'Abrir a agenda', TELA) };
  const agenda = c.achar(AgendaLeituraService);
  const lista = await agenda.listar(c.user, c.unidade, {});
  if (!lista.ligada) throw new Error('a agenda de obrigações está desligada');
  const regime = lista.faltam.find((f) => f.oQue === 'regime');
  const n = (s: string) => lista.filtros.find((f) => f.situacao === s)?.n ?? 0;
  if (regime && !n('todas')) return { falta: completar('Falta dizer em que regime a empresa paga imposto', 'Dizer o regime', '/fiscal-config') };
  const mes = await agenda.listar(c.user, c.unidade, { periodo: lista.hoje.slice(0, 7) });
  if (!mes.ligada) throw new Error('a agenda de obrigações está desligada');
  const abertas = lista.itens.filter((i) => ['semguia', 'lancada', 'vencelogo', 'prevista'].includes(i.situacao));
  return {
    pede: [
      ...se(n('atrasada'), plural(n('atrasada'), 'obrigação atrasada', 'obrigações atrasadas')),
      ...se(n('semguia'), `${plural(n('semguia'), 'guia', 'guias')} do contador que não ${n('semguia') === 1 ? 'chegou' : 'chegaram'}`),
    ],
    fatos: n('todas') ? [mes.total ? `${plural(mes.total, 'obrigação', 'obrigações')} neste mês` : 'Nenhuma obrigação neste mês'] : [],
    datas: abertas.map((i) => naData(c, i.vence, nomeCurto(i.nome, 50))),
  };
}

export const CONTABILIDADE: LeitorDaArea = {
  area: 'Contabilidade', href: TELA, vazio: VAZIO,
  fontes: [{ soPresidente: true, ligada: agendaObrigacoesLigada, ler: daAgenda }],
};
