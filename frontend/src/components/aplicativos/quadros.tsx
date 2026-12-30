'use client';

import { ehDeUmToque, horaDaPausa, type AppPausado, type LojaAgora, type PausaDaLoja, type Pedido, type Quadro } from '@/lib/lojas-nos-aplicativos';
import { Bloco } from '@/components/conciliacao/quadro';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { LinhaDoQuadro } from '@/components/lucro/pecas';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';

// OS QUADROS ACIMA DA LISTA: o mais grave na faixa, o que pede a pessoa com o botão que resolve, e como cada loja está agora em cada
// aplicativo. As frases e a ordem são do servidor.

export function FaixaDoTopo({ q }: { q: Quadro }) {
  if (!q.faixa) return null;
  return (
    <Faixa tom="critico" titulo={q.faixa.titulo}>
      {q.faixa.texto}
    </Faixa>
  );
}

export function OQuePedeVoce({ q, ocupada, aoVer, aoArrumar }: { q: Quadro; ocupada: (id: string) => boolean; aoVer: (id: string) => void; aoArrumar: (id: string) => void }) {
  const clicar = (p: Pedido) => (ehDeUmToque(p.botao.acao) ? aoArrumar(p.id) : aoVer(p.id));
  return (
    <Bloco titulo="O que pede você">
      {q.pedem.length === 0 ? (
        <p className="break-words text-sm">Nada pede você agora.</p>
      ) : (
        <ol className="divide-y divide-border">
          {q.pedem.map((p, i) => (
            <LinhaDoQuadro key={p.id} n={i + 1} titulo={p.titulo} texto={p.texto}>
              <Button type="button" size="sm" variant={p.botao.principal ? 'default' : 'outline'} disabled={ocupada(p.id)} aria-label={`${p.botao.rotulo}: ${p.titulo}`} onClick={() => clicar(p)}>
                {ocupada(p.id) ? 'Um instante…' : p.botao.rotulo}
              </Button>
            </LinhaDoQuadro>
          ))}
        </ol>
      )}
    </Bloco>
  );
}

const TOM = { ok: 'ok', warn: 'aviso', crit: 'critico', neu: 'neutro' } as const;
function UmaLoja({ l }: { l: LojaAgora }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm first:pt-0">
      <span className="min-w-0 flex-1 basis-56">
        <b className="block break-words">{l.nome}</b>
        <span className="block break-words">{l.texto}</span>
      </span>
      <Selo tom={TOM[l.chip.tom]} quebrar>
        {l.chip.texto}
      </Selo>
    </li>
  );
}

const COMO_ESTA: Record<AppPausado['situacao'], (p: AppPausado) => string> = {
  pedida: () => 'Pedi a pausa, e o aplicativo ainda não respondeu.',
  feita: () => 'O aplicativo confirmou.',
  recusada: (p) => `O aplicativo não aceitou a pausa.${p.motivo ? ` ${p.motivo}` : ''}`,
};

export function OsAplicativosAgora({ q, ocupada, aoReabrir, aoPausar }: { q: Quadro; ocupada: (id: string) => boolean; aoReabrir: (p: AppPausado) => void; aoPausar: (p: PausaDaLoja) => void }) {
  const { pausa } = q;
  return (
    <Bloco titulo="Os aplicativos agora">
      <ul className="divide-y divide-border">
        {q.agora.map((l) => (
          <UmaLoja key={l.id} l={l} />
        ))}
      </ul>
      {!!pausa?.pausados.length && (
        <ul className="divide-y divide-border border-t border-border" aria-label="Pausados pelo Regem">
          {pausa.pausados.map((p) => (
            <li key={p.aplicativo} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
              <span className="min-w-0 flex-1 basis-56">
                <b className="block break-words">
                  {p.nome}: pausa até {horaDaPausa(p.ate)}
                </b>
                <span className="block break-words">{COMO_ESTA[p.situacao](p)}</span>
              </span>
              <Button type="button" size="sm" variant="outline" disabled={ocupada(`reabrir ${p.aplicativo}`)} aria-label={`Reabrir: ${p.nome}`} onClick={() => aoReabrir(p)}>
                {ocupada(`reabrir ${p.aplicativo}`) ? 'Um instante…' : 'Reabrir'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className={`break-words text-sm ${texto2}`}>{q.dica}</p>
      {!!pausa?.pausaveis.length && (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => aoPausar(pausa)}>
          Pausar a loja
        </Button>
      )}
    </Bloco>
  );
}

/** O que não deu para ler agora: a tela é a da última leitura, e nada muda sozinho. */
export function NaoRespondeu({ avisos, lendo, aoOlhar }: { avisos: readonly string[]; lendo: boolean; aoOlhar: () => void }) {
  if (!avisos.length) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
      <ul className="min-w-0 flex-1 basis-72 space-y-1">
        {avisos.map((a) => (
          <li key={a} className="break-words">
            {a}
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" size="sm" disabled={lendo} onClick={aoOlhar}>
        {lendo ? 'Olhando…' : 'Tentar de novo'}
      </Button>
    </div>
  );
}
