'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ReciboDaConta } from '@/components/conta-do-dia/recibo-da-conta';
import { baixarAnexo, nomeDoRecibo } from '@/lib/anexo-do-servidor';
import { reais } from '@/lib/api-convocacao';
import {
  baixarReciboDoTrabalhador,
  confirmarRecibo,
  lerContaDoTrabalhador,
  linkVenceu,
  mandarDuvida,
  type ContaDoTrabalhador,
  type ItemDeConta,
} from '@/lib/api-trabalhador';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// "SUAS CONTAS" NA PÁGINA DO TRABALHADOR (frente 3 da contratação, fase 8; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia", C:266–290): cada conta abre no lugar, com o recibo que o
// servidor manda, "Confirmo que recebi" (fica gravado com a hora) e "Tenho uma dúvida" (vai à loja). Enquanto a loja confere,
// nenhum valor aparece. Depois de cada resposta a conta se relê: a situação é sempre a do servidor.

const botao =
  'min-h-11 min-w-0 rounded-lg border px-4 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';
const claro = `${botao} border-border bg-card`;
const fraseDe = (e: unknown, padrao: string) =>
  linkVenceu(e) ? 'Este link venceu. Peça um novo à loja pelo WhatsApp.' : e instanceof Error && e.message ? e.message : padrao;

function Valor({ rotulo, valor, total = false }: { rotulo: string; valor: string; total?: boolean }) {
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 ${total ? 'border-t border-dashed border-input pt-1 font-bold' : ''}`}>
      <dt className="min-w-0 break-words">{rotulo}</dt>
      <dd className="m-0 whitespace-nowrap text-right font-mono">{valor}</dd>
    </div>
  );
}

/** "Tenho uma dúvida": o campo e o "Mandar à loja". */
function FormularioDaDuvida({ id, ocupado, aoMandar, aoVoltar }: { id: string; ocupado: boolean; aoMandar: (texto: string) => void; aoVoltar: () => void }) {
  const [texto, setTexto] = useState('');
  const limpo = texto.trim();
  return (
    <div className="grid gap-2">
      <label htmlFor={`duvida-${id}`} className="font-semibold">
        Sua dúvida
      </label>
      <textarea
        id={`duvida-${id}`}
        value={texto}
        maxLength={500}
        disabled={ocupado}
        autoFocus
        onChange={(e) => setTexto(e.target.value)}
        className="min-h-[88px] w-full min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${botao} border-primary bg-primary text-primary-foreground`} disabled={ocupado || limpo.length < 3} onClick={() => aoMandar(limpo)}>
          {ocupado ? 'Mandando…' : 'Mandar à loja'}
        </button>
        <button type="button" className={claro} disabled={ocupado} onClick={aoVoltar}>
          Voltar
        </button>
      </div>
    </div>
  );
}

function ContaAberta({ item, codigo, nome, aoMudar }: { item: ItemDeConta; codigo: string; nome: string | null; aoMudar: () => void }) {
  const [c, setC] = useState<ContaDoTrabalhador | null>(null);
  const [erroDaLeitura, setErroDaLeitura] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [parcelas, setParcelas] = useState(false);
  const [duvidando, setDuvidando] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(
    () =>
      ler(
        () => lerContaDoTrabalhador(codigo, item.id),
        (conta) => {
          setC(conta);
          setErroDaLeitura(null);
        },
        (e) => setErroDaLeitura(fraseDe(e, 'Não consegui abrir a conta.')),
      ),
    [ler, codigo, item.id],
  );
  useEffect(() => {
    void carregar();
  }, [carregar]);

  /** Grava e relê a conta ANTES de soltar os botões: o "Confirmo que recebi" não volta a valer com a conta velha na tela. */
  async function agir(acao: () => Promise<unknown>, padrao: string, relendo = true): Promise<boolean> {
    setOcupado(true);
    setErro(null);
    let deu = true;
    try {
      await acao();
    } catch (e) {
      deu = false;
      setErro(fraseDe(e, padrao));
    }
    if (relendo) {
      await carregar();
      if (deu) aoMudar();
    }
    setOcupado(false);
    return deu;
  }

  if (!c)
    return erroDaLeitura ? (
      <div className="grid gap-2" role="alert">
        <p className="m-0 break-words text-destructive">{erroDaLeitura}</p>
        <div>
          <button type="button" className={claro} onClick={() => void carregar()}>
            Tentar de novo
          </button>
        </div>
      </div>
    ) : (
      <p className="m-0" role="status">
        Abrindo a conta…
      </p>
    );

  return (
    <div className="grid gap-3">
      <h3 className="m-0 break-words font-display text-base font-bold">{c.titulo}</h3>
      {erroDaLeitura && (
        <div className="grid gap-2" role="alert">
          <p className="m-0 break-words text-destructive">Não consegui reler a conta: o que está na tela pode ter mudado.</p>
          <div>
            <button type="button" className={claro} onClick={() => void carregar()}>
              Tentar de novo
            </button>
          </div>
        </div>
      )}
      {c.situacao === 'conferindo' ? (
        <div className="grid gap-1">
          <p className="m-0 rounded-lg bg-secondary px-3 py-2 font-semibold">A loja está conferindo</p>
          <p className="m-0 break-words">{c.detalhe}</p>
        </div>
      ) : (
        <>
          {c.detalhe && <p className="m-0 break-words">{c.detalhe}</p>}
          <dl className="m-0 grid gap-1 rounded-lg bg-secondary px-3 py-2">
            {c.bruto !== null && <Valor rotulo="Bruto" valor={reais(c.bruto)} />}
            {c.inss !== null && <Valor rotulo="INSS" valor={`${c.inss ? '−' : ''}${reais(c.inss)}`} />}
            {c.liquido !== null && <Valor rotulo={`Líquido, ${c.pagoTexto ?? 'pago no Pix'}`} valor={reais(c.liquido)} total />}
          </dl>
          {c.parcelas && (
            <div className="grid gap-2">
              <button
                type="button"
                className="min-h-11 justify-self-start rounded-lg text-left font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-expanded={parcelas}
                aria-controls={`parcelas-${item.id}`}
                onClick={() => setParcelas((v) => !v)}
              >
                {parcelas ? 'Esconder as parcelas' : 'Ver as parcelas e o PDF'}
              </button>
              {parcelas && (
                <div id={`parcelas-${item.id}`} className="grid gap-2">
                  <ReciboDaConta linhas={c.parcelas} />
                  <div>
                    <button
                      type="button"
                      className={claro}
                      disabled={ocupado}
                      onClick={() =>
                        void agir(
                          async () => {
                            const a = await baixarReciboDoTrabalhador(codigo, item.id);
                            baixarAnexo(a.blob, a.nome ?? nomeDoRecibo(item.data));
                          },
                          'Não consegui baixar o recibo. Tente de novo.',
                          false,
                        )
                      }
                    >
                      Baixar o recibo (PDF)
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {c.situacao === 'confirmada' && c.confirmadaEm && (
            <p className="m-0 break-words rounded-lg bg-ok/10 px-3 py-2 font-semibold" role="status">
              Você confirmou em {c.confirmadaEm}
            </p>
          )}
          {c.duvidas.map((d, i) => (
            <div key={`${i}-${d.em}`} className="grid gap-1 rounded-lg border border-border px-3 py-2">
              <b>Sua dúvida</b>
              <p className="m-0 break-words">{d.texto}</p>
              <p className="m-0 break-words text-foreground/75">Mandada à loja em {d.em}</p>
              {d.resposta && <p className="m-0 break-words rounded-lg bg-secondary px-3 py-2">A loja respondeu: {d.resposta}</p>}
            </div>
          ))}
          {duvidando ? (
            <FormularioDaDuvida
              id={item.id}
              ocupado={ocupado}
              aoVoltar={() => setDuvidando(false)}
              aoMandar={(texto) =>
                void agir(() => mandarDuvida(codigo, item.id, texto), 'Não consegui mandar a dúvida. Tente de novo.').then((deu) => {
                  if (deu) setDuvidando(false);
                })
              }
            />
          ) : (
            (c.podeConfirmar || c.podeDuvidar) && (
              <div className="grid gap-2">
                {c.podeConfirmar && c.liquido !== null && (
                  <p id={`recebeu-${item.id}`} className="m-0 break-words">
                    Você recebeu os {reais(c.liquido)}?
                  </p>
                )}
                <div className="flex flex-wrap gap-2" role="group" aria-label={`Responder sobre a conta de ${c.dia}`}>
                  {c.podeConfirmar && (
                    <button
                      type="button"
                      className={`${botao} border-primary bg-primary text-primary-foreground`}
                      disabled={ocupado}
                      onClick={() => void agir(() => confirmarRecibo(codigo, item.id), 'Não consegui gravar a confirmação. Tente de novo.')}
                    >
                      {ocupado ? 'Gravando…' : 'Confirmo que recebi'}
                    </button>
                  )}
                  {c.podeDuvidar && (
                    <button type="button" className={claro} disabled={ocupado} onClick={() => setDuvidando(true)}>
                      Tenho uma dúvida
                    </button>
                  )}
                </div>
              </div>
            )
          )}
          {erro && (
            <p className="m-0 break-words text-destructive" role="alert">
              {erro}
            </p>
          )}
          <p className="m-0 break-words text-xs text-foreground/75">
            Só {nome ?? 'você'} vê esta página. O &quot;Confirmo que recebi&quot; fica gravado com a hora.
          </p>
        </>
      )}
    </div>
  );
}

/** Uma linha de "Suas contas": o resumo do servidor e "Ver a conta do dia", que abre no lugar. */
export function ContaNaPagina({ item, codigo, nome, aoMudar }: { item: ItemDeConta; codigo: string; nome: string | null; aoMudar: () => void }) {
  const [aberta, setAberta] = useState(false);
  return (
    <li className="grid gap-2 rounded-xl border border-border bg-card p-4 text-sm">
      <p className="m-0 break-words font-semibold">{item.texto}</p>
      <div>
        <button type="button" className={claro} aria-expanded={aberta} aria-controls={`conta-${item.id}`} aria-label={`${aberta ? 'Fechar' : 'Ver'} a conta do dia: ${item.texto}`} onClick={() => setAberta((v) => !v)}>
          {aberta ? 'Fechar a conta' : 'Ver a conta do dia'}
        </button>
      </div>
      {aberta && (
        <div id={`conta-${item.id}`} className="border-t border-border pt-3">
          <ContaAberta item={item} codigo={codigo} nome={nome} aoMudar={aoMudar} />
        </div>
      )}
    </li>
  );
}
