'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { apiLucro } from '@/lib/api-lucro';
import { comMaiuscula, diaBr, diaComSemana, emLista, emReais } from '@/lib/conciliacao';
import {
  emUnidades, haQuanto, ondePreencher, oQueFalta, quandoSubiu, textoDaCausa, textoDaSugestao, textoDaVolta, textoDoCusto, topoDoPrato,
  type Lugar, type PratoNaTela, type TelaDoLucro,
} from '@/lib/lucro-do-prato';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { ID_DA_LISTA } from './lista-de-pratos';
import { Valor } from './pecas';

// A GAVETA DO PRATO: quanto sobra em cada lugar, o que mudou no custo, o que o Regem faria e há quanto tempo o preço não sobe. O preço só muda
// pelo diálogo, com a prévia e o PIN; quem não muda preço vê a conta sem os botões.

/** Para onde o cursor volta quando o diálogo aberto daqui fecha e o botão que o abriu já saiu da tela. */
export const ID_DO_PRATO = 'lucro-prato';

type P = { p: PratoNaTela; t: TelaDoLucro };

function EmCadaLugar({ p, t }: P) {
  const custo = textoDoCusto(p);
  return (
    <Secao titulo="Quanto sobra em cada lugar">
      <ul className="space-y-2">
        {p.lugares.map((l) => {
          const c = l.conta;
          const pares: [string, React.ReactNode][] = [
            ['Preço', <Valor key="p">{emReais(l.preco)}</Valor>],
            ...(c
              ? ([
                  ['Taxa e imposto', <Valor key="t">{emReais(c.taxa + c.imposto)}</Valor>],
                  ['Embalagem e entrega', c.entrega ? <Valor key="e">{emReais(c.entrega)}</Valor> : 'Não tem'],
                ] as [string, React.ReactNode][])
              : []),
            ['Vendeu', <Valor key="v">{emUnidades(l.vendeu)}</Valor>],
          ];
          return (
            <li key={l.lugar} className={cn('rounded-lg border p-3 text-sm', c && c.sobra < 0 ? 'border-destructive bg-destructive/10' : 'border-border')}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                <b className="min-w-0 break-words">{t.textos.lugares[l.lugar].nome}</b>
                {c && (
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className={texto2}>{c.sobra < 0 ? 'Perde' : 'Sobra'}</span>
                    <Valor forte>{emReais(Math.abs(c.sobra))}</Valor>
                  </span>
                )}
              </div>
              <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
                {pares.map(([rotulo, valor]) => (
                  <div key={rotulo} className="min-w-0 flex-[1_1_8.5rem]">
                    <dt className={`text-xs ${texto2}`}>{rotulo}</dt>
                    <dd>{valor}</dd>
                  </div>
                ))}
              </dl>
            </li>
          );
        })}
      </ul>
      {custo && <p className={`break-words text-sm ${texto2}`}>{custo}</p>}
      {p.semPreco.length > 0 && (
        <p className={`break-words text-sm ${texto2}`}>Sem preço {emLista(p.semPreco.map((l) => t.textos.lugares[l].onde))}: preencha em &quot;Produtos e preços&quot;.</p>
      )}
    </Secao>
  );
}

function OQueMudou({ p, t }: P) {
  const m = p.mudou;
  if (!m) return null;
  return (
    <Secao titulo="O que mudou">
      <Pares>
        <Par rotulo="Quando">{diaComSemana(m.dia, t.hoje)}</Par>
        {m.causas.length > 0 && (
          <Par rotulo="O quê">
            {m.causas.map((c) => (
              <span key={`${c.itemId} ${c.dia}`} className="block break-words">
                {textoDaCausa(c, t.hoje)}
              </span>
            ))}
          </Par>
        )}
        <Par rotulo="Custo do prato">
          De <Valor>{emReais(m.de)}</Valor> para <Valor>{emReais(m.para)}</Valor>
        </Par>
      </Pares>
    </Secao>
  );
}

function OQueEuFaria({ p, t }: P) {
  const s = p.sugestao;
  const onde = (l: Lugar) => t.textos.lugares[l].onde;
  return (
    <Secao titulo="O que eu faria">
      {s && 'para' in s ? (
        <Pares>
          <Par rotulo="Mudar">
            Só {onde(s.lugar)}, de <Valor>{emReais(s.de)}</Valor> para <Valor>{emReais(s.para)}</Valor>
          </Par>
          <Par rotulo="Passa a deixar">
            <Valor>{emReais(s.deixa)}</Valor> em cada um
          </Par>
          <Par rotulo="Se vender igual">{textoDaVolta(s.volta)}</Par>
          <Par rotulo="Nos outros lugares">{s.tambem.length ? `${comMaiuscula(emLista(s.tambem.map(onde)))} muda junto` : 'Não muda'}</Par>
        </Pares>
      ) : (
        <p className="break-words text-sm">
          {s ? textoDaSugestao(s) : p.falta ? `${oQueFalta(p.falta)}. ${ondePreencher(p.falta).dica}` : p.tipo === 'sp' && p.destaque ? 'Já está em destaque no cardápio digital. Uma foto nova ajuda a vender.' : t.textos.tipos[p.tipo].fazer}
        </p>
      )}
      {p.variacao && <p className={`break-words text-sm ${texto2}`}>O preço de cada variação muda em Cadastros › Cardápio.</p>}
    </Secao>
  );
}

function OPreco({ p, t, aoVoltar }: P & { aoVoltar: () => void }) {
  const { rotulo, valor } = quandoSubiu(p.preco);
  return (
    <Secao titulo="O preço">
      <Pares>
        <Par rotulo={rotulo}>{valor}</Par>
        <Par rotulo="Faz">{haQuanto(p.preco)}</Par>
      </Pares>
      {p.volta && t.pode.mudar && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
          <span className="min-w-0 flex-1 basis-48 break-words">O preço mudou por aqui. Dá para voltar até {diaBr(p.volta.ate, t.hoje)}.</span>
          <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={aoVoltar}>
            Voltar ao preço de antes
          </Button>
        </div>
      )}
    </Secao>
  );
}

export function GavetaDoPrato({ p, t, aoFechar, aoMudarOPreco, aoVoltar, aoVerEmProdutos, aoReler }: P & {
  aoFechar: () => void;
  aoMudarOPreco: (lugar: Lugar, para: number | null) => void;
  aoVoltar: () => void;
  aoVerEmProdutos: () => void;
  aoReler: () => void;
}) {
  const [indo, setIndo] = useState<'deixar' | 'destaque' | null>(null);
  const topo = topoDoPrato(p, t.textos);
  const s = p.sugestao;
  const mudaPreco = t.pode.mudar && !p.variacao && s && ('para' in s || s.porque === 'demais') ? s : null;
  const daPromocao = !!s && 'porque' in s && s.porque === 'promocao';

  const fazer = async (qual: 'deixar' | 'destaque', chamar: () => Promise<string>) => {
    if (indo) return;
    setIndo(qual);
    try {
      toast.success(await chamar(), 6000);
      aoReler();
      aoFechar();
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui guardar agora. Tente de novo.'));
      setIndo(null);
    }
  };
  const deixarAssim = () => fazer('deixar', async () => `Combinado. ${p.nome} volta a aparecer aqui em ${diaComSemana((await apiLucro.deixar(p.id)).ate, t.hoje)}.`);
  const porEmDestaque = () =>
    fazer('destaque', async () => {
      await api.atualizarProduto(p.produtoId, { destaque: true });
      return `Pronto: ${p.nome} está em destaque no cardápio digital.`;
    });

  // Um botão principal só, o do que resolve; os outros ficam ao lado.
  const onde = p.falta && ondePreencher(p.falta);
  const paraDestacar = t.pode.mudar && p.tipo === 'sp' && p.noCardapio && !p.destaque;
  const cheio = cn(buttonVariants(), BOTAO_DO_PE);
  return (
    <Gaveta
      titulo={p.nome}
      aoFechar={aoFechar}
      voltarPara={ID_DA_LISTA}
      media
      rodape={
        <>
          {t.pode.mudar && s && !p.adiadoAte && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => void deixarAssim()}>
              {indo === 'deixar' ? 'Um instante…' : 'Deixar assim'}
            </Button>
          )}
          {!onde && !p.variacao && (
            <Button type="button" variant={mudaPreco || paraDestacar || daPromocao ? 'outline' : 'default'} className={BOTAO_DO_PE} onClick={aoVerEmProdutos}>
              Ver em Produtos e preços
            </Button>
          )}
          {(p.variacao || daPromocao) && !onde && (
            <Link href="/produtos" className={cheio}>
              {daPromocao ? 'Rever a promoção' : 'Abrir o cardápio'}
            </Link>
          )}
          {onde && (
            <Link href={onde.href} className={cheio}>
              {onde.rotulo}
            </Link>
          )}
          {paraDestacar && (
            <Button type="button" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => void porEmDestaque()}>
              {indo === 'destaque' ? 'Um instante…' : 'Pôr em destaque'}
            </Button>
          )}
          {mudaPreco && (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoMudarOPreco(mudaPreco.lugar, 'para' in mudaPreco ? mudaPreco.para : null)}>
              Mudar o preço
            </Button>
          )}
        </>
      }
    >
      <div id={ID_DO_PRATO} tabIndex={-1} className="space-y-4 outline-none">
        <p className={`break-words text-sm ${texto2}`}>{p.grupo ?? 'Sem grupo'}</p>
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        {p.adiadoAte && <Faixa tom="neutro">Fica assim até {diaComSemana(p.adiadoAte, t.hoje)}, e aí volta a aparecer em &quot;O que pede você&quot;.</Faixa>}
        <EmCadaLugar p={p} t={t} />
        <OQueMudou p={p} t={t} />
        <OQueEuFaria p={p} t={t} />
        <OPreco p={p} t={t} aoVoltar={aoVoltar} />
      </div>
    </Gaveta>
  );
}
