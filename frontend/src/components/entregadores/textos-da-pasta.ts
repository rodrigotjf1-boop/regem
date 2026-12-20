import { aQuem, deQuem } from '@/components/conta-do-dia/situacao';
import type { SexoDaPessoa } from '@/lib/api-conta-do-dia';
import type { DocumentoDoMotofrete, ItemDaPasta, PastaDoMotofrete, VinculoDoEntregador } from '@/lib/api-entregadores';
import { NO_ITEM, diaInteiro, primeiroNome } from './textos';

// A PASTA DO MOTOFRETE EM PALAVRAS (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Entregadores"): o nome de cada
// item, a validade no selo e as faixas do que vence, venceu ou falta. A situação de cada item vem do servidor (V74); aqui só se
// escreve o que ela quer dizer. O fim da frase segue o ajuste "Documento vencido ou faltando" da loja.

export const TITULO_DO_ITEM: Record<ItemDaPasta, { titulo: string; apoio?: string; conferir: string }> = {
  idade: { titulo: '21 anos ou mais', conferir: 'Confira a data de nascimento num documento com foto.' },
  cnh: {
    titulo: 'CNH (a carteira de motorista) da moto há 2 anos ou mais',
    conferir: 'Confira a categoria da moto, a data da habilitação (2 anos ou mais) e a validade escrita na CNH.',
  },
  curso: { titulo: 'Curso especializado', conferir: 'Confira o certificado do curso de motofrete. Se ele tiver validade, informe.' },
  colete: { titulo: 'Colete com faixas refletivas', conferir: 'Confira o colete que a pessoa usa na entrega.' },
  moto: {
    titulo: 'A moto: autorização do órgão estadual de trânsito, placa de aluguel, protetor de motor e aparador de linha',
    conferir: 'Confira a autorização, a placa de aluguel, o protetor de motor e o aparador de linha. Se a autorização tiver validade, informe.',
  },
  inspecao: { titulo: 'Inspeção da moto', apoio: 'a cada 6 meses', conferir: 'A inspeção é a cada 6 meses. Informe até quando a de agora vale.' },
};
export const tituloDoItem = (d: Pick<DocumentoDoMotofrete, 'item' | 'nome'>): string => TITULO_DO_ITEM[d.item]?.titulo ?? d.nome;

/** A validade que o item pede: obrigatória na CNH e na inspeção (a mesma régua do servidor), opcional nos outros, nenhuma na idade. */
export const validadeDoItem = (item: ItemDaPasta): 'obrigatoria' | 'opcional' | 'nenhuma' =>
  item === 'cnh' || item === 'inspecao' ? 'obrigatoria' : item === 'idade' ? 'nenhuma' : 'opcional';

/** O que falta dizer no item com validade obrigatória (a mesma frase da recusa do servidor). */
export const semAValidade = (item: ItemDaPasta): string => (item === 'inspecao' ? 'Informe até quando a inspeção vale.' : 'Informe até quando a CNH vale.');

/** O selo da validade: "válida até 14/03/2030", "em dia até 10/06/2027", "vence em…", "venceu em…", "falta". */
export function seloDaValidade(d: DocumentoDoMotofrete): string {
  if (d.situacao === 'falta') return 'falta';
  if (!d.venceEm) return '';
  const dia = diaInteiro(d.venceEm);
  if (d.situacao === 'vencido') return `venceu em ${dia}`;
  if (d.situacao === 'vencendo') return `vence em ${dia}`;
  return `${d.item === 'cnh' ? 'válida' : 'em dia'} até ${dia}`;
}

export type DonoDaPasta = { nome: string; sexo?: SexoDaPessoa; vinculo: VinculoDoEntregador; ehSubstituto: boolean };

/** O que o Regem faz com o documento vencido ou que falta, pelo ajuste da loja: na convocação do intermitente e na oferta ao MEI. */
function oQueORegemFaz(dono: DonoDaPasta, travam: boolean, ateQuando: string): string {
  if (dono.vinculo === 'intermitente')
    return travam ? `O Regem trava a convocação ${ateQuando}.` : 'O Regem só avisa na convocação: quem decide é a loja.';
  if (dono.vinculo === 'mei') {
    const oque = dono.ehSubstituto ? 'a entrega pelo substituto' : 'a oferta de pedido';
    return travam ? `O Regem trava ${oque} ${ateQuando}.` : `O Regem só avisa: ${oque} continua liberada.`;
  }
  return '';
}

const DA_MOTO: ItemDaPasta[] = ['moto', 'inspecao'];
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Por que aquilo está fora da regra, com a lei do protótipo: a da moto (CTB) ou a de quem conduz (Lei 12.009). */
function foraDaRegra(dono: DonoDaPasta, itens: ItemDaPasta[]): string {
  if (itens.every((i) => DA_MOTO.includes(i)))
    return 'A moto está fora da regra (Código de Trânsito, art. 139-A). Aceitar moto fora da regra é infração (Lei 12.009, art. 7º).';
  const pessoa = dono.ehSubstituto ? 'o substituto' : 'quem entrega';
  return `Sem ${itens.length === 1 ? 'isso' : 'eles'}, ${pessoa} está fora da regra (Lei 12.009, art. 2º); aceitar condutor fora da regra é infração (art. 7º), e a loja responde junto pelos danos (art. 6º).`;
}

export type FaixaDaPasta = { tom: 'aviso' | 'critico'; titulo: string; texto: string };
/** As faixas em cima da pasta: uma para cada documento vencido ou vencendo e uma só para tudo o que falta. */
export function faixasDaPasta(p: PastaDoMotofrete, dono: DonoDaPasta, travam: boolean): FaixaDaPasta[] {
  if (p.situacao === 'nao_se_aplica') return [];
  const faixas: FaixaDaPasta[] = p.itens
    .filter((i) => i.situacao === 'vencido' && i.venceEm)
    .map((i) => ({
      tom: 'critico' as const,
      titulo: `${maiuscula(NO_ITEM[i.item].nome)} ${i.item === 'moto' ? 'venceram' : 'venceu'} em ${diaInteiro(i.venceEm as string)}`,
      texto: [foraDaRegra(dono, [i.item]), oQueORegemFaz(dono, travam, `até ${NO_ITEM[i.item].novo}`)].filter(Boolean).join(' '),
    }));
  const faltam = p.itens.filter((i) => i.situacao === 'falta').map((i) => i.item);
  if (faltam.length)
    faixas.push({
      tom: 'critico',
      titulo: faltam.length === 1 ? `Falta ${NO_ITEM[faltam[0]].nome}` : `Faltam ${faltam.length} itens na pasta`,
      texto: [foraDaRegra(dono, faltam), oQueORegemFaz(dono, travam, 'até a pasta ficar completa')].filter(Boolean).join(' '),
    });
  for (const i of p.itens.filter((x) => x.situacao === 'vencendo' && x.venceEm))
    faixas.push({
      tom: 'aviso',
      titulo: `${maiuscula(NO_ITEM[i.item].nome)} ${i.item === 'moto' ? 'vencem' : 'vence'} em ${diaInteiro(i.venceEm as string)}`,
      texto: `Peça ${aQuem(primeiroNome(dono.nome), dono.sexo ?? null)} ${NO_ITEM[i.item].novo} antes da data.`,
    });
  return faixas;
}

/** "do Diego" / "da Ana" / "de Elias". */
export const pastaDeQuem = (dono: Pick<DonoDaPasta, 'nome' | 'sexo'>): string => deQuem(primeiroNome(dono.nome), dono.sexo ?? null);
