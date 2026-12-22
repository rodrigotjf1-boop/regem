'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { periodo, resumoDaConferencia, type Conferencia, type RegraConferida } from '@/lib/regras-da-escala';

// O RESULTADO DE "CONFERIR" (fase E1; protótipo `mockups/regem-escala-pela-conversa.html`, aba "Mudou alguma coisa", "Conferir a
// escala"): a lei de cada pessoa, as regras da loja (as não cumpridas com os dias, as cumpridas contadas) e o que falta no
// cadastro. Só mostra o que o servidor devolveu — nada é conferido aqui.

/** Quantos dias de uma regra aparecem antes do "Ver os outros". */
const DIAS_A_VISTA = 6;

function Ocorrencias({ r }: { r: RegraConferida }) {
  const [todas, setTodas] = useState(false);
  const lista = todas ? r.ocorrencias : r.ocorrencias.slice(0, DIAS_A_VISTA);
  const cortadas = r.total - r.ocorrencias.length;
  return (
    <>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
        {lista.map((o, i) => (
          <li key={`${o.data ?? ''}-${i}`} className="break-words">
            {o.msg}
          </li>
        ))}
      </ul>
      {r.ocorrencias.length > DIAS_A_VISTA && (
        <Button type="button" size="sm" variant="outline" className="mt-2" aria-expanded={todas} onClick={() => setTodas((v) => !v)}>
          {todas ? 'Mostrar menos' : `Ver os outros ${r.ocorrencias.length - DIAS_A_VISTA}`}
        </Button>
      )}
      {todas && cortadas > 0 && <p className={`mt-1 text-xs ${texto2}`}>E mais {cortadas}. Confira um período menor para ver todas.</p>}
    </>
  );
}

export function ResultadoDaConferencia({ c }: { c: Conferencia }) {
  const conferidas = c.regras.filter((r) => !r.semConferencia);
  const quebradas = conferidas.filter((r) => !r.cumprida && r.forca === 'obrigatoria');
  const preferencias = conferidas.filter((r) => !r.cumprida && r.forca === 'preferencia');
  const cumpridas = conferidas.filter((r) => r.cumprida).length;
  return (
    <div className="space-y-5">
      <div
        role="status"
        className={`rounded-md border-l-4 px-3 py-2 text-sm ${
          c.resumo.tudoCerto ? 'border-ok bg-ok/10' : c.resumo.bloqueios || c.resumo.regrasNaoCumpridas ? 'border-destructive bg-destructive/10' : 'border-warn bg-warn/10'
        }`}
      >
        <b className="block">
          {c.resumo.pessoas === 0
            ? 'Ninguém na escala desta loja no período.'
            : c.resumo.tudoCerto
              ? 'Tudo certo: a lei e as regras da loja foram cumpridas.'
              : `Achei ${resumoDaConferencia(c)}.`}
        </b>
        {c.loja.nome} · {periodo(c.de, c.ate)} · {c.resumo.pessoas} {c.resumo.pessoas === 1 ? 'pessoa conferida' : 'pessoas conferidas'}
      </div>

      <section className="space-y-2" aria-labelledby="conf-lei">
        <h3 id="conf-lei" className="font-display text-sm font-bold">
          Lei
        </h3>
        {c.lei.length === 0 ? (
          <p className="text-sm">Nenhum aviso: horas, folgas, dias seguidos, descanso e domingos.</p>
        ) : (
          <ul className="space-y-3">
            {c.lei.map((p) => (
              <li key={p.colaboradorId} className="rounded-lg border border-border p-3">
                <p className="break-words font-semibold">{p.nome}</p>
                <ul className="mt-1 space-y-1.5 text-sm">
                  {p.violacoes.map((v, i) => (
                    <li key={`${v.regra}-${i}`} className="flex flex-wrap items-start gap-2">
                      <Selo tom={v.nivel === 'bloqueio' ? 'critico' : 'aviso'}>{v.nivel === 'bloqueio' ? 'impede' : 'aviso'}</Selo>
                      <span className="min-w-0 flex-1 basis-56 break-words">{v.msg}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="conf-regras">
        <h3 id="conf-regras" className="font-display text-sm font-bold">
          Regras da loja
        </h3>
        {c.regras.length === 0 ? (
          <p className="text-sm">Nenhuma regra desta loja vale neste período.</p>
        ) : (
          <p className="text-sm">
            {cumpridas} de {conferidas.length} {conferidas.length === 1 ? 'cumprida' : 'cumpridas'}.
          </p>
        )}
        {[...quebradas, ...preferencias].map((r) => (
          <div key={r.regraId} className="rounded-lg border border-border p-3">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <Selo tom={r.forca === 'preferencia' ? 'aviso' : 'critico'}>{r.forca === 'preferencia' ? 'preferência' : 'não cumprida'}</Selo>
              <b className="min-w-0 break-words">{r.nomeDoTipo}</b>
            </p>
            <p className="mt-1 break-words text-sm">{r.resumo}</p>
            <Ocorrencias r={r} />
          </div>
        ))}
        {c.foraDaConferencia > 0 && (
          <p className={`text-xs ${texto2}`}>
            {c.foraDaConferencia} {c.foraDaConferencia === 1 ? 'regra ficou' : 'regras ficaram'} de fora: são de uma versão mais nova do Regem.
          </p>
        )}
      </section>

      {(c.semSexo.length > 0 || c.fechados.length > 0) && (
        <section className="space-y-2" aria-labelledby="conf-cadastro">
          <h3 id="conf-cadastro" className="font-display text-sm font-bold">
            O que a conferência levou em conta
          </h3>
          {c.semSexo.length > 0 && (
            <p className="break-words text-sm">
              Sem o sexo no cadastro: {c.semSexo.map((p) => p.nome).join(', ')}. O domingo de folga delas foi conferido pela regra do comércio (a cada 3
              semanas); com o sexo informado em Cadastros › Colaboradores › Dados pessoais, o das mulheres passa a ser a cada 2.
            </p>
          )}
          {c.fechados.length > 0 && (
            <p className="text-sm">
              Loja fechada em {c.fechados.map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`).join(', ')}: esses dias não contam como folga.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
