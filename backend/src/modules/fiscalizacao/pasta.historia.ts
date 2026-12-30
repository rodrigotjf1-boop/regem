import { junta, quandoFoi, quemFez } from '../dados-da-loja/dados.frases';
import type { PapelMandado } from '../pacote-contador/pacote-avulso.service';
import { plural, type Tom } from './fiscalizacao.frases';
import type { LinhaDaHistoria } from './fiscalizacao.historia';
import { dizerCampos } from './pasta.cliente';
import type { Chave } from './pasta.fatos';
import { NOME_DO_PAPEL } from './pasta.itens';
import type { EventoDaPasta, PassoDaPasta } from './pasta.linha';
import { dizerPeriodo } from './pasta.regras';

// A HISTÓRIA DA PASTA (QF3): quem tirou, pôs, liberou, mandou e baixou. O banco guarda escolha fechada, número e dia; a frase nasce aqui. A liberação do dado de
// cliente aparece sempre, com quem liberou (QF-10).

/** Estes entram também em "O que aconteceu", na gaveta do papel. Os outros são só da tela da pasta. */
export const NA_GAVETA: ReadonlySet<PassoDaPasta> = new Set<PassoDaPasta>(['liberou', 'mandou', 'baixou']);

/** "Licenças e comprovantes", ou "um dos papéis de Licenças e comprovantes" quando a linha é uma só delas. */
function nomeDaLinha(chave: unknown): string {
  const [papel, id] = String(chave ?? '').split(':');
  const nome = NOME_DO_PAPEL[papel as Chave] ?? 'um papel';
  return id ? `uma linha de "${nome}"` : nome;
}

export function dizerPasso(e: Pick<EventoDaPasta, 'tipo' | 'detalhe'>, quem: string, hoje: string): string {
  const d = e.detalhe;
  switch (e.tipo) {
    case 'tirou': return `${quem} tirou da pasta: ${nomeDaLinha(d.chave)}`;
    case 'pos': return `${quem} pôs na pasta: ${nomeDaLinha(d.chave)}`;
    case 'pediu_tirar': return d.desistiu ? `${quem} desistiu da pergunta sobre uma compra` : `${quem} perguntou se dá para tirar uma compra da conta. Ela continua, e a pergunta vai com a pasta`;
    case 'dias': return d.de ? `${quem} mudou os dias da pasta: ${dizerPeriodo({ de: String(d.de), ate: String(d.ate) }, hoje)}` : `${quem} voltou aos dias que o papel pede`;
    case 'texto': return d.voltou ? `${quem} voltou ao texto do Regem` : `${quem} mudou o texto da pasta`;
    case 'liberou': return `${quem} liberou dado de cliente só para este papel: ${junta(dizerCampos((d.campos ?? []) as string[]))}`;
    case 'mandou': {
      const oQue = d.soONovo ? (Number(d.papeis) ? `só o que é novo na pasta, ${plural(Number(d.papeis), 'papel', 'papéis')}` : 'só o que mudou no texto e no que falta') : `a pasta, com ${plural(Number(d.papeis), 'papel', 'papéis')}`;
      return `${quem} mandou ${oQue}, para ${String(d.nomes ?? '')}`;
    }
    case 'baixou': return d.chave ? `${quem} abriu na pasta: ${nomeDaLinha(d.chave)}` : `${quem} baixou a pasta`;
  }
}

// ── o link de quem recebeu ──────────────────────────────────────────────

export interface LinkNaTela { id: string; nome: string; tom: Tom; rotulo: string; texto: string }
/** Até onde o link chegou. "Mandado" só com a entrega registrada (V142). */
export function dizerOLink(l: PapelMandado, o: { fuso: string | null; hoje: string }): LinkNaTela {
  const em = (iso: string | null): string => quandoFoi(new Date(iso as string), o.fuso, o.hoje);
  const diz = (tom: Tom, rotulo: string, texto: string): LinkNaTela => ({ id: l.id, nome: l.nome, tom, rotulo, texto });
  if (l.situacao === 'nao_saiu') return diz('crit', 'Não saiu', l.frase ?? 'O e-mail não saiu.');
  if (l.situacao === 'saindo') return diz('warn', 'Saindo', l.frase ?? 'O e-mail ainda não saiu.');
  if (l.pediuOutroEm) return diz('warn', 'Pediu outro link', `Em ${em(l.pediuOutroEm)}. Mande a pasta de novo.`);
  if (l.recebeuEm) return diz('ok', 'Confirmou', `Em ${em(l.recebeuEm)}.`);
  if (l.parado === 'erros') return diz('crit', 'O link parou', 'O código foi errado vezes demais. Mande a pasta de novo.');
  if (l.abriuEm) return diz('ok', 'Abriu', `Em ${em(l.abriuEm)}.`);
  if (!l.vale) return diz('warn', 'Não abre mais', 'Ninguém abriu a tempo. Mande a pasta de novo.');
  return diz('info', 'Mandado', `${l.mandadoEm ? `Em ${em(l.mandadoEm)}. ` : ''}Ainda não abriu.`);
}

/** A história inteira da pasta, da mais antiga à mais nova. */
export function contarAPasta(l: readonly EventoDaPasta[], o: { eu: string; fuso: string | null; hoje: string }): LinhaDaHistoria[] {
  return l.map((e) => ({ quando: quandoFoi(e.em, o.fuso, o.hoje), texto: dizerPasso(e, quemFez(e.porId, e.porNome, o.eu), o.hoje) }));
}
