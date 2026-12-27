// CADA ARQUIVO DO PACOTE, a partir do mês lido: o que a composição prometeu ("vendas-de-dezembro.xlsx") vira os bytes dele. Função pura: não lê o banco,
// não grava e não manda. Os três que não se guardam (os XML das notas emitidas, os das compras e o PDF dos cupons) são refeitos na hora de baixar, em
// `pacote-arquivos.service.ts`, da lista que o pacote guardou.
import { escreverXlsxComFolhas, type Folha } from '../../common/escrever-planilha';
import { gerarEspelhoPontoPdf } from '../ponto/espelho-pdf';
import { nomeDoCanal } from './fontes/vendas';
import type { MesLido } from './pacote-fontes.service';
import type { Fatos } from './pacote.composicao';
import type { ArquivoDoPacote, Composta, TipoDeArquivo } from './pacote.fatos';
import { extratoEmOfx } from './pacote.ofx';
import { PARTE, type ParteId } from './pacote.partes';
import { aReceber, bebidaDeRevenda, contagemDaVirada, gorjetaPorPessoa, horasEFaltas, jornadaNova, mudancasDaEquipe, paraConferir, relacaoDasNotas, vendasDoMes } from './pacote.planilhas';
import { primeiroDiaDoMes, ultimoDiaDoMes } from './pacote.prazos';

const PLANILHA = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MIME: Readonly<Record<TipoDeArquivo, string>> = {
  xml_emitidas: 'application/zip', relacao: PLANILHA, xml_compra: 'application/zip', cupons: 'application/pdf', vendas: PLANILHA, bebida: PLANILHA, contagem: PLANILHA,
  areceber: PLANILHA, ofx: 'application/x-ofx', ponto: 'application/pdf', horas: PLANILHA, gorjeta: PLANILHA, equipe: PLANILHA, jornada: PLANILHA,
};

/** Refeito na hora de baixar: o documento já mora no Regem, e uma cópia dele aqui seria a segunda. */
export type Refeito = 'xml_emitidas' | 'xml_compra' | 'cupons';
export const ehRefeito = (tipo: TipoDeArquivo): tipo is Refeito => tipo === 'xml_emitidas' || tipo === 'xml_compra' || tipo === 'cupons';

/** Leva dado de alguém da equipe: o conteúdo se apaga quando o link vence. */
export const ehPessoal = (parte: ParteId): boolean => PARTE[parte].lado === 'folha';

/** Os bytes de um arquivo dos que se guardam. */
export async function gerarArquivo(a: ArquivoDoPacote, lido: MesLido, composta: Pick<Composta, 'faltas' | 'secoes'>): Promise<Buffer> {
  const { fatos, detalhes, recorte } = lido;
  /** A composição só promete o arquivo da parte que leu: chegar aqui sem ela é erro nosso. */
  const de = <P extends ParteId>(id: P): Extract<Fatos[P], { ligada: true }>['fatos'] => {
    const parte = fatos[id] as { ligada: boolean; fatos?: unknown } | undefined;
    if (!parte?.ligada) throw new Error(`pacote: o arquivo ${a.tipo} pede a parte ${id}, que não foi lida`);
    return parte.fatos as Extract<Fatos[P], { ligada: true }>['fatos'];
  };
  const achado = <T>(x: T | null | undefined): T => {
    if (!x) throw new Error(`pacote: o arquivo ${a.tipo} não tem de onde sair`);
    return x;
  };
  const planilha = (folhas: Folha[]): Buffer => escreverXlsxComFolhas([...folhas, ...paraConferir(composta)]);

  switch (a.tipo) {
    case 'relacao': return planilha(relacaoDasNotas(achado(detalhes.notas)));
    case 'vendas': return planilha(vendasDoMes(de('vendas'), achado(detalhes.vendas), nomeDoCanal, !!fatos.emitidas?.ligada));
    case 'bebida': return planilha(bebidaDeRevenda(de('bebida')));
    case 'contagem': return planilha(contagemDaVirada(de('estoque')));
    case 'areceber': return planilha(aReceber(de('areceber')));
    case 'horas': return planilha(horasEFaltas(de('ponto'), detalhes.cadastro));
    case 'gorjeta': return planilha(gorjetaPorPessoa(de('gorjeta'), detalhes.cadastro));
    case 'equipe': return planilha(mudancasDaEquipe(de('equipe'), detalhes.cadastro));
    case 'jornada': return planilha(jornadaNova(de('jornada'), detalhes.cadastro));
    case 'ofx': {
      const ate = de('extrato').contas.find((x) => x.id === a.alvo)?.ate ?? ultimoDiaDoMes(recorte.mes);
      return extratoEmOfx(achado(detalhes.contas.find((x) => x.id === a.alvo)), { de: primeiroDiaDoMes(recorte.mes), ate }, lido.lidoEm);
    }
    case 'ponto': {
      const pessoas = detalhes.espelhos.filter((p) => p.loja.id === a.alvo);
      return gerarEspelhoPontoPdf({
        empresa: `${detalhes.empresa} · ${achado(pessoas[0]).loja.nome}`, competencia: primeiroDiaDoMes(recorte.mes),
        colaboradores: pessoas.map(({ nome, matricula, funcao, espelho }) => ({ nome, matricula, funcao, espelho })),
      });
    }
    case 'xml_emitidas': case 'xml_compra': case 'cupons': throw new Error(`pacote: ${a.tipo} é refeito na hora de baixar`);
  }
}
