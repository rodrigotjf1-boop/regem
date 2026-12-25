'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2, type Tom } from '@/components/ui/lista';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCozinha } from '@/lib/api-cozinha';
import { TOM_DO_QUE_ESFRIA, emFrase, type AbaDaCozinha, type AmostraNaTela, type Comida, type EsfriamentoNaTela } from '@/lib/cozinha';
import type { EstadoDaFila } from '@/lib/fila-do-aparelho';
import { toast } from '@/lib/toast';
import { DialogoDaComida } from './comida';
import { medirOQueEsfria, type AlvoDeMedir } from './dialogo-medir';
import { DialogoDasAmostras, DialogoDescartar, DialogoDoOleo, DialogoEsfriar, DialogoTirarDaLista } from './dialogos-da-cozinha';
import { grauGuardado, quandoFoi } from './fila-guardada';
import type { OndeSeMede } from './pecas';

// NA COZINHA AGORA (protótipo `mockups/regem-seguranca-dos-alimentos.html`): a comida que está esfriando, com o tempo que falta, o óleo da
// fritadeira, contado pelas porções vendidas, e as amostras do almoço por quilo, com o dia de descartar. O óleo e as amostras só aparecem
// na loja que os usa.

type NaCozinha = NonNullable<AbaDaCozinha['naCozinha']>;
type Aberto =
  | { tipo: 'esfriar' }
  | { tipo: 'tirar'; x: EsfriamentoNaTela }
  | { tipo: 'comida'; x: EsfriamentoNaTela; comida: Comida }
  | { tipo: 'oleo' }
  | { tipo: 'amostras' }
  | { tipo: 'descartar'; a: AmostraNaTela };

export function NaCozinhaAgora({
  d,
  onde,
  fila,
  podeMudar,
  aoMedir,
  aoMudar,
}: {
  d: NaCozinha;
  onde: OndeSeMede;
  fila: EstadoDaFila;
  podeMudar: boolean;
  aoMedir: (alvo: AlvoDeMedir) => void;
  aoMudar: () => void;
}) {
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [imprimindo, setImprimindo] = useState<string | null>(null);
  const quadro = { aoFechar: () => setAberto(null), aoMudar };

  async function etiquetas(a: AmostraNaTela) {
    if (imprimindo) return;
    setImprimindo(a.id);
    try {
      toast.success((await apiCozinha.etiquetas(a.id)).texto);
    } catch (e) {
      // Sem resposta, as etiquetas podem ter ido: mandar de novo imprimiria outras.
      if (e instanceof ApiError && e.status === 0) toast.info('Sem resposta do servidor. Veja se as etiquetas saíram antes de mandar de novo.', 9000);
      else toast.error(handleApiError(e, 'Não consegui mandar as etiquetas agora. Tente de novo.'), 9000);
    } finally {
      setImprimindo(null);
    }
  }

  const vazia = !d.esfriando.length && !d.oleo && !d.amostras.length;
  return (
    <Card className="min-w-0 space-y-1 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold">Na cozinha agora</h2>
        <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ tipo: 'esfriar' })}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Comida esfriando
        </Button>
      </div>
      {vazia && <p className={`py-2 text-sm ${texto2}`}>Nada esfriando agora.</p>}
      <ul className="divide-y divide-border">
        {d.esfriando.map((x) => (
          <OQueEsfria key={x.id} x={x} fila={fila} aoMedir={() => aoMedir(medirOQueEsfria(x))} aoAbrir={setAberto} />
        ))}
        {d.oleo && (
          <Item
            titulo="Óleo da fritadeira"
            selo={d.oleo.rotulo ? { tom: d.oleo.situacao === 'passou' ? 'aviso' : 'ok', texto: d.oleo.rotulo } : null}
            botoes={
              <Button type="button" size="sm" variant="outline" aria-label="Anotar: óleo da fritadeira" onClick={() => setAberto({ tipo: 'oleo' })}>
                Anotar
              </Button>
            }
          >
            {d.oleo.texto}
          </Item>
        )}
        {d.amostras.map((a) => (
          <Item
            key={a.id}
            titulo={a.titulo}
            botoes={
              <>
                <Button type="button" size="sm" variant="outline" disabled={imprimindo !== null} aria-label={`Etiquetas: ${emFrase(a.titulo)}`} onClick={() => void etiquetas(a)}>
                  {imprimindo === a.id ? 'Mandando…' : 'Etiquetas'}
                </Button>
                {a.podeDescartar && (
                  <Button type="button" size="sm" variant="outline" aria-label={`Descartei: ${emFrase(a.titulo)}`} onClick={() => setAberto({ tipo: 'descartar', a })}>
                    Descartei
                  </Button>
                )}
              </>
            }
          >
            {a.texto}
          </Item>
        ))}
      </ul>
      {d.amostra && (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => setAberto({ tipo: 'amostras' })}>
          Anotar as amostras do almoço
        </Button>
      )}
      {!d.oleo && podeMudar && <p className={`break-words pt-1 text-xs ${texto2}`}>Para eu contar o óleo da fritadeira, escolha o que vai nela em Configurações › Cozinha e alimentos.</p>}

      {aberto?.tipo === 'esfriar' && <DialogoEsfriar onde={onde} {...quadro} />}
      {aberto?.tipo === 'tirar' && <DialogoTirarDaLista x={aberto.x} {...quadro} />}
      {aberto?.tipo === 'comida' && <DialogoDaComida x={aberto.x} comida={aberto.comida} {...quadro} />}
      {aberto?.tipo === 'oleo' && d.oleo && <DialogoDoOleo oleo={d.oleo} onde={onde} {...quadro} />}
      {aberto?.tipo === 'amostras' && d.amostra && <DialogoDasAmostras regra={d.amostra} onde={onde} {...quadro} />}
      {aberto?.tipo === 'descartar' && <DialogoDescartar id={aberto.a.id} titulo={aberto.a.titulo} pratos={aberto.a.pratos} {...quadro} />}
    </Card>
  );
}

function OQueEsfria({ x, fila, aoMedir, aoAbrir }: { x: EsfriamentoNaTela; fila: EstadoDaFila; aoMedir: () => void; aoAbrir: (a: Aberto) => void }) {
  const { comida } = x;
  const guardadas = fila.itens.filter((m) => m.alvo === 'esfriamento' && m.alvoId === x.id && !m.recusa);
  return (
    <Item
      titulo={x.situacao === 'esfriando' ? `${x.nome}, esfriando` : x.nome}
      selo={{ tom: TOM_DO_QUE_ESFRIA[x.situacao], texto: x.resta }}
      botoes={
        <>
          {comida && (
            <Button type="button" size="sm" aria-label={`O que foi feito: ${emFrase(x.nome)}`} onClick={() => aoAbrir({ tipo: 'comida', x, comida })}>
              O que foi feito?
            </Button>
          )}
          {x.situacao !== 'chegou' && (
            <Button type="button" size="sm" variant={comida ? 'outline' : 'default'} aria-label={`Anotar a medida: ${emFrase(x.nome)}`} onClick={aoMedir}>
              Anotar
            </Button>
          )}
          {x.podeCancelar && (
            <Button type="button" size="sm" variant="outline" aria-label={`Tirar da lista: ${emFrase(x.nome)}`} onClick={() => aoAbrir({ tipo: 'tirar', x })}>
              Tirar da lista
            </Button>
          )}
        </>
      }
    >
      <span className="block">{x.texto}</span>
      <span className="block">{x.alvo}.</span>
      {guardadas.map((m) => (
        <span key={m.id} className="block font-semibold">
          {grauGuardado(m)}, guardada neste aparelho, {quandoFoi(m)}
        </span>
      ))}
    </Item>
  );
}

function Item({ titulo, selo = null, botoes, children }: { titulo: string; selo?: { tom: Tom; texto: string } | null; botoes: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-56">
        <b className="block break-words">{titulo}</b>
        <div className="break-words">{children}</div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {selo && (
          <Selo tom={selo.tom} quebrar>
            {selo.texto}
          </Selo>
        )}
        {botoes}
      </div>
    </li>
  );
}
