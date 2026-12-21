'use client';

import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { cn } from '@/lib/utils';
import { PRECO_DA_CONVERSA, type EstadoDaConversa } from '@/lib/conversa-da-escala';

// A CONVERSA DESLIGADA (protótipo, "Conversa desligada (sem IA)"; EC-10): a faixa com o preço ao lado e quem liga. O formulário e o
// montador funcionam igual sem ela. Só o presidente liga, e o diálogo diz o que a IA lê e quanto custa antes do toque.

export function ConversaDesligada({ estado, aoMudar }: { estado: EstadoDaConversa; aoMudar: (e: EstadoDaConversa) => void }) {
  const [abrir, setAbrir] = useState(false);
  return (
    <div role="note" className="flex min-w-0 flex-wrap items-center gap-3 rounded-md border-l-4 border-info bg-info/10 px-3 py-2 text-sm">
      <span className="min-w-0 flex-1 basis-64 break-words">
        <b className="block">{estado.temIa ? 'Diga as regras do seu jeito: a conversa com IA está desligada nesta loja.' : 'A conversa com IA precisa da IA da empresa ligada.'}</b>
        {estado.temIa ? PRECO_DA_CONVERSA : estado.podeLigar ? 'Cadastre a chave em Mister › IA e uso.' : 'O presidente cadastra a chave em Mister › IA e uso.'} Sem a conversa, as regras entram pelo formulário, e o Regem monta igual.
        {estado.temIa && !estado.podeLigar ? ' Quem liga é o presidente.' : ''}
      </span>
      {estado.podeLigar &&
        (estado.temIa ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setAbrir(true)}>
            Ligar a conversa
          </Button>
        ) : (
          <Link href="/mister?parte=ia" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>
            Abrir IA e uso
          </Link>
        ))}
      {abrir && (
        <LigarAConversa
          estado={estado}
          aoFechar={() => setAbrir(false)}
          aoLigar={(e) => {
            setAbrir(false);
            aoMudar(e);
          }}
        />
      )}
    </div>
  );
}

function LigarAConversa({ estado, aoFechar, aoLigar }: { estado: EstadoDaConversa; aoFechar: () => void; aoLigar: (e: EstadoDaConversa) => void }) {
  const [ligando, setLigando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function ligar() {
    if (ligando) return;
    setLigando(true);
    setErro(null);
    try {
      const e = await api.escalaLigarConversa({ lojaId: estado.loja.id, ligada: true });
      toast.success(`Conversa ligada na loja ${e.loja.nome}.`);
      aoLigar(e);
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : 'Não deu para ligar agora. Tente de novo.');
      setLigando(false);
    }
  }
  return (
    <Dialogo
      titulo={`Ligar a conversa na loja ${estado.loja.nome}?`}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={ligando} onClick={aoFechar}>
            Agora não
          </Button>
          <Button type="button" disabled={ligando} onClick={() => void ligar()}>
            {ligando ? 'Ligando…' : 'Ligar'}
          </Button>
        </>
      }
    >
      <ul className="list-disc space-y-2 pl-5 text-sm">
        <li>Você escreve as regras do seu jeito, e o Regem mostra o que entendeu. Nenhuma regra vale antes do seu &quot;Está certo&quot;.</li>
        <li>
          <b>Quanto custa:</b> {PRECO_DA_CONVERSA} Sai da IA da empresa, com o gasto em Mister › IA e uso. São até {estado.porDia} mensagens por dia nesta loja.
        </li>
        <li>
          <b>O que a IA lê:</b> o que você escreve, os nomes, as funções, os turnos e as regras desta loja. Nunca documento, salário ou telefone.
        </li>
        <li>Usam a conversa o presidente e o gerente que pode criar escala. Você desliga quando quiser.</li>
      </ul>
      {erro && (
        <p role="alert" className="mt-3 break-words rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          {erro}
        </p>
      )}
    </Dialogo>
  );
}

/** "Desligar", ao lado do título da conversa (só o presidente). Volta a ligar no mesmo lugar. */
export function DesligarConversa({ estado, aoMudar }: { estado: EstadoDaConversa; aoMudar: (e: EstadoDaConversa) => void }) {
  const [ocupado, setOcupado] = useState(false);
  if (!estado.podeLigar) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={ocupado}
      onClick={() => {
        setOcupado(true);
        api
          .escalaLigarConversa({ lojaId: estado.loja.id, ligada: false })
          .then((e) => {
            toast.success('Conversa desligada nesta loja. As regras guardadas continuam valendo.');
            aoMudar(e);
          })
          .catch((e) => {
            toast.error(e instanceof Error && e.message ? e.message : 'Não deu para desligar agora.');
            setOcupado(false);
          });
      }}
    >
      {ocupado ? 'Desligando…' : 'Desligar'}
    </Button>
  );
}
