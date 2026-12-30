'use client';

import Link from 'next/link';
import { emLista, emReais } from '@/lib/conciliacao';
import {
  ate3, faixaDoPrejuizo, formasSemTaxa, linhaDoPedido, ondePreencher, oQueFalta, plural, semTaxasSalvas, textoDoTotal, type PratoNaTela, type TelaDoLucro,
} from '@/lib/lucro-do-prato';
import { Bloco } from '@/components/conciliacao/quadro';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { LinhaDoQuadro, LINK_DE_BOTAO, Valor } from './pecas';

// OS QUADROS ACIMA DA LISTA (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`): o prato que dá prejuízo, o que pede uma decisão e quanto
// sobrou em cada lugar. Os números e a ordem são do servidor.

export function FaixaDoPrejuizo({ t }: { t: TelaDoLucro }) {
  if (!t.perde) return null;
  const { titulo, texto } = faixaDoPrejuizo(t.perde, t.textos);
  return (
    <Faixa tom="critico" titulo={titulo}>
      {texto}
    </Faixa>
  );
}

export function OQuePedeVoce({ t, aoVer, aoReajustar }: { t: TelaDoLucro; aoVer: (prato: string) => void; aoReajustar: () => void }) {
  const linhas = t.pedem.flatMap((p) => linhaDoPedido(p, t) ?? []);
  return (
    <Bloco titulo="O que pede você">
      {linhas.length === 0 ? (
        <p className="text-sm">Nada pede você agora.{t.pratos.some((p) => p.adiadoAte) && ' Os pratos que você deixou assim voltam no dia combinado.'}</p>
      ) : (
        <ol className="divide-y divide-border">
          {linhas.map((l, i) => (
            <LinhaDoQuadro key={l.chave} n={i + 1} titulo={l.titulo} texto={l.texto}>
              <Button type="button" size="sm" variant="outline" aria-label={`Ver: ${l.titulo}`} onClick={() => (l.prato ? aoVer(l.prato) : aoReajustar())}>
                Ver
              </Button>
            </LinhaDoQuadro>
          ))}
        </ol>
      )}
      {t.pedemMais > 0 && <p className={`break-words text-sm ${texto2}`}>{plural(t.pedemMais, 'prato também pede', 'pratos também pedem')} você: a conta de cada um está na lista abaixo.</p>}
    </Bloco>
  );
}

export function QuantoSobrou({ t, aoVerSemCusto, aoAbrirTaxas }: {
  t: TelaDoLucro;
  /** Filtra a lista por "Falta o custo". */
  aoVerSemCusto: () => void;
  /** Nulo para quem não muda as taxas. */
  aoAbrirTaxas: (() => void) | null;
}) {
  const semTaxas = semTaxasSalvas(t);
  const formas = formasSemTaxa(t);
  return (
    <Bloco titulo="Quanto sobrou em 30 dias">
      <ul className="divide-y divide-border">
        {t.totais.lugares.map((l) => (
          <li key={l.lugar} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm first:pt-0">
            <span className="min-w-0 flex-1 basis-48">
              <b className="block break-words">{t.textos.lugares[l.lugar].nome}</b>
              <span className="block break-words">{textoDoTotal(l)}</span>
            </span>
            <Valor forte>{emReais(l.sobrou)}</Valor>
          </li>
        ))}
        <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm last:pb-0">
          <b className="min-w-0 break-words">Tudo junto</b>
          <Valor forte>{emReais(t.totais.sobrou)}</Valor>
        </li>
      </ul>
      <p className={`break-words text-sm ${texto2}`}>
        O preço e o custo de hoje, vezes o que vendeu. Antes do aluguel, dos salários e das outras contas da loja.
      </p>
      {t.semCusto > 0 && (
        <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
          <span className="min-w-0 flex-1 basis-56 break-words">
            {plural(t.semCusto, 'prato ficou', 'pratos ficaram')} fora desta conta: falta o custo.
          </span>
          <Button type="button" size="sm" variant="outline" onClick={aoVerSemCusto}>
            Ver quais
          </Button>
        </p>
      )}
      {semTaxas.length > 0 && (
        <Faixa tom="aviso" titulo="Confira as taxas desta conta">
          <p>{emLista(semTaxas)}: ninguém salvou as taxas ainda, e a conta usa as de referência.</p>
          {aoAbrirTaxas && (
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={aoAbrirTaxas}>
              Conferir as taxas
            </Button>
          )}
        </Faixa>
      )}
      {formas.length > 0 && (
        <p className={`break-words text-sm ${texto2}`}>
          {ate3(formas)}: sem a taxa combinada, a conta usa a da maquininha. A combinada se diz em Financeiro › Formas de pagamento.
        </p>
      )}
    </Bloco>
  );
}

const OS_DE_CIMA = 10;

/** Nenhum prato tem o custo: a conta começa pelos que mais vendem. */
export function NenhumCusto({ pratos }: { pratos: readonly PratoNaTela[] }) {
  const maisVendidos = [...pratos].sort((a, b) => b.vendeu - a.vendeu || a.nome.localeCompare(b.nome, 'pt-BR')).slice(0, OS_DE_CIMA);
  return (
    <>
      <Faixa tom="info" titulo="Falta o custo dos pratos">
        Sem a ficha técnica, não dá para dizer quanto sobra. Comece pelos {OS_DE_CIMA} que mais vendem.
      </Faixa>
      <Bloco titulo={maisVendidos.length < OS_DE_CIMA ? 'Por onde começar' : `Os ${OS_DE_CIMA} que mais vendem`}>
        <ol className="divide-y divide-border">
          {maisVendidos.map((p, i) => {
            const onde = p.falta && ondePreencher(p.falta);
            return (
              <LinhaDoQuadro key={p.id} n={i + 1} titulo={p.nome} texto={`Vendeu ${plural(p.vendeu, 'unidade', 'unidades')} em 30 dias.${p.falta ? ` ${oQueFalta(p.falta)}.` : ''}`}>
                {onde && (
                  <Link href={onde.href} className={LINK_DE_BOTAO} aria-label={`${onde.rotulo}: ${p.nome}`}>
                    {onde.rotulo}
                  </Link>
                )}
              </LinhaDoQuadro>
            );
          })}
        </ol>
      </Bloco>
    </>
  );
}

export function NenhumPrato() {
  return (
    <Card className="space-y-3 p-6 text-sm">
      <p className="font-semibold">Nenhum produto à venda com preço ainda.</p>
      <p>Cadastre o produto e o preço em Cadastros › Cardápio, e ele aparece aqui com quanto sobra.</p>
      <Link href="/produtos" className={LINK_DE_BOTAO}>
        Abrir o cardápio
      </Link>
    </Card>
  );
}
