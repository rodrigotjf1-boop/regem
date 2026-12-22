'use client';

import { useId, useState } from 'react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { cn } from '@/lib/utils';
import { corpoDoConjunto, paraGuardar, textoDoGuardado, textoDoGuardar, type FalaDoRegem, type Guardado } from '@/lib/conversa-da-escala';
import { periodo, valeDaRegra } from '@/lib/regras-da-escala';

// "ENTENDI ASSIM" (protótipo, "Montar pela conversa"): o que o Regem entendeu de uma mensagem, em cartões. Cada regra tem a própria
// caixa; as marcadas viram regra da loja no "Está certo", numa gravação só, e as que elas trocam ficam pausadas.

const CARTAO = 'flex min-w-0 items-start gap-2 rounded-md border bg-card px-3 py-2 text-sm';

export function CartoesDaFala({
  fala,
  lojaId,
  ultima,
  comPeriodo,
  aoMarcar,
  aoGuardar,
  aoCorrigir,
}: {
  fala: FalaDoRegem;
  lojaId: string;
  /** Só na última fala há "Do meu jeito". */
  ultima: boolean;
  /** Em "Montar escala", o período e quem fica de fora preenchem o formulário; em "Nova regra", não. */
  comPeriodo: boolean;
  aoMarcar: (qual: string, marcado: boolean) => void;
  aoGuardar: (g: Guardado) => void;
  aoCorrigir: () => void;
}) {
  const id = useId();
  const [guardando, setGuardando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const p = paraGuardar(fala);
  const quantas = p.regras.length + p.trocas.length;
  const haOQueGuardar = !fala.guardado && (fala.cartoes.some((c) => c.situacao === 'esperando' && !c.jaVale) || fala.trocas.some((t) => t.situacao === 'esperando'));

  async function guardar() {
    if (guardando || !quantas) return;
    setGuardando(true);
    setErro(null);
    try {
      const r = await api.escalaGuardarRegras({ lojaId, ...corpoDoConjunto(fala) });
      aoGuardar({ criadas: r.criadas, jaValiam: r.jaValiam, pausadas: r.pausadas });
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : 'Não deu para guardar agora. Tente de novo.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="mt-2 space-y-2">
      <ul className="space-y-1.5">
        {comPeriodo && fala.periodo && (
          <li className={cn(CARTAO, 'border-border')}>
            <span className="min-w-0 break-words">
              <b>Período</b> · {periodo(fala.periodo.de, fala.periodo.ate)} <span className={`text-xs ${texto2}`}>já preenchido em &quot;O que vai ser montado&quot;</span>
            </span>
          </li>
        )}
        {comPeriodo && fala.semEstas.length > 0 && (
          <li className={cn(CARTAO, 'border-border')}>
            <span className="min-w-0 break-words">
              <b>Fica fora desta montagem</b> · {fala.semEstas.map((x) => x.nome).join(', ')} <span className={`text-xs ${texto2}`}>já desmarcada em &quot;Quem entra&quot;</span>
            </span>
          </li>
        )}
        {fala.cartoes.map((c) => {
          const escolhe = c.situacao === 'esperando' && !c.jaVale && !fala.guardado;
          const texto = (
            <span className="min-w-0 space-y-1 break-words">
              <span className={cn('block', c.situacao === 'saiu' && 'line-through')}>
                <b>{c.nomeDoTipo}</b> · {c.resumo}
              </span>
              <span className={`flex flex-wrap items-center gap-1.5 text-xs ${texto2}`}>
                {c.jaVale && <Selo>já vale</Selo>}
                {c.situacao === 'guardado' && <Selo tom="ok">guardada</Selo>}
                {c.situacao === 'saiu' && <Selo>não entrou</Selo>}
                {c.origem === 'sugestao' && <Selo tom="info">sugestão do Regem</Selo>}
                {!c.forcaFixa && (c.forca === 'preferencia' ? <Selo tom="aviso">preferência</Selo> : <span>obrigatória</span>)}
                {valeDaRegra(c) && <span>{valeDaRegra(c)}</span>}
              </span>
            </span>
          );
          return (
            <li key={c.codigo}>
              {escolhe ? (
                <label className={cn(CARTAO, 'cursor-pointer focus-within:ring-2 focus-within:ring-ring', c.marcado ? 'border-foreground' : 'border-input')}>
                  <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none accent-primary" checked={c.marcado} disabled={guardando} onChange={(e) => aoMarcar(c.codigo, e.target.checked)} />
                  {texto}
                </label>
              ) : (
                <div className={cn(CARTAO, 'border-border')}>{texto}</div>
              )}
            </li>
          );
        })}
        {fala.trocas.map((t) => {
          const texto = (
            <span className="min-w-0 break-words">
              <b>{t.situacao === 'guardado' ? 'Deixou de valer' : 'Deixa de valer'}</b> · {t.nomeDoTipo}: {t.resumo}
              {t.situacao === 'saiu' && <span className={`block text-xs ${texto2}`}>continua valendo</span>}
            </span>
          );
          return (
            <li key={`troca-${t.id}`}>
              {t.situacao === 'esperando' && !fala.guardado ? (
                <label className={cn(CARTAO, 'cursor-pointer focus-within:ring-2 focus-within:ring-ring', t.marcado ? 'border-warn' : 'border-input')}>
                  <input type="checkbox" className="mt-0.5 h-4 w-4 flex-none accent-primary" checked={t.marcado} disabled={guardando} onChange={(e) => aoMarcar(t.id, e.target.checked)} />
                  {texto}
                </label>
              ) : (
                <div className={cn(CARTAO, 'border-border')}>{texto}</div>
              )}
            </li>
          );
        })}
        {fala.naoVirouRegra.map((x, i) => (
          <li key={`nao-${i}`} className={cn(CARTAO, 'border-warn bg-warn/10')}>
            <span className="min-w-0 break-words">
              <b>Não virou regra</b>
              {x.frase ? ` · "${x.frase}"` : ''}
              <span className="block">{x.motivo}</span>
            </span>
          </li>
        ))}
      </ul>
      {fala.pergunta && <p className="break-words font-semibold">{fala.pergunta}</p>}
      {fala.guardado && (
        <p role="status" className="break-words text-sm font-semibold">
          ✓ {textoDoGuardado(fala.guardado)}
        </p>
      )}
      {erro && (
        <p role="alert" id={`${id}-erro`} className="break-words rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          {erro}
        </p>
      )}
      {haOQueGuardar && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" className="h-auto min-h-11 whitespace-normal" disabled={guardando || !quantas} aria-describedby={erro ? `${id}-erro` : undefined} onClick={() => void guardar()}>
            {guardando ? 'Guardando…' : quantas ? textoDoGuardar(p.regras.length, p.trocas.length) : 'Marque o que está certo'}
          </Button>
          {ultima && (
            <Button type="button" size="sm" variant="outline" disabled={guardando} onClick={aoCorrigir}>
              Do meu jeito
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
