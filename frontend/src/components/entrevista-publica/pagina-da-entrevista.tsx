'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RegemMark } from '@/components/brand/regem-mark';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { escolherHorario, lerEntrevista, naoVouPoder, osQueSobraram } from '@/lib/api-entrevista-publica';
import type { PaginaDaEscolha } from '@/lib/vagas-em-ordem';

// A PÁGINA EM QUE A PESSOA ESCOLHE O HORÁRIO (`/h/<código>`; protótipo `mockups/regem-campanhas-e-vagas.html`, conversa "Convite para a entrevista"). O
// servidor diz a situação: escolher, marcado, avisado ou encerrado (também para o código que nunca existiu). Nada da pessoa aparece aqui: nem o nome.

type Leitura = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; p: PaginaDaEscolha };
const BOTAO = 'min-h-11 w-full rounded-lg border px-4 py-2 text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60';
const PRINCIPAL = `${BOTAO} border-primary bg-primary text-primary-foreground`;
const SEGUNDO = `${BOTAO} border-border bg-card`;
const frase = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Não deu certo agora. Tente de novo em um instante.');
const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function PaginaDaEntrevista({ codigo }: { codigo: string }) {
  const [l, setL] = useState<Leitura>({ tipo: 'lendo' });
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');
  const vez = useRef(0);
  const ocupado = useRef(false);
  const titulo = useRef<HTMLHeadingElement>(null);

  const ler = useCallback(async () => {
    const n = ++vez.current;
    setL({ tipo: 'lendo' });
    try {
      const p = await lerEntrevista(codigo);
      if (n === vez.current) setL({ tipo: 'ok', p });
    } catch (e) {
      if (n === vez.current) setL({ tipo: 'erro', msg: frase(e) });
    }
  }, [codigo]);
  useEffect(() => {
    void ler();
    return () => {
      vez.current++;
    };
  }, [ler]);

  const fazer = async (chamar: () => Promise<PaginaDaEscolha>) => {
    if (ocupado.current) return;
    ocupado.current = true;
    setIndo(true);
    setErro('');
    const n = ++vez.current;
    try {
      const p = await chamar();
      if (n !== vez.current) return;
      setL({ tipo: 'ok', p });
      // A tela inteira mudou: quem ouve a página recomeça pelo título novo.
      requestAnimationFrame(() => titulo.current?.focus());
    } catch (e) {
      if (n !== vez.current) return;
      const horarios = osQueSobraram(e);
      if (horarios) setL((antes) => (antes.tipo === 'ok' ? { tipo: 'ok', p: { ...antes.p, horarios } } : antes));
      setErro(frase(e));
    } finally {
      ocupado.current = false;
      setIndo(false);
    }
  };

  const p = l.tipo === 'ok' ? l.p : null;
  return (
    <div className="app-light min-h-screen bg-background font-sans text-foreground">
      <header className="bg-foreground text-card">
        <div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-3">
          <RegemMark className="h-8 w-8 flex-none" />
          <div className="min-w-0">
            <p className="break-words font-display text-base font-bold">{p?.empresa || 'Regem'}</p>
            <p className="break-words text-xs text-card/80">{p?.loja ? `Entrevista · ${p.loja}` : 'Entrevista'}</p>
          </div>
        </div>
      </header>
      <main className="mx-auto grid max-w-xl gap-3 px-4 py-4" data-entrevista={p ? p.situacao : l.tipo}>
        {l.tipo === 'lendo' && (
          <p className="rounded-xl border border-border bg-card p-4 text-sm" role="status">
            Abrindo…
          </p>
        )}
        {l.tipo === 'erro' && (
          <section className="grid gap-3 rounded-xl border border-destructive/50 bg-destructive/10 p-4 text-sm" role="alert">
            <p className="break-words">{l.msg}</p>
            <button type="button" className={SEGUNDO} onClick={() => void ler()}>
              Tentar de novo
            </button>
          </section>
        )}
        {erro && (
          <Faixa tom="critico" aoVivo>
            {erro}
          </Faixa>
        )}
        {p && (
          <section className="grid gap-3 rounded-xl border border-border bg-card p-4 text-sm" aria-labelledby="entrevista-titulo">
            <h1 id="entrevista-titulo" ref={titulo} tabIndex={-1} className="break-words font-display text-lg font-bold outline-none">
              {tituloDe(p)}
            </h1>
            {p.situacao === 'escolher' && <Escolher p={p} indo={indo} aoEscolher={(id) => void fazer(() => escolherHorario(codigo, id))} aoNaoPoder={() => void fazer(() => naoVouPoder(codigo))} />}
            {p.situacao === 'marcado' && <Marcado p={p} indo={indo} aoNaoPoder={() => void fazer(() => naoVouPoder(codigo))} />}
            {p.situacao === 'avisado' && <p>A loja já sabe que você não vem neste horário. Se quiser marcar outro, responda a mensagem dela no WhatsApp.</p>}
            {p.situacao === 'encerrado' && <p>Este link não vale mais. Se você ainda quer conversar com a loja, responda a mensagem dela no WhatsApp e peça outro.</p>}
          </section>
        )}
      </main>
    </div>
  );
}

const tituloDe = (p: PaginaDaEscolha): string =>
  p.situacao === 'escolher' ? 'Escolha o horário da entrevista' : p.situacao === 'marcado' ? 'Entrevista marcada' : p.situacao === 'avisado' ? 'Aviso recebido' : 'O link venceu';

/** A vaga e os dias dela, para a pessoa saber do que se trata antes de escolher. */
const AVaga = ({ p }: { p: PaginaDaEscolha }) =>
  p.vaga && (
    <p className="break-words">
      Para a vaga de <b>{p.vaga}</b>
      {p.loja && `, na ${p.loja}`}. {p.quando && `${p.quando}.`}
    </p>
  );

function Escolher({ p, indo, aoEscolher, aoNaoPoder }: { p: PaginaDaEscolha; indo: boolean; aoEscolher: (id: string) => void; aoNaoPoder: () => void }) {
  const [marcado, setMarcado] = useState('');
  // O horário que outra pessoa escolheu antes sai da lista, e a marca sai com ele.
  const escolhido = p.horarios.some((h) => h.id === marcado) ? marcado : '';
  if (!p.horarios.length)
    return (
      <>
        <AVaga p={p} />
        <p>Os horários acabaram. Responda a mensagem da loja no WhatsApp e peça outro.</p>
      </>
    );
  return (
    <>
      <AVaga p={p} />
      <fieldset className="grid gap-2">
        <legend className="pb-2 font-semibold">Que horas é melhor para você?</legend>
        {p.horarios.map((h) => (
          <label key={h.id} htmlFor={`horario-${h.id}`} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-base has-[:checked]:border-foreground has-[:checked]:bg-secondary">
            <input
              id={`horario-${h.id}`} type="radio" name="horario" value={h.id} checked={escolhido === h.id} disabled={indo} onChange={() => setMarcado(h.id)}
              className="h-5 w-5 flex-none accent-[hsl(var(--primary))]"
            />
            <span className="min-w-0 break-words font-semibold">{maiuscula(h.escrito)}</span>
          </label>
        ))}
      </fieldset>
      <button type="button" className={PRINCIPAL} disabled={!escolhido || indo} onClick={() => aoEscolher(escolhido)}>
        {indo ? 'Um instante…' : 'Marcar este horário'}
      </button>
      <NaoVou rotulo="Não posso em nenhum deles" pergunta="Avisar a loja que você não pode em nenhum destes horários?" indo={indo} aoConfirmar={aoNaoPoder} />
    </>
  );
}

function Marcado({ p, indo, aoNaoPoder }: { p: PaginaDaEscolha; indo: boolean; aoNaoPoder: () => void }) {
  return (
    <>
      <p className="break-words text-base font-semibold">
        {p.marcado && maiuscula(p.marcado)}
        {p.loja && `, na ${p.loja}`}.
      </p>
      {p.com && <p className="break-words">Ao chegar, fale com {p.com}.</p>}
      <AVaga p={p} />
      <p>Se não puder vir, avise por aqui. O horário volta para outra pessoa.</p>
      <NaoVou rotulo="Não vou poder ir" pergunta="Avisar a loja que você não vai poder ir?" indo={indo} aoConfirmar={aoNaoPoder} />
    </>
  );
}

/** Desmarcar pede um segundo toque: não dá para voltar atrás pela página. */
function NaoVou({ rotulo, pergunta, indo, aoConfirmar }: { rotulo: string; pergunta: string; indo: boolean; aoConfirmar: () => void }) {
  const [certeza, setCerteza] = useState(false);
  if (!certeza)
    return (
      <button type="button" className={SEGUNDO} disabled={indo} onClick={() => setCerteza(true)}>
        {rotulo}
      </button>
    );
  return (
    <div role="group" aria-label={pergunta} className="grid gap-2 rounded-lg border border-border bg-secondary p-3">
      <p className="break-words font-semibold">{pergunta}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button type="button" autoFocus className={SEGUNDO} disabled={indo} onClick={() => setCerteza(false)}>
          Voltar
        </button>
        <button type="button" className={PRINCIPAL} disabled={indo} onClick={aoConfirmar}>
          {indo ? 'Um instante…' : 'Avisar a loja'}
        </button>
      </div>
    </div>
  );
}
