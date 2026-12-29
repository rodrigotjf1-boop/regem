import { exigirAberta } from './recusas';
import { emReais } from '../quanto-pedir.textos';
import type { Entrega } from '../quanto-pedir';
import type { Mensagem } from '../envio/mensagens';
import { respostaQueVale } from './diferenca';
import { assuntoDaCobranca, textoDaCobranca, vaiJunto, type ParaCobrar } from './diferenca.textos';
import type { OutroRascunho } from './diferencas.banco';
import { oQueHouve, type Vista } from './diferencas.telas';
import { assuntoDaHora, assuntoDaLicenca, assuntoDoContato, textoDaHora, textoDaLicenca, textoDoContatoMudado } from './fornecedor.textos';

// A COBRANÇA E OS RECADOS, na forma que o caminho de envio da F2 conhece: o mesmo diálogo, o mesmo "enviar" e o número, a mesma reserva e o mesmo
// desfecho do pedido. Só monta; quem lê o banco é `diferencas.service.ts`.

/** Os valores escritos num texto, em centavos e em ordem: "R$ 1.348,00" e "R$ 1348" são o mesmo. */
function valoresNoTexto(t: string): number[] {
  return (t.match(/R\$\s*\d[\d.]*(?:,\d{1,2})?/gi) ?? [])
    .map((v) => Math.round(Number(v.replace(/[^\d,]/g, '').replace(',', '.')) * 100))
    .sort((a, b) => a - b);
}
/** A pessoa muda a mensagem, menos os valores: eles saem da conferência, e o que o fornecedor lê é o que a loja espera receber. */
export function conferirTextoDaCobranca(certo: string, escrito: string): string | null {
  const [de, para] = [valoresNoTexto(certo), valoresNoTexto(escrito)];
  if (de.length === para.length && de.every((v, i) => v === para[i])) return null;
  const faltam = de.filter((v) => !para.includes(v));
  return faltam.length
    ? `Deixe ${emReais(faltam[faltam.length - 1])} no texto: o valor sai da conferência, e muda na diferença, não aqui.`
    : 'Os valores do texto não são os da conferência. Deixe só os que já estavam nele.';
}

export type DaCobranca = ParaCobrar & { fotoRef: string | null };
/** O que a cobrança leva desta diferença. O que ele prometeu só se lembra quando a entrega veio sem o crédito. */
export function daCobranca(v: Vista): DaCobranca {
  const naoVeio = v.situacao === 'nao_veio';
  return {
    ...oQueHouve(v), dia: v.dia, notaRef: v.notaRef, produto: v.produto, valorCentavos: v.valorCentavos ?? 0, temFoto: !!v.fotoRef, fotoRef: v.fotoRef,
    prometeu: naoVeio && respostaQueVale(v) ? (v.resposta?.texto ?? null) : null, entregouDepois: naoVeio ? v.entregouDepois : null,
  };
}

const semDinheiroEMarca = { valorCentavos: null, semPreco: [], marcas: new Map<string, string>(), semMarca: [] } as const;

export function mensagemDaCobranca(r: OutroRascunho, delas: readonly DaCobranca[], de: string): Mensagem {
  exigirAberta(r.situacao, delas.length);
  const texto = textoDaCobranca({ empresa: de, loja: '', contato: r.fornecedor.contato, diferencas: delas });
  return {
    ...semDinheiroEMarca,
    semPreco: [], semMarca: [],
    tipo: 'cobranca',
    rascunhoId: r.id,
    numero: r.numero,
    versao: r.versao,
    fornecedor: { id: r.fornecedor.id, nome: r.fornecedor.nome },
    assunto: assuntoDaCobranca(de, ''),
    texto,
    arquivo: `acerto-de-entrega-${r.numero}.pdf`,
    variaveis: [r.fornecedor.contato || r.fornecedor.nome, de, `acerto da entrega nº ${r.numero}`],
    credito: { valorCentavos: delas.reduce((s, d) => s + d.valorCentavos, 0), vaiJunto: vaiJunto(delas) },
    fotos: delas.flatMap((d) => (d.fotoRef ? [{ ref: d.fotoRef, titulo: d.produto }] : [])),
    conferir: (escrito) => conferirTextoDaCobranca(texto, escrito),
  };
}

/** O recado: a licença, outra hora de entrega ou o aviso ao contato antigo. O texto é da pessoa: nada nele é conferido. */
export function mensagemDoRecado(r: OutroRascunho, de: string): Mensagem {
  exigirAberta(r.situacao, 1);
  const quem = { empresa: de, loja: '', contato: r.fornecedor.contato };
  const d = r.dados as { venceEm?: string | null; venceu?: boolean; pede?: string; combinado?: Entrega };
  const partes =
    r.recado === 'hora'
      ? { assunto: assuntoDaHora(de, ''), texto: textoDaHora(quem, { combinado: d.combinado as Entrega, pede: d.pede as string }), oQue: 'o pedido de outra hora de entrega' }
      : r.recado === 'contato'
        ? { assunto: assuntoDoContato(de, ''), texto: textoDoContatoMudado({ ...quem, contato: null }, r.fornecedor.nome), oQue: 'o aviso da mudança de contato' }
        : { assunto: assuntoDaLicenca(de, ''), texto: textoDaLicenca(quem, { venceEm: d.venceEm ?? null, venceu: d.venceu }), oQue: 'o pedido da licença sanitária' };
  return {
    ...semDinheiroEMarca,
    semPreco: [], semMarca: [],
    tipo: 'licenca',
    rascunhoId: r.id,
    numero: r.numero,
    versao: r.versao,
    fornecedor: { id: r.fornecedor.id, nome: r.fornecedor.nome },
    assunto: partes.assunto,
    texto: partes.texto,
    arquivo: `recado-${r.numero}.pdf`,
    // O aviso vai ao contato antigo, e o nome do cadastro já é o do novo.
    variaveis: [(r.recado === 'contato' ? null : r.fornecedor.contato) || r.fornecedor.nome, de, partes.oQue],
    conferir: () => null,
  };
}
