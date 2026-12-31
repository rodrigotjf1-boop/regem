'use client';

import { ChevronDown, ChevronLeft, CircleCheck, EllipsisVertical, RotateCcw, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { contatoDoCaso, nomeDoCliente, type CasoDaFila } from '@/lib/atendimento';
import type { AcoesDoCaso } from './acoes-do-caso';
import { Iniciais } from './iniciais';
import { Menu, type ItemDoMenu } from './menu';

/** O quanto cabe na região do caso, medida por ela: `media` tira o que é enfeite; `estreita` deixa só voltar, nome, Resolver e o menu. */
export type Folga = 'larga' | 'media' | 'estreita';

/** Uma linha: quem é, por onde fala, e três ações — o responsável, Resolver e o "⋮" com o resto. */
export function CabecalhoDoCaso({
  caso: c,
  folga,
  acoes,
  itens,
  eu,
  aoVoltar,
}: {
  caso: CasoDaFila;
  folga: Folga;
  acoes: AcoesDoCaso;
  itens: ItemDoMenu[];
  eu: string | null;
  /** Só com uma região por vez. */
  aoVoltar?: () => void;
}) {
  const nome = nomeDoCliente(c);
  const { canal, telefone } = contatoDoCaso(c);
  const comBotaoDoResponsavel = folga !== 'estreita' && acoes.pode.assumirOuPassar;
  const aguardando = c.situacao === 'aguardando';
  // Com quem o caso está nunca some: sem o botão que diz isso (no estreito, aguardando, no pedido de cancelamento), vem escrito ao lado do canal.
  const comQuem = !c.responsavelId ? 'sem responsável' : c.responsavelId === eu ? 'com você' : `com ${primeiroNome(c.responsavelNome)}`;
  const quem = c.situacao === 'resolvido' || (comBotaoDoResponsavel && !(acoes.pode.aguardar && aguardando)) ? '' : comQuem;
  return (
    <header className="flex flex-none items-center gap-2 border-b border-border bg-card py-2.5 pl-2 pr-1 sm:gap-3 sm:pl-5 sm:pr-3">
      {aoVoltar && (
        <button
          type="button"
          onClick={aoVoltar}
          aria-label="Voltar à fila"
          className="-ml-2 grid h-11 w-11 flex-none place-items-center rounded-md hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft aria-hidden="true" className="h-5 w-5" />
        </button>
      )}
      {folga === 'larga' && <Iniciais nome={nome} className="h-11 w-11" />}
      <div className="min-w-0 flex-1">
        <h2 className="line-clamp-2 break-words font-display text-lg font-bold leading-tight">{nome}</h2>
        <p className="break-words text-sm text-secondary-foreground">
          {canal}
          {quem && (
            <span data-com-quem>
              {aguardando && ' · aguardando o cliente'}
              {` · ${quem}`}
            </span>
          )}
          {telefone && folga === 'larga' && (
            <>
              <span aria-hidden="true"> · </span>
              <span className="whitespace-nowrap">{telefone}</span>
            </>
          )}
        </p>
      </div>
      <div className="flex flex-none items-center gap-1.5 sm:gap-2">
        {comBotaoDoResponsavel &&
          (acoes.pode.aguardar && aguardando ? (
            <Button type="button" variant="outline" disabled={acoes.enviando} onClick={acoes.pararDeAguardar}>
              <RotateCcw aria-hidden="true" className="h-4 w-4" />
              Retomar
            </Button>
          ) : !c.responsavelId ? (
            <Button type="button" disabled={acoes.enviando} onClick={acoes.assumir} className="font-semibold">
              Assumir
            </Button>
          ) : (
            <Menu
              rotulo="Responsável pelo caso"
              nomeDoBotao={c.responsavelId === eu ? 'O caso está com você' : `O caso está com ${c.responsavelNome ?? 'alguém'}`}
              desligado={acoes.enviando}
              itens={[
                { chave: 'passar', rotulo: 'Passar o caso', aoTocar: acoes.passar },
                { chave: 'devolver', rotulo: 'Devolver para a fila', aoTocar: acoes.devolver },
              ]}
              className="inline-flex h-11 max-w-44 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-semibold hover:bg-secondary"
            >
              <UserRound aria-hidden="true" className="h-4 w-4 flex-none" />
              <span className="min-w-0 truncate">{c.responsavelId === eu ? 'Comigo' : primeiroNome(c.responsavelNome)}</span>
              <ChevronDown aria-hidden="true" className="h-4 w-4 flex-none" />
            </Menu>
          ))}
        {acoes.pode.resolver && (
          <Button
            type="button"
            variant="outline"
            disabled={acoes.enviando}
            onClick={acoes.resolver}
            className="border-[#C0E6D9] bg-[#EFF9F5] px-3 font-semibold text-[#0C6C57] hover:bg-[#DFF3EC] sm:px-4"
          >
            {folga === 'larga' && <CircleCheck aria-hidden="true" className="h-4 w-4" />}
            Resolver
          </Button>
        )}
        <Menu
          rotulo="Opções do caso"
          nomeDoBotao="Mais opções do caso"
          itens={itens}
          className="grid h-11 w-11 place-items-center rounded-md hover:bg-secondary"
        >
          <EllipsisVertical aria-hidden="true" className="h-5 w-5" />
        </Menu>
      </div>
    </header>
  );
}

const primeiroNome = (nome?: string | null) => nome?.trim().split(/\s+/)[0] || 'Alguém';
