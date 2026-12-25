'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { apiCardapioDePapel } from '@/lib/api-cardapio-papel';
import { diaDaFolha, folhaPronta, precoEmTexto, resumirNomes, tituloDaFolhaVelha, type FolhaVelha } from '@/lib/cardapio-de-papel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';

/** A carga da tela muda a lista de produtos mais de uma vez seguida: a leitura espera a lista parar. */
const SOSSEGO_MS = 400;

/**
 * A FAIXA DO PAPEL VELHO (PA-7; mig 616; protótipo `mockups/regem-cardapio-de-papel.html`): cada folha que saiu e está com preço
 * antigo, com o de antes e o de agora. "Baixar a folha nova" repete a folha com as mesmas opções; "Não uso mais o papel" cala.
 * `versao` muda quando a lista de produtos muda ou uma folha sai: a faixa relê. Sem nenhuma leitura boa ela não aparece; se a
 * releitura falha, fica a última.
 */
export function PapelComPrecoAntigo({ versao }: { versao: string }) {
  const [folhas, setFolhas] = useState<FolhaVelha[]>([]);
  const [ocupada, setOcupada] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const reler = useCallback(() => ler(() => apiCardapioDePapel.situacao(), (r) => setFolhas(r.folhas)), [ler]);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    const espera = setTimeout(() => void reler(), SOSSEGO_MS);
    return () => clearTimeout(espera);
  }, [reler, versao]);

  async function fazer(f: FolhaVelha, acao: () => Promise<unknown>, feito: string) {
    setOcupada(f.id);
    try {
      await acao();
      toast.success(feito, 6000);
      await reler();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu agora. Tente de novo.');
    } finally {
      setOcupada(null);
    }
  }

  return folhas.map((f) => {
    const outros = f.quantosPrecos - f.precos.length;
    return (
      <div key={f.id} role="status" className="mb-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm">
        <p>
          <b>{tituloDaFolhaVelha(f)}</b> A folha saiu em {diaDaFolha(f.saiuEm)}.
        </p>
        {f.precos.length > 0 && (
          <ul className="mt-2 grid gap-1">
            {f.precos.map((p, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-x-4">
                <span className="min-w-0 break-words">{p.nome}</span>
                <span className="font-mono text-[13px]">
                  {precoEmTexto(p.de)} → <b>{precoEmTexto(p.para)}</b>
                </span>
              </li>
            ))}
            {outros > 0 && <li>{outros === 1 ? 'e mais 1 preço' : `e mais ${outros} preços`}</li>}
          </ul>
        )}
        {f.quantosSairam > 0 && (
          <p className="mt-2 break-words">
            {f.quantosSairam === 1 ? 'Saiu' : 'Saíram'} do cardápio: {resumirNomes(f.sairam, f.quantosSairam)}.
          </p>
        )}
        {f.quantosEntraram > 0 && (
          <p className="mt-2 break-words text-secondary-foreground">
            Também {f.quantosEntraram === 1 ? 'entrou' : 'entraram'} no cardápio: {resumirNomes(f.entraram, f.quantosEntraram)}.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={ocupada === f.id}
            onClick={() => void fazer(f, () => apiCardapioDePapel.baixar(f.opcoes), folhaPronta(f.opcoes.tipo))}
          >
            {f.opcoes.tipo === 'braile' ? 'Baixar o texto novo' : 'Baixar a folha nova'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={ocupada === f.id}
            onClick={() => void fazer(f, () => apiCardapioDePapel.dispensar([f.id]), 'Certo. O Regem só volta a avisar quando outra folha sair.')}
          >
            Não uso mais o papel
          </Button>
        </div>
      </div>
    );
  });
}
