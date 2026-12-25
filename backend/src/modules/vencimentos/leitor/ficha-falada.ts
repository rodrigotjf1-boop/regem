import { dataNaTela } from '../vencimentos.regras';
import { ehPergunta } from './conferidas';
import type { DataDoPapel } from './contas';
import type { CampoLido, Pergunta } from './ficha';
import type { ParaConferir } from './para-conferir';

// LEITOR DE DOCUMENTOS (LD3) — O PAPEL COMO A CONVERSA RECEBE: o que está escrito e onde, o que não deu para ler, as datas com a conta e
// o que ainda pede conferência. A MESMA forma para o papel que acabou de chegar e para o guardado (LD-11). Puro.

/** "Cláusula 17, página 12": na conversa vão os dois, que é como se acha o trecho no papel e como se cita ao advogado. */
export const lugarFalado = (c: Pick<CampoLido, 'pagina' | 'clausula'>): string | null => {
  const pagina = c.pagina ? `página ${c.pagina}` : '';
  if (!c.clausula) return c.pagina ? `Página ${c.pagina}` : null;
  return [`Cláusula ${c.clausula}`, pagina].filter(Boolean).join(', ');
};

export const semRespostaFalada = (perguntas: readonly Pick<Pergunta, 'rotulo' | 'texto'>[]) => perguntas.map((p) => ({ rotulo: p.rotulo, texto: p.texto }));

export const datasFaladas = (datas: readonly Pick<DataDoPapel, 'nome' | 'dia' | 'conta' | 'diaSeguro'>[]) =>
  datas.map((d) => ({ nome: d.nome, dia: dataNaTela(d.dia), conta: d.conta, ultimoDiaSeguro: d.diaSeguro ? dataNaTela(d.diaSeguro) : null }));

/** A pergunta sem resposta fica de fora: ela já vai em "semResposta". */
export const conferirFalado = (linhas: readonly Pick<ParaConferir, 'chave' | 'titulo' | 'texto' | 'advogado'>[]) =>
  linhas.filter((l) => !ehPergunta(l.chave)).map((l) => ({ titulo: l.titulo, texto: l.texto, paraOAdvogado: l.advogado }));
