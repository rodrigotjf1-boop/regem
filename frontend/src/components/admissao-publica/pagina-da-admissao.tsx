'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RegemMark } from '@/components/brand/regem-mark';
import { lerPagina, type PaginaDoLink } from '@/lib/api-admissao-publica';
import { FormularioDaAdmissao } from './formulario-da-admissao';

// A PÁGINA DO LINK SEGURO DA ADMISSÃO (`/a/<código>`; frente 2 da contratação; protótipo `mockups/regem-contratacao-
// intermitente.html`, aba "Admissão", linhas 2631–2745). A pessoa contratada abre o link que chegou no WhatsApp: sem login,
// sem o menu do Regem e sem guardar nada no aparelho. O estado vem decidido do servidor: aberto (o formulário), enviado (os
// dados chegaram) ou vencido — também para o código errado e a admissão encerrada (o servidor não diz se o link existe).
// Divergência do protótipo: o "vencido" não diz a data (a mesma resposta vale para o código que nunca existiu).

type Leitura = { tipo: 'carregando' } | { tipo: 'erro'; texto: string } | { tipo: 'ok'; p: PaginaDoLink };

const mensagemDe = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);

export function PaginaDaAdmissao({ codigo }: { codigo: string }) {
  const [l, setL] = useState<Leitura>({ tipo: 'carregando' });
  const vez = useRef(0);

  // Só a resposta da leitura mais nova vale (V64). A releitura que falha (depois de um documento) mantém a página como está.
  const ler = useCallback(
    async (inicial: boolean): Promise<PaginaDoLink | null> => {
      const n = ++vez.current;
      try {
        const p = await lerPagina(codigo);
        if (n === vez.current) setL({ tipo: 'ok', p });
        return p;
      } catch (e) {
        if (n === vez.current && inicial) setL({ tipo: 'erro', texto: mensagemDe(e, 'Não consegui falar com o Regem.') });
        return null;
      }
    },
    [codigo],
  );

  useEffect(() => {
    void ler(true);
  }, [ler]);

  const p = l.tipo === 'ok' ? l.p : null;

  return (
    <div className="app-light min-h-screen bg-background font-sans text-foreground">
      <header className="bg-foreground text-card">
        <div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-3">
          <RegemMark className="h-8 w-8 flex-none" />
          <div className="min-w-0">
            <p className="break-words font-display text-base font-bold">{p?.loja || 'Regem'}</p>
            <p className="text-xs text-card/80">Admissão · link seguro</p>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-xl gap-3 px-4 py-4" data-link-da-admissao data-estado={p ? p.situacao : l.tipo}>
        {l.tipo === 'carregando' && (
          <p className="rounded-xl border border-border bg-card p-4 text-sm" role="status">
            Abrindo o link…
          </p>
        )}

        {l.tipo === 'erro' && (
          <Estado titulo="Não consegui abrir o link" tom="crit">
            <p className="break-words">{l.texto}</p>
            <div>
              <button type="button" className="mt-1 min-h-11 rounded-lg border border-border bg-card px-4 font-semibold" onClick={() => void ler(true)}>
                Tentar de novo
              </button>
            </div>
          </Estado>
        )}

        {p?.situacao === 'vencido' && (
          <Estado titulo="Este link venceu">
            <p>A loja manda um link novo pelo WhatsApp: é só pedir. Nada do que você começou ficou guardado neste aparelho.</p>
          </Estado>
        )}

        {p?.situacao === 'enviado' && <Enviado nome={p.primeiroNome} />}

        {p?.situacao === 'aberto' && (
          <>
            <p className="break-words text-sm">
              {p.primeiroNome ? `Olá, ${p.primeiroNome}! ` : ''}Para a admissão, mande seus dados, um documento com foto
              {p.pedePix ? ' e a sua chave Pix' : ''} por este link seguro.
            </p>
            <FormularioDaAdmissao
              codigo={codigo}
              pagina={p}
              aoReler={() => ler(false)}
              aoEnviado={(nome) => setL({ tipo: 'ok', p: { ...p, situacao: 'enviado', primeiroNome: nome ?? p.primeiroNome } })}
            />
          </>
        )}

        <p className="px-1 text-center text-xs text-foreground/75">
          Este link é só seu. O que você manda vai direto para o Regem, na internet. Nada fica guardado neste aparelho.
        </p>
      </main>
    </div>
  );
}

function Enviado({ nome }: { nome: string | null }) {
  return (
    <Estado titulo={`✓ Pronto${nome ? `, ${nome}` : ''}! A loja recebeu seus dados.`} tom="ok">
      <p className="font-semibold">O que vem agora</p>
      <ul className="grid gap-1.5">
        {[
          'O exame admissional: a loja marca e paga, e você recebe a cópia.',
          'O contrato chega no seu WhatsApp para assinar.',
          'O registro no eSocial a loja faz.',
        ].map((t) => (
          <li key={t} className="flex gap-2">
            <span aria-hidden="true">•</span>
            <span className="min-w-0 break-words">{t}</span>
          </li>
        ))}
      </ul>
      <p className="text-foreground/75">
        Seus dados ficam guardados no Regem, na internet, e não no computador da loja. Só o presidente e a gerência veem. Para
        corrigir algo, fale com a loja no WhatsApp.
      </p>
    </Estado>
  );
}

function Estado({ titulo, tom = 'neutro', children }: { titulo: string; tom?: 'neutro' | 'ok' | 'crit'; children: React.ReactNode }) {
  const cor = tom === 'ok' ? 'border-ok/50 bg-ok/10' : tom === 'crit' ? 'border-destructive/50 bg-destructive/10' : 'border-border bg-card';
  return (
    <section className={`grid gap-1.5 rounded-xl border p-4 text-sm ${cor}`} role="status" aria-labelledby="ad-estado">
      <h1 id="ad-estado" className="break-words font-display text-lg font-bold">
        {titulo}
      </h1>
      {children}
    </section>
  );
}
