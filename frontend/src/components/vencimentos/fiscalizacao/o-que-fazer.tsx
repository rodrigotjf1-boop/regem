'use client';

import { cn } from '@/lib/utils';
import type { Orgao } from '@/lib/fiscalizacao';
import { MOMENTOS, NAO_FACA, oFiscal, oQueFazer, quantosProntos, type Fazer, type Momento, type MostrarNaTela, type VisitaNaTela } from '@/lib/visita-do-fiscal';
import { Button, buttonVariants } from '@/components/ui/button';
import { Linhas, Quadrinho } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { BotaoDeFotografar, type FotosDaVisita } from './fotos-da-visita';
import { AsFotos } from './pecas';

// O QUE FAZER E O QUE NÃO FAZER em cada momento da visita (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O fiscal está aqui"), e o que já ficou anotado dela. Os
// textos estão na tela mesmo sem resposta do servidor; sem a visita anotada, só os botões esperam.

export type JanelaDaVisita = 'quem' | 'pergunta' | 'corrigir' | 'outro' | 'engano' | 'sem_papel' | 'advogado';

/** Os três momentos ficam sempre à vista: ninguém desliza a tela com o fiscal ao lado. */
export function OsMomentos({ valor, aoMudar }: { valor: Momento; aoMudar: (m: Momento) => void }) {
  return (
    <div role="group" aria-label="Momento da visita" className="grid max-w-xl grid-cols-3 gap-2">
      {MOMENTOS.map((m) => (
        <Button
          key={m.v}
          type="button"
          variant={valor === m.v ? 'default' : 'outline'}
          aria-pressed={valor === m.v}
          className="h-auto min-h-11 min-w-0 whitespace-normal px-2 leading-tight"
          onClick={() => aoMudar(m.v)}
        >
          {m.rotulo}
        </Button>
      ))}
    </div>
  );
}

export function Agora({ momento, orgao, lembrarFotos, v, papeis, mede, fotos, aoAbrir, aoFotografarOPapel }: {
  momento: Momento;
  orgao: Orgao;
  lembrarFotos: boolean;
  /** Nula: a visita ainda não foi anotada, ou a tela ainda não a leu. */
  v: VisitaNaTela | null;
  papeis: Pick<MostrarNaTela, 'prontos' | 'total'> | null;
  /** Esta loja anota as medidas da cozinha no Regem. */
  mede: boolean;
  fotos: FotosDaVisita;
  aoAbrir: (j: JanelaDaVisita) => void;
  aoFotografarOPapel: () => void;
}) {
  const botao = (texto: string, aoTocar: () => void, principal = false) => (
    <Button key={texto} type="button" size="sm" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={!v} onClick={aoTocar}>
      {texto}
    </Button>
  );
  const lado = (f: Fazer): React.ReactNode => {
    switch (f.id) {
      case 'nome':
        return botao(v?.fiscal ? 'Corrigir' : 'Anotar', () => aoAbrir('quem'), !v?.fiscal);
      case 'foto':
        return <BotaoDeFotografar fotos={fotos} parado={!v} />;
      case 'medir':
        return (
          mede && (
            <a href="/docs?aba=cozinha" target="_blank" rel="noopener" aria-label="Medir: abre a cozinha em outra aba" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), BOTAO_DO_PE)}>
              Medir
            </a>
          )
        );
      case 'pergunta':
        return botao('Anotar', () => aoAbrir('pergunta'));
      case 'papel':
        return (
          <span className="flex min-w-0 flex-wrap gap-2">
            {botao('Sim, fotografar', aoFotografarOPapel, true)}
            {botao('Não deixou', () => aoAbrir('sem_papel'))}
          </span>
        );
      default:
        return null;
    }
  };
  const texto = (f: Fazer): string => (f.id === 'nome' && v?.fiscal ? oFiscal(v.fiscal) : f.id === 'papeis' && papeis ? quantosProntos(papeis) : f.texto);
  return (
    <Quadrinho id="fiscal-visita-agora" titulo="Agora" vazio={null}>
      <Linhas itens={oQueFazer(momento, orgao, lembrarFotos).map((f) => ({ chave: f.id, titulo: f.titulo, texto: texto(f), lado: lado(f) }))} />
    </Quadrinho>
  );
}

export const NaoFaca = () => (
  <Quadrinho id="fiscal-visita-nao" titulo="Não faça" vazio={null}>
    <ul className="list-disc space-y-1.5 rounded-lg border border-border bg-card py-3 pl-8 pr-3 text-sm">
      {NAO_FACA.map((t) => (
        <li key={t} className="break-words">
          {t}
        </li>
      ))}
    </ul>
  </Quadrinho>
);

/** Quem é o fiscal, as fotos e as perguntas dele, cada uma com a hora. Sem nada anotado, o quadro nem aparece. */
export function OQueFicouAnotado({ v }: { v: VisitaNaTela }) {
  if (!v.fiscal && !v.fotos.length && !v.perguntas.length) return null;
  return (
    <Quadrinho id="fiscal-visita-anotado" titulo="O que ficou anotado" vazio={null}>
      <Linhas
        itens={[
          ...(v.fiscal ? [{ chave: 'fiscal', titulo: 'O fiscal', texto: oFiscal(v.fiscal), lado: null }] : []),
          ...(v.fotos.length ? [{ chave: 'fotos', titulo: 'Fotos do que ele olhou', lado: <AsFotos fotos={v.fotos} /> }] : []),
          ...v.perguntas.map((p, i) => ({ chave: `pergunta-${i}`, titulo: p.texto, texto: `Pergunta dele, ${p.quando}`, lado: null })),
        ]}
      />
    </Quadrinho>
  );
}
