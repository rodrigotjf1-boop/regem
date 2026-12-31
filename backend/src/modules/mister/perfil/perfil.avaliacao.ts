import { ditoNaFerramenta } from '../../cardapio/robo-pedido';
import type { NivelDoMister } from '../mister-agente.regras';
import type { ResultadoDaFerramenta } from '../mister-ferramentas.service';
import { FALAS_DO_PERFIL, lerDaIa, SIGA_DO_PERFIL } from './perfil.conversa';
import { linhaNaConversa, linhasDoPerfil, type LinhaDoPerfil } from './perfil.regras';

// O QUE ELE APRENDEU DA PESSOA NA LOJA DE TESTE DA AVALIAÇÃO (fase PV2b): duas linhas ditas por quem pergunta (só no caso que as pede) e o que `lembrar`
// devolve quando a frase tem assunto. Nada se grava, e a conferência é a mesma da de verdade.

const DITAS: Pick<LinhaDoPerfil, 'assunto' | 'ordem'>[] = [
  { assunto: 'Compras', ordem: 'Mandar a lista na sexta de manhã' },
  { assunto: 'Marketing', ordem: 'Só no domingo à noite' },
];
const recusa = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
const ok = (dados: Record<string, unknown>): ResultadoDaFerramenta => ({ ok: true, dados });

export interface QuemPergunta {
  nivel: NivelDoMister;
  disse?: true;
}
/** As linhas no bloco "Esta conversa" da loja de teste. */
export const perfilNaConversaDaAvaliacao = (p: QuemPergunta, nome: string): string[] => linhasDoPerfil(p.disse ? DITAS : [], nome);

/** `lembrar` com assunto, a resposta à pergunta dele ou o "desfaz". Nulo: é da memória da conversa. */
export function lembrarNaAvaliacao(en: Record<string, unknown>, p: QuemPergunta): ResultadoDaFerramenta | null {
  const [acao, assunto, trecho] = [String(en.acao ?? ''), ditoNaFerramenta(en.assunto), ditoNaFerramenta(en.trecho)];
  if (acao === 'desfazer') return recusa(FALAS_DO_PERFIL.nadaADesfazer);
  if (acao === 'e_isso' || acao === 'nao_e') return recusa(FALAS_DO_PERFIL.semPergunta);
  if (en.sobre === 'empresa') return null;
  const linha = (p.disse ? DITAS : []).find((l) => l.assunto === assunto || (trecho !== '' && linhaNaConversa(l).toLowerCase().includes(trecho.toLowerCase())));
  if (acao === 'esquecer') return linha ? ok({ esquecido: true, deixouDeValer: linhaNaConversa(linha), siga: SIGA_DO_PERFIL.esquecido }) : null;
  if (acao !== 'anotar' && !(acao === 'trocar' && linha)) return null;
  if (acao === 'anotar' && !assunto) return null;
  const dita = lerDaIa(en, assunto || linha!.assunto, p.nivel);
  if ('erro' in dita) return recusa(dita.erro);
  return acao === 'anotar'
    ? ok({ anotado: true, vale: linhaNaConversa(dita), siga: SIGA_DO_PERFIL.anotado })
    : ok({ trocado: true, vale: linhaNaConversa(dita), antes: linha!.ordem, siga: SIGA_DO_PERFIL.trocado });
}
