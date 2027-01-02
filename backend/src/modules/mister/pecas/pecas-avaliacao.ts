import { perfilPadrao } from '../../../auth/permissoes';
import type { LidoPeloMister, ProntoPeloMister, SemPronto } from '../../../common/pelo-mister';
import type { NivelDoMister } from '../mister-agente.regras';
import type { ResultadoDaFerramenta } from '../mister-ferramentas.service';
import { comMotivo } from '../mister-motivo';
import { cameraNaAvaliacao, propostaDaCameraNaAvaliacao } from './camera-avaliacao';
import { entregadorNaAvaliacao, propostaDoEntregadorNaAvaliacao } from './entregador-avaliacao';
import { iaNaAvaliacao, propostaDaIaNaAvaliacao } from './ia-avaliacao';
import { lixoNaAvaliacao, propostaDoLixoNaAvaliacao } from './lixo-avaliacao';
import {
  cabeNaMensagem, lugarDaAcao, lugarDaConsulta, motivoDaPeca, pecaDaAcao, pecaDaFerramenta, podeNaPeca, PECAS, preparadaNaPeca, semAcessoNaPeca, TEXTOS_DAS_PECAS, type AcaoDasPecas, type FerramentaDaPeca, type IdDaPeca,
} from './pecas';
import { preparoNaAvaliacao, propostaDoPreparoNaAvaliacao } from './preparo-avaliacao';
import { propostaDaSugestaoNaAvaliacao, sugestoesNaAvaliacao } from './sugestoes-avaliacao';

// AS PEÇAS NA AVALIAÇÃO DO MISTER — a loja de teste de cada uma, com as MESMAS recusas e a mesma mensagem da conversa (ERR-639).

type Quem = { nivel: NivelDoMister; verValores: boolean };
type DeTeste = { ler: (en: Record<string, unknown>, q: Quem) => LidoPeloMister | SemPronto; propor: (acao: string, en: Record<string, unknown>, q: Quem) => ProntoPeloMister | SemPronto };
const DE_TESTE: Record<IdDaPeca, DeTeste> = {
  preparo: { ler: preparoNaAvaliacao, propor: propostaDoPreparoNaAvaliacao },
  camera: { ler: cameraNaAvaliacao, propor: propostaDaCameraNaAvaliacao },
  ia: { ler: iaNaAvaliacao, propor: propostaDaIaNaAvaliacao },
  entregador: { ler: entregadorNaAvaliacao, propor: propostaDoEntregadorNaAvaliacao },
  lixo: { ler: lixoNaAvaliacao, propor: propostaDoLixoNaAvaliacao },
  sugestoes: { ler: sugestoesNaAvaliacao, propor: propostaDaSugestaoNaAvaliacao },
};

export function pecaNaAvaliacao(f: FerramentaDaPeca, en: Record<string, unknown>, q: Quem): ResultadoDaFerramenta {
  const id = pecaDaFerramenta(f);
  const r = DE_TESTE[id].ler(en, q);
  if (!('erro' in r)) return { ok: true, dados: r.dados };
  const motivo = motivoDaPeca(r, PECAS[id], lugarDaConsulta(id, en));
  return motivo ? comMotivo(r.erro, motivo) : { ok: false, dados: { erro: r.erro } };
}

/** O que a mensagem com os botões mostraria, ou a recusa com o motivo. */
export function propostaDaPecaNaAvaliacao(acao: AcaoDasPecas, en: Record<string, unknown>, q: Quem): { resumo: string } | { erro: string } {
  if (!podeNaPeca({ nivel: q.nivel, permissoes: q.nivel === 'presidente' ? null : perfilPadrao(q.nivel).permissoes }, acao)) return { erro: semAcessoNaPeca(acao).erro };
  const r = DE_TESTE[pecaDaAcao(acao)].propor(acao, en, q);
  if ('erro' in r) return { erro: r.erro };
  const { resumo } = preparadaNaPeca(acao, r);
  return cabeNaMensagem(acao, resumo) ? { resumo } : { erro: TEXTOS_DAS_PECAS.comprido(lugarDaAcao(acao).onde) };
}
