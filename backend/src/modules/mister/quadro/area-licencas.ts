import { fiscalizacaoLigada } from '../../../common/fiscalizacao-ligada';
import { CasosLeituraService } from '../../fiscalizacao/casos-leitura.service';
import { VencimentosService } from '../../vencimentos/vencimentos.service';
import { completar, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/vencimentos';
const VAZIO = completar('Nenhum papel da loja guardado ainda', 'Guardar um papel', TELA);

/** Vencimentos: o que venceu, o que passou do dia seguro e o próximo. A lista já esconde o que esta pessoa não abre. */
async function dosPapeis(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(VencimentosService).listar(c.user, c.unidade, {});
  const { todos, vencido, passou, faltando, em_dia: emDia } = r.contagens;
  if (todos === faltando) return { falta: VAZIO };
  return {
    pede: [
      ...se(vencido, plural(vencido, 'papel vencido', 'papéis vencidos')),
      ...se(passou, `${plural(passou, 'papel passou', 'papéis passaram')} do dia seguro`),
    ],
    fatos: [
      emDia ? `${plural(emDia, 'papel em dia', 'papéis em dia')}` : `${plural(todos - faltando, 'papel guardado', 'papéis guardados')}`,
      ...se(faltando, `${plural(faltando, 'papel ainda falta', 'papéis ainda faltam')} guardar`),
    ],
    datas: (r.itens as { nome: string; venceEm: string | null; proximaData?: { dia: string } | null; encerrado?: unknown }[])
      .filter((i) => !i.encerrado)
      .map((i) => ({ dia: i.proximaData ? i.proximaData.dia : i.venceEm, nome: i.nome }))
      .filter((i): i is { dia: string; nome: string } => !!i.dia)
      .map((i) => naData(c, i.dia, nomeCurto(i.nome, 50))),
  };
}

/** Fiscalização: o papel do fiscal que corre contra o prazo. O gerente só tem os pontos da loja dele. */
async function doFiscal(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(CasosLeituraService).listar(c.user, c.unidade, {}, c.agora);
  if (r.papel === 'gerente') {
    const abertos = r.pontos.filter((p) => !p.feito).length;
    return { pede: se(abertos, `${plural(abertos, 'ponto que o fiscal pediu', 'pontos que o fiscal pediu')} por arrumar`) };
  }
  const n = r.pede.length;
  return {
    pede: se(n, `${plural(n, 'papel do fiscal está', 'papéis do fiscal estão')} com o prazo correndo`),
    datas: r.proximos.map((p) => ({ dia: null, texto: `${p.quando} · ${p.texto}` })),
  };
}

export const LICENCAS: LeitorDaArea = {
  area: 'Licenças e vistorias', href: TELA, vazio: VAZIO,
  fontes: [{ ler: dosPapeis }, { ligada: fiscalizacaoLigada, ler: doFiscal }],
};
