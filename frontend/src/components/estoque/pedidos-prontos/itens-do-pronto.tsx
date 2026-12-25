'use client';

import { emLista, marcaQueVai, noCampo, porQueFicouDeFora, reaisDe, vaiNoPedido, type ItemDoPedido, type PedidoNaGaveta } from '@/lib/compras-prontas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { Secao } from '@/components/financeiro/contas/pecas';

// Os produtos da gaveta do pedido pronto: de leitura (com a conta de cada um e a marca a escolher) e no modo de mudar as quantidades.

const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const CARTAO = 'rounded-md border border-border bg-card p-3 text-sm';

function Aviso({ texto }: { texto: string }) {
  return <span className="mt-1 block break-words border-l-2 border-warn pl-2 text-xs">{texto}</span>;
}

function ItemQueVai({ i, idDaMarca, marca, aoEscolherMarca }: { i: ItemDoPedido; idDaMarca: string; marca: string; aoEscolherMarca?: (marca: string) => void }) {
  return (
    <li className={CARTAO}>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
        <b className="min-w-0 break-words">{i.nome}</b>
        <b className="whitespace-nowrap font-mono">{i.quantidade}</b>
      </span>
      {(i.noEstoque || i.totalCentavos !== null) && (
        <span className={`flex flex-wrap items-baseline justify-between gap-x-3 text-xs ${texto2}`}>
          <span className="min-w-0 break-words">{i.noEstoque ? `${maiuscula(i.embalagem)}, ${i.noEstoque} ao todo` : ''}</span>
          {i.totalCentavos !== null && <span className="whitespace-nowrap font-mono">{reaisDe(i.totalCentavos)}</span>}
        </span>
      )}
      <span className="mt-1 block break-words">{i.acaba}.</span>
      <span className={`block break-words text-xs ${texto2}`}>{maiuscula(i.conta)}.</span>
      {i.saidas && <span className={`block break-words text-xs ${texto2}`}>{i.saidas}</span>}
      {i.embalagens !== i.daConta && (
        <span className="mt-1 block break-words text-xs font-semibold">
          {i.quemMudou ? `Quantidade mudada por ${i.quemMudou}` : 'Quantidade mudada à mão'}. A conta pede {noCampo(i.daConta)}.
        </span>
      )}
      {i.avisos.map((a) => <Aviso key={a} texto={a} />)}
      {i.marcas.length > 0 && aoEscolherMarca ? (
        <span className="mt-2 block space-y-1">
          <Label htmlFor={idDaMarca}>Marca de {i.nome}</Label>
          <Select id={idDaMarca} value={marca} onChange={(e) => aoEscolherMarca(e.target.value)}>
            <option value="">Escolha a marca</option>
            {i.marcas.map((m) => <option key={m} value={m}>{m}</option>)}
          </Select>
        </span>
      ) : (
        (i.marca || i.marcas.length > 0) && <span className={`mt-1 block break-words text-xs ${texto2}`}>{i.marca ? `Marca: ${i.marca}` : `Marcas do cadastro: ${emLista(i.marcas)}`}</span>
      )}
    </li>
  );
}

export function ItensDoPronto({ p, marcas, idDaMarca, aoEscolherMarca }: {
  p: PedidoNaGaveta;
  marcas: Readonly<Record<string, string>>;
  idDaMarca: (itemId: string) => string;
  /** Ausente para quem só olha, e no pedido que já fechou. */
  aoEscolherMarca?: (itemId: string, marca: string) => void;
}) {
  const vao = p.itens.filter(vaiNoPedido);
  const fora = p.itens.filter((i) => !vaiNoPedido(i));
  return (
    <>
      {vao.length > 0 && (
        <Secao titulo="O pedido">
          <ul className="space-y-2">
            {vao.map((i) => (
              <ItemQueVai key={i.itemId} i={i} idDaMarca={idDaMarca(i.itemId)} marca={marcaQueVai(i, marcas)}
                aoEscolherMarca={aoEscolherMarca && ((m) => aoEscolherMarca(i.itemId, m))} />
            ))}
            {p.totalCentavos !== null && (
              <li className={`${CARTAO} flex flex-wrap items-baseline justify-between gap-x-3 bg-secondary`}>
                <span className="min-w-0">
                  <b className="block">Total</b>
                  <span className={`block break-words text-xs ${texto2}`}>
                    Pelos preços da última nota{p.semPreco ? `. ${p.semPreco === 1 ? 'Um produto ficou fora: não tem' : `${p.semPreco} produtos ficaram fora: não têm`} preço de nota` : ''}
                  </span>
                </span>
                <b className="whitespace-nowrap font-mono">{reaisDe(p.totalCentavos)}</b>
              </li>
            )}
          </ul>
        </Secao>
      )}
      {fora.length > 0 && (
        <Secao titulo="Ficou de fora">
          <ul className="space-y-2">
            {fora.map((i) => (
              <li key={i.itemId} className={CARTAO}>
                <b className="block break-words">{i.nome}</b>
                <span className={`block break-words text-xs ${texto2}`}>{porQueFicouDeFora(i)}</span>
                {i.avisos.map((a) => <Aviso key={a} texto={a} />)}
              </li>
            ))}
          </ul>
        </Secao>
      )}
    </>
  );
}

/** Todos os produtos, com o campo em embalagens: zero tira o produto deste pedido. */
export function MudarQuantidades({ itens, escritos, erros, idDoCampo, aoEscrever }: {
  itens: readonly ItemDoPedido[];
  escritos: Readonly<Record<string, string>>;
  erros: Readonly<Record<string, string>>;
  idDoCampo: (itemId: string) => string;
  aoEscrever: (itemId: string, texto: string) => void;
}) {
  return (
    <Secao titulo="As quantidades">
      <p className={`text-sm ${texto2}`}>Escreva quantas embalagens pedir. Com 0, o produto fica fora deste pedido.</p>
      <ul className="space-y-2">
        {itens.map((i) => {
          const id = idDoCampo(i.itemId);
          const erro = erros[i.itemId];
          return (
            <li key={i.itemId} className={CARTAO}>
              <Label htmlFor={id} className="block break-words font-bold">{i.nome}</Label>
              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <Input id={id} value={escritos[i.itemId] ?? noCampo(i.embalagens)} onChange={(e) => aoEscrever(i.itemId, e.target.value)} inputMode={i.inteira ? 'numeric' : 'decimal'}
                  autoComplete="off" maxLength={12} aria-invalid={erro ? 'true' : undefined} aria-describedby={`${id}-conta${erro ? ` ${id}-erro` : ''}`} className="w-28 flex-none font-mono" />
                <span className="min-w-0 break-words">{i.embalagem}</span>
              </span>
              {erro && <span id={`${id}-erro`} role="alert" className="mt-1 block break-words text-sm font-semibold text-destructive">{erro}</span>}
              <span id={`${id}-conta`} className={`mt-1 block break-words text-xs ${texto2}`}>{maiuscula(i.conta)}.</span>
            </li>
          );
        })}
      </ul>
    </Secao>
  );
}
