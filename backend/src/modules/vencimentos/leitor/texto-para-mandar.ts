import { dataNaTela } from '../vencimentos.regras';
import { daLoja, naLoja } from './ao-guardar';
import type { DataDoPapel } from './contas';
import type { CampoLido } from './ficha';
import { familiaDoTipo } from './leitor.regras';
import { informacoesDoComprovante, type ParaConferir } from './para-conferir';

// LEITOR DE DOCUMENTOS (LD2/LD3) — O TEXTO PARA MANDAR: ao advogado, ao corretor, à empresa do serviço ou à contabilidade. Só os
// fatos da ficha, cada um com o lugar em que está escrito, e a pergunta. O Regem não manda nada: a pessoa copia, e o arquivo vai
// por onde ela quiser. Nenhuma frase diz se a loja tem o direito. Puro.

export type ParaQuem = 'advogado' | 'corretor' | 'empresa' | 'contabilidade';
export interface TextoParaMandar {
  para: ParaQuem;
  /** O botão da tela: "Texto para o advogado". */
  titulo: string;
  texto: string;
}

export interface PapelParaMandar {
  tipo: string;
  /** O nome da loja. */
  loja: string;
  campos: readonly CampoLido[];
  datas: readonly DataDoPapel[];
  conferir: readonly Pick<ParaConferir, 'chave' | 'advogado'>[];
}

const TITULO: Readonly<Record<ParaQuem, string>> = {
  advogado: 'Texto para o advogado',
  corretor: 'Texto para o corretor',
  empresa: 'Pedir a via completa',
  contabilidade: 'Texto para a contabilidade',
};
/** A sigla e o nome próprio curto ("ANVISA…") ficam como estão. */
const minuscula = (t: string): string => (/^\p{Lu}\p{Ll}/u.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const juntar = (l: readonly string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : (l[0] ?? ''));

/** O texto deste papel, ou `null` quando ele não pede a ajuda de ninguém. */
export function textoParaMandar(p: PapelParaMandar): TextoParaMandar | null {
  const campo = (chave: string): CampoLido | undefined => p.campos.find((c) => c.chave === chave);
  const dito = (chave: string): string | null => campo(chave)?.texto ?? null;
  const parte = (chave: string, qual: string): string | null => {
    const v = campo(chave)?.partes[qual];
    return typeof v === 'string' && v ? v : null;
  };
  const dia = (chave: string): string | null => {
    const d = p.datas.find((x) => x.chave === chave)?.dia;
    return d ? dataNaTela(d) : null;
  };
  const pronto = (para: ParaQuem, linhas: Array<string | null | false | undefined>): TextoParaMandar => ({ para, titulo: TITULO[para], texto: linhas.filter(Boolean).join('\n') });
  const onde = (c: CampoLido): string => (c.onde ? ` (${minuscula(c.onde)})` : '');

  switch (familiaDoTipo(p.tipo)) {
    case 'auto_infracao': {
      const defesa = p.datas.find((d) => d.chave === 'defesa');
      const recebido = parte('ciencia', 'dia');
      const oque = dito('oque');
      return pronto('advogado', [
        `Olá. Recebemos ${naLoja(p.loja)}${recebido ? `, em ${dataNaTela(recebido)},` : ''} um auto de infração.`,
        [dito('orgao') && `Quem emitiu: ${dito('orgao')}.`, dito('num') && `Número: ${dito('num')}.`].filter(Boolean).join(' '),
        oque && `O que ele diz: ${minuscula(oque).replace(/\.$/, '')}.`,
        [dito('multa') && `Multa: ${dito('multa')}.`, dito('desc') && `Desconto para pagar: ${dito('desc')}.`].filter(Boolean).join(' '),
        dito('prazo') && `Prazo da defesa no papel: ${minuscula(dito('prazo')!)}.`,
        defesa && `Contei até ${dataNaTela(defesa.dia)}: ${minuscula(defesa.conta)}.`,
        defesa ? 'Pode confirmar o prazo e dizer se vale defender?' : 'Pode dizer qual é o prazo e se vale defender?',
      ]);
    }
    case 'aluguel': {
      const [abre, fecha, fim] = ['abre', 'fecha', 'fim'].map(dia);
      const doAdvogado = p.conferir.filter((l) => l.advogado).map((l) => campo(l.chave === 'garantias' ? 'garant' : 'renova'));
      return pronto('advogado', [
        `Olá. Segue o contrato do aluguel ${daLoja(p.loja)}${fim ? `, que acaba em ${fim}` : ''}.`,
        abre && fecha && `A janela da renovação na Justiça, pela minha conta, vai de ${abre} a ${fecha}.`,
        ...(doAdvogado.length ? ['Pode ver também:', ...doAdvogado.flatMap((c) => (c ? [`- ${c.rotulo}: ${minuscula(c.texto)}${onde(c)}.`] : []))] : []),
        abre && fecha ? 'Pode confirmar as datas e dizer o que a loja precisa fazer?' : 'Pode ver o contrato e dizer o que a loja precisa fazer?',
      ]);
    }
    case 'seguro': {
      const fim = dia('fim');
      const aviso = dia('aviso');
      const apolice = parte('seg', 'apolice');
      const qual = [parte('seg', 'nome'), apolice && `apólice ${apolice}`].filter(Boolean).join(', ');
      return pronto('corretor', [
        `Olá. O seguro ${daLoja(p.loja)}${qual ? ` (${qual})` : ''}${fim ? ` acaba em ${fim}` : ' precisa ser renovado'}.`,
        'Pode mandar a renovação e mais duas cotações com as mesmas coberturas?',
        aviso && `Se a seguradora for mudar alguma condição, me avise até ${aviso}.`,
      ]);
    }
    case 'servico': {
      if (!p.conferir.some((l) => l.chave === 'comprovante')) return null;
      const faltam = informacoesDoComprovante(p.campos).faltam.map((f) => f.oque);
      const feito = parte('dia', 'dia');
      return pronto('empresa', [
        `Olá. No comprovante do serviço${feito ? ` de ${dataNaTela(feito)}` : ''} ${naLoja(p.loja)}, ${faltam.length > 1 ? 'faltam' : 'falta'}: ${juntar(faltam)}.`,
        'Podem mandar a via completa?',
      ]);
    }
    case 'convencao': {
      const vig = campo('vig');
      return pronto('contabilidade', [
        'Olá. Segue a convenção coletiva que guardei.',
        vig && `Vigência: ${minuscula(vig.texto)}.`,
        `É essa que vale para a equipe ${daLoja(p.loja)}, e para quem entrega?`,
      ]);
    }
    default:
      return null;
  }
}
