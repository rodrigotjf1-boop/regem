import { GovernoMisterService } from '../../governo/governo-mister.service';
import { governoDisponivel } from '../../governo/governo.comum';
import { completar, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

// As duas leituras são as da tela, pela porta do Mister (`GovernoMisterService`): nenhum outro serviço de lá se acha daqui.
const TELA = '/vencimentos?parte=caixas';

/** Caixas do governo: a que tem mensagem, a que pede olhar e a que está sem a procuração. O Regem nunca abre nenhuma. */
async function dasCaixas(c: ContextoDoQuadro): Promise<Parte> {
  const s = c.achar(GovernoMisterService);
  const r = await s.caixas.listar(c.user, {}, c.agora);
  const { chegou, pede, falta_procuracao: semProcuracao, em_dia: emDia } = r.contagens;
  return {
    pede: [
      ...se(chegou, plural(chegou, 'caixa do governo tem mensagem', 'caixas do governo têm mensagem')),
      ...se(pede, `${plural(pede, 'caixa do governo pede', 'caixas do governo pedem')} que você olhe`),
      ...se(semProcuracao, `Falta a procuração em ${plural(semProcuracao, 'caixa', 'caixas')}`),
    ],
    fatos: se(emDia, `${plural(emDia, 'caixa olhada', 'caixas olhadas')} no prazo`),
    datas: r.itens.filter((i) => i.diaSeguro).map((i) => naData(c, i.diaSeguro!, `olhar de novo: ${nomeCurto(i.nome, 40)}`)),
  };
}

/** Diário da Justiça: o que espera a pessoa dizer se é da empresa. "Nada achado" só vale com a leitura completa. */
async function doDiario(c: ContextoDoQuadro): Promise<Parte> {
  const s = c.achar(GovernoMisterService);
  const r = await s.diario.listar(c.user, { dias: '30' }, c.agora);
  const { a_confirmar: aConfirmar, da_empresa: daEmpresa } = r.contagens;
  if (aConfirmar) return { pede: [`${plural(aConfirmar, 'publicação espera', 'publicações esperam')} você dizer se é da empresa`] };
  switch (r.leitura.situacao) {
    case 'completa':
      return { fatos: [daEmpresa ? `${plural(daEmpresa, 'publicação', 'publicações')} da empresa nos últimos 30 dias` : 'Nenhuma publicação da empresa nos últimos 30 dias'] };
    case 'desligada':
      return { fatos: ['A procura no Diário da Justiça está desligada'] };
    case 'sem_nomes':
    case 'nome_comum':
      return { falta: completar('Falta confirmar o nome que o Regem procura no Diário da Justiça', 'Confirmar o nome', '/vencimentos?parte=diario') };
    default:
      throw new Error(`o Diário da Justiça não tem uma leitura completa (${r.leitura.situacao})`);
  }
}

export const JURIDICO: LeitorDaArea = {
  area: 'Jurídico', href: TELA,
  vazio: completar('Nenhuma caixa do governo olhada ainda', 'Ver as caixas do governo', TELA),
  fontes: [
    { soPresidente: true, ligada: governoDisponivel, ler: dasCaixas },
    { soPresidente: true, ligada: governoDisponivel, ler: doDiario },
  ],
};
