'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RegemMark } from '@/components/brand/regem-mark';
import { ParaConfirmar, useParaConfirmar } from '@/components/saude-trabalho/para-confirmar';
import { ApiError } from '@/lib/api';
import {
  confirmarSaudeDoTrabalhador,
  lerPaginaDoTrabalhador,
  lerSaudeDoTrabalhador,
  linkVenceu,
  responderConvocacao,
  responderOferta,
  type ConvocacaoNaPagina,
  type OfertaNaPagina,
  type PaginaDoTrabalhador as Pagina,
  type RespostaDaConvocacao,
  type RespostaDaOferta,
} from '@/lib/api-trabalhador';
import { ContaNaPagina } from './conta-na-pagina';

// A PÁGINA DO TRABALHADOR (`/t/<código>`; frente 3 da contratação, fases 6 a 8; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Convocação", seção 6, linhas 4129–4176). O intermitente abre o link que
// chegou no WhatsApp: sem login, sem o menu do Regem e sem guardar nada no aparelho. Mostra só o que é dele: a convocação
// para responder ("Aceito" / "Não aceito" — a mesma gravação do botão do WhatsApp), os turnos oferecidos ("Posso" / "Não
// posso", que ainda não é a convocação), o treino e o equipamento que só ele confirma (a saúde e segurança, mig 632: serve
// também a quem não é intermitente) e as contas (o recibo, "Confirmo que recebi" e a dúvida). A situação vem decidida do
// servidor (o prazo que passou já é "sem resposta"). O link errado, vencido ou de outra pessoa: "Este link venceu" (o servidor
// não diz se o código existe).

type Leitura = { tipo: 'carregando' } | { tipo: 'vencido' } | { tipo: 'erro'; texto: string } | { tipo: 'ok'; p: Pagina };

const mensagemDe = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);
const oErroDaConfirmacao = (e: unknown) => (linkVenceu(e) ? 'Este link venceu. Peça um novo à loja pelo WhatsApp.' : mensagemDe(e, 'Não consegui confirmar. Tente de novo.'));

function Estado({ titulo, tom = 'neutro', children }: { titulo: string; tom?: 'neutro' | 'ok' | 'crit'; children: React.ReactNode }) {
  const cor = tom === 'ok' ? 'border-ok/50 bg-ok/10' : tom === 'crit' ? 'border-destructive/50 bg-destructive/10' : 'border-border bg-card';
  return (
    <section className={`grid gap-1.5 rounded-xl border p-4 text-sm ${cor}`} role="status" aria-labelledby="t-estado">
      <h1 id="t-estado" className="break-words font-display text-lg font-bold">
        {titulo}
      </h1>
      {children}
    </section>
  );
}

const botao =
  'min-h-11 min-w-0 rounded-lg border px-4 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';

function Convocacao({ c, codigo, aoRespondida }: { c: ConvocacaoNaPagina; codigo: string; aoRespondida: () => void }) {
  const [gravando, setGravando] = useState(false);
  const [frase, setFrase] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function responder(r: RespostaDaConvocacao) {
    setGravando(true);
    setErro(null);
    try {
      const res = await responderConvocacao(codigo, c.id, r);
      setFrase(res.texto);
      aoRespondida();
    } catch (e) {
      setErro(linkVenceu(e) ? 'Este link venceu. Peça um novo à loja pelo WhatsApp.' : mensagemDe(e, 'Não consegui mandar a resposta. Tente de novo.'));
    } finally {
      setGravando(false);
    }
  }

  return (
    <li className="grid gap-1.5 rounded-xl border border-border bg-card p-4 text-sm">
      <p className="m-0 break-words">
        <b>
          {c.dia}, {c.horario}
        </b>{' '}
        · {c.funcao}
        {c.detalhe && <span className="block text-foreground/75">{c.detalhe}</span>}
      </p>
      {frase ? (
        <p className="m-0 break-words rounded-lg bg-ok/10 px-3 py-2 font-semibold" role="status">
          {frase}
        </p>
      ) : c.podeResponder ? (
        <>
          <p className="m-0 break-words text-foreground/75">{c.situacaoTexto}</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label={`Responder à convocação de ${c.dia}`}>
            <button type="button" className={`${botao} border-primary bg-primary text-primary-foreground`} disabled={gravando} onClick={() => void responder('aceito')}>
              Aceito
            </button>
            <button type="button" className={`${botao} border-border bg-card`} disabled={gravando} onClick={() => void responder('nao_aceito')}>
              Não aceito
            </button>
          </div>
        </>
      ) : (
        <p className="m-0 break-words rounded-lg bg-secondary px-3 py-2 font-semibold">{c.situacaoTexto}</p>
      )}
      {erro && (
        <p className="m-0 break-words text-destructive" role="alert">
          {erro}
        </p>
      )}
    </li>
  );
}

/** O turno oferecido. Sem reler depois da resposta: a oferta respondida sai da lista do servidor, e a frase sumiria junto. */
function Oferta({ o, codigo }: { o: OfertaNaPagina; codigo: string }) {
  const [gravando, setGravando] = useState(false);
  const [frase, setFrase] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function responder(r: RespostaDaOferta) {
    setGravando(true);
    setErro(null);
    try {
      const res = await responderOferta(codigo, o.id, r);
      setFrase(res.texto);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setFrase('Este turno não está mais em aberto. Obrigado por responder.');
      else setErro(linkVenceu(e) ? 'Este link venceu. Peça um novo à loja pelo WhatsApp.' : mensagemDe(e, 'Não consegui mandar a resposta. Tente de novo.'));
    } finally {
      setGravando(false);
    }
  }

  return (
    <li className="grid gap-1.5 rounded-xl border border-border bg-card p-4 text-sm">
      <p className="m-0 break-words">
        <b>
          {o.dia}, {o.horario}
        </b>{' '}
        · {o.funcao}
        <span className="block text-foreground/75">Isso ainda não é a convocação.</span>
      </p>
      {frase ? (
        <p className="m-0 break-words rounded-lg bg-secondary px-3 py-2 font-semibold" role="status">
          {frase}
        </p>
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label={`Responder ao turno de ${o.dia}`}>
          <button type="button" className={`${botao} border-border bg-card`} disabled={gravando} onClick={() => void responder('posso')}>
            Posso
          </button>
          <button type="button" className={`${botao} border-border bg-card`} disabled={gravando} onClick={() => void responder('nao_posso')}>
            Não posso
          </button>
        </div>
      )}
      {erro && (
        <p className="m-0 break-words text-destructive" role="alert">
          {erro}
        </p>
      )}
    </li>
  );
}

export function PaginaDoTrabalhador({ codigo }: { codigo: string }) {
  const [l, setL] = useState<Leitura>({ tipo: 'carregando' });
  const vez = useRef(0);

  // Só a resposta da leitura mais nova vale (V64). A releitura depois de uma resposta que falha mantém a página como está.
  const ler = useCallback(
    async (inicial: boolean) => {
      const n = ++vez.current;
      try {
        const p = await lerPaginaDoTrabalhador(codigo);
        if (n === vez.current) setL({ tipo: 'ok', p });
      } catch (e) {
        if (n !== vez.current) return;
        if (linkVenceu(e)) setL({ tipo: 'vencido' });
        else if (inicial) setL({ tipo: 'erro', texto: mensagemDe(e, 'Não consegui falar com o Regem.') });
      }
    },
    [codigo],
  );

  useEffect(() => {
    void ler(true);
  }, [ler]);

  const saude = useParaConfirmar(useCallback(() => lerSaudeDoTrabalhador(codigo), [codigo]));
  const naoLeuASaude = saude.falhou && !saude.leu;

  const p = l.tipo === 'ok' ? l.p : null;
  const contas = p?.contas ?? [];
  // A resposta mostra a frase no lugar dos botões; a lista se relê depois (a situação nova vem do servidor).
  const reler = () => void ler(false);

  return (
    <div className="app-light min-h-screen bg-background font-sans text-foreground">
      <header className="bg-foreground text-card">
        <div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-3">
          <RegemMark className="h-8 w-8 flex-none" />
          <div className="min-w-0">
            <p className="break-words font-display text-base font-bold">{p?.loja || 'Regem'}</p>
            <p className="text-xs text-card/80">Página só sua · link seguro</p>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-xl gap-4 px-4 py-4" data-pagina-do-trabalhador data-estado={l.tipo}>
        {l.tipo === 'carregando' && (
          <p className="rounded-xl border border-border bg-card p-4 text-sm" role="status">
            Abrindo o link…
          </p>
        )}

        {l.tipo === 'erro' && (
          <Estado titulo="Não consegui abrir o link" tom="crit">
            <p className="break-words">{l.texto}</p>
            <div>
              <button type="button" className={`${botao} mt-1 border-border bg-card`} onClick={() => void ler(true)}>
                Tentar de novo
              </button>
            </div>
          </Estado>
        )}

        {l.tipo === 'vencido' && (
          <Estado titulo="Este link venceu">
            <p className="m-0 break-words">
              Por segurança, o link abre só o que é de quem o recebeu, e por um tempo. Peça um novo à loja pelo WhatsApp.
            </p>
            <p className="m-0 text-foreground/75">Nada aparece sem o link certo.</p>
          </Estado>
        )}

        {p && (
          <>
            <div className="grid gap-1">
              <h1 className="m-0 break-words font-display text-xl font-bold">{p.primeiroNome ? `Olá, ${p.primeiroNome}` : 'Sua página'}</h1>
              <p className="m-0 text-sm text-foreground/75">Seus turnos, suas contas e o que falta você confirmar nesta loja. Só você vê esta página.</p>
            </div>

            {p.convocacoes.length > 0 && (
              <section className="grid gap-2" aria-labelledby="t-convocacoes">
                <h2 id="t-convocacoes" className="m-0 font-display text-base font-bold">
                  {p.convocacoes.some((c) => c.podeResponder) ? 'Convocação para responder' : 'Suas convocações'}
                </h2>
                <ul className="m-0 grid list-none gap-2 p-0">
                  {p.convocacoes.map((c) => (
                    <Convocacao key={`convocacao-${c.id}`} c={c} codigo={codigo} aoRespondida={reler} />
                  ))}
                </ul>
              </section>
            )}

            {p.ofertas.length > 0 && (
              <section className="grid gap-2" aria-labelledby="t-ofertas">
                <h2 id="t-ofertas" className="m-0 font-display text-base font-bold">
                  Turnos oferecidos
                </h2>
                <ul className="m-0 grid list-none gap-2 p-0">
                  {p.ofertas.map((o) => (
                    <Oferta key={`oferta-${o.id}`} o={o} codigo={codigo} />
                  ))}
                </ul>
              </section>
            )}

            {(saude.aparece || naoLeuASaude) && (
              <section className="grid gap-2" aria-labelledby="t-saude" data-para-confirmar>
                <h2 id="t-saude" className="m-0 font-display text-base font-bold">
                  Para você confirmar
                </h2>
                {naoLeuASaude ? (
                  <div role="alert" className="grid gap-2 rounded-xl border border-border bg-card p-4 text-sm">
                    <p className="m-0 break-words">Não consegui ver se há um treino ou um equipamento para você confirmar.</p>
                    <div>
                      <button type="button" className={`${botao} border-border bg-card`} onClick={saude.carregar}>
                        Tentar de novo
                      </button>
                    </div>
                  </div>
                ) : (
                  <ParaConfirmar
                    itens={saude.itens}
                    confirmar={(que, id) => confirmarSaudeDoTrabalhador(codigo, que, id)}
                    aoMudar={saude.trocar}
                    reler={saude.carregar}
                    oErro={oErroDaConfirmacao}
                  />
                )}
              </section>
            )}

            {contas.length > 0 && (
              <section className="grid gap-2" aria-labelledby="t-contas">
                <h2 id="t-contas" className="m-0 font-display text-base font-bold">
                  Suas contas
                </h2>
                <ul className="m-0 grid list-none gap-2 p-0">
                  {contas.map((c) => (
                    <ContaNaPagina key={`conta-${c.id}`} item={c} codigo={codigo} aoMudar={reler} />
                  ))}
                </ul>
              </section>
            )}

            {p.convocacoes.length === 0 && p.ofertas.length === 0 && contas.length === 0 && saude.leu && !saude.aparece && (
              <Estado titulo="Nada para responder agora">
                <p className="m-0 break-words">Quando a loja oferecer um turno, convocar você ou pedir uma confirmação, aparece aqui e chega no seu WhatsApp.</p>
              </Estado>
            )}
          </>
        )}

        <p className="px-1 text-center text-xs text-foreground/75">Não repasse este link: ele abre só o que é seu. Nada fica guardado neste aparelho.</p>
      </main>
    </div>
  );
}
