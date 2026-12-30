'use client';

import { juntar, LIMITES, type GrupoNaTela, type ListaDaEquipe, type PedeVoce } from '@/lib/saude-trabalho';
import { Quadro, SeloDoPrazo } from '@/components/prazos-pessoas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dica } from './pecas';

// OS DOIS QUADROS DO ALTO DA EQUIPE: o que pede você, na ordem do servidor (o acidente e depois o exame antes vêm primeiro), e o que cada
// função pede, com de onde vem o prazo. Nenhum dos dois muda com o filtro da lista.

const ROTULO: Record<PedeVoce['fazer'], string> = { ver: 'Ver', saida: 'Ver', acidente: 'Ver', marcar: 'Marcar', grupos: 'Dizer o grupo' };
/** Quem só lê abre a gaveta ou o caso, e não manda nem muda nada. */
const SO_ABRE = new Set<PedeVoce['fazer']>(['ver', 'saida', 'acidente']);
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

export function OQuePedeVoce({ d, aoTocar }: { d: Pick<ListaDaEquipe, 'pede' | 'podeGravar'>; aoTocar: (p: PedeVoce) => void }) {
  return (
    <Quadro titulo="O que pede você">
      {d.pede.length === 0 ? (
        <p className={`text-sm ${texto2}`}>Nada pede você agora.</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {d.pede.map((p) => (
            <li key={p.chave} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 basis-52">
                <b className="block break-words">{p.titulo}</b>
                <span className={`block break-words ${texto2}`}>
                  {p.texto}
                  {p.fazer === 'marcar' && p.pessoas.length > LIMITES.pessoasNaMensagem && `. Vão ${LIMITES.pessoasNaMensagem} por mensagem, os primeiros a vencer`}
                </span>
              </div>
              {(d.podeGravar || SO_ABRE.has(p.fazer)) && (
                <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" aria-label={`${ROTULO[p.fazer]}: ${p.titulo}`} onClick={() => aoTocar(p)}>
                  {ROTULO[p.fazer]}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Quadro>
  );
}

export function OQueCadaFuncaoPede({ grupos, aoMudar, aoDizer }: { grupos: readonly GrupoNaTela[]; aoMudar?: (g: GrupoNaTela) => void; aoDizer?: () => void }) {
  return (
    <Quadro titulo="O que cada função pede">
      <ul className="divide-y divide-border text-sm">
        {grupos.map((g) => (
          <li key={g.grupo} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0" data-grupo={g.grupo}>
            <div className="min-w-0 flex-1 basis-52">
              <b className="block break-words">{g.nome}</b>
              <span className={`block break-words ${texto2}`}>
                {g.equipamento.length ? `${juntar(g.equipamento)}. ` : 'Nenhum equipamento. '}
                {g.maquinas.length > 0 && `Treino antes de usar: ${minuscula(juntar(g.maquinas))}.`}
              </span>
              <span className={`block break-words text-xs ${texto2}`}>Prazo: {minuscula(g.deOnde)}.</span>
              <span className={`block break-words text-xs ${texto2}`}>{g.funcoes.length ? `Funções: ${g.funcoes.join(', ')}.` : 'Nenhuma função da loja neste grupo.'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SeloDoPrazo tom="neu">{g.selo}</SeloDoPrazo>
              {aoMudar && (
                <Button type="button" size="sm" variant="outline" aria-label={`Mudar: ${g.nome}`} onClick={() => aoMudar(g)}>
                  Mudar
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Dica>Quem corta ou mói carne tem mais: a luva de aço e o treino do moedor.</Dica>
      {aoDizer && (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" onClick={aoDizer}>
          Dizer o grupo de cada função
        </Button>
      )}
    </Quadro>
  );
}
