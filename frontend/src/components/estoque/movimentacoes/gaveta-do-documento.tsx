'use client';

import { useEffect, useRef, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { diaBR, reais, type ItemDoDocumento, type LancamentosDoDocumento, type TipoDoDocumento } from '@/lib/movimentacoes';
import { ItemDoDocumentoLinha } from './item-do-documento';
import { DialogoCorrigirMovimento } from './dialogo-corrigir-movimento';
import { DialogoCorrigirContado } from './dialogo-corrigir-contado';
import { DialogoDesfazerMovimento } from './dialogo-desfazer-movimento';
import { DialogoDesfazerRecebimento } from './dialogo-desfazer-recebimento';

type Leitura =
  | { estado: 'carregando' }
  | { estado: 'erro'; mensagem: string; naoExiste: boolean }
  | { estado: 'loja'; mensagem: string }
  | { estado: 'ok'; dados: LancamentosDoDocumento };
type Aberto = { qual: 'corrigir' | 'contado' | 'desfazer'; item: ItemDoDocumento } | { qual: 'tudo' } | null;

const SITUACAO: Record<LancamentosDoDocumento['documento']['situacao'], string> = {
  recebido: 'Recebido',
  aberto: 'A conferir',
  concluida: 'Concluída',
  aberta: 'Em andamento',
};

/**
 * O DOCUMENTO ITEM A ITEM (M3 — "Pela nota e pela contagem" do protótipo `regem-estoque-movimentacoes.html`): o pedido recebido,
 * a nota avulsa ou a contagem, com o que cada item lançou no estoque. No pedido e na nota: "Corrigir" e "Desfazer este item" e,
 * no rodapé, "Desfazer o recebimento inteiro" (MV-9). Na contagem: o lápis (corrigir o contado) e a lixeira (desfazer o ajuste).
 * A régua do que se corrige é do servidor (`acoes`, a mesma da gaveta Movimentações); a tela mostra e escreve o motivo do bloqueio.
 */
export function GavetaDoDocumento({
  tipo,
  id,
  verValores,
  podeEditar,
  aoFechar,
  aoMudou,
}: {
  tipo: TipoDoDocumento;
  id: string;
  verValores: boolean;
  podeEditar: boolean;
  aoFechar: () => void;
  /** Uma correção entrou: a lista de fora (Recebimento, Contagem) lê de novo. */
  aoMudou: () => void;
}) {
  const [leitura, setLeitura] = useState<Leitura>({ estado: 'carregando' });
  const [aberto, setAberto] = useState<Aberto>(null);
  const [releitura, setReleitura] = useState(0);
  // Só a resposta da leitura MAIS NOVA vale (V64): reler depois de uma correção não mistura com a leitura de antes.
  const pedido = useRef(0);

  useEffect(() => {
    const n = ++pedido.current;
    setLeitura({ estado: 'carregando' });
    api
      .get(`/estoque/movimentacoes/documento?tipo=${tipo}&id=${encodeURIComponent(id)}`)
      .then((r: unknown) => {
        if (n === pedido.current) setLeitura({ estado: 'ok', dados: r as LancamentosDoDocumento });
      })
      .catch((e: unknown) => {
        if (n !== pedido.current) return;
        const err = e as { code?: string; message?: string; status?: number } | null;
        if (err?.code === 'LOJA_OBRIGATORIA') setLeitura({ estado: 'loja', mensagem: err.message ?? '' });
        else setLeitura({ estado: 'erro', mensagem: err?.message ?? 'Não consegui ler o documento.', naoExiste: err?.status === 404 });
      });
  }, [tipo, id, releitura]);

  const fecharDialogo = (reler: boolean) => {
    setAberto(null);
    if (reler) {
      setReleitura((x) => x + 1);
      aoMudou();
    }
  };
  const feito = () => {
    setAberto(null);
    setReleitura((x) => x + 1);
    aoMudou();
  };

  const dados = leitura.estado === 'ok' ? leitura.dados : null;
  const doc = dados?.documento;
  const eContagem = tipo === 'contagem';
  const titulo = doc ? (eContagem ? doc.nome : `Recebimento · ${doc.nome}`) : eContagem ? 'Contagem' : tipo === 'pedido' ? 'Recebimento do pedido' : 'Recebimento da nota';
  const itens = dados?.itens ?? [];
  const lancados = itens.filter((i) => i.linha);
  // O total que ENTROU (as linhas vivas com custo): sem "Ver valores em R$" o servidor não manda o custo.
  const total =
    verValores && !eContagem
      ? itens.reduce((a, i) => (i.linha && i.linha.correcao?.estado !== 'desfeita' && i.linha.custoUnitario != null ? a + Number(i.linha.quantidade) * Number(i.linha.custoUnitario) : a), 0)
      : null;
  const tudo = dados?.desfazerTudo;
  const nomeDoDoc = doc?.nome ?? '';

  return (
    <Gaveta
      titulo={titulo}
      aoFechar={aoFechar}
      media
      rodape={
        <>
          {!eContagem && podeEditar && tudo?.desfazer && (
            <Button type="button" variant="outline" className="mr-auto text-destructive hover:bg-destructive/10" onClick={() => setAberto({ qual: 'tudo' })}>
              <Undo2 className="h-4 w-4" aria-hidden="true" /> Desfazer o recebimento inteiro
            </Button>
          )}
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {leitura.estado === 'carregando' && (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2].map((k) => (
              <div key={k} className="h-16 animate-pulse rounded-md bg-secondary motion-reduce:animate-none" />
            ))}
            <span className="sr-only">Carregando o documento</span>
          </div>
        )}
        {leitura.estado === 'loja' && (
          <div role="status" className="rounded-md border-l-4 border-info bg-info/10 px-3 py-2 text-sm">
            <b className="block">Escolha uma loja.</b>
            {leitura.mensagem || 'O saldo e o custo são de cada loja, então a correção também é. Escolha a loja no topo da tela.'}
          </div>
        )}
        {leitura.estado === 'erro' && (
          <div role="alert" className="space-y-2 rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2 text-sm">
            <p>
              <b>Não consegui ler o documento.</b> {leitura.mensagem}
            </p>
            {!leitura.naoExiste && (
              <Button type="button" size="sm" variant="outline" onClick={() => setReleitura((x) => x + 1)}>
                Tentar de novo
              </Button>
            )}
          </div>
        )}

        {doc && (
          <dl className="grid grid-cols-1 gap-2 rounded-md border border-border px-3 py-2 text-sm sm:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-xs text-secondary-foreground">{eContagem ? 'Realizada em' : tipo === 'pedido' ? 'Recebido em' : 'Nota de'}</dt>
              <dd className="font-mono">{diaBR(doc.data) || '—'}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-secondary-foreground">Situação</dt>
              <dd>{SITUACAO[doc.situacao] ?? doc.situacao}</dd>
            </div>
            {!eContagem && (
              <div className="min-w-0">
                <dt className="text-xs text-secondary-foreground">Fornecedor</dt>
                <dd className="break-words">{doc.fornecedor ?? 'sem cadastro ligado'}</dd>
              </div>
            )}
            {total != null && (
              <div className="min-w-0">
                <dt className="text-xs text-secondary-foreground">Total que entrou</dt>
                <dd className="font-mono">{reais(total)}</dd>
              </div>
            )}
          </dl>
        )}

        {dados && (
          <h3 className="font-display text-base font-semibold">
            {eContagem ? `Saldo da contagem · ${lancados.length} de ${itens.length}` : `Itens · ${itens.length}`}
          </h3>
        )}
        {dados && !itens.length && (
          <div className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm">
            <b className="block">{eContagem ? 'Esta contagem não tem itens.' : 'Este documento não tem itens.'}</b>
          </div>
        )}
        {dados && itens.length > 0 && (
          <ul aria-label={eContagem ? 'Itens da contagem' : 'Itens do recebimento'}>
            {itens.map((it) => (
              <ItemDoDocumentoLinha
                key={it.id}
                tipo={tipo}
                item={it}
                verValores={verValores}
                podeCorrigir={podeEditar}
                aoCorrigir={() => setAberto({ qual: eContagem ? 'contado' : 'corrigir', item: it })}
                aoDesfazer={() => setAberto({ qual: 'desfazer', item: it })}
              />
            ))}
          </ul>
        )}

        {dados && !eContagem && tudo && !tudo.desfazer && tudo.bloqueio && (
          <p className="rounded-md bg-secondary px-3 py-2 text-sm">
            <b className="block font-display">O recebimento inteiro não se desfaz</b>
            {tudo.bloqueio}
          </p>
        )}
        {dados && (
          <p className="text-sm text-secondary-foreground">
            {eContagem
              ? 'O lápis corrige o número contado; a lixeira desfaz o ajuste que ele gerou. Os dois pedem a senha de quem libera. O item contado de novo numa contagem depois desta fica travado.'
              : '"Corrigir" muda a quantidade, a embalagem ou o custo de um item; "Desfazer" tira o item do estoque. Os dois pedem a senha de quem libera e a conta a pagar não muda.'}
          </p>
        )}
      </div>

      {aberto?.qual === 'corrigir' && aberto.item.linha && (
        <DialogoCorrigirMovimento produto={aberto.item.produto} linha={aberto.item.linha} verValores={verValores} aoFechar={fecharDialogo} aoFeito={feito} />
      )}
      {aberto?.qual === 'contado' && aberto.item.linha && (
        <DialogoCorrigirContado
          produto={aberto.item.produto}
          linha={aberto.item.linha}
          verValores={verValores}
          url={`/estoque/contagens/itens/${aberto.item.id}/corrigir`}
          aoFechar={fecharDialogo}
          aoFeito={feito}
        />
      )}
      {aberto?.qual === 'desfazer' && aberto.item.linha && (
        <DialogoDesfazerMovimento produto={aberto.item.produto} linha={aberto.item.linha} verValores={verValores} aoFechar={fecharDialogo} aoFeito={feito} />
      )}
      {aberto?.qual === 'tudo' && !eContagem && (
        <DialogoDesfazerRecebimento tipo={tipo} id={id} nome={nomeDoDoc} verValores={verValores} aoFechar={fecharDialogo} aoFeito={feito} />
      )}
    </Gaveta>
  );
}
