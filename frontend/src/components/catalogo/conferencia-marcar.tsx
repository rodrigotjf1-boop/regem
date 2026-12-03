'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { Selo, texto2 } from '@/components/ui/lista';
import { APP, efeitoDeMarcar, precoNoApp, reais, type CanalConferido, type LinhaConferida } from '@/lib/conferencia-apps';

const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

// "Conferir com os apps" — o diálogo do "Marcar os N que batem pelo código" (protótipo
// `mockups/regem-conferir-marcar-pelo-codigo.html`, MP-2 a MP-5 e MP-7): as contas, a lista do que cada produto ganha, o
// aviso dos esgotados no Regem e no ar no app e os que ficam de fora (inativos). Um pedido só ao servidor (em massa).
export function ConferenciaMarcar({
  canal,
  linhas,
  fora,
  aoFechar,
  aoConfirmar,
}: {
  canal: CanalConferido;
  /** As linhas "sem a marca" que entram (produto ativo). */
  linhas: LinhaConferida[];
  /** As linhas "sem a marca" que ficam de fora (produto inativo no Regem). */
  fora: LinhaConferida[];
  aoFechar: () => void;
  aoConfirmar: () => Promise<void>;
}) {
  const [ocupado, setOcupado] = useState(false);
  const a = APP[canal];
  const n = linhas.length;
  const efs = linhas.map((l) => ({ l, e: efeitoDeMarcar(l) }));
  const nVem = efs.filter((x) => x.e.preco === 'vem').length;
  const nFica = efs.filter((x) => x.e.preco === 'fica').length;
  const nBranco = efs.filter((x) => x.e.preco === 'branco').length;
  const nPausa = efs.filter((x) => x.e.pausado).length;
  const esgotados = efs.filter((x) => x.e.esgotadoNoAr);
  const outro = canal === 'ifood' ? 'A 99' : 'O iFood';
  const contas = [
    [nVem, `${nVem === 1 ? 'ganha' : 'ganham'} o preço ${a.do} (estava em branco no Regem)`],
    [nFica, `${nFica === 1 ? 'fica' : 'ficam'} com o preço do Regem, diferente ${a.do} — ${nFica === 1 ? 'aparece' : 'aparecem'} depois em "Preço diferente"`],
    [nBranco, `${nBranco === 1 ? 'fica' : 'ficam'} com o preço em branco: ${a.o} tem mais de um preço, conforme a categoria`],
    [nPausa, `${nPausa === 1 ? 'fica pausado' : 'ficam pausados'} ${a.no}, como lá`],
  ] as const;
  return (
    <Dialogo
      titulo={`Marcar ${contar(n, 'produto', 'produtos')} "${a.marca}"`}
      aoFechar={() => !ocupado && aoFechar()}
      largura="md"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={ocupado}>
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={ocupado || n === 0}
            onClick={async () => {
              setOcupado(true);
              try {
                await aoConfirmar();
              } finally {
                setOcupado(false);
              }
            }}
          >
            {ocupado ? 'Marcando…' : `Marcar os ${n}`}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          Cada produto abaixo tem o mesmo código PDV de um item {a.do}. Ao marcar, o Regem copia de lá o que está valendo agora. <b>Nada muda {a.no}.</b>
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {contas
            .filter(([q]) => q > 0)
            .map(([q, t]) => (
              <div key={t} className="flex items-baseline gap-2 rounded-md border border-border px-3 py-2">
                <b className="font-mono text-base">{q}</b>
                <span className={`text-xs ${texto2}`}>{t}</span>
              </div>
            ))}
        </div>
        <ul aria-label="Produtos que vão ser marcados" className="divide-y divide-border rounded-md border border-border">
          {efs.map(({ l, e }) => (
            <li key={l.chave} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-0 break-words">
                <b>{l.regem?.nome ?? l.nome}</b> <span className={`text-xs ${texto2}`}>· código {l.pdv}</span>
              </span>
              <span className="font-mono text-xs">
                {e.preco === 'vem' ? (
                  <>
                    <s className={texto2}>em branco</s> → <b>{precoNoApp(l)}</b>
                  </>
                ) : e.preco === 'branco' ? (
                  <>
                    fica em branco <span className={texto2}>({a.nome}: {precoNoApp(l)})</span>
                  </>
                ) : e.preco === 'igual' ? (
                  <>
                    {reais(l.regem?.preco)} <span className={texto2}>(igual)</span>
                  </>
                ) : (
                  <>
                    fica {reais(l.regem?.preco)} <span className={texto2}>({a.nome}: {precoNoApp(l)})</span>
                  </>
                )}
              </span>
              <span className="flex w-full flex-wrap gap-1.5">
                {e.pausado ? <Selo tom="aviso">fica pausado {a.no}, como lá</Selo> : <Selo tom="ok">no ar {a.no}</Selo>}
                {e.esgotadoNoAr && <Selo tom="neutro">esgotado no Regem</Selo>}
              </span>
            </li>
          ))}
        </ul>
        {esgotados.length > 0 && (
          <p className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2">
            <b>
              {contar(esgotados.length, 'está esgotado', 'estão esgotados')} pelo estoque no Regem e no ar {a.no}:
            </b>{' '}
            {esgotados.map((x) => `"${x.l.regem?.nome ?? x.l.nome}"`).join(', ')}. Nada vai {a.ao} agora; {esgotados.length === 1 ? 'ele fica pausado' : 'eles ficam pausados'} lá
            na próxima mudança do estoque — ou use &quot;Pausar&quot; em Produtos e preços para pausar agora.
          </p>
        )}
        {fora.length > 0 && (
          <p className="rounded-md border border-info/40 bg-info/10 px-3 py-2">
            <b>{contar(fora.length, 'fica', 'ficam')} de fora:</b> {fora.map((l) => `"${l.regem?.nome ?? l.nome}" (inativo no Regem)`).join(', ')}. Ative o produto
            antes de marcar.
          </p>
        )}
        <p className={`text-xs ${texto2}`}>
          Cada produto fica na auditoria com o preço e a pausa de antes e de depois. {outro} não muda.
        </p>
      </div>
    </Dialogo>
  );
}
