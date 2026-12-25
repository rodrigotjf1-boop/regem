'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLeitura } from '@/components/relatorios/leitura';
import { AvisoDeAtualizacao, ErroDeLeitura } from '@/components/relatorios/pecas';
import { Button } from '@/components/ui/button';
import { ListaDados, Selo, brl, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import { tomDoTeste, type LinhaDoTeste, type NotaDeTeste, type OndeFica } from '@/lib/conferencia-fiscal';
import { DialogoFazerTeste } from './dialogo-fazer-teste';
import { Faixa } from './faixa';
import { Fontes } from './fontes';

const TOPO = 'nota-de-teste-topo';

/**
 * A nota de teste de uma loja (FR-8), só para o presidente: uma nota sem valor fiscal, com um produto de cada tipo e os impostos novos. O
 * resultado, a conta refeita linha por linha e o motivo de parar vêm prontos do servidor.
 */
export function GavetaDaNotaDeTeste({ loja, recarga, aoFechar, aoMudar, aoAbrirProduto }: {
  loja: { id: string; nome: string };
  recarga: number;
  aoFechar: () => void;
  aoMudar: () => void;
  aoAbrirProduto: (p: { id: string; nome: string }) => void;
}) {
  const leitura = useLeitura(() => apiConferenciaFiscal.notaDeTeste(loja.id), loja.id, true, recarga);
  const d = leitura.dados;
  const [antes, setAntes] = useState<string[] | null>(null);
  return (
    <>
      <Gaveta
        titulo={`Nota de teste · ${loja.nome}`}
        aoFechar={aoFechar}
        media
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {d && (
              <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={!!d.impede} onClick={() => setAntes(d.antes)}>
                {d.ultima.estado === 'nunca' ? 'Fazer a nota de teste' : 'Fazer de novo'}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-5 text-sm">
          {leitura.semAcesso ? (
            <p role="alert">A nota de teste é do presidente.</p>
          ) : leitura.erro ? (
            <ErroDeLeitura oQue="a nota de teste" motivo={leitura.erro} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
          ) : !d ? (
            <SkeletonList rows={4} />
          ) : (
            <>
              {leitura.falhaAoAtualizar && (
                <AvisoDeAtualizacao oQue="a nota de teste" motivo={leitura.falhaAoAtualizar} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
              )}
              <Corpo d={d} aoAbrirProduto={aoAbrirProduto} />
            </>
          )}
        </div>
      </Gaveta>
      {antes && <DialogoFazerTeste lojaId={loja.id} antes={antes} aoFechar={() => setAntes(null)} aoMudar={aoMudar} voltarPara={TOPO} />}
    </>
  );
}

function Corpo({ d, aoAbrirProduto }: { d: NotaDeTeste; aoAbrirProduto: (p: { id: string; nome: string }) => void }) {
  const { ultima, impede } = d;
  const produto = ultima.produto;
  return (
    <>
      <Faixa id={TOPO} tom={tomDoTeste(ultima)} titulo={ultima.titulo} texto={ultima.texto}>
        {(produto || ultima.onde) && (
          <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            {produto && (
              <Button type="button" variant="outline" size="sm" onClick={() => aoAbrirProduto(produto)}>
                Abrir o produto
              </Button>
            )}
            {ultima.onde && <Atalho onde={ultima.onde} />}
          </span>
        )}
      </Faixa>
      {impede && (
        <Faixa tom="aviso" titulo="Ainda não dá para fazer a nota de teste" texto={impede.texto}>
          {impede.onde && <Atalho onde={impede.onde} />}
        </Faixa>
      )}

      {d.linhas.length > 0 && (
        <section className="space-y-2" aria-labelledby="nota-de-teste-itens">
          <h3 id="nota-de-teste-itens" className="font-display text-base font-semibold">
            O que vai na nota
          </h3>
          <Itens d={d} />
          <p className={texto2}>O IBS e a CBS já estão dentro do DAS: a nota só mostra quanto é. O cliente não paga nada a mais.</p>
        </section>
      )}

      {d.aliquota.length > 0 && (
        <section className="space-y-2" aria-labelledby="nota-de-teste-aliquota">
          <h3 id="nota-de-teste-aliquota" className="font-display text-base font-semibold">
            De onde sai a alíquota
          </h3>
          <dl className="divide-y divide-border">
            {d.aliquota.map((a) => (
              <div key={a.rotulo} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2">
                <dt className="min-w-0 break-words font-semibold">
                  {a.rotulo}
                  {a.detalhe && <span className={`block font-normal ${texto2}`}>{a.detalhe}</span>}
                </dt>
                <dd className="font-mono">{a.valor}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <section className="space-y-2" aria-labelledby="nota-de-teste-perguntas">
        <h3 id="nota-de-teste-perguntas" className="font-display text-base font-semibold">
          Duas perguntas, e as duas precisam de sim
        </h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <b>A SEFAZ aceita?</b> Ela confere o formato, a assinatura e os códigos.
          </li>
          <li>
            <b>A conta está certa?</b> O Regem refaz a conta pela regra oficial, linha por linha. A SEFAZ ainda não recusa a falta dos campos
            novos, então o &quot;aceita&quot; sozinho não basta.
          </li>
        </ul>
        <Fontes fontes={d.fontes} />
      </section>
    </>
  );
}

const Atalho = ({ onde }: { onde: OndeFica }) => (
  <Link href={onde.rota} className="inline-flex min-h-10 items-center rounded font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    {onde.texto}
  </Link>
);

const valor = (centavos: number | null) => <span className="font-mono">{centavos == null ? '—' : brl(centavos / 100)}</span>;

type LinhaNaTela = LinhaDoTeste & { chave: string };

function Itens({ d }: { d: NotaDeTeste }) {
  const linhas: LinhaNaTela[] = d.linhas.map((l, i) => ({ ...l, chave: `item-${i}` }));
  if (d.total) linhas.push({ ...d.total, chave: 'total', nome: 'Total', quantidade: 0, classificacao: null });
  return (
    <ListaDados<LinhaNaTela>
      legenda="A nota de teste, linha por linha"
      linhas={linhas}
      chave={(l) => l.chave}
      nome={(l) => l.nome}
      colunas={[
        { titulo: 'Item', celula: (l) => <b className="break-words">{l.quantidade ? `${l.quantidade} × ${l.nome}` : l.nome}</b> },
        { titulo: 'Valor', celula: (l) => valor(l.valorCentavos) },
        {
          titulo: 'Classificação',
          celula: (l) =>
            l.classificacao ? (
              <>
                <span className="font-mono">{l.classificacao.codigo}</span>
                <span className={`block text-xs ${texto2}`}>{l.classificacao.nome}</span>
              </>
            ) : (
              '—'
            ),
        },
        { titulo: 'CBS', celula: (l) => valor(l.cbsCentavos) },
        { titulo: 'IBS', celula: (l) => valor(l.ibsCentavos) },
        { titulo: 'Regra oficial', celula: (l) => (l.igual == null ? '—' : <Selo tom={l.igual ? 'ok' : 'critico'}>{l.igual ? 'Igual' : 'Diferente'}</Selo>) },
      ]}
    />
  );
}
