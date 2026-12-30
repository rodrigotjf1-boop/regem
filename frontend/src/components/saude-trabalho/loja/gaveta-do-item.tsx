'use client';

import Link from 'next/link';
import type { BotaoDaLoja, ItemNaTela, LinhaDaLoja, ParteDaGaveta } from '@/lib/saude-loja';
import { cn } from '@/lib/utils';
import { BOTAO_DO_PE, Secao } from '@/components/financeiro/contas/pecas';
import { Faixa, ListaDePares } from '@/components/prazos-pessoas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { Dica, FonteDaRegra, Linhas } from '../pecas';
import { CORPO_DO_ITEM, rotaNaLoja, TITULO_DA_LOJA } from './comum';

// A GAVETA DE UM ITEM DA LOJA: a situação no alto, as partes que o servidor escreveu (o que alguém escreveu, os dados, as linhas com os
// botões, a dica e a regra) e, no pé, o que dá para fazer agora.

function UmaParte({ p, parada, aoTocar }: { p: ParteDaGaveta; parada: boolean; aoTocar: (b: BotaoDaLoja, l: LinhaDaLoja | null) => void }) {
  return (
    <Secao titulo={p.titulo}>
      <div className="space-y-3 text-sm">
        {p.frase && (
          <blockquote className="break-words rounded-md bg-secondary px-3 py-2">
            &quot;{p.frase.texto}&quot;
            <span className={`mt-1 block text-xs ${texto2}`}>{p.frase.sub}</span>
          </blockquote>
        )}
        {p.dados.length > 0 && <ListaDePares pares={p.dados.map((d) => ({ nome: d.rotulo, valor: d.valor, nota: d.sub }))} />}
        {p.linhas.length > 0 && <Linhas linhas={p.linhas} parada={parada} aoTocar={aoTocar} rotaDe={rotaNaLoja} />}
        {p.pontos.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {p.pontos.map((x) => (
              <li key={x} className="break-words">
                {x}
              </li>
            ))}
          </ul>
        )}
        {p.dica && <Dica>{p.dica}</Dica>}
        {p.fonte && <FonteDaRegra f={p.fonte} />}
      </div>
    </Secao>
  );
}

export function GavetaDoItem({
  item,
  loja,
  parada,
  erro,
  aoTocar,
  aoFechar,
}: {
  item: ItemNaTela;
  loja: string;
  parada: boolean;
  /** O que não deu num botão que vai direto, sem diálogo. */
  erro: string;
  aoTocar: (b: BotaoDaLoja, l: LinhaDaLoja | null) => void;
  aoFechar: () => void;
}) {
  const { topo, partes, pe } = item.gaveta;
  return (
    <Gaveta
      titulo={item.nome}
      aoFechar={aoFechar}
      media
      fecharNoFundo
      voltarPara={TITULO_DA_LOJA}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {pe.map((b) => {
            const para = rotaNaLoja(b);
            const variante = b.destaque ? 'default' : 'outline';
            return para ? (
              <Link key={b.rotulo} href={para} className={cn(buttonVariants({ variant: variante }), BOTAO_DO_PE)}>
                {b.rotulo}
              </Link>
            ) : (
              <Button key={b.rotulo} type="button" variant={variante} className={BOTAO_DO_PE} disabled={parada} onClick={() => aoTocar(b, null)}>
                {b.rotulo}
              </Button>
            );
          })}
        </>
      }
    >
      <div id={CORPO_DO_ITEM} tabIndex={-1} className="space-y-4 focus:outline-none" data-item={item.chave} aria-busy={parada}>
        <p className="break-words text-sm">{loja}</p>
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        {erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
            {erro}
          </p>
        )}
        {partes.map((p, i) => (
          // Pode haver dois textos segurados, cada um na sua parte, com o mesmo título.
          <UmaParte key={`${i}:${p.titulo}`} p={p} parada={parada} aoTocar={aoTocar} />
        ))}
      </div>
    </Gaveta>
  );
}
