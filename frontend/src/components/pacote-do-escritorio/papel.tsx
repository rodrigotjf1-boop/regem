'use client';

import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { diaEscrito, TOM_DA_FAIXA, type PapelNaPagina } from '@/lib/pacote-contador';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { tamanhoDoArquivo } from '@/components/vencimentos/partes';
import { Titulo } from './entrada';

// O PAPEL QUE A LOJA MANDOU FORA DO PACOTE DO MÊS (mig 642), aberto com o código: o título, até quando resolver, o texto como a loja escreveu, o arquivo que veio junto
// quando há (a pasta da fiscalização, mig 644) e o "Recebi". Daqui não se pergunta nada: para falar do papel, a pessoa usa o telefone da loja.
//
// O texto é de outra pessoa: vai à tela só como texto, com as quebras de linha dela. O que parecer endereço, botão ou comando aparece escrito, e não faz nada.

export function OPapel({ papel, ocupado, aoBaixar, aoConfirmar }: {
  papel: PapelNaPagina;
  /** O que está a caminho: o "Recebi" (`recebi`) ou o arquivo, pelo id. */
  ocupado: string | null;
  aoBaixar: (id: string) => void;
  aoConfirmar: () => void;
}) {
  const { arquivo } = papel;
  return (
    <div className="space-y-5">
      <Titulo focar>{papel.titulo}</Titulo>
      {papel.faixas.length > 0 && (
        <div className="space-y-2">
          {papel.faixas.map((f) => (
            <Faixa key={f.titulo} tom={TOM_DA_FAIXA[f.tom]} titulo={f.titulo}>
              {f.texto}
            </Faixa>
          ))}
        </div>
      )}
      <section aria-label="O que a loja escreveu" className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4 text-sm sm:p-5">
        <p data-texto-do-papel className="whitespace-pre-line break-words leading-relaxed">
          {papel.texto}
        </p>
        <p className={`break-words border-t border-border pt-3 text-xs ${texto2}`}>{papel.mandado}</p>
      </section>
      {arquivo && (
        <section aria-label="O arquivo que veio junto" className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-border bg-card p-3 text-sm sm:px-5">
          <span className="min-w-0 flex-1 basis-56">
            <span className="block break-words font-mono">{arquivo.nome}</span>
            <span className={`block text-xs ${texto2}`}>{tamanhoDoArquivo(arquivo.bytes)}</span>
          </span>
          <Button type="button" size="sm" variant="outline" aria-label={`Baixar ${arquivo.nome}`} disabled={!!ocupado} onClick={() => aoBaixar(arquivo.id)}>
            {ocupado === arquivo.id ? 'Baixando…' : 'Baixar'}
          </Button>
        </section>
      )}
      <div className="space-y-2">
        {papel.recibo.rotulo && (
          <Button type="button" className={BOTAO_DO_PE} disabled={!!ocupado} onClick={aoConfirmar}>
            {ocupado === 'recebi' ? 'Um instante…' : papel.recibo.rotulo}
          </Button>
        )}
        <p className={`break-words text-xs ${texto2}`}>
          Este link abre até {diaEscrito(papel.valeAte, hojeNaLoja())}, sempre com um código novo. Para falar do papel, use o telefone da loja que você já tem.
        </p>
      </div>
    </div>
  );
}
