'use client';

import { useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Carregando, LinhasDaFicha, useFocoNoTopo } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import { emFrase, type Topo } from '@/lib/manutencao';
import type { ConsertoNaTela, TelaDoConserto } from '@/lib/manutencao-nuvem';
import { DialogoAnotarConserto, DialogoDaDecisao, DialogoDesfazerAnotacao, DialogoPrecoDeUmNovo } from './dialogos-do-conserto';
import { useDaNuvem, type AoAbrir } from './pecas';

// O QUE A FICHA DO APARELHO GANHA NA NUVEM (protótipo `mockups/regem-manutencao-preventiva.html`, a ficha de "Aparelhos"): o que já quebrou, a conta
// "consertar ou trocar?", os orçamentos e o caso da luz. O Regem faz a conta e mostra; quem decide é a pessoa.

type Quadros =
  | { que: 'conserto'; d: TelaDoConserto; c: ConsertoNaTela | null }
  | { que: 'preco' | 'consertar' | 'trocar'; d: TelaDoConserto }
  | { que: 'desfazer'; d: TelaDoConserto; anotacaoId: string; oQue: string };

export function useFichaNaNuvem(id: string, vez: number) {
  const { l, carregar } = useDaNuvem(() => api.conserto(id), vez, 'Não consegui ler os consertos e os orçamentos agora.');
  const [quadro, setQuadro] = useState<Quadros | null>(null);
  const d = l.tipo === 'ok' && Array.isArray(l.v?.quebrou) ? l.v : null;
  useFocoNoTopo(d);
  return { l, d, carregar, quadro, setQuadro };
}
export type FichaNaNuvem = ReturnType<typeof useFichaNaNuvem>;

/** O alto da ficha: "Repete defeito" vence a garantia e o "sem novidade" da agenda, e perde para o aparelho parado. */
export const topoNaNuvem = (f: FichaNaNuvem): Topo | null => (f.d?.situacao === 'defeito' ? f.d.topo : null);

/** A garantia vem antes de qualquer conserto pago. */
export function GarantiaAntes({ f }: { f: FichaNaNuvem }) {
  const g = f.d?.garantia;
  // Com a garantia no fim, o alto da ficha já diz isto.
  if (!g || f.d?.situacao === 'garantia') return null;
  return (
    <Faixa tom="info" titulo={g.titulo}>
      {g.texto}
    </Faixa>
  );
}

export function PartesDaNuvem({ f, emUso, aoAbrir }: { f: FichaNaNuvem; emUso: boolean; aoAbrir: AoAbrir }) {
  const { l, d, carregar, setQuadro } = f;
  if (l.tipo === 'lendo') return <Carregando texto="Lendo os consertos e os orçamentos…" linhas={2} />;
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  if (!d) return null;
  return (
    <>
      {l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
      {d.conta && <AConta d={d} conta={d.conta} abrir={setQuadro} aoCadastrarONovo={() => aoAbrir({ que: 'aparelho-novo' })} />}
      <Secao titulo="O que já quebrou">
        {d.quebrou.length > 0 ? (
          <ol className="divide-y divide-border">
            {d.quebrou.map((c) => (
              <Quebrou key={c.chave} c={c} ve={d.veValores} aoAnotar={() => setQuadro({ que: 'conserto', d, c })} aoDesfazer={() => setQuadro({ que: 'desfazer', d, anotacaoId: c.anotacaoId!, oQue: `${c.titulo}, ${emFrase(c.quando)}` })} />
            ))}
          </ol>
        ) : (
          <p className="break-words text-sm">{d.vazio}</p>
        )}
        {d.semValores && <p className={`break-words text-sm ${texto2}`}>{d.semValores}</p>}
        {d.pode.anotar && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setQuadro({ que: 'conserto', d, c: null })}>
            Anotar um conserto
          </Button>
        )}
      </Secao>
      {(d.orcamentoId || d.pode.pedirOrcamento) && (
        <Secao titulo="Orçamentos do conserto">
          <p className="break-words text-sm">{d.orcamentoId ? 'Há um pedido de orçamento aberto para este aparelho.' : 'Peço a até três empresas e mostro as respostas lado a lado.'}</p>
          <Button
            type="button"
            variant="outline"
            className={BOTAO_DO_PE}
            onClick={() => aoAbrir(d.orcamentoId ? { que: 'orcamento', id: d.orcamentoId, nome: d.nome } : { que: 'pedir-orcamento', de: 'aparelho', id: d.id, nome: d.nome })}
          >
            {d.orcamentoId ? 'Ver os orçamentos' : 'Pedir orçamento'}
          </Button>
        </Secao>
      )}
      {(emUso || d.casoId) && (
        <Secao titulo="Queda de luz">
          <p className="break-words text-sm">
            {d.casoId ? 'O caso deste aparelho está em "Queimou com a luz".' : 'A luz caiu e ele não ligou de novo? A distribuidora tem prazo para vir olhar, e eu conto os dias.'}
          </p>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir(d.casoId ? { que: 'caso', id: d.casoId, nome: d.nome } : { que: 'caso-novo', id: d.id, nome: d.nome })}>
            {d.casoId ? 'Ver o caso' : 'Queimou com a luz'}
          </Button>
        </Secao>
      )}
    </>
  );
}

function AConta({ d, conta, abrir, aoCadastrarONovo }: { d: TelaDoConserto; conta: NonNullable<TelaDoConserto['conta']>; abrir: (q: Quadros) => void; aoCadastrarONovo: () => void }) {
  const { decisao } = conta;
  return (
    <Secao titulo={conta.pergunta || decisao ? 'Consertar ou trocar?' : 'Quanto ele já custou'}>
      <LinhasDaFicha linhas={conta.linhas} />
      {conta.velho && <p className="break-words text-sm font-semibold">{conta.velho}</p>}
      {decisao && <p className="break-words text-sm font-semibold">{decisao.texto}</p>}
      {(conta.pergunta || decisao) && <p className={`break-words text-sm ${texto2}`}>{conta.dica}</p>}
      <div className="flex flex-wrap gap-2">
        {conta.pergunta && d.pode.decidir && (
          <>
            <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir({ que: 'consertar', d })}>
              Vou consertar
            </Button>
            <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir({ que: 'trocar', d })}>
              Vou trocar
            </Button>
          </>
        )}
        {decisao?.decisao === 'trocar' && (
          <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={aoCadastrarONovo}>
            Cadastrar o novo pela foto
          </Button>
        )}
        {decisao && d.pode.decidir && (
          <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir({ que: 'desfazer', d, anotacaoId: decisao.id, oQue: decisao.texto.replace(/\.$/, '') })}>
            Desfazer a decisão
          </Button>
        )}
        {d.pode.valores && (
          <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir({ que: 'preco', d })}>
            {conta.faltaPreco ? 'Dizer quanto custa um novo' : 'Mudar o preço de um novo'}
          </Button>
        )}
      </div>
    </Secao>
  );
}

function Quebrou({ c, ve, aoAnotar, aoDesfazer }: { c: ConsertoNaTela; ve: boolean; aoAnotar: () => void; aoDesfazer: () => void }) {
  const qual = `${emFrase(c.titulo)}, ${emFrase(c.quando)}`;
  return (
    <li className="space-y-2 py-2 text-sm">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 basis-60">
          <b className="block break-words">{c.titulo}</b>
          <span className={`block break-words ${texto2}`}>
            {c.quando}. {c.quem}
          </span>
        </span>
        {ve && (c.valor ? <b className="whitespace-nowrap font-mono">{c.valor}</b> : <span className={texto2}>Sem o preço</span>)}
      </div>
      {(c.pode.anotar || c.pode.corrigir || c.pode.desfazer) && (
        <div className="flex flex-wrap gap-2">
          {c.pode.anotar && (
            <Button type="button" size="sm" variant="outline" aria-label={`Dizer a peça${ve ? ' e o preço' : ''}: ${qual}`} onClick={aoAnotar}>
              {ve ? 'Dizer a peça e o preço' : 'Dizer a peça'}
            </Button>
          )}
          {c.pode.corrigir && (
            <Button type="button" size="sm" variant="outline" aria-label={`Corrigir: ${qual}`} onClick={aoAnotar}>
              Corrigir
            </Button>
          )}
          {c.pode.desfazer && (
            <Button type="button" size="sm" variant="outline" aria-label={`Desfazer: ${qual}`} onClick={aoDesfazer}>
              Desfazer
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** Os diálogos desta parte, por cima da gaveta. */
export function QuadrosDaNuvem({ f, aoMudar }: { f: FichaNaNuvem; aoMudar: () => void }) {
  const { quadro, setQuadro } = f;
  if (!quadro) return null;
  const comum = { d: quadro.d, aoMudar, aoFechar: () => setQuadro(null) };
  switch (quadro.que) {
    case 'conserto':
      return <DialogoAnotarConserto {...comum} c={quadro.c} />;
    case 'preco':
      return <DialogoPrecoDeUmNovo {...comum} />;
    case 'desfazer':
      return <DialogoDesfazerAnotacao {...comum} anotacaoId={quadro.anotacaoId} oQue={quadro.oQue} />;
    default:
      return <DialogoDaDecisao {...comum} qual={quadro.que} />;
  }
}
