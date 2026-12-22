'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { LIMITE_DE_PECAS, LIMITE_DO_NOME, LINHA_VAZIA, MAIOR_QUANTIDADE, linhasDoEditor, type LinhaDaPeca } from '@/lib/uniforme-da-loja';

// AS PEÇAS DO UNIFORME em Pessoas › Contratação › Ajustes › Uniforme (mig 607; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Contrato e assinatura"): o nome, a quantidade que cada pessoa recebe e quanto
// a loja paga por uma peça nova. Controlado pela tela de ajustes: nada se grava aqui, tudo vai no "Salvar alterações".

export function EditorDoUniforme({ valor, aoMudar, aoUsarModelo }: { valor: unknown; aoMudar: (v: string) => void; aoUsarModelo: () => void }) {
  const linhas = linhasDoEditor(valor);
  const gravar = (novas: LinhaDaPeca[]) => aoMudar(JSON.stringify(novas));
  const mudar = (i: number, campo: Partial<LinhaDaPeca>) => gravar(linhas.map((l, n) => (n === i ? { ...l, ...campo } : l)));

  if (!linhas.length) {
    return (
      <div className="space-y-2">
        <p className={`text-sm ${texto2}`}>Nenhuma peça cadastrada: o envelope da admissão sai sem o termo do uniforme.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={aoUsarModelo}>
            Começar com 2 blusas e 1 touca
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => gravar([LINHA_VAZIA])}>
            ＋ Outra peça
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <ul className="m-0 list-none divide-y divide-border rounded-md border border-border p-0">
        {linhas.map((l, i) => (
          <li key={i} className="flex flex-wrap items-end gap-x-3 gap-y-2 px-3 py-3">
            <div className="min-w-0 flex-1 basis-56">
              <label htmlFor={`uniforme-nome-${i}`} className="mb-1 block text-xs font-semibold">
                Peça
              </label>
              <Input
                id={`uniforme-nome-${i}`}
                value={l.nome}
                maxLength={LIMITE_DO_NOME}
                placeholder="Ex.: avental"
                autoComplete="off"
                onChange={(e) => mudar(i, { nome: e.target.value })}
              />
            </div>
            <div className="w-24 flex-none">
              <label htmlFor={`uniforme-qtd-${i}`} className="mb-1 block text-xs font-semibold">
                Por pessoa
              </label>
              <Select id={`uniforme-qtd-${i}`} value={l.quantidade} onChange={(e) => mudar(i, { quantidade: e.target.value })}>
                {Array.from({ length: MAIOR_QUANTIDADE }, (_, n) => String(n + 1)).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-36 flex-none">
              <label htmlFor={`uniforme-valor-${i}`} className="mb-1 block text-xs font-semibold">
                Valor de uma peça
              </label>
              <InputMoeda id={`uniforme-valor-${i}`} value={l.valor} onChange={(v) => mudar(i, { valor: v })} />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="flex-none"
              onClick={() => gravar(linhas.filter((_, n) => n !== i))}
              aria-label={`Retirar ${l.nome.trim() || `a peça ${i + 1}`} do uniforme`}
            >
              Retirar
            </Button>
          </li>
        ))}
      </ul>
      {linhas.length < LIMITE_DE_PECAS && (
        <Button type="button" variant="outline" size="sm" onClick={() => gravar([...linhas, LINHA_VAZIA])}>
          ＋ Outra peça
        </Button>
      )}
    </div>
  );
}
