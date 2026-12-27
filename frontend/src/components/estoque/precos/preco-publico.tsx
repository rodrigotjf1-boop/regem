'use client';

import { useId, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import type { FonteDoMercado, PrecoNaGaveta, ProcuraNoMercado, ProdutoProposto } from '@/lib/compras-prontas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';

// "NO MERCADO", na gaveta do preço: o que a Conab publica do produto que a pessoa confirmou, no período das duas notas. O Regem só
// propõe os parecidos pelo nome; quem diz "é este" é a pessoa, e até lá o preço público não entra em conta nenhuma (CF-7).

export type EscolhaNoMercado = { fonte: FonteDoMercado; chave: string } | { fonte: 'nenhum' | null };

export function PrecoPublico({ preco, podeMudar, ocupado, aoEscolher }: { preco: PrecoNaGaveta; podeMudar: boolean; ocupado: boolean; aoEscolher: (escolha: EscolhaNoMercado) => void }) {
  const m = preco.mercado;
  const respondido = !!m.ligado || !!m.dispensado;
  const semResposta = !respondido && !m.dica;
  return (
    <Secao titulo="No mercado">
      {(m.ligado || m.antes || m.agora) && (
        <Pares>
          {m.ligado && (
            <Par rotulo="Na Conab">
              {m.ligado.nome}
              <span className={`block text-xs ${texto2}`}>{m.ligado.quem}</span>
            </Par>
          )}
          {m.antes && <Par rotulo="Antes"><Preco {...m.antes} /></Par>}
          {m.agora && <Par rotulo="Agora"><Preco {...m.agora} /></Par>}
          {m.mudou && <Par rotulo="Mudou">{m.mudou}</Par>}
        </Pares>
      )}
      {m.dispensado && <p className="break-words text-sm">{m.dispensado}</p>}
      {m.dica && <p className={`break-words text-sm ${texto2}`}>{m.dica}</p>}
      {semResposta && !podeMudar && <p className="break-words text-sm">Ninguém disse ainda qual é este produto na Conab.</p>}
      {semResposta && podeMudar && <QualE preco={preco} ocupado={ocupado} aoEscolher={aoEscolher} />}
      {respondido && podeMudar && (
        <Button type="button" variant="outline" size="sm" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => aoEscolher({ fonte: null })}
          aria-label={m.ligado ? 'Desfazer: não é este produto na Conab' : 'Desfazer: ele tem preço público'}>
          Desfazer
        </Button>
      )}
    </Secao>
  );
}

const Preco = ({ preco, de }: { preco: string; de: string }) => (
  <>
    <span className="font-mono">{preco}</span> <span className={`text-xs ${texto2}`}>de {de}</span>
  </>
);

function QualE({ preco, ocupado, aoEscolher }: { preco: PrecoNaGaveta; ocupado: boolean; aoEscolher: (escolha: EscolhaNoMercado) => void }) {
  const id = useId();
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState<ProcuraNoMercado | null>(null);
  const [procurando, setProcurando] = useState(false);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;

  function procurar(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!busca.trim()) return;
    setProcurando(true);
    setErro('');
    void ler(
      () => apiCompras.procurarNoMercado(preco.itemId, busca.trim()),
      (r) => setAchados(r),
      (x) => { setAchados(null); setErro(handleApiError(x, 'Não consegui procurar agora. Tente de novo.')); },
      () => setProcurando(false),
    );
  }

  const parecidos = preco.mercado.propostas;
  return (
    <div className="space-y-3">
      <p id={`${id}-pergunta`} className="break-words text-sm font-semibold">Qual é este produto na Conab?</p>
      <p className={`break-words text-sm ${texto2}`}>A Conab publica o preço de alimentos no estado, sem marca. Só com a sua resposta ele entra na conta.</p>
      {parecidos.length > 0 && !achados && <Produtos produtos={parecidos} rotulo="Parecidos com o nome do insumo" ocupado={ocupado} aoEscolher={aoEscolher} />}
      <form onSubmit={procurar} className="space-y-1">
        <Label htmlFor={`${id}-busca`}>{parecidos.length ? 'Não é nenhum destes? Procure pelo nome' : 'Procure pelo nome'}</Label>
        <span className="flex flex-wrap gap-2">
          <Input id={`${id}-busca`} value={busca} onChange={(e) => setBusca(e.target.value)} maxLength={80} autoComplete="off" placeholder="Queijo, óleo, tomate" className="min-w-0 flex-1 basis-40" />
          <Button type="submit" variant="outline" disabled={procurando || !busca.trim()}>{procurando ? 'Procurando…' : 'Procurar'}</Button>
        </span>
      </form>
      {erro && <p role="alert" className="break-words text-sm font-semibold text-destructive">{erro}</p>}
      {achados && !procurando && (
        achados.produtos.length ? (
          <>
            <Produtos produtos={achados.produtos} rotulo="O que achei" ocupado={ocupado} aoEscolher={aoEscolher} />
            {achados.mais && <p className={`break-words text-xs ${texto2}`}>Há mais com esse nome. Escreva mais uma palavra.</p>}
          </>
        ) : (
          <p role="status" className="break-words text-sm">A Conab não publica preço com esse nome no estado da loja. Tente outro nome.</p>
        )
      )}
      <Button type="button" variant="outline" size="sm" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => aoEscolher({ fonte: 'nenhum' })}>Não tem preço público</Button>
    </div>
  );
}

function Produtos({ produtos, rotulo, ocupado, aoEscolher }: { produtos: readonly ProdutoProposto[]; rotulo: string; ocupado: boolean; aoEscolher: (escolha: EscolhaNoMercado) => void }) {
  return (
    <ul className="space-y-2" aria-label={rotulo}>
      {produtos.map((x) => (
        <li key={`${x.fonte} ${x.chave}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-sm">
          <span className="min-w-0 flex-1 basis-40">
            <b className="block break-words">{x.nome}</b>
            <span className={`block break-words text-xs ${texto2}`}>{x.preco}</span>
          </span>
          <Button type="button" size="sm" disabled={ocupado} aria-label={`É este: ${x.nome}`} onClick={() => aoEscolher({ fonte: x.fonte, chave: x.chave })}>É este</Button>
        </li>
      ))}
    </ul>
  );
}
